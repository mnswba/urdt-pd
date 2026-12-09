#!/usr/bin/env python3
"""
Deterministic Verifier: Audits comms_log.md for missing Dept 2 CC, 3-iteration loop breaches, and open Gate blockers.
Usage:
  python verifiers/check_comms_protocol.py [P1..P6] [--log path/to/comms_log.md]
"""
import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_LOG_PATH = ROOT / "docs" / "comms_log.md"


def parse_log(path: Path):
    rows = []
    if not path.exists():
        return rows
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line.startswith("|") or line.startswith("| ID") or line.startswith("| :---"):
            continue
        cols = [c.strip().strip("`") for c in line.strip("|").split("|")]
        if len(cols) >= 9:
            rows.append({
                "id": cols[0],
                "type": cols[1].upper(),
                "phase": cols[2].upper(),
                "from": cols[3],
                "to": cols[4],
                "cc": cols[5],
                "iter": int(re.sub(r"[^0-9]", "", cols[6]) or "1"),
                "status": cols[7].upper(),
                "summary": cols[8],
            })
    return rows


def audit_comms_log(log_path: Path, phase_filter: str = None) -> int:
    if phase_filter and phase_filter.isdigit():
        phase_filter = f"P{phase_filter}"
    elif phase_filter:
        phase_filter = phase_filter.upper()

    if not log_path.exists():
        print(f"[FAIL] Missing communication log at {log_path}")
        return 1

    rows = parse_log(log_path)
    blockers = []
    loop_breaches = []
    missing_cc = []

    for r in rows:
        if r["type"] in ("DR", "ECR") and "DEPT 2" not in r["cc"].upper() and "DEPT 2" not in r["to"].upper():
            missing_cc.append(f"{r['id']} ({r['type']}): must route to or CC Dept 2 (Architect)!")
        if r["iter"] >= 3 and r["status"] == "OPEN":
            loop_breaches.append(f"{r['id']}: reached iteration {r['iter']} without ESCALATED/RESOLVED status!")
        if r["status"] in ("OPEN", "ESCALATED") and r["type"] in ("VVQ", "DR", "ECR"):
            if phase_filter is None or r["phase"] == phase_filter:
                blockers.append(f"{r['id']} [{r['type']} | {r['phase']} | {r['from']} -> {r['to']}]: {r['summary']}")

    print(f"Audited {len(rows)} inter-department tickets in {log_path}" + (f" (Phase {phase_filter})" if phase_filter else ""))
    for m in missing_cc:
        print(f"  [FAIL] Governance: {m}")
    for b in loop_breaches:
        print(f"  [FAIL] 3-Iteration Circuit Breaker: {b}")
    for bl in blockers:
        print(f"  [BLOCK] Open Gate Blocker: {bl}")

    if missing_cc or loop_breaches or blockers:
        print("[FAIL] check_comms_protocol: Resolve or escalate blocking tickets before signing Stage Gate.")
        return 1

    print("[PASS] check_comms_protocol: Zero open gate blockers, zero loop breaches, full Dept 2 governance verified.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Audit URDT-PD inter-department comms_log.md governance.")
    parser.add_argument("phase", nargs="?", default=None, help="Optional phase filter (e.g. P1, P2, 2)")
    parser.add_argument("--log", default=str(DEFAULT_LOG_PATH), help="Path to comms_log.md")
    args = parser.parse_args()
    return audit_comms_log(Path(args.log), args.phase)


if __name__ == "__main__":
    sys.exit(main())
