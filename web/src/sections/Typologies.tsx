import { motion, AnimatePresence } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Reveal, SplitHeading } from "../components/Primitives";

type Pt = [number, number, ("s" | "m" | "k" | "b")?];
interface Typo { id: string; tab: string; title: string; desc: string; channels: string; nodes: Pt[]; edges: [number, number][]; meters: [string, number, string, string][]; verdict: string; bad: boolean }

const T: Typo[] = [
  { id: "fan", tab: "⚡ Fan-in / fan-out", title: "Fan-in / fan-out pass-through", desc: "Several feeder accounts push funds to one aggregator, which forwards most of it within minutes to downstream accounts.", channels: "upi_instant → api_transfer → wire",
    nodes: [[.1,.15,"s"],[.1,.38,"s"],[.1,.62,"s"],[.1,.85,"s"],[.5,.5,"m"],[.9,.15,"k"],[.9,.38,"k"],[.9,.62,"k"],[.9,.85,"k"]], edges: [[0,4],[1,4],[2,4],[3,4],[4,5],[4,6],[4,7],[4,8]],
    meters: [["Pass-through ratio (6h)", 96, "0.96", "var(--crimson)"], ["Burst velocity (1h/24h)", 88, "8.4x", "var(--amber)"], ["Holding-time urgency", 93, "3m 12s", "var(--crimson)"], ["Fan symmetry", 91, "0.91", "var(--cyan)"]], verdict: "CONSISTENT WITH PASS-THROUGH AGGREGATION — WARRANTS REVIEW", bad: true },
  { id: "layer", tab: "🔗 Rapid layering", title: "Multi-hop rapid layering", desc: "Funds traverse a chain of 3–5 intermediates with short delays between hops and small amount reductions at each step.", channels: "wire → api_transfer → wire",
    nodes: [[.06,.5,"s"],[.28,.3,"m"],[.5,.65,"m"],[.72,.3,"m"],[.94,.5,"k"]], edges: [[0,1],[1,2],[2,3],[3,4]],
    meters: [["Pass-through ratio (6h)", 98, "0.98", "var(--crimson)"], ["Rapid two-hop chains", 82, "6", "var(--amber)"], ["Holding-time urgency", 90, "4m 40s", "var(--crimson)"], ["Fan symmetry", 22, "0.22", "var(--cyan)"]], verdict: "CONSISTENT WITH LAYERING CHAIN — WARRANTS REVIEW", bad: true },
  { id: "split", tab: "🔀 Split & reconverge", title: "Split & reconverge (smurfing)", desc: "One source divides a large amount into many smaller transfers that later reconverge on a single destination.", channels: "mobile → upi_instant → web",
    nodes: [[.08,.5,"s"],[.4,.12,"m"],[.4,.37,"m"],[.4,.63,"m"],[.4,.88,"m"],[.92,.5,"k"]], edges: [[0,1],[0,2],[0,3],[0,4],[1,5],[2,5],[3,5],[4,5]],
    meters: [["Pass-through ratio (6h)", 91, "0.91", "var(--crimson)"], ["Amount-split entropy", 85, "1.8", "var(--amber)"], ["Holding-time urgency", 70, "11m", "var(--amber)"], ["Fan symmetry", 78, "0.78", "var(--cyan)"]], verdict: "CONSISTENT WITH STRUCTURED SPLITTING — WARRANTS REVIEW", bad: true },
  { id: "cycle", tab: "🔄 Cyclic wash", title: "Cyclic round-tripping", desc: "Transfers circulate around a directed cycle and return near their origin, inflating apparent activity.", channels: "web → wire → web",
    nodes: [[.5,.1,"m"],[.85,.4,"m"],[.72,.85,"m"],[.28,.85,"m"],[.15,.4,"m"]], edges: [[0,1],[1,2],[2,3],[3,4],[4,0]],
    meters: [["Pass-through ratio (6h)", 94, "0.94", "var(--crimson)"], ["3-node cycles (24h)", 76, "4", "var(--amber)"], ["Net retention", 8, "0.03", "var(--emerald)"], ["Fan symmetry", 50, "0.50", "var(--cyan)"]], verdict: "CONSISTENT WITH CIRCULAR FLOW — WARRANTS REVIEW", bad: true },
  { id: "benign", tab: "✅ Benign controls", title: "Benign high-activity hubs", desc: "Payroll distributors and merchant settlement accounts look busy but retain funds, fan out on schedule and don't forward within minutes.", channels: "wire → mobile",
    nodes: [[.1,.5,"s"],[.5,.5,"b"],[.9,.12,"k"],[.9,.31,"k"],[.9,.5,"k"],[.9,.69,"k"],[.9,.88,"k"]], edges: [[0,1],[1,2],[1,3],[1,4],[1,5],[1,6]],
    meters: [["Pass-through ratio (6h)", 28, "0.28", "var(--emerald)"], ["Burst velocity (1h/24h)", 18, "1.1x", "var(--emerald)"], ["Holding-time (payroll batch)", 12, "26h", "var(--emerald)"], ["Fan symmetry", 30, "0.30", "var(--cyan)"]], verdict: "PATTERN CONSISTENT WITH PAYROLL — LOW PRIORITY", bad: false },
];
const COL = { s: "#00f0ff", m: "#ff3b5c", k: "#8b5cf6", b: "#10b981" } as const;

function TypoCanvas({ t }: { t: Typo }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!, ctx = cv.getContext("2d")!; let raf = 0;
    const dpr = Math.min(devicePixelRatio, 2); const w = cv.clientWidth, h = cv.clientHeight; cv.width = w * dpr; cv.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const born = performance.now(); const col = t.bad ? "#ff3b5c" : "#10b981";
    const P = (i: number) => [t.nodes[i][0] * w, t.nodes[i][1] * h] as const;
    let visible = true; const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; }); io.observe(cv);
    const frame = (now: number) => {
      if (!visible || document.hidden) { raf = requestAnimationFrame(frame); return; }
      const el = (now - born) / 1000; ctx.clearRect(0, 0, w, h);
      t.edges.forEach(([a, b], i) => {
        const grow = Math.min(1, Math.max(0, el * 1.6 - i * 0.12)); const [x1, y1] = P(a), [x2, y2] = P(b);
        ctx.strokeStyle = "rgba(148,163,184,.28)"; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x1 + (x2 - x1) * grow, y1 + (y2 - y1) * grow); ctx.stroke();
        if (grow >= 1) for (let k = 0; k < 3; k++) {
          const p = ((el * 0.5 + k / 3 + i * 0.13) % 1); const x = x1 + (x2 - x1) * p, y = y1 + (y2 - y1) * p;
          ctx.fillStyle = col; ctx.shadowColor = col; ctx.shadowBlur = 10; ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fill(); ctx.shadowBlur = 0;
        }
        if (grow > 0.95) { const ang = Math.atan2(y2 - y1, x2 - x1); ctx.fillStyle = "rgba(148,163,184,.7)"; ctx.save(); ctx.translate(x2 - Math.cos(ang) * 16, y2 - Math.sin(ang) * 16); ctx.rotate(ang); ctx.beginPath(); ctx.moveTo(6, 0); ctx.lineTo(-4, 4); ctx.lineTo(-4, -4); ctx.fill(); ctx.restore(); }
      });
      t.nodes.forEach((n, i) => {
        const [x, y] = P(i); const pop = Math.min(1, Math.max(0, el * 3 - i * 0.12)); const c = COL[n[2] ?? "s"];
        const r = (n[2] === "m" || n[2] === "b" ? 11 : 8) * (1 - Math.pow(1 - pop, 3));
        ctx.fillStyle = c; ctx.shadowColor = c; ctx.shadowBlur = 16 + Math.sin(el * 3 + i) * 5; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); ctx.shadowBlur = 0;
      });
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame); return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [t]);
  return <canvas ref={ref} className="typo-canvas" role="img" aria-label={`Animated diagram: ${t.title}`} />;
}

export default function Typologies() {
  const [i, setI] = useState(0); const t = T[i];
  return (
    <section id="typologies">
      <div className="container">
        <Reveal><div className="kicker">Act III — synthetic ground truth &amp; controls</div></Reveal>
        <SplitHeading text={"Four mule topologies.\nThree benign stress-tests."} />
        <Reveal delay={0.15}><p className="lead">Injected rings sit beside payroll, merchant-settlement and bill-splitting hubs, so models learn real pass-through mechanics instead of flagging anything busy.</p></Reveal>
        <Reveal><div className="tabs">
          {T.map((x, k) => (
            <button key={x.id} onClick={() => setI(k)} className={"tab" + (i === k ? " on" : "")} aria-pressed={i === k}>
              {i === k && <motion.span layoutId="tab-pill" className="tab-pill" transition={{ type: "spring", stiffness: 380, damping: 32 }} />}
              <span>{x.tab}</span>
            </button>))}
        </div></Reveal>
        <Reveal><div className="typo-grid">
          <div className="card typo-stage">
            <div className="between mono" style={{ fontSize: ".74rem" }}><span style={{ color: t.bad ? "var(--crimson)" : "var(--emerald)" }}>{t.bad ? "INJECTED ANOMALY PATTERN" : "BENIGN CONTROL"}</span><span style={{ color: "var(--text-3)" }}>{t.channels}</span></div>
            <TypoCanvas key={t.id} t={t} />
            <div className="legend mono"><span><i style={{ background: COL.s }} />source</span><span><i style={{ background: COL.m }} />pass-through</span><span><i style={{ background: COL.k }} />sink</span><span><i style={{ background: COL.b }} />benign hub</span></div>
          </div>
          <div className="card">
            <AnimatePresence mode="wait">
              <motion.div key={t.id} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.35 }}>
                <h3 style={{ fontSize: "1.45rem", marginBottom: 10 }}>{t.title}</h3>
                <p style={{ color: "var(--text-2)", fontSize: ".92rem", marginBottom: 22 }}>{t.desc}</p>
                {t.meters.map(([label, pct, val, color], k) => (
                  <div key={label} className="meter">
                    <div className="between" style={{ fontSize: ".78rem", color: "var(--text-2)" }}><span>{label}</span><span className="mono" style={{ color: "var(--text-1)" }}>{val}</span></div>
                    <div className="meter-track"><motion.div className="meter-fill" style={{ background: color }} initial={{ width: 0 }} animate={{ width: pct + "%" }} transition={{ duration: 1, delay: 0.15 + k * 0.1, ease: [0.22, 1, 0.36, 1] }} /></div>
                  </div>))}
                <div className="verdict mono" style={{ borderColor: t.bad ? "rgba(255,59,92,.4)" : "rgba(16,185,129,.4)", background: t.bad ? "rgba(255,59,92,.12)" : "rgba(16,185,129,.12)", color: t.bad ? "#fecdd3" : "#a7f3d0" }}>{t.verdict}</div>
              </motion.div>
            </AnimatePresence>
          </div>
        </div></Reveal>
      </div>
    </section>
  );
}
