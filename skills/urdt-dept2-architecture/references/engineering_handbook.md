# Dept 2 Engineering Reference Handbook: System Architecture, ICDs & FMEA

## Authoritative Sources (Books, Courses, Standards & Papers)
1. **ISO/IEC/IEEE 42010** — *Systems and Software Engineering — Architecture Description*.
2. **AIAG & VDA FMEA Handbook** (1st Ed.) — Structured Design FMEA (DFMEA), Action Priority (AP), Detection & Prevention Controls.
3. **ROS `REP-103` & `REP-105`** — *Standard Units of Measure and Coordinate Conventions* (`+X` Forward, `+Y` Left, `+Z` Up; SI units; Right-Hand Rule).
4. **Katz, Di Carlo & Kim (ICRA 2019)** — *Mini Cheetah: A Platform for Pushing the Limits of Dynamic Quadruped Control* (System Architecture, Split-Brain Real-Time + High-Level Compute, CAN Topology).
5. **MIT OCW `16.842`** — *Interface Control Documents (ICDs), Design Structure Matrices (DSM), and System Budgets*.

## Distilled First-Principles Design Rules
- **The Seam Law:** 80% of integration failures occur at subsystem boundaries (coordinate signs, unit mismatches, quaternion ordering `[x,y,z,w]` vs `[w,x,y,z]`, struct byte alignment, ground loops). Lock every seam in a single versioned ICD.
- **Real-Time Split-Brain Principle:** Never run hard real-time (`500–1000 Hz`) actuator torque loops directly on a non-RT Linux desktop/SBC OS. Isolate deterministic motor control + hardware safety on a bare-metal/RTOS MCU (`Teensy 4.1` / `STM32H7`), fed by a high-level edge AI brain (`Jetson Orin`) over CRC-protected binary framing.
- **Bus Bandwidth Rule:** Keep CAN 2.0B bus utilization **< 50%** under worst-case bit-stuffing (`~125–130 bits` per 8-byte frame) to guarantee bounded arbitration latency and zero dropped feedback frames.
- **Fail-Safe Watchdog Rule:** Any loss of valid CRC-checked high-level commands for `> 30–50 ms` MUST transition actuators deterministically to passive damping (`kp = 0`, `kd = safe_damp`, `tau_ff = 0`) — never hold stale high-stiffness position targets.
- **Single-Source Code Parity:** Binary packet structs (`icd.h` and `icd.py`) must use explicit packed layout (`#pragma pack(1)` / `struct.Struct('<...')`) and pass automated round-trip CRC + permutation verification before every merge.
