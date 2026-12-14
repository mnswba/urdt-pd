---
name: urdt-intake-grill
description: Use when a product idea, feature or plan is vague or new (no settled mission, environment, size, budget, schedule or success criteria) and ROBIN must pin it down before design work. Do NOT use for a precise technical question that can be answered directly, or for mid-design reviews (route to urdt-design-review).
---

# 🧭 INTAKE GRILL (ROBIN) — settle the decisions before anyone designs

Interview the user until every branch of the decision tree is resolved, one question at a time.

## How to ask
- Ask **one question per message** with the `ask_user` tool (in Claude Code: AskUserQuestion), giving **2-4 concrete options** that a real user would pick, plus your recommended default first. Never ask plain-text question lists.
- If a file, the project memory (`get_project_state`), the requirements baseline (`req_list`) or the library can answer it, **look it up instead of asking**.
- After each answer, acknowledge it in one sentence and move to the next unresolved branch.

## Order of branches (skip what is already known)
1. Mission: what job, for whom, where (indoor/outdoor, temperature, water, dust)?
2. Success: the 3-5 measurable criteria that make it a success (speed, payload, runtime, accuracy, noise…).
3. Hard limits: size, mass, budget cap (with 25% contingency), schedule, regulations.
4. Build route: one-off prototype vs small batch vs production; in-house tools (3D printer, CNC, PCB house).
5. Interfaces: power source, communication, user controls, mounting.
6. Risks: the one thing most likely to kill the project.

## Finish
- Summarise every decision in a short table (decision · value · why).
- Save facts with `update_project_state`, decisions with `log_decision`, and turn each success criterion into a requirement with `req_add` (SHALL + measurable + verification method + WHEN/THEN).
- Then hand over to NASH for architecture (`hand_off`) if the user wants to continue.
