# Dept 7 Engineering Reference Handbook: Verification, Validation & Robotics Safety Testing

## Authoritative Sources (Books, Courses, Standards & Papers)
1. **NASA Systems Engineering Handbook** (`SP-2016-6105`, Ch. 5: Product Verification & Product Validation) — V&V Distinction, RTM Closure.
2. **ISO 10218-1 / ISO 13482** — *Safety Requirements for Industrial & Personal Care Robots* — Emergency Stop (`Category 0/1`), Safe Speed/Force Limits, Risk Reduction.
3. **Douglas C. Montgomery**, *Design and Analysis of Experiments* (10th Ed.) — Repeatable Test Matrices, Statistical Confidence, Noise Control.
4. **Torricelli et al. (EUROBENCH / IEEE RAM)** — *Benchmarking Bipedal & Quadruped Locomotion* — Standardized Push-Recovery, Terrain Traversal, and Energy Cost of Transport (CoT) Metrics.

## Distilled First-Principles Design Rules
- **Verification vs. Validation (NASA SP-2016-6105):**
  - *Verification* = "Did we build the system right?" (Meets ICD, `<10 ms` E-Stop, `60 Ω` CAN, `<3.0 kg` mass).
  - *Validation* = "Did we build the right system?" (Actually trots outdoors, recovers from shoves, avoids obstacles per ConOps).
- **Progressive Risk-Tier Testing (Never Skip a Tier):**
  1. *Tier 1 (Zero-Motion Safety):* Continuity, voltage isolation under pulse load, `<10 ms` E-Stop cutoff, `≤40 ms` USB-unplug watchdog, single-joint `±5°` sign verification.
  2. *Tier 2 (Tethered / Gantry):* Suspended air-stepping, tethered stand-up, torso pose tilt response, zero CAN error frames at full rate.
  3. *Tier 3 (Untethered Nominal):* Forward/backward/strafe/yaw trot, lateral shove recovery, controlled hop (`V_bus < 28.5V` regen check).
  4. *Tier 4 (Endurance & Perception):* 15-minute continuous thermal soak (`T_winding < 70°C`), battery low-voltage cutoff, and 3D depth obstacle navigation.
- **Objective Telemetry Evidence Only:** Every test produces a timestamped CSV/rosbag graded by a deterministic Python script (`PASS` / `FAIL`). Any failure spawns a `DR` logged in `/docs/comms_log.md` routed to the owning department (CC: Dept 2).
