"""Hybrid retrieval over the knowledge base: BM25 + TF-IDF cosine (port of web/shared/kb.ts).

The KB (rag/kb.json) is the project's paraphrased demo content, NOT FATF/FinCEN excerpts. Dense MiniLM/Chroma retrieval arrives with the real KB.
"""
from __future__ import annotations

import json
import math
import re
from collections import Counter
from pathlib import Path

KB: list[dict] = json.loads((Path(__file__).parent / "kb.json").read_text())
STOP = set("the and that with for are can not this from they than such each into its one has have was were which who may but all".split())


def tok(s: str) -> list[str]:
    return [w for w in re.split(r"\s+", re.sub(r"[^a-z0-9\s-]", " ", s.lower())) if len(w) > 2 and w not in STOP]


_DOCS = [tok(c["title"] + " " + c["section"] + " " + c["text"]) for c in KB]
_N = len(_DOCS)
_AVG = sum(len(d) for d in _DOCS) / _N
_DF = Counter(w for d in _DOCS for w in set(d))


def _idf(w: str) -> float:
    n = _DF.get(w, 0)
    return math.log(1 + (_N - n + 0.5) / (n + 0.5))


CAVEAT = re.compile(r"no single|determinative|not necessarily indicative|in isolation", re.I)


def retrieve(query: str, k: int = 4, must: re.Pattern | None = None) -> list[dict]:
    q = tok(query)
    qs = set(q)
    qv = Counter(q)
    raw = []
    for i, d in enumerate(_DOCS):
        tf = Counter(d)
        bm = sum(_idf(w) * ((tf[w] * 2.5) / (tf[w] + 1.5 * (0.25 + 0.75 * (len(d) / _AVG)))) for w in qs if tf.get(w))
        dot = dn = qn = 0.0
        for w, f in tf.items():
            x = f * _idf(w)
            dn += x * x
            dot += x * (qv.get(w, 0) * _idf(w))
        for w, f in qv.items():
            qn += (f * _idf(w)) ** 2
        raw.append((i, bm, dot / math.sqrt(dn * qn) if dn and qn else 0.0))
    mb, mc = max(max(r[1] for r in raw), 1e-9), max(max(r[2] for r in raw), 1e-9)
    from . import dense
    dn = dense.query(query)           # local-only MiniLM cosine; None -> keyword-only fallback
    if dn is not None:
        md = max(max(dn.values()), 1e-9)
        out = [{"chunk": KB[i], "bm25": b / mb, "cosine": dn[KB[i]["chunk_id"]] / md, "method": "bm25+minilm", "score": 0.5 * (b / mb) + 0.5 * (dn[KB[i]["chunk_id"]] / md)} for i, b, c in raw]
    else:
        out = [{"chunk": KB[i], "bm25": b / mb, "cosine": c / mc, "method": "bm25+tfidf", "score": 0.5 * (b / mb) + 0.5 * (c / mc)} for i, b, c in raw]
    return sorted((o for o in out if o["score"] > 0 and (must is None or must.search(o["chunk"]["text"]))), key=lambda o: -o["score"])[:k]
