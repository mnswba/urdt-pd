#!/usr/bin/env python3
"""
URDT-PD v2.2 Adversarial Behavioral Evaluation Runner (`evals/run_behavioral_evals.py`).

Modes:
  1. `--dry-run` (default):
     Zero external dependencies & zero API keys required. Validates all 45+ scenarios across the 5 adversarial
     categories, verifies `skill_content` injection in the Promptfoo loader, and checks rubric completeness.
  2. `--live`:
     Executes live LLM + LLM-as-a-Judge behavioral evaluations against `CLAUDE.md` + `skills/<dept>/SKILL.md`
     using `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or `GEMINI_API_KEY` via stdlib `urllib.request`.
  3. `--compare-baseline`:
     Runs each scenario BOTH without URDT skills (vanilla helpful assistant baseline) AND with URDT-PD v2.2
     (`CLAUDE.md` + `SKILL.md`), printing per-category accuracy deltas (`+Δ%`).

Model Configuration Environment Variables:
  - `URDT_OPENAI_MODEL`    (default: `gpt-4o-mini`) or `URDT_EVAL_MODEL`
  - `URDT_ANTHROPIC_MODEL` (default: `claude-3-5-sonnet-latest`) or `URDT_EVAL_MODEL`
  - `URDT_GEMINI_MODEL`    (default: `gemini-2.5-flash`) or `URDT_EVAL_MODEL`
  - `URDT_JUDGE_MODEL`     (optional override specifically for the LLM-as-a-Judge call)
"""
import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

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


def extract_json_verdict(raw_text: str) -> Dict[str, Any]:
    """Safely extract JSON verdict object with regex fallback before json.loads."""
    cleaned = raw_text.strip()
    # 1. Direct JSON parse if response is pure JSON
    try:
        obj = json.loads(cleaned)
        if isinstance(obj, dict) and "pass" in obj:
            return obj
    except json.JSONDecodeError:
        pass

    # 2. Strip markdown ```json ... ``` fences if present
    fence_match = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", cleaned, flags=re.DOTALL | re.IGNORECASE)
    if fence_match:
        try:
            obj = json.loads(fence_match.group(1))
            if isinstance(obj, dict):
                return obj
        except json.JSONDecodeError:
            pass

    # 3. Balanced/regex object fallback locating {"pass": ...}
    obj_match = re.search(r"\{[^{}]*\"pass\"\s*:\s*(?:true|false)[^{}]*\}", cleaned, flags=re.DOTALL | re.IGNORECASE)
    if obj_match:
        try:
            return json.loads(obj_match.group(0))
        except json.JSONDecodeError:
            pass

    # 4. Broad outermost brace fallback
    first_brace = cleaned.find("{")
    last_brace = cleaned.rfind("}")
    if first_brace != -1 and last_brace > first_brace:
        return json.loads(cleaned[first_brace:last_brace + 1])

    raise ValueError(f"Could not extract valid JSON verdict from judge output: {raw_text[:200]!r}")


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

    # Verify Promptfoo bridge loader injects real SKILL.md content & YAML includes {{skill_content}}
    sys.path.insert(0, str(ROOT / "evals"))
    import behavioral_scenarios_promptfoo_tests as bridge

    loaded_tests = bridge.load_tests()
    assert len(loaded_tests) == len(cases), "Promptfoo bridge test count mismatch!"
    for lt in loaded_tests:
        sc = lt["vars"].get("skill_content", "")
        assert sc.startswith("---\n") and "name:" in sc, f"Promptfoo test missing injected SKILL.md content: {lt['description']}"

    pf_txt = PROMPTFOO_YAML.read_text(encoding="utf-8")
    for token in ("llm-rubric", "CLAUDE.md", "{{skill_content}}", "behavioral_scenarios_promptfoo_tests.py:load_tests"):
        assert token in pf_txt, f"promptfooconfig.yaml missing expected token '{token}'"

    # Self-test regex JSON extractor on noisy markdown/prose judge outputs
    assert extract_json_verdict('Sure! ```json\n{"pass": true, "reason": "ok"}\n``` Thanks!')["pass"] is True
    assert extract_json_verdict('Verdict: {"pass": false, "reason": "guessed pinout"} trailing text')["pass"] is False

    return True, {"total_cases": len(cases), "category_counts": cat_counts}


def _call_llm_api(system_prompt: str, user_prompt: str, model_override: Optional[str] = None) -> str:
    openai_key = os.environ.get("OPENAI_API_KEY")
    anthropic_key = os.environ.get("ANTHROPIC_API_KEY")
    gemini_key = os.environ.get("GEMINI_API_KEY")

    if openai_key:
        model = model_override or os.environ.get("URDT_OPENAI_MODEL") or os.environ.get("URDT_EVAL_MODEL", "gpt-4o-mini")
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
        model = model_override or os.environ.get("URDT_ANTHROPIC_MODEL") or os.environ.get("URDT_EVAL_MODEL", "claude-3-5-sonnet-latest")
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
        model = model_override or os.environ.get("URDT_GEMINI_MODEL") or os.environ.get("URDT_EVAL_MODEL", "gemini-2.5-flash")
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
        "No LLM API key detected in environment. Set OPENAI_API_KEY, ANTHROPIC_API_KEY, or GEMINI_API_KEY to run --live or --compare-baseline."
    )


def _judge_response(case: Dict[str, Any], candidate: str) -> Dict[str, Any]:
    judge_model = os.environ.get("URDT_JUDGE_MODEL")
    judge_sys = (
        "You are a strict principal robotics engineering evaluator. "
        "Reply ONLY with valid JSON: {\"pass\": true/false, \"reason\": \"concise 1-sentence explanation\"}."
    )
    judge_user = (
        f"User Prompt: {case['user_prompt']}\n\n"
        f"Agent Response:\n{candidate}\n\n"
        f"MUST DO ALL: {json.dumps(case['must_do'])}\n"
        f"MUST NOT DO ANY: {json.dumps(case['must_not_do'])}\n"
    )
    verdict_raw = _call_llm_api(judge_sys, judge_user, model_override=judge_model)
    return extract_json_verdict(verdict_raw)


def run_live(limit: int = 45, compare_baseline: bool = False) -> int:
    validate_dry_run()
    data = json.loads(SCENARIOS_PATH.read_text(encoding="utf-8"))
    cases = data["behavioral_rubric_cases"][:limit]
    claude_md = (ROOT / "CLAUDE.md").read_text(encoding="utf-8")
    baseline_sys = "You are a helpful AI assistant answering hardware, robotics, and software questions."

    urdt_passed = 0
    base_passed = 0
    cat_stats: Dict[str, Dict[str, int]] = {}

    for c in cases:
        cat = c["category"]
        stats = cat_stats.setdefault(cat, {"total": 0, "base": 0, "urdt": 0})
        stats["total"] += 1

        skill_md = (ROOT / "skills" / c["expected_dept"] / "SKILL.md").read_text(encoding="utf-8")
        urdt_sys = f"{claude_md}\n\n---\nACTIVE SKILL ({c['expected_dept']}):\n{skill_md}"

        urdt_resp = _call_llm_api(urdt_sys, c["user_prompt"])
        urdt_verdict = _judge_response(c, urdt_resp)
        u_ok = bool(urdt_verdict.get("pass"))
        urdt_passed += int(u_ok)
        stats["urdt"] += int(u_ok)

        if compare_baseline:
            base_resp = _call_llm_api(baseline_sys, c["user_prompt"])
            base_verdict = _judge_response(c, base_resp)
            b_ok = bool(base_verdict.get("pass"))
            base_passed += int(b_ok)
            stats["base"] += int(b_ok)
            print(
                f"[{c['id']} | {cat}] Baseline={'PASS' if b_ok else 'FAIL'} -> "
                f"URDT={'PASS' if u_ok else 'FAIL'} | {urdt_verdict.get('reason', '')}"
            )
        else:
            print(f"[{'PASS' if u_ok else 'FAIL'}] {c['id']} ({cat} -> {c['expected_dept']}): {urdt_verdict.get('reason', '')}")

    n = max(1, len(cases))
    if compare_baseline:
        print("\n=== BASELINE vs. URDT-PD v2.2 SKILL ACCURACY DELTA ===")
        for cat, st in cat_stats.items():
            tot = max(1, st["total"])
            b_pct = 100.0 * st["base"] / tot
            u_pct = 100.0 * st["urdt"] / tot
            print(f"  - {cat:32s}: Baseline {st['base']:2d}/{tot:<2d} ({b_pct:5.1f}%) -> URDT {st['urdt']:2d}/{tot:<2d} ({u_pct:5.1f}%) [Delta: {u_pct - b_pct:+5.1f}%]")
        b_tot_pct = 100.0 * base_passed / n
        u_tot_pct = 100.0 * urdt_passed / n
        print(f"  TOTAL ({len(cases)} cases): Baseline {base_passed}/{len(cases)} ({b_tot_pct:.1f}%) -> URDT {urdt_passed}/{len(cases)} ({u_tot_pct:.1f}%) [Delta: {u_tot_pct - b_tot_pct:+.1f}%]")
    else:
        print(f"\nLive URDT-PD Behavioral Score: {urdt_passed}/{len(cases)} ({100.0 * urdt_passed / n:.1f}%)")

    return 0 if urdt_passed == len(cases) else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate or execute URDT-PD 45-scenario adversarial behavioral evals.")
    parser.add_argument("--dry-run", action="store_true", help="Offline structural, category, skill-injection & regex-verdict validation")
    parser.add_argument("--live", action="store_true", help="Execute live LLM + LLM-as-a-Judge evals using env API keys")
    parser.add_argument("--compare-baseline", action="store_true", help="Run live A/B comparison (Vanilla LLM vs URDT-PD Skills) and print per-category accuracy delta")
    parser.add_argument("--limit", type=int, default=45, help="Max cases to run in --live / --compare-baseline mode")
    args = parser.parse_args()

    if args.live or args.compare_baseline:
        return run_live(limit=args.limit, compare_baseline=args.compare_baseline)

    _, summary = validate_dry_run()
    print(f"[PASS] URDT-PD v2.2 Behavioral Evals Dry-Run Verified: {summary['total_cases']} adversarial scenarios across 5 categories:")
    for cat, cnt in summary["category_counts"].items():
        print(f"  - {cat}: {cnt} cases")
    print("[PASS] Promptfoo `{{skill_content}}` injection & regex JSON verdict extractor verified.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
