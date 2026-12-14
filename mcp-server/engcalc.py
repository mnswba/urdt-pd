"""
URDT-PD verified engineering calculators (pure Python, no dependencies).

Every calculator:
  * takes SI-style inputs whose units are part of the argument name (force_n, length_m, e_gpa, ...),
  * returns the formula, assumptions and the textbook source it implements,
  * and, where a second independent method exists, recomputes the key result numerically and
    reports the difference (`cross_check`). A disagreement above the tolerance marks the result
    as not verified.

The reference cases in evals/test_engcalc.py check each calculator against hand-calculated
textbook answers, so a formula change that breaks a known answer fails the test suite.
"""
import math
from typing import Any, Dict, List, Optional

G_ACCEL = 9.80665

# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------


def _fail(msg: str) -> Dict[str, Any]:
    return {"ok": False, "status": "FAIL", "error": msg}


def _pct_diff(a: float, b: float) -> float:
    if a == 0 and b == 0:
        return 0.0
    return abs(a - b) / max(abs(a), abs(b)) * 100.0


def _cross(method: str, primary: float, check: float, tol_pct: float) -> Dict[str, Any]:
    d = _pct_diff(primary, check)
    return {"method": method, "value": _r(check), "difference_pct": round(d, 4), "tolerance_pct": tol_pct, "agrees": d <= tol_pct}


def _r(x: float, sig: int = 6) -> float:
    if x == 0 or not math.isfinite(x):
        return x
    return float(f"{x:.{sig}g}")


def _fos_status(fos: Optional[float], target: float = 2.0) -> str:
    if fos is None:
        return "INFO"
    return "PASS" if fos >= target else ("WARN" if fos >= 1.3 else "FAIL")


def _cumtrapz(y: List[float], h: float) -> List[float]:
    out = [0.0]
    for i in range(1, len(y)):
        out.append(out[-1] + 0.5 * (y[i - 1] + y[i]) * h)
    return out


def _thomas(a: List[float], b: List[float], c: List[float], d: List[float]) -> List[float]:
    """Solves a tridiagonal system (a: sub, b: main, c: super diagonal)."""
    n = len(b)
    cp = [0.0] * n
    dp = [0.0] * n
    cp[0] = c[0] / b[0]
    dp[0] = d[0] / b[0]
    for i in range(1, n):
        m = b[i] - a[i] * cp[i - 1]
        cp[i] = c[i] / m if i < n - 1 else 0.0
        dp[i] = (d[i] - a[i] * dp[i - 1]) / m
    x = [0.0] * n
    x[-1] = dp[-1]
    for i in range(n - 2, -1, -1):
        x[i] = dp[i] - cp[i] * x[i + 1]
    return x


# ---------------------------------------------------------------------------
# 1. Section properties
# ---------------------------------------------------------------------------


def section_properties(
    shape: str,
    width_mm: float = 0.0,
    height_mm: float = 0.0,
    diameter_mm: float = 0.0,
    inner_diameter_mm: float = 0.0,
    web_thickness_mm: float = 0.0,
    flange_thickness_mm: float = 0.0,
) -> Dict[str, Any]:
    """Area, second moment of area about the horizontal centroidal axis, section modulus and polar moment."""
    s = (shape or "").lower().replace("-", "_").replace(" ", "_")
    if s == "rectangle":
        b, h = width_mm, height_mm
        if b <= 0 or h <= 0:
            return _fail("rectangle needs width_mm and height_mm > 0")
        area = b * h
        i = b * h ** 3 / 12.0
        c = h / 2.0
        j = None
        width_at = lambda y: b  # noqa: E731
        formula = "I = b·h³/12"
    elif s in ("circle", "solid_circle", "tube", "hollow_circle", "pipe"):
        do, di = diameter_mm, inner_diameter_mm if s != "circle" and s != "solid_circle" else 0.0
        if do <= 0 or di < 0 or di >= do:
            return _fail("circle/tube needs diameter_mm > inner_diameter_mm >= 0")
        area = math.pi / 4 * (do ** 2 - di ** 2)
        i = math.pi / 64 * (do ** 4 - di ** 4)
        j = 2 * i
        c = do / 2.0

        def width_at(y: float) -> float:
            ro, ri = do / 2, di / 2
            w = 2 * math.sqrt(max(ro * ro - y * y, 0.0))
            if abs(y) < ri:
                w -= 2 * math.sqrt(ri * ri - y * y)
            return w

        formula = "I = π(D⁴ − d⁴)/64, J = 2I"
    elif s in ("i_beam", "ibeam", "i_section", "h_beam"):
        b, h, tw, tf = width_mm, height_mm, web_thickness_mm, flange_thickness_mm
        if min(b, h, tw, tf) <= 0 or 2 * tf >= h or tw > b:
            return _fail("i_beam needs width_mm (flange), height_mm (total), web_thickness_mm, flange_thickness_mm with 2·tf < h")
        area = 2 * b * tf + (h - 2 * tf) * tw
        i = (b * h ** 3 - (b - tw) * (h - 2 * tf) ** 3) / 12.0
        c = h / 2.0
        j = None

        def width_at(y: float) -> float:
            return b if abs(y) > h / 2 - tf else tw

        formula = "I = [b·h³ − (b − t_w)(h − 2t_f)³]/12"
    else:
        return _fail("shape must be rectangle, circle, tube or i_beam")

    # Cross-check: integrate y² over the cross-section with 20 000 horizontal strips.
    n = 20000
    hh = 2 * c
    dy = hh / n
    i_num = sum(width_at(-c + (k + 0.5) * dy) * (-c + (k + 0.5) * dy) ** 2 * dy for k in range(n))
    out = {
        "ok": True,
        "status": "INFO",
        "shape": s,
        "area_mm2": _r(area),
        "i_mm4": _r(i),
        "i_m4": _r(i * 1e-12),
        "c_mm": _r(c),
        "section_modulus_mm3": _r(i / c),
        "formula": formula,
        "cross_check": _cross("numerical strip integration of y²·dA", i, i_num, 0.1),
        "reference": "Standard section property formulas (Shigley Table A-18; Roark Table A.1)",
    }
    if j is not None:
        out["polar_j_mm4"] = _r(j)
    return out


# ---------------------------------------------------------------------------
# 2. Beams (Euler–Bernoulli)
# ---------------------------------------------------------------------------


def _beam_result(m_max_nm: float, defl_m: float, i_m4: float, c_m: Optional[float], yield_mpa: Optional[float]) -> Dict[str, Any]:
    out: Dict[str, Any] = {"max_bending_moment_nm": _r(m_max_nm), "max_deflection_mm": _r(defl_m * 1000)}
    fos = None
    if c_m:
        sigma = m_max_nm * c_m / i_m4 / 1e6
        out["max_bending_stress_mpa"] = _r(sigma)
        if yield_mpa:
            fos = yield_mpa / sigma if sigma > 0 else 999.0
            out["factor_of_safety_yield"] = _r(fos, 4)
    out["status"] = _fos_status(fos)
    return out


def beam_simply_supported(
    length_m: float,
    e_gpa: float,
    i_m4: float,
    point_load_n: float = 0.0,
    load_position_m: Optional[float] = None,
    udl_n_per_m: float = 0.0,
    c_m: Optional[float] = None,
    yield_mpa: Optional[float] = None,
) -> Dict[str, Any]:
    """Simply supported beam with a point load anywhere and/or a uniform load: moment, stress, deflection."""
    L, E, I = length_m, e_gpa * 1e9, i_m4
    if L <= 0 or E <= 0 or I <= 0:
        return _fail("length_m, e_gpa and i_m4 must be > 0")
    P, w = point_load_n, udl_n_per_m
    a = L / 2 if load_position_m is None else load_position_m
    if not 0 <= a <= L:
        return _fail("load_position_m must be between 0 and length_m")
    b = L - a
    r1 = P * b / L + w * L / 2

    def moment(x: float) -> float:
        return r1 * x - w * x * x / 2 - (P * (x - a) if x > a else 0.0)

    def defl(x: float) -> float:  # closed form, downward positive
        y = w * x * (L ** 3 - 2 * L * x * x + x ** 3) / (24 * E * I)
        if P:
            if x <= a:
                y += P * b * x * (L * L - b * b - x * x) / (6 * L * E * I)
            else:
                y += P * a * (L - x) * (2 * L * x - x * x - a * a) / (6 * L * E * I)
        return y

    n = 4000
    xs = sorted(set([k * L / n for k in range(n + 1)] + [a]))
    m_max = max(abs(moment(x)) for x in xs)
    d_closed = max(defl(x) for x in xs)
    # Cross-check: integrate curvature M/EI twice on a uniform grid, apply y(0) = y(L) = 0.
    h = L / n
    grid = [k * h for k in range(n + 1)]
    kappa = [moment(x) / (E * I) for x in grid]
    theta = _cumtrapz(kappa, h)
    y0 = _cumtrapz(theta, h)
    d_num = max(-(y0[k] - y0[-1] * grid[k] / L) for k in range(n + 1))
    out = {"ok": True, **_beam_result(m_max, d_closed, I, c_m, yield_mpa)}
    out.update(
        {
            "reactions_n": [_r(r1), _r(P + w * L - r1)],
            "formula": "Point load: M = P·a·b/L, δ from Shigley Table A-9-6; UDL: M = wL²/8, δ = 5wL⁴/(384EI); superposition",
            "assumptions": "Linear elastic, small deflection, prismatic beam, self-weight excluded unless included in udl_n_per_m",
            "cross_check": _cross("numerical double integration of M/EI", d_closed, d_num, 0.5),
            "reference": "Euler–Bernoulli beam theory; Shigley Table A-9 (cases 6, 7); Roark Table 8.1",
        }
    )
    return out


def beam_cantilever(
    length_m: float,
    e_gpa: float,
    i_m4: float,
    tip_load_n: float = 0.0,
    udl_n_per_m: float = 0.0,
    c_m: Optional[float] = None,
    yield_mpa: Optional[float] = None,
) -> Dict[str, Any]:
    """Cantilever with a tip load and/or uniform load: root moment, stress, tip deflection."""
    L, E, I = length_m, e_gpa * 1e9, i_m4
    if L <= 0 or E <= 0 or I <= 0:
        return _fail("length_m, e_gpa and i_m4 must be > 0")
    P, w = tip_load_n, udl_n_per_m
    m_root = P * L + w * L * L / 2
    d_tip = P * L ** 3 / (3 * E * I) + w * L ** 4 / (8 * E * I)
    n = 4000
    h = L / n
    kappa = [(P * (L - k * h) + w * (L - k * h) ** 2 / 2) / (E * I) for k in range(n + 1)]
    d_num = _cumtrapz(_cumtrapz(kappa, h), h)[-1]
    out = {"ok": True, **_beam_result(m_root, d_tip, I, c_m, yield_mpa)}
    out.update(
        {
            "formula": "M_root = P·L + wL²/2; δ_tip = PL³/(3EI) + wL⁴/(8EI)",
            "assumptions": "Fixed root, linear elastic, small deflection, prismatic beam",
            "cross_check": _cross("numerical double integration of M/EI", d_tip, d_num, 0.5),
            "reference": "Shigley Table A-9 (cases 1, 3); Roark Table 8.1",
        }
    )
    return out


# ---------------------------------------------------------------------------
# 3. Column buckling
# ---------------------------------------------------------------------------

K_THEORETICAL = {"pinned_pinned": 1.0, "fixed_free": 2.0, "fixed_pinned": 0.699, "fixed_fixed": 0.5}
K_RECOMMENDED = {"pinned_pinned": 1.0, "fixed_free": 2.1, "fixed_pinned": 0.8, "fixed_fixed": 0.65}


def column_buckling(
    length_m: float,
    e_gpa: float,
    i_m4: float,
    area_m2: float,
    end_condition: str = "pinned_pinned",
    yield_mpa: Optional[float] = None,
    axial_load_n: Optional[float] = None,
    use_design_k: bool = True,
) -> Dict[str, Any]:
    """Critical buckling load: Euler for slender columns, J.B. Johnson for intermediate ones."""
    ec = (end_condition or "pinned_pinned").lower()
    if ec not in K_THEORETICAL:
        return _fail("end_condition must be pinned_pinned, fixed_free, fixed_pinned or fixed_fixed")
    if min(length_m, e_gpa, i_m4, area_m2) <= 0:
        return _fail("length_m, e_gpa, i_m4 and area_m2 must be > 0")
    E = e_gpa * 1e9
    K = (K_RECOMMENDED if use_design_k else K_THEORETICAL)[ec]
    le = K * length_m
    r = math.sqrt(i_m4 / area_m2)
    sl = le / r
    p_euler = math.pi ** 2 * E * i_m4 / le ** 2
    method = "Euler"
    p_cr = p_euler
    transition = None
    if yield_mpa:
        sy = yield_mpa * 1e6
        transition = math.sqrt(2 * math.pi ** 2 * E / sy)
        if sl < transition:
            method = "J.B. Johnson (intermediate column)"
            p_cr = area_m2 * (sy - (sy * sl / (2 * math.pi)) ** 2 / E)
    # Cross-check of the Euler load: smallest eigenvalue of the finite-difference column equation
    # y'' + (P/EI)·y = 0 on the effective length, by inverse power iteration.
    n = 400
    h = le / (n + 1)
    a = [-1.0] * n
    b = [2.0] * n
    c = [-1.0] * n
    v = [math.sin(math.pi * (k + 1) / (n + 1)) + 0.1 * ((k * 7919) % 13) / 13 for k in range(n)]
    lam = 0.0
    for _ in range(60):
        u = _thomas(a, b, c, v)
        norm = math.sqrt(sum(x * x for x in u))
        lam = math.sqrt(sum(x * x for x in v)) / norm
        v = [x / norm for x in u]
    p_fd = lam / h ** 2 * E * i_m4
    out: Dict[str, Any] = {
        "ok": True,
        "effective_length_factor_k": K,
        "effective_length_m": _r(le),
        "radius_of_gyration_mm": _r(r * 1000),
        "slenderness_ratio": _r(sl, 5),
        "euler_critical_load_n": _r(p_euler),
        "critical_load_n": _r(p_cr),
        "method": method,
        "formula": "P_cr = π²EI/(K·L)²; Johnson: P_cr = A[S_y − (S_y·KL/r / 2π)²/E] when KL/r < √(2π²E/S_y)",
        "assumptions": "Straight, centrally loaded, elastic column; K uses " + ("recommended design values (AISC)" if use_design_k else "theoretical values"),
        "cross_check": _cross("finite-difference eigenvalue of the column equation (Euler load)", p_euler, p_fd, 0.1),
        "reference": "Shigley §4-11 to 4-13; AISC Table C-A-7.1 for design K",
    }
    if transition is not None:
        out["transition_slenderness"] = _r(transition, 5)
    if axial_load_n:
        fos = p_cr / axial_load_n
        out["factor_of_safety_buckling"] = _r(fos, 4)
        out["status"] = "PASS" if fos >= 3.0 else ("WARN" if fos >= 2.0 else "FAIL")
        out["target_fos"] = 3.0
    else:
        out["status"] = "INFO"
    return out


# ---------------------------------------------------------------------------
# 4. Shaft torsion
# ---------------------------------------------------------------------------


def shaft_torsion(
    torque_nm: float,
    outer_diameter_mm: float,
    inner_diameter_mm: float = 0.0,
    length_m: Optional[float] = None,
    g_gpa: Optional[float] = None,
    yield_shear_mpa: Optional[float] = None,
) -> Dict[str, Any]:
    """Shear stress and twist angle of a solid or hollow round shaft."""
    D, d = outer_diameter_mm, inner_diameter_mm
    if D <= 0 or d < 0 or d >= D:
        return _fail("outer_diameter_mm must be > inner_diameter_mm >= 0")
    J = math.pi * (D ** 4 - d ** 4) / 32  # mm⁴
    tau = abs(torque_nm) * 1000 * (D / 2) / J
    # Cross-check: J = ∫ 2π r³ dr numerically.
    n = 20000
    dr = (D - d) / 2 / n
    j_num = sum(2 * math.pi * (d / 2 + (k + 0.5) * dr) ** 3 * dr for k in range(n))
    out: Dict[str, Any] = {
        "ok": True,
        "polar_moment_j_mm4": _r(J),
        "max_shear_stress_mpa": _r(tau),
        "formula": "τ = T·r/J, J = π(D⁴ − d⁴)/32, θ = T·L/(G·J)",
        "assumptions": "Linear elastic, circular cross-section, no stress concentration (multiply by K_ts at shoulders/keyways)",
        "cross_check": _cross("numerical integration of J = ∫2πr³dr", J, j_num, 0.1),
        "reference": "Shigley §3-12",
    }
    if length_m and g_gpa:
        theta = abs(torque_nm) * length_m / (g_gpa * 1e9 * J * 1e-12)
        out["twist_angle_deg"] = _r(math.degrees(theta))
    fos = None
    if yield_shear_mpa:
        fos = yield_shear_mpa / tau if tau > 0 else 999.0
        out["factor_of_safety_shear_yield"] = _r(fos, 4)
    out["status"] = _fos_status(fos)
    return out


# ---------------------------------------------------------------------------
# 5. Bolted joints
# ---------------------------------------------------------------------------

# ISO 898-1 proof stress (MPa); class 8.8 depends on diameter.
PROOF_STRESS = {"4.6": 225.0, "5.8": 380.0, "8.8_le16": 580.0, "8.8_gt16": 600.0, "10.9": 830.0, "12.9": 970.0}


def bolt_preload(
    nominal_diameter_mm: float,
    pitch_mm: float,
    torque_nm: Optional[float] = None,
    k_factor: float = 0.2,
    property_class: Optional[str] = None,
    proof_strength_mpa: Optional[float] = None,
) -> Dict[str, Any]:
    """Preload from tightening torque (T = K·F·d), thread stress area, and the torque for 75% of proof load."""
    d, p = nominal_diameter_mm, pitch_mm
    if d <= 0 or p <= 0 or p >= d:
        return _fail("nominal_diameter_mm and pitch_mm must be > 0")
    at = math.pi / 4 * (d - 0.9382 * p) ** 2
    sp = proof_strength_mpa
    if sp is None and property_class:
        pc = str(property_class)
        if pc == "8.8":
            pc = "8.8_le16" if d <= 16 else "8.8_gt16"
        sp = PROOF_STRESS.get(pc)
        if sp is None:
            return _fail("property_class must be 4.6, 5.8, 8.8, 10.9 or 12.9")
    out: Dict[str, Any] = {"ok": True, "tensile_stress_area_mm2": _r(at), "k_factor": k_factor}
    fos = None
    if torque_nm is not None:
        f = torque_nm * 1000 / (k_factor * d)
        out["preload_n"] = _r(f)
        out["bolt_stress_mpa"] = _r(f / at)
        if sp:
            out["percent_of_proof"] = _r(f / at / sp * 100, 4)
    if sp:
        f75 = 0.75 * sp * at
        out["proof_strength_mpa"] = sp
        out["preload_75pct_proof_n"] = _r(f75)
        out["torque_for_75pct_proof_nm"] = _r(k_factor * f75 * d / 1000)
    status = "INFO"
    if "percent_of_proof" in out:
        pct = out["percent_of_proof"]
        status = "PASS" if 60 <= pct <= 90 else ("WARN" if pct < 60 else "FAIL")
    out.update(
        {
            "status": status,
            "formula": "T = K·F·d; A_t = π/4·(d − 0.9382p)²; recommended preload 0.75·S_p·A_t (reusable joints)",
            "assumptions": "K ≈ 0.2 dry steel, ≈ 0.15–0.18 lubricated; real preload scatter is about ±25% for torque tightening",
            "cross_check": {"method": "none: the torque–preload relation is empirical", "agrees": None},
            "reference": "Shigley §8-8 (Eq. 8-27, 8-31); ISO 898-1 proof stresses; ISO 724 stress area",
        }
    )
    return out


# ---------------------------------------------------------------------------
# 6. Vibration
# ---------------------------------------------------------------------------


def natural_frequency_cantilever(
    length_m: float,
    e_gpa: float,
    i_m4: float,
    mass_per_length_kg_m: float,
    tip_mass_kg: float = 0.0,
) -> Dict[str, Any]:
    """First natural frequency of a uniform cantilever, optionally with a tip mass."""
    L, E, I, m = length_m, e_gpa * 1e9, i_m4, mass_per_length_kg_m
    if min(L, E, I) <= 0 or m < 0 or tip_mass_kg < 0 or (m == 0 and tip_mass_kg == 0):
        return _fail("length_m, e_gpa, i_m4 > 0 and some mass required")
    k = 3 * E * I / L ** 3
    f_rayleigh = math.sqrt(k / (tip_mass_kg + 0.2357 * m * L)) / (2 * math.pi)
    if tip_mass_kg == 0:
        f = 1.875104069 ** 2 / (2 * math.pi) * math.sqrt(E * I / (m * L ** 4))
        method = "exact first mode of a uniform cantilever (β₁L = 1.8751)"
        cross = _cross("Rayleigh energy method (expected ≈1.5% high)", f, f_rayleigh, 2.0)
    else:
        f = f_rayleigh
        method = "Rayleigh method with 33/140 of the beam mass lumped at the tip (±2%)"
        cross = {"method": "none independent for tip-mass case", "agrees": None}
    return {
        "ok": True,
        "status": "INFO",
        "first_natural_frequency_hz": _r(f),
        "method": method,
        "formula": "f₁ = (1.8751²/2π)·√(EI/(mL⁴)); with tip mass f₁ ≈ (1/2π)·√(3EI/L³ / (M + 0.2357·mL))",
        "cross_check": cross,
        "reference": "Blevins, Formulas for Natural Frequency and Mode Shape, Table 8-1",
    }


# ---------------------------------------------------------------------------
# 7. Pressure vessels
# ---------------------------------------------------------------------------


def pressure_vessel(pressure_mpa: float, inner_diameter_mm: float, wall_mm: float, yield_mpa: Optional[float] = None) -> Dict[str, Any]:
    """Hoop and axial stress of a closed cylinder: thick-wall (Lamé) with the thin-wall value for comparison."""
    p, ri, t = pressure_mpa, inner_diameter_mm / 2, wall_mm
    if p < 0 or ri <= 0 or t <= 0:
        return _fail("pressure_mpa >= 0, inner_diameter_mm > 0, wall_mm > 0")
    ro = ri + t
    hoop = p * (ro ** 2 + ri ** 2) / (ro ** 2 - ri ** 2)
    axial = p * ri ** 2 / (ro ** 2 - ri ** 2)
    thin_hoop = p * (2 * ri) / (2 * t)
    vm = math.sqrt(((hoop - axial) ** 2 + (axial + p) ** 2 + (-p - hoop) ** 2) / 2)
    fos = yield_mpa / vm if yield_mpa else None
    out = {
        "ok": True,
        "status": _fos_status(fos),
        "max_hoop_stress_mpa": _r(hoop),
        "axial_stress_mpa": _r(axial),
        "radial_stress_inner_mpa": _r(-p),
        "von_mises_inner_mpa": _r(vm),
        "thin_wall_hoop_mpa": _r(thin_hoop),
        "formula": "Lamé: σ_θ = p(r_o² + r_i²)/(r_o² − r_i²), σ_a = p·r_i²/(r_o² − r_i²); thin wall σ_θ ≈ pD/(2t)",
        "assumptions": "Closed ends, internal pressure only, elastic, away from heads and nozzles",
        "cross_check": _cross("thin-wall formula (agrees only when t/D < 0.05)", hoop, thin_hoop, 10.0),
        "reference": "Shigley §3-13 (Eq. 3-50, 3-52)",
        "warning": "Pressure equipment must be designed to the applicable code (e.g. ASME VIII, EN 13445) and tested.",
    }
    if fos is not None:
        out["factor_of_safety_yield"] = _r(fos, 4)
    return out


# ---------------------------------------------------------------------------
# 8. Fatigue
# ---------------------------------------------------------------------------


def fatigue_goodman(
    alternating_stress_mpa: float,
    mean_stress_mpa: float,
    ultimate_mpa: float,
    endurance_limit_mpa: Optional[float] = None,
    marin_factor: float = 1.0,
    yield_mpa: Optional[float] = None,
) -> Dict[str, Any]:
    """Infinite-life fatigue safety factor (modified Goodman), with Gerber for comparison."""
    sa, sm, su = alternating_stress_mpa, mean_stress_mpa, ultimate_mpa
    if sa < 0 or su <= 0 or marin_factor <= 0:
        return _fail("alternating_stress_mpa >= 0, ultimate_mpa > 0, marin_factor > 0")
    note = ""
    if endurance_limit_mpa is None:
        se_prime = 0.5 * su if su <= 1400 else 700.0
        note = "Endurance limit estimated as S_e' = 0.5·S_ut (steels); apply Marin factors for surface, size, load, temperature, reliability."
    else:
        se_prime = endurance_limit_mpa
    se = se_prime * marin_factor
    smp = max(sm, 0.0)
    n_goodman = 1 / (sa / se + smp / su) if (sa or smp) else float("inf")
    if smp > 0 and sa > 0:
        n_gerber = 0.5 * (su / smp) ** 2 * (sa / se) * (-1 + math.sqrt(1 + (2 * smp * se / (su * sa)) ** 2))
    else:
        n_gerber = se / sa if sa else float("inf")
    out: Dict[str, Any] = {
        "ok": True,
        "endurance_limit_used_mpa": _r(se),
        "factor_of_safety_goodman": _r(n_goodman, 4),
        "factor_of_safety_gerber": _r(n_gerber, 4),
        "status": _fos_status(n_goodman, 1.5),
        "target_fos": 1.5,
        "formula": "Goodman: 1/n = σ_a/S_e + σ_m/S_ut; Gerber shown for comparison (less conservative)",
        "cross_check": {"method": "Gerber criterion (should be ≥ Goodman)", "value": _r(n_gerber, 4), "agrees": n_gerber >= n_goodman - 1e-9},
        "reference": "Shigley §6-9 to 6-12 (Table 6-7)",
    }
    if note:
        out["note"] = note
    if marin_factor == 1.0:
        out["warning"] = "No Marin factors applied (marin_factor = 1): real parts usually have 0.3–0.8."
    if yield_mpa:
        out["factor_of_safety_first_cycle_yield"] = _r(yield_mpa / (sa + smp), 4)
    return out


# ---------------------------------------------------------------------------
# 9. Gears
# ---------------------------------------------------------------------------

LEWIS_Y = [
    (12, 0.245), (13, 0.261), (14, 0.277), (15, 0.290), (16, 0.296), (17, 0.303), (18, 0.309), (19, 0.314), (20, 0.322),
    (21, 0.328), (22, 0.331), (24, 0.337), (26, 0.346), (28, 0.353), (30, 0.359), (34, 0.371), (38, 0.384), (43, 0.397),
    (50, 0.409), (60, 0.422), (75, 0.435), (100, 0.447), (150, 0.460), (300, 0.472), (400, 0.480),
]


def _lewis_y(n: int) -> float:
    if n <= LEWIS_Y[0][0]:
        return LEWIS_Y[0][1]
    if n >= LEWIS_Y[-1][0]:
        return LEWIS_Y[-1][1]
    for (n1, y1), (n2, y2) in zip(LEWIS_Y, LEWIS_Y[1:]):
        if n1 <= n <= n2:
            return y1 + (y2 - y1) * (n - n1) / (n2 - n1)
    return LEWIS_Y[-1][1]


def gear_lewis_bending(
    tangential_force_n: float,
    module_mm: float,
    face_width_mm: float,
    teeth: int,
    pitch_line_velocity_m_s: float = 0.0,
    allowable_stress_mpa: Optional[float] = None,
) -> Dict[str, Any]:
    """Lewis bending stress of a 20° full-depth spur gear tooth with the Barth velocity factor."""
    if tangential_force_n < 0 or module_mm <= 0 or face_width_mm <= 0 or teeth < 12:
        return _fail("tangential_force_n >= 0, module_mm > 0, face_width_mm > 0, teeth >= 12")
    y = _lewis_y(int(teeth))
    kv = (6.1 + pitch_line_velocity_m_s) / 6.1
    sigma = kv * tangential_force_n / (face_width_mm * module_mm * y)
    fos = allowable_stress_mpa / sigma if allowable_stress_mpa and sigma > 0 else None
    return {
        "ok": True,
        "status": _fos_status(fos),
        "lewis_form_factor_y": _r(y, 4),
        "velocity_factor_kv": _r(kv, 4),
        "bending_stress_mpa": _r(sigma),
        **({"factor_of_safety": _r(fos, 4)} if fos else {}),
        "formula": "σ = K_v·W_t/(F·m·Y), K_v = (6.1 + V)/6.1 (cut profile)",
        "assumptions": "20° pressure angle, full-depth teeth, load at tooth tip; for final design use AGMA 2101 / ISO 6336",
        "cross_check": {"method": "none: Lewis Y from table", "agrees": None},
        "reference": "Shigley §14-1 (Eq. 14-4b, 14-7), Table 14-2",
    }


# ---------------------------------------------------------------------------
# 10. Heat conduction
# ---------------------------------------------------------------------------


def conduction_wall(
    layers: List[Dict[str, float]],
    area_m2: float,
    t_hot_c: float,
    t_cold_c: float,
    h_hot_w_m2k: Optional[float] = None,
    h_cold_w_m2k: Optional[float] = None,
) -> Dict[str, Any]:
    """Steady 1-D heat flow through a layered wall with optional convection on each side."""
    if area_m2 <= 0 or not layers:
        return _fail("area_m2 > 0 and at least one layer {thickness_m, k_w_mk} required")
    rs: List[tuple] = []
    if h_hot_w_m2k:
        rs.append(("convection (hot side)", 1 / (h_hot_w_m2k * area_m2)))
    for i, lay in enumerate(layers):
        t, k = float(lay.get("thickness_m", 0)), float(lay.get("k_w_mk", 0))
        if t <= 0 or k <= 0:
            return _fail(f"layer {i + 1} needs thickness_m > 0 and k_w_mk > 0")
        rs.append((f"layer {i + 1}", t / (k * area_m2)))
    if h_cold_w_m2k:
        rs.append(("convection (cold side)", 1 / (h_cold_w_m2k * area_m2)))
    r_total = sum(r for _, r in rs)
    q = (t_hot_c - t_cold_c) / r_total
    temps = [t_hot_c]
    for _, r in rs:
        temps.append(temps[-1] - q * r)
    return {
        "ok": True,
        "status": "INFO",
        "heat_flow_w": _r(q),
        "total_resistance_k_per_w": _r(r_total),
        "resistances_k_per_w": {name: _r(r) for name, r in rs},
        "interface_temperatures_c": [_r(t, 5) for t in temps],
        "formula": "Q = ΔT / ΣR, R_cond = L/(kA), R_conv = 1/(hA)",
        "assumptions": "Steady state, 1-D, constant conductivity, perfect contact between layers",
        "cross_check": {"method": "energy balance: temperature drops sum to ΔT", "agrees": abs(temps[-1] - t_cold_c) < 1e-6},
        "reference": "Incropera, Fundamentals of Heat and Mass Transfer §3.1",
    }


# ---------------------------------------------------------------------------
# 11. Electrical
# ---------------------------------------------------------------------------

RHO_CU_20C = 1.724e-8  # Ω·m, IEC 60028 annealed copper standard
ALPHA_CU = 0.00393


def awg_area_mm2(awg: int) -> float:
    d = 0.127 * 92 ** ((36 - awg) / 39)
    return math.pi / 4 * d * d


def wire_voltage_drop(
    current_a: float,
    one_way_length_m: float,
    supply_v: float,
    area_mm2: Optional[float] = None,
    awg: Optional[int] = None,
    temperature_c: float = 20.0,
) -> Dict[str, Any]:
    """Voltage drop and power loss of a copper two-wire DC circuit."""
    if area_mm2 is None and awg is None:
        return _fail("give area_mm2 or awg")
    a = area_mm2 if area_mm2 else awg_area_mm2(int(awg))  # type: ignore[arg-type]
    if a <= 0 or one_way_length_m <= 0 or supply_v <= 0:
        return _fail("area, length and supply_v must be > 0")
    rho = RHO_CU_20C * (1 + ALPHA_CU * (temperature_c - 20))
    r = rho * 2 * one_way_length_m / (a * 1e-6)
    v = current_a * r
    pct = v / supply_v * 100
    return {
        "ok": True,
        "status": "PASS" if pct <= 3 else ("WARN" if pct <= 5 else "FAIL"),
        "conductor_area_mm2": _r(a),
        "loop_resistance_ohm": _r(r),
        "voltage_drop_v": _r(v),
        "voltage_drop_pct": _r(pct, 4),
        "power_loss_w": _r(current_a * current_a * r),
        "formula": "R = ρ(T)·2L/A, ρ(T) = ρ₂₀(1 + α(T − 20)); AWG d = 0.127·92^((36−n)/39) mm",
        "assumptions": "DC, copper, both conductors same length and size; check ampacity separately",
        "cross_check": {"method": "none", "agrees": None},
        "reference": "IEC 60028 (ρ = 1.724e-8 Ω·m at 20 °C); ASTM B258 (AWG)",
    }


def rc_filter(resistance_ohm: float, capacitance_f: float) -> Dict[str, Any]:
    """First-order RC low/high-pass cut-off frequency and time constant."""
    if resistance_ohm <= 0 or capacitance_f <= 0:
        return _fail("resistance_ohm and capacitance_f must be > 0")
    tau = resistance_ohm * capacitance_f
    return {
        "ok": True,
        "status": "INFO",
        "time_constant_s": _r(tau),
        "cutoff_frequency_hz": _r(1 / (2 * math.pi * tau)),
        "settling_5tau_s": _r(5 * tau),
        "formula": "τ = RC, f_c = 1/(2πRC)",
        "cross_check": {"method": "none", "agrees": None},
        "reference": "Horowitz & Hill, The Art of Electronics §1.4",
    }


# ---------------------------------------------------------------------------
# 12. Reliability
# ---------------------------------------------------------------------------


def reliability_series(mtbf_hours: List[float], mission_hours: float) -> Dict[str, Any]:
    """Reliability of components in series with constant failure rates (exponential model)."""
    if not mtbf_hours or any(m <= 0 for m in mtbf_hours) or mission_hours < 0:
        return _fail("mtbf_hours must be a list of positive numbers; mission_hours >= 0")
    lam = sum(1 / m for m in mtbf_hours)
    rel = math.exp(-lam * mission_hours)
    prod = 1.0
    for m in mtbf_hours:
        prod *= math.exp(-mission_hours / m)
    return {
        "ok": True,
        "status": "INFO",
        "system_failure_rate_per_h": _r(lam),
        "system_mtbf_h": _r(1 / lam),
        "mission_reliability": _r(rel, 6),
        "formula": "λ_sys = Σ 1/MTBF_i, R(t) = e^(−λ_sys·t)",
        "assumptions": "Constant failure rates (useful-life region), independent failures, series system",
        "cross_check": _cross("product of individual reliabilities", rel, prod, 1e-6),
        "reference": "O'Connor, Practical Reliability Engineering §2",
    }
