import * as crypto from "crypto";
import * as vscode from "vscode";
import { ChatSession, ChatTurn, SessionMeta } from "../types";

const INDEX_KEY = "urdt-pd.sessions.index.v1";
const SESSION_PREFIX = "urdt-pd.session.v1.";
const CURRENT_KEY = "urdt-pd.sessions.current.v1";
const LEGACY_HISTORY_KEY = "urdt-pd.chatHistory.v040";
const MAX_TURNS_STORED = 400;

export function newId(): string {
  return crypto.randomBytes(6).toString("hex");
}

export function titleFrom(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > 60 ? t.slice(0, 59) + "…" : t || "New session";
}

/**
 * Chat sessions per workspace (VS Code workspaceState). The index holds lightweight metadata
 * for the history list; each session's turns live under their own key.
 */
export class SessionStore {
  private index: SessionMeta[];

  constructor(private readonly state: vscode.Memento) {
    this.index = state.get<SessionMeta[]>(INDEX_KEY, []);
    this.migrateLegacy();
  }

  private migrateLegacy(): void {
    const legacy = this.state.get<ChatTurn[]>(LEGACY_HISTORY_KEY);
    if (!legacy || legacy.length === 0 || this.index.length > 0) {
      return;
    }
    const firstUser = legacy.find((t) => t.role === "user");
    const s: ChatSession = {
      id: newId(),
      title: titleFrom(firstUser?.content || "Earlier chat"),
      createdAt: legacy[0]?.timestamp || new Date().toISOString(),
      updatedAt: legacy[legacy.length - 1]?.timestamp || new Date().toISOString(),
      bookmarked: false,
      turnCount: legacy.length,
      turns: legacy,
    };
    this.save(s);
    void this.state.update(CURRENT_KEY, s.id);
  }

  public list(): SessionMeta[] {
    return [...this.index].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public get(id: string): ChatSession | undefined {
    const meta = this.index.find((m) => m.id === id);
    if (!meta) {
      return undefined;
    }
    const stored = this.state.get<ChatSession>(SESSION_PREFIX + id);
    return stored ? { ...stored, ...meta, turns: stored.turns || [] } : { ...meta, turns: [] };
  }

  public currentId(): string | undefined {
    return this.state.get<string>(CURRENT_KEY);
  }

  public setCurrent(id: string): void {
    void this.state.update(CURRENT_KEY, id);
  }

  public create(): ChatSession {
    const now = new Date().toISOString();
    return { id: newId(), title: "New session", createdAt: now, updatedAt: now, bookmarked: false, turnCount: 0, turns: [] };
  }

  /** Empty sessions are never written, so "New session" does not litter the history list. */
  public save(s: ChatSession): void {
    if (s.turns.length === 0) {
      return;
    }
    s.turns = s.turns.slice(-MAX_TURNS_STORED);
    s.turnCount = s.turns.length;
    const meta: SessionMeta = {
      id: s.id,
      title: s.title,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      bookmarked: s.bookmarked,
      turnCount: s.turnCount,
      lastEngineer: s.lastEngineer,
    };
    const i = this.index.findIndex((m) => m.id === s.id);
    if (i >= 0) {
      this.index[i] = meta;
    } else {
      this.index.push(meta);
    }
    void this.state.update(INDEX_KEY, this.index);
    void this.state.update(SESSION_PREFIX + s.id, s);
  }

  public rename(id: string, title: string): void {
    const s = this.get(id);
    if (s) {
      s.title = title.trim() || s.title;
      this.save(s);
    }
  }

  public delete(id: string): void {
    this.index = this.index.filter((m) => m.id !== id);
    void this.state.update(INDEX_KEY, this.index);
    void this.state.update(SESSION_PREFIX + id, undefined);
  }
}
