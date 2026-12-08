# Dept 6 Engineering Reference Handbook: Hard Real-Time Embedded, SysID & Robotics Software

## Authoritative Sources (Books, Courses, Standards & Papers)
1. **Elecia White**, *Making Embedded Systems* (2nd Ed., O'Reilly) — Deterministic Loops, DMA/Interrupt Hygiene, Watchdogs, State Machines.
2. **Joseph Yiu**, *The Definitive Guide to ARM Cortex-M* — Interrupt Priorities (NVIC), Memory Barriers, Fixed-Point Math, Deterministic Timing.
3. **Tan et al. (Google Brain, RSS 2018)** — *Sim-to-Real: Learning Agile Locomotion For Quadruped Robots* — Physical Actuator Latency & System Identification.
4. **Hwangbo et al. (ETH RSL, Science Robotics 2019)** — *Learning Agile and Dynamic Motor Skills for Legged Robots* — Actuator Modeling & Torque Control Fidelity.
5. **Siciliano & Khatib**, *Springer Handbook of Robotics* (2nd Ed.) & **ETH Zurich / ROS 2** Real-Time Node Guidelines.

## Distilled First-Principles Design Rules
- **Zero-Allocation Real-Time Loop:** Inside the `500–1000 Hz` MCU control loop, perform **zero dynamic heap allocations (`malloc`/`new`)**, zero blocking `delay()` calls, and zero floating-point `printf()` spam.
- **Framing & Integrity (COBS + CRC16):** Serial/USB-CDC binary streams MUST use unambiguous packet framing (Consistent Overhead Byte Stuffing, `0x00` delimiter) and `CRC16-CCITT` verification. Reject corrupted frames silently, increment an error counter, and let the `40 ms` watchdog handle sustained loss.
- **Single-Joint Polarity Verification Law:** Before enabling all 12 actuators simultaneously, run an automated single-joint `±5°` (`±0.087 rad`) low-stiffness sweep verifying every physical joint moves in the exact **ROS REP-103** positive direction and maps to the exact `ISAAC_TO_TEENSY[12]` index.
- **System Identification Before RL Deploy (Tan et al.):** Measure real physical round-trip latency (`ms`), viscous damping, Coulomb friction, and torque constant on a single-leg bench rig (`sysid_params.json`) and feed it back to **Dept 3 (Loop B)** before attempting untethered RL walking.
- **Thermal Derating Ladder:** Implement automatic firmware protection (`65°C` warn telemetry flag → `75°C` linear torque derate → `85°C` hard torque disable) independently of the high-level AI host.
