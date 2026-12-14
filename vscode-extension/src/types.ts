export interface ProjectBudgets {
  mass_max_kg: number | null;
  mass_allocated_kg: number | null;
  cost_cap_usd: number | null;
  cost_allocated_usd: number | null;
  power_avg_w: number | null;
  power_peak_w: number | null;
  runtime_target_min: number | null;
}

export interface ProjectState {
  schema_version: string;
  project_name: string;
  domain_pack: string;
  welcomed: boolean;
  active_engineer: string;
  active_phase: string;
  user_experience_mode: string;
  gates_passed: string[];
  budgets: ProjectBudgets;
  owned_assets: string[];
  locked_reqs: string[];
  last_updated: string;
}

export interface CommsTicket {
  id: string;
  type: string;
  phase: string;
  from: string;
  to: string;
  cc: string;
  iter: number;
  status: string;
  summary: string;
}

export interface DecisionRecord {
  adr_id: string;
  date: string;
  dept: string;
  decision: string;
  rejected_alternatives: string;
  reason: string;
  status: string;
}

export interface EngineerProfile {
  name: string;
  icon: string;
  deptNumber: number;
  phase: string;
  shortRole: string;
  role: string;
  skillSlug: string;
  tagline: string;
  persona: string;
}

export interface WorkspaceSnapshot {
  hasWorkspaceFolder: boolean;
  workspaceRoot: string | null;
  initialized: boolean;
  state: ProjectState;
  openTickets: CommsTicket[];
  recentDecisions: DecisionRecord[];
  stateFilePath: string | null;
  commsLogPath: string | null;
  decisionLogPath: string | null;
  flowchartPath: string | null;
}

export interface IntakeUpdatePayload {
  project_name: string;
  domain_pack: string;
  cost_cap_usd: number | null;
  mass_max_kg: number | null;
}

// ---------------------------------------------------------------------------
// v0.5.0 Path A: multi-model connection, controlled chat, attachments & edits
// ---------------------------------------------------------------------------

export type ProviderId =
  | "vscode-lm"
  | "gemini"
  | "anthropic"
  | "openai"
  | "openrouter"
  | "ollama";

export const PROVIDER_IDS: ReadonlyArray<ProviderId> = [
  "vscode-lm",
  "gemini",
  "anthropic",
  "openai",
  "openrouter",
  "ollama",
];

export interface ProviderMeta {
  id: ProviderId;
  title: string;
  shortLabel: string;
  icon: string;
  authKind: "signin" | "apikey" | "local";
  defaultModel: string;
  modelSuggestions: string[];
  keyUrl: string;
  envVar: string;
  keyPlaceholder: string;
  blurb: string;
}

export const PROVIDERS: Record<ProviderId, ProviderMeta> = {
  "vscode-lm": {
    id: "vscode-lm",
    title: "VS Code Language Models (Copilot / Built-In)",
    shortLabel: "VS Code LM",
    icon: "🟦",
    authKind: "signin",
    defaultModel: "",
    modelSuggestions: [],
    keyUrl: "https://code.visualstudio.com/docs/copilot/overview",
    envVar: "",
    keyPlaceholder: "",
    blurb: "Uses models already signed-in inside VS Code (e.g. GitHub Copilot). No API key needed.",
  },
  gemini: {
    id: "gemini",
    title: "Google Gemini (AI Studio)",
    shortLabel: "Gemini",
    icon: "✨",
    authKind: "apikey",
    defaultModel: "gemini-4-neon",
    modelSuggestions: ["gemini-4-neon", "gemini-4-carbon", "gemini-4-hydrogen"],
    keyUrl: "https://aistudio.google.com/app/apikey",
    envVar: "GEMINI_API_KEY",
    keyPlaceholder: "AIza...",
    blurb: "Google AI Studio API key (REST generateContent).",
  },
  anthropic: {
    id: "anthropic",
    title: "Anthropic Claude",
    shortLabel: "Claude",
    icon: "🟧",
    authKind: "apikey",
    defaultModel: "claude-opus-5-5",
    modelSuggestions: ["claude-opus-5-5", "claude-fable-5-2", "claude-sonnet-5-5", "claude-haiku-5-5"],
    keyUrl: "https://console.anthropic.com/settings/keys",
    envVar: "ANTHROPIC_API_KEY",
    keyPlaceholder: "sk-ant-...",
    blurb: "Anthropic Messages API key.",
  },
  openai: {
    id: "openai",
    title: "OpenAI",
    shortLabel: "OpenAI",
    icon: "⚪",
    authKind: "apikey",
    defaultModel: "gpt-6.2-sol",
    modelSuggestions: ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-terra", "gpt-6-luna"],
    keyUrl: "https://platform.openai.com/api-keys",
    envVar: "OPENAI_API_KEY",
    keyPlaceholder: "sk-...",
    blurb: "OpenAI Chat Completions API key.",
  },
  openrouter: {
    id: "openrouter",
    title: "OpenRouter (any hosted model)",
    shortLabel: "OpenRouter",
    icon: "🔀",
    authKind: "apikey",
    defaultModel: "openrouter/auto",
    modelSuggestions: [
      "openrouter/auto",
      "anthropic/claude-opus-5.5",
      "openai/gpt-6.2-sol",
      "google/gemini-4-neon",
    ],
    keyUrl: "https://openrouter.ai/keys",
    envVar: "OPENROUTER_API_KEY",
    keyPlaceholder: "sk-or-...",
    blurb: "One key, hundreds of models via OpenAI-compatible Chat Completions.",
  },
  ollama: {
    id: "ollama",
    title: "Local Ollama",
    shortLabel: "Ollama",
    icon: "🦙",
    authKind: "local",
    defaultModel: "",
    modelSuggestions: [],
    keyUrl: "https://ollama.com/download",
    envVar: "",
    keyPlaceholder: "",
    blurb: "Runs fully offline on your machine. Click Detect Models to list installed models.",
  },
};

export interface AttachedFile {
  label: string;
  absPath: string;
  content: string;
  truncated: boolean;
}

export interface AttachmentItem {
  id: string;
  kind: "file" | "folder" | "active";
  label: string;
  detail: string;
  files: AttachedFile[];
}

export type ProposedEditStatus = "pending" | "blocked" | "applied" | "failed";

export interface ProposedEditRecord {
  id: string;
  relPath: string;
  content: string;
  engineer: string;
  status: ProposedEditStatus;
  isNewFile: boolean;
  reason?: string;
  verifyNote?: string;
}

/** What kind of work a tool does; drives icons, permission rules and the verification badge. */
export type ToolCategory =
  | "solver"
  | "memory-read"
  | "memory-write"
  | "search"
  | "file-read"
  | "file-write"
  | "command"
  | "app"
  | "screen"
  | "computer"
  | "web"
  | "image"
  | "external"
  | "ask"
  | "review"
  | "handoff";

export type ApprovalOutcome = "auto" | "once" | "session" | "denied" | "blocked";

/** One tool call that actually ran (or was refused) during a turn: the audit trail shown under each reply. */
export interface ToolTrace {
  id: string;
  name: string;
  title: string;
  category: ToolCategory;
  input: Record<string, unknown>;
  output: string;
  ok: boolean;
  running?: boolean;
  durationMs: number;
  approval?: ApprovalOutcome;
  /** Absolute paths of images produced by the tool (screenshots, show_image). */
  images?: string[];
}

/** Inline approval request rendered as a card in the chat (Claude Code style). */
export interface PendingApproval {
  id: string;
  toolId: string;
  category: ToolCategory;
  title: string;
  detail: string;
  /** For file writes: an id the webview can use to open a native diff preview. */
  diffId?: string;
}

/** Ordered pieces of an assistant reply: prose interleaved with the tools that ran between it. */
export type TurnSegment = { kind: "text"; text: string } | { kind: "tool"; toolId: string };

export type VerificationState = "solver" | "unverified-claim" | "unchecked-numbers" | "none";

/** A multiple-choice question an engineer asks the user (intake grill), shown as a card in the chat. */
export interface PendingQuestion {
  id: string;
  toolId: string;
  question: string;
  options: string[];
}

export interface RouteInfo {
  engineer: string;
  reason: string;
  handoffFrom?: string;
  handoffReason?: string;
}

export interface ChatTurn {
  id: string;
  role: "user" | "assistant" | "alert";
  content: string;
  engineerName?: string;
  engineerIcon?: string;
  attachments?: string[];
  /** Absolute paths of images the user attached (copied into extension storage). */
  images?: string[];
  /** Exact project-memory context block sent with this user turn (replayed verbatim so history stays append-only). */
  contextNote?: string;
  segments?: TurnSegment[];
  tools?: ToolTrace[];
  verification?: VerificationState;
  route?: RouteInfo;
  model?: string;
  stopped?: boolean;
  /** The user saved a correction for this reply as a lesson. */
  corrected?: boolean;
  /** Legacy (v0.4/v0.5) proposal cards, kept only so old sessions still render. */
  edits?: ProposedEditRecord[];
  timestamp: string;
}

export interface SessionMeta {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  bookmarked: boolean;
  turnCount: number;
  lastEngineer?: string;
}

export interface ChatSession extends SessionMeta {
  turns: ChatTurn[];
  /** Model-written summary of turns that no longer fit in the context window. */
  summary?: string;
  /** Number of leading turns covered by `summary`. */
  summaryUpTo?: number;
}

export type PermissionMode = "ask" | "acceptEdits" | "bypass";

export const DOMAIN_PACKS: ReadonlyArray<{ id: string; label: string }> = [
  { id: "none", label: "General Hardware / Mechatronics" },
  { id: "pack-legged-robotics", label: "Legged Robotics (QDD / Isaac Lab)" },
  { id: "pack-uav-drones", label: "UAV & Aerial Drones" },
  { id: "pack-consumer-iot", label: "Consumer & Industrial IoT" },
  { id: "pack-thermal-systems", label: "Thermal & Cooling Systems" },
];

export const ENGINEERS: ReadonlyArray<EngineerProfile> = [
  {
    name: "ROBIN",
    icon: "🧭",
    deptNumber: 1,
    phase: "P1",
    shortRole: "Systems",
    role: "Systems Engineering Lead",
    skillSlug: "urdt-dept1-systems",
    tagline: "Budget, ConOps, SMART REQ-xxx & Feasibility NO-GO",
    persona: "The Reality Gatekeeper",
  },
  {
    name: "NASH",
    icon: "🏗️",
    deptNumber: 2,
    phase: "P2",
    shortRole: "Arch",
    role: "System Architecture & CCB Chair",
    skillSlug: "urdt-dept2-architecture",
    tagline: "System Diagrams, REP-103, 5 Budgets, ICDs & Gate 2",
    persona: "The Seam Guardian & CCB Chair",
  },
  {
    name: "ABDUL",
    icon: "📐",
    deptNumber: 3,
    phase: "P2",
    shortRole: "CAD/Sim",
    role: "CAD & Simulation Engineer",
    skillSlug: "urdt-dept3-cad-sim",
    tagline: "Shigley FEA, Thermal/Heatsink Sizing & Isaac Lab 3.0",
    persona: "The Physics Skeptic",
  },
  {
    name: "LEO",
    icon: "🔧",
    deptNumber: 4,
    phase: "P3A",
    shortRole: "Mech",
    role: "Mechanical Engineer",
    skillSlug: "urdt-dept4-mechanical",
    tagline: "DFMA, 3D-Print/CNC, 1D Tolerances & Assembly",
    persona: "The Shop-Floor Realist",
  },
  {
    name: "ALAN",
    icon: "⚡",
    deptNumber: 5,
    phase: "P3B",
    shortRole: "Elec",
    role: "Electrical & Power Engineer",
    skillSlug: "urdt-dept5-electrical",
    tagline: "Datasheet Pinouts, Isolation, Regen, IPC-2221 & CAN",
    persona: "The Smoke Preventer",
  },
  {
    name: "WADE",
    icon: "💻",
    deptNumber: 6,
    phase: "P4",
    shortRole: "FW/SW",
    role: "Firmware & Software Engineer",
    skillSlug: "urdt-dept6-firmware-sw",
    tagline: "Real-Time C++, COBS+CRC16, 40 ms Watchdog & ROS 2",
    persona: "The Determinism Purist",
  },
  {
    name: "MANDY",
    icon: "🛡️",
    deptNumber: 7,
    phase: "P5",
    shortRole: "QC/Test",
    role: "Quality Control & Test Engineer",
    skillSlug: "urdt-dept7-qc-test",
    tagline: "Early VVQ, 100% RTM & Tier 1-4 Progressive Safety",
    persona: "The Professional Skeptic",
  },
  {
    name: "Dr. DU",
    icon: "🚀",
    deptNumber: 8,
    phase: "P6",
    shortRole: "Ops",
    role: "Product Sustaining & Ops Lead",
    skillSlug: "urdt-dept8-sustaining",
    tagline: "v1.0 SHA Freeze, 1-Page Pre-Flight SOPs & 5-Why CAPA",
    persona: "The Field Realist",
  },
];
