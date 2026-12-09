import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import {
  DOMAIN_PACKS,
  ENGINEERS,
  EngineerProfile,
  IntakeUpdatePayload,
} from "./types";
import {
  getPrimaryWorkspaceRoot,
  initializeWorkspace,
  readWorkspaceSnapshot,
  writeProjectStatePatch,
} from "./workspaceReader";

function createNonce(): string {
  return crypto.randomBytes(18).toString("base64");
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function launchEngineerChat(
  engineer: EngineerProfile,
  customContext?: string
): Promise<void> {
  const root = getPrimaryWorkspaceRoot();
  if (root) {
    writeProjectStatePatch(root, { active_engineer: engineer.name });
  }

  const prompt = customContext
    ? `Activate ${engineer.name} (${engineer.skillSlug}) for this project. ${customContext}`
    : `Activate ${engineer.name} (${engineer.skillSlug}) for this project.`;

  try {
    await vscode.commands.executeCommand("workbench.action.chat.open", {
      query: prompt,
      isPartialQuery: false,
    });
    return;
  } catch {
    // Fallback if workbench.action.chat.open is unavailable or takes no object args
  }

  try {
    await vscode.env.clipboard.writeText(prompt);
    vscode.window.showInformationMessage(
      `Copied handoff prompt for ${engineer.icon} ${engineer.name} to clipboard: "${prompt}"`
    );
  } catch {
    vscode.window.showInformationMessage(
      `Ready for ${engineer.icon} ${engineer.name}: ${prompt}`
    );
  }
}

export class UrdtCockpitProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = "urdt-pd.cockpitView";
  private view?: vscode.WebviewView;

  constructor(private readonly context: vscode.ExtensionContext) {}

  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    _resolveContext: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, "media")],
    };

    webviewView.webview.onDidReceiveMessage(async (msg) => {
      await this.handleWebviewMessage(msg);
    });

    this.refresh();
  }

  public refresh(): void {
    if (!this.view) {
      return;
    }
    this.view.webview.html = this.renderHtml(this.view.webview);
  }

  private async handleWebviewMessage(msg: Record<string, unknown>): Promise<void> {
    const type = String(msg.type || "");
    const root = getPrimaryWorkspaceRoot();

    switch (type) {
      case "refresh": {
        this.refresh();
        break;
      }
      case "initWorkspace": {
        const intake = this.parseIntakePayload(msg);
        const ok = await initializeWorkspace(this.context.extensionUri, root || undefined, intake);
        if (ok) {
          this.refresh();
        }
        break;
      }
      case "selectEngineer": {
        const name = String(msg.engineer || "ROBIN");
        const eng = ENGINEERS.find((e) => e.name === name) || ENGINEERS[0];
        await launchEngineerChat(eng);
        this.refresh();
        break;
      }
      case "saveIntakeAndAskRobin": {
        const intake = this.parseIntakePayload(msg);
        if (!root) {
          const ok = await initializeWorkspace(this.context.extensionUri, undefined, intake);
          if (ok) {
            this.refresh();
          }
          return;
        }
        writeProjectStatePatch(root, { active_engineer: "ROBIN", intake });
        this.refresh();
        const robin = ENGINEERS[0];
        const summaryParts: string[] = [`Project: "${intake.project_name}"`];
        if (intake.domain_pack && intake.domain_pack !== "none") {
          summaryParts.push(`Domain Pack: ${intake.domain_pack}`);
        }
        if (intake.cost_cap_usd !== null) {
          summaryParts.push(`Budget Cap: $${intake.cost_cap_usd}`);
        }
        if (intake.mass_max_kg !== null) {
          summaryParts.push(`Mass Cap: ${intake.mass_max_kg} kg`);
        }
        await launchEngineerChat(
          robin,
          `Updated Quick Intake (${summaryParts.join(", ")}). Review project_state.json and guide Phase 1.`
        );
        break;
      }
      case "runEvals": {
        await vscode.commands.executeCommand("urdt-pd.runEvals");
        break;
      }
      case "openFile": {
        const target = String(msg.target || "");
        await this.openWorkspaceDocument(target);
        break;
      }
      default:
        break;
    }
  }

  private parseIntakePayload(msg: Record<string, unknown>): IntakeUpdatePayload {
    const project_name = String(msg.projectName || "my-urdt-product").trim() || "my-urdt-product";
    const domain_pack = String(msg.domainPack || "none").trim() || "none";
    const rawBudget = String(msg.costCapUsd ?? "").trim();
    const rawMass = String(msg.massMaxKg ?? "").trim();
    const parsedBudget = rawBudget ? Number(rawBudget) : NaN;
    const parsedMass = rawMass ? Number(rawMass) : NaN;
    return {
      project_name,
      domain_pack,
      cost_cap_usd: Number.isFinite(parsedBudget) && parsedBudget > 0 ? parsedBudget : null,
      mass_max_kg: Number.isFinite(parsedMass) && parsedMass > 0 ? parsedMass : null,
    };
  }

  private async openWorkspaceDocument(kind: string): Promise<void> {
    const snap = readWorkspaceSnapshot();
    let filePath: string | null = null;
    if (kind === "comms") {
      filePath = snap.commsLogPath;
    } else if (kind === "decisions") {
      filePath = snap.decisionLogPath;
    } else if (kind === "state") {
      filePath = snap.stateFilePath;
    } else if (kind === "flowchart") {
      filePath = snap.flowchartPath;
      if (!filePath) {
        const bundledFlow = path.join(
          this.context.extensionPath,
          "bundled",
          "docs",
          "inter_dept_vv_communication_flowchart.html"
        );
        const repoFlow = path.resolve(
          this.context.extensionPath,
          "..",
          "docs",
          "inter_dept_vv_communication_flowchart.html"
        );
        filePath = fs.existsSync(bundledFlow)
          ? bundledFlow
          : fs.existsSync(repoFlow)
            ? repoFlow
            : null;
      }
    }

    if (!filePath || !fs.existsSync(filePath)) {
      vscode.window.showWarningMessage(
        "File not created in this workspace yet. Initialize the URDT-PD workspace first."
      );
      return;
    }

    if (filePath.endsWith(".html")) {
      await vscode.env.openExternal(vscode.Uri.file(filePath));
      return;
    }
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
    await vscode.window.showTextDocument(doc, { preview: false });
  }

  private renderHtml(webview: vscode.Webview): string {
    const nonce = createNonce();
    const snap = readWorkspaceSnapshot();
    const st = snap.state;

    const phases = ["P1", "P2", "P3", "P4", "P5", "P6"];
    const activePhaseNorm = st.active_phase.startsWith("P3") ? "P3" : st.active_phase.toUpperCase();
    const passedSet = new Set(
      st.gates_passed.map((g) => g.toUpperCase().replace("GATE", "P").replace("G", "P"))
    );

    const stepperHtml = phases
      .map((ph) => {
        const isPassed = passedSet.has(ph);
        const isActive = ph === activePhaseNorm;
        const cls = isPassed ? "pill passed" : isActive ? "pill active" : "pill";
        const mark = isPassed ? "✓ " : "";
        return `<span class="${cls}" title="Stage ${ph}">${mark}${ph}</span>`;
      })
      .join("");

    // Budget & Mass progress bars
    const costAlloc = st.budgets.cost_allocated_usd ?? 0;
    const costCap = st.budgets.cost_cap_usd;
    const costPct =
      costCap && costCap > 0 ? Math.min(100, Math.round((costAlloc / costCap) * 100)) : 0;
    const costLabel =
      costCap && costCap > 0 ? `$${costAlloc.toFixed(0)} / $${costCap.toFixed(0)}` : "Unset";

    const massAlloc = st.budgets.mass_allocated_kg ?? 0;
    const massCap = st.budgets.mass_max_kg;
    const massPct =
      massCap && massCap > 0 ? Math.min(100, Math.round((massAlloc / massCap) * 100)) : 0;
    const massLabel =
      massCap && massCap > 0 ? `${massAlloc.toFixed(2)} / ${massCap.toFixed(2)} kg` : "Unset";

    const domainOptionsHtml = DOMAIN_PACKS.map((dp) => {
      const selected = dp.id === st.domain_pack ? "selected" : "";
      return `<option value="${escapeHtml(dp.id)}" ${selected}>${escapeHtml(dp.label)}</option>`;
    }).join("");

    const engineerCardsHtml = ENGINEERS.map((eng) => {
      const isSelected = st.active_engineer.toUpperCase() === eng.name.toUpperCase();
      return `
        <button
          type="button"
          class="eng-card ${isSelected ? "selected" : ""}"
          data-action="selectEngineer"
          data-engineer="${escapeHtml(eng.name)}"
          title="${escapeHtml(eng.role)} — ${escapeHtml(eng.tagline)}"
        >
          <div class="eng-top">
            <span class="eng-icon">${eng.icon}</span>
            <span class="eng-phase">${escapeHtml(eng.phase)}</span>
          </div>
          <div class="eng-name">${escapeHtml(eng.name)}</div>
          <div class="eng-role">${escapeHtml(eng.shortRole)} · Dept ${eng.deptNumber}</div>
        </button>
      `;
    }).join("");

    const ticketsHtml =
      snap.openTickets.length === 0
        ? `<div class="empty-row">Zero open gate blockers in <code>comms_log.md</code>.</div>`
        : snap.openTickets
            .map((t) => {
              const danger = t.iter >= 3 || t.status === "ESCALATED";
              return `
                <button type="button" class="list-item" data-action="openFile" data-target="comms">
                  <div class="list-head">
                    <span class="mono-id">${escapeHtml(t.id)}</span>
                    <span class="badge ${danger ? "badge-danger" : "badge-warn"}">
                      ${escapeHtml(t.type)} · Iter ${t.iter}/3
                    </span>
                  </div>
                  <div class="list-sub">${escapeHtml(t.from)} → ${escapeHtml(t.to)}: ${escapeHtml(t.summary)}</div>
                </button>
              `;
            })
            .join("");

    const decisionsHtml =
      snap.recentDecisions.length === 0
        ? `<div class="empty-row">No ADR records logged yet.</div>`
        : snap.recentDecisions
            .map(
              (d) => `
              <button type="button" class="list-item" data-action="openFile" data-target="decisions">
                <div class="list-head">
                  <span class="mono-id">${escapeHtml(d.adr_id)}</span>
                  <span class="badge badge-neutral">${escapeHtml(d.dept)}</span>
                </div>
                <div class="list-sub">${escapeHtml(d.decision)}</div>
              </button>
            `
            )
            .join("");

    const domainBadge =
      st.domain_pack && st.domain_pack !== "none"
        ? st.domain_pack.replace(/^pack-/, "")
        : "general";

    const onboardingHtml = !snap.initialized
      ? `
      <section class="card onboarding-card">
        <div class="card-title">Welcome to URDT-PD v2.2</div>
        <p class="muted">
          United Research Design Team · Product Development. Initialize this folder with our 8 veteran engineering skills, 4 domain packs, and 15 deterministic MCP solvers.
        </p>
        <div class="form-grid">
          <label class="field-label" for="initProjectName">Project Name</label>
          <input id="initProjectName" class="input" type="text" value="my-hardware-product" placeholder="e.g. quadruped-sub30cm" />

          <label class="field-label" for="initDomainPack">Domain Pack</label>
          <select id="initDomainPack" class="input">${domainOptionsHtml}</select>

          <div class="two-col">
            <div>
              <label class="field-label" for="initBudget">Budget Cap ($)</label>
              <input id="initBudget" class="input" type="number" min="0" step="10" placeholder="1200" />
            </div>
            <div>
              <label class="field-label" for="initMass">Mass Cap (kg)</label>
              <input id="initMass" class="input" type="number" min="0" step="0.1" placeholder="2.8" />
            </div>
          </div>
        </div>
        <button type="button" class="btn-primary full-width" data-action="initWorkspace">
          Initialize URDT-PD Workspace
        </button>
      </section>
    `
      : "";

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta
    http-equiv="Content-Security-Policy"
    content="default-src 'none'; img-src ${webview.cspSource} data:; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';"
  />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>URDT-PD Engineering Cockpit</title>
  <style nonce="${nonce}">
    :root {
      --bg: var(--vscode-sideBar-background);
      --fg: var(--vscode-foreground);
      --muted: var(--vscode-descriptionForeground);
      --border: var(--vscode-panel-border, rgba(128, 128, 128, 0.25));
      --card-bg: var(--vscode-editorWidget-background, rgba(128, 128, 128, 0.08));
      --hover-bg: var(--vscode-list-hoverBackground, rgba(128, 128, 128, 0.14));
      --btn-bg: var(--vscode-button-background);
      --btn-fg: var(--vscode-button-foreground);
      --btn-hover: var(--vscode-button-hoverBackground);
      --btn-sec-bg: var(--vscode-button-secondaryBackground, rgba(128, 128, 128, 0.2));
      --btn-sec-fg: var(--vscode-button-secondaryForeground, var(--vscode-foreground));
      --input-bg: var(--vscode-input-background);
      --input-fg: var(--vscode-input-foreground);
      --input-border: var(--vscode-input-border, rgba(128, 128, 128, 0.35));
      --accent: var(--vscode-focusBorder, #3794ff);
      --ok: var(--vscode-testing-iconPassed, #3fb950);
      --warn: var(--vscode-editorWarning-foreground, #d29922);
      --danger: var(--vscode-errorForeground, #f85149);
    }

    * { box-sizing: border-box; }

    body {
      margin: 0;
      padding: 10px;
      background: var(--bg);
      color: var(--fg);
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size, 13px);
      line-height: 1.4;
    }

    .header-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding-bottom: 8px;
      margin-bottom: 10px;
      border-bottom: 1px solid var(--border);
    }

    .proj-title-wrap {
      min-width: 0;
      flex: 1;
    }

    .proj-title {
      font-weight: 600;
      font-size: 13px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .sub-row {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-top: 2px;
    }

    .badge {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.02em;
      border: 1px solid var(--border);
    }

    .badge-pack {
      background: rgba(55, 148, 255, 0.14);
      color: var(--fg);
    }

    .badge-neutral {
      background: rgba(128, 128, 128, 0.14);
      color: var(--muted);
    }

    .badge-warn {
      background: rgba(210, 153, 34, 0.16);
      color: var(--warn);
      border-color: rgba(210, 153, 34, 0.4);
    }

    .badge-danger {
      background: rgba(248, 81, 73, 0.18);
      color: var(--danger);
      border-color: rgba(248, 81, 73, 0.45);
    }

    .icon-btn {
      background: transparent;
      color: var(--fg);
      border: 1px solid var(--border);
      border-radius: 5px;
      padding: 3px 7px;
      cursor: pointer;
      font-size: 12px;
    }

    .icon-btn:hover { background: var(--hover-bg); }

    .card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 9px;
      margin-bottom: 10px;
    }

    .onboarding-card {
      border-color: var(--accent);
    }

    .card-title {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--muted);
      margin-bottom: 7px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    .muted {
      color: var(--muted);
      font-size: 12px;
      margin: 0 0 8px 0;
    }

    .stepper {
      display: grid;
      grid-template-columns: repeat(6, 1fr);
      gap: 4px;
      margin-bottom: 8px;
    }

    .pill {
      text-align: center;
      padding: 3px 2px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 600;
      border: 1px solid var(--border);
      color: var(--muted);
    }

    .pill.passed {
      color: var(--ok);
      border-color: rgba(63, 185, 80, 0.5);
      background: rgba(63, 185, 80, 0.12);
    }

    .pill.active {
      color: var(--btn-fg);
      background: var(--btn-bg);
      border-color: var(--btn-bg);
    }

    .meter-row {
      margin-top: 6px;
    }

    .meter-head {
      display: flex;
      justify-content: space-between;
      font-size: 11px;
      color: var(--muted);
      margin-bottom: 2px;
    }

    .meter-track {
      height: 5px;
      border-radius: 999px;
      background: rgba(128, 128, 128, 0.22);
      overflow: hidden;
    }

    .meter-fill {
      height: 100%;
      background: var(--btn-bg);
      border-radius: 999px;
    }

    .eng-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 6px;
    }

    .eng-card {
      text-align: left;
      background: var(--bg);
      color: var(--fg);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 7px 8px;
      cursor: pointer;
      transition: border-color 0.12s ease, background 0.12s ease;
    }

    .eng-card:hover {
      background: var(--hover-bg);
      border-color: var(--accent);
    }

    .eng-card.selected {
      border-color: var(--accent);
      box-shadow: inset 0 0 0 1px var(--accent);
    }

    .eng-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 3px;
    }

    .eng-icon { font-size: 14px; }

    .eng-phase {
      font-size: 10px;
      color: var(--muted);
      font-weight: 600;
    }

    .eng-name {
      font-weight: 700;
      font-size: 12px;
    }

    .eng-role {
      font-size: 11px;
      color: var(--muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    details.intake-details summary {
      cursor: pointer;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--muted);
      list-style: none;
      user-select: none;
    }

    details.intake-details[open] summary {
      margin-bottom: 8px;
    }

    .form-grid {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-bottom: 8px;
    }

    .two-col {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
    }

    .field-label {
      display: block;
      font-size: 11px;
      color: var(--muted);
      margin-bottom: 2px;
    }

    .input {
      width: 100%;
      padding: 4px 6px;
      background: var(--input-bg);
      color: var(--input-fg);
      border: 1px solid var(--input-border);
      border-radius: 4px;
      font-family: inherit;
      font-size: 12px;
    }

    .btn-primary, .btn-secondary {
      border: none;
      border-radius: 5px;
      padding: 6px 10px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      text-align: center;
    }

    .btn-primary {
      background: var(--btn-bg);
      color: var(--btn-fg);
    }

    .btn-primary:hover { background: var(--btn-hover); }

    .btn-secondary {
      background: var(--btn-sec-bg);
      color: var(--btn-sec-fg);
      border: 1px solid var(--border);
    }

    .btn-secondary:hover { background: var(--hover-bg); }

    .full-width { width: 100%; }

    .list-item {
      display: block;
      width: 100%;
      text-align: left;
      background: var(--bg);
      color: var(--fg);
      border: 1px solid var(--border);
      border-radius: 5px;
      padding: 6px 7px;
      margin-bottom: 5px;
      cursor: pointer;
    }

    .list-item:last-child { margin-bottom: 0; }
    .list-item:hover { background: var(--hover-bg); border-color: var(--accent); }

    .list-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 2px;
    }

    .mono-id {
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 11px;
      font-weight: 700;
    }

    .list-sub {
      font-size: 11px;
      color: var(--muted);
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }

    .empty-row {
      font-size: 11px;
      color: var(--muted);
      padding: 2px 0;
    }

    .footer-actions {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
      margin-top: 4px;
    }
  </style>
</head>
<body>
  <header class="header-bar">
    <div class="proj-title-wrap">
      <div class="proj-title" title="${escapeHtml(st.project_name)}">${escapeHtml(st.project_name)}</div>
      <div class="sub-row">
        <span class="badge badge-pack">${escapeHtml(domainBadge)}</span>
        <span class="badge badge-neutral">15 MCP Tools</span>
      </div>
    </div>
    <button type="button" class="icon-btn" data-action="refresh" title="Refresh Cockpit">↻</button>
  </header>

  ${onboardingHtml}

  <section class="card">
    <div class="card-title">
      <span>Stage Gates (P1 → P6)</span>
      <span>Active: ${escapeHtml(st.active_phase)}</span>
    </div>
    <div class="stepper">${stepperHtml}</div>
    <div class="meter-row">
      <div class="meter-head"><span>BOM Budget</span><span>${escapeHtml(costLabel)}</span></div>
      <div class="meter-track"><div class="meter-fill" style="width: ${costPct}%;"></div></div>
    </div>
    <div class="meter-row">
      <div class="meter-head"><span>Mass Envelope</span><span>${escapeHtml(massLabel)}</span></div>
      <div class="meter-track"><div class="meter-fill" style="width: ${massPct}%;"></div></div>
    </div>
  </section>

  <section class="card">
    <div class="card-title">
      <span>8-Engineer Team</span>
      <span>Lead: ${escapeHtml(st.active_engineer)}</span>
    </div>
    <div class="eng-grid">${engineerCardsHtml}</div>
  </section>

  <section class="card">
    <details class="intake-details">
      <summary>▸ Quick Intake & Constraints</summary>
      <div class="form-grid">
        <div>
          <label class="field-label" for="qProjectName">Project Name</label>
          <input id="qProjectName" class="input" type="text" value="${escapeHtml(st.project_name)}" />
        </div>
        <div>
          <label class="field-label" for="qDomainPack">Domain Pack</label>
          <select id="qDomainPack" class="input">${domainOptionsHtml}</select>
        </div>
        <div class="two-col">
          <div>
            <label class="field-label" for="qBudget">Budget Cap ($)</label>
            <input id="qBudget" class="input" type="number" min="0" step="10" value="${st.budgets.cost_cap_usd ?? ""}" placeholder="1200" />
          </div>
          <div>
            <label class="field-label" for="qMass">Mass Cap (kg)</label>
            <input id="qMass" class="input" type="number" min="0" step="0.1" value="${st.budgets.mass_max_kg ?? ""}" placeholder="2.8" />
          </div>
        </div>
      </div>
      <button type="button" class="btn-primary full-width" data-action="saveIntakeAndAskRobin">
        Save &amp; Ask 🧭 ROBIN
      </button>
    </details>
  </section>

  <section class="card">
    <div class="card-title">
      <span>Open V&amp;V Tickets</span>
      <span>${snap.openTickets.length}</span>
    </div>
    ${ticketsHtml}
  </section>

  <section class="card">
    <div class="card-title">
      <span>Recent Decisions (ADRs)</span>
      <span>${snap.recentDecisions.length}</span>
    </div>
    ${decisionsHtml}
  </section>

  <footer class="footer-actions">
    <button type="button" class="btn-secondary" data-action="runEvals">Run Golden Evals</button>
    <button type="button" class="btn-secondary" data-action="openFile" data-target="flowchart">Comms Flowchart</button>
  </footer>

  <script nonce="${nonce}">
    (function () {
      const vscode = acquireVsCodeApi();

      function val(id) {
        const el = document.getElementById(id);
        return el ? el.value : "";
      }

      document.addEventListener("click", function (ev) {
        const btn = ev.target && ev.target.closest ? ev.target.closest("[data-action]") : null;
        if (!btn) {
          return;
        }
        const action = btn.getAttribute("data-action");
        if (action === "refresh") {
          vscode.postMessage({ type: "refresh" });
        } else if (action === "initWorkspace") {
          vscode.postMessage({
            type: "initWorkspace",
            projectName: val("initProjectName"),
            domainPack: val("initDomainPack"),
            costCapUsd: val("initBudget"),
            massMaxKg: val("initMass"),
          });
        } else if (action === "selectEngineer") {
          vscode.postMessage({
            type: "selectEngineer",
            engineer: btn.getAttribute("data-engineer"),
          });
        } else if (action === "saveIntakeAndAskRobin") {
          vscode.postMessage({
            type: "saveIntakeAndAskRobin",
            projectName: val("qProjectName"),
            domainPack: val("qDomainPack"),
            costCapUsd: val("qBudget"),
            massMaxKg: val("qMass"),
          });
        } else if (action === "runEvals") {
          vscode.postMessage({ type: "runEvals" });
        } else if (action === "openFile") {
          vscode.postMessage({
            type: "openFile",
            target: btn.getAttribute("data-target"),
          });
        }
      });
    })();
  </script>
</body>
</html>`;
  }
}
