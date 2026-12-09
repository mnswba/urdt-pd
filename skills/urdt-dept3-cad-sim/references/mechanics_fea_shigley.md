# Dept 3 Reference A: Kinematics, Actuator Sizing & Shigley Structural FEA

## Authoritative Citations
1. **Lynch & Park**, *Modern Robotics: Mechanics, Planning, and Control* (Cambridge Univ. Press, Ch. 5 & 8) — Spatial/Body Jacobians ($\tau = J^T(q) F$) & Manipulator Dynamics.
2. **Budynas & Nisbett**, *Shigley's Mechanical Engineering Design* (11th Ed., Ch. 3–6) — Bending Stress, Section Modulus, Dynamic Load Factors, Fatigue & Factor of Safety.
3. **Wensing et al. (IEEE T-RO 2017)** — *Proprioceptive Actuator Design in the MIT Cheetah* (Gear Ratio, Reflected Inertia $I_{\text{ref}} = I_m N^2$, Impact Transparency).

## 1. Actuator Torque, Power & Reflected Inertia (`calc_motor_sizing`)
For a link/leg carrying payload mass $m$ at effective lever arm $L$ with peak angular acceleration $\alpha$ and dynamic G-multiplier $k_{\text{dyn}}$:
$$\tau_{\text{req}} = m \cdot g \cdot k_{\text{dyn}} \cdot L + \left(I_{\text{link}} + m L^2 + I_m N^2\right)\alpha$$
- **Reflected Rotor Inertia Law:** $I_{\text{ref}} = I_{\text{rotor}} N^2$. High gear ratios ($N > 50$) create huge reflected inertia that spikes impact forces before current control can react. Keep QDD ratios $N \in [6, 12]$ for dynamic impacts.
- **Torque Headroom Rule:** Peak required torque must satisfy $\tau_{\text{peak,motor}} / \tau_{\text{req}} \ge 1.25$ (operating $\le 80\%$ of saturation).

## 2. Shigley Bending Stress & FDM Orthotropic Delamination (`calc_cantilever_stress`)
For a rectangular cross-section of width $b$ and depth $h$ under tip load $F$ at span $L$:
$$M = F \cdot L, \qquad Z = \frac{b h^2}{6}, \qquad \sigma_{\text{max}} = \frac{M}{Z} = \frac{6 F L}{b h^2}$$
- **Stiffness vs. Infill Fallacy:** Section modulus scales with **$h^2$** (and stiffness $I = b h^3 / 12$ scales with **$h^3$**). Increasing outer beam depth by `25%` or adding perimeter walls beats cranking rectilinear core infill from `30%` to `100%` while saving mass.
- **FDM Z-Layer Knockdown (`0.45x`):** Inter-layer bond strength along the print Z-axis is typically **40–50%** of continuous XY filament tensile yield ($\sigma_{y,\text{eff}} \approx 0.45\,\sigma_{y,\text{bulk}}$). Enforce **`FoS >= 2.0`** under `4x` peak landing force.
