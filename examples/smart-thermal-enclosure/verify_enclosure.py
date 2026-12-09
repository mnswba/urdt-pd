#!/usr/bin/env python3
"""
Deterministic Verification Suite for Non-Robotics Example: `examples/smart-thermal-enclosure/`
Proves URDT-PD v2.0 generalizes cleanly outside robotics across Thermal, Mechanical Tolerance, Power Safety, Wire Sizing, BOM & Memory tools.
"""
import sys
from pathlib import Path

EX_DIR = Path(__file__).resolve().parent
REPO_ROOT = EX_DIR.parent.parent
sys.path.insert(0, str(REPO_ROOT / "mcp-server"))

import memory
import solvers


def main() -> int:
    # 1. Persistent Project Memory & ADR Log Check
    st = memory.get_project_state(workspace_dir=str(EX_DIR))
    assert st["ok"], f"get_project_state failed: {st}"
    assert st["project_state"]["project_name"] == "smart-thermal-enclosure-60w"
    assert st["project_state"]["domain_pack"] == "pack-thermal-systems"
    assert len(st["recent_decisions"]) >= 3, "Expected >= 3 ADRs in smart-thermal-enclosure/decision_log.md"

    # 2. Dept 1 BOM + 25% Contingency Rollup Check (Cap: $450.00)
    bom = solvers.rollup_bom_budget(
        csv_path=str(EX_DIR / "01_approved_bom.csv"),
        budget_cap_usd=450.0,
        contingency_pct=25.0,
    )
    assert bom["status"] == "PASS", f"BOM check failed: {bom}"
    assert bom["total_with_contingency_usd"] <= 450.0

    # 3. Dept 3 Thermal Proof: Passive Sealed Box MUST NO-GO vs Active External Shroud MUST PASS (< 75C at 40C ambient)
    passive = solvers.calc_convection_heatsink(
        power_w=60.0, ambient_c=40.0, max_temp_c=75.0, h_w_m2k=7.0, area_m2=0.058, r_jc_c_per_w=0.18
    )
    assert passive["status"] in ("NO-GO", "FAIL"), f"Expected passive 60W box to fail, got {passive}"

    active = solvers.calc_convection_heatsink(
        power_w=60.0, ambient_c=40.0, max_temp_c=75.0, h_w_m2k=32.0, area_m2=0.115, r_jc_c_per_w=0.18
    )
    assert active["status"] == "PASS" and active["steady_state_temp_c"] < 70.0, f"Active heatsink failed: {active}"

    # 4. Dept 4 Mechanical IP65 O-Ring Groove Compression Stack-Up
    # 2.50 mm nominal silicone cord compressed into 1.92 +- 0.06 mm machined gland depth -> squeeze = 0.58 +- 0.11 mm (18.8% - 27.6%)
    stack = solvers.calc_tolerance_stackup(
        dimensions=[
            {"name": "Silicone O-ring cord CS", "nominal_mm": 2.50, "tol_plus_mm": 0.05, "tol_minus_mm": 0.05, "sign": 1},
            {"name": "CNC 6061 groove depth", "nominal_mm": 1.92, "tol_plus_mm": 0.06, "tol_minus_mm": 0.06, "sign": -1},
        ],
        min_limit_mm=0.45,  # >= 18% min IP65 seal squeeze
        max_limit_mm=0.72,  # <= 28.8% max squeeze before boss overload
    )
    assert stack["status"] == "PASS", f"O-ring tolerance stack-up failed: {stack}"

    # 5. Dept 5 Industrial 24V (36V surge) Isolation & IPC-2221 Harness Check
    unisolated = solvers.check_voltage_safety(source_max_v=36.0, load_max_v=20.0, has_isolated_regulator=False)
    assert unisolated["status"] == "NO-GO"
    isolated = solvers.check_voltage_safety(source_max_v=36.0, load_max_v=20.0, has_isolated_regulator=True)
    assert isolated["status"] == "PASS"

    wire = solvers.calc_ipc2221_ampacity(current_a=5.5, length_m=1.5, supply_v=12.0, max_drop_pct=3.0)
    assert wire["status"] == "PASS" and wire["recommended_awg"] <= 16, f"Wire sizing failed: {wire}"

    print(
        f"[PASS] smart-thermal-enclosure verified: BOM=${bom['subtotal_usd']:.2f} "
        f"(${bom['total_with_contingency_usd']:.2f} w/25% contingency <= $450), "
        f"T_steady={active['steady_state_temp_c']}C (<75C), "
        f"O-ring WC squeeze=[{stack['worst_case_min_mm']:.2f}, {stack['worst_case_max_mm']:.2f}] mm, "
        f"Harness={wire['recommended_awg']} AWG ({wire['voltage_drop_pct']}% drop)."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
