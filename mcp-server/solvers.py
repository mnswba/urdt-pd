"""
URDT-PD v2.0 Deterministic Engineering Solvers & BM25 Knowledge Search (11 Core Tools).
Pure Python stdlib (zero mandatory pip dependencies) so every calculation is 100% reproducible.
"""
import csv
import math
import re
from pathlib import Path
from typing import Any, Dict, List, Optional

REPO_ROOT = Path(__file__).resolve().parent.parent

# Standard copper wire cross-sectional area in mm^2 and conservative chassis ampacity (A)
AWG_TABLE: List[Dict[str, float]] = [
    {"awg": 28, "area_mm2": 0.081, "max_chassis_a": 1.4},
    {"awg": 26, "area_mm2": 0.129, "max_chassis_a": 2.2},
    {"awg": 24, "area_mm2": 0.205, "max_chassis_a": 3.5},
    {"awg": 22, "area_mm2": 0.326, "max_chassis_a": 5.0},
    {"awg": 20, "area_mm2": 0.518, "max_chassis_a": 7.5},
    {"awg": 18, "area_mm2": 0.823, "max_chassis_a": 12.0},
    {"awg": 16, "area_mm2": 1.310, "max_chassis_a": 18.0},
    {"awg": 14, "area_mm2": 2.080, "max_chassis_a": 27.0},
    {"awg": 12, "area_mm2": 3.310, "max_chassis_a": 41.0},
    {"awg": 10, "area_mm2": 5.260, "max_chassis_a": 55.0},
]


def calc_cantilever_stress(
    force_n: float,
    length_mm: float,
    width_mm: float,
    thickness_mm: float,
    yield_mpa: float,
    fdm_z_layer_load: bool = False,
) -> Dict[str, Any]:
    """1. Shigley rectangular cantilever beam bending stress & Factor of Safety (+ 0.45x FDM Z-layer penalty)."""
    if min(length_mm, width_mm, thickness_mm, yield_mpa) <= 0 or force_n < 0:
        return {"ok": False, "status": "FAIL", "error": "Dimensions and yield_mpa must be > 0; force_n >= 0."}
    moment_n_mm = force_n * length_mm
    section_mod_mm3 = (width_mm * (thickness_mm ** 2)) / 6.0
    sigma_mpa = moment_n_mm / section_mod_mm3
    eff_yield_mpa = yield_mpa * (0.45 if fdm_z_layer_load else 1.0)
    fos = eff_yield_mpa / sigma_mpa if sigma_mpa > 0 else 999.0
    status = "PASS" if fos >= 2.0 else ("WARN" if fos >= 1.3 else "FAIL")
    return {
        "ok": True,
        "status": status,
        "bending_moment_nm": round(moment_n_mm / 1000.0, 4),
        "section_modulus_mm3": round(section_mod_mm3, 2),
        "max_bending_stress_mpa": round(sigma_mpa, 2),
        "effective_yield_mpa": round(eff_yield_mpa, 2),
        "factor_of_safety": round(fos, 2),
        "target_fos": 2.0,
        "warning": (
            "FDM Z-layer delamination penalty (0.45x) applied — reorient print so tensile stress runs along XY fibers!"
            if fdm_z_layer_load else ""
        ),
        "citation": "Shigley's Mechanical Engineering Design Ch. 3 (sigma = 6*F*L / (b*h^2)); Dept 3 mechanics_fea_shigley.md",
    }


def calc_thermal_i2r(
    current_a: float,
    phase_resistance_ohm: float,
    thermal_res_c_per_w: float,
    ambient_c: float = 35.0,
    max_temp_c: float = 85.0,
) -> Dict[str, Any]:
    """2. Incropera steady-state Joule heating (I^2*R) temperature rise & thermal margin."""
    if current_a < 0 or phase_resistance_ohm <= 0 or thermal_res_c_per_w <= 0:
        return {"ok": False, "status": "FAIL", "error": "current_a >= 0, phase_resistance_ohm > 0, thermal_res_c_per_w > 0 required."}
    power_w = (current_a ** 2) * phase_resistance_ohm
    delta_t = power_w * thermal_res_c_per_w
    t_steady = ambient_c + delta_t
    if t_steady >= max_temp_c:
        status = "FAIL"
    elif t_steady >= max_temp_c - 10.0:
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
        "citation": "Incropera Fundamentals of Heat & Mass Transfer (P = I^2*R, dT = P*R_th); Dept 3 thermal_and_isaaclab_rl.md",
    }


def calc_convection_heatsink(
    power_w: float,
    ambient_c: float = 35.0,
    max_temp_c: float = 75.0,
    h_w_m2k: float = 8.0,
    area_m2: Optional[float] = None,
    r_jc_c_per_w: float = 0.2,
    fin_efficiency: float = 0.85,
) -> Dict[str, Any]:
    """3. Natural/forced convection heatsink thermal resistance R_th = 1/(eta*h*A) & required fin/plate surface area."""
    if power_w <= 0 or h_w_m2k <= 0 or not (0 < fin_efficiency <= 1.0) or r_jc_c_per_w < 0:
        return {"ok": False, "status": "FAIL", "error": "power_w > 0, h_w_m2k > 0, 0 < fin_efficiency <= 1.0, r_jc_c_per_w >= 0 required."}
    temp_budget_c = max_temp_c - ambient_c
    internal_drop_c = power_w * r_jc_c_per_w
    avail_conv_delta_t = temp_budget_c - internal_drop_c

    if avail_conv_delta_t <= 0:
        return {
            "ok": True,
            "status": "NO-GO",
            "power_w": power_w,
            "temp_budget_c": round(temp_budget_c, 2),
            "internal_jc_drop_c": round(internal_drop_c, 2),
            "message": "Internal junction-to-case/TIM temperature drop alone exceeds total thermal budget!",
            "citation": "Incropera Fundamentals of Heat & Mass Transfer Ch. 3 (R_total = R_jc + 1/(eta*h*A))",
        }

    r_conv_max = avail_conv_delta_t / power_w
    required_area_m2 = 1.0 / (fin_efficiency * h_w_m2k * r_conv_max)

    result: Dict[str, Any] = {
        "ok": True,
        "power_w": round(power_w, 2),
        "h_w_m2k": round(h_w_m2k, 2),
        "max_allowable_r_conv_c_per_w": round(r_conv_max, 4),
        "required_surface_area_m2": round(required_area_m2, 4),
        "required_surface_area_cm2": round(required_area_m2 * 1e4, 1),
        "citation": "Incropera Fundamentals of Heat & Mass Transfer Ch. 3 & 9 (R_th = 1/(eta_o * h * A)); Dept 3 & Thermal Pack",
    }

    if area_m2 is not None:
        if area_m2 <= 0:
            return {"ok": False, "status": "FAIL", "error": "area_m2 must be > 0 when provided."}
        r_conv_actual = 1.0 / (fin_efficiency * h_w_m2k * area_m2)
        r_total = r_jc_c_per_w + r_conv_actual
        t_steady = ambient_c + power_w * r_total
        margin_c = max_temp_c - t_steady
        if t_steady > max_temp_c:
            status = "NO-GO" if t_steady > max_temp_c + 15.0 else "FAIL"
        elif margin_c < 5.0:
            status = "WARN"
        else:
            status = "PASS"
        result.update({
            "status": status,
            "provided_area_m2": round(area_m2, 4),
            "actual_r_conv_c_per_w": round(r_conv_actual, 4),
            "total_r_th_c_per_w": round(r_total, 4),
            "steady_state_temp_c": round(t_steady, 2),
            "margin_c": round(margin_c, 2),
        })
    else:
        result["status"] = "PASS"
    return result


def calc_battery_runtime(
    cells_s: int,
    capacity_mah: float,
    c_rating: float,
    avg_load_w: float,
    peak_burst_a: float,
    regen_cap_uf: float = 1000.0,
    regen_transient_j: float = 0.08,
    bus_ceiling_v: float = 28.5,
) -> Dict[str, Any]:
    """4. LiPo/Li-ion 80% DoD runtime, C-rate headroom & regenerative braking capacitor voltage clamp."""
    if min(cells_s, capacity_mah, c_rating, avg_load_w, regen_cap_uf) <= 0 or peak_burst_a < 0 or regen_transient_j < 0:
        return {"ok": False, "status": "FAIL", "error": "Battery cells, capacity, C-rating, load, and regen_cap_uf must be > 0."}
    v_nom = cells_s * 3.7
    v_full = cells_s * 4.2
    cap_ah = capacity_mah / 1000.0
    max_cont_a = cap_ah * c_rating
    usable_wh = v_nom * cap_ah * 0.80
    runtime_min = (usable_wh / avg_load_w) * 60.0
    avg_a = avg_load_w / v_nom
    c_f = regen_cap_uf * 1e-6
    v_regen_peak = math.sqrt((v_full ** 2) + (2.0 * regen_transient_j / c_f))

    issues: List[str] = []
    if peak_burst_a > max_cont_a * 0.8:
        issues.append(f"Peak burst {peak_burst_a:.1f}A exceeds 80% derated battery limit ({max_cont_a * 0.8:.1f}A of {max_cont_a:.1f}A).")
    if v_regen_peak >= bus_ceiling_v:
        issues.append(f"Regen voltage spike {v_regen_peak:.2f}V >= bus ceiling {bus_ceiling_v:.2f}V — increase low-ESR capacitance or add brake shunt.")
    if runtime_min < 15.0:
        issues.append(f"Safe 80% DoD runtime {runtime_min:.1f} min is below 15.0 min minimum endurance target.")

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
        "citation": "Ben Katz MIT Thesis (2018) & Dept 5 power_isolation_regen.md",
    }


def check_voltage_safety(
    source_max_v: float,
    load_max_v: float,
    has_isolated_regulator: bool = False,
) -> Dict[str, Any]:
    """5. Over-voltage NO-GO guard between DC source (including full-charge/regen) and sensitive electronics rail."""
    if source_max_v <= 0 or load_max_v <= 0:
        return {"ok": False, "status": "FAIL", "error": "source_max_v and load_max_v must be > 0."}
    if source_max_v > load_max_v and not has_isolated_regulator:
        return {
            "ok": True,
            "status": "NO-GO",
            "source_max_v": source_max_v,
            "load_max_v": load_max_v,
            "message": (
                f"HARDWARE DESTRUCTION RISK: Source max ({source_max_v:.1f}V) exceeds load rating "
                f"({load_max_v:.1f}V) with NO isolated step-down regulator!"
            ),
            "required_fix": "Insert an isolated DC-DC converter (e.g., MEAN WELL RSD-60G-12) before powering load.",
            "citation": "Horowitz & Hill Art of Electronics Ch. 9; Dept 5 power_isolation_regen.md",
        }
    margin_pct = ((load_max_v - source_max_v) / load_max_v) * 100.0 if not has_isolated_regulator else 100.0
    status = "WARN" if (not has_isolated_regulator and margin_pct < 10.0) else "PASS"
    return {
        "ok": True,
        "status": status,
        "message": f"Voltage boundary safe (source {source_max_v:.1f}V -> load rating {load_max_v:.1f}V, isolated_reg={has_isolated_regulator}).",
        "citation": "Horowitz & Hill Art of Electronics Ch. 9; Dept 5 power_isolation_regen.md",
    }


def check_can_bandwidth(
    num_buses: int,
    total_motors: int,
    baud_bps: int,
    poll_hz: float,
    tx_bits: int = 115,
    rx_bits: int = 99,
) -> Dict[str, Any]:
    """6. ISO 11898-2 / TI SLLA270 CAN bus load & wire round-trip latency verifier across parallel CAN buses."""
    if min(num_buses, total_motors, baud_bps, poll_hz) <= 0:
        return {"ok": False, "status": "FAIL", "error": "Bus parameters must be > 0."}
    motors_per_bus = math.ceil(total_motors / num_buses)
    bits_per_cycle = motors_per_bus * (tx_bits + rx_bits)
    util_pct = (bits_per_cycle * poll_hz / baud_bps) * 100.0
    rt_ms = (bits_per_cycle / baud_bps) * 1000.0
    if util_pct > 75.0:
        status = "FAIL"
        advice = "Bus near/over saturation! Lower poll_hz, split across more parallel CAN buses, or upgrade to CAN-FD."
    elif util_pct > 50.0:
        status = "WARN"
        advice = "Bus load > 50% architecture ceiling. Keep utilization <= 50% for worst-case bit-stuffing determinism."
    else:
        status = "PASS"
        advice = "Healthy CAN bandwidth margin (<= 50% utilization)."
    return {
        "ok": True,
        "status": status,
        "motors_per_bus": motors_per_bus,
        "cycle_wire_time_ms": round(rt_ms, 3),
        "bus_utilization_pct": round(util_pct, 2),
        "advice": advice,
        "citation": "ISO 11898-2 & TI SLLA270 CAN Physical Layer Requirements; Dept 2 rep103_and_icd_design.md",
    }


def calc_ipc2221_ampacity(
    current_a: float,
    length_m: float,
    supply_v: float = 24.0,
    temp_rise_c: float = 20.0,
    copper_oz: float = 1.0,
    external_layer: bool = True,
    max_drop_pct: float = 3.0,
    ambient_c: float = 35.0,
) -> Dict[str, Any]:
    """7. IPC-2221B PCB trace width & AWG harness wire sizing + round-trip resistive voltage drop V = I*R."""
    if current_a <= 0 or length_m <= 0 or supply_v <= 0 or temp_rise_c <= 0 or copper_oz <= 0:
        return {"ok": False, "status": "FAIL", "error": "current_a, length_m, supply_v, temp_rise_c, and copper_oz must be > 0."}

    # IPC-2221B PCB trace width calculation
    k = 0.048 if external_layer else 0.024
    area_mils2 = (current_a / (k * (temp_rise_c ** 0.44))) ** (1.0 / 0.725)
    thickness_mils = copper_oz * 1.378
    trace_width_mils = area_mils2 / thickness_mils
    trace_width_mm = trace_width_mils * 0.0254

    # Copper resistivity at operating temperature (ohm * mm^2 / m)
    t_oper = ambient_c + temp_rise_c
    rho_ohm_mm2_per_m = 0.01724 * (1.0 + 0.00393 * (t_oper - 20.0))
    round_trip_m = 2.0 * length_m

    # Select smallest AWG meeting BOTH chassis ampacity AND voltage drop percentage
    chosen = None
    for entry in AWG_TABLE:
        r_loop = (rho_ohm_mm2_per_m * round_trip_m) / entry["area_mm2"]
        v_drop = current_a * r_loop
        drop_pct = (v_drop / supply_v) * 100.0
        if current_a <= entry["max_chassis_a"] and drop_pct <= max_drop_pct:
            chosen = (entry, r_loop, v_drop, drop_pct)
            break

    if chosen is None:
        largest = AWG_TABLE[-1]
        r_loop = (rho_ohm_mm2_per_m * round_trip_m) / largest["area_mm2"]
        v_drop = current_a * r_loop
        drop_pct = (v_drop / supply_v) * 100.0
        return {
            "ok": True,
            "status": "FAIL",
            "min_pcb_trace_width_mm": round(trace_width_mm, 3),
            "min_pcb_trace_width_mils": round(trace_width_mils, 1),
            "recommended_awg": "< 10 AWG (use 8 AWG or busbar)",
            "loop_resistance_ohm": round(r_loop, 4),
            "voltage_drop_v": round(v_drop, 3),
            "voltage_drop_pct": round(drop_pct, 2),
            "message": f"Even 10 AWG drops {drop_pct:.2f}% or exceeds 55A chassis limit — upsize to 8 AWG / parallel conductors.",
            "citation": "IPC-2221B §6.2 & Dept 5 can_slla270_and_emc.md",
        }

    entry, r_loop, v_drop, drop_pct = chosen
    return {
        "ok": True,
        "status": "PASS",
        "min_pcb_trace_width_mm": round(trace_width_mm, 3),
        "min_pcb_trace_width_mils": round(trace_width_mils, 1),
        "recommended_awg": int(entry["awg"]),
        "wire_area_mm2": entry["area_mm2"],
        "wire_ampacity_a": entry["max_chassis_a"],
        "loop_resistance_ohm": round(r_loop, 4),
        "voltage_drop_v": round(v_drop, 3),
        "voltage_drop_pct": round(drop_pct, 2),
        "power_loss_w": round((current_a ** 2) * r_loop, 2),
        "citation": "IPC-2221B §6.2 Conductive Ampacity & Copper Resistivity Law; Dept 5 can_slla270_and_emc.md",
    }


def calc_motor_sizing(
    payload_mass_kg: float,
    lever_arm_m: float,
    peak_accel_rad_s2: float,
    peak_omega_rad_s: float,
    gear_ratio: float,
    rotor_inertia_kg_m2: float,
    motor_peak_torque_nm: float,
    dynamic_g_factor: float = 1.0,
    link_inertia_kg_m2: float = 0.0,
) -> Dict[str, Any]:
    """8. Actuator sizing: required joint torque, reflected rotor inertia I_ref = I_m * N^2, mechanical power & margin."""
    if payload_mass_kg <= 0 or lever_arm_m <= 0 or gear_ratio <= 0 or motor_peak_torque_nm <= 0 or dynamic_g_factor <= 0:
        return {"ok": False, "status": "FAIL", "error": "Mass, lever_arm_m, gear_ratio, motor_peak_torque_nm, and dynamic_g_factor must be > 0."}
    if peak_accel_rad_s2 < 0 or peak_omega_rad_s < 0 or rotor_inertia_kg_m2 < 0 or link_inertia_kg_m2 < 0:
        return {"ok": False, "status": "FAIL", "error": "Accelerations, speeds, and inertias must be >= 0."}

    g = 9.80665
    tau_gravity_impact = payload_mass_kg * g * dynamic_g_factor * lever_arm_m
    reflected_inertia = rotor_inertia_kg_m2 * (gear_ratio ** 2)
    load_inertia = link_inertia_kg_m2 + payload_mass_kg * (lever_arm_m ** 2)
    tau_inertial = (load_inertia + reflected_inertia) * peak_accel_rad_s2
    tau_total_req = tau_gravity_impact + tau_inertial
    mech_power_peak_w = tau_total_req * peak_omega_rad_s
    torque_margin = motor_peak_torque_nm / tau_total_req if tau_total_req > 0 else 999.0
    inertia_ratio = load_inertia / reflected_inertia if reflected_inertia > 0 else 999.0

    if torque_margin < 1.0:
        status = "NO-GO"
    elif torque_margin < 1.25:
        status = "WARN"
    else:
        status = "PASS"

    return {
        "ok": True,
        "status": status,
        "required_gravity_impact_torque_nm": round(tau_gravity_impact, 3),
        "required_inertial_torque_nm": round(tau_inertial, 3),
        "total_required_joint_torque_nm": round(tau_total_req, 3),
        "actuator_peak_torque_nm": round(motor_peak_torque_nm, 3),
        "torque_safety_margin": round(torque_margin, 2),
        "target_margin": 1.25,
        "reflected_rotor_inertia_kg_m2": round(reflected_inertia, 6),
        "load_inertia_kg_m2": round(load_inertia, 6),
        "load_to_reflected_inertia_ratio": round(inertia_ratio, 2),
        "peak_mechanical_power_w": round(mech_power_peak_w, 2),
        "qdd_backdrivability_note": (
            "High gear ratio (N > 30) creates high reflected inertia — non-backdrivable under impact; avoid jumping!"
            if gear_ratio > 30.0 else "QDD / low-ratio regime suitable for proprioceptive impact compliance."
        ),
        "citation": "Wensing et al. (IEEE T-RO 2017) & Lynch & Park Modern Robotics Ch. 8; Dept 3 mechanics_fea_shigley.md",
    }


def calc_tolerance_stackup(
    dimensions: List[Dict[str, Any]],
    min_limit_mm: Optional[float] = None,
    max_limit_mm: Optional[float] = None,
) -> Dict[str, Any]:
    """9. Worst-case and RSS statistical 1D mechanical tolerance stack-up for press-fits, shims, and clearances."""
    if not isinstance(dimensions, list) or len(dimensions) == 0:
        return {"ok": False, "status": "FAIL", "error": "'dimensions' must be a non-empty list of {name, nominal_mm, tol_plus_mm, tol_minus_mm?, sign?}."}

    nom_sum = 0.0
    wc_plus = 0.0
    wc_minus = 0.0
    rss_sq = 0.0

    for idx, d in enumerate(dimensions):
        sign = float(d.get("sign", 1))
        if sign not in (1.0, -1.0):
            return {"ok": False, "status": "FAIL", "error": f"Dimension {idx}: 'sign' must be +1 or -1."}
        nominal = float(d["nominal_mm"])
        tp = abs(float(d.get("tol_plus_mm", d.get("tol_mm", 0.0))))
        tm = abs(float(d.get("tol_minus_mm", d.get("tol_mm", tp))))

        # Center asymmetrical tolerances around mean midpoint for clean WC & RSS math
        if sign > 0:
            max_i = nominal + tp
            min_i = nominal - tm
        else:
            max_i = -nominal + tm
            min_i = -nominal - tp

        mean_i = 0.5 * (max_i + min_i)
        half_tol = 0.5 * (max_i - min_i)
        nom_sum += sign * nominal
        wc_plus += max_i - (sign * nominal)
        wc_minus += (sign * nominal) - min_i
        rss_sq += half_tol ** 2

    wc_max = nom_sum + wc_plus
    wc_min = nom_sum - wc_minus
    mean_gap = 0.5 * (wc_max + wc_min)
    rss_tol = math.sqrt(rss_sq)
    rss_min = mean_gap - rss_tol
    rss_max = mean_gap + rss_tol

    issues: List[str] = []
    status = "PASS"
    if min_limit_mm is not None:
        if wc_min < min_limit_mm:
            if rss_min < min_limit_mm:
                status = "FAIL"
                issues.append(f"Both Worst-Case min ({wc_min:.3f} mm) and RSS min ({rss_min:.3f} mm) violate min_limit_mm ({min_limit_mm:.3f} mm).")
            else:
                status = "WARN"
                issues.append(f"Worst-Case min ({wc_min:.3f} mm) violates min_limit_mm ({min_limit_mm:.3f} mm), though RSS min ({rss_min:.3f} mm) passes.")
    if max_limit_mm is not None:
        if wc_max > max_limit_mm:
            if rss_max > max_limit_mm:
                status = "FAIL"
                issues.append(f"Both Worst-Case max ({wc_max:.3f} mm) and RSS max ({rss_max:.3f} mm) exceed max_limit_mm ({max_limit_mm:.3f} mm).")
            elif status != "FAIL":
                status = "WARN"
                issues.append(f"Worst-Case max ({wc_max:.3f} mm) exceeds max_limit_mm ({max_limit_mm:.3f} mm), though RSS max ({rss_max:.3f} mm) passes.")

    return {
        "ok": True,
        "status": status,
        "nominal_gap_mm": round(nom_sum, 4),
        "worst_case_min_mm": round(wc_min, 4),
        "worst_case_max_mm": round(wc_max, 4),
        "rss_3sigma_min_mm": round(rss_min, 4),
        "rss_3sigma_max_mm": round(rss_max, 4),
        "rss_half_tol_mm": round(rss_tol, 4),
        "issues": issues,
        "citation": "ASME Y14.5 & Boothroyd DFMA 1D Worst-Case / Statistical RSS Stack-Up; Dept 4 dfma_fdm_cnc_rules.md",
    }


def rollup_bom_budget(
    csv_path: str,
    budget_cap_usd: float,
    contingency_pct: float = 25.0,
    workspace_dir: Optional[str] = None,
) -> Dict[str, Any]:
    """10. Parse a BOM CSV, flag missing exact model numbers or backup sources, and verify subtotal + contingency vs budget cap."""
    if budget_cap_usd <= 0 or contingency_pct < 0:
        return {"ok": False, "status": "FAIL", "error": "budget_cap_usd must be > 0 and contingency_pct >= 0."}
    root = Path(workspace_dir).resolve() if workspace_dir else REPO_ROOT
    p = Path(csv_path)
    if not p.is_absolute():
        p = (root / p).resolve()
    if not p.exists():
        return {"ok": False, "status": "FAIL", "error": f"BOM CSV not found at {p}"}

    subtotal = 0.0
    missing_models: List[str] = []
    missing_backups: List[str] = []
    line_count = 0

    with p.open("r", encoding="utf-8", errors="ignore") as f:
        reader = csv.DictReader(f)
        for row_idx, row in enumerate(reader, start=2):
            line_count += 1
            part = (row.get("Part Name") or row.get("Part") or f"Row {row_idx}").strip()
            model = (row.get("Exact Model #") or row.get("Model") or "").strip()
            backup = (row.get("Backup Model / Supplier") or row.get("Backup") or row.get("Second Source") or "").strip()

            if not model or model.upper() in ("TBD", "GENERIC", "N/A", "ANY"):
                missing_models.append(f"Row {row_idx} ({part}): missing exact Model #")
            if not backup or backup.upper() in ("TBD", "NONE", "N/A"):
                missing_backups.append(f"Row {row_idx} ({part}): missing backup model/supplier")

            try:
                qty = float(str(row.get("Qty", "0")).replace(",", "").strip())
                unit = float(str(row.get("Unit Cost", row.get("Unit Cost (USD)", "0"))).replace("$", "").replace(",", "").strip())
                subtotal += qty * unit
            except ValueError:
                missing_models.append(f"Row {row_idx} ({part}): non-numeric Qty or Unit Cost")

    reserve_usd = subtotal * (contingency_pct / 100.0)
    total_with_contingency = subtotal + reserve_usd
    remaining_usd = budget_cap_usd - total_with_contingency

    if missing_models or total_with_contingency > budget_cap_usd:
        status = "NO-GO" if subtotal > budget_cap_usd else "FAIL"
    elif missing_backups:
        status = "WARN"
    else:
        status = "PASS"

    return {
        "ok": True,
        "status": status,
        "bom_file": str(p),
        "line_items": line_count,
        "subtotal_usd": round(subtotal, 2),
        "contingency_pct": contingency_pct,
        "contingency_reserve_usd": round(reserve_usd, 2),
        "total_with_contingency_usd": round(total_with_contingency, 2),
        "budget_cap_usd": round(budget_cap_usd, 2),
        "headroom_usd": round(remaining_usd, 2),
        "missing_models": missing_models,
        "missing_backups": missing_backups,
        "citation": "MIT OCW 16.842 Cost Margin Law (>=25% Phase-1 contingency) & Dept 1 npi_bom_margins.md",
    }


def _is_archived_or_deprecated(path: Path, root: Path, lines: List[str]) -> bool:
    """Return True if path lives inside any archive/ folder or declares STATUS: DEPRECATED in its first 5 lines."""
    try:
        rel_parts = [p.lower() for p in path.relative_to(root).parts]
    except ValueError:
        rel_parts = [p.lower() for p in path.parts]
    if "archive" in rel_parts:
        return True
    for ln in lines[:5]:
        if "STATUS: DEPRECATED" in ln.upper():
            return True
    return False


def search_urdt_knowledge(query: str, max_results: int = 5, workspace_dir: Optional[str] = None) -> Dict[str, Any]:
    """11. BM25-weighted keyword search across skills/**/references/*.md, packs/**/*.md, and CLAUDE.md (skipping archive/ and STATUS: DEPRECATED)."""
    q_tokens = [t.lower() for t in re.findall(r"[a-zA-Z0-9_+-]{2,}", query)]
    if not q_tokens:
        return {"ok": False, "status": "FAIL", "error": "Empty search query."}

    root = Path(workspace_dir).resolve() if workspace_dir else REPO_ROOT
    search_paths: List[Path] = []
    if (root / "skills").is_dir():
        search_paths.extend(sorted((root / "skills").rglob("references/*.md")))
        search_paths.extend(sorted((root / "skills").rglob("SKILL.md")))
    if (root / "packs").is_dir():
        search_paths.extend(sorted((root / "packs").rglob("*.md")))
    for extra in [root / "CLAUDE.md", root / "architecture" / "COMM_PROTOCOL.md"]:
        if extra.is_file():
            search_paths.append(extra)
    for extra_dir in [root / "docs", root / "architecture"]:
        if extra_dir.is_dir():
            for md in sorted(extra_dir.rglob("*.md")):
                if md not in search_paths:
                    search_paths.append(md)

    docs = []
    skipped_deprecated: List[str] = []
    for path in search_paths:
        text = path.read_text(encoding="utf-8", errors="ignore")
        lines = text.splitlines()
        if _is_archived_or_deprecated(path, root, lines):
            skipped_deprecated.append(path.relative_to(root).as_posix())
            continue
        toks = [t.lower() for t in re.findall(r"[a-zA-Z0-9_+-]{2,}", text)]
        docs.append((path, text, toks))

    n_docs = len(docs)
    avgdl = sum(len(dt) for _, _, dt in docs) / max(1, n_docs)
    df = {tok: sum(1 for _, _, dt in docs if tok in dt) for tok in set(q_tokens)}
    k1, b = 1.5, 0.75

    hits: List[Dict[str, Any]] = []
    for path, text, dt in docs:
        if not dt:
            continue
        dl = len(dt)
        score = 0.0
        for tok in q_tokens:
            tf = dt.count(tok)
            if tf > 0:
                idf = math.log(1.0 + (n_docs - df.get(tok, 0) + 0.5) / (df.get(tok, 0) + 0.5))
                score += idf * ((tf * (k1 + 1.0)) / (tf + k1 * (1.0 - b + b * dl / max(1.0, avgdl))))
        if score > 0:
            lines = text.splitlines()
            best_line = 0
            best_lscore = -1
            for idx, ln in enumerate(lines):
                low_ln = ln.lower()
                ls = sum(2 if tok in low_ln else 0 for tok in q_tokens)
                if ls > best_lscore:
                    best_lscore = ls
                    best_line = idx
            start = max(0, best_line - 1)
            end = min(len(lines), best_line + 4)
            rel = path.relative_to(root).as_posix()
            hits.append({
                "file": rel,
                "line": best_line + 1,
                "score": round(score, 3),
                "snippet": "\n".join(lines[start:end]),
                "citation_tag": f"[{rel}:L{best_line + 1}]",
            })

    hits.sort(key=lambda x: x["score"], reverse=True)
    top = hits[:max(1, int(max_results))]
    return {
        "ok": True,
        "status": "PASS" if top else "WARN",
        "query": query,
        "skipped_deprecated": skipped_deprecated,
        "results": top,
        "citation": "URDT-PD v2.1 BM25 Engineering Knowledge Base (Archive/Deprecation Protected)",
    }
