import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { DiffPreviewProvider, importImage, mimeForImage } from "./agent/tools";
import { runBenchmark } from "./agent/benchmark";
import { runSkillTests } from "./agent/skilltests";
import { runInstaller } from "./integrations";
import { McpHub, readServerConfigs } from "./mcp/hub";
import { runAgentTurn, TurnDeps } from "./agent/engine";
import { LessonStore } from "./agent/lessons";
import { CATEGORY_NAMES, Decision, getPermissionMode, PermissionBroker } from "./agent/permissions";
import { routeMessage } from "./agent/router";
import { newId, SessionStore, titleFrom } from "./agent/sessions";
import { activeEditorAttachment, formatAttachmentsForPrompt, pickFileAttachments, pickFolderAttachment } from "./attachments";
import { AuthManager, isProviderId } from "./authManager";
import { anthropicUsesConsoleLogin, detectModels, StoppedError, testConnection } from "./llm/providers";
import { ImageData } from "./llm/types";
import { McpBridge } from "./mcpBridge";
import { isGate2Passed } from "./writeGuards";
import { AttachmentItem, ChatSession, ChatTurn, ENGINEERS, PermissionMode, PROVIDERS, ToolTrace } from "./types";
import { getPrimaryWorkspaceRoot, initializeWorkspace, readWorkspaceSnapshot, writeProjectStatePatch } from "./workspaceReader";
import { getPref, setPref } from "./prefs";

export const ONBOARDING_DONE_KEY = "urdt-pd.onboardingDone";
const PINNED_KEY = "urdt-pd.pinnedEngineer";
const BOOKMARK_CONTEXT = "urdt-pd.sessionBookmarked";

interface PendingImage extends ImageData {
  id: string;
  path: string;
  label: string;
}

export interface ChatViewDeps {
  auth: AuthManager;
  mcp: McpBridge;
  hub: McpHub;
}

function relativeTime(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) {
    return "just now";
  }
  if (s < 3600) {
    return `${Math.floor(s / 60)} min ago`;
  }
  if (s < 86400) {
    return `${Math.floor(s / 3600)} h ago`;
  }
  if (s < 86400 * 7) {
    return `${Math.floor(s / 86400)} d ago`;
  }
  return new Date(iso).toLocaleDateString();
}

/**
 * The URDT-PD chat in the sidebar: one conversation view with the composer and its controls
 * underneath (Claude Code style). Sessions, history and bookmarks live in the view's title bar.
 */
export class UrdtChatViewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  public static readonly viewType = "urdt-pd.cockpitView";

  private view?: vscode.WebviewView;
  private readonly store: SessionStore;
  private session: ChatSession;
  private readonly broker: PermissionBroker;
  private readonly preview = new DiffPreviewProvider();
  private readonly imagesDir: string;
  private attachments: AttachmentItem[] = [];
  private images: PendingImage[] = [];
  private busy = false;
  private live: { turn: ChatTurn; status: string } | null = null;
  private abort?: AbortController;
  private forceWelcome = false;
  private readonly lessons: LessonStore;
  private openModel = false;

  constructor(private readonly context: vscode.ExtensionContext, private readonly deps: ChatViewDeps) {
    this.store = new SessionStore(context.workspaceState);
    const cur = this.store.currentId();
    this.session = (cur && this.store.get(cur)) || this.store.create();
    this.broker = new PermissionBroker(() => this.postLive(), context.globalState);
    const base = (context.storageUri ?? context.globalStorageUri).fsPath;
    this.imagesDir = path.join(base, "images");
    fs.mkdirSync(this.imagesDir, { recursive: true });
    this.lessons = new LessonStore(context.globalStorageUri.fsPath);
    this.updateBookmarkContext();
  }

  public dispose(): void {
    this.abort?.abort();
    this.preview.dispose();
  }

  public resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, "media"), vscode.Uri.file(this.imagesDir)],
    };
    view.webview.html = this.renderShell(view.webview);
    view.webview.onDidReceiveMessage((msg) => void this.onMessage(msg as Record<string, unknown>));
    view.onDidDispose(() => (this.view = undefined));
    view.onDidChangeVisibility(() => {
      if (view.visible) {
        void this.pushState();
      }
    });
  }

  // ---------- commands (view title bar) ----------

  public async reveal(): Promise<void> {
    await vscode.commands.executeCommand("workbench.view.extension.urdt-pd-sidebar");
    await vscode.commands.executeCommand(`${UrdtChatViewProvider.viewType}.focus`);
  }

  public async showWelcome(): Promise<void> {
    this.forceWelcome = true;
    await this.reveal();
    await this.pushState();
  }

  public async connectModel(): Promise<void> {
    this.openModel = true;
    await this.reveal();
    await this.pushState();
  }

  public newSession(): void {
    if (this.busy) {
      this.stop();
    }
    this.persist();
    this.session = this.store.create();
    this.attachments = [];
    this.images = [];
    this.broker.resetSession();
    this.updateBookmarkContext();
    void this.pushState();
  }

  public loadSession(id: string): void {
    const s = this.store.get(id);
    if (!s) {
      return;
    }
    if (this.busy) {
      this.stop();
    }
    this.persist();
    this.session = s;
    this.store.setCurrent(id);
    this.broker.resetSession();
    this.updateBookmarkContext();
    void this.pushState();
  }

  public toggleBookmark(): void {
    if (this.session.turns.length === 0) {
      vscode.window.showInformationMessage("URDT-PD: send a message first, then bookmark the session.");
      return;
    }
    this.session.bookmarked = !this.session.bookmarked;
    this.persist();
    this.updateBookmarkContext();
    vscode.window.setStatusBarMessage(this.session.bookmarked ? "URDT-PD: session bookmarked" : "URDT-PD: bookmark removed", 2500);
    void this.pushState();
  }

  public async showHistory(): Promise<void> {
    type Item = vscode.QuickPickItem & { id?: string };
    const qp = vscode.window.createQuickPick<Item>();
    qp.placeholder = "Search sessions";
    qp.matchOnDescription = true;
    const bookmarkBtn = (on: boolean): vscode.QuickInputButton => ({
      iconPath: new vscode.ThemeIcon(on ? "star-full" : "bookmark"),
      tooltip: on ? "Remove bookmark" : "Bookmark",
    });
    const renameBtn: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon("edit"), tooltip: "Rename" };
    const deleteBtn: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon("trash"), tooltip: "Delete" };
    const build = () => {
      const all = this.store.list();
      const marked = all.filter((m) => m.bookmarked);
      const rest = all.filter((m) => !m.bookmarked);
      const toItem = (m: (typeof all)[number]): Item => ({
        id: m.id,
        label: `${m.bookmarked ? "$(star-full) " : ""}${m.title}`,
        description: `${relativeTime(m.updatedAt)} · ${m.turnCount} messages${m.lastEngineer ? " · " + m.lastEngineer : ""}${m.id === this.session.id ? " · current" : ""}`,
        buttons: [bookmarkBtn(m.bookmarked), renameBtn, deleteBtn],
      });
      const items: Item[] = [];
      if (marked.length) {
        items.push({ label: "Bookmarked", kind: vscode.QuickPickItemKind.Separator }, ...marked.map(toItem));
      }
      if (rest.length) {
        items.push({ label: "Recent", kind: vscode.QuickPickItemKind.Separator }, ...rest.map(toItem));
      }
      qp.items = items.length ? items : [{ label: "No saved sessions yet" }];
    };
    build();
    qp.onDidAccept(() => {
      const id = qp.selectedItems[0]?.id;
      qp.hide();
      if (id) {
        this.loadSession(id);
      }
    });
    qp.onDidTriggerItemButton(async (e) => {
      const id = e.item.id;
      if (!id) {
        return;
      }
      if (e.button === deleteBtn) {
        const ok = await vscode.window.showWarningMessage(`Delete the session "${e.item.label.replace("$(star-full) ", "")}"?`, { modal: true }, "Delete");
        if (ok === "Delete") {
          this.store.delete(id);
          if (id === this.session.id) {
            this.session = this.store.create();
            void this.pushState();
          }
        }
      } else if (e.button === renameBtn) {
        const s = this.store.get(id);
        const title = await vscode.window.showInputBox({ prompt: "Session name", value: s?.title });
        if (title) {
          this.store.rename(id, title);
          if (id === this.session.id) {
            this.session.title = title;
            void this.pushState();
          }
        }
      } else {
        const s = this.store.get(id);
        if (s) {
          s.bookmarked = !s.bookmarked;
          this.store.save(s);
          if (id === this.session.id) {
            this.session.bookmarked = s.bookmarked;
            this.updateBookmarkContext();
            void this.pushState();
          }
        }
      }
      build();
      qp.show();
    });
    qp.onDidHide(() => qp.dispose());
    qp.show();
  }

  public refresh(): void {
    void this.pushState();
  }

  private learningOn(): boolean {
    return vscode.workspace.getConfiguration("urdt-pd").get<boolean>("learning", true) !== false;
  }

  public async runSkillTests(): Promise<void> {
    await runSkillTests(this.context, { auth: this.deps.auth, mcp: this.deps.mcp, lessons: this.learningOn() ? this.lessons : undefined, imagesDir: this.imagesDir });
  }

  public async runBenchmark(): Promise<void> {
    await runBenchmark(this.context, { auth: this.deps.auth, mcp: this.deps.mcp, lessons: this.learningOn() ? this.lessons : undefined, imagesDir: this.imagesDir });
  }

  /** Lists what the team has learned; each lesson can be deleted. */
  public async reviewLessons(): Promise<void> {
    type Item = vscode.QuickPickItem & { id?: string };
    const qp = vscode.window.createQuickPick<Item>();
    const del: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon("trash"), tooltip: "Delete lesson" };
    const build = () => {
      const all = this.lessons.list();
      qp.items = all.length
        ? all.map((l) => ({
            id: l.id,
            label: l.topic,
            description: `${l.source}${l.engineer ? " · " + l.engineer : ""} · ${l.created.slice(0, 10)} · used ${l.uses}×${l.project ? " · this project" : ""}`,
            detail: l.text,
            buttons: [del],
          }))
        : [{ label: "No lessons yet", detail: "Lessons are saved when you press Correct on a reply, when an engineer records one, or from benchmark mistakes." }];
    };
    qp.title = `URDT-PD learned lessons (${this.lessons.list().length})${this.learningOn() ? "" : " · learning is OFF"}`;
    qp.placeholder = "Search lessons";
    qp.matchOnDetail = true;
    build();
    qp.onDidTriggerItemButton((e) => {
      if (e.item.id) {
        this.lessons.remove(e.item.id);
        build();
      }
    });
    qp.onDidHide(() => qp.dispose());
    qp.show();
  }

  /** "Correct" on a reply: the user's correction becomes a lesson for future answers. */
  private async correctTurn(id: string): Promise<void> {
    const idx = this.session.turns.findIndex((t) => t.id === id);
    const turn = this.session.turns[idx];
    if (!turn || turn.role !== "assistant") {
      return;
    }
    const question = [...this.session.turns.slice(0, idx)].reverse().find((t) => t.role === "user");
    const text = await vscode.window.showInputBox({
      title: `Correct ${turn.engineerName || "the engineer"}`,
      prompt: "What was wrong, and what is correct? This is saved as a lesson and used in future answers.",
      placeHolder: "e.g. For PLA prints loaded across layers use about 50% of the XY strength, not 100%.",
      ignoreFocusOut: true,
    });
    if (!text || !text.trim()) {
      return;
    }
    const scope = await vscode.window.showQuickPick(
      [
        { label: "All projects", value: "" },
        { label: "Only this project", value: getPrimaryWorkspaceRoot() || "" },
      ],
      { placeHolder: "Where should this lesson apply?" }
    );
    if (!scope) {
      return;
    }
    this.lessons.add({
      text: `${text.trim()}${question ? ` (Correction to the answer for: "${question.content.slice(0, 120)}")` : ""}`,
      topic: question ? question.content.slice(0, 60) : text.slice(0, 60),
      source: "user-correction",
      engineer: turn.engineerName,
      project: scope.value,
    });
    turn.corrected = true;
    this.persist();
    vscode.window.setStatusBarMessage("URDT-PD: lesson saved. The team will use it in future answers.", 4000);
    void this.pushState();
  }

  // ---------- state ----------

  private persist(): void {
    this.session.updatedAt = new Date().toISOString();
    this.store.save(this.session);
    if (this.session.turns.length) {
      this.store.setCurrent(this.session.id);
    }
  }

  private updateBookmarkContext(): void {
    void vscode.commands.executeCommand("setContext", BOOKMARK_CONTEXT, Boolean(this.session.bookmarked));
  }

  private uri(p: string): string {
    return this.view ? this.view.webview.asWebviewUri(vscode.Uri.file(p)).toString() : "";
  }

  private viewTurn(t: ChatTurn): Record<string, unknown> {
    return {
      ...t,
      contextNote: undefined,
      imageUris: (t.images || []).filter((p) => fs.existsSync(p)).map((p) => ({ path: p, uri: this.uri(p) })),
      tools: (t.tools || []).map((tr: ToolTrace) => ({
        ...tr,
        imageUris: (tr.images || []).filter((p) => fs.existsSync(p)).map((p) => ({ path: p, uri: this.uri(p) })),
      })),
    };
  }

  private projectInfo(): Record<string, unknown> {
    const snap = readWorkspaceSnapshot();
    const b = snap.state.budgets;
    return {
      hasFolder: snap.hasWorkspaceFolder,
      initialized: snap.initialized,
      name: snap.state.project_name,
      phase: snap.state.active_phase,
      gate2: isGate2Passed(snap.state),
      costCap: b.cost_cap_usd,
      costAlloc: b.cost_allocated_usd,
      massCap: b.mass_max_kg,
      massAlloc: b.mass_allocated_kg,
      openTickets: snap.openTickets.length,
      decisions: snap.recentDecisions.length,
    };
  }

  public async pushState(): Promise<void> {
    if (!this.view) {
      return;
    }
    const state = {
      version: String(this.context.extension.packageJSON.version || ""),
      platform: process.platform,
      trusted: vscode.workspace.isTrusted,
      session: { id: this.session.id, title: this.session.title, bookmarked: this.session.bookmarked, summarized: this.session.summaryUpTo || 0 },
      turns: this.session.turns.map((t) => this.viewTurn(t)),
      live: this.live ? { turn: this.viewTurn(this.live.turn), status: this.live.status } : null,
      busy: this.busy,
      approvals: this.broker.pendingList,
      questions: this.broker.pendingQuestions,
      attachments: [
        ...this.attachments.map((a) => ({ id: a.id, kind: a.kind, label: a.label, detail: a.detail })),
        ...this.images.map((i) => ({ id: i.id, kind: "image", label: i.label, detail: i.path, uri: this.uri(i.path) })),
      ],
      connection: this.deps.auth.getConnection(),
      providers: PROVIDERS,
      statuses: await this.deps.auth.getStatuses(),
      engineers: ENGINEERS,
      pinned: this.context.workspaceState.get<string | null>(PINNED_KEY, null),
      permissionMode: getPermissionMode(),
      alwaysAllowed: this.broker.alwaysAllowed().map((c) => CATEGORY_NAMES[c] || c),
      learning: { on: this.learningOn(), count: this.lessons.list().length },
      anthropicConsole: anthropicUsesConsoleLogin(),
      toolServers: { configured: Object.keys(readServerConfigs()).length, failed: Object.keys(this.deps.hub.failureReport()) },
      toolsConfig: {
        webSearch: getPref<string>("webSearch", "on"),
        imageProvider: getPref<string>("imageProvider", "auto"),
        braveKey: Boolean(await this.deps.auth.getToolKey("brave")),
      },
      project: this.projectInfo(),
      onboardingDone: Boolean(this.context.globalState.get<boolean>(ONBOARDING_DONE_KEY)),
      forceWelcome: this.forceWelcome,
      openModel: this.openModel,
    };
    this.forceWelcome = false;
    this.openModel = false;
    void this.view.webview.postMessage({ type: "state", state });
  }

  private postLive(): void {
    void this.view?.webview.postMessage({
      type: "live",
      live: this.live ? { turn: this.viewTurn(this.live.turn), status: this.live.status } : null,
      approvals: this.broker.pendingList,
      questions: this.broker.pendingQuestions,
    });
  }

  private post(msg: Record<string, unknown>): void {
    void this.view?.webview.postMessage(msg);
  }

  // ---------- webview → extension ----------

  private async onMessage(msg: Record<string, unknown>): Promise<void> {
    const type = String(msg.type || "");
    try {
      switch (type) {
        case "ready":
          break;
        case "send":
          await this.handleSend(String(msg.text || ""));
          return;
        case "stop":
          this.stop();
          return;
        case "answer":
          this.broker.answer(String(msg.id || ""), String(msg.text || ""));
          return;
        case "approval":
          this.broker.resolve(String(msg.id || ""), (["once", "session", "always", "deny"].includes(String(msg.decision)) ? msg.decision : "deny") as Decision);
          return;
        case "openDiff":
          await this.preview.open(String(msg.diffId || ""));
          return;
        case "openPath":
          await this.openPath(String(msg.path || ""));
          return;
        case "attach":
          await this.handleAttach(String(msg.kind || "file"));
          break;
        case "pasteImage":
          this.addPastedImage(String(msg.name || "pasted.png"), String(msg.mime || "image/png"), String(msg.data || ""));
          break;
        case "removeAttachment":
          this.attachments = this.attachments.filter((a) => a.id !== msg.id);
          this.images = this.images.filter((i) => i.id !== msg.id);
          break;
        case "pickEngineer": {
          const name = typeof msg.name === "string" && ENGINEERS.some((e) => e.name === msg.name) ? msg.name : null;
          await this.context.workspaceState.update(PINNED_KEY, name);
          break;
        }
        case "setMode": {
          const mode = String(msg.mode) as PermissionMode;
          if (mode === "bypass") {
            const ok = await vscode.window.showWarningMessage(
              "Full access lets the engineers create and edit files anywhere, run commands and scripts, open applications and use your screen, mouse and keyboard without asking. Use it in folders and on a PC you are happy for them to change.",
              { modal: true },
              "Turn on full access"
            );
            if (ok !== "Turn on full access") {
              break;
            }
          }
          await setPref("permissionMode", mode);
          break;
        }
        case "clearAlwaysAllowed":
          await this.broker.clearAlwaysAllowed();
          break;
        case "newSession":
          this.newSession();
          return;
        case "showHistory":
          await this.showHistory();
          return;
        case "toggleBookmark":
          this.toggleBookmark();
          return;
        case "copy":
          await vscode.env.clipboard.writeText(String(msg.text || ""));
          vscode.window.setStatusBarMessage("URDT-PD: copied", 1500);
          return;
        // --- model connection ---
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
            const res = await testConnection(this.deps.auth, this.deps.auth.getConnection());
            this.post({ type: "connectionTest", pending: false, ok: res.ok, message: res.message });
          }
          return;
        }
        case "runCommand":
          if (
            [
              "urdt-pd.reviewLessons",
              "urdt-pd.runBenchmark",
              "urdt-pd.runEvals",
              "urdt-pd.runSkillTests",
              "urdt-pd.manageToolServers",
              "urdt-pd.setupAiTools",
              "urdt-pd.openInClaudeCode",
              "urdt-pd.anthropicConsoleLogin",
            ].includes(String(msg.command))
          ) {
            await vscode.commands.executeCommand(String(msg.command));
          }
          return;
        case "correctTurn":
          await this.correctTurn(String(msg.id || ""));
          return;
        case "saveProviderKey":
          // A key for image generation (OpenAI / Gemini) without changing the chat model.
          if (isProviderId(msg.provider) && typeof msg.apiKey === "string") {
            await this.deps.auth.saveApiKey(msg.provider, msg.apiKey);
            vscode.window.setStatusBarMessage(`URDT-PD: ${PROVIDERS[msg.provider].shortLabel} key saved`, 2500);
          }
          break;
        case "saveToolKey":
          if (msg.name === "brave" && typeof msg.apiKey === "string") {
            await this.deps.auth.saveToolKey("brave", msg.apiKey);
          }
          break;
        case "setToolSetting": {
          const key = String(msg.key || "");
          const allowed: Record<string, string[]> = { webSearch: ["on", "off"], imageProvider: ["auto", "openai", "gemini", "off"] };
          if (allowed[key] && allowed[key].includes(String(msg.value))) {
            await setPref(key, String(msg.value));
          }
          break;
        }
        case "saveImageAs":
          await this.saveImageAs(String(msg.path || ""));
          return;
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
            const models = await detectModels(provider, base, typedKey || (await this.deps.auth.getApiKey(provider)));
            this.post({ type: "models", provider, models, error: models.length ? "" : "No models found." });
          } catch (err) {
            this.post({ type: "models", provider, models: [], error: err instanceof Error ? err.message : String(err) });
          }
          return;
        }
        case "openUrl":
          if (typeof msg.url === "string" && /^https:\/\//.test(msg.url)) {
            await vscode.env.openExternal(vscode.Uri.parse(msg.url));
          }
          return;
        // --- project ---
        case "initWorkspace": {
          const ok = await initializeWorkspace(this.context.extensionUri);
          if (ok) {
            await runInstaller(this.context.extensionPath, ["claude", "copilot"]);
            this.deps.mcp.restart();
          }
          break;
        }
        case "runEvals":
          await vscode.commands.executeCommand("urdt-pd.runEvals");
          return;
        case "openProjectFile":
          await this.openProjectFile(String(msg.kind || ""));
          return;
        default:
          return;
      }
    } catch (err) {
      vscode.window.showErrorMessage(`URDT-PD: ${err instanceof Error ? err.message : String(err)}`);
    }
    await this.pushState();
  }

  private stop(): void {
    this.abort?.abort();
    this.broker.denyAll();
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
      } else {
        vscode.window.showInformationMessage("URDT-PD: open a file in the editor first.");
      }
    } else if (kind === "image") {
      const picked = await vscode.window.showOpenDialog({
        canSelectMany: true,
        openLabel: "Attach image",
        filters: { Images: ["png", "jpg", "jpeg", "gif", "webp"] },
      });
      for (const uri of picked || []) {
        const img = importImage(uri.fsPath, this.imagesDir);
        if (img) {
          this.images.push({ ...img, id: newId(), label: path.basename(uri.fsPath) });
        }
      }
    }
  }

  private addPastedImage(name: string, mime: string, data: string): void {
    if (!data || !/^image\/(png|jpeg|gif|webp)$/.test(mime)) {
      vscode.window.showWarningMessage("URDT-PD: only PNG, JPEG, GIF and WebP images can be attached.");
      return;
    }
    const ext = mime === "image/jpeg" ? ".jpg" : "." + mime.split("/")[1];
    const file = path.join(this.imagesDir, `pasted-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}${ext}`);
    fs.writeFileSync(file, Buffer.from(data, "base64"));
    this.images.push({ id: newId(), path: file, mime, data, label: name || path.basename(file) });
  }

  private async openPath(p: string): Promise<void> {
    if (!p || !fs.existsSync(p)) {
      vscode.window.showWarningMessage(`URDT-PD: not found: ${p}`);
      return;
    }
    const uri = vscode.Uri.file(p);
    if (fs.statSync(p).isDirectory()) {
      await vscode.commands.executeCommand("revealFileInOS", uri);
    } else if (mimeForImage(p)) {
      await vscode.commands.executeCommand("vscode.open", uri, { preview: true });
    } else {
      await vscode.window.showTextDocument(uri, { preview: true });
    }
  }

  private async saveImageAs(src: string): Promise<void> {
    if (!src || !fs.existsSync(src)) {
      vscode.window.showWarningMessage("URDT-PD: this image is no longer available.");
      return;
    }
    const downloads = path.join(os.homedir(), "Downloads");
    const target = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(path.join(fs.existsSync(downloads) ? downloads : path.dirname(src), path.basename(src))),
      filters: { Images: [path.extname(src).replace(".", "") || "png"] },
      saveLabel: "Save image",
    });
    if (target) {
      fs.copyFileSync(src, target.fsPath);
      vscode.window.setStatusBarMessage(`URDT-PD: saved ${path.basename(target.fsPath)}`, 3000);
    }
  }

  private async openProjectFile(kind: string): Promise<void> {
    const snap = readWorkspaceSnapshot();
    const file = kind === "state" ? snap.stateFilePath : kind === "decisions" ? snap.decisionLogPath : kind === "comms" ? snap.commsLogPath : snap.flowchartPath;
    if (!file || !fs.existsSync(file)) {
      vscode.window.showWarningMessage("URDT-PD: this file does not exist yet. Set up the project first.");
      return;
    }
    if (file.endsWith(".html")) {
      await vscode.env.openExternal(vscode.Uri.file(file));
    } else {
      await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: false });
    }
  }

  // ---------- the turn ----------

  private async handleSend(rawText: string): Promise<void> {
    const text = rawText.trim();
    if (this.busy || (!text && this.images.length === 0)) {
      return;
    }
    const pinned = this.context.workspaceState.get<string | null>(PINNED_KEY, null);
    const route = routeMessage(text, { pinned, previous: this.session.lastEngineer || null });
    const sentAttachments = this.attachments;
    const sentImages = this.images;
    this.attachments = [];
    this.images = [];

    const userTurn: ChatTurn = {
      id: newId(),
      role: "user",
      content: text || "(see attached image)",
      attachments: sentAttachments.map((a) => a.label),
      images: sentImages.map((i) => i.path),
      timestamp: new Date().toISOString(),
    };
    if (this.session.turns.length === 0 || this.session.title === "New session") {
      this.session.title = titleFrom(text || "Image");
    }
    this.session.turns.push(userTurn);
    this.persist();

    this.busy = true;
    this.abort = new AbortController();
    const placeholder: ChatTurn = {
      id: newId(),
      role: "assistant",
      content: "",
      engineerName: route.engineer.name,
      engineerIcon: route.engineer.icon,
      route: { engineer: route.engineer.name, reason: route.reason },
      segments: [],
      tools: [],
      timestamp: new Date().toISOString(),
    };
    this.live = { turn: placeholder, status: "Thinking…" };
    await this.pushState();

    const deps: TurnDeps = {
      extensionPath: this.context.extensionPath,
      auth: this.deps.auth,
      mcp: this.deps.mcp,
      broker: this.broker,
      preview: this.preview,
      imagesDir: this.imagesDir,
      lessons: this.learningOn() ? this.lessons : undefined,
      hub: this.deps.hub,
    };
    try {
      const turn = await runAgentTurn(deps, {
        session: this.session,
        userTurn,
        userImages: sentImages.map((i) => ({ mime: i.mime, data: i.data })),
        lead: route.engineer,
        routeReason: route.reason,
        routeNote: `This message was routed to ${route.engineer.name} (${route.reason}).`,
        attachmentBlock: formatAttachmentsForPrompt(sentAttachments),
        signal: this.abort.signal,
        onUpdate: (t, status) => {
          this.live = { turn: t, status };
          this.postLive();
        },
      });
      this.session.turns.push(turn);
      this.session.lastEngineer = turn.engineerName;
      this.afterTurn(turn.engineerName || route.engineer.name);
    } catch (err) {
      const partial = this.live?.turn;
      const stopped = err instanceof StoppedError;
      if (partial && (partial.content.trim() || (partial.tools || []).length)) {
        partial.stopped = true;
        (partial.tools || []).forEach((t) => {
          if (t.running) {
            t.running = false;
            t.output = "Stopped before it finished.";
          }
        });
        this.session.turns.push(partial);
        this.session.lastEngineer = partial.engineerName;
      }
      if (!stopped) {
        const reason = err instanceof Error ? err.message : String(err);
        this.session.turns.push({
          id: newId(),
          role: "alert",
          content: `**The AI model could not be reached.**\n\n> ${reason}\n\nCheck the model button under the chat box, then try again.`,
          engineerName: route.engineer.name,
          engineerIcon: route.engineer.icon,
          timestamp: new Date().toISOString(),
        });
      }
    } finally {
      this.broker.denyAll();
      this.abort = undefined;
      this.busy = false;
      this.live = null;
      this.persist();
      await this.pushState();
    }
  }

  /** Remembers who answered in project memory, but only in a folder that is already a URDT-PD project. */
  private afterTurn(engineer: string): void {
    const root = getPrimaryWorkspaceRoot();
    const snap = readWorkspaceSnapshot();
    if (root && snap.initialized && vscode.workspace.isTrusted) {
      writeProjectStatePatch(root, { active_engineer: engineer, ...(snap.state.welcomed ? {} : { welcomed: true }) });
    }
  }

  private renderShell(webview: vscode.Webview): string {
    const nonce = crypto.randomBytes(18).toString("base64");
    const media = vscode.Uri.joinPath(this.context.extensionUri, "media");
    const cssUri = webview.asWebviewUri(vscode.Uri.joinPath(media, "chat.css"));
    const jsUri = webview.asWebviewUri(vscode.Uri.joinPath(media, "chat.js"));
    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource} data: blob:`,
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
  <div id="app"><div class="boot">Loading URDT-PD…</div></div>
  <script nonce="${nonce}" src="${jsUri}"></script>
</body>
</html>`;
  }
}
