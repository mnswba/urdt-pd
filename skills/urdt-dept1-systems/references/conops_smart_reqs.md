# Dept 1 Reference A: ConOps, XY-Problem Detection & SMART Requirements

## Authoritative Citations
1. **NASA Systems Engineering Handbook** (`NASA/SP-2016-6105`, Rev. 2, §4.1–§4.2, Public Domain) — Pre-Phase A Concept of Operations (ConOps) and Bidirectional Requirements Formulation.
2. **INCOSE Systems Engineering Handbook** (5th Ed., Ch. 4) — Stakeholder Needs & System Requirements Definition.
3. **Ulrich, Eppinger & Yang**, *Product Design and Development* (7th Ed., Ch. 4 & 6) — Translating Customer Statements into Target Engineering Metrics.

## 1. XY-Problem Engineering Heuristic
Before writing `REQ-001`, separate **Mission Goal `X`** from **User-Proposed Implementation `Y`**:
- **Symptom of XY Trap:** User locks actuator topology, linkage, microcontroller, or sensor in sentence one before stating payload, speed, terrain, ambient temperature, or budget.
- **Correction Equation:** Map mission physics first:
  $$P_{\text{mech,peak}} = F_{\text{payload}} \cdot v_{\text{peak}} + m \cdot a_{\text{peak}} \cdot v_{\text{peak}}$$
  If proposed component **Y** delivers $< 1.25 \times P_{\text{mech,peak}}$ or violates DOF observability/controllability, reject **Y** politely and offer 2–3 architectures that satisfy **X**.

## 2. NASA SMART Requirements Law (`SP-2016-6105` §4.2)
Every requirement `REQ-xxx` MUST be atomic ("shall") and specify four fields:
1. **Quantitative Metric & Nominal Target** (SI units: `kg`, `mm`, `N·m`, `W`, `ms`, `°C`).
2. **Explicit Tolerance / Bound** (`<= 2.80 kg`, `35°C ambient`, `>= 20.0 min at 80% DoD`).
3. **Operating Condition / Load Case** (e.g., *"during continuous 0.6 m/s trot on concrete at 35°C ambient"*).
4. **Verification Method (`I / A / D / T`):**
   - `I` (*Inspection*): Caliper, scale, BOM or datasheet check.
   - `A` (*Analysis*): Deterministic solver (`calc_cantilever_stress`, `calc_convection_heatsink`, FEA).
   - `D` (*Demonstration*): Qualitative state transition witnessed by Dept 7.
   - `T` (*Test*): Instrumented CSV/oscilloscope measurement against threshold.

### Banned Adjectives in `01_conops_and_requirements.md`
Reject: *"innovative"*, *"fast"*, *"lightweight"*, *"robust"*, *"smooth"*, *"affordable"*, *"high-speed"*, *"industrial-grade"* unless immediately followed by an exact SI threshold.
