# URDT-PD: an AI engineering team for hardware product development

**URDT-PD** (*United Research Design Team · Product Development*) is an AI agent chat in the VS Code sidebar. Eight engineers cover a hardware product from concept to release. Ask in plain words: the engineer who owns the question answers it, and can work with your files and installed software after you approve.

## Meet Your 8 Engineers
- 🧭 **ROBIN** (`urdt-dept1-systems`) — Systems Engineering Lead (ConOps, SMART `REQ-xxx`, BOM + 25% contingency, NO-GO authority)
- 🏗️ **NASH** (`urdt-dept2-architecture`) — System Architecture & CCB Chair (REP-103, 5 budgets, binary ICDs, DFMEA, Gate 2 Freeze)
- 📐 **ABDUL** (`urdt-dept3-cad-sim`) — CAD & Simulation Engineer (Shigley FEA, Incropera thermal/heatsink, Isaac Lab 3.0 RL)
- 🔧 **LEO** (`urdt-dept4-mechanical`) — Mechanical Engineer (DFMA, FDM fiber orientation, 1D tolerance stack-ups, metal-only Loctite 243)
- ⚡ **ALAN** (`urdt-dept5-electrical`) — Electrical & Power Engineer (3-Step Datasheet Waterfall, rail isolation, regen clamping, IPC-2221, CAN)
- 💻 **WADE** (`urdt-dept6-firmware-sw`) — Firmware & Software Engineer (Zero-alloc RT C++, COBS+CRC16, 40 ms watchdog, Bench SysID, ROS 2)
- 🛡️ **MANDY** (`urdt-dept7-qc-test`) — Quality Control & Test Engineer (Early `VVQ`, 100% RTM, Tier 1–4 progressive safety testing)
- 🚀 **Dr. DU** (`urdt-dept8-sustaining`) — Sustaining & Ops Lead (`v1.0` SHA-256 freeze, 1-page Pre-Flight Card, `<15 min` LRU spares, 5-Why CAPA)

## How it works
- **The owner answers.** Each message goes to the engineer whose department owns it: a beam question to ABDUL, a battery question to ALAN, a test plan to MANDY. Address someone directly with `@NAME`, or pin an engineer with the 👥 button under the chat box. If a question was routed wrong, the engineer hands it to the right colleague, and the chat shows the hand-over.
- **You can see what was checked.** Every tool an engineer uses (calculator, file, command, screenshot) appears in the reply as a row you can expand to see its exact inputs and outputs. Replies with numbers carry a badge: **✅ Solver-checked** when a calculator tool produced them, **⚠️ Numbers not solver-checked** when no tool ran.
- **It works on your PC, with your permission.** The engineers can read, create and edit files anywhere, run commands and scripts (for example, Python that builds a `.pptx` deck or a chart), find and open installed software such as FreeCAD or KiCad, take screenshots, and use the mouse and keyboard to operate desktop programs (Windows). Anything that changes files or touches the PC shows an **Allow / Allow for this session / Deny** card first; file changes include a **View diff** button.
- **Images in the chat.** Paste or drop images into the chat box. Finished images and generated pictures appear small at the top of the reply; click one to enlarge it.
- **Web search and image generation** are built in (see *What's new in 0.7.0*).
- **Clean answers.** The reply shows the result; the work behind it (scripts, drafts, checks, every tool's inputs and outputs) stays in a collapsed "⚙️ steps" line.
- **It remembers.** Project facts and decisions are saved to `.urdt/project_state.json` and `docs/decision_log.md` (you confirm each save with one click). Long chats are summarised automatically instead of being cut off.

## How answers are kept accurate
URDT-PD is an assistant, not a certified authority. These layers make its answers checkable:

| Layer | What it does |
| :--- | :--- |
| **Verified calculators** | 14 textbook calculators (beams, sections, buckling, torsion, bolts, fatigue, gears, pressure vessels, vibration, heat conduction, wire drop, RC filters, reliability) plus 11 earlier ones. Each returns its formula, assumptions and textbook source, and most recompute the result by an independent numerical method (`cross_check`). The repo tests each against 28 hand-calculated textbook cases. |
| **Material data** | Reference properties for common metals and printed plastics, marked as specification minimum or typical. |
| **Your reference library** | Put books, standards, papers and datasheets (PDF, Markdown, text) in the project's `library/` folder (or folders listed in `urdt-pd.libraryFolders`). The engineers search them first and cite file and page. PDFs need Python's `pypdf` (`pip install pypdf`). |
| **Research papers** | Peer-reviewed literature through OpenAlex (retracted papers excluded) and preprints through arXiv; both free, no key. |
| **Ranked web sources** | Results are labelled Tier 1 (standards, official datasheets, government labs) to Tier 4 (forums, blogs, marketplaces). Design numbers need a Tier-1 source or two agreeing Tier-2 sources; Tier 4 is never used for numbers. Pages are read before they are cited. |
| **Badges** | ✅ *Solver-checked* when a calculator produced the numbers; ⚠️ when numbers were not checked by a tool. |
| **Accuracy benchmark** | 34 known-answer problems across all eight departments, run against your connected model (**URDT-PD: Run Accuracy Benchmark**). The report shows the score, routing and calculator use, and tracks the score over time. |
| **Learning** | Corrections you make (the **Correct** link under a reply), mistakes the engineers find, and benchmark failures become *lessons* that are added to related future questions. Review or delete them with **URDT-PD: Review Learned Lessons**. This is memory, not retraining: the AI model itself does not change. |

Still check safety-critical, regulated or costly decisions with a qualified engineer and physical tests.

## Working like an engineering team
| You want to… | What happens |
| :--- | :--- |
| Start from a vague idea | ROBIN runs the intake interview: one question card at a time, then saves the decisions and turns success criteria into requirements. |
| Pin down what the product must do | `req_add` writes checked requirements to `requirements/<area>.md`; `req_validate` (strict before Gate 2) rejects vague or untestable ones. |
| Change a frozen design | NASH opens a change package (`changes/<name>/`); it can only be archived into the baseline when its delta validates and every task is ticked. |
| Get a second opinion | `design_review` sends the design to 2-4 independent reviewer agents; findings come back as BLOCKER / MAJOR / MINOR with a GO / NO-GO verdict. |
| Fix a fault | The owner follows root-cause debugging: observe, compare, test hypotheses, then prove the fix. |
| Use real CAD / PCB / parts tools | Connect tool servers; the engineers use them for models, measurements, ERC/DRC, simulation and live stock and prices. |

## The chat view
- **Title bar:** 🔖 bookmark this session, 🕘 session history (search, rename, delete, bookmarks listed first), ＋ new session.
- **Under the chat box:** `+` to attach files, folders, the current editor or images; 👥 who answers (Auto or a pinned engineer); the AI model; and the permission mode.
- **Permission modes:** 🛡️ *Ask first* (default), ✏️ *Auto-edit* (file edits inside the project folder without asking; still asks for commands), ⚡ **Full access** (never asks). Approval cards also offer **Always allow** for one kind of action (for example running commands), which lasts until you choose *Ask again for everything*.
- **Project line:** project name, phase and the Gate 2 lock. Click it to open project memory, the decision log and tickets, or to run the verifiers.
- **Stop:** press **Esc** or the ■ button at any time.

## AI models
Claude (Anthropic API key), OpenAI, Google Gemini, OpenRouter, local Ollama, or the models already signed in to VS Code (for example GitHub Copilot). API keys are stored only in VS Code's encrypted SecretStorage. Replies stream as they are written, so long answers are not cut off by a fixed timeout. **Detect models** lists what your account can use today.

For Claude, URDT-PD uses prompt caching and adjustable reasoning effort (`urdt-pd.claudeEffort`). For Claude Opus 5.5, Opus 5, Fable 5.1/5.2 and Sonnet 5.5 it also turns on Anthropic's server-side refusal fallback: if the model declines a request, Anthropic retries it on a fallback model, and the reply shows which model answered.

## Safety rules enforced in code
- Before Gate 2, LEO and ALAN cannot write fabrication or wiring files, and `architecture/robot_icd.*` changes need an ECO in `docs/comms_log.md`.
- No writes into Windows or Program Files system folders, or into `.git`.
- In an untrusted folder (Restricted Mode), the engineers can read and answer but cannot write files, run commands or control the PC.
- After each file change inside the project, `verifiers/auto_verify_hook.py` runs, and a failure is reported in the chat.

## Settings
| Setting | Default | Purpose |
| :--- | :--- | :--- |
| `urdt-pd.aiProvider` / `urdt-pd.aiModel` | `vscode-lm` / provider default | Which AI model powers the chat |
| `urdt-pd.permissionMode` | `ask` | When to ask before acting on the PC |
| `urdt-pd.claudeEffort` | `high` | Reasoning effort for Claude models |
| `urdt-pd.requestIdleTimeoutSec` | `180` | Cancel only when the provider sends nothing for this long |
| `urdt-pd.maxToolRounds` | `30` | Tool rounds per reply before pausing |
| `urdt-pd.historyBudgetChars` | `120000` | Recent conversation sent to the model; older turns are summarised |
| `urdt-pd.webSearch` | `on` | Web search and web page reading |
| `urdt-pd.imageProvider` / `urdt-pd.imageModel` | `auto` / newest | Which service and model generate images |
| `urdt-pd.mcpServers` | `{}` | External MCP tool servers (same format as Claude Code's `.mcp.json`) |
| `urdt-pd.anthropicAuth` | `apiKey` | `console` = Anthropic Console sign-in when no key is saved |
| `urdt-pd.learning` | `true` | Save and use lessons from corrections and benchmark mistakes |
| `urdt-pd.libraryFolders` | `[]` | Extra folders for the reference library |
| `urdt-pd.strictScopeFirewall` | `true` | Politely decline clearly off-topic requests without calling the model |
| `urdt-pd.pythonPath` | auto | Python used for the solver tools and verifiers |

## Quick start
0. Install: Extensions view → search **URDT-PD** (publisher Abdul Samad) → **Install** (or `code --install-extension mnswba.urdt-pd`).
1. Open a folder for your project, then click the **URDT-PD** icon in the Activity Bar.
2. Meet the team and connect an AI model (or use the model button under the chat box later).
3. Optional: click **Set up** on the project line to add project memory, the decision log and verifiers.
4. Ask a question, for example: *"Check a PLA bracket: 40 N at the end of an 80 mm arm, 12 × 6 mm section."*

## What's new in 0.9.0 — universal and team-grade
- **External tool servers (MCP):** connect KiCad (ERC/DRC, SPICE simulation), build123d or FreeCAD (real 3D models, measurements, STEP/STL), JLCPCB parts search, or any MCP server with **URDT-PD: Manage Tool Servers**. Their tools appear to the engineers, behind approval cards.
- **Requirements and engineering changes** (inspired by OpenSpec, adapted for hardware): a requirements baseline in `requirements/*.md` (SHALL + measurable limit + verification method + WHEN/THEN acceptance), checked by `req_validate`; change packages in `changes/<name>/` (proposal, requirement delta, design, tasks) that are validated and archived into the baseline (ECR → ECO).
- **Intake interview** (inspired by grill-me): for a vague idea, ROBIN asks one multiple-choice question at a time as a card with buttons until mission, limits and success criteria are settled.
- **Process skills** (inspired by Superpowers): verification gate (no "safe / passes / done" without a fresh check; the chat flags unchecked claims), hardware debugging (root cause before fixes), independent **design review** by 2-4 reviewer agents running in parallel, and change control.
- **Live skill tests:** 16 scenarios check that the rules actually change the model's behaviour (**URDT-PD: Run Skill Tests**).
- **Works in other AI tools:** **URDT-PD: Set Up for AI Tools** configures the project for Claude Code, Copilot, Cursor, Codex, Gemini CLI and Antigravity, with the exact Python path (fixes `python3` on Windows). **Open in Claude Code** uses your own Claude Code login.
- **Anthropic Console sign-in** as an alternative to pasting a Claude API key.

## What's new in 0.8.0
- **Verified calculators with independent cross-checks**, a **material reference table** and a **project reference library** with page citations (32 Python tools in total).
- **Research-paper search** (OpenAlex and arXiv) and **strict source rules** for web answers, with Tier 1-4 labels on every result.
- **Accuracy benchmark:** 34 known-answer problems; the answer key is itself verified by the test suite.
- **Learning:** a Correct link under each reply, a `record_lesson` tool for the engineers, and "Learn from mistakes" after a benchmark. Settings: `urdt-pd.learning` (on by default).
- **Images without a key:** when no OpenAI or Gemini key is saved, the engineer draws an estimated illustration with Python and ends with "The image generator needs an OpenAI or Google Gemini API key."
- **Fix:** changing the permission mode no longer fails with "urdt-pd.permissionMode is not a registered configuration". Choices are kept by the extension even when VS Code refuses the settings write.
- **Routing:** department-specific terms carry more weight (32 of the 34 benchmark problems reach their owning engineer).

## What's new in 0.7.0
- **Web search:** the engineers look up current part prices, availability, datasheets and documentation. Claude uses Anthropic's built-in web search; other models use DuckDuckGo (no key) or Brave Search (optional key).
- **Image generation:** ask for concept art, product renders or illustrations. It uses your OpenAI or Google Gemini key (add it in the model dialog's Tools section) and picks the newest image model your account offers.
- **Pictures open large:** images show small in the chat. Click one to enlarge it; Esc, ✕ or a click outside returns to the chat. "Save as…" keeps a copy.
- **Cleaner answers:** only the result shows (the main image first, then a short "How to read it" and any Quick Questions). Scripts, drafts, self-checks and in-between notes fold into one "⚙️ N steps" line you can open.
- **Your questions stand out** in a light-yellow box.

## What's new in 0.6.0
- One chat view with the controls under the chat box; the Team Chat, Cockpit and AI Model tabs are gone.
- Session history, bookmarks and new session in the view's title bar. Your earlier chat is kept as the first session.
- Automatic routing: only the engineer who owns the question answers, with hand-over when needed.
- Native tool calling and streaming for every provider, with a Stop button and no fixed 120 s limit.
- Tool rows with inputs and outputs, and the solver-checked badge. The old "checking numbers backstage" status line is replaced by the real current step.
- File, command, application, screenshot and mouse/keyboard tools, each behind an approval card.
- Images in the chat (paste, drop, screenshots, generated charts).
- Memory: a tool log on every reply, a rolling summary for long chats, and one-click saving of project decisions.
