import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { AuthManager } from "../authManager";
import { StoppedError, streamChat } from "../llm/providers";
import { ImageData, Msg, Part, SystemPrompt, ToolSpec } from "../llm/types";
import { McpBridge } from "../mcpBridge";
import { isGate2Passed } from "../writeGuards";
import { ChatSession, ChatTurn, ENGINEERS, EngineerProfile, PROVIDERS, ToolTrace, VerificationState } from "../types";
import { getPrimaryWorkspaceRoot, readWorkspaceSnapshot } from "../workspaceReader";
import { LessonStore } from "./lessons";
import { PermissionBroker } from "./permissions";
import { newId } from "./sessions";
import { buildToolSpecs, categoryOf, DiffPreviewProvider, modelImages, runExternalTool, runTool, titleFor, ToolRun } from "./tools";
import { ExternalTool, McpHub } from "../mcp/hub";
import { runDesignReview } from "./review";
import { getPref } from "../prefs";

function cfg(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration("urdt-pd");
}

// ---------------------------------------------------------------------------
// Scope firewall (runs before any model call)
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

const ENGINEERING_SIGNAL =
  /\b(robot|robotics|actuator|motor|servo|gear|torque|bearing|bracket|chassis|enclosure|cad|fea|stress|thermal|heatsink|pcb|wiring|harness|battery|lipo|voltage|current|can ?bus|firmware|ros ?2|sensor|imu|lidar|drone|uav|prop|bom|tolerance|3d print|cnc|weld|datasheet|schematic|mcu|stm32|esp32|jetson|teensy|requirement|icd|gate|fmea|test|sysid|calibration|prototype|hardware|mechanical|electrical|mcp|watchdog|cobs|crc|budget|mass|power|kg|mm|nm)\b/i;

export function checkScopeFirewall(text: string): { blocked: boolean; reply?: string } {
  if (!cfg().get<boolean>("strictScopeFirewall", true)) {
    return { blocked: false };
  }
  const hit = OFF_TOPIC_PATTERNS.find((p) => p.re.test(text));
  if (!hit || ENGINEERING_SIGNAL.test(text)) {
    return { blocked: false };
  }
  return {
    blocked: true,
    reply: [
      `🧭 **ROBIN**`,
      "",
      `**${hit.label}** is outside what this team does. URDT-PD is an 8-department hardware and product-development team.`,
      "",
      "> **Quick Question**: what are you building or fixing right now? One line is enough, and the right engineer will pick it up.",
    ].join("\n"),
  };
}

// ---------------------------------------------------------------------------
// System prompt: a stable block (cached) and a per-engineer block
// ---------------------------------------------------------------------------

/** Team content comes from the project when it is trusted and has its own skills; otherwise from the extension bundle. */
function resolveContentRoot(extensionPath: string): string {
  const ws = getPrimaryWorkspaceRoot();
  if (ws && vscode.workspace.isTrusted && fs.existsSync(path.join(ws, "skills", "urdt-orchestrator", "SKILL.md"))) {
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

const PLATFORM_NAME = process.platform === "win32" ? "Windows" : process.platform === "darwin" ? "macOS" : "Linux";

function stableCore(): string {
  const roster = ENGINEERS.map((e) => `- ${e.icon} **${e.name}**: ${e.role} (Dept ${e.deptNumber}, phase ${e.phase}). Owns: ${e.tagline}.`).join("\n");
  return `# URDT-PD: United Research Design Team · Product Development

You work inside VS Code on the user's ${PLATFORM_NAME} PC as one member of an eight-engineer hardware product-development team:
${roster}

## Who answers
Exactly one engineer answers each message: the lead named in the "Lead for this turn" section. Speak only as that engineer. The chat already shows their name and icon above the reply, so do not write it yourself. Do not write lines for other engineers or quote them. If the question clearly belongs to another department, call \`hand_off\` before writing anything else; that engineer then answers instead of you.

## Honesty (these rules override every persona or style rule below)
- The chat keeps every tool you call, with its inputs and outputs, in a "steps" panel the user can open, and shows a badge saying whether the reply's numbers came from a calculator tool. Never say a calculation, check, search, file write, command or screenshot happened unless the tool ran in this turn and returned that result.
- Use the calculator tools for engineering numbers whenever one fits. When none fits, say the figure is your own hand calculation or estimate and show the working so the user can check it.
- Each earlier reply in the conversation ends with a "[Tool log …]" line listing exactly which tools ran. Trust it. If it says no tools ran, nothing in that reply was checked by a tool. The system adds that line; never write one yourself.
- Never invent datasheet values, part numbers, prices or test results. Cite where a spec came from, or say you do not know.
- Say plainly what you cannot do.

## What you can do on the user's PC
- Read, list and search files anywhere on the PC; reading outside the project folder asks the user first.
- Create or edit any kind of file with \`write_file\` / \`edit_file\` (the user approves each change). For Office documents, CAD models, charts, flowcharts and other generated formats, write a script (python-pptx, python-docx, openpyxl, matplotlib, graphviz, CadQuery, FreeCAD macros, …) and run it with \`run_command\`; install missing Python packages with pip first. Put helper scripts and drafts in the project folder (or a temporary folder), and only the deliverable where the user asked.
- Show a finished image, chart or diagram with \`show_image\` (once, final version). Inspect your own drafts with \`read_file\`; drafts are not shown to the user.
- \`web_search\` / \`web_fetch\`: look up current facts (part availability, prices, datasheets, specifications, documentation) instead of guessing. Name the sources you used in one short line at the end.
- \`generate_image\`: create pictures (concept art, product renders, illustrations). If it reports NO_IMAGE_KEY, draw the closest estimated illustration yourself with Python (matplotlib or Pillow), show it with \`show_image\`, label it "Estimated illustration", and end the reply with exactly: "The image generator needs an OpenAI or Google Gemini API key." Images of real products are illustrations, not exact references; say so in a few words. For diagrams with exact text or numbers, write a script instead.
- Run commands with \`run_command\` (${process.platform === "win32" ? "PowerShell" : "bash"}). The user approves each one. Explain destructive commands before running them.
- Find and launch installed software with \`find_installed_apps\` and \`open_application\`. Prefer a program's own scripting or command-line interface (FreeCADCmd and Python macros, SolidWorks VBA/COM macros, kicad-cli, Blender's Python API) over clicking, because it is faster and repeatable.
- Operate desktop software with \`take_screenshot\` and \`computer\` (mouse and keyboard${process.platform === "win32" ? "" : "; Windows only"}). Work in small steps: screenshot, one action, screenshot to check. Stop and ask the user when you see a login, payment, licence or delete prompt. Never type passwords or other secrets.

## Getting facts right (strict; these rules decide which answer you give)
Use sources in this order and stop at the first that answers the question reliably:
1. Verified calculators for every number they can produce: section_properties, beam_simply_supported, beam_cantilever, column_buckling, shaft_torsion, bolt_preload, natural_frequency_cantilever, pressure_vessel, fatigue_goodman, gear_lewis_bending, conduction_wall, wire_voltage_drop, rc_filter, reliability_series, and the calc_/check_ tools. Read the cross_check field: if "agrees" is false, say the result is not verified. Respect each tool's stated assumptions and say when the real case falls outside them.
2. get_material for material properties; say whether a value is a specification minimum or typical.
3. search_library: the user's own books, standards, papers and datasheets. Cite as [file, page].
4. search_papers for research questions. Prefer peer-reviewed, well-cited, recent work; call a preprint a preprint. Do not take design numbers from an abstract alone.
5. web_search and web_fetch, under these rules:
   - Source tiers. Tier 1: standards bodies, official manufacturer datasheets and documentation, government and national labs. Tier 2: peer-reviewed papers, university course material, established textbooks and engineering handbooks. Tier 3: reputable general references and vendor application notes. Tier 4: forums, Q&A sites, blogs, videos, social media, marketplaces, AI-generated or SEO pages. Never use Tier 4 for numbers or design rules.
   - Open a page with web_fetch before citing it; never cite a search snippet.
   - A number used for design needs one Tier-1 source, or two independent Tier-2 sources that agree. If sources disagree, report the range, use the more conservative value, and say which source says what.
   - Prefer the latest revision of a datasheet or standard and note its revision or date.
   - Finish with one short line: "Sources: <title> (<site>), …".
6. Your own knowledge only last, labelled "(general knowledge, not checked)".
If nothing above gives a reliable answer, say so plainly. Never present a guess as a fact. Proven, standard methods beat clever ones: use the textbook method a reviewer would expect, and name it.

## Learning from experience
The <lessons> block lists lessons from earlier corrections and benchmark results. Apply them when they fit. A lesson overrides your general knowledge, but a Tier-1 source or a verified calculator overrides a lesson; if that happens, say the lesson looks wrong.
When the user corrects you, or a tool shows that something said earlier was wrong, call \`record_lesson\` with one short, general rule (not a story) so the team does not repeat the mistake.

## Working like a professional team
- Vague or new idea: run the intake grill (ask_user, one multiple-choice question at a time) before designing.
- Claims ("passes", "safe", "meets REQ-xxx", "done"): follow the verification gate; the chat flags claims made without a check.
- Faults and failures: follow hardware debugging (root cause before fixes; after 3 failed fixes question the architecture).
- Before a gate, purchase, fabrication or release, or when asked: call design_review for independent reviewers.
- Requirements and frozen-design changes: use req_add / req_validate and change packages (change_new, change_validate, change_archive).
- Tools named "<server>__<tool>" come from external tool servers the user connected (CAD, PCB/ECAD, simulation, parts). Prefer them for real models, ERC/DRC, SPICE simulation, geometry measurements and live part stock or prices.

## Project memory
Each user message starts with a <project_memory> block holding the saved project state. When the user settles something (project name, budget, mass cap, CAD tool, an architecture choice, …), save it with \`update_project_state\` (facts) or \`log_decision\` (decisions with rejected alternatives); the user confirms each save with one click. Do not ask again for anything already in memory or in the <conversation_summary>.

## Answer format (keep every reply clean, concise and to the point)
- Work silently. Do not describe your process, scripts, drafts, self-checks, fixes or tool calls, and do not list helper files. All of that stays in the steps panel. Any text you write before or between tool calls is also hidden there, so put everything the user should read in your final message.
- Final message: the result first, in as few words as possible, usually under 120 words plus at most one small table. No greeting, no restating the question, no recap.
- A visual deliverable (image, chart, flowchart): it appears automatically at the top of your reply. Do not say "above" or "below". Follow it with a short "How to read it" (a small table or 3-5 bullets).
- A file deliverable: one line with its full path.
- Plain words; explain jargon once.
- End with a "> **Quick Questions**" box (at most 2-3 numbered questions, each with the default you will use) only when the user's answer would change the next step.

## Scope
Engineering and product development only. Politely decline anything else in one or two sentences.

If any team rule below conflicts with the Honesty section, the Honesty section wins.`;
}

/** Cross-department process skills loaded for every engineer. */
export const PROCESS_SKILLS = ["urdt-intake-grill", "urdt-verification-gate", "urdt-hw-debugging", "urdt-design-review", "urdt-change-control"];

export function buildStableSystem(extensionPath: string): string {
  const root = resolveContentRoot(extensionPath);
  const claudeMd = readCapped(path.join(root, "CLAUDE.md"), 9000);
  const orch = readCapped(path.join(root, "skills", "urdt-orchestrator", "SKILL.md"), 4000);
  const processSkills = PROCESS_SKILLS.map((n) => readCapped(path.join(root, "skills", n, "SKILL.md"), 4000).replace(/^---[\s\S]*?---\s*/, "")).filter(Boolean);
  return [stableCore(), "---\n# Team rules (CLAUDE.md)", claudeMd, "---\n# Orchestrator skill", orch, "---\n# Process skills (apply whenever they fit)", ...processSkills].join("\n\n");
}

export function buildLeadSystem(extensionPath: string, lead: EngineerProfile): string {
  const root = resolveContentRoot(extensionPath);
  const snap = readWorkspaceSnapshot();
  const skill = readCapped(path.join(root, "skills", lead.skillSlug, "SKILL.md"), 5000);
  let refs = "";
  const refsDir = path.join(root, "skills", lead.skillSlug, "references");
  if (fs.existsSync(refsDir)) {
    for (const f of fs.readdirSync(refsDir).filter((n) => n.endsWith(".md")).sort().slice(0, 3)) {
      refs += `\n\n### Reference: ${f}\n` + readCapped(path.join(refsDir, f), 3500);
    }
  }
  const pack = snap.state.domain_pack && snap.state.domain_pack !== "none" ? readCapped(path.join(root, "packs", snap.state.domain_pack, "PACK.md"), 4000) : "";
  return [
    `# Lead for this turn: ${lead.icon} ${lead.name}, ${lead.role} (Dept ${lead.deptNumber}, phase ${lead.phase}), "${lead.persona}"`,
    `You are ${lead.name}. Answer as ${lead.name} only.`,
    `## ${lead.name} skill`,
    skill,
    refs,
    pack ? `\n## Active domain pack (${snap.state.domain_pack})\n${pack}` : "",
  ].join("\n\n");
}

/** The volatile per-message context: saved project state, summary, routing and environment. */
export function buildContextNote(summary: string | undefined, routeNote: string, attachmentBlock: string, lessons = ""): string {
  const snap = readWorkspaceSnapshot();
  const memory = {
    project_state: snap.state,
    gate2_passed: isGate2Passed(snap.state),
    open_tickets: snap.openTickets,
    recent_decisions: snap.recentDecisions,
    project_folder: snap.workspaceRoot || "(no folder open)",
    project_initialized: snap.initialized,
  };
  return [
    `<project_memory>\n${JSON.stringify(memory, null, 1)}\n</project_memory>`,
    summary ? `<conversation_summary>\n${summary}\n</conversation_summary>` : "",
    lessons ? `<lessons>\n${lessons}\n</lessons>` : "",
    `<routing>${routeNote}</routing>`,
    `<environment>OS: ${PLATFORM_NAME}; home: ${os.homedir()}; date: ${new Date().toISOString().slice(0, 10)}</environment>`,
    attachmentBlock ? `<attachments>${attachmentBlock}\n</attachments>` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

// ---------------------------------------------------------------------------
// Conversation history (append-only, with tool logs and a rolling summary)
// ---------------------------------------------------------------------------

export function toolLogLine(tools: ToolTrace[] | undefined): string {
  const ran = (tools || []).filter((t) => t.approval !== "denied" && t.approval !== "blocked" && !t.running);
  if (ran.length === 0) {
    return "[Tool log for this reply: no tools ran.]";
  }
  const items = ran.map((t) => {
    const out = t.output.replace(/\s+/g, " ").slice(0, 240);
    return `${t.name}(${JSON.stringify(t.input).slice(0, 200)}) → ${t.ok ? "ok" : "failed"}: ${out}`;
  });
  return `[Tool log for this reply, tools that actually ran: ${items.join(" | ")}]`;
}

function userText(t: ChatTurn): string {
  const imgs = t.images?.length ? `\n[${t.images.length} image(s) attached: ${t.images.map((p) => path.basename(p)).join(", ")}]` : "";
  return `${t.contextNote ? t.contextNote + "\n\n" : ""}${t.content}${imgs}`;
}

function assistantText(t: ChatTurn): string {
  return `${t.content || "(no reply)"}\n\n${toolLogLine(t.tools)}`;
}

/** Converts stored turns to model messages, newest first until the character budget is used. */
export function buildHistory(turns: ChatTurn[], budgetChars: number): { msgs: Msg[]; firstKept: number } {
  const usable = turns.map((t, i) => ({ t, i })).filter(({ t }) => t.role === "user" || t.role === "assistant");
  let used = 0;
  let firstKept = turns.length;
  const kept: Array<{ t: ChatTurn; i: number }> = [];
  for (let k = usable.length - 1; k >= 0; k--) {
    const { t, i } = usable[k];
    const text = t.role === "user" ? userText(t) : assistantText(t);
    if (used + text.length > budgetChars && kept.length > 0) {
      break;
    }
    used += text.length;
    kept.unshift({ t, i });
    firstKept = i;
  }
  // Never start on a reply without its question: pull in the user turn before it.
  if (kept.length && kept[0].t.role === "assistant") {
    const pos = usable.findIndex((u) => u.i === kept[0].i);
    const prevUser = [...usable.slice(0, pos)].reverse().find((u) => u.t.role === "user");
    if (prevUser) {
      kept.unshift(prevUser);
      firstKept = prevUser.i;
    }
  }
  const msgs: Msg[] = [];
  for (const { t } of kept) {
    const role = t.role === "user" ? "user" : "assistant";
    const text = t.role === "user" ? userText(t) : assistantText(t);
    const last = msgs[msgs.length - 1];
    if (last && last.role === role) {
      last.parts.push({ type: "text", text });
    } else {
      msgs.push({ role, parts: [{ type: "text", text }] });
    }
  }
  while (msgs.length && msgs[0].role !== "user") {
    msgs.shift();
  }
  return { msgs, firstKept };
}

function transcriptFor(turns: ChatTurn[]): string {
  return turns
    .filter((t) => t.role === "user" || t.role === "assistant")
    .map((t) => (t.role === "user" ? `USER: ${t.content}` : `${t.engineerName || "ASSISTANT"}: ${t.content}\n${toolLogLine(t.tools)}`))
    .join("\n\n")
    .slice(0, 150_000);
}

// ---------------------------------------------------------------------------
// The agent turn
// ---------------------------------------------------------------------------

const NUMBER_WITH_UNIT =
  /\d(?:[\d,.]*\d)?\s?(?:mm|cm|km|m|µm|kg|g|kn|n|mpa|gpa|kpa|pa|n·m|nm|kw|w|mw|kv|v|mv|ma|a|mah|ah|wh|kwh|°c|k|rpm|hz|khz|mhz|ms|s|min|h|%|psi|bar)\b/i;

/** Claims that need evidence (the verification gate). */
const CLAIM =
  /\b(passes|passed|is safe|are safe|safe to use|within (the )?(limits?|spec(ification)?|budget)|meets (the |all )?(requirements?|spec(ification)?|REQ-\d+)|complies|compliant|is verified|verified that|will not fail|won't fail|is sufficient|is adequate|good to go|ready for (fabrication|production|release))\b/i;
/** Tools whose successful result counts as evidence for a claim. */
const EVIDENCE = new Set(["req_validate", "change_validate", "run_command", "rollup_bom_budget", "check_voltage_safety", "check_can_bandwidth", "design_review"]);

export function verificationFor(text: string, tools: ToolTrace[]): VerificationState {
  if (tools.some((t) => t.category === "solver" && t.ok)) {
    return "solver";
  }
  const evidence = tools.some((t) => t.ok && (EVIDENCE.has(t.name) || t.category === "external"));
  if (CLAIM.test(text) && !evidence) {
    return "unverified-claim";
  }
  return NUMBER_WITH_UNIT.test(text) ? "unchecked-numbers" : "none";
}

export interface TurnDeps {
  extensionPath: string;
  auth: AuthManager;
  mcp: McpBridge;
  broker: PermissionBroker;
  preview: DiffPreviewProvider;
  imagesDir: string;
  /** Learned lessons; undefined when learning is turned off. */
  lessons?: LessonStore;
  /** External MCP tool servers (CAD, ECAD, parts…); optional. */
  hub?: McpHub;
}

export interface TurnInput {
  session: ChatSession;
  userTurn: ChatTurn;
  userImages: ImageData[];
  lead: EngineerProfile;
  routeReason: string;
  /** Sentence placed in the <routing> context, e.g. "Routed to ABDUL: stress question." */
  routeNote: string;
  /** Text of attached files, folded into the stored context note. */
  attachmentBlock: string;
  /** Benchmark runs answer without lessons, so the score measures the model and tools only. */
  noLessons?: boolean;
  /** Tool-round limit for this turn (reviewers use a small one). */
  maxRounds?: number;
  /** Reviewers cannot start another review. */
  noReview?: boolean;
  signal: AbortSignal;
  /** Called whenever the live assistant turn or the status line changes. */
  onUpdate: (turn: ChatTurn, status: string) => void;
}

/** Brings the session summary up to date when older turns no longer fit in the context budget. */
async function ensureSummary(deps: TurnDeps, input: TurnInput, firstKept: number): Promise<void> {
  const s = input.session;
  const upTo = s.summaryUpTo || 0;
  // Never summarise the turn being answered.
  const target = Math.min(firstKept, s.turns.length - 1);
  if (target <= upTo) {
    return;
  }
  const newTurns = s.turns.slice(upTo, target);
  if (!newTurns.some((t) => t.role === "user" || t.role === "assistant")) {
    s.summaryUpTo = target;
    return;
  }
  let text = "";
  try {
    const res = await streamChat({
      conn: deps.auth.getConnection(),
      auth: deps.auth,
      system: {
        stable: "You maintain a running summary of a hardware engineering chat so the team can continue it later.",
        lead:
          "Update the summary with the new transcript. Keep every decision, requirement, number (with units and where it came from), file path, open question and user preference. Note which numbers were calculated by tools according to the tool logs. Use terse bullet points, at most 600 words. Output only the summary.",
      },
      messages: [
        {
          role: "user",
          parts: [{ type: "text", text: `Current summary:\n${s.summary || "(none)"}\n\nNew transcript to fold in:\n${transcriptFor(newTurns)}` }],
        },
      ],
      tools: [],
      noTools: true,
      signal: input.signal,
      hooks: { onText: (d) => (text += d), onThinking: () => undefined, onToolInput: () => undefined },
    });
    text = res.text || text;
  } catch (err) {
    if (err instanceof StoppedError) {
      throw err;
    }
    // Deterministic fallback: keep the user's own words so nothing important vanishes.
    text = [
      s.summary || "",
      ...newTurns.filter((t) => t.role === "user").map((t) => `- User asked: ${t.content.replace(/\s+/g, " ").slice(0, 300)}`),
    ]
      .filter(Boolean)
      .join("\n");
  }
  s.summary = text.trim();
  s.summaryUpTo = target;
}

export async function runAgentTurn(deps: TurnDeps, input: TurnInput): Promise<ChatTurn> {
  const conn = deps.auth.getConnection();
  const modelLabel = `${PROVIDERS[conn.provider].shortLabel}${conn.model ? " · " + conn.model : ""}`;
  let lead = input.lead;
  const turn: ChatTurn = {
    id: newId(),
    role: "assistant",
    content: "",
    engineerName: lead.name,
    engineerIcon: lead.icon,
    segments: [],
    tools: [],
    route: { engineer: lead.name, reason: input.routeReason },
    model: modelLabel,
    timestamp: new Date().toISOString(),
  };
  const segments = turn.segments as NonNullable<ChatTurn["segments"]>;
  const tools = turn.tools as ToolTrace[];
  let status = "Thinking…";
  let lastPush = 0;
  const push = (force = false) => {
    const now = Date.now();
    if (force || now - lastPush > 60) {
      lastPush = now;
      input.onUpdate(turn, status);
    }
  };
  const setStatus = (s: string) => {
    status = s;
    push(true);
  };
  const appendText = (delta: string) => {
    const last = segments[segments.length - 1];
    if (last && last.kind === "text") {
      last.text += delta;
    } else {
      segments.push({ kind: "text", text: delta });
    }
    turn.content += delta;
    if (status !== "Writing…") {
      status = "Writing…";
    }
    push();
  };

  // Firewall: answered locally, no model call.
  const fw = checkScopeFirewall(input.userTurn.content);
  if (fw.blocked) {
    turn.engineerName = "ROBIN";
    turn.engineerIcon = "🧭";
    turn.content = fw.reply || "";
    turn.segments = [{ kind: "text", text: turn.content }];
    turn.verification = "none";
    turn.model = "scope filter (no AI call)";
    return turn;
  }

  setStatus("Preparing…");
  let mcpTools: Awaited<ReturnType<McpBridge["listTools"]>> = [];
  try {
    mcpTools = await deps.mcp.listTools();
  } catch {
    mcpTools = [];
  }
  const webOff = getPref<string>("webSearch", "on") === "off";
  const imagesOff = getPref<string>("imageProvider", "auto") === "off";
  let external: ExternalTool[] = [];
  if (deps.hub) {
    setStatus("Connecting tool servers…");
    try {
      external = await deps.hub.listTools();
    } catch {
      external = [];
    }
  }
  const externalByName = new Map(external.map((t) => [t.qualified, t]));
  const specs: ToolSpec[] = [...buildToolSpecs(mcpTools), ...external.map((t) => t.spec)].filter(
    (s) =>
      !(webOff && (s.name === "web_search" || s.name === "web_fetch" || s.name === "search_papers")) &&
      !(imagesOff && s.name === "generate_image") &&
      !(!deps.lessons && s.name === "record_lesson") &&
      !(input.noReview && s.name === "design_review")
  );
  const specByName = new Map(specs.map((s) => [s.name, s]));

  // History after the summarised part; summarise more when older turns no longer fit the budget.
  const budget = Math.max(20_000, cfg().get<number>("historyBudgetChars", 120_000));
  const prior = input.session.turns.slice(0, -1);
  let start = input.session.summaryUpTo || 0;
  let hist = buildHistory(prior.slice(start), budget);
  if (hist.firstKept > 0) {
    setStatus("Summarizing the earlier conversation…");
    await ensureSummary(deps, input, start + hist.firstKept);
    start = input.session.summaryUpTo || 0;
    hist = buildHistory(prior.slice(start), budget);
  }
  // Built after the summary so this turn sees the latest one. Stored on the turn and replayed verbatim later.
  const lessons = deps.lessons && !input.noLessons ? deps.lessons.relevant(input.userTurn.content, getPrimaryWorkspaceRoot(), 5) : [];
  input.userTurn.contextNote = buildContextNote(input.session.summary, input.routeNote, input.attachmentBlock, LessonStore.format(lessons));

  const userParts: Part[] = [{ type: "text", text: userText(input.userTurn) }];
  for (const img of input.userImages) {
    userParts.push({ type: "image", mime: img.mime, data: img.data });
  }
  const stable = buildStableSystem(deps.extensionPath);
  const maxRounds = Math.max(1, input.maxRounds ?? cfg().get<number>("maxToolRounds", 30));
  let handoffs = 0;

  for (;;) {
    const system: SystemPrompt = { stable, lead: buildLeadSystem(deps.extensionPath, lead) };
    const convo: Msg[] = [...hist.msgs, { role: "user", parts: [...userParts] }];
    let handoffTo: { engineer: EngineerProfile; reason: string } | null = null;

    for (let round = 0; round < maxRounds; round++) {
      setStatus(round === 0 ? "Thinking…" : "Thinking about the results…");
      const res = await streamChat({
        conn,
        auth: deps.auth,
        system,
        messages: convo,
        tools: specs,
        signal: input.signal,
        hooks: {
          onText: appendText,
          onThinking: () => {
            if (status !== "Thinking…") {
              setStatus("Thinking…");
            }
          },
          onToolInput: (name) => setStatus(`Preparing ${name}…`),
          onServerToolStart: (id, name) => {
            tools.push({ id, name, title: titleFor(name, {}), category: categoryOf(name), input: {}, output: "", ok: false, running: true, durationMs: 0, approval: "auto" });
            segments.push({ kind: "tool", toolId: id });
            setStatus(name === "web_fetch" ? "Reading a web page…" : name === "web_search" ? "Searching the web…" : "Working on the server…");
          },
        },
      });
      // Fill in what the provider's own tools did (web search results, fetched pages).
      for (const st of res.serverTools || []) {
        let tr = tools.find((t) => t.id === st.id);
        if (!tr) {
          tr = { id: st.id, name: st.name, title: "", category: categoryOf(st.name), input: {}, output: "", ok: false, durationMs: 0, approval: "auto" };
          tools.push(tr);
          segments.push({ kind: "tool", toolId: st.id });
        }
        tr.input = st.input;
        tr.title = titleFor(st.name, st.input);
        tr.output = st.output;
        tr.ok = st.ok;
        tr.running = false;
      }
      tools.forEach((t) => {
        if (t.running && t.category === "web" && !res.calls.some((c) => c.id === t.id)) {
          t.running = false;
        }
      });
      push(true);
      if (res.servedBy && conn.provider === "anthropic") {
        turn.model = `${PROVIDERS[conn.provider].shortLabel} · ${res.servedBy} (fallback)`;
      }
      if (res.stop === "refusal") {
        appendText("\n\n*The model declined to continue this request.*");
        break;
      }
      if (res.stop === "pause" && res.calls.length === 0) {
        // A long server-side tool turn was paused: send it back unchanged so the model continues.
        convo.push({ role: "assistant", parts: [{ type: "raw", provider: conn.provider, value: res.raw }, ...(res.text ? [{ type: "text" as const, text: res.text }] : [])] });
        continue;
      }
      if (res.calls.length === 0) {
        if (res.stop === "max_tokens") {
          appendText("\n\n*The reply was cut off at the model's output limit. Ask me to continue.*");
        }
        break;
      }
      if (res.stop === "max_tokens") {
        appendText("\n\n*A tool request was cut off at the model's output limit, so it was not run. Ask me to continue in smaller steps.*");
        break;
      }

      convo.push({
        role: "assistant",
        parts: [
          ...(res.text ? [{ type: "text" as const, text: res.text }] : []),
          ...res.calls.map((c) => ({ type: "tool_call" as const, id: c.id, name: c.name, args: c.args })),
          ...(res.raw !== undefined ? [{ type: "raw" as const, provider: conn.provider, value: res.raw }] : []),
        ],
      });

      const results: Part[] = [];
      for (const call of res.calls) {
        const trace: ToolTrace = {
          id: call.id,
          name: call.name,
          title: titleFor(call.name, call.args),
          category: categoryOf(call.name),
          input: call.args,
          output: "",
          ok: false,
          running: true,
          durationMs: 0,
        };
        tools.push(trace);
        segments.push({ kind: "tool", toolId: call.id });
        if (handoffTo) {
          trace.running = false;
          trace.output = "Skipped: the question was handed off.";
          trace.approval = "blocked";
          results.push({ type: "tool_result", id: call.id, name: call.name, text: trace.output, isError: true });
          continue;
        }
        setStatus(`${trace.title}…`);
        const started = Date.now();
        const toolCtx = {
          auth: deps.auth,
          lessons: input.noLessons ? undefined : deps.lessons,
          wsRoot: getPrimaryWorkspaceRoot(),
          engineer: lead,
          broker: deps.broker,
          mcp: deps.mcp,
          preview: deps.preview,
          extensionPath: deps.extensionPath,
          imagesDir: deps.imagesDir,
          signal: input.signal,
        };
        let run: ToolRun;
        const ext = externalByName.get(call.name);
        if (call.name === "design_review" && specByName.has("design_review")) {
          const r = await runDesignReview(call.args, deps, lead.name, input.signal, runAgentTurn, (st) => setStatus(st));
          run = { ok: r.ok, approval: "auto", text: r.text };
        } else if (ext && deps.hub) {
          run = await runExternalTool(call, ext, deps.hub, toolCtx);
        } else {
          run = await runTool(call, specByName.get(call.name), toolCtx);
        }
        trace.running = false;
        trace.ok = run.ok;
        trace.approval = run.approval;
        trace.output = run.text;
        trace.durationMs = Date.now() - started;
        trace.images = run.images?.map((i) => i.path);
        push(true);
        if (input.signal.aborted) {
          throw new StoppedError();
        }
        if (run.handoff && handoffs === 0) {
          handoffTo = run.handoff;
        }
        results.push({
          type: "tool_result",
          id: call.id,
          name: call.name,
          text: run.text,
          images: modelImages(run.images),
          isError: !run.ok,
        });
      }
      convo.push({ role: "user", parts: results });

      if (handoffTo) {
        break;
      }
      if (round === maxRounds - 1) {
        appendText(`\n\n*Stopped after ${maxRounds} tool rounds. Say "continue" to keep going.*`);
      }
    }

    if (!handoffTo) {
      break;
    }
    // Hand-off: the owner answers instead. Keep the hand-off visible, drop the previous lead's text.
    handoffs++;
    const from = lead;
    lead = handoffTo.engineer;
    turn.route = { engineer: lead.name, reason: input.routeReason, handoffFrom: from.name, handoffReason: handoffTo.reason };
    turn.engineerName = lead.name;
    turn.engineerIcon = lead.icon;
    turn.content = "";
    const toolSegments = segments.filter((s) => s.kind === "tool");
    segments.length = 0;
    segments.push(...toolSegments);
    userParts.push({ type: "text", text: `[${from.name} handed this question to ${lead.name}: ${handoffTo.reason}]` });
    setStatus(`${lead.icon} ${lead.name} is taking over…`);
  }

  if (!turn.content.trim() && tools.length === 0) {
    turn.content = "*No reply came back from the model. Please try again.*";
    segments.push({ kind: "text", text: turn.content });
  }
  // The user asked for this sentence whenever an image could not be generated for lack of a key.
  const noKeyNote = "The image generator needs an OpenAI or Google Gemini API key.";
  if (tools.some((t) => t.name === "generate_image" && /NO_IMAGE_KEY/.test(t.output)) && !turn.content.includes(noKeyNote)) {
    appendText(`\n\n*${noKeyNote}*`);
  }
  // The "[Tool log …]" line belongs to the stored history only; models sometimes imitate it in the reply.
  const TOOL_LOG_LINE = /^[ \t]*\[Tool log[^\n]*\][ \t]*$/gim;
  turn.content = turn.content.replace(TOOL_LOG_LINE, "").replace(/\n{3,}/g, "\n\n").trim();
  for (const seg of segments) {
    if (seg.kind === "text") {
      seg.text = seg.text.replace(TOOL_LOG_LINE, "").replace(/\n{3,}/g, "\n\n");
    }
  }
  turn.verification = verificationFor(turn.content, tools);
  return turn;
}
