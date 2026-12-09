---
name: pack-consumer-iot
domain: Connected Edge Devices, Battery Sensors, Wearables & Smart Appliances
mcp_tools: [calc_convection_heatsink, calc_ipc2221_ampacity, check_voltage_safety, calc_tolerance_stackup, rollup_bom_budget, search_datasheets]
---

# URDT DOMAIN PACK: CONSUMER & INDUSTRIAL IoT (`pack-consumer-iot`)

> **Lazy-Loaded Extension:** Activated automatically when `.urdt/project_state.json` sets `"domain_pack": "pack-consumer-iot"` or when developing connected smart hardware, edge AI appliances, battery IoT nodes, or enclosed electronics.

## 1. Core Domain Physics & Governing Equations

1. **Duty-Cycled Sleep-Current Battery Budget:**
   $$I_{\text{avg}} = \frac{I_{\text{sleep}} \, t_{\text{sleep}} + I_{\text{wake}} \, t_{\text{wake}} + I_{\text{tx}} \, t_{\text{tx}}}{t_{\text{period}}}, \qquad T_{\text{life,hours}} = \frac{C_{\text{mAh}} \cdot \eta_{\text{temp,aging}}}{I_{\text{avg,mA}}}$$
   - A single forgotten pull-up resistor (`3.3V / 10 kΩ = 330 µA`) or un-gated LDO quiescent draw (`Iq = 80 µA`) destroys multi-year coin/Li-SOCl2/LiPo standby life (`target I_sleep <= 5–25 µA`). Always verify regulator `Iq` via `search_datasheets`.

2. **Enclosure Touch-Temperature & IP Sealing (`IEC 62368-1` & `calc_convection_heatsink`):**
   - `IEC 62368-1` prolonged human-touch outer surface temperature limits (`1 min+` contact): **`<= 48°C` uncoated metal**, **`<= 60°C` plastic/silicone** (conservative URDT target **`<= 55°C`**).
   - Gasket / O-ring groove compression (`calc_tolerance_stackup`): target **`18–25%` squeeze** across Worst-Case stack-up bounds (`< 12%` leaks water under `IP65/IP67` spray; `> 32%` cracks plastic lid bosses).

3. **Injection-Molding & Sheet/FDM Enclosure DFMA (`Boothroyd`):**
   - Uniform nominal plastic wall thickness (`2.0–2.5 mm`), draft angle `>= 1.5°` per side (`>= 3.0°` textured), rib thickness `0.5–0.6x` nominal wall (prevents sink marks), screw boss OD `= 2.0–2.4x` screw/insert OD.

4. **RF Antenna Keep-Out & Pre-Compliance EMC (`FCC Part 15` / `CE RED`):**
   - Maintain a **`>= 10–15 mm` copper/metal keep-out zone** around PCB trace/chip Wi-Fi/BLE/LoRa antennas; never enclose an internal antenna inside a continuous conductive carbon-fiber or aluminum Faraday cage without an external IPEX/SMA bulkhead antenna!

## 2. Mandatory Consumer-IoT Stage-Gate Checklist
- [ ] **Dept 1:** BOM cost distinguishes Prototype (`N=5`) vs. Pilot (`N=500`) tiers with `>= 25%` NPI contingency (`rollup_bom_budget`) and explicit certification scope (`FCC/CE/UL/IPxx`).
- [ ] **Dept 2 & 5:** Every external user port (`USB-C`, `DC barrel`, `RS485`, `buttons`) carries **`IEC 61000-4-2` (`±8 kV` contact / `±15 kV` air) TVS ESD diodes** + reverse-polarity P-FET + polyfuse/eFuse (`check_voltage_safety`).
- [ ] **Dept 3 & 4:** Worst-case `1D` PCB + thermal pad + lid boss stack-up verified via `calc_tolerance_stackup`; thermal soak verified via `calc_convection_heatsink`.
- [ ] **Dept 6:** Secure atomic dual-bank (`A/B`) OTA firmware rollback + hardware watchdog (`IWDG`) so a mid-OTA power cut never bricks a sealed unit.
- [ ] **Dept 7 & 8:** `60-minute` elevated-ambient thermal chamber soak + brownout power-cycle torture test (`100` cycles) + factory flashing/serialization jig SOP.

## 3. Domain-Specific Hard NO-GO Traps
- **`[NO-GO]`** Burying a Wi-Fi/BLE/cellular PCB antenna inside a closed aluminum or carbon-fiber housing with no RF window or external antenna feedthrough.
- **`[NO-GO]`** Charging a Li-ion/LiPo cell inside a sealed enclosure with **zero NTC thermistor temperature cutoff (`0°C–45°C` JEITA charge window)**.
- **`[NO-GO]`** Exposed external USB/DC/GPIO connectors lacking ESD TVS clamping or over-voltage/reverse-polarity protection.
