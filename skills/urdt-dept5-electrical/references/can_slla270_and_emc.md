# Dept 5 Reference B: IPC-2221 Wire/Trace Ampacity, TI SLLA270 CAN & Ott EMC Rules

## Authoritative Citations
1. **IPC-2221B** — *Generic Standard on Printed Board Design* (§6.2 Conductive Material Requirements & External/Internal Trace Ampacity).
2. **Texas Instruments `SLLA270`** & **ISO 11898-2** — *Controller Area Network Physical Layer Requirements*.
3. **Henry W. Ott**, *Electromagnetic Compatibility Engineering* (Wiley, Ch. 3, 6 & 11) — Grounding, Cabling & Differential Signaling.

## 1. IPC-2221B PCB Trace Width & Wire Voltage Drop (`calc_ipc2221_ampacity`)
- **IPC-2221B External/Internal Copper Area Formula:**
  $$I = k \cdot \Delta T^{0.44} \cdot A_{\text{mils}^2}^{0.725} \quad \Longrightarrow \quad A_{\text{mils}^2} = \left(\frac{I}{k \cdot \Delta T^{0.44}}\right)^{1/0.725}$$
  where $k = 0.048$ for external layers and $k = 0.024$ for internal layers, and trace thickness $t_{\text{mils}} = 1.378 \times \text{oz/ft}^2$.
- **Round-Trip Harness Voltage Drop ($\rho_{\text{Cu,20°C}} = 1.724 \times 10^{-8}\,\Omega\cdot\text{m}$):**
  $$R_{\text{loop}}(T) = \frac{2 \, L_{\text{one-way}} \, \rho_{\text{Cu}}}{A_{\text{wire}}} \left[1 + 0.00393(T - 20)\right], \qquad \Delta V = I \cdot R_{\text{loop}}$$
  Keep logic rail drop **`<= 3%`** and peak actuator burst drop **`<= 5%`**. Use flexible `200°C` silicone multi-strand wire (`14–16 AWG` main trunk, `18 AWG` limb power, `24–26 AWG` twisted-pair CAN).

## 2. CAN Physical Layer & EMC Harness Routing (`TI SLLA270` + `Ott`)
1. **Twisted-Pair Geometry:** Twist `CANH` and `CANL` tightly (`30–40 twists/meter`, $Z_0 \approx 120\,\Omega$) and always include a dedicated **`CAN_GND` signal return** wire alongside every differential pair (CAN transceivers tolerate limited common-mode offset `-2V to +7V`; floating grounds cause dominant latch-up!).
2. **Stub Length Ceiling (`1 Mbps`):** Keep T-branch stubs **`< 0.30 m`** (`< 0.15 m` preferred); daisy-chain limb actuators cleanly and terminate `120 Ω` only at the MCU origin and the distal foot/ankle actuator.
3. **Power/Signal Separation (Ott Ch. 6):** Never bundle unshielded `I2C`/`SPI` IMU wires parallel to PWM motor phase leads—cross high-current wires at `90°` or switch off-board sensors to differential CAN/RS485.
