# Dept 1 Engineering Reference Handbook: Systems Engineering, ConOps & NPI Sourcing

## Authoritative Sources (Books, Courses, Standards & Papers)
1. **NASA Systems Engineering Handbook** (`NASA/SP-2016-6105`, Rev. 2, Public Domain) — Pre-Phase A Concept Studies, ConOps, Requirements Formulation, Risk Management.
2. **INCOSE Systems Engineering Handbook** (5th Ed.) — Lifecycle Tailoring, Requirements Verification & Traceability.
3. **Ulrich, Eppinger & Yang**, *Product Design and Development* (7th Ed., McGraw-Hill) — Customer Needs → Quantitative Product Specifications, Concept Scoring, BOM Cost Modeling.
4. **MIT OCW `16.842`** (*Fundamentals of Systems Engineering*, Prof. Olivier de Weck) — Requirements Engineering, Tradespace Exploration, Margin Allocation.
5. **MIT `2.009`** (*Product Engineering Processes*) — Rapid Feasibility Prototyping, Critical Risk Burn-Down.

## Distilled First-Principles Design Rules
- **SMART Requirements Law (NASA SP-2016-6105 §4.2):** Every requirement MUST contain a measurable metric, tolerance, operating condition, and verification method (`Inspection`, `Analysis`, `Demonstration`, or `Test`). Reject words like *"fast"*, *"strong"*, *"lightweight"*, *"innovative"*.
- **Cost & Mass Margin Rule (MIT 16.842):** At Phase 1 (Concept), carry **≥ 20% mass reserve** and **≥ 25% BOM cost contingency** (shipping, customs, connectors, spares, and 1–2 failed iterations).
- **Actuator-First Sizing Heuristic (Legged & Mechatronic Systems):** Actuators typically account for **45–60% of total robot mass** and **50–70% of prototype BOM cost**. Always validate actuator torque-to-weight and unit cost *before* drafting CAD.
- **Single-Source Supply Trap:** Every critical long-lead item (actuators, SBCs, IMUs, batteries) must have either a verified second supplier or a documented Phase-1 backup part in `01_approved_bom.csv`.
- **Radical Feasibility Triggers (Immediate NO-GO / Re-Scope):**
  - Requested battery energy (`Wh`) violates LiPo/Li-ion practical gravimetric density (`~140–220 Wh/kg` pack-level).
  - Requested BOM budget is `< 60%` of known off-the-shelf core actuator + compute market cost.
  - Timeline omits fabrication lead time, bench bring-up, and testing buffers.
