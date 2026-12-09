import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { launchEngineerChat, UrdtCockpitProvider } from "./cockpitProvider";
import { registerUrdtMcpProvider, resolvePythonCommand } from "./mcpProvider";
import { ENGINEERS } from "./types";
import { getPrimaryWorkspaceRoot, initializeWorkspace } from "./workspaceReader";

let evalTerminal: vscode.Terminal | undefined;

function quoteArg(val: string): string {
  return val.includes(" ") ? `"${val}"` : val;
}

export function activate(context: vscode.ExtensionContext): void {
  const cockpitProvider = new UrdtCockpitProvider(context);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      UrdtCockpitProvider.viewType,
      cockpitProvider,
      { webviewOptions: { retainContextWhenHidden: true } }
    )
  );

  // Register MCP Server Definition Provider (feature-detected for safety)
  const mcpDisposable = registerUrdtMcpProvider(context);
  if (mcpDisposable) {
    context.subscriptions.push(mcpDisposable);
  }

  // Register 4 Extension Commands
  context.subscriptions.push(
    vscode.commands.registerCommand("urdt-pd.initWorkspace", async () => {
      const ok = await initializeWorkspace(context.extensionUri);
      if (ok) {
        cockpitProvider.refresh();
      }
    }),

    vscode.commands.registerCommand("urdt-pd.openEngineerChat", async () => {
      const items = ENGINEERS.map((eng) => ({
        label: `${eng.icon} ${eng.name} — Dept ${eng.deptNumber}: ${eng.role}`,
        description: `Phase ${eng.phase} (${eng.skillSlug})`,
        detail: eng.tagline,
        engineer: eng,
      }));
      const picked = await vscode.window.showQuickPick(items, {
        placeHolder: "Select a URDT-PD veteran engineer to hand off to in VS Code Chat",
      });
      if (picked) {
        await launchEngineerChat(picked.engineer);
        cockpitProvider.refresh();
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
        const devEval = path.resolve(context.extensionPath, "..", "evals", "run_evals.py");
        const bundledEval = path.join(context.extensionPath, "bundled", "verifiers", "check_comms_protocol.py");
        if (fs.existsSync(devEval)) {
          scriptPath = devEval;
          cwd = path.dirname(path.dirname(devEval));
        } else if (fs.existsSync(bundledEval)) {
          scriptPath = bundledEval;
        }
      }

      if (!scriptPath) {
        vscode.window.showWarningMessage(
          "No URDT-PD evals or verifiers found yet. Initialize a URDT-PD workspace first."
        );
        return;
      }

      const py = resolvePythonCommand();
      const cmdParts = [quoteArg(py.command), ...py.prefixArgs, quoteArg(scriptPath)];

      if (!evalTerminal || evalTerminal.exitStatus !== undefined) {
        evalTerminal = vscode.window.createTerminal({
          name: "URDT-PD Evals & Verifiers",
          cwd,
        });
      }
      evalTerminal.show(true);
      evalTerminal.sendText(cmdParts.join(" "));
    }),

    vscode.commands.registerCommand("urdt-pd.refreshCockpit", () => {
      cockpitProvider.refresh();
    })
  );

  // Real-time FileSystemWatchers on project memory, ADRs, and V&V comms log
  const watcher = vscode.workspace.createFileSystemWatcher(
    "**/{.urdt/project_state.json,project_state.json,docs/comms_log.md,docs/decision_log.md,decision_log.md}"
  );
  const triggerRefresh = () => cockpitProvider.refresh();
  watcher.onDidCreate(triggerRefresh, null, context.subscriptions);
  watcher.onDidChange(triggerRefresh, null, context.subscriptions);
  watcher.onDidDelete(triggerRefresh, null, context.subscriptions);
  context.subscriptions.push(watcher);

  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() => cockpitProvider.refresh())
  );
}

export function deactivate(): void {
  if (evalTerminal) {
    evalTerminal.dispose();
    evalTerminal = undefined;
  }
}
