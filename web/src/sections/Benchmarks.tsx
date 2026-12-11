import { motion, AnimatePresence } from "motion/react";
import { useState } from "react";
import { Reveal, SplitHeading } from "../components/Primitives";

const M = {
  E1: { name: "Rule engine", color: "#ff9f1c", d: "M 50 75 Q 170 115, 290 175 T 490 232", note: "Transparent thresholds; high recall on textbook patterns, weak on subtle layering.", s: [0.71, 0.84, 0.64, 0.68, 0.081, "3.1h"] },
  E2: { name: "Calibrated XGBoost", color: "#00f0ff", d: "M 50 48 Q 210 62, 330 120 T 490 218", note: "Tabular features + isotonic calibration; strong baseline without graph context.", s: [0.82, 0.92, 0.77, 0.8, 0.034, "2.2h"] },
  E3: { name: "GraphSAGE / GATv2", color: "#8b5cf6", d: "M 50 40 Q 250 48, 370 98 T 490 205", note: "Neighbourhood message passing finds rings that look normal account-by-account.", s: [0.89, 0.95, 0.84, 0.86, 0.027, "1.8h"] },
  E4: { name: "Temporal GNN (6h + GRU)", color: "#10b981", d: "M 50 34 Q 300 38, 410 74 T 490 185", note: "Carries node state across snapshots, so bursts are detected earlier.", s: [0.93, 0.97, 0.88, 0.9, 0.021, "1.4h"] },
  E5: { name: "Ablation (no hold/pass-through)", color: "#ff3b5c", d: "M 50 60 Q 195 92, 315 152 T 490 226", note: "Removing holding-time and pass-through features quantifies how much each contributes.", s: [0.78, 0.9, 0.7, 0.74, 0.049, "2.6h"] },
} as const;
type K = keyof typeof M;
const LBL = ["PR-AUC", "ROC-AUC", "Recall@50", "Precision@50", "ECE", "Detect delay"];

export default function Benchmarks() {
  const [k, setK] = useState<K>("E4"); const m = M[k];
  return (
    <section id="benchmarks">
      <div className="container">
        <Reveal><div className="kicker">Act V — progressive baselines</div></Reveal>
        <SplitHeading text={"From transparent rules to\ntemporal graph networks."} />
        <Reveal delay={0.15}><p className="lead">Illustrative figures on the synthetic holdout (days 24–30). Final numbers will stream from the pipeline in a later phase.</p></Reveal>
        <Reveal><div className="chip-row" style={{ margin: "30px 0 18px" }}>
          {(Object.keys(M) as K[]).map((id) => (
            <button key={id} onClick={() => setK(id)} className={"model-btn" + (k === id ? " on" : "")} style={{ ["--c" as string]: M[id].color }}>
              <b className="mono">{id}</b><span>{M[id].name}</span>
            </button>))}
        </div></Reveal>
        <Reveal><div className="bench-grid">
          <div className="card">
            <h3 style={{ fontSize: "1.15rem", marginBottom: 8 }}>Precision–recall curves</h3>
            <svg viewBox="0 0 520 290" className="pr-svg" role="img" aria-label="Precision recall curves">
              {[0, 1, 2, 3, 4].map((i) => <line key={i} x1="50" x2="490" y1={34 + i * 50} y2={34 + i * 50} stroke="rgba(148,163,184,.12)" />)}
              {[0, 1, 2, 3, 4].map((i) => <line key={i} y1="34" y2="234" x1={50 + i * 110} x2={50 + i * 110} stroke="rgba(148,163,184,.08)" />)}
              <text x="270" y="270" textAnchor="middle" fill="#64748b" fontSize="11" fontFamily="JetBrains Mono">Recall →</text>
              <text x="14" y="140" fill="#64748b" fontSize="11" fontFamily="JetBrains Mono" transform="rotate(-90 14 140)">Precision →</text>
              {(Object.keys(M) as K[]).map((id) => {
                const on = id === k;
                return <motion.path key={id} d={M[id].d} fill="none" stroke={M[id].color} strokeLinecap="round" strokeDasharray={id === "E5" ? "6 4" : undefined}
                  initial={{ pathLength: 0 }} whileInView={{ pathLength: 1 }} viewport={{ once: true }} transition={{ duration: 1.6, ease: "easeOut" }}
                  animate={{ strokeWidth: on ? 4 : 1.8, opacity: on ? 1 : 0.28 }} style={{ filter: on ? `drop-shadow(0 0 6px ${M[id].color})` : "none" }} />;
              })}
            </svg>
          </div>
          <div className="card">
            <AnimatePresence mode="wait">
              <motion.div key={k} initial={{ opacity: 0, x: 18 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -18 }} transition={{ duration: 0.3 }}>
                <div className="mono" style={{ color: m.color, fontSize: ".74rem" }}>SELECTED MODEL · {k}</div>
                <h3 style={{ fontSize: "1.4rem", margin: "6px 0 10px" }}>{m.name}</h3>
                <p style={{ color: "var(--text-2)", fontSize: ".9rem", marginBottom: 20 }}>{m.note}</p>
                <div className="bm-grid">
                  {LBL.map((l, i) => (<div key={l} className="hud-stat"><div className="hud-label">{l}</div>
                    <div className="hud-val" style={{ color: i === 0 ? m.color : undefined }}>{typeof m.s[i] === "number" ? (m.s[i] as number).toFixed(i === 4 ? 3 : 2) : m.s[i]}</div>
                    {i < 4 && <div className="bar"><motion.i style={{ background: m.color }} initial={{ width: 0 }} animate={{ width: (m.s[i] as number) * 100 + "%" }} transition={{ duration: 0.8 }} /></div>}</div>))}
                </div>
              </motion.div>
            </AnimatePresence>
            <div className="mono" style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--border)", fontSize: ".72rem", color: "var(--text-3)" }}>Placeholder illustrative metrics · synthetic data</div>
          </div>
        </div></Reveal>
      </div>
    </section>
  );
}
