import * as crypto from "crypto";
import * as vscode from "vscode";
import { ApprovalOutcome, PendingApproval, PendingQuestion, PermissionMode, ToolCategory } from "../types";
import { getPref } from "../prefs";

export type Decision = "once" | "session" | "always" | "deny";

const ALWAYS_KEY = "urdt-pd.alwaysAllowed";

/** Human names for the kinds of action, used in the "Always allow" list. */
export const CATEGORY_NAMES: Partial<Record<ToolCategory, string>> = {
  "file-read": "reading files outside the project",
  "file-write": "creating and editing files",
  command: "running commands and scripts",
  app: "opening applications",
  screen: "taking screenshots",
  computer: "using the mouse and keyboard",
  external: "using connected tool servers",
  "memory-write": "saving to project memory",
};

export interface ApprovalRequest {
  toolId: string;
  category: ToolCategory;
  title: string;
  detail: string;
  diffId?: string;
  /** For file reads/writes: whether the target is inside the open workspace folder. */
  insideWorkspace?: boolean;
}

/** Categories that act on the PC and are refused outright in an untrusted (Restricted Mode) workspace. */
const NEEDS_TRUST = new Set<ToolCategory>(["command", "app", "computer", "file-write", "external"]);

export function getPermissionMode(): PermissionMode {
  const raw = getPref<string>("permissionMode", "ask");
  return raw === "acceptEdits" || raw === "bypass" ? raw : "ask";
}

/**
 * Decides whether a tool may run, asking the user through an inline card when needed.
 * Mirrors Claude Code: reads inside the project are free, anything that changes files or
 * touches the PC asks first unless the user chose a more permissive mode.
 */
export class PermissionBroker {
  private readonly sessionAllowed = new Set<ToolCategory>();
  private readonly pending = new Map<string, { req: PendingApproval; resolve: (d: Decision) => void }>();
  private readonly questions = new Map<string, { q: PendingQuestion; resolve: (answer: string) => void }>();

  /** `store` (optional) remembers "Always allow" choices across sessions and restarts. */
  constructor(private readonly onChange: () => void, private readonly store?: vscode.Memento) {}

  public alwaysAllowed(): ToolCategory[] {
    return this.store?.get<ToolCategory[]>(ALWAYS_KEY, []) || [];
  }

  public async clearAlwaysAllowed(): Promise<void> {
    await this.store?.update(ALWAYS_KEY, []);
    this.onChange();
  }

  public get pendingList(): PendingApproval[] {
    return [...this.pending.values()].map((p) => p.req);
  }

  public get pendingQuestions(): PendingQuestion[] {
    return [...this.questions.values()].map((x) => x.q);
  }

  /** Shows a multiple-choice question card and waits for the user's answer. */
  public async askQuestion(toolId: string, question: string, options: string[]): Promise<string> {
    const id = crypto.randomBytes(6).toString("hex");
    const answer = await new Promise<string>((resolve) => {
      this.questions.set(id, { q: { id, toolId, question, options }, resolve });
      this.onChange();
    });
    return answer;
  }

  public answer(id: string, text: string): void {
    const q = this.questions.get(id);
    if (!q) {
      return;
    }
    this.questions.delete(id);
    q.resolve(text.trim() || "(no answer)");
    this.onChange();
  }

  public resetSession(): void {
    this.sessionAllowed.clear();
    this.denyAll();
  }

  public denyAll(): void {
    for (const [, p] of this.pending) {
      p.resolve("deny");
    }
    this.pending.clear();
    for (const [, q] of this.questions) {
      q.resolve("(the user stopped before answering)");
    }
    this.questions.clear();
    this.onChange();
  }

  public resolve(id: string, decision: Decision): void {
    const p = this.pending.get(id);
    if (!p) {
      return;
    }
    this.pending.delete(id);
    if (decision === "session" || decision === "always") {
      this.sessionAllowed.add(p.req.category);
    }
    if (decision === "always" && this.store) {
      void this.store.update(ALWAYS_KEY, [...new Set([...this.alwaysAllowed(), p.req.category])]);
    }
    p.resolve(decision);
    this.onChange();
  }

  /** Returns how the call was authorised, or "denied"/"blocked". */
  public async check(req: ApprovalRequest): Promise<{ outcome: ApprovalOutcome; reason?: string }> {
    if (NEEDS_TRUST.has(req.category) && !vscode.workspace.isTrusted) {
      return { outcome: "blocked", reason: "This workspace is in Restricted Mode, so URDT-PD will not write files, run commands or control the PC. Trust the folder (Manage Workspace Trust) to allow it." };
    }
    if (this.isAutoAllowed(req)) {
      return { outcome: "auto" };
    }
    if (this.sessionAllowed.has(req.category) || this.alwaysAllowed().includes(req.category)) {
      return { outcome: "session" };
    }
    const id = crypto.randomBytes(6).toString("hex");
    const decision = await new Promise<Decision>((resolve) => {
      this.pending.set(id, {
        req: { id, toolId: req.toolId, category: req.category, title: req.title, detail: req.detail, diffId: req.diffId },
        resolve,
      });
      this.onChange();
    });
    if (decision === "deny") {
      return { outcome: "denied", reason: "The user declined this action." };
    }
    return { outcome: decision === "always" ? "session" : decision };
  }

  private isAutoAllowed(req: ApprovalRequest): boolean {
    const mode = getPermissionMode();
    switch (req.category) {
      case "solver":
      case "search":
      case "memory-read":
      case "handoff":
      case "web":
      case "image":
      case "ask":
      case "review":
        return true;
      case "file-read":
        return req.insideWorkspace === true || mode === "bypass";
      case "file-write":
        return mode === "bypass" || (mode === "acceptEdits" && req.insideWorkspace === true);
      case "memory-write":
        return mode !== "ask";
      default:
        return mode === "bypass";
    }
  }
}

/**
 * For benchmark runs, skill tests and independent reviewers: read-only tools run, anything that
 * changes the PC is refused, and questions get a fixed reply so the run never waits for a person.
 */
export class ReadOnlyBroker extends PermissionBroker {
  private static readonly SAFE = new Set<ToolCategory>(["solver", "search", "memory-read", "web", "handoff", "file-read", "ask", "review"]);
  constructor() {
    super(() => undefined);
  }
  public async check(req: ApprovalRequest): Promise<{ outcome: ApprovalOutcome; reason?: string }> {
    if (req.category === "file-read" && req.insideWorkspace === false) {
      return { outcome: "denied", reason: "Only project files can be read in this mode." };
    }
    return ReadOnlyBroker.SAFE.has(req.category) ? { outcome: "auto" } : { outcome: "denied", reason: "Not available in a test or review run (read-only)." };
  }
  public async askQuestion(): Promise<string> {
    return "(no user is available in this run: state your assumption and continue)";
  }
}
