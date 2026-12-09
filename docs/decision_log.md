# ARCHITECTURE & ENGINEERING DECISION LOG (`decision_log.md`)

All settled cross-department design decisions and trade-offs are recorded here as immutable Architecture Decision Records (`ADR-xxx`) via the `log_decision` MCP tool so zero engineering context is lost across sessions.

| ADR ID | Date (UTC) | Dept | Decision | Rejected Alternatives | Physical / Cost Reason | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| `ADR-001` | `2026-12-09` | `Dept 2` | Enforce split-brain control (`500 Hz` MCU + `50-100 Hz` Edge AI over COBS+CRC16) and `40 ms` passive-damping watchdog as baseline architecture contract. | Direct non-RT Linux USB-to-CAN torque loop; holding stale `Kp` position on comms timeout. | Non-RT Linux scheduling spikes (`3-12 ms`) destabilize high-gain torque loops; holding stale `Kp` position on host crash causes violent runaway oscillation. | `ACCEPTED` |
