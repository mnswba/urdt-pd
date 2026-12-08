# Dept 4 Engineering Reference Handbook: DFMA, Tolerances & Mechanical Assembly

## Authoritative Sources (Books, Courses, Standards & Papers)
1. **Boothroyd, Dewhurst & Knight**, *Product Design for Manufacture and Assembly (DFMA)* (3rd Ed.) — Part-Count Reduction, Foolproof Assembly (Poka-Yoke), Tool Access.
2. **ASME Y14.5-2018** — *Dimensioning and Tolerancing (GD&T)* — Datums, Concentricity, Position Tolerance, Fit Classes.
3. **Oberg et al.**, *Machinery's Handbook* (31st Ed.) — ISO Shaft/Hole Fit Tables, Fastener Torque Tables, Bearing Preload.
4. **MIT `2.008`** (*Design and Manufacturing II*) & **Wensing et al. (IEEE T-RO 2017)** — *Proprioceptive Actuator Design in the MIT Cheetah* (Low Reflected Inertia & Unsprung Leg Mass).
5. **Markforged / Prusa Composite & FDM DFM Guides** — Fiber Orientation, Heat-Set Inserts, Wall Count vs. Infill Stiffness.

## Distilled First-Principles Design Rules
- **Unsprung Lower-Leg Mass Law (Wensing et al.):** Reflected inertia scales with $N^2$ (gear ratio squared) and link inertia scales with $m L^2$. Keep actuators near the hip/torso and keep lower-leg/shin mass **minimal** (`< 120 g` for sub-30 cm dogs) so legs swing fast without destabilizing the torso.
- **FDM Structural Print Orientation:** Always orient load-bearing brackets and legs so bending tension runs **parallel to XY extruded perimeters**, never pulling apart Z-layer interfaces. Use $\ge 4$ perimeter walls (walls govern bending stiffness far more than infill %).
- **Bearing & Insert Fits:** Design FDM bearing bores with a test-coupon calibrated fit (`+0.05` to `+0.15 mm` depending on printer) and use brass heat-set inserts (never self-tapping screws into repeated-service joints).
- **Threadlocker Chemical Safety Rule:** Use medium-strength anaerobic threadlocker (`Loctite 243`) on **metal-to-metal** dynamic fasteners ONLY. **NEVER** allow liquid threadlocker to contact ABS, polycarbonate, PETG, or Nylon—it causes chemical stress cracking.
- **Cable Pinch & Serviceability Check:** Every joint must sweep its full mechanical limit without stretching, kinking, or pinching wires; critical wear items (feet, leg assemblies) must swap in `< 15 min` with standard metric hex keys.
