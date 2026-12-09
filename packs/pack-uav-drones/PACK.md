---
name: pack-uav-drones
domain: Multirotors, VTOLs, Fixed-Wing UAVs & Aerial Payload Platforms
mcp_tools: [calc_battery_runtime, calc_ipc2221_ampacity, check_voltage_safety, calc_cantilever_stress, calc_thermal_i2r, rollup_bom_budget]
---

# URDT DOMAIN PACK: UAV & AERIAL SYSTEMS (`pack-uav-drones`)

> **Lazy-Loaded Extension:** Activated automatically when `.urdt/project_state.json` sets `"domain_pack": "pack-uav-drones"` or when engineering multirotors, ducted UAVs, VTOLs, or aerial gimbal payloads.

## 1. Core Domain Physics & Governing Equations

1. **Thrust-to-Weight Ratio (`TWR`) & Momentum-Theory Hover Power (`Leishman, Principles of Helicopter Aerodynamics`):**
   $$\text{TWR}_{\text{max}} = \frac{\sum_{i=1}^{N_{\text{rot}}} T_{\max,i}}{m_{\text{AUW}} \, g}, \qquad P_{\text{ideal,hover}} = \frac{(m_{\text{AUW}} \, g)^{3/2}}{\sqrt{2 \, \rho_{\text{air}} \, A_{\text{disk,total}}}}, \qquad P_{\text{elec,hover}} = \frac{P_{\text{ideal,hover}}}{\text{FM} \cdot \eta_{\text{motor}} \cdot \eta_{\text{ESC}}}$$
   - **Minimum `TWR` Law:** Camera/cargo cruisers require **`TWR >= 2.0 : 1`** at nominal voltage (hover throttle `<= 50%`); agile wind-fighting / indoor obstacle drones require **`TWR >= 2.8–4.0 : 1`**. Anything `< 1.7 : 1` lacks control authority during descent through vortex-ring downwash (**`[NO-GO]`**).
   - **Disk Loading ($DL = W / A_{\text{disk}}$):** Lower disk loading improves hover `g/W` efficiency; small ducted cinewhoops carry high $DL$ and burn `2.0–2.8x` more `W/kg`.

2. **Propeller Tip Mach & Structural Acoustic Ceiling:**
   $$V_{\text{tip}} = \frac{\pi \, D_{\text{prop}} \, \text{RPM}}{60}, \qquad M_{\text{tip}} = \frac{V_{\text{tip}}}{343\text{ m/s}}$$
   - Keep $M_{\text{tip}} \le 0.65$ (`V_tip <= 223 m/s`) at full throttle to prevent compressibility drag divergence, blade flutter, and extreme high-frequency noise.

3. **Active-Braking (`Damped Light`) ESC Bus Spikes & High-Current Sag (`calc_battery_runtime`, `calc_ipc2221_ampacity`):**
   - Rapid differential yaw/pitch braking dumps rotor kinetic energy $\frac{1}{2} I_{\text{prop}} \omega^2$ onto the 4-in-1 ESC rail in `< 15 ms`. Require low-ESR Panasonic `FM/FR` bulk capacitor (`>= 470–1000 µF, 35V/50V`) soldered directly across ESC `BAT+/BAT-` pads + TVS diode.
   - Verify LiPo internal resistance voltage sag under `4x I_max` burst keeps per-cell loaded voltage **`>= 3.30 V/cell`**.

## 2. Mandatory UAV Stage-Gate Checklist
- [ ] **Dept 1:** All-Up Weight (`AUW`) includes battery, props, fasteners, antennas, conformal coat, and payload (`>= 18%` Phase-1 mass reserve); local airspace mass class (`< 250 g` vs `< 2 kg` vs `< 25 kg`) locked in `REQ-001`.
- [ ] **Dept 2:** Independent RC/ELRS/MAVLink **RF Failsafe** hierarchy defined (`1.0 s` link loss -> `Hold/RTL` or controlled `Land`; `Hardware Kill / Arming Switch` verified).
- [ ] **Dept 3 & 4:** Carbon arm first bending mode $f_{n,1}$ separated by `>= 25%` from hover motor `1P` and `N_blade * P` excitation frequencies; flight-controller IMU isolated via elastomeric grommets + slack silicone ribbon wires.
- [ ] **Dept 5:** Isolated BEC feeds companion computer (`Jetson`/`RPi`, `check_voltage_safety`); main battery lead sized via `calc_ipc2221_ampacity` (`<= 2.5%` drop at max climb burst).
- [ ] **Dept 6 & 7:** **PROPELLERS REMOVED** for 100% of bench power-ups, motor spin-direction checks, ESC DShot telemetry verification, and IMU orientation sign checks (`Tier 1`).

## 3. Domain-Specific Hard NO-GO Traps
- **`[NO-GO]`** Testing motor direction, PID gains, or failsafe behavior on a bench **with propellers installed**.
- **`[NO-GO]`** All-Up Weight yielding **`TWR < 1.7 : 1`** at `3.6V/cell` mid-pack voltage.
- **`[NO-GO]`** Rigidly bolting an un-damped flight-controller IMU directly to a resonant single-plate frame without elastomeric isolation or gyro notch filtering.
