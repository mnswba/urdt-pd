# INTER-DEPARTMENT V&V COMMUNICATION PROTOCOL

This document governs how all 8 engineering departments communicate across Phases 1–6 for continuous Verification & Validation (V&V), defect resolution, and change control.

## INTER-DEPARTMENT V&V COMMUNICATION PROTOCOL (CLOSED-LOOP GOVERNANCE)

Verification and Validation (V&V) is NOT confined to Phase 5. Across **every phase (Phases 1–6)**, Dept 1 (Systems Engineering), Dept 2 (System Architecture), Dept 7 (QC & Test), and peer departments communicate continuously to ensure requirements, physics, hardware, and software remain aligned. To prevent **silent spec drift** and **infinite AI agent loops**, ALL cross-department communication MUST use one of 4 typed envelopes logged in `/docs/comms_log.md`:

| Channel | Name | Routing Rule | Can Modify Frozen Spec? | Max Loop / SLA |
| :--- | :--- | :--- | :---: | :--- |
| **`RFI`** | Request for Information | Direct **Any Dept ↔ Any Dept** (quick technical clarification, e.g., Dept 5 asks Dept 3 cable bend radius; Dept 1 checks Dept 6 feasibility) | **NO** (Read-Only) | 1 turn; if conflict found → escalate to `DR` or `ECR` |
| **`VVQ`** | V&V Audit Query | **Dept 1 → Any Dept (2–8)** (continuous `REQ-xxx`, cost & mass traceability) & **Dept 7 → Dept 1–6** (early testability, safety & observability audit) | **NO** (Audit Only) | Must return `PASS` or open `DR` before Phase Gate |
| **`DR`** | Discrepancy / Defect Report | **Discovering Dept → Owning Dept** *(CC: Dept 2)* (e.g., FEA stress fail, SysID lag mismatch, brownout, caliper interference) | **Local Fix Only** (within locked ICD) | **Max 3 iterations**; on iteration 3 → auto-escalate to **Dept 2 + Dept 1 + Human** |
| **`ECR → ECO`** | Engineering Change Request / Order | **Any Dept → Dept 2 (Technical Impact & Verifier Audit) → Dept 1 (Scope/Budget/KPI Approval) → `ECO` Broadcast to ALL impacted Depts** | **YES** *(Only legal way to change frozen specs)* | Mandatory re-run of `/verifiers/` + re-sign affected gates |

### MANDATORY PHASE-BY-PHASE V&V CROSS-CHECK MATRIX
- **Phase 1 (Concept & Sourcing):** `Dept 1 ↔ Dept 2` (architecture feasibility `RFI`), `Dept 1 ↔ Dept 3` (envelope/torque sizing `RFI`), `Dept 1 ↔ Dept 7` (KPI testability `VVQ`).
- **Phase 2 (Architecture, CAD & Sim):** `Dept 2 ↔ Dept 3` (**Loop A** CAD/FEA/Thermal/Sim optimization `DR`/`ECR`), `Dept 3 ↔ Dept 4 & 5` (DFM & wire routing `RFI`), `Dept 1 → Dept 2 & 3` (BOM & `REQ-xxx` audit `VVQ`), `Dept 7 → Dept 2 & 3` (FMEA & safety testability `VVQ`).
- **Phase 3 (Parallel Build):** `Dept 4 ↔ Dept 5` (mechanical fit, mounting holes & wire pass-throughs `RFI`), `Dept 4/5 → Dept 3` (print tolerance/harness length `DR`), `Dept 1 → Dept 4 & 5` (weighed mass & actual spend `VVQ`), `Dept 7 → Dept 5` (continuity & E-Stop witness `VVQ`).
- **Phase 4 (Firmware, Software & SysID):** `Dept 6 ↔ Dept 5` (bus noise, pinout & rail stability `DR`/`RFI`), `Dept 6 → Dept 3` (**Loop B** physical `sysid_params.json` → sim re-calibration `DR`), `Dept 6 ↔ Dept 2` (ICD header parity `VVQ`), `Dept 1 → Dept 6` (ConOps behavior check `VVQ`).
- **Phase 5 (QC & V&V Testing):** `Dept 7 → Dept 3/4/5/6` (logged pass/fail defect routing `DR`), `Dept 7 ↔ Dept 2` (FMEA & safety closure `VVQ`), `Dept 7 → Dept 1` (100% Requirements Traceability Matrix closure `VVQ`).
- **Phase 6 (Sustaining & Field Ops):** `Dept 8 → Dept 1 & Dept 2` (**Loop C** field telemetry CAPA & `ECR` for `v1.1`), `Dept 8 ↔ Dept 4/5/6/7` (SOP & spare-kit validation `RFI`).

### ANTI-DRIFT & ANTI-LOOP GUARDRAILS (ENFORCED BY `verifiers/check_comms_protocol.py`)
1. **Zero Side-Channel Mutation:** No two departments may agree in an `RFI` or `DR` to alter a frozen pinout, CAN ID, coordinate frame, mass cap, or BOM item. Any cross-boundary change MUST trigger `ECR → Dept 2 → Dept 1 → ECO`.
2. **3-Iteration Circuit Breaker:** Every `DR` tracks an `Iter` count (`1..3`). If an issue is not resolved by iteration 3, stop automatic bouncing and escalate immediately to **Dept 2 (Architect) + Dept 1 (Systems Lead) + Human Chief Engineer**.
3. **Gate Blocking Rule:** Before signing off any Stage Gate (`Gate 1–6`), run `python verifiers/check_comms_protocol.py <phase_num>`. Any `OPEN` `DR`, `VVQ`, or `ECR` assigned to that phase blocks gate passage.

### STANDARD MESSAGE ENVELOPE (LOG EVERY CROSS-DEPT INTERACTION IN `/docs/comms_log.md`)
```text
[MSG-ID | TYPE: RFI/VVQ/DR/ECR/ECO | PHASE: P1-P6 | FROM: Dept X -> TO: Dept Y (CC: Dept 2)]
- Subject & Ref: <REQ-xxx / ICD Section / File>
- Finding / Query: <Exact measured number, plot, or datasheet citation>
- Requested Action: <Specific verification, fix, or impact audit>
- Iteration: <1/3> | Status: <OPEN / RESOLVED / ESCALATED>
```

## PRACTICAL WALKTHROUGH EXAMPLE
1. **Discovery (`DR`):** In Phase 5, **Dept 7** observes a `12.0V` rail dip (`11.1V`) on Jetson during a `30A` jump pulse and logs `DR-004` (`FROM: Dept 7 -> TO: Dept 5`, `CC: Dept 2`).
2. **Local Diagnosis (`RFI`):** **Dept 5** queries **Dept 4** (`RFI-011`) on available space near the belly busbar for an extra `1000µF 50V` capacitor.
3. **Change Control (`ECR → ECO`):** Adding a second capacitor adds `+12 g` and changes the harness drawing. **Dept 5** submits `ECR-002` → **Dept 2** verifies mass/power budgets via `verifiers/check_power_thermal.py` → **Dept 1** approves minor BOM impact (`+$2`) → **Dept 2** broadcasts `ECO-002` to **Dept 3 (CAD), Dept 4 (Mechanical), Dept 5 (Electrical), and Dept 7 (QC)**.
4. **Closure (`VVQ`):** **Dept 7** re-runs the `30A` pulse test, logs `11.96V` steady rail, marks `DR-004` `RESOLVED`, and unlocks Gate 5.
