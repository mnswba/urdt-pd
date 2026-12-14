"""
Requirements baseline and engineering change packages (adapted from OpenSpec for hardware).

Layout in the project:
  requirements/<area>.md          the baseline: what the product SHALL do (source of truth)
  changes/<name>/proposal.md      why the change, what it affects (the ECR)
  changes/<name>/requirements_delta.md   ADDED / MODIFIED / REMOVED requirement blocks
  changes/<name>/design.md        how it will be done
  changes/<name>/tasks.md         checklist ("- [ ]" / "- [x]")
  changes/archive/YYYY-MM-DD-<name>/   archived after the delta is merged (the ECO)

Requirement block format (Markdown, no special tooling needed):

  ### REQ-001: Walking speed
  - Statement: The robot SHALL walk at 0.5 m/s or faster on flat floor.
  - Verification: Test
  - Owner: ROBIN
  - Status: Baselined
  - Rationale: Indoor demo needs crossing a room in under 20 s.
  #### Acceptance: Flat floor walk
  - WHEN the robot walks 10 m on a flat floor
  - THEN it takes 20 s or less
"""
import datetime as _dt
import re
import shutil
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

ENGINEERS = {"ROBIN", "NASH", "ABDUL", "LEO", "ALAN", "WADE", "MANDY", "DR. DU", "DR DU"}
METHODS = {"test", "analysis", "inspection", "demonstration"}
STATUSES = {"draft", "baselined", "verified", "deprecated"}
REQ_HEAD = re.compile(r"^###\s+(REQ-\d{3,})\s*:\s*(.+?)\s*$", re.M)
NAME_RE = re.compile(r"^[a-z0-9][a-z0-9\-]{1,60}$")
MEASURABLE = re.compile(r"\d|\b(all|every|none|no|never|within|at least|at most|less than|more than|pass|fail)\b", re.I)
VAGUE = re.compile(r"\b(user[- ]friendly|fast|robust|easy|intuitive|lightweight|cheap|high quality|state of the art|as needed|etc\.?|and/or|appropriate|adequate|sufficient)\b", re.I)


def _root(workspace_dir: Optional[str]) -> Path:
    return Path(workspace_dir or ".").resolve()


# ---------------------------------------------------------------------------
# Parsing and formatting
# ---------------------------------------------------------------------------


def _parse_blocks(text: str) -> List[Dict[str, Any]]:
    """Splits Markdown into requirement blocks (one per '### REQ-xxx: title')."""
    out = []
    heads = list(REQ_HEAD.finditer(text))
    for i, m in enumerate(heads):
        end = heads[i + 1].start() if i + 1 < len(heads) else len(text)
        nxt = re.search(r"^##\s", text[m.end():end], re.M)  # a level-2 heading ends the block
        if nxt:
            end = m.end() + nxt.start()
        body = text[m.end():end]
        fields = {}
        for fm in re.finditer(r"^-\s*(Statement|Verification|Owner|Status|Rationale|Area)\s*:\s*(.+)$", body, re.M | re.I):
            fields[fm.group(1).lower()] = fm.group(2).strip()
        scenarios = []
        for sm in re.finditer(r"^####\s+Acceptance\s*:?\s*(.*)$([\s\S]*?)(?=^####|\Z)", body, re.M):
            when = re.search(r"^-\s*WHEN\s+(.+)$", sm.group(2), re.M)
            then = re.search(r"^-\s*THEN\s+(.+)$", sm.group(2), re.M)
            scenarios.append({"name": sm.group(1).strip(), "when": when.group(1).strip() if when else "", "then": then.group(1).strip() if then else ""})
        out.append({"id": m.group(1), "title": m.group(2), "fields": fields, "scenarios": scenarios, "start": m.start(), "end": end, "text": text[m.start():end].rstrip() + "\n"})
    return out


def _format_block(req_id: str, title: str, statement: str, verification: str, owner: str, status: str,
                  rationale: str, acceptance: List[Dict[str, str]]) -> str:
    lines = [
        f"### {req_id}: {title.strip()}",
        f"- Statement: {statement.strip()}",
        f"- Verification: {verification.strip().capitalize()}",
        f"- Owner: {owner.strip()}",
        f"- Status: {status.strip().capitalize()}",
    ]
    if rationale:
        lines.append(f"- Rationale: {rationale.strip()}")
    for i, sc in enumerate(acceptance or []):
        lines += [f"#### Acceptance: {sc.get('name') or f'Scenario {i + 1}'}", f"- WHEN {sc.get('when', '').strip()}", f"- THEN {sc.get('then', '').strip()}"]
    return "\n".join(lines) + "\n"


def _check_block(b: Dict[str, Any], strict: bool) -> List[str]:
    issues = []
    f = b["fields"]
    st = f.get("statement", "")
    if not st:
        issues.append("missing Statement")
    elif "SHALL" not in st:
        issues.append("Statement must use SHALL (binding requirement)")
    elif not MEASURABLE.search(st):
        issues.append("Statement has no measurable criterion (number, limit or pass/fail condition)")
    if st and VAGUE.search(st):
        issues.append(f"vague wording: '{VAGUE.search(st).group(0)}' — replace with a measurable value")
    if st.count(" SHALL ") > 1:
        issues.append("more than one SHALL — split into separate requirements")
    if f.get("verification", "").lower() not in METHODS:
        issues.append("Verification must be Test, Analysis, Inspection or Demonstration")
    if f.get("owner", "").upper() not in ENGINEERS:
        issues.append("Owner must be one of ROBIN, NASH, ABDUL, LEO, ALAN, WADE, MANDY, Dr. DU")
    if f.get("status", "").lower() not in STATUSES:
        issues.append("Status must be Draft, Baselined, Verified or Deprecated")
    if not b["scenarios"]:
        issues.append("no '#### Acceptance' scenario (WHEN … / THEN …)")
    for sc in b["scenarios"]:
        if not sc["when"] or not sc["then"]:
            issues.append(f"acceptance '{sc['name']}' needs both WHEN and THEN")
        elif strict and not MEASURABLE.search(sc["then"]):
            issues.append(f"acceptance '{sc['name']}' THEN has no measurable result")
    if strict and not f.get("rationale"):
        issues.append("missing Rationale (strict)")
    return issues


def _all_reqs(root: Path) -> List[Tuple[Path, Dict[str, Any]]]:
    out = []
    folder = root / "requirements"
    if folder.exists():
        for p in sorted(folder.glob("*.md")):
            for b in _parse_blocks(p.read_text(encoding="utf-8")):
                out.append((p, b))
    return out


def _next_id(root: Path, extra: List[str] = ()) -> str:
    nums = [int(b["id"].split("-")[1]) for _, b in _all_reqs(root)] + [int(x.split("-")[1]) for x in extra]
    changes = root / "changes"
    if changes.exists():
        for p in changes.rglob("requirements_delta.md"):
            nums += [int(m.group(1).split("-")[1]) for m in REQ_HEAD.finditer(p.read_text(encoding="utf-8"))]
    return f"REQ-{(max(nums) + 1) if nums else 1:03d}"


# ---------------------------------------------------------------------------
# Requirements tools
# ---------------------------------------------------------------------------


def req_add(
    title: str,
    statement: str,
    verification: str,
    owner: str,
    acceptance: List[Dict[str, str]],
    area: str = "system",
    rationale: str = "",
    status: str = "Draft",
    req_id: Optional[str] = None,
    workspace_dir: Optional[str] = None,
) -> Dict[str, Any]:
    """Adds a requirement to requirements/<area>.md after checking it."""
    root = _root(workspace_dir)
    if not re.match(r"^[a-z0-9][a-z0-9\-]{0,40}$", area or ""):
        return {"ok": False, "status": "FAIL", "error": "area must be lowercase letters, digits or hyphens (e.g. 'power', 'locomotion')"}
    if req_id and any(b["id"] == req_id for _, b in _all_reqs(root)):
        return {"ok": False, "status": "FAIL", "error": f"{req_id} already exists"}
    rid = req_id or _next_id(root)
    block = _format_block(rid, title, statement, verification, owner, status, rationale, acceptance)
    issues = _check_block(_parse_blocks(block)[0], strict=False)
    if issues:
        return {"ok": False, "status": "FAIL", "id": rid, "issues": issues, "hint": "Fix the issues and call req_add again; nothing was written."}
    path = root / "requirements" / f"{area}.md"
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        path.write_text(f"# Requirements: {area}\n\n", encoding="utf-8")
    text = path.read_text(encoding="utf-8")
    path.write_text(text.rstrip() + "\n\n" + block, encoding="utf-8")
    return {"ok": True, "status": "PASS", "id": rid, "file": str(path.relative_to(root)), "requirement": block}


def req_list(area: Optional[str] = None, workspace_dir: Optional[str] = None) -> Dict[str, Any]:
    """Lists requirements with id, title, owner, verification and status."""
    root = _root(workspace_dir)
    rows = []
    for p, b in _all_reqs(root):
        if area and p.stem != area:
            continue
        f = b["fields"]
        rows.append({"id": b["id"], "title": b["title"], "area": p.stem, "owner": f.get("owner", ""), "verification": f.get("verification", ""), "status": f.get("status", ""), "statement": f.get("statement", "")})
    return {"ok": True, "status": "PASS", "count": len(rows), "requirements": rows}


def req_validate(strict: bool = False, workspace_dir: Optional[str] = None) -> Dict[str, Any]:
    """Checks every requirement: SHALL, measurable, verification method, owner, acceptance scenarios, unique ids."""
    root = _root(workspace_dir)
    reqs = _all_reqs(root)
    problems: Dict[str, List[str]] = {}
    seen: Dict[str, str] = {}
    for p, b in reqs:
        issues = _check_block(b, strict)
        if b["id"] in seen:
            issues.append(f"duplicate id (also in {seen[b['id']]})")
        seen[b["id"]] = p.name
        if issues:
            problems[f"{b['id']} ({p.name})"] = issues
    by_method: Dict[str, int] = {}
    for _, b in reqs:
        m = b["fields"].get("verification", "?").capitalize()
        by_method[m] = by_method.get(m, 0) + 1
    return {
        "ok": True,
        "status": "PASS" if not problems else "FAIL",
        "requirements": len(reqs),
        "with_issues": len(problems),
        "issues": problems,
        "verification_methods": by_method,
        "strict": strict,
    }


# ---------------------------------------------------------------------------
# Change packages (ECR -> ECO)
# ---------------------------------------------------------------------------


def change_new(name: str, why: str, what_changes: str, affected_requirements: Optional[List[str]] = None, workspace_dir: Optional[str] = None) -> Dict[str, Any]:
    """Creates changes/<name>/ with proposal, requirements delta, design and tasks templates."""
    root = _root(workspace_dir)
    if not NAME_RE.match(name or ""):
        return {"ok": False, "status": "FAIL", "error": "name must be kebab-case, e.g. 'add-tail-light' or 'upgrade-battery-6s'"}
    folder = root / "changes" / name
    if folder.exists():
        return {"ok": False, "status": "FAIL", "error": f"changes/{name} already exists"}
    folder.mkdir(parents=True)
    affected = ", ".join(affected_requirements or []) or "none yet"
    today = _dt.date.today().isoformat()
    (folder / "proposal.md").write_text(
        f"# Change proposal (ECR): {name}\n\n- Date: {today}\n- Status: Proposed\n- Affected requirements: {affected}\n\n## Why\n{why.strip()}\n\n## What changes\n{what_changes.strip()}\n\n## Impact\n- Cost:\n- Mass:\n- Power:\n- Schedule:\n- Interfaces (ICD):\n",
        encoding="utf-8",
    )
    (folder / "requirements_delta.md").write_text(
        "# Requirement changes\n\n<!-- Use full requirement blocks. Sections: ADDED, MODIFIED (full new text, same id), REMOVED (id + Reason). -->\n\n## ADDED\n\n## MODIFIED\n\n## REMOVED\n",
        encoding="utf-8",
    )
    (folder / "design.md").write_text(f"# Design: {name}\n\n## Approach\n\n## Calculations and checks\n\n## Decisions\n", encoding="utf-8")
    (folder / "tasks.md").write_text(
        f"# Tasks: {name}\n\n- [ ] 1.1 Update the design and run the relevant calculators\n- [ ] 1.2 Update affected interfaces (ICD) and BOM\n- [ ] 2.1 Verify each changed requirement (test, analysis, inspection or demonstration)\n- [ ] 2.2 Review by the owning engineers\n",
        encoding="utf-8",
    )
    return {"ok": True, "status": "PASS", "folder": f"changes/{name}", "files": ["proposal.md", "requirements_delta.md", "design.md", "tasks.md"], "next": "Fill requirements_delta.md and tasks.md, then change_validate."}


def _parse_delta(text: str) -> Dict[str, Any]:
    sections = {"ADDED": "", "MODIFIED": "", "REMOVED": ""}
    for m in re.finditer(r"^##\s+(ADDED|MODIFIED|REMOVED)\b[^\n]*\n([\s\S]*?)(?=^##\s|\Z)", text, re.M):
        sections[m.group(1)] = m.group(2)
    removed = []
    for m in re.finditer(r"^###\s+(REQ-\d{3,})[^\n]*\n([\s\S]*?)(?=^###|\Z)", sections["REMOVED"], re.M):
        reason = re.search(r"Reason\s*:\s*(.+)", m.group(2))
        removed.append({"id": m.group(1), "reason": reason.group(1).strip() if reason else ""})
    return {"added": _parse_blocks(sections["ADDED"]), "modified": _parse_blocks(sections["MODIFIED"]), "removed": removed}


def _tasks(folder: Path) -> Tuple[int, int]:
    p = folder / "tasks.md"
    if not p.exists():
        return 0, 0
    t = p.read_text(encoding="utf-8")
    done = len(re.findall(r"^\s*-\s*\[[xX]\]", t, re.M))
    todo = len(re.findall(r"^\s*-\s*\[\s\]", t, re.M))
    return done, done + todo


def change_validate(name: str, workspace_dir: Optional[str] = None) -> Dict[str, Any]:
    """Checks a change package: delta format, requirement quality, ids against the baseline, task progress."""
    root = _root(workspace_dir)
    folder = root / "changes" / name
    if not folder.exists():
        return {"ok": False, "status": "FAIL", "error": f"changes/{name} not found"}
    issues: List[str] = []
    for f in ["proposal.md", "requirements_delta.md", "tasks.md"]:
        if not (folder / f).exists():
            issues.append(f"missing {f}")
    delta = _parse_delta((folder / "requirements_delta.md").read_text(encoding="utf-8")) if (folder / "requirements_delta.md").exists() else {"added": [], "modified": [], "removed": []}
    baseline = {b["id"] for _, b in _all_reqs(root)}
    for b in delta["added"]:
        if b["id"] in baseline:
            issues.append(f"ADDED {b['id']} already exists in the baseline (use MODIFIED)")
        issues += [f"ADDED {b['id']}: {i}" for i in _check_block(b, False)]
    for b in delta["modified"]:
        if b["id"] not in baseline:
            issues.append(f"MODIFIED {b['id']} is not in the baseline")
        issues += [f"MODIFIED {b['id']}: {i}" for i in _check_block(b, False)]
    for r in delta["removed"]:
        if r["id"] not in baseline:
            issues.append(f"REMOVED {r['id']} is not in the baseline")
        if not r["reason"]:
            issues.append(f"REMOVED {r['id']} needs 'Reason: …'")
    if not (delta["added"] or delta["modified"] or delta["removed"]):
        issues.append("requirements_delta.md has no ADDED, MODIFIED or REMOVED requirement")
    done, total = _tasks(folder)
    return {
        "ok": True,
        "status": "PASS" if not issues else "FAIL",
        "change": name,
        "added": [b["id"] for b in delta["added"]],
        "modified": [b["id"] for b in delta["modified"]],
        "removed": [r["id"] for r in delta["removed"]],
        "tasks_done": f"{done}/{total}",
        "ready_to_archive": not issues and total > 0 and done == total,
        "issues": issues,
    }


def change_list(workspace_dir: Optional[str] = None) -> Dict[str, Any]:
    """Lists open and archived change packages with task progress."""
    root = _root(workspace_dir)
    base = root / "changes"
    open_, archived = [], []
    if base.exists():
        for d in sorted(base.iterdir()):
            if d.is_dir() and d.name != "archive":
                done, total = _tasks(d)
                open_.append({"name": d.name, "tasks": f"{done}/{total}"})
        if (base / "archive").exists():
            archived = sorted(d.name for d in (base / "archive").iterdir() if d.is_dir())
    return {"ok": True, "status": "PASS", "open": open_, "archived": archived}


def change_archive(name: str, workspace_dir: Optional[str] = None) -> Dict[str, Any]:
    """Merges a validated, fully-ticked change into the requirements baseline and archives it (ECR -> ECO)."""
    root = _root(workspace_dir)
    v = change_validate(name, workspace_dir)
    if not v.get("ok") or v["status"] != "PASS":
        return {"ok": False, "status": "FAIL", "error": "change does not validate", "issues": v.get("issues")}
    if not v["ready_to_archive"]:
        return {"ok": False, "status": "FAIL", "error": f"tasks not complete ({v['tasks_done']}); tick every task in tasks.md first"}
    folder = root / "changes" / name
    delta = _parse_delta((folder / "requirements_delta.md").read_text(encoding="utf-8"))
    req_dir = root / "requirements"
    req_dir.mkdir(exist_ok=True)
    # MODIFIED and REMOVED: replace or delete blocks in place.
    targets = {b["id"]: ("modify", b) for b in delta["modified"]}
    targets.update({r["id"]: ("remove", r) for r in delta["removed"]})
    for p in sorted(req_dir.glob("*.md")):
        text = p.read_text(encoding="utf-8")
        blocks = [b for b in _parse_blocks(text) if b["id"] in targets]
        for b in sorted(blocks, key=lambda x: x["start"], reverse=True):
            action, payload = targets[b["id"]]
            new = payload["text"] if action == "modify" else ""
            text = text[: b["start"]] + new + ("\n" if new else "") + text[b["end"]:].lstrip("\n")
        if blocks:
            p.write_text(re.sub(r"\n{3,}", "\n\n", text).rstrip() + "\n", encoding="utf-8")
    # ADDED: append to the area named in the block (Area:) or system.md.
    for b in delta["added"]:
        area = re.sub(r"[^a-z0-9\-]", "", b["fields"].get("area", "system").lower()) or "system"
        p = req_dir / f"{area}.md"
        if not p.exists():
            p.write_text(f"# Requirements: {area}\n\n", encoding="utf-8")
        p.write_text(p.read_text(encoding="utf-8").rstrip() + "\n\n" + b["text"], encoding="utf-8")
    stamp = _dt.date.today().isoformat()
    dest = root / "changes" / "archive" / f"{stamp}-{name}"
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(folder), str(dest))
    prop = dest / "proposal.md"
    if prop.exists():
        prop.write_text(prop.read_text(encoding="utf-8").replace("- Status: Proposed", f"- Status: Approved and merged (ECO) {stamp}"), encoding="utf-8")
    return {
        "ok": True,
        "status": "PASS",
        "archived_to": str(dest.relative_to(root)),
        "added": [b["id"] for b in delta["added"]],
        "modified": [b["id"] for b in delta["modified"]],
        "removed": [r["id"] for r in delta["removed"]],
        "note": "Baseline updated. Log the ECO in docs/decision_log.md (log_decision) and re-run req_validate.",
    }
