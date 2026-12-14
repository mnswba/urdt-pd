import * as vscode from "vscode";
import { PROVIDER_IDS, PROVIDERS, ProviderId } from "./types";

const SECRET_PREFIX = "urdt-pd.apikey.";

export interface ModelConnection {
  provider: ProviderId;
  model: string;
  ollamaBaseUrl: string;
}

export interface ProviderStatus {
  provider: ProviderId;
  hasKey: boolean;
  maskedKey: string;
}

function cfg(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration("urdt-pd");
}

export function isProviderId(raw: unknown): raw is ProviderId {
  return typeof raw === "string" && (PROVIDER_IDS as ReadonlyArray<string>).includes(raw);
}

function maskKey(key: string): string {
  if (!key) {
    return "";
  }
  return key.length > 10 ? `${key.slice(0, 5)}••••${key.slice(-4)}` : "••••••••";
}

/**
 * Provider / model selection lives in VS Code settings (`urdt-pd.aiProvider`, `urdt-pd.aiModel`,
 * `urdt-pd.ollamaBaseUrl`). API keys live EXCLUSIVELY in encrypted `context.secrets`.
 */
export class AuthManager {
  constructor(private readonly context: vscode.ExtensionContext) {}

  public getConnection(): ModelConnection {
    const rawProvider = cfg().get<string>("aiProvider", "vscode-lm");
    const provider: ProviderId = isProviderId(rawProvider) ? rawProvider : "vscode-lm";
    const model = (cfg().get<string>("aiModel", "") || "").trim() || PROVIDERS[provider].defaultModel;
    const ollamaBaseUrl = (cfg().get<string>("ollamaBaseUrl", "http://localhost:11434") || "http://localhost:11434")
      .trim()
      .replace(/\/+$/, "");
    return { provider, model, ollamaBaseUrl };
  }

  public async saveConnection(provider: ProviderId, model: string, ollamaBaseUrl?: string): Promise<void> {
    const target = vscode.ConfigurationTarget.Global;
    await cfg().update("aiProvider", provider, target);
    await cfg().update("aiModel", model.trim(), target);
    if (ollamaBaseUrl !== undefined && ollamaBaseUrl.trim()) {
      await cfg().update("ollamaBaseUrl", ollamaBaseUrl.trim().replace(/\/+$/, ""), target);
    }
  }

  public async getApiKey(provider: ProviderId): Promise<string> {
    if (PROVIDERS[provider].authKind !== "apikey") {
      return "";
    }
    const stored = (await this.context.secrets.get(SECRET_PREFIX + provider)) || "";
    return stored.trim();
  }

  public async saveApiKey(provider: ProviderId, key: string): Promise<void> {
    const trimmed = key.trim();
    if (!trimmed) {
      await this.context.secrets.delete(SECRET_PREFIX + provider);
      return;
    }
    await this.context.secrets.store(SECRET_PREFIX + provider, trimmed);
  }

  /** Keys for optional tool services (for example "brave" for Brave Search). Stored encrypted like provider keys. */
  public async getToolKey(name: string): Promise<string> {
    return ((await this.context.secrets.get(SECRET_PREFIX + "tool." + name)) || "").trim();
  }

  public async saveToolKey(name: string, key: string): Promise<void> {
    const trimmed = key.trim();
    if (trimmed) {
      await this.context.secrets.store(SECRET_PREFIX + "tool." + name, trimmed);
    } else {
      await this.context.secrets.delete(SECRET_PREFIX + "tool." + name);
    }
  }

  public async getStatuses(): Promise<Record<ProviderId, ProviderStatus>> {
    const out = {} as Record<ProviderId, ProviderStatus>;
    for (const pid of PROVIDER_IDS) {
      const key = await this.getApiKey(pid);
      out[pid] = { provider: pid, hasKey: Boolean(key), maskedKey: maskKey(key) };
    }
    return out;
  }
}
