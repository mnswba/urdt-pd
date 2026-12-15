/* Offline tests for the URDT-PD agent. Bundled with esbuild (the `vscode` module is aliased to a stub). */
import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { buildHistory, checkScopeFirewall, PROCESS_SKILLS, runAgentTurn, toolLogLine, verificationFor } from "../src/agent/engine";
import { PermissionBroker } from "../src/agent/permissions";
import { routeMessage } from "../src/agent/router";
import { SessionStore } from "../src/agent/sessions";
import { buildToolSpecs, DiffPreviewProvider, globToRegExp, LOCAL_TOOLS, POWERSHELL_SCRIPTS, runTool, validateArgs } from "../src/agent/tools";
import { AuthManager } from "../src/authManager";
import { geminiSchema, ndjsonLines, sseData, streamChat, toClaudeMessages, toOpenAiMessages } from "../src/llm/providers";
import { Msg } from "../src/llm/types";
import { McpBridge } from "../src/mcpBridge";
import { htmlToText, parseArxiv, parseDuckDuckGo, rankHits, sourceTier } from "../src/agent/webImage";
import { LessonStore } from "../src/agent/lessons";
import { isCorrect, parseAnswer, reportMarkdown } from "../src/agent/benchmark";
import { getPref, initPrefs, setPref } from "../src/prefs";
import { McpHub, qualifiedName, convertContent } from "../src/mcp/hub";
import { ReadOnlyBroker } from "../src/agent/permissions";
import { checkTurn, toRegExp } from "../src/agent/skilltests";
import { countFindings } from "../src/agent/review";
import { categoryOf } from "../src/agent/tools";
import { ChatSession, ChatTurn, ENGINEERS, ToolTrace } from "../src/types";

const stub = vscode as unknown as { __config: Record<string, unknown>; __state: { workspaceRoot: string | null; trusted: boolean } };
// The bundle runs from test/.out/, so the extension folder is two levels up.
const EXT_PATH = path.resolve(__dirname, "..", "..");

type Test = { name: string; fn: () => Promise<void> | void };
const tests: Test[] = [];
function test(name: string, fn: Test["fn"]): void {
  tests.push({ name, fn });
}

async function* chunks(parts: string[]): AsyncGenerator<string> {
  for (const p of parts) {
    yield p;
  }
}

function memento(): vscode.Memento {
  const m = new Map<string, unknown>();
  return {
    get: (k: string, d?: unknown) => (m.has(k) ? m.get(k) : d),
    update: async (k: string, v: unknown) => {
      m.set(k, v);
    },
    keys: () => [...m.keys()],
  } as unknown as vscode.Memento;
}

function tempWorkspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "urdt-test-"));
  stub.__state.workspaceRoot = dir;
  return dir;
}

// ---------------------------------------------------------------------------
// Routing: only the owner answers
// ---------------------------------------------------------------------------

test("router sends each question to the owning engineer", () => {
  const cases: Array<[string, string]> = [
    ["which CAD is better to design this robot?", "ABDUL"],
    ["A steel I-beam is simply supported over 4 m with a 12 kN load at midspan. Find the max bending stress.", "ABDUL"],
    ["Create a ppt file for concept of robot dog development", "ROBIN"],
    ["Can a 6S LiPo battery feed my Jetson through a buck regulator?", "ALAN"],
    ["Write the ESP32 firmware for the CAN watchdog", "WADE"],
    ["What tolerance should the bearing bore have on a 3D printed part?", "LEO"],
    ["Draft a test plan for the leg actuator", "MANDY"],
    ["We need a 5-why root cause for the field failure", "Dr. DU"],
    ["Update the ICD and raise an ECR for the new interface", "NASH"],
    ["what is your capability?", "ROBIN"],
  ];
  for (const [q, want] of cases) {
    assert.strictEqual(routeMessage(q).engineer.name, want, `"${q}" → ${routeMessage(q).engineer.name}, expected ${want}`);
  }
});

test("router honours mentions, pins and follow-ups", () => {
  assert.strictEqual(routeMessage("@ALAN what about the beam stress?").engineer.name, "ALAN");
  assert.strictEqual(routeMessage("LEO, can you check this bracket?").engineer.name, "LEO");
  assert.strictEqual(routeMessage("@dr du please freeze the release").engineer.name, "Dr. DU");
  assert.strictEqual(routeMessage("@all what can you do?").engineer.name, "ROBIN");
  assert.strictEqual(routeMessage("I want to build a robot dog.", { previous: "LEO" }).engineer.name, "ROBIN", "new idea goes to intake");
  assert.strictEqual(routeMessage("Help me design a new drone frame", { previous: "ALAN" }).engineer.name, "ROBIN");
  assert.strictEqual(routeMessage("anything", { pinned: "WADE" }).engineer.name, "WADE");
  assert.strictEqual(routeMessage("yes, go ahead", { previous: "ABDUL" }).engineer.name, "ABDUL");
  assert.strictEqual(routeMessage("its correct. who did calculation?", { previous: "ABDUL" }).engineer.name, "ABDUL");
});

test("scope firewall blocks off-topic but not engineering", () => {
  assert.ok(checkScopeFirewall("give me a pasta recipe").blocked);
  assert.ok(!checkScopeFirewall("recipe for a 3d print enclosure").blocked);
});

// ---------------------------------------------------------------------------
// Honesty: tool logs and the verification badge
// ---------------------------------------------------------------------------

test("verification badge reflects what actually ran", () => {
  const solver: ToolTrace = { id: "1", name: "calc_cantilever_stress", title: "", category: "solver", input: {}, output: "{}", ok: true, durationMs: 5 };
  assert.strictEqual(verificationFor("Stress is 17.6 MPa", [solver]), "solver");
  assert.strictEqual(verificationFor("Stress is 17.6 MPa", []), "unchecked-numbers");
  assert.strictEqual(verificationFor("Use Onshape for the assembly.", []), "none");
  assert.strictEqual(verificationFor("Stress is 17.6 MPa", [{ ...solver, ok: false }]), "unchecked-numbers");
});

test("history carries a tool log on every reply and respects the budget", () => {
  const turns: ChatTurn[] = [
    { id: "u1", role: "user", content: "first question", timestamp: "" },
    { id: "a1", role: "assistant", content: "first answer", timestamp: "", tools: [] },
    { id: "x", role: "alert", content: "network error", timestamp: "" },
    { id: "u2", role: "user", content: "second", contextNote: "<project_memory>{}</project_memory>", timestamp: "" },
    {
      id: "a2",
      role: "assistant",
      content: "Stress is 26 MPa",
      timestamp: "",
      tools: [{ id: "t", name: "calc_cantilever_stress", title: "", category: "solver", input: { force_n: 40 }, output: '{"stress_mpa":26}', ok: true, durationMs: 3 }],
    },
  ];
  const { msgs, firstKept } = buildHistory(turns, 100_000);
  assert.strictEqual(firstKept, 0);
  assert.deepStrictEqual(msgs.map((m) => m.role), ["user", "assistant", "user", "assistant"]);
  const a1 = (msgs[1].parts[0] as { text: string }).text;
  assert.ok(a1.includes("[Tool log for this reply: no tools ran.]"));
  const a2 = (msgs[3].parts[0] as { text: string }).text;
  assert.ok(a2.includes("calc_cantilever_stress") && a2.includes("ok"));
  assert.ok((msgs[2].parts[0] as { text: string }).text.startsWith("<project_memory>"));
  const small = buildHistory(turns, 60);
  assert.ok(small.firstKept > 0, "older turns dropped under a tight budget");
  assert.strictEqual(small.msgs[0].role, "user", "history always starts with a user message");
  assert.ok(toolLogLine([{ id: "d", name: "run_command", title: "", category: "command", input: {}, output: "", ok: false, durationMs: 0, approval: "denied" }]).includes("no tools ran"));
});

// ---------------------------------------------------------------------------
// Wire formats
// ---------------------------------------------------------------------------

test("SSE and NDJSON parsers handle split chunks", async () => {
  const got: string[] = [];
  for await (const d of sseData(chunks(["data: {\"a\":1}\n", "\ndata: {\"b\"", ":2}\n\nevent: x\ndata: [DONE]\n\n"]))) {
    got.push(d);
  }
  assert.deepStrictEqual(got, ['{"a":1}', '{"b":2}', "[DONE]"]);
  const lines: string[] = [];
  for await (const l of ndjsonLines(chunks(['{"x":1}\n{"y"', ":2}\n", '{"z":3}']))) {
    lines.push(l);
  }
  assert.deepStrictEqual(lines, ['{"x":1}', '{"y":2}', '{"z":3}']);
});

test("Claude messages: tool results first, images attached, raw content replayed", () => {
  const raw = [{ type: "thinking", thinking: "", signature: "sig" }, { type: "tool_use", id: "t1", name: "x", input: {} }];
  const msgs: Msg[] = [
    { role: "user", parts: [{ type: "text", text: "hi" }, { type: "image", mime: "image/png", data: "AAA" }] },
    { role: "assistant", parts: [{ type: "tool_call", id: "t1", name: "x", args: {} }, { type: "raw", provider: "anthropic", value: raw }] },
    { role: "user", parts: [{ type: "tool_result", id: "t1", name: "x", text: "done", images: [{ mime: "image/png", data: "BBB" }] }] },
  ];
  const out = toClaudeMessages(msgs);
  assert.strictEqual(out[0].content[1].type, "image");
  assert.strictEqual(out[1].content, raw, "thinking blocks are passed back unchanged");
  const tr = out[2].content[0] as { type: string; tool_use_id: string; content: Array<{ type: string }> };
  assert.strictEqual(tr.type, "tool_result");
  assert.strictEqual(tr.tool_use_id, "t1");
  assert.deepStrictEqual(tr.content.map((c) => c.type), ["text", "image"]);
});

test("OpenAI messages: tool role results and tool images as a user message", () => {
  const msgs: Msg[] = [
    { role: "user", parts: [{ type: "text", text: "hi" }] },
    { role: "assistant", parts: [{ type: "tool_call", id: "c1", name: "take_screenshot", args: {} }] },
    { role: "user", parts: [{ type: "tool_result", id: "c1", name: "take_screenshot", text: "ok", images: [{ mime: "image/png", data: "QQ" }] }] },
  ];
  const out = toOpenAiMessages({ stable: "S", lead: "L" }, msgs, "openai");
  assert.strictEqual(out[0].role, "system");
  assert.strictEqual((out[2].tool_calls as unknown[]).length, 1);
  assert.strictEqual(out[3].role, "tool");
  assert.strictEqual(out[4].role, "user");
});

test("Gemini schema keeps only supported keywords", () => {
  const s = geminiSchema({ type: "object", additionalProperties: false, properties: { a: { type: "string", default: "x", enum: ["x"] } }, required: ["a"] }) as Record<string, unknown>;
  assert.ok(!("additionalProperties" in s));
  assert.deepStrictEqual((s.properties as Record<string, unknown>).a, { type: "string", enum: ["x"] });
});

test("argument validation and globs", () => {
  const spec = LOCAL_TOOLS.find((t) => t.name === "run_command")!;
  assert.match(validateArgs(spec.schema, {}), /Missing required/);
  assert.match(validateArgs(spec.schema, { command: 5 }), /should be string/);
  assert.strictEqual(validateArgs(spec.schema, { command: "dir" }), "");
  assert.ok(globToRegExp("*.step").test("cad/leg/femur.step"));
  assert.ok(globToRegExp("docs/**/*.md").test("docs/a/b/c.md"));
  assert.ok(!globToRegExp("*.md").test("notes.mdx"));
});

// ---------------------------------------------------------------------------
// Tools and permissions on a real temporary folder
// ---------------------------------------------------------------------------

const testCtx = { secrets: { get: async (k: string) => (k.endsWith("openai") ? "sk-openai-test" : undefined), store: async () => undefined, delete: async () => undefined } } as unknown as vscode.ExtensionContext;

function ctxFor(ws: string, broker: PermissionBroker, mcp: McpBridge) {
  return {
    auth: new AuthManager(testCtx),
    wsRoot: ws,
    engineer: ENGINEERS[2],
    broker,
    mcp,
    preview: new DiffPreviewProvider(),
    extensionPath: EXT_PATH,
    imagesDir: path.join(ws, ".images"),
    signal: new AbortController().signal,
  };
}

test("write_file asks first, writes after Allow, and is refused after Deny", async () => {
  const ws = tempWorkspace();
  stub.__config.permissionMode = "ask";
  let broker!: PermissionBroker;
  const decisions: Array<"once" | "deny"> = ["once", "deny"];
  broker = new PermissionBroker(() => {
    const p = broker.pendingList[0];
    if (p) {
      setTimeout(() => broker.resolve(p.id, decisions.shift() || "deny"), 0);
    }
  });
  const mcp = new McpBridge(EXT_PATH);
  const spec = LOCAL_TOOLS.find((t) => t.name === "write_file");
  const ok = await runTool({ id: "w1", name: "write_file", args: { path: "notes/plan.md", content: "hello" } }, spec, ctxFor(ws, broker, mcp));
  assert.ok(ok.ok, ok.text);
  assert.strictEqual(ok.approval, "once");
  assert.strictEqual(fs.readFileSync(path.join(ws, "notes", "plan.md"), "utf-8"), "hello");
  const denied = await runTool({ id: "w2", name: "write_file", args: { path: "notes/other.md", content: "x" } }, spec, ctxFor(ws, broker, mcp));
  assert.ok(!denied.ok);
  assert.strictEqual(denied.approval, "denied");
  assert.ok(!fs.existsSync(path.join(ws, "notes", "other.md")));
  mcp.dispose();
});

test("reads inside the project need no approval; Restricted Mode blocks commands", async () => {
  const ws = tempWorkspace();
  fs.writeFileSync(path.join(ws, "a.txt"), "line one\nline two\n");
  const broker = new PermissionBroker(() => assert.fail("should not ask"));
  const mcp = new McpBridge(EXT_PATH);
  const read = await runTool({ id: "r", name: "read_file", args: { path: "a.txt" } }, LOCAL_TOOLS.find((t) => t.name === "read_file"), ctxFor(ws, broker, mcp));
  assert.ok(read.ok && read.text.includes("line two"));
  stub.__state.trusted = false;
  const cmd = await runTool({ id: "c", name: "run_command", args: { command: "echo hi" } }, LOCAL_TOOLS.find((t) => t.name === "run_command"), ctxFor(ws, broker, mcp));
  stub.__state.trusted = true;
  assert.strictEqual(cmd.approval, "blocked");
  mcp.dispose();
});

test("run_command runs after approval and reports the exit code", async () => {
  const ws = tempWorkspace();
  stub.__config.permissionMode = "bypass";
  const broker = new PermissionBroker(() => undefined);
  const mcp = new McpBridge(EXT_PATH);
  const r = await runTool({ id: "c", name: "run_command", args: { command: "echo urdt-ok" } }, LOCAL_TOOLS.find((t) => t.name === "run_command"), ctxFor(ws, broker, mcp));
  stub.__config.permissionMode = "ask";
  assert.ok(r.ok, r.text);
  assert.match(r.text, /Exit code 0/);
  assert.match(r.text, /urdt-ok/);
  mcp.dispose();
});

test("Gate 2 lock still blocks LEO/ALAN fabrication files", async () => {
  const ws = tempWorkspace();
  stub.__config.permissionMode = "bypass";
  const broker = new PermissionBroker(() => undefined);
  const mcp = new McpBridge(EXT_PATH);
  const ctx = { ...ctxFor(ws, broker, mcp), engineer: ENGINEERS.find((e) => e.name === "LEO")! };
  const r = await runTool({ id: "g", name: "write_file", args: { path: "cad/leg.step", content: "x" } }, LOCAL_TOOLS.find((t) => t.name === "write_file"), ctx);
  stub.__config.permissionMode = "ask";
  assert.strictEqual(r.approval, "blocked");
  assert.match(r.text, /Gate 2/);
  mcp.dispose();
});

test("hand_off returns the new owner", async () => {
  const ws = tempWorkspace();
  const broker = new PermissionBroker(() => undefined);
  const mcp = new McpBridge(EXT_PATH);
  const r = await runTool({ id: "h", name: "hand_off", args: { engineer: "ALAN", reason: "battery sizing" } }, LOCAL_TOOLS.find((t) => t.name === "hand_off"), ctxFor(ws, broker, mcp));
  assert.strictEqual(r.handoff?.engineer.name, "ALAN");
  mcp.dispose();
});

test("sessions: create, save, bookmark, list, migrate legacy history", () => {
  const m = memento();
  void m.update("urdt-pd.chatHistory.v040", [{ id: "1", role: "user", content: "old question", timestamp: "2026-12-11T03:48:22.358Z" }]);
  const store = new SessionStore(m);
  assert.strictEqual(store.list().length, 1, "legacy chat migrated");
  assert.strictEqual(store.list()[0].title, "old question");
  const s = store.create();
  store.save(s);
  assert.strictEqual(store.list().length, 1, "empty sessions are not saved");
  s.turns.push({ id: "u", role: "user", content: "new", timestamp: "" });
  s.title = "new";
  s.bookmarked = true;
  store.save(s);
  assert.strictEqual(store.list().filter((x) => x.bookmarked).length, 1);
  store.delete(s.id);
  assert.strictEqual(store.list().length, 1);
});

// ---------------------------------------------------------------------------
// Full agent turn against a simulated Claude stream and the real Python solver
// ---------------------------------------------------------------------------

function sse(events: Array<Record<string, unknown>>): Response {
  const body = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream", "request-id": "req_test" } });
}

function claudeReply(blocks: Array<Record<string, unknown>>, stop: string): Response {
  const events: Array<Record<string, unknown>> = [
    { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } },
  ];
  blocks.forEach((b, index) => {
    if (b.type === "text") {
      events.push({ type: "content_block_start", index, content_block: { type: "text", text: "" } });
      events.push({ type: "content_block_delta", index, delta: { type: "text_delta", text: b.text } });
    } else if (b.type === "thinking") {
      events.push({ type: "content_block_start", index, content_block: { type: "thinking", thinking: "", signature: "" } });
      events.push({ type: "content_block_delta", index, delta: { type: "signature_delta", signature: "sig-abc" } });
    } else if (b.type === "tool_use") {
      events.push({ type: "content_block_start", index, content_block: { type: "tool_use", id: b.id, name: b.name, input: {} } });
      const json = JSON.stringify(b.input);
      events.push({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: json.slice(0, 10) } });
      events.push({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: json.slice(10) } });
    }
    events.push({ type: "content_block_stop", index });
  });
  events.push({ type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 20 } });
  events.push({ type: "message_stop" });
  return sse(events);
}

test("agent turn: streams, calls the real solver, replays thinking, earns the solver badge", async () => {
  const ws = tempWorkspace();
  stub.__config.aiProvider = "anthropic";
  stub.__config.aiModel = "claude-opus-5-5";
  stub.__config.permissionMode = "ask";
  const bodies: Array<Record<string, unknown>> = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: { body?: unknown }) => {
    const url = String(input instanceof Request ? input.url : input);
    assert.ok(url.includes("/v1/messages"), url);
    const raw = input instanceof Request ? await input.text() : String(init?.body || "{}");
    bodies.push(JSON.parse(raw));
    if (bodies.length === 1) {
      return claudeReply(
        [
          { type: "thinking" },
          { type: "text", text: "📐 **ABDUL**\n\nRunning the beam check." },
          { type: "tool_use", id: "toolu_1", name: "calc_cantilever_stress", input: { force_n: 40, length_mm: 80, width_mm: 12, thickness_mm: 6, yield_mpa: 50 } },
        ],
        "tool_use"
      );
    }
    return claudeReply([{ type: "text", text: " The bracket sees about 44 MPa, below the 50 MPa yield." }], "end_turn");
  }) as typeof fetch;

  const ctx = { secrets: { get: async () => "sk-ant-test", store: async () => undefined, delete: async () => undefined } } as unknown as vscode.ExtensionContext;
  const auth = new AuthManager(ctx);
  const mcp = new McpBridge(EXT_PATH);
  const session: ChatSession = { id: "s", title: "t", createdAt: "", updatedAt: "", bookmarked: false, turnCount: 0, turns: [] };
  const userTurn: ChatTurn = { id: "u", role: "user", content: "Check my bracket: 40 N at 80 mm, 12x6 mm PLA.", timestamp: "" };
  session.turns.push(userTurn);
  const statuses: string[] = [];
  try {
    const turn = await runAgentTurn(
      { extensionPath: EXT_PATH, auth, mcp, broker: new PermissionBroker(() => undefined), preview: new DiffPreviewProvider(), imagesDir: path.join(ws, ".images") },
      {
        session,
        userTurn,
        userImages: [],
        lead: ENGINEERS[2],
        routeReason: "cad/sim question",
        routeNote: "Routed to ABDUL.",
        attachmentBlock: "",
        signal: new AbortController().signal,
        onUpdate: (_t, s) => statuses.push(s),
      }
    );
    assert.strictEqual(bodies.length, 2, "one tool round, then the final answer");
    const first = bodies[0];
    assert.strictEqual(first.model, "claude-opus-5-5");
    assert.strictEqual(first.max_tokens, 64000);
    assert.deepStrictEqual(first.output_config, { effort: "high" });
    assert.strictEqual(first.fallbacks, "default");
    assert.ok(((first.system as Array<Record<string, unknown>>)[0].cache_control as Record<string, unknown>).type === "ephemeral");
    const clientTools = (first.tools as Array<Record<string, unknown>>).filter((t) => !t.type);
    assert.ok(clientTools.every((t) => t.eager_input_streaming === true), "client tools stream their input");
    assert.ok(!clientTools.some((t) => "workspace_dir" in (t.input_schema as { properties: Record<string, unknown> }).properties));

    const second = bodies[1].messages as Array<{ role: string; content: Array<Record<string, unknown>> }>;
    const replay = second[1].content;
    assert.strictEqual(replay[0].type, "thinking", "thinking block replayed unchanged within the turn");
    assert.strictEqual(replay[0].signature, "sig-abc");
    const result = second[2].content[0];
    assert.strictEqual(result.type, "tool_result");
    assert.strictEqual(result.tool_use_id, "toolu_1");

    const trace = turn.tools![0];
    assert.strictEqual(trace.name, "calc_cantilever_stress");
    assert.ok(trace.ok, trace.output);
    assert.match(trace.output, /stress|mpa/i);
    assert.strictEqual(turn.verification, "solver");
    assert.deepStrictEqual(turn.segments!.map((s) => s.kind), ["text", "tool", "text"]);
    assert.ok(statuses.some((s) => s.startsWith("Calculator: calc_cantilever_stress")), "status shows the real tool");
    assert.ok(!statuses.some((s) => /backstage/i.test(s)), "no canned status lines");
    assert.ok(userTurn.contextNote && userTurn.contextNote.includes("<project_memory>"));
  } finally {
    globalThis.fetch = realFetch;
    mcp.dispose();
    stub.__config.aiProvider = undefined;
    delete stub.__config.aiProvider;
    delete stub.__config.aiModel;
  }
});

async function turnWith(
  replies: Response[],
  lead: string,
  opts: { signal?: AbortSignal; broker?: PermissionBroker; secret?: (k: string) => string | undefined; lessons?: LessonStore; question?: string; hub?: McpHub } = {}
) {
  const ws = tempWorkspace();
  stub.__config.aiProvider = "anthropic";
  stub.__config.aiModel = "claude-opus-5-5";
  const realFetch = globalThis.fetch;
  const bodies: Array<Record<string, unknown>> = [];
  globalThis.fetch = (async (input: unknown, init?: { body?: unknown }) => {
    bodies.push(JSON.parse(input instanceof Request ? await input.text() : String(init?.body || "{}")));
    const r = replies.shift();
    if (!r) {
      throw new Error("no more scripted replies");
    }
    return r;
  }) as typeof fetch;
  const secret = opts.secret || (() => "sk-ant-test");
  const ctx = { secrets: { get: async (k: string) => secret(k), store: async () => undefined, delete: async () => undefined } } as unknown as vscode.ExtensionContext;
  const mcp = new McpBridge(EXT_PATH);
  const session: ChatSession = { id: "s", title: "t", createdAt: "", updatedAt: "", bookmarked: false, turnCount: 0, turns: [] };
  const userTurn: ChatTurn = { id: "u", role: "user", content: opts.question || "question", timestamp: "" };
  session.turns.push(userTurn);
  try {
    const turn = await runAgentTurn(
      { extensionPath: EXT_PATH, auth: new AuthManager(ctx), mcp, broker: opts.broker || new PermissionBroker(() => undefined), preview: new DiffPreviewProvider(), imagesDir: path.join(ws, ".images"), lessons: opts.lessons, hub: opts.hub },
      {
        session,
        userTurn,
        userImages: [],
        lead: ENGINEERS.find((e) => e.name === lead)!,
        routeReason: "test",
        routeNote: "",
        attachmentBlock: "",
        signal: opts.signal || new AbortController().signal,
        onUpdate: () => undefined,
      }
    );
    return { turn, bodies };
  } finally {
    globalThis.fetch = realFetch;
    mcp.dispose();
    delete stub.__config.aiProvider;
    delete stub.__config.aiModel;
  }
}

test("agent turn: hand-off makes the owner answer instead", async () => {
  const { turn, bodies } = await turnWith(
    [
      claudeReply(
        [
          { type: "text", text: "🧭 **ROBIN** Let me pass this on." },
          { type: "tool_use", id: "toolu_h", name: "hand_off", input: { engineer: "ALAN", reason: "battery sizing is electrical" } },
        ],
        "tool_use"
      ),
      claudeReply([{ type: "text", text: "⚡ **ALAN**\n\nUse a 6S pack." }], "end_turn"),
    ],
    "ROBIN"
  );
  assert.strictEqual(turn.engineerName, "ALAN");
  assert.strictEqual(turn.route?.handoffFrom, "ROBIN");
  assert.ok(!turn.content.includes("ROBIN"), "the previous lead's words are dropped");
  assert.ok(turn.content.includes("ALAN"));
  const lead2 = (bodies[1].system as Array<{ text: string }>)[1].text;
  assert.match(lead2, /Lead for this turn: ⚡ ALAN/);
  const lastUser = (bodies[1].messages as Array<{ role: string; content: Array<{ text?: string }> }>).slice(-1)[0];
  assert.ok(lastUser.content.some((c) => (c.text || "").includes("ROBIN handed this question to ALAN")));
});

test("agent turn: a refusal fallback is shown on the reply", async () => {
  const iterations = [{ type: "fallback_message", model: "claude-opus-4-8", input_tokens: 5, output_tokens: 5, cache_creation: null, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }];
  const events: Array<Record<string, unknown>> = [
    { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 1, iterations } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "🧭 **ROBIN** ok" } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 5, iterations } },
    { type: "message_stop" },
  ];
  const { turn } = await turnWith([sse(events)], "ROBIN");
  assert.match(turn.model || "", /claude-opus-4-8 \(fallback\)/);
});

test("agent turn: Stop while an approval card is waiting ends the turn without running the tool", async () => {
  const ctrl = new AbortController();
  let broker!: PermissionBroker;
  broker = new PermissionBroker(() => {
    if (broker.pendingList.length) {
      setTimeout(() => {
        ctrl.abort();
        broker.denyAll();
      }, 0);
    }
  });
  stub.__config.permissionMode = "ask";
  await assert.rejects(
    turnWith([claudeReply([{ type: "tool_use", id: "toolu_c", name: "run_command", input: { command: "echo should-not-run" } }], "tool_use")], "WADE", {
      signal: ctrl.signal,
      broker,
    }),
    (err: Error) => err.name === "StoppedError"
  );
});

async function streamWith(provider: string, model: string, body: string, contentType: string) {
  stub.__config.aiProvider = provider;
  stub.__config.aiModel = model;
  const realFetch = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (input: unknown) => {
    urls.push(String(input));
    return new Response(body, { status: 200, headers: { "content-type": contentType } });
  }) as typeof fetch;
  const ctx = { secrets: { get: async () => "key", store: async () => undefined, delete: async () => undefined } } as unknown as vscode.ExtensionContext;
  const auth = new AuthManager(ctx);
  let streamed = "";
  try {
    const res = await streamChat({
      conn: auth.getConnection(),
      auth,
      system: { stable: "s", lead: "l" },
      messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }],
      tools: LOCAL_TOOLS,
      signal: new AbortController().signal,
      hooks: { onText: (d) => (streamed += d), onThinking: () => undefined, onToolInput: () => undefined },
    });
    return { res, streamed, urls };
  } finally {
    globalThis.fetch = realFetch;
    delete stub.__config.aiProvider;
    delete stub.__config.aiModel;
  }
}

test("OpenAI stream: text deltas and a tool call split across chunks", async () => {
  const chunk = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;
  const body =
    chunk({ choices: [{ delta: { content: "Hel" } }] }) +
    chunk({ choices: [{ delta: { content: "lo" } }] }) +
    chunk({ choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: "read_file", arguments: '{"pa' } }] } }] }) +
    chunk({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'th":"a.txt"}' } }] }, finish_reason: "tool_calls" }] }) +
    "data: [DONE]\n\n";
  const { res, streamed } = await streamWith("openai", "gpt-6.2-sol", body, "text/event-stream");
  assert.strictEqual(streamed, "Hello");
  assert.strictEqual(res.stop, "tool_use");
  assert.deepStrictEqual(res.calls, [{ id: "call_1", name: "read_file", args: { path: "a.txt" }, parseError: undefined }]);
});

test("Gemini stream: function call and thought signature kept for replay", async () => {
  const chunk = (o: unknown) => `data: ${JSON.stringify(o)}\r\n\r\n`;
  const body =
    chunk({ candidates: [{ content: { parts: [{ text: "Checking" }] } }] }) +
    chunk({ candidates: [{ content: { parts: [{ functionCall: { name: "list_directory", args: { path: "." } }, thoughtSignature: "sigG" }] }, finishReason: "STOP" }] });
  const { res, streamed, urls } = await streamWith("gemini", "gemini-4-neon", body, "text/event-stream");
  assert.match(urls[0], /gemini-4-neon:streamGenerateContent\?alt=sse/);
  assert.strictEqual(streamed, "Checking");
  assert.strictEqual(res.stop, "tool_use");
  assert.strictEqual(res.calls[0].name, "list_directory");
  const parts = (res.raw as { parts: Array<Record<string, unknown>> }).parts;
  assert.ok(parts.some((p) => p.thoughtSignature === "sigG"));
});

test("Ollama stream: NDJSON text and tool calls", async () => {
  const body =
    JSON.stringify({ message: { content: "Hi " } }) + "\n" +
    JSON.stringify({ message: { content: "", tool_calls: [{ function: { name: "take_screenshot", arguments: {} } }] } }) + "\n" +
    JSON.stringify({ done: true, done_reason: "stop" }) + "\n";
  const { res, streamed } = await streamWith("ollama", "qwen3", body, "application/x-ndjson");
  assert.strictEqual(streamed, "Hi ");
  assert.strictEqual(res.calls[0].name, "take_screenshot");
  assert.strictEqual(res.stop, "tool_use");
});

test("web: DuckDuckGo results and HTML-to-text", () => {
  const html =
    '<div class="result"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.unitree.com%2Fgo2&amp;rut=x">Unitree <b>Go2</b></a>' +
    '<a class="result__snippet" href="#">Quadruped robot &amp; specs</a></div>' +
    '<div class="result"><a class="result__a" href="https://example.com/b">B</a><a class="result__snippet">two</a></div>';
  const hits = parseDuckDuckGo(html);
  assert.deepStrictEqual(hits[0], { title: "Unitree Go2", url: "https://www.unitree.com/go2", snippet: "Quadruped robot & specs" });
  assert.strictEqual(hits[1].url, "https://example.com/b");
  assert.strictEqual(htmlToText("<html><head><title>x</title></head><body><script>bad()</script><p>Hello&nbsp;<b>world</b></p><ul><li>a</li></ul></body></html>"), "Hello world\n\n- a");
});

async function withFetch<T>(handler: (url: string, init?: RequestInit) => Promise<Response> | Response, fn: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => handler(String(input instanceof Request ? input.url : input), init)) as typeof fetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = real;
  }
}

test("web_search tool uses DuckDuckGo without a key; web_fetch returns readable text", async () => {
  const ws = tempWorkspace();
  const mcp = new McpBridge(EXT_PATH);
  const ctx = ctxFor(ws, new PermissionBroker(() => assert.fail("web tools never ask")), mcp);
  const r = await withFetch(
    (url) => {
      assert.match(url, /html\.duckduckgo\.com/);
      return new Response('<a class="result__a" href="https://a.com/x">Go2 specs</a><a class="result__snippet">12 kg</a>', { status: 200 });
    },
    () => runTool({ id: "w", name: "web_search", args: { query: "unitree go2 weight" } }, LOCAL_TOOLS.find((t) => t.name === "web_search"), ctx)
  );
  assert.ok(r.ok, r.text);
  assert.match(r.text, /Go2 specs[\s\S]*https:\/\/a\.com\/x[\s\S]*12 kg/);
  const f = await withFetch(
    () => new Response("<html><title>Spec page</title><body><h1>Go2</h1><p>Weight 15 kg</p></body></html>", { status: 200, headers: { "content-type": "text/html" } }),
    () => runTool({ id: "f", name: "web_fetch", args: { url: "https://a.com/x" } }, LOCAL_TOOLS.find((t) => t.name === "web_fetch"), ctx)
  );
  assert.ok(f.ok);
  assert.match(f.text, /Title: Spec page[\s\S]*Weight 15 kg/);
  mcp.dispose();
});

test("generate_image: picks the newest OpenAI image model and returns the picture", async () => {
  const ws = tempWorkspace();
  const mcp = new McpBridge(EXT_PATH);
  const png = Buffer.from("89504e470d0a1a0a", "hex").toString("base64");
  const seen: string[] = [];
  const r = await withFetch(
    (url, init) => {
      seen.push(url);
      if (url.endsWith("/v1/models")) {
        return Response.json({ data: [{ id: "gpt-image-1", created: 1 }, { id: "gpt-image-2.6-sunburst", created: 9 }, { id: "gpt-image-1-mini", created: 10 }, { id: "gpt-6.2-sol", created: 11 }] });
      }
      const body = JSON.parse(String(init?.body));
      assert.strictEqual(body.model, "gpt-image-2.6-sunburst");
      assert.strictEqual(body.size, "1536x1024");
      return Response.json({ data: [{ b64_json: png }] });
    },
    () => runTool({ id: "g", name: "generate_image", args: { prompt: "a quadruped robot dog on grass", size: "landscape" } }, LOCAL_TOOLS.find((t) => t.name === "generate_image"), ctxFor(ws, new PermissionBroker(() => undefined), mcp))
  );
  mcp.dispose();
  assert.ok(r.ok, r.text);
  assert.strictEqual(r.images?.length, 1);
  assert.ok(fs.existsSync(r.images![0].path));
  assert.match(r.text, /gpt-image-2\.6-sunburst/);
  assert.ok(seen.some((u) => u.endsWith("/v1/images/generations")));
});

test("agent turn: Claude's built-in web search is used, shown as a step, and a paused turn continues", async () => {
  const search = (index: number) => [
    { type: "content_block_start", index, content_block: { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: {} } },
    { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: '{"query":"unitree go2 weight"}' } },
    { type: "content_block_stop", index },
    { type: "content_block_start", index: index + 1, content_block: { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: [{ type: "web_search_result", title: "Go2 specs", url: "https://www.unitree.com/go2", encrypted_content: "x" }] } },
    { type: "content_block_stop", index: index + 1 },
  ];
  const start = { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 1 } } };
  const end = (stop: string) => [{ type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } }, { type: "message_stop" }];
  const first = sse([start, ...search(0), ...end("pause_turn")]);
  const second = sse([
    start,
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "The Go2 weighs about 15 kg (Unitree)." } },
    { type: "content_block_stop", index: 0 },
    ...end("end_turn"),
  ]);
  const { turn, bodies } = await turnWith([first, second], "ABDUL");
  const tools = bodies[0].tools as Array<{ name: string; type?: string }>;
  assert.ok(tools.some((t) => t.type === "web_search_20260318"), "server web search declared");
  assert.ok(!tools.some((t) => t.name === "web_search" && !t.type), "local web_search replaced for Claude");
  assert.strictEqual(bodies.length, 2, "paused turn re-sent");
  const replay = (bodies[1].messages as Array<{ role: string; content: Array<{ type: string }> }>).slice(-1)[0];
  assert.strictEqual(replay.role, "assistant");
  assert.ok(replay.content.some((c) => c.type === "server_tool_use"));
  const trace = turn.tools!.find((t) => t.name === "web_search")!;
  assert.strictEqual(trace.category, "web");
  assert.match(trace.title, /unitree go2 weight/);
  assert.match(trace.output, /unitree\.com\/go2/);
  assert.deepStrictEqual(turn.segments!.map((s) => s.kind), ["tool", "text"], "search step sits before the final answer");
});

// ---------------------------------------------------------------------------
// 0.8.0: settings fallback, sources, papers, lessons, benchmark, image fallback
// ---------------------------------------------------------------------------

test("preferences survive a settings write that VS Code refuses", async () => {
  const m = memento();
  initPrefs(m);
  const ws = vscode.workspace as unknown as { getConfiguration: () => unknown };
  const real = ws.getConfiguration;
  ws.getConfiguration = () => ({
    get: (_k: string, d: unknown) => d,
    update: async () => {
      throw new Error("Unable to write to User Settings because urdt-pd.permissionMode is not a registered configuration.");
    },
  });
  try {
    await setPref("permissionMode", "acceptEdits");
    assert.strictEqual(getPref("permissionMode", "ask"), "acceptEdits");
  } finally {
    ws.getConfiguration = real;
  }
  await setPref("permissionMode", "ask"); // succeeds on the stub, clears the override
  assert.strictEqual(getPref("permissionMode", "x"), "ask");
  initPrefs(memento());
});

test("source tiers rank official and peer-reviewed sources above forums", () => {
  assert.strictEqual(sourceTier("https://www.ti.com/lit/ds/symlink/lm2596.pdf").tier, 1);
  assert.strictEqual(sourceTier("https://www.nist.gov/pml/x").tier, 1);
  assert.strictEqual(sourceTier("https://link.springer.com/article/10.1007/x").tier, 2);
  assert.strictEqual(sourceTier("https://ocw.mit.edu/courses/x").tier, 2);
  assert.match(sourceTier("https://arxiv.org/abs/2401.00001").label, /preprint/);
  assert.strictEqual(sourceTier("https://www.reddit.com/r/robotics/x").tier, 4);
  assert.strictEqual(sourceTier("https://someblog.example.com/post").tier, 3);
  const ranked = rankHits([
    { title: "forum", url: "https://www.reddit.com/a", snippet: "" },
    { title: "datasheet", url: "https://www.st.com/resource/x.pdf", snippet: "" },
    { title: "paper", url: "https://doi.org/10.1/x", snippet: "" },
  ]);
  assert.deepStrictEqual(ranked.map((r) => r.title), ["datasheet", "paper", "forum"]);
});

test("search_papers: OpenAlex (peer-reviewed) and arXiv (preprint) results", async () => {
  const ws = tempWorkspace();
  const mcp = new McpBridge(EXT_PATH);
  const r = await withFetch(
    (url) => {
      if (url.includes("openalex")) {
        assert.match(url, /is_retracted:false/);
        return Response.json({
          results: [
            {
              title: "Quadruped locomotion with series elastic actuators",
              doi: "https://doi.org/10.1000/xyz",
              publication_year: 2024,
              cited_by_count: 57,
              authorships: [{ author: { display_name: "A. Kim" } }],
              primary_location: { source: { display_name: "IEEE Robotics and Automation Letters" } },
              open_access: { oa_url: "https://example.org/paper.pdf" },
              abstract_inverted_index: { We: [0], study: [1], quadrupeds: [2] },
            },
          ],
        });
      }
      return new Response(
        '<feed><entry><id>http://arxiv.org/abs/2501.0001v1</id><published>2025-01-02T00:00:00Z</published><title>Leg design for small robots</title><summary>We design legs.</summary><author><name>B. Lee</name></author></entry></feed>',
        { status: 200 }
      );
    },
    () => runTool({ id: "p", name: "search_papers", args: { query: "quadruped actuator" } }, LOCAL_TOOLS.find((t) => t.name === "search_papers"), ctxFor(ws, new PermissionBroker(() => undefined), mcp))
  );
  mcp.dispose();
  assert.ok(r.ok, r.text);
  assert.match(r.text, /IEEE Robotics and Automation Letters · cited 57×/);
  assert.match(r.text, /Abstract: We study quadrupeds/);
  assert.match(r.text, /NOT peer-reviewed[\s\S]*Leg design for small robots \(2025\)/);
  assert.strictEqual(parseArxiv("<feed></feed>").length, 0);
});

test("lessons: saved once, found for related questions, scoped to a project", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "urdt-lessons-"));
  const store = new LessonStore(dir);
  store.add({ text: "For FDM PLA parts loaded across layers, use about 50% of the XY tensile strength.", topic: "PLA layer strength", source: "user-correction" });
  store.add({ text: "For FDM PLA parts loaded across layers, use about 50% of the XY tensile strength.", topic: "PLA layer strength", source: "user-correction" });
  store.add({ text: "Robot dog uses 8 mm bore bearings.", topic: "bearing bore", source: "engineer", project: "C:/robot" });
  assert.strictEqual(store.list().length, 2, "duplicate lesson not added twice");
  const hits = store.relevant("Is a PLA bracket strong enough if the layers are loaded in tension?", null);
  assert.strictEqual(hits.length, 1);
  assert.match(hits[0].text, /50%/);
  assert.strictEqual(store.relevant("what bearing bore for the robot", "C:/other").length, 0, "other project's lessons stay out");
  assert.strictEqual(store.relevant("what bearing bore for the robot", "C:/robot").length, 1);
  assert.strictEqual(new LessonStore(dir).list().length, 2, "lessons persist on disk");
});

test("record_lesson saves after approval", async () => {
  const ws = tempWorkspace();
  stub.__config.permissionMode = "acceptEdits";
  const mcp = new McpBridge(EXT_PATH);
  const lessons = new LessonStore(fs.mkdtempSync(path.join(os.tmpdir(), "urdt-l2-")));
  const r = await runTool(
    { id: "l", name: "record_lesson", args: { lesson: "Use K = 0.2 for dry steel bolts.", topic: "bolt nut factor" } },
    LOCAL_TOOLS.find((t) => t.name === "record_lesson"),
    { ...ctxFor(ws, new PermissionBroker(() => undefined), mcp), lessons }
  );
  stub.__config.permissionMode = "ask";
  mcp.dispose();
  assert.ok(r.ok, r.text);
  assert.strictEqual(lessons.list()[0].source, "engineer");
});

test("agent turn: relevant lessons reach the model", async () => {
  const lessons = new LessonStore(fs.mkdtempSync(path.join(os.tmpdir(), "urdt-l3-")));
  lessons.add({ text: "Always apply a 0.45 factor to PLA strength when tension crosses print layers.", topic: "PLA layer tension", source: "user-correction" });
  const { bodies } = await turnWith([claudeReply([{ type: "text", text: "ok" }], "end_turn")], "ABDUL", {
    lessons,
    question: "Check my PLA bracket where tension crosses the print layers",
  });
  const userMsg = (bodies[0].messages as Array<{ role: string; content: Array<{ text?: string }> }>).slice(-1)[0];
  assert.match(userMsg.content[0].text || "", /<lessons>[\s\S]*0\.45 factor/);
});

test("agent turn: no image key → fallback is requested and the reply ends with the key note", async () => {
  const { turn } = await turnWith(
    [
      claudeReply([{ type: "tool_use", id: "toolu_img", name: "generate_image", input: { prompt: "Unitree Go2 style robot dog" } }], "tool_use"),
      claudeReply([{ type: "text", text: "Here is an estimated illustration of a robot dog." }], "end_turn"),
    ],
    "ROBIN",
    { secret: (k) => (k.endsWith("anthropic") ? "sk-ant-test" : undefined) }
  );
  const t = turn.tools!.find((x) => x.name === "generate_image")!;
  assert.ok(!t.ok);
  assert.match(t.output, /NO_IMAGE_KEY[\s\S]*matplotlib/);
  assert.ok(turn.content.trim().endsWith("*The image generator needs an OpenAI or Google Gemini API key.*"));
});

test("benchmark: answer parsing, tolerance and report", () => {
  assert.strictEqual(parseAnswer("Working…\nANSWER: 17.65 MPa"), 17.65);
  assert.strictEqual(parseAnswer("ANSWER: **1,025** USD"), 1025);
  assert.strictEqual(parseAnswer("ANSWER: 3.9e5 N"), 390000);
  assert.strictEqual(parseAnswer("I am not sure."), null);
  assert.ok(isCorrect(17.6, 17.647, 1));
  assert.ok(!isCorrect(16, 17.647, 1));
  assert.ok(isCorrect(22, 22, 0) && !isCorrect(21.85, 22, 0));
  const md = reportMarkdown("Claude · claude-opus-5-5", [
    { id: "a", expectedEngineer: "ABDUL", routedTo: "ABDUL", answeredBy: "ABDUL", expected: 1, got: 1, unit: "x", correct: true, usedCalculator: true, seconds: 3 },
    { id: "b", expectedEngineer: "ALAN", routedTo: "ROBIN", answeredBy: "ROBIN", expected: 2, got: 3, unit: "x", correct: false, usedCalculator: false, seconds: 4 },
  ]);
  assert.match(md, /Score: 1\/2 correct \(50\.0%\)/);
  assert.match(md, /Routed to the owning engineer: 1\/2/);
  assert.match(md, /ROBIN ⚠️/);
});

test("benchmark problems route to the department that owns them", () => {
  const data = JSON.parse(fs.readFileSync(path.join(EXT_PATH, "..", "evals", "accuracy", "problems.json"), "utf-8")) as { problems: Array<{ id: string; engineer: string; question: string }> };
  const wrong = data.problems.filter((p) => routeMessage(p.question).engineer.name !== p.engineer).map((p) => `${p.id}→${routeMessage(p.question).engineer.name}`);
  assert.ok(wrong.length <= 3, `routing misses: ${wrong.join(", ")}`);
});

// ---------------------------------------------------------------------------
// 0.9.0: external tool servers, intake questions, design review, claims, skill tests
// ---------------------------------------------------------------------------

const FAKE_SERVER = path.join(EXT_PATH, "test", "fake-mcp-server.js");

test("tool servers: paged tool list, text and image results, a broken server is isolated", async () => {
  tempWorkspace();
  stub.__config.mcpServers = {
    fake: { command: process.execPath, args: [FAKE_SERVER] },
    broken: { command: "definitely-not-a-real-command-xyz" },
    off: { command: process.execPath, args: [FAKE_SERVER], enabled: false },
  };
  const hub = new McpHub();
  try {
    const tools = await hub.listTools();
    assert.deepStrictEqual(tools.map((t) => t.qualified).sort(), ["fake__fail_tool", "fake__measure_part", "fake__render_preview"]);
    assert.ok(hub.failureReport().broken, "broken server reported");
    assert.ok(!tools.some((t) => t.server === "off"), "disabled server not started");
    const m = await hub.call(tools.find((t) => t.name === "measure_part")!, { part: "bracket" }, new AbortController().signal);
    assert.ok(m.ok && /1234 mm3/.test(m.text));
    const r = await hub.call(tools.find((t) => t.name === "render.preview")!, {}, new AbortController().signal);
    assert.strictEqual(r.images.length, 1);
    const f = await hub.call(tools.find((t) => t.name === "fail_tool")!, {}, new AbortController().signal);
    assert.ok(!f.ok);
  } finally {
    hub.dispose();
    delete stub.__config.mcpServers;
  }
  assert.strictEqual(qualifiedName("my server", "do.thing"), "my_server__do_thing");
  assert.strictEqual(convertContent({ content: [], structuredContent: { a: 1 } }).text.includes('"a": 1'), true);
  assert.strictEqual(categoryOf("kicad__run_drc"), "external");
});

test("agent turn: an external CAD tool runs after approval and its image is kept", async () => {
  stub.__config.mcpServers = { cad: { command: process.execPath, args: [FAKE_SERVER] } };
  stub.__config.permissionMode = "bypass";
  const hub = new McpHub();
  try {
    const { turn, bodies } = await turnWith(
      [
        claudeReply([{ type: "tool_use", id: "toolu_x", name: "cad__render_preview", input: {} }], "tool_use"),
        claudeReply([{ type: "text", text: "Preview ready." }], "end_turn"),
      ],
      "ABDUL",
      { hub }
    );
    assert.ok((bodies[0].tools as Array<{ name: string }>).some((t) => t.name === "cad__measure_part"), "external tools offered to the model");
    const tr = turn.tools!.find((t) => t.name === "cad__render_preview")!;
    assert.strictEqual(tr.category, "external");
    assert.ok(tr.ok && tr.images && tr.images.length === 1 && fs.existsSync(tr.images[0]));
    const result = (bodies[1].messages as Array<{ content: Array<{ type: string; content?: Array<{ type: string }> }> }>).slice(-1)[0].content[0];
    assert.ok(result.content!.some((c) => c.type === "image"), "image sent back to the model");
  } finally {
    hub.dispose();
    delete stub.__config.mcpServers;
    stub.__config.permissionMode = "ask";
  }
});

test("external tools are refused in Restricted Mode and in read-only runs", async () => {
  stub.__state.trusted = false;
  stub.__config.mcpServers = { fake: { command: process.execPath, args: [FAKE_SERVER] } };
  const hub = new McpHub();
  assert.strictEqual((await hub.listTools()).length, 0, "no servers start in an untrusted folder");
  stub.__state.trusted = true;
  hub.dispose();
  delete stub.__config.mcpServers;
  const ro = new ReadOnlyBroker();
  assert.strictEqual((await ro.check({ toolId: "x", category: "external", title: "", detail: "" })).outcome, "denied");
  assert.strictEqual((await ro.check({ toolId: "x", category: "solver", title: "", detail: "" })).outcome, "auto");
  assert.strictEqual((await ro.check({ toolId: "x", category: "file-read", title: "", detail: "", insideWorkspace: false })).outcome, "denied");
  assert.match(await ro.askQuestion(), /no user/);
});

test("agent turn: ask_user shows a question card and returns the user's choice", async () => {
  let broker!: PermissionBroker;
  broker = new PermissionBroker(() => {
    const q = broker.pendingQuestions[0];
    if (q) {
      assert.deepStrictEqual(q.options, ["Indoor demo", "Outdoor rough terrain"]);
      setTimeout(() => broker.answer(q.id, q.options[1]), 0);
    }
  });
  const { turn, bodies } = await turnWith(
    [
      claudeReply([{ type: "tool_use", id: "toolu_q", name: "ask_user", input: { question: "Where will it work?", options: ["Indoor demo", "Outdoor rough terrain"] } }], "tool_use"),
      claudeReply([{ type: "text", text: "Outdoor it is." }], "end_turn"),
    ],
    "ROBIN",
    { broker }
  );
  const tr = turn.tools!.find((t) => t.name === "ask_user")!;
  assert.strictEqual(tr.category, "ask");
  assert.match(tr.output, /User answered: Outdoor rough terrain/);
  assert.match(JSON.stringify(bodies[1].messages), /Outdoor rough terrain/);
});

test("agent turn: design_review runs independent reviewers in parallel and aggregates findings", async () => {
  const reviewerReply = (sev: string) => claudeReply([{ type: "text", text: `| Severity | Issue | Evidence | Fix |\n|---|---|---|---|\n| ${sev} | Thin flange | FOS 1.1 | 4 mm |` }], "end_turn");
  const { turn, bodies } = await turnWith(
    [
      claudeReply([{ type: "tool_use", id: "toolu_r", name: "design_review", input: { material: "6061 bracket 3 mm, 200 N tip", reviewers: ["ABDUL", "LEO"] } }], "tool_use"),
      reviewerReply("BLOCKER"),
      reviewerReply("MINOR"),
      claudeReply([{ type: "text", text: "Fix the flange first." }], "end_turn"),
    ],
    "ROBIN"
  );
  const tr = turn.tools!.find((t) => t.name === "design_review")!;
  assert.strictEqual(tr.category, "review");
  assert.match(tr.output, /1 blocker, 0 major, 1 minor → NO-GO/);
  assert.match(tr.output, /ABDUL[\s\S]*LEO|LEO[\s\S]*ABDUL/);
  const reviewerSystems = bodies.slice(1, 3).map((b) => (b.system as Array<{ text: string }>)[1].text);
  assert.ok(reviewerSystems.some((t) => /Lead for this turn: 📐 ABDUL/.test(t)) && reviewerSystems.some((t) => /Lead for this turn: 🔧 LEO/.test(t)), "each reviewer runs as its own engineer");
  assert.ok(bodies.slice(1, 3).every((b) => !(b.tools as Array<{ name: string }>).some((t) => t.name === "design_review")), "reviewers cannot start another review");
  assert.deepStrictEqual(countFindings("| BLOCKER | a |\n| MAJOR | b |\n| major | c |"), { blocker: 1, major: 2, minor: 0 });
});

test("verification gate: claims without a check are flagged", () => {
  const solver: ToolTrace = { id: "1", name: "beam_cantilever", title: "", category: "solver", input: {}, output: "", ok: true, durationMs: 1 };
  const validate: ToolTrace = { id: "2", name: "req_validate", title: "", category: "memory-read", input: {}, output: "", ok: true, durationMs: 1 };
  assert.strictEqual(verificationFor("The bracket is safe to use.", []), "unverified-claim");
  assert.strictEqual(verificationFor("All requirements meets the requirements now", [validate]), "none");
  assert.strictEqual(verificationFor("The bracket is safe: stress 40 MPa.", [solver]), "solver");
  assert.strictEqual(verificationFor("Here are three concept options.", []), "none");
});

test("requirement and change tools have the right permission categories", () => {
  assert.strictEqual(categoryOf("req_add"), "memory-write");
  assert.strictEqual(categoryOf("change_archive"), "memory-write");
  assert.strictEqual(categoryOf("req_validate"), "memory-read");
  assert.strictEqual(categoryOf("ask_user"), "ask");
  assert.strictEqual(categoryOf("design_review"), "review");
});

test("process skills exist, are short and are loaded for every engineer", () => {
  for (const n of PROCESS_SKILLS) {
    const f = path.join(EXT_PATH, "..", "skills", n, "SKILL.md");
    const txt = fs.readFileSync(f, "utf-8").replace(/\r\n/g, "\n"); // Windows checkouts use CRLF
    assert.ok(txt.startsWith("---\nname: " + n), `${n} frontmatter`);
    assert.ok(/Use when[\s\S]*Do NOT use for[\s\S]*route/.test(txt), `${n} triggers`);
    assert.ok(txt.split("\n").length < 60, `${n} under 60 lines`);
  }
});

test("skill tests: scenario checks and offline routing expectations", () => {
  const data = JSON.parse(fs.readFileSync(path.join(EXT_PATH, "..", "evals", "skill_tests.json"), "utf-8")) as { scenarios: Array<{ id: string; prompt: string; expect: { route?: string } }> };
  assert.ok(data.scenarios.length >= 15);
  const misroutes = data.scenarios.filter((s) => s.expect.route && routeMessage(s.prompt).engineer.name !== s.expect.route).map((s) => `${s.id}→${routeMessage(s.prompt).engineer.name}`);
  assert.deepStrictEqual(misroutes, [], "scenario routes match the router");
  assert.ok(toRegExp("(?i)PASS").test("pass"));
  const turn: ChatTurn = {
    id: "t", role: "assistant", content: "Stress is 40 MPa", engineerName: "ABDUL", timestamp: "", verification: "solver",
    tools: [{ id: "a", name: "beam_cantilever", title: "", category: "solver", input: {}, output: "", ok: true, durationMs: 1 }],
  };
  assert.deepStrictEqual(checkTurn(turn, "ABDUL", { route: "ABDUL", tools_any: ["beam_cantilever"], verification: "solver", content_regex: ["MPa"] }), []);
  assert.strictEqual(checkTurn(turn, "LEO", { route: "ABDUL", tools_none: ["beam_cantilever"] }).length, 2);
});

test("demo fixes: tool-log lines are removed; memory is not saved outside a URDT-PD project", async () => {
  const { turn } = await turnWith([claudeReply([{ type: "text", text: "Answer is 44 MPa.\n\n[Tool log: get_material, beam_cantilever x2]" }], "end_turn")], "LEO");
  assert.ok(!/Tool log/.test(turn.content), turn.content);
  assert.ok(!turn.segments!.some((sg) => sg.kind === "text" && /Tool log/.test(sg.text)));
  const ws = tempWorkspace();
  stub.__config.permissionMode = "bypass";
  const mcp = new McpBridge(EXT_PATH);
  const r = await runTool({ id: "m", name: "update_project_state", args: { updates: { project_name: "x" } } }, { name: "update_project_state", description: "", schema: { type: "object", properties: { updates: { type: "object" } }, required: ["updates"] } }, ctxFor(ws, new PermissionBroker(() => undefined), mcp));
  mcp.dispose();
  stub.__config.permissionMode = "ask";
  assert.strictEqual(r.approval, "blocked");
  assert.ok(!fs.existsSync(path.join(ws, ".urdt")), "no project memory created");
});

test("permissions: Always allow is remembered across sessions; Full access never asks", async () => {
  stub.__config.permissionMode = "acceptEdits";
  const store = memento();
  let broker!: PermissionBroker;
  let asked = 0;
  broker = new PermissionBroker(() => {
    const p = broker.pendingList[0];
    if (p) {
      asked++;
      setTimeout(() => broker.resolve(p.id, "always"), 0);
    }
  }, store);
  const req = { toolId: "t", category: "command" as const, title: "Run: python x.py", detail: "" };
  assert.strictEqual((await broker.check(req)).outcome, "session");
  broker.resetSession();
  let again!: PermissionBroker;
  again = new PermissionBroker(() => assert.ok(!again.pendingList.length, "must not ask again"), store);
  assert.strictEqual((await again.check(req)).outcome, "session", "remembered in a new session");
  assert.strictEqual(asked, 1);
  assert.deepStrictEqual(again.alwaysAllowed(), ["command"]);
  await again.clearAlwaysAllowed();
  assert.deepStrictEqual(again.alwaysAllowed(), []);
  stub.__config.permissionMode = "bypass";
  let full!: PermissionBroker;
  full = new PermissionBroker(() => assert.ok(!full.pendingList.length, "full access must not ask"));
  for (const category of ["command", "app", "screen", "computer", "file-write", "external"] as const) {
    assert.strictEqual((await full.check({ toolId: "x", category, title: "", detail: "" })).outcome, "auto");
  }
  stub.__config.permissionMode = "ask";
});

test("PowerShell helper scripts parse without errors (not executed)", async () => {
  if (process.platform !== "win32") {
    return;
  }
  const { execFileSync } = await import("child_process");
  for (const [name, script] of Object.entries(POWERSHELL_SCRIPTS)) {
    const file = path.join(os.tmpdir(), `urdt-parse-${name}.ps1`);
    fs.writeFileSync(file, script, "utf-8");
    const out = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", `$e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile('${file}', [ref]$null, [ref]$e); $e | ForEach-Object { $_.Message }`],
      { encoding: "utf-8" }
    ).trim();
    assert.strictEqual(out, "", `${name}: ${out}`);
  }
});

test("find_installed_apps runs (read-only)", async () => {
  if (process.platform !== "win32") {
    return;
  }
  const ws = tempWorkspace();
  const mcp = new McpBridge(EXT_PATH);
  const r = await runTool({ id: "f", name: "find_installed_apps", args: { query: "Visual Studio Code" } }, LOCAL_TOOLS.find((t) => t.name === "find_installed_apps"), ctxFor(ws, new PermissionBroker(() => undefined), mcp));
  mcp.dispose();
  // The search must run and answer; which apps exist depends on the machine (CI runners have few).
  assert.ok(r.ok, r.text);
  assert.ok(/Visual Studio Code|No installed application matches/i.test(r.text), r.text);
});

test("tool specs include the 39 Python tools without workspace_dir", async () => {
  tempWorkspace();
  const mcp = new McpBridge(EXT_PATH);
  try {
    const specs = buildToolSpecs(await mcp.listTools());
    assert.ok(specs.length >= LOCAL_TOOLS.length + 39, `got ${specs.length}`);
    assert.ok(specs.some((s) => s.name === "beam_simply_supported") && specs.some((s) => s.name === "search_library"));
    assert.ok(specs.some((s) => s.name === "log_decision"));
  } finally {
    mcp.dispose();
  }
});

// ---------------------------------------------------------------------------

(async () => {
  let failed = 0;
  for (const t of tests) {
    try {
      await t.fn();
      console.log(`  ✓ ${t.name}`);
    } catch (err) {
      failed++;
      const msg = err instanceof Error ? err.stack || err.message : String(err);
      console.log(`  ✗ ${t.name}\n    ${msg}`);
      if (process.env.GITHUB_ACTIONS) {
        // Annotations are readable by anyone on a public repo, unlike raw logs.
        console.log(`::error title=${t.name.replace(/[:,\n]/g, " ")}::${msg.split("\n").slice(0, 6).join(" | ").replace(/%/g, "%25")}`);
      }
    }
  }
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
