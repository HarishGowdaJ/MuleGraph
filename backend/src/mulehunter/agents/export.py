"""Alert dossier export (CSV and PDF). Mirrors the browser dossier (web/src/lib/dossier.ts)."""
from __future__ import annotations

import csv
import io
from datetime import datetime, timezone

from ..database.models import Feedback
from .investigate import DISCLAIMER, dur, kb_title


def dossier_csv(b: dict, s, fb: Feedback | None, inv: dict | None) -> str:
    rows = [["section", "key", "value"]]
    r = lambda sec, k, v: rows.append([sec, k, v])  # noqa: E731
    for k in ("alert_id", "dataset_sha256", "model_version", "score", "band"):
        r("alert", k, b[k])
    r("alert", "account", b["target_account"]); r("alert", "interpretation", b["score_interpretation"])
    r("alert", "window_start", b["evaluation_window"]["start"]); r("alert", "window_end", b["evaluation_window"]["end"])
    for k, v in b["activity"].items():
        r("activity", k, v)
    for c in s.components:
        r("component", c["key"], f"{c['value']:.3f} | {c['detail']}")
    for d in b["drivers"]:
        r("driver", d["name"], f"value={d['value']}; z={d['z']}")
    for i, p in enumerate(b["paths"]):
        for j, h in enumerate(p["hops"]):
            r("path", f"p{i + 1}.hop{j + 1}", f"{h['tx']} {h['from']}->{h['to']} {h['amount']} {h['currency']} {datetime.fromtimestamp(h['t'] / 1000, timezone.utc).isoformat()}")
    if inv:
        for i, c in enumerate(inv["report"]["claims"]):
            r("report", f"claim_{i + 1}", c["text"])
        for cid in inv["audit"]["retrieved_chunk_ids"]:
            r("citation", cid, (kb_title(cid) or {}).get("title", ""))
    r("feedback", "disposition", fb.disposition if fb else "UNREVIEWED"); r("feedback", "notes", fb.notes if fb else ""); r("disclaimer", "text", DISCLAIMER)
    buf = io.StringIO()
    csv.writer(buf, lineterminator="\n").writerows(rows)
    return buf.getvalue()


def dossier_pdf(b: dict, s, fb: Feedback | None, inv: dict | None) -> bytes:
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import Paragraph, Preformatted, SimpleDocTemplate, Spacer
    from xml.sax.saxutils import escape as esc

    st = getSampleStyleSheet()
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, title=f"MuleHunter AI - {b['alert_id']}", author="MuleHunter AI")
    mono = st["Code"]
    el = [Paragraph("MuleHunter AI - Alert dossier", st["Title"]), Paragraph(f"Alert {b['alert_id']} | Account {b['target_account']}", st["Normal"]),
          Paragraph(f"Generated {datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')} | Model {b['model_version']}", st["Normal"]),
          Paragraph(f"Dataset SHA-256: {b['dataset_sha256']}", mono), Spacer(1, 8), Paragraph(f"<b>{esc(DISCLAIMER)}</b>", st["Normal"])]
    h = lambda t: el.append(Paragraph(t, st["Heading2"]))  # noqa: E731
    p = lambda t: el.append(Paragraph(esc(t), st["Normal"]))  # noqa: E731
    m = lambda t: el.append(Preformatted(t, mono))  # noqa: E731
    h("1. Score and interpretation"); p(f"Score {b['score']:.3f} ({b['band']} band). {b['score_interpretation']}"); p(b["confidence_note"])
    p(f"Evaluation window: {b['evaluation_window']['start'][:16]} to {b['evaluation_window']['end'][:16]} UTC.")
    a = b["activity"]
    h("2. Activity at evaluation time")
    m(f"inbound   {a['inbound_count']} transfers  USD {a['inbound_usd']:,}  from {a['unique_in']} unique accounts\noutbound  {a['outbound_count']} transfers  USD {a['outbound_usd']:,}  to {a['unique_out']} unique accounts\n"
      f"pass-through ratio {a['pass_through_ratio']}   median holding time {dur(a['median_hold_s'])}")
    h("3. Rule components")
    for c in s.components:
        m(f"{c['label']:<26} {c['value']:.2f}   {c['detail']}")
    h("4. Top feature drivers (z-score vs population)")
    for d in b["drivers"]:
        m(f"{d['name']:<24} value {d['value']!s:<10} z {d['z']}")
    h("5. Supporting time-respecting paths")
    if not b["paths"]:
        p("No chronologically valid path within 2 hours / 3 hops was found.")
    for i, pa in enumerate(b["paths"]):
        p(f"Path {i + 1}: {' -> '.join(pa['accounts'])} (elapsed {dur(pa['elapsedS'])}, flow conservation {pa['flowConservation']:.2f}, rank {pa['rank']:.2f})")
        for hp in pa["hops"]:
            m(f"{hp['tx']}  {hp['from']} -> {hp['to']}  {hp['amount']:,} {hp['currency']}  {datetime.fromtimestamp(hp['t'] / 1000, timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}")
    h("6. Investigation report")
    if inv:
        for i, c in enumerate(inv["report"]["claims"]):
            p(f"{i + 1}. {c['text']}")
        rep = inv["report"]
        p(f"Verified by programmatic claim checker after {rep['retries']} retr{'y' if rep['retries'] == 1 else 'ies'}; {len(rep['removed'])} unsupported sentence(s) removed.")
        h("7. Cited passages (demo knowledge base, paraphrased)")
        for cid in inv["audit"]["retrieved_chunk_ids"]:
            k = kb_title(cid)
            if k:
                p(f"[{k['chunk_id']}] {k['title']} - {k['org']}, {k['date']}, section: {k['section']}")
    else:
        p("No investigation has been run for this alert yet.")
    h("8. Analyst disposition")
    if fb:
        p(f"{fb.disposition} (recorded {fb.created_at.strftime('%Y-%m-%dT%H:%M:%SZ')})"); p(fb.notes or "(no notes)")
    else:
        p("Not yet reviewed.")
    h("Limitations")
    for l in b["limitations"]:
        p("- " + l)
    doc.build(el)
    return buf.getvalue()
