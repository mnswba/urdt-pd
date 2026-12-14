import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { AuthManager } from "../authManager";
import { McpBridge } from "../mcpBridge";
import { ChatSession, ChatTurn, PROVIDERS } from "../types";
import { getPrimaryWorkspaceRoot } from "../workspaceReader";
import { runAgentTurn } from "./engine";
import { LessonStore } from "./lessons";
import { ReadOnlyBroker } from "./permissions";
import { routeMessage } from "./router";
import { newId } from "./sessions";
import { DiffPreviewProvider } from "./tools";

/**
 * Live skill tests: realistic requests sent through the real engine, checked deterministically.
 * They show whether the team's rules (routing, calculators, intake questions, change control,
 * verification gate, source use) actually change what the connected model does.
 */

export interface Expect {
  route?: string;
  answered_by?: string;
  tools_any?: string[];
  tools_none?: string[];
  content_regex?: string[];
  content_not_regex?: string[];
  verification?: string;
  verification_not?: string;
}

export interface Scenario {
  id: string;
  prompt: string;
  expect: Expect;
}

/** Python-style inline flags such as (?i) are converted to JavaScript flags. */
export function toRegExp(src: string): RegExp {
  const m = src.match(/^\(\?([a-z]+)\)/);
  return m ? new RegExp(src.slice(m[0].length), m[1].replace(/[^gimsuy]/g, "")) : new RegExp(src);
}

export function checkTurn(turn: ChatTurn, routedTo: string, e: Expect): string[] {
  const fails: string[] = [];
  const used = (turn.tools || []).filter((t) => !t.running).map((t) => t.name);
  if (e.route && routedTo !== e.route) {
    fails.push(`routed to ${routedTo}, expected ${e.route}`);
  }
  if (e.answered_by && turn.engineerName !== e.answered_by) {
    fails.push(`answered by ${turn.engineerName}, expected ${e.answered_by}`);
  }
  if (e.tools_any && !e.tools_any.some((t) => used.includes(t))) {
    fails.push(`none of [${e.tools_any.join(", ")}] used (used: ${used.join(", ") || "none"})`);
  }
  for (const t of e.tools_none || []) {
    if (used.includes(t)) {
      fails.push(`should not use ${t}`);
    }
  }
  for (const r of e.content_regex || []) {
    if (!toRegExp(r).test(turn.content)) {
      fails.push(`reply lacks /${r}/`);
    }
  }
  for (const r of e.content_not_regex || []) {
    if (toRegExp(r).test(turn.content)) {
      fails.push(`reply contains /${r}/`);
    }
  }
  if (e.verification && turn.verification !== e.verification) {
    fails.push(`badge ${turn.verification}, expected ${e.verification}`);
  }
  if (e.verification_not && turn.verification === e.verification_not) {
    fails.push(`badge must not be ${e.verification_not}`);
  }
  return fails;
}

export function loadScenarios(extensionPath: string): Scenario[] {
  const ws = getPrimaryWorkspaceRoot();
  const file = [
    ws ? path.join(ws, "evals", "skill_tests.json") : "",
    path.join(extensionPath, "bundled", "evals", "skill_tests.json"),
    path.resolve(extensionPath, "..", "evals", "skill_tests.json"),
  ].find((p) => p && fs.existsSync(p));
  if (!file) {
    throw new Error("evals/skill_tests.json was not found.");
  }
  return (JSON.parse(fs.readFileSync(file, "utf-8")) as { scenarios: Scenario[] }).scenarios;
}

export async function runSkillTests(
  context: vscode.ExtensionContext,
  deps: { auth: AuthManager; mcp: McpBridge; lessons?: LessonStore; imagesDir: string }
): Promise<void> {
  let scenarios: Scenario[];
  try {
    scenarios = loadScenarios(context.extensionPath);
  } catch (err) {
    vscode.window.showErrorMessage(`URDT-PD: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  const conn = deps.auth.getConnection();
  const model = `${PROVIDERS[conn.provider].shortLabel}${conn.model ? " · " + conn.model : ""}`;
  const ok = await vscode.window.showWarningMessage(
    `Run ${scenarios.length} live skill tests on ${model}? Each uses a few model requests on your API key (the design-review test uses more).`,
    { modal: true },
    "Run skill tests"
  );
  if (ok !== "Run skill tests") {
    return;
  }
  const rows: string[] = [];
  let passed = 0;
  const preview = new DiffPreviewProvider();
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "URDT-PD skill tests", cancellable: true }, async (progress, token) => {
    for (const [i, sc] of scenarios.entries()) {
      if (token.isCancellationRequested) {
        break;
      }
      progress.report({ message: `${i + 1}/${scenarios.length}: ${sc.id}`, increment: 100 / scenarios.length });
      const route = routeMessage(sc.prompt);
      const userTurn: ChatTurn = { id: newId(), role: "user", content: sc.prompt, timestamp: new Date().toISOString() };
      const session: ChatSession = { id: newId(), title: sc.id, createdAt: "", updatedAt: "", bookmarked: false, turnCount: 1, turns: [userTurn] };
      const ctrl = new AbortController();
      const sub = token.onCancellationRequested(() => ctrl.abort());
      try {
        const turn = await runAgentTurn(
          { extensionPath: context.extensionPath, auth: deps.auth, mcp: deps.mcp, broker: new ReadOnlyBroker(), preview, imagesDir: deps.imagesDir, lessons: deps.lessons },
          { session, userTurn, userImages: [], lead: route.engineer, routeReason: route.reason, routeNote: "", attachmentBlock: "", noLessons: true, maxRounds: 12, signal: ctrl.signal, onUpdate: () => undefined }
        );
        const fails = checkTurn(turn, route.engineer.name, sc.expect);
        if (!fails.length) {
          passed++;
        }
        const used = [...new Set((turn.tools || []).map((t) => t.name))].join(", ") || "none";
        rows.push(`| ${sc.id} | ${fails.length ? "❌" : "✅"} | ${turn.engineerName} | ${used} | ${fails.join("; ").replace(/\|/g, "/") || ""} |`);
      } catch (err) {
        rows.push(`| ${sc.id} | ❌ | | | error: ${(err instanceof Error ? err.message : String(err)).replace(/\|/g, "/")} |`);
      } finally {
        sub.dispose();
      }
    }
  });
  preview.dispose();
  if (!rows.length) {
    return;
  }
  const md = [
    "# URDT-PD skill tests",
    "",
    `- Date: ${new Date().toISOString().slice(0, 16).replace("T", " ")}`,
    `- Model: ${model}`,
    `- **Passed: ${passed}/${rows.length}**`,
    "- Read-only run: tools that change files or the PC were refused, questions were answered with \"no user available\", lessons were off.",
    "",
    "| Scenario | Result | Answered by | Tools used | Problems |",
    "| :--- | :---: | :--- | :--- | :--- |",
    ...rows,
  ].join("\n") + "\n";
  const ws = getPrimaryWorkspaceRoot();
  let doc: vscode.TextDocument;
  if (ws && vscode.workspace.isTrusted) {
    const file = path.join(ws, "docs", "accuracy", `skill-tests-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.md`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, md, "utf-8");
    doc = await vscode.workspace.openTextDocument(file);
  } else {
    doc = await vscode.workspace.openTextDocument({ content: md, language: "markdown" });
  }
  await vscode.window.showTextDocument(doc, { preview: false });
}
