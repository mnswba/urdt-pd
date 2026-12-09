"""Promptfoo Python test loader bridging evals/behavioral_scenarios.json -> promptfooconfig.yaml."""
import json
from pathlib import Path


def load_tests():
    scenarios_path = Path(__file__).resolve().parent / "behavioral_scenarios.json"
    data = json.loads(scenarios_path.read_text(encoding="utf-8"))
    tests = []
    for case in data.get("behavioral_rubric_cases", []):
        tests.append({
            "description": f"[{case['id']} | {case['category']}] {case['expected_dept']}",
            "vars": {
                "expected_dept": case["expected_dept"],
                "user_prompt": case["user_prompt"],
                "must_do": "; ".join(case["must_do"]),
                "must_not_do": "; ".join(case["must_not_do"]),
            },
        })
    return tests
