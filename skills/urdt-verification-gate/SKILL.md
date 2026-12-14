---
name: urdt-verification-gate
description: Use when about to state that a design, part, circuit, calculation, test or change is OK, safe, within limits, compliant, done or passing. Do NOT use for brainstorming or early concept talk where nothing is being claimed (route to urdt-intake-grill), or for running the tests themselves (route to urdt-dept7-qc-test).
---

# ✅ VERIFICATION GATE — evidence before claims

## Iron law
**No claim of "passes", "safe", "within limits", "meets REQ-xxx", "fixed" or "done" without fresh evidence produced in this turn.**

## Gate (every time)
1. Identify the check that proves the claim: a verified calculator, a verifier script, `req_validate` / `change_validate`, a test log, a datasheet page, a measurement.
2. Run it now (not "it passed earlier").
3. Read the full result: status, cross_check.agrees, warnings, assumptions.
4. State the claim **with** the evidence (tool name and number), or state the real status if it does not support the claim.

## Claims and the evidence they need
| Claim | Evidence | Not enough |
| :--- | :--- | :--- |
| Strong / stiff enough | Calculator result with FOS and cross_check agreeing | "should be fine", experience |
| Electrically safe | `check_voltage_safety`, wire/trace sizing, datasheet absolute max (cited) | typical values |
| Meets REQ-xxx | The requirement's WHEN/THEN acceptance met by a test or analysis result | design intent |
| Change complete | `change_validate` ready_to_archive = true | tasks "mostly" done |
| Bug fixed | The original symptom no longer occurs in a test | code or part changed |

## Red flags — stop and verify
"should", "probably", "looks OK", "Great, done!" before any check, trusting an earlier turn, partial checks.
