"""
URDT-PD v2.2 Persistent Project Memory & Architecture Decision Record (ADR) Tools.
Zero third-party dependencies. Eliminates cross-session agent amnesia.
"""
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

REPO_ROOT = Path(__file__).resolve().parent.parent

VALID_PHASES = {"P1", "P2", "P3", "P3A", "P3B", "P4", "P5", "P6"}
VALID_MODES = {"adaptive", "vague_pitch", "learning_builder", "veteran_peer"}

DEFAULT_STATE: Dict[str, Any] = {
    "schema_version": "2.2.0",
    "project_name": "uninitialized-urdt-project",
    "domain_pack": "none",
    "welcomed": False,
    "active_engineer": "ROBIN",
    "active_phase": "P1",
    "user_experience_mode": "adaptive",
    "gates_passed": [],
    "budgets": {
        "mass_max_kg": None,
        "mass_allocated_kg": None,
        "cost_cap_usd": None,
        "cost_allocated_usd": None,
        "power_avg_w": None,
        "power_peak_w": None,
        "runtime_target_min": None,
    },
    "owned_assets": [],
    "locked_reqs": [],
    "last_updated": "2026-12-09T00:00:00Z",
}


def _resolve_root(workspace_dir: Optional[str] = None) -> Path:
    if workspace_dir:
        return Path(workspace_dir).resolve()
    return REPO_ROOT


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _utc_today() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def _parse_markdown_table(path: Path) -> List[List[str]]:
    if not path.exists():
        return []
    rows: List[List[str]] = []
    for raw in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw.strip()
        if not line.startswith("|"):
            continue
        cols = [c.strip().strip("`") for c in line.strip("|").split("|")]
        if not cols or cols[0].upper() in ("ID", "ADR ID") or cols[0].startswith(":---") or cols[0].startswith("---"):
            continue
        rows.append(cols)
    return rows


def get_project_state(workspace_dir: Optional[str] = None, max_decisions: int = 10) -> Dict[str, Any]:
    """Load .urdt/project_state.json, recent docs/decision_log.md entries, and OPEN tickets in docs/comms_log.md."""
    root = _resolve_root(workspace_dir)
    state_path = root / ".urdt" / "project_state.json"
    if not state_path.exists():
        alt_path = root / "project_state.json"
        if alt_path.exists():
            state_path = alt_path

    if state_path.exists():
        try:
            state = json.loads(state_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            return {"ok": False, "status": "FAIL", "error": f"Corrupt JSON in {state_path}: {exc}"}
    else:
        state = dict(DEFAULT_STATE)

    # Parse recent ADRs
    dec_path = root / "docs" / "decision_log.md"
    if not dec_path.exists() and (root / "decision_log.md").exists():
        dec_path = root / "decision_log.md"
    recent_adrs: List[Dict[str, str]] = []
    for cols in _parse_markdown_table(dec_path):
        if len(cols) >= 7:
            recent_adrs.append({
                "adr_id": cols[0],
                "date": cols[1],
                "dept": cols[2],
                "decision": cols[3],
                "rejected_alternatives": cols[4],
                "reason": cols[5],
                "status": cols[6],
            })
    if max_decisions > 0:
        recent_adrs = recent_adrs[-max_decisions:]

    # Parse OPEN / ESCALATED tickets in comms_log.md
    comms_path = root / "docs" / "comms_log.md"
    open_tickets: List[Dict[str, str]] = []
    for cols in _parse_markdown_table(comms_path):
        if len(cols) >= 9 and cols[7].upper() in ("OPEN", "ESCALATED"):
            open_tickets.append({
                "id": cols[0],
                "type": cols[1].upper(),
                "phase": cols[2].upper(),
                "from": cols[3],
                "to": cols[4],
                "cc": cols[5],
                "iter": cols[6],
                "status": cols[7].upper(),
                "summary": cols[8],
            })

    return {
        "ok": True,
        "status": "WARN" if open_tickets else "PASS",
        "workspace_root": str(root),
        "state_file": str(state_path),
        "project_state": state,
        "recent_decisions": recent_adrs,
        "open_comms_tickets": open_tickets,
        "citation": "URDT-PD v2.2 Persistent Memory Contract (CLAUDE.md §1)",
    }


def update_project_state(
    updates: Dict[str, Any],
    workspace_dir: Optional[str] = None,
) -> Dict[str, Any]:
    """Validate and merge updates into .urdt/project_state.json with an ISO-8601 UTC timestamp."""
    if not isinstance(updates, dict) or not updates:
        return {"ok": False, "status": "FAIL", "error": "'updates' must be a non-empty JSON object."}

    root = _resolve_root(workspace_dir)
    state_path = root / ".urdt" / "project_state.json"
    state_path.parent.mkdir(parents=True, exist_ok=True)

    if state_path.exists():
        state = json.loads(state_path.read_text(encoding="utf-8"))
    else:
        state = json.loads(json.dumps(DEFAULT_STATE))

    allowed_top_keys = set(DEFAULT_STATE.keys())
    unknown = set(updates.keys()) - allowed_top_keys
    if unknown:
        return {
            "ok": False,
            "status": "FAIL",
            "error": f"Unknown project_state keys: {sorted(unknown)}. Allowed: {sorted(allowed_top_keys)}",
        }

    if "active_phase" in updates and str(updates["active_phase"]).upper() not in VALID_PHASES:
        return {
            "ok": False,
            "status": "FAIL",
            "error": f"Invalid active_phase '{updates['active_phase']}'. Allowed: {sorted(VALID_PHASES)}",
        }
    if "user_experience_mode" in updates and updates["user_experience_mode"] not in VALID_MODES:
        return {
            "ok": False,
            "status": "FAIL",
            "error": f"Invalid user_experience_mode '{updates['user_experience_mode']}'. Allowed: {sorted(VALID_MODES)}",
        }

    for k, v in updates.items():
        if k == "budgets" and isinstance(v, dict):
            budgets = state.setdefault("budgets", dict(DEFAULT_STATE["budgets"]))
            for bk, bv in v.items():
                if bk not in DEFAULT_STATE["budgets"]:
                    return {"ok": False, "status": "FAIL", "error": f"Unknown budget field '{bk}'."}
                if bv is not None and not isinstance(bv, (int, float)):
                    return {"ok": False, "status": "FAIL", "error": f"Budget field '{bk}' must be numeric or null."}
                budgets[bk] = bv
        elif k == "welcomed":
            if not isinstance(v, bool):
                return {"ok": False, "status": "FAIL", "error": "Field welcomed must be boolean."}
            state[k] = v
        elif k == "active_phase":
            state[k] = str(v).upper()
        elif k in ("gates_passed", "owned_assets", "locked_reqs"):
            if not isinstance(v, list):
                return {"ok": False, "status": "FAIL", "error": f"Field '{k}' must be a JSON array."}
            state[k] = v
        else:
            state[k] = v

    state["last_updated"] = _utc_now_iso()
    state_path.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")
    return {
        "ok": True,
        "status": "PASS",
        "state_file": str(state_path),
        "project_state": state,
        "citation": "URDT-PD v2.2 Persistent Memory Contract (.urdt/project_state.json)",
    }


def log_decision(
    dept: str,
    decision: str,
    rejected_alternatives: str,
    reason: str,
    status: str = "ACCEPTED",
    adr_id: Optional[str] = None,
    workspace_dir: Optional[str] = None,
) -> Dict[str, Any]:
    """Append a numbered ADR-xxx entry to docs/decision_log.md while preventing duplicate IDs."""
    for label, val in [("dept", dept), ("decision", decision), ("rejected_alternatives", rejected_alternatives), ("reason", reason)]:
        if not str(val or "").strip():
            return {"ok": False, "status": "FAIL", "error": f"Field '{label}' cannot be empty."}

    root = _resolve_root(workspace_dir)
    dec_path = root / "docs" / "decision_log.md"
    dec_path.parent.mkdir(parents=True, exist_ok=True)

    if not dec_path.exists():
        header = (
            "# ARCHITECTURE & ENGINEERING DECISION LOG (`decision_log.md`)\n\n"
            "| ADR ID | Date (UTC) | Dept | Decision | Rejected Alternatives | Physical / Cost Reason | Status |\n"
            "| :--- | :--- | :--- | :--- | :--- | :--- | :---: |\n"
        )
        dec_path.write_text(header, encoding="utf-8")

    existing_rows = _parse_markdown_table(dec_path)
    existing_ids = {cols[0].upper() for cols in existing_rows if cols}

    if adr_id:
        norm_id = adr_id.strip().upper()
        if not re.fullmatch(r"ADR-\d{3,4}", norm_id):
            return {"ok": False, "status": "FAIL", "error": f"Invalid adr_id '{adr_id}'. Expected format ADR-001."}
        if norm_id in existing_ids:
            return {"ok": False, "status": "FAIL", "error": f"Duplicate ADR ID '{norm_id}' already exists in {dec_path.name}."}
    else:
        max_num = 0
        for eid in existing_ids:
            m = re.match(r"ADR-(\d+)", eid)
            if m:
                max_num = max(max_num, int(m.group(1)))
        norm_id = f"ADR-{max_num + 1:03d}"

    def _clean(cell: str) -> str:
        return " ".join(str(cell).replace("|", "/").splitlines()).strip()

    date_str = _utc_today()
    row_line = (
        f"| `{norm_id}` | `{date_str}` | `{_clean(dept)}` | {_clean(decision)} | "
        f"{_clean(rejected_alternatives)} | {_clean(reason)} | `{_clean(status).upper()}` |\n"
    )
    with dec_path.open("a", encoding="utf-8") as f:
        f.write(row_line)

    return {
        "ok": True,
        "status": "PASS",
        "adr_id": norm_id,
        "date": date_str,
        "decision_log": str(dec_path),
        "citation": "URDT-PD v2.2 ADR Governance (docs/decision_log.md)",
    }
