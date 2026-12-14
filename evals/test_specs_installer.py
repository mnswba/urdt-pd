#!/usr/bin/env python3
"""Tests for requirements + change packages (mcp-server/specs.py) and the AI-tool installer (scripts/urdt_install.py)."""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "mcp-server"))
import specs  # noqa: E402

FAILS = []


def check(cond, msg):
    if not cond:
        FAILS.append(msg)


def acc(when, then):
    return [{"name": "check", "when": when, "then": then}]


def test_requirements():
    with tempfile.TemporaryDirectory() as t:
        r = specs.req_add("Walking speed", "The robot SHALL walk at 0.5 m/s or faster on flat floor.", "Test", "ROBIN", acc("it walks 10 m on flat floor", "it takes 20 s or less"), area="locomotion", workspace_dir=t)
        check(r["status"] == "PASS" and r["id"] == "REQ-001", f"req_add good requirement: {r}")
        bad = specs.req_add("Nice", "The robot should be user-friendly and fast.", "Vibes", "BOB", [], workspace_dir=t)
        check(bad["status"] == "FAIL" and len(bad["issues"]) >= 4, "vague requirement must be rejected with reasons")
        check(not (Path(t) / "requirements" / "system.md").exists(), "rejected requirement must not be written")
        two = specs.req_add("Two", "The robot SHALL be red and SHALL be blue at 1 m.", "Inspection", "LEO", acc("viewed", "colour matches"), workspace_dir=t)
        check(two["status"] == "FAIL" and any("more than one SHALL" in i for i in two["issues"]), "two SHALLs must be rejected")
        specs.req_add("Mass", "The robot SHALL weigh 2.8 kg or less including battery.", "Inspection", "NASH", acc("weighed on a calibrated scale", "reading is at most 2.8 kg"), workspace_dir=t)
        v = specs.req_validate(workspace_dir=t)
        check(v["status"] == "PASS" and v["requirements"] == 2, f"baseline validates: {v}")
        strict = specs.req_validate(strict=True, workspace_dir=t)
        check(strict["status"] == "FAIL", "strict mode requires a rationale")
        check(specs.req_list(area="locomotion", workspace_dir=t)["count"] == 1, "req_list filters by area")


def test_change_package():
    with tempfile.TemporaryDirectory() as t:
        specs.req_add("Speed", "The robot SHALL walk at 0.5 m/s or faster.", "Test", "ROBIN", acc("walks 10 m", "takes 20 s or less"), area="locomotion", workspace_dir=t)
        specs.req_add("Mass", "The robot SHALL weigh 2.8 kg or less.", "Inspection", "NASH", acc("weighed", "at most 2.8 kg"), workspace_dir=t)
        check(specs.change_new("Bad Name", "x", "y", workspace_dir=t)["status"] == "FAIL", "change names must be kebab-case")
        check(specs.change_new("faster-gait", "Demo needs speed", "Raise speed", ["REQ-001"], workspace_dir=t)["status"] == "PASS", "change_new")
        empty = specs.change_validate("faster-gait", workspace_dir=t)
        check(empty["status"] == "FAIL", "an empty delta must not validate")
        delta = Path(t, "changes", "faster-gait", "requirements_delta.md")
        delta.write_text(
            "## ADDED\n### REQ-003: Splash\n- Statement: The robot SHALL survive 10 minutes of IPX4 spray.\n- Verification: Test\n- Owner: MANDY\n- Status: Draft\n- Area: environment\n"
            "#### Acceptance: spray\n- WHEN sprayed per IPX4 for 10 minutes\n- THEN it keeps walking\n\n"
            "## MODIFIED\n### REQ-001: Speed\n- Statement: The robot SHALL walk at 0.8 m/s or faster.\n- Verification: Test\n- Owner: ROBIN\n- Status: Baselined\n"
            "#### Acceptance: walk\n- WHEN it walks 10 m\n- THEN it takes 12.5 s or less\n\n"
            "## REMOVED\n### REQ-002\nReason: covered by the system mass budget\n",
            encoding="utf-8",
        )
        v = specs.change_validate("faster-gait", workspace_dir=t)
        check(v["status"] == "PASS" and not v["ready_to_archive"], f"delta validates but tasks are open: {v}")
        check(specs.change_archive("faster-gait", workspace_dir=t)["status"] == "FAIL", "archive must refuse open tasks")
        tasks = Path(t, "changes", "faster-gait", "tasks.md")
        tasks.write_text(tasks.read_text(encoding="utf-8").replace("- [ ]", "- [x]"), encoding="utf-8")
        a = specs.change_archive("faster-gait", workspace_dir=t)
        check(a["status"] == "PASS", f"archive: {a}")
        reqs = {r["id"]: r for r in specs.req_list(workspace_dir=t)["requirements"]}
        check(set(reqs) == {"REQ-001", "REQ-003"}, f"baseline after merge: {sorted(reqs)}")
        check("0.8 m/s" in reqs["REQ-001"]["statement"], "MODIFIED text applied")
        check(reqs["REQ-003"]["area"] == "environment", "ADDED goes to its Area file")
        check(specs.req_validate(workspace_dir=t)["status"] == "PASS", "baseline still valid after merge")
        lst = specs.change_list(workspace_dir=t)
        check(not lst["open"] and len(lst["archived"]) == 1, "change moved to archive")


def test_installer():
    with tempfile.TemporaryDirectory() as t:
        proj = Path(t) / "proj"
        cmd = [sys.executable, str(ROOT / "scripts" / "urdt_install.py"), "--target", str(proj), "--tools", "all"]
        r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8")
        check(r.returncode == 0, f"installer failed: {r.stderr}")
        for rel in ["CLAUDE.md", "AGENTS.md", "GEMINI.md", ".claude/skills/urdt-orchestrator/SKILL.md", ".agents/skills/urdt-intake-grill/SKILL.md",
                    ".cursor/rules/urdt-pd.mdc", ".github/copilot-instructions.md", "mcp-server/server.py", "requirements/README.md", "library/README.md"]:
            check((proj / rel).exists(), f"installer did not create {rel}")
        for rel, keys in [(".mcp.json", ["mcpServers", "urdt-pd"]), (".cursor/mcp.json", ["mcpServers", "urdt-pd"]), (".vscode/mcp.json", ["servers", "urdt-pd"]), (".gemini/settings.json", ["mcpServers", "urdt-pd"])]:
            data = json.loads((proj / rel).read_text(encoding="utf-8"))
            entry = data[keys[0]][keys[1]]
            check(Path(entry["command"]).exists() and entry["args"][0].endswith("server.py"), f"{rel} must use an absolute Python path and the project's server")
        # merging keeps other servers; second run is idempotent
        mcp = json.loads((proj / ".mcp.json").read_text(encoding="utf-8"))
        mcp["mcpServers"]["other"] = {"command": "x"}
        (proj / ".mcp.json").write_text(json.dumps(mcp), encoding="utf-8")
        r2 = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8")
        check("other" in json.loads((proj / ".mcp.json").read_text(encoding="utf-8"))["mcpServers"], "installer must keep other MCP servers")
        check(" write " not in r2.stdout.replace("write    ", " write "), "second run must not rewrite team files")
        # the installed server really starts and lists its tools
        req = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}\n'
        out = subprocess.run([sys.executable, str(proj / "mcp-server" / "server.py")], input=req, capture_output=True, text=True, encoding="utf-8").stdout
        tools = [json.loads(line) for line in out.splitlines() if '"id": 2' in line or '"id":2' in line]
        check(tools and len(tools[0]["result"]["tools"]) == 39, "installed server must list 39 tools")
        bad = subprocess.run([sys.executable, str(ROOT / "scripts" / "urdt_install.py"), "--target", str(proj), "--tools", "nope"], capture_output=True, text=True)
        check(bad.returncode == 2, "unknown tool names must be rejected")


if __name__ == "__main__":
    for t in [test_requirements, test_change_package, test_installer]:
        t()
    if FAILS:
        print("[FAIL] Requirements / change packages / installer:")
        for f in FAILS:
            print("  -", f)
        sys.exit(1)
    print("[PASS] Requirements baseline, change packages (ECR -> ECO merge) and the 6-tool installer verified.")
