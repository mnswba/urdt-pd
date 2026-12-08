# SYSTEM INTERFACE CONTROL DOCUMENT (ICD v1.0 Baseline)
**Project:** Sub-30cm 12-DOF Go2-Class Quadruped Dog Robot  
**Owner:** Dept 2 — System Architecture & Integration Lead  

## 1. Locked Mechanical & Spatial Envelope
- **Standing Dimensions:** `26 × 22 × 20 cm` (`< 30 cm`)
- **Total Mass Cap:** `≤ 3.00 kg` (`1.80 kg` 12× GIM4305-10 + `0.42 kg` 6S LiPo/Power + `0.32 kg` Jetson/D435/Teensy/IMU + `0.46 kg` Carbon/CF-Nylon/TPU)
- **CoM Tolerance:** Within `±10 mm` of geometric torso center in `X` and `Y`
- **Coordinate Frame:** ROS REP-103 (`+X` Forward, `+Y` Left, `+Z` Up), Right-Hand Rule positive joint rotations, Quaternion `[x, y, z, w]`

## 2. Electrical & 3-Bus CAN Pinout Contract
| Bus / Rail | Source | Destination | Key Spec / Safety Rule |
| :--- | :--- | :--- | :--- |
| `24V Main` | `6S 2500mAh LiPo (XT60)` | Hardware E-Stop → `1000µF 50V` Cap Bank | Cuts motor power `< 10 ms`; clamps landing regen `< 28.5V` |
| `12.0V Isolated` | `MEAN WELL RSD-60G-12` | Jetson Orin Nano (`5.5 × 2.5 mm` barrel) | 4 kV isolation blocks motor spikes from `20V`-max Jetson |
| `5.00V Logic` | `XL4005E1 5A Buck` | `Teensy 4.1 VIN` | **`VUSB–VIN` bottom solder pad MUST be cut** |
| `3.3V Sensor` | `Teensy 4.1 3.3V` | `Adafruit BNO085` + `3× CAN Pal` | I2C on `Pin 18 SDA / Pin 19 SCL` (`400 Hz`) |
| `CAN1 (1 Mbps)` | `Teensy Pin 22 CTX1 / 23 CRX1` | `CAN Pal #1` → Motors `ID 1, 2, 3, 4` | `120Ω` ON at CAN Pal #1 & Motor `ID 4` (`~60Ω` total) |
| `CAN2 (1 Mbps)` | `Teensy Pin 1 CTX2 / 0 CRX2` | `CAN Pal #2` → Motors `ID 5, 6, 7, 8` | `120Ω` ON at CAN Pal #2 & Motor `ID 8` (`~60Ω` total) |
| `CAN3 (1 Mbps)` | `Teensy Pin 31 CTX3 / 30 CRX3` | `CAN Pal #3` → Motors `ID 9, 10, 11, 12` | `120Ω` ON at CAN Pal #3 & Motor `ID 12` (`~60Ω` total) |

## 3. Binary USB-CDC Protocol (`Jetson ↔ Teensy`)
- **Framing:** COBS (`0x00` delimiter) + `CRC16-CCITT` (`poly 0x1021, init 0xFFFF`)
- **CommandPacket (`128 B`):** `50–500 Hz` Jetson → Teensy (`robot_icd.h` / `robot_icd.py`)
- **TelemetryPacket (`112 B`):** `500–1000 Hz` Teensy → Jetson
- **Watchdog:** `> 40 ms` invalid/missing CRC → immediate passive damping (`kp = 0`, `kd = 0.35 Nms/rad`, `tau_ff = 0`)
