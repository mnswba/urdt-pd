# Dept 7 Reference A: NASA V&V, 100% RTM & ISO Tier 1–4 Safety Progression

## Authoritative Citations
1. **NASA Systems Engineering Handbook** (`NASA/SP-2016-6105`, Rev. 2, Ch. 5: Product Verification & Product Validation).
2. **ISO 10218-1 / ISO 13482** — *Safety Requirements for Industrial & Personal Care Robots* (Emergency Stop Categories 0/1, Monitored Standstill, Speed & Force Limiting).

## 1. Verification vs. Validation Law (`NASA SP-2016-6105` §5.1)
- **Product Verification:** *"Did we build the product right?"* — Proves physical build complies with `REQ-xxx` and `SYSTEM_ICD.md` (`mass <= 2.80 kg`, `CANH-CANL = 60.1 Ω`, `E-Stop = 6.4 ms`, `watchdog = 38.2 ms`).
- **Product Validation:** *"Did we build the right product?"* — Proves the integrated system accomplishes the user's real ConOps in the target environment (`20 min` outdoor concrete trot or `60W` `40°C` ambient thermal soak without throttling).

## 2. Mandatory 4-Tier Progressive Risk Gate (Zero Tier Skipping)

| Tier | Name & Physical Setup | Mandatory Pass Criteria Before Advancing |
| :---: | :--- | :--- |
| **Tier 1** | **Zero-Motion & Fault-Injection Safety** *(Bench / Suspended, 1.5A PSU then fused bus)* | 1. Hardware E-Stop cuts HV rail `< 10 ms`.<br>2. Host USB unplug trips passive damping `<= 40 ms`.<br>3. Corrupted CRC packet rejected (`crc_err++`, zero twitch).<br>4. Single-joint `±5°` REP-103 polarity 100% match. |
| **Tier 2** | **Tethered / Restrained Functional** *(Overhead gantry slack belay or chamber bench)* | 1. Smooth stand-up & posture tracking (`RMSE < 0.05 rad`).<br>2. Zero CAN/bus error frames over `5 min` continuous run.<br>3. Logic rail droop `< 3%` under burst load. |
| **Tier 3** | **Untethered Nominal ConOps** *(Padded perimeter, active spotter with E-Stop)* | 1. Meets speed/payload/airflow `REQ-xxx` across `N >= 5` trials.<br>2. Landing/decel regen bus peak `< V_ceiling` (`28.5V`). |
| **Tier 4** | **Disturbance, Endurance & Thermal Soak** *(Target worst-case ambient / shoves)* | 1. `>= 15–30 min` continuous duty thermal soak (`T_max < 75°C`).<br>2. Lateral impulse disturbance recovery (`>= 4/5` trials).<br>3. Clean low-battery graceful sit-down/shutdown. |

## 3. Requirements Traceability Matrix (RTM) Schema
Every row in `qa_test/rtm_verification_matrix.md` MUST tie:
`REQ-ID` -> `Target Threshold` -> `Test Tier & Procedure ID` -> `Evidence CSV / Instrument Log` -> `Measured Value` -> `PASS / FAIL (DR-xxx)`.
