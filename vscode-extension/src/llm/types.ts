import { ProviderId } from "../types";

/** Provider-neutral conversation parts. Each adapter translates these into its own wire format. */
export type ImageData = { mime: string; data: string };

export type Part =
  | { type: "text"; text: string }
  | { type: "image"; mime: string; data: string }
  | { type: "tool_call"; id: string; name: string; args: Record<string, unknown> }
  | { type: "tool_result"; id: string; name: string; text: string; images?: ImageData[]; isError?: boolean }
  /**
   * The provider's own assistant content for a message produced inside the current turn
   * (Claude thinking blocks with signatures, Gemini thought signatures, ...). Replayed unchanged
   * to the same provider so the tool loop stays valid; ignored by every other provider.
   */
  | { type: "raw"; provider: ProviderId; value: unknown };

export interface Msg {
  role: "user" | "assistant";
  parts: Part[];
}

export interface ToolSpec {
  name: string;
  description: string;
  schema: Record<string, unknown>;
}

export interface ParsedCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  /** Set when the model's arguments could not be parsed as JSON. */
  parseError?: string;
}

/** "pause" = the provider paused a long server-side tool turn; send the conversation again to continue. */
export type StopKind = "end" | "tool_use" | "max_tokens" | "refusal" | "pause" | "other";

/** A tool the provider ran on its own servers during the reply (e.g. Claude's web search). */
export interface ServerToolRun {
  id: string;
  name: string;
  input: Record<string, unknown>;
  output: string;
  ok: boolean;
}

export interface ModelResult {
  text: string;
  calls: ParsedCall[];
  stop: StopKind;
  /** Provider-native assistant content for replay inside the same turn. */
  raw?: unknown;
  /** Tools the provider ran server-side (shown in the steps panel). */
  serverTools?: ServerToolRun[];
  /** Model that actually served the reply when the provider reports it (e.g. after a refusal fallback). */
  servedBy?: string;
}

export interface StreamHooks {
  /** Visible answer text as it streams. */
  onText(delta: string): void;
  /** The model started reasoning (no text shown, only a status). */
  onThinking(): void;
  /** The model started writing arguments for a tool call. */
  onToolInput(name: string): void;
  /** The provider started running one of its own server-side tools (e.g. web search). */
  onServerToolStart?(id: string, name: string): void;
}

export interface SystemPrompt {
  /** Identical across turns and engineers: cached by providers that support prompt caching. */
  stable: string;
  /** The answering engineer's skill, references and domain pack. */
  lead: string;
}
