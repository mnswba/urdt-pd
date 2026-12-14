import * as crypto from "crypto";
import * as vscode from "vscode";
import { ApprovalOutcome, PendingApproval, PermissionMode, ToolCategory } from "../types";
import { getPref } from "../prefs";

export type Decision = "once" | "session" | "deny";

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
const NEEDS_TRUST = new Set<ToolCategory>(["command", "app", "computer", "file-write"]);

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

  constructor(private readonly onChange: () => void) {}

  public get pendingList(): PendingApproval[] {
    return [...this.pending.values()].map((p) => p.req);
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
    this.onChange();
  }

  public resolve(id: string, decision: Decision): void {
    const p = this.pending.get(id);
    if (!p) {
      return;
    }
    this.pending.delete(id);
    if (decision === "session") {
      this.sessionAllowed.add(p.req.category);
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
    if (this.sessionAllowed.has(req.category)) {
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
    return { outcome: decision };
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
