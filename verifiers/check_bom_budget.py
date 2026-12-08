#!/usr/bin/env python3
"""Deterministic Verifier: Checks BOM CSV completeness and total cost against budget."""
import csv
import sys
from pathlib import Path

def verify_bom(csv_path: Path, max_budget: float) -> int:
    if not csv_path.exists():
        print(f"[INFO] BOM file not found yet at {csv_path}. Run Dept 1 to generate it.")
        return 0
    total = 0.0
    missing = []
    with csv_path.open("r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for i, row in enumerate(reader, start=2):
            model = (row.get("Model") or row.get("Exact Model #") or "").strip()
            if not model:
                missing.append(f"Row {i}: missing exact Model #")
            try:
                qty = float(row.get("Qty", 0))
                unit = float(row.get("Unit Cost", 0))
                total += qty * unit
            except ValueError:
                missing.append(f"Row {i}: invalid numeric Qty or Unit Cost")
    print(f"BOM Total Calculated: {total:,.2f} (Budget Cap: {max_budget:,.2f})")
    if missing:
        for m in missing:
            print(f"[FAIL] {m}")
        return 1
    if total > max_budget:
        print(f"[FAIL] BOM exceeds budget cap by {total - max_budget:,.2f}")
        return 1
    print("[PASS] BOM complete and within budget.")
    return 0

if __name__ == "__main__":
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("docs/01_approved_bom.csv")
    cap = float(sys.argv[2]) if len(sys.argv) > 2 else 1000.0
    sys.exit(verify_bom(path, cap))
