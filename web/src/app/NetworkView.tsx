import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { AccountStats, GraphData } from "../../shared/graphQuery";
import ForceCanvas from "./ForceCanvas";
import { useRun } from "./RunContext";

const usd = (n: number) => "$" + Math.round(n).toLocaleString("en-US");
const dur = (s: number | null) => (s === null ? "—" : s < 120 ? `${Math.round(s)}s` : s < 7200 ? `${Math.round(s / 60)}m` : `${(s / 3600).toFixed(1)}h`);
const fmtT = (t: number) => new Date(t).toISOString().replace("T", " ").slice(0, 16) + " UTC";

export default function NetworkView() {
  const { run, graph, graphInfo, graphState, restore } = useRun();
  const [data, setData] = useState<GraphData | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null), [stats, setStats] = useState<AccountStats | null>(null);
  const [ground, setGround] = useState(false), [minUsd, setMinUsd] = useState(0), [query, setQuery] = useState(""), [hops, setHops] = useState(2);
  const [pos, setPos] = useState(1), [playing, setPlaying] = useState(false), [speed, setSpeed] = useState(1);
  const [focus, setFocus] = useState<string | null>(null);
  const tRef = useRef(0);
  const [sp] = useSearchParams(); const deep = sp.get("account");
  const t0 = graphInfo?.t0 ?? 0, t1 = graphInfo?.t1 ?? 1, tNow = t0 + (t1 - t0) * pos; tRef.current = tNow;

  const load = useCallback(async (kind: "overview" | "ego", account?: string, h = hops) => {
    if (!graph) return; setBusy(true); setErr(null);
    try {
      const d = kind === "ego" ? await graph.ego(account!, h) : await graph.overview(70);
      if (kind === "ego" && !d.nodes.length) throw new Error(`Account ${account} not found in this dataset.`);
      setData(d); setFocus(kind === "ego" ? account! : null); setSelected(kind === "ego" ? account! : null);
    } catch (e) { setErr(e instanceof Error ? e.message : "Query failed"); } finally { setBusy(false); }
  }, [graph, hops]);

  useEffect(() => { if (graph) { setData(null); setSelected(null); setPos(1); if (deep) { setQuery(deep); load("ego", deep); } else load("overview"); } }, [graph]); // eslint-disable-line react-hooks/exhaustive-deps

  // play: sweep the time slider
  useEffect(() => {
    if (!playing) return; let raf = 0, last = performance.now();
    const tick = (n: number) => { const dt = n - last; last = n; setPos((p) => { const v = p + (dt / 14000) * speed; if (v >= 1) { setPlaying(false); return 1; } return v; }); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf);
  }, [playing, speed]);

  // account stats at evaluation time (debounced; only edges <= t)
  useEffect(() => {
    if (!graph || !selected) { setStats(null); return; }
    const id = setTimeout(() => graph.stats(selected, tNow).then(setStats).catch(() => setStats(null)), 120);
    return () => clearTimeout(id);
  }, [graph, selected, tNow]);

  const hist = useMemo(() => { if (!data) return []; const b = new Array(70).fill(0); for (const e of data.edges) b[Math.min(69, Math.floor(((e.t - t0) / (t1 - t0 || 1)) * 70))]++; const m = Math.max(...b, 1); return b.map((v) => v / m); }, [data, t0, t1]);
  const sel = selected && data ? data.nodes.findIndex((n) => n.id === selected) : -1;
  const recent = useMemo(() => (data && sel >= 0 ? data.edges.filter((e) => (e.s === sel || e.d === sel) && e.t <= tNow).slice(-6).reverse() : []), [data, sel, tNow]);

  if (!run) return <Gate title="No dataset loaded" body="Generate or upload a dataset first, then come back to explore its transaction network." cta="Go to Dataset" to="/app/dataset" />;
  if (graphState === "lost") return <Gate title="Graph index not in memory" body={run.source === "generated" ? "The page was reloaded, so the in-browser graph index was cleared. Rebuild it from the same seed — the dataset hash stays identical." : "The page was reloaded. Upload the CSV again to rebuild the graph index."} cta={run.source === "generated" ? "Rebuild from seed" : "Go to Dataset"} to={run.source === "generated" ? undefined : "/app/dataset"} onClick={run.source === "generated" ? restore : undefined} />;

  return (
    <div className="view net">
      <div className="view-head"><div><div className="kicker">View 02 · transaction network</div><h1>Network explorer</h1><p className="lead" style={{ fontSize: ".98rem" }}>Directed, timestamped edges. Drag the time slider and only transfers at or before <span className="mono" style={{ color: "var(--cyan)" }}>t</span> remain — nothing from the future leaks in.</p></div></div>

      <div className="net-bar">
        <form onSubmit={(e) => { e.preventDefault(); const q = query.trim().toUpperCase(); if (q) load("ego", q); }} className="net-search">
          <input className="inp" placeholder="Search account, e.g. ACC04963" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Account ID" />
          <button className="btn btn-primary sm" disabled={busy || !graph}>Explore</button>
        </form>
        <div className="seg2" role="group" aria-label="Hops">{[1, 2].map((h) => <button key={h} className={hops === h ? "on" : ""} onClick={() => { setHops(h); if (focus) load("ego", focus, h); }}>{h}-hop</button>)}</div>
        <button className="btn btn-ghost sm" onClick={() => load("overview")} disabled={busy || !graph}>Overview</button>
        {graphInfo?.hasLabels && <label className="toggle"><input type="checkbox" checked={ground} onChange={(e) => setGround(e.target.checked)} /><i /><span>Reveal ground truth</span></label>}
      </div>
      {graphInfo && <div className="chip-row net-sugg">
        <span className="mono lbl" style={{ alignSelf: "center", margin: 0 }}>JUMP TO</span>
        {graphInfo.suggestions.map((s) => <button key={s.label} className={"tag chip-btn" + (focus === s.account ? " on" : "")} onClick={() => { setQuery(s.account); load("ego", s.account); }}>{s.kind === "scenario" && !ground ? "pattern · " : ""}{ground || s.kind === "busiest" ? s.label : s.account}</button>)}
      </div>}
      <AnimatePresence>{err && <motion.div className="alert-err mono" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>✗ {err}</motion.div>}</AnimatePresence>

      <div className="net-grid">
        <div className="card net-stage">
          {graphState === "loading" || !data ? <div className="net-loading mono"><span className="spin" />Building graph index…</div> :
            <motion.div key={focus ?? "overview"} initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.5 }} style={{ height: "100%" }}>
              <ForceCanvas data={data} tRef={tRef} selected={selected} ground={ground} minUsd={minUsd} onSelect={setSelected} onExpand={(id) => { setQuery(id); load("ego", id); }} />
            </motion.div>}
          <div className="net-hud mono">
            <span>{data ? `${data.nodes.length} accounts · ${data.edges.length.toLocaleString()} transfers` : ""}{data?.truncated ? " · capped" : ""}</span>
            <span>{focus ? `ego: ${focus}` : "overview: busiest accounts"} · scroll to zoom · drag to pan · double-click to re-centre</span>
          </div>
          <div className="net-legend mono">{ground ? <><span><i style={{ background: "#ff3b5c" }} />mule scenario</span><span><i style={{ background: "#10b981" }} />benign control</span><span><i style={{ background: "#475569" }} />unlabelled</span></> : <><span><i style={{ background: "#00f0ff" }} />account</span><span><i style={{ background: "#ff9f1c" }} />pass-through-like (visible edges)</span></>}</div>
        </div>

        <div className="net-side">
          <AnimatePresence mode="wait">
            {selected ? (
              <motion.div key={selected} className="card" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }} transition={{ duration: 0.3 }}>
                <div className="mono lbl">ACCOUNT · AT t</div>
                <h2 className="mono" style={{ fontSize: "1.2rem", color: "var(--cyan)" }}>{selected}</h2>
                {ground && sel >= 0 && data!.nodes[sel].gt && <span className="tag" style={{ color: data!.nodes[sel].gt!.startsWith("benign") ? "var(--emerald)" : "var(--crimson)", borderColor: "currentColor" }}>{data!.nodes[sel].gt}</span>}
                {stats ? <>
                  <div className="kv mono"><div><span>inbound</span><b>{stats.inCount}</b></div><div><span>outbound</span><b>{stats.outCount}</b></div><div><span>unique in / out</span><b>{stats.uniqueIn} / {stats.uniqueOut}</b></div><div><span>in volume</span><b>{usd(stats.inUsd)}</b></div><div><span>out volume</span><b>{usd(stats.outUsd)}</b></div><div><span>median hold</span><b>{dur(stats.medianHoldS)}</b></div></div>
                  <div className="between mono" style={{ fontSize: ".72rem", marginTop: 14 }}><span style={{ color: "var(--text-2)" }}>pass-through ratio</span><span>{stats.passThrough < 0 ? "−1 (no inflow)" : stats.passThrough.toFixed(2)}</span></div>
                  <div className="meter-track"><motion.div className="meter-fill" style={{ background: stats.passThrough >= 0.8 && stats.passThrough <= 1.05 ? "var(--amber)" : "var(--cyan)" }} animate={{ width: Math.max(0, Math.min(100, (stats.passThrough / 1.2) * 100)) + "%" }} transition={{ duration: 0.4 }} /></div>
                  <p className="note mono">Descriptive statistic from visible history. Not a risk score — see the Alerts view for scores.</p>
                </> : <div className="mono note">computing…</div>}
                <div className="mono lbl" style={{ margin: "16px 0 6px" }}>RECENT TRANSFERS (≤ t)</div>
                <div className="recent mono">{recent.length === 0 && <span style={{ color: "var(--text-3)" }}>none yet at this time</span>}
                  {recent.map((e) => <div key={e.id}><span style={{ color: e.d === sel ? "var(--cyan)" : "var(--crimson)" }}>{e.d === sel ? "↓" : "↑"}</span><span>{data!.nodes[e.d === sel ? e.s : e.d].id}</span><b>{e.amt.toLocaleString()} {e.cur}</b><em>{new Date(e.t).toISOString().slice(5, 16).replace("T", " ")}</em></div>)}</div>
                <button className="btn btn-ghost sm wide" onClick={() => { setQuery(selected); load("ego", selected); }}>Re-centre on this account</button>
              </motion.div>
            ) : (
              <motion.div key="hint" className="card hint" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <div className="orbit sm"><i /><i /><b className="mono">↖</b></div><p>Click an account to inspect its flows at the selected time.</p>
              </motion.div>)}
          </AnimatePresence>
          <div className="card">
            <div className="between" style={{ fontSize: ".8rem", color: "var(--text-2)" }}><span>Minimum transfer</span><b className="mono" style={{ color: "var(--cyan)" }}>{usd(minUsd)}</b></div>
            <input type="range" className="scrub sm" min={0} max={2000} step={50} value={minUsd} onChange={(e) => setMinUsd(+e.target.value)} style={{ ["--p" as string]: (minUsd / 2000) * 100 + "%" }} aria-label="Minimum transfer amount in USD" />
            <p className="note mono">Edge thickness ∝ log(amount). Moving dots = transfers in the last 2h before t.</p>
          </div>
        </div>
      </div>

      <div className="card timebar">
        <button className="play" onClick={() => { if (pos >= 1) setPos(0); setPlaying((p) => !p); }} aria-label={playing ? "Pause" : "Play"}>{playing ? "❚❚" : "▶"}</button>
        <div className="tb-main">
          <div className="between mono" style={{ fontSize: ".74rem" }}><span style={{ color: "var(--text-3)" }}>t_eval</span><b style={{ color: "var(--cyan)" }}>{graphInfo ? fmtT(tNow) : "—"}</b><span style={{ color: "var(--text-3)" }}>{graphInfo ? fmtT(t1).slice(5, 16) : ""}</span></div>
          <div className="hist">{hist.map((v, i) => <i key={i} style={{ height: 4 + v * 28, opacity: i / 70 <= pos ? 1 : 0.25, background: i / 70 <= pos ? "var(--cyan)" : "#475569" }} />)}</div>
          <input type="range" className="scrub" min={0} max={1000} value={Math.round(pos * 1000)} onChange={(e) => { setPlaying(false); setPos(+e.target.value / 1000); }} style={{ ["--p" as string]: pos * 100 + "%" }} aria-label="Evaluation time" />
        </div>
        <div className="seg2" role="group" aria-label="Speed">{[1, 2, 4].map((s) => <button key={s} className={speed === s ? "on" : ""} onClick={() => setSpeed(s)}>{s}×</button>)}</div>
      </div>
    </div>
  );
}

export function Gate({ title, body, cta, to, onClick }: { title: string; body: string; cta: string; to?: string; onClick?: () => void }) {
  return (
    <div className="soon-page"><div className="orbit"><i /><i /><i /><b className="mono">◉</b></div><h1 style={{ fontSize: "2rem" }}>{title}</h1><p>{body}</p>
      {to ? <Link to={to} className="btn btn-primary">{cta}</Link> : <button className="btn btn-primary" onClick={onClick}>{cta}</button>}</div>
  );
}
