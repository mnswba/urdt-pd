"""
URDT-PD Deterministic Engineering Solvers & Local Knowledge Search.
Pure Python (zero third-party runtime dependencies) so every calculation is 100% reproducible.
"""
import math
import re
from pathlib import Path
from typing import Dict, Any, List

REPO_ROOT = Path(__file__).resolve().parent.parent

def calc_cantilever_stress(force_n: float, length_mm: float, width_mm: float,
                           thickness_mm: float, yield_mpa: float,
                           fdm_z_layer_load: bool = False) -> Dict[str, Any]:
    """Shigley rectangular cantilever beam bending stress & Factor of Safety."""
    if min(length_mm, width_mm, thickness_mm, yield_mpa) <= 0:
        return {"ok": False, "error": "All geometric dimensions and yield_mpa must be > 0."}
    moment_n_mm = force_n * length_mm
    section_mod_mm3 = (width_mm * (thickness_mm ** 2)) / 6.0
    sigma_mpa = moment_n_mm / section_mod_mm3
    eff_yield_mpa = yield_mpa * (0.45 if fdm_z_layer_load else 1.0)
    fos = eff_yield_mpa / sigma_mpa if sigma_mpa > 0 else float("inf")
    status = "PASS" if fos >= 2.0 else ("WARN" if fos >= 1.3 else "FAIL")
    return {
        "ok": True,
        "status": status,
        "bending_moment_nm": round(moment_n_mm / 1000.0, 3),
        "max_bending_stress_mpa": round(sigma_mpa, 2),
        "effective_yield_mpa": round(eff_yield_mpa, 2),
        "factor_of_safety": round(fos, 2),
        "target_fos": 2.0,
        "warning": (
            "FDM Z-layer delamination penalty (0.45x) applied — reorient print so stress runs along XY fibers!"
            if fdm_z_layer_load else ""
        ),
        "citation": "Shigley's Mechanical Engineering Design Ch. 3 (sigma = M*c/I); Dept 3/4 Handbook",
    }

def calc_thermal_i2r(current_a: float, phase_resistance_ohm: float,
                     thermal_res_c_per_w: float, ambient_c: float = 35.0,
                     max_temp_c: float = 85.0) -> Dict[str, Any]:
    """Incropera steady-state Joule heating (I^2*R) temperature rise estimate."""
    if current_a < 0 or phase_resistance_ohm <= 0 or thermal_res_c_per_w <= 0:
        return {"ok": False, "error": "Invalid electrical/thermal input values."}
    power_w = (current_a ** 2) * phase_resistance_ohm
    delta_t = power_w * thermal_res_c_per_w
    t_steady = ambient_c + delta_t
    if t_steady >= max_temp_c:
        status = "FAIL"
    elif t_steady >= max_temp_c - 15.0:
        status = "WARN"
    else:
        status = "PASS"
    return {
        "ok": True,
        "status": status,
        "joule_heat_w": round(power_w, 2),
        "temp_rise_c": round(delta_t, 2),
        "steady_state_temp_c": round(t_steady, 2),
        "max_safe_temp_c": max_temp_c,
        "margin_c": round(max_temp_c - t_steady, 2),
        "citation": "Incropera Fundamentals of Heat & Mass Transfer (P = I^2*R, dT = P*R_th); Dept 3 Handbook",
    }

def calc_battery_runtime(cells_s: int, capacity_mah: float, c_rating: float,
                         avg_load_w: float, peak_burst_a: float,
                         regen_cap_uf: float = 1000.0,
                         regen_transient_j: float = 0.08,
                         bus_ceiling_v: float = 28.5) -> Dict[str, Any]:
    """LiPo battery runtime (80% DoD), C-rate safety margin & landing regen voltage clamp."""
    if min(cells_s, capacity_mah, c_rating, avg_load_w, regen_cap_uf) <= 0:
        return {"ok": False, "error": "All battery/load inputs must be > 0."}
    v_nom = cells_s * 3.7
    v_full = cells_s * 4.2
    cap_ah = capacity_mah / 1000.0
    max_cont_a = cap_ah * c_rating
    usable_wh = v_nom * cap_ah * 0.80
    runtime_min = (usable_wh / avg_load_w) * 60.0
    avg_a = avg_load_w / v_nom
    c_f = regen_cap_uf * 1e-6
    v_regen_peak = math.sqrt((v_full ** 2) + (2.0 * regen_transient_j / c_f))

    issues = []
    if peak_burst_a > max_cont_a * 0.8:
        issues.append(f"Peak burst {peak_burst_a:.1f}A exceeds 80% of battery rating ({max_cont_a:.1f}A).")
    if v_regen_peak >= bus_ceiling_v:
        issues.append(f"Regen spike {v_regen_peak:.2f}V exceeds ceiling {bus_ceiling_v:.2f}V — increase capacitance or add brake resistor.")
    if runtime_min < 15.0:
        issues.append(f"Safe 80% DoD runtime {runtime_min:.1f} min is below 15 min minimum target.")

    return {
        "ok": True,
        "status": "FAIL" if issues else "PASS",
        "v_nominal_v": round(v_nom, 2),
        "v_full_v": round(v_full, 2),
        "usable_energy_wh": round(usable_wh, 2),
        "avg_current_a": round(avg_a, 2),
        "max_continuous_a": round(max_cont_a, 1),
        "runtime_min_80dod": round(runtime_min, 1),
        "regen_peak_v": round(v_regen_peak, 2),
        "bus_ceiling_v": bus_ceiling_v,
        "issues": issues,
        "citation": "Ben Katz MIT Thesis (2018) & Dept 5 Power Integrity Handbook",
    }

def check_can_bandwidth(num_buses: int, total_motors: int, baud_bps: int,
                        poll_hz: float, tx_bits: int = 115, rx_bits: int = 99) -> Dict[str, Any]:
    """ISO 11898-2 / TI SLLA270 CAN bus loading & round-trip wire time verifier."""
    if min(num_buses, total_motors, baud_bps, poll_hz) <= 0:
        return {"ok": False, "error": "Bus parameters must be > 0."}
    motors_per_bus = math.ceil(total_motors / num_buses)
    bits_per_cycle = motors_per_bus * (tx_bits + rx_bits)
    util_pct = (bits_per_cycle * poll_hz / baud_bps) * 100.0
    rt_ms = (bits_per_cycle / baud_bps) * 1000.0
    if util_pct > 75.0:
        status = "FAIL"
        advice = "Bus near saturation! Lower per-motor poll_hz (staggered polling), add CAN buses, or use CAN-FD."
    elif util_pct > 50.0:
        status = "WARN"
        advice = "Bus load > 50% safety target. Recommended to keep utilization <= 45%."
    else:
        status = "PASS"
        advice = "Healthy CAN bandwidth margin (< 50% utilization)."
    return {
        "ok": True,
        "status": status,
        "motors_per_bus": motors_per_bus,
        "cycle_wire_time_ms": round(rt_ms, 3),
        "bus_utilization_pct": round(util_pct, 2),
        "advice": advice,
        "citation": "ISO 11898-2 & TI SLLA270 CAN Physical Layer Requirements",
    }

def check_voltage_safety(source_max_v: float, load_max_v: float,
                         has_isolated_regulator: bool = False) -> Dict[str, Any]:
    """Guards against over-voltage hardware destruction (e.g. 24V battery into 20V-max Jetson)."""
    if source_max_v > load_max_v and not has_isolated_regulator:
        return {
            "ok": True,
            "status": "NO-GO",
            "message": (
                f"HARDWARE DESTRUCTION RISK: Source max ({source_max_v:.1f}V) exceeds load rating "
                f"({load_max_v:.1f}V) with NO isolated step-down regulator!"
            ),
            "required_fix": "Insert an isolated DC-DC converter (e.g., MEAN WELL RSD-60G-12) before powering load.",
            "citation": "Horowitz & Hill Art of Electronics; Dept 5 Smoke-Preventer Law",
        }
    return {
        "ok": True,
        "status": "PASS",
        "message": f"Voltage boundary safe (source {source_max_v:.1f}V -> load rating {load_max_v:.1f}V, isolated={has_isolated_regulator}).",
        "citation": "Dept 5 Power Integrity Handbook",
    }

def search_urdt_knowledge(query: str, max_results: int = 5) -> Dict[str, Any]:
    """Hybrid keyword search across curated department handbooks and local /datasheets markdown/text notes."""
    tokens = [t.lower() for t in re.findall(r"[a-zA-Z0-9_+-]{2,}", query)]
    if not tokens:
        return {"ok": False, "error": "Empty query."}
    hits: List[Dict[str, Any]] = []
    search_paths = list((REPO_ROOT / "skills").rglob("*.md"))
    for extra in [REPO_ROOT / "CLAUDE.md", REPO_ROOT / "architecture", REPO_ROOT / "datasheets"]:
        if extra.is_file():
            search_paths.append(extra)
        elif extra.is_dir():
            search_paths.extend(extra.rglob("*.md"))
            search_paths.extend(extra.rglob("*.txt"))

    for path in search_paths:
        text = path.read_text(encoding="utf-8", errors="ignore")
        low = text.lower()
        score = sum(low.count(tok) for tok in tokens)
        if score > 0:
            # Extract best matching snippet
            lines = text.splitlines()
            best_line = 0
            best_lscore = -1
            for idx, ln in enumerate(lines):
                ls = sum(1 for tok in tokens if tok in ln.lower())
                if ls > best_lscore:
                    best_lscore = ls
                    best_line = idx
            start = max(0, best_line - 1)
            end = min(len(lines), best_line + 4)
            hits.append({
                "file": str(path.relative_to(REPO_ROOT)),
                "line": best_line + 1,
                "score": score,
                "snippet": "\n".join(lines[start:end]),
            })
    hits.sort(key=lambda x: x["score"], reverse=True)
    return {"ok": True, "query": query, "results": hits[:max_results]}
