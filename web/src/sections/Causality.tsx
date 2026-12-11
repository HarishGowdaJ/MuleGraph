import { motion } from "motion/react";
import { useMemo, useState } from "react";
import { Reveal, SplitHeading } from "../components/Primitives";

// 12 synthetic transfers around one account (incoming / outgoing), minute offsets from 09:00
const TX = [
  { id: "TX-90417", d: "in", m: 5, a: 84200 }, { id: "TX-90422", d: "in", m: 9, a: 79950 }, { id: "TX-90431", d: "in", m: 16, a: 91300 },
  { id: "TX-90440", d: "out", m: 22, a: 82100 }, { id: "TX-90447", d: "out", m: 26, a: 80400 }, { id: "TX-90452", d: "in", m: 33, a: 76800 },
  { id: "TX-90460", d: "out", m: 38, a: 88730 }, { id: "TX-90466", d: "out", m: 47, a: 79200 }, { id: "TX-90471", d: "in", m: 55, a: 90100 },
  { id: "TX-90479", d: "out", m: 63, a: 85500 }, { id: "TX-90485", d: "in", m: 72, a: 62000 }, { id: "TX-90493", d: "out", m: 81, a: 69800 },
] as const;
const fmt = (m: number) => `${String(9 + Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export default function Causality() {
  const [step, setStep] = useState(7);
  const tEval = TX[step - 1].m;
  const { inS, outS, ptr } = useMemo(() => {
    const v = TX.slice(0, step); const inS = v.filter((x) => x.d === "in").reduce((s, x) => s + x.a, 0), outS = v.filter((x) => x.d === "out").reduce((s, x) => s + x.a, 0);
    return { inS, outS, ptr: inS ? Math.min(10, outS / (inS + 1e-6)) : -1 };
  }, [step]);
  const maxM = TX[TX.length - 1].m + 6;
  return (
    <section id="features">
      <div className="container">
        <Reveal><div className="kicker">Act IV — temporal engine</div></Reveal>
        <SplitHeading text={"Strict causality.\n28+ leakage-free features."} />
        <Reveal delay={0.15}><p className="lead">Drag the evaluation time. Anything after <span className="mono" style={{ color: "var(--cyan)" }}>t_eval</span> is masked, and every feature is recomputed from visible history only.</p></Reveal>
        <Reveal><div className="card causal">
          <div className="between" style={{ flexWrap: "wrap", gap: 12 }}>
            <div><div className="mono" style={{ fontSize: ".72rem", color: "var(--text-3)" }}>EVALUATION TIME · ACC48120</div><h3 style={{ fontSize: "1.35rem" }}>t_eval = <span className="mono" style={{ color: "var(--cyan)" }}>{fmt(tEval)} UTC</span></h3></div>
            <div className="mono causal-stats">
              <div>Visible <b style={{ color: "var(--cyan)" }}>{step}</b></div><div>Masked future <b style={{ color: "var(--text-3)" }}>{TX.length - step}</b></div>
              <div>Pass-through <b style={{ color: ptr > 0.8 ? "var(--crimson)" : "var(--emerald)" }}>{ptr < 0 ? "−1 (no inflow)" : ptr.toFixed(2)}</b></div>
            </div>
          </div>
          <div className="timeline">
            <div className="timeline-axis" />
            {TX.map((x, i) => {
              const visible = i < step; const left = (x.m / maxM) * 100;
              return (
                <motion.div key={x.id} className="tx-dot" style={{ left: left + "%", top: x.d === "in" ? "28%" : "72%" }}
                  animate={{ opacity: visible ? 1 : 0.18, scale: visible ? 1 : 0.6, filter: visible ? "blur(0px)" : "blur(2px)" }} transition={{ type: "spring", stiffness: 300, damping: 22 }}>
                  <span className="mono tx-tip">{x.id}<br />{x.d === "in" ? "↓ in" : "↑ out"} ₹{x.a.toLocaleString("en-IN")}</span>
                  <i style={{ background: x.d === "in" ? "var(--cyan)" : "var(--crimson)", boxShadow: visible ? `0 0 14px ${x.d === "in" ? "#00f0ff" : "#ff3b5c"}` : "none" }} />
                </motion.div>);
            })}
            <motion.div className="cut" animate={{ left: (tEval / maxM) * 100 + "%" }} transition={{ type: "spring", stiffness: 260, damping: 28 }}><span className="mono">t_eval</span></motion.div>
            <motion.div className="mask" animate={{ left: (tEval / maxM) * 100 + "%" }} transition={{ type: "spring", stiffness: 260, damping: 28 }} />
            <span className="lane mono" style={{ top: "28%" }}>INBOUND</span><span className="lane mono" style={{ top: "72%" }}>OUTBOUND</span>
          </div>
          <input type="range" min={1} max={TX.length} value={step} onChange={(e) => setStep(+e.target.value)} aria-label="Evaluation time" className="scrub" style={{ ["--p" as string]: ((step - 1) / (TX.length - 1)) * 100 + "%" }} />
          <div className="between mono" style={{ fontSize: ".72rem", color: "var(--text-3)" }}><span>09:00</span><span>drag to move t_eval →</span><span>10:25</span></div>
          <div className="formula-row">
            {[["incoming Σ", "₹" + inS.toLocaleString("en-IN")], ["outgoing Σ", "₹" + outS.toLocaleString("en-IN")], ["min(10, out / (in + ε))", ptr < 0 ? "−1" : ptr.toFixed(3)], ["future tx used", "0"]].map(([a, b]) => (
              <div key={a} className="formula"><div className="mono">{a}</div><motion.b key={b} initial={{ y: 8, opacity: 0 }} animate={{ y: 0, opacity: 1 }}>{b}</motion.b></div>))}
          </div>
        </div></Reveal>
        <Reveal delay={0.1}><div className="feature-groups">
          {[["Velocity", "In/out counts over 1h, 6h, 24h, 7d; burst ratio"], ["Flow", "Pass-through ratio, net retention"], ["Holding time", "Median & minimum in→out delay"], ["Structure", "Degree, weighted PageRank, betweenness"], ["Fan symmetry", "Unique in/out balance"], ["Motifs", "Rapid 2-hop chains, 3-cycles in 24h"], ["Neighbourhood", "Neighbour velocity & pass-through"]].map(([a, b]) => (
            <motion.div key={a} className="fg" whileHover={{ y: -6, borderColor: "rgba(0,240,255,.5)" }}><h4>{a}</h4><p>{b}</p></motion.div>))}
        </div></Reveal>
      </div>
    </section>
  );
}
