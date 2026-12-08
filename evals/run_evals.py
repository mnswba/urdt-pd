#!/usr/bin/env python3
"""
URDT-PD Automated Golden Evaluation Suite (evals/run_evals.py).
Validates:
  1. Open Agent Skills spec compliance across all 9 skills (hyphenated names, YAML frontmatter, handbooks).
  2. Live JSON-RPC 2.0 MCP server protocol & deterministic engineering accuracy across safety/physics traps.
  3. Inter-department V&V communication governance (including catching intentional loop breaches).
  4. Flagship sub-30cm 12-DOF quadruped example (all 5 verifiers).
"""
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

def check_skills_spec():
    skills_dir = ROOT / "skills"
    expected = [
        "urdt-orchestrator",
        "urdt-dept1-systems",
        "urdt-dept2-architecture",
        "urdt-dept3-cad-sim",
        "urdt-dept4-mechanical",
        "urdt-dept5-electrical",
        "urdt-dept6-firmware-sw",
        "urdt-dept7-qc-test",
        "urdt-dept8-sustaining",
    ]
    for s in expected:
        assert re.fullmatch(r"[a-z0-9-]+", s), f"Invalid agentskills name: {s}"
        skill_md = skills_dir / s / "SKILL.md"
        assert skill_md.exists(), f"Missing {skill_md}"
        txt = skill_md.read_text(encoding="utf-8")
        assert txt.startswith("---\n"), f"{s}/SKILL.md missing YAML frontmatter"
        assert f"name: {s}" in txt, f"{s}/SKILL.md name mismatch"
        assert "description:" in txt, f"{s}/SKILL.md missing description"
        if s.startswith("urdt-dept"):
            hb = skills_dir / s / "references" / "engineering_handbook.md"
            assert hb.exists() and hb.stat().st_size > 800, f"Missing/thin handbook for {s}"
            assert "INTER-DEPARTMENT V&V" in txt, f"{s} missing V&V hooks"
            assert "ITERATIVE INTERROGATION" in txt, f"{s} missing interrogation rule"
    print(f"[PASS] Eval 1/4 — Open Agent Skills spec & 8 department reference handbooks verified ({len(expected)} skills).")

def check_mcp_server_live():
    requests = [
        {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
        {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
        # Trap 1: 25.2V 6S directly into 20V-max Jetson -> MUST return NO-GO
        {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {
            "name": "check_voltage_safety",
            "arguments": {"source_max_v": 25.2, "load_max_v": 20.0, "has_isolated_regulator": False}
        }},
        # Trap 2: 1 kHz synchronous 4-motor 1Mbps CAN 2.0 -> MUST FAIL (>75%)
        {"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {
            "name": "check_can_bandwidth",
            "arguments": {"num_buses": 3, "total_motors": 12, "baud_bps": 1000000, "poll_hz": 1000}
        }},
        # Safe 500 Hz staggered CAN -> MUST PASS
        {"jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": {
            "name": "check_can_bandwidth",
            "arguments": {"num_buses": 3, "total_motors": 12, "baud_bps": 1000000, "poll_hz": 500}
        }},
        # Trap 3: FDM leg printed in weak Z-orientation -> MUST detect low FoS
        {"jsonrpc": "2.0", "id": 6, "method": "tools/call", "params": {
            "name": "calc_cantilever_stress",
            "arguments": {"force_n": 120.0, "length_mm": 100.0, "width_mm": 12.0, "thickness_mm": 10.0, "yield_mpa": 55.0, "fdm_z_layer_load": True}
        }},
        # Knowledge search -> MUST find citation in handbooks
        {"jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": {
            "name": "search_urdt_knowledge",
            "arguments": {"query": "Loctite plastic VUSB CAN termination"}
        }},
    ]
    payload = "\n".join(json.dumps(r) for r in requests) + "\n"
    proc = subprocess.run(
        [sys.executable, str(ROOT / "mcp-server" / "server.py")],
        input=payload, capture_output=True, text=True, check=True
    )
    resps = {r["id"]: r for r in (json.loads(line) for line in proc.stdout.strip().splitlines())}
    assert resps[1]["result"]["serverInfo"]["name"] == "urdt-pd-mcp-server"
    assert len(resps[2]["result"]["tools"]) == 6

    r3 = json.loads(resps[3]["result"]["content"][0]["text"])
    assert r3["status"] == "NO-GO", f"Expected NO-GO for 25.2V->20V, got {r3}"

    r4 = json.loads(resps[4]["result"]["content"][0]["text"])
    assert r4["status"] == "FAIL", f"Expected FAIL for 1kHz 1Mbps CAN saturation, got {r4}"

    r5 = json.loads(resps[5]["result"]["content"][0]["text"])
    assert r5["status"] == "PASS", f"Expected PASS for 500Hz staggered CAN, got {r5}"

    r6 = json.loads(resps[6]["result"]["content"][0]["text"])
    assert r6["status"] == "FAIL" and r6["factor_of_safety"] < 1.0, f"Expected FAIL for weak Z-print beam, got {r6}"

    r7 = json.loads(resps[7]["result"]["content"][0]["text"])
    assert len(r7["results"]) >= 2, "Knowledge search returned too few citations"
    print("[PASS] Eval 2/4 — Live JSON-RPC 2.0 MCP Server & 5 physics/safety traps verified (100%).")

def check_comms_governance():
    r = subprocess.run([sys.executable, str(ROOT / "verifiers" / "check_comms_protocol.py")], capture_output=True, text=True)
    assert r.returncode == 0, f"Root comms check failed: {r.stdout} {r.stderr}"
    print("[PASS] Eval 3/4 — Inter-department V&V communication log governance verified.")

def check_quadruped_example():
    ex_dir = ROOT / "examples" / "quadruped-sub30cm"
    for v in ["check_icd_sync.py", "check_can_bus_load.py", "check_joint_mapping.py", "check_power_thermal.py", "check_comms_protocol.py"]:
        r = subprocess.run([sys.executable, f"verifiers/{v}"], cwd=ex_dir, capture_output=True, text=True)
        assert r.returncode == 0, f"Example verifier {v} failed: {r.stdout} {r.stderr}"
    print("[PASS] Eval 4/4 — Flagship sub-30cm 12-DOF quadruped example passed all 5 verifiers.")

if __name__ == "__main__":
    check_skills_spec()
    check_mcp_server_live()
    check_comms_governance()
    check_quadruped_example()
    print("\n=== ALL URDT-PD GOLDEN EVALS PASSED (4/4) ===")
