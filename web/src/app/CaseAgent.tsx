import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CITY, RUN, TOOLS, applyStep, available, caseTime, disruptFlow, freshHyps, nextBestEvidence, parseCashouts, parseComplaints, parseIdentity, planRule, verdict,
  type CaseCtx, type CaseEdge, type CaseNode, type CashOut, type Complaint, type Decision, type Hyp, type IdentitySignal, type StepResult, type ToolId,
} from "../../shared/agent";
import type { Cluster, GhostCandidate, LiveTx } from "../../shared/live";
import { DECISIONS, buildCase, casePdf, loadCases, saveCase, sealCase, shareCase, type AuditEvent, type CaseDecision, type DecisionRec } from "../lib/caseFile";
import { download } from "../lib/dossier";

type Step = StepResult & { n: number; decision: Decision };
type Side = { identity: IdentitySignal[] | null; complaints: Complaint[] | null; cashouts: CashOut[] | null };
let sideP: Promise<Side> | null = null;
const loadSide = () => (sideP ??= (async () => {
  const get = async (f: string) => { try { const r = await fetch(`/live/${f}`); return r.ok ? await r.text() : null; } catch { return null; } };
  const [i, c, o] = await Promise.all([get("identity_signals.csv"), get("complaints.csv"), get("cashouts.csv")]);
  return { identity: i ? parseIdentity(i) : null, complaints: c ? parseComplaints(c) : null, cashouts: o ? parseCashouts(o) : null };
})());

const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const ICON: Record<ToolId, string> = { trace_flow: "⇢", victim_link: "☏", identity_links: "⌗", behaviour_shift: "∿", cash_out: "⇣", disruption: "✂", red_team: "⚔", next_best_evidence: "?" };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function llmPlan(hyps: Hyp[], ctx: CaseCtx, done: ToolId[], signal: AbortSignal): Promise<Decision | null> {
  const tools = (Object.keys(RUN) as ToolId[]).filter((t) => !done.includes(t) && available(ctx, t)).map((t) => ({ id: t, title: TOOLS[t].title, does: TOOLS[t].does, decision_support: !Object.keys(TOOLS[t].informs).length || !!TOOLS[t].always }));
  if (!tools.length) return { tool: null, why: "Every available tool has been run.", by: "rules" };
  try {
    const r = await fetch("/api/v1/agent/plan", { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.any([signal, AbortSignal.timeout(16000)]),
      body: JSON.stringify({ hypotheses: hyps.map((h) => ({ id: h.id, title: h.title, belief: Math.round(h.belief * 100) / 100 })), tools, done }) });
    if (!r.ok) return null;
    const d = await r.json() as { tool: ToolId | null; why: string; provider: string; model: string };
    if (d.tool && !tools.some((t) => t.id === d.tool)) return null;
    return { tool: d.tool, why: d.why, by: `${d.provider}/${d.model.split("/").pop()}` };
  } catch { return null; }
}

export default function CaseAgent({ target, clusters, stream, ghosts, name, onClose, onLinked, onDecided, autoRun, demoView, onDone, at, rerun = 0 }: {
  target: Cluster; clusters: Cluster[]; stream: () => LiveTx[]; ghosts: GhostCandidate[]; name: string; onClose: () => void; onLinked: (a: Set<string> | null) => void; onDecided?: () => void;
  autoRun?: boolean; demoView?: "observed" | "without"; onDone?: (hyps: Hyp[], final: StepResult, steps: number, results: StepResult[]) => void; at?: number; rerun?: number;
}) {
  const [side, setSide] = useState<Side | null>(null), [useSide, setUseSide] = useState(true), [planner, setPlanner] = useState<"auto" | "rules">("auto");
  const [steps, setSteps] = useState<Step[]>([]), [hyps, setHyps] = useState<Hyp[]>(freshHyps()), [running, setRunning] = useState(false), [thinking, setThinking] = useState<string | null>(null);
  const [final, setFinal] = useState<StepResult | null>(null), [cut, setCut] = useState<string | null>(null), [view, setView] = useState<"observed" | "without">("observed");
  const ctxRef = useRef<CaseCtx | null>(null), abort = useRef<AbortController | null>(null);
  const caseId = `LC-${target.pattern}-${target.hub}-${target.firstSeq}`, saved = useMemo(() => loadCases()[caseId], [caseId]);
  const [audit, setAudit] = useState<AuditEvent[]>(saved?.audit ?? []), [decision, setDecision] = useState<DecisionRec | null>(saved?.decision ?? null);
  const [choice, setChoice] = useState<CaseDecision | null>(null), [notes, setNotes] = useState(""), [analyst, setAnalyst] = useState(""), [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {                                                   // a decision recorded by another analyst (shared store)
    if (saved) return; const c = new AbortController();
    fetch(`/api/v1/live-cases?full=1&case_id=${encodeURIComponent(caseId)}`, { signal: c.signal }).then((r) => (r.ok ? r.json() : null)).then((x: { items?: { case?: { decision?: DecisionRec; audit?: AuditEvent[] } }[] } | null) => {
      const d = x?.items?.[0];
      if (d?.case?.decision) { setDecision((x) => x ?? d.case!.decision!); setAudit((x) => (x.length ? x : d.case!.audit ?? [])); }
    }).catch(() => {});
    return () => c.abort();
  }, [caseId, saved]);
  const log = (event: string, detail: string) => setAudit((a) => [...a, { at: new Date().toISOString(), event, detail }]);
  useEffect(() => { loadSide().then(setSide); }, []);
  useEffect(() => () => { abort.current?.abort(); onLinked(null); }, [target.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async () => {
    abort.current?.abort(); const ac = new AbortController(); abort.current = ac;
    const ctx: CaseCtx = { target, clusters, stream: stream().slice(), identity: useSide ? side?.identity ?? null : null, complaints: useSide ? side?.complaints ?? null : null, cashouts: useSide ? side?.cashouts ?? null : null, ghosts, at };
    ctxRef.current = ctx; setSteps([]); setFinal(null); setCut(null); setView("observed"); setRunning(true); onLinked(null);
    let h = freshHyps(); setHyps(h); const done: ToolId[] = [], acc: StepResult[] = []; let llmOk = planner === "auto";
    log("agent_run", `planner=${planner}, side_data=${useSide ? "synthetic" : "off"}, transfers=${ctx.stream.length}, as_of=${new Date(caseTime(ctx)).toISOString()}`);
    for (let i = 0; i < 8 && !ac.signal.aborted; i++) {
      setThinking("choosing the next check…");
      let d = llmOk ? await llmPlan(h, ctx, done, ac.signal) : null;
      if (llmOk && !d) llmOk = false;                                   // backend down or invalid answer: rules for the rest of this case
      d ??= planRule(ctx, h, done);
      if (!d.tool) {                                                   // decision-support checks always run once before the case closes
        const ds = (Object.keys(RUN) as ToolId[]).find((t) => !done.includes(t) && available(ctx, t) && (TOOLS[t].always || !Object.keys(TOOLS[t].informs).length));
        if (ds) d = { tool: ds, why: "Decision-support check that always runs once before the case closes (it does not change the questions).", by: "rules" };
      }
      if (ac.signal.aborted) return;
      if (!d.tool) { setThinking(null); setSteps((s) => [...s, { tool: "next_best_evidence", title: "Stop", summary: d!.why, facts: [], deltas: [], n: i + 1, decision: d! }]); break; }
      setThinking(`${TOOLS[d.tool].title.toLowerCase()}…`); await wait(450);
      const r = RUN[d.tool as Exclude<ToolId, "next_best_evidence">](ctx); done.push(d.tool); acc.push(r); h = applyStep(h, r);
      setSteps((s) => [...s, { ...r, n: i + 1, decision: d! }]); setHyps(h); log("step", `${i + 1} ${d.tool} (chosen by ${d.by})${r.unavailable ? " - data unavailable" : ""}`);
      await wait(550);
    }
    if (ac.signal.aborted) return;
    const nb = nextBestEvidence(ctx, h, acc); setFinal(nb); setThinking(null); setRunning(false);
    log("agent_done", h.map((x) => `${x.id}=${verdict(x.belief)}`).join(", ")); onDone?.(h, nb, acc.length, acc);
    const linked = new Set(acc.flatMap((r) => (r.nodes ?? []).filter((n) => n.kind === "linked" || n.kind === "beyond").map((n) => n.id)));
    onLinked(linked.size ? linked : null);
  };

  const autoRan = useRef(false);
  useEffect(() => { if (autoRun && side && !autoRan.current) { autoRan.current = true; void run(); } }, [autoRun, side]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (rerun > 0 && side) void run(); }, [rerun]); // eslint-disable-line react-hooks/exhaustive-deps

  // merged case map
  const map = useMemo(() => {
    const nodes = new Map<string, CaseNode>(), edges: CaseEdge[] = [], rank: Record<string, number> = { origin: 5, member: 5, end: 5, victim: 4, beyond: 3, cash: 3, linked: 2, signal: 1 };
    for (const s of steps) { for (const n of s.nodes ?? []) { const o = nodes.get(n.id); if (!o || rank[n.kind] > rank[o.kind]) nodes.set(n.id, n); } edges.push(...(s.edges ?? [])); }
    return { nodes: [...nodes.values()], edges };
  }, [steps]);
  const dis = steps.find((s) => s.tool === "disruption"), trace = steps.find((s) => s.tool === "trace_flow"), cash = steps.find((s) => s.tool === "cash_out"), red = steps.find((s) => s.tool === "red_team");
  const sim = useMemo(() => (cut && ctxRef.current ? { ...disruptFlow(ctxRef.current, new Set([cut])), b: dis?.bottlenecks?.find((b) => b.account === cut) } : null), [cut, dis]);
  useEffect(() => { if (dis?.bottlenecks?.[0] && !cut) setCut(dis.bottlenecks[0].account); }, [dis, cut]);
  const record = () => {
    if (!choice || notes.trim().length < 10) return;
    const d: DecisionRec = { decision: choice, notes: notes.trim().slice(0, 2000), analyst: analyst.trim().slice(0, 60), at: new Date().toISOString() };
    const a = [...audit, { at: d.at, event: "decision", detail: `${choice}${d.analyst ? " by " + d.analyst : ""}` }];
    setDecision(d); setAudit(a); const local = saveCase(caseId, { decision: d, audit: a });
    setMsg("Saving…");
    void (async () => {
      const c = await sealCase(buildCase({ caseId, target, hyps, steps, final, decision: d, audit: a, side: !!(ctxRef.current?.identity || ctxRef.current?.complaints), seen: ctxRef.current?.stream.length ?? 0 }));
      const r = await shareCase(c);
      setMsg(r ? `Saved to the shared case store (version ${r.version}${r.seal_ok ? ", seal verified by the server" : ", seal NOT verified"}).` : local ? "Backend unavailable: saved in this browser only." : "Not saved: backend and browser storage are unavailable. Download the case file.");
      onDecided?.();
    })();
  };
  const exportCase = async (kind: "pdf" | "json") => {
    const a = [...audit, { at: new Date().toISOString(), event: "export", detail: kind }]; setAudit(a);
    const c = await sealCase(buildCase({ caseId, target, hyps, steps, final, decision, audit: a, side: !!(ctxRef.current?.identity || ctxRef.current?.complaints), seen: ctxRef.current?.stream.length ?? 0 }));
    if (kind === "json") download(`${caseId}.json`, JSON.stringify(c, null, 2), "application/json"); else download(`${caseId}.pdf`, casePdf(c) as BlobPart, "application/pdf");
    if (decision) saveCase(caseId, { decision, audit: a });
  };
  useEffect(() => { if (demoView && dis) setView(demoView); }, [demoView, dis]);
  const settled = hyps.filter((x) => verdict(x.belief) !== "open"), open = hyps.filter((x) => verdict(x.belief) === "open");

  return (
    <motion.div className="card live-inv case" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}>
      <div className="live-inv-head">
        <div><div className="kicker">Case agent · {name} · {target.hub}</div>
          <p className="sub" style={{ margin: 0 }}>One agent runs every check: it tracks three questions, picks the tool most likely to settle the least-certain one, and stops when nothing left would change the picture.</p></div>
        <button className="btn btn-ghost sm" onClick={onClose}>Close</button>
      </div>
      <div className="case-ctl">
        <button className="btn btn-primary sm" onClick={run} disabled={running || !side}>{running ? "Investigating…" : steps.length ? "↻ Re-run agent" : "▶ Investigate with agent"}</button>
        <label className="mono case-opt"><span>planner</span><select value={planner} onChange={(e) => setPlanner(e.target.value as "auto" | "rules")} disabled={running}><option value="auto">LLM if backend is up, else rules</option><option value="rules">rules only</option></select></label>
        {ctxRef.current && steps.length > 0 && <span className="mono case-opt" title="Records dated after this moment (complaints, withdrawals) are not used; re-run later to include them.">as of {new Date(caseTime(ctxRef.current)).toISOString().slice(5, 16).replace("T", " ")} UTC</span>}
        {decision && !final && <span className="mono case-opt" style={{ color: "var(--cyan)" }}>decision on file: {DECISIONS[decision.decision].label.toLowerCase()} ({decision.at.slice(0, 10)})</span>}
        <label className="mono case-opt"><input type="checkbox" checked={useSide} onChange={(e) => setUseSide(e.target.checked)} disabled={running} /> synthetic device, complaint &amp; cash-out data</label>
      </div>
      <div className="note-banner mono case-note">Identity signals, complaints and cash-outs are synthetic with links planted on purpose (plus decoys: an office IP shared by 40 staff, shared home routers, unrelated complaints, a busy mall ATM, customers who travel). This shows the workflow, not detection power. The LLM only chooses the next check from hypothesis levels; it never sees account IDs or amounts, and every fact comes from deterministic code. No action is recommended or taken.</div>

      <div className="case-grid">
        <section className="case-steps" aria-live="polite">
          <h2>Agent trace</h2>
          {!steps.length && !running && <div className="live-empty mono">Press “Investigate with agent”. Tools: {Object.values(TOOLS).map((t) => t.title.toLowerCase()).join(" · ")}.</div>}
          <AnimatePresence initial={false}>
            {steps.map((s) => (
              <motion.div key={s.n} className={"cstep" + (s.unavailable ? " na" : "") + (s.title === "Stop" ? " stop" : "")} initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }}>
                <div className="cstep-n mono">{s.title === "Stop" ? "■" : ICON[s.tool]}</div>
                <div>
                  <div className="cstep-t"><b>{s.title}</b><span className="mono cstep-by">{s.decision.by === "rules" ? "rule planner" : `LLM · ${s.decision.by}`}</span></div>
                  {s.title !== "Stop" && <div className="cstep-why">why: {s.decision.why}</div>}
                  <div className="cstep-sum">{s.summary}</div>
                  {s.facts.length > 0 && <ul className="cstep-f">{s.facts.map((f, i) => <li key={i}>{f}</li>)}</ul>}
                  {s.deltas.length > 0 && <div className="cstep-d mono">{s.deltas.map((d, i) => <span key={i} className={d.d > 0 ? "up" : "dn"}>{hyps.find((h) => h.id === d.h)!.title} {d.d > 0 ? "+" : ""}{d.d.toFixed(2)}</span>)}</div>}
                </div>
              </motion.div>))}
          </AnimatePresence>
          {thinking && <div className="live-empty mono"><span className="spin" /> {thinking}</div>}
        </section>

        <section>
          <h2>Questions</h2>
          {hyps.map((h) => (
            <div key={h.id} className="hyp">
              <div className="hyp-t"><b>{h.title}</b><span className={"chip " + (verdict(h.belief) === "supported" ? "alert" : verdict(h.belief) === "open" ? "watching" : "ok")}>{verdict(h.belief)}</span></div>
              <div className="sub" style={{ margin: "2px 0 6px" }}>{h.question}</div>
              <div className="hyp-bar"><em /><motion.i animate={{ left: `${50 + Math.min(0, h.belief) * 50}%`, width: `${Math.abs(h.belief) * 50}%` }} className={h.belief >= 0 ? "pos" : "neg"} /></div>
              <div className="hyp-ax mono"><span>not supported</span><span>open</span><span>supported</span></div>
              {h.evidence.length > 0 && <ul className="hyp-ev">{h.evidence.map((e, i) => <li key={i} className={e.d > 0 ? "up" : "dn"}><span className="mono">{e.d > 0 ? "▲" : "▼"}</span> {e.text}</li>)}</ul>}
            </div>))}
          <p className="note mono">Levels are transparent heuristics from the listed evidence, not probabilities.</p>
        </section>
      </div>

      {map.nodes.length > 0 && (
        <section className="case-mapwrap">
          <div className="case-maphead">
            <h2>Case map · victims → network → end points, with shared identifiers</h2>
            {dis && <div className="seg mono" role="radiogroup" aria-label="map view">
              <button role="radio" aria-checked={view === "observed"} className={view === "observed" ? "on" : ""} onClick={() => setView("observed")}>Observed</button>
              <button role="radio" aria-checked={view === "without"} className={view === "without" ? "on" : ""} onClick={() => setView("without")}>Without {cut ?? "…"}</button></div>}
          </div>
          <CaseMap nodes={map.nodes} edges={map.edges} blocked={view === "without" && sim ? sim.blockedTx : null} cut={view === "without" ? cut : null} pickable={dis ? new Set(dis.bottlenecks!.map((b) => b.account)) : null} onPick={(a) => { setCut(a); setView("without"); }} />
          {dis && sim && <div className="case-sim mono">{view === "without" ? <>Simulation: if <b>{cut}</b> had been unavailable, <b>{Math.round(sim.interrupted * 100)} %</b> of the observed flow would not have moved. It also had <b>{sim.b?.collateralTx ?? 0}</b> unrelated transfer{sim.b?.collateralTx === 1 ? "" : "s"} ({inr(sim.b?.collateralAmount ?? 0)}) that day. Click another account in the network to compare. Decision support only.</> : <>Click a network account, or “Without …”, to simulate it being unavailable.</>}</div>}
        </section>)}

      {cash?.recovery && <CashPanel step={cash} />}

      {(trace || red || final) && (
        <div className="case-grid3">
          {trace?.leads && <section><h2>Leads by traced amount</h2>
            {trace.leads.length ? <table className="tbl"><thead><tr><th>account</th><th className="r">traced</th><th>status</th></tr></thead><tbody>{trace.leads.slice(0, 6).map((l) => <tr key={l.account}><td className="mono">{l.account}</td><td className="r mono">{inr(l.traced)} <span className="dim">{Math.round(l.share * 100)}%</span></td><td className="mono">{l.onward ? "moved on" : "no onward seen"}{l.inOtherAlert ? " · other alert" : ""}</td></tr>)}</tbody></table> : <div className="live-empty mono">The money circles back; there are no end points.</div>}
            <p className="note mono">A traced amount is not a recoverable balance; that needs current balances and later records.</p></section>}
          {red?.probes && <section><h2>Red-team: harder variants</h2>
            {red.probes.map((p) => <div key={p.name} className="probe mono"><span className={p.detected ? "ok" : "bad"}>{p.detected ? "still alerts" : "evades"}</span><span>{p.name}</span><span className="r">{p.score.toFixed(2)}</span></div>)}
            <p className="note mono">Variants the detector misses are candidates for new rules or model training.</p></section>}
          {final?.requests && <section><h2>Next-best evidence</h2>
            <ol className="nbe">{final.requests.map((r, i) => <li key={i}><div>{r.request}</div><div className="nbe-bar"><i style={{ width: `${Math.min(1, r.value) * 100}%` }} /></div><div className="mono dim">would settle: {hyps.find((h) => h.id === r.resolves)!.title.toLowerCase()} · value {r.value.toFixed(2)}</div></li>)}</ol>
            <p className="note mono">Requests for an authorized investigator to decide on. The agent does not fetch them.</p></section>}
        </div>)}

      {final && <div className="case-sum">
        <b>Case summary.</b> {settled.length ? settled.map((x) => `${x.title}: ${verdict(x.belief)}`).join("; ") + "." : "No question is settled."} {open.length ? `Still open: ${open.map((x) => x.title.toLowerCase()).join(", ")}.` : ""} {final.requests?.[0] ? `Most useful next evidence: ${/^[A-Z][a-z]/.test(final.requests[0].request) ? final.requests[0].request.charAt(0).toLowerCase() + final.requests[0].request.slice(1) : final.requests[0].request}.` : ""} An analyst reviews and decides.
      </div>}

      {final && <section className="case-decide">
        <h2>Analyst decision</h2>
        {decision ? <div className="case-dec mono"><b>{DECISIONS[decision.decision].label}</b> · {decision.analyst || "analyst not named"} · {decision.at.slice(0, 16).replace("T", " ")} UTC<div className="sub" style={{ margin: "4px 0 0" }}>{decision.notes}</div>
          <button className="btn btn-ghost sm" style={{ marginTop: 8 }} onClick={() => { setChoice(decision.decision); setNotes(decision.notes); setAnalyst(decision.analyst); setDecision(null); }}>Revise decision</button></div> : (<>
          <div className="dec-opts" role="radiogroup" aria-label="decision">{(Object.keys(DECISIONS) as CaseDecision[]).map((k) => (
            <button key={k} role="radio" aria-checked={choice === k} className={"dec-opt" + (choice === k ? " on" : "")} onClick={() => setChoice(k)}><b>{DECISIONS[k].label}</b><span>{DECISIONS[k].help}</span></button>))}</div>
          <div className="dec-row">
            <textarea className="dec-notes" placeholder="Reason for the decision (required, at least 10 characters)" value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} aria-label="decision notes" />
            <div className="dec-side"><input className="dec-in mono" placeholder="analyst initials (optional)" value={analyst} maxLength={60} onChange={(e) => setAnalyst(e.target.value)} aria-label="analyst" />
              <button className="btn btn-primary sm" disabled={!choice || notes.trim().length < 10} onClick={record}>Record decision</button></div>
          </div></>)}
        {msg && <div className="note mono">{msg}</div>}
        <div className="dec-export"><button className="btn btn-ghost sm" onClick={() => exportCase("pdf")}>⤓ Case file (PDF)</button><button className="btn btn-ghost sm" onClick={() => exportCase("json")}>⤓ Case file (JSON)</button>
          <span className="note mono">Includes the agent trace, evidence, decision, audit trail and a SHA-256 seal. There is no option to restrict an account.</span></div>
        <details className="case-audit"><summary className="mono">Audit trail ({audit.length} events)</summary>{audit.map((a, i) => <div key={i} className="mono a-row"><span>{a.at.slice(11, 19)}</span><span>{a.event}</span><span>{a.detail}</span></div>)}</details>
      </section>}
    </motion.div>
  );
}

// ---- layered SVG case map ------------------------------------------------------------------------------------------------------------
const COL: Record<string, number> = { victim: 0, origin: 1, member: 2, end: 3, beyond: 4, cash: 4 };
function CaseMap({ nodes, edges, blocked, cut, pickable, onPick }: { nodes: CaseNode[]; edges: CaseEdge[]; blocked: Set<string> | null; cut: string | null; pickable: Set<string> | null; onPick: (a: string) => void }) {
  const W = 1000, colX = [70, 270, 480, 690, 900];
  const flow = nodes.filter((n) => n.kind in COL), low = nodes.filter((n) => n.kind === "signal"), linked = nodes.filter((n) => n.kind === "linked");
  const cols = [0, 1, 2, 3, 4].map((c) => flow.filter((n) => COL[n.kind] === c)), rows = Math.max(1, ...cols.map((c) => c.length));
  const top = 34, gap = Math.max(30, Math.min(46, 300 / rows)), flowH = top + rows * gap, sigY = flowH + 40, linkY = sigY + 70, H = linked.length ? linkY + 30 : low.length ? sigY + 30 : flowH + 10;
  const pos = new Map<string, { x: number; y: number }>();
  cols.forEach((c, ci) => c.forEach((n, i) => pos.set(n.id, { x: colX[ci], y: top + (rows - c.length) * gap / 2 + i * gap })));
  low.forEach((n, i) => pos.set(n.id, { x: 120 + (i + 0.5) * (760 / low.length), y: sigY }));
  linked.forEach((n, i) => pos.set(n.id, { x: 80 + (i + 0.5) * (840 / linked.length), y: linkY }));
  const maxAmt = Math.max(1, ...edges.filter((e) => e.kind === "money").map((e) => e.amount ?? 0));
  const color: Record<string, string> = { victim: "#fb7185", origin: "#94a3b8", member: "#ff3b5c", end: "#ffb02e", beyond: "#38bdf8", cash: "#34d399", signal: "#a78bfa", linked: "#c4b5fd" };
  return (
    <div className="case-map"><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="case map">
      {["complaints", "origins", "network", "end points", nodes.some((n) => n.kind === "cash") ? "beyond · cash-out" : "beyond"].map((t, i) => cols[i].length ? <text key={t} x={colX[i]} y={14} className="cm-col">{t}</text> : null)}
      {edges.map((e, i) => {
        const a = pos.get(e.a), b = pos.get(e.b); if (!a || !b) return null;
        const off = e.kind === "money" && !!blocked && (e.tx ?? []).every((t) => blocked.has(t)), mx = (a.x + b.x) / 2;
        const d = e.kind === "money" ? `M${a.x},${a.y} C${mx},${a.y} ${mx},${b.y} ${b.x},${b.y}` : `M${a.x},${a.y} L${b.x},${b.y}`;
        return <motion.path key={i} d={d} initial={{ pathLength: 0, opacity: 0 }} animate={{ pathLength: 1, opacity: off ? 0.18 : e.kind === "money" ? 0.85 : 0.6 }} transition={{ duration: 0.6 }}
          className={"cm-e " + e.kind + (off ? " off" : "")} strokeWidth={e.kind === "money" ? 1.2 + 5 * Math.sqrt((e.amount ?? 0) / maxAmt) : 1.2} />;
      })}
      {nodes.map((n) => { const p = pos.get(n.id); if (!p) return null; const isCut = cut === n.id, can = pickable?.has(n.id);
        return <motion.g key={n.id} initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} style={{ transformOrigin: `${p.x}px ${p.y}px`, cursor: can ? "pointer" : "default" }} onClick={() => can && onPick(n.id)}>
          {n.kind === "cash" ? <rect x={p.x - 7} y={p.y - 6} width={14} height={12} rx={2} fill="rgba(52,211,153,.22)" stroke={color.cash} />
            : n.kind === "signal" ? <rect x={p.x - 7} y={p.y - 7} width={14} height={14} rx={3} transform={`rotate(45 ${p.x} ${p.y})`} fill="rgba(167,139,250,.25)" stroke={color.signal} />
            : <circle cx={p.x} cy={p.y} r={n.kind === "member" ? 8 : 6} fill={isCut ? "transparent" : color[n.kind]} stroke={isCut ? "#e2e8f0" : can ? "#fff" : "none"} strokeDasharray={isCut ? "3 3" : undefined} strokeWidth={can ? 1.2 : 1.5} />}
          {isCut && <path d={`M${p.x - 6},${p.y - 6} L${p.x + 6},${p.y + 6} M${p.x + 6},${p.y - 6} L${p.x - 6},${p.y + 6}`} stroke="#e2e8f0" strokeWidth={1.5} />}
          <text x={p.x} y={p.y + (n.kind === "signal" ? 22 : 19)} className="cm-l">{n.label.length > 18 ? n.label.slice(0, 17) + "…" : n.label}</text>
          {n.sub && <text x={p.x} y={p.y + (n.kind === "signal" ? 33 : 30)} className="cm-s">{n.sub}</text>}
        </motion.g>; })}
    </svg>
      <div className="cm-legend mono"><span><i className="lg money" />money (width = amount)</span><span><i className="lg complaint" />complaint</span><span><i className="lg identity" />shared device / phone / IP</span><span><i className="lg link" />transacts with members</span>{nodes.some((n) => n.kind === "cash") && <span><i className="lg cash" />cash-out (ATM, agent, crypto desk)</span>}</div>
    </div>
  );
}

// ---- where the money left: recovery bars + schematic cash-out map ----------------------------------------------------------------
const LBL: Record<string, [number, number, boolean]> = { Mumbai: [-6, -3, true], Ahmedabad: [-6, 3, true], Bengaluru: [-6, 11, true], Pune: [6, 12, false] };   // label offsets so neighbours don't collide
const hm = (t: number) => new Date(t).toISOString().slice(11, 16);
function CashPanel({ step }: { step: StepResult }) {
  const rec = step.recovery ?? [], geo = step.geo ?? [], travel = step.travel ?? [], max = Math.max(1, ...rec.map((r) => r.received));
  const held = rec.reduce((s, r) => s + r.held, 0), physical = geo.filter((e) => CITY[e.city]), online = geo.filter((e) => !CITY[e.city]);
  const X = (lon: number) => 22 + ((lon - 68) / 22) * 300, Y = (lat: number) => 330 - ((lat - 8) / 23) * 300;
  const used = new Set(physical.map((e) => e.city)), maxAmt = Math.max(1, ...geo.map((e) => e.amount));
  const at = (e: { city: string; terminal: string }) => { const [la, lo] = CITY[e.city], k = [...new Set(physical.filter((x) => x.city === e.city).map((x) => x.terminal))].indexOf(e.terminal); return { x: X(lo) + k * 13, y: Y(la) - k * 9 }; };
  return (
    <section className="case-cash">
      <h2>Where the money left · cash-out &amp; recovery</h2>
      <div className="cash-grid">
        <div>
          <div className="cash-total mono">Possibly still in the banking system: <b>{inr(held)}</b></div>
          {rec.map((r) => (
            <div key={r.account} className="cash-row">
              <div className="cash-l mono"><span>{r.rank ? <em>#{r.rank}</em> : null}{r.account}</span><span className="dim">{inr(r.received)} in{r.outAfterMin !== null ? ` · first out after ${r.outAfterMin} min` : " · nothing out yet"}</span></div>
              <div className="cash-bar" style={{ width: `${Math.max(8, (r.received / max) * 100)}%` }} title={`moved on ${inr(r.movedOn)} · cash ${inr(r.cashed)} · crypto ${inr(r.crypto)} · possibly held ${inr(r.held)}`}>
                {(["movedOn", "cashed", "crypto", "held"] as const).map((k) => r[k] > 0 ? <motion.i key={k} className={k} initial={{ width: 0 }} animate={{ width: `${(r[k] / r.received) * 100}%` }} transition={{ duration: 0.7 }} /> : null)}
              </div>
              {r.held > 0 && <div className="cash-held mono">{inr(r.held)} possibly held</div>}
            </div>))}
          <div className="cm-legend mono"><span><i className="sw movedOn" />moved on</span><span><i className="sw cashed" />cash</span><span><i className="sw crypto" />crypto</span><span><i className="sw held" />possibly held</span></div>
          <p className="note mono">Ranked by how much of the traced money may still be in each account. An upper bound from observed records, not a balance. Any hold or recall request is an investigator's decision under the bank's procedures.</p>
        </div>
        <div>
          {step.geo ? <>
            <svg viewBox="0 0 344 344" className="cash-map" role="img" aria-label="schematic map of cash-out locations">
              {[10, 15, 20, 25, 30].map((la) => <line key={la} x1={14} x2={330} y1={Y(la)} y2={Y(la)} className="cg" />)}
              {[70, 75, 80, 85, 90].map((lo) => <line key={lo} y1={20} y2={336} x1={X(lo)} x2={X(lo)} className="cg" />)}
              {Object.entries(CITY).map(([c, [la, lo]]) => { const [dx, dy, end] = LBL[c] ?? [5, 11, false]; return <g key={c}><circle cx={X(lo)} cy={Y(la)} r={2.2} className={"cc" + (used.has(c) ? " on" : "")} /><text x={X(lo) + dx} y={Y(la) + dy} textAnchor={end ? "end" : "start"} className={"cl" + (used.has(c) ? " on" : "")}>{c}</text></g>; })}
              {travel.map((t, i) => { const a = CITY[t.from], b = CITY[t.to]; return <g key={i}><motion.line x1={X(a[1])} y1={Y(a[0])} x2={X(b[1])} y2={Y(b[0])} className="ctrav" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1 }} />
                <text x={(X(a[1]) + X(b[1])) / 2} y={(Y(a[0]) + Y(b[0])) / 2 - 6} className="ctl">{t.min} min · {t.km.toLocaleString("en-IN")} km</text></g>; })}
              {physical.map((e, i) => { const p = at(e), bad = e.flags.length > 0; return <motion.circle key={e.id} cx={p.x} cy={p.y} r={4 + 9 * Math.sqrt(e.amount / maxAmt)} className={"cev" + (bad ? " bad" : "")} initial={{ opacity: 0, scale: 0 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.15 * i }} style={{ transformOrigin: `${p.x}px ${p.y}px` }}><title>{`${e.account} · ${e.method.replace("_", " ")} · ${inr(e.amount)} · ${e.terminal}`}</title></motion.circle>; })}
            </svg>
            <div className="cash-ev mono">{geo.map((e) => <div key={e.id} className={e.flags.length ? "bad" : ""}><span>{hm(e.t)}</span><span>{e.account}</span><span>{e.method.replace("_", " ")} · {e.city === "online" ? "online" : e.city}</span><span className="r">{inr(e.amount)}</span>{e.flags.length > 0 && <em>{e.flags.join(", ")}</em>}</div>)}
              {!geo.length && <div className="none">no cash-out recorded for these accounts yet</div>}</div>
            {online.length > 0 && <p className="note mono">Crypto P2P desks have no location; their KYC records are in the next-best evidence list.</p>}
            <p className="note mono">Schematic: city positions only, not a map of borders. Times UTC.</p>
          </> : <div className="live-empty mono">Cash-out records are not loaded, so withdrawals and locations are unknown.</div>}
        </div>
      </div>
    </section>
  );
}
