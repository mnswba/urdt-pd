# URDT-PD Extension v0.5.0: Standalone Controlled 8-Department Engineering Chat

**URDT-PD** (*United Research Design Team · Product Development*) adds to VS Code:
- a **standalone, controlled 8-engineer Team Chat**;
- a **2-step onboarding popup**;
- **multi-model connection**: VS Code LM, Gemini, Claude, OpenAI, OpenRouter and local Ollama;
- **code-locked Gate 2 / CCB write guards**;
- the **Engineering Cockpit**;
- a **15-tool zero-dependency Python MCP server** that runs silently backstage.

## Meet Your 8 Engineers
- 🧭 **ROBIN** (`urdt-dept1-systems`) — Systems Engineering Lead (ConOps, SMART `REQ-xxx`, BOM + 25% contingency, NO-GO authority)
- 🏗️ **NASH** (`urdt-dept2-architecture`) — System Architecture & CCB Chair (REP-103, 5 budgets, binary ICDs, DFMEA, Gate 2 Freeze)
- 📐 **ABDUL** (`urdt-dept3-cad-sim`) — CAD & Simulation Engineer (Shigley FEA, Incropera thermal/heatsink, Isaac Lab 3.0 RL)
- 🔧 **LEO** (`urdt-dept4-mechanical`) — Mechanical Engineer (DFMA, FDM fiber orientation, 1D tolerance stack-ups, metal-only Loctite 243)
- ⚡ **ALAN** (`urdt-dept5-electrical`) — Electrical & Power Engineer (3-Step Datasheet Waterfall, rail isolation, regen clamping, IPC-2221, CAN)
- 💻 **WADE** (`urdt-dept6-firmware-sw`) — Firmware & Software Engineer (Zero-alloc RT C++, COBS+CRC16, 40 ms watchdog, Bench SysID, ROS 2)
- 🛡️ **MANDY** (`urdt-dept7-qc-test`) — Quality Control & Test Engineer (Early `VVQ`, 100% RTM, Tier 1–4 progressive safety testing)
- 🚀 **Dr. DU** (`urdt-dept8-sustaining`) — Sustaining & Ops Lead (`v1.0` SHA-256 freeze, 1-page Pre-Flight Card, `<15 min` LRU spares, 5-Why CAPA)

## What's New in v0.5.0
- **Current AI models (Dec 2026) by default:** `claude-opus-5-5`, `gpt-6.2-sol`, `gemini-4-neon` and `openrouter/auto`. The outdated `gpt-4o`, `gemini-2.5-*` and `claude-*-4.x` picks are gone.
- **Live Detect Models:** queries Anthropic/OpenAI `/v1/models`, Gemini `models.list` and OpenRouter `/api/v1/models` with your saved key, so new releases appear without updating the extension.
- **Reasoning-model compatible requests:** no `temperature` sent to Claude 5.x, GPT-6.x or Gemini 4, and higher output budgets.
- **Leaner VSIX:** source maps are no longer packaged.

## Introduced in v0.4.0 — Path A: Standalone Controlled 8-Department Chat

### 1. Onboarding
- **First-install toast** introduces the 8 engineers with an **Open URDT-PD Sidebar** button.
- **2-step Welcome modal** pops up the first time the sidebar opens:
  - **Step 1 — Meet the team:** all 8 engineers with their icon, department number, phase and roleplay title.
  - **Step 2 — Connect an AI model:** pick a provider and model, save the key, test the connection.
- Replay it any time with **URDT-PD: Show Team Introduction & Roleplay Guide**.

### 2. Multi-model connection (⚙️ AI Model tab / `URDT-PD: Connect AI Model`)
| Provider | Auth | Default model | Built-in picks (Dec 2026) |
| :--- | :--- | :--- | :--- |
| 🟦 VS Code LM | VS Code sign-in (e.g. GitHub Copilot) | first available | whatever VS Code exposes |
| ✨ Gemini | API key | `gemini-4-neon` | `gemini-4-carbon`, `gemini-4-hydrogen` |
| 🟧 Claude | API key | `claude-opus-5-5` | `claude-fable-5-2`, `claude-sonnet-5-5`, `claude-haiku-5-5` |
| ⚪ OpenAI | API key | `gpt-6.2-sol` | `gpt-6.2-astra`, `gpt-6.1-terra`, `gpt-6-luna` |
| 🔀 OpenRouter | API key | `openrouter/auto` | `anthropic/claude-opus-5.5`, `openai/gpt-6.2-sol`, `google/gemini-4-neon` |
| 🦙 Local Ollama | none (offline) | the model you pick | whatever is installed locally |

- **Detect Models** reads each provider's live model catalog (`/v1/models`, Gemini `models.list`, OpenRouter `/api/v1/models`, Ollama `/api/tags`). New releases appear without updating the extension. The built-in picks are only a fallback.

- API keys are stored **only** in encrypted VS Code `SecretStorage`. They are never written to `settings.json`.
- **Save & Test Connection** sends a real ping to the selected model.
- The extension adds **no runtime npm packages**. It uses Node's native `fetch`.

### 3. 💬 Team Chat
- **Engineer switcher**, kept in sync with `active_engineer` in `.urdt/project_state.json`.
- A **🔒 Gate 2 Lock** banner shows whenever LEO or ALAN leads before Gate 2 is passed.
- **Attachments:**
  - **+ File:** one or more files.
  - **+ Folder:** up to 25 text/code files; skips `.git`, `node_modules` and `__pycache__`.
  - **+ Active:** the current editor file or selection.

  Each attachment shows as a removable chip.
- **Safe Markdown:** tables, fenced code, blockquotes, lists, bold and inline code. All text is HTML-escaped.
- **Status bar:** a short line such as *"🧭 ROBIN is checking numbers backstage with the team..."*. No debug chatter.

### 4. Controlled-agent guardrails (enforced in code, not left to the prompt)
1. **Hard 8-department scope firewall** (`urdt-pd.strictScopeFirewall`, on by default):
   - Clearly off-topic requests (recipes, celebrity/movie trivia, horoscopes, creative fiction, sports betting, …) are answered in character by 🧭 ROBIN **without calling any LLM**.
   - The system prompt also enforces the 8-department boundary.
2. **Backstage 15-tool MCP loop:**
   - The model emits `<urdt_tool>{"tool":"…","args":{…}}</urdt_tool>`.
   - The extension runs the tool on `mcp-server/server.py` over JSON-RPC 2.0 stdio (workspace copy first, then `bundled/`).
   - The deterministic JSON result goes back to the model, for at most **4 rounds**.
   - All backstage tags are removed before the reply is shown.
3. **Proposed file edits only:**
   - The model emits `<urdt_file_edit path="…">…</urdt_file_edit>`, which appears as a card with **🔍 Preview Diff** and **✅ Apply to Workspace**.
   - Preview opens VS Code's native `vscode.diff`, backed by a `urdt-proposed:` content provider.
4. **Write guards** (checked when an edit is proposed and again when it is applied):
   - `..`, absolute paths and anything outside the workspace are blocked.
   - **LEO/ALAN** cannot write fabrication/wiring files (CAD/STL/STEP/G-code, PCB/Gerber, wiring/harness/pinout/schematic) until **Gate 2** is in `gates_passed`.
   - `architecture/robot_icd.*` can only change once an **`ECO`** is logged in `docs/comms_log.md`.
5. **Auto-verify after Apply:**
   - `verifiers/auto_verify_hook.py` runs backstage on the written file.
   - Exit code `2` posts a 🛡️ **MANDY** alert card with the verifier report.

### 5. 🧭 Cockpit (all v0.3.0 features kept)
- P1→P6 gate stepper, BOM and mass meters, 8 engineer cards, Quick Intake + **Save & Ask ROBIN**.
- Open V&V tickets, recent ADRs, Run Golden Evals, Comms Flowchart.
- One-click handoff to native VS Code Chat.
- The native **MCP server definition provider** (`urdt-pd.mcpProvider`) still exposes all 15 tools to Copilot Agent mode.

## Settings
| Setting | Default | Purpose |
| :--- | :--- | :--- |
| `urdt-pd.aiProvider` | `vscode-lm` | `vscode-lm` · `gemini` · `anthropic` · `openai` · `openrouter` · `ollama` |
| `urdt-pd.aiModel` | `""` | Model id (empty = the provider's default) |
| `urdt-pd.ollamaBaseUrl` | `http://localhost:11434` | Local Ollama server |
| `urdt-pd.strictScopeFirewall` | `true` | Block off-topic, non-engineering requests before any LLM call |
| `urdt-pd.pythonPath` | `""` | Optional Python 3.10+ path for the MCP server and verifiers |

## Commands
- `URDT-PD: Show Team Introduction & Roleplay Guide`
- `URDT-PD: Connect AI Model (API Key / Ollama / VS Code LM)`
- `URDT-PD: New Chat Session`
- `URDT-PD: Initialize Project Workspace` · `Talk to Engineer` · `Run Golden Evals & Verifiers` · `Refresh Cockpit`

## Quick Start
1. Install the extension and click **Open URDT-PD Sidebar** in the welcome toast (or click the **URDT-PD Team** icon in the Activity Bar).
2. Read the team introduction, then **Connect AI Model to Start →** and pick a provider.
3. In **🧭 Cockpit**, click **Initialize URDT-PD Workspace** and fill in **Quick Intake**.
4. Chat with any engineer in **💬 Team Chat**. Review every proposed file change with **Preview Diff** before you **Apply** it.

> Requirements: VS Code `^1.99.0`, plus Python 3.10+ on `PATH` (or `urdt-pd.pythonPath`) for the backstage MCP solvers and verifiers.
