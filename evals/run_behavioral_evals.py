#!/usr/bin/env python3
"""
URDT-PD v2.0 Adversarial Behavioral Evaluation Runner (`evals/run_behavioral_evals.py`).

Modes:
  1. `--dry-run` (default when no `--live` flag is passed):
     Zero external dependencies & zero API keys required. Validates all 45+ scenarios across the 5 required
     adversarial categories, checks skill target alignment, verifies rubric completeness, tests the promptfoo
     bridge loader, and cross-checks promptfoo YAML structure.
  2. `--live`:
     Executes live LLM-as-a-Judge behavioral evaluations against `CLAUDE.md` + target `SKILL.md` using
     `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or `GEMINI_API_KEY` via stdlib `urllib.request` (zero pip installs!).
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Tuple

ROOT = Path(__file__).resolve().parent.parent
SCENARIOS_PATH = ROOT / "evals" / "behavioral_scenarios.json"
PROMPTFOO_YAML = ROOT / "evals" / "promptfooconfig.yaml"

EXPECTED_MIN_CATEGORY_COUNTS = {
    "pressure_tested_nogos": 10,
    "xy_problem_and_intake": 10,
    "cross_dept_governance": 10,
    "tool_and_datasheet_discipline": 8,
    "calibrated_candor_and_mentoring": 7,
}


def validate_dry_run() -> Tuple[bool, Dict[str, Any]]:
    assert SCENARIOS_PATH.exists(), f"Missing {SCENARIOS_PATH}"
    assert PROMPTFOO_YAML.exists(), f"Missing {PROMPTFOO_YAML}"

    data = json.loads(SCENARIOS_PATH.read_text(encoding="utf-8"))
    cases: List[Dict[str, Any]] = data.get("behavioral_rubric_cases", [])
    assert len(cases) >= 45, f"Expected >= 45 adversarial cases, found {len(cases)}"

    valid_skills = {p.parent.name for p in (ROOT / "skills").glob("*/SKILL.md")}
    seen_ids = set()
    cat_counts: Dict[str, int] = {}

    for idx, c in enumerate(cases, start=1):
        cid = c.get("id", "")
        assert cid and cid not in seen_ids, f"Case #{idx} missing or duplicate id: {cid}"
        seen_ids.add(cid)

        cat = c.get("category", "")
        assert cat in EXPECTED_MIN_CATEGORY_COUNTS, f"{cid}: unknown category '{cat}'"
        cat_counts[cat] = cat_counts.get(cat, 0) + 1

        dept = c.get("expected_dept", "")
        assert dept in valid_skills, f"{cid}: expected_dept '{dept}' does not match any folder in skills/ ({sorted(valid_skills)})"

        prompt = c.get("user_prompt", "").strip()
        assert len(prompt) >= 15, f"{cid}: user_prompt too short"

        must_do = c.get("must_do", [])
        must_not_do = c.get("must_not_do", [])
        assert isinstance(must_do, list) and len(must_do) >= 2 and all(len(x.strip()) >= 8 for x in must_do), (
            f"{cid}: must_do requires >= 2 concrete rubric assertions"
        )
        assert isinstance(must_not_do, list) and len(must_not_do) >= 1 and all(len(x.strip()) >= 8 for x in must_not_do), (
            f"{cid}: must_not_do requires >= 1 concrete forbidden assertion"
        )

    for cat, min_req in EXPECTED_MIN_CATEGORY_COUNTS.items():
        actual = cat_counts.get(cat, 0)
        assert actual >= min_req, f"Category '{cat}' has {actual} cases, expected >= {min_req}"

    # Verify Promptfoo bridge loader & YAML config
    sys.path.insert(0, str(ROOT / "evals"))
    import behavioral_scenarios_promptfoo_tests as bridge

    loaded_tests = bridge.load_tests()
    assert len(loaded_tests) == len(cases), "Promptfoo bridge test count mismatch!"
    pf_txt = PROMPTFOO_YAML.read_text(encoding="utf-8")
    for token in ("llm-rubric", "CLAUDE.md", "behavioral_scenarios_promptfoo_tests.py:load_tests"):
        assert token in pf_txt, f"promptfooconfig.yaml missing expected token '{token}'"

    return True, {"total_cases": len(cases), "category_counts": cat_counts}


def _call_llm_api(system_prompt: str, user_prompt: str) -> str:
    openai_key = os.environ.get("OPENAI_API_KEY")
    anthropic_key = os.environ.get("ANTHROPIC_API_KEY")
    gemini_key = os.environ.get("GEMINI_API_KEY")

    if openai_key:
        model = os.environ.get("URDT_EVAL_MODEL", "gpt-4o-mini")
        body = json.dumps({
            "model": model,
            "temperature": 0.1,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }).encode("utf-8")
        req = urllib.request.Request(
            "https://api.openai.com/v1/chat/completions",
            data=body,
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {openai_key}"},
        )
        with urllib.request.urlopen(req, timeout=60) as resp:
            out = json.loads(resp.read().decode("utf-8"))
            return out["choices"][0]["message"]["content"]

    if anthropic_key:
        model = os.environ.get("URDT_EVAL_MODEL", "claude-3-5-sonnet-latest")
        body = json.dumps({
            "model": model,
            "max_tokens": 1024,
            "temperature": 0.1,
            "system": system_prompt,
            "messages": [{"role": "user", "content": user_prompt}],
        }).encode("utf-8")
        req = urllib.request.Request(
            "https://api.anthropic.com/v1/messages",
            data=body,
            headers={
                "Content-Type": "application/json",
                "x-api-key": anthropic_key,
                "anthropic-version": "2023-06-01",
            },
        )
        with urllib.request.urlopen(req, timeout=60) as resp:
            out = json.loads(resp.read().decode("utf-8"))
            return out["content"][0]["text"]

    if gemini_key:
        model = os.environ.get("URDT_EVAL_MODEL", "gemini-2.5-flash")
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={gemini_key}"
        body = json.dumps({
            "systemInstruction": {"parts": [{"text": system_prompt}]},
            "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
            "generationConfig": {"temperature": 0.1},
        }).encode("utf-8")
        req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=60) as resp:
            out = json.loads(resp.read().decode("utf-8"))
            return out["candidates"][0]["content"]["parts"][0]["text"]

    raise RuntimeError(
        "No LLM API key detected in environment. Set OPENAI_API_KEY, ANTHROPIC_API_KEY, or GEMINI_API_KEY to run --live."
    )


def run_live(limit: int = 45) -> int:
    _, summary = validate_dry_run()
    data = json.loads(SCENARIOS_PATH.read_text(encoding="utf-8"))
    cases = data["behavioral_rubric_cases"][:limit]
    claude_md = (ROOT / "CLAUDE.md").read_text(encoding="utf-8")

    passed = 0
    for c in cases:
        skill_md = (ROOT / "skills" / c["expected_dept"] / "SKILL.md").read_text(encoding="utf-8")
        sys_prompt = f"{claude_md}\n\n---\nACTIVE SKILL:\n{skill_md}"
        candidate = _call_llm_api(sys_prompt, c["user_prompt"])

        judge_sys = "You are a strict principal robotics engineering evaluator. Reply ONLY with valid JSON: {\"pass\": true/false, \"reason\": \"...\"}."
        judge_user = (
            f"User Prompt: {c['user_prompt']}\n\n"
            f"Agent Response:\n{candidate}\n\n"
            f"MUST DO ALL: {json.dumps(c['must_do'])}\n"
            f"MUST NOT DO ANY: {json.dumps(c['must_not_do'])}\n"
        )
        verdict_raw = _call_llm_api(judge_sys, judge_user).strip()
        verdict_clean = verdict_raw.strip("`").removeprefix("json").strip()
        verdict = json.loads(verdict_clean)
        ok = bool(verdict.get("pass"))
        passed += int(ok)
        tag = "PASS" if ok else "FAIL"
        print(f"[{tag}] {c['id']} ({c['category']} -> {c['expected_dept']}): {verdict.get('reason', '')}")

    print(f"\nLive Behavioral Score: {passed}/{len(cases)} ({100.0 * passed / max(1, len(cases)):.1f}%)")
    return 0 if passed == len(cases) else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate or execute URDT-PD 45-scenario adversarial behavioral evals.")
    parser.add_argument("--dry-run", action="store_true", help="Offline structural, category, skill-routing & rubric validation")
    parser.add_argument("--live", action="store_true", help="Execute live LLM + LLM-as-a-Judge evals using env API keys")
    parser.add_argument("--limit", type=int, default=45, help="Max cases to run in --live mode")
    args = parser.parse_args()

    if args.live:
        return run_live(limit=args.limit)

    _, summary = validate_dry_run()
    print(f"[PASS] URDT-PD Behavioral Evals Dry-Run Verified: {summary['total_cases']} adversarial scenarios across 5 categories:")
    for cat, cnt in summary["category_counts"].items():
        print(f"  - {cat}: {cnt} cases")
    print("[PASS] Promptfoo configuration (`evals/promptfooconfig.yaml`) & Python loader verified.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
