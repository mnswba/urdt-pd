import * as vscode from "vscode";

/**
 * Chat preferences changed from the chat view (permission mode, web search, image provider).
 *
 * They are written to VS Code settings when possible, so they show in the Settings UI. If VS Code
 * refuses (for example "not a registered configuration" while an older copy of the extension's
 * manifest is still loaded after an update), the choice is kept in the extension's own storage
 * instead, so changing a mode never fails.
 */
let store: vscode.Memento | undefined;
const PREFIX = "urdt-pd.pref.";

export function initPrefs(memento: vscode.Memento): void {
  store = memento;
}

export function getPref<T>(key: string, fallback: T): T {
  const override = store?.get<T>(PREFIX + key);
  if (override !== undefined && override !== null) {
    return override;
  }
  return vscode.workspace.getConfiguration("urdt-pd").get<T>(key, fallback);
}

export async function setPref(key: string, value: unknown): Promise<void> {
  try {
    await vscode.workspace.getConfiguration("urdt-pd").update(key, value, vscode.ConfigurationTarget.Global);
    await store?.update(PREFIX + key, undefined);
  } catch {
    await store?.update(PREFIX + key, value);
  }
}
