# Dept 1 Reference B: NPI Cost/Mass Margins, BOM Hygiene & Feasibility NO-GOs

## Authoritative Citations
1. **MIT OCW `16.842`** (*Fundamentals of Systems Engineering*, Prof. Olivier de Weck) — Technical Resource Margins & Tradespace Pareto Fronts.
2. **MIT `2.009`** (*Product Engineering Processes*) — Hardware Risk Burn-Down & Prototype Cost Multipliers.
3. **NASA Cost Estimating Handbook** (4th Ed.) & **Tesla / Dyson First-Principles Teardown Heuristics**.

## 1. Phase-Gated Margin Allocation Law (MIT `16.842`)
Hardware always grows heavier and more expensive during detailed CAD and bring-up. Enforce minimum unallocated reserves:

| Lifecycle Gate | Min Mass Reserve | Min Power Reserve | Min BOM Cost Contingency |
| :--- | :---: | :---: | :---: |
| **Gate 1 (Concept / BOM Lock)** | **>= 20%** | **>= 25%** | **>= 25%** (spares, shipping, tariffs, 1–2 blown parts) |
| **Gate 2 (Design Freeze)** | **>= 12%** | **>= 15%** | **>= 15%** |
| **Gate 3 (Assembled Hardware)** | **>= 5%** | **>= 10%** | Within total approved cap |

## 2. Actuator- & Thermal-First Cost/Mass Ratios
- **Dynamic Legged / Multi-Axis Robots:** Actuators consume **45–60% of total mass** and **50–70% of BOM cost**. If $12 \times C_{\text{actuator}} > 0.70 \times B_{\text{cap}}$, the full 12-DOF build is **NO-GO** at that budget—propose a **1-leg/1-axis bench module** first.
- **Active Edge Compute / IoT Systems:** Compute SBC + thermal solution + isolated power stage typically consume **55–75% of mass and enclosure volume**.

## 3. Mandatory `01_approved_bom.csv` Schema (`rollup_bom_budget` MCP Tool)
Every line item MUST include:
- `Subsystem`, `Part Name`, `Exact Model #` (zero generic strings like `"DC-DC buck"` or `"servo"`), `Qty`, `Unit Cost`, `Primary Supplier`, `Backup Model / Supplier`, and `Lead Time (Days)`.
- Single-source long-lead parts (`> 14 days`) without a verified backup trigger a `WARN`/`FAIL` in `rollup_bom_budget`.

## 4. Hard First-Principles NO-GO Triggers
1. **Battery Energy Density Violation:** Practical LiPo / 18650 / 21700 packs deliver **`140–210 Wh/kg`** at the pack level (including BMS, wires, case) and **`80%` safe Depth-of-Discharge (DoD)**. Any request requiring `> 220 Wh/kg` usable energy is an immediate **NO-GO**.
2. **Below-Market Hardware Fantasy:** Total budget `< 60%` of street price for mandatory off-the-shelf core components (verified after accounting for `owned_assets` in `.urdt/project_state.json`).
3. **Zero-Buffer Schedule:** Any hardware schedule assuming zero shipping delay, zero 3D-print tolerance iteration, and zero firmware SysID debugging.
