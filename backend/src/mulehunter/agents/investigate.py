"""Seven-node investigation workflow with a programmatic claim verifier (port of web/shared/investigate.ts).

intake -> evidence -> retrieval -> synthesis -> verifier -> revise_or_finish (<=2 retries) -> finalize.
Drafting is done by an optional free-tier LLM (llm/router.py, local backend only) and falls back to the template drafter; the verifier (IDs, numbers incl. figures in prose, banned terms),
retry-with-errors and sentence-removal logic are the real safeguards and apply to both. The LLM is never the classifier and never a source of facts.
"""
from __future__ import annotations

import hashlib
import json
import math
import re
import time
from datetime import datetime, timezone

from ..graph.features import F, FeatureTable
from ..rag.retrieval import CAVEAT, KB, retrieve
from ..scoring.e1 import Scored, band_of, drivers

DISCLAIMER = "Synthetic data only. This report describes anomalous transaction patterns and is not a finding of wrongdoing. Human analyst review is required before any action."
BANNED = re.compile(r"\b(guilty|criminal|launderer|launderers|fraudster|culprit|convicted|crook)\b", re.I)
MODES = ("clean", "hallucinate_once", "hallucinate_persistent")
ID_ACC, ID_TX, ID_CH = re.compile(r"\bACC\d{5}\b"), re.compile(r"\bTX\d{7}\b"), re.compile(r"\bKB-[A-Z]+-\d{3}\b")


def rnd(x: float, d: int) -> float:
    m = 10 ** d
    return math.floor(x * m + 0.5) / m


def usd(n: float) -> str:
    return "$" + f"{math.floor(n + 0.5):,}"


def dur(s: float) -> str:
    return "n/a" if s < 0 else "under a second" if s < 1 else f"{round(s)} seconds" if s < 120 else f"{round(s / 60)} minutes" if s < 7200 else f"{s / 3600:.1f} hours"


def _iso(ms: float) -> str:
    return datetime.fromtimestamp(ms / 1000, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.") + f"{int(ms) % 1000:03d}Z"


def build_evidence(ft: FeatureTable, s: Scored, sha: str, paths: list[dict], tl: list[dict], model_version: str) -> dict:
    g = lambda n: float(ft.data[s.i, F[n]])  # noqa: E731
    out: dict[str, float] = {}
    for t in tl:
        if t["dir"] == "out":
            out[t["counterparty"]] = out.get(t["counterparty"], 0) + t["usd"]
    accts = {s.id} | {t["counterparty"] for t in tl} | {a for p in paths for a in p["accounts"]}
    txs = {t["id"] for t in tl} | {h["tx"] for p in paths for h in p["hops"]}
    return {
        "alert_id": f"ALT-{sha[:6].upper()}-{s.id[3:]}", "dataset_sha256": sha, "model_version": model_version, "target_account": s.id,
        "score": rnd(s.score, 3), "band": s.band, "score_interpretation": "Rule-based anomaly indicator in [0,1]; not a probability and not a finding of wrongdoing.",
        "confidence_note": f"Based on {int(g('in_degree') + g('out_degree'))} transfers visible at the evaluation time.",
        "evaluation_window": {"start": _iso(tl[0]["t"]) if tl else "", "end": _iso(ft.t_eval)},
        "activity": {"inbound_count": int(g("in_degree")), "outbound_count": int(g("out_degree")), "inbound_usd": rnd(g("in_sum_usd"), 2), "outbound_usd": rnd(g("out_sum_usd"), 2),
                     "unique_in": int(g("unique_in")), "unique_out": int(g("unique_out")), "pass_through_ratio": rnd(g("pass_through"), 3), "median_hold_s": math.floor(g("median_hold_s") + 0.5)},
        "drivers": [{"name": d["name"], "value": rnd(d["value"], 3), "z": rnd(d["z"], 2)} for d in drivers(ft, s.i, 5)],
        "paths": paths[:3],
        "counterparties_out": [{"account": a, "usd": rnd(u, 2)} for a, u in sorted(out.items(), key=lambda kv: -kv[1])[:5]],
        "subgraph_nodes": sorted(accts), "allowed_tx": sorted(txs), "allowed_accounts": sorted(accts),
        "limitations": ["Synthetic data.", "Rule-based score, not calibrated.", "Legitimate hubs may resemble pass-through patterns.", "Counts reflect only transfers at or before the evaluation time."],
    }


def bundle_hash(b: dict) -> str:
    return hashlib.sha256(json.dumps(b, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def query_for(b: dict, question: str) -> str:
    a = b["activity"]
    return " ".join([question, "fan-in fan-out funnel aggregation" if a["unique_in"] >= 3 and a["unique_out"] >= 3 else "", "pass-through forwarding" if a["pass_through_ratio"] >= 0.8 else "",
                     "rapid movement short holding time" if 0 <= a["median_hold_s"] < 3600 else "", "layering chain intermediary" if any(len(p["accounts"]) >= 4 for p in b["paths"]) else "",
                     "circular cyclic round-trip" if any(d["name"] == "three_cycles_24h" for d in b["drivers"]) else "", "money mule accounts receive and forward funds quickly"])


def synthesize(b: dict, passages: list[dict], question: str, mode: str, attempt: int) -> list[dict]:
    a, claims, q = b["activity"], [], question.lower()
    claims.append({"kind": "activity", "text": f"Account {b['target_account']} received {a['inbound_count']} inbound transfers totalling {usd(a['inbound_usd'])} from {a['unique_in']} unique accounts and sent {a['outbound_count']} outbound transfers totalling {usd(a['outbound_usd'])} to {a['unique_out']} unique accounts, up to {b['evaluation_window']['end'][:16].replace('T', ' ')} UTC.",
                   "numbers": [{"key": k, "value": a[k]} for k in ("inbound_count", "inbound_usd", "outbound_count", "outbound_usd", "unique_in", "unique_out")]})
    claims.append({"kind": "timing", "text": f"For {b['target_account']}, the pass-through ratio is {a['pass_through_ratio']:.2f} and the median holding time is {dur(a['median_hold_s'])}, which is consistent with rapid forwarding of received funds.",
                   "numbers": [{"key": "pass_through_ratio", "value": a["pass_through_ratio"]}, {"key": "median_hold_s", "value": a["median_hold_s"]}]})
    if b["paths"]:
        p = b["paths"][0]
        claims.append({"kind": "path", "text": f"A chronologically valid path {' → '.join(p['accounts'])} ({', '.join(h['tx'] for h in p['hops'])}) moved funds within {dur(p['elapsedS'])} with a flow-conservation ratio of {p['flowConservation']:.2f}.",
                       "numbers": [{"key": "flow_conservation", "value": rnd(p["flowConservation"], 2)}]})
    if re.search(r"who|receiv|where|recipient|destination|beneficiar", q) and b["counterparties_out"]:
        cps = b["counterparties_out"][:3]
        claims.append({"kind": "recipients", "text": "The largest outbound recipients were " + ", ".join(f"{c['account']} ({usd(c['usd'])})" for c in cps) + ".", "numbers": [{"key": f"out_usd_{i}", "value": c["usd"]} for i, c in enumerate(cps)]})
    main = next((p["chunk"]["chunk_id"] for p in passages if p.get("role") != "limits"), None)
    ctx = next((x for x in passages if x.get("role") == "limits"), None)
    if main:
        claims.append({"kind": "typology", "text": f"Public guidance on mule-account indicators is excerpted in [{main}]; it describes patterns and does not establish anything about this account, which warrants analyst review.", "numbers": []})
    claims.append({"kind": "score", "text": f"The E1 rule score is {b['score']:.2f} ({band_of(b['score'])} band); it is an anomaly indicator, not a finding about the account holder.", "numbers": [{"key": "score", "value": b["score"]}]})
    if ctx:
        claims.append({"kind": "limits", "text": f"No single red flag is conclusive [{ctx['chunk']['chunk_id']}]. Busy legitimate accounts such as payroll or merchant settlement can look similar, so business context should be checked before escalation.", "numbers": []})
    if mode == "hallucinate_persistent" or (mode == "hallucinate_once" and attempt == 0):  # simulated model failures to demonstrate verification
        claims[2:2] = [{"kind": "hallucination", "text": "The funds were also sent to ACC99999 in TX9999999, so the holder is a known launderer.", "numbers": []},
                       {"kind": "hallucination", "text": f"The pass-through ratio is {a['pass_through_ratio'] + 0.43:.2f}, the highest in the dataset.", "numbers": [{"key": "pass_through_ratio", "value": rnd(a["pass_through_ratio"] + 0.43, 2)}]}]
    return claims


def _expected(b: dict, key: str):
    a = b["activity"]
    m = {**{k: a[k] for k in ("inbound_count", "inbound_usd", "outbound_count", "outbound_usd", "unique_in", "unique_out", "pass_through_ratio", "median_hold_s")}, "score": b["score"],
         "flow_conservation": rnd(b["paths"][0]["flowConservation"], 2) if b["paths"] else None}
    o = re.fullmatch(r"out_usd_(\d)", key)
    if o:
        i = int(o.group(1))
        return b["counterparties_out"][i]["usd"] if i < len(b["counterparties_out"]) else None
    return m.get(key)


_NUM = re.compile(r"\d[\d,]*\.?\d*")


def _allowed_numbers(b: dict) -> list[float]:
    vals: list[float] = []

    def walk(x) -> None:
        if isinstance(x, bool):
            return
        if isinstance(x, (int, float)):
            vals.append(float(x))
        elif isinstance(x, dict):
            for k, v in x.items():
                if k not in ("allowed_tx", "allowed_accounts", "subgraph_nodes"):
                    walk(v)
        elif isinstance(x, (list, tuple)):
            for v in x:
                walk(v)

    walk({k: b[k] for k in ("score", "activity", "drivers", "paths", "counterparties_out")})
    ex = list(vals)
    for v in ex:                                   # numbers as the report formats them: $1,234 / 2.5 hours / 90 minutes / 2 dp
        vals += [float(math.floor(v + 0.5)), round(v, 1), round(v, 2), v / 60, round(v / 60), v / 3600, round(v / 3600, 1), round(v / 86400, 1)]
    a = b["activity"]
    vals += [a["unique_in"] + a["unique_out"], len(b["paths"]), *[len(p["accounts"]) for p in b["paths"]], *[len(p["hops"]) for p in b["paths"]]]
    return vals


def text_number_errors(text: str, allowed: list[float]) -> list[str]:
    """Every figure written in prose must trace to the evidence bundle (IDs, chunk ids and timestamps are removed first). Used for LLM drafts."""
    t = ID_CH.sub(" ", ID_TX.sub(" ", ID_ACC.sub(" ", text)))
    t = re.sub(r"\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}:\d{2}\b", " ", t)
    t = re.sub(r"\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:,?\s+\d{4})?\b|\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?(?:,?\s+\d{4})?\b", " ", t, flags=re.I)
    errs = []
    for m in _NUM.findall(t):
        try:
            v = float(m.replace(",", "").rstrip("."))
        except ValueError:
            continue
        if v in (0.0, 1.0, 2.0, 3.0) and "$" not in t:      # small ordinals/words like "two hops"; money and measurements are still checked
            continue
        if not any(abs(v - x) <= max(0.011, abs(x) * 0.005) for x in allowed):
            errs.append(f"number {m} in text does not appear in the evidence")
    return errs


# --- wording checks for LLM drafts (deterministic; the model is never trusted to police its own phrasing) --------------------------------------
OVERREACH = re.compile(r"\b(illicit|organi[sz]ed|schemes?|crimes?|criminals?|launder\w*|evad\w*|deliberat\w*|intentional\w*|conceal\w*|obfuscat\w*|fraud\w*|hierarch\w*|syndicates?|cross-border|offenders?)\b", re.I)
INTERPRET = re.compile(r"\b(indicat(?:es|ing|ive)|suggest(?:s|ing)|impl(?:y|ies|ying)|prov(?:es|ing)|demonstrat\w+|reveal(?:s|ing)|clearly|obviously|likely|probably|exhibits?|aligns?|matches|characteristic(?:s)? of)\b", re.I)
NO_TREND = re.compile(r"\b(burst|surge|spike|sudden\w*|recent\w*|unusual\w*|abnormal\w*|escalat\w*|growing|increasing)\b", re.I)
CAVEAT_RX = re.compile(r"no single|not (?:necessarily )?(?:conclusive|indicative|determinative)|in isolation|context|alone", re.I)
GENERIC = set("account accounts funds fund money mule mules transfer transfers transaction transactions public guidance described describes describe pattern patterns activity analyst review human reviewed also which that this these those their there about after before between within through other such often more most some many being have has were with from into than then they them only over under while where when would could should".split())


def _stems(text: str) -> set[str]:
    t = ID_CH.sub(" ", ID_TX.sub(" ", ID_ACC.sub(" ", text.lower())))
    return {w[:5] for w in re.findall(r"[a-z][a-z-]{3,}", t) if w not in GENERIC}


def wording_errors(c: dict, b: dict, ptext: dict[str, str]) -> list[str]:
    t, e = c["text"], []
    own = " ".join(ptext.get(cid, "") for cid in ID_CH.findall(t)).lower() if c["kind"] == "typology" else ""   # a typology claim may use a word its cited passage really uses
    m = next((x for x in OVERREACH.finditer(t) if x.group(0).lower() not in own), None)
    if m:
        e.append(f"overreaching term “{m.group(0)}” is not supported by the evidence")
    m = INTERPRET.search(t)
    if m and c["kind"] != "score":
        e.append(f"interpretive wording “{m.group(0)}”: state the measurement and let the analyst interpret it")
    m = NO_TREND.search(t)
    if m:
        e.append(f"“{m.group(0)}” asserts a trend that the evidence does not contain")
    if re.search(r"\b(rapid\w*|quick\w*|fast|immediate\w*)\b", t, re.I) and not (0 <= b["activity"]["median_hold_s"] <= 3600):
        e.append("claims rapid movement but the median holding time is over an hour")
    cited = ID_CH.findall(t)
    if t.count("KB-") != len(re.findall(r"\[KB-[A-Z]+-\d{3}\]", t)):
        e.append("citations must be written exactly as [KB-XXX-000]")
    if c["kind"] == "typology":
        if ID_ACC.search(t) or ID_TX.search(t) or re.search(r"\b(this|the) account\b", t, re.I):
            e.append("a typology claim must describe the guidance only; it must not say that an account matches it")
        for cid in cited:
            body = _stems(ptext.get(cid, ""))
            claim = _stems(t)
            if claim and len(claim & body) / len(claim) < 0.5:
                e.append(f"{cid} does not say this: only {len(claim & body)} of {len(claim)} distinctive words appear in the cited passage")
    if c["kind"] == "limits" and cited and not CAVEAT_RX.search(t):
        e.append("the cited passage supports 'no single indicator is conclusive', not this statement")
    return e


def verify(claims: list[dict], b: dict, passages: list[dict], strict_text: bool = False) -> dict:
    accs, txs, chs = set(b["allowed_accounts"]), set(b["allowed_tx"]), {p["chunk"]["chunk_id"] for p in passages}
    checks, allerr = [], []
    allowed = _allowed_numbers(b) if strict_text else []
    ptext = {p["chunk"]["chunk_id"]: p["chunk"]["text"] for p in passages}
    for i, c in enumerate(claims):
        e = (text_number_errors(c["text"], allowed) + wording_errors(c, b, ptext)) if strict_text else []
        e += [f"unknown account {x}" for x in ID_ACC.findall(c["text"]) if x not in accs]
        e += [f"unknown transaction {x}" for x in ID_TX.findall(c["text"]) if x not in txs]
        e += [f"chunk {x} was not retrieved" for x in ID_CH.findall(c["text"]) if x not in chs]
        bw = BANNED.search(c["text"])
        if bw:
            e.append(f"banned term “{bw.group(0)}”")
        for n in c["numbers"]:
            x = _expected(b, n["key"])
            if x is None or abs(x - n["value"]) > max(0.011, abs(x) * 0.005):
                e.append(f"{n['key']}={n['value']} does not match evidence" + ("" if x is None else f" ({x})"))
        if c["kind"] not in ("limits", "score") and not (ID_ACC.search(c["text"]) or ID_TX.search(c["text"]) or ID_CH.search(c["text"])):
            e.append("no citation to an account, transaction or chunk")
        allerr += [f"claim {i + 1}: {x}" for x in e]
        checks.append({"ok": not e, "errors": e})
    return {"checks": checks, "errors": allerr, "ok": not allerr}


def run_workflow(b: dict, question: str, mode: str, known_alert_ids: set[str], llm: bool = False) -> dict:
    trace: list[dict] = []

    def ev(node: str, status: str, detail: str) -> None:
        trace.append({"node": node, "status": status, "detail": detail, "t": int(time.time() * 1000)})

    bh = bundle_hash(b)
    ev("intake_node", "start", f"validating {b['alert_id']}")
    if b["alert_id"] not in known_alert_ids:
        ev("intake_node", "error", "alert not found")
        raise LookupError("Alert not found")
    ev("intake_node", "done", "alert exists · question accepted")
    ev("evidence_node", "done", f"{len(b['paths'])} paths · {len(b['allowed_tx'])} transactions · {len(b['drivers'])} drivers · bundle {bh[:10]}…")
    passages = retrieve(query_for(b, question), 4)
    extra = retrieve("no single red flag is conclusive consider context and multiple indicators before reporting suspicious activity", 1, must=CAVEAT)
    if extra and extra[0]["chunk"]["chunk_id"] not in {p["chunk"]["chunk_id"] for p in passages}:
        passages.append({**extra[0], "role": "limits"})
    elif extra:
        passages = [{**p, "role": "limits"} if p["chunk"]["chunk_id"] == extra[0]["chunk"]["chunk_id"] else p for p in passages]
    ev("retrieval_node", "done", ", ".join(f"{p['chunk']['chunk_id']} ({p['score']:.2f})" for p in passages))
    attempt, drafts, vers = 0, [], []
    drafter: dict = {"kind": "template"}
    use_llm = llm and mode == "clean"
    prior: list[str] = []
    llm_t0 = time.time()
    while True:
        ev("synthesis_node", "retry" if attempt else "start", f"redraft {attempt}/2 with verifier errors" if attempt else "drafting structured report")
        draft = None
        if use_llm and time.time() - llm_t0 > 45:
            use_llm = False
            drafter = {"kind": "template", "llm_error": "LLM time budget (45 s) exhausted"}
            ev("synthesis_node", "info", "LLM time budget exhausted → template drafter")
        if use_llm:
            from ..llm.drafter import SYSTEM, build_prompt, parse
            from ..llm.router import LLMError, get_router
            try:
                r = get_router().run(SYSTEM, build_prompt(b, passages, question, prior), parse)
                draft = r.value
                drafter = {"kind": "llm", "provider": r.provider, "model": r.model, "usage": r.usage, "elapsed_ms": r.elapsed_ms, "fallbacks": r.attempts}
                ev("synthesis_node", "info", f"LLM draft by {r.provider}/{r.model}" + (f" after {len(r.attempts)} failed attempt(s)" if r.attempts else ""))
            except LLMError as e:
                use_llm = False
                drafter = {"kind": "template", "llm_error": str(e)[:300]}
                ev("synthesis_node", "info", "LLM unavailable → template drafter: " + str(e)[:160])
        if draft is None:
            draft = synthesize(b, passages, question, mode, attempt)
        drafts.append(draft)
        ev("synthesis_node", "done", f"draft v{attempt + 1} · {len(draft)} claims")
        ver = verify(draft, b, passages, strict_text=drafter["kind"] == "llm")
        vers.append(ver)
        ev("verifier_node", "done" if ver["ok"] else "error", "all claims supported" if ver["ok"] else f"{sum(not c['ok'] for c in ver['checks'])} unsupported claim(s): {'; '.join(ver['errors'][:2])}")
        if ver["ok"]:
            ev("revise_or_finish", "done", "no revision needed")
            break
        if attempt >= 2:
            ev("revise_or_finish", "done", "retries exhausted → removing unsupported sentences")
            break
        prior = ver["errors"]
        attempt += 1
        ev("revise_or_finish", "retry", f"returning to synthesis (retry {attempt}/2)")
    keep = [{**c, "origin": drafter["kind"]} for c, k in zip(draft, ver["checks"]) if k["ok"]]
    removed = [c for c, k in zip(draft, ver["checks"]) if not k["ok"]]
    if drafter["kind"] == "llm":   # repair: a section the LLM could not support is replaced by the fixed, verified template sentence, never left to the model
        have = {c["kind"] for c in keep}
        for tc in synthesize(b, passages, question, "clean", 0):
            if tc["kind"] in ("typology", "limits") and tc["kind"] not in have and verify([tc], b, passages)["ok"]:
                keep.append({**tc, "origin": "template"})
        order = ["activity", "timing", "path", "recipients", "typology", "score", "limits"]
        keep.sort(key=lambda c: order.index(c["kind"]) if c["kind"] in order else 99)
    ev("finalize_node", "done", f"report saved · {len(keep)} claims kept, {len(removed)} removed · disclaimer attached")
    return {"report": {"claims": keep, "removed": removed, "retries": attempt, "verified": True, "disclaimer": DISCLAIMER, "question": question, "drafter": drafter},
            "passages": passages, "verifications": vers, "drafts": drafts,
            "audit": {"alert_id": b["alert_id"], "dataset_sha256": b["dataset_sha256"], "model_version": b["model_version"], "bundle_sha256": bh,
                      "retrieved_chunk_ids": [p["chunk"]["chunk_id"] for p in passages], "trace": trace, "created_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")}}


def kb_title(cid: str) -> dict | None:
    return next((k for k in KB if k["chunk_id"] == cid), None)
