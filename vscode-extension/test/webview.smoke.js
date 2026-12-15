// Smoke test for media/chat.js in jsdom: render states, live updates, popovers, approvals, send.
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const { JSDOM } = require("jsdom");

const script = fs.readFileSync(path.join(__dirname, "..", "media", "chat.js"), "utf-8");
const dom = new JSDOM('<!DOCTYPE html><body><div id="app"></div></body>', { runScripts: "outside-only", pretendToBeVisual: true });
const w = dom.window;
const posted = [];
let saved = {};
w.acquireVsCodeApi = () => ({ postMessage: (m) => posted.push(m), getState: () => saved, setState: (s) => (saved = s) });
const errors = [];
w.addEventListener("error", (e) => errors.push(e.error || e.message));
w.eval(script);

const engineers = ["ROBIN", "NASH", "ABDUL", "LEO", "ALAN", "WADE", "MANDY", "Dr. DU"].map((n, i) => ({
  name: n, icon: ["🧭", "🏗️", "📐", "🔧", "⚡", "💻", "🛡️", "🚀"][i], deptNumber: i + 1, phase: "P1", role: n + " role", tagline: "t", persona: "p", shortRole: "x",
}));
const providers = {
  anthropic: { id: "anthropic", shortLabel: "Claude", icon: "🟧", authKind: "apikey", defaultModel: "claude-opus-5-5", modelSuggestions: ["claude-opus-5-5"], keyUrl: "https://x", keyPlaceholder: "sk-ant", blurb: "b" },
  ollama: { id: "ollama", shortLabel: "Ollama", icon: "🦙", authKind: "local", defaultModel: "", modelSuggestions: [], keyUrl: "https://y", keyPlaceholder: "", blurb: "b" },
};
const solverTool = { id: "t1", name: "calc_cantilever_stress", title: "Calculator: calc_cantilever_stress", category: "solver", input: { force_n: 40 }, output: '{"stress_mpa": 44.4}', ok: true, durationMs: 120, approval: "auto", imageUris: [] };
const shotTool = { id: "t2", name: "take_screenshot", title: "Screenshot", category: "screen", input: {}, output: "Screenshot 1568x882", ok: true, durationMs: 900, approval: "once", imageUris: [{ path: "C:/x.png", uri: "https://file+.vscode-resource/x.png" }] };
const state = {
  version: "0.6.0", platform: "win32", trusted: true,
  session: { id: "s1", title: "Bracket", bookmarked: true, summarized: 0 },
  turns: [
    { id: "u1", role: "user", content: "Check my <bracket>", attachments: ["a.txt"], imageUris: [{ path: "C:/p.png", uri: "https://r/p.png" }], timestamp: "" },
    { id: "a1", role: "assistant", content: "📐 **ABDUL**\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```py\nprint(1)\n```", engineerName: "ABDUL", engineerIcon: "📐",
      route: { engineer: "ABDUL", reason: "cad/sim question", handoffFrom: "ROBIN", handoffReason: "stress" },
      segments: [{ kind: "text", text: "📐 **ABDUL** checking" }, { kind: "tool", toolId: "t1" }, { kind: "tool", toolId: "t2" }, { kind: "text", text: "Stress is 44 MPa\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```py\nprint(1)\n```" }],
      tools: [solverTool, shotTool], verification: "solver", model: "Claude · claude-opus-5-5", imageUris: [], timestamp: "" },
    { id: "a2", role: "assistant", content: "Use 26 MPa", engineerName: "LEO", engineerIcon: "🔧", tools: [], verification: "unchecked-numbers", imageUris: [], stopped: true, timestamp: "" },
    { id: "x", role: "alert", content: "**Model unreachable**", timestamp: "", imageUris: [], tools: [] },
  ],
  live: null, busy: false, approvals: [],
  attachments: [{ id: "i1", kind: "image", label: "sketch.png", detail: "C:/s.png", uri: "https://r/s.png" }, { id: "f1", kind: "file", label: "bom.csv", detail: "" }],
  connection: { provider: "anthropic", model: "claude-opus-5-5", ollamaBaseUrl: "http://localhost:11434" },
  providers, statuses: { anthropic: { hasKey: true, maskedKey: "sk-an••••abcd" }, ollama: {} },
  engineers, pinned: null, permissionMode: "ask",
  project: { hasFolder: true, initialized: true, name: "robot-dog", phase: "P1", gate2: false, costCap: 1200, costAlloc: 300, openTickets: 1, decisions: 2 },
  onboardingDone: true, forceWelcome: false, openModel: false,
};
const send = (m) => w.dispatchEvent(new w.MessageEvent("message", { data: m }));
const $ = (s) => w.document.querySelector(s);
const click = (el) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));

send({ type: "state", state });
assert.ok($(".thread .msg.user"), "user message rendered");
assert.ok(!$(".thread").innerHTML.includes("<bracket>"), "user text escaped");
assert.ok($(".badge.ok"), "solver badge");
assert.ok($(".badge.warn"), "unchecked badge");
assert.ok($(".handoff").textContent.includes("ROBIN"), "hand-off line");
assert.strictEqual(w.document.querySelectorAll("details.tool").length, 2);
assert.ok($(".tool-images img"), "screenshot thumbnail");
assert.ok($(".md table"), "markdown table");
assert.ok($(".stopped-tag"), "stopped tag");
assert.ok($(".msg.alert"), "alert");
assert.strictEqual(w.document.querySelectorAll(".chip").length, 2, "attachment chips");
assert.ok($(".project-line").textContent.includes("robot-dog"));
assert.ok(!w.document.querySelector(".tabs"), "no tabs");

// popovers
click($('[data-action="popover"][data-name="engineer"]'));
assert.ok($(".popover"), "engineer menu open");
click([...w.document.querySelectorAll('[data-action="pickEngineer"]')].find((b) => b.dataset.name === "ALAN"));
assert.deepStrictEqual(JSON.parse(JSON.stringify(posted.slice(-1)[0])), { type: "pickEngineer", name: "ALAN" });
assert.ok(!$(".popover"), "menu closes");
click($('[data-action="popover"][data-name="plus"]'));
click([...w.document.querySelectorAll('[data-action="attach"]')].find((b) => b.dataset.kind === "image"));
assert.deepStrictEqual(JSON.parse(JSON.stringify(posted.slice(-1)[0])), { type: "attach", kind: "image" });

// model dialog
click($('[data-action="openModel"]'));
assert.ok($(".modal .provider-grid"), "model dialog");
click($('[data-action="closeModal"]'));
assert.ok(!$(".modal"));

// live turn with approval, typing preserved during live updates
const ta = $("#input");
ta.value = "draft text";
ta.dispatchEvent(new w.Event("input", { bubbles: true }));
const liveTurn = { id: "L", role: "assistant", content: "Working", engineerName: "WADE", engineerIcon: "💻", segments: [{ kind: "text", text: "Working" }, { kind: "tool", toolId: "c1" }],
  tools: [{ id: "c1", name: "run_command", title: "Run: python build.py", category: "command", input: { command: "python build.py" }, output: "", ok: false, running: true, durationMs: 0, imageUris: [] }], imageUris: [], route: { engineer: "WADE", reason: "fw" } };
send({ type: "state", state: { ...state, busy: true, live: { turn: liveTurn, status: "Thinking…" } } });
send({ type: "live", live: { turn: liveTurn, status: "Run: python build.py…" }, approvals: [{ id: "ap1", toolId: "c1", category: "command", title: "Run: python build.py", detail: "python build.py\nin C:/p", diffId: "d1" }] });
assert.ok($("#live .approval"), "approval card inside live turn");
assert.strictEqual($("#live-status").textContent, "Run: python build.py…");
assert.strictEqual($("#input").value, "draft text", "draft survives live updates");
click([...w.document.querySelectorAll('[data-action="approve"]')].find((b) => b.dataset.decision === "session"));
assert.deepStrictEqual(JSON.parse(JSON.stringify(posted.slice(-1)[0])), { type: "approval", id: "ap1", decision: "session" });
assert.ok([...w.document.querySelectorAll('[data-action="approve"]')].some((b) => b.dataset.decision === "always"), "Always allow button");
click($('[data-action="openDiff"]'));
assert.deepStrictEqual(JSON.parse(JSON.stringify(posted.slice(-1)[0])), { type: "openDiff", diffId: "d1" });
$("#input").dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
assert.deepStrictEqual(JSON.parse(JSON.stringify(posted.slice(-1)[0])), { type: "stop" });

// send
send({ type: "state", state: { ...state, busy: false, live: null } });
const ta2 = $("#input");
ta2.value = "hello team";
ta2.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
assert.deepStrictEqual(JSON.parse(JSON.stringify(posted.slice(-1)[0])), { type: "send", text: "hello team" });

// welcome on first run, empty state
const dom2 = new JSDOM('<!DOCTYPE html><body><div id="app"></div></body>', { runScripts: "outside-only" });
const w2 = dom2.window;
w2.acquireVsCodeApi = () => ({ postMessage() {}, getState: () => ({}), setState() {} });
w2.eval(script);
w2.dispatchEvent(new w2.MessageEvent("message", { data: { type: "state", state: { ...state, turns: [], onboardingDone: false, project: { hasFolder: true, initialized: false } } } }));
assert.ok(w2.document.querySelector(".modal"), "welcome dialog on first run");
assert.ok(w2.document.querySelector(".hero .starter"), "empty-state starters");

// ---- v0.7: the flowchart reply from the user's screenshot renders clean ----
const T = (id, name, category, title, extra) => Object.assign({ id, name, category, title, input: {}, output: "ok", ok: true, durationMs: 50, approval: "once", imageUris: [] }, extra || {});
const draft = { path: "C:/store/draft.png", uri: "https://r/draft.png" };
const final = { path: "C:/store/final.png", uri: "https://r/final.png" };
const flow = {
  id: "flow", role: "assistant", engineerName: "ROBIN", engineerIcon: "🧭", route: { engineer: "ROBIN", reason: "follow-up" }, verification: "none", imageUris: [], timestamp: "",
  content: "",
  tools: [
    T("w", "write_file", "file-write", "Write draw_device_flowchart.py"),
    T("r", "run_command", "command", 'Run: python "C:\\Users\\User\\Downloads\\draw_device_flowchart.py"'),
    T("rd", "read_file", "file-read", "Read device_development_flowchart.png", { input: { path: "C:/Users/User/Downloads/device_development_flowchart.png" }, imageUris: [draft] }),
    T("e1", "edit_file", "file-write", "Edit draw_device_flowchart.py"),
    T("e2", "edit_file", "file-write", "Edit draw_device_flowchart.py"),
    T("r2", "run_command", "command", "Run: python draw_device_flowchart.py"),
    T("sh", "show_image", "file-read", "Show device_development_flowchart.png", { input: { path: "C:/Users/User/Downloads/device_development_flowchart.png" }, imageUris: [final] }),
  ],
  segments: [
    { kind: "text", text: "I'll draw it as an image using a script." },
    { kind: "tool", toolId: "w" }, { kind: "tool", toolId: "r" }, { kind: "tool", toolId: "rd" },
    { kind: "text", text: "Two description lines run past their box edges. I'll shorten those lines." },
    { kind: "tool", toolId: "e1" }, { kind: "tool", toolId: "e2" }, { kind: "tool", toolId: "r2" }, { kind: "tool", toolId: "sh" },
    { kind: "text", text: "🧭 **ROBIN**\n\n**How to read it**\n\n| Part | Meaning |\n|---|---|\n| Diamonds | Gates |\n\n> **Quick Questions**\n> 1. Editable PowerPoint? *(Default: no)*" },
  ],
};
send({ type: "state", state: { ...state, turns: [{ id: "q", role: "user", content: "create a flowchart of creating any device", imageUris: [], timestamp: "" }, flow], live: null, busy: false } });
const msg = [...w.document.querySelectorAll(".msg.assistant")].pop();
assert.ok(w.document.querySelector(".msg.user .bubble"), "user question card");
const shown = msg.querySelectorAll(".deliverables img");
assert.strictEqual(shown.length, 1, "exactly one main image");
assert.strictEqual(shown[0].getAttribute("src"), final.uri, "the final version, not the draft");
const steps = msg.querySelector("details.steps");
assert.ok(steps && !steps.open, "work folded into a closed steps panel");
assert.match(steps.querySelector("summary").textContent, /7 steps/);
const visible = [...msg.children].filter((c) => !c.matches("details.steps")).map((c) => c.textContent).join(" ");
assert.ok(!/draw_device_flowchart\.py|I'll draw it|shorten those lines/.test(visible), "scripts and narration are not visible");
assert.ok(/How to read it/.test(visible) && /Quick Questions/.test(visible), "answer and quick questions visible");
assert.ok(!/\*\*ROBIN\*\*|^\s*🧭\s*ROBIN\s*How/.test(msg.querySelector(".deliverables + .md").textContent), "duplicate name line removed");
assert.ok(msg.querySelector(".deliverables").compareDocumentPosition(msg.querySelector(".deliverables + .md")) & 4, "image above the answer");
// enlarge and return
click(shown[0]);
assert.ok($(".lightbox .lb-img"), "image enlarged");
click($(".lightbox .lb-img"));
assert.ok($(".lightbox"), "clicking the picture itself keeps it open");
click([...w.document.querySelectorAll('.lightbox [data-action="saveImageAs"]')][0]);
assert.deepStrictEqual(JSON.parse(JSON.stringify(posted.slice(-1)[0])), { type: "saveImageAs", path: final.path });
w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
assert.ok(!$(".lightbox"), "Esc returns to the chat");
// tools section in the model dialog
click($('[data-action="openModel"]'));
assert.ok($("#tWeb") && $("#tImage") && $("#tk-openai"), "tools section");
$("#tImage").value = "gemini";
$("#tImage").dispatchEvent(new w.Event("change", { bubbles: true }));
assert.deepStrictEqual(JSON.parse(JSON.stringify(posted.slice(-1)[0])), { type: "setToolSetting", key: "imageProvider", value: "gemini" });
click($('[data-action="closeModal"]'));

// ---- v0.9: question card (intake grill), unchecked-claim badge, tool-server menu ----
const qturn = { id: "QL", role: "assistant", content: "", engineerName: "ROBIN", engineerIcon: "🧭", segments: [], tools: [], imageUris: [] };
send({ type: "state", state: { ...state, busy: true, live: { turn: qturn, status: "Question: Where will it work?…" } } });
send({ type: "live", live: { turn: qturn, status: "Waiting for your answer…" }, approvals: [], questions: [{ id: "q1", toolId: "t", question: "Where will it work?", options: ["Indoor demo", "Outdoor terrain"] }] });
assert.ok($("#live .question"), "question card shown");
assert.strictEqual(w.document.querySelectorAll('#live [data-action="answerOption"]').length, 2);
click([...w.document.querySelectorAll('#live [data-action="answerOption"]')][1]);
assert.deepStrictEqual(JSON.parse(JSON.stringify(posted.slice(-1)[0])), { type: "answer", id: "q1", text: "Outdoor terrain" });
const other = $("#qother-q1");
other.value = "Warehouse floor";
other.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
assert.deepStrictEqual(JSON.parse(JSON.stringify(posted.slice(-1)[0])), { type: "answer", id: "q1", text: "Warehouse floor" });
const claim = { id: "C", role: "assistant", content: "It is safe.", engineerName: "LEO", engineerIcon: "🔧", verification: "unverified-claim", tools: [], imageUris: [], timestamp: "" };
send({ type: "state", state: { ...state, busy: false, live: null, turns: [claim], toolServers: { configured: 2, failed: ["kicad"] } } });
assert.match($(".badge.warn").textContent, /Claim not backed by a check/);
click($('[data-action="popover"][data-name="project"]'));
const menu = $(".popover").textContent;
assert.ok(/Tool servers \(2\)/.test(menu) && /Not starting: kicad/.test(menu) && /Open in Claude Code/.test(menu) && /Skill tests/.test(menu), "project menu entries");
click([...w.document.querySelectorAll('[data-action="runCommand"]')].find((b) => b.dataset.cmd === "urdt-pd.manageToolServers"));
assert.deepStrictEqual(JSON.parse(JSON.stringify(posted.slice(-1)[0])), { type: "runCommand", command: "urdt-pd.manageToolServers" });

assert.deepStrictEqual(errors, [], "no script errors");
console.log("webview smoke test passed (" + posted.length + " messages posted)");
