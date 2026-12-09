"""
URDT-PD v2.0 Local Datasheet & Private Library Indexer (search_datasheets).
- Zero mandatory pip dependencies: natively indexes .md, .txt, .csv, .json in /datasheets/ and /private_library/.
- Automatic PDF page-by-page extraction whenever `pypdf` or `pdfplumber` is installed in the environment.
- Returns exact file, page_or_line, snippet, and citation_tag so Dept 2, 5, and 6 never guess a pinout or byte offset.
"""
import math
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

REPO_ROOT = Path(__file__).resolve().parent.parent
TEXT_EXTS = {".md", ".txt", ".csv", ".json"}


def _detect_pdf_backend() -> Tuple[Optional[str], Any]:
    try:
        import pypdf  # type: ignore
        return "pypdf", pypdf
    except ImportError:
        pass
    try:
        import pdfplumber  # type: ignore
        return "pdfplumber", pdfplumber
    except ImportError:
        pass
    return None, None


def _extract_pdf_pages(pdf_path: Path, backend_name: str, backend_mod: Any) -> List[Tuple[int, str]]:
    pages: List[Tuple[int, str]] = []
    if backend_name == "pypdf":
        reader = backend_mod.PdfReader(str(pdf_path))
        for idx, page in enumerate(reader.pages, start=1):
            pages.append((idx, page.extract_text() or ""))
    elif backend_name == "pdfplumber":
        with backend_mod.open(str(pdf_path)) as pdf:
            for idx, page in enumerate(pdf.pages, start=1):
                pages.append((idx, page.extract_text() or ""))
    return pages


def _tokenize(text: str) -> List[str]:
    return [t.lower() for t in re.findall(r"[a-zA-Z0-9_+.-]{2,}", text)]


def _is_archived_or_deprecated(path: Path, root: Path, lines: List[str]) -> bool:
    """Return True if path lives inside any archive/ folder or declares STATUS: DEPRECATED in its first 5 lines."""
    try:
        rel_parts = [p.lower() for p in path.relative_to(root).parts]
    except ValueError:
        rel_parts = [p.lower() for p in path.parts]
    if "archive" in rel_parts:
        return True
    for ln in lines[:5]:
        if "STATUS: DEPRECATED" in ln.upper():
            return True
    return False


def search_datasheets(
    query: str,
    max_results: int = 5,
    workspace_dir: Optional[str] = None,
) -> Dict[str, Any]:
    """Search local /datasheets/ and /private_library/ files (native text/MD/CSV/JSON + automatic PDF extraction, skipping archive/ & STATUS: DEPRECATED)."""
    q_tokens = _tokenize(query)
    if not q_tokens:
        return {"ok": False, "status": "FAIL", "error": "Query must contain at least one alphanumeric token."}

    root = Path(workspace_dir).resolve() if workspace_dir else REPO_ROOT
    search_dirs = [d for d in [root / "datasheets", root / "private_library"] if d.is_dir()]

    pdf_backend_name, pdf_backend = _detect_pdf_backend()
    unreadable_pdfs: List[str] = []
    skipped_deprecated: List[str] = []
    chunks: List[Dict[str, Any]] = []

    for sdir in search_dirs:
        for path in sorted(sdir.rglob("*")):
            if not path.is_file():
                continue
            rel = path.relative_to(root).as_posix()
            if _is_archived_or_deprecated(path, root, []):
                skipped_deprecated.append(rel)
                continue
            ext = path.suffix.lower()
            # Skip boilerplate folder README unless explicitly queried
            if path.name.upper() == "README.MD" and "readme" not in q_tokens:
                continue

            if ext in TEXT_EXTS:
                lines = path.read_text(encoding="utf-8", errors="ignore").splitlines()
                if _is_archived_or_deprecated(path, root, lines):
                    skipped_deprecated.append(rel)
                    continue
                # Group into overlapping 6-line windows for pinpoint line citations
                step = 4
                win = 6
                if not lines:
                    continue
                for start in range(0, len(lines), step):
                    block = "\n".join(lines[start:start + win])
                    chunks.append({
                        "file": rel,
                        "basename": path.name,
                        "page_or_line": f"L{start + 1}-L{min(len(lines), start + win)}",
                        "text": f"{path.stem} {block}",
                        "snippet": block.strip(),
                    })
            elif ext == ".pdf":
                if pdf_backend_name is None:
                    unreadable_pdfs.append(rel)
                else:
                    try:
                        pages = _extract_pdf_pages(path, pdf_backend_name, pdf_backend)
                        first_lines = (pages[0][1].splitlines()[:5] if pages else [])
                        if _is_archived_or_deprecated(path, root, first_lines):
                            skipped_deprecated.append(rel)
                            continue
                        for pno, ptext in pages:
                            if ptext.strip():
                                chunks.append({
                                    "file": rel,
                                    "basename": path.name,
                                    "page_or_line": f"p.{pno}",
                                    "text": f"{path.stem} {ptext}",
                                    "snippet": " ".join(ptext.split())[:380],
                                })
                    except Exception as exc:
                        unreadable_pdfs.append(f"{rel} (parse error: {exc})")

    # Compute BM25-weighted relevance across chunks
    n_docs = len(chunks)
    hits: List[Dict[str, Any]] = []
    if n_docs > 0:
        doc_tokens_list = [_tokenize(c["text"]) for c in chunks]
        avgdl = sum(len(dt) for dt in doc_tokens_list) / max(1, n_docs)
        df: Dict[str, int] = {}
        for tok in set(q_tokens):
            df[tok] = sum(1 for dt in doc_tokens_list if tok in dt)

        k1 = 1.5
        b = 0.75
        for c, dt in zip(chunks, doc_tokens_list):
            if not dt:
                continue
            dl = len(dt)
            score = 0.0
            for tok in q_tokens:
                tf = dt.count(tok)
                if tf == 0:
                    # Also check substring match for part numbers like GIM4305 vs GIM4305-10
                    tf = sum(1 for w in dt if tok in w or w in tok and len(w) >= 4) * 0.5
                if tf > 0:
                    idf = math.log(1.0 + (n_docs - df.get(tok, 0) + 0.5) / (df.get(tok, 0) + 0.5))
                    score += idf * ((tf * (k1 + 1.0)) / (tf + k1 * (1.0 - b + b * dl / max(1.0, avgdl))))
            if score > 0:
                hits.append({
                    "file": c["file"],
                    "page_or_line": c["page_or_line"],
                    "score": round(score, 3),
                    "snippet": c["snippet"],
                    "citation_tag": f"[{c['basename']} {c['page_or_line']}]",
                })

    # Deduplicate overlapping chunks from same file keeping highest-scoring window first
    hits.sort(key=lambda x: x["score"], reverse=True)
    deduped: List[Dict[str, Any]] = []
    seen_keys = set()
    for h in hits:
        key = (h["file"], h["page_or_line"])
        if key not in seen_keys:
            seen_keys.add(key)
            deduped.append(h)
        if len(deduped) >= max(1, int(max_results)):
            break

    notes: List[str] = []
    if unreadable_pdfs:
        notes.append(
            f"Found {len(unreadable_pdfs)} PDF file(s) ({', '.join(unreadable_pdfs)}), "
            "but neither `pypdf` nor `pdfplumber` is installed. Run `pip install -r requirements-optional.txt` "
            "(or drop a `.md`/`.txt` pinout note into `/datasheets/`) to enable PDF page extraction."
        )
    if not deduped:
        notes.append(
            "DATASHEET GATE: Zero matching datasheet entries found in /datasheets/ or /private_library/. "
            "Dept 2, 5, and 6 MUST NOT guess pinouts, voltages, or byte offsets — ask the user to supply the datasheet."
        )

    status = "PASS" if deduped else "WARN"
    return {
        "ok": True,
        "status": status,
        "query": query,
        "pdf_backend": pdf_backend_name or "none (stdlib text/md/csv/json active)",
        "indexed_chunks": n_docs,
        "skipped_deprecated": skipped_deprecated,
        "results": deduped,
        "notes": notes,
        "citation": "URDT-PD v2.1 Datasheet Gate (CLAUDE.md §3.2 — Zero Guessed Pinouts, Archive/Deprecation Protected)",
    }
