# Dept 4 Reference A: Boothroyd DFMA, FDM/CNC Rules & 1D Tolerance Stack-Ups

## Authoritative Citations
1. **Boothroyd, Dewhurst & Knight**, *Product Design for Manufacture and Assembly (DFMA)* (3rd Ed.) — Part Consolidation, Asymmetric Poka-Yoke Keying, Wrench Clearance.
2. **ASME Y14.5-2018** — *Dimensioning and Tolerancing (GD&T)* — Datum Reference Frames & Statistical Tolerancing.
3. **Oberg et al.**, *Machinery's Handbook* (31st Ed.) — ISO 286 Hole/Shaft Fits & Machining Allowances.

## 1. 1D Worst-Case & Statistical RSS Tolerance Stack-Up (`calc_tolerance_stackup`)
For an assembly gap or press-fit interference $G = \sum_{i=1}^{n} s_i d_i$ (where $s_i \in \{+1, -1\}$ and bilateral symmetric tolerance on dimension $i$ is $\pm t_i$):
$$G_{\text{nom}} = \sum_{i=1}^{n} s_i d_{i,\text{nom}}, \qquad T_{\text{WC}} = \sum_{i=1}^{n} t_i, \qquad T_{\text{RSS}} = \sqrt{\sum_{i=1}^{n} t_i^2}$$
- **Prototype Rule (`N < 30` units):** Design critical clearances (rotor airgaps, PCB-to-wall clearance, O-ring compression `15–25%`) using **Worst-Case (`WC`) bounds** $[G_{\text{nom}} - T_{\text{WC}},\, G_{\text{nom}} + T_{\text{WC}}]$, because 3-piece prototype batches do not average out statistically!
- **Production Rule (`N >= 100` CNC/molded units):** Evaluate $3\sigma$ **RSS** bounds alongside process capability $C_{pk} \ge 1.33$.

## 2. FDM Composite & Structural Print Shop Rules
1. **Hygroscopic Drying Law:** Dry `PA12-CF` / `PA6-CF` (`75–80°C` for `8–12 h`) and `PETG` / `TPU` (`60–65°C` for `6 h`) *before* printing; wet nylon loses **30–45%** tensile strength from steam micro-voids.
2. **Fiber & Perimeter Dominance:** Print bending links flat in XY (`>= 4–5` perimeters with `0.4` or `0.6 mm` hardened nozzle, `30–40%` gyroid/cubic infill). Never place tensile load across Z-seams.
3. **Test-Coupon Bore Calibration:** Before printing a 14-hour chassis, print a `15-minute` 3-hole bearing coupon (`+0.05`, `+0.10`, `+0.15 mm` over nominal OD) on the exact machine/filament to lock light thumb-press interference.

## 3. CNC 6061-T6 & Carbon Plate DFMA Rules
- Keep internal pocket vertical corner radii $R_{\text{corner}} \ge \frac{1}{6} D_{\text{depth}}$ (standardize on `R2.0 mm` or `R3.2 mm` so a standard `3–6 mm` endmill avoids chatter).
- Seal cut carbon-fiber plate edges with thin cyanoacrylate (wet-sanded under dust extraction / respirator) so conductive CF dust never shorts PCBs (`Dept 5` hazard).
