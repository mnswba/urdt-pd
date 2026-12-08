#!/usr/bin/env python3
"""
URDT-PD Zero-Dependency JSON-RPC 2.0 MCP Server (stdio transport).
Works out-of-the-box with Claude Code, Cursor, VS Code Copilot Agent, and Gemini CLI
without requiring external pip installs.

Protocol: Model Context Protocol (JSON-RPC 2.0 over stdin/stdout newline-delimited JSON).
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import solvers

TOOLS = [
    {
        "name": "calc_cantilever_stress",
        "description": "Compute cantilever beam bending stress & Factor of Safety (Shigley) with optional FDM Z-layer penalty.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "force_n": {"type": "number"},
                "length_mm": {"type": "number"},
                "width_mm": {"type": "number"},
                "thickness_mm": {"type": "number"},
                "yield_mpa": {"type": "number"},
                "fdm_z_layer_load": {"type": "boolean", "default": False},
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
        "name": "calc_battery_runtime",
        "description": "Compute LiPo 80% DoD runtime, C-rate headroom, and regenerative braking peak voltage clamp.",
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
        "name": "check_can_bandwidth",
        "description": "Verify ISO 11898-2 CAN bus utilization & wire round-trip latency across parallel buses.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "num_buses": {"type": "integer"},
                "total_motors": {"type": "integer"},
                "baud_bps": {"type": "integer"},
                "poll_hz": {"type": "number"},
            },
            "required": ["num_buses", "total_motors", "baud_bps", "poll_hz"],
        },
    },
    {
        "name": "check_voltage_safety",
        "description": "Check over-voltage safety boundary between a DC source and sensitive electronics rail.",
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
        "name": "search_urdt_knowledge",
        "description": "Search curated URDT department handbooks, textbooks/paper citations, and local /datasheets/ notes.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string"},
                "max_results": {"type": "integer", "default": 5},
            },
            "required": ["query"],
        },
    },
]

DISPATCH = {
    "calc_cantilever_stress": solvers.calc_cantilever_stress,
    "calc_thermal_i2r": solvers.calc_thermal_i2r,
    "calc_battery_runtime": solvers.calc_battery_runtime,
    "check_can_bandwidth": solvers.check_can_bandwidth,
    "check_voltage_safety": solvers.check_voltage_safety,
    "search_urdt_knowledge": solvers.search_urdt_knowledge,
}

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
                "serverInfo": {"name": "urdt-pd-mcp-server", "version": "1.0.0"},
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
                    "content": [{"type": "text", "text": json.dumps({"ok": False, "error": str(exc)})}],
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
