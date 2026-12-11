# Knowledge base sources

The backend retrieval index (`backend/src/mulehunter/rag/kb.json`) holds **verbatim passages** (about 220 words max) from public documents. Each chunk keeps
its title, publisher, date, page (or "web page") and URL, and the report cites chunk IDs such as `KB-FINMULE-004`. The verifier rejects any ID that was not retrieved.

| Code | Document | Publisher | Date | Status |
|---|---|---|---|---|
| FINMULE | Advisory on Imposter Scams and Money Mule Schemes Related to COVID-19 (FIN-2020-A003) | FinCEN | 2020-07-07 | indexed |
| CMLN | Advisory on Chinese Money Laundering Networks | FinCEN | 2025-08 | indexed |
| FCA | Proceeds of fraud: detecting and preventing money mules | UK FCA | (web page, undated in the extract) | indexed |
| PML | Professional Money Laundering | FATF | 2018-07 | indexed |
| CEF | Illicit Financial Flows from Cyber-Enabled Fraud | FATF / Interpol / Egmont | 2023-11 | indexed |

URLs are in `backend/scripts/build_kb.py`. Only passages mentioning mule / layering / structuring / pass-through / red-flag style language are kept.

## Rebuilding
The FATF PDFs are not downloadable by script (fatf-gafi.org returns 403), so they were saved manually into `backend/kb_sources/raw/` as `fatf_pml_2018.pdf` and `fatf_cyber_fraud_2023.pdf`. To rebuild after adding or changing any file there:
```bash
cd /home/aero/mulegraph/backend && . .venv/bin/activate
python -I scripts/build_kb.py kb_sources/raw src/mulehunter/rag/kb.json
```
Then restart the backend. Passages with undecodable characters (PDF ligature loss) or mostly non-text content are dropped rather than repaired.

## Caveats
- Passages are raw extracts: PDF extraction can include footnote numbers or running headers. They are shown as evidence context, not as claims about any account.
- Reuse terms were not individually reviewed. These are public government / regulator publications used here with attribution for a research prototype; check each publisher's terms before redistributing the index.
- The previous paraphrased demo knowledge base is kept at `backend/kb_sources/kb_demo_paraphrased.json`; the browser fallback still uses its own paraphrased demo chunks.
- Retrieval is local-only hybrid: BM25 + MiniLM (all-MiniLM-L6-v2) cosine from a persistent ChromaDB collection in `backend/data/chroma`, which is rebuilt automatically when `kb.json` changes. If the packages or model are unavailable (or `MULEHUNTER_DENSE=0`), it falls back to BM25 + TF-IDF; each retrieved passage records which `method` produced it. `GET /api/v1/capabilities` shows what is available.
