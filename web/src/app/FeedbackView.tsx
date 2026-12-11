import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { F, FEATURE_NAMES, type FeatureTable } from "../../shared/features";
import { buildEvidence } from "../../shared/investigate";
import { DEFAULT_RULES, scoreAll, scoreRow } from "../../shared/rules";
import { alertsCsv, dossierCsv, dossierPdf, download } from "../lib/dossier";
import { fbKey, loadFeedback, saveFeedback, type Disposition, type FeedbackRec } from "../lib/feedbackStore";
import { CountUp } from "../components/Primitives";
import { Gate } from "./NetworkView";
import { postJson } from "../lib/api";
import { useRun } from "./RunContext";

const DISP: [Disposition, string, string, string][] = [["TRUE_POSITIVE", "True positive", "var(--crimson)", "✓"], ["FALSE_POSITIVE", "False positive", "var(--emerald)", "✕"], ["NEEDS_REVIEW", "Needs review", "var(--amber)", "?"]];
type Filter = "ALL" | "UNREVIEWED" | Disposition;

export default function FeedbackView() {
  const { run, graph, graphInfo, graphState, restore, computedBy } = useRun();
  const [ft, setFt] = useState<FeatureTable | null>(null), [fb, setFb] = useState<Record<string, FeedbackRec>>(loadFeedback);
  const [sp, setSp] = useSearchParams(), [filter, setFilter] = useState<Filter>("ALL"), [notes, setNotes] = useState(""), [busy, setBusy] = useState<string | null>(null), [toast, setToast] = useState<string | null>(null);
  useEffect(() => { if (!graph || !graphInfo) return; let live = true; graph.features(graphInfo.t1).then((f) => live && setFt(f)); return () => { live = false; }; }, [graph, graphInfo]);
  const alerts = useMemo(() => (ft ? scoreAll(ft, DEFAULT_RULES).filter((s) => s.score >= DEFAULT_RULES.alertThreshold).sort((a, b) => b.score - a.score).slice(0, 60) : []), [ft]);
  const sha = run?.sha256 ?? "", cur = sp.get("alert") ?? alerts[0]?.id ?? "", rec = fb[fbKey(sha, cur)];
  useEffect(() => { setNotes(rec?.notes ?? ""); }, [cur]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = alerts.filter((a) => { const r = fb[fbKey(sha, a.id)]; return filter === "ALL" ? true : filter === "UNREVIEWED" ? !r : r?.disposition === filter; });
  const counts = useMemo(() => { const c = { TRUE_POSITIVE: 0, FALSE_POSITIVE: 0, NEEDS_REVIEW: 0, UNREVIEWED: 0 }; alerts.forEach((a) => { const r = fb[fbKey(sha, a.id)]; c[r?.disposition ?? "UNREVIEWED"]++; }); return c; }, [alerts, fb, sha]);
  const flash = (m: string) => { setToast(m); setTimeout(() => setToast(null), 2200); };

  if (!run) return <Gate title="No dataset loaded" body="Generate or upload a dataset first — feedback is recorded against its alerts." cta="Go to Dataset" to="/app/dataset" />;
  if (graphState === "lost") return <Gate title="Graph index not in memory" body={run.source === "generated" ? "The page was reloaded. Rebuild from the same seed (identical hash)." : "The page was reloaded. Upload the CSV again."} cta={run.source === "generated" ? "Rebuild from seed" : "Go to Dataset"} to={run.source === "generated" ? undefined : "/app/dataset"} onClick={run.source === "generated" ? restore : undefined} />;

  const nf = FEATURE_NAMES.length;
  const push = (d: Disposition, n: string) => { if (computedBy === "backend") postJson(`/alerts/ALT-${sha.slice(0, 6).toUpperCase()}-${cur.slice(3)}/feedback`, { disposition: d, notes: n }).catch(() => { /* kept locally */ }); };
  const save = (d: Disposition) => { if (!cur) return; push(d, notes); const now = new Date().toISOString(), prev = fb[fbKey(sha, cur)]; const next = { ...fb, [fbKey(sha, cur)]: { disposition: d, notes, at: now, history: [...(prev?.history ?? []), { d, at: now }] } }; setFb(next); flash(saveFeedback(next) ? `Saved ${d.replace("_", " ").toLowerCase()}` : "Saved for this session only (storage blocked)"); };
  const saveNotes = () => { if (!rec) return flash("Choose a disposition first"); push(rec.disposition, notes); const next = { ...fb, [fbKey(sha, cur)]: { ...rec, notes, at: new Date().toISOString() } }; setFb(next); saveFeedback(next); flash("Notes saved"); };
  async function exportOne(kind: "pdf" | "csv") {
    if (!graph || !ft || !graphInfo) return; setBusy(kind);
    if (computedBy === "backend") {
      try { const aid = `ALT-${sha.slice(0, 6).toUpperCase()}-${cur.slice(3)}`, r = await fetch(`/api/v1/alerts/${aid}/export?format=${kind}`); if (r.ok) { download(`${aid}.${kind}`, await r.blob(), kind === "pdf" ? "application/pdf" : "text/csv"); flash(`${aid}.${kind} downloaded from the backend`); setBusy(null); return; } } catch { /* fall back to the browser exporter */ }
    }
    try { const i = ft.ids.indexOf(cur), s = scoreRow(ft, i, DEFAULT_RULES), [paths, tl] = await Promise.all([graph.paths(cur, graphInfo.t1), graph.timeline(cur, graphInfo.t1)]), b = buildEvidence({ ft, s, sha, paths, tl }), input = { b, s, fb: fb[fbKey(sha, cur)] };
      if (kind === "pdf") download(`${b.alert_id}.pdf`, dossierPdf(input) as BlobPart, "application/pdf"); else download(`${b.alert_id}.csv`, dossierCsv(input), "text/csv"); flash(`${b.alert_id}.${kind} downloaded`); }
    catch { flash("Export failed"); } finally { setBusy(null); }
  }
  const exportAll = () => { if (!ft) return; download(`alerts_${sha.slice(0, 8)}.csv`, alertsCsv(alerts.map((s) => ({ alert_id: `ALT-${sha.slice(0, 6).toUpperCase()}-${s.id.slice(3)}`, account: s.id, s, pt: ft.data[s.i * nf + F.pass_through], hold: ft.data[s.i * nf + F.median_hold_s], fb: fb[fbKey(sha, s.id)] }))), "text/csv"); flash("alerts.csv downloaded"); };
  const reviewed = counts.TRUE_POSITIVE + counts.FALSE_POSITIVE, sel = ft && cur ? alerts.find((a) => a.id === cur) : undefined;

  return (
    <div className="view">
      <div className="view-head"><div><div className="kicker">View 06 · analyst feedback &amp; export</div><h1>Feedback</h1><p className="lead" style={{ fontSize: ".98rem" }}>Humans make the call. Record a disposition and notes for each alert, then export a PDF or CSV dossier for the case file.</p></div><button className="btn btn-ghost" onClick={exportAll} disabled={!alerts.length}>Export all alerts (CSV)</button></div>
      <div className="note-banner mono">Feedback is stored in this browser only until the backend persists it. Nothing here freezes or blocks any account.</div>
      <div className="tiles" style={{ marginBottom: 16 }}>
        {([["TRUE_POSITIVE", "var(--crimson)"], ["FALSE_POSITIVE", "var(--emerald)"], ["NEEDS_REVIEW", "var(--amber)"], ["UNREVIEWED", "var(--text-2)"]] as const).map(([k, c]) => <div key={k} className="tile"><div className="tile-num" style={{ color: c }}><CountUp to={counts[k]} /></div><div className="tile-l">{k.replace("_", " ").toLowerCase()}</div></div>)}
      </div>
      {reviewed > 0 && <p className="note mono" style={{ marginTop: -6, marginBottom: 14 }}>Analyst-confirmed precision so far: {(counts.TRUE_POSITIVE / reviewed * 100).toFixed(0)}% ({counts.TRUE_POSITIVE}/{reviewed} dispositioned alerts).</p>}
      {!ft ? <div className="card net-loading mono" style={{ height: 200 }}><span className="spin" />Preparing alerts…</div> : (
        <div className="alerts-grid">
          <div className="card" style={{ padding: 0, minWidth: 0 }}>
            <div className="tbl-tools" style={{ flexWrap: "wrap" }}><div className="chip-row">{(["ALL", "UNREVIEWED", "TRUE_POSITIVE", "FALSE_POSITIVE", "NEEDS_REVIEW"] as Filter[]).map((f) => <button key={f} className={"tag chip-btn" + (filter === f ? " on" : "")} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f.replace("_", " ").toLowerCase()}</button>)}</div></div>
            <div className="queue">{list.map((a, i) => { const r = fb[fbKey(sha, a.id)], d = DISP.find((x) => x[0] === r?.disposition); return (
              <motion.button key={a.id} layout initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: Math.min(i, 12) * 0.02 }} className={"q-item" + (cur === a.id ? " sel" : "")} onClick={() => setSp({ alert: a.id }, { replace: true })}>
                <b className="mono">{a.id}</b><span className="mono sc">{a.score.toFixed(2)}</span>
                <span className="q-state mono" style={{ color: d?.[2] ?? "var(--text-3)" }}>{d ? `${d[3]} ${d[1]}` : "unreviewed"}</span></motion.button>); })}
              {list.length === 0 && <p className="mono note" style={{ padding: 20 }}>No alerts in this filter.</p>}</div>
          </div>
          <AnimatePresence mode="wait">
            {sel ? <motion.div key={sel.id} className="card detail" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }}>
              <div className="mono lbl">ALT-{sha.slice(0, 6).toUpperCase()}-{sel.id.slice(3)}</div><h2 className="mono" style={{ color: "var(--cyan)", fontSize: "1.3rem" }}>{sel.id}</h2>
              <div className="kv mono"><div><span>score</span><b>{sel.score.toFixed(2)} · {sel.band}</b></div><div><span>rule</span><b>{sel.rule.replace(/_/g, " ")}</b></div><div><span>pass-through</span><b>{ft.data[sel.i * nf + F.pass_through].toFixed(2)}</b></div><div><span>unique in / out</span><b>{ft.data[sel.i * nf + F.unique_in]} / {ft.data[sel.i * nf + F.unique_out]}</b></div></div>
              <h3>Disposition</h3>
              <div className="disp">{DISP.map(([k, l, c, ic]) => <motion.button key={k} whileHover={{ y: -3 }} whileTap={{ scale: 0.94 }} aria-pressed={rec?.disposition === k} className={"d-btn" + (rec?.disposition === k ? " on" : "")} style={{ ["--c" as string]: c }} onClick={() => save(k)}><i>{ic}</i>{l}</motion.button>)}</div>
              <h3>Notes</h3><textarea className="inp notes" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Reasoning, checks performed, next steps…" aria-label="Analyst notes" />
              <div className="chip-row" style={{ marginTop: 10 }}><button className="btn btn-ghost sm" onClick={saveNotes}>Save notes</button>{rec && <span className="mono note" style={{ margin: 0, alignSelf: "center" }}>last saved {rec.at.slice(0, 16).replace("T", " ")} UTC · {rec.history.length} change{rec.history.length === 1 ? "" : "s"}</span>}</div>
              <h3>Export dossier</h3>
              <div className="chip-row"><button className="btn btn-primary sm" disabled={!!busy} onClick={() => exportOne("pdf")}>{busy === "pdf" ? <><span className="spin" />Building…</> : "⬇ PDF dossier"}</button><button className="btn btn-ghost sm" disabled={!!busy} onClick={() => exportOne("csv")}>{busy === "csv" ? "Building…" : "⬇ CSV dossier"}</button></div>
              <p className="note mono">Dossiers include the score, drivers, paths, the latest verified investigation report (if run), citations, your disposition and the human-review disclaimer.</p>
            </motion.div> : <motion.div key="empty" className="card hint" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}><p>Select an alert from the queue.</p></motion.div>}
          </AnimatePresence>
        </div>)}
      <AnimatePresence>{toast && <motion.div role="status" aria-live="polite" className="toast mono" initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 30 }}>{toast}</motion.div>}</AnimatePresence>
    </div>
  );
}
