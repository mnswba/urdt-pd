# Dept 7 Reference B: DOE Repeatability & Deterministic Telemetry Grading Metrics

## Authoritative Citations
1. **Douglas C. Montgomery**, *Design and Analysis of Experiments* (10th Ed., Wiley) — Sample Replication, Confidence Intervals, Nuisance Factor Blocking.
2. **Torricelli et al. (EUROBENCH / IEEE RAM)** — *Benchmarking Bipedal and Quadruped Locomotion*.

## 1. Statistical Repeatability Rule (`N >= 5` Trials)
"It worked once on Tuesday" is an anecdote, not a verification pass:
- Dynamic behavioral & fault-injection tests (`E-Stop`, `watchdog`, `push recovery`, `obstacle stop`) require **`N >= 5` consecutive trials** with **`100%` pass on safety tiers (`Tier 1`)** and **`>= 80–90%` (`>= 4/5` or `9/10`)** on stochastic disturbance validation (`Tier 4`), reporting `mean ± std` and worst-case outlier.

## 2. Core Quantitative Telemetry Metrics (Python CSV Grader Formulas)
1. **Joint / Thermal Setpoint Tracking Error (`RMSE`):**
   $$\text{RMSE}_q = \sqrt{\frac{1}{K}\sum_{k=1}^{K} \left(q_{\text{des}}[k] - q_{\text{meas}}[k]\right)^2}$$
2. **Dimensionless Electrical Cost of Transport (`CoT`, Legged/Mobile Systems):**
   $$\text{CoT}_{\text{elec}} = \frac{\bar{P}_{\text{bus,W}}}{m_{\text{total}} \, g \, \bar{v}_{\text{fwd}}}$$
   Healthy QDD quadrupeds achieve $\text{CoT}_{\text{elec}} \in [0.8, 2.5]$ at nominal trot; values $> 4.0$ indicate fighting joint offsets, excessive crouch, or binding bearings (`DR -> Dept 4/6`).
3. **Thermal Asymptote Extrapolation (Short Soak Detection):**
   Fit exponential heating curve $T(t) = T_{\text{amb}} + \Delta T_\infty (1 - e^{-t/\tau_{\text{th}}})$. Even if a 5-minute run stops at `64°C`, if projected $\Delta T_\infty + T_{\text{amb}} \ge 75^\circ\text{C}$, flag **`[WARN / FAIL — THERMAL ASYMPTOTE BREACH]`** (`DR -> Dept 3`).
4. **Communication & Timing Integrity:**
   - Control tick dt99th percentile `< 1.05 x dt_nominal`; `max_dt < 1.5 x dt_nominal`.
   - CAN/bus dropped frame ratio `< 0.01%` (`< 1 in 10,000`).
