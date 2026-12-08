# Dept 5 Engineering Reference Handbook: Power Electronics, EMC & CAN Physical Layer

## Authoritative Sources (Books, Courses, Standards & Papers)
1. **Horowitz & Hill**, *The Art of Electronics* (3rd Ed., Cambridge Univ. Press) — Power Regulation, Decoupling, Grounding, Protection Circuits.
2. **Henry W. Ott**, *Electromagnetic Compatibility Engineering* (Wiley) — Star Grounding, Twisted-Pair Differential Routing, Return-Current Paths, EMI Suppression.
3. **ISO 11898-2** & **Texas Instruments `SLLA270`** (*Controller Area Network Physical Layer Requirements*) — `120Ω` Split/End Termination, Stub Length Limits, Differential Impedance.
4. **IPC-2221** (*Generic Standard on Printed Board Design*) & **MIT `6.131`** (*Power Electronics Laboratory*) — Trace/Wire Current Ampacity, Voltage Drop, Switching Regulator Layout.
5. **Ben Katz (MIT Thesis, 2018)** — *A Low Cost Modular Actuator for Dynamic Robots* (Brushless FOC Bus Capacitance & Regenerative Braking Management).

## Distilled First-Principles Design Rules
- **Regenerative Braking Bus Spike Law:** During dynamic landings or rapid decelerations, brushless QDD actuators act as generators pumping current back onto the DC bus. Never place a unidirectional diode or weak BMS cutoff between motors and the battery without a **bulk low-ESR capacitor bank** (e.g., `1000µF 50V`) or TVS/brake-resistor clamp—otherwise bus voltage can spike past MOSFET/regulator limits (`> 30V`).
- **Compute Rail Isolation Law:** High-current motor pulses induce ground bounce and voltage sag. Feed sensitive AI computers (`Jetson Orin Nano`, `20V` max) through an **isolated DC-DC converter** (e.g., `MEAN WELL RSD-60G-12`) rather than sharing a raw noisy actuator rail.
- **Dual-Power Backfeed Prevention:** Whenever an MCU (`Teensy 4.1`) connects simultaneously to an external `5V` buck regulator AND a host USB port, **cut the `VUSB–VIN` solder jumper** so the two `5V` rails never fight each other.
- **CAN Physical Layer Rule (TI `SLLA270` / ISO 11898-2):** Place exactly **two `120Ω` resistors** at the two physical ends of each twisted-pair CAN bus. Unpowered multimeter check across `CANH–CANL` MUST read **`~60 Ω` (`58–62 Ω`)**. Keep stub lengths `< 0.3 m` at `1 Mbps`.
- **Smoke-Free Bring-Up Law:** First power-up ALWAYS uses a **current-limited benchtop DC supply** (set to expected voltage and `1–2A` OCP limit), never an unprotected high-C LiPo battery.
