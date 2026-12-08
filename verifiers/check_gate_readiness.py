#!/usr/bin/env python3
"""Deterministic Verifier: Audits required artifacts before signing off a Stage Gate."""
import sys
from pathlib import Path

GATE_ARTIFACTS = {
    1: ["docs/01_conops_and_requirements.md", "docs/01_approved_bom.csv", "docs/01_risk_register.md"],
    2: ["architecture/SYSTEM_ICD.md", "architecture/system_budgets.md", "architecture/fmea_matrix.md", "cad_sim/03_sim_validation_report.md"],
    3: ["mechanical/04_assembly_sop.md", "electrical/05_smoke_free_bringup_checklist.md"],
    4: ["tests_telemetry/sysid_params.json"],
    5: ["qa_test/07_safety_and_verification_certificate.md"],
    6: ["release_v1.0/RELEASE_MANIFEST.md", "release_v1.0/PREFLIGHT_AND_OPERATOR_SOP.md"],
}

def check_gate(gate_num: int) -> int:
    req = GATE_ARTIFACTS.get(gate_num)
    if not req:
        print(f"[FAIL] Unknown gate {gate_num}. Choose 1..6.")
        return 1
    missing = [p for p in req if not Path(p).exists()]
    print(f"=== Gate {gate_num} Artifact Audit ===")
    for p in req:
        status = "OK" if Path(p).exists() else "MISSING"
        print(f"  [{status}] {p}")
    if missing:
        print(f"[FAIL] Gate {gate_num} blocked: {len(missing)} required deliverable(s) missing.")
        return 1
    print(f"[PASS] Gate {gate_num} artifact check passed.")
    return 0

if __name__ == "__main__":
    g = int(sys.argv[1]) if len(sys.argv) > 1 else 1
    sys.exit(check_gate(g))
