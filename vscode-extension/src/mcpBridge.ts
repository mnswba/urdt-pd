import { ChildProcessWithoutNullStreams, spawn } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { resolveMcpServerScript, resolvePythonCommand } from "./mcpProvider";
import { getPrimaryWorkspaceRoot } from "./workspaceReader";

export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpToolResult {
  ok: boolean;
  text: string;
}

interface PendingCall {
  resolve: (value: Record<string, unknown>) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout;
}

/** MCP tools whose Python signature accepts `workspace_dir` (auto-injected backstage). */
const WORKSPACE_SCOPED_TOOLS = new Set([
  "get_project_state",
  "update_project_state",
  "log_decision",
  "search_datasheets",
  "rollup_bom_budget",
  "search_urdt_knowledge",
  "search_library",
]);

const CALL_TIMEOUT_MS = 20000;

/**
 * Long-lived JSON-RPC 2.0 stdio client for the zero-dependency URDT-PD Python MCP server
 * (`mcp-server/server.py` in the workspace, or `bundled/mcp-server/server.py` inside the VSIX).
 */
export class McpBridge implements vscode.Disposable {
  private child?: ChildProcessWithoutNullStreams;
  private buffer = "";
  private nextId = 1;
  private readonly pending = new Map<number, PendingCall>();
  private starting?: Promise<void>;
  private cachedTools: McpToolInfo[] | null = null;

  constructor(private readonly extensionPath: string) {}

  public get serverScript(): string | null {
    return resolveMcpServerScript(this.extensionPath);
  }

  public async listTools(): Promise<McpToolInfo[]> {
    if (this.cachedTools) {
      return this.cachedTools;
    }
    const res = await this.request("tools/list", {});
    const tools = ((res.result as { tools?: McpToolInfo[] } | undefined)?.tools || []).filter(
      (t) => typeof t.name === "string"
    );
    this.cachedTools = tools;
    return tools;
  }

  public async callTool(name: string, args: Record<string, unknown>): Promise<McpToolResult> {
    const tools = await this.listTools();
    if (!tools.some((t) => t.name === name)) {
      return { ok: false, text: JSON.stringify({ ok: false, error: `Unknown URDT tool: ${name}` }) };
    }
    const finalArgs: Record<string, unknown> = { ...args };
    const wsRoot = getPrimaryWorkspaceRoot();
    if (wsRoot && WORKSPACE_SCOPED_TOOLS.has(name) && !finalArgs.workspace_dir) {
      finalArgs.workspace_dir = wsRoot;
    }
    if (name === "search_library") {
      // Extra library folders from settings (e.g. a shared folder of standards or textbooks).
      const extra = vscode.workspace.getConfiguration("urdt-pd").get<string[]>("libraryFolders", []) || [];
      finalArgs.extra_folders = [...(Array.isArray(finalArgs.extra_folders) ? (finalArgs.extra_folders as string[]) : []), ...extra];
    }
    const res = await this.request("tools/call", { name, arguments: finalArgs });
    if (res.error) {
      const msg = (res.error as { message?: string }).message || "MCP error";
      return { ok: false, text: JSON.stringify({ ok: false, error: msg }) };
    }
    const result = (res.result || {}) as { content?: Array<{ text?: string }>; isError?: boolean };
    const text = result.content?.map((c) => c.text || "").join("\n") || "{}";
    return { ok: !result.isError, text };
  }

  /** Restart on workspace change so `server.py` resolution & cwd follow the open folder. */
  public restart(): void {
    this.stop();
    this.cachedTools = null;
  }

  public dispose(): void {
    this.stop();
  }

  private stop(): void {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error("URDT MCP server stopped."));
    }
    this.pending.clear();
    if (this.child) {
      this.child.removeAllListeners();
      try {
        this.child.kill();
      } catch {
        // already exited
      }
    }
    this.child = undefined;
    this.starting = undefined;
    this.buffer = "";
  }

  private async ensureStarted(): Promise<void> {
    if (this.child && this.child.exitCode === null) {
      return;
    }
    if (this.starting) {
      return this.starting;
    }
    this.starting = this.start().finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  private async start(): Promise<void> {
    const script = this.serverScript;
    if (!script) {
      throw new Error("URDT-PD MCP server (mcp-server/server.py) was not found in the workspace or bundle.");
    }
    const py = resolvePythonCommand();
    const wsRoot = getPrimaryWorkspaceRoot();
    const child = spawn(py.command, [...py.prefixArgs, script], {
      cwd: wsRoot && fs.existsSync(wsRoot) ? wsRoot : path.dirname(path.dirname(script)),
      env: { ...process.env, PYTHONIOENCODING: "utf-8", ...(wsRoot ? { URDT_WORKSPACE_ROOT: wsRoot } : {}) },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.child = child;
    this.buffer = "";

    child.stdout.setEncoding("utf-8");
    child.stdout.on("data", (chunk: string) => this.onStdout(chunk));
    child.stderr.on("data", () => {
      // Backstage only: Python warnings are never surfaced to the Frontstage chat.
    });
    const fail = (reason: string) => {
      for (const [, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(new Error(reason));
      }
      this.pending.clear();
      this.child = undefined;
    };
    child.on("error", (err) => fail(`Could not start Python for the URDT MCP server: ${err.message}`));
    child.on("exit", (code) => fail(`URDT MCP server exited (code ${code ?? "?"}).`));

    await this.rawRequest("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "urdt-pd-vscode", version: "0.8.0" },
    });
    this.child?.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  }

  private async request(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    await this.ensureStarted();
    return this.rawRequest(method, params);
  }

  private rawRequest(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const child = this.child;
    if (!child) {
      return Promise.reject(new Error("URDT MCP server is not running."));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`URDT MCP '${method}' timed out after ${CALL_TIMEOUT_MS / 1000}s.`));
      }, CALL_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  private onStdout(chunk: string): void {
    this.buffer += chunk;
    let nl = this.buffer.indexOf("\n");
    while (nl >= 0) {
      const line = this.buffer.slice(0, nl).trim();
      this.buffer = this.buffer.slice(nl + 1);
      if (line) {
        try {
          const msg = JSON.parse(line) as Record<string, unknown>;
          const id = typeof msg.id === "number" ? msg.id : -1;
          const p = this.pending.get(id);
          if (p) {
            clearTimeout(p.timer);
            this.pending.delete(id);
            p.resolve(msg);
          }
        } catch {
          // Ignore any non-JSON stdout noise.
        }
      }
      nl = this.buffer.indexOf("\n");
    }
  }
}

export interface VerifyHookResult {
  ran: boolean;
  exitCode: number;
  output: string;
}

/**
 * Runs `verifiers/auto_verify_hook.py <files...>` (workspace copy first, bundled fallback).
 * Exit code 2 = a deterministic URDT engineering invariant broke.
 */
export function runAutoVerifyHook(extensionPath: string, absFiles: string[]): Promise<VerifyHookResult> {
  const wsRoot = getPrimaryWorkspaceRoot();
  const candidates = [
    wsRoot ? path.join(wsRoot, "verifiers", "auto_verify_hook.py") : "",
    path.join(extensionPath, "bundled", "verifiers", "auto_verify_hook.py"),
  ].filter((p) => p && fs.existsSync(p));
  const hook = candidates[0];
  if (!hook) {
    return Promise.resolve({ ran: false, exitCode: 0, output: "auto_verify_hook.py not found." });
  }
  const py = resolvePythonCommand();
  return new Promise((resolve) => {
    let out = "";
    const child = spawn(py.command, [...py.prefixArgs, hook, ...absFiles], {
      cwd: wsRoot || path.dirname(path.dirname(hook)),
      env: { ...process.env, PYTHONIOENCODING: "utf-8" },
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      child.kill();
      resolve({ ran: true, exitCode: -1, output: out + "\n[timeout after 120s]" });
    }, 120000);
    child.stdout.on("data", (d: Buffer) => (out += d.toString("utf-8")));
    child.stderr.on("data", (d: Buffer) => (out += d.toString("utf-8")));
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ ran: false, exitCode: -1, output: err.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ ran: true, exitCode: code ?? -1, output: out.trim() });
    });
  });
}
