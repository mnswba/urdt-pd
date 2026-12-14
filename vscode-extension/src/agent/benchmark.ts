import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { AuthManager } from "../authManager";
import { McpBridge } from "../mcpBridge";
import { ChatSession, ChatTurn, PROVIDERS, ToolCategory } from "../types";
import { getPrimaryWorkspaceRoot } from "../workspaceReader";
import { runAgentTurn } from "./engine";
import { LessonStore } from "./lessons";
import { ApprovalRequest, PermissionBroker } from "./permissions";
import { routeMessage } from "./router";
import { newId } from "./sessions";
import { DiffPreviewProvider } from "./tools";

/**
 * Live accuracy benchmark: known-answer engineering problems are sent through the connected model
 * with the real tools, and each final "ANSWER:" line is graded against the answer key.
 * Lessons are switched off during the run so the score measures the model and tools themselves.
 */

export interface Problem {
  id: string;
  engineer: string;
  question: string;
  unit: string;
  tolerance_pct: number;
  method: string;
  answer: number;
}

export interface ProblemResult {
  id: string;
  expectedEngineer: string;
  routedTo: string;
  answeredBy: string;
  expected: number;
  got: number | null;
  unit: string;
  correct: boolean;
  usedCalculator: boolean;
  seconds: number;
  error?: string;
}

/** Only read-only tools run during a benchmark; anything that changes the PC is refused. */
class BenchmarkBroker extends PermissionBroker {
  private static readonly SAFE = new Set<ToolCategory>(["solver", "search", "memory-read", "web", "handoff"]);
  constructor() {
    super(() => undefined);
  }
  public async check(req: ApprovalRequest): Promise<{ outcome: "auto" | "denied"; reason?: string }> {
    return BenchmarkBroker.SAFE.has(req.category) ? { outcome: "auto" } : { outcome: "denied", reason: "Not available during the accuracy benchmark." };
  }
}

export function parseAnswer(text: string): number | null {
  const matches = [...text.matchAll(/ANSWER:\s*\**\s*([-+]?(?:\d{1,3}(?:,\d{3})+|\d*)(?:\.\d+)?(?:[eE][-+]?\d+)?)/gi)];
  const raw = matches.length ? matches[matches.length - 1][1].replace(/,/g, "") : "";
  if (!raw || raw === "-" || raw === "+" || raw === ".") {
    return null;
  }
  const v = Number(raw);
  return Number.isFinite(v) ? v : null;
}

export function isCorrect(got: number | null, expected: number, tolPct: number): boolean {
  if (got === null) {
    return false;
  }
  if (tolPct <= 0) {
    return Math.abs(got - expected) < 1e-9;
  }
  return Math.abs(got - expected) <= Math.abs(expected) * (tolPct / 100) + 1e-12;
}

export function loadProblems(extensionPath: string): Problem[] {
  const ws = getPrimaryWorkspaceRoot();
  const candidates = [
    ws ? path.join(ws, "evals", "accuracy", "problems.json") : "",
    path.join(extensionPath, "bundled", "evals", "accuracy", "problems.json"),
    path.resolve(extensionPath, "..", "evals", "accuracy", "problems.json"),
  ].filter((p) => p && fs.existsSync(p));
  if (!candidates.length) {
    throw new Error("The benchmark problem set (evals/accuracy/problems.json) was not found.");
  }
  return (JSON.parse(fs.readFileSync(candidates[0], "utf-8")) as { problems: Problem[] }).problems;
}

export function reportMarkdown(model: string, results: ProblemResult[], previous?: { score: number; date: string }): string {
  const n = results.length;
  const correct = results.filter((r) => r.correct).length;
  const routed = results.filter((r) => r.routedTo === r.expectedEngineer).length;
  const calc = results.filter((r) => r.usedCalculator).length;
  const score = n ? (correct / n) * 100 : 0;
  const byDept = new Map<string, { n: number; ok: number }>();
  for (const r of results) {
    const d = byDept.get(r.expectedEngineer) || { n: 0, ok: 0 };
    d.n++;
    d.ok += r.correct ? 1 : 0;
    byDept.set(r.expectedEngineer, d);
  }
  const lines = [
    `# URDT-PD accuracy benchmark`,
    ``,
    `- Date: ${new Date().toISOString().slice(0, 16).replace("T", " ")}`,
    `- Model: ${model}`,
    `- **Score: ${correct}/${n} correct (${score.toFixed(1)}%)**${previous ? ` (previous run ${previous.date}: ${previous.score.toFixed(1)}%)` : ""}`,
    `- Routed to the owning engineer: ${routed}/${n}`,
    `- Answers that used a verified calculator: ${calc}/${n}`,
    `- Lessons were switched off for this run, so the score reflects the model and tools only.`,
    ``,
    `## By department`,
    `| Engineer | Correct |`,
    `| :--- | :--- |`,
    ...[...byDept.entries()].map(([k, v]) => `| ${k} | ${v.ok}/${v.n} |`),
    ``,
    `## Problems`,
    `| Problem | Expected | Answer | Result | Routed to | Calculator | Time |`,
    `| :--- | ---: | ---: | :---: | :--- | :---: | ---: |`,
    ...results.map(
      (r) =>
        `| ${r.id} | ${r.expected} ${r.unit} | ${r.got === null ? "none" : r.got} | ${r.correct ? "✅" : "❌"} | ${r.routedTo}${r.routedTo !== r.expectedEngineer ? " ⚠️" : ""} | ${r.usedCalculator ? "yes" : "no"} | ${r.seconds.toFixed(0)} s |`
    ),
  ];
  const errs = results.filter((r) => r.error);
  if (errs.length) {
    lines.push("", "## Errors", ...errs.map((r) => `- ${r.id}: ${r.error}`));
  }
  return lines.join("\n") + "\n";
}

export async function runBenchmark(
  context: vscode.ExtensionContext,
  deps: { auth: AuthManager; mcp: McpBridge; lessons?: LessonStore; imagesDir: string }
): Promise<void> {
  let problems: Problem[];
  try {
    problems = loadProblems(context.extensionPath);
  } catch (err) {
    vscode.window.showErrorMessage(`URDT-PD: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  const quick: Problem[] = [];
  for (const p of problems) {
    if (!quick.some((q) => q.engineer === p.engineer)) {
      quick.push(p);
    }
  }
  const pick = await vscode.window.showQuickPick(
    [
      { label: `Quick check: ${quick.length} problems (one per department)`, set: quick },
      { label: `Full benchmark: all ${problems.length} problems`, set: problems },
    ],
    { placeHolder: "Run the URDT-PD accuracy benchmark with your connected AI model" }
  );
  if (!pick) {
    return;
  }
  const conn = deps.auth.getConnection();
  const model = `${PROVIDERS[conn.provider].shortLabel}${conn.model ? " · " + conn.model : ""}`;
  const ok = await vscode.window.showWarningMessage(
    `The benchmark sends ${pick.set.length} engineering problems to ${model}, usually 2–4 requests each, billed to your API key.`,
    { modal: true },
    "Run benchmark"
  );
  if (ok !== "Run benchmark") {
    return;
  }

  const results: ProblemResult[] = [];
  const broker = new BenchmarkBroker();
  const preview = new DiffPreviewProvider();
  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: "URDT-PD accuracy benchmark", cancellable: true },
    async (progress, token) => {
      for (const [i, p] of pick.set.entries()) {
        if (token.isCancellationRequested) {
          break;
        }
        progress.report({ message: `${i + 1}/${pick.set.length}: ${p.id}`, increment: 100 / pick.set.length });
        const route = routeMessage(p.question);
        const userTurn: ChatTurn = {
          id: newId(),
          role: "user",
          content: `${p.question}\n\nShow the key steps briefly. End your reply with one line in exactly this form: ANSWER: <number> ${p.unit}`,
          timestamp: new Date().toISOString(),
        };
        const session: ChatSession = { id: newId(), title: p.id, createdAt: "", updatedAt: "", bookmarked: false, turnCount: 1, turns: [userTurn] };
        const ctrl = new AbortController();
        const sub = token.onCancellationRequested(() => ctrl.abort());
        const started = Date.now();
        try {
          const turn = await runAgentTurn(
            { extensionPath: context.extensionPath, auth: deps.auth, mcp: deps.mcp, broker, preview, imagesDir: deps.imagesDir, lessons: deps.lessons },
            {
              session,
              userTurn,
              userImages: [],
              lead: route.engineer,
              routeReason: route.reason,
              routeNote: `Benchmark problem routed to ${route.engineer.name}.`,
              attachmentBlock: "",
              noLessons: true,
              signal: ctrl.signal,
              onUpdate: () => undefined,
            }
          );
          const got = parseAnswer(turn.content);
          results.push({
            id: p.id,
            expectedEngineer: p.engineer,
            routedTo: route.engineer.name,
            answeredBy: turn.engineerName || route.engineer.name,
            expected: p.answer,
            got,
            unit: p.unit,
            correct: isCorrect(got, p.answer, p.tolerance_pct),
            usedCalculator: turn.verification === "solver",
            seconds: (Date.now() - started) / 1000,
          });
        } catch (err) {
          results.push({
            id: p.id,
            expectedEngineer: p.engineer,
            routedTo: route.engineer.name,
            answeredBy: "",
            expected: p.answer,
            got: null,
            unit: p.unit,
            correct: false,
            usedCalculator: false,
            seconds: (Date.now() - started) / 1000,
            error: err instanceof Error ? err.message : String(err),
          });
        } finally {
          sub.dispose();
        }
      }
    }
  );
  preview.dispose();
  if (!results.length) {
    return;
  }

  // History of scores, so improvement over time is visible.
  const histFile = path.join(context.globalStorageUri.fsPath, "benchmark_history.json");
  let history: Array<{ date: string; model: string; score: number; n: number }> = [];
  try {
    history = JSON.parse(fs.readFileSync(histFile, "utf-8"));
  } catch {
    history = [];
  }
  const previous = [...history].reverse().find((h) => h.model === model && h.n === results.length);
  const score = (results.filter((r) => r.correct).length / results.length) * 100;
  history.push({ date: new Date().toISOString().slice(0, 16).replace("T", " "), model, score, n: results.length });
  fs.mkdirSync(path.dirname(histFile), { recursive: true });
  fs.writeFileSync(histFile, JSON.stringify(history.slice(-100), null, 1));

  const md = reportMarkdown(model, results, previous ? { score: previous.score, date: previous.date } : undefined);
  const ws = getPrimaryWorkspaceRoot();
  let doc: vscode.TextDocument;
  if (ws && vscode.workspace.isTrusted) {
    const file = path.join(ws, "docs", "accuracy", `benchmark-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.md`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, md, "utf-8");
    doc = await vscode.workspace.openTextDocument(file);
  } else {
    doc = await vscode.workspace.openTextDocument({ content: md, language: "markdown" });
  }
  await vscode.window.showTextDocument(doc, { preview: false });

  const failed = results.filter((r) => !r.correct && !r.error);
  if (failed.length && deps.lessons) {
    const learn = await vscode.window.showInformationMessage(
      `Score ${score.toFixed(1)}%. Save ${failed.length} lesson(s) from the wrong answers, so the team uses the right method next time?`,
      "Learn from mistakes",
      "Not now"
    );
    if (learn === "Learn from mistakes") {
      for (const r of failed) {
        const p = pick.set.find((x) => x.id === r.id);
        if (p) {
          deps.lessons.add({
            text: `For problems like "${p.question.slice(0, 140)}${p.question.length > 140 ? "…" : ""}", use: ${p.method}. A previous answer (${r.got ?? "none"} ${p.unit}) was wrong; the checked answer is ${p.answer} ${p.unit}.`,
            topic: p.method.slice(0, 60),
            source: "benchmark",
            engineer: p.engineer,
          });
        }
      }
      vscode.window.showInformationMessage(`URDT-PD saved ${failed.length} lesson(s). Review them with "URDT-PD: Review Learned Lessons".`);
    }
  } else {
    vscode.window.showInformationMessage(`URDT-PD benchmark score: ${score.toFixed(1)}%.`);
  }
}
