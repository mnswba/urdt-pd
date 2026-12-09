"""Promptfoo Python test loader bridging evals/behavioral_scenarios.json -> promptfooconfig.yaml with injected SKILL.md content."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_tests():
    scenarios_path = ROOT / "evals" / "behavioral_scenarios.json"
    data = json.loads(scenarios_path.read_text(encoding="utf-8"))
    tests = []
    for case in data.get("behavioral_rubric_cases", []):
        dept = case["expected_dept"]
        skill_path = ROOT / "skills" / dept / "SKILL.md"
        skill_content = skill_path.read_text(encoding="utf-8") if skill_path.exists() else ""
        tests.append({
            "description": f"[{case['id']} | {case['category']}] {dept}",
            "vars": {
                "expected_dept": dept,
                "skill_content": skill_content,
                "user_prompt": case["user_prompt"],
                "must_do": "; ".join(case["must_do"]),
                "must_not_do": "; ".join(case["must_not_do"]),
            },
        })
    return tests
