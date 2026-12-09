import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import {
  CommsTicket,
  DecisionRecord,
  IntakeUpdatePayload,
  ProjectState,
  WorkspaceSnapshot,
} from "./types";

export function createDefaultState(): ProjectState {
  return {
    schema_version: "2.2.0",
    project_name: "uninitialized-urdt-project",
    domain_pack: "none",
    welcomed: false,
    active_engineer: "ROBIN",
    active_phase: "P1",
    user_experience_mode: "adaptive",
    gates_passed: [],
    budgets: {
      mass_max_kg: null,
      mass_allocated_kg: null,
      cost_cap_usd: null,
      cost_allocated_usd: null,
      power_avg_w: null,
      power_peak_w: null,
      runtime_target_min: null,
    },
    owned_assets: [],
    locked_reqs: [],
    last_updated: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
  };
}

export function getPrimaryWorkspaceRoot(): string | null {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) {
    return null;
  }
  return folders[0].uri.fsPath;
}

function parseMarkdownTable(filePath: string): string[][] {
  if (!fs.existsSync(filePath)) {
    return [];
  }
  const content = fs.readFileSync(filePath, "utf-8");
  const rows: string[][] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("|")) {
      continue;
    }
    const cols = line
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((c) => c.trim().replace(/^`+|`+$/g, ""));
    if (cols.length === 0) {
      continue;
    }
    const firstUpper = cols[0].toUpperCase();
    if (
      firstUpper === "ID" ||
      firstUpper === "ADR ID" ||
      cols[0].startsWith(":---") ||
      cols[0].startsWith("---")
    ) {
      continue;
    }
    rows.push(cols);
  }
  return rows;
}

export function readWorkspaceSnapshot(): WorkspaceSnapshot {
  const root = getPrimaryWorkspaceRoot();
  const fallbackState = createDefaultState();

  if (!root) {
    return {
      hasWorkspaceFolder: false,
      workspaceRoot: null,
      initialized: false,
      state: fallbackState,
      openTickets: [],
      recentDecisions: [],
      stateFilePath: null,
      commsLogPath: null,
      decisionLogPath: null,
      flowchartPath: null,
    };
  }

  const urdtStatePath = path.join(root, ".urdt", "project_state.json");
  const altStatePath = path.join(root, "project_state.json");
  const activeStatePath = fs.existsSync(urdtStatePath)
    ? urdtStatePath
    : fs.existsSync(altStatePath)
      ? altStatePath
      : urdtStatePath;

  const hasSkillsOrClaude =
    fs.existsSync(path.join(root, "CLAUDE.md")) ||
    fs.existsSync(path.join(root, "skills", "urdt-orchestrator", "SKILL.md"));
  const initialized = fs.existsSync(urdtStatePath) || fs.existsSync(altStatePath) || hasSkillsOrClaude;

  let state: ProjectState = createDefaultState();
  if (fs.existsSync(activeStatePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(activeStatePath, "utf-8"));
      state = {
        ...fallbackState,
        ...parsed,
        budgets: {
          ...fallbackState.budgets,
          ...(parsed.budgets || {}),
        },
        gates_passed: Array.isArray(parsed.gates_passed) ? parsed.gates_passed : [],
        owned_assets: Array.isArray(parsed.owned_assets) ? parsed.owned_assets : [],
        locked_reqs: Array.isArray(parsed.locked_reqs) ? parsed.locked_reqs : [],
      };
    } catch {
      // Keep safe default state if JSON is temporarily mid-edit
    }
  }

  const commsLogPath = path.join(root, "docs", "comms_log.md");
  const openTickets: CommsTicket[] = [];
  for (const cols of parseMarkdownTable(commsLogPath)) {
    if (cols.length >= 9) {
      const status = cols[7].toUpperCase();
      if (status === "OPEN" || status === "ESCALATED") {
        const iterNum = parseInt(cols[6].replace(/[^0-9]/g, ""), 10);
        openTickets.push({
          id: cols[0],
          type: cols[1].toUpperCase(),
          phase: cols[2].toUpperCase(),
          from: cols[3],
          to: cols[4],
          cc: cols[5],
          iter: Number.isFinite(iterNum) ? iterNum : 1,
          status,
          summary: cols[8],
        });
      }
    }
  }

  const primaryDecisionPath = path.join(root, "docs", "decision_log.md");
  const altDecisionPath = path.join(root, "decision_log.md");
  const decisionLogPath = fs.existsSync(primaryDecisionPath)
    ? primaryDecisionPath
    : fs.existsSync(altDecisionPath)
      ? altDecisionPath
      : primaryDecisionPath;

  const allDecisions: DecisionRecord[] = [];
  for (const cols of parseMarkdownTable(decisionLogPath)) {
    if (cols.length >= 7) {
      allDecisions.push({
        adr_id: cols[0],
        date: cols[1],
        dept: cols[2],
        decision: cols[3],
        rejected_alternatives: cols[4],
        reason: cols[5],
        status: cols[6],
      });
    }
  }
  const recentDecisions = allDecisions.slice(-5).reverse();

  const flowchartCandidate = path.join(root, "docs", "inter_dept_vv_communication_flowchart.html");
  const flowchartPath = fs.existsSync(flowchartCandidate)
    ? flowchartCandidate
    : fs.existsSync(commsLogPath)
      ? commsLogPath
      : null;

  return {
    hasWorkspaceFolder: true,
    workspaceRoot: root,
    initialized,
    state,
    openTickets,
    recentDecisions,
    stateFilePath: fs.existsSync(activeStatePath) ? activeStatePath : null,
    commsLogPath: fs.existsSync(commsLogPath) ? commsLogPath : null,
    decisionLogPath: fs.existsSync(decisionLogPath) ? decisionLogPath : null,
    flowchartPath,
  };
}

export function writeProjectStatePatch(
  root: string,
  patch: Partial<ProjectState> & { intake?: IntakeUpdatePayload }
): ProjectState {
  const statePath = path.join(root, ".urdt", "project_state.json");
  fs.mkdirSync(path.dirname(statePath), { recursive: true });

  const current = readWorkspaceSnapshot().state;
  const updated: ProjectState = {
    ...current,
    schema_version: "2.2.0",
  };

  if (patch.active_engineer !== undefined) {
    updated.active_engineer = patch.active_engineer;
  }
  if (patch.active_phase !== undefined) {
    updated.active_phase = patch.active_phase;
  }
  if (patch.welcomed !== undefined) {
    updated.welcomed = patch.welcomed;
  }
  if (patch.intake) {
    if (patch.intake.project_name.trim()) {
      updated.project_name = patch.intake.project_name.trim();
    }
    updated.domain_pack = patch.intake.domain_pack || "none";
    updated.budgets = {
      ...updated.budgets,
      cost_cap_usd: patch.intake.cost_cap_usd,
      mass_max_kg: patch.intake.mass_max_kg,
    };
  }

  updated.last_updated = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  fs.writeFileSync(statePath, JSON.stringify(updated, null, 2) + "\n", "utf-8");
  return updated;
}

function resolveBundledSourceRoot(extensionPath: string): string {
  const bundledDir = path.join(extensionPath, "bundled");
  if (fs.existsSync(path.join(bundledDir, "CLAUDE.md"))) {
    return bundledDir;
  }
  // Development fallback when running directly inside repo checkout (`vscode-extension/..`)
  return path.resolve(extensionPath, "..");
}

function copyTreeNonDestructive(
  srcPath: string,
  destPath: string,
  overwrite: boolean
): { copied: number; skipped: number } {
  if (!fs.existsSync(srcPath)) {
    return { copied: 0, skipped: 0 };
  }
  const stat = fs.statSync(srcPath);
  if (stat.isDirectory()) {
    fs.mkdirSync(destPath, { recursive: true });
    let copied = 0;
    let skipped = 0;
    for (const entry of fs.readdirSync(srcPath)) {
      if (entry === "__pycache__" || entry.endsWith(".pyc") || entry === ".DS_Store") {
        continue;
      }
      const sub = copyTreeNonDestructive(
        path.join(srcPath, entry),
        path.join(destPath, entry),
        overwrite
      );
      copied += sub.copied;
      skipped += sub.skipped;
    }
    return { copied, skipped };
  }

  if (fs.existsSync(destPath) && !overwrite) {
    return { copied: 0, skipped: 1 };
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.copyFileSync(srcPath, destPath);
  return { copied: 1, skipped: 0 };
}

export async function initializeWorkspace(
  extensionUri: vscode.Uri,
  targetRoot?: string,
  intake?: IntakeUpdatePayload
): Promise<boolean> {
  let root = targetRoot || getPrimaryWorkspaceRoot();
  if (!root) {
    const picked = await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      openLabel: "Select Folder for URDT-PD Workspace",
    });
    if (!picked || picked.length === 0) {
      return false;
    }
    root = picked[0].fsPath;
  }

  const srcRoot = resolveBundledSourceRoot(extensionUri.fsPath);
  const existingClaude = fs.existsSync(path.join(root, "CLAUDE.md"));
  let overwrite = false;

  if (existingClaude) {
    const choice = await vscode.window.showQuickPick(
      [
        {
          label: "Keep Existing Files (Safe Merge)",
          description: "Only add missing URDT-PD skills, packs, verifiers, and state files",
          overwrite: false,
        },
        {
          label: "Overwrite Core URDT-PD Templates",
          description: "Refresh CLAUDE.md, skills/, packs/, and verifiers/ to v2.2",
          overwrite: true,
        },
      ],
      { placeHolder: "URDT-PD files already exist in this workspace. How should we proceed?" }
    );
    if (!choice) {
      return false;
    }
    overwrite = choice.overwrite;
  }

  const targets = [
    "CLAUDE.md",
    ".github/copilot-instructions.md",
    "skills",
    "packs",
    "verifiers",
    "datasheets/README.md",
    ".urdt/project_state.json",
    "docs/comms_log.md",
    "docs/decision_log.md",
    "docs/inter_dept_vv_communication_flowchart.html",
  ];

  let totalCopied = 0;
  for (const rel of targets) {
    const isUserLog =
      rel === ".urdt/project_state.json" ||
      rel === "docs/comms_log.md" ||
      rel === "docs/decision_log.md";
    const res = copyTreeNonDestructive(
      path.join(srcRoot, rel),
      path.join(root, rel),
      isUserLog ? false : overwrite
    );
    totalCopied += res.copied;
  }

  // Ensure `.urdt/project_state.json` exists even if bundled template wasn't present
  if (!fs.existsSync(path.join(root, ".urdt", "project_state.json"))) {
    writeProjectStatePatch(root, { intake });
  } else if (intake) {
    writeProjectStatePatch(root, { intake });
  }

  // Ensure `.vscode/mcp.json` is wired if missing
  const vscodeMcpPath = path.join(root, ".vscode", "mcp.json");
  if (!fs.existsSync(vscodeMcpPath)) {
    const serverPy = fs.existsSync(path.join(root, "mcp-server", "server.py"))
      ? "${workspaceFolder}/mcp-server/server.py"
      : path.join(srcRoot, "mcp-server", "server.py");
    const pyCmd = process.platform === "win32" ? "python" : "python3";
    fs.mkdirSync(path.dirname(vscodeMcpPath), { recursive: true });
    fs.writeFileSync(
      vscodeMcpPath,
      JSON.stringify(
        {
          servers: {
            "urdt-pd": {
              type: "stdio",
              command: pyCmd,
              args: [serverPy],
            },
          },
        },
        null,
        2
      ) + "\n",
      "utf-8"
    );
    totalCopied += 1;
  }

  vscode.window.showInformationMessage(
    `URDT-PD v2.2 Workspace Ready (${totalCopied} file(s) added in ${path.basename(root)}).`
  );
  return true;
}
