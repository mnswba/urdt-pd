<div align="center">

<img src="docs/media/urdt-icon.png" alt="URDT-PD logo: a 3D gear with URDT" width="180">

# URDT-PD

### An AI engineering team for building physical products

**Eight complete engineering departments taking your product from scratch to field testing, powered by an AI agent brain.**
Works in VS Code, Claude Code, GitHub Copilot, Cursor, Codex, Gemini CLI and Antigravity.

![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)
![Extension 0.9.2](https://img.shields.io/badge/VS%20Code%20extension-0.9.2-007ACC.svg)
![39 engineering tools](https://img.shields.io/badge/engineering%20tools-39-2ea44f.svg)
![Tests](https://img.shields.io/badge/tests-48%20%2B%208%20evals-2ea44f.svg)

[Quick start](#quick-start) · [What it does](#what-it-does) · [Why you can check every answer](#why-you-can-check-every-answer) · [User guide](docs/USER_GUIDE.md) · [Contributing](CONTRIBUTING.md)

</div>

<p align="center">
  <img src="docs/media/urdt-pd-demo.gif" alt="URDT-PD demo: a bracket strength check with solver-checked numbers, then the robot-dog intake interview with question cards" width="100%">
  <br>
  <sub>Real 60-second session in VS Code with Claude Opus 5.5 (waiting time removed). <a href="docs/media/urdt-pd-demo.mp4">Download the MP4</a>.</sub>
</p>

---

General AI chatbots are good at sounding like engineers. They are much less reliable about **your** bracket, **your** battery or **your** wiring, and they rarely tell you which numbers they actually checked.

**URDT-PD** (United Research Design Team · Product Development) turns your AI assistant into a small hardware engineering team that works the way real teams do:

- **The right engineer answers.** A beam question goes to the analyst, a battery question to the electrical engineer, a test plan to QA. Each has a defined role, rules and hand-offs.
- **Numbers come from calculators, not guesses.** 25 textbook calculators run locally, and most of the new ones recompute their answer by an independent numerical method. Every reply with numbers carries a badge: ✅ *solver-checked* or ⚠️ *not checked*.
- **Facts come with sources.** Your own books, standards and datasheets are searched first, with file and page citations, then peer-reviewed papers, then ranked web sources.
- **It works like a disciplined team.** Measurable requirements, engineering change packages, design reviews by independent reviewers, and root-cause debugging.
- **It measures itself and learns.** A known-answer benchmark scores your AI model; your corrections become lessons it uses next time.

> URDT-PD is an assistant, not a licensed engineer. It makes answers checkable. Safety-critical or regulated decisions still need a qualified person and physical tests.

---

## What it looks like

```text
You:    Is my PLA bracket strong enough? 40 N at the end of an 80 mm arm,
        12 mm wide, 6 mm thick, printed flat.

📐 ABDUL · CAD & Simulation
        ⚙️ 2 steps   (Material data: PLA · Calculator: beam_cantilever)

        Bending stress at the root is 44.4 MPa. Printed PLA reaches roughly
        40–60 MPa along the layers, so the safety factor is only about 1.
        Not enough for a part that carries load.

        | Option        | Stress    | Safety factor (50 MPa) |
        |---------------|-----------|------------------------|
        | Now: 6 mm     | 44.4 MPa  | 1.1                    |
        | 9 mm thick    | 19.8 MPa  | 2.5                    |

        > Quick Questions
        > 1. Is the load static, or does it hit (impact)? Default: static.

        ✅ Solver-checked · 1 calculation
```

```text
You:    I want to build a robot dog.

🧭 ROBIN asks:  Where will it mainly operate?
                [ Indoor demo on flat floors ]   ← recommended
                [ Outdoor, grass and gravel  ]
                [ Classroom / education kit  ]
                [ Or type your own…          ]
```

---

## Quick start

### Option 1: VS Code extension (full chat app), easiest
**Install it directly inside VS Code; no download needed:**
1. Open VS Code and the **Extensions** view (`Ctrl+Shift+X`, or `Cmd+Shift+X` on Mac).
2. Search for **URDT-PD** (publisher **Abdul Samad**) and click **Install**.
   Or run `code --install-extension mnswba.urdt-pd`, or open the [Marketplace page](https://marketplace.visualstudio.com/items?itemName=mnswba.urdt-pd).
3. Click the **URDT-PD** icon in the Activity Bar, open a folder for your product, and connect a model: Claude, OpenAI, Gemini, OpenRouter, local Ollama, or the models already in VS Code (GitHub Copilot).

Prefer a file? Download `urdt-pd-<version>.vsix` from [Releases](https://github.com/mnswba/urdt-pd/releases), then **Extensions → … → Install from VSIX…** and **Developer: Reload Window**.

Requirements: VS Code 1.99+ and Python 3.10+. For PDF search in your library: `pip install pypdf`.

### Option 2: Claude Code plugin
```text
/plugin marketplace add mnswba/urdt-pd
/plugin install urdt-pd@urdt-pd-marketplace
```
Then ask for the team in any project, for example "use the URDT-PD team to size a motor for my robot arm". Python 3.10+ must be available as `python`.

### Option 3: Any AI coding tool, set up per project
```bash
git clone https://github.com/mnswba/urdt-pd.git
python urdt-pd/scripts/urdt_install.py --target path/to/your-product --tools all
```
This copies the team into your project and configures Claude Code, GitHub Copilot, Cursor, Codex, Gemini CLI and Antigravity, including the 39-tool engineering server with the exact Python path. Choose fewer tools with `--tools claude,cursor`.

---

## Meet the team

| | Engineer | Owns |
| :-: | :--- | :--- |
| 🧭 | **ROBIN**, Systems Engineering Lead | Mission, requirements, budget with contingency, GO / NO-GO |
| 🏗️ | **NASH**, Architecture & Change Control | Block diagrams, interfaces (ICDs), budgets, design freeze, change packages |
| 📐 | **ABDUL**, CAD & Simulation | Strength, stiffness, buckling, vibration, heat, motor sizing |
| 🔧 | **LEO**, Mechanical | Manufacturability, 3D printing and CNC, tolerances, bolts, gears, fatigue |
| ⚡ | **ALAN**, Electrical & Power | Batteries, wiring, PCB traces, CAN bus, datasheets, protection |
| 💻 | **WADE**, Firmware & Software | Real-time control, timers, watchdogs, communication, ROS 2 |
| 🛡️ | **MANDY**, Quality & Test | Test plans, pass/fail criteria, traceability, reliability |
| 🚀 | **Dr. DU**, Production & Sustaining | Release, spares, field data, root cause and corrective action |

The team follows a stage-gate flow from concept (P1) to release and sustaining (P6), with a design freeze at Gate 2, drawing on public references such as the NASA Systems Engineering Handbook (SP-2016-6105).

```mermaid
flowchart LR
  I[Idea] --> R[ROBIN: intake and requirements]
  R --> A[NASH: architecture]
  A --> S[ABDUL: analysis]
  A --> M[LEO: mechanical]
  A --> E[ALAN: electrical]
  M & E --> F[WADE: firmware]
  F --> T[MANDY: test]
  T --> D[Dr. DU: release and field]
  D -. lessons and changes .-> R
```

---

## What it does

| Capability | Details |
| :--- | :--- |
| **Verified calculators** | Beams (simply supported, cantilever), section properties, column buckling (Euler / Johnson), shaft torsion, bolt preload, fatigue (Goodman), spur-gear bending (Lewis), pressure vessels (Lamé), natural frequency, heat conduction, wire voltage drop, RC filters, series reliability; plus heatsinks, I²R heating, battery runtime, voltage safety, CAN bus load, PCB trace width, motor sizing, tolerance stack-ups and BOM cost |
| **Material data** | Common metals (specification minimum or typical values) and printed plastics (ranges), each with its basis |
| **Your reference library** | Put PDFs, Markdown or text in `library/`; answers cite `[file, page]` |
| **Research papers** | Peer-reviewed literature through OpenAlex (retracted papers excluded) and arXiv preprints; both free |
| **Ranked web sources** | Results labelled Tier 1 (standards, official datasheets) to Tier 4 (forums; never used for numbers). Design numbers need one Tier-1 source or two agreeing Tier-2 sources |
| **Requirements** | `requirements/*.md`: each needs SHALL, a measurable limit, a verification method, an owner and a WHEN/THEN acceptance test. Vague ones are rejected with reasons |
| **Engineering changes** | `changes/<name>/` with proposal, requirement delta, design and tasks; merged into the baseline only when it validates and every task is done (ECR → ECO) |
| **Intake interview** | For vague ideas: one multiple-choice question at a time until mission, limits and success criteria are settled |
| **Design review** | 2–4 independent reviewer agents in parallel; findings as BLOCKER / MAJOR / MINOR and a GO / NO-GO verdict |
| **Your real tools** | Connect MCP tool servers for KiCad (ERC/DRC, SPICE), build123d or FreeCAD (3D models, measurements, STEP/STL), parts search or anything else |
| **Your PC** | Read and write files, run scripts (for example to generate a PowerPoint, a chart or a CAD model), open installed software, take screenshots and control mouse and keyboard. Actions ask for approval unless you choose **Always allow** or **Full access** |
| **Images** | Generated pictures (with an OpenAI or Gemini key), charts and renders shown in the chat; click to enlarge |
| **Memory and learning** | Project state and decision log; your corrections become lessons used in related questions |

---

## Why you can check every answer

1. **Calculators with cross-checks.** 14 calculators recompute their key result with an independent numerical method: integrating the beam equation, a finite-difference eigenvalue for buckling, strip integration for section properties. 28 hand-calculated textbook cases guard them in the test suite.
2. **A visible audit trail.** Each reply has a collapsible *steps* panel with every tool's exact inputs and outputs. Earlier replies record which tools really ran, so the AI cannot later claim a calculation it never made.
3. **Honest badges.** ✅ *solver-checked*, ⚠️ *numbers not solver-checked*, ⚠️ *claim not backed by a check* (for "safe", "passes" or "done" without evidence).
4. **A benchmark you can run.** 34 known-answer problems across all eight departments, with an answer key the tests re-derive. **URDT-PD: Run Accuracy Benchmark** scores your model and tracks the score over time.
5. **Skill tests.** 16 live scenarios check that the team's rules really change the model's behaviour: routing, calculator use, intake questions, change control and sources.

---

## Repository layout

```text
skills/            8 engineer skills, the orchestrator and 5 process skills
                   (intake, verification gate, debugging, design review, change control)
mcp-server/        39-tool engineering server (pure Python, no dependencies)
vscode-extension/  the VS Code chat app
scripts/           urdt_install.py: set up any project for any AI tool
evals/             repository evals, calculator reference cases, accuracy benchmark, skill tests
packs/             domain packs: legged robots, drones, consumer IoT, thermal systems
examples/          a 12-joint quadruped and an outdoor enclosure, end to end
docs/              user guide, developer notes, decision and communication logs
```

## Run the tests

```bash
python evals/run_evals.py                      # 8/8 repository evals
cd vscode-extension && npm ci && npm test      # 48 extension tests + webview smoke test
```

---

## Contributing

The fastest ways to make URDT-PD better for everyone:

- **Report a wrong answer** with the question, the reply and the correct result. This is the most valuable feedback of all.
- **Add a calculator** with a hand-calculated textbook reference case ([developer notes](docs/DEVELOPER.md#adding-a-calculator)).
- **Add benchmark problems** from your field, with answers and the method.
- **Share a tool-server set-up** that works well (KiCad, CAD, simulation, parts).

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Acknowledgements

The process skills adapt ideas from [OpenSpec](https://github.com/Fission-AI/OpenSpec) (spec and change folders), [Superpowers](https://github.com/obra/superpowers) (verification before completion, systematic debugging, independent review) and [grill-me](https://github.com/RobMitt/grill-me-skill) (one question at a time), reworked for hardware.

## License

[MIT](LICENSE)
