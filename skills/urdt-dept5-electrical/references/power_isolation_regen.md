# Dept 5 Reference A: Power Rail Isolation, Regenerative Clamping & Smoke-Free Bring-Up

## Authoritative Citations
1. **Horowitz & Hill**, *The Art of Electronics* (3rd Ed., Ch. 9) — Voltage Regulation, Over-Voltage Protection, Ground Bounce & Decoupling.
2. **Ben Katz (MIT Master's Thesis, 2018)** — *A Low Cost Modular Actuator for Dynamic Robots* (FOC Bus Capacitance & Regenerative Braking Transients).
3. **ISO 10218-1 / IEC 60204-1** — Category 0/1 Emergency Stop Power Removal.

## 1. Regenerative Braking Bus Spike Equation (`calc_battery_runtime`)
During dynamic jump landings or fast axis decelerations, FOC motor drives pump mechanical kinetic energy $E_{\text{regen}}$ back onto the DC bus. If a series diode, blown fuse, or tripped BMS FET disconnects the battery sink, all regen energy charges the local DC bus capacitance $C_{\text{bus}}$:
$$V_{\text{peak}} = \sqrt{V_{\text{full}}^2 + \frac{2 \, E_{\text{regen}}}{C_{\text{bus}}}}$$
- **Design Rule:** Never place a blocking diode between battery and bidirectional FOC drives. Install a **low-ESR bulk electrolytic + ceramic capacitor bank** (`>= 1000–2200 µF, 50V` for `6S` `25.2V` systems) sized so $V_{\text{peak}} < V_{\text{ceiling}}$ (`28.5V` for `30V`-rated drive logic), plus an active brake-resistor shunt for high-inertia loads.

## 2. Galvanic Compute Isolation & Dual-5V Backfeed Prevention
- **Compute Rail Isolation (`check_voltage_safety`):** High-$dI/dt$ motor currents (`30–60A` pulses) create `1–3V` ground bounce across return harnesses. Power sensitive SBCs (`Jetson Orin Nano`, absolute max `20.0V`) through an **isolated wide-input DC-DC converter** (e.g., `MEAN WELL RSD-60G-12`, `9–36V` in -> isolated `12.0V` out).
- **MCU `VUSB–VIN` Cut Law:** When powering `Teensy 4.1` (or `STM32` Nucleo) from an onboard `5.0V` buck regulator while plugging USB into a laptop/Jetson, **physically sever the `VUSB–VIN` trace** (verified `OPEN / OL` on DMM continuity) so external `5V` never backfeeds the host USB controller.

## 3. Mandatory 5-Step Smoke-Free Bring-Up Sequence (Human Multimeter Gate)
1. **Unpowered Continuity (`Battery Disconnected`):** Verify `OL` / high impedance (`> 10 kΩ` charging cap curve, zero `< 50 Ω` dead short) across every rail (`HV+`, `12V`, `5V`, `3.3V` to `GND`).
2. **CAN Termination Check (Unpowered):** Measure `CANH` to `CANL` on each bus: MUST read **`58–62 Ω`** (`2x 120 Ω` end terminators in parallel). `120 Ω` means 1 terminator missing; `40 Ω` means 3 terminators!
3. **Current-Limited Bench PSU Stage:** Power main bus from a benchtop DC supply set to nominal voltage with **`1.0–1.5A` OCP current limit** (NEVER a 50C LiPo on first power-on!).
4. **Rail Tolerance Verification:** Measure `12.0V ± 3%`, `5.0V ± 3%`, `3.3V ± 3%` before seating expensive compute modules.
5. **Hardware E-Stop Cutoff Test:** Verify physical E-Stop cuts actuator HV rail to `< 1.0V` within **`< 10 ms`** while keeping logic/telemetry alive (Category 0/1 safe stop).
