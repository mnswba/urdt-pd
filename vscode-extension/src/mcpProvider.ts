import { execFileSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { getPrimaryWorkspaceRoot } from "./workspaceReader";

export interface PythonCommandSpec {
  command: string;
  prefixArgs: string[];
}

export function resolvePythonCommand(): PythonCommandSpec {
  const configured = vscode.workspace
    .getConfiguration("urdt-pd")
    .get<string>("pythonPath", "")
    .trim();

  if (configured) {
    return { command: configured, prefixArgs: [] };
  }

  const candidates: PythonCommandSpec[] =
    process.platform === "win32"
      ? [
          { command: "python", prefixArgs: [] },
          { command: "py", prefixArgs: ["-3"] },
          { command: "python3", prefixArgs: [] },
        ]
      : [
          { command: "python3", prefixArgs: [] },
          { command: "python", prefixArgs: [] },
        ];

  for (const cand of candidates) {
    try {
      execFileSync(cand.command, [...cand.prefixArgs, "--version"], {
        stdio: "ignore",
        timeout: 2500,
      });
      return cand;
    } catch {
      // Try next python candidate
    }
  }

  return process.platform === "win32"
    ? { command: "python", prefixArgs: [] }
    : { command: "python3", prefixArgs: [] };
}

export function resolveMcpServerScript(extensionPath: string): string | null {
  const wsRoot = getPrimaryWorkspaceRoot();
  if (wsRoot) {
    const wsServer = path.join(wsRoot, "mcp-server", "server.py");
    if (fs.existsSync(wsServer)) {
      return wsServer;
    }
  }

  const bundledServer = path.join(extensionPath, "bundled", "mcp-server", "server.py");
  if (fs.existsSync(bundledServer)) {
    return bundledServer;
  }

  const devRepoServer = path.resolve(extensionPath, "..", "mcp-server", "server.py");
  if (fs.existsSync(devRepoServer)) {
    return devRepoServer;
  }

  return null;
}

export function registerUrdtMcpProvider(
  context: vscode.ExtensionContext
): vscode.Disposable | undefined {
  const lmAny = (vscode as unknown as { lm?: Record<string, unknown> }).lm;
  const StdioDefCtor = (
    vscode as unknown as {
      McpStdioServerDefinition?: new (
        label: string,
        command: string,
        args?: string[],
        env?: Record<string, string | number | null>,
        version?: string
      ) => unknown;
    }
  ).McpStdioServerDefinition;

  if (
    !lmAny ||
    typeof lmAny.registerMcpServerDefinitionProvider !== "function" ||
    typeof StdioDefCtor !== "function"
  ) {
    return undefined;
  }

  const changeEmitter = new vscode.EventEmitter<void>();
  context.subscriptions.push(changeEmitter);

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("urdt-pd.pythonPath")) {
        changeEmitter.fire();
      }
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      changeEmitter.fire();
    })
  );

  const provider = {
    onDidChangeMcpServerDefinitions: changeEmitter.event,
    provideMcpServerDefinitions: async () => {
      const serverScript = resolveMcpServerScript(context.extensionPath);
      if (!serverScript) {
        return [];
      }
      const py = resolvePythonCommand();
      const wsRoot = getPrimaryWorkspaceRoot();
      const env: Record<string, string | number | null> = wsRoot
        ? { URDT_WORKSPACE_ROOT: wsRoot }
        : {};

      const def = new StdioDefCtor(
        "URDT-PD v2.2 Engineering Solvers, Memory & Datasheet RAG (15 Tools)",
        py.command,
        [...py.prefixArgs, serverScript],
        env,
        "2.2.0"
      );
      return [def];
    },
  };

  const registerFn = lmAny.registerMcpServerDefinitionProvider as (
    id: string,
    p: unknown
  ) => vscode.Disposable;
  return registerFn("urdt-pd.mcpProvider", provider);
}
