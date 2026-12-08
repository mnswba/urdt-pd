# Dept 3 Engineering Reference Handbook: CAD, FEA, Thermal & Physics/RL Simulation

## Authoritative Sources (Books, Courses, Standards & Papers)
1. **Lynch & Park**, *Modern Robotics: Mechanics, Planning, and Control* (Cambridge Univ. Press, free official PDF) — Kinematics, Screw Theory, Jacobians ($	au = J^T F$), Rigid-Body Dynamics.
2. **Budynas & Nisbett**, *Shigley's Mechanical Engineering Design* (11th Ed.) — Bending/Torsional Stress, Fatigue, Factor of Safety, Bearing Life, Fastener Preload.
3. **Incropera, DeWitt, Bergman & Lavine**, *Fundamentals of Heat and Mass Transfer* (8th Ed.) — Conduction, Natural/Forced Convection, Lumped Capacitance Thermal Transients.
4. **MIT `6.832`** (*Underactuated Robotics*, Prof. Russ Tedrake) & **Sutton & Barto**, *Reinforcement Learning: An Introduction* (2nd Ed.).
5. **Rudin et al. (ETH RSL, CoRL 2021)** — *Learning to Walk in Minutes Using Massively Parallel Deep Reinforcement Learning* & **NVIDIA Isaac Lab 3.0** official documentation (`PhysX` & `Newton` backends).

## Distilled First-Principles Design Rules
- **Virtual Impedance & Jacobian Law (Lynch & Park Ch. 5):** Map desired Cartesian foot force $F = K_p(x_{des}-x) + K_d(\dot{x}_{des}-\dot{x})$ to joint torques via $	au = J^T(q) F$. Verify manipulability away from singular leg extensions.
- **Impact Structural Sizing (Shigley):** Dynamic legged landings generate **3× to 5× static body-weight** peak ground reaction forces. Size 3D-printed/carbon leg links for **Factor of Safety $\ge 2.0$** under $4	imes$ peak load, accounting for FDM orthotropic layer weakness (Z-axis strength $pprox 40	ext{–}60\%$ of XY strength).
- **Motor Thermal & RMS Torque Sizing (Incropera):** Copper winding Joule heating scales as $P_{loss} = I^2 R_{phase} \propto 	au^2 / K_m^2$. A robot standing in a deep crouch burns continuous heat even at zero velocity. Enforce **RMS torque $\le 80\%$ continuous rating** and steady-state winding temp $< 75^\circ	ext{C}$.
- **Closed-Loop Articulation Rule (Isaac Sim / Lab):** Export open-chain URDFs for closed linkages (e.g., 5-bar/Jansen), close loops in USD with `Exclude From Articulation` on the closing joint, or use the Isaac Lab 3.0 `Newton` backend.
- **Sim-to-Real Domain Randomization (Rudin et al.):** Randomize link mass ($\pm 20\%$), ground friction ($0.4	ext{–}1.2$), actuator latency ($2	ext{–}6	ext{ ms}$), joint friction/damping, and external push impulses before exporting `policy.onnx`.
