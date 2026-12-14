"""
Reference material properties for first-pass engineering.

Metals use specification minimums where a standard defines them (marked "spec_min"), otherwise
typical handbook values ("typical"). Printed polymers vary widely with printer, settings and
direction, so they carry ranges. Always confirm against the supplier's certificate or datasheet
before final design.
"""
import re
from typing import Any, Dict, List

# Units: E/G in GPa, density kg/m³, strengths MPa, k W/(m·K), CTE 1e-6/K.
MATERIALS: Dict[str, Dict[str, Any]] = {
    "aluminium_6061_t6": {
        "names": ["6061", "6061-t6", "al 6061", "aluminum 6061", "aluminium 6061"],
        "e_gpa": 68.9, "g_gpa": 26.0, "poisson": 0.33, "density_kg_m3": 2700, "yield_mpa": 276, "ultimate_mpa": 310,
        "k_w_mk": 167, "cte_1e6_per_k": 23.6, "basis": "typical (ASM Handbook Vol. 2)",
        "notes": "Good machinability and weldability; weld zone loses about 40% strength.",
    },
    "aluminium_7075_t6": {
        "names": ["7075", "7075-t6", "al 7075", "aluminum 7075", "aluminium 7075"],
        "e_gpa": 71.7, "g_gpa": 26.9, "poisson": 0.33, "density_kg_m3": 2810, "yield_mpa": 503, "ultimate_mpa": 572,
        "k_w_mk": 130, "cte_1e6_per_k": 23.4, "basis": "typical (ASM Handbook Vol. 2)",
        "notes": "High strength, poor weldability, lower corrosion resistance than 6061.",
    },
    "steel_aisi_1018_cd": {
        "names": ["1018", "aisi 1018", "mild steel", "c1018", "low carbon steel"],
        "e_gpa": 205, "g_gpa": 80, "poisson": 0.29, "density_kg_m3": 7870, "yield_mpa": 370, "ultimate_mpa": 440,
        "k_w_mk": 51.9, "cte_1e6_per_k": 11.5, "basis": "typical, cold drawn (Shigley Table A-20)",
        "notes": "Hot-rolled 1018 is weaker: yield about 220 MPa, ultimate about 400 MPa.",
    },
    "steel_aisi_4140_annealed": {
        "names": ["4140", "aisi 4140", "chromoly", "4140 annealed"],
        "e_gpa": 205, "g_gpa": 80, "poisson": 0.29, "density_kg_m3": 7850, "yield_mpa": 417, "ultimate_mpa": 655,
        "k_w_mk": 42.6, "cte_1e6_per_k": 12.3, "basis": "typical, annealed (ASM)",
        "notes": "Quenched and tempered 4140 is much stronger; use the supplier's certificate.",
    },
    "stainless_304": {
        "names": ["304", "ss304", "stainless 304", "a2 stainless", "1.4301"],
        "e_gpa": 193, "g_gpa": 77, "poisson": 0.29, "density_kg_m3": 8000, "yield_mpa": 205, "ultimate_mpa": 515,
        "k_w_mk": 16.2, "cte_1e6_per_k": 17.3, "basis": "spec_min, annealed plate (ASTM A240)",
        "notes": "Work hardens; cold-worked parts are stronger.",
    },
    "stainless_316": {
        "names": ["316", "ss316", "stainless 316", "a4 stainless", "1.4401"],
        "e_gpa": 193, "g_gpa": 77, "poisson": 0.29, "density_kg_m3": 8000, "yield_mpa": 205, "ultimate_mpa": 515,
        "k_w_mk": 16.3, "cte_1e6_per_k": 16.0, "basis": "spec_min, annealed plate (ASTM A240)",
        "notes": "Better chloride corrosion resistance than 304.",
    },
    "titanium_ti6al4v": {
        "names": ["ti-6al-4v", "ti6al4v", "grade 5 titanium", "titanium grade 5", "ti64"],
        "e_gpa": 113.8, "g_gpa": 44, "poisson": 0.34, "density_kg_m3": 4430, "yield_mpa": 880, "ultimate_mpa": 950,
        "k_w_mk": 6.7, "cte_1e6_per_k": 8.6, "basis": "typical, annealed (ASM)",
        "notes": "Expensive to machine; galls against itself.",
    },
    "copper_c11000": {
        "names": ["copper", "c11000", "etp copper", "c110"],
        "e_gpa": 115, "g_gpa": 44, "poisson": 0.31, "density_kg_m3": 8890, "yield_mpa": 69, "ultimate_mpa": 220,
        "k_w_mk": 388, "cte_1e6_per_k": 17.0, "basis": "typical, annealed (ASM)",
        "notes": "Strength rises strongly with cold work (half-hard yield about 250 MPa).",
    },
    "pla_fdm": {
        "names": ["pla", "pla fdm", "printed pla"],
        "e_gpa": [2.3, 3.5], "density_kg_m3": 1240, "ultimate_mpa": [40, 60], "yield_mpa": None,
        "k_w_mk": 0.13, "basis": "range, filament datasheets; XY direction, 100% infill",
        "notes": "Brittle; strength across layers (Z) is often only 30-60% of XY; creeps above about 50 °C.",
    },
    "petg_fdm": {
        "names": ["petg", "petg fdm", "printed petg"],
        "e_gpa": [1.8, 2.2], "density_kg_m3": 1270, "ultimate_mpa": [40, 53], "yield_mpa": None,
        "k_w_mk": 0.2, "basis": "range, filament datasheets; XY direction",
        "notes": "Tougher than PLA, softens around 75 °C.",
    },
    "abs_fdm": {
        "names": ["abs", "abs fdm", "printed abs"],
        "e_gpa": [1.8, 2.4], "density_kg_m3": 1040, "ultimate_mpa": [30, 45], "yield_mpa": None,
        "k_w_mk": 0.17, "basis": "range, filament datasheets; XY direction",
        "notes": "Warps when printed without an enclosure.",
    },
    "nylon_pa12": {
        "names": ["nylon", "pa12", "nylon 12", "sls nylon"],
        "e_gpa": [1.5, 1.8], "density_kg_m3": 1010, "ultimate_mpa": [42, 50], "yield_mpa": None,
        "k_w_mk": 0.25, "basis": "range, SLS/MJF datasheets",
        "notes": "Absorbs moisture, which lowers stiffness.",
    },
}


def _words_in(needle: str, hay: str) -> bool:
    return re.search(r"(?<![a-z0-9])" + re.escape(needle) + r"(?![a-z0-9])", hay) is not None


def _match(query: str) -> List[str]:
    """Whole-word matching, so 'aluminium plate' does not match PLA."""
    q = (query or "").strip().lower()
    if not q:
        return []
    exact = [k for k, m in MATERIALS.items() if q == k or q in m["names"]]
    if exact:
        return exact
    return [k for k, m in MATERIALS.items() if any(_words_in(n, q) or _words_in(q, n) for n in m["names"])]


def get_material(name: str) -> Dict[str, Any]:
    """Look up reference properties for a common engineering material."""
    keys = _match(name)
    if not keys:
        return {
            "ok": False,
            "status": "NOT_FOUND",
            "error": f"No reference entry for '{name}'.",
            "available": sorted(MATERIALS.keys()),
            "advice": "Use the supplier's datasheet, the project library (search_library) or a Tier-1 web source.",
        }
    out = []
    for k in keys:
        m = {kk: vv for kk, vv in MATERIALS[k].items() if kk != "names"}
        out.append({"material": k, **m})
    return {
        "ok": True,
        "status": "PASS",
        "results": out,
        "units": "E/G GPa, density kg/m³, strengths MPa, k W/(m·K), CTE 1e-6/K; lists are [min, max] ranges",
        "caution": "Reference values for first-pass design. Confirm with the material certificate before final design.",
    }


def list_materials() -> Dict[str, Any]:
    """List the materials in the reference table."""
    return {"ok": True, "status": "PASS", "materials": sorted(MATERIALS.keys())}
