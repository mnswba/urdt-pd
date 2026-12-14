import { ChatSession, ChatTurn, ENGINEERS } from "../types";
import type { TurnDeps, TurnInput } from "./engine";
import { ReadOnlyBroker } from "./permissions";
import { newId } from "./sessions";

/**
 * Independent design review: each reviewer is a separate agent run with fresh context (no access to
 * the lead's reasoning), the reviewer's own department skill, read-only tools and the calculators.
 * Reviewers run in parallel and return findings tables, which go back to the lead engineer.
 */

type RunTurn = (deps: TurnDeps, input: TurnInput) => Promise<ChatTurn>;

export function countFindings(text: string): { blocker: number; major: number; minor: number } {
  const rows = text.split("\n").filter((l) => /^\s*\|/.test(l));
  const count = (re: RegExp) => rows.filter((r) => re.test(r)).length;
  return { blocker: count(/\bBLOCKER\b/i), major: count(/\bMAJOR\b/i), minor: count(/\bMINOR\b/i) };
}

export async function runDesignReview(
  args: { material?: unknown; reviewers?: unknown; focus?: unknown },
  deps: TurnDeps,
  lead: string,
  signal: AbortSignal,
  runTurn: RunTurn,
  onProgress: (status: string) => void
): Promise<{ ok: boolean; text: string }> {
  const material = String(args.material || "").slice(0, 30_000);
  if (!material.trim()) {
    return { ok: false, text: "Give the material to review." };
  }
  const names = (Array.isArray(args.reviewers) ? args.reviewers.map(String) : [])
    .map((n) => ENGINEERS.find((e) => e.name.toUpperCase() === n.toUpperCase()))
    .filter((e, i, arr): e is (typeof ENGINEERS)[number] => Boolean(e) && arr.indexOf(e) === i && e!.name !== lead)
    .slice(0, 4);
  if (names.length < 1) {
    return { ok: false, text: "Name 2-4 reviewers other than yourself (e.g. ABDUL, LEO, ALAN, MANDY)." };
  }
  onProgress(`Independent review by ${names.map((n) => n.name).join(", ")}…`);
  const broker = new ReadOnlyBroker();
  const focus = args.focus ? `\nFocus: ${String(args.focus)}` : "";
  const results = await Promise.all(
    names.map(async (eng) => {
      const userTurn: ChatTurn = {
        id: newId(),
        role: "user",
        timestamp: new Date().toISOString(),
        content:
          `INDEPENDENT DESIGN REVIEW. Review the material below for your own department only (${eng.role}). ` +
          `Do not redesign it and do not trust its numbers: re-check important numbers with the calculators. ` +
          `Report only real problems.${focus}\n\nMATERIAL:\n${material}\n\n` +
          `Answer with one Markdown table: | Severity | Issue | Evidence | Fix |, where Severity is BLOCKER (must fix before the gate), MAJOR or MINOR. ` +
          `If you find nothing, write "No findings" and list what you checked.`,
      };
      const session: ChatSession = { id: newId(), title: "review", createdAt: "", updatedAt: "", bookmarked: false, turnCount: 1, turns: [userTurn] };
      try {
        const turn = await runTurn(
          { ...deps, broker, lessons: deps.lessons },
          {
            session,
            userTurn,
            userImages: [],
            lead: eng,
            routeReason: "independent review",
            routeNote: `Independent reviewer: ${eng.name}.`,
            attachmentBlock: "",
            signal,
            maxRounds: 8,
            noReview: true,
            onUpdate: () => undefined,
          }
        );
        const tools = (turn.tools || []).filter((t) => t.ok && !t.running).map((t) => t.name);
        return { eng, text: turn.content.trim(), tools };
      } catch (err) {
        return { eng, text: `Review failed: ${err instanceof Error ? err.message : String(err)}`, tools: [] as string[] };
      }
    })
  );
  const total = { blocker: 0, major: 0, minor: 0 };
  const sections = results.map((r) => {
    const c = countFindings(r.text);
    total.blocker += c.blocker;
    total.major += c.major;
    total.minor += c.minor;
    return `### ${r.eng.icon} ${r.eng.name} (${r.eng.role})${r.tools.length ? ` · checked with: ${[...new Set(r.tools)].join(", ")}` : ""}\n${r.text}`;
  });
  const verdict = total.blocker ? "NO-GO until the BLOCKER findings are fixed" : total.major ? "GO with fixes (MAJOR findings open)" : "GO";
  return {
    ok: true,
    text: `Independent review: ${total.blocker} blocker, ${total.major} major, ${total.minor} minor → ${verdict}.\n\n${sections.join("\n\n")}`,
  };
}
