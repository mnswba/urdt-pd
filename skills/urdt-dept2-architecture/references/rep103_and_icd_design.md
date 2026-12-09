# Dept 2 Reference A: REP-103 Frames, Split-Brain Timing & Binary ICD Parity

## Authoritative Citations
1. **ISO/IEC/IEEE 42010:2022** — *Systems and Software Engineering — Architecture Description*.
2. **ROS `REP-103` & `REP-105`** — *Standard Units of Measure and Coordinate Conventions* (`+X` Forward, `+Y` Left, `+Z` Up; Right-Hand Rule; SI Units: `m`, `rad`, `s`, `kg`, `N·m`).
3. **Katz, Di Carlo & Kim (ICRA 2019)** — *Mini Cheetah: A Platform for Pushing the Limits of Dynamic Quadruped Control* (Split-Brain Real-Time MCU + High-Level Compute, Multi-Bus CAN Topology).
4. **MIT OCW `16.842`** — *Interface Control Documents (ICDs) and Design Structure Matrices (DSM)*.

## 1. The Seam Law & Coordinate Sign Contract
80% of physical bring-up accidents stem from coordinate mismatches between CAD/URDF, simulation (Isaac Lab), and MCU firmware:
- **Body Frame (`base_link`):** `+X` Forward, `+Y` Left, `+Z` Up.
- **Joint Rotation Polarity:** Strict Right-Hand Rule around each joint's unit axis defined in `SYSTEM_ICD.md`.
- **Joint Permutation Table:** Simulation engines often sort joints depth-first or alphabetically; firmware indexes by physical CAN bus & motor ID. Lock an explicit bidirectional `SIM_TO_HW[N]` and `HW_TO_SIM[N]` array in `robot_icd.h` and `robot_icd.py`.
- **Quaternion Ordering:** Explicitly specify `[w, x, y, z]` vs `[x, y, z, w]` at every serialization boundary.

## 2. Real-Time Split-Brain Timing Budget
Non-RT Linux kernels exhibit `2–15 ms` scheduling spikes under GPU/camera load. Never close `500–1000 Hz` torque/current loops across non-RT USB:
- **Tier-0 Hard Real-Time Spine (Bare-Metal/RTOS MCU, `500–1000 Hz`, jitter `< 50 µs`):** Joint PD + feedforward torque $\tau = K_p(q_{des}-q) + K_d(\dot{q}_{des}-\dot{q}) + \tau_{ff}$, CAN polling, E-Stop sense, `40 ms` passive-damping watchdog.
- **Tier-1 High-Level Brain (Edge AI SBC, `50–200 Hz`):** RL ONNX policy / MPC, VIO/depth perception, COBS+CRC16 command streaming.

## 3. CAN 2.0B Worst-Case Utilization Equation
With 11-bit standard ID, 8-byte payload, inter-frame space (IFS), and worst-case bit-stuffing:
$$N_{\text{bits,frame}} \approx 111\text{ to }130\text{ bits} \quad \Rightarrow \quad U_{\text{bus}} = \frac{M_{\text{per\_bus}} \cdot (N_{\text{tx}} + N_{\text{rx}}) \cdot f_{\text{poll}}}{R_{\text{baud}}}$$
- **Hard Architecture Ceiling:** $U_{\text{bus}} \le 50\%$ (`PASS`), $50\% < U_{\text{bus}} \le 75\%$ (`WARN`), $> 75\%$ (`FAIL / NO-GO`). Verify with MCP tool `check_can_bandwidth`.

## 4. Single-Source Binary ICD Struct Parity
- C/C++ headers MUST use `#pragma pack(push, 1)` + `static_assert(sizeof(CmdPacket) == EXPECTED_BYTES)`.
- Python modules MUST use little-endian explicit `struct.Struct('<...')` with identical field count, scaling constants, and `CRC16-CCITT` (`poly=0x1021, init=0xFFFF`).
