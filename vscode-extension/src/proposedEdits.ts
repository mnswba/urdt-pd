import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { runAutoVerifyHook, VerifyHookResult } from "./mcpBridge";
import { ProjectState, ProposedEditRecord } from "./types";
import { getPrimaryWorkspaceRoot, readWorkspaceSnapshot } from "./workspaceReader";

export const PROPOSED_SCHEME = "urdt-proposed";

/** Departments that physically build hardware and are code-locked until NASH signs Gate 2. */
const GATE2_LOCKED_ENGINEERS = new Set(["LEO", "ALAN"]);

/** Fabrication / wiring artefacts (directories or file types) that LEO / ALAN may not write pre-Gate 2. */
const FAB_WIRING_DIR_RE =
  /(^|\/)(fabrication|fab|manufacturing|mechanical|cad|print|prints|3d[-_]?print|cnc|machining|electrical|wiring|harness|harnesses|pcb|schematics?|gerbers?|pinouts?)(\/|$)/i;
const FAB_WIRING_FILE_RE =
  /\.(stl|step|stp|3mf|gcode|obj|iges|igs|dxf|dwg|f3d|sldprt|sldasm|kicad_pcb|kicad_sch|kicad_pro|sch|brd|gbr|gbl|gtl|drl|xln)$|(^|\/)[^/]*(wiring|harness|pinout|schematic|netlist)[^/]*$/i;
const ICD_RE = /(^|\/)architecture\/robot_icd\.[^/]+$/i;

export interface GuardVerdict {
  allowed: boolean;
  reason?: string;
}

export function isGate2Passed(state: ProjectState): boolean {
  return (state.gates_passed || []).some((g) => {
    const norm = String(g).toUpperCase().replace(/[\s_\-]/g, "");
    return norm === "G2" || norm === "GATE2" || norm === "P2";
  });
}

/** True when `docs/comms_log.md` contains at least one non-rejected `ECO` envelope. */
export function hasApprovedEco(wsRoot: string): boolean {
  const logPath = path.join(wsRoot, "docs", "comms_log.md");
  if (!fs.existsSync(logPath)) {
    return false;
  }
  for (const raw of fs.readFileSync(logPath, "utf-8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith("|")) {
      continue;
    }
    const cols = line
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((c) => c.trim().replace(/^`+|`+$/g, "").toUpperCase());
    const isEco = cols[0]?.startsWith("ECO-") || cols[1] === "ECO";
    const rejected = cols.some((c) => c === "REJECTED" || c === "CANCELLED" || c === "WITHDRAWN");
    if (isEco && !rejected) {
      return true;
    }
  }
  return false;
}

export function normalizeRelPath(raw: string): string {
  return raw.trim().replace(/\\/g, "/").replace(/^\.\/+/, "");
}

/**
 * Code-locked write guards (enforced in TypeScript, never delegated to the LLM):
 *  1. Path traversal / absolute paths / out-of-workspace writes are hard-blocked.
 *  2. LEO / ALAN fabrication & wiring writes are hard-blocked until Gate 2 is passed.
 *  3. `architecture/robot_icd.*` is frozen unless an ECO exists in `docs/comms_log.md` (CCB rule).
 */
export function evaluateWriteGuard(rawPath: string, engineer: string): GuardVerdict {
  const wsRoot = getPrimaryWorkspaceRoot();
  if (!wsRoot) {
    return { allowed: false, reason: "No workspace folder is open — open a project folder first." };
  }
  const rel = normalizeRelPath(rawPath);
  if (!rel) {
    return { allowed: false, reason: "Empty file path." };
  }
  if (rel.split("/").some((seg) => seg === "..")) {
    return { allowed: false, reason: "Path traversal (`..`) is hard-blocked." };
  }
  if (path.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel) || rel.startsWith("/") || rel.startsWith("~")) {
    return { allowed: false, reason: "Absolute paths are hard-blocked — only workspace-relative paths are allowed." };
  }
  const abs = path.resolve(wsRoot, rel);
  const rootResolved = path.resolve(wsRoot);
  if (abs !== rootResolved && !abs.startsWith(rootResolved + path.sep)) {
    return { allowed: false, reason: "Write target resolves outside the workspace root." };
  }
  if (/(^|\/)(\.git|node_modules)(\/|$)/.test(rel)) {
    return { allowed: false, reason: "Writes into `.git/` or `node_modules/` are hard-blocked." };
  }

  const snap = readWorkspaceSnapshot();
  const eng = engineer.toUpperCase();
  if (GATE2_LOCKED_ENGINEERS.has(eng) && !isGate2Passed(snap.state)) {
    if (FAB_WIRING_DIR_RE.test(rel) || FAB_WIRING_FILE_RE.test(rel)) {
      return {
        allowed: false,
        reason: `🔒 Gate 2 Lock — ${engineer} cannot write fabrication/wiring files until 🏗️ NASH signs Gate 2 (\`gates_passed\` has no G2).`,
      };
    }
  }

  if (ICD_RE.test(rel) && !hasApprovedEco(wsRoot)) {
    return {
      allowed: false,
      reason: "🏗️ CCB Freeze — `architecture/robot_icd.*` can only change after an `ECR → ECO` is logged in `docs/comms_log.md`.",
    };
  }
  return { allowed: true };
}

function stripWrappingFence(content: string): string {
  let body = content.replace(/^\r?\n/, "").replace(/\r?\n[ \t]*$/, "");
  const fence = body.match(/^```[\w.+-]*\r?\n([\s\S]*?)\r?\n```\s*$/);
  if (fence) {
    body = fence[1];
  }
  return body.endsWith("\n") ? body : body + "\n";
}

export interface ApplyResult {
  record: ProposedEditRecord;
  verify?: VerifyHookResult;
}

/**
 * Stores proposed edits, serves them to VS Code's native `vscode.diff` via a
 * `urdt-proposed:` TextDocumentContentProvider, and applies them through the guards.
 */
export class ProposedEditsManager implements vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly records = new Map<string, ProposedEditRecord>();
  private readonly changeEmitter = new vscode.EventEmitter<vscode.Uri>();
  public readonly onDidChange = this.changeEmitter.event;
  private readonly registration: vscode.Disposable;

  constructor(private readonly extensionPath: string) {
    this.registration = vscode.workspace.registerTextDocumentContentProvider(PROPOSED_SCHEME, this);
  }

  public dispose(): void {
    this.registration.dispose();
    this.changeEmitter.dispose();
  }

  public provideTextDocumentContent(uri: vscode.Uri): string {
    const id = new URLSearchParams(uri.query).get("id") || "";
    if (id === "empty") {
      return "";
    }
    return this.records.get(id)?.content ?? "";
  }

  public restore(records: ProposedEditRecord[]): void {
    for (const r of records) {
      this.records.set(r.id, r);
    }
  }

  public clear(): void {
    this.records.clear();
  }

  public get(id: string): ProposedEditRecord | undefined {
    return this.records.get(id);
  }

  public propose(rawPath: string, rawContent: string, engineer: string): ProposedEditRecord {
    const relPath = normalizeRelPath(rawPath);
    const verdict = evaluateWriteGuard(relPath, engineer);
    const wsRoot = getPrimaryWorkspaceRoot();
    const isNewFile = !(wsRoot && verdict.allowed && fs.existsSync(path.resolve(wsRoot, relPath)));
    const record: ProposedEditRecord = {
      id: crypto.randomBytes(6).toString("hex"),
      relPath,
      content: stripWrappingFence(rawContent),
      engineer,
      status: verdict.allowed ? "pending" : "blocked",
      isNewFile,
      reason: verdict.reason,
    };
    this.records.set(record.id, record);
    return record;
  }

  public async previewDiff(id: string): Promise<void> {
    const rec = this.records.get(id);
    const wsRoot = getPrimaryWorkspaceRoot();
    if (!rec || !wsRoot) {
      vscode.window.showWarningMessage("URDT-PD: This proposal is no longer available.");
      return;
    }
    const proposedUri = vscode.Uri.from({
      scheme: PROPOSED_SCHEME,
      path: "/" + rec.relPath,
      query: `id=${rec.id}`,
    });
    const abs = path.resolve(wsRoot, rec.relPath);
    const leftUri = fs.existsSync(abs)
      ? vscode.Uri.file(abs)
      : vscode.Uri.from({ scheme: PROPOSED_SCHEME, path: "/" + rec.relPath, query: "id=empty" });
    this.changeEmitter.fire(proposedUri);
    await vscode.commands.executeCommand(
      "vscode.diff",
      leftUri,
      proposedUri,
      `${rec.relPath} ↔ Proposed by ${rec.engineer} (URDT-PD)`,
      { preview: true }
    );
  }

  public async apply(id: string): Promise<ApplyResult | undefined> {
    const rec = this.records.get(id);
    if (!rec) {
      return undefined;
    }
    // Re-evaluate guards at apply-time (Gate / ECO state may have changed since proposal).
    const verdict = evaluateWriteGuard(rec.relPath, rec.engineer);
    if (!verdict.allowed) {
      rec.status = "blocked";
      rec.reason = verdict.reason;
      return { record: rec };
    }
    const wsRoot = getPrimaryWorkspaceRoot() as string;
    const abs = path.resolve(wsRoot, rec.relPath);
    try {
      const uri = vscode.Uri.file(abs);
      await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(abs)));
      await vscode.workspace.fs.writeFile(uri, Buffer.from(rec.content, "utf-8"));
    } catch (err) {
      rec.status = "failed";
      rec.reason = err instanceof Error ? err.message : String(err);
      return { record: rec };
    }
    rec.status = "applied";
    const verify = await runAutoVerifyHook(this.extensionPath, [abs]);
    if (verify.ran && verify.exitCode === 2) {
      rec.verifyNote = "Auto-verifier blocked (exit 2) — see MANDY's alert.";
    } else if (verify.ran && verify.exitCode === 0) {
      rec.verifyNote = "Auto-verifier passed.";
    } else if (verify.ran) {
      rec.verifyNote = `Auto-verifier exited with code ${verify.exitCode}.`;
    }
    return { record: rec, verify };
  }
}
