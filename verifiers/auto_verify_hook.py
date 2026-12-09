#!/usr/bin/env python3
"""
URDT-PD v2.0 Auto-Running Post-Edit Verification Hook (`verifiers/auto_verify_hook.py`).
- Accepts one or more modified file paths as CLI arguments, via Claude Code PostToolUse JSON stdin,
  or falls back to inspecting `git diff --name-only` + `git diff --cached --name-only`.
- Runs ONLY the targeted verifiers matching modified paths:
    * `comms_log.md`             -> `verifiers/check_comms_protocol.py --log <file>`
    * `*bom*.csv`                -> `verifiers/check_bom_budget.py <file> <budget_cap>`
    * `architecture/robot_icd.*` -> matching `verifiers/check_icd_sync.py`
    * `skills/**` or `packs/**`  -> `evals/run_evals.py --skills-only` (or full `evals/run_evals.py`)
- Returns exit code `2` with an actionable stderr/stdout report if any invariant breaks so the AI agent self-corrects immediately.
"""
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import List, Set, Tuple

ROOT = Path(__file__).resolve().parent.parent


def _extract_paths_from_stdin() -> List[str]:
    if sys.stdin is None or sys.stdin.isatty():
        return []
    try:
        raw = sys.stdin.read().strip()
        if not raw:
            return []
        payload = json.loads(raw)
        paths: List[str] = []
        tool_in = payload.get("tool_input") or payload.get("input") or {}
        for key in ("file_path", "path", "target_file", "TargetFile"):
            val = tool_in.get(key) or payload.get(key)
            if isinstance(val, str) and val.strip():
                paths.append(val.strip())
        return paths
    except Exception:
        return []


def _git_modified_files() -> List[str]:
    found: Set[str] = set()
    for cmd in (["git", "diff", "--name-only"], ["git", "diff", "--cached", "--name-only"]):
        try:
            r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, check=False)
            if r.returncode == 0:
                for ln in r.stdout.splitlines():
                    if ln.strip():
                        found.add(ln.strip())
        except Exception:
            pass
    return sorted(found)


def _lookup_bom_budget(bom_file: Path) -> float:
    # Look for sibling or parent .urdt/project_state.json or project_state.json for cost_cap_usd
    for parent in [bom_file.parent, bom_file.parent.parent, ROOT]:
        for candidate in [parent / ".urdt" / "project_state.json", parent / "project_state.json"]:
            if candidate.is_file():
                try:
                    st = json.loads(candidate.read_text(encoding="utf-8"))
                    cap = (st.get("budgets") or {}).get("cost_cap_usd")
                    if isinstance(cap, (int, float)) and cap > 0:
                        return float(cap)
                except Exception:
                    pass
    return 1500.0


def build_verification_plan(raw_paths: List[str]) -> List[Tuple[str, List[str], Path]]:
    plan: List[Tuple[str, List[str], Path]] = []
    seen_keys: Set[str] = set()

    for rp in raw_paths:
        p = Path(rp)
        abs_p = p.resolve() if p.is_absolute() else (ROOT / p).resolve()
        try:
            rel_posix = abs_p.relative_to(ROOT).as_posix()
        except ValueError:
            rel_posix = abs_p.as_posix()
        low_name = abs_p.name.lower()

        # 1. comms_log.md -> check_comms_protocol.py
        if low_name == "comms_log.md" and abs_p.exists():
            key = f"comms:{abs_p}"
            if key not in seen_keys:
                seen_keys.add(key)
                plan.append((
                    f"Comms Governance ({rel_posix})",
                    [sys.executable, str(ROOT / "verifiers" / "check_comms_protocol.py"), "--log", str(abs_p)],
                    ROOT,
                ))

        # 2. *bom*.csv -> check_bom_budget.py (delegates to solvers.rollup_bom_budget w/ 25% contingency & backup check)
        if "bom" in low_name and low_name.endswith(".csv") and abs_p.exists():
            key = f"bom:{abs_p}"
            if key not in seen_keys:
                seen_keys.add(key)
                cap = _lookup_bom_budget(abs_p)
                plan.append((
                    f"BOM Models, Backups & 25% Contingency Cap ({rel_posix} <= ${cap:.2f})",
                    [
                        sys.executable,
                        str(ROOT / "verifiers" / "check_bom_budget.py"),
                        str(abs_p),
                        str(cap),
                        "--contingency",
                        "25.0",
                    ],
                    ROOT,
                ))

        # 3. architecture/robot_icd.* -> check_icd_sync.py
        if low_name.startswith("robot_icd.") and abs_p.parent.name == "architecture":
            proj_dir = abs_p.parent.parent
            verifier = proj_dir / "verifiers" / "check_icd_sync.py"
            if not verifier.exists():
                verifier = ROOT / "examples" / "quadruped-sub30cm" / "verifiers" / "check_icd_sync.py"
            if verifier.exists():
                key = f"icd:{verifier}"
                if key not in seen_keys:
                    seen_keys.add(key)
                    plan.append((
                        f"Binary ICD C++/Python Parity ({rel_posix})",
                        [sys.executable, str(verifier)],
                        proj_dir,
                    ))

        # 4. skills/** or packs/** or mcp-server/** -> evals/run_evals.py
        if rel_posix.startswith("skills/") or rel_posix.startswith("packs/") or rel_posix.startswith("mcp-server/"):
            key = "evals:run_evals"
            if key not in seen_keys:
                seen_keys.add(key)
                plan.append((
                    "URDT-PD Golden Evals Suite (evals/run_evals.py)",
                    [sys.executable, str(ROOT / "evals" / "run_evals.py")],
                    ROOT,
                ))

    return plan


def main() -> int:
    cli_paths = [a for a in sys.argv[1:] if not a.startswith("--")]
    env_path = os.environ.get("URDT_MODIFIED_FILE", "").strip()
    targets: List[str] = []
    if cli_paths:
        targets.extend(cli_paths)
    elif env_path:
        targets.append(env_path)
    else:
        stdin_paths = _extract_paths_from_stdin()
        if stdin_paths:
            targets.extend(stdin_paths)
        else:
            targets.extend(_git_modified_files())

    if not targets:
        print("[PASS] auto_verify_hook: No modified URDT invariant files detected.")
        return 0

    plan = build_verification_plan(targets)
    if not plan:
        print(f"[PASS] auto_verify_hook: Checked {len(targets)} file(s); no gate-invariant verifier triggered.")
        return 0

    failures: List[Tuple[str, str]] = []
    for title, cmd, cwd in plan:
        r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True)
        out = (r.stdout + "\n" + r.stderr).strip()
        if r.returncode != 0:
            failures.append((title, out))
        else:
            print(f"[PASS] auto_verify_hook -> {title}")

    if failures:
        sys.stderr.write("\n=== [URDT-PD AUTO-VERIFIER BLOCKED EDIT (EXIT CODE 2)] ===\n")
        sys.stderr.write("One or more deterministic engineering invariants broke. Self-correct immediately:\n\n")
        for title, report in failures:
            sys.stderr.write(f"--- FAILED: {title} ---\n{report}\n\n")
        return 2

    return 0


if __name__ == "__main__":
    sys.exit(main())
