import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LiveEngine, evaluate, parseLiveCsv, type Cluster, type GhostCandidate, type Evaluation, type LabelledTx, type LiveTx, type Pattern } from "../../shared/live";
import LiveGraph, { type GraphApi } from "./LiveGraph";
import CaseAgent from "./CaseAgent";
import CaseQueue from "./CaseQueue";
import DemoGuide, { type DemoStep } from "./DemoGuide";
import type { Hyp, StepResult } from "../../shared/agent";
import "../styles/live.css";

type Mode = "inject" | "full";
type Phase = "loading" | "idle" | "running" | "paused" | "done";
const DEMO_STEPS = 10, SPEEDS = [1, 5, 10, 50] as const, BASE_RATE = 1.5;   // transactions per second at 1×
const NAMES: Record<Pattern, string> = { funnel: "Fan-in / fan-out funnel", chain: "Layering chain", smurf: "Split & reconverge", cycle: "Cyclic wash" };
const LVL = { watching: 1, suspicious: 2, alert: 3 } as const;
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const utc = (t: number) => new Date(t).toISOString().replace("T", " ").slice(0, 16) + " UTC";
const hhmm = (t: number) => new Date(t).toISOString().slice(11, 16);

interface Data { normal: LabelledTx[]; mule: LabelledTx[]; combined: LabelledTx[] }
interface Stats { n: number; amount: number; velocity: number; active: number; evMin: number | null; ms: number; eventT: number }

export default function LiveView() {
  const [mode, setMode] = useState<Mode>("inject"), [phase, setPhase] = useState<Phase>("loading"), [speed, setSpeed] = useState<number>(5);
  const [data, setData] = useState<Data | null>(null), [loadErr, setLoadErr] = useState<string | null>(null);
  const [custom, setCustom] = useState<{ name: string; rows: LabelledTx[] } | null>(null), [csvMsg, setCsvMsg] = useState<string | null>(null), [paste, setPaste] = useState(false), [pasteText, setPasteText] = useState("");
  const [clusters, setClusters] = useState<Cluster[]>([]), [recent, setRecent] = useState<(LiveTx & { lvl: number })[]>([]);
  const [stats, setStats] = useState<Stats>({ n: 0, amount: 0, velocity: 0, active: 0, evMin: null, ms: 0, eventT: 0 });
  const [progress, setProgress] = useState(0), [banner, setBanner] = useState<Cluster | null>(null), [selected, setSelected] = useState<string | null>(null), [ev, setEv] = useState<Evaluation | null>(null), [pauseOnAlert, setPauseOnAlert] = useState(false);

  const graph = useRef<GraphApi>(null), engine = useRef(new LiveEngine()), levels = useRef(new Map<string, number>()), edgeLevels = useRef(new Map<string, number>());
  const R = useRef({ queue: [] as LabelledTx[], idx: 0, acc: 0, labels: new Map<string, string>(), times: new Map<string, number>(), amount: 0, ms: 0, ingested: 0, stamps: [] as number[], lastSeen: new Map<string, number>(), seen: [] as LiveTx[], recent: [] as (LiveTx & { lvl: number })[], evMin: null as number | null, baselineEnd: 0, pauseOnAlert: false, until: 0 });
  R.current.pauseOnAlert = pauseOnAlert;
  // "Watch a file": a CSV on the user's computer, re-read every second (File System Access API; nothing is uploaded)
  const watch = useRef<{ handle: FileSystemFileHandle; name: string; ids: Set<string>; size: number; mod: number; rows: number } | null>(null);
  const [watchName, setWatching] = useState<string | null>(null);

  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        const get = async (f: string) => { const r = await fetch(`/live/${f}`); if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`); const p = parseLiveCsv(await r.text()); if (!p.rows.length) throw new Error(`${f}: ${p.errors[0] ?? "no rows"}`); return p.rows; };
        const [normal, mule, combined] = await Promise.all([get("normal_transactions.csv"), get("mule_transactions.csv"), get("live_demo_combined.csv")]);
        if (!dead) { setData({ normal, mule, combined }); setPhase("idle"); }
      } catch (e) { if (!dead) { setLoadErr(String((e as Error).message)); setPhase("idle"); } }
    })();
    return () => { dead = true; };
  }, []);

  const rebuildLevels = useCallback(() => {
    levels.current.clear(); edgeLevels.current.clear();
    for (const c of engine.current.snapshot()) { const l = LVL[c.status]; for (const a of c.accounts) if (l > (levels.current.get(a) ?? 0)) levels.current.set(a, l); for (const t of c.txs) if (l > (edgeLevels.current.get(t) ?? 0)) edgeLevels.current.set(t, l); }
  }, []);

  /** Loads the baseline silently (history) and queues the stream that will be replayed. */
  const prepare = useCallback((m: Mode) => {
    if (!data) return;
    const r = R.current, e = engine.current; e.reset(); graph.current?.clear(); levels.current.clear(); edgeLevels.current.clear();
    const base = m === "inject" ? data.normal : [], stream = watch.current ? [] : m === "inject" ? (custom?.rows ?? data.mule) : (custom?.rows ?? data.combined);
    if (watch.current) Object.assign(watch.current, { ids: new Set(), size: -1, mod: -1, rows: 0 });   // re-read the whole file after a reset
    Object.assign(r, { until: 0, idx: 0, acc: 0, amount: 0, ms: 0, ingested: 0, stamps: [], lastSeen: new Map(), seen: base.map((x) => x.tx), recent: [], evMin: null });
    r.labels = new Map([...base, ...stream].map((x) => [x.tx.id, x.label])); r.times = new Map([...base, ...stream].map((x) => [x.tx.id, x.tx.t]));
    for (const x of base) { e.ingest(x.tx); r.lastSeen.set(x.tx.src, x.tx.t); r.lastSeen.set(x.tx.dst, x.tx.t); }
    r.baselineEnd = base.length ? base[base.length - 1].tx.t : 0;
    const cut = r.baselineEnd - 24 * 3600_000; for (const x of base) if (x.tx.t >= cut) graph.current?.add(x.tx, false);
    rebuildLevels(); r.queue = stream;
    const active = [...r.lastSeen.values()].filter((t) => t >= r.baselineEnd - 24 * 3600_000).length;
    setClusters(e.snapshot()); setRecent([]); setProgress(0); setBanner(null); setSelected(null); setEv(null); setStats({ n: 0, amount: 0, velocity: 0, active, evMin: null, ms: 0, eventT: r.baselineEnd });
    setPhase("idle");
  }, [data, custom, rebuildLevels]);

  useEffect(() => { if (data) prepare(mode); }, [data, mode, custom, prepare]);

  const finish = useCallback(() => {
    const r = R.current; setPhase("done"); setEv(evaluate(engine.current.snapshot(), r.labels, r.times));
  }, []);

  // replay loop
  useEffect(() => {
    if (phase !== "running") return;
    let last = performance.now();
    const id = setInterval(() => {
      const r = R.current, e = engine.current, now = performance.now(), dt = (now - last) / 1000; last = now;
      if (watch.current && r.idx >= r.queue.length) { r.acc = 0; return; }   // waiting for new rows in the watched file
      r.acc += dt * (watch.current ? Math.max(speed, 10) : speed) * BASE_RATE; let n = Math.floor(r.acc); r.acc -= n;
      if (n <= 0) return;
      let any = false, raised: Cluster | null = null, reached = false;
      while (n-- > 0 && r.idx < r.queue.length) {
        if (r.until && r.queue[r.idx].tx.t > r.until) { reached = true; break; }   // demo fast-forward target

        const row = r.queue[r.idx++], res = e.ingest(row.tx); r.seen.push(row.tx); r.ingested++; r.amount += row.tx.amount; r.ms += res.ms; r.stamps.push(now);
        r.lastSeen.set(row.tx.src, row.tx.t); r.lastSeen.set(row.tx.dst, row.tx.t); graph.current?.add(row.tx, true);
        if (res.changed.length) any = true;
        for (const c of res.raised) { raised = c; r.evMin = ((c.alertT ?? c.lastT) - c.firstT) / 60000; }
        r.recent.unshift({ ...row.tx, lvl: 0 }); if (r.recent.length > 40) r.recent.pop();
        if (raised && r.pauseOnAlert) break;
      }
      if (any) rebuildLevels();
      for (const t of r.recent) t.lvl = edgeLevels.current.get(t.id) ?? 0;
      r.stamps = r.stamps.filter((s) => now - s < 3000);
      const eventT = r.queue[Math.max(0, r.idx - 1)]?.tx.t ?? r.baselineEnd, cut = eventT - 24 * 3600_000;
      setRecent(r.recent.slice(0, 14)); setClusters(e.snapshot()); setProgress(r.idx / Math.max(1, r.queue.length));
      setStats({ n: r.ingested, amount: r.amount, velocity: r.stamps.length / 3, active: [...r.lastSeen.values()].filter((t) => t >= cut).length, evMin: r.evMin, ms: r.ingested ? r.ms / r.ingested : 0, eventT });
      if (raised) { setBanner(raised); if (r.pauseOnAlert) setPhase("paused"); }
      if (reached) { r.until = 0; setPhase("paused"); }
      if (r.idx >= r.queue.length && !watch.current) finish();
    }, 80);
    return () => clearInterval(id);
  }, [phase, speed, rebuildLevels, finish]);

  useEffect(() => { if (!banner) return; const t = setTimeout(() => setBanner(null), 6000); return () => clearTimeout(t); }, [banner]);

  const play = () => { if (phase === "done") prepare(mode); setPhase("running"); };
  const toggle = useCallback(() => setPhase((p) => (p === "running" ? "paused" : p === "idle" || p === "paused" ? "running" : p)), []);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.code === "Space" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLButtonElement || e.target instanceof HTMLSelectElement)) { e.preventDefault(); toggle(); } }; addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [toggle]);

  const loadCsv = (text: string, name: string) => {
    const p = parseLiveCsv(text);
    if (!p.rows.length) { setCsvMsg(p.errors[0] ?? "No valid rows."); return; }
    if (mode === "inject" && p.rows[0].tx.t < R.current.baselineEnd) { setCsvMsg(`Rows must be later than the baseline, which ends ${utc(R.current.baselineEnd)}. The first row is ${utc(p.rows[0].tx.t)}.`); return; }
    setCsvMsg(`${p.rows.length} transactions loaded from ${name}${p.skipped ? ` · ${p.skipped} skipped` : ""}. The scenario_label column (if any) is ignored by the detector.`); setCustom({ name, rows: p.rows }); setPaste(false);
  };

  /** Reads the watched file and queues rows it has not seen yet. */
  const pollWatch = useCallback(async () => {
    const w = watch.current; if (!w) return;
    let f: File; try { f = await w.handle.getFile(); } catch { setCsvMsg(`Cannot read ${w.name} right now (is it open with a lock, or was it moved?). Retrying…`); return; }
    if (f.size === w.size && f.lastModified === w.mod) return;
    w.size = f.size; w.mod = f.lastModified;
    const p = parseLiveCsv(await f.text()); if (watch.current !== w) return;
    if (!p.rows.length && p.errors[0]?.startsWith("Missing")) { setCsvMsg(`${w.name}: ${p.errors[0]} The first line must be the header.`); return; }
    const r = R.current, fresh = p.rows.filter((x) => !w.ids.has(x.tx.id)); if (!fresh.length) return;
    let floor = Math.max(r.baselineEnd, r.queue.length ? r.queue[r.queue.length - 1].tx.t : 0), early = 0, added = 0;
    for (const x of fresh) {
      w.ids.add(x.tx.id);
      if (x.tx.t < floor) { early++; continue; }
      floor = x.tx.t; r.queue.push(x); r.labels.set(x.tx.id, x.label); r.times.set(x.tx.id, x.tx.t); added++;
    }
    w.rows += added;
    const now = new Date().toLocaleTimeString();
    setCsvMsg(`Watching ${w.name} · ${now}: ${added} new row${added === 1 ? "" : "s"} detected${early ? ` · ${early} skipped (timestamp earlier than ${utc(floor)}; add rows in time order${r.baselineEnd ? ", after the baseline" : ""})` : ""}${p.skipped ? ` · ${p.skipped} invalid row(s) in the file ignored` : ""} · ${w.rows} rows streamed so far.`);
    if (added) setPhase((ph) => (ph === "idle" || ph === "done" ? "running" : ph));
  }, []);
  useEffect(() => { if (!watchName) return; void pollWatch(); const id = setInterval(() => void pollWatch(), 1000); return () => clearInterval(id); }, [watchName, pollWatch]);
  const startWatch = async () => {
    const pickFn = (window as unknown as { showOpenFilePicker?: (o: object) => Promise<FileSystemFileHandle[]> }).showOpenFilePicker;
    if (!pickFn) { setCsvMsg("Watching a file needs Chrome or Edge on a desktop computer. In this browser, use Load CSV… after each save instead."); return; }
    let handle: FileSystemFileHandle; try { [handle] = await pickFn({ types: [{ description: "CSV file", accept: { "text/csv": [".csv"] } }], multiple: false }); } catch { return; }   // cancelled
    watch.current = { handle, name: handle.name, ids: new Set(), size: -1, mod: -1, rows: 0 };
    setPaste(false); setCustom(null); prepare(mode); setPhase("running"); setWatching(handle.name);
    setCsvMsg(`Watching ${handle.name}. Add rows to it and save: each new row is ingested within a second. Nothing is uploaded; the file is read in this browser.`);
  };
  const stopWatch = () => {
    const w = watch.current; watch.current = null; setWatching(null);
    const r = R.current, labelled = r.queue.slice(0, r.idx).some((x) => x.label !== "unlabelled");
    setCsvMsg(w ? `Stopped watching ${w.name} after ${w.rows} rows.${w.rows && !labelled ? " The rows had no scenario_label column, so there is no ground-truth check; the alerts stay on screen." : ""}` : null);
    if (!w?.rows) prepare(mode);
    else { r.queue = r.queue.slice(0, r.idx); if (labelled) finish(); else setPhase("done"); }
  };

  const selC = useMemo(() => clusters.find((x) => x.id === selected) ?? null, [clusters, selected]);
  const sel = useMemo(() => (selC ? new Set(selC.accounts) : null), [selC]);
  const ghosts = useMemo<GhostCandidate[]>(() => (selC ? engine.current.ghosts(selC) : []), [selC]);
  const [ghostSet, setGhostSet] = useState<Set<string> | null>(null);
  const getStream = useCallback(() => R.current.seen, []);
  const [qRefresh, setQRefresh] = useState(0), [qMsg, setQMsg] = useState<string | null>(null);
  const openCase = (id: string) => {
    const c = clusters.find((x) => `LC-${x.pattern}-${x.hub}-${x.firstSeq}` === id) ?? clusters.find((x) => x.status !== "watching" && id.startsWith(`LC-${x.pattern}-${x.hub}-`));
    if (c) { setQMsg(null); setSelected(c.id); setTimeout(() => document.querySelector(".live-inv")?.scrollIntoView({ behavior: "smooth", block: "start" }), 80); }
    else setQMsg("That alert is not in the current replay. Start the feed (same data) to reopen it; the decision is kept.");
  };
  // ---- guided demo ----
  const [demo, setDemo] = useState<number | null>(null), [demoAlert, setDemoAlert] = useState<Cluster | null>(null), [demoRes, setDemoRes] = useState<{ hyps: Hyp[]; n: number; steps: StepResult[] } | null>(null);
  const [later, setLater] = useState<{ at: number; run: number; res: { hyps: Hyp[]; steps: StepResult[] } | null } | null>(null);
  const demoSaved = useRef<{ pause: boolean; speed: number } | null>(null);
  const startDemo = () => {
    demoSaved.current = { pause: pauseOnAlert, speed }; setCustom(null); setCsvMsg(null);
    if (mode !== "inject") setMode("inject"); else prepare("inject");
    setSpeed(10); setPauseOnAlert(true); setDemoAlert(null); setDemoRes(null); setLater(null); setDemo(0);
  };
  const exitDemo = useCallback(() => {
    setDemo(null); setLater(null); R.current.until = 0; if (demoSaved.current) { setPauseOnAlert(demoSaved.current.pause); setSpeed(demoSaved.current.speed); demoSaved.current = null; }
    setPhase((p) => (p === "paused" ? "running" : p));
  }, []);
  useEffect(() => {                                                      // step entry actions
    if (demo === 1) setPhase("running");
    if (demo === 3 && demoAlert) setSelected(demoAlert.id);
    if (demo === 7 && demoAlert && !later) {                             // fast-forward the replay to later the same day, then re-run the agent
      const at = demoAlert.firstT + 7 * 3_600_000; setLater({ at, run: 0, res: null }); setPauseOnAlert(false); R.current.until = at; setSelected(demoAlert.id); setPhase((p) => (p === "done" ? p : "running"));
    }
  }, [demo]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {                                                      // step 1 ends when the first alert pauses the feed
    if (demo !== 1) return;
    const a = clusters.filter((c) => c.status === "alert").sort((x, y) => (x.alertSeq ?? 0) - (y.alertSeq ?? 0))[0];
    if (a && phase !== "running") { setDemoAlert(a); setDemo(2); }
  }, [demo, clusters, phase]);
  useEffect(() => { if (demo === 7 && later && !later.run && phase !== "running") setLater((l) => (l ? { ...l, run: 1 } : l)); }, [demo, later, phase]);
  const lastNext = useRef(0);
  const nextDemo = useCallback(() => { const now = performance.now(); if (now - lastNext.current < 400) return; lastNext.current = now; setDemo((d) => {   // ignore double clicks on the fading caption
    if (d == null) return d;
    if (d === 1 && !demoAlert) { const a = clusters.find((c) => c.status === "alert"); if (a) setDemoAlert(a); else return d; }
    if (d + 1 >= DEMO_STEPS) { setTimeout(exitDemo, 0); return d; }
    return d + 1;
  }); }, [demoAlert, clusters, exitDemo]);
  const fmtLag = (ms: number) => (ms < 90 * 60_000 ? `${Math.round(ms / 60_000)} minutes` : `${(ms / 3_600_000).toFixed(1)} hours`);
  const da = demoAlert ? clusters.find((c) => c.id === demoAlert.id) ?? demoAlert : null;
  const cashNow = demoRes?.steps.find((s) => s.tool === "cash_out"), heldNow = (cashNow?.recovery ?? []).reduce((a, r) => a + r.held, 0);
  const lres = later?.res, lcash = lres?.steps.find((s) => s.tool === "cash_out"), lvic = lres?.steps.find((s) => s.tool === "victim_link");
  const hhmm2 = (t: number) => new Date(t).toISOString().slice(11, 16);
  const demoSteps: DemoStep[] = [
    { title: "Three days of ordinary banking, already known", text: `The detector has read ${data?.normal.length.toLocaleString() ?? "1,585"} past transfers (salaries, shopping, bills, rent) as history. Nothing in it is flagged. Press Next to start the live feed.`, target: ".live-graph" },
    { title: "The live feed", text: "New transfers stream in at 15 per second. Accounts turn amber (watching) and orange (suspicious) as evidence builds up over several transfers; a single transfer is never enough to raise an alert.", target: ".live-graph", waitFor: "waiting for the first alert…" },
    { title: da ? `Alert: ${NAMES[da.pattern]} around ${da.hub}` : "Alert", text: da ? `Score ${da.score.toFixed(2)}, raised ${fmtLag((da.alertT ?? da.lastT) - da.firstT)} after the first related transfer. The card lists the evidence in plain words: ${da.reasons.slice(0, 2).join("; ")}.` : "", target: ".acard.alert" },
    { title: "One AI agent investigates", text: "The case agent tracks three questions: is one operator behind these accounts, did victims fund it, is there an innocent explanation? Each step it picks the check most likely to settle the least certain one and says why. An LLM chooses when the backend is up; it never sees account numbers or amounts.", target: ".case-steps", waitFor: "the agent is working…" },
    { title: "What the evidence supports", text: demoRes ? `After ${demoRes.n} checks: ${demoRes.hyps.map((h) => `${h.title.toLowerCase()} ${h.belief >= 0.5 ? "supported" : h.belief <= -0.5 ? "not supported" : "still open"}`).join(", ")}. Every line of evidence is shown under its question.` : "Each question shows the evidence for and against it.", target: ".hyp" },
    { title: "Case map and disruption simulation", text: "Payers → mule network → end points (complaints are added once filed), with a handset shared with another alert underneath. The view now shows a counterfactual: grey paths are flow that would not have moved without the crossed-out account. It is a simulation for decision support, not an action.", target: ".case-mapwrap" },
    { title: "Where the money left", text: cashNow?.recovery ? (cashNow.geo?.length ? `${cashNow.summary.charAt(0).toUpperCase() + cashNow.summary.slice(1)} Amounts that may still be held are ranked for the investigator; any hold or recall is their decision.` : `At ${hhmm2(da?.alertT ?? da?.lastT ?? 0)} UTC, when the alert fired, nothing had been withdrawn yet: up to ${"₹" + Math.round(heldNow).toLocaleString("en-IN")} of the traced money was still in ${cashNow.recovery.filter((r) => r.rank).length} account(s). That window is what early detection buys an investigator; any hold or recall is their decision.`) : "The agent follows the money out of the banking system (ATM, cash agent, crypto desk) and ranks the accounts that may still hold traced funds.", target: ".case-cash" },
    { title: "Later the same day", text: later ? (lres ? `Re-run at ${hhmm2(later.at)} UTC with what is known by then. ${lvic ? lvic.summary + " " : ""}${lcash ? lcash.summary.charAt(0).toUpperCase() + lcash.summary.slice(1) + " " : ""}${lres.hyps.map((h) => `${h.title}: ${h.belief >= 0.5 ? "supported" : h.belief <= -0.5 ? "not supported" : "open"}`).join("; ")}.` : `Fast-forwarding the feed to ${hhmm2(later.at)} UTC, then the agent re-runs the case with what is known by then: complaints filed since, withdrawals made since.`) : "", target: ".case-cash", waitFor: later && !lres ? "fast-forwarding and re-running…" : undefined },
    { title: "Stress test and next evidence", text: "The agent replays harder versions of the pattern (slower, spread over days, noisy, split) to check the detection holds, then ranks the records an investigator could request next. The synthetic device, complaint and cash-out data is labelled as such.", target: ".case-grid3" },
    { title: "A person decides", text: "MULEHUNTER never freezes or restricts an account. An analyst records a decision with a reason; it is saved with a sealed case file and an audit trail, and shared with other analysts when the backend is up. Finish ends the demo.", target: ".case-decide" },
  ];
  const flagged = clusters.filter((c) => c.status !== "watching"), watching = clusters.filter((c) => c.status === "watching");
  const alerts = clusters.filter((c) => c.status === "alert").length;
  const pick = (acct: string | null) => { if (!acct) { setSelected(null); return; } const c = clusters.find((x) => x.status !== "watching" && x.accounts.includes(acct)); setSelected(c ? c.id : null); };

  return (
    <div className={"view live" + (demo != null ? " demo-on" : "")}>
      <div className="view-head">
        <div>
          <div className="kicker">Core module · offline real-time detection</div>
          <h1>MULEHUNTER <span className="gradient-text">LIVE</span></h1>
          <p className="lead" style={{ fontSize: ".98rem", maxWidth: 760 }}>Replay a transaction feed and watch the detector build evidence progressively. A single transfer is never flagged — a cluster becomes <b>watching</b>, then <b>suspicious</b>, then an <b>alert</b> only once enough temporal and graph evidence has accumulated.</p>
        </div>
        <div className="live-offline mono" title="Everything runs in your browser; the feed is a local replay."><i className="live-dot" /> OFFLINE SIMULATION<span>no data leaves your browser</span></div>
      </div>

      <div className="card live-ctl">
        <div className="live-ctl-row">
          <div className="seg" role="radiogroup" aria-label="Replay source">
            {([["inject", "Baseline + mule injection"], ["full", "Full replay from empty"]] as const).map(([m, l]) => (
              <button key={m} role="radio" aria-checked={mode === m} className={mode === m ? "on" : ""} onClick={() => { if (phase !== "running") setMode(m); }} disabled={phase === "running"}>
                {mode === m && <motion.span layoutId="live-mode" className="seg-pill" />}<span>{l}</span>
              </button>))}
          </div>
          <div className="live-btns">
            <button className="btn btn-primary sm" onClick={phase === "running" ? toggle : play} disabled={phase === "loading" || !data}>{phase === "running" ? "❚❚ Pause" : phase === "paused" ? "▶ Resume" : phase === "done" ? "↻ Replay" : "▶ Start live feed"}</button>
            <button className="btn btn-ghost sm" onClick={() => prepare(mode)} disabled={phase === "loading" || !data}>Reset</button>
            <button className="btn btn-ghost sm demo-btn" onClick={startDemo} disabled={phase === "loading" || !data || demo != null || !!watchName}>★ Guided demo</button>
          </div>
          <div className="seg" role="radiogroup" aria-label="Playback speed">
            {SPEEDS.map((s) => (<button key={s} role="radio" aria-checked={speed === s} className={speed === s ? "on" : ""} onClick={() => setSpeed(s)}>{speed === s && <motion.span layoutId="live-speed" className="seg-pill" />}<span>{s}×</span></button>))}
          </div>
          <label className="live-chk mono"><input type="checkbox" checked={pauseOnAlert} onChange={(e) => setPauseOnAlert(e.target.checked)} /> pause on alert</label>
        </div>
        <div className="live-prog" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Replay progress"><i style={{ width: `${progress * 100}%` }} /></div>
        <div className="live-ctl-foot mono">
          <span>{phase === "loading" ? "loading demo dataset…" : watchName ? <><i className="live-dot" /> watching <b>{watchName}</b> for new rows{mode === "inject" ? ` · ${data?.normal.length.toLocaleString()} baseline transactions loaded as history` : " · started from empty"}</> : loadErr ? <b className="bad">✗ {loadErr}</b> : <>{R.current.queue.length.toLocaleString()} transactions queued{mode === "inject" ? ` · ${data?.normal.length.toLocaleString()} baseline transactions already loaded as history` : ""}{custom ? ` · custom: ${custom.name}` : ""}</>}</span>
          <span className="live-csv">
            {watchName ? <button className="btn btn-primary sm" onClick={stopWatch}>■ Stop watching</button> : <button className="btn btn-ghost sm watch-btn" onClick={startWatch} disabled={phase === "loading" || !data || demo != null} title="Pick a CSV on your computer; rows you add to it are detected live">◉ Watch a file…</button>}
            {!watchName && <>
            <label className="btn btn-ghost sm">Load CSV…<input type="file" accept=".csv,text/csv" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) loadCsv(await f.text(), f.name); e.target.value = ""; }} /></label>
            <button className="btn btn-ghost sm" onClick={() => setPaste((p) => !p)}>{paste ? "Cancel" : "Paste CSV"}</button>
            {custom && <button className="btn btn-ghost sm" onClick={() => { setCustom(null); setCsvMsg(null); }}>Use demo data</button>}
            </>}
          </span>
        </div>
        {paste && (<div className="live-paste"><textarea className="inp mono" rows={5} placeholder="transaction_id,source_account,destination_account,amount,currency,timestamp,channel&#10;TXN-X-0001,ACC000010,ACC009001,5000.00,INR,2026-12-10T10:00:00Z,upi_instant" value={pasteText} onChange={(e) => setPasteText(e.target.value)} /><button className="btn btn-primary sm" onClick={() => loadCsv(pasteText, "pasted CSV")}>Load pasted rows</button></div>)}
        {csvMsg && <div className="live-msg mono" role="status">{csvMsg}</div>}
      </div>

      <div className="tiles live-tiles">
        <Tile label="Transaction velocity" value={stats.velocity.toFixed(1)} unit="tx/s" sub={stats.eventT ? utc(stats.eventT) : "event time"} />
        <Tile label="Total amount flowing" value={inr(stats.amount)} sub={`${stats.n.toLocaleString()} transfers replayed`} small />
        <Tile label="Active accounts (24 h)" value={stats.active.toLocaleString()} sub="seen in the last 24 h of event time" />
        <Tile label="Suspicious clusters" value={String(flagged.length)} sub={`${alerts} alert${alerts === 1 ? "" : "s"} · ${watching.length} watching`} hot={alerts > 0} />
        <Tile label="Detection latency" value={stats.evMin == null ? "—" : stats.evMin < 90 ? `${stats.evMin.toFixed(0)} min` : `${(stats.evMin / 60).toFixed(1)} h`} sub={`first evidence → alert · engine ${stats.ms ? stats.ms.toFixed(3) : "—"} ms/tx`} />
      </div>

      <div className="live-grid">
        <div className="card live-graph">
          <div className="live-graph-head mono"><span><i className="live-dot" /> LIVE TRANSACTION NETWORK</span><span className="legend"><i style={{ background: "#5b7a99" }} />normal<i style={{ background: "#ffb02e" }} />watching<i style={{ background: "#ff7a1a" }} />suspicious<i style={{ background: "#ff3b5c" }} />alert</span><button className="btn btn-ghost sm" onClick={() => graph.current?.fit()}>Fit view</button></div>
          <LiveGraph ref={graph} levels={levels} edgeLevels={edgeLevels} selected={sel} ghosts={ghostSet} onPick={pick} />
          <AnimatePresence>
            {banner && (<motion.div key={banner.id} className="live-banner" initial={{ opacity: 0, y: -18, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -12 }} role="alert">
              <span className="siren" /> <div><b>ALERT · {NAMES[banner.pattern]}</b><div className="mono">{banner.hub} · score {banner.score.toFixed(2)} · {banner.accounts.length} accounts · evidence from {hhmm(banner.firstT)} UTC</div></div>
            </motion.div>)}
          </AnimatePresence>
          <div className="live-graph-foot mono">Drag to pan · scroll to zoom · click a flagged node to isolate its cluster</div>
        </div>

        <div className="card live-alerts">
          <div className="live-alerts-head"><h2>Live threat intelligence</h2>{selected && <button className="btn btn-ghost sm" onClick={() => setSelected(null)}>Clear focus</button>}</div>
          {!flagged.length && <div className="live-empty mono">No cluster has enough evidence yet.{watching.length ? ` ${watching.length} low-level pattern${watching.length > 1 ? "s are" : " is"} being watched.` : ""}</div>}
          <div className="live-cards">
            <AnimatePresence initial={false}>
              {flagged.map((c) => (
                <motion.button layout key={c.id} initial={{ opacity: 0, x: 30, scale: 0.97 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0 }} className={`acard ${c.status}${selected === c.id ? " sel" : ""}`} onClick={() => setSelected(selected === c.id ? null : c.id)} aria-pressed={selected === c.id}>
                  <div className="acard-top"><span className="acard-pat">{NAMES[c.pattern]}</span><span className={`chip ${c.status}`}>{c.status}</span></div>
                  <div className="acard-score"><div className="bar"><i style={{ width: `${Math.min(100, c.score * 100)}%` }} /></div><b className="mono">{c.score.toFixed(2)}</b></div>
                  <ul>{c.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
                  <div className="acard-foot mono"><span>{c.accounts.length} accounts · {c.txs.length} transfers</span><span>{c.alertT ? `alerted ${hhmm(c.alertT)}` : `since ${hhmm(c.firstT)}`} UTC</span></div>
                </motion.button>))}
            </AnimatePresence>
          </div>
          {watching.length > 0 && <details className="live-watch"><summary className="mono">{watching.length} pattern{watching.length > 1 ? "s" : ""} on watch (not enough evidence)</summary>{watching.slice(0, 8).map((c) => <div key={c.id} className="mono w-row"><span>{NAMES[c.pattern]}</span><span>{c.hub}</span><span>{c.score.toFixed(2)}</span></div>)}</details>}
          <p className="note mono">Scores flag anomalous flow patterns for analyst review — never guilt. No automated action is taken.</p>
        </div>
      </div>

      <AnimatePresence>
        {selC && selC.status !== "watching" && (
          <CaseAgent key={selC.id} target={selC} clusters={clusters} stream={getStream} ghosts={ghosts} name={NAMES[selC.pattern]} onClose={() => setSelected(null)} onLinked={setGhostSet} onDecided={() => setQRefresh((n) => n + 1)}
            autoRun={demo != null && demoAlert?.id === selC.id} demoView={demo != null && demo >= 5 ? "without" : undefined}
            at={demo != null && later ? later.at : undefined} rerun={demo != null ? later?.run ?? 0 : 0}
            onDone={(hyps, _f, n, steps) => { if (demo == null) return; if (later?.run) setLater((l) => (l ? { ...l, res: { hyps, steps } } : l)); else { setDemoRes({ hyps, n, steps }); setDemo((d) => (d === 3 ? 4 : d)); } }} />)}
      </AnimatePresence>

      {demo != null && <DemoGuide steps={demoSteps} at={demo} onNext={nextDemo} onExit={exitDemo} />}
      <CaseQueue refresh={qRefresh} onOpen={openCase} />
      {qMsg && <div className="note mono" style={{ margin: "-8px 0 14px" }}>{qMsg}</div>}

      <div className="live-grid2">
        <div className="card" style={{ padding: 0 }}>
          <div className="tbl-tools"><h2 style={{ margin: 0 }}>Transaction stream</h2><span className="mono sub" style={{ margin: 0 }}>newest first · {stats.n.toLocaleString()} replayed</span></div>
          <div className="tbl-wrap">
            <table className="tbl mono live-tbl"><thead><tr><th>Time (UTC)</th><th>Transaction</th><th>From</th><th>To</th><th className="r">Amount</th><th>Channel</th><th /></tr></thead>
              <tbody>
                {!recent.length && <tr><td colSpan={7} className="live-empty-td">Press “Start live feed” to stream transactions.</td></tr>}
                {recent.map((t) => (<tr key={t.id} className={t.lvl >= 3 ? "r-alert" : t.lvl === 2 ? "r-sus" : t.lvl === 1 ? "r-watch" : ""}><td>{new Date(t.t).toISOString().slice(5, 16).replace("T", " ")}</td><td>{t.id}</td><td>{t.src}</td><td>{t.dst}</td><td className="r">{inr(t.amount)}</td><td>{t.channel}</td><td>{t.lvl >= 3 ? "⚑ in alert cluster" : t.lvl === 2 ? "▲ in suspicious cluster" : t.lvl === 1 ? "• watched" : ""}</td></tr>))}
              </tbody></table>
          </div>
        </div>

        <div className="card live-eval">
          <h2>How it decides · ground-truth check</h2>
          <p className="sub">The detector sees only <span className="mono">transaction_id, accounts, amount, time, channel</span>. The <span className="mono">scenario_label</span> column is read after the replay solely to score the result.</p>
          {!ev ? <div className="live-empty mono">{watchName ? "Watching a file: if your rows include a scenario_label column, a ground-truth check appears when you stop watching." : <>The evaluation appears when the replay finishes{phase === "running" || phase === "paused" ? ` (${Math.round(progress * 100)}% done)` : ""}.</>}</div> : (<>
            <div className="tbl-wrap"><table className="tbl mono"><thead><tr><th>Injected scenario</th><th>Result</th><th className="r">Evidence needed</th><th className="r">Alert after</th></tr></thead>
              <tbody>{ev.scenarios.map((s) => (<tr key={s.scenario}><td>{s.scenario.replaceAll("_", " ")}</td><td className={s.detected ? "ok" : "bad"}>{s.detected ? `detected · ${NAMES[s.pattern!]}` : "missed"}</td><td className="r">{s.detected ? `${s.txBeforeAlert}/${s.txs} transfers` : "—"}</td><td className="r">{s.lagMin == null ? "—" : s.lagMin < 90 ? `${s.lagMin.toFixed(0)} min` : `${(s.lagMin / 60).toFixed(1)} h`}</td></tr>))}</tbody></table></div>
            <div className={"live-fp mono " + (ev.falseAlerts.length ? "bad" : "ok")}>{ev.falseAlerts.length ? `⚠ ${ev.falseAlerts.length} alert(s) on normal activity: ${ev.falseAlerts.map((c) => c.hub).join(", ")}` : "✓ 0 alerts on normal activity, including payroll and merchant-settlement hubs"}</div>
          </>)}
          <ul className="live-rules">
            <li><b>Funnel</b> — ≥3 senders into one account, then most of the money forwarded fast to several recipients.</li>
            <li><b>Layering chain</b> — ≥3 chronological hops that each forward ~all of what they received.</li>
            <li><b>Split &amp; reconverge</b> — one source splits into near-equal pieces that merge again.</li>
            <li><b>Cyclic wash</b> — a transfer closes a short, time-ordered loop of near-equal amounts.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}

function Tile({ label, value, sub, unit, hot, small }: { label: string; value: string; sub: string; unit?: string; hot?: boolean; small?: boolean }) {
  return (<div className={"tile" + (hot ? " tile-hot" : "")}><div className="tile-num mono" style={small ? { fontSize: "1.25rem" } : undefined}>{value}{unit && <small> {unit}</small>}</div><div className="tile-l">{label}</div><div className="tile-sub mono">{sub}</div></div>);
}
