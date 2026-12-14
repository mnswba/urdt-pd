---
name: urdt-change-control
description: Use when requirements are being written or changed, when a frozen design must change after Gate 2 (ECR to ECO), or when the user asks what the product must do. Do NOT use for exploring ideas before any requirement exists (route to urdt-intake-grill) or for ticket messages between departments (route to urdt-orchestrator).
---

# 📋 REQUIREMENTS & CHANGE CONTROL (NASH with ROBIN)

## Baseline (source of truth): `requirements/<area>.md`
- Add with `req_add`: one SHALL per requirement, a measurable limit, a verification method (Test, Analysis, Inspection, Demonstration), an owner, and at least one WHEN/THEN acceptance scenario.
- Check with `req_validate` (use strict=true before Gate 2). Fix every issue; vague words are rejected.
- List with `req_list`; MANDY's traceability matrix maps each REQ to its test.

## Changes: `changes/<name>/`
1. `change_new` (the ECR): why, what changes, affected REQs. Fill `requirements_delta.md` with full ADDED / MODIFIED blocks and REMOVED ids with a Reason; fill `design.md` and `tasks.md`.
2. Work the tasks; tick each `- [x]` only with evidence (urdt-verification-gate).
3. `change_validate` until it passes and ready_to_archive is true; get a design review for significant changes.
4. `change_archive` (the ECO) merges the delta into the baseline; log it with `log_decision`.

## Rules
- After Gate 2, never edit `requirements/` directly: every change goes through a change package.
- Keep changes small and focused; one change folder per reason for change.
