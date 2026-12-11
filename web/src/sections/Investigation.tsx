import { motion, AnimatePresence } from "motion/react";
import { useRef, useState } from "react";
import { Reveal, SplitHeading, Magnetic } from "../components/Primitives";

const NODES = ["intake", "evidence", "retrieval", "synthesis", "verifier", "revise_or_finish", "finalize"];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
interface Claim { text: string; ids: string[]; ok: boolean; reason?: string }
const GOOD: Claim[] = [
  { text: "ACC48120 received ₹2,55,450 across 3 transfers (TX-90417, TX-90422, TX-90431) within 11 minutes.", ids: ["ACC48120", "TX-90417"], ok: true },
  { text: "Within 351 seconds, ₹2,50,600 left toward ACC51907 and ACC51924 — consistent with rapid pass-through.", ids: ["TX-90440", "TX-90447"], ok: true },
  { text: "This pattern is consistent with FATF guidance on funnel-style layering and warrants review. [FATF-RBA-014]", ids: ["FATF-RBA-014"], ok: true },
];
const BAD: Claim = { text: "ACC77777 is a known launderer who sent TX-99999 to the aggregator.", ids: ["ACC77777", "TX-99999"], ok: false, reason: "ACC77777 and TX-99999 not in evidence bundle · banned term “launderer”" };

export default function Investigation() {
  const [cur, setCur] = useState(-1);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [rejected, setRejected] = useState(false);
  const run = useRef(0);

  async function go(inject: boolean) {
    if (busy) return; const id = ++run.current; setBusy(true); setClaims([]); setLog([]); setRejected(false); setCur(-1);
    const L = (s: string) => setLog((l) => [...l, s]);
    for (let i = 0; i < NODES.length; i++) {
      if (run.current !== id) return;
      setCur(i); await sleep(i === 3 ? 900 : 650);
      if (i === 0) L("alert ALT-2026-0419 found");
      if (i === 1) L("evidence bundle loaded (read-only)");
      if (i === 2) L("retrieved 4 passages · FATF-RBA-014, FINCEN-ADV-031…");
      if (i === 3) { setClaims(inject ? [...GOOD.slice(0, 2), BAD] : GOOD); L(`draft v1 · ${inject ? 3 : 3} claims`); }
      if (i === 4) {
        if (inject) { setRejected(true); L("✗ verifier: 1 unsupported claim, 2 unknown IDs"); await sleep(900); L("↻ retry 1/2 → regenerate"); setCur(3); await sleep(800); setClaims(GOOD); setRejected(false); L("draft v2 · all IDs verified"); setCur(4); await sleep(700); L("✓ verifier: 0 unsupported"); }
        else L("✓ verifier: 0 unsupported, 0 banned terms");
      }
      if (i === 6) L("persisted report + trace · disclaimer attached");
    }
    setBusy(false);
  }
  return (
    <section id="investigation">
      <div className="container">
        <Reveal><div className="kicker">Act VI — evidence-grounded investigation</div></Reveal>
        <SplitHeading text={"Deterministic evidence.\nZero hallucinated claims."} />
        <Reveal delay={0.15}><p className="lead">The LLM never decides what is suspicious and never supplies facts. It drafts text; code checks every account, transaction and source ID before anything is shown.</p></Reveal>
        <div className="inv-grid">
          <Reveal><div className="card" style={{ height: "100%" }}>
            <div className="between"><h3 style={{ fontSize: "1.2rem" }}>Alert ALT-2026-0419 · <span style={{ color: "var(--crimson)" }}>ACC48120</span></h3><span className="tag" style={{ color: "var(--amber)" }}>score 0.918 · high band</span></div>
            <p className="mono" style={{ fontSize: ".72rem", color: "var(--text-3)", margin: "6px 0 18px" }}>Anomalous pattern, not guilt · evaluation window 09:00–10:25 UTC</p>
            <div className="path">
              {[["ACC30211", "₹84,200", "09:05"], ["ACC48120", "aggregator", "09:22"], ["ACC51907", "₹82,100", "09:28"]].map(([a, b, c], i) => (
                <motion.div key={a} className="path-node" initial={{ opacity: 0, scale: 0.7 }} whileInView={{ opacity: 1, scale: 1 }} viewport={{ once: true }} transition={{ delay: i * 0.25, type: "spring" }}>
                  <i className={i === 1 ? "hub" : ""} /><b className="mono">{a}</b><span>{b}</span><em className="mono">{c}</em>
                </motion.div>))}
              <motion.div className="path-line" initial={{ scaleX: 0 }} whileInView={{ scaleX: 1 }} viewport={{ once: true }} transition={{ duration: 1.1, delay: 0.3 }} />
            </div>
            <div className="drivers">
              {[["pass_through_ratio", 94], ["median_holding_time", 88], ["fan_symmetry", 74], ["burst_ratio", 66]].map(([n, v], i) => (
                <div key={n as string}><div className="between mono" style={{ fontSize: ".72rem" }}><span style={{ color: "var(--text-2)" }}>{n}</span><span>{v}%</span></div>
                  <div className="meter-track"><motion.div className="meter-fill" style={{ background: "linear-gradient(90deg,var(--cyan),var(--violet))" }} initial={{ width: 0 }} whileInView={{ width: v + "%" }} viewport={{ once: true }} transition={{ duration: 1, delay: 0.2 + i * 0.1 }} /></div></div>))}
            </div>
          </div></Reveal>
          <Reveal delay={0.12}><div className="card" style={{ height: "100%" }}>
            <div className="between" style={{ flexWrap: "wrap", gap: 10 }}>
              <h3 style={{ fontSize: "1.2rem" }}>Claim verification</h3>
              <div className="chip-row"><Magnetic onClick={() => go(false)}>{busy ? "Running…" : "▶ Run verified workflow"}</Magnetic><Magnetic variant="crimson" onClick={() => go(true)}>Inject bad claim</Magnetic></div>
            </div>
            <div className="lg-steps">
              {NODES.map((n, i) => (
                <div key={n} className={"lg-step mono" + (i === cur ? " cur" : i < cur ? " done" : "")}>
                  <motion.i animate={i === cur ? { scale: [1, 1.5, 1] } : { scale: 1 }} transition={{ repeat: i === cur ? Infinity : 0, duration: 0.9 }} />{n}
                </div>))}
            </div>
            <div className={"report" + (rejected ? " rejected" : "")}>
              {claims.length === 0 && <span style={{ color: "var(--text-3)" }}>Run the workflow to see a draft report appear and be verified claim by claim.</span>}
              <AnimatePresence>
                {claims.map((c, i) => (
                  <motion.p key={c.text} layout initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} transition={{ delay: i * 0.1 }} className={c.ok ? "claim ok" : "claim bad"}>
                    {c.text}{!c.ok && rejected && <small className="mono"> ✗ {c.reason}</small>}
                  </motion.p>))}
              </AnimatePresence>
            </div>
            <div className="trace mono"><AnimatePresence initial={false}>{log.map((l, i) => <motion.div key={i} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} style={{ color: l.startsWith("✗") ? "var(--crimson)" : l.startsWith("✓") ? "var(--emerald)" : undefined }}>{">"} {l}</motion.div>)}</AnimatePresence></div>
          </div></Reveal>
        </div>
      </div>
    </section>
  );
}
