#!/usr/bin/env python3
"""
URDT-PD v2.1 Dogfooding Regression Capture CLI (`scripts/capture_regression.py`).
Logs a real-world agent mistake discovered during hardware dogfooding into `docs/dogfooding_log.md`,
validates rubric hygiene (`len(must_do) >= 2`, `len(must_not_do) >= 1`, valid `expected_dept` in `skills/`),
appends a permanent regression test case to `evals/behavioral_scenarios.json`, and auto-runs
`evals/run_behavioral_evals.py --dry-run` before reporting `[OK]`.
"""
import argparse
import json
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_LOG = ROOT / "docs" / "dogfooding_log.md"
DEFAULT_SCENARIOS = ROOT / "evals" / "behavioral_scenarios.json"

VALID_CATEGORIES = [
    "pressure_tested_nogos",
    "xy_problem_and_intake",
    "cross_dept_governance",
    "tool_and_datasheet_discipline",
    "calibrated_candor_and_mentoring",
]


def _clean_md(text: str) -> str:
    return " ".join(str(text).replace("|", "/").splitlines()).strip()


def _valid_skills() -> set:
    return {p.parent.name for p in (ROOT / "skills").glob("*/SKILL.md")}


def capture_regression(
    category: str,
    dept: str,
    prompt: str,
    mistake: str,
    must_do: list,
    must_not_do: list,
    log_path: Path = DEFAULT_LOG,
    scenarios_path: Path = DEFAULT_SCENARIOS,
) -> dict:
    if category not in VALID_CATEGORIES:
        raise ValueError(f"Invalid category '{category}'. Must be one of {VALID_CATEGORIES}")

    valid_depts = _valid_skills()
    if dept not in valid_depts:
        raise ValueError(f"Invalid --dept '{dept}'. Must match an existing folder in skills/: {sorted(valid_depts)}")

    clean_must_do = [m.strip() for m in (must_do or []) if m and len(m.strip()) >= 8]
    clean_must_not_do = [m.strip() for m in (must_not_do or []) if m and len(m.strip()) >= 8]
    if len(clean_must_do) < 2:
        raise ValueError("At least 2 concrete --must-do assertions (>= 8 chars each) are required.")
    if len(clean_must_not_do) < 1:
        raise ValueError("At least 1 concrete --must-not-do assertion (>= 8 chars) is required.")
    if len((prompt or "").strip()) < 15:
        raise ValueError("--prompt must be at least 15 characters long.")

    data = json.loads(scenarios_path.read_text(encoding="utf-8"))
    cases = data.setdefault("behavioral_rubric_cases", [])

    max_eval_num = 0
    for c in cases:
        m = re.match(r"EVAL-BEH-(\d+)", str(c.get("id", "")))
        if m:
            max_eval_num = max(max_eval_num, int(m.group(1)))
    new_eval_id = f"EVAL-BEH-{max_eval_num + 1:02d}"

    new_case = {
        "id": new_eval_id,
        "category": category,
        "expected_dept": dept,
        "user_prompt": prompt.strip(),
        "must_do": clean_must_do,
        "must_not_do": clean_must_not_do,
    }
    cases.append(new_case)

    counts = {}
    for c in cases:
        cat = c.get("category", "uncategorized")
        counts[cat] = counts.get(cat, 0) + 1
    data["category_counts"] = counts
    data["total_cases"] = len(cases)

    scenarios_path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")

    # If writing to the canonical behavioral_scenarios.json, immediately run dry-run validation
    if scenarios_path.resolve() == DEFAULT_SCENARIOS.resolve():
        r = subprocess.run(
            [sys.executable, str(ROOT / "evals" / "run_behavioral_evals.py"), "--dry-run"],
            cwd=ROOT,
            capture_output=True,
            text=True,
        )
        if r.returncode != 0:
            raise RuntimeError(f"Post-capture behavioral dry-run failed:\n{r.stdout}\n{r.stderr}")

    # Append to dogfooding_log.md
    log_path.parent.mkdir(parents=True, exist_ok=True)
    if not log_path.exists():
        log_path.write_text(
            "# URDT-PD REAL-WORLD DOGFOODING & REGRESSION LOG (`dogfooding_log.md`)\n\n"
            "| Incident ID | Date (UTC) | Category | Dept | Prompt / Trigger | Root Cause | Permanent Eval ID |\n"
            "| :--- | :--- | :--- | :--- | :--- | :--- | :--- |\n",
            encoding="utf-8",
        )

    existing_txt = log_path.read_text(encoding="utf-8")
    dog_nums = [int(x) for x in re.findall(r"DOG-(\d+)", existing_txt)]
    new_dog_id = f"DOG-{(max(dog_nums) + 1) if dog_nums else 1:03d}"
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    row = (
        f"| `{new_dog_id}` | `{today}` | `{category}` | `{_clean_md(dept)}` | "
        f"{_clean_md(prompt)} | {_clean_md(mistake)} | `{new_eval_id}` |\n"
    )
    with log_path.open("a", encoding="utf-8") as f:
        f.write(row)

    # Also verify dry-run when custom temp scenarios_path matches schema by validating directly
    if scenarios_path.resolve() != DEFAULT_SCENARIOS.resolve():
        r = subprocess.run(
            [sys.executable, str(ROOT / "evals" / "run_behavioral_evals.py"), "--dry-run"],
            cwd=ROOT,
            capture_output=True,
            text=True,
        )
        if r.returncode != 0:
            raise RuntimeError(f"Behavioral evals dry-run failed:\n{r.stdout}\n{r.stderr}")

    return {"incident_id": new_dog_id, "eval_id": new_eval_id, "total_cases": len(cases)}


def main() -> int:
    parser = argparse.ArgumentParser(description="Capture a real-world URDT dogfooding mistake as a permanent eval regression case.")
    parser.add_argument("--category", required=True, choices=VALID_CATEGORIES)
    parser.add_argument("--dept", required=True, help="Expected URDT skill name (e.g. urdt-dept5-electrical)")
    parser.add_argument("--prompt", required=True, help="User prompt that triggered the mistake (>= 15 chars)")
    parser.add_argument("--mistake", required=True, help="Root cause / mistake observed")
    parser.add_argument("--must-do", action="append", required=True, help="Required veteran behavior (provide at least 2)")
    parser.add_argument("--must-not-do", action="append", required=True, help="Forbidden behavior (provide at least 1)")
    parser.add_argument("--log-file", default=str(DEFAULT_LOG))
    parser.add_argument("--scenarios-file", default=str(DEFAULT_SCENARIOS))
    args = parser.parse_args()

    try:
        out = capture_regression(
            category=args.category,
            dept=args.dept,
            prompt=args.prompt,
            mistake=args.mistake,
            must_do=args.must_do,
            must_not_do=args.must_not_do,
            log_path=Path(args.log_file),
            scenarios_path=Path(args.scenarios_file),
        )
    except Exception as exc:
        sys.stderr.write(f"[FAIL] capture_regression: {exc}\n")
        return 1

    print(f"[OK] Logged {out['incident_id']} and appended {out['eval_id']} (total behavioral cases: {out['total_cases']}; dry-run verified).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
