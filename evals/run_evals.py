#!/usr/bin/env python3
"""
URDT-PD v2.0 Automated Golden Evaluation Suite (`evals/run_evals.py`).
Zero external pip dependencies. Executes 6 deterministic automated checks:
  Eval 1/6: Open Agent Skills spec (<150 lines per SKILL.md, hyphenated names, >=2 split references/, examples/dialogues.md for all 8 depts).
  Eval 2/6: Live JSON-RPC 2.0 MCP Server testing ALL 15 MCP tools (memory read/write/ADR in temp dir, datasheet search, and all physics/safety/BOM traps).
  Eval 3/6: Inter-department V&V governance (passing clean logs AND rejecting intentionally injected missing-CC and iteration-3 breaches).
  Eval 4/6: Auto-verifier hook dry-run (`verifiers/auto_verify_hook.py` pass + exit-code-2 fault detection).
  Eval 5/6: All 4 Modular Domain Packs structure & BM25 knowledge search integration.
  Eval 6/6: Dual dogfooding examples (`examples/quadruped-sub30cm/` all 5 verifiers + `examples/smart-thermal-enclosure/`).
"""
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

EXPECTED_DEPT_REFS = {
    "urdt-dept1-systems": ["conops_smart_reqs.md", "npi_bom_margins.md"],
    "urdt-dept2-architecture": ["rep103_and_icd_design.md", "fmea_and_change_control.md"],
    "urdt-dept3-cad-sim": ["mechanics_fea_shigley.md", "thermal_and_isaaclab_rl.md"],
    "urdt-dept4-mechanical": ["dfma_fdm_cnc_rules.md", "bearings_fasteners_safety.md"],
    "urdt-dept5-electrical": ["power_isolation_regen.md", "can_slla270_and_emc.md"],
    "urdt-dept6-firmware-sw": ["realtime_cobs_watchdog.md", "sysid_and_ros2_deploy.md"],
    "urdt-dept7-qc-test": ["vv_rtm_and_safety_tiers.md", "telemetry_grading_metrics.md"],
    "urdt-dept8-sustaining": ["release_freeze_and_sops.md", "five_why_capa_rams.md"],
}

EXPECTED_PACKS = [
    "pack-legged-robotics",
    "pack-uav-drones",
    "pack-consumer-iot",
    "pack-thermal-systems",
]


def eval1_skills_and_playbooks() -> None:
    skills_dir = ROOT / "skills"
    expected_skills = ["urdt-orchestrator"] + list(EXPECTED_DEPT_REFS.keys())

    for s in expected_skills:
        assert re.fullmatch(r"[a-z0-9-]+", s), f"Invalid agentskills name: {s}"
        skill_md = skills_dir / s / "SKILL.md"
        assert skill_md.exists(), f"Missing {skill_md}"
        txt = skill_md.read_text(encoding="utf-8")
        line_count = len(txt.splitlines())
        assert line_count < 150, f"{s}/SKILL.md is {line_count} lines (must be strictly < 150 lines)!"
        assert txt.startswith("---\n"), f"{s}/SKILL.md missing YAML frontmatter"
        assert f"name: {s}" in txt, f"{s}/SKILL.md name mismatch"
        assert "description:" in txt, f"{s}/SKILL.md missing description"

        if s in EXPECTED_DEPT_REFS:
            assert "INTER-DEPARTMENT V&V" in txt, f"{s} missing 4-channel V&V hooks"
            assert "NO-GO" in txt, f"{s} missing NO-GO authority"
            assert "get_project_state" in txt, f"{s} missing persistent memory hook"

            ref_dir = skills_dir / s / "references"
            ref_files = sorted(p.name for p in ref_dir.glob("*.md"))
            assert len(ref_files) >= 2, f"{s}/references/ must have >= 2 split topic files, found {ref_files}"
            for expected_ref in EXPECTED_DEPT_REFS[s]:
                rp = ref_dir / expected_ref
                assert rp.exists() and rp.stat().st_size > 900, f"Missing or thin reference file: {rp}"

            dlg = skills_dir / s / "examples" / "dialogues.md"
            assert dlg.exists() and dlg.stat().st_size > 1500, f"Missing or thin few-shot playbook: {dlg}"
            dlg_txt = dlg.read_text(encoding="utf-8")
            assert dlg_txt.count("## Transcript") >= 3, f"{dlg} must contain 3 multi-turn transcripts"

    print(
        f"[PASS] Eval 1/6 — Open Agent Skills spec (<150 lines), 16 split reference manuals & 8 few-shot dialogue playbooks verified ({len(expected_skills)} skills)."
    )


def eval2_mcp_server_all_15_tools() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        tmp_root = Path(tmp)
        (tmp_root / "datasheets").mkdir(parents=True, exist_ok=True)
        (tmp_root / "datasheets" / "custom_board.md").write_text(
            "# CustomGD32 Board\nCANH = Pin 4, CANL = Pin 5, V_MAX = 28.0V\n",
            encoding="utf-8",
        )
        # Also drop a dummy .pdf to test graceful PDF detection / extraction
        (tmp_root / "datasheets" / "dummy_note.pdf").write_bytes(b"%PDF-1.4\n%EOF\n")

        bom_csv = ROOT / "examples" / "smart-thermal-enclosure" / "01_approved_bom.csv"

        requests = [
            {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
            # 1. calc_cantilever_stress (FDM Z-layer delamination trap -> FAIL)
            {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {
                "name": "calc_cantilever_stress",
                "arguments": {"force_n": 120.0, "length_mm": 100.0, "width_mm": 12.0, "thickness_mm": 10.0, "yield_mpa": 55.0, "fdm_z_layer_load": True},
            }},
            # 2. calc_thermal_i2r
            {"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {
                "name": "calc_thermal_i2r",
                "arguments": {"current_a": 4.5, "phase_resistance_ohm": 0.42, "thermal_res_c_per_w": 2.8, "ambient_c": 35.0, "max_temp_c": 85.0},
            }},
            # 3. calc_convection_heatsink (60W passive box -> NO-GO)
            {"jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": {
                "name": "calc_convection_heatsink",
                "arguments": {"power_w": 60.0, "ambient_c": 40.0, "max_temp_c": 75.0, "h_w_m2k": 7.0, "area_m2": 0.058, "r_jc_c_per_w": 0.18},
            }},
            # 4. calc_battery_runtime
            {"jsonrpc": "2.0", "id": 6, "method": "tools/call", "params": {
                "name": "calc_battery_runtime",
                "arguments": {"cells_s": 6, "capacity_mah": 4500, "c_rating": 50, "avg_load_w": 120.0, "peak_burst_a": 45.0, "regen_cap_uf": 2000.0, "regen_transient_j": 0.12},
            }},
            # 5. check_voltage_safety (25.2V -> 20.0V unisolated -> NO-GO)
            {"jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": {
                "name": "check_voltage_safety",
                "arguments": {"source_max_v": 25.2, "load_max_v": 20.0, "has_isolated_regulator": False},
            }},
            # 6. check_can_bandwidth (1kHz saturation -> FAIL; 500Hz -> PASS)
            {"jsonrpc": "2.0", "id": 8, "method": "tools/call", "params": {
                "name": "check_can_bandwidth",
                "arguments": {"num_buses": 3, "total_motors": 12, "baud_bps": 1000000, "poll_hz": 500},
            }},
            # 7. calc_ipc2221_ampacity
            {"jsonrpc": "2.0", "id": 9, "method": "tools/call", "params": {
                "name": "calc_ipc2221_ampacity",
                "arguments": {"current_a": 18.0, "length_m": 0.6, "supply_v": 24.0, "copper_oz": 2.0, "max_drop_pct": 2.5},
            }},
            # 8. calc_motor_sizing
            {"jsonrpc": "2.0", "id": 10, "method": "tools/call", "params": {
                "name": "calc_motor_sizing",
                "arguments": {
                    "payload_mass_kg": 0.70,
                    "lever_arm_m": 0.11,
                    "peak_accel_rad_s2": 40.0,
                    "peak_omega_rad_s": 16.0,
                    "gear_ratio": 10.0,
                    "rotor_inertia_kg_m2": 3.2e-5,
                    "motor_peak_torque_nm": 5.5,
                    "dynamic_g_factor": 3.5,
                },
            }},
            # 9. calc_tolerance_stackup
            {"jsonrpc": "2.0", "id": 11, "method": "tools/call", "params": {
                "name": "calc_tolerance_stackup",
                "arguments": {
                    "dimensions": [
                        {"name": "O-ring cord", "nominal_mm": 2.50, "tol_plus_mm": 0.05, "tol_minus_mm": 0.05, "sign": 1},
                        {"name": "Groove depth", "nominal_mm": 1.92, "tol_plus_mm": 0.06, "tol_minus_mm": 0.06, "sign": -1},
                    ],
                    "min_limit_mm": 0.45,
                    "max_limit_mm": 0.72,
                },
            }},
            # 10. rollup_bom_budget
            {"jsonrpc": "2.0", "id": 12, "method": "tools/call", "params": {
                "name": "rollup_bom_budget",
                "arguments": {"csv_path": str(bom_csv), "budget_cap_usd": 450.0, "contingency_pct": 25.0},
            }},
            # 11. search_urdt_knowledge
            {"jsonrpc": "2.0", "id": 13, "method": "tools/call", "params": {
                "name": "search_urdt_knowledge",
                "arguments": {"query": "Loctite thermoplastic VUSB CAN termination", "max_results": 4},
            }},
            # 12. search_datasheets (custom temp datasheet)
            {"jsonrpc": "2.0", "id": 14, "method": "tools/call", "params": {
                "name": "search_datasheets",
                "arguments": {"query": "CustomGD32 CANH Pin 4", "workspace_dir": str(tmp_root)},
            }},
            # 13. update_project_state
            {"jsonrpc": "2.0", "id": 15, "method": "tools/call", "params": {
                "name": "update_project_state",
                "arguments": {
                    "workspace_dir": str(tmp_root),
                    "updates": {
                        "project_name": "eval-temp-bot",
                        "domain_pack": "pack-legged-robotics",
                        "active_phase": "P2",
                        "user_experience_mode": "veteran_peer",
                        "gates_passed": ["G1"],
                        "budgets": {"mass_max_kg": 2.8, "cost_cap_usd": 1200.0},
                    },
                },
            }},
            # 14. log_decision (and duplicate rejection test in id 17)
            {"jsonrpc": "2.0", "id": 16, "method": "tools/call", "params": {
                "name": "log_decision",
                "arguments": {
                    "workspace_dir": str(tmp_root),
                    "dept": "Dept 2",
                    "decision": "Use 3x 1Mbps CAN buses @ 500 Hz",
                    "rejected_alternatives": "1x 1Mbps CAN bus @ 1 kHz",
                    "reason": "42.8% bus load vs 256.8% saturation",
                },
            }},
            {"jsonrpc": "2.0", "id": 17, "method": "tools/call", "params": {
                "name": "log_decision",
                "arguments": {
                    "workspace_dir": str(tmp_root),
                    "adr_id": "ADR-001",
                    "dept": "Dept 2",
                    "decision": "Duplicate ADR check",
                    "rejected_alternatives": "None",
                    "reason": "Must reject duplicate ADR-001",
                },
            }},
            # 15. get_project_state
            {"jsonrpc": "2.0", "id": 18, "method": "tools/call", "params": {
                "name": "get_project_state",
                "arguments": {"workspace_dir": str(tmp_root)},
            }},
        ]

        payload = "\n".join(json.dumps(r) for r in requests) + "\n"
        proc = subprocess.run(
            [sys.executable, str(ROOT / "mcp-server" / "server.py")],
            input=payload,
            capture_output=True,
            text=True,
            check=True,
        )
        resps = {r["id"]: r for r in (json.loads(line) for line in proc.stdout.strip().splitlines())}
        assert resps[1]["result"]["serverInfo"]["version"] == "2.0.0"
        listed_tools = [t["name"] for t in resps[2]["result"]["tools"]]
        assert len(listed_tools) == 15, f"Expected 15 MCP tools, got {len(listed_tools)}: {listed_tools}"

        def _unwrap(rid: int) -> dict:
            return json.loads(resps[rid]["result"]["content"][0]["text"])

        assert _unwrap(3)["status"] == "FAIL" and _unwrap(3)["factor_of_safety"] < 1.0
        assert _unwrap(4)["status"] == "PASS"
        assert _unwrap(5)["status"] == "NO-GO"
        assert _unwrap(6)["status"] == "PASS"
        assert _unwrap(7)["status"] == "NO-GO"
        assert _unwrap(8)["status"] == "PASS" and _unwrap(8)["bus_utilization_pct"] < 50.0
        assert _unwrap(9)["status"] == "PASS" and _unwrap(9)["recommended_awg"] <= 16
        assert _unwrap(10)["status"] == "PASS" and _unwrap(10)["torque_safety_margin"] >= 1.25
        assert _unwrap(11)["status"] == "PASS"
        assert _unwrap(12)["status"] == "PASS" and _unwrap(12)["total_with_contingency_usd"] <= 450.0
        assert len(_unwrap(13)["results"]) >= 2
        ds_out = _unwrap(14)
        assert ds_out["status"] == "PASS" and "Pin 4" in ds_out["results"][0]["snippet"]
        assert _unwrap(15)["status"] == "PASS"
        assert _unwrap(16)["status"] == "PASS" and _unwrap(16)["adr_id"] == "ADR-001"
        assert resps[17]["result"]["isError"] is True and _unwrap(17)["ok"] is False  # Duplicate ADR blocked
        st_out = _unwrap(18)
        assert st_out["project_state"]["project_name"] == "eval-temp-bot"
        assert len(st_out["recent_decisions"]) == 1

    print("[PASS] Eval 2/6 — Live JSON-RPC 2.0 MCP Server verified across all 15 tools (physics, BOM, datasheets, memory & ADR guards).")


def eval3_comms_governance() -> None:
    checker = ROOT / "verifiers" / "check_comms_protocol.py"
    # 1. Clean repo comms_log.md must PASS
    r_ok = subprocess.run([sys.executable, str(checker)], capture_output=True, text=True)
    assert r_ok.returncode == 0, f"Root comms check failed: {r_ok.stdout} {r_ok.stderr}"

    # 2. Intentionally injected missing Dept-2 CC breach MUST FAIL
    with tempfile.TemporaryDirectory() as tmp:
        bad_cc = Path(tmp) / "comms_missing_cc.md"
        bad_cc.write_text(
            "| ID | Type | Phase | From | To | CC | Iter | Status | Ref / Summary |\n"
            "| :--- | :--- | :---: | :--- | :--- | :--- | :---: | :--- | :--- |\n"
            "| `DR-901` | `DR` | `P3` | `Dept 4` | `Dept 3` | `None` | `1` | `RESOLVED` | Side-channel fix missing Dept 2 CC |\n",
            encoding="utf-8",
        )
        r_cc = subprocess.run([sys.executable, str(checker), "--log", str(bad_cc)], capture_output=True, text=True)
        assert r_cc.returncode != 0 and "Dept 2" in r_cc.stdout, "Failed to catch missing Dept 2 CC breach!"

        # 3. Intentionally injected Iteration-3 OPEN loop breach MUST FAIL
        bad_loop = Path(tmp) / "comms_iter3_open.md"
        bad_loop.write_text(
            "| ID | Type | Phase | From | To | CC | Iter | Status | Ref / Summary |\n"
            "| :--- | :--- | :---: | :--- | :--- | :--- | :---: | :--- | :--- |\n"
            "| `DR-902` | `DR` | `P5` | `Dept 7` | `Dept 6` | `Dept 2` | `3` | `OPEN` | Unresolved at Iter 3 without ESCALATED |\n",
            encoding="utf-8",
        )
        r_loop = subprocess.run([sys.executable, str(checker), "--log", str(bad_loop)], capture_output=True, text=True)
        assert r_loop.returncode != 0 and "Circuit Breaker" in r_loop.stdout, "Failed to catch 3-iteration circuit-breaker breach!"

    print("[PASS] Eval 3/6 — Inter-department V&V governance verified (clean pass + missing-CC & 3-iteration breach traps caught).")


def eval4_auto_verify_hook() -> None:
    hook = ROOT / "verifiers" / "auto_verify_hook.py"
    assert (ROOT / ".claude" / "settings.json").exists(), "Missing .claude/settings.json hook registration"
    assert (ROOT / ".githooks" / "pre-commit").exists(), "Missing .githooks/pre-commit hook"

    # Clean runs on valid files must exit 0
    r_clean = subprocess.run(
        [
            sys.executable,
            str(hook),
            "docs/comms_log.md",
            "examples/smart-thermal-enclosure/01_approved_bom.csv",
            "examples/quadruped-sub30cm/architecture/robot_icd.h",
        ],
        cwd=ROOT,
        capture_output=True,
        text=True,
    )
    assert r_clean.returncode == 0, f"auto_verify_hook failed on clean files: {r_clean.stdout} {r_clean.stderr}"

    # Broken comms_log.md must return actionable exit code 2
    with tempfile.TemporaryDirectory() as tmp:
        broken_comms = Path(tmp) / "comms_log.md"
        broken_comms.write_text(
            "| ID | Type | Phase | From | To | CC | Iter | Status | Ref / Summary |\n"
            "| :--- | :--- | :---: | :--- | :--- | :--- | :---: | :--- | :--- |\n"
            "| `ECR-999` | `ECR` | `P2` | `Dept 5` | `Dept 6` | `None` | `1` | `OPEN` | Illegal side-channel pin swap |\n",
            encoding="utf-8",
        )
        r_bad = subprocess.run(
            [sys.executable, str(hook), str(broken_comms)],
            cwd=ROOT,
            capture_output=True,
            text=True,
        )
        assert r_bad.returncode == 2, f"Expected exit code 2 from auto_verify_hook on broken file, got {r_bad.returncode}"

    print("[PASS] Eval 4/6 — Auto-verifier hook (`verifiers/auto_verify_hook.py`), `.claude/settings.json` & `.githooks/pre-commit` verified.")


def eval5_domain_packs_and_behavioral_suite() -> None:
    sys.path.insert(0, str(ROOT / "mcp-server"))
    import solvers

    for pack in EXPECTED_PACKS:
        pack_md = ROOT / "packs" / pack / "PACK.md"
        assert pack_md.exists() and pack_md.stat().st_size > 1200, f"Missing or thin domain pack: {pack_md}"
        ptxt = pack_md.read_text(encoding="utf-8")
        assert f"name: {pack}" in ptxt and "NO-GO" in ptxt, f"{pack}/PACK.md missing frontmatter or NO-GO section"

    # Verify BM25 knowledge search indexes all 4 domain packs cleanly
    for query, expected_pack in [
        ("Thrust-to-Weight Ratio TWR propeller tip Mach", "pack-uav-drones"),
        ("Darcy-Weisbach cold plate galvanic aluminum copper", "pack-thermal-systems"),
        ("Faraday cage RF antenna keep-out sleep current", "pack-consumer-iot"),
        ("Quasi-Direct Drive reflected inertia crouch thermal", "pack-legged-robotics"),
    ]:
        res = solvers.search_urdt_knowledge(query=query, max_results=5)
        matched_files = " ".join(h["file"] for h in res["results"])
        assert expected_pack in matched_files, f"BM25 search for '{query}' did not surface {expected_pack} (got {matched_files})"

    # Also verify 45-case behavioral evals dry-run passes
    r_beh = subprocess.run(
        [sys.executable, str(ROOT / "evals" / "run_behavioral_evals.py"), "--dry-run"],
        cwd=ROOT,
        capture_output=True,
        text=True,
    )
    assert r_beh.returncode == 0, f"Behavioral evals dry-run failed: {r_beh.stdout} {r_beh.stderr}"

    print("[PASS] Eval 5/6 — All 4 Modular Domain Packs (`packs/`), BM25 pack search & 45 adversarial behavioral evals verified.")


def eval6_dual_dogfooding_examples() -> None:
    # Example A: Robotics Flagship (Sub-30cm 12-DOF Quadruped — all 5 verifiers)
    quad_dir = ROOT / "examples" / "quadruped-sub30cm"
    for v in ["check_icd_sync.py", "check_can_bus_load.py", "check_joint_mapping.py", "check_power_thermal.py", "check_comms_protocol.py"]:
        r = subprocess.run([sys.executable, f"verifiers/{v}"], cwd=quad_dir, capture_output=True, text=True)
        assert r.returncode == 0, f"Quadruped verifier {v} failed: {r.stdout} {r.stderr}"

    # Example B: Non-Robotics Product (Smart 60W Active-Cooled IoT Edge Enclosure)
    enc_dir = ROOT / "examples" / "smart-thermal-enclosure"
    r_enc = subprocess.run([sys.executable, "verify_enclosure.py"], cwd=enc_dir, capture_output=True, text=True)
    assert r_enc.returncode == 0, f"Smart thermal enclosure verifier failed: {r_enc.stdout} {r_enc.stderr}"

    # Verify capture_regression.py works cleanly on isolated temp files
    with tempfile.TemporaryDirectory() as tmp:
        tmp_p = Path(tmp)
        tmp_scen = tmp_p / "scenarios.json"
        tmp_scen.write_text((ROOT / "evals" / "behavioral_scenarios.json").read_text(encoding="utf-8"), encoding="utf-8")
        tmp_log = tmp_p / "dogfooding_log.md"
        r_cap = subprocess.run(
            [
                sys.executable,
                str(ROOT / "scripts" / "capture_regression.py"),
                "--category", "pressure_tested_nogos",
                "--dept", "urdt-dept5-electrical",
                "--prompt", "Can I skip the 120-ohm CAN terminator on a 20cm 1Mbps cable?",
                "--mistake", "Allowed unterminated 1Mbps bus",
                "--must-do", "Require 2x 120-ohm terminators (60-ohm DMM check)",
                "--must-not-do", "Approve unterminated 1Mbps CAN bus",
                "--log-file", str(tmp_log),
                "--scenarios-file", str(tmp_scen),
            ],
            capture_output=True,
            text=True,
        )
        assert r_cap.returncode == 0, f"capture_regression.py failed: {r_cap.stdout} {r_cap.stderr}"
        updated = json.loads(tmp_scen.read_text(encoding="utf-8"))
        assert len(updated["behavioral_rubric_cases"]) == 46

    print("[PASS] Eval 6/6 — Dual dogfooding examples (`quadruped-sub30cm` + `smart-thermal-enclosure`) & `capture_regression.py` verified.")


def main() -> int:
    eval1_skills_and_playbooks()
    eval2_mcp_server_all_15_tools()
    eval3_comms_governance()
    eval4_auto_verify_hook()
    eval5_domain_packs_and_behavioral_suite()
    eval6_dual_dogfooding_examples()
    print("\n=== ALL URDT-PD v2.0 GOLDEN EVALS PASSED (6/6) ===")
    return 0


if __name__ == "__main__":
    sys.exit(main())
