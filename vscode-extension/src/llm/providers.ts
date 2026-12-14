import Anthropic from "@anthropic-ai/sdk";
import * as vscode from "vscode";
import { AuthManager, ModelConnection } from "../authManager";
import { PROVIDERS } from "../types";
import { ImageData, ModelResult, Msg, ParsedCall, StopKind, StreamHooks, SystemPrompt, ToolSpec } from "./types";
import { getPref } from "../prefs";

/**
 * Streaming chat with native tool calling for every supported provider.
 *
 * Requests stream, so long answers never hit a fixed total timeout. Instead a watchdog aborts a
 * request only when the provider sends nothing at all for `idleTimeoutSec` seconds.
 */

export class StoppedError extends Error {
  constructor() {
    super("Stopped.");
    this.name = "StoppedError";
  }
}

export interface StreamRequest {
  conn: ModelConnection;
  auth: AuthManager;
  system: SystemPrompt;
  messages: Msg[];
  tools: ToolSpec[];
  hooks: StreamHooks;
  signal: AbortSignal;
  /** Disable tools for this call (used for summaries). */
  noTools?: boolean;
}

function cfg(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration("urdt-pd");
}

/** Aborts when the outer signal fires (user pressed Stop) or when the stream goes silent too long. */
class IdleWatch {
  public readonly ctrl = new AbortController();
  public reason: "" | "idle" | "stopped" = "";
  private timer?: NodeJS.Timeout;
  private readonly idleMs: number;
  private readonly onOuterAbort = () => {
    this.reason = "stopped";
    this.ctrl.abort();
  };

  constructor(private readonly outer: AbortSignal) {
    this.idleMs = Math.max(30, cfg().get<number>("requestIdleTimeoutSec", 180)) * 1000;
    if (outer.aborted) {
      this.onOuterAbort();
    } else {
      outer.addEventListener("abort", this.onOuterAbort);
    }
    this.touch();
  }

  public touch(): void {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.reason = "idle";
      this.ctrl.abort();
    }, this.idleMs);
  }

  public done(): void {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.outer.removeEventListener("abort", this.onOuterAbort);
  }

  /** Converts an abort into a clear error for the user. */
  public translate(err: unknown): Error {
    if (this.reason === "stopped") {
      return new StoppedError();
    }
    if (this.reason === "idle") {
      return new Error(`The model sent nothing for ${Math.round(this.idleMs / 1000)}s, so the request was cancelled. Try again, or raise "urdt-pd.requestIdleTimeoutSec".`);
    }
    return err instanceof Error ? err : new Error(String(err));
  }
}

export async function streamChat(req: StreamRequest): Promise<ModelResult> {
  const watch = new IdleWatch(req.signal);
  try {
    switch (req.conn.provider) {
      case "anthropic":
        return await streamAnthropic(req, watch);
      case "openai":
        return await streamOpenAiCompatible(req, watch, "https://api.openai.com/v1/chat/completions", {});
      case "openrouter":
        return await streamOpenAiCompatible(req, watch, "https://openrouter.ai/api/v1/chat/completions", {
          "HTTP-Referer": "https://github.com/mnswba/urdt-pd",
          "X-Title": "URDT-PD",
        });
      case "gemini":
        return await streamGemini(req, watch);
      case "ollama":
        return await streamOllama(req, watch);
      case "vscode-lm":
        return await streamVsCodeLm(req, watch);
      default:
        throw new Error(`Unsupported provider: ${String(req.conn.provider)}`);
    }
  } catch (err) {
    throw watch.translate(err);
  } finally {
    watch.done();
  }
}

async function requireKey(req: StreamRequest): Promise<string> {
  const key = await req.auth.getApiKey(req.conn.provider);
  if (!key) {
    throw new Error(`No ${PROVIDERS[req.conn.provider].shortLabel} API key saved yet. Click the model button under the chat box to add one (stored encrypted in VS Code SecretStorage).`);
  }
  return key;
}

function modelFor(req: StreamRequest): string {
  return req.conn.model || PROVIDERS[req.conn.provider].defaultModel;
}

function rawFor(m: Msg, provider: string): unknown {
  const raw = m.parts.find((p) => p.type === "raw" && p.provider === provider);
  return raw && raw.type === "raw" ? raw.value : undefined;
}

function textOf(m: Msg): string {
  return m.parts
    .filter((p): p is { type: "text"; text: string } => p.type === "text")
    .map((p) => p.text)
    .join("\n\n");
}

function safeParseArgs(raw: string): { args: Record<string, unknown>; error?: string } {
  if (!raw.trim()) {
    return { args: {} };
  }
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? { args: v as Record<string, unknown> } : { args: {}, error: "Arguments were not a JSON object." };
  } catch (err) {
    return { args: {}, error: err instanceof Error ? err.message : String(err) };
  }
}

let synthCounter = 0;
function synthId(prefix: string): string {
  synthCounter += 1;
  return `urdt_${prefix}_${Date.now().toString(36)}_${synthCounter}`;
}

// ---------------------------------------------------------------------------
// HTTP streaming helpers (Server-Sent Events and newline-delimited JSON)
// ---------------------------------------------------------------------------

async function postStream(url: string, headers: Record<string, string>, body: unknown, watch: IdleWatch): Promise<Response> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: watch.ctrl.signal,
  });
  if (!res.ok) {
    const raw = await res.text().catch(() => "");
    let msg = raw.slice(0, 400) || res.statusText;
    try {
      const j = JSON.parse(raw) as { error?: { message?: string } | string };
      msg = typeof j.error === "string" ? j.error : j.error?.message || msg;
    } catch {
      // keep raw text
    }
    throw new Error(`HTTP ${res.status}: ${msg}`);
  }
  if (!res.body) {
    throw new Error("The provider returned an empty response body.");
  }
  return res;
}

async function* readChunks(res: Response, watch: IdleWatch): AsyncGenerator<string> {
  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  const dec = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      const tail = dec.decode();
      if (tail) {
        yield tail;
      }
      return;
    }
    watch.touch();
    yield dec.decode(value, { stream: true });
  }
}

/** Yields the `data:` payload of each Server-Sent Event. */
export async function* sseData(chunks: AsyncIterable<string>): AsyncGenerator<string> {
  let buf = "";
  const flush = function* (block: string): Generator<string> {
    const data = block
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).replace(/^ /, ""));
    if (data.length) {
      yield data.join("\n");
    }
  };
  for await (const chunk of chunks) {
    buf = (buf + chunk).replace(/\r\n/g, "\n");
    let idx = buf.indexOf("\n\n");
    while (idx >= 0) {
      yield* flush(buf.slice(0, idx));
      buf = buf.slice(idx + 2);
      idx = buf.indexOf("\n\n");
    }
  }
  if (buf.trim()) {
    yield* flush(buf);
  }
}

/** Yields each line of a newline-delimited JSON stream. */
export async function* ndjsonLines(chunks: AsyncIterable<string>): AsyncGenerator<string> {
  let buf = "";
  for await (const chunk of chunks) {
    buf += chunk;
    let idx = buf.indexOf("\n");
    while (idx >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (line) {
        yield line;
      }
      idx = buf.indexOf("\n");
    }
  }
  if (buf.trim()) {
    yield buf.trim();
  }
}

// ---------------------------------------------------------------------------
// Anthropic Claude (official SDK, streaming, native tools, prompt caching)
// ---------------------------------------------------------------------------

const CLAUDE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

type ClaudeBlock = Record<string, unknown>;

function claudeImage(img: ImageData): ClaudeBlock | null {
  return CLAUDE_IMAGE_TYPES.has(img.mime) ? { type: "image", source: { type: "base64", media_type: img.mime, data: img.data } } : null;
}

export function toClaudeMessages(msgs: Msg[]): Array<{ role: "user" | "assistant"; content: ClaudeBlock[] }> {
  return msgs.map((m) => {
    if (m.role === "assistant") {
      const raw = rawFor(m, "anthropic");
      if (Array.isArray(raw)) {
        return { role: "assistant" as const, content: raw as ClaudeBlock[] };
      }
      const blocks: ClaudeBlock[] = [];
      for (const p of m.parts) {
        if (p.type === "text" && p.text.trim()) {
          blocks.push({ type: "text", text: p.text });
        } else if (p.type === "tool_call") {
          blocks.push({ type: "tool_use", id: p.id, name: p.name, input: p.args });
        }
      }
      return { role: "assistant" as const, content: blocks.length ? blocks : [{ type: "text", text: "(no reply)" }] };
    }
    const results: ClaudeBlock[] = [];
    const rest: ClaudeBlock[] = [];
    for (const p of m.parts) {
      if (p.type === "tool_result") {
        const content: ClaudeBlock[] = [{ type: "text", text: p.text || "(empty)" }];
        for (const img of p.images || []) {
          const b = claudeImage(img);
          if (b) {
            content.push(b);
          }
        }
        results.push({ type: "tool_result", tool_use_id: p.id, content, ...(p.isError ? { is_error: true } : {}) });
      } else if (p.type === "text" && p.text.trim()) {
        rest.push({ type: "text", text: p.text });
      } else if (p.type === "image") {
        const b = claudeImage(p);
        if (b) {
          rest.push(b);
        }
      }
    }
    const content = [...results, ...rest];
    return { role: "user" as const, content: content.length ? content : [{ type: "text", text: "(empty)" }] };
  });
}

/** Models whose request surface takes `output_config.effort` (Claude 4.7+ and the 5.x family). */
const CLAUDE_EFFORT_RE = /^claude-(fable|mythos|opus-5|sonnet-5|haiku-5|opus-4-[78])/;
/** Models for which server-side refusal fallbacks are enabled by default. */
const CLAUDE_FALLBACK_RE = /^claude-(fable-5-[12]|opus-5|opus-5-5|sonnet-5-5)$/;

/** Set when this account's API key cannot use Claude's server-side web tools; local web tools are used instead. */
let claudeServerWebUnavailable = false;
const LOCAL_WEB_TOOLS = new Set(["web_search", "web_fetch"]);

type ClaudeOut = { type: string; text?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; content?: unknown };

/** Summarises a server tool result block (web search hits, fetched page, server code) for the steps panel. */
export function summarizeServerResult(block: ClaudeOut | undefined): { output: string; ok: boolean } {
  if (!block) {
    return { output: "(no result returned)", ok: false };
  }
  const c = block.content as unknown;
  if (Array.isArray(c)) {
    const hits = c as Array<{ type?: string; title?: string; url?: string }>;
    const lines = hits.filter((h) => h.url).map((h, i) => `${i + 1}. ${h.title || h.url}\n   ${h.url}`);
    return { output: lines.length ? lines.join("\n") : "No results.", ok: true };
  }
  if (c && typeof c === "object") {
    const o = c as { type?: string; error_code?: string; url?: string; stdout?: string; return_code?: number };
    if (o.error_code) {
      return { output: `Error: ${o.error_code}`, ok: false };
    }
    if (o.url) {
      return { output: `Read ${o.url}`, ok: true };
    }
    if (typeof o.stdout === "string") {
      return { output: o.stdout.slice(0, 1500) || "(no output)", ok: o.return_code === undefined || o.return_code === 0 };
    }
  }
  return { output: JSON.stringify(c ?? {}).slice(0, 1500), ok: true };
}

/** "console" = Anthropic Console browser sign-in (`ant auth login`); the SDK finds the credential itself. */
export function anthropicUsesConsoleLogin(): boolean {
  return getPref<string>("anthropicAuth", "apiKey") === "console";
}

async function streamAnthropic(req: StreamRequest, watch: IdleWatch): Promise<ModelResult> {
  const consoleLogin = anthropicUsesConsoleLogin() && !(await req.auth.getApiKey("anthropic"));
  const key = consoleLogin ? "" : await requireKey(req);
  const model = modelFor(req);
  const client = consoleLogin ? new Anthropic({ maxRetries: 2 }) : new Anthropic({ apiKey: key, maxRetries: 2 });
  const effort = cfg().get<string>("claudeEffort", "high");
  const fallback = CLAUDE_FALLBACK_RE.test(model);
  const webOn = getPref<string>("webSearch", "on") !== "off";

  const attempt = async (useServerWeb: boolean) => {
    const body: Record<string, unknown> = {
      model,
      max_tokens: 64000,
      // The stable block (tools + team rules) is cached across turns; the lead block changes per engineer.
      system: [
        { type: "text", text: req.system.stable, cache_control: { type: "ephemeral" } },
        { type: "text", text: req.system.lead },
      ],
      messages: toClaudeMessages(req.messages),
      // Also cache the growing conversation so each tool round reuses the previous prefix.
      cache_control: { type: "ephemeral" },
    };
    if (!req.noTools && req.tools.length) {
      // Claude's own web search / fetch replace the local equivalents when available.
      const client_tools = req.tools
        .filter((t) => !(useServerWeb && LOCAL_WEB_TOOLS.has(t.name)))
        .map((t) => ({ name: t.name, description: t.description, input_schema: t.schema, eager_input_streaming: true }));
      const server = useServerWeb
        ? [
            { type: "web_search_20260318", name: "web_search", max_uses: 6 },
            { type: "web_fetch_20260318", name: "web_fetch", max_uses: 6 },
          ]
        : [];
      body.tools = [...client_tools, ...server];
    }
    if (CLAUDE_EFFORT_RE.test(model) && ["low", "medium", "high", "xhigh", "max"].includes(effort)) {
      body.output_config = { effort };
    }
    if (fallback) {
      body.betas = ["server-side-fallback-2026-07-01"];
      body.fallbacks = "default";
    }
    const stream = client.beta.messages.stream(body as unknown as Parameters<typeof client.beta.messages.stream>[0], {
      signal: watch.ctrl.signal,
    });
    stream.on("streamEvent", (ev: { type: string; content_block?: { type?: string; name?: string; id?: string } }) => {
      watch.touch();
      if (ev.type === "content_block_start") {
        const t = ev.content_block?.type;
        if (t === "thinking" || t === "redacted_thinking") {
          req.hooks.onThinking();
        } else if (t === "tool_use") {
          req.hooks.onToolInput(ev.content_block?.name || "tool");
        } else if (t === "server_tool_use") {
          req.hooks.onServerToolStart?.(String(ev.content_block?.id || ""), ev.content_block?.name || "web_search");
        }
      }
    });
    stream.on("text", (delta: string) => req.hooks.onText(delta));
    return stream.finalMessage();
  };

  const canUseServerWeb = webOn && !req.noTools && !claudeServerWebUnavailable && req.tools.some((t) => LOCAL_WEB_TOOLS.has(t.name));
  let msg;
  try {
    try {
      msg = await attempt(canUseServerWeb);
    } catch (err) {
      // Some accounts or models cannot use the server web tools: fall back to the local ones once.
      if (canUseServerWeb && err instanceof Anthropic.APIError && err.status === 400 && /web_(search|fetch)|server.?tool|code_execution/i.test(err.message)) {
        claudeServerWebUnavailable = true;
        msg = await attempt(false);
      } else {
        throw err;
      }
    }
  } catch (err) {
    if (err instanceof Anthropic.APIError && typeof err.status === "number") {
      throw new Error(`Claude API error ${err.status}: ${err.message}`);
    }
    if (consoleLogin && err instanceof Error && /credential|api key|auth/i.test(err.message)) {
      throw new Error("Anthropic Console sign-in not found. Run `ant auth login` in a terminal (or save an API key instead).");
    }
    throw err;
  }

  const blocks = msg.content as unknown as ClaudeOut[];
  const text = blocks
    .filter((b) => b.type === "text")
    .map((b) => b.text || "")
    .join("");
  const calls: ParsedCall[] = blocks
    .filter((b) => b.type === "tool_use")
    .map((b) => ({
      id: String(b.id),
      name: String(b.name),
      args: b.input && typeof b.input === "object" && !Array.isArray(b.input) ? (b.input as Record<string, unknown>) : {},
    }));
  const serverTools = blocks
    .filter((b) => b.type === "server_tool_use")
    .map((b) => {
      const result = blocks.find((r) => r.tool_use_id === b.id && r.type !== "tool_use");
      const sum = summarizeServerResult(result);
      return { id: String(b.id), name: String(b.name), input: (b.input as Record<string, unknown>) || {}, output: sum.output, ok: sum.ok };
    });
  const sr = String(msg.stop_reason || "");
  const stop: StopKind =
    sr === "tool_use" ? "tool_use"
    : sr === "pause_turn" ? "pause"
    : sr === "max_tokens" ? "max_tokens"
    : sr === "refusal" ? "refusal"
    : sr === "end_turn" || sr === "stop_sequence" ? "end"
    : calls.length ? "tool_use" : "other";
  // A refusal fallback is reported as a `fallback_message` entry in usage.iterations (not via `model`).
  const iterations = ((msg.usage as unknown as { iterations?: Array<{ type?: string; model?: string }> }).iterations || []) as Array<{ type?: string; model?: string }>;
  const fallbackModel = iterations.filter((it) => it.type === "fallback_message").pop()?.model;
  return { text, calls, stop, raw: msg.content, servedBy: fallbackModel, serverTools };
}

// ---------------------------------------------------------------------------
// OpenAI & OpenRouter (Chat Completions, streaming, function tools)
// ---------------------------------------------------------------------------

export function toOpenAiMessages(system: SystemPrompt, msgs: Msg[], provider: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [{ role: "system", content: `${system.stable}\n\n${system.lead}` }];
  for (const m of msgs) {
    if (m.role === "assistant") {
      const raw = rawFor(m, provider);
      if (raw && typeof raw === "object") {
        out.push(raw as Record<string, unknown>);
        continue;
      }
      const calls = m.parts.filter((p) => p.type === "tool_call");
      out.push({
        role: "assistant",
        content: textOf(m) || null,
        ...(calls.length
          ? {
              tool_calls: calls.map((c) =>
                c.type === "tool_call" ? { id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } } : {}
              ),
            }
          : {}),
      });
      continue;
    }
    const toolImages: ImageData[] = [];
    for (const p of m.parts) {
      if (p.type === "tool_result") {
        out.push({ role: "tool", tool_call_id: p.id, content: (p.isError ? "ERROR: " : "") + (p.text || "(empty)") });
        toolImages.push(...(p.images || []));
      }
    }
    const content: Array<Record<string, unknown>> = [];
    for (const p of m.parts) {
      if (p.type === "text" && p.text.trim()) {
        content.push({ type: "text", text: p.text });
      } else if (p.type === "image") {
        content.push({ type: "image_url", image_url: { url: `data:${p.mime};base64,${p.data}` } });
      }
    }
    if (toolImages.length) {
      content.push({ type: "text", text: "Images returned by the tools above:" });
      for (const img of toolImages) {
        content.push({ type: "image_url", image_url: { url: `data:${img.mime};base64,${img.data}` } });
      }
    }
    if (content.length) {
      out.push({ role: "user", content });
    }
  }
  return out;
}

async function streamOpenAiCompatible(req: StreamRequest, watch: IdleWatch, url: string, extraHeaders: Record<string, string>): Promise<ModelResult> {
  const key = await requireKey(req);
  const model = modelFor(req);
  const body: Record<string, unknown> = {
    model,
    stream: true,
    messages: toOpenAiMessages(req.system, req.messages, req.conn.provider),
  };
  if (!req.noTools && req.tools.length) {
    body.tools = req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.schema } }));
  }
  const res = await postStream(url, { Authorization: `Bearer ${key}`, ...extraHeaders }, body, watch);

  let text = "";
  let finish = "";
  const acc: Array<{ id: string; name: string; args: string }> = [];
  for await (const data of sseData(readChunks(res, watch))) {
    if (data === "[DONE]") {
      break;
    }
    let j: { choices?: Array<{ delta?: Record<string, unknown>; finish_reason?: string | null }>; error?: { message?: string } };
    try {
      j = JSON.parse(data);
    } catch {
      continue;
    }
    if (j.error) {
      throw new Error(j.error.message || "Provider stream error.");
    }
    const choice = j.choices?.[0];
    if (!choice) {
      continue;
    }
    const d = (choice.delta || {}) as {
      content?: string;
      reasoning?: string;
      reasoning_content?: string;
      tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }>;
    };
    if (d.reasoning || d.reasoning_content) {
      req.hooks.onThinking();
    }
    if (d.content) {
      text += d.content;
      req.hooks.onText(d.content);
    }
    for (const tc of d.tool_calls || []) {
      const i = tc.index ?? acc.length;
      const slot = (acc[i] ||= { id: "", name: "", args: "" });
      if (tc.id) {
        slot.id = tc.id;
      }
      if (tc.function?.name) {
        slot.name += tc.function.name;
        req.hooks.onToolInput(slot.name);
      }
      if (tc.function?.arguments) {
        slot.args += tc.function.arguments;
      }
    }
    if (choice.finish_reason) {
      finish = choice.finish_reason;
    }
  }
  const calls: ParsedCall[] = acc.filter(Boolean).map((s) => {
    const parsed = safeParseArgs(s.args);
    return { id: s.id || synthId("oa"), name: s.name, args: parsed.args, parseError: parsed.error };
  });
  const stop: StopKind = finish === "tool_calls" || calls.length ? "tool_use" : finish === "length" ? "max_tokens" : finish === "content_filter" ? "refusal" : "end";
  const raw = {
    role: "assistant",
    content: text || null,
    ...(calls.length ? { tool_calls: calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}),
  };
  return { text, calls, stop, raw };
}

// ---------------------------------------------------------------------------
// Google Gemini (streamGenerateContent SSE, function declarations)
// ---------------------------------------------------------------------------

const GEMINI_SCHEMA_KEYS = new Set(["type", "description", "enum", "properties", "required", "items", "format", "nullable", "minimum", "maximum"]);

/** Gemini accepts only an OpenAPI subset of JSON Schema. */
export function geminiSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) {
    return schema.map(geminiSchema);
  }
  if (!schema || typeof schema !== "object") {
    return schema;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
    if (!GEMINI_SCHEMA_KEYS.has(k)) {
      continue;
    }
    if (k === "properties" && v && typeof v === "object") {
      const props: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) {
        props[pk] = geminiSchema(pv);
      }
      out[k] = props;
    } else if (k === "items") {
      out[k] = geminiSchema(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function toGeminiContents(msgs: Msg[]): Array<Record<string, unknown>> {
  return msgs.map((m) => {
    if (m.role === "assistant") {
      const raw = rawFor(m, "gemini");
      if (raw && typeof raw === "object") {
        return raw as Record<string, unknown>;
      }
      const parts: Array<Record<string, unknown>> = [];
      for (const p of m.parts) {
        if (p.type === "text" && p.text.trim()) {
          parts.push({ text: p.text });
        } else if (p.type === "tool_call") {
          parts.push({ functionCall: { name: p.name, args: p.args, ...(p.id.startsWith("urdt_") ? {} : { id: p.id }) } });
        }
      }
      return { role: "model", parts: parts.length ? parts : [{ text: "(no reply)" }] };
    }
    const parts: Array<Record<string, unknown>> = [];
    for (const p of m.parts) {
      if (p.type === "tool_result") {
        parts.push({
          functionResponse: {
            name: p.name,
            ...(p.id.startsWith("urdt_") ? {} : { id: p.id }),
            response: p.isError ? { error: p.text } : { result: p.text },
          },
        });
        for (const img of p.images || []) {
          parts.push({ inlineData: { mimeType: img.mime, data: img.data } });
        }
      } else if (p.type === "text" && p.text.trim()) {
        parts.push({ text: p.text });
      } else if (p.type === "image") {
        parts.push({ inlineData: { mimeType: p.mime, data: p.data } });
      }
    }
    return { role: "user", parts: parts.length ? parts : [{ text: "(empty)" }] };
  });
}

async function streamGemini(req: StreamRequest, watch: IdleWatch): Promise<ModelResult> {
  const key = await requireKey(req);
  const model = modelFor(req);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
  const body: Record<string, unknown> = {
    systemInstruction: { parts: [{ text: `${req.system.stable}\n\n${req.system.lead}` }] },
    contents: toGeminiContents(req.messages),
    generationConfig: { maxOutputTokens: 32000 },
  };
  if (!req.noTools && req.tools.length) {
    body.tools = [{ functionDeclarations: req.tools.map((t) => ({ name: t.name, description: t.description, parameters: geminiSchema(t.schema) })) }];
  }
  const res = await postStream(url, { "x-goog-api-key": key }, body, watch);

  let text = "";
  let finish = "";
  let blocked = "";
  const rawParts: Array<Record<string, unknown>> = [];
  const calls: ParsedCall[] = [];
  for await (const data of sseData(readChunks(res, watch))) {
    let j: {
      candidates?: Array<{ content?: { parts?: Array<Record<string, unknown>> }; finishReason?: string }>;
      promptFeedback?: { blockReason?: string };
      error?: { message?: string };
    };
    try {
      j = JSON.parse(data);
    } catch {
      continue;
    }
    if (j.error) {
      throw new Error(j.error.message || "Gemini stream error.");
    }
    if (j.promptFeedback?.blockReason) {
      blocked = j.promptFeedback.blockReason;
    }
    const cand = j.candidates?.[0];
    for (const part of cand?.content?.parts || []) {
      if (part.thought === true) {
        req.hooks.onThinking();
        if (part.thoughtSignature) {
          rawParts.push(part);
        }
        continue;
      }
      rawParts.push(part);
      if (typeof part.text === "string") {
        text += part.text;
        req.hooks.onText(part.text);
      }
      const fc = part.functionCall as { name?: string; args?: Record<string, unknown>; id?: string } | undefined;
      if (fc && fc.name) {
        req.hooks.onToolInput(fc.name);
        calls.push({ id: fc.id || synthId("gem"), name: fc.name, args: fc.args || {} });
      }
    }
    if (cand?.finishReason) {
      finish = cand.finishReason;
    }
  }
  const refused = Boolean(blocked) || ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "RECITATION", "SPII"].includes(finish);
  const stop: StopKind = calls.length ? "tool_use" : refused ? "refusal" : finish === "MAX_TOKENS" ? "max_tokens" : "end";
  return { text, calls, stop, raw: { role: "model", parts: rawParts.length ? rawParts : [{ text: text || "(no reply)" }] } };
}

// ---------------------------------------------------------------------------
// Local Ollama (/api/chat NDJSON stream, tools)
// ---------------------------------------------------------------------------

function toOllamaMessages(system: SystemPrompt, msgs: Msg[]): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [{ role: "system", content: `${system.stable}\n\n${system.lead}` }];
  for (const m of msgs) {
    if (m.role === "assistant") {
      const raw = rawFor(m, "ollama");
      if (raw && typeof raw === "object") {
        out.push(raw as Record<string, unknown>);
        continue;
      }
      const calls = m.parts.filter((p) => p.type === "tool_call");
      out.push({
        role: "assistant",
        content: textOf(m),
        ...(calls.length ? { tool_calls: calls.map((c) => (c.type === "tool_call" ? { function: { name: c.name, arguments: c.args } } : {})) } : {}),
      });
      continue;
    }
    const toolImages: string[] = [];
    for (const p of m.parts) {
      if (p.type === "tool_result") {
        out.push({ role: "tool", content: (p.isError ? "ERROR: " : "") + p.text, tool_name: p.name });
        toolImages.push(...(p.images || []).map((i) => i.data));
      }
    }
    const text = textOf(m);
    const images = [...m.parts.filter((p) => p.type === "image").map((p) => (p.type === "image" ? p.data : "")), ...toolImages];
    if (text || images.length) {
      out.push({ role: "user", content: text || "Images returned by the tools above.", ...(images.length ? { images } : {}) });
    }
  }
  return out;
}

async function streamOllama(req: StreamRequest, watch: IdleWatch): Promise<ModelResult> {
  const model = req.conn.model;
  if (!model) {
    throw new Error("No Ollama model selected. Click the model button under the chat box, press Detect Models and pick one.");
  }
  const body: Record<string, unknown> = { model, stream: true, messages: toOllamaMessages(req.system, req.messages) };
  if (!req.noTools && req.tools.length) {
    body.tools = req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.schema } }));
  }
  const res = await postStream(`${req.conn.ollamaBaseUrl}/api/chat`, {}, body, watch);
  let text = "";
  let doneReason = "";
  const calls: ParsedCall[] = [];
  for await (const line of ndjsonLines(readChunks(res, watch))) {
    let j: { message?: { content?: string; thinking?: string; tool_calls?: Array<{ function?: { name?: string; arguments?: unknown } }> }; done?: boolean; done_reason?: string; error?: string };
    try {
      j = JSON.parse(line);
    } catch {
      continue;
    }
    if (j.error) {
      throw new Error(j.error);
    }
    if (j.message?.thinking) {
      req.hooks.onThinking();
    }
    if (j.message?.content) {
      text += j.message.content;
      req.hooks.onText(j.message.content);
    }
    for (const tc of j.message?.tool_calls || []) {
      const name = tc.function?.name || "";
      const a = tc.function?.arguments;
      const parsed = typeof a === "string" ? safeParseArgs(a) : { args: (a as Record<string, unknown>) || {} };
      req.hooks.onToolInput(name);
      calls.push({ id: synthId("oll"), name, args: parsed.args, parseError: "error" in parsed ? parsed.error : undefined });
    }
    if (j.done) {
      doneReason = j.done_reason || "";
    }
  }
  const stop: StopKind = calls.length ? "tool_use" : doneReason === "length" ? "max_tokens" : "end";
  const raw = { role: "assistant", content: text, ...(calls.length ? { tool_calls: calls.map((c) => ({ function: { name: c.name, arguments: c.args } })) } : {}) };
  return { text, calls, stop, raw };
}

// ---------------------------------------------------------------------------
// VS Code Language Model API (Copilot and other signed-in models)
// ---------------------------------------------------------------------------

function vsImagePart(img: ImageData): unknown | null {
  const ctor = (vscode as unknown as { LanguageModelDataPart?: { image?: (data: Uint8Array, mime: string) => unknown } }).LanguageModelDataPart;
  if (ctor && typeof ctor.image === "function") {
    return ctor.image(Buffer.from(img.data, "base64"), img.mime);
  }
  return null;
}

async function streamVsCodeLm(req: StreamRequest, watch: IdleWatch): Promise<ModelResult> {
  if (!vscode.lm || typeof vscode.lm.selectChatModels !== "function") {
    throw new Error("The VS Code Language Model API is not available in this editor.");
  }
  const all = await vscode.lm.selectChatModels({});
  if (all.length === 0) {
    throw new Error("No VS Code language model is available. Sign in to GitHub Copilot (or another provider), or pick a different provider with the model button under the chat box.");
  }
  const want = req.conn.model;
  const chosen = (want && all.find((m) => m.id === want || m.family === want || m.name === want)) || all[0];

  const messages: vscode.LanguageModelChatMessage[] = [
    vscode.LanguageModelChatMessage.User(`[SYSTEM INSTRUCTIONS - follow strictly]\n${req.system.stable}\n\n${req.system.lead}\n[END SYSTEM INSTRUCTIONS]`),
  ];
  for (const m of req.messages) {
    if (m.role === "assistant") {
      const parts: Array<vscode.LanguageModelTextPart | vscode.LanguageModelToolCallPart> = [];
      for (const p of m.parts) {
        if (p.type === "text" && p.text.trim()) {
          parts.push(new vscode.LanguageModelTextPart(p.text));
        } else if (p.type === "tool_call") {
          parts.push(new vscode.LanguageModelToolCallPart(p.id, p.name, p.args));
        }
      }
      messages.push(vscode.LanguageModelChatMessage.Assistant(parts.length ? parts : "(no reply)"));
      continue;
    }
    const parts: unknown[] = [];
    let skippedImages = 0;
    for (const p of m.parts) {
      if (p.type === "tool_result") {
        parts.push(new vscode.LanguageModelToolResultPart(p.id, [new vscode.LanguageModelTextPart((p.isError ? "ERROR: " : "") + (p.text || "(empty)"))]));
        for (const img of p.images || []) {
          const ip = vsImagePart(img);
          if (ip) {
            parts.push(ip);
          } else {
            skippedImages++;
          }
        }
      } else if (p.type === "text" && p.text.trim()) {
        parts.push(new vscode.LanguageModelTextPart(p.text));
      } else if (p.type === "image") {
        const ip = vsImagePart(p);
        if (ip) {
          parts.push(ip);
        } else {
          skippedImages++;
        }
      }
    }
    if (skippedImages) {
      parts.push(new vscode.LanguageModelTextPart(`(${skippedImages} image(s) could not be sent: this VS Code version cannot pass images to the model.)`));
    }
    messages.push(vscode.LanguageModelChatMessage.User((parts.length ? parts : "(empty)") as vscode.LanguageModelTextPart[]));
  }

  const cts = new vscode.CancellationTokenSource();
  const onAbort = () => cts.cancel();
  watch.ctrl.signal.addEventListener("abort", onAbort);
  try {
    const options: vscode.LanguageModelChatRequestOptions = { justification: "URDT-PD engineering chat" };
    if (!req.noTools && req.tools.length) {
      options.tools = req.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.schema }));
    }
    const resp = await chosen.sendRequest(messages, options, cts.token);
    let text = "";
    const calls: ParsedCall[] = [];
    for await (const part of resp.stream) {
      watch.touch();
      if (watch.ctrl.signal.aborted) {
        throw new Error("aborted");
      }
      if (part instanceof vscode.LanguageModelTextPart) {
        text += part.value;
        req.hooks.onText(part.value);
      } else if (part instanceof vscode.LanguageModelToolCallPart) {
        req.hooks.onToolInput(part.name);
        const input = part.input as Record<string, unknown>;
        calls.push({ id: part.callId, name: part.name, args: input && typeof input === "object" ? input : {} });
      }
    }
    if (watch.ctrl.signal.aborted) {
      throw new Error("aborted");
    }
    return { text, calls, stop: calls.length ? "tool_use" : "end", servedBy: chosen.id };
  } finally {
    watch.ctrl.signal.removeEventListener("abort", onAbort);
    cts.dispose();
  }
}

// ---------------------------------------------------------------------------
// Model listing & connection test (used by the model picker)
// ---------------------------------------------------------------------------

async function getJson(url: string, headers: Record<string, string>, timeoutMs: number): Promise<Record<string, unknown>> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    const raw = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${raw.slice(0, 200)}`);
    }
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } finally {
    clearTimeout(t);
  }
}

const OPENAI_NON_CHAT = /(image|realtime|transcribe|tts|audio|embedding|moderation|whisper|search|live|cyber|rosalind|translate|dall-e|sora)/i;

export async function detectModels(provider: ModelConnection["provider"], ollamaBaseUrl: string, apiKey = ""): Promise<string[]> {
  if (provider === "ollama") {
    const data = await getJson(`${ollamaBaseUrl.replace(/\/+$/, "")}/api/tags`, {}, 6000);
    return ((data.models as Array<{ name?: string }>) || []).map((m) => m.name || "").filter(Boolean);
  }
  if (provider === "vscode-lm") {
    if (!vscode.lm || typeof vscode.lm.selectChatModels !== "function") {
      return [];
    }
    return (await vscode.lm.selectChatModels({})).map((m) => m.id);
  }
  const suggestions = [...PROVIDERS[provider].modelSuggestions];
  try {
    let live: string[] = [];
    if (provider === "anthropic" && apiKey) {
      const data = await getJson("https://api.anthropic.com/v1/models?limit=100", { "x-api-key": apiKey, "anthropic-version": "2023-06-01" }, 10000);
      live = ((data.data as Array<{ id?: string }>) || []).map((m) => m.id || "");
    } else if (provider === "openai" && apiKey) {
      const data = await getJson("https://api.openai.com/v1/models", { Authorization: `Bearer ${apiKey}` }, 10000);
      live = ((data.data as Array<{ id?: string; created?: number }>) || [])
        .filter((m) => /^gpt-/i.test(m.id || "") && !OPENAI_NON_CHAT.test(m.id || ""))
        .sort((a, b) => (b.created || 0) - (a.created || 0))
        .map((m) => m.id || "");
    } else if (provider === "gemini" && apiKey) {
      const data = await getJson("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { "x-goog-api-key": apiKey }, 10000);
      live = ((data.models as Array<{ name?: string; supportedGenerationMethods?: string[] }>) || [])
        .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
        .map((m) => (m.name || "").replace(/^models\//, ""));
    } else if (provider === "openrouter") {
      const data = await getJson("https://openrouter.ai/api/v1/models", {}, 10000);
      live = ((data.data as Array<{ id?: string; created?: number; architecture?: { output_modalities?: string[] } }>) || [])
        .filter((m) => (m.architecture?.output_modalities || ["text"]).join(",") === "text")
        .sort((a, b) => (b.created || 0) - (a.created || 0))
        .map((m) => m.id || "");
    }
    live = live.filter(Boolean);
    if (live.length === 0) {
      return suggestions;
    }
    return [...suggestions.filter((s) => live.includes(s) || s === "openrouter/auto"), ...live.filter((m) => !suggestions.includes(m))];
  } catch {
    return suggestions;
  }
}

export async function testConnection(auth: AuthManager, conn: ModelConnection): Promise<{ ok: boolean; message: string }> {
  const ctrl = new AbortController();
  try {
    let reply = "";
    const res = await streamChat({
      conn,
      auth,
      system: { stable: "You are a connection health check.", lead: "Reply with exactly: URDT-PD READY" },
      messages: [{ role: "user", parts: [{ type: "text", text: "ping" }] }],
      tools: [],
      noTools: true,
      signal: ctrl.signal,
      hooks: { onText: (d) => (reply += d), onThinking: () => undefined, onToolInput: () => undefined },
    });
    const preview = (res.text || reply).trim().slice(0, 60) || "(empty reply)";
    const label = `${PROVIDERS[conn.provider].shortLabel}${conn.model ? " · " + conn.model : ""}`;
    return { ok: true, message: `Connected to ${label}: replied "${preview}".` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}
