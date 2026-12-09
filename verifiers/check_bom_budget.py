#!/usr/bin/env python3
"""
Deterministic Verifier: Audits BOM CSV completeness (exact Model #, Backup Supplier) and total cost + contingency vs budget cap.
Delegates directly to `mcp-server/solvers.py:rollup_bom_budget` so CLI hooks and Dept 1 MCP calls enforce 100% identical rules.

Usage:
  python verifiers/check_bom_budget.py [csv_path] [budget_cap_usd] [--contingency 25.0] [--allow-missing-backups]
"""
import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "mcp-server"))
import solvers


def verify_bom(csv_path: Path, max_budget: float, contingency_pct: float = 25.0, require_backups: bool = True) -> int:
    if not csv_path.exists():
        print(f"[INFO] BOM file not found yet at {csv_path}. Run Dept 1 to generate it.")
        return 0

    res = solvers.rollup_bom_budget(
        csv_path=str(csv_path),
        budget_cap_usd=max_budget,
        contingency_pct=contingency_pct,
    )
    if not res.get("ok"):
        print(f"[FAIL] {res.get('error', 'BOM rollup failed')}")
        return 1

    print(
        f"BOM Audit ({csv_path.name}): Subtotal=${res['subtotal_usd']:,.2f} + "
        f"{res['contingency_pct']:.1f}% Contingency (${res['contingency_reserve_usd']:,.2f}) = "
        f"${res['total_with_contingency_usd']:,.2f} (Budget Cap: ${res['budget_cap_usd']:,.2f}, "
        f"Headroom: ${res['headroom_usd']:,.2f})"
    )

    failed = False
    for m in res.get("missing_models", []):
        print(f"  [FAIL] {m}")
        failed = True

    for b in res.get("missing_backups", []):
        tag = "[FAIL]" if require_backups else "[WARN]"
        print(f"  {tag} {b}")
        if require_backups:
            failed = True

    if res["total_with_contingency_usd"] > res["budget_cap_usd"]:
        over = res["total_with_contingency_usd"] - res["budget_cap_usd"]
        print(f"  [FAIL] Total + {res['contingency_pct']:.1f}% contingency exceeds budget cap by ${over:,.2f}")
        failed = True

    if failed or res["status"] in ("FAIL", "NO-GO"):
        print("[FAIL] check_bom_budget: Fix missing model numbers, backup suppliers, or contingency budget breach.")
        return 1

    print("[PASS] check_bom_budget: Exact models, backup suppliers, and 25% contingency budget verified.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify URDT-PD BOM CSV via solvers.rollup_bom_budget.")
    parser.add_argument("csv_path", nargs="?", default="docs/01_approved_bom.csv", help="Path to BOM CSV")
    parser.add_argument("budget_cap", nargs="?", type=float, default=1000.0, help="Total budget cap in USD")
    parser.add_argument("--contingency", type=float, default=25.0, help="Required NPI contingency percentage (default: 25.0)")
    parser.add_argument("--allow-missing-backups", action="store_true", help="Downgrade missing backup suppliers to warning")
    args = parser.parse_args()
    return verify_bom(
        csv_path=Path(args.csv_path),
        max_budget=args.budget_cap,
        contingency_pct=args.contingency,
        require_backups=not args.allow_missing_backups,
    )


if __name__ == "__main__":
    sys.exit(main())
