import { motion, useScroll, useTransform, AnimatePresence } from "motion/react";
import { useEffect, useRef, useState } from "react";
import HeroCanvas from "../components/HeroCanvas";
import { lazy, Suspense } from "react";
import { MARKS } from "../components/marks";
const LogoOrbit = lazy(() => import("../components/LogoOrbit"));     // three.js loads in its own chunk after first paint
import { Magnetic, CountUp } from "../components/Primitives";

const MULE_LOG = [
  ["10:02:11", "ACC30211 → ACC48120", "₹ 84,200", "upi_instant"],
  ["10:02:48", "ACC30224 → ACC48120", "₹ 79,950", "upi_instant"],
  ["10:03:30", "ACC30237 → ACC48120", "₹ 91,300", "api_transfer"],
  ["10:06:02", "ACC48120 → ACC51907", "₹ 82,100", "wire"],
  ["10:06:41", "ACC48120 → ACC51924", "₹ 80,400", "wire"],
  ["10:07:15", "ACC48120 → ACC51941", "₹ 88,730", "api_transfer"],
];
const NORMAL_LOG = [
  ["10:02:11", "ACC10071 → ACC10142", "₹ 1,250", "mobile"],
  ["10:14:48", "ACC10213 → ACC10071", "₹ 640", "web"],
  ["10:31:30", "ACC10355 → ACC10426", "₹ 18,900", "mobile"],
  ["11:06:02", "ACC10497 → ACC10142", "₹ 2,100", "upi_instant"],
  ["11:41:41", "ACC10639 → ACC10710", "₹ 355", "mobile"],
  ["12:07:15", "ACC10781 → ACC10852", "₹ 7,480", "web"],
];

export default function Hero() {
  const [mode, setMode] = useState<"normal" | "mule">("mule");
  const [hover, setHover] = useState<string | null>(null);
  const [mark, setMark] = useState<string | null>(null);
  const [n, setN] = useState(0);
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end start"] });
  const y = useTransform(scrollYProgress, [0, 1], [0, 120]);
  const fade = useTransform(scrollYProgress, [0, 0.8], [1, 0]);
  useEffect(() => { setN(0); const id = setInterval(() => setN((v) => (v + 1) % 7), 1100); return () => clearInterval(id); }, [mode]);
  const mule = mode === "mule";
  const log = (mule ? MULE_LOG : NORMAL_LOG).slice(0, Math.max(n, 1));
  return (
    <section id="hero" ref={ref} className="hero">
      <motion.div className="hero-canvas-wrap" style={{ y }}><HeroCanvas mode={mode} onHover={setHover} /></motion.div>
      <div className="hero-vignette" />
      <div className="hero-watermark" aria-hidden="true">MULEHUNTER</div>
      <div className="container">
        <motion.div className="hero-grid" style={{ opacity: fade }}>
          <div>
            <motion.div className="hero-badge" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}>
              <span>RESEARCH PROTOTYPE</span><span style={{ opacity: 0.4 }}>|</span><span>TEMPORAL GNN + VERIFIED RAG</span>
            </motion.div>
            <h1 className="hero-title" aria-label="Expose the hidden velocity of money-mule networks.">
              {"Expose the Hidden Velocity of".split(" ").map((w, i) => (
                <span key={i} className="word-mask"><motion.span initial={{ y: "110%" }} animate={{ y: 0 }} transition={{ delay: 0.2 + i * 0.07, duration: 0.8, ease: [0.22, 1, 0.36, 1] }}>{w}</motion.span></span>
              ))}{" "}
              {"Money-Mule Networks.".split(" ").map((w, i) => (
                <span key={"g" + i} className="word-mask"><motion.span className="gradient-text" initial={{ y: "110%" }} animate={{ y: 0 }} transition={{ delay: 0.65 + i * 0.1, duration: 0.8, ease: [0.22, 1, 0.36, 1] }}>{w}</motion.span></span>
              ))}
            </h1>
            <motion.p className="hero-sub" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1.1, duration: 0.8 }}>
              Leakage-free temporal features, progressive graph neural networks and a seven-step, claim-verified investigator — producing auditable case dossiers that a human always reviews.
            </motion.p>
            <motion.div className="hero-actions" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1.3, duration: 0.8 }}>
              <Magnetic href="/app/live">▶ Try MULEHUNTER LIVE</Magnetic>
              <Magnetic href="#pipeline" variant="ghost">Explore the pipeline ↓</Magnetic>
              <Magnetic href="#typologies" variant="ghost">Simulate topologies</Magnetic>
            </motion.div>
            <motion.div className="safety-strip" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.6 }}>
              <span>🛡️</span>
              <span><strong>Governance first:</strong> synthetic &amp; de-identified data only. Scores flag anomalous flow patterns — never guilt. No automated freezes; every finding needs analyst review.</span>
            </motion.div>
          </div>

          <motion.div className="hero-orbit" initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.5, duration: 1.2, ease: [0.22, 1, 0.36, 1] }}>
            <Suspense fallback={null}><LogoOrbit onHover={setMark} /></Suspense>
            <div className="orbit-caption mono">{mark ? <><i className="live-dot" /> {mark}</> : <><i className="live-dot" /> payment rails · banks · card networks</>}</div>
          </motion.div>
        </motion.div>

        <div className="logo-rail" aria-label="Banks and card networks whose payment rails the synthetic scenarios model">
          {[0, 1].map((row) => (
            <div key={row} className={"rail-track" + (row ? " rev" : "")}>
              {[0, 1].flatMap((k) => (row ? [...MARKS].reverse() : MARKS).map((m) => (
                <span key={k + m.file} className="rail-chip" aria-hidden={k === 1 || undefined}><img src={"/logos/" + m.file} alt={k ? "" : m.name} loading="lazy" /></span>
              )))}
            </div>
          ))}
          <p className="rail-note">Modelled on the rails money mules move through: UPI, card networks and retail banks. Logos are trademarks of their owners, shown for illustration only. No affiliation, partnership, endorsement or data from any of them.</p>
        </div>

        <div className="hero-telemetry">
            <motion.div className="hud hud-wide" initial={{ opacity: 0, y: 40 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: "-60px" }} transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}>
              <div className="hud-head">
                <span className="mono hud-title"><i className="live-dot" /> LIVE GRAPH TELEMETRY</span>
                <div className="seg">
                  {(["normal", "mule"] as const).map((m) => (
                    <button key={m} onClick={() => setMode(m)} className={mode === m ? "on " + m : ""}>
                      {mode === m && <motion.span layoutId="seg-pill" className="seg-pill" />}
                      <span>{m === "normal" ? "Normal flow" : "Mule burst"}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="hud-body">
              <div className="hud-grid">
                <Stat label="Pass-through (6h)" value={mule ? 0.94 : 0.31} dec={2} suffix="x" color={mule ? "var(--crimson)" : "var(--emerald)"} k={mode} />
                <Stat label="Median holding" value={mule ? 4.3 : 412} dec={mule ? 1 : 0} suffix={mule ? " min" : " min"} color={mule ? "var(--amber)" : "var(--text-1)"} k={mode} />
                <Stat label="Temporal GNN score" value={mule ? 0.918 : 0.042} dec={3} color={mule ? "var(--crimson)" : "var(--emerald)"} k={mode} />
                <div className="hud-stat"><div className="hud-label">Claim verification</div><div className="hud-val" style={{ color: "var(--emerald)" }}>100% cited</div></div>
              </div>
              <div className="hud-log mono">
                <AnimatePresence initial={false}>
                  {log.map((l) => (
                    <motion.div key={mode + l[0]} initial={{ opacity: 0, x: -16, height: 0 }} animate={{ opacity: 1, x: 0, height: "auto" }} className="log-row">
                      <span className="t">{l[0]}</span><span>{l[1]}</span><span className={mule ? "bad" : "ok"}>{l[2]}</span><span className="t">{l[3]}</span>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
              </div>
              <div className="hud-foot mono"><span>{hover ? <>inspecting <b style={{ color: "var(--cyan)" }}>{hover}</b></> : "hover a node to inspect"}</span><span style={{ color: "var(--cyan)" }}>PyG • NetworkX • LangGraph</span></div>
            </motion.div>
        </div>

        <div className="kpis">
          {[
            [<CountUp to={50} suffix="k tx" />, "< 15 s on a 16-GB CPU laptop"],
            [<CountUp to={28} suffix="+" />, "leakage-free temporal features"],
            [<>E1 → E5</>, "rules, XGBoost, GraphSAGE, GRU, ablations"],
            [<CountUp to={7} suffix="-step" />, "bounded, verified LangGraph"],
          ].map(([a, b], i) => (
            <motion.div key={i} className="kpi" initial={{ opacity: 0, y: 30 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.1, duration: 0.7 }}>
              <div className="kpi-num">{a}</div><div className="kpi-desc">{b}</div>
            </motion.div>
          ))}
        </div>
      </div>
      <div className="scroll-cue mono"><span>SCROLL</span><i /></div>
    </section>
  );
}

function Stat({ label, value, dec, suffix = "", color, k }: { label: string; value: number; dec: number; suffix?: string; color: string; k: string }) {
  const [v, setV] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current, t0 = performance.now(); let raf = 0;
    const tick = (t: number) => { const p = Math.min(1, (t - t0) / 900), e = 1 - Math.pow(1 - p, 3); const cur = start + (value - start) * e; from.current = cur; setV(cur); if (p < 1) raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf);
  }, [k, value]);
  return <div className="hud-stat"><div className="hud-label">{label}</div><div className="hud-val" style={{ color }}>{v.toFixed(dec)}{suffix}</div></div>;
}
