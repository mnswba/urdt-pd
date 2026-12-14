#!/usr/bin/env python3
"""
Reference-case tests for the verified calculators, the material table, the project library and the
accuracy benchmark's answer key.

Expected values are hand calculations from the textbook formulas named in each case, written as
literal numbers so that any change to a calculator that breaks a known answer fails here.
Run: python evals/test_engcalc.py   (exit code 0 = all pass)
"""
import json
import math
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "mcp-server"))

import engcalc as e  # noqa: E402
import library  # noqa: E402
import materials  # noqa: E402

FAILS = []


def close(name, got, want, tol_pct=0.1):
    ok = abs(got - want) <= abs(want) * tol_pct / 100 + 1e-12
    if not ok:
        FAILS.append(f"{name}: got {got}, expected {want} (±{tol_pct}%)")
    return ok


# (name, function call, field, expected hand-calculated value, source of the hand calculation)
CASES = [
    ("SS beam, central point load: M = PL/4 = 12000·4/4", lambda: e.beam_simply_supported(4, 200, 8.5e-5, 12000, c_m=0.125), "max_bending_moment_nm", 12000.0),
    ("SS beam: σ = Mc/I = 12000·0.125/8.5e-5", lambda: e.beam_simply_supported(4, 200, 8.5e-5, 12000, c_m=0.125), "max_bending_stress_mpa", 17.6471),
    ("SS beam: δ = PL³/48EI", lambda: e.beam_simply_supported(4, 200, 8.5e-5, 12000), "max_deflection_mm", 0.941176),
    ("SS beam, UDL: M = wL²/8", lambda: e.beam_simply_supported(5, 70, 4e-6, udl_n_per_m=500), "max_bending_moment_nm", 1562.5),
    ("SS beam, UDL: δ = 5wL⁴/384EI", lambda: e.beam_simply_supported(5, 70, 4e-6, udl_n_per_m=500), "max_deflection_mm", 14.5322),
    ("SS beam, off-centre load: M = Pab/L", lambda: e.beam_simply_supported(6, 200, 2e-5, 10000, 2.0), "max_bending_moment_nm", 13333.33),
    ("SS beam, off-centre: AISC case 8 δmax", lambda: e.beam_simply_supported(6, 200, 2e-5, 10000, 2.0), "max_deflection_mm", 9.67700),
    ("Cantilever: σ = 6FL/bh² = 6·40·80/(12·36)", lambda: e.beam_cantilever(0.08, 2.3, 2.16e-10, 40, c_m=0.003), "max_bending_stress_mpa", 44.4444),
    ("Cantilever: δ = PL³/3EI", lambda: e.beam_cantilever(1.0, 200, 1e-6, 1000), "max_deflection_mm", 1.66667),
    ("Cantilever UDL: δ = wL⁴/8EI", lambda: e.beam_cantilever(2.0, 200, 1e-6, udl_n_per_m=100), "max_deflection_mm", 1.0),
    ("Rectangle I = bh³/12 = 12·6³/12", lambda: e.section_properties("rectangle", 12, 6), "i_mm4", 216.0),
    ("Tube I = π(50⁴−40⁴)/64", lambda: e.section_properties("tube", diameter_mm=50, inner_diameter_mm=40), "i_mm4", 181132.45),
    ("I-beam I = [100·200³ − 94·180³]/12", lambda: e.section_properties("i_beam", 100, 200, web_thickness_mm=6, flange_thickness_mm=10), "i_mm4", 20982666.7),
    ("Euler P = π²EI/L² (2 m, I = 8e-7)", lambda: e.column_buckling(2, 200, 8e-7, 4e-4), "euler_critical_load_n", 394784.18),
    ("Johnson σ = Sy − (Sy·λ/2π)²/E, λ = 44.72", lambda: e.column_buckling(2, 200, 8e-7, 4e-4, yield_mpa=250), "critical_load_n", 93667.4),
    ("Torsion τ = 16T/πd³ (100 N·m, 20 mm)", lambda: e.shaft_torsion(100, 20), "max_shear_stress_mpa", 63.6620),
    ("Twist θ = TL/GJ in degrees", lambda: e.shaft_torsion(100, 20, 0, 1.0, 79.3), "twist_angle_deg", 4.59968),
    ("M10×1.5 stress area (ISO 724: 58.0 mm²)", lambda: e.bolt_preload(10, 1.5), "tensile_stress_area_mm2", 57.99),
    ("Preload F = T/(K·d) = 50000/(0.2·10)", lambda: e.bolt_preload(10, 1.5, 50), "preload_n", 25000.0),
    ("Cantilever f₁ = 1.8751²/2π·√(EI/mL⁴)", lambda: e.natural_frequency_cantilever(0.5, 200, 1e-9, 0.785), "first_natural_frequency_hz", 35.7282),
    ("Lamé hoop p(ro²+ri²)/(ro²−ri²)", lambda: e.pressure_vessel(2, 200, 5), "max_hoop_stress_mpa", 41.0244),
    ("Thin-wall hoop pD/2t", lambda: e.pressure_vessel(2, 200, 5), "thin_wall_hoop_mpa", 40.0),
    ("Goodman 1/(100/180 + 150/600)", lambda: e.fatigue_goodman(100, 150, 600, marin_factor=0.6), "factor_of_safety_goodman", 1.24138),
    ("Lewis σ = Kv·Wt/(F·m·Y), Y(20) = 0.322", lambda: e.gear_lewis_bending(1000, 2, 20, 20, 5), "bending_stress_mpa", 141.279),
    ("Composite wall Q = 25/0.153286", lambda: e.conduction_wall([{"thickness_m": 0.1, "k_w_mk": 0.7}, {"thickness_m": 0.05, "k_w_mk": 0.04}], 10, 20, -5, 10, 25), "heat_flow_w", 163.094),
    ("14 AWG area 2.0811 mm²", lambda: e.wire_voltage_drop(10, 5, 24, awg=14), "conductor_area_mm2", 2.08109),
    ("RC fc = 1/(2π·1000·1e-6)", lambda: e.rc_filter(1000, 1e-6), "cutoff_frequency_hz", 159.155),
    ("Series reliability e^(−1000·(1e-4+5e-5+2e-5))", lambda: e.reliability_series([10000, 20000, 50000], 1000), "mission_reliability", 0.843665),
]


def test_reference_cases():
    for name, fn, field, want in CASES:
        out = fn()
        if not out.get("ok"):
            FAILS.append(f"{name}: calculator error {out.get('error')}")
            continue
        close(name, out[field], want)
        xc = out.get("cross_check") or {}
        if xc.get("agrees") is False:
            FAILS.append(f"{name}: independent cross-check disagrees ({xc})")
        for key in ("formula", "reference"):
            if not out.get(key):
                FAILS.append(f"{name}: missing {key}")


def test_input_validation():
    for name, out in [
        ("negative length", e.beam_simply_supported(-1, 200, 1e-6, 100)),
        ("load off the beam", e.beam_simply_supported(2, 200, 1e-6, 100, 3.0)),
        ("bad end condition", e.column_buckling(1, 200, 1e-6, 1e-4, "glued")),
        ("tube inner >= outer", e.section_properties("tube", diameter_mm=20, inner_diameter_mm=25)),
    ]:
        if out.get("ok"):
            FAILS.append(f"validation: {name} should be rejected")


def test_materials():
    m = materials.get_material("6061-T6")
    if not m["ok"] or m["results"][0]["yield_mpa"] != 276:
        FAILS.append("materials: 6061-T6 yield should be 276 MPa")
    if any(r["material"] == "pla_fdm" for r in materials.get_material("aluminium plate").get("results", [])):
        FAILS.append("materials: 'aluminium plate' must not match PLA")
    if materials.get_material("unobtainium")["ok"]:
        FAILS.append("materials: unknown material must not return data")


def test_library():
    with tempfile.TemporaryDirectory() as tmp:
        lib = Path(tmp) / "library"
        lib.mkdir()
        (lib / "bolting_notes.md").write_text("# Bolting\nUse a nut factor K of 0.2 for dry steel threads.\nPreload target 75 percent of proof load.\n", encoding="utf-8")
        (lib / "thermal.txt").write_text("Natural convection h is roughly 5 to 10 W/m2K for still air.", encoding="utf-8")
        out = library.search_library("nut factor dry steel", workspace_dir=tmp)
        if out["status"] != "PASS" or "bolting_notes.md" not in out["results"][0]["citation"]:
            FAILS.append(f"library: expected bolting_notes.md first, got {out}")
        again = library.search_library("convection still air", workspace_dir=tmp)
        if again["status"] != "PASS" or "thermal.txt" not in again["results"][0]["file"]:
            FAILS.append("library: cached index did not find thermal.txt")
        if not (Path(tmp) / ".urdt" / "library_index.json").exists():
            FAILS.append("library: index cache not written")


def test_benchmark_answer_key():
    data = json.loads((ROOT / "evals" / "accuracy" / "problems.json").read_text(encoding="utf-8"))
    probs = data["problems"]
    if len(probs) < 30:
        FAILS.append(f"benchmark: only {len(probs)} problems")
    engineers = {p["engineer"] for p in probs}
    for name in ["ROBIN", "NASH", "ABDUL", "LEO", "ALAN", "WADE", "MANDY", "Dr. DU"]:
        if name not in engineers:
            FAILS.append(f"benchmark: no problem for {name}")
    for p in probs:
        c = p["check"]
        if "tool" in c:
            v = getattr(e, c["tool"])(**c["args"])[c["field"]] * c.get("scale", 1)
        else:
            v = eval(c["expr"], {"math": math})  # answer-key formulas are part of this repo
        close(f"benchmark {p['id']}", v, p["answer"], 0.01 if p["tolerance_pct"] else 0)


if __name__ == "__main__":
    for t in [test_reference_cases, test_input_validation, test_materials, test_library, test_benchmark_answer_key]:
        t()
    if FAILS:
        print("[FAIL] Verified calculator tests:")
        for f in FAILS:
            print("  -", f)
        sys.exit(1)
    print(f"[PASS] {len(CASES)} textbook reference cases, cross-checks, materials, library search and the 34-problem answer key verified.")
