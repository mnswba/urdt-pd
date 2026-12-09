# Reference Component Datasheet Summaries (`sub30cm_quadruped_reference_datasheets.md`)

Verified electrical, mechanical, and bus parameters distilled for the flagship `examples/quadruped-sub30cm/` project. For any custom board or motor not listed here, drop the exact vendor PDF or `.md`/`.csv` pinout sheet into `/datasheets/`.

## 1. PJRC Teensy 4.1 (`IMXRT1062` Cortex-M7 @ 600 MHz)
- **Supply Input (`VIN`):** `3.6V to 5.5V` nominal (`5.0V` regulated buck recommended). **Absolute Max Logic GPIO Voltage:** `3.3V` (`NOT 5V tolerant!`).
- **Dual-Power Isolation Pad (`VUSB–VIN`):** Bottom-side PCB trace between `VUSB` and `VIN` pads MUST be severed with an X-Acto blade (verified `OL` on DMM) whenever an external `5.0V` rail feeds `VIN` while USB connects to a host computer.
- **Hardware FlexCAN Pinout (`Teensy 4.1 Card Rev D`):**
  - `CAN1`: `CTX1 = Pin 22`, `CRX1 = Pin 23`
  - `CAN2`: `CTX2 = Pin 1`, `CRX2 = Pin 0`
  - `CAN3` (CAN-FD capable): `CTX3 = Pin 31`, `CRX3 = Pin 30`

## 2. NXP `TJA1051T/3` / Adafruit CAN Pal High-Speed CAN Transceiver
- **Logic Interface (`VIO` on `/3` variant):** Direct `3.3V` logic-level compatibility (`TXD`, `RXD`, `S` silent-mode pin; pull `S = GND` for normal high-speed TX/RX mode).
- **Bus Termination (`ISO 11898-2` / `TI SLLA270`):** `120 Ω` differential resistor across `CANH` and `CANL` at the two extreme physical ends of each bus (`60 Ω ± 2 Ω` unpowered DMM reading).

## 3. NVIDIA Jetson Orin Nano Developer Kit Carrier (`P3766` / `P3767`)
- **DC Barrel Jack Input (`J12`):** `9.0V to 19.0V` operating nominal; **`20.0V` absolute maximum** before input protection clamp damage. **NEVER connect a `6S` LiPo (`22.2V` nominal / `25.2V` full / `28V` regen) directly!**
- **Power Envelope:** `7W` / `15W` / `25W` (`MAXN` super mode up to `25W–40W` carrier total depending on USB peripherals like RealSense D435 at `5V @ 0.7A`).

## 4.MEAN WELL `RSD-60G-12` Isolated DC-DC Converter
- **Input Voltage Range:** `9.0V to 36.0V` continuous (`24V` nominal `6S` LiPo compatible).
- **Output:** `12.0V` @ `5.0A` (`60W` continuous), **`4000 VDC` I/O galvanic isolation**, `90.5%` efficiency.

## 5. SteadyWin `GIM4305-10` QDD Brushless Planetary Actuator (MIT CAN Mode)
- **Supply Voltage:** `16V to 28V` DC (`6S` `22.2V` nominal; keep DC bus transient `< 28.5V` with `>= 1000–2000 µF 50V` low-ESR bulk capacitance).
- **Gear Ratio & Torque:** `10:1` planetary QDD, `~3.0 N·m` nominal / `~5.5–6.0 N·m` peak burst torque, `~215 g` mass, phase resistance $R_{\text{phase}} \approx 0.42\,\Omega$.
- **MIT CAN 2.0B Command Packing (`8 bytes`, `1 Mbps`):** `16-bit` position (`[-12.5, +12.5] rad`), `12-bit` velocity (`[-45, +45] rad/s`), `12-bit` `Kp` (`[0, 500]`), `12-bit` `Kd` (`[0, 5]`), `12-bit` feedforward torque (`[-18, +18] N·m`).
