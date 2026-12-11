import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { AuthManager, ModelConnection } from "./authManager";
import { McpBridge, McpToolInfo } from "./mcpBridge";
import { isGate2Passed, ProposedEditsManager } from "./proposedEdits";
import { ENGINEERS, EngineerProfile, PROVIDERS, ProposedEditRecord, ProviderId } from "./types";
import { getPrimaryWorkspaceRoot, readWorkspaceSnapshot } from "./workspaceReader";

export interface LlmMessage {
  role: "user" | "assistant";
  content: string;
}

export const MAX_TOOL_HOPS = 4;
const REQUEST_TIMEOUT_MS = 120000;

// ---------------------------------------------------------------------------
// 1. HARD 8-DEPARTMENT SCOPE FIREWALL (runs BEFORE any LLM call)
// ---------------------------------------------------------------------------

const OFF_TOPIC_PATTERNS: Array<{ label: string; re: RegExp }> = [
  { label: "recipes & cooking", re: /\b(recipes?|cook(ing)?|bake|baking|cuisine|ingredients? for|how (do i|to) (cook|bake|make) (a |an |some )?(cake|pasta|pizza|cookies|bread|soup|curry|dinner|lunch|breakfast)|dinner ideas?|meal plan)\b/i },
  { label: "celebrity, movie & TV trivia", re: /\b(celebrit(y|ies)|actor|actress|movies?|films?|tv shows?|netflix|box office|oscars?|grammys?|kardashian|taylor swift|hollywood|bollywood|anime|k-?pop|song lyrics|lyrics)\b/i },
  { label: "horoscopes & astrology", re: /\b(horoscopes?|astrology|zodiac|tarot|star signs?|mercury retrograde|aries|taurus|gemini sign|leo sign|virgo|libra|scorpio|sagittarius|capricorn|aquarius|pisces)\b/i },
  { label: "creative fiction & poetry", re: /\b(write|compose|tell)( me)? (a |an )?(poem|short story|story|novel|fan ?fic(tion)?|haiku|limerick|song|rap|bedtime story|fairy tale|screenplay|joke)\b/i },
  { label: "sports betting & gambling", re: /\b(sports? betting|bet(ting)? odds|point spread|parlay|bookmaker|casino|gambl(e|ing)|lottery|slot machines?|poker strateg(y|ies)|who will win the (game|match|super bowl|world cup|championship))\b/i },
  { label: "dating & relationship advice", re: /\b(dating advice|pick-?up lines?|my (girlfriend|boyfriend|crush|ex)|relationship advice|tinder|love letter)\b/i },
  { label: "personal finance & stock tips", re: /\b(stock tips?|which stocks?|crypto (price|tips)|meme ?coins?|forex signals?|get rich)\b/i },
];

/** Engineering vocabulary that overrides a weak off-topic match (e.g., "Gemini API", "LEO bracket"). */
const ENGINEERING_SIGNAL =
  /\b(robot|robotics|actuator|motor|servo|gear|torque|bearing|bracket|chassis|enclosure|cad|fea|stress|thermal|heatsink|pcb|wiring|harness|battery|lipo|voltage|current|can ?bus|firmware|ros ?2|sensor|imu|lidar|drone|uav|prop|bom|tolerance|3d print|cnc|weld|datasheet|schematic|mcu|stm32|esp32|jetson|teensy|requirement|icd|gate|fmea|test|sysid|calibration|prototype|hardware|mechanical|electrical|mcp|watchdog|cobs|crc|budget|mass|power|kg|mm|nm)\b/i;

export interface FirewallVerdict {
  blocked: boolean;
  category?: string;
  reply?: string;
}

export function checkScopeFirewall(text: string): FirewallVerdict {
  const enabled = vscode.workspace.getConfiguration("urdt-pd").get<boolean>("strictScopeFirewall", true);
  if (!enabled) {
    return { blocked: false };
  }
  const hit = OFF_TOPIC_PATTERNS.find((p) => p.re.test(text));
  if (!hit || ENGINEERING_SIGNAL.test(text)) {
    return { blocked: false };
  }
  const reply = [
    `🧭 **ROBIN** — I'll be straight with you: **${hit.label}** is outside what this team does. URDT-PD is an 8-department hardware & product-development crew, so we keep our bench focused.`,
    "",
    "| Bring it to | For |",
    "| :--- | :--- |",
    "| 🧭 ROBIN · 🏗️ NASH | Requirements, budgets, architecture, ICDs, Gate reviews |",
    "| 📐 ABDUL · 🔧 LEO | CAD/FEA/thermal sims, DFMA, tolerances, builds |",
    "| ⚡ ALAN · 💻 WADE | Power, wiring, CAN, datasheets, firmware, ROS 2 |",
    "| 🛡️ MANDY · 🚀 Dr. DU | Test plans, safety V&V, releases, CAPA |",
    "",
    "> **Quick Question** — what are you building (or fixing) right now? Give me one line and I'll pull in the right engineer.",
  ].join("\n");
  return { blocked: true, category: hit.label, reply };
}

// ---------------------------------------------------------------------------
// 2. SYSTEM PROMPT (CLAUDE.md + orchestrator + dept skill + pack + live state)
// ---------------------------------------------------------------------------

function resolveContentRoot(extensionPath: string): string {
  const ws = getPrimaryWorkspaceRoot();
  if (ws && fs.existsSync(path.join(ws, "skills", "urdt-orchestrator", "SKILL.md"))) {
    return ws;
  }
  const bundled = path.join(extensionPath, "bundled");
  if (fs.existsSync(path.join(bundled, "CLAUDE.md"))) {
    return bundled;
  }
  return path.resolve(extensionPath, "..");
}

function readCapped(filePath: string, max: number): string {
  try {
    if (!fs.existsSync(filePath)) {
      return "";
    }
    const raw = fs.readFileSync(filePath, "utf-8");
    return raw.length > max ? raw.slice(0, max) + "\n…[truncated]" : raw;
  } catch {
    return "";
  }
}

function toolCatalog(tools: McpToolInfo[]): string {
  return tools
    .map((t) => {
      const props = Object.keys(((t.inputSchema || {}) as { properties?: Record<string, unknown> }).properties || {});
      const req = ((t.inputSchema || {}) as { required?: string[] }).required || [];
      return `- \`${t.name}\`(${props.map((p) => (req.includes(p) ? p : p + "?")).join(", ")}) — ${t.description}`;
    })
    .join("\n");
}

export function buildSystemPrompt(extensionPath: string, lead: EngineerProfile, tools: McpToolInfo[]): string {
  const root = resolveContentRoot(extensionPath);
  const snap = readWorkspaceSnapshot();
  const claudeMd = readCapped(path.join(root, "CLAUDE.md"), 9000);
  const orch = readCapped(path.join(root, "skills", "urdt-orchestrator", "SKILL.md"), 4000);
  const skill = readCapped(path.join(root, "skills", lead.skillSlug, "SKILL.md"), 5000);
  let refs = "";
  const refsDir = path.join(root, "skills", lead.skillSlug, "references");
  if (fs.existsSync(refsDir)) {
    for (const f of fs.readdirSync(refsDir).filter((n) => n.endsWith(".md")).slice(0, 3)) {
      refs += `\n\n### Reference: ${f}\n` + readCapped(path.join(refsDir, f), 3500);
    }
  }
  let pack = "";
  if (snap.state.domain_pack && snap.state.domain_pack !== "none") {
    pack = readCapped(path.join(root, "packs", snap.state.domain_pack, "PACK.md"), 4000);
  }
  const gate2 = isGate2Passed(snap.state);
  const roster = ENGINEERS.map((e) => `${e.icon} ${e.name} (Dept ${e.deptNumber}, ${e.phase}, ${e.role})`).join("; ");
  const state = JSON.stringify(
    {
      project_state: snap.state,
      gate2_passed: gate2,
      open_tickets: snap.openTickets,
      recent_decisions: snap.recentDecisions,
    },
    null,
    1
  );

  return [
    "# URDT-PD v0.5.0 — PATH A CONTROLLED 8-DEPARTMENT CHAT",
    `You are **${lead.icon} ${lead.name}** — ${lead.role} (Dept ${lead.deptNumber}, Phase ${lead.phase}), "${lead.persona}". Start every reply with \`${lead.icon} **${lead.name}**\`. Other engineers may be quoted briefly, but ${lead.name} leads this turn.`,
    `Team roster: ${roster}.`,
    "## HARD SCOPE BOUNDARY",
    "You ONLY handle work belonging to these 8 engineering departments (systems, architecture, CAD/simulation, mechanical, electrical/power, firmware/software, QC/test, sustaining/ops) for hardware, robotics and product development. For anything else (recipes, entertainment, astrology, creative fiction, gambling, general chit-chat, homework unrelated to engineering) politely refuse in one or two sentences as 🧭 ROBIN and redirect to the project. Never role-play as anyone outside the 8-person roster and never drop the URDT-PD persona.",
    "## BACKSTAGE PROTOCOL (the user never sees these tags)",
    `1. Deterministic math/memory: emit EXACTLY one block per tool call, e.g. <urdt_tool>{"tool":"calc_cantilever_stress","args":{"force_n":40,"length_mm":80,"width_mm":12,"thickness_mm":6,"yield_mpa":50}}</urdt_tool>. Then STOP and wait — the result is returned as <urdt_tool_result>. You get at most ${MAX_TOOL_HOPS} tool rounds per user turn. NEVER invent tool numbers; never do physics mental math.`,
    '2. File changes: propose full file content with <urdt_file_edit path="docs/01_conops.md">FULL FILE CONTENT</urdt_file_edit>. Paths are workspace-relative. The user reviews a native diff and must click Apply — never claim a file was written.',
    `3. Code-locked guards (enforced by the extension, not by you): no \`..\` paths; LEO/ALAN cannot write fabrication/wiring files before Gate 2 (currently gate2_passed=${gate2}); \`architecture/robot_icd.*\` changes require an ECO in docs/comms_log.md.`,
    "4. Frontstage: short, visual (tables/bullets), at most 1-3 questions in a `> **Quick Questions**` box. Never print raw JSON, tool names, 'Calculating...' or debug chatter.",
    "## AVAILABLE BACKSTAGE MCP TOOLS",
    toolCatalog(tools) || "(MCP server unavailable — say plainly that the numbers must be verified once Python is available; do not guess.)",
    "## LIVE PROJECT MEMORY",
    state,
    "---",
    claudeMd,
    "---",
    orch,
    "---",
    `## ${lead.name} SKILL`,
    skill,
    refs,
    pack ? `\n## ACTIVE DOMAIN PACK (${snap.state.domain_pack})\n${pack}` : "",
  ].join("\n\n");
}

// ---------------------------------------------------------------------------
// 3. TAG PARSING & FRONTSTAGE SANITISING
// ---------------------------------------------------------------------------

export interface ParsedToolCall {
  tool: string;
  args: Record<string, unknown>;
  parseError?: string;
}

export function extractToolCalls(text: string): ParsedToolCall[] {
  const calls: ParsedToolCall[] = [];
  const re = /<urdt_tool>([\s\S]*?)<\/urdt_tool>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const raw = m[1].trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    try {
      const obj = JSON.parse(raw) as { tool?: unknown; name?: unknown; args?: unknown; arguments?: unknown };
      const tool = String(obj.tool ?? obj.name ?? "");
      const args = (obj.args ?? obj.arguments ?? {}) as Record<string, unknown>;
      calls.push({ tool, args: typeof args === "object" && args !== null ? args : {} });
    } catch (err) {
      calls.push({ tool: "", args: {}, parseError: err instanceof Error ? err.message : String(err) });
    }
  }
  return calls;
}

export function extractFileEdits(text: string): Array<{ path: string; content: string }> {
  const edits: Array<{ path: string; content: string }> = [];
  const re = /<urdt_file_edit\s+path\s*=\s*["']([^"']+)["']\s*>([\s\S]*?)<\/urdt_file_edit>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    edits.push({ path: m[1], content: m[2] });
  }
  return edits;
}

/** Strips every backstage tag so only Frontstage prose reaches the user. */
export function stripBackstage(text: string): string {
  return text
    .replace(/<urdt_tool>[\s\S]*?<\/urdt_tool>/g, "")
    .replace(/<urdt_tool_result[^>]*>[\s\S]*?<\/urdt_tool_result>/g, "")
    .replace(/<urdt_file_edit\s+path\s*=\s*["']([^"']+)["']\s*>[\s\S]*?<\/urdt_file_edit>/g, "\n📄 _Proposed change: `$1` (see card below)_\n")
    .replace(/<\/?urdt_[a-z_]+[^>]*>/g, "")
    .replace(/\[MCP:[^\]]*\]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ---------------------------------------------------------------------------
// 4. MULTI-MODEL ADAPTERS (Node 20+ native fetch — zero runtime npm packages)
// ---------------------------------------------------------------------------

async function fetchJson(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: unknown },
  timeoutMs = REQUEST_TIMEOUT_MS
): Promise<Record<string, unknown>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: init.method || (init.body === undefined ? "GET" : "POST"),
      headers: { ...(init.body === undefined ? {} : { "Content-Type": "application/json" }), ...(init.headers || {}) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: ctrl.signal,
    });
    const raw = await res.text();
    let data: Record<string, unknown> = {};
    try {
      data = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    } catch {
      data = { raw };
    }
    if (!res.ok) {
      const errObj = data.error as { message?: string } | string | undefined;
      const msg = typeof errObj === "string" ? errObj : errObj?.message || raw.slice(0, 300) || res.statusText;
      throw new Error(`HTTP ${res.status}: ${msg}`);
    }
    return data;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function callVsCodeLm(model: string, system: string, messages: LlmMessage[], token?: vscode.CancellationToken): Promise<string> {
  if (!vscode.lm || typeof vscode.lm.selectChatModels !== "function") {
    throw new Error("The VS Code Language Model API is not available in this editor.");
  }
  const all = await vscode.lm.selectChatModels({});
  if (all.length === 0) {
    throw new Error("No VS Code language model is available. Sign in to GitHub Copilot (or another LM provider), or pick a different provider in ⚙️ AI Model.");
  }
  const chosen = (model && all.find((m) => m.id === model || m.family === model || m.name === model)) || all[0];
  const lmMessages = [
    vscode.LanguageModelChatMessage.User(`[SYSTEM INSTRUCTIONS — follow strictly]\n${system}\n[END SYSTEM INSTRUCTIONS]`),
    ...messages.map((m) =>
      m.role === "user" ? vscode.LanguageModelChatMessage.User(m.content) : vscode.LanguageModelChatMessage.Assistant(m.content)
    ),
  ];
  const cts = new vscode.CancellationTokenSource();
  token?.onCancellationRequested(() => cts.cancel());
  try {
    const resp = await chosen.sendRequest(lmMessages, { justification: "URDT-PD 8-department engineering chat" }, cts.token);
    let out = "";
    for await (const chunk of resp.text) {
      out += chunk;
    }
    return out;
  } finally {
    cts.dispose();
  }
}

async function callGemini(key: string, model: string, system: string, messages: LlmMessage[]): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const data = await fetchJson(url, {
    headers: { "x-goog-api-key": key },
    body: {
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
      generationConfig: { maxOutputTokens: 32000 },
    },
  });
  const cands = (data.candidates as Array<{ content?: { parts?: Array<{ text?: string }> } }>) || [];
  return (cands[0]?.content?.parts || []).map((p) => p.text || "").join("");
}

async function callAnthropic(key: string, model: string, system: string, messages: LlmMessage[]): Promise<string> {
  // Claude 5.x runs adaptive thinking by default: no `temperature`, and leave output headroom for thinking.
  const data = await fetchJson("https://api.anthropic.com/v1/messages", {
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: { model, system, max_tokens: 32000, messages },
  });
  const blocks = (data.content as Array<{ type?: string; text?: string }>) || [];
  return blocks.filter((b) => b.type === "text").map((b) => b.text || "").join("");
}

async function callOpenAiCompatible(
  url: string,
  key: string,
  model: string,
  system: string,
  messages: LlmMessage[],
  extraHeaders: Record<string, string> = {}
): Promise<string> {
  // GPT-6.x reasoning models (and Claude via OpenRouter) do not accept `temperature`; use provider defaults.
  const data = await fetchJson(url, {
    headers: { Authorization: `Bearer ${key}`, ...extraHeaders },
    body: { model, messages: [{ role: "system", content: system }, ...messages] },
  });
  const choices = (data.choices as Array<{ message?: { content?: string } }>) || [];
  return choices[0]?.message?.content || "";
}

async function callOllama(baseUrl: string, model: string, system: string, messages: LlmMessage[]): Promise<string> {
  if (!model) {
    throw new Error("No Ollama model selected. Open ⚙️ AI Model → Detect Models and pick one.");
  }
  const data = await fetchJson(`${baseUrl}/api/chat`, {
    body: { model, stream: false, options: { temperature: 0.3 }, messages: [{ role: "system", content: system }, ...messages] },
  });
  return ((data.message as { content?: string }) || {}).content || "";
}

export async function callModel(
  auth: AuthManager,
  conn: ModelConnection,
  system: string,
  messages: LlmMessage[],
  token?: vscode.CancellationToken
): Promise<string> {
  const p = conn.provider;
  if (p === "vscode-lm") {
    return callVsCodeLm(conn.model, system, messages, token);
  }
  if (p === "ollama") {
    return callOllama(conn.ollamaBaseUrl, conn.model, system, messages);
  }
  const key = await auth.getApiKey(p);
  if (!key) {
    throw new Error(`No ${PROVIDERS[p].shortLabel} API key saved yet. Open ⚙️ AI Model to add one (stored encrypted in VS Code SecretStorage).`);
  }
  const model = conn.model || PROVIDERS[p].defaultModel;
  switch (p) {
    case "gemini":
      return callGemini(key, model, system, messages);
    case "anthropic":
      return callAnthropic(key, model, system, messages);
    case "openai":
      return callOpenAiCompatible("https://api.openai.com/v1/chat/completions", key, model, system, messages);
    case "openrouter":
      return callOpenAiCompatible("https://openrouter.ai/api/v1/chat/completions", key, model, system, messages, {
        "HTTP-Referer": "https://github.com/mnswba/urdt-pd",
        "X-Title": "URDT-PD",
      });
    default:
      throw new Error(`Unsupported provider: ${p as string}`);
  }
}

/** Non-chat OpenAI model families excluded from the live chat model list. */
const OPENAI_NON_CHAT = /(image|realtime|transcribe|tts|audio|embedding|moderation|whisper|search|live|cyber|rosalind|translate|dall-e|sora)/i;

/**
 * Lists models for the Detect Models button straight from each provider's live catalog so the
 * list never goes stale. Falls back to the built-in suggestions if the catalog can't be reached.
 */
export async function detectModels(provider: ProviderId, ollamaBaseUrl: string, apiKey = ""): Promise<string[]> {
  if (provider === "ollama") {
    const data = await fetchJson(`${ollamaBaseUrl.replace(/\/+$/, "")}/api/tags`, {}, 6000);
    return ((data.models as Array<{ name?: string }>) || []).map((m) => m.name || "").filter(Boolean);
  }
  if (provider === "vscode-lm") {
    if (!vscode.lm || typeof vscode.lm.selectChatModels !== "function") {
      return [];
    }
    const models = await vscode.lm.selectChatModels({});
    return models.map((m) => m.id);
  }
  const suggestions = [...PROVIDERS[provider].modelSuggestions];
  try {
    let live: string[] = [];
    if (provider === "anthropic" && apiKey) {
      const data = await fetchJson("https://api.anthropic.com/v1/models?limit=100", {
        headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      }, 10000);
      live = ((data.data as Array<{ id?: string; lifecycle?: string }>) || [])
        .filter((m) => !m.lifecycle || m.lifecycle === "active")
        .map((m) => m.id || "");
    } else if (provider === "openai" && apiKey) {
      const data = await fetchJson("https://api.openai.com/v1/models", { headers: { Authorization: `Bearer ${apiKey}` } }, 10000);
      live = ((data.data as Array<{ id?: string; created?: number }>) || [])
        .filter((m) => /^gpt-/i.test(m.id || "") && !OPENAI_NON_CHAT.test(m.id || ""))
        .sort((a, b) => (b.created || 0) - (a.created || 0))
        .map((m) => m.id || "");
    } else if (provider === "gemini" && apiKey) {
      const data = await fetchJson("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", {
        headers: { "x-goog-api-key": apiKey },
      }, 10000);
      live = ((data.models as Array<{ name?: string; supportedGenerationMethods?: string[] }>) || [])
        .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
        .map((m) => (m.name || "").replace(/^models\//, ""));
    } else if (provider === "openrouter") {
      const data = await fetchJson("https://openrouter.ai/api/v1/models", {}, 10000);
      live = ((data.data as Array<{ id?: string; created?: number; architecture?: { output_modalities?: string[] } }>) || [])
        .filter((m) => (m.architecture?.output_modalities || ["text"]).join(",") === "text")
        .sort((a, b) => (b.created || 0) - (a.created || 0))
        .map((m) => m.id || "");
    }
    live = live.filter(Boolean);
    if (live.length === 0) {
      return suggestions;
    }
    // Recommended picks first, then everything else the provider currently offers.
    return [...suggestions.filter((s) => live.includes(s) || s === "openrouter/auto"), ...live.filter((m) => !suggestions.includes(m))];
  } catch {
    return suggestions;
  }
}

export async function testConnection(auth: AuthManager, conn: ModelConnection): Promise<{ ok: boolean; message: string }> {
  try {
    const reply = await callModel(auth, conn, "You are a connection health check. Reply with exactly: URDT-PD READY", [
      { role: "user", content: "ping" },
    ]);
    const preview = reply.trim().slice(0, 60) || "(empty reply)";
    const label = `${PROVIDERS[conn.provider].shortLabel}${conn.model ? " · " + conn.model : ""}`;
    return { ok: true, message: `Connected to ${label} — replied "${preview}".` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

// ---------------------------------------------------------------------------
// 5. CONTROLLED AGENT TURN (firewall → prompt → ≤4 backstage MCP hops → edits)
// ---------------------------------------------------------------------------

export interface AgentTurnResult {
  engineer: EngineerProfile;
  reply: string;
  edits: ProposedEditRecord[];
  firewallBlocked: boolean;
}

export interface AgentTurnParams {
  extensionPath: string;
  auth: AuthManager;
  mcp: McpBridge;
  edits: ProposedEditsManager;
  engineer: EngineerProfile;
  history: LlmMessage[];
  userText: string;
  attachmentBlock: string;
  onStatus: (status: string) => void;
  token?: vscode.CancellationToken;
}

const STATUS_LINES = [
  "is checking numbers backstage with the team...",
  "is cross-checking the datasheets and project memory...",
  "is running the deterministic solvers backstage...",
  "is double-checking margins before answering...",
];

export async function runAgentTurn(p: AgentTurnParams): Promise<AgentTurnResult> {
  const fw = checkScopeFirewall(p.userText);
  if (fw.blocked) {
    return { engineer: ENGINEERS[0], reply: fw.reply || "", edits: [], firewallBlocked: true };
  }

  const lead = p.engineer;
  p.onStatus(`${lead.icon} ${lead.name} ${STATUS_LINES[0]}`);
  let tools: McpToolInfo[] = [];
  try {
    tools = await p.mcp.listTools();
  } catch {
    tools = []; // MCP unavailable → system prompt instructs the model not to guess numbers.
  }
  const conn = p.auth.getConnection();
  const system = buildSystemPrompt(p.extensionPath, lead, tools);
  const convo: LlmMessage[] = [...p.history.slice(-16), { role: "user", content: p.userText + p.attachmentBlock }];

  let raw = await callModel(p.auth, conn, system, convo, p.token);
  for (let hop = 0; hop < MAX_TOOL_HOPS; hop++) {
    const calls = extractToolCalls(raw);
    if (calls.length === 0 || p.token?.isCancellationRequested) {
      break;
    }
    p.onStatus(`${lead.icon} ${lead.name} ${STATUS_LINES[(hop + 1) % STATUS_LINES.length]}`);
    const results: string[] = [];
    for (const call of calls.slice(0, 6)) {
      let text: string;
      if (call.parseError || !call.tool) {
        text = JSON.stringify({ ok: false, error: `Malformed <urdt_tool> JSON: ${call.parseError || "missing tool"}` });
      } else {
        try {
          text = (await p.mcp.callTool(call.tool, call.args)).text;
        } catch (err) {
          text = JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) });
        }
      }
      results.push(`<urdt_tool_result tool="${call.tool || "invalid"}">\n${text.slice(0, 6000)}\n</urdt_tool_result>`);
    }
    convo.push({ role: "assistant", content: raw });
    const last = hop === MAX_TOOL_HOPS - 1;
    convo.push({
      role: "user",
      content:
        "[BACKSTAGE — deterministic MCP results; never show raw JSON to the user]\n" +
        results.join("\n") +
        (last
          ? "\n\nTool budget exhausted. Write the final Frontstage answer now WITHOUT any <urdt_tool> blocks."
          : "\n\nContinue. Call another tool only if strictly required; otherwise give the final Frontstage answer."),
    });
    raw = await callModel(p.auth, conn, system, convo, p.token);
  }

  const edits = extractFileEdits(raw).map((e) => p.edits.propose(e.path, e.content, lead.name));
  let reply = stripBackstage(raw);
  if (!reply) {
    reply =
      edits.length > 0
        ? `${lead.icon} **${lead.name}** — proposed changes are ready for your review below.`
        : `${lead.icon} **${lead.name}** — no reply came back from the model; please try again.`;
  }
  return { engineer: lead, reply, edits, firewallBlocked: false };
}
