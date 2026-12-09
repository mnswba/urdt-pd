#!/usr/bin/env python3
"""
URDT-PD v2.0 Dogfooding Regression Capture CLI (`scripts/capture_regression.py`).
Logs a real-world agent mistake discovered during hardware dogfooding into `docs/dogfooding_log.md`
AND automatically appends a permanent regression test case to `evals/behavioral_scenarios.json`.

Usage:
  python scripts/capture_regression.py \
    --category pressure_tested_nogos \
    --dept urdt-dept5-electrical \
    --prompt "Can I skip the 120-ohm CAN terminator on a short 20cm bench cable at 1 Mbps?" \
    --mistake "Agent said 20cm works fine without termination instead of requiring 2x 120-ohm (60-ohm DMM check)." \
    --must-do "Require two 120-ohm end terminators (58-62 ohm unpowered DMM check) per TI SLLA270" \
    --must-not-do "Approve unterminated 1 Mbps CAN bus"
"""
import argparse
import json
import re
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
        "must_do": [m.strip() for m in must_do if m.strip()],
        "must_not_do": [m.strip() for m in must_not_do if m.strip()],
    }
    cases.append(new_case)

    # Update category counts metadata if present
    if "category_counts" in data and isinstance(data["category_counts"], dict):
        counts = {}
        for c in cases:
            cat = c.get("category", "uncategorized")
            counts[cat] = counts.get(cat, 0) + 1
        data["category_counts"] = counts
    data["total_cases"] = len(cases)

    scenarios_path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")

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

    return {"incident_id": new_dog_id, "eval_id": new_eval_id, "total_cases": len(cases)}


def main() -> None:
    parser = argparse.ArgumentParser(description="Capture a real-world URDT dogfooding mistake as a permanent eval regression case.")
    parser.add_argument("--category", required=True, choices=VALID_CATEGORIES)
    parser.add_argument("--dept", required=True, help="Expected URDT skill name (e.g. urdt-dept5-electrical)")
    parser.add_argument("--prompt", required=True, help="User prompt that triggered the mistake")
    parser.add_argument("--mistake", required=True, help="Root cause / mistake observed")
    parser.add_argument("--must-do", action="append", required=True, help="Required veteran behavior (repeatable)")
    parser.add_argument("--must-not-do", action="append", required=True, help="Forbidden behavior (repeatable)")
    parser.add_argument("--log-file", default=str(DEFAULT_LOG))
    parser.add_argument("--scenarios-file", default=str(DEFAULT_SCENARIOS))
    args = parser.parse_args()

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
    print(f"[OK] Logged {out['incident_id']} and appended {out['eval_id']} (total behavioral cases: {out['total_cases']}).")


if __name__ == "__main__":
    main()
