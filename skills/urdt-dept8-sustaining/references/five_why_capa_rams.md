# Dept 8 Reference B: Toyota 5-Why Root-Cause CAPA, RAMS & Loop C Sustaining

## Authoritative Citations
1. **Jeffrey K. Liker**, *The Toyota Way* (2nd Ed., McGraw-Hill) — *Genchi Genbutsu* & 5-Why Root Cause Analysis.
2. **ISO 9001:2015 (§10.2)** — Nonconformity and Corrective Action (CAPA).
3. **O'Connor & Kleyner**, *Practical Reliability Engineering* (5th Ed., Wiley) — RAMS (`MTBF`, `MTTR`, Weibull Early-Life vs. Wear-Out Failures).

## 1. Reliability Bathtub Curve in Hardware Prototypes
- **Early Life (`0–5 hours`):** Dominated by assembly defects—uncrimped terminals, missing threadlocker, cold solder joints, uncalibrated offsets. Eliminated by Dept 4/5/7 checklists.
- **Random / Environmental (`5–100 hours`):** Dust ingress, moisture condensation, ESD, gravel impact, thermal cycling.
- **Wear-Out (`> 100 hours`):** Tin-plated connector fretting corrosion under vibration, flexing wire strand fatigue at tight bend radii (`< 6x OD`), TPU tread abrasion, bearing grease dry-out, fan bearing wear.

## 2. Mandatory 5-Why CAPA Protocol (`Loop C -> Dept 1 & Dept 2`)
Never stop at Why #1 (*"CAN wire broke"* or *"MCU rebooted"*):
- **Why 1 (Symptom):** Rear-right calf actuator dropped offline at hour 14 outdoors.
- **Why 2 (Physical Mechanism):** `CAN_L` pin backed out `0.8 mm` and fretted inside a non-latching friction header.
- **Why 3 (Local Stress):** Knee flexing tugged the harness `3 mm` on every stride (`~28,000` cycles).
- **Why 4 (Design Gap):** Knee CAD lacked a dual-sided zip-tie strain-relief saddle + `15%` service slack loop.
- **Why 5 (Process Gap):** Phase 3A assembly SOP checked static continuity at `0°` knee angle instead of continuous continuity across `100` full-range flex cycles.
- **Corrective Action (`CAPA` -> `ECR` for `v1.1`):**
  1. *Design Fix (`Dept 3/4/5`):* Switch friction header to positive-latching `Molex Micro-Lock Plus` / `JST-GH` + add dual strain-relief saddles in knee CAD.
  2. *Process Fix (`Dept 7`):* Add `100-cycle` full-travel flex continuity test to Gate 3 checklists.
