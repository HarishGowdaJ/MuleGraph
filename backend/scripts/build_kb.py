"""Build rag/kb.json from public documents in kb_sources/raw (PDF or saved HTML).

  python -I scripts/build_kb.py kb_sources/raw src/mulehunter/rag/kb.json

Chunks are verbatim passages (<= ~220 words) from the source, tagged with title, publisher, date, page and URL. Only passages that mention mule /
layering / structuring / pass-through / red-flag style language are kept, to keep retrieval focused (documented in docs/KB_SOURCES.md).
"""
import html
import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

from pypdf import PdfReader

SOURCES = {
    "fincen_mule_2020.pdf": dict(code="FINMULE", title="FinCEN Advisory on Imposter Scams and Money Mule Schemes Related to COVID-19", org="FinCEN (US Treasury)", date="2020-07-07",
                                 url="https://www.fincen.gov/system/files/advisory/2020-07-07/Advisory_%20Imposter_and_Money_Mule_COVID_19_508_FINAL.pdf"),
    "fincen_cmln_2025.pdf": dict(code="CMLN", title="FinCEN Advisory on Chinese Money Laundering Networks", org="FinCEN (US Treasury)", date="2025-08",
                                 url="https://www.fincen.gov/system/files/2025-08/FinCEN-Advisory-CMLN-508.pdf"),
    "fca_mules.html": dict(code="FCA", title="Proceeds of fraud: detecting and preventing money mules", org="UK Financial Conduct Authority", date="",
                           url="https://www.fca.org.uk/publications/multi-firm-reviews/proceeds-fraud-detecting-preventing-money-mules"),
    "fatf_pml_2018.pdf": dict(code="PML", title="FATF Professional Money Laundering", org="FATF", date="2018-07",
                              url="https://www.fatf-gafi.org/content/dam/fatf-gafi/reports/Professional-Money-Laundering.pdf.coredownload.pdf"),
    "fatf_cyber_fraud_2023.pdf": dict(code="CEF", title="FATF Illicit Financial Flows from Cyber-Enabled Fraud", org="FATF / Interpol / Egmont Group", date="2023-11",
                                      url="https://www.fatf-gafi.org/content/dam/fatf-gafi/reports/Illicit-financial-flows-cyber-enabled-fraud.pdf"),
}
KEEP = re.compile(r"\bmules?\b|layering|smurf|structur|pass[- ]through|funnel|red flags?|rapid|in-and-out|rapidly|immediately (?:transfer|withdraw|wire)", re.I)
BOILER = re.compile(r"skip to main content|accept (?:all )?cookies|print this page|share this page|back to top", re.I)
MAXW, MINW = 220, 40


class Text(HTMLParser):
    def __init__(self):
        super().__init__()
        self.out, self.skip, self.buf = [], 0, []

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "nav", "header", "footer", "noscript", "svg", "form"):
            self.skip += 1

    def handle_endtag(self, tag):
        if tag in ("script", "style", "nav", "header", "footer", "noscript", "svg", "form"):
            self.skip = max(0, self.skip - 1)
        if tag in ("p", "li", "h1", "h2", "h3", "h4", "div", "tr"):
            t = " ".join("".join(self.buf).split())
            if t:
                self.out.append(t)
            self.buf = []

    def handle_data(self, d):
        if not self.skip:
            self.buf.append(d)


def pdf_paras(path: Path) -> list[tuple[str, str]]:
    out = []
    for n, page in enumerate(PdfReader(str(path)).pages, 1):
        txt = (page.extract_text() or "").replace("­", "")
        txt = re.sub(r"(\w)-\n(\w)", r"\1\2", txt)
        flat = " ".join(txt.split())
        for sent in re.split(r"(?<=[.!?])\s+(?=[A-Z•●▪])", flat):   # sentence units; chunk() regroups them into <= MAXW-word passages
            if len(sent.split()) >= 4:
                out.append((f"p. {n}", sent))
    return out


def html_paras(path: Path) -> list[tuple[str, str]]:
    t = Text()
    t.feed(path.read_text(encoding="utf-8", errors="replace"))
    seen, out = set(), []
    for p in t.out:
        p = html.unescape(p)
        if len(p.split()) >= 6 and p not in seen:
            seen.add(p); out.append(("web page", p))
    return out


def clean_enough(c: str) -> bool:
    """Drop passages with undecodable characters (PDF ligature loss) or mostly non-text content (tables of contents, diagrams): quoted text must stay verbatim and readable."""
    return "\ufffd" not in c and sum(ch.isalpha() for ch in c) / len(c) >= 0.75


def chunk(paras: list[tuple[str, str]]) -> list[tuple[str, str]]:
    chunks, cur, cw, loc = [], [], 0, ""
    for where, p in paras:
        w = len(p.split())
        if cur and cw + w > MAXW:
            chunks.append((loc, " ".join(cur))); cur, cw = [], 0
        if not cur:
            loc = where
        cur.append(p); cw += w
    if cur:
        chunks.append((loc, " ".join(cur)))
    return [(l, c) for l, c in chunks if len(c.split()) >= MINW and KEEP.search(c) and not BOILER.search(c) and clean_enough(c)]


def main(raw: Path, out: Path):
    kb, report = [], []
    for fn, meta in SOURCES.items():
        f = raw / fn
        if not f.exists():
            report.append(f"{fn}: not present, skipped"); continue
        paras = pdf_paras(f) if fn.endswith(".pdf") else html_paras(f)
        cs = chunk(paras)
        for i, (loc, text) in enumerate(cs[:999], 1):
            kb.append({"chunk_id": f"KB-{meta['code']}-{i:03d}", "title": meta["title"], "org": meta["org"], "date": meta["date"], "section": loc, "url": meta["url"], "text": text})
        report.append(f"{fn}: {len(paras)} paragraphs -> {len(cs)} kept chunks")
    out.write_text(json.dumps(kb, indent=1, ensure_ascii=False))
    print("\n".join(report)); print("total chunks", len(kb))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
