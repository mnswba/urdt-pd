# URDT-PD v2.2 — Universal Robotics & Product Development Team (8-Department AI Engineering System)

**URDT-PD v2.2** transforms your AI coding agent (Claude Code, Cursor, VS Code Copilot Agent, OpenAI Codex, Gemini CLI, Antigravity) into a **seasoned 8-department engineering organization** modeled after NASA (`SP-2016-6105`), Boeing V&V, Tesla First-Principles NPI, Dyson CAE/DFMA, Boston Dynamics, and Unitree Robotics.

Instead of a sycophantic chatbot that guesses pinouts or hallucinates mental math, URDT-PD pairs **lean `<60`-line Open Agent Skills with explicit negative routing triggers**, **Plan -> Validate -> Execute gates**, **16 distilled engineering handbooks**, **24 multi-turn veteran dialogue playbooks**, **4 pluggable domain packs**, **persistent cross-session memory (`ADR-xxx`)**, **stale-spec deprecation filters (`archive/` & `STATUS: DEPRECATED`)**, and a **15-tool zero-dependency Python MCP Server**.

---

## System Architecture (`v2.0`)

```mermaid
flowchart TD
    U["Human Builder / Principal Engineer"] --> ORCH["urdt-orchestrator<br/>XY-Problem Detector + 3-Mode Calibrated Candor"]
    ORCH <--> MEM[".urdt/project_state.json<br/>docs/decision_log.md (ADR-xxx)"]
    ORCH --> D1["Dept 1: Systems Eng Lead (P1 + Continuous VVQ)"]
    D1 --> D2["Dept 2: System Architecture & CCB Chair (Gate 2 Freeze)"]
    D2 <-->|"Loop A"| D3["Dept 3: CAD, FEA, Thermal & Isaac Lab 3.0 RL"]
    D2 --> D4["Dept 4: Mechanical DFMA & Tolerance QC (P3A)"]
    D2 --> D5["Dept 5: Electrical, Isolation & Smoke-Free Bring-Up (P3B)"]
    D4 & D5 --> D6["Dept 6: Hard Real-Time Firmware, SysID & ROS 2 (P4)"]
    D6 -->|"Loop B (sysid_params.json)"| D3
    D6 --> D7["Dept 7: QC, 100% RTM & Tier 1-4 Safety V&V (P5)"]
    D7 --> D8["Dept 8: Sustaining, v1.0 Freeze & 5-Why CAPA (P6)"]
    D8 -->|"Loop C (CAPA / ECR)"| D1
    D1 & D2 & D3 & D4 & D5 & D6 & D7 & D8 <--> MCP["15-Tool Deterministic MCP Server<br/>Physics Solvers + PDF/Text Datasheet RAG + Memory"]
    D1 & D2 & D3 & D4 & D5 & D6 & D7 & D8 <--> HOOK["Auto-Verifier Hooks (exit code 2)<br/>comms_log.md | BOM CSV | robot_icd.h/.py"]
```

---

## What's New in URDT-PD v2.0

1. **Conversational Intelligence & Few-Shot Playbooks:**
   - **XY-Problem Detector:** Verifies the underlying physics/mission goal (**X**) before optimizing a user's proposed mechanism (**Y**).
   - **Calibrated Candor (3 Adaptive Modes):** Blunt pushback on uncommitted vague pitches (`vague_pitch`), patient first-principles teaching with analogies (`learning_builder`), and zero-fluff Principal peer execution (`veteran_peer`) — paced strictly to **`<= 3–4` sharp questions per turn**.
   - **Progressive Disclosure (`< 150` lines/skill):** Every `SKILL.md` stays crisp while lazy-loading **16 split reference manuals** (`references/*.md`) and **8 multi-turn dialogue playbooks** (`examples/dialogues.md`).
2. **Persistent Project Memory & Immutable ADRs (`mcp-server/memory.py`):**
   - `.urdt/project_state.json` + `docs/decision_log.md` (`ADR-001..ADR-xxx`) eliminate cross-session agent amnesia.
3. **15-Tool Zero-Dependency MCP Engineering Workbench (`mcp-server/server.py`):**
   - Native `.md`/`.txt`/`.csv`/`.json` datasheet indexing + automatic `.pdf` page-by-page extraction when `pypdf`/`pdfplumber` is installed (`requirements-optional.txt`).
4. **45-Scenario Adversarial Behavioral Benchmark & 6 Golden Evals (`evals/`):**
   - Tests pressure-tested NO-GOs, XY-problems, cross-dept governance, MCP/datasheet discipline, and calibrated mentoring offline (`--dry-run`) or live via Promptfoo / LLM-as-a-Judge (`--live`).
5. **Auto-Running Post-Edit Hooks & 4 Modular Domain Packs (`packs/`):**
   - `.claude/settings.json` (`PostToolUse` -> `verifiers/auto_verify_hook.py`) and `.githooks/pre-commit` block broken `comms_log.md`, BOM caps, or drifted `robot_icd.h`/`.py` immediately with exit code `2`.
6. **Self-Improving Dogfooding Loop & Dual Hardware Examples (`examples/`):**
   - `scripts/capture_regression.py` logs real hardware mistakes to `docs/dogfooding_log.md` and appends permanent regression tests to `evals/behavioral_scenarios.json`.
   - Includes **two verified projects**: `examples/quadruped-sub30cm/` (12-DOF QDD quadruped) and `examples/smart-thermal-enclosure/` (60W IP65 active-cooled edge IoT enclosure).

---

## 15 Deterministic MCP Tools Reference (`mcp-server/server.py`)

| # | MCP Tool Name | Module | Deterministic Engineering Function |
| :-: | :--- | :--- | :--- |
| 1 | `calc_cantilever_stress` | `solvers.py` | Shigley bending stress $\sigma = 6FL/(bh^2)$, FoS (`>=2.0`), and `0.45x` FDM Z-layer delamination penalty. |
| 2 | `calc_thermal_i2r` | `solvers.py` | Incropera steady-state $I^2R$ copper/trace Joule heating rise & thermal margin vs ceiling. |
| 3 | `calc_convection_heatsink` | `solvers.py` | Natural/forced convection heatsink $R_{th} = 1/(\eta h A)$, steady-state temp, and required fin area (`m^2`). |
| 4 | `calc_battery_runtime` | `solvers.py` | LiPo/Li-ion `80%` DoD runtime, `80%` C-rate burst check, and landing regen capacitor peak voltage clamp. |
| 5 | `check_voltage_safety` | `solvers.py` | Over-voltage `NO-GO` guard between DC source/regen rail and sensitive logic/compute load. |
| 6 | `check_can_bandwidth` | `solvers.py` | ISO 11898-2 / TI `SLLA270` bus utilization (`<=50%` target) & wire round-trip time across parallel CAN buses. |
| 7 | `calc_ipc2221_ampacity` | `solvers.py` | IPC-2221B PCB trace width (`mm`/`mils`), AWG harness wire gauge, and round-trip voltage drop $V = IR$. |
| 8 | `calc_motor_sizing` | `solvers.py` | Required joint torque (gravity/G-impact + inertial), reflected rotor inertia $I_m N^2$, power, and `>=1.25x` margin. |
| 9 | `calc_tolerance_stackup` | `solvers.py` | 1D Worst-Case and statistical `3-sigma RSS` tolerance stack-up for press-fits, shims, and O-ring glands. |
| 10 | `rollup_bom_budget` | `solvers.py` | Audits BOM CSV for missing exact model numbers/backups and verifies subtotal + `25%` contingency vs budget cap. |
| 11 | `search_urdt_knowledge` | `solvers.py` | BM25-weighted search across all 16 department reference handbooks, 4 domain packs, and `CLAUDE.md`. |
| 12 | `search_datasheets` | `datasheets.py` | Local `/datasheets/` & `/private_library/` indexer (stdlib text/MD/CSV/JSON + automatic `.pdf` page extraction). |
| 13 | `get_project_state` | `memory.py` | Loads `.urdt/project_state.json`, recent `ADR-xxx` decisions, and `OPEN` tickets in `docs/comms_log.md`. |
| 14 | `update_project_state` | `memory.py` | Validates schema/phase/mode and updates `.urdt/project_state.json` with UTC ISO-8601 timestamps. |
| 15 | `log_decision` | `memory.py` | Appends numbered `ADR-xxx` Architecture Decision Records to `docs/decision_log.md` with duplicate protection. |

---

## Modular Domain Packs (`packs/`)

Set `"domain_pack"` in `.urdt/project_state.json` (or mention your domain) to lazy-load specialized formulas, gate checklists, and domain `NO-GO` traps:
- **`packs/pack-legged-robotics/PACK.md`** — QDD reflected inertia, Jacobian foot force, crouch $I^2R$ heating, Isaac Lab 3.0 (`PhysX`/`Newton`), Bench SysID (`Loop B`), gantry safety.
- **`packs/pack-uav-drones/PACK.md`** — Thrust-to-weight (`>=2:1`), momentum hover power, prop tip Mach (`<=0.65`), active-braking ESC spikes, RF failsafe, props-off Tier-1 law.
- **`packs/pack-consumer-iot/PACK.md`** — Duty-cycled `µA` sleep budgets, `IEC 62368-1` touch temps, O-ring IP65/67 compression, Faraday-cage RF antenna keep-out, ESD TVS protection.
- **`packs/pack-thermal-systems/PACK.md`** — TIM bond-line resistance, sensible $\dot{m} c_p \Delta T$ & LMTD heat exchangers, Darcy-Weisbach pump curves, galvanic corrosion NO-GOs, additive TPMS depowdering.

---

## Quick Install, Git Hooks & Verification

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

## Meet Your 8 Veteran Engineers (v2.2 Frontstage / Backstage)

| Phase | Engineer | Specialty |
| :---: | :--- | :--- |
| **P1 + All** | 🧭 **ROBIN** (`urdt-dept1-systems`) | Systems Engineering Lead — Budget, ConOps, SMART `REQ-xxx`, NO-GO Gatekeeper |
| **P2 + All** | 🏗️ **NASH** (`urdt-dept2-architecture`) | System Architecture & CCB Chair — Block Diagrams, REP-103, ICDs, DFMEA, Gate 2 |
| **P2** | 📐 **ABDUL** (`urdt-dept3-cad-sim`) | CAD & Simulation Engineer — Shigley FEA, Thermal/CFD, Motor Sizing, Isaac Lab 3.0 |
| **P3A** | 🔧 **LEO** (`urdt-dept4-mechanical`) | Mechanical Engineer — DFMA, FDM Fiber Orientation, Tolerances, Shop Assembly |
| **P3B** | ⚡ **ALAN** (`urdt-dept5-electrical`) | Electrical & Power Engineer — Internet+Local Datasheets, Isolation, Regen, CAN, Bring-Up |
| **P4** | 💻 **WADE** (`urdt-dept6-firmware-sw`) | Firmware & Software Engineer — Real-Time C++, 40 ms Watchdog, SysID, ROS 2 / ONNX |
| **P5 + Early** | 🛡️ **MANDY** (`urdt-dept7-qc-test`) | QC & Test Engineer — Early `VVQ`, Tier 1–4 Safety Tests, Telemetry CSV Grading |
| **P6** | 🚀 **Dr. DU** (`urdt-dept8-sustaining`) | Sustaining & Ops Lead — `v1.0` Freeze, 1-Page Pre-Flight SOPs, Spares, 5-Why CAPA |

> **Frontstage vs. Backstage:** All MCP solvers, web datasheet lookups, verifiers, and file writes run silently backstage. On the frontstage, the team welcomes you once (`welcomed: false -> true`), then speaks directly as **ROBIN, NASH, ABDUL, LEO, ALAN, WADE, MANDY, and Dr. DU** using short, clear tables and diagrams.

---

## Install & Run the VS Code Extension UI (`F5` / `.vsix` / Marketplace)

`vscode-extension/` contains the **URDT-PD** VS Code extension (`mnswba.urdt-pd v0.9.0`): an AI agent chat in the Activity Bar sidebar, laid out like Claude Code.
- **One chat view.** Session history, bookmarks and new session are in the view's title bar. The attach button, engineer picker, model picker and permission mode sit under the chat box.
- **The owner answers.** Each question is routed to the engineer whose department owns it, with an in-chat hand-over when needed.
- **Clean, checkable answers.** The reply shows the result; every tool call (with inputs and outputs) sits in a collapsed steps line, and replies with numbers say whether a calculator tool produced them.
- **Web search and image generation** built in, with Tier 1-4 source ranking and research-paper search (OpenAlex, arXiv).
- **Verified calculators** with independent cross-checks, a material reference table and a reference library for your own books and standards (page citations).
- **Professional process:** requirements baseline and engineering change packages, intake interviews, verification gate, root-cause debugging and independent design reviews.
- **Connects real tools:** external MCP servers for KiCad, build123d, FreeCAD, parts search and more.
- **Works in any AI tool:** `python scripts/urdt_install.py --target <project> --tools all` sets up Claude Code, Copilot, Cursor, Codex, Gemini CLI and Antigravity.
- **Measures and improves itself:** a 34-problem accuracy benchmark and lessons learned from your corrections.
- **Works on the PC with approval.** It can read and write files, run commands and scripts, open installed software, take screenshots, and control the mouse and keyboard on Windows.
- **Models.** Claude, OpenAI, Gemini, OpenRouter, Ollama or VS Code's built-in models, all with native tool calling and streaming.

It also registers a cross-OS `McpServerDefinitionProvider` with all 15 MCP tools for Copilot agent mode. See [vscode-extension/README.md](vscode-extension/README.md) for details.

```bash
cd vscode-extension
npm install
npm test                 # Typecheck + offline tests (routing, tools, permissions, a simulated Claude tool loop)
npm run package          # Bundles assets, typechecks, runs esbuild, and builds urdt-pd-0.9.0.vsix

# Install the local VSIX directly into VS Code:
code --install-extension urdt-pd-0.9.0.vsix
```

- **Debug in VS Code (`F5`):** Open `vscode-extension/` in VS Code, run `npm run bundle-assets && npm run compile`, and press **`F5`** to launch an Extension Development Host with the **URDT-PD Team** icon active in the Activity Bar.
- **Agent Plugins 1.0 Manifest:** Root `plugin.json` also exposes `skills/` and `.mcp.json` directly for Agent Plugin marketplaces.
