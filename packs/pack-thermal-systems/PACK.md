---
name: pack-thermal-systems
domain: Heatsinks, Cold Plates, Liquid Loops, Heat Exchangers & High-TDP Enclosures
mcp_tools: [calc_convection_heatsink, calc_thermal_i2r, calc_tolerance_stackup, calc_cantilever_stress, check_voltage_safety, rollup_bom_budget]
---

# URDT DOMAIN PACK: THERMAL & COOLING SYSTEMS (`pack-thermal-systems`)

> **Lazy-Loaded Extension:** Activated automatically when `.urdt/project_state.json` sets `"domain_pack": "pack-thermal-systems"` or when designing active/passive heatsinks, liquid cold plates, heat exchangers, or high-power electronics cooling.

## 1. Core Domain Physics & Governing Equations

1. **Series Thermal Resistance Network (`Incropera Ch. 3` & `calc_convection_heatsink`):**
   $$T_{j} = T_{\text{amb}} + Q_{\text{TDP}} \left( R_{jc} + R_{\text{TIM}} + R_{\text{spread}} + \frac{1}{\eta_o \, h \, A_{\text{fin}}} \right), \qquad R_{\text{TIM}} = \frac{t_{\text{BLT}}}{k_{\text{TIM}} \, A_{\text{die}}}$$
   - Thin bond-line thickness (`BLT`) governs TIM drop: a `1.5 mm` low-grade `1.5 W/m·K` silicone pad across a `25 x 25 mm` module adds **`1.60 °C/W`** (`+96°C` at `60W`!), whereas `0.15 mm` phase-change paste (`5 W/m·K`) adds only **`0.048 °C/W`** (`2.9°C` drop).

2. **Sensible Fluid Mass-Flow Balance & Heat Exchanger LMTD (`Incropera Ch. 11`):**
   $$Q = \dot{m} \, c_p \, (T_{\text{out}} - T_{\text{in}}) = U \, A_{\text{hx}} \, \Delta T_{\text{lm}}, \qquad \Delta T_{\text{lm}} = \frac{\Delta T_1 - \Delta T_2}{\ln(\Delta T_1 / \Delta T_2)}$$
   - For water (`c_p = 4184 J/kg·K`), removing `500W` with a `5°C` coolant rise requires $\dot{m} = 0.0239\text{ kg/s} \approx \mathbf{1.43\text{ L/min}}$.

3. **Darcy-Weisbach Microchannel / Cold-Plate Pressure Drop & Pump Operating Point:**
   $$\Delta P = f \, \frac{L}{D_h} \, \frac{\rho v^2}{2} + \sum K_{\text{minor}} \frac{\rho v^2}{2}, \qquad D_h = \frac{4 A_c}{P_{\text{wet}}}$$
   - Always intersect system curve $\Delta P(\dot{V})$ against the pump's rated P-Q curve with **`>= 30%` head margin** (never size a pump at dead-head shutoff pressure or zero-head free-flow rating!).

4. **Additive TPMS / Gyroid Heat Exchanger DFMA Rules (`LPBF / SLM AlSi10Mg & CuCrZr`):**
   - Minimum self-supporting wall thickness **`>= 0.45–0.60 mm`** (pressure-tight barrier walls **`>= 0.80–1.0 mm`**), minimum powder-evacuation channel bore **`>= 1.5–2.0 mm`** (`100%` depowdering access verified by CT/mass check before brazing or connecting to a pump!).

## 2. Mandatory Thermal-Systems Stage-Gate Checklist
- [ ] **Dept 1:** Worst-case ambient temperature (`°C`), altitude air-density derating (`-12%` convective mass flow per `1000 m`), solar load (`W/m^2`), fouling factor, and acoustic ceiling (`dBA`) locked in `REQ-xxx`.
- [ ] **Dept 2 & 5:** Galvanic corrosion matrix audited (**NEVER mix bare Aluminum cold plates and bare Copper radiators** in the same water loop without inhibited glycol + sacrificial/passivated barriers!); fan tachometer stall alarm + over-temp hardware cutoff wired.
- [ ] **Dept 3:** Analytical energy balance (`calc_convection_heatsink` + $\dot{m}c_p\Delta T$) matches any CFD result within `±15%` with documented mesh-independence check (`y+` matched to turbulence model).
- [ ] **Dept 4:** Heatsink mounting spring-screw preload & TIM compression gap verified via `calc_tolerance_stackup`; liquid fittings pressure-tested at **`1.5x` max working pressure (`hydrostatic / air-decay`) for `30 min` off-electronics**.
- [ ] **Dept 7:** Steady-state thermal soak runs until $|dT/dt| < 0.1^\circ\text{C/min}$ over `15 min` with thermocouple/SoC CSV logging.

## 3. Domain-Specific Hard NO-GO Traps
- **`[NO-GO]`** Mixing bare aluminum and bare copper wetted surfaces in an un-inhibited aqueous coolant loop (galvanic pitting & hydrogen gas buildup).
- **`[NO-GO]`** Pressurizing a newly assembled liquid cold plate **directly over live powered PCBs** before passing a dry `1.5x` pressure leak test.
- **`[NO-GO]`** Claiming passive natural convection cools high-TDP hardware without verifying required fin area via `calc_convection_heatsink`.
