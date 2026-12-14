import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { AuthManager } from "./authManager";
import { UrdtChatViewProvider } from "./chatView";
import { anthropicConsoleLogin, manageToolServers, openInClaudeCode, runInstaller, setupAiTools } from "./integrations";
import { McpHub } from "./mcp/hub";
import { McpBridge } from "./mcpBridge";
import { registerUrdtMcpProvider, resolvePythonCommand } from "./mcpProvider";
import { ENGINEERS } from "./types";
import { getPrimaryWorkspaceRoot, initializeWorkspace } from "./workspaceReader";
import { initPrefs } from "./prefs";

const INSTALL_TOAST_KEY = "urdt-pd.installToastShown";
let evalTerminal: vscode.Terminal | undefined;

function quoteArg(val: string): string {
  return val.includes(" ") ? `"${val}"` : val;
}

export function activate(context: vscode.ExtensionContext): void {
  initPrefs(context.globalState);
  const auth = new AuthManager(context);
  const mcp = new McpBridge(context.extensionPath);
  const hub = new McpHub();
  const chat = new UrdtChatViewProvider(context, { auth, mcp, hub });
  context.subscriptions.push(mcp, chat, hub);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(UrdtChatViewProvider.viewType, chat, {
      webviewOptions: { retainContextWhenHidden: true },
    })
  );

  // Native VS Code MCP provider, so Copilot Chat / agent mode can use the same solver tools.
  const mcpDef = registerUrdtMcpProvider(context);
  if (mcpDef) {
    context.subscriptions.push(mcpDef);
  }

  context.subscriptions.push(
    vscode.commands.registerCommand("urdt-pd.newSession", () => chat.newSession()),
    vscode.commands.registerCommand("urdt-pd.resetChat", () => chat.newSession()),
    vscode.commands.registerCommand("urdt-pd.showHistory", () => chat.showHistory()),
    vscode.commands.registerCommand("urdt-pd.bookmarkSession", () => chat.toggleBookmark()),
    vscode.commands.registerCommand("urdt-pd.unbookmarkSession", () => chat.toggleBookmark()),
    vscode.commands.registerCommand("urdt-pd.showWelcome", () => chat.showWelcome()),
    vscode.commands.registerCommand("urdt-pd.connectModel", () => chat.connectModel()),
    vscode.commands.registerCommand("urdt-pd.refreshCockpit", () => chat.refresh()),
    vscode.commands.registerCommand("urdt-pd.runBenchmark", () => chat.runBenchmark()),
    vscode.commands.registerCommand("urdt-pd.runSkillTests", () => chat.runSkillTests()),
    vscode.commands.registerCommand("urdt-pd.manageToolServers", () => manageToolServers(hub)),
    vscode.commands.registerCommand("urdt-pd.setupAiTools", () => setupAiTools(context.extensionPath)),
    vscode.commands.registerCommand("urdt-pd.openInClaudeCode", () => openInClaudeCode(context.extensionPath)),
    vscode.commands.registerCommand("urdt-pd.anthropicConsoleLogin", () => anthropicConsoleLogin()),
    vscode.commands.registerCommand("urdt-pd.reviewLessons", () => chat.reviewLessons()),

    vscode.commands.registerCommand("urdt-pd.initWorkspace", async () => {
      const ok = await initializeWorkspace(context.extensionUri);
      if (ok) {
        await runInstaller(context.extensionPath, ["claude", "copilot"]);
        mcp.restart();
        chat.refresh();
      }
    }),

    vscode.commands.registerCommand("urdt-pd.runEvals", async () => {
      const wsRoot = getPrimaryWorkspaceRoot();
      let scriptPath: string | null = null;
      let cwd: string | undefined = wsRoot || undefined;
      if (wsRoot && fs.existsSync(path.join(wsRoot, "evals", "run_evals.py"))) {
        scriptPath = path.join(wsRoot, "evals", "run_evals.py");
      } else if (wsRoot && fs.existsSync(path.join(wsRoot, "verifiers", "check_comms_protocol.py"))) {
        scriptPath = path.join(wsRoot, "verifiers", "check_comms_protocol.py");
      } else {
        const bundled = path.join(context.extensionPath, "bundled", "verifiers", "check_comms_protocol.py");
        if (fs.existsSync(bundled)) {
          scriptPath = bundled;
          cwd = path.dirname(path.dirname(bundled));
        }
      }
      if (!scriptPath) {
        vscode.window.showWarningMessage("URDT-PD: No evals or verifiers found. Set up the project first.");
        return;
      }
      const py = resolvePythonCommand();
      if (!evalTerminal || evalTerminal.exitStatus !== undefined) {
        evalTerminal = vscode.window.createTerminal({ name: "URDT-PD Verifiers", cwd });
      }
      evalTerminal.show(true);
      evalTerminal.sendText([quoteArg(py.command), ...py.prefixArgs, quoteArg(scriptPath)].join(" "));
    })
  );

  // Refresh the project line under the chat box when memory, tickets or decisions change.
  const watcher = vscode.workspace.createFileSystemWatcher("**/{.urdt/project_state.json,docs/comms_log.md,docs/decision_log.md}");
  const refresh = () => chat.refresh();
  watcher.onDidCreate(refresh, null, context.subscriptions);
  watcher.onDidChange(refresh, null, context.subscriptions);
  watcher.onDidDelete(refresh, null, context.subscriptions);
  context.subscriptions.push(
    watcher,
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      mcp.restart();
      refresh();
    }),
    vscode.workspace.onDidGrantWorkspaceTrust(refresh),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("urdt-pd")) {
        if (e.affectsConfiguration("urdt-pd.pythonPath")) {
          mcp.restart();
        }
        if (e.affectsConfiguration("urdt-pd.mcpServers")) {
          hub.restart();
        }
        refresh();
      }
    })
  );

  if (!context.globalState.get<boolean>(INSTALL_TOAST_KEY)) {
    void context.globalState.update(INSTALL_TOAST_KEY, true);
    const roster = ENGINEERS.map((e) => `${e.icon} ${e.name}`).join(" · ");
    void vscode.window
      .showInformationMessage(`Welcome to URDT-PD. Your 8 engineers are ready: ${roster}.`, "Open URDT-PD")
      .then((choice) => {
        if (choice === "Open URDT-PD") {
          void vscode.commands.executeCommand("workbench.view.extension.urdt-pd-sidebar");
        }
      });
  }
}

export function deactivate(): void {
  if (evalTerminal) {
    evalTerminal.dispose();
    evalTerminal = undefined;
  }
}
