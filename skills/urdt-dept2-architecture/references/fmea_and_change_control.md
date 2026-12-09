# Dept 2 Reference B: AIAG-VDA DFMEA, Adversarial Audits & ECR->ECO Governance

## Authoritative Citations
1. **AIAG & VDA FMEA Handbook** (1st Ed., 2019) — 7-Step Design FMEA, Severity (`S`), Occurrence (`O`), Detection (`D`), and Action Priority (`AP`: High/Medium/Low).
2. **NASA Systems Engineering Handbook** (`SP-2016-6105`, §6.5 Configuration Management & Interface Control).
3. **ISO 13849-1 / ISO 10218-1** — Safety-Related Parts of Control Systems (Hardware E-Stop Independence).

## 1. Mandatory High-Severity DFMEA Mitigations (`S >= 9`)
Every URDT architecture MUST mitigate these 5 universal hardware-killers before **Gate 2: Design Freeze**:
1. **High-Level Host Freeze / USB Unplug (`S=9`):** Prevented by MCU `40 ms` CRC-timeout watchdog transitioning immediately to pure passive damping (`Kp=0, Kd=Kd_safe, tau_ff=0`).
2. **Over-Voltage / Regen Bus Spike (`S=9`):** Prevented by isolated logic DC-DC converter (`check_voltage_safety`) + bulk low-ESR bus capacitance/TVS clamp (`calc_battery_runtime`).
3. **Joint Sign Flip / Permutation Mismatch (`S=9`):** Detected by mandatory single-joint `±5°` (`0.087 rad`) dry polarity test before multi-joint enable.
4. **Runaway Actuator / Collision (`S=10`):** Mitigated by physical **Hardware E-Stop** cutting actuator HV power independently of MCU/Linux software in `< 10 ms`.
5. **Thermal Runaway (`S=8`):** Mitigated by firmware derating ladder (`65°C` warn -> `75°C` linear torque derate -> `85°C` hard cutoff).

## 2. Adversarial Audit Checklist (Run Before Gate 2)
When acting as Adversarial Auditor on Dept 3–7 outputs, reject any deliverable that has:
- Any pin number, register address, or max voltage lacking a `search_datasheets` citation.
- Total subsystem mass `> 88%` of Phase-1 cap (leaving `< 12%` Gate-2 reserve).
- Any unclosed `VVQ`, `DR`, or `ECR` in `docs/comms_log.md` (`verifiers/check_comms_protocol.py`).

## 3. Change Control Board (CCB) & 3-Iteration Circuit Breaker
- **Zero Side-Channel Law:** Two peer departments (e.g., Dept 4 & Dept 5, or Dept 5 & Dept 6) may **never** privately swap a connector pin, change a CAN ID, alter an enclosure mounting boss, or edit `robot_icd.h` in chat.
- **Legal Mutation Flow:** `ECR` logged in `docs/comms_log.md` -> **Dept 2** runs impact & verifier audit -> **Dept 1** approves cost/mass/REQ impact -> **Dept 2** issues `ECO-xxx` and records `ADR-xxx` via `log_decision`.
- **3-Iteration Circuit Breaker:** Any `DR` still `OPEN` at `Iter >= 3` automatically triggers circuit-breaker escalation to **Dept 2 + Dept 1 + Human Decision**.
