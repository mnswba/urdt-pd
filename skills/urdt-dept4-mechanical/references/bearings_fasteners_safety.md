# Dept 4 Reference B: Bearings, Heat-Set Inserts, Fastener Torque & Chemical Safety

## Authoritative Citations
1. **Oberg et al.**, *Machinery's Handbook* (31st Ed.) — Metric Class 8.8 / 10.9 / A2-70 Fastener Preload & Tightening Torques.
2. **Henkel Loctite Threadlocking Technical Guide** — Substrate Compatibility & Thermoplastic Stress-Cracking Warnings.
3. **Wensing et al. (IEEE T-RO 2017)** — Low Unsprung Leg Mass & Crossed-Roller / Dual Angular-Contact Joint Support.

## 1. Chemical Incompatibility Law (`Loctite` vs. Plastics — HARD NO-GO)
- **Metal-to-Metal Dynamic Threads:** Apply 1 small drop of medium-strength anaerobic threadlocker (**`Loctite 243`**) on clean M2.5/M3/M4 steel-into-aluminum or steel-into-brass-insert threads; cure `24 h` (or `2 h` functional).
- **Thermoplastic Chemical Attack (`[NO-GO]`):** Liquid methacrylate esters in anaerobic threadlockers (`Loctite 222/242/243/263/271`) **chemically craze and shatter Polycarbonate (PC), ABS, PETG, Acrylic (PMMA), and thin Nylon** under fastener hoop stress!
  - *Safe Alternatives Near Plastic:* Use **Nyloc locknuts (DIN 985)**, **Nord-Lock wedge washers**, **Vibra-Tite VC-3** (acrylic polymer pre-dried *off* the plastic for `20 min` before assembly), or captive metal backing plates.

## 2. Brass Heat-Set Insert & Metric Torque Table

| Thread | Insert Hole (`FDM`) | Min Boss OD | Dry Torque (`Into Brass Insert / 6061`) | Steel-to-Steel (`Class 8.8`) |
| :---: | :---: | :---: | :---: | :---: |
| **M2.5** | `3.5–3.6 mm` | `6.5 mm` | `0.35–0.45 N·m` | `0.60 N·m` |
| **M3** | `4.0–4.2 mm` | `8.0 mm` | `0.70–0.90 N·m` | `1.30 N·m` |
| **M4** | `5.6–5.8 mm` | `10.5 mm` | `1.50–1.80 N·m` | `3.00 N·m` |

## 3. Dual-Bearing Cantilever Support & Wire Strain-Relief
- Never hang an off-axis leg link off a single thin motor shaft in pure cantilever bending—capture the far side with a thin-section ball bearing (`6704ZZ` / `6803-2RS`) so radial impact loads bypass internal motor bearings.
- Sweep every joint across `100%` hard-stop range with dummy wires installed: require **`>= 15%` slack loop** anchored with dual strain-relief zip-tie saddles on *both* sides of every moving axis.
