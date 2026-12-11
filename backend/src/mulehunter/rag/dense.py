"""Local-only dense retrieval: all-MiniLM-L6-v2 embeddings stored in a persistent ChromaDB collection.

Optional: needs `sentence-transformers` and `chromadb` plus a one-time model download (~90 MB). It is heavy for a Cloudflare Worker, so it only runs in this
local backend. If anything is missing or fails, `query()` returns None and retrieval silently falls back to keyword (BM25 + TF-IDF) scoring.
"""
from __future__ import annotations

import hashlib
import logging
import threading

from ..config import get_settings

log = logging.getLogger("mulehunter.dense")
MODEL = "sentence-transformers/all-MiniLM-L6-v2"
_lock = threading.Lock()
_state: dict = {"ready": False, "error": None, "model": None, "col": None, "ids": []}


def _load() -> None:
    from .retrieval import KB
    try:
        import chromadb
        from sentence_transformers import SentenceTransformer

        model = SentenceTransformer(MODEL)
        path = get_settings().data_dir / "chroma"
        path.mkdir(parents=True, exist_ok=True)
        client = chromadb.PersistentClient(path=str(path))
        sig = hashlib.sha256("".join(c["chunk_id"] + c["text"] for c in KB).encode()).hexdigest()[:16]
        name = f"kb_{sig}"                                   # a new collection per KB content hash -> never stale
        have = {c.name for c in client.list_collections()}
        for old in [n for n in have if n.startswith("kb_") and n != name]:
            client.delete_collection(old)
        col = client.get_or_create_collection(name, metadata={"hnsw:space": "cosine"})
        if col.count() != len(KB):
            emb = model.encode([c["title"] + ". " + c["text"] for c in KB], normalize_embeddings=True, show_progress_bar=False).tolist()
            col.upsert(ids=[c["chunk_id"] for c in KB], embeddings=emb, documents=[c["text"] for c in KB],
                       metadatas=[{k: c[k] for k in ("title", "org", "date", "section", "url")} for c in KB])
        _state.update(ready=True, model=model, col=col, ids=[c["chunk_id"] for c in KB], error=None)
        log.info("dense retrieval ready (%d chunks)", len(KB))
    except Exception as e:  # noqa: BLE001 - optional feature
        _state.update(ready=False, error=f"{type(e).__name__}: {e}")
        log.warning("dense retrieval unavailable: %s", _state["error"])


def warm() -> None:
    """Load model + index in a background thread so the first request is not slow."""
    def run() -> None:
        with _lock:
            if not _state["ready"] and not _state["error"]:
                _load()
    threading.Thread(target=run, daemon=True, name="dense-warm").start()


def status() -> dict:
    return {"ready": _state["ready"], "error": _state["error"], "model": MODEL}


def query(text: str) -> dict[str, float] | None:
    """Cosine similarity (0..1) per chunk_id, or None when dense retrieval is not ready."""
    if not _state["ready"]:
        return None
    emb = _state["model"].encode([text], normalize_embeddings=True, show_progress_bar=False).tolist()
    r = _state["col"].query(query_embeddings=emb, n_results=len(_state["ids"]), include=["distances"])
    return {cid: max(0.0, 1.0 - d) for cid, d in zip(r["ids"][0], r["distances"][0])}
