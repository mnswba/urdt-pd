---
name: pack-legged-robotics
domain: Legged Quadrupeds, Bipeds & Dynamic Parallel-Linkage Robots
mcp_tools: [calc_motor_sizing, calc_cantilever_stress, calc_thermal_i2r, calc_battery_runtime, check_can_bandwidth, check_voltage_safety]
---

# URDT DOMAIN PACK: LEGGED ROBOTICS (`pack-legged-robotics`)

> **Lazy-Loaded Extension:** Activated automatically when `.urdt/project_state.json` sets `"domain_pack": "pack-legged-robotics"` or when designing quadrupeds, bipeds, or dynamic jumping mechanisms.

## 1. Core Domain Physics & Governing Equations

1. **Quasi-Direct Drive (QDD) Reflected Inertia & Impact Transparency (`Wensing et al., IEEE T-RO 2017`):**
   $$I_{\text{ref}} = I_{\text{rotor}} \cdot N^2, \qquad F_{\text{impact,gear}} \propto I_{\text{ref}} \cdot \frac{\Delta \dot{q}}{\Delta t_{\text{impact}}}$$
   - Keep gear ratio $N \in [6, 12]$ (`GIM4305-10`, `AK60-6`, `A1/Go2` class) for dynamic jumping, push recovery, and current-sensed virtual compliance without foot force sensors.
   - High-ratio hobby/serial servos ($N \in [150, 350]$, e.g., `STS3215`, `MG996R`) have $200\times\text{–}1000\times$ higher reflected inertia: suitable for flat-ground quasi-static walking ONLY; **strictly zero jumping**.

2. **Operational-Space Foot Force & Jacobian Mapping (`Lynch & Park Ch. 5`):**
   $$\tau_{\text{joint}} = J^T(q) \left[ K_{p,\text{cart}}(p_{\text{des}} - p) + K_{d,\text{cart}}(\dot{p}_{\text{des}} - \dot{p}) + F_{\text{ff,GRF}} \right]$$
   - Peak single-leg landing ground reaction force reaches **$F_{\text{peak}} \approx 3.0\text{–}5.0 \times m_{\text{total}} g / N_{\text{contact}}$**. Always size femur/tibia links at **`4x` static G-load with `FoS >= 2.0`** via `calc_cantilever_stress`.

3. **Crouch Thermal Trap (`calc_thermal_i2r`):**
   - Standing still at deep knee bend ($\theta_{\text{knee}} \approx 70^\circ\text{–}90^\circ$) dissipates continuous $P = I^2 R_{\text{phase}}$ with zero convective airflow across stator housings. Verify steady-state winding temp `< 75°C` at `35°C` ambient.

4. **Isaac Lab 3.0 (`PhysX` & `Newton`) + Bench SysID (`Loop B`):**
   - Closed 5-bar / parallel-rod knees: export open-tree URDF and close kinematic loop in OpenUSD with `Exclude From Articulation`, or run native closed-loop dynamics in **Isaac Lab 3.0 `Newton`**.
   - Mandatory **Loop B** bench characterization (`sysid_params.json`): measure transport latency (`ms`), Coulomb stiction $\tau_c$, and viscous damping $b$ on a 1-leg rail rig before untethered `policy.onnx` deployment.

## 2. Mandatory Legged-Robotics Stage-Gate Checklist
- [ ] **Dept 1:** Mass budget reserves `45–60%` for actuators and `>= 15–20%` unallocated structure margin; 1-leg rail rig milestone precedes 4-leg assembly.
- [ ] **Dept 2:** Explicit `REP-103` joint sign + `ISAAC_TO_MCU[12]` permutation verified by `check_joint_mapping.py`; CAN load `<= 50%` (`check_can_bandwidth`).
- [ ] **Dept 4:** Distal shin + foot unsprung mass `< 10%` of single-leg mass; bending fibers oriented flat in XY; off-axis hip/knee shafts supported by external cross/ball bearings.
- [ ] **Dept 5:** Bulk low-ESR bus capacitance (`>= 1000–2000 µF 50V`) clamps landing regen spikes `< 28.5V` (`calc_battery_runtime`); isolated DC-DC feeds AI SBC (`check_voltage_safety`).
- [ ] **Dept 6 & 7:** Overhead slack gantry belay mandatory through Tier 1 (`±5°` polarity + `40 ms` passive-damping watchdog) and Tier 2 tethered stand/trot.

## 3. Domain-Specific Hard NO-GO Traps
- **`[NO-GO]`** 1-DOF planar linkage (`Jansen` / `Klann`) pitched for variable stair-climbing, omni-directional strafing, or vertical jumping.
- **`[NO-GO]`** Putting all 12 motors on a single `1 Mbps` CAN 2.0B bus at `500–1000 Hz` (`>128%–256%` bus saturation!).
- **`[NO-GO]`** Untethered floor stand-up before single-joint `±5°` REP-103 sign verification passes on all 12 axes.
