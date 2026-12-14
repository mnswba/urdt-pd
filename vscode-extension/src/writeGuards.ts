import * as fs from "fs";
import * as path from "path";
import { ProjectState } from "./types";
import { getPrimaryWorkspaceRoot, readWorkspaceSnapshot } from "./workspaceReader";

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
