# Dept 6 Reference B: Single-Joint Polarity Sweep, Bench SysID (Loop B) & ROS 2 / ONNX

## Authoritative Citations
1. **Tan et al. (Google Brain, RSS 2018)** — *Sim-to-Real: Learning Agile Locomotion For Quadruped Robots* (Actuator Latency & Dynamics Identification).
2. **Hwangbo et al. (ETH RSL, Science Robotics 2019)** — *Learning Agile and Dynamic Motor Skills for Legged Robots* (Bench Actuator Characterization).
3. **ROS 2 Real-Time Working Group Guidelines** — Lock-Free Ring Buffers, `SensorDataQoS`, ONNX Runtime CPU/TensorRT Execution Providers.

## 1. Mandatory Single-Joint `±5°` REP-103 Polarity & Index Sweep
Before enabling multi-joint stand-up or RL policy inference on newly wired hardware:
1. Suspend robot safely on gantry / stand with limbs completely clear of table and body.
2. Command **one joint at a time** (`idx = 0..N-1`) with low gain (`Kp = 3.0 N·m/rad, Kd = 0.2 N·m·s/rad, tau_cap = 1.0 N·m`) along a slow sine wave $q_{\text{des}}(t) = q_0 + 0.0873\sin(2\pi \cdot 0.5 t)$ (`±5.0°`).
3. Verify two hard invariants per joint:
   - Physical joint moved matches `SYSTEM_ICD.md` joint name (`FL_hip`, `FL_thigh`, `FL_calf`...).
   - Positive `+0.0873 rad` command produces positive **ROS REP-103 Right-Hand-Rule** motion and positive encoder `dq/dt > 0`. Any inverted sign is fixed in the hardware driver sign table via `ECR -> Dept 2`, NEVER hacked inside the neural network wrapper!

## 2. Loop B Physical Bench System Identification (`sysid_params.json`)
Run a 1-axis/1-leg bench script applying:
1. **Torque Step & Ramp-Down:** Measures end-to-end command-to-motion transport delay $\tau_{\text{delay}}$ (`ms`) and torque constant $K_t$ (`N·m/A`).
2. **Multi-Speed Constant-Velocity Sweep (`0.2–6.0 rad/s`):** Fits Coulomb stiction $\tau_c$ (`N·m`) and viscous damping $b$ (`N·m·s/rad`) via least squares: $\tau_{\text{meas}} = \tau_c \operatorname{sgn}(\dot{q}) + b \dot{q}$.
3. Export `/tests_telemetry/sysid_params.json` and file a **Loop B `DR`** to **Dept 3** (CC: **Dept 2**) whenever measured delay differs from sim by `> 1.5 ms` or friction differs by `> 25%`.

## 3. Edge AI / ONNX Policy Deployment Hygiene
- Pre-allocate input/output `float32` tensors and warm up ONNX Runtime (`10` dummy passes) *before* arming actuators so JIT/CUDA kernel compilation never stalls the first `50 Hz` control tick (`> 40 ms` stall trips MCU watchdog!).
- Clip all policy actions `a_t` to `[-a_max, +a_max]` and assert `isfinite()` on every observation/action element (`NaN` -> immediate disarm).
