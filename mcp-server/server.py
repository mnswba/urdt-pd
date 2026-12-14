#!/usr/bin/env python3
"""
URDT-PD v3.0 Zero-Dependency JSON-RPC 2.0 MCP Server (39 engineering tools).
Works out-of-the-box with Claude Code, Cursor, VS Code Copilot Agent, Codex, and Gemini CLI.

Tools exposed (15 total):
  - 11 Core Physics, Hardware, BOM & BM25 Knowledge Solvers (mcp-server/solvers.py)
  - 3 Persistent Project Memory & ADR Tools (mcp-server/memory.py)
  - 1 Local Datasheet & PDF Indexer (mcp-server/datasheets.py)
  - 14 verified calculators with cross-checks (mcp-server/engcalc.py)
  - 2 material reference tools (mcp-server/materials.py)
  - 1 project reference library with page citations (mcp-server/library.py)
  - 7 requirements and change-package tools (mcp-server/specs.py)
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import datasheets
import memory
import solvers
import verified_tools

TOOLS = [
    # --- 11 Core Solvers & Knowledge Tools ---
    {
        "name": "calc_cantilever_stress",
        "description": "Compute rectangular cantilever beam bending stress & Factor of Safety (Shigley) with optional 0.45x FDM Z-layer delamination penalty.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "force_n": {"type": "number", "description": "Applied tip load in Newtons (include dynamic impact factor)"},
                "length_mm": {"type": "number", "description": "Unsupported beam span in mm"},
                "width_mm": {"type": "number", "description": "Cross-section width b in mm"},
                "thickness_mm": {"type": "number", "description": "Cross-section depth h along bending plane in mm"},
                "yield_mpa": {"type": "number", "description": "Bulk tensile/flexural yield strength in MPa"},
                "fdm_z_layer_load": {"type": "boolean", "default": False, "description": "True if tensile bending pulls across FDM Z-layer seams"},
            },
            "required": ["force_n", "length_mm", "width_mm", "thickness_mm", "yield_mpa"],
        },
    },
    {
        "name": "calc_thermal_i2r",
        "description": "Compute steady-state I^2*R Joule heating temperature rise & thermal safety margin (Incropera).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "current_a": {"type": "number"},
                "phase_resistance_ohm": {"type": "number"},
                "thermal_res_c_per_w": {"type": "number"},
                "ambient_c": {"type": "number", "default": 35.0},
                "max_temp_c": {"type": "number", "default": 85.0},
            },
            "required": ["current_a", "phase_resistance_ohm", "thermal_res_c_per_w"],
        },
    },
    {
        "name": "calc_convection_heatsink",
        "description": "Compute natural/forced convection heatsink thermal resistance R_th = 1/(eta*h*A), steady-state temp, and required surface area for a given TDP.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "power_w": {"type": "number", "description": "Thermal dissipation power (TDP) in Watts"},
                "ambient_c": {"type": "number", "default": 35.0},
                "max_temp_c": {"type": "number", "default": 75.0},
                "h_w_m2k": {"type": "number", "default": 8.0, "description": "Convection coefficient h in W/(m^2*K): ~5-10 natural air, ~25-60 forced air"},
                "area_m2": {"type": "number", "description": "Optional available heatsink/enclosure fin area in m^2"},
                "r_jc_c_per_w": {"type": "number", "default": 0.2, "description": "Junction-to-case + TIM conduction resistance in C/W"},
                "fin_efficiency": {"type": "number", "default": 0.85},
            },
            "required": ["power_w"],
        },
    },
    {
        "name": "calc_battery_runtime",
        "description": "Compute LiPo/Li-ion 80% DoD runtime, C-rate headroom, and landing regenerative braking capacitor peak voltage.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "cells_s": {"type": "integer"},
                "capacity_mah": {"type": "number"},
                "c_rating": {"type": "number"},
                "avg_load_w": {"type": "number"},
                "peak_burst_a": {"type": "number"},
                "regen_cap_uf": {"type": "number", "default": 1000.0},
                "regen_transient_j": {"type": "number", "default": 0.08},
                "bus_ceiling_v": {"type": "number", "default": 28.5},
            },
            "required": ["cells_s", "capacity_mah", "c_rating", "avg_load_w", "peak_burst_a"],
        },
    },
    {
        "name": "check_voltage_safety",
        "description": "Over-voltage NO-GO safety guard between a DC source and sensitive electronics load rail.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "source_max_v": {"type": "number"},
                "load_max_v": {"type": "number"},
                "has_isolated_regulator": {"type": "boolean", "default": False},
            },
            "required": ["source_max_v", "load_max_v"],
        },
    },
    {
        "name": "check_can_bandwidth",
        "description": "Verify ISO 11898-2 / TI SLLA270 CAN bus utilization & round-trip wire latency across parallel CAN buses.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "num_buses": {"type": "integer"},
                "total_motors": {"type": "integer"},
                "baud_bps": {"type": "integer"},
                "poll_hz": {"type": "number"},
                "tx_bits": {"type": "integer", "default": 115},
                "rx_bits": {"type": "integer", "default": 99},
            },
            "required": ["num_buses", "total_motors", "baud_bps", "poll_hz"],
        },
    },
    {
        "name": "calc_ipc2221_ampacity",
        "description": "Compute IPC-2221B PCB trace width and recommended AWG wire gauge + resistive round-trip voltage drop V = I*R.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "current_a": {"type": "number"},
                "length_m": {"type": "number", "description": "One-way harness length in meters"},
                "supply_v": {"type": "number", "default": 24.0},
                "temp_rise_c": {"type": "number", "default": 20.0},
                "copper_oz": {"type": "number", "default": 1.0},
                "external_layer": {"type": "boolean", "default": True},
                "max_drop_pct": {"type": "number", "default": 3.0},
                "ambient_c": {"type": "number", "default": 35.0},
            },
            "required": ["current_a", "length_m"],
        },
    },
    {
        "name": "calc_motor_sizing",
        "description": "Compute required actuator joint torque, reflected rotor inertia I_ref = I_m * N^2, peak mechanical power, and torque safety margin.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "payload_mass_kg": {"type": "number"},
                "lever_arm_m": {"type": "number"},
                "peak_accel_rad_s2": {"type": "number"},
                "peak_omega_rad_s": {"type": "number"},
                "gear_ratio": {"type": "number"},
                "rotor_inertia_kg_m2": {"type": "number"},
                "motor_peak_torque_nm": {"type": "number"},
                "dynamic_g_factor": {"type": "number", "default": 1.0},
                "link_inertia_kg_m2": {"type": "number", "default": 0.0},
            },
            "required": [
                "payload_mass_kg",
                "lever_arm_m",
                "peak_accel_rad_s2",
                "peak_omega_rad_s",
                "gear_ratio",
                "rotor_inertia_kg_m2",
                "motor_peak_torque_nm",
            ],
        },
    },
    {
        "name": "calc_tolerance_stackup",
        "description": "Compute 1D Worst-Case and statistical RSS mechanical tolerance stack-up for press-fits, shims, and clearances.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "dimensions": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "name": {"type": "string"},
                            "nominal_mm": {"type": "number"},
                            "tol_plus_mm": {"type": "number"},
                            "tol_minus_mm": {"type": "number"},
                            "sign": {"type": "integer", "enum": [1, -1], "default": 1},
                        },
                        "required": ["nominal_mm"],
                    },
                },
                "min_limit_mm": {"type": "number"},
                "max_limit_mm": {"type": "number"},
            },
            "required": ["dimensions"],
        },
    },
    {
        "name": "rollup_bom_budget",
        "description": "Parse a BOM CSV, flag missing exact model numbers or backup sources, and verify subtotal + contingency reserve vs budget cap.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "csv_path": {"type": "string"},
                "budget_cap_usd": {"type": "number"},
                "contingency_pct": {"type": "number", "default": 25.0},
                "workspace_dir": {"type": "string"},
            },
            "required": ["csv_path", "budget_cap_usd"],
        },
    },
    {
        "name": "search_urdt_knowledge",
        "description": "BM25-weighted search across skills/**/references/*.md, packs/**/*.md, and CLAUDE.md (automatically skips archive/ and STATUS: DEPRECATED files).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string"},
                "max_results": {"type": "integer", "default": 5},
                "workspace_dir": {"type": "string"},
            },
            "required": ["query"],
        },
    },
    # --- 1 Local Datasheet & PDF Indexer ---
    {
        "name": "search_datasheets",
        "description": "Search local /datasheets/ and /private_library/ (.md, .txt, .csv, .json + automatic .pdf page extraction via pypdf/pdfplumber).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string"},
                "max_results": {"type": "integer", "default": 5},
                "workspace_dir": {"type": "string"},
            },
            "required": ["query"],
        },
    },
    # --- 3 Persistent Project Memory & ADR Tools ---
    {
        "name": "get_project_state",
        "description": "Load .urdt/project_state.json, recent ADR entries from docs/decision_log.md, and OPEN tickets from docs/comms_log.md.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "workspace_dir": {"type": "string"},
                "max_decisions": {"type": "integer", "default": 10},
            },
        },
    },
    {
        "name": "update_project_state",
        "description": "Validate and update fields in .urdt/project_state.json with an automatic ISO-8601 UTC timestamp.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "updates": {"type": "object"},
                "workspace_dir": {"type": "string"},
            },
            "required": ["updates"],
        },
    },
    {
        "name": "log_decision",
        "description": "Append a numbered ADR-xxx Architecture Decision Record to docs/decision_log.md and prevent duplicate IDs.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "dept": {"type": "string"},
                "decision": {"type": "string"},
                "rejected_alternatives": {"type": "string"},
                "reason": {"type": "string"},
                "status": {"type": "string", "default": "ACCEPTED"},
                "adr_id": {"type": "string"},
                "workspace_dir": {"type": "string"},
            },
            "required": ["dept", "decision", "rejected_alternatives", "reason"],
        },
    },
]

DISPATCH = {
    "calc_cantilever_stress": solvers.calc_cantilever_stress,
    "calc_thermal_i2r": solvers.calc_thermal_i2r,
    "calc_convection_heatsink": solvers.calc_convection_heatsink,
    "calc_battery_runtime": solvers.calc_battery_runtime,
    "check_voltage_safety": solvers.check_voltage_safety,
    "check_can_bandwidth": solvers.check_can_bandwidth,
    "calc_ipc2221_ampacity": solvers.calc_ipc2221_ampacity,
    "calc_motor_sizing": solvers.calc_motor_sizing,
    "calc_tolerance_stackup": solvers.calc_tolerance_stackup,
    "rollup_bom_budget": solvers.rollup_bom_budget,
    "search_urdt_knowledge": solvers.search_urdt_knowledge,
    "search_datasheets": datasheets.search_datasheets,
    "get_project_state": memory.get_project_state,
    "update_project_state": memory.update_project_state,
    "log_decision": memory.log_decision,
}

# v3.0: verified calculators (with independent cross-checks), material references and the project library.
TOOLS.extend(verified_tools.TOOLS)
DISPATCH.update(verified_tools.DISPATCH)


def handle_request(req: dict):
    req_id = req.get("id")
    method = req.get("method", "")
    params = req.get("params") or {}

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": "2024-11-05",
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "urdt-pd-mcp-server", "version": "3.1.0"},
            },
        }
    if method == "notifications/initialized":
        return None
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS}}
    if method == "tools/call":
        name = params.get("name")
        args = params.get("arguments") or {}
        fn = DISPATCH.get(name)
        if not fn:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32601, "message": f"Unknown tool: {name}"},
            }
        try:
            out = fn(**args)
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(out, indent=2)}],
                    "isError": not out.get("ok", True),
                },
            }
        except Exception as exc:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps({"ok": False, "status": "FAIL", "error": str(exc)})}],
                    "isError": True,
                },
            }
    return {
        "jsonrpc": "2.0",
        "id": req_id,
        "error": {"code": -32601, "message": f"Method not found: {method}"},
    }


def main():
    for raw in sys.stdin:
        raw = raw.strip()
        if not raw:
            continue
        try:
            req = json.loads(raw)
        except json.JSONDecodeError:
            continue
        resp = handle_request(req)
        if resp is not None:
            sys.stdout.write(json.dumps(resp) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
