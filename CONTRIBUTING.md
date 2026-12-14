# Contributing to URDT-PD

Thank you for helping build an AI engineering team that people can trust. Contributions of every size are welcome.

## The most valuable contributions
1. **Wrong answers.** Open a *Wrong answer* issue with the question, the reply (or the steps panel) and the correct result with its source. Every confirmed mistake becomes a test or a benchmark problem.
2. **Calculators.** Add one to `mcp-server/engcalc.py` with SI inputs (units in the argument names), `formula`, `assumptions`, `reference` and an independent `cross_check` where one exists. Add at least one hand-calculated textbook case to `evals/test_engcalc.py`. See [docs/DEVELOPER.md](docs/DEVELOPER.md#adding-a-calculator).
3. **Benchmark problems.** Add known-answer problems from your field to `evals/accuracy/problems.json` (question with all data, unit, tolerance, method, and a `check` that recomputes the answer).
4. **Domain packs and skills.** Packs live in `packs/`, skills in `skills/`; keep each `SKILL.md` under 60 lines with "Use when … Do NOT use for … route to …" in its description.
5. **Tool-server set-ups.** If a KiCad, CAD, simulation or parts MCP server works well with URDT-PD, share the configuration and what you tested.

## Before you open a pull request
```bash
python evals/run_evals.py                      # must print 8/8
cd vscode-extension && npm ci && npm test      # must pass
```
- Keep pull requests focused: one calculator, one fix or one feature.
- Never commit API keys, personal data or generated `.vsix` files.
- New numbers in skills or docs need a source (standard, datasheet, textbook or peer-reviewed paper).

## Code of conduct
Be kind, be specific, assume good intent. Engineering disagreements are settled with evidence: a calculation, a test or a cited source.
