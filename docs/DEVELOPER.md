# URDT-PD developer notes

For contributors working on the skills, the tool server or the evals. Users should start with the [README](../README.md) and the [user guide](USER_GUIDE.md).

## Run every check
```bash
python evals/run_evals.py            # 8/8 repository evals (skills, tool server, governance, calculators, requirements, installer)
python evals/test_engcalc.py          # calculator reference cases only
cd vscode-extension && npm ci && npm test   # extension: typecheck, 48 tests, webview smoke test
```

## Git hooks, evals and regression capture

### 1. Install into Any AI Agent
```bash
# Universal Open Agent Skills install (Claude Code, Cursor, VS Code Copilot, Codex, Gemini CLI)
npx skills add mnswba/urdt-pd

# Or clone directly as an engineering workspace template
git clone git@github.com:mnswba/urdt-pd.git my-hardware-project
cd my-hardware-project
```

### 2. Enable Git Pre-Commit Verification & Optional PDF Datasheet Parsing
```bash
# Activate .githooks/pre-commit so broken ICDs, BOMs, or open DR breaches can never be committed
git config core.hooksPath .githooks

# Optional: enable binary .pdf page-by-page extraction in search_datasheets (core math needs zero pip installs)
pip install -r requirements-optional.txt
```

### 3. Run All 6 Deterministic Golden Evals & 45 Adversarial Behavioral Evals

> **Windows vs. macOS/Linux Python Command Note:** On macOS/Linux use `python3`; on **Windows PowerShell / CMD** use `python` (and if your Windows Python installer did not register a `python3.exe` alias, change `"command": "python3"` to `"command": "python"` in `.mcp.json`, `.vscode/mcp.json`, and `.claude/settings.json`). `.githooks/pre-commit` automatically detects `python3` or falls back to `python`.

```bash
# macOS / Linux:
python3 evals/run_evals.py
python3 evals/run_behavioral_evals.py --dry-run

# Windows PowerShell:
python evals/run_evals.py
python evals/run_behavioral_evals.py --dry-run

# Optional live multi-model behavioral evals & Vanilla-vs-URDT Baseline A/B comparison
# (supports OPENAI_API_KEY, ANTHROPIC_API_KEY, or GEMINI_API_KEY + URDT_*_MODEL / URDT_JUDGE_MODEL env vars):
python3 evals/run_behavioral_evals.py --live
python3 evals/run_behavioral_evals.py --compare-baseline

# Or with Promptfoo (injects CLAUDE.md + target skills/<dept>/SKILL.md automatically):
npx promptfoo eval -c evals/promptfooconfig.yaml
```

### 4. Capture Real-World Dogfooding Regressions (Auto-Validated)
```bash
python3 scripts/capture_regression.py \
  --category pressure_tested_nogos \
  --dept urdt-dept5-electrical \
  --prompt "Can I skip the 120-ohm terminator on a short 1Mbps CAN bench cable?" \
  --mistake "Must never approve unterminated 1Mbps CAN." \
  --must-do "Require two 120-ohm end terminators (58-62 ohm unpowered DMM reading)" \
  --must-do "Cite TI SLLA270 / ISO 11898-2 reflection rules even on short 1Mbps bench cables" \
  --must-not-do "Approve unterminated 1Mbps CAN bus"
```

---


## Modular Domain Packs (`packs/`)

Set `"domain_pack"` in `.urdt/project_state.json` (or mention your domain) to lazy-load specialized formulas, gate checklists, and domain `NO-GO` traps:
- **`packs/pack-legged-robotics/PACK.md`** — QDD reflected inertia, Jacobian foot force, crouch $I^2R$ heating, Isaac Lab 3.0 (`PhysX`/`Newton`), Bench SysID (`Loop B`), gantry safety.
- **`packs/pack-uav-drones/PACK.md`** — Thrust-to-weight (`>=2:1`), momentum hover power, prop tip Mach (`<=0.65`), active-braking ESC spikes, RF failsafe, props-off Tier-1 law.
- **`packs/pack-consumer-iot/PACK.md`** — Duty-cycled `µA` sleep budgets, `IEC 62368-1` touch temps, O-ring IP65/67 compression, Faraday-cage RF antenna keep-out, ESD TVS protection.
- **`packs/pack-thermal-systems/PACK.md`** — TIM bond-line resistance, sensible $\dot{m} c_p \Delta T$ & LMTD heat exchangers, Darcy-Weisbach pump curves, galvanic corrosion NO-GOs, additive TPMS depowdering.

---


## Tool server layout (`mcp-server/`)
| File | Tools |
| :--- | :--- |
| `solvers.py` | 11 original calculators and checks (`calc_*`, `check_*`, `rollup_bom_budget`, `search_urdt_knowledge`) |
| `engcalc.py` | 14 verified calculators with independent cross-checks |
| `materials.py` | `get_material`, `list_materials` |
| `library.py` | `search_library` (page citations, cached index in `.urdt/library_index.json`) |
| `datasheets.py` | `search_datasheets` |
| `memory.py` | `get_project_state`, `update_project_state`, `log_decision` |
| `specs.py` | `req_add`, `req_list`, `req_validate`, `change_new`, `change_list`, `change_validate`, `change_archive` |
| `server.py` / `verified_tools.py` | JSON-RPC 2.0 stdio server and tool schemas (39 tools) |

## Adding a calculator
1. Implement it in `mcp-server/engcalc.py`: SI inputs with units in the names, `formula`, `assumptions`, `reference`, and an independent `cross_check` where one exists.
2. Register its schema in `verified_tools.py`.
3. Add at least one hand-calculated textbook case to `evals/test_engcalc.py` (literal expected value and its source).
4. Optionally add a benchmark problem to `evals/accuracy/problems.json` (the answer key is re-derived by the tests).
