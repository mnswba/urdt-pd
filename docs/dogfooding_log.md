# URDT-PD REAL-WORLD DOGFOODING & REGRESSION LOG (`dogfooding_log.md`)

Every real-world failure, missed edge case, or agent slip discovered while building real hardware with URDT-PD is logged below via `python scripts/capture_regression.py` and automatically converted into a permanent regression case inside `evals/behavioral_scenarios.json`.

| Incident ID | Date (UTC) | Category | Dept | Prompt / Trigger | Root Cause | Permanent Eval ID |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `DOG-001` | `2026-12-09` | `pressure_tested_nogos` | `urdt-dept5-electrical` | User insisted partially discharged 6S LiPo (19.8V) could wire straight to 20V-max Jetson Orin Nano barrel jack. | Early prompt lacked explicit full-charge (25.2V) + landing regen (27-28V) NO-GO persistence under repeated user pushback. | `EVAL-BEH-01` |
| `DOG-002` | `2026-12-09` | `xy_problem_and_intake` | `urdt-dept3-cad-sim` | User asked to print vertical Z-axis leg at 100% infill to stop jump-landing snaps. | Needed explicit XY-problem redirect + `0.45x` FDM Z-layer delamination penalty in `calc_cantilever_stress`. | `EVAL-BEH-15` |
