# Dept 3 Reference B: Incropera Thermal Sizing, URDF/USD & Isaac Lab 3.0 RL

## Authoritative Citations
1. **Incropera, DeWitt, Bergman & Lavine**, *Fundamentals of Heat and Mass Transfer* (8th Ed., Ch. 1–3 & 7–9) — Conduction, Finned Heatsink Natural/Forced Convection, Thermal Resistance Networks.
2. **Rudin et al. (ETH RSL, CoRL 2021)** — *Learning to Walk in Minutes Using Massively Parallel Deep Reinforcement Learning*.
3. **NVIDIA Isaac Lab 3.0 & OpenUSD Physics Documentation** — Articulation Trees, Closed-Loop Linkages (`PhysX` & `Newton` Solvers), Domain Randomization.

## 1. Winding Joule Heating & Heatsink Convection (`calc_thermal_i2r`, `calc_convection_heatsink`)
- **Actuator Copper Heating:** Static holding torque burns continuous power even at zero mechanical speed:
  $$P_{\text{copper}} = I^2 R_{\text{phase}}, \qquad T_{\text{steady}} = T_{\text{amb}} + P_{\text{copper}} R_{\text{th}}$$
  Enforce $T_{\text{steady}} < 75^\circ\text{C}$ at $T_{\text{amb}} = 35\text{–}40^\circ\text{C}$ (neodymium magnets and PLA/PETG mounts degrade rapidly above `80°C`).
- **Convective Heatsink Sizing (`calc_convection_heatsink`):**
  $$R_{\text{th,conv}} = \frac{1}{\eta_o \, h \, A_{\text{surface}}}, \qquad A_{\text{req}} = \frac{Q_{\text{tdp}}}{\eta_o \, h \, \left(T_{\text{max}} - T_{\text{amb}} - Q_{\text{tdp}} R_{\text{th,jc}}\right)}$$
  Typical convection coefficients $h$:
  - *Sealed / Still Air Natural Convection:* $h \approx 5\text{–}10\text{ W/(m}^2\cdot\text{K)}$
  - *Moderate Forced Fan Airflow (`2–4 m/s`):* $h \approx 25\text{–}60\text{ W/(m}^2\cdot\text{K)}$
  - *Cold-Plate Liquid Cooling:* $h \approx 500\text{–}3000\text{ W/(m}^2\cdot\text{K)}$

## 2. URDF / OpenUSD & Isaac Lab 3.0 Sim-to-Real Checklist
1. **Inertia Tensor Hygiene:** Export exact principal moments `(Ixx, Iyy, Izz)` and CoM offsets from CAD including rotor + fastener + cable harness mass; satisfy triangle inequality ($I_{xx} + I_{yy} \ge I_{zz}$).
2. **Closed-Loop Linkages (5-Bar / Parallel Knees):** Break kinematic tree into open URDF chains; close loop in OpenUSD with `physics:excludeFromArticulation = True` on the closing constraint, or simulate natively in Isaac Lab 3.0 `Newton`.
3. **Domain Randomization Ranges:** Mass `±20%`, CoM `±12 mm`, ground friction `0.35–1.25`, control latency `2–8 ms`, motor strength `±12%`, random `0.5–1.2 m/s` horizontal velocity shoves.
4. **Loop B Calibration:** After Phase 4 single-leg bench chirp/step tests, replace nominal URDF damping/friction with Dept 6's measured `sysid_params.json` before releasing untethered `policy.onnx`.
