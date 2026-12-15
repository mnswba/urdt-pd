# URDT-PD user guide (extension 0.9.0)

URDT-PD is an AI engineering team in the VS Code sidebar. You ask in plain words; the engineer who owns the question answers, using calculators, your own documents and checked sources.

## 1. Install

**Easiest, straight from VS Code:** open the Extensions view (`Ctrl+Shift+X`), search **URDT-PD** (publisher Abdul Samad), click **Install**. Or run `code --install-extension mnswba.urdt-pd`.


**From a `.vsix` file**
1. In VS Code open the Extensions view (`Ctrl+Shift+X`).
2. Click **…** (top right of the panel) → **Install from VSIX…** and choose `urdt-pd-0.9.0.vsix`.
3. Run **Developer: Reload Window** (`Ctrl+Shift+P`). Reload after every update, otherwise VS Code can keep running the old version.

**From the command line:** `code --install-extension urdt-pd-0.9.0.vsix`, then reload the window.

**Requirements:** VS Code 1.99 or newer, and Python 3.10 or newer (for the calculators and the reference library). PDF search also needs `pip install pypdf`.

## 2. First setup (5 minutes)
1. **Open a folder for your project** (File → Open Folder), e.g. `C:\Projects\RobotDog`. Avoid opening your whole Downloads folder.
2. Click the **URDT-PD** icon in the Activity Bar. The welcome screen introduces the team.
3. **Connect an AI model:** click the model button under the chat box and pick Claude, OpenAI, Gemini, OpenRouter, local Ollama or VS Code's built-in models. Paste the API key and press **Save & test connection**. Keys are stored encrypted in VS Code.
4. Optional, in the same dialog under **Tools**:
   - **Image generation:** add an OpenAI or Google Gemini key. Without one, the engineers draw an estimated illustration with Python instead.
   - **Brave Search key:** optional; without it web search uses DuckDuckGo.
5. Click **Set up** on the line under the chat box to add project memory, the decision log and verifiers to the folder.
6. If VS Code says the folder is in **Restricted Mode**, choose **Trust** if you want the engineers to write files or run commands.

## 3. Everyday use
- **Ask anything about your product.** The owner answers: ABDUL for analysis and CAD, LEO for mechanical design, ALAN for electrical, WADE for firmware, MANDY for testing, ROBIN for scope and budget, NASH for architecture, Dr. DU for production and field issues. Type `@NAME` to ask someone directly, or pin an engineer with the 👥 button.
- **Attach context** with `+`: files, a folder, the current editor, or images. You can also paste or drop images into the chat box.
- **Approvals:** before writing files, running commands, taking screenshots or using the mouse and keyboard, an **Allow / Allow for this session / Always allow / Deny** card appears. *Always allow* stops that kind of action from asking again, even after a restart. The 🛡️ button under the chat box sets the mode: *Ask first* (default), *Auto-edit* (edits files in the project folder without asking; still asks for commands, apps and the screen) or **⚡ Full access** (never asks: files anywhere, commands, apps, screen, mouse and keyboard). The same menu has *Ask again for everything* to undo Always allow choices.
- **Reading a reply:** the answer shows first; a closed **⚙️ N steps** line holds the work behind it (every tool with its inputs and outputs). Click any picture to enlarge it; Esc returns to the chat.
- **Sessions:** the title bar has 🔖 bookmark, 🕘 history and ＋ new session.
- **Stop** with Esc or ■.

## 4. Getting reliable answers
- **Badges:** ✅ *Solver-checked* means a calculator tool produced the numbers. ⚠️ means numbers came from the AI without a tool: check them.
- **Your reference library:** copy your textbooks, standards, papers and datasheets (PDF, Markdown, text) into the project's `library/` folder, or add shared folders in the setting `urdt-pd.libraryFolders`. The engineers search them first and cite file and page.
- **Sources:** web results carry a reliability tier. Design numbers need a Tier-1 source (standard, official datasheet, government lab) or two agreeing Tier-2 sources (peer-reviewed or academic). Every answer that used the web ends with a "Sources:" line.
- **Measure accuracy:** run **URDT-PD: Run Accuracy Benchmark** (project menu on the line under the chat box, or the `…` menu in the title bar). *Quick check* sends 8 problems, *Full benchmark* 34. The report is saved to `docs/accuracy/`. Each problem costs a few model requests on your API key.
- **Teach the team:** if an answer is wrong, click **Correct** under it and write what is right. It becomes a lesson used in related future questions. After a benchmark, choose **Learn from mistakes** to turn wrong answers into lessons. Review or delete lessons with **URDT-PD: Review Learned Lessons**. Turn learning off with the setting `urdt-pd.learning`.

Safety-critical, regulated or expensive decisions still need a qualified engineer and physical tests.

## 5. Team process
- **New idea:** just describe it. ROBIN asks one question at a time (click an option or type your own) and records the decisions.
- **Requirements:** ask "add a requirement that…". Requirements live in `requirements/<area>.md`. Ask "check the requirements" before Gate 2.
- **Changing a frozen design:** ask NASH to "open a change for…". Edit `changes/<name>/requirements_delta.md` and tick `tasks.md`; the change is merged into the baseline only when it validates and all tasks are done.
- **Reviews:** ask "review this design before we order parts". Independent reviewers report BLOCKER / MAJOR / MINOR findings and a GO / NO-GO verdict.
- **Faults:** describe the symptom; the engineer asks for measurements and tests hypotheses before suggesting a fix.
- **Unchecked claims:** if a reply says "safe", "passes" or "done" without a check, it shows ⚠️ *Claim not backed by a check*; ask for the check.

## 6. Connecting tools and other AI apps
- **Tool servers:** project menu → **Tool servers** (or **URDT-PD: Manage Tool Servers**) → *Add*. Presets: build123d CAD, KiCad (kicad-mcp-pro), FreeCAD, JLCPCB parts; or any MCP server command. Most presets need [uv](https://docs.astral.sh/uv/) (`uvx`) and the program itself (KiCad, FreeCAD). Use *Restart all and test* to see which servers start.
- **Other AI tools:** project menu → **Set up for AI tools**, or from a terminal: `python scripts/urdt_install.py --target <project> --tools claude,copilot,cursor,codex,gemini,antigravity`.
- **Claude Code with your own login:** project menu → **Open in Claude Code** (needs Claude Code installed).
- **Claude without an API key:** in the model dialog choose Claude → *Sign in with an Anthropic Console account* (runs `ant auth login`; API billing).
- **Check the team's behaviour:** **URDT-PD: Run Skill Tests** (16 live scenarios; costs model requests).

## 7. Troubleshooting
| Problem | Fix |
| :--- | :--- |
| "…is not a registered configuration" | Reload the window after installing an update. From 0.8.0 the chat keeps your choice even if VS Code refuses the write. |
| "The image generator needs an OpenAI or Google Gemini API key." | Add a key under model button → Tools. |
| Library finds no PDFs | `pip install pypdf`, then ask again (the index refreshes automatically). |
| Calculators unavailable | Install Python 3.10+, or set `urdt-pd.pythonPath`. |
| The model sends nothing for a long time | Raise `urdt-pd.requestIdleTimeoutSec`, or choose a faster model. |
| A tool server shows "Not starting" | Install its prerequisites (uv, KiCad, FreeCAD add-on), then *Restart all and test*; details are in the output panel. |
| Commands or file writes are refused | The folder is in Restricted Mode: trust it, or use a different folder. |

## 8. For maintainers: build and publish an update
```bash
cd vscode-extension
npm install
npm test                 # typecheck + offline tests + webview smoke test
python ../evals/run_evals.py   # 8/8 repository evals (calculators, requirements, installer, …)
npm run package          # builds urdt-pd-<version>.vsix
```
Publish: on https://marketplace.visualstudio.com/manage/publishers/mnswba open **URDT-PD → … → Update** and upload the new `.vsix` (the version in `package.json` must be higher than the published one).
