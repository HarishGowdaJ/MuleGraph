import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { F, FEATURE_NAMES, type FeatureTable } from "../../shared/features";
import type { FundPath, TimelineTx } from "../lib/graph.worker";
import { DEFAULT_RULES, bandOf, drivers, evaluate, scoreAll, scoreRow, type RuleConfig, type Scored } from "../../shared/rules";
import { CountUp } from "../components/Primitives";
import { Gate } from "./NetworkView";
import { useRun } from "./RunContext";

type SortKey = "score" | "pass_through" | "median_hold_s" | "fan_symmetry";
const BAND_COL = { high: "var(--crimson)", medium: "var(--amber)", low: "var(--cyan)" } as const;
const fmtHold = (s: number) => (s < 0 ? "—" : s < 120 ? `${Math.round(s)}s` : s < 7200 ? `${Math.round(s / 60)}m` : `${(s / 3600).toFixed(1)}h`);
const PAGE = 12;

export default function AlertsView() {
  const { run, graph, graphInfo, graphState, restore, computedBy, serverAlerts } = useRun();
  const [ft, setFt] = useState<FeatureTable | null>(null), [err, setErr] = useState<string | null>(null);
  const [rules, setRules] = useState<RuleConfig>(DEFAULT_RULES), [showRules, setShowRules] = useState(false);
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: "score", dir: -1 }), [page, setPage] = useState(0), [q, setQ] = useState("");
  const [sp, setSp] = useSearchParams(); const sel = sp.get("alert");
  const tEval = graphInfo?.t1 ?? 0;

  useEffect(() => { if (!graph || !graphInfo) return; let live = true; setFt(null); setErr(null); const t = performance.now(); graph.features(graphInfo.t1).then((f) => { if (live) { setFt(f); void t; } }).catch((e) => live && setErr(String(e.message ?? e))); return () => { live = false; }; }, [graph, graphInfo]);
  const scored = useMemo(() => (ft ? scoreAll(ft, rules) : []), [ft, rules]);
  const alerts = useMemo(() => scored.filter((s) => s.score >= rules.alertThreshold), [scored, rules.alertThreshold]);
  const metrics = useMemo(() => (ft && graphInfo?.hasLabels ? evaluate(ft, scored, rules.alertThreshold) : null), [ft, scored, graphInfo, rules.alertThreshold]);
  const rows = useMemo(() => {
    if (!ft) return []; const nf = FEATURE_NAMES.length; const val = (s: Scored) => (sort.k === "score" ? s.score : ft.data[s.i * nf + F[sort.k]]);
    return alerts.filter((a) => !q || a.id.includes(q.toUpperCase())).sort((a, b) => (val(a) - val(b)) * sort.dir || a.id.localeCompare(b.id));
  }, [alerts, ft, sort, q]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE)), cur = Math.min(page, pages - 1), slice = rows.slice(cur * PAGE, cur * PAGE + PAGE);
  const selScored = useMemo(() => (ft && sel ? (ft.ids.indexOf(sel) >= 0 ? scoreRow(ft, ft.ids.indexOf(sel), rules) : null) : null), [ft, sel, rules]);
  const open = (id: string | null) => setSp(id ? { alert: id } : {}, { replace: true });
  const head = (k: SortKey, label: string) => <th onClick={() => { setSort((s) => ({ k, dir: s.k === k ? (-s.dir as 1 | -1) : -1 })); setPage(0); }} className={"sortable" + (sort.k === k ? " on" : "")}>{label}{sort.k === k ? (sort.dir === -1 ? " ↓" : " ↑") : ""}</th>;

  if (!run) return <Gate title="No dataset loaded" body="Generate or upload a dataset first — alerts are computed from its transactions." cta="Go to Dataset" to="/app/dataset" />;
  if (graphState === "lost") return <Gate title="Graph index not in memory" body={run.source === "generated" ? "The page was reloaded. Rebuild from the same seed (identical hash) to recompute features." : "The page was reloaded. Upload the CSV again to rebuild features."} cta={run.source === "generated" ? "Rebuild from seed" : "Go to Dataset"} to={run.source === "generated" ? undefined : "/app/dataset"} onClick={run.source === "generated" ? restore : undefined} />;

  const set = <K extends keyof RuleConfig>(k: K, v: RuleConfig[K]) => { setRules((r) => ({ ...r, [k]: v })); setPage(0); };
  return (
    <div className="view">
      <div className="view-head"><div><div className="kicker">View 03 · ranked alerts</div><h1>Alerts</h1><p className="lead" style={{ fontSize: ".98rem" }}>Accounts ranked by the transparent E1 rule engine over {FEATURE_NAMES.length} leakage-free features. Scores flag anomalous flow patterns — they are not probabilities and not findings of wrongdoing.</p></div>
        <button className="btn btn-ghost" onClick={() => setShowRules((v) => !v)}>{showRules ? "Hide" : "Tune"} rules ⚙</button></div>

      <AnimatePresence>{showRules && (
        <motion.div className="card rules" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
          <div className="rule-grid">
            <Slider label="Min unique senders" v={rules.minUniqueIn} min={1} max={6} onChange={(v) => set("minUniqueIn", v)} />
            <Slider label="Min unique recipients" v={rules.minUniqueOut} min={1} max={6} onChange={(v) => set("minUniqueOut", v)} />
            <Slider label="Pass-through lower" v={rules.ptLo} min={0.5} max={1} step={0.01} onChange={(v) => set("ptLo", v)} fmt={(v) => v.toFixed(2)} />
            <Slider label="Pass-through upper" v={rules.ptHi} min={1} max={1.5} step={0.01} onChange={(v) => set("ptHi", v)} fmt={(v) => v.toFixed(2)} />
            <Slider label="Max median hold" v={rules.maxHoldS} min={300} max={21600} step={300} onChange={(v) => set("maxHoldS", v)} fmt={(v) => fmtHold(v)} />
            <Slider label="Alert threshold" v={rules.alertThreshold} min={0.3} max={0.95} step={0.01} onChange={(v) => set("alertThreshold", v)} fmt={(v) => v.toFixed(2)} />
          </div>
          <button className="btn btn-ghost sm" onClick={() => setRules(DEFAULT_RULES)}>Reset to spec baseline</button>
        </motion.div>)}</AnimatePresence>

      {computedBy === "backend" && <div className="engine-note mono" role="status">
        {serverAlerts ? (() => { const same = rules === DEFAULT_RULES || JSON.stringify(rules) === JSON.stringify(DEFAULT_RULES); const top = rows.slice(0, 20).map((a) => `ALT-${run.sha256.slice(0, 6).toUpperCase()}-${a.id.slice(3)}`); const ok = same && ft && serverAlerts.total === alerts.length && top.every((id, k) => id === serverAlerts.ids[k]);
          return <>● Ingest and scoring ran on the backend · <b>{serverAlerts.modelVersion}</b> · {serverAlerts.total} alerts at 0.60{same ? (ft ? (ok ? " · browser result identical ✓" : " · browser result differs ✗") : "") : " · custom rules: re-scored in your browser"}</>; })() : <>● Dataset ingested on the backend · running server-side E1…</>}
      </div>}
      {err && <div className="alert-err mono">✗ {err}</div>}
      {!ft && !err ? <div className="card net-loading mono" style={{ height: 220 }}><span className="spin" />Computing {FEATURE_NAMES.length} features for every account…</div> : ft && (<>
        <div className="tiles" style={{ marginBottom: 16 }}>
          <div className="tile"><div className="tile-num"><CountUp to={alerts.length} /></div><div className="tile-l">alerts at threshold {rules.alertThreshold.toFixed(2)}</div></div>
          <div className="tile"><div className="tile-num" style={{ color: "var(--crimson)" }}><CountUp to={alerts.filter((a) => a.band === "high").length} /></div><div className="tile-l">high band (≥ 0.80)</div></div>
          <div className="tile"><div className="tile-num"><CountUp to={ft.ids.length} /></div><div className="tile-l">accounts scored</div></div>
          <div className="tile"><div className="tile-num mono" style={{ fontSize: "1.2rem" }}>{new Date(tEval).toISOString().slice(0, 16).replace("T", " ")}</div><div className="tile-l">t_eval (UTC) · only edges ≤ t used</div></div>
        </div>
        {metrics && <div className="card evalbox">
          <div className="mono lbl">GROUND-TRUTH EVALUATION · generated data · full period (not the chronological holdout)</div>
          <div className="evalrow mono">
            <div><span>Precision@50</span><b>{metrics.precisionAt50.toFixed(2)}</b></div><div><span>Recall@50</span><b>{metrics.recallAt50.toFixed(2)}</b></div><div><span>Avg precision</span><b>{metrics.ap.toFixed(2)}</b></div>
            <div><span>Flagged mule-labelled</span><b>{metrics.flaggedMule}/{metrics.flagged}</b></div><div><span>Benign hubs flagged</span><b style={{ color: metrics.flaggedBenignHub ? "var(--amber)" : "var(--emerald)" }}>{metrics.flaggedBenignHub}</b></div>
          </div>
          <p className="note mono">Positives are all {metrics.positives} accounts in injected rings (including feeders and sinks, which a pass-through rule cannot see). Labels never enter scoring.</p>
        </div>}

        <div className="alerts-grid">
          <div className="card" style={{ padding: 0, minWidth: 0 }}>
            <div className="tbl-tools"><input className="inp" placeholder="Filter account…" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} aria-label="Filter alerts by account" /><span className="mono lbl" style={{ margin: 0 }}>{rows.length} alerts</span></div>
            <div className="tbl-wrap"><table className="tbl mono alerts-tbl"><thead><tr><th>#</th><th>Alert</th>{head("score", "Score")}<th>Band</th>{head("pass_through", "Pass-thru")}{head("median_hold_s", "Hold")}{head("fan_symmetry", "Fan sym.")}</tr></thead>
              <tbody>{slice.map((s, r) => { const nf = FEATURE_NAMES.length, d = (n: (typeof FEATURE_NAMES)[number]) => ft.data[s.i * nf + F[n]]; return (
                <motion.tr key={s.id} layout initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: r * 0.025 }} className={sel === s.id ? "sel" : ""} onClick={() => open(s.id)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && open(s.id)}>
                  <td style={{ color: "var(--text-3)" }}>{cur * PAGE + r + 1}</td><td><b>{s.id}</b><div className="sub2">{s.rule === "fan_pass_through" ? "fan pass-through" : "relay motif"}</div></td>
                  <td><div className="sbar"><motion.i initial={{ width: 0 }} animate={{ width: s.score * 100 + "%" }} transition={{ duration: 0.7, delay: 0.1 + r * 0.025 }} style={{ background: BAND_COL[s.band] }} /></div>{s.score.toFixed(2)}</td>
                  <td><span className="tag" style={{ color: BAND_COL[s.band], borderColor: "currentColor" }}>{s.band}</span></td><td>{d("pass_through") < 0 ? "—" : d("pass_through").toFixed(2)}</td><td>{fmtHold(d("median_hold_s"))}</td><td>{d("fan_symmetry").toFixed(2)}</td></motion.tr>); })}
                {slice.length === 0 && <tr><td colSpan={7} style={{ padding: 30, textAlign: "center", color: "var(--text-3)" }}>No alerts at this threshold — try lowering it.</td></tr>}</tbody></table></div>
            <div className="pager mono"><button disabled={cur === 0} onClick={() => setPage(cur - 1)}>← prev</button><span>page {cur + 1} / {pages}</span><button disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>next →</button></div>
          </div>
          <AnimatePresence mode="wait">
            {selScored && ft && graph ? <Detail key={selScored.id} computedBy={computedBy} s={selScored} ft={ft} graph={graph} runSha={run.sha256} tEval={tEval} onClose={() => open(null)} />
              : <motion.div key="empty" className="card hint" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}><div className="orbit sm"><i /><i /><b className="mono">⚑</b></div><p>Select an alert to see its score, feature drivers, transaction timeline and time-respecting fund-flow paths.</p></motion.div>}
          </AnimatePresence>
        </div>
      </>)}
    </div>
  );
}

function Slider({ label, v, min, max, step = 1, onChange, fmt }: { label: string; v: number; min: number; max: number; step?: number; onChange: (v: number) => void; fmt?: (v: number) => string }) {
  return <label className="field"><div className="between"><span>{label}</span><b className="mono">{fmt ? fmt(v) : v}</b></div><input type="range" className="scrub sm" min={min} max={max} step={step} value={v} onChange={(e) => onChange(+e.target.value)} style={{ ["--p" as string]: ((v - min) / (max - min)) * 100 + "%" }} /></label>;
}

function Detail({ s, ft, graph, runSha, tEval, onClose, computedBy }: { computedBy: "backend" | "browser" | null; s: Scored; ft: FeatureTable; graph: NonNullable<ReturnType<typeof useRun>["graph"]>; runSha: string; tEval: number; onClose: () => void }) {
  const [paths, setPaths] = useState<FundPath[] | null>(null), [tl, setTl] = useState<TimelineTx[] | null>(null);
  useEffect(() => { let live = true; setPaths(null); setTl(null); graph.paths(s.id, tEval).then((p) => live && setPaths(p)); graph.timeline(s.id, tEval).then((t) => live && setTl(t)); return () => { live = false; }; }, [graph, s.id, tEval]);
  const drv = useMemo(() => drivers(ft, s.i), [ft, s.i]); const nf = FEATURE_NAMES.length, gv = (n: (typeof FEATURE_NAMES)[number]) => ft.data[s.i * nf + F[n]];
  const alertId = `ALT-${runSha.slice(0, 6).toUpperCase()}-${s.id.slice(3)}`;
  const R = 34, C = 2 * Math.PI * R, col = BAND_COL[bandOf(s.score)];
  const support = gv("in_degree") + gv("out_degree");
  return (
    <motion.div className="card detail" initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 30 }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}>
      <div className="between" style={{ alignItems: "flex-start" }}>
        <div><div className="mono lbl">{alertId}</div><h2 className="mono" style={{ fontSize: "1.3rem", color: "var(--cyan)" }}>{s.id}</h2><span className="tag" style={{ color: col, borderColor: "currentColor" }}>{s.band} band</span></div>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <svg viewBox="0 0 80 80" width="76" style={{ rotate: "-90deg" }}><circle cx="40" cy="40" r={R} fill="none" stroke="rgba(148,163,184,.14)" strokeWidth="7" /><motion.circle cx="40" cy="40" r={R} fill="none" stroke={col} strokeWidth="7" strokeLinecap="round" strokeDasharray={C} initial={{ strokeDashoffset: C }} animate={{ strokeDashoffset: C * (1 - s.score) }} transition={{ duration: 1, ease: [0.22, 1, 0.36, 1] }} /><text x="40" y="44" textAnchor="middle" fill={col} style={{ rotate: "90deg", transformOrigin: "40px 40px", font: "700 17px Space Grotesk", stroke: "none" }}>{s.score.toFixed(2)}</text></svg>
          <button className="x" onClick={onClose} aria-label="Close">✕</button></div>
      </div>
      <p className="interp mono">Score {s.score.toFixed(2)} indicates a flow pattern <b>consistent with</b> {s.rule === "fan_pass_through" ? "rapid fan-in/fan-out pass-through" : "a rapid relay or cyclic motif"}. It warrants analyst review; it is not a finding of wrongdoing.</p>

      <h3>Rule components</h3>
      {s.components.map((c, k) => <div key={c.key} className="comp"><div className="between mono"><span>{c.label}</span><b>{c.value.toFixed(2)}</b></div><div className="meter-track"><motion.div className="meter-fill" style={{ background: "linear-gradient(90deg,var(--cyan),var(--violet))" }} initial={{ width: 0 }} animate={{ width: c.value * 100 + "%" }} transition={{ duration: 0.8, delay: k * 0.07 }} /></div><div className="mono ex">{c.detail}</div></div>)}

      <h3>Top feature drivers <span className="mono" style={{ color: "var(--text-3)", fontSize: ".66rem" }}>z-score vs population</span></h3>
      <div className="drv mono">{drv.map((d, k) => <div key={d.name}><span>{d.name}</span><i><motion.b initial={{ width: 0 }} animate={{ width: Math.min(100, Math.max(4, d.z * 10)) + "%" }} transition={{ delay: 0.2 + k * 0.06, duration: 0.7 }} /></i><em>{d.name === "median_hold_s" ? fmtHold(d.value) : d.value.toFixed(2)}</em></div>)}</div>

      <h3>Transaction timeline <span className="mono" style={{ color: "var(--text-3)", fontSize: ".66rem" }}>last {tl?.length ?? 0} · ≤ t_eval</span></h3>
      <Timeline tl={tl} />

      <h3>Time-respecting fund-flow paths</h3>
      {!paths ? <div className="mono note"><span className="spin" style={{ width: 10, height: 10, marginRight: 8 }} />searching…</div> : paths.length === 0 ? <p className="mono note">No chronologically valid path ≤ 2 h / 3 hops with plausible amounts was found for this account.</p> :
        paths.slice(0, 3).map((p, k) => (
          <motion.div key={k} className="fpath" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: k * 0.12 }}>
            <div className="fp-chain mono">{p.accounts.map((a, i) => <span key={i} className="fp-n"><b style={{ color: a === s.id ? "var(--amber)" : "var(--text-1)" }}>{a}</b>{i < p.accounts.length - 1 && <motion.em initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ delay: 0.3 + i * 0.2 }}>→</motion.em>}</span>)}</div>
            <div className="fp-hops mono">{p.hops.map((h) => <div key={h.tx}><span>{h.tx}</span><b>{h.amount.toLocaleString()} {h.currency}</b><em>{new Date(h.t).toISOString().slice(11, 19)}</em></div>)}</div>
            <div className="fp-meta mono"><span>elapsed {fmtHold(p.elapsedS)}</span><span>flow conservation {p.flowConservation.toFixed(2)}</span><span>rank {p.rank.toFixed(2)}</span></div>
          </motion.div>))}

      <h3>Uncertainty &amp; limitations</h3>
      <ul className="lim mono"><li>Rule-based score from {support} transfers; not a calibrated probability.</li><li>Synthetic data only; thresholds are illustrative and tunable.</li><li>Busy legitimate hubs (e.g. merchant settlement) can resemble pass-through.</li><li>Dataset SHA-256 <code>{runSha.slice(0, 12)}…</code> · rules E1 v0 · seed 42.</li></ul>
      <div className="chip-row"><Link className="btn btn-primary sm" to={`/app/copilot?alert=${s.id}`}>Investigate ✦</Link>{computedBy === "backend" && <><a className="btn btn-ghost sm" href={`/api/v1/alerts/${alertId}/export?format=pdf`} download>Server PDF ⤓</a><a className="btn btn-ghost sm" href={`/api/v1/alerts/${alertId}/export?format=csv`} download>Server CSV ⤓</a></>}<Link className="btn btn-ghost sm" to={`/app/network?account=${s.id}`}>Open in network ◉</Link></div>
    </motion.div>
  );
}

function Timeline({ tl }: { tl: TimelineTx[] | null }) {
  if (!tl) return <div className="mono note">loading…</div>; if (!tl.length) return <div className="mono note">No transactions.</div>;
  const W = 520, Hh = 150, t0 = tl[0].t, t1 = tl[tl.length - 1].t, span = Math.max(1, t1 - t0), x = (t: number) => 14 + ((t - t0) / span) * (W - 28), r = (u: number) => 3 + Math.min(6, Math.log10(1 + u) * 1.3);
  return (
    <svg viewBox={`0 0 ${W} ${Hh}`} className="tlsvg" role="img" aria-label="Transaction timeline">
      <line x1="0" x2={W} y1={Hh / 2} y2={Hh / 2} stroke="rgba(148,163,184,.25)" /><text x="6" y="14" className="tl-l">IN</text><text x="6" y={Hh - 6} className="tl-l">OUT</text>
      {tl.map((t, i) => (<motion.g key={t.id} initial={{ opacity: 0, scale: 0 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: Math.min(0.9, i * 0.012), type: "spring", stiffness: 300, damping: 18 }} style={{ transformOrigin: `${x(t.t)}px ${t.dir === "in" ? Hh * 0.28 : Hh * 0.72}px` }}>
        <title>{`${t.id} · ${t.dir === "in" ? "from" : "to"} ${t.counterparty} · ${t.amount.toLocaleString()} ${t.currency} · ${new Date(t.t).toISOString().replace("T", " ").slice(0, 19)}`}</title>
        <line x1={x(t.t)} x2={x(t.t)} y1={Hh / 2} y2={t.dir === "in" ? Hh * 0.28 : Hh * 0.72} stroke={t.dir === "in" ? "#00f0ff" : "#ff3b5c"} strokeOpacity=".4" />
        <circle cx={x(t.t)} cy={t.dir === "in" ? Hh * 0.28 : Hh * 0.72} r={r(t.usd)} fill={t.dir === "in" ? "#00f0ff" : "#ff3b5c"} fillOpacity=".85" /></motion.g>))}
      <text x="14" y={Hh / 2 - 4} className="tl-l">{new Date(t0).toISOString().slice(5, 16).replace("T", " ")}</text><text x={W - 14} y={Hh / 2 - 4} textAnchor="end" className="tl-l">{new Date(t1).toISOString().slice(5, 16).replace("T", " ")}</text>
    </svg>
  );
}
