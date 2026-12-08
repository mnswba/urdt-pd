# Dept 8 Engineering Reference Handbook: Release Management, SOPs & Field CAPA

## Authoritative Sources (Books, Courses, Standards & Papers)
1. **ISO 9001:2015 (§8.5 & §10.2)** — *Configuration Control, Nonconformity & Corrective Action (CAPA)*.
2. **Jeffrey K. Liker**, *The Toyota Way* — *5-Why Root Cause Analysis*, Standard Work (SOPs), Kaizen Continuous Improvement.
3. **O'Connor & Kleyner**, *Practical Reliability Engineering* (5th Ed., Wiley) — RAMS, MTBF/MTTR, Wear-Out Mechanisms, Spare-Parts Sizing.
4. **Boston Dynamics Spot & ANYbotics Field Operations Whitepapers** — Pre-Flight Inspection Cards, Fleet Telemetry Monitoring, Modular Field-Swappable Line Replaceable Units (LRUs).

## Distilled First-Principles Design Rules
- **Reproducible Release Freeze (`v1.0-release`):** A release is incomplete unless an engineer can rebuild an identical working unit 6 months later from frozen hashes: Git commit SHA, CAD STEP/STL files, BOM rev, harness pinout, compiled MCU `.hex`, edge AI `.onnx`/container digest, and `sysid_params.json`.
- **1-Page Pre-Flight Rule:** Field operators ignore 40-page manuals. Compress safety-critical startup into a single 8-point Pre-Flight Card (cell balance voltage, E-Stop mechanical snap, visual fastener/cable check, IMU static zero, software E-Stop test, LiPo `3.85V/cell` post-run storage).
- **Line Replaceable Unit (LRU) Spares:** Stock pre-configured spares for the highest-impact wear items (e.g., 2× pre-flashed actuators, 1 full set of shock feet, pre-crimped bus jumpers, spare bearings) to keep Mean Time To Repair (MTTR) under 15 minutes.
- **5-Why CAPA → ECR Loop (Loop C):** Never close a field failure by saying *"operator error"* or *"bolt came loose."* Ask *Why?* five times until you hit a design, process, or SOP root cause, then file a formal `ECR` back to **Dept 1 & Dept 2** for `v1.1`.
