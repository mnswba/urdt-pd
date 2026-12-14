#!/usr/bin/env python3
"""
URDT-PD installer: set a project up for one or more AI coding tools in one command.

  python scripts/urdt_install.py --target C:/Projects/RobotDog --tools claude,copilot
  python scripts/urdt_install.py --target . --tools all
  python scripts/urdt_install.py --list-tools

It copies the team (skills, rules, tool server, verifiers, domain packs) into the project and writes
each tool's own configuration so the 39-tool URDT-PD server starts with *this* Python interpreter
(an absolute path, so "python" vs "python3" never matters). Existing files are kept unless --force;
JSON configs are merged, never replaced.
"""
import argparse
import json
import shutil
import sys
from pathlib import Path

SRC = Path(__file__).resolve().parents[1]

CORE = ["skills", "packs", "verifiers", "mcp-server", "CLAUDE.md", "datasheets/README.md"]
SEED = {  # created only when missing (user data)
    ".urdt/project_state.json": None,
    "docs/comms_log.md": None,
    "docs/decision_log.md": None,
}
TOOLS = {
    "claude": "Claude Code (CLAUDE.md, .claude/skills, .mcp.json)",
    "cursor": "Cursor (.cursor/rules/urdt-pd.mdc, .cursor/mcp.json)",
    "copilot": "GitHub Copilot in VS Code (.github/copilot-instructions.md, .vscode/mcp.json)",
    "codex": "OpenAI Codex (AGENTS.md; MCP entry in ~/.codex/config.toml with --global)",
    "gemini": "Gemini CLI (GEMINI.md, .gemini/settings.json)",
    "antigravity": "Antigravity (AGENTS.md, .agents/skills)",
}
SKIP = {"__pycache__", ".pytest_cache"}


class Installer:
    def __init__(self, target: Path, force: bool, dry: bool):
        self.target = target
        self.force = force
        self.dry = dry
        self.log = []

    def note(self, action: str, rel: str) -> None:
        self.log.append(f"  {action:<8} {rel}")

    def copy(self, rel_src: str, rel_dst: str = "", force: bool = None) -> None:
        force = self.force if force is None else force
        src = SRC / rel_src
        dst = self.target / (rel_dst or rel_src)
        if not src.exists():
            self.note("missing", rel_src)
            return
        if src.is_dir():
            for f in src.rglob("*"):
                if f.is_file() and not (set(f.parts) & SKIP) and f.suffix != ".pyc":
                    self._copy_file(f, dst / f.relative_to(src), force)
        else:
            self._copy_file(src, dst, force)

    def _copy_file(self, src: Path, dst: Path, force: bool) -> None:
        rel = str(dst.relative_to(self.target))
        if dst.exists() and not force:
            return
        if not self.dry:
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
        self.note("write", rel)

    def write(self, rel: str, text: str, force: bool = None) -> None:
        force = self.force if force is None else force
        dst = self.target / rel
        if dst.exists() and not force:
            self.note("kept", rel)
            return
        if not self.dry:
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_text(text, encoding="utf-8")
        self.note("write", rel)

    def merge_json(self, rel: str, path_keys: list, value: dict) -> None:
        dst = self.target / rel
        data = {}
        if dst.exists():
            try:
                data = json.loads(dst.read_text(encoding="utf-8") or "{}")
            except json.JSONDecodeError:
                self.note("SKIPPED", f"{rel} (not valid JSON; fix it by hand)")
                return
        node = data
        for k in path_keys[:-1]:
            node = node.setdefault(k, {})
        node[path_keys[-1]] = value
        if not self.dry:
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
        self.note("merge", rel)


def rules_text() -> str:
    claude = (SRC / "CLAUDE.md").read_text(encoding="utf-8") if (SRC / "CLAUDE.md").exists() else "# URDT-PD\n"
    return claude + "\n\nThe team's skills are in `skills/` (one folder per engineer). The URDT-PD tool server (`mcp-server/server.py`) provides verified calculators, material data, the reference library, requirements and change packages, and project memory.\n"


def install(target: Path, tools: list, force: bool, dry: bool, global_cfg: bool) -> list:
    ins = Installer(target, force, dry)
    for rel in CORE:
        ins.copy(rel)
    for rel in SEED:
        ins.copy(rel, force=False)
    ins.write("requirements/README.md", "# Requirements baseline\n\nOne file per area (e.g. `power.md`). Add requirements with the `req_add` tool and check them with `req_validate`.\n", force=False)
    ins.write("library/README.md", "# Reference library\n\nPut books, standards, papers and datasheets here (PDF, Markdown, text). The engineers search them with `search_library` and cite file and page. PDF search needs `pip install pypdf`.\n", force=False)

    py = sys.executable
    server = str((target / "mcp-server" / "server.py").resolve())
    stdio = {"command": py, "args": [server]}
    rules = rules_text()
    notes = []

    if "claude" in tools:
        ins.copy("skills", ".claude/skills")
        ins.merge_json(".mcp.json", ["mcpServers", "urdt-pd"], stdio)
    if "cursor" in tools:
        ins.write(".cursor/rules/urdt-pd.mdc", "---\ndescription: URDT-PD hardware product-development team\nalwaysApply: true\n---\n\n" + rules)
        ins.merge_json(".cursor/mcp.json", ["mcpServers", "urdt-pd"], stdio)
    if "copilot" in tools:
        ins.write(".github/copilot-instructions.md", rules)
        ins.merge_json(".vscode/mcp.json", ["servers", "urdt-pd"], {"type": "stdio", **stdio})
    if "codex" in tools or "antigravity" in tools:
        ins.write("AGENTS.md", rules)
    if "codex" in tools:
        snippet = f'\n[mcp_servers.urdt-pd]\ncommand = {json.dumps(py)}\nargs = [{json.dumps(server)}]\n'
        cfg = Path.home() / ".codex" / "config.toml"
        if global_cfg:
            existing = cfg.read_text(encoding="utf-8") if cfg.exists() else ""
            if "[mcp_servers.urdt-pd]" in existing:
                notes.append(f"Codex: {cfg} already has [mcp_servers.urdt-pd]; left unchanged.")
            elif not dry:
                cfg.parent.mkdir(parents=True, exist_ok=True)
                cfg.write_text(existing.rstrip() + "\n" + snippet, encoding="utf-8")
                notes.append(f"Codex: added [mcp_servers.urdt-pd] to {cfg}.")
        else:
            notes.append("Codex: add this to ~/.codex/config.toml (or re-run with --global):" + snippet)
    if "gemini" in tools:
        ins.write("GEMINI.md", rules)
        ins.merge_json(".gemini/settings.json", ["mcpServers", "urdt-pd"], stdio)
    if "antigravity" in tools:
        ins.copy("skills", ".agents/skills")
        notes.append(f"Antigravity: add an MCP server named urdt-pd with command {py} and argument {server} in Antigravity's MCP settings.")
    return ins.log, notes


def main() -> int:
    ap = argparse.ArgumentParser(description="Set up URDT-PD for AI coding tools.")
    ap.add_argument("--target", default=".", help="project folder (default: current folder)")
    ap.add_argument("--tools", default="claude,copilot", help="comma list or 'all': " + ",".join(TOOLS))
    ap.add_argument("--force", action="store_true", help="overwrite existing team files (never user data or JSON)")
    ap.add_argument("--dry-run", action="store_true", help="show what would change")
    ap.add_argument("--global", dest="global_cfg", action="store_true", help="also write global configs (Codex ~/.codex/config.toml)")
    ap.add_argument("--list-tools", action="store_true")
    a = ap.parse_args()
    if a.list_tools:
        for k, v in TOOLS.items():
            print(f"{k:<12} {v}")
        return 0
    tools = list(TOOLS) if a.tools.strip().lower() == "all" else [t.strip().lower() for t in a.tools.split(",") if t.strip()]
    unknown = [t for t in tools if t not in TOOLS]
    if unknown:
        print(f"Unknown tool(s): {', '.join(unknown)}. Use --list-tools.")
        return 2
    target = Path(a.target).resolve()
    if target == SRC:
        print("Target is the URDT-PD source repository itself; choose your product's project folder.")
        return 2
    target.mkdir(parents=True, exist_ok=True)
    log, notes = install(target, tools, a.force, a.dry_run, a.global_cfg)
    print(f"URDT-PD {'(dry run) ' if a.dry_run else ''}set up in {target} for: {', '.join(tools)}")
    print(f"Python for the tool server: {sys.executable}")
    for line in log:
        print(line)
    for n in notes:
        print(n)
    print("Done. Open the folder in your AI tool; the team rules and the urdt-pd tool server are configured.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
