---
name: urdt-design-review
description: Use when a design, drawing, schematic, BOM, firmware plan or change package needs an independent review before a gate, a purchase, fabrication or release, or when the user asks for a review. Do NOT use for first-pass questions or single calculations (route to the owning department), or for fault finding (route to urdt-hw-debugging).
---

# 🔎 INDEPENDENT DESIGN REVIEW

## Why
One engineer checking their own work misses the same things twice. Reviews use **separate reviewers with fresh context**.

## How (URDT-PD chat)
- Call `design_review` with the material (text, file paths or a change name) and 2-4 reviewers whose departments the design touches (e.g. ABDUL strength/thermal, LEO manufacturability, ALAN power/wiring, MANDY testability).
- Each reviewer works independently, runs calculators where useful, and returns findings as: severity (BLOCKER / MAJOR / MINOR), the issue, the evidence, the fix.
## How (other AI tools)
- Use sub-agents if available: one per reviewer, each given only the material and its department skill.

## After the review
- Summarise findings in one table, highest severity first. A BLOCKER means NO-GO for the gate.
- Turn agreed fixes into tasks in the change package (`changes/<name>/tasks.md`) or new requirements (`req_add`).
- Never mark findings resolved without evidence (urdt-verification-gate).
