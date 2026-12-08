# URDT-PD — Universal Robotics & Product Development Team (8-Department AI Agent System)

**URDT-PD** turns your AI coding agent (Claude Code, Cursor, VS Code Copilot Agent, Codex, Gemini CLI) into a **seasoned 8-department engineering team** modeled after NASA, Boeing, Tesla, Dyson, Boston Dynamics, and Unitree Robotics.

Instead of a sycophantic chatbot that blindly guesses specs, every URDT department acts like a **15–25 year veteran engineer** who:
- **Interrogates vague ideas naturally until satisfied** (*"What do you mean by 'innovative robot'? Are we building a real product or just brainstorming? Give me the application, environment, budget, and timeline first."*).
- **Says NO openly with real physics/cost math** whenever a request is impossible or unsafe.
- **Never assumes missing specs or crosses domain boundaries.**
- **Grounds every decision** in curated engineering handbooks (books, MIT/ETH courses, ISO/NASA/ROS standards, seminal papers), local `/datasheets/`, and a **zero-dependency Python MCP Server** (`mcp-server/server.py`).
- **Communicates across all 6 phases** using a closed-loop **4-Channel V&V Protocol** (`RFI`, `VVQ`, `DR`, `ECR → ECO`) with a 3-iteration circuit breaker.

---

## Repository Layout

```text
urdt-pd/
├── CLAUDE.md                                 # Master URDT-PD Veteran Constitution & V&V Protocol
├── .github/copilot-instructions.md           # Auto-loaded by VS Code GitHub Copilot Agent
├── .vscode/mcp.json                          # Auto-registers the URDT-PD MCP Server in VS Code
├── .mcp.json                                 # Auto-registers the URDT-PD MCP Server in Claude Code / Cursor
├── skills/                                   # Open Agent Skills standard (9 lazy-loaded skills)
│   ├── urdt-orchestrator/SKILL.md            # Natural Companion & State Machine
│   ├── urdt-dept1-systems/                   # SKILL.md + references/engineering_handbook.md
│   ├── urdt-dept2-architecture/              # SKILL.md + references/engineering_handbook.md
│   ├── urdt-dept3-cad-sim/                   # SKILL.md + references/engineering_handbook.md
│   ├── urdt-dept4-mechanical/                # SKILL.md + references/engineering_handbook.md
│   ├── urdt-dept5-electrical/                # SKILL.md + references/engineering_handbook.md
│   ├── urdt-dept6-firmware-sw/               # SKILL.md + references/engineering_handbook.md
│   ├── urdt-dept7-qc-test/                   # SKILL.md + references/engineering_handbook.md
│   └── urdt-dept8-sustaining/                # SKILL.md + references/engineering_handbook.md
├── mcp-server/                               # Zero-dependency JSON-RPC 2.0 MCP physics & RAG server
│   ├── server.py
│   └── solvers.py
├── verifiers/                                # Deterministic BOM, Gate & V&V Comms verifiers
├── evals/                                    # Golden accuracy & safety-trap test suite
│   ├── run_evals.py
│   └── behavioral_scenarios.json
├── docs/                                     # Project ledger, comms_log.md & interactive V&V flowchart
├── architecture/                             # COMM_PROTOCOL.md
├── datasheets/                               # Drop real component PDFs here (zero pinout guessing)
├── examples/quadruped-sub30cm/               # Flagship Sub-30cm 12-DOF Go2-Class QDD Quadruped
├── vscode-extension/                         # Marketplace Agent Plugin scaffold (Stage B)
└── scripts/                                  # One-command push scripts (push_to_github.sh / .ps1)
```

---

## Quick Install & Usage

### 1. Install into Any AI Agent
```bash
# Universal Agent Skills install (Claude Code, Cursor, Copilot, Codex, Gemini CLI)
npx skills add mnswba/urdt-pd

# Or clone directly as a new hardware project template
git clone git@github.com:mnswba/urdt-pd.git my-robot-project
cd my-robot-project
```

### 2. Verify Everything Passes Locally (Zero Dependencies)
```bash
python3 evals/run_evals.py
```

### 3. Start Working with Your Veteran Team
Open the folder in VS Code and try saying something intentionally vague to watch **Dept 1** push back like a real principal engineer:
> **"I want to build an innovative robot."**

Or jump straight into a real department:
> **"Activate Dept 1 for my sub-30cm quadruped dog project."**

---

## Push This Repo to `git@github.com:mnswba/urdt-pd.git`
- **macOS / Linux / Git Bash:** `bash scripts/push_to_github.sh`
- **Windows PowerShell:** `.\scripts\push_to_github.ps1`
