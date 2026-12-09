# Dept 6 Reference A: Hard Real-Time Cortex-M Loops, COBS+CRC16 & Watchdog Safety

## Authoritative Citations
1. **Elecia White**, *Making Embedded Systems* (2nd Ed., O'Reilly, Ch. 5–9) — Deterministic Main Loops, Interrupt Hygiene, State Machines & Watchdogs.
2. **Joseph Yiu**, *The Definitive Guide to ARM Cortex-M3 and Cortex-M4/M7 Processors* — NVIC Interrupt Priorities, FPU Lazy Stacking, DMA Ring Buffers.
3. **Cheshire & Baker (IEEE/ACM Trans. Networking, 1999)** — *Consistent Overhead Byte Stuffing (COBS)*.

## 1. Zero-Jitter Real-Time Loop Invariants (`500–1000 Hz`)
Inside the hardware timer tick (`IntervalTimer` / `TIMx` ISR + high-priority RT task):
1. **Zero Heap Allocation:** Forbid `new`, `malloc`, `String`, `std::string`, or resizing containers after `setup()`.
2. **Bounded Worst-Case Execution Time (WCET):** Measure loop duration on a GPIO debug pin or `ARM_DWT_CYCCNT` cycle counter; require **`WCET <= 40%`** of period (e.g., `<= 800 µs` for a `2000 µs / 500 Hz` tick) and peak-to-peak jitter **`< 50 µs`**.
3. **Staggered Multi-Bus CAN TX/RX:** Queue TX frames across `FlexCAN1/2/3` simultaneously via hardware mailboxes rather than polling buses sequentially with blocking waits.

## 2. Binary Stream Framing: COBS + `CRC16-CCITT`
Raw UART / USB-CDC byte streams have no packet boundaries and suffer mid-stream reconnects:
- **Packet Structure:** `[Packed ICD Payload (N bytes)] + [uint16_t crc16_le]` -> **COBS-encoded** (`+1` byte max overhead per `254` bytes, eliminating all internal `0x00` bytes) -> terminated by single **`0x00` frame delimiter**.
- **CRC16-CCITT-FALSE:** Polynomial `0x1021`, Initial value `0xFFFF`. On any CRC mismatch or length error: **drop packet silently**, increment `telemetry.crc_err_count`, and do **NOT** reset the watchdog timer!

## 3. Deterministic 4-State Safety Finite State Machine (FSM)
`DISARMED` -> `PRECHECK_POLARITY` -> `ARMED_ACTIVE` -> `FAULT_PASSIVE_DAMP`:
- **40 ms Comms Watchdog:** If `(now_us - last_valid_cmd_us) > 40000`, transition immediately to `FAULT_PASSIVE_DAMP`:
  $$\tau_{\text{cmd},i} = -K_{d,\text{safe}} \, \dot{q}_i \quad (K_p = 0,\; \tau_{ff} = 0)$$
  Holding the last commanded position (`Kp > 0`) during a host crash causes violent runaway oscillation!
- **Autonomous Firmware Thermal Ladder:**
  - $T < 65^\circ\text{C}$: `100%` torque limit.
  - $65^\circ\text{C} \le T < 75^\circ\text{C}$: Set `WARN_THERMAL` telemetry bit.
  - $75^\circ\text{C} \le T < 85^\circ\text{C}$: Linear torque derate $\tau_{\max}(T) = \tau_{\max,0}\cdot(85 - T)/10$.
  - $T \ge 85^\circ\text{C}$: Latch `FAULT_OVERTEMP` (`tau = 0`).
