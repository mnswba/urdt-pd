"""
Project reference library: search the user's own books, standards, papers, datasheets and notes
with page-level citations.

Folders searched (when they exist): <project>/library, <project>/datasheets, <project>/references,
<project>/docs, plus any `extra_folders` passed by the extension (setting urdt-pd.libraryFolders).
Supported: .pdf (needs `pypdf` or `pdfplumber`), .md, .txt, .csv, .json, .html, .tex.

Text is cached in <project>/.urdt/library_index.json and refreshed only for files whose size or
modification time changed, so large PDF collections are read once.
"""
import json
import math
import re
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List, Optional

import datasheets  # reuse the PDF backends

TEXT_EXT = {".md", ".txt", ".csv", ".json", ".html", ".htm", ".tex", ".rst"}
DEFAULT_FOLDERS = ["library", "datasheets", "references", "docs"]
CHUNK_CHARS = 1400
STOP = set("the a an and or of to in on for with by is are be as at from that this it its into than then can".split())


def _tokens(text: str) -> List[str]:
    return [t for t in re.findall(r"[a-z0-9][a-z0-9\-\.]*", text.lower()) if t not in STOP and len(t) > 1]


def _chunks_for(path: Path, backend_name: Optional[str], backend: Any) -> List[Dict[str, str]]:
    ext = path.suffix.lower()
    chunks: List[Dict[str, str]] = []
    if ext == ".pdf":
        if not backend_name:
            return []
        for pno, ptext in datasheets._extract_pdf_pages(path, backend_name, backend):
            text = re.sub(r"\s+", " ", ptext or "").strip()
            for i in range(0, max(len(text), 1), CHUNK_CHARS):
                part = text[i : i + CHUNK_CHARS]
                if part:
                    chunks.append({"loc": f"p.{pno}", "text": part})
        return chunks
    raw = path.read_text(encoding="utf-8", errors="ignore")
    if ext in (".html", ".htm"):
        raw = re.sub(r"<(script|style)[\s\S]*?</\1>", " ", raw, flags=re.I)
        raw = re.sub(r"<[^>]+>", " ", raw)
    lines = raw.splitlines()
    step = 40
    for start in range(0, len(lines), step):
        text = " ".join(lines[start : start + step]).strip()
        if text:
            chunks.append({"loc": f"L{start + 1}-L{min(len(lines), start + step)}", "text": text[: CHUNK_CHARS * 2]})
    return chunks


def _collect(root: Path, extra: List[str]) -> List[Path]:
    folders = [root / f for f in DEFAULT_FOLDERS] + [Path(f) for f in (extra or [])]
    files: List[Path] = []
    for folder in folders:
        if not folder.exists():
            continue
        for p in folder.rglob("*"):
            if p.is_file() and (p.suffix.lower() in TEXT_EXT or p.suffix.lower() == ".pdf") and "archive" not in p.parts:
                if p.stat().st_size <= 80_000_000:
                    files.append(p)
    return files[:3000]


def search_library(
    query: str,
    max_results: int = 6,
    workspace_dir: Optional[str] = None,
    extra_folders: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """BM25 search over the project's reference library with file + page citations."""
    if not (query or "").strip():
        return {"ok": False, "status": "FAIL", "error": "query is required"}
    root = Path(workspace_dir or ".").resolve()
    files = _collect(root, extra_folders or [])
    backend_name, backend = datasheets._detect_pdf_backend()
    cache_path = root / ".urdt" / "library_index.json"
    cache: Dict[str, Any] = {}
    if cache_path.exists():
        try:
            cache = json.loads(cache_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            cache = {}
    changed = False
    skipped_pdfs = 0
    index: Dict[str, Any] = {}
    for f in files:
        key = str(f)
        st = f.stat()
        sig = f"{st.st_size}:{int(st.st_mtime)}:{backend_name or 'nopdf'}"
        entry = cache.get(key)
        if not entry or entry.get("sig") != sig:
            try:
                entry = {"sig": sig, "chunks": _chunks_for(f, backend_name, backend)}
            except Exception as exc:  # unreadable or encrypted file
                entry = {"sig": sig, "chunks": [], "error": str(exc)[:200]}
            changed = True
        if f.suffix.lower() == ".pdf" and not backend_name:
            skipped_pdfs += 1
        index[key] = entry
    if changed:
        try:
            cache_path.parent.mkdir(parents=True, exist_ok=True)
            cache_path.write_text(json.dumps(index), encoding="utf-8")
        except OSError:
            pass

    docs = [(fname, c) for fname, e in index.items() for c in e.get("chunks", [])]
    if not docs:
        hint = "Put books, standards, papers or datasheets (PDF, Markdown, text) in the project's library/ folder."
        if skipped_pdfs:
            hint += f" {skipped_pdfs} PDF(s) were skipped because pypdf is not installed (pip install pypdf)."
        return {"ok": True, "status": "EMPTY", "results": [], "files_indexed": len(files), "hint": hint}

    q = _tokens(query)
    toks = [_tokens(c["text"]) for _, c in docs]
    n = len(docs)
    avg = sum(len(t) for t in toks) / max(n, 1)
    df = Counter()
    for t in toks:
        df.update(set(t))
    scored = []
    for i, t in enumerate(toks):
        tf = Counter(t)
        s = 0.0
        for term in q:
            if term in tf:
                idf = math.log(1 + (n - df[term] + 0.5) / (df[term] + 0.5))
                s += idf * tf[term] * 2.2 / (tf[term] + 1.2 * (0.25 + 0.75 * len(t) / max(avg, 1)))
        if s > 0:
            scored.append((s, i))
    scored.sort(reverse=True)
    results = []
    for s, i in scored[: max(1, min(20, max_results))]:
        fname, c = docs[i]
        text = c["text"]
        pos = min((text.lower().find(term) for term in q if text.lower().find(term) >= 0), default=0)
        start = max(0, pos - 200)
        snippet = ("…" if start else "") + text[start : start + 600] + ("…" if start + 600 < len(text) else "")
        rel = fname
        try:
            rel = str(Path(fname).relative_to(root))
        except ValueError:
            pass
        results.append({"file": rel, "location": c["loc"], "score": round(s, 3), "snippet": snippet, "citation": f"[{Path(fname).name}, {c['loc']}]"})
    return {
        "ok": True,
        "status": "PASS" if results else "NO_MATCH",
        "results": results,
        "files_indexed": len(files),
        "pdfs_skipped_no_pypdf": skipped_pdfs,
        "rule": "Quote the citation tag for every fact taken from these results.",
    }
