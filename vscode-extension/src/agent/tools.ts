import { spawn } from "child_process";
import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { AuthManager } from "../authManager";
import { ImageData, ParsedCall, ToolSpec } from "../llm/types";
import { McpBridge, McpToolInfo, runAutoVerifyHook } from "../mcpBridge";
import { evaluateWriteGuard } from "../writeGuards";
import { ApprovalOutcome, ENGINEERS, EngineerProfile, ToolCategory } from "../types";
import { ExternalTool, McpHub } from "../mcp/hub";
import { PermissionBroker } from "./permissions";
import { LessonStore } from "./lessons";
import { generateImage, searchPapers, webFetch, webSearch } from "./webImage";

// ---------------------------------------------------------------------------
// Tool catalogue (provider-neutral JSON Schemas)
// ---------------------------------------------------------------------------

const ENGINEER_NAMES = ENGINEERS.map((e) => e.name);

export const LOCAL_TOOLS: ToolSpec[] = [
  {
    name: "read_file",
    description:
      "Read a file anywhere on the user's PC. Text files return numbered lines; image files (png, jpg, gif, webp) are shown to you and to the user. Paths may be absolute, start with ~, or be relative to the project folder.",
    schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path." },
        offset: { type: "integer", description: "1-based line to start from (text files)." },
        limit: { type: "integer", description: "Maximum lines to return (default 2000)." },
      },
      required: ["path"],
    },
  },
  {
    name: "list_directory",
    description: "List the files and folders in a directory on the user's PC (default: the project folder).",
    schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Directory path (default: project folder)." },
        depth: { type: "integer", description: "How many levels to descend, 1-3 (default 1)." },
      },
    },
  },
  {
    name: "search_files",
    description:
      "Search text files under a folder. With `pattern`, returns matching lines (regular expression, case-insensitive). Without it, lists files whose path matches `glob` (e.g. *.step, **/*.py).",
    schema: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Regular expression to search for inside files." },
        path: { type: "string", description: "Folder to search (default: project folder)." },
        glob: { type: "string", description: "Only consider files matching this glob, e.g. *.md" },
        max_results: { type: "integer", description: "Maximum results (default 100)." },
      },
    },
  },
  {
    name: "write_file",
    description:
      "Create or overwrite a file anywhere on the user's PC (the user approves it first). Use encoding=base64 to write binary content. For Office files, CAD files, charts or other generated formats, write a script and run it with run_command.",
    schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Target file path." },
        content: { type: "string", description: "Full file content." },
        encoding: { type: "string", enum: ["utf8", "base64"], description: "Content encoding (default utf8)." },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "edit_file",
    description: "Replace an exact piece of text in an existing text file (the user approves it first). old_text must appear exactly once unless replace_all is true.",
    schema: {
      type: "object",
      properties: {
        path: { type: "string" },
        old_text: { type: "string", description: "Exact text to replace, including whitespace." },
        new_text: { type: "string", description: "Replacement text." },
        replace_all: { type: "boolean", description: "Replace every occurrence." },
      },
      required: ["path", "old_text", "new_text"],
    },
  },
  {
    name: "run_command",
    description:
      "Run a shell command on the user's PC and return its output (PowerShell on Windows, bash elsewhere). The user approves it first. Use it to run Python scripts that create .pptx/.docx/.xlsx/.stl/.png files, drive CAD software from its command line or scripting API, install packages, or inspect the system. Do not use it to launch GUI apps (use open_application).",
    schema: {
      type: "object",
      properties: {
        command: { type: "string", description: "The command to run." },
        cwd: { type: "string", description: "Working directory (default: project folder)." },
        timeout_sec: { type: "integer", description: "Timeout in seconds (default 120, max 1800)." },
      },
      required: ["command"],
    },
  },
  {
    name: "find_installed_apps",
    description: "Search the applications installed on the user's PC by name (Start Menu, installed programs). Returns names and install paths.",
    schema: {
      type: "object",
      properties: { query: { type: "string", description: "Part of the application name, e.g. FreeCAD, SolidWorks, KiCad." } },
      required: ["query"],
    },
  },
  {
    name: "open_application",
    description:
      "Launch an installed application, or open a file, folder or URL with its default application (the user approves it first). `target` can be an app name (e.g. FreeCAD), an executable path, a document path, or a URL.",
    schema: {
      type: "object",
      properties: {
        target: { type: "string" },
        args: { type: "array", items: { type: "string" }, description: "Command-line arguments for the application." },
      },
      required: ["target"],
    },
  },
  {
    name: "take_screenshot",
    description:
      "Capture the user's screen (the user approves it first). The image is shown to you and to the user. Coordinates for the computer tool are in this screenshot's pixel space.",
    schema: { type: "object", properties: {} },
  },
  {
    name: "computer",
    description:
      "Control the mouse and keyboard to operate desktop software (Windows only; the user approves it first). Take a screenshot first; x and y are pixel coordinates in the latest screenshot. Actions: click, double_click, right_click, move, scroll (amount: + up, - down), type (text), key (SendKeys syntax, e.g. ^s for Ctrl+S, {ENTER}, %{F4}). Take another screenshot afterwards to check the result.",
    schema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["click", "double_click", "right_click", "move", "scroll", "type", "key"] },
        x: { type: "integer" },
        y: { type: "integer" },
        text: { type: "string", description: "Text to type (action=type)." },
        keys: { type: "string", description: "Keys in SendKeys syntax (action=key)." },
        amount: { type: "integer", description: "Scroll notches (action=scroll)." },
      },
      required: ["action"],
    },
  },
  {
    name: "web_search",
    description:
      "Search the web for current information: part availability and prices, datasheets, product specifications, standards, software documentation. Returns titles, links and snippets. Cite the sources you use.",
    schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query." },
        max_results: { type: "integer", description: "Number of results (default 6, max 10)." },
      },
      required: ["query"],
    },
  },
  {
    name: "web_fetch",
    description: "Read a web page (http/https) and return its text, for example a datasheet page or documentation found with web_search.",
    schema: {
      type: "object",
      properties: {
        url: { type: "string" },
        max_chars: { type: "integer", description: "Maximum characters to return (default 30000)." },
      },
      required: ["url"],
    },
  },
  {
    name: "search_papers",
    description:
      "Search research literature: peer-reviewed papers (OpenAlex, retracted works excluded) and arXiv preprints. Returns title, year, authors, venue, citation count, DOI/link, free full-text link when available, and the abstract.",
    schema: {
      type: "object",
      properties: {
        query: { type: "string" },
        max_results: { type: "integer", description: "Default 6, max 10." },
        source: { type: "string", enum: ["both", "openalex", "arxiv"], description: "Default both." },
      },
      required: ["query"],
    },
  },
  {
    name: "record_lesson",
    description:
      "Save a lesson so the team does not repeat a mistake: one short, general rule learned from a user correction or from a result that proved an earlier claim wrong. The user confirms the save.",
    schema: {
      type: "object",
      properties: {
        lesson: { type: "string", description: "One or two sentences stating the correct rule, method or value and when it applies." },
        topic: { type: "string", description: "A few keywords, e.g. 'bolt preload nut factor'." },
        scope: { type: "string", enum: ["project", "global"], description: "project = only this project; global = every project (default)." },
      },
      required: ["lesson", "topic"],
    },
  },
  {
    name: "generate_image",
    description:
      "Generate a picture from a text description (concept art, product renders, illustrations, mood images). The image is shown to the user automatically. Not for diagrams that need exact text, numbers or layout: for flowcharts, charts and drawings write a script instead.",
    schema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Detailed visual description: subject, view angle, materials, lighting, background, style." },
        size: { type: "string", enum: ["square", "landscape", "portrait"], description: "Image shape (default square)." },
        file_name: { type: "string", description: "Short name for the saved file." },
      },
      required: ["prompt"],
    },
  },
  {
    name: "show_image",
    description: "Show the final version of an image file (png, jpg, gif, webp) to the user. It appears at the top of your reply. Call it once per deliverable image, after any fixes; use read_file instead to inspect your own drafts.",
    schema: { type: "object", properties: { path: { type: "string" }, caption: { type: "string" } }, required: ["path"] },
  },
  {
    name: "ask_user",
    description:
      "Ask the user ONE multiple-choice question and wait for the answer (shown as a card with buttons; the user can also type their own answer). Use for intake interviews and real decisions only; look things up yourself when files, memory or tools can answer.",
    schema: {
      type: "object",
      properties: {
        question: { type: "string", description: "One clear question." },
        options: { type: "array", items: { type: "string" }, description: "2-4 concrete answers; put your recommended default first." },
      },
      required: ["question", "options"],
    },
  },
  {
    name: "design_review",
    description:
      "Get an independent review of a design, BOM, schematic description, firmware plan or change package from 2-4 other engineers. Each reviewer works separately with fresh context and calculators and returns findings (BLOCKER/MAJOR/MINOR). Use before gates, purchases, fabrication or when the user asks for a review; it costs one model run per reviewer.",
    schema: {
      type: "object",
      properties: {
        material: { type: "string", description: "What to review: the design details, numbers, file paths in the project, or 'change <name>'." },
        reviewers: { type: "array", items: { type: "string", enum: ENGINEER_NAMES }, description: "2-4 engineers whose departments the design touches." },
        focus: { type: "string", description: "Optional: what matters most (e.g. strength and manufacturability)." },
      },
      required: ["material", "reviewers"],
    },
  },
  {
    name: "hand_off",
    description:
      "Pass the user's question to the engineer who owns it, when it belongs to another department. Use it before answering, not after. The other engineer then answers instead of you.",
    schema: {
      type: "object",
      properties: {
        engineer: { type: "string", enum: ENGINEER_NAMES },
        reason: { type: "string", description: "One short sentence on why they own this question." },
      },
      required: ["engineer", "reason"],
    },
  },
];

const MCP_MEMORY_WRITE = new Set(["update_project_state", "log_decision"]);

export function categoryOf(name: string): ToolCategory {
  switch (name) {
    case "read_file":
    case "list_directory":
      return "file-read";
    case "search_files":
    case "find_installed_apps":
      return "search";
    case "write_file":
    case "edit_file":
      return "file-write";
    case "run_command":
      return "command";
    case "open_application":
      return "app";
    case "take_screenshot":
      return "screen";
    case "computer":
      return "computer";
    case "show_image":
      return "file-read";
    case "web_search":
    case "web_fetch":
    case "search_papers":
      return "web";
    case "record_lesson":
      return "memory-write";
    case "get_material":
    case "list_materials":
      return "search";
    case "generate_image":
      return "image";
    case "hand_off":
      return "handoff";
    case "ask_user":
      return "ask";
    case "design_review":
      return "review";
    case "get_project_state":
    case "req_list":
    case "req_validate":
    case "change_list":
    case "change_validate":
      return "memory-read";
    case "req_add":
    case "change_new":
    case "change_archive":
      return "memory-write";
    default:
      if (name.includes("__")) {
        return "external";
      }
      if (MCP_MEMORY_WRITE.has(name)) {
        return "memory-write";
      }
      if (name.startsWith("search_")) {
        return "search";
      }
      return "solver";
  }
}

function short(s: unknown, n = 70): string {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
}

export function titleFor(name: string, args: Record<string, unknown>): string {
  switch (name) {
    case "read_file":
      return `Read ${path.basename(String(args.path || ""))}`;
    case "list_directory":
      return `List ${short(args.path || "project folder", 50)}`;
    case "search_files":
      return args.pattern ? `Search "${short(args.pattern, 40)}"` : `Find files ${short(args.glob, 40)}`;
    case "write_file":
      return `Write ${path.basename(String(args.path || ""))}`;
    case "edit_file":
      return `Edit ${path.basename(String(args.path || ""))}`;
    case "run_command":
      return `Run: ${short(args.command, 80)}`;
    case "find_installed_apps":
      return `Find installed apps: ${short(args.query, 40)}`;
    case "open_application":
      return `Open ${short(args.target, 60)}`;
    case "take_screenshot":
      return "Screenshot";
    case "computer":
      return `Computer: ${args.action}${args.x !== undefined ? ` (${args.x}, ${args.y})` : ""}${args.text ? ` "${short(args.text, 30)}"` : ""}${args.keys ? ` ${args.keys}` : ""}`;
    case "show_image":
      return `Show ${path.basename(String(args.path || ""))}`;
    case "hand_off":
      return `Hand off to ${args.engineer}`;
    case "web_search":
      return `Search the web: ${short(args.query, 60)}`;
    case "web_fetch":
      return `Read web page: ${short(String(args.url || "").replace(/^https?:\/\//, ""), 60)}`;
    case "generate_image":
      return `Generate image: ${short(args.prompt, 50)}`;
    case "search_papers":
      return `Search papers: ${short(args.query, 60)}`;
    case "record_lesson":
      return `Save lesson: ${short(args.topic || args.lesson, 50)}`;
    case "search_library":
      return `Search your library: ${short(args.query, 50)}`;
    case "search_datasheets":
      return `Search datasheets: ${short(args.query, 50)}`;
    case "search_urdt_knowledge":
      return `Search team handbooks: ${short(args.query, 50)}`;
    case "get_material":
      return `Material data: ${short(args.name, 40)}`;
    case "list_materials":
      return "List materials";
    case "ask_user":
      return `Question: ${short(args.question, 60)}`;
    case "design_review":
      return `Design review by ${Array.isArray(args.reviewers) ? args.reviewers.join(", ") : "reviewers"}`;
    case "req_add":
      return `Add requirement: ${short(args.title, 50)}`;
    case "req_list":
      return "List requirements";
    case "req_validate":
      return "Check requirements";
    case "change_new":
      return `Open change: ${short(args.name, 40)}`;
    case "change_list":
      return "List changes";
    case "change_validate":
      return `Check change: ${short(args.name, 40)}`;
    case "change_archive":
      return `Approve change: ${short(args.name, 40)}`;
    case "get_project_state":
      return "Read project memory";
    case "update_project_state":
      return "Save to project memory";
    case "log_decision":
      return `Log decision: ${short(args.decision, 50)}`;
    default:
      if (name.includes("__")) {
        const [server, ...rest] = name.split("__");
        return `${server}: ${rest.join("__")}`;
      }
      return `Calculator: ${name}`;
  }
}

/** Builds the full tool list: local PC tools plus the URDT-PD Python solver/memory tools. */
export function buildToolSpecs(mcpTools: McpToolInfo[]): ToolSpec[] {
  const local = new Set(LOCAL_TOOLS.map((t) => t.name));
  const mcp = mcpTools
    .filter((t) => !local.has(t.name))
    .map((t) => {
      const schema = JSON.parse(JSON.stringify(t.inputSchema || { type: "object", properties: {} })) as {
        type?: string;
        properties?: Record<string, unknown>;
        required?: string[];
      };
      // workspace_dir is filled in by the extension; the model should never set it.
      if (schema.properties) {
        delete schema.properties.workspace_dir;
      }
      if (schema.required) {
        schema.required = schema.required.filter((r) => r !== "workspace_dir");
      }
      schema.type = "object";
      return { name: t.name, description: t.description || t.name, schema: schema as Record<string, unknown> };
    });
  return [...LOCAL_TOOLS, ...mcp];
}

/** Minimal JSON-Schema check: required fields and primitive types. Returns an error message or "". */
export function validateArgs(schema: Record<string, unknown>, args: Record<string, unknown>): string {
  const props = (schema.properties || {}) as Record<string, { type?: string; enum?: unknown[] }>;
  for (const req of (schema.required as string[]) || []) {
    if (args[req] === undefined || args[req] === null) {
      return `Missing required argument "${req}".`;
    }
  }
  for (const [k, v] of Object.entries(args)) {
    const p = props[k];
    if (!p || v === undefined || v === null) {
      continue;
    }
    const t = p.type;
    const ok =
      !t ||
      (t === "string" && typeof v === "string") ||
      (t === "number" && typeof v === "number") ||
      (t === "integer" && typeof v === "number" && Number.isFinite(v)) ||
      (t === "boolean" && typeof v === "boolean") ||
      (t === "array" && Array.isArray(v)) ||
      (t === "object" && typeof v === "object" && !Array.isArray(v));
    if (!ok) {
      return `Argument "${k}" should be ${t}.`;
    }
    if (p.enum && !p.enum.includes(v)) {
      return `Argument "${k}" must be one of: ${p.enum.join(", ")}.`;
    }
  }
  return "";
}

// ---------------------------------------------------------------------------
// Diff previews for approval cards (native VS Code diff editor)
// ---------------------------------------------------------------------------

export const PREVIEW_SCHEME = "urdt-preview";

export class DiffPreviewProvider implements vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly items = new Map<string, { target: string; content: string }>();
  private readonly reg: vscode.Disposable;

  constructor() {
    this.reg = vscode.workspace.registerTextDocumentContentProvider(PREVIEW_SCHEME, this);
  }

  public dispose(): void {
    this.reg.dispose();
  }

  public provideTextDocumentContent(uri: vscode.Uri): string {
    const id = new URLSearchParams(uri.query).get("id") || "";
    return id === "empty" ? "" : this.items.get(id)?.content ?? "";
  }

  public add(target: string, content: string): string {
    const id = crypto.randomBytes(6).toString("hex");
    this.items.set(id, { target, content });
    return id;
  }

  public async open(id: string): Promise<void> {
    const item = this.items.get(id);
    if (!item) {
      vscode.window.showWarningMessage("URDT-PD: this preview is no longer available.");
      return;
    }
    const name = path.basename(item.target);
    const right = vscode.Uri.from({ scheme: PREVIEW_SCHEME, path: "/" + name, query: `id=${id}` });
    const left = fs.existsSync(item.target) ? vscode.Uri.file(item.target) : vscode.Uri.from({ scheme: PREVIEW_SCHEME, path: "/" + name, query: "id=empty" });
    await vscode.commands.executeCommand("vscode.diff", left, right, `${name} ↔ proposed (URDT-PD)`, { preview: true });
  }
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

export interface ToolContext {
  auth: AuthManager;
  lessons?: LessonStore;
  wsRoot: string | null;
  engineer: EngineerProfile;
  broker: PermissionBroker;
  mcp: McpBridge;
  preview: DiffPreviewProvider;
  extensionPath: string;
  imagesDir: string;
  signal: AbortSignal;
}

export interface ToolRun {
  ok: boolean;
  text: string;
  approval: ApprovalOutcome;
  /** Images for both the model and the chat. */
  images?: Array<ImageData & { path: string }>;
  handoff?: { engineer: EngineerProfile; reason: string };
}

const MODEL_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const MAX_MODEL_IMAGE_BYTES = 3_700_000;
const IMAGE_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
};
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "__pycache__", ".venv", "venv", ".next", "build", "out"]);

export function mimeForImage(p: string): string | undefined {
  return IMAGE_MIME[path.extname(p).toLowerCase()];
}

export function resolveUserPath(raw: string, wsRoot: string | null): string {
  let s = String(raw || "").trim().replace(/^["']|["']$/g, "");
  if (s === "~" || s.startsWith("~/") || s.startsWith("~\\")) {
    s = path.join(os.homedir(), s.slice(1));
  }
  if (!path.isAbsolute(s)) {
    s = path.resolve(wsRoot || os.homedir(), s);
  }
  return path.normalize(s);
}

export function isInside(child: string, root: string | null): boolean {
  if (!root) {
    return false;
  }
  const norm = (p: string) => (process.platform === "win32" ? path.resolve(p).toLowerCase() : path.resolve(p));
  const rel = path.relative(norm(root), norm(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function protectedLocation(abs: string): string | null {
  const roots = [process.env.SystemRoot, process.env.ProgramFiles, process.env["ProgramFiles(x86)"], "/System", "/usr/bin", "/bin", "/sbin", "/etc"].filter(
    (r): r is string => Boolean(r)
  );
  for (const r of roots) {
    if (isInside(abs, r)) {
      return r;
    }
  }
  if (/[\\/]\.git[\\/]/.test(abs)) {
    return ".git";
  }
  return null;
}

/** Copies an image into extension storage so the chat can display it, and loads it for the model. */
export function importImage(src: string, imagesDir: string): (ImageData & { path: string }) | null {
  const mime = mimeForImage(src);
  if (!mime || !fs.existsSync(src)) {
    return null;
  }
  fs.mkdirSync(imagesDir, { recursive: true });
  const dest = isInside(src, imagesDir) ? src : path.join(imagesDir, `${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}${path.extname(src).toLowerCase()}`);
  if (dest !== src) {
    fs.copyFileSync(src, dest);
  }
  const buf = fs.readFileSync(dest);
  return { path: dest, mime, data: buf.toString("base64") };
}

/** Only images the models accept, within size limits, are sent to the model; all are shown to the user. */
export function modelImages(images: Array<ImageData & { path: string }> | undefined): ImageData[] {
  return (images || [])
    .filter((i) => MODEL_IMAGE_TYPES.has(i.mime) && i.data.length * 0.75 <= MAX_MODEL_IMAGE_BYTES)
    .map((i) => ({ mime: i.mime, data: i.data }));
}

function truncateMiddle(s: string, max: number): string {
  if (s.length <= max) {
    return s;
  }
  const half = Math.floor(max / 2);
  return `${s.slice(0, half)}\n…[${s.length - max} characters omitted]…\n${s.slice(-half)}`;
}

function killTree(pid: number | undefined): void {
  if (!pid) {
    return;
  }
  try {
    if (process.platform === "win32") {
      spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true });
    } else {
      process.kill(-pid, "SIGKILL");
    }
  } catch {
    // already gone
  }
}

interface ProcResult {
  code: number;
  out: string;
  timedOut: boolean;
}

function runProcess(cmd: string, args: string[], opts: { cwd?: string; env?: Record<string, string>; timeoutMs: number; signal: AbortSignal }): Promise<ProcResult> {
  return new Promise((resolve) => {
    let out = "";
    let timedOut = false;
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: { ...process.env, PYTHONIOENCODING: "utf-8", ...(opts.env || {}) },
      windowsHide: true,
      detached: process.platform !== "win32",
    });
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, opts.timeoutMs);
    const onAbort = () => killTree(child.pid);
    opts.signal.addEventListener("abort", onAbort);
    child.stdout?.on("data", (d: Buffer) => {
      out += d.toString("utf-8");
      if (out.length > 400_000) {
        out = out.slice(-400_000);
      }
    });
    child.stderr?.on("data", (d: Buffer) => (out += d.toString("utf-8")));
    const finish = (code: number) => {
      clearTimeout(timer);
      opts.signal.removeEventListener("abort", onAbort);
      resolve({ code, out, timedOut });
    };
    child.on("error", (err) => {
      out += `\n${err.message}`;
      finish(-1);
    });
    child.on("close", (code) => finish(code ?? -1));
  });
}

const scriptCache = new Map<string, string>();

/** Runs a PowerShell script file, passing arguments as base64 JSON in URDT_ARGS (no quoting pitfalls). */
function runPowerShell(script: string, args: unknown, timeoutMs: number, signal: AbortSignal): Promise<ProcResult> {
  const hash = crypto.createHash("sha1").update(script).digest("hex").slice(0, 12);
  let file = scriptCache.get(hash);
  if (!file || !fs.existsSync(file)) {
    file = path.join(os.tmpdir(), `urdt-pd-${hash}.ps1`);
    fs.writeFileSync(file, "﻿" + script, "utf-8");
    scriptCache.set(hash, file);
  }
  return runProcess("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file], {
    env: { URDT_ARGS: Buffer.from(JSON.stringify(args ?? {}), "utf-8").toString("base64") },
    timeoutMs,
    signal,
  });
}

const PS_ARGS = "$a = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:URDT_ARGS)) | ConvertFrom-Json\n";

const PS_SCREENSHOT = `${PS_ARGS}
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class UrdtDpi { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'
[UrdtDpi]::SetProcessDPIAware() | Out-Null
$b = [System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)
$scale = [Math]::Min(1.0, $a.maxEdge / [Math]::Max($b.Width, $b.Height))
$w = [int]($b.Width * $scale); $h = [int]($b.Height * $scale)
$out = New-Object System.Drawing.Bitmap $w, $h
$g2 = [System.Drawing.Graphics]::FromImage($out)
$g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g2.DrawImage($bmp, 0, 0, $w, $h)
$out.Save($a.path, [System.Drawing.Imaging.ImageFormat]::Png)
Write-Output ("{0},{1},{2},{3},{4},{5},{6}" -f $b.Left, $b.Top, $b.Width, $b.Height, $scale, $w, $h)
`;

const PS_COMPUTER = `${PS_ARGS}
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public class UrdtInput {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, int d, UIntPtr e);
}
"@
[UrdtInput]::SetProcessDPIAware() | Out-Null
function Click([uint32]$down, [uint32]$up) { [UrdtInput]::mouse_event($down, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40; [UrdtInput]::mouse_event($up, 0, 0, 0, [UIntPtr]::Zero) }
if ($a.hasPoint) { [UrdtInput]::SetCursorPos([int]$a.sx, [int]$a.sy) | Out-Null; Start-Sleep -Milliseconds 60 }
switch ($a.action) {
  "click"        { Click 0x02 0x04 }
  "double_click" { Click 0x02 0x04; Start-Sleep -Milliseconds 80; Click 0x02 0x04 }
  "right_click"  { Click 0x08 0x10 }
  "move"         { }
  "scroll"       { [UrdtInput]::mouse_event(0x0800, 0, 0, [int]$a.amount * 120, [UIntPtr]::Zero) }
  "type"         { [System.Windows.Forms.SendKeys]::SendWait(($a.text -replace '([+^%~(){}\\[\\]])', '{$1}')) }
  "key"          { [System.Windows.Forms.SendKeys]::SendWait($a.keys) }
}
Start-Sleep -Milliseconds 250
Write-Output "ok"
`;

const PS_OPEN_APP = `${PS_ARGS}
$t = [string]$a.target
$argv = @($a.args | Where-Object { $_ -ne $null })
function Start-It($p) {
  if ($argv.Count -gt 0) { Start-Process -FilePath $p -ArgumentList $argv -ErrorAction Stop } else { Start-Process -FilePath $p -ErrorAction Stop }
  Write-Output "Started: $p"; exit 0
}
try { Start-It $t } catch { }
$dirs = @("$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs", "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs")
$lnk = Get-ChildItem $dirs -Recurse -Filter *.lnk -ErrorAction SilentlyContinue | Where-Object { $_.BaseName -like "*$t*" } | Sort-Object { $_.BaseName.Length } | Select-Object -First 1
if ($lnk) { try { Start-It $lnk.FullName } catch { Write-Output "Failed to start $($lnk.FullName): $($_.Exception.Message)"; exit 1 } }
$app = Get-StartApps -ErrorAction SilentlyContinue | Where-Object { $_.Name -like "*$t*" } | Select-Object -First 1
if ($app) { Start-Process ("shell:AppsFolder\\" + $app.AppID); Write-Output "Started: $($app.Name)"; exit 0 }
Write-Output "No installed application matches '$t'. Try find_installed_apps."; exit 1
`;

const PS_FIND_APPS = `${PS_ARGS}
$q = [string]$a.query
$rows = @()
$dirs = @("$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs", "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs")
$shell = New-Object -ComObject WScript.Shell
Get-ChildItem $dirs -Recurse -Filter *.lnk -ErrorAction SilentlyContinue | Where-Object { $_.BaseName -like "*$q*" } | Select-Object -First 25 | ForEach-Object {
  $target = ""; try { $target = $shell.CreateShortcut($_.FullName).TargetPath } catch { }
  $rows += "Start Menu: $($_.BaseName) -> $target"
}
$keys = @("HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*", "HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*", "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*")
Get-ItemProperty $keys -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like "*$q*" } | Select-Object -First 25 | ForEach-Object {
  $rows += "Installed: $($_.DisplayName) $($_.DisplayVersion) | location: $($_.InstallLocation) | icon: $($_.DisplayIcon)"
}
if ($rows.Count -eq 0) { Write-Output "No installed application matches '$q'." } else { $rows | Sort-Object -Unique }
`;

/** Exposed for tests, which syntax-check the scripts without running them (they move the mouse). */
export const POWERSHELL_SCRIPTS: Record<string, string> = {
  screenshot: PS_SCREENSHOT,
  computer: PS_COMPUTER,
  openApp: PS_OPEN_APP,
  findApps: PS_FIND_APPS,
};

/** Mapping from the latest screenshot's pixel space to real screen coordinates (Windows). */
let lastShot: { left: number; top: number; scale: number; width: number; height: number } | null = null;

async function takeScreenshot(ctx: ToolContext): Promise<{ text: string; path?: string; ok: boolean }> {
  fs.mkdirSync(ctx.imagesDir, { recursive: true });
  const file = path.join(ctx.imagesDir, `screenshot-${Date.now().toString(36)}.png`);
  if (process.platform === "win32") {
    const r = await runPowerShell(PS_SCREENSHOT, { path: file, maxEdge: 1568 }, 30000, ctx.signal);
    const m = r.out.trim().split(/\r?\n/).pop()?.split(",") || [];
    if (r.code !== 0 || m.length < 7 || !fs.existsSync(file)) {
      return { ok: false, text: `Screenshot failed: ${truncateMiddle(r.out, 2000)}` };
    }
    const [left, top, , , scale, w, h] = m.map(Number);
    lastShot = { left, top, scale, width: w, height: h };
    return { ok: true, path: file, text: `Screenshot ${w}x${h} px (screen scaled by ${scale.toFixed(3)}). Use these pixel coordinates with the computer tool.` };
  }
  const attempts: Array<[string, string[]]> =
    process.platform === "darwin" ? [["screencapture", ["-x", file]]] : [["gnome-screenshot", ["-f", file]], ["import", ["-window", "root", file]]];
  for (const [cmd, args] of attempts) {
    const r = await runProcess(cmd, args, { timeoutMs: 30000, signal: ctx.signal });
    if (r.code === 0 && fs.existsSync(file)) {
      lastShot = null;
      return { ok: true, path: file, text: "Screenshot captured." };
    }
  }
  return { ok: false, text: "No screenshot tool is available on this system." };
}

function shellFor(command: string): [string, string[]] {
  if (process.platform === "win32") {
    return [
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", `$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ${command}`],
    ];
  }
  return [process.env.SHELL || "/bin/bash", ["-lc", command]];
}

function readTextNumbered(abs: string, offset: number, limit: number): string {
  const raw = fs.readFileSync(abs, "utf-8");
  const lines = raw.split(/\r?\n/);
  const start = Math.max(1, offset);
  const slice = lines.slice(start - 1, start - 1 + limit);
  const body = slice.map((l, i) => `${String(start + i).padStart(5)}  ${l.length > 2000 ? l.slice(0, 2000) + "…" : l}`).join("\n");
  const more = start - 1 + slice.length < lines.length ? `\n…(${lines.length - (start - 1 + slice.length)} more lines; use offset to read further)` : "";
  return truncateMiddle(body, 120_000) + more;
}

function looksBinary(abs: string): boolean {
  const fd = fs.openSync(abs, "r");
  try {
    const buf = Buffer.alloc(8192);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, n).includes(0);
  } finally {
    fs.closeSync(fd);
  }
}

function listDir(abs: string, depth: number): string {
  const lines: string[] = [];
  const walk = (dir: string, level: number, prefix: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      lines.push(`${prefix}(cannot read: ${err instanceof Error ? err.message : String(err)})`);
      return;
    }
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    for (const e of entries) {
      if (lines.length >= 500) {
        return;
      }
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        lines.push(`${prefix}${e.name}/`);
        if (level < depth && !SKIP_DIRS.has(e.name)) {
          walk(full, level + 1, prefix + "  ");
        }
      } else {
        let size = "";
        try {
          size = ` (${fs.statSync(full).size} B)`;
        } catch {
          // ignore
        }
        lines.push(`${prefix}${e.name}${size}`);
      }
    }
  };
  walk(abs, 1, "");
  return lines.length ? lines.join("\n") + (lines.length >= 500 ? "\n…(listing truncated at 500 entries)" : "") : "(empty directory)";
}

export function globToRegExp(glob: string): RegExp {
  const g = glob.replace(/\\/g, "/");
  let re = "";
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === "*") {
      if (g[i + 1] === "*") {
        re += ".*";
        i++;
        if (g[i + 1] === "/") {
          i++;
        }
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  // A glob without a slash matches the file name at any depth.
  return g.includes("/") ? new RegExp(`^${re}$`, "i") : new RegExp(`(^|/)${re}$`, "i");
}

function searchFiles(root: string, pattern: string | undefined, glob: string | undefined, max: number): string {
  const results: string[] = [];
  const globRe = glob ? globToRegExp(glob) : null;
  let re: RegExp | null = null;
  if (pattern) {
    try {
      re = new RegExp(pattern, "i");
    } catch (err) {
      return `Invalid regular expression: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  let scanned = 0;
  const walk = (dir: string) => {
    if (results.length >= max || scanned > 20000) {
      return;
    }
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (results.length >= max) {
        return;
      }
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !e.name.startsWith(".")) {
          walk(full);
        }
        continue;
      }
      scanned++;
      const rel = path.relative(root, full).replace(/\\/g, "/");
      if (globRe && !globRe.test(rel)) {
        continue;
      }
      if (!re) {
        results.push(rel);
        continue;
      }
      try {
        const st = fs.statSync(full);
        if (st.size > 1_500_000 || looksBinary(full)) {
          continue;
        }
        const lines = fs.readFileSync(full, "utf-8").split(/\r?\n/);
        for (let i = 0; i < lines.length && results.length < max; i++) {
          if (re.test(lines[i])) {
            results.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 300)}`);
          }
        }
      } catch {
        // unreadable file
      }
    }
  };
  walk(root);
  return results.length ? results.join("\n") + (results.length >= max ? `\n…(stopped at ${max} results)` : "") : "No matches.";
}

/**
 * Validates, authorises and runs one tool call. Never throws: failures come back as text the
 * model can read, so the conversation always continues.
 */
export async function runTool(call: ParsedCall, spec: ToolSpec | undefined, ctx: ToolContext): Promise<ToolRun> {
  if (!spec) {
    return { ok: false, approval: "blocked", text: `Unknown tool "${call.name}".` };
  }
  if (call.parseError) {
    return { ok: false, approval: "blocked", text: `The arguments were not valid JSON (${call.parseError}). Call the tool again with valid JSON.` };
  }
  const problem = validateArgs(spec.schema, call.args);
  if (problem) {
    return { ok: false, approval: "blocked", text: `Invalid arguments: ${problem} Nothing was run; call the tool again with corrected arguments.` };
  }
  const a = call.args;
  const category = categoryOf(call.name);
  const title = titleFor(call.name, a);
  const ask = (detail: string, extra: { insideWorkspace?: boolean; diffId?: string } = {}) =>
    ctx.broker.check({ toolId: call.id, category, title, detail, ...extra });

  try {
    switch (call.name) {
      case "read_file":
      case "show_image": {
        const abs = resolveUserPath(String(a.path), ctx.wsRoot);
        const perm = await ask(abs, { insideWorkspace: isInside(abs, ctx.wsRoot) || isInside(abs, ctx.imagesDir) });
        if (perm.outcome === "denied" || perm.outcome === "blocked") {
          return { ok: false, approval: perm.outcome, text: perm.reason || "Not allowed." };
        }
        if (!fs.existsSync(abs)) {
          return { ok: false, approval: perm.outcome, text: `File not found: ${abs}` };
        }
        const st = fs.statSync(abs);
        if (st.isDirectory()) {
          return { ok: false, approval: perm.outcome, text: `${abs} is a folder. Use list_directory.` };
        }
        const mime = mimeForImage(abs);
        if (mime) {
          const img = importImage(abs, ctx.imagesDir);
          if (!img) {
            return { ok: false, approval: perm.outcome, text: `Could not load image ${abs}.` };
          }
          const sent = modelImages([img]).length > 0;
          const caption = typeof a.caption === "string" && a.caption ? ` Caption: ${a.caption}` : "";
          return {
            ok: true,
            approval: perm.outcome,
            images: [img],
            text: `Image ${path.basename(abs)} (${Math.round(st.size / 1024)} KB) is shown to the user.${sent ? "" : " It is too large or in a format the model cannot view, so only the user sees it."}${caption}`,
          };
        }
        if (call.name === "show_image") {
          return { ok: false, approval: perm.outcome, text: "show_image supports png, jpg, gif, webp, bmp and svg files." };
        }
        if (path.extname(abs).toLowerCase() === ".pdf") {
          return { ok: false, approval: perm.outcome, text: "This is a PDF. Use search_datasheets for datasheets in the project, or run_command with Python (pypdf) to extract its text." };
        }
        if (st.size > 20_000_000 || looksBinary(abs)) {
          return { ok: false, approval: perm.outcome, text: `${abs} is a binary file (${st.size} bytes). Use run_command with a suitable tool to inspect it.` };
        }
        const offset = typeof a.offset === "number" ? a.offset : 1;
        const limit = typeof a.limit === "number" ? Math.min(Math.max(1, a.limit), 5000) : 2000;
        return { ok: true, approval: perm.outcome, text: readTextNumbered(abs, offset, limit) };
      }

      case "list_directory": {
        const abs = resolveUserPath(String(a.path || ctx.wsRoot || os.homedir()), ctx.wsRoot);
        const perm = await ask(abs, { insideWorkspace: isInside(abs, ctx.wsRoot) });
        if (perm.outcome === "denied" || perm.outcome === "blocked") {
          return { ok: false, approval: perm.outcome, text: perm.reason || "Not allowed." };
        }
        if (!fs.existsSync(abs)) {
          return { ok: false, approval: perm.outcome, text: `Folder not found: ${abs}` };
        }
        const depth = typeof a.depth === "number" ? Math.min(3, Math.max(1, a.depth)) : 1;
        return { ok: true, approval: perm.outcome, text: `${abs}\n${listDir(abs, depth)}` };
      }

      case "search_files": {
        const abs = resolveUserPath(String(a.path || ctx.wsRoot || os.homedir()), ctx.wsRoot);
        if (!isInside(abs, ctx.wsRoot)) {
          const perm = await ctx.broker.check({ toolId: call.id, category: "file-read", title, detail: abs, insideWorkspace: false });
          if (perm.outcome === "denied" || perm.outcome === "blocked") {
            return { ok: false, approval: perm.outcome, text: perm.reason || "Not allowed." };
          }
        }
        const max = typeof a.max_results === "number" ? Math.min(500, Math.max(1, a.max_results)) : 100;
        return { ok: true, approval: "auto", text: searchFiles(abs, a.pattern ? String(a.pattern) : undefined, a.glob ? String(a.glob) : undefined, max) };
      }

      case "write_file":
      case "edit_file": {
        const abs = resolveUserPath(String(a.path), ctx.wsRoot);
        const prot = protectedLocation(abs);
        if (prot) {
          return { ok: false, approval: "blocked", text: `Writing inside ${prot} is not allowed.` };
        }
        const inside = isInside(abs, ctx.wsRoot);
        if (inside && ctx.wsRoot) {
          const guard = evaluateWriteGuard(path.relative(ctx.wsRoot, abs).replace(/\\/g, "/"), ctx.engineer.name);
          if (!guard.allowed) {
            return { ok: false, approval: "blocked", text: guard.reason || "Blocked by a URDT-PD project rule." };
          }
        }
        let newContent: Buffer;
        let preview: string | undefined;
        if (call.name === "write_file") {
          const binary = a.encoding === "base64";
          newContent = binary ? Buffer.from(String(a.content), "base64") : Buffer.from(String(a.content), "utf-8");
          preview = binary ? undefined : String(a.content);
        } else {
          if (!fs.existsSync(abs)) {
            return { ok: false, approval: "blocked", text: `File not found: ${abs}` };
          }
          const cur = fs.readFileSync(abs, "utf-8");
          const oldText = String(a.old_text);
          const count = oldText ? cur.split(oldText).length - 1 : 0;
          if (count === 0) {
            return { ok: false, approval: "blocked", text: "old_text was not found in the file. Read the file again and copy the text exactly." };
          }
          if (count > 1 && a.replace_all !== true) {
            return { ok: false, approval: "blocked", text: `old_text appears ${count} times. Include more surrounding text, or set replace_all.` };
          }
          const next = a.replace_all === true ? cur.split(oldText).join(String(a.new_text)) : cur.replace(oldText, () => String(a.new_text));
          newContent = Buffer.from(next, "utf-8");
          preview = next;
        }
        const exists = fs.existsSync(abs);
        const diffId = preview !== undefined ? ctx.preview.add(abs, preview) : undefined;
        const detail = `${exists ? "Overwrite" : "Create"} ${abs} (${newContent.length} bytes)${inside ? "" : "\nThis file is outside the project folder."}`;
        const perm = await ask(detail, { insideWorkspace: inside, diffId });
        if (perm.outcome === "denied" || perm.outcome === "blocked") {
          return { ok: false, approval: perm.outcome, text: perm.reason || "Not allowed." };
        }
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, newContent);
        let verify = "";
        if (inside) {
          const v = await runAutoVerifyHook(ctx.extensionPath, [abs]);
          if (v.ran && v.exitCode === 2) {
            verify = `\nURDT auto-verifier FAILED (exit 2) for this change:\n${truncateMiddle(v.output, 3000)}\nTell the user and fix it.`;
          } else if (v.ran && v.exitCode === 0) {
            verify = "\nURDT auto-verifier passed.";
          }
        }
        return { ok: true, approval: perm.outcome, text: `${exists ? "Updated" : "Created"} ${abs} (${newContent.length} bytes).${verify}` };
      }

      case "run_command": {
        const cwd = a.cwd ? resolveUserPath(String(a.cwd), ctx.wsRoot) : ctx.wsRoot || os.homedir();
        const timeout = Math.min(1800, Math.max(5, typeof a.timeout_sec === "number" ? a.timeout_sec : 120));
        const perm = await ask(`${String(a.command)}\n\nin ${cwd} · timeout ${timeout}s`);
        if (perm.outcome === "denied" || perm.outcome === "blocked") {
          return { ok: false, approval: perm.outcome, text: perm.reason || "Not allowed." };
        }
        if (!fs.existsSync(cwd)) {
          return { ok: false, approval: perm.outcome, text: `Working directory not found: ${cwd}` };
        }
        const [cmd, argv] = shellFor(String(a.command));
        const r = await runProcess(cmd, argv, { cwd, timeoutMs: timeout * 1000, signal: ctx.signal });
        const status = r.timedOut ? `Timed out after ${timeout}s (process stopped).` : `Exit code ${r.code}.`;
        return { ok: !r.timedOut && r.code === 0, approval: perm.outcome, text: `${status}\n${truncateMiddle(r.out.trim(), 30_000) || "(no output)"}` };
      }

      case "find_installed_apps": {
        const q = String(a.query);
        if (process.platform === "win32") {
          const r = await runPowerShell(PS_FIND_APPS, { query: q }, 60000, ctx.signal);
          return { ok: r.code === 0, approval: "auto", text: truncateMiddle(r.out.trim(), 12_000) || "No results." };
        }
        const dir = process.platform === "darwin" ? "/Applications" : "/usr/share/applications";
        const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.toLowerCase().includes(q.toLowerCase())) : [];
        return { ok: true, approval: "auto", text: names.length ? names.map((n) => path.join(dir, n)).join("\n") : `No installed application matches '${q}'.` };
      }

      case "open_application": {
        const target = String(a.target);
        const argv = Array.isArray(a.args) ? a.args.map(String) : [];
        const perm = await ask(`${target}${argv.length ? " " + argv.join(" ") : ""}`);
        if (perm.outcome === "denied" || perm.outcome === "blocked") {
          return { ok: false, approval: perm.outcome, text: perm.reason || "Not allowed." };
        }
        if (process.platform === "win32") {
          const r = await runPowerShell(PS_OPEN_APP, { target, args: argv }, 60000, ctx.signal);
          return { ok: r.code === 0, approval: perm.outcome, text: r.out.trim() || `Exit code ${r.code}` };
        }
        const [cmd, args] =
          process.platform === "darwin"
            ? fs.existsSync(target) || /^[a-z]+:\/\//i.test(target)
              ? ["open", [target, ...argv]]
              : ["open", ["-a", target, ...(argv.length ? ["--args", ...argv] : [])]]
            : fs.existsSync(target) || /^[a-z]+:\/\//i.test(target)
              ? ["xdg-open", [target]]
              : [target, argv];
        const child = spawn(cmd as string, args as string[], { detached: true, stdio: "ignore" });
        child.unref();
        return { ok: true, approval: perm.outcome, text: `Started: ${target}` };
      }

      case "take_screenshot": {
        const perm = await ask("Capture the whole screen and show it to the AI model.");
        if (perm.outcome === "denied" || perm.outcome === "blocked") {
          return { ok: false, approval: perm.outcome, text: perm.reason || "Not allowed." };
        }
        const shot = await takeScreenshot(ctx);
        if (!shot.ok || !shot.path) {
          return { ok: false, approval: perm.outcome, text: shot.text };
        }
        const img = importImage(shot.path, ctx.imagesDir);
        return { ok: true, approval: perm.outcome, text: shot.text, images: img ? [img] : [] };
      }

      case "computer": {
        if (process.platform !== "win32") {
          return { ok: false, approval: "blocked", text: "Mouse and keyboard control is only available on Windows in this version." };
        }
        const action = String(a.action);
        const needsPoint = ["click", "double_click", "right_click", "move"].includes(action);
        const hasPoint = typeof a.x === "number" && typeof a.y === "number";
        if (needsPoint && !hasPoint) {
          return { ok: false, approval: "blocked", text: `Action ${action} needs x and y.` };
        }
        if (hasPoint && !lastShot) {
          return { ok: false, approval: "blocked", text: "Take a screenshot first, so coordinates can be mapped to the screen." };
        }
        if (action === "type" && typeof a.text !== "string") {
          return { ok: false, approval: "blocked", text: "Action type needs text." };
        }
        if (action === "key" && typeof a.keys !== "string") {
          return { ok: false, approval: "blocked", text: "Action key needs keys." };
        }
        const perm = await ask(title);
        if (perm.outcome === "denied" || perm.outcome === "blocked") {
          return { ok: false, approval: perm.outcome, text: perm.reason || "Not allowed." };
        }
        const shot = lastShot;
        const sx = hasPoint && shot ? Math.round(shot.left + Number(a.x) / shot.scale) : 0;
        const sy = hasPoint && shot ? Math.round(shot.top + Number(a.y) / shot.scale) : 0;
        const r = await runPowerShell(
          PS_COMPUTER,
          { action, hasPoint, sx, sy, text: a.text ?? "", keys: a.keys ?? "", amount: typeof a.amount === "number" ? a.amount : -3 },
          30000,
          ctx.signal
        );
        return { ok: r.code === 0, approval: perm.outcome, text: r.code === 0 ? `Done: ${title}. Take a screenshot to check the result.` : `Failed: ${r.out.trim()}` };
      }

      case "web_search": {
        const r = await webSearch(ctx.auth, String(a.query), typeof a.max_results === "number" ? a.max_results : 6, ctx.signal);
        return { ok: r.ok, approval: "auto", text: r.text };
      }

      case "web_fetch": {
        const r = await webFetch(String(a.url), typeof a.max_chars === "number" ? a.max_chars : 30000, ctx.signal);
        return { ok: r.ok, approval: "auto", text: r.text };
      }

      case "search_papers": {
        const r = await searchPapers(String(a.query), typeof a.max_results === "number" ? a.max_results : 6, String(a.source || "both"), ctx.signal);
        return { ok: r.ok, approval: "auto", text: r.text };
      }

      case "record_lesson": {
        if (!ctx.lessons) {
          return { ok: false, approval: "blocked", text: "Learning is turned off (setting urdt-pd.learning)." };
        }
        const scope = a.scope === "project" ? "project" : "global";
        const perm = await ask(`Lesson (${scope}): ${String(a.lesson)}\nTopic: ${String(a.topic)}`);
        if (perm.outcome === "denied" || perm.outcome === "blocked") {
          return { ok: false, approval: perm.outcome, text: perm.reason || "Not saved." };
        }
        const l = ctx.lessons.add({
          text: String(a.lesson),
          topic: String(a.topic),
          source: "engineer",
          engineer: ctx.engineer.name,
          project: scope === "project" ? ctx.wsRoot || "" : "",
        });
        return { ok: true, approval: perm.outcome, text: `Lesson saved (${scope}): ${l.text}` };
      }

      case "generate_image": {
        const img = await generateImage(ctx.auth, String(a.prompt), String(a.size || "square"), ctx.imagesDir, String(a.file_name || ""), ctx.signal);
        return {
          ok: true,
          approval: "auto",
          images: [{ path: img.path, mime: img.mime, data: img.data }],
          text: `Generated with ${img.provider === "openai" ? "OpenAI" : "Gemini"} ${img.model}. Saved at ${img.path}. It is shown to the user (they can enlarge it or save a copy).`,
        };
      }

      case "ask_user": {
        const opts = (Array.isArray(a.options) ? a.options.map(String) : []).filter(Boolean).slice(0, 4);
        if (opts.length < 2) {
          return { ok: false, approval: "blocked", text: "Give 2-4 options." };
        }
        const answer = await ctx.broker.askQuestion(call.id, String(a.question), opts);
        return { ok: true, approval: "auto", text: `User answered: ${answer}` };
      }

      case "hand_off": {
        const target = ENGINEERS.find((e) => e.name.toUpperCase() === String(a.engineer).toUpperCase());
        if (!target) {
          return { ok: false, approval: "blocked", text: `Unknown engineer ${String(a.engineer)}.` };
        }
        if (target.name === ctx.engineer.name) {
          return { ok: false, approval: "blocked", text: "You already own this question. Answer it." };
        }
        return { ok: true, approval: "auto", text: `Handed off to ${target.name}.`, handoff: { engineer: target, reason: String(a.reason || "") } };
      }

      default: {
        // URDT-PD Python solver / memory / datasheet tools.
        if (category === "memory-write") {
          const needsProject = call.name === "update_project_state" || call.name === "log_decision";
          if (needsProject && (!ctx.wsRoot || !fs.existsSync(path.join(ctx.wsRoot, ".urdt", "project_state.json")))) {
            return {
              ok: false,
              approval: "blocked",
              text: "This folder is not a URDT-PD project yet, so nothing was saved. Tell the user they can click 'Set up' on the line under the chat box to enable project memory.",
            };
          }
          const perm = await ask(JSON.stringify(a, null, 2));
          if (perm.outcome === "denied" || perm.outcome === "blocked") {
            return { ok: false, approval: perm.outcome, text: perm.reason || "Not allowed." };
          }
          const res = await ctx.mcp.callTool(call.name, a);
          return { ok: res.ok, approval: perm.outcome, text: truncateMiddle(res.text, 20_000) };
        }
        const res = await ctx.mcp.callTool(call.name, a);
        return { ok: res.ok, approval: "auto", text: truncateMiddle(res.text, 20_000) };
      }
    }
  } catch (err) {
    return { ok: false, approval: "auto", text: `Tool error: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** Runs a tool from an external MCP server (after approval) and stores any returned images for the chat. */
export async function runExternalTool(call: ParsedCall, tool: ExternalTool, hub: McpHub, ctx: ToolContext): Promise<ToolRun> {
  if (call.parseError) {
    return { ok: false, approval: "blocked", text: `The arguments were not valid JSON (${call.parseError}).` };
  }
  const problem = validateArgs(tool.spec.schema, call.args);
  if (problem) {
    return { ok: false, approval: "blocked", text: `Invalid arguments: ${problem}` };
  }
  const perm = await ctx.broker.check({
    toolId: call.id,
    category: "external",
    title: titleFor(call.name, call.args),
    detail: `Tool server "${tool.server}" · ${tool.name}\n${JSON.stringify(call.args, null, 2).slice(0, 1500)}`,
  });
  if (perm.outcome === "denied" || perm.outcome === "blocked") {
    return { ok: false, approval: perm.outcome, text: perm.reason || "Not allowed." };
  }
  try {
    const res = await hub.call(tool, call.args, ctx.signal);
    const images: Array<ImageData & { path: string }> = [];
    for (const img of res.images) {
      fs.mkdirSync(ctx.imagesDir, { recursive: true });
      const ext = img.mime === "image/jpeg" ? ".jpg" : img.mime === "image/svg+xml" ? ".svg" : "." + (img.mime.split("/")[1] || "png");
      const file = path.join(ctx.imagesDir, `${tool.server}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}${ext}`);
      fs.writeFileSync(file, Buffer.from(img.data, "base64"));
      images.push({ ...img, path: file });
    }
    return { ok: res.ok, approval: perm.outcome, text: res.text, images };
  } catch (err) {
    return { ok: false, approval: perm.outcome, text: `Tool server error: ${err instanceof Error ? err.message : String(err)}` };
  }
}
