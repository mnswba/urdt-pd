import { execFile } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { McpHub, readServerConfigs, SERVER_PRESETS, ServerConfig } from "./mcp/hub";
import { resolvePythonCommand } from "./mcpProvider";
import { setPref } from "./prefs";
import { getPrimaryWorkspaceRoot } from "./workspaceReader";

/** Commands that connect URDT-PD with other tools: tool servers, AI coding tools, Claude Code, Anthropic sign-in. */

let output: vscode.OutputChannel | undefined;
function out(): vscode.OutputChannel {
  output ||= vscode.window.createOutputChannel("URDT-PD");
  return output;
}

async function writeServers(servers: Record<string, ServerConfig>): Promise<void> {
  try {
    await vscode.workspace.getConfiguration("urdt-pd").update("mcpServers", servers, vscode.ConfigurationTarget.Global);
  } catch (err) {
    vscode.window.showErrorMessage(
      `URDT-PD could not save the tool server list (${err instanceof Error ? err.message : String(err)}). Reload the window after updating the extension, then try again.`
    );
    throw err;
  }
}

/** Add, remove, enable/disable and check external MCP tool servers. */
export async function manageToolServers(hub: McpHub): Promise<void> {
  const all = vscode.workspace.getConfiguration("urdt-pd").get<Record<string, ServerConfig>>("mcpServers", {}) || {};
  const failures = hub.failureReport();
  type Item = vscode.QuickPickItem & { action: string; name?: string };
  const items: Item[] = [
    { label: "$(add) Add a tool server…", detail: "KiCad, build123d CAD, FreeCAD, JLCPCB parts, or any MCP server", action: "add" },
    { label: "$(debug-restart) Restart all and test", detail: "Start every enabled server and list its tools", action: "test" },
    { label: "", kind: vscode.QuickPickItemKind.Separator, action: "" },
    ...Object.entries(all).map(([name, cfg]) => ({
      label: `${cfg.enabled === false ? "$(circle-slash)" : failures[name] ? "$(error)" : "$(plug)"} ${name}`,
      description: `${cfg.command} ${(cfg.args || []).join(" ")}`,
      detail: failures[name] ? `Failed: ${failures[name]}` : cfg.enabled === false ? "Disabled. Select to enable or remove." : "Select to disable or remove.",
      action: "edit",
      name,
    })),
  ];
  const pick = await vscode.window.showQuickPick(items, { placeHolder: "URDT-PD tool servers (MCP)" });
  if (!pick) {
    return;
  }
  if (pick.action === "add") {
    const preset = await vscode.window.showQuickPick(
      [
        ...SERVER_PRESETS.map((p) => ({ label: p.label, detail: p.detail, description: `${p.config.command} ${(p.config.args || []).join(" ")}`, preset: p })),
        { label: "Custom server…", detail: "Any MCP server started by a command (stdio)", description: "", preset: undefined },
      ],
      { placeHolder: "Choose a tool server. Community servers need their own prerequisites (see their docs)." }
    );
    if (!preset) {
      return;
    }
    let name = preset.preset?.name || "";
    let cfg: ServerConfig | undefined = preset.preset ? { ...preset.preset.config } : undefined;
    if (!cfg) {
      name = (await vscode.window.showInputBox({ prompt: "Short name for the server (letters, digits, - or _)", validateInput: (v) => (/^[A-Za-z0-9_-]{1,30}$/.test(v) ? undefined : "Use letters, digits, - or _") })) || "";
      if (!name) {
        return;
      }
      const line = await vscode.window.showInputBox({ prompt: "Command line that starts it, e.g. uvx my-mcp-server --flag", placeHolder: "uvx some-mcp-server" });
      if (!line?.trim()) {
        return;
      }
      const parts = line.match(/"[^"]*"|\S+/g)?.map((x) => x.replace(/^"|"$/g, "")) || [];
      cfg = { command: parts[0], args: parts.slice(1) };
    }
    await writeServers({ ...all, [name]: cfg });
    hub.restart();
    const tools = await hub.listTools();
    const fail = hub.failureReport()[name];
    if (fail) {
      vscode.window.showWarningMessage(`URDT-PD: "${name}" was added but did not start: ${fail}`);
    } else {
      vscode.window.showInformationMessage(`URDT-PD: "${name}" connected with ${tools.filter((t) => t.server === name).length} tools.`);
    }
    return;
  }
  if (pick.action === "test") {
    hub.restart();
    const tools = await hub.listTools();
    const fails = hub.failureReport();
    const ch = out();
    ch.clear();
    for (const name of Object.keys(readServerConfigs())) {
      ch.appendLine(fails[name] ? `✗ ${name}: ${fails[name]}` : `✓ ${name}: ${tools.filter((t) => t.server === name).map((t) => t.name).join(", ")}`);
    }
    ch.show(true);
    return;
  }
  if (pick.action === "edit" && pick.name) {
    const cfg = all[pick.name];
    const what = await vscode.window.showQuickPick([cfg.enabled === false ? "Enable" : "Disable", "Remove"], { placeHolder: pick.name });
    if (!what) {
      return;
    }
    const next = { ...all };
    if (what === "Remove") {
      delete next[pick.name];
    } else {
      next[pick.name] = { ...cfg, enabled: what === "Enable" };
    }
    await writeServers(next);
    hub.restart();
  }
}

function installerPath(extensionPath: string): string | null {
  return [path.join(extensionPath, "bundled", "scripts", "urdt_install.py"), path.resolve(extensionPath, "..", "scripts", "urdt_install.py")].find((p) => fs.existsSync(p)) || null;
}

/** Runs scripts/urdt_install.py for the chosen AI tools. Returns true on success. */
export async function runInstaller(extensionPath: string, tools: string[], target?: string): Promise<boolean> {
  const root = target || getPrimaryWorkspaceRoot();
  if (!root) {
    vscode.window.showWarningMessage("URDT-PD: open your project folder first.");
    return false;
  }
  if (!vscode.workspace.isTrusted) {
    vscode.window.showWarningMessage("URDT-PD: trust this folder first (it writes configuration files).");
    return false;
  }
  const script = installerPath(extensionPath);
  if (!script) {
    vscode.window.showErrorMessage("URDT-PD: the installer script was not found in the extension.");
    return false;
  }
  const py = resolvePythonCommand();
  const ch = out();
  ch.appendLine(`> ${py.command} ${[...py.prefixArgs, script, "--target", root, "--tools", tools.join(",")].join(" ")}`);
  return new Promise((resolve) => {
    execFile(py.command, [...py.prefixArgs, script, "--target", root, "--tools", tools.join(",")], { windowsHide: true, timeout: 120000 }, (err, stdout, stderr) => {
      ch.appendLine(stdout || "");
      if (stderr) {
        ch.appendLine(stderr);
      }
      if (err) {
        ch.show(true);
        vscode.window.showErrorMessage(`URDT-PD installer failed: ${err.message}. Python 3.10+ is required (setting urdt-pd.pythonPath).`);
        resolve(false);
      } else {
        resolve(true);
      }
    });
  });
}

export async function setupAiTools(extensionPath: string): Promise<void> {
  const picks = await vscode.window.showQuickPick(
    [
      { label: "Claude Code", id: "claude", picked: true, detail: "CLAUDE.md, .claude/skills, .mcp.json" },
      { label: "GitHub Copilot (VS Code)", id: "copilot", picked: true, detail: ".github/copilot-instructions.md, .vscode/mcp.json" },
      { label: "Cursor", id: "cursor", detail: ".cursor/rules, .cursor/mcp.json" },
      { label: "OpenAI Codex", id: "codex", detail: "AGENTS.md (+ config snippet for ~/.codex/config.toml)" },
      { label: "Gemini CLI", id: "gemini", detail: "GEMINI.md, .gemini/settings.json" },
      { label: "Antigravity", id: "antigravity", detail: "AGENTS.md, .agents/skills" },
    ],
    { canPickMany: true, placeHolder: "Set up this project's URDT-PD team for these AI tools" }
  );
  if (!picks || !picks.length) {
    return;
  }
  if (await runInstaller(extensionPath, picks.map((p) => p.id))) {
    out().show(true);
    vscode.window.showInformationMessage(`URDT-PD is set up for ${picks.map((p) => p.label).join(", ")}. Open the folder in those tools to use the team and its 39 tools.`);
  }
}

/** Sets the project up for Claude Code and opens a terminal running `claude` there (uses the user's own Claude Code login). */
export async function openInClaudeCode(extensionPath: string): Promise<void> {
  const root = getPrimaryWorkspaceRoot();
  if (!root || !(await runInstaller(extensionPath, ["claude"], root))) {
    return;
  }
  const term = vscode.window.createTerminal({ name: "Claude Code · URDT-PD", cwd: root });
  term.show();
  term.sendText("claude");
  vscode.window.showInformationMessage("URDT-PD: Claude Code opened with the URDT-PD team. If 'claude' is not found, install Claude Code first.");
}

/** Browser sign-in to an Anthropic Console account (`ant auth login`), so Claude works without pasting an API key. */
export async function anthropicConsoleLogin(): Promise<void> {
  const choice = await vscode.window.showInformationMessage(
    "Sign in with your Anthropic Console account (API billing, not a Claude.ai subscription). This runs `ant auth login` in a terminal; it needs the Anthropic CLI. If Claude Code on this PC warns that its own /login is expiring, run /login there first, otherwise Claude Code may switch to this sign-in and bill the Console account.",
    { modal: true },
    "Open terminal and sign in"
  );
  if (choice !== "Open terminal and sign in") {
    return;
  }
  await setPref("anthropicAuth", "console");
  const term = vscode.window.createTerminal({ name: "Anthropic sign-in" });
  term.show();
  term.sendText("ant auth login");
}
