import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import type { BenchResult } from "../lib/graph.worker";
import type { ModelResult } from "../../shared/benchmark";
import { CountUp } from "../components/Primitives";
import { Gate } from "./NetworkView";
import { pollMetrics as poll } from "../lib/api";
import { useRun } from "./RunContext";

const COL: Record<string, string> = { E2x: "#34d399", E3: "#f472b6", E3g: "#e879f9", E4: "#facc15", E1: "#ff9f1c", E2: "#00f0ff", E2u: "#38bdf8", E5a: "#ff3b5c", E5b: "#fb7185", E5c: "#8b5cf6", E5d: "#a78bfa" };
const COLS = [["prAuc", "PR-AUC", 1], ["rocAuc", "ROC-AUC", 1], ["p50", "P@50", 1], ["r50", "R@50", 1], ["ece", "ECE", -1], ["fpHubs", "Hub FPs", -1]] as const;
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

export default function BenchmarksView() {
  const { run, graph, graphState, restore, computedBy } = useRun();
  const [onBackend, setOnBackend] = useState(false);
  const [res, setRes] = useState<BenchResult | null>(null), [err, setErr] = useState<string | null>(null), [sel, setSel] = useState<string[]>(["E1", "E2"]), [hover, setHover] = useState<string | null>(null);
  useEffect(() => { if (!graph || !run) return; let live = true; setRes(null); setErr(null); setOnBackend(false);
    const local = () => graph.benchmark();
    (computedBy === "backend" ? poll(run.runId, () => live).then((r) => { if (live) setOnBackend(true); return r; }).catch(() => local()) : local()).then((r) => live && setRes(r)).catch((e) => live && setErr(String(e.message ?? e))); return () => { live = false; }; }, [graph, run, computedBy]);

  if (!run) return <Gate title="No dataset loaded" body="Generate a dataset first — benchmarks need ground-truth labels, which only generated data carries." cta="Go to Dataset" to="/app/dataset" />;
  if (graphState === "lost") return <Gate title="Graph index not in memory" body={run.source === "generated" ? "The page was reloaded. Rebuild from the same seed (identical hash) to rerun the benchmark." : "The page was reloaded. Upload the CSV again."} cta={run.source === "generated" ? "Rebuild from seed" : "Go to Dataset"} to={run.source === "generated" ? undefined : "/app/dataset"} onClick={run.source === "generated" ? restore : undefined} />;
  if (!run.quality.labelColumnPresent) return <Gate title="Labels required" body="This dataset has no scenario_label column, so detection quality can't be measured. Generate a synthetic dataset to benchmark." cta="Go to Dataset" to="/app/dataset" />;

  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const best = (k: (typeof COLS)[number]) => res ? res.models.filter((m) => m.group !== "E5").reduce((a, m) => (k[2] * (m[k[0]] as number) > k[2] * (a[k[0]] as number) ? m : a)).id : "";
  const px = (r: number) => 56 + r * 440, py = (p: number) => 20 + (1 - p) * 230;
  return (
    <div className="view">
      <div className="view-head"><div><div className="kicker">View 05 · model benchmarks</div><h1>Benchmarks</h1><p className="lead" style={{ fontSize: ".98rem" }}>Computed live in your browser on this dataset with a chronological protocol: train on days 1–18, calibrate on 19–23, test on 24–30 using rings that first appear after day 23.</p></div></div>
      <div className="note-banner mono">{onBackend ? "Computed on the backend: E1 rules, a real XGBoost E2 (+ isotonic calibration) and the E2-lite logistic regression. GraphSAGE, GATv2 (E3) and a GraphSAGE+GRU temporal GNN (E4) are small PyTorch baselines trained on the same features and snapshot graphs. Detection delay = median hours from an account’s first mule-labelled transaction to its first flag (12 h re-scoring grid, holdout only; the % is the share of accounts ever flagged). Synthetic rings are easy to separate, so near-perfect XGBoost scores do not imply real-world performance." : "E1 (rules) and an E2-lite logistic regression with isotonic calibration are real. XGBoost (E2), GraphSAGE/GATv2 (E3) and the temporal GNN (E4) need the Python backend and are shown as pending. Detection delay needs time-resolved re-scoring and is also pending."}</div>
      {err && <div className="alert-err mono">✗ {err}</div>}
      {!res && !err ? <div className="card net-loading mono" style={{ height: 240 }}><span className="spin" />Training and evaluating models… the first run on the backend takes a few minutes</div> : res && (<>
        <div className="tiles" style={{ marginBottom: 16 }}>
          <div className="tile"><div className="tile-num"><CountUp to={res.split.nTrain} /></div><div className="tile-l">train accounts · {res.split.posTrain} positive · ≤ {day(res.split.t18)}</div></div>
          <div className="tile"><div className="tile-num"><CountUp to={res.split.nVal} /></div><div className="tile-l">validation · {res.split.posVal} positive · ≤ {day(res.split.t23)}</div></div>
          <div className="tile"><div className="tile-num"><CountUp to={res.split.nTest} /></div><div className="tile-l">holdout · {res.split.posTest} positive · {res.split.benignTest} benign-hub accounts</div></div>
          <div className="tile"><div className="tile-num mono" style={{ fontSize: "1.5rem" }}>{(res.ms / 1000).toFixed(1)}s</div><div className="tile-l">total compute · seed 42 · {run.runId}</div></div>
        </div>

        <div className="bench2">
          <div className="card">
            <div className="between"><h2>Precision–recall (holdout)</h2><span className="mono lbl" style={{ margin: 0 }}>click rows to toggle</span></div>
            <svg viewBox="0 0 520 290" className="pr-svg" role="img" aria-label="Precision recall curves">
              {[0, .25, .5, .75, 1].map((v) => <g key={v}><line x1="56" x2="496" y1={py(v)} y2={py(v)} stroke="rgba(148,163,184,.12)" /><text x="48" y={py(v) + 3} textAnchor="end" className="tl-l">{v.toFixed(2)}</text><line y1="20" y2="250" x1={px(v)} x2={px(v)} stroke="rgba(148,163,184,.08)" /><text x={px(v)} y="268" textAnchor="middle" className="tl-l">{v.toFixed(2)}</text></g>)}
              <text x="276" y="286" textAnchor="middle" className="tl-l">recall</text><text x="12" y="140" className="tl-l" transform="rotate(-90 12 140)">precision</text>
              <line x1={px(0)} x2={px(1)} y1={py(res.split.posTest / res.split.nTest)} y2={py(res.split.posTest / res.split.nTest)} stroke="#64748b" strokeDasharray="3 4" /><text x="498" y={py(res.split.posTest / res.split.nTest) - 4} textAnchor="end" className="tl-l">chance</text>
              <AnimatePresence>{res.models.filter((m) => sel.includes(m.id)).map((m) => (
                <motion.path key={m.id} d={m.curve.map(([r, p], i) => `${i ? "L" : "M"}${px(r).toFixed(1)} ${py(p).toFixed(1)}`).join(" ")} fill="none" stroke={COL[m.id]} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={m.group === "E5" ? "6 4" : undefined}
                  initial={{ pathLength: 0, opacity: 0 }} animate={{ pathLength: 1, opacity: hover && hover !== m.id ? 0.2 : 1, strokeWidth: hover === m.id ? 4 : 2.4 }} exit={{ opacity: 0 }} transition={{ pathLength: { duration: 1.3, ease: "easeOut" }, opacity: { duration: 0.2 } }} style={{ filter: `drop-shadow(0 0 5px ${COL[m.id]}88)` }} />))}</AnimatePresence>
            </svg>
          </div>
          <div className="card">
            <h2>Reliability {sel.length ? <span className="mono" style={{ color: "var(--text-3)", fontSize: ".68rem" }}>{hover ?? sel[sel.length - 1]}</span> : null}</h2>
            <Reliability m={res.models.find((m) => m.id === (hover ?? sel[sel.length - 1] ?? "E2"))!} />
            <p className="note mono">Dots on the diagonal mean predicted scores match observed rates. Compare E2-lite before and after isotonic calibration.</p>
          </div>
        </div>

        <div className="card" style={{ marginTop: 16, padding: 0 }}>
          <div className="tbl-wrap"><table className="tbl mono bench-tbl"><thead><tr><th /><th>Model</th>{COLS.map(([, l]) => <th key={l} className="r">{l}</th>)}<th className="r">Flagged (TP)</th><th className="r" title="Median hours from first mule-labelled transaction to first flag (12 h re-scoring grid, holdout)">Delay</th></tr></thead>
            <tbody>
              {res.models.map((m, r) => (
                <motion.tr key={m.id} initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: r * 0.05 }} onClick={() => toggle(m.id)} onMouseEnter={() => setHover(m.id)} onMouseLeave={() => setHover(null)} className={sel.includes(m.id) ? "on" : ""}>
                  <td><i className="sw" style={{ background: sel.includes(m.id) ? COL[m.id] : "transparent", borderColor: COL[m.id] }} /></td>
                  <td><b>{m.id.replace("u", "")}</b> {m.name}<div className="sub2">{m.note}</div></td>
                  {COLS.map((k) => <td key={k[0]} className={"r" + (m.group !== "E5" && best(k) === m.id ? " best" : "")}>{k[0] === "fpHubs" ? m.fpHubs : (m[k[0]] as number).toFixed(k[0] === "ece" ? 3 : 2)}</td>)}
                  <td className="r">{m.flagged} ({m.tp})</td><td className="r">{(() => { const d = (m as ModelResult & { detectionDelayH?: number | null; detectedFrac?: number }); return d.detectionDelayH == null ? "—" : `${d.detectionDelayH.toFixed(0)}h · ${Math.round((d.detectedFrac ?? 0) * 100)}%`; })()}</td></motion.tr>))}
              {[["E2 · XGBoost", "needs Python backend"], ["E3 · GraphSAGE / GATv2", "needs PyTorch Geometric backend"], ["E4 · Temporal GNN (6 h + GRU)", "needs PyTorch Geometric backend"]].map(([n, w]) => <tr key={n} className="pending"><td /><td><b>{n}</b><div className="sub2">{w}</div></td>{COLS.map((k) => <td key={k[0]} className="r">—</td>)}<td className="r">—</td></tr>)}
            </tbody></table></div>
        </div>
        <p className="note mono">Hub FPs = benign payroll / merchant / bill-split accounts scored at or above the alert threshold (E1: {res.threshold}; E2-lite: 0.50). ECE uses 10 equal-width bins; E1 scores are not probabilities, so its ECE is indicative only. Synthetic data: injected rings are easier to separate than real mule activity, so absolute values will not transfer.</p>
      </>)}
    </div>
  );
}

function Reliability({ m }: { m: ModelResult }) {
  const x = (v: number) => 30 + v * 220, y = (v: number) => 200 - v * 180;
  return (
    <svg viewBox="0 0 280 230" className="pr-svg" role="img" aria-label="Reliability diagram">
      <rect className="rel-bg" x="30" y="20" width="220" height="180" fill="rgba(2,6,14,.5)" stroke="rgba(148,163,184,.2)" /><line x1={x(0)} y1={y(0)} x2={x(1)} y2={y(1)} stroke="#64748b" strokeDasharray="4 4" />
      {m.reliability.filter((b) => b.n > 0).map((b, i) => <motion.circle key={m.id + i} cx={x(b.conf)} initial={{ cy: y(0), r: 0 }} animate={{ cy: y(b.acc), r: 3 + Math.min(7, Math.log10(1 + b.n) * 2) }} transition={{ delay: i * 0.05, type: "spring", stiffness: 160, damping: 16 }} fill={COL[m.id]} fillOpacity=".8"><title>{`mean score ${b.conf.toFixed(2)} · observed ${b.acc.toFixed(2)} · n=${b.n}`}</title></motion.circle>)}
      <text x="140" y="222" textAnchor="middle" className="tl-l">mean predicted score</text><text x="10" y="110" className="tl-l" transform="rotate(-90 10 110)">observed rate</text>
    </svg>
  );
}
