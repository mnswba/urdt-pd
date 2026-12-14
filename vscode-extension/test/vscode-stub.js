// Minimal stand-in for the `vscode` module so extension logic can run under plain Node in tests.
const path = require("path");

const config = {};
const state = { workspaceRoot: null, trusted: true };

class Uri {
  constructor(fsPath, scheme = "file", query = "") {
    this.fsPath = fsPath;
    this.path = fsPath;
    this.scheme = scheme;
    this.query = query;
  }
  static file(p) {
    return new Uri(path.resolve(p));
  }
  static from(o) {
    return new Uri(o.path || "", o.scheme, o.query || "");
  }
  static joinPath(base, ...parts) {
    return new Uri(path.join(base.fsPath, ...parts));
  }
  toString() {
    return `${this.scheme}://${this.fsPath}`;
  }
}

class EventEmitter {
  constructor() {
    this.listeners = [];
    this.event = (fn) => {
      this.listeners.push(fn);
      return { dispose() {} };
    };
  }
  fire(v) {
    this.listeners.forEach((l) => l(v));
  }
  dispose() {}
}

module.exports = {
  __config: config,
  __state: state,
  Uri,
  EventEmitter,
  ConfigurationTarget: { Global: 1, Workspace: 2 },
  ThemeIcon: class {},
  QuickPickItemKind: { Separator: -1 },
  workspace: {
    get workspaceFolders() {
      return state.workspaceRoot ? [{ uri: Uri.file(state.workspaceRoot) }] : undefined;
    },
    get isTrusted() {
      return state.trusted;
    },
    getConfiguration() {
      return {
        get: (key, def) => (key in config ? config[key] : def),
        update: async (key, value) => {
          config[key] = value;
        },
      };
    },
    registerTextDocumentContentProvider: () => ({ dispose() {} }),
    onDidChangeConfiguration: () => ({ dispose() {} }),
    onDidChangeWorkspaceFolders: () => ({ dispose() {} }),
  },
  window: {
    activeTextEditor: undefined,
    showInformationMessage: async () => undefined,
    showWarningMessage: async () => undefined,
    showErrorMessage: async () => undefined,
    showOpenDialog: async () => undefined,
    showQuickPick: async () => undefined,
    setStatusBarMessage: () => ({ dispose() {} }),
  },
  commands: { executeCommand: async () => undefined },
  lm: undefined,
};
