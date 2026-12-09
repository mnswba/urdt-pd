# Dept 8 Reference A: Reproducible `v1.0` Configuration Freeze, 1-Page SOPs & LRU Spares

## Authoritative Citations
1. **ISO 9001:2015 (§8.5.2 & §8.5.6)** — Identification, Traceability & Control of Release Changes.
2. **Boston Dynamics Spot & ANYbotics Field Operations Guides** — Operator Pre-Flight Checklists & Line Replaceable Unit (LRU) Architecture.

## 1. Reproducible `RELEASE_MANIFEST.md` Hash Contract
Six months after `v1.0` ships, an engineer must be able to rebuild an **identical** working machine without guessing which CAD export or ONNX checkpoint was on the bench. Freeze and SHA-256 hash every artifact:
- **Git Commit SHA & Domain Pack Version**
- **Frozen Mechanical Package:** STEP assembly + print STL/3MF hashes + slicer profile + fastener torque table rev.
- **Frozen Electrical Package:** `01_approved_bom.csv` rev + schematic/harness pinout rev + fuse/jumper config.
- **Frozen Firmware & AI Package:** Compiled MCU `.hex`/`.elf` SHA-256, `robot_icd.h`/`.py` CRC version constant, `policy.onnx` SHA-256, and `sysid_params.json`.

## 2. The 1-Page 8-Point Pre-Flight Safety Card (Laminated Bench Rule)
Field operators skip 30-page PDFs. Every `v1.0` release includes a single-page checklist taking **`< 90 seconds`**:
1. **Mechanical Sweep:** Tug-check critical limb/mount fasteners (verify witness paint marks aligned) & inspect structural plastics for hairline white stress marks.
2. **Harness & Strain-Relief:** Verify zero chafed insulation across full joint travel & all connectors latched.
3. **Battery Health:** Verify LiPo cell balance (`delta_V_cell <= 0.03V`, `0%` puffing, secure strap).
4. **E-Stop Mechanical Snap:** Press & twist-reset physical E-Stop before inserting battery key/XT60.
5. **Safe Startup Posture:** Place robot/device in designated zero/homing cradle clear of fingers.
6. **Telemetry Heartbeat:** Confirm `0` CAN/CRC errors, nominal bus voltage, IMU bias converged, temps `< 45°C`.
7. **Live E-Stop / Watchdog Spot-Check:** Trigger software disarm before untethering.
8. **Post-Run Care:** Discharge/storage-charge LiPos to **`3.80–3.85V/cell`** within `12 h`; never store at `4.20V/cell` (`100%` SoC accelerates electrolyte gas swelling!).

## 3. Line Replaceable Unit (LRU) Spare Kit (`MTTR < 15 min`)
Stock pre-built, pre-calibrated drop-in spares for top Pareto wear items: `1–2x` pre-flashed actuators (CAN ID set to spare slot), `1x` set of TPU feet/gaskets, `2x` pre-crimped bus harnesses, spare fuses, and `6803/6704` bearings.
