import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { AuthManager } from "./authManager";
import { launchEngineerChat, UrdtCockpitProvider } from "./cockpitProvider";
import { McpBridge } from "./mcpBridge";
import { registerUrdtMcpProvider, resolvePythonCommand } from "./mcpProvider";
import { ProposedEditsManager } from "./proposedEdits";
import { ENGINEERS } from "./types";
import { getPrimaryWorkspaceRoot, initializeWorkspace } from "./workspaceReader";

const INSTALL_TOAST_KEY = "urdt-pd.installToastShown";
let evalTerminal: vscode.Terminal | undefined;

function quoteArg(val: string): string {
  return val.includes(" ") ? `"${val}"` : val;
}

export function activate(context: vscode.ExtensionContext): void {
  // Shared Path A services
  const auth = new AuthManager(context);
  const mcp = new McpBridge(context.extensionPath);
  const edits = new ProposedEditsManager(context.extensionPath);
  const cockpit = new UrdtCockpitProvider(context, { auth, mcp, edits });
  context.subscriptions.push(mcp, edits);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(UrdtCockpitProvider.viewType, cockpit, {
      webviewOptions: { retainContextWhenHidden: true },
    })
  );

  // Native VS Code MCP provider (v0.3.0 — unchanged) for Copilot Chat / Agent mode users
  const mcpDef = registerUrdtMcpProvider(context);
  if (mcpDef) {
    context.subscriptions.push(mcpDef);
  }

  context.subscriptions.push(
    vscode.commands.registerCommand("urdt-pd.showWelcome", () => cockpit.reveal("chat", true)),

    vscode.commands.registerCommand("urdt-pd.connectModel", () => cockpit.reveal("model")),

    vscode.commands.registerCommand("urdt-pd.resetChat", async () => {
      cockpit.resetChat();
      await cockpit.reveal("chat");
    }),

    vscode.commands.registerCommand("urdt-pd.initWorkspace", async () => {
      const ok = await initializeWorkspace(context.extensionUri);
      if (ok) {
        mcp.restart();
        cockpit.refresh();
      }
    }),

    vscode.commands.registerCommand("urdt-pd.openEngineerChat", async () => {
      const picked = await vscode.window.showQuickPick(
        ENGINEERS.map((eng) => ({
          label: `${eng.icon} ${eng.name} — ${eng.role}`,
          description: `Dept ${eng.deptNumber} · Phase ${eng.phase}`,
          detail: `${eng.persona} · ${eng.tagline}`,
          engineer: eng,
        })),
        { placeHolder: "Pick a URDT-PD engineer to hand off to VS Code Chat" }
      );
      if (picked) {
        await launchEngineerChat(picked.engineer);
        cockpit.refresh();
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
        vscode.window.showWarningMessage("URDT-PD: No evals or verifiers found. Initialize the workspace first.");
        return;
      }
      const py = resolvePythonCommand();
      if (!evalTerminal || evalTerminal.exitStatus !== undefined) {
        evalTerminal = vscode.window.createTerminal({ name: "URDT-PD Evals", cwd });
      }
      evalTerminal.show(true);
      evalTerminal.sendText([quoteArg(py.command), ...py.prefixArgs, quoteArg(scriptPath)].join(" "));
    }),

    vscode.commands.registerCommand("urdt-pd.refreshCockpit", () => cockpit.refresh())
  );

  // Live refresh when agents / users update memory, tickets or ADRs
  const watcher = vscode.workspace.createFileSystemWatcher(
    "**/{.urdt/project_state.json,docs/comms_log.md,docs/decision_log.md}"
  );
  const refresh = () => cockpit.refresh();
  watcher.onDidCreate(refresh, null, context.subscriptions);
  watcher.onDidChange(refresh, null, context.subscriptions);
  watcher.onDidDelete(refresh, null, context.subscriptions);
  context.subscriptions.push(
    watcher,
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      mcp.restart();
      refresh();
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("urdt-pd")) {
        if (e.affectsConfiguration("urdt-pd.pythonPath")) {
          mcp.restart();
        }
        refresh();
      }
    })
  );

  // First-install welcome toast (Path A onboarding entry point)
  if (!context.globalState.get<boolean>(INSTALL_TOAST_KEY)) {
    void context.globalState.update(INSTALL_TOAST_KEY, true);
    const roster = ENGINEERS.map((e) => `${e.icon} ${e.name}`).join(" · ");
    void vscode.window
      .showInformationMessage(
        `Welcome to URDT-PD — United Research Design Team · Product Development. Your 8 engineers are ready: ${roster}.`,
        "Open URDT-PD Sidebar"
      )
      .then((choice) => {
        if (choice === "Open URDT-PD Sidebar") {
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
