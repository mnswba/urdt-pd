---
name: urdt-hw-debugging
description: Use when hardware, electronics or firmware misbehaves - resets, overheating, noise, vibration, weak motion, broken parts, failed tests, field returns - before proposing any fix. Do NOT use for new design questions (route to the owning department) or for writing test plans (route to urdt-dept7-qc-test).
---

# 🔍 HARDWARE DEBUGGING — root cause before fixes

## Iron law
**No fix without a root-cause hypothesis that the evidence supports.** Swapping parts until it works hides the cause and it comes back in the field.

## Phase 1 — Observe (no fixing yet)
- Get the exact symptom: when, how often, conditions (load, temperature, voltage, firmware version), first occurrence, what changed.
- Collect evidence: logs, scope/multimeter readings, photos, thermal readings, the BOM and the build revision. Ask for the measurement you need with `ask_user` options.
## Phase 2 — Compare
- Compare a working unit or the last good revision with the failing one; list every difference (parts, firmware, assembly, environment).
- Check the design numbers with the calculators (current, thermal, stress, bus load) for the actual operating point.
## Phase 3 — Hypothesise and test
- Write 1-3 ranked hypotheses, each with a cheap test that would prove it wrong. Test one at a time; change one variable per test.
## Phase 4 — Fix and prove
- Fix the root cause, then repeat the original failing condition and show it passes (urdt-verification-gate).
- Record the 5-Why chain and the corrective action (Dr. DU CAPA) with `log_decision`; save a lesson with `record_lesson`.

## Stop rule
After **3 failed fixes**, stop patching: question the architecture or the requirement with NASH and ROBIN.
