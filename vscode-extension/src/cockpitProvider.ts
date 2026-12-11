import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { runAgentTurn, LlmMessage, detectModels, testConnection } from "./aiEngine";
import {
  activeEditorAttachment,
  formatAttachmentsForPrompt,
  pickFileAttachments,
  pickFolderAttachment,
} from "./attachments";
import { AuthManager, isProviderId } from "./authManager";
import { McpBridge } from "./mcpBridge";
import { isGate2Passed, ProposedEditsManager } from "./proposedEdits";
import {
  AttachmentItem,
  ChatTurn,
  DOMAIN_PACKS,
  ENGINEERS,
  EngineerProfile,
  IntakeUpdatePayload,
  PROVIDERS,
} from "./types";
import {
  getPrimaryWorkspaceRoot,
  initializeWorkspace,
  readWorkspaceSnapshot,
  writeProjectStatePatch,
} from "./workspaceReader";

export const ONBOARDING_DONE_KEY = "urdt-pd.onboardingDone";
const HISTORY_KEY = "urdt-pd.chatHistory.v040";

function createNonce(): string {
  return crypto.randomBytes(18).toString("base64");
}

function newId(): string {
  return crypto.randomBytes(6).toString("hex");
}

/**
 * v0.3.0 compatible handoff into VS Code's native Chat (kept for the `urdt-pd.openEngineerChat`
 * command and users who prefer Copilot Chat + MCP over the standalone Path A chat).
 */
export async function launchEngineerChat(engineer: EngineerProfile, customContext?: string): Promise<void> {
  const root = getPrimaryWorkspaceRoot();
  if (root) {
    writeProjectStatePatch(root, { active_engineer: engineer.name });
  }
  const prompt = customContext
    ? `Activate ${engineer.name} (${engineer.skillSlug}) for this project. ${customContext}`
    : `Activate ${engineer.name} (${engineer.skillSlug}) for this project.`;
  try {
    await vscode.commands.executeCommand("workbench.action.chat.open", { query: prompt, isPartialQuery: false });
    return;
  } catch {
    // Native chat unavailable → clipboard fallback
  }
  try {
    await vscode.env.clipboard.writeText(prompt);
    vscode.window.showInformationMessage(`Copied handoff prompt for ${engineer.icon} ${engineer.name} to clipboard.`);
  } catch {
    vscode.window.showInformationMessage(`Ready for ${engineer.icon} ${engineer.name}: ${prompt}`);
  }
}

export interface CockpitDeps {
  auth: AuthManager;
  mcp: McpBridge;
  edits: ProposedEditsManager;
}

/**
 * v0.5.0 single sidebar webview hosting 3 tabs (💬 Team Chat | 🧭 Cockpit | ⚙️ AI Model) plus the
 * 2-step first-open Welcome modal. UI lives in `media/cockpit.css` + `media/cockpit.js` (strict CSP).
 */
export class UrdtCockpitProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = "urdt-pd.cockpitView";
  private view?: vscode.WebviewView;
  private history: ChatTurn[];
  private attachments: AttachmentItem[] = [];
  private busy = false;
  private status = "";
  private cancel?: vscode.CancellationTokenSource;
  private pendingTab?: string;
  private pendingWelcome = false;

  constructor(private readonly context: vscode.ExtensionContext, private readonly deps: CockpitDeps) {
    this.history = context.workspaceState.get<ChatTurn[]>(HISTORY_KEY, []);
    this.deps.edits.restore(this.history.flatMap((t) => t.edits || []));
  }

  public resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const mediaRoot = vscode.Uri.joinPath(this.context.extensionUri, "media");
    view.webview.options = { enableScripts: true, localResourceRoots: [mediaRoot] };
    view.webview.html = this.renderShell(view.webview);
    view.webview.onDidReceiveMessage((msg) => void this.onMessage(msg as Record<string, unknown>));
    view.onDidDispose(() => {
      this.view = undefined;
    });
    view.onDidChangeVisibility(() => {
      if (view.visible) {
        void this.pushState();
      }
    });
  }

  // ---------- public API used by extension.ts commands ----------

  public refresh(): void {
    void this.pushState();
  }

  public async reveal(tab?: string, welcome = false): Promise<void> {
    this.pendingTab = tab;
    this.pendingWelcome = welcome;
    await vscode.commands.executeCommand("workbench.view.extension.urdt-pd-sidebar");
    await vscode.commands.executeCommand(`${UrdtCockpitProvider.viewType}.focus`);
    await this.pushState();
  }

  public resetChat(): void {
    this.cancel?.cancel();
    this.history = [];
    this.attachments = [];
    this.deps.edits.clear();
    this.status = "";
    this.persist();
    void this.pushState();
  }

  // ---------- state push ----------

  private persist(): void {
    void this.context.workspaceState.update(HISTORY_KEY, this.history.slice(-80));
  }

  public async pushState(): Promise<void> {
    if (!this.view) {
      return;
    }
    const snap = readWorkspaceSnapshot();
    const conn = this.deps.auth.getConnection();
    const statuses = await this.deps.auth.getStatuses();
    const onboardingDone = Boolean(this.context.globalState.get<boolean>(ONBOARDING_DONE_KEY));
    const state = {
      version: String(this.context.extension.packageJSON.version || "0.5.0"),
      snap,
      gate2Passed: isGate2Passed(snap.state),
      engineers: ENGINEERS,
      domainPacks: DOMAIN_PACKS,
      providers: PROVIDERS,
      connection: conn,
      statuses,
      firewall: vscode.workspace.getConfiguration("urdt-pd").get<boolean>("strictScopeFirewall", true),
      history: this.history,
      attachments: this.attachments.map((a) => ({ id: a.id, kind: a.kind, label: a.label, detail: a.detail })),
      busy: this.busy,
      status: this.status,
      onboardingDone,
      forceWelcome: this.pendingWelcome,
      focusTab: this.pendingTab || "",
    };
    this.pendingTab = undefined;
    this.pendingWelcome = false;
    void this.view.webview.postMessage({ type: "state", state });
  }

  private post(msg: Record<string, unknown>): void {
    void this.view?.webview.postMessage(msg);
  }

  // ---------- webview → extension router ----------

  private async onMessage(msg: Record<string, unknown>): Promise<void> {
    const type = String(msg.type || "");
    const root = getPrimaryWorkspaceRoot();
    try {
      switch (type) {
        case "ready":
          break;
        // --- onboarding & model connection ---
        case "finishOnboarding":
          await this.context.globalState.update(ONBOARDING_DONE_KEY, true);
          break;
        case "saveConnection": {
          const provider = isProviderId(msg.provider) ? msg.provider : "vscode-lm";
          await this.deps.auth.saveConnection(provider, String(msg.model || ""), String(msg.ollamaBaseUrl || ""));
          if (typeof msg.apiKey === "string" && msg.apiKey.trim()) {
            await this.deps.auth.saveApiKey(provider, msg.apiKey);
          }
          await this.pushState();
          if (msg.test) {
            // Sequential save → test (avoids racing the settings write).
            const res = await testConnection(this.deps.auth, this.deps.auth.getConnection());
            this.post({ type: "connectionTest", pending: false, ok: res.ok, message: res.message });
          }
          return;
        }
        case "clearKey":
          if (isProviderId(msg.provider)) {
            await this.deps.auth.saveApiKey(msg.provider, "");
          }
          break;
        case "detectModels": {
          const provider = isProviderId(msg.provider) ? msg.provider : "vscode-lm";
          const base = String(msg.ollamaBaseUrl || this.deps.auth.getConnection().ollamaBaseUrl);
          try {
            const typedKey = typeof msg.apiKey === "string" ? msg.apiKey.trim() : "";
            const key = typedKey || (await this.deps.auth.getApiKey(provider));
            const models = await detectModels(provider, base, key);
            this.post({ type: "models", provider, models, error: models.length ? "" : "No models found." });
          } catch (err) {
            this.post({ type: "models", provider, models: [], error: err instanceof Error ? err.message : String(err) });
          }
          return;
        }
        case "testConnection": {
          this.post({ type: "connectionTest", pending: true, ok: false, message: "Testing connection..." });
          const res = await testConnection(this.deps.auth, this.deps.auth.getConnection());
          this.post({ type: "connectionTest", pending: false, ok: res.ok, message: res.message });
          return;
        }
        case "openUrl":
          if (typeof msg.url === "string" && /^https:\/\//.test(msg.url)) {
            await vscode.env.openExternal(vscode.Uri.parse(msg.url));
          }
          return;
        // --- chat ---
        case "send":
          await this.handleSend(String(msg.text || ""));
          return;
        case "stop":
          this.cancel?.cancel();
          return;
        case "resetChat":
          this.resetChat();
          return;
        case "selectEngineer": {
          const eng = ENGINEERS.find((e) => e.name === msg.engineer);
          if (eng && root) {
            writeProjectStatePatch(root, { active_engineer: eng.name });
          }
          break;
        }
        case "attach":
          await this.handleAttach(String(msg.kind || "file"));
          break;
        case "removeAttachment":
          this.attachments = this.attachments.filter((a) => a.id !== msg.id);
          break;
        case "previewEdit":
          await this.deps.edits.previewDiff(String(msg.id || ""));
          return;
        case "applyEdit":
          await this.handleApply(String(msg.id || ""));
          return;
        // --- v0.3.0 cockpit actions (kept) ---
        case "initWorkspace": {
          const ok = await initializeWorkspace(this.context.extensionUri, root || undefined, this.parseIntake(msg));
          if (ok) {
            this.deps.mcp.restart();
          }
          break;
        }
        case "saveIntakeAndAskRobin": {
          const intake = this.parseIntake(msg);
          if (!root) {
            await initializeWorkspace(this.context.extensionUri, undefined, intake);
            break;
          }
          writeProjectStatePatch(root, { active_engineer: "ROBIN", intake });
          this.post({ type: "focusTab", tab: "chat" });
          await this.handleSend(
            `ROBIN, I updated Quick Intake: project "${intake.project_name}", domain pack ${intake.domain_pack}, ` +
              `budget cap ${intake.cost_cap_usd ?? "unset"} USD, mass cap ${intake.mass_max_kg ?? "unset"} kg. Review it and guide Phase 1.`
          );
          return;
        }
        case "handoffNativeChat": {
          const eng = ENGINEERS.find((e) => e.name === msg.engineer) || ENGINEERS[0];
          await launchEngineerChat(eng);
          break;
        }
        case "runEvals":
          await vscode.commands.executeCommand("urdt-pd.runEvals");
          return;
        case "openFile":
          await this.openWorkspaceDocument(String(msg.target || ""));
          return;
        default:
          return;
      }
    } catch (err) {
      vscode.window.showErrorMessage(`URDT-PD: ${err instanceof Error ? err.message : String(err)}`);
    }
    await this.pushState();
  }

  private async handleAttach(kind: string): Promise<void> {
    if (kind === "file") {
      this.attachments.push(...(await pickFileAttachments()));
    } else if (kind === "folder") {
      const item = await pickFolderAttachment();
      if (item) {
        this.attachments.push(item);
      }
    } else if (kind === "active") {
      const item = activeEditorAttachment();
      if (item) {
        this.attachments.push(item);
      }
    }
  }

  private async handleSend(rawText: string): Promise<void> {
    const text = rawText.trim();
    if (!text || this.busy) {
      return;
    }
    const snap = readWorkspaceSnapshot();
    const engineer =
      ENGINEERS.find((e) => e.name.toUpperCase() === (snap.state.active_engineer || "").toUpperCase()) || ENGINEERS[0];
    const sentAttachments = this.attachments;
    this.attachments = [];

    const priorHistory: LlmMessage[] = this.history
      .filter((t) => t.role === "user" || t.role === "assistant")
      .map((t) => ({ role: t.role as "user" | "assistant", content: t.content }));

    this.history.push({
      id: newId(),
      role: "user",
      content: text,
      attachments: sentAttachments.map((a) => a.label),
      timestamp: new Date().toISOString(),
    });
    this.busy = true;
    this.status = `${engineer.icon} ${engineer.name} is checking numbers backstage with the team...`;
    this.persist();
    await this.pushState();

    this.cancel = new vscode.CancellationTokenSource();
    try {
      const result = await runAgentTurn({
        extensionPath: this.context.extensionPath,
        auth: this.deps.auth,
        mcp: this.deps.mcp,
        edits: this.deps.edits,
        engineer,
        history: priorHistory,
        userText: text,
        attachmentBlock: formatAttachmentsForPrompt(sentAttachments),
        token: this.cancel.token,
        onStatus: (s) => {
          this.status = s;
          this.post({ type: "status", status: s });
        },
      });
      this.history.push({
        id: newId(),
        role: "assistant",
        content: result.reply,
        engineerName: result.engineer.name,
        engineerIcon: result.engineer.icon,
        edits: result.edits,
        timestamp: new Date().toISOString(),
      });
      const wsRoot = getPrimaryWorkspaceRoot();
      if (wsRoot && !result.firewallBlocked && !snap.state.welcomed) {
        writeProjectStatePatch(wsRoot, { welcomed: true });
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.history.push({
        id: newId(),
        role: "alert",
        content: `🧭 **ROBIN** — we couldn't reach the AI model this time.\n\n> ${reason}\n\nOpen **⚙️ AI Model** to check the connection, then try again.`,
        engineerName: "ROBIN",
        engineerIcon: "🧭",
        timestamp: new Date().toISOString(),
      });
    } finally {
      this.cancel?.dispose();
      this.cancel = undefined;
      this.busy = false;
      this.status = "";
      this.persist();
      await this.pushState();
    }
  }

  private async handleApply(id: string): Promise<void> {
    this.status = "🛡️ MANDY is running the auto-verifiers backstage...";
    this.post({ type: "status", status: this.status });
    const res = await this.deps.edits.apply(id);
    this.status = "";
    if (res) {
      // Sync the stored copy inside chat history.
      for (const turn of this.history) {
        const e = turn.edits?.find((x) => x.id === id);
        if (e) {
          Object.assign(e, res.record);
        }
      }
      if (res.record.status === "applied") {
        vscode.window.setStatusBarMessage(`URDT-PD: Applied ${res.record.relPath}`, 4000);
      }
      if (res.verify && res.verify.ran && res.verify.exitCode === 2) {
        const report = res.verify.output.split(/\r?\n/).slice(0, 40).join("\n");
        this.history.push({
          id: newId(),
          role: "alert",
          content:
            `🛡️ **MANDY** — **Auto-verifier blocked this change (exit code 2).** \`${res.record.relPath}\` broke a deterministic URDT invariant. ` +
            `The file is written, but this must be fixed before any Gate sign-off.\n\n\`\`\`text\n${report}\n\`\`\`\n\n> **Next step** — ask the owning engineer to propose a fix, or revert the file.`,
          engineerName: "MANDY",
          engineerIcon: "🛡️",
          timestamp: new Date().toISOString(),
        });
      }
    }
    this.persist();
    await this.pushState();
  }

  private parseIntake(msg: Record<string, unknown>): IntakeUpdatePayload {
    const project_name = String(msg.projectName || "my-urdt-product").trim() || "my-urdt-product";
    const domain_pack = String(msg.domainPack || "none").trim() || "none";
    const budget = Number(String(msg.costCapUsd ?? "").trim() || NaN);
    const mass = Number(String(msg.massMaxKg ?? "").trim() || NaN);
    return {
      project_name,
      domain_pack,
      cost_cap_usd: Number.isFinite(budget) && budget > 0 ? budget : null,
      mass_max_kg: Number.isFinite(mass) && mass > 0 ? mass : null,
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
        const candidates = [
          path.join(this.context.extensionPath, "bundled", "docs", "inter_dept_vv_communication_flowchart.html"),
          path.resolve(this.context.extensionPath, "..", "docs", "inter_dept_vv_communication_flowchart.html"),
        ];
        filePath = candidates.find((c) => fs.existsSync(c)) || null;
      }
    }
    if (!filePath || !fs.existsSync(filePath)) {
      vscode.window.showWarningMessage("File not created in this workspace yet. Initialize the URDT-PD workspace first.");
      return;
    }
    if (filePath.endsWith(".html")) {
      await vscode.env.openExternal(vscode.Uri.file(filePath));
      return;
    }
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
    await vscode.window.showTextDocument(doc, { preview: false });
  }

  private renderShell(webview: vscode.Webview): string {
    const nonce = createNonce();
    const media = vscode.Uri.joinPath(this.context.extensionUri, "media");
    const cssUri = webview.asWebviewUri(vscode.Uri.joinPath(media, "cockpit.css"));
    const jsUri = webview.asWebviewUri(vscode.Uri.joinPath(media, "cockpit.js"));
    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource} data:`,
      `style-src ${webview.cspSource}`,
      `font-src ${webview.cspSource}`,
      `script-src 'nonce-${nonce}'`,
    ].join("; ");
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="${cssUri}" />
  <title>URDT-PD</title>
</head>
<body>
  <div id="app" aria-live="polite"><div class="boot">Loading URDT-PD team…</div></div>
  <script nonce="${nonce}" src="${jsUri}"></script>
</body>
</html>`;
  }
}
