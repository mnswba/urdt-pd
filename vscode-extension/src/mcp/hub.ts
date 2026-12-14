import { ChildProcessWithoutNullStreams, spawn } from "child_process";
import * as vscode from "vscode";
import { ImageData, ToolSpec } from "../llm/types";
import { getPrimaryWorkspaceRoot } from "../workspaceReader";

/**
 * Connects URDT-PD to external MCP tool servers (KiCad, build123d, FreeCAD, parts search, …).
 *
 * Servers are configured in the setting `urdt-pd.mcpServers` with the same shape Claude Code and
 * Cursor use: { "name": { "command": "uvx", "args": ["build123d-mcp"], "env": {…}, "enabled": true } }.
 * Each server is started on first use; its tools appear to the engineers as "<server>__<tool>".
 */

export interface ServerConfig {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  enabled?: boolean;
  timeoutSec?: number;
  description?: string;
}

/** Ready-made entries for well-known hardware MCP servers (community projects; check their docs). */
export const SERVER_PRESETS: Array<{ name: string; label: string; detail: string; config: ServerConfig }> = [
  {
    name: "build123d",
    label: "build123d CAD",
    detail: "Create 3D models, render previews, measure geometry, export STEP/STL/DXF (needs uv; Python 3.12)",
    config: { command: "uvx", args: ["build123d-mcp"], timeoutSec: 300 },
  },
  {
    name: "kicad",
    label: "KiCad (kicad-mcp-pro)",
    detail: "Schematic/PCB read and edit, ERC/DRC, SPICE simulation with ngspice (needs KiCad and uv)",
    config: { command: "uvx", args: ["kicad-mcp-pro"], timeoutSec: 300 },
  },
  {
    name: "freecad",
    label: "FreeCAD",
    detail: "Drive a running FreeCAD (needs the freecad-mcp FreeCAD add-on running)",
    config: { command: "uvx", args: ["freecad-mcp"], timeoutSec: 300 },
  },
  {
    name: "jlcpcb",
    label: "JLCPCB parts search",
    detail: "Search JLCPCB/LCSC parts with stock and price",
    config: { command: "uvx", args: ["jlcpcb-search-mcp"], timeoutSec: 60 },
  },
];

export interface ExternalTool {
  server: string;
  name: string;
  qualified: string;
  spec: ToolSpec;
}

export interface ExternalResult {
  ok: boolean;
  text: string;
  images: ImageData[];
}

const PROTOCOL = "2025-06-18";

/** Tool names must be ^[a-zA-Z0-9_-]{1,64}$ for every model provider. */
export function qualifiedName(server: string, tool: string): string {
  const clean = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, "_");
  return `${clean(server)}__${clean(tool)}`.slice(0, 64);
}

class StdioClient {
  private child?: ChildProcessWithoutNullStreams;
  private buffer = "";
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private starting?: Promise<void>;
  public stderrTail = "";

  constructor(public readonly name: string, private readonly cfg: ServerConfig) {}

  private async ensure(): Promise<void> {
    if (this.child && this.child.exitCode === null) {
      return;
    }
    if (!this.starting) {
      this.starting = this.start().finally(() => (this.starting = undefined));
    }
    return this.starting;
  }

  private async start(): Promise<void> {
    const cwd = this.cfg.cwd || getPrimaryWorkspaceRoot() || undefined;
    const child = spawn(this.cfg.command, this.cfg.args || [], {
      cwd,
      env: { ...process.env, ...(this.cfg.env || {}) },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      shell: process.platform === "win32" && !/\.(exe|com)$/i.test(this.cfg.command),
    });
    this.child = child;
    child.stdout.setEncoding("utf-8");
    child.stdout.on("data", (c: string) => this.onData(c));
    child.stderr.on("data", (d: Buffer) => {
      this.stderrTail = (this.stderrTail + d.toString("utf-8")).slice(-2000);
    });
    const fail = (why: string) => {
      for (const [, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(new Error(why));
      }
      this.pending.clear();
      this.child = undefined;
    };
    child.on("error", (e) => fail(`Could not start "${this.cfg.command}": ${e.message}`));
    child.on("exit", (code) => fail(`Server "${this.name}" exited (code ${code ?? "?"}). ${this.stderrTail.split("\n").slice(-3).join(" ")}`));
    await this.raw("initialize", { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "urdt-pd-vscode", version: "0.9.0" } }, 60000);
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    let nl = this.buffer.indexOf("\n");
    while (nl >= 0) {
      const line = this.buffer.slice(0, nl).trim();
      this.buffer = this.buffer.slice(nl + 1);
      if (line) {
        try {
          const msg = JSON.parse(line) as Record<string, unknown>;
          if (typeof msg.id === "number" && this.pending.has(msg.id) && ("result" in msg || "error" in msg)) {
            const p = this.pending.get(msg.id)!;
            clearTimeout(p.timer);
            this.pending.delete(msg.id);
            p.resolve(msg);
          } else if (msg.method && msg.id !== undefined) {
            // Server-to-client requests (sampling, roots, elicitation) are not supported: answer with an error.
            this.child?.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Not supported by URDT-PD" } }) + "\n");
          }
        } catch {
          // non-JSON log line
        }
      }
      nl = this.buffer.indexOf("\n");
    }
  }

  private raw(method: string, params: unknown, timeoutMs: number): Promise<Record<string, unknown>> {
    const child = this.child;
    if (!child) {
      return Promise.reject(new Error(`Server "${this.name}" is not running.`));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Server "${this.name}": ${method} timed out after ${Math.round(timeoutMs / 1000)}s.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  public async request(method: string, params: unknown, timeoutMs: number): Promise<Record<string, unknown>> {
    await this.ensure();
    return this.raw(method, params, timeoutMs);
  }

  public stop(): void {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error("stopped"));
    }
    this.pending.clear();
    try {
      this.child?.kill();
    } catch {
      // gone
    }
    this.child = undefined;
  }
}

export function readServerConfigs(): Record<string, ServerConfig> {
  const raw = vscode.workspace.getConfiguration("urdt-pd").get<Record<string, ServerConfig>>("mcpServers", {}) || {};
  const out: Record<string, ServerConfig> = {};
  for (const [name, cfg] of Object.entries(raw)) {
    if (cfg && typeof cfg.command === "string" && cfg.command.trim() && cfg.enabled !== false && name !== "urdt-pd") {
      out[name] = cfg;
    }
  }
  return out;
}

/** Converts MCP tool-call content into text + images for the model and the chat. */
export function convertContent(result: Record<string, unknown>): ExternalResult {
  const content = (result.content as Array<Record<string, unknown>>) || [];
  const texts: string[] = [];
  const images: ImageData[] = [];
  for (const c of content) {
    if (c.type === "text") {
      texts.push(String(c.text ?? ""));
    } else if (c.type === "image" && typeof c.data === "string") {
      images.push({ mime: String(c.mimeType || "image/png"), data: c.data });
    } else if (c.type === "resource" && c.resource && typeof c.resource === "object") {
      const r = c.resource as { uri?: string; text?: string; mimeType?: string };
      texts.push(r.text ? `[${r.uri || "resource"}]\n${r.text}` : `[resource ${r.uri || ""} ${r.mimeType || ""}]`);
    } else if (c.type === "resource_link") {
      texts.push(`[link ${String(c.uri || "")}] ${String(c.name || "")}`);
    }
  }
  if (result.structuredContent && !texts.length) {
    texts.push(JSON.stringify(result.structuredContent, null, 2));
  }
  return { ok: result.isError !== true, text: texts.join("\n").slice(0, 40_000) || "(no text output)", images };
}

export class McpHub implements vscode.Disposable {
  private readonly clients = new Map<string, StdioClient>();
  private readonly toolCache = new Map<string, ExternalTool[]>();
  private readonly failures = new Map<string, string>();

  public dispose(): void {
    this.restart();
  }

  public restart(): void {
    for (const c of this.clients.values()) {
      c.stop();
    }
    this.clients.clear();
    this.toolCache.clear();
    this.failures.clear();
  }

  private client(name: string, cfg: ServerConfig): StdioClient {
    let c = this.clients.get(name);
    if (!c) {
      c = new StdioClient(name, cfg);
      this.clients.set(name, c);
    }
    return c;
  }

  /** Tools of every enabled server. A server that fails to start is skipped and reported in `failures`. */
  public async listTools(): Promise<ExternalTool[]> {
    if (!vscode.workspace.isTrusted) {
      return [];
    }
    const configs = readServerConfigs();
    const all: ExternalTool[] = [];
    await Promise.all(
      Object.entries(configs).map(async ([name, cfg]) => {
        if (this.toolCache.has(name)) {
          all.push(...(this.toolCache.get(name) as ExternalTool[]));
          return;
        }
        if (this.failures.has(name)) {
          return;
        }
        try {
          const tools: ExternalTool[] = [];
          let cursor: string | undefined;
          for (let page = 0; page < 10; page++) {
            const res = await this.client(name, cfg).request("tools/list", cursor ? { cursor } : {}, 60000);
            if (res.error) {
              throw new Error((res.error as { message?: string }).message || "tools/list failed");
            }
            const r = (res.result || {}) as { tools?: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }>; nextCursor?: string };
            for (const t of r.tools || []) {
              const q = qualifiedName(name, t.name);
              tools.push({
                server: name,
                name: t.name,
                qualified: q,
                spec: {
                  name: q,
                  description: `[${name} server] ${t.description || t.name}`.slice(0, 1024),
                  schema: { type: "object", properties: {}, ...(t.inputSchema || {}) },
                },
              });
            }
            cursor = r.nextCursor;
            if (!cursor) {
              break;
            }
          }
          this.toolCache.set(name, tools);
          all.push(...tools);
        } catch (err) {
          this.failures.set(name, err instanceof Error ? err.message : String(err));
          this.clients.get(name)?.stop();
          this.clients.delete(name);
        }
      })
    );
    return all;
  }

  public failureReport(): Record<string, string> {
    return Object.fromEntries(this.failures);
  }

  public async call(tool: ExternalTool, args: Record<string, unknown>, signal: AbortSignal): Promise<ExternalResult> {
    const cfg = readServerConfigs()[tool.server];
    if (!cfg) {
      return { ok: false, text: `Server "${tool.server}" is no longer configured.`, images: [] };
    }
    const timeout = Math.max(10, cfg.timeoutSec || 120) * 1000;
    const c = this.client(tool.server, cfg);
    const p = c.request("tools/call", { name: tool.name, arguments: args }, timeout);
    const aborted = new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(new Error("Stopped.")), { once: true }));
    const res = await Promise.race([p, aborted]);
    if (res.error) {
      return { ok: false, text: `Error from ${tool.server}: ${(res.error as { message?: string }).message || "unknown"}`, images: [] };
    }
    return convertContent((res.result || {}) as Record<string, unknown>);
  }
}
