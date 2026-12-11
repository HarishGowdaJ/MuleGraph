import { AnimatePresence, motion } from "motion/react";
import { useRef, useState, type DragEvent } from "react";
import { CountUp, SpotCard } from "../components/Primitives";
import type { IngestResult } from "../../shared/types";
import { useRun } from "./RunContext";

const SEV = { error: "var(--crimson)", warning: "var(--amber)", info: "var(--cyan)" } as const;
const CH_COL: Record<string, string> = { mobile: "#00f0ff", web: "#8b5cf6", api_transfer: "#ff9f1c", upi_instant: "#10b981", wire: "#ff3b5c" };
const nf = (n: number) => n.toLocaleString("en-US");

export default function DatasetView() {
  const { run, busy, error, generate, upload, clear, downloadCsv, canDownload } = useRun();
  const [seed, setSeed] = useState(42), [accounts, setAccounts] = useState(5000), [days, setDays] = useState(30), [hard, setHard] = useState(false);
  const [drag, setDrag] = useState(false); const file = useRef<HTMLInputElement>(null);
  const drop = (e: DragEvent) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) upload(f); };
  return (
    <div className="view">
      <div className="view-head">
        <div><div className="kicker">View 01 · ingestion</div><h1>Dataset</h1><p className="lead" style={{ fontSize: ".98rem" }}>Generate a reproducible synthetic dataset or upload a CSV. Every dataset is validated, hashed (SHA-256) and summarised before any model sees it.</p></div>
        {run && <button className="btn btn-ghost" onClick={clear}>Clear dataset</button>}
      </div>

      <div className="ingest-grid">
        <SpotCard tilt={false}>
          <h2>Generate synthetic data</h2>
          <p className="sub">Seeded generator with four labelled mule typologies and benign hubs.</p>
          <Field label="Seed" value={String(seed)}><input type="number" className="inp" value={seed} min={0} onChange={(e) => setSeed(+e.target.value)} /></Field>
          <Field label="Accounts" value={nf(accounts)}><input type="range" className="scrub sm" min={200} max={5000} step={100} value={accounts} onChange={(e) => setAccounts(+e.target.value)} style={{ ["--p" as string]: ((accounts - 200) / 4800) * 100 + "%" }} /></Field>
          <Field label="Days" value={String(days)}><input type="range" className="scrub sm" min={2} max={30} value={days} onChange={(e) => setDays(+e.target.value)} style={{ ["--p" as string]: ((days - 2) / 28) * 100 + "%" }} /></Field>
          <label className="field" style={{ display: "flex", gap: 10, alignItems: "center", cursor: "pointer" }}><input type="checkbox" checked={hard} onChange={(e) => setHard(e.target.checked)} /><span>Hard mode <span className="mono" style={{ color: "var(--text-3)", fontSize: ".72rem" }}>benign-like amounts, slower rings, noisy mules · needs the backend</span></span></label>
          <motion.button className="btn btn-primary wide" disabled={busy} onClick={() => generate({ seed, accounts, days, ...(hard ? { difficulty: "hard" as const } : {}) })} whileTap={{ scale: 0.97 }}>
            {busy ? <><span className="spin" />Generating…</> : "Generate dataset ⚡"}
          </motion.button>
        </SpotCard>

        <SpotCard tilt={false}>
          <h2>Upload CSV</h2>
          <p className="sub">Required: transaction_id, source_account, destination_account, amount, currency, timestamp, channel. 25 MB max. Processed in your browser.</p>
          <div className={"drop" + (drag ? " over" : "")} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={drop} onClick={() => file.current?.click()} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && file.current?.click()}>
            <motion.div animate={drag ? { y: -6, scale: 1.1 } : { y: [0, -5, 0] }} transition={drag ? {} : { repeat: Infinity, duration: 2.6 }} className="drop-ic">⇪</motion.div>
            <b>{drag ? "Release to validate" : "Drop a CSV here"}</b><span>or click to browse</span>
            <input ref={file} type="file" accept=".csv,text/csv" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ""; }} />
          </div>
        </SpotCard>
      </div>

      <AnimatePresence>{error && <motion.div className="alert-err mono" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>✗ {error}</motion.div>}</AnimatePresence>

      <AnimatePresence mode="wait">
        {busy ? <motion.div key="busy" className="busy card" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          {["Generating transactions", "Validating schema", "Hashing dataset (SHA-256)", "Computing statistics"].map((s, i) => (
            <motion.div key={s} className="busy-row mono" initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.2 }}><span className="spin" />{s}…</motion.div>))}
        </motion.div>
          : run ? <Results key={run.runId} run={run} onDownload={canDownload ? downloadCsv : undefined} />
          : <motion.div key="empty" className="empty card" initial={{ opacity: 0 }} animate={{ opacity: 1 }}><div className="orbit sm"><i /><i /><b className="mono">∅</b></div><p>No dataset loaded. Generate one or drop a CSV to begin.</p></motion.div>}
      </AnimatePresence>
    </div>
  );
}

function Field({ label, value, children }: { label: string; value: string; children: React.ReactNode }) {
  return <label className="field"><div className="between"><span>{label}</span><b className="mono">{value}</b></div>{children}</label>;
}

function Results({ run, onDownload }: { run: IngestResult; onDownload?: () => void }) {
  const q = run.quality, s = run.stats; const [copied, setCopied] = useState(false);
  const maxD = Math.max(...s.daily, 1), maxH = Math.max(...s.hourly, 1), chTot = Object.values(s.channels).reduce((a, b) => a + b, 0) || 1;
  const copy = async () => { try { await navigator.clipboard.writeText(run.sha256); setCopied(true); setTimeout(() => setCopied(false), 1400); } catch { /* clipboard blocked */ } };
  const R = 44, C = 2 * Math.PI * R; const col = q.score >= 99 ? "var(--emerald)" : q.score >= 90 ? "var(--amber)" : "var(--crimson)";
  const stagger = { hidden: {}, show: { transition: { staggerChildren: 0.08 } } }, item = { hidden: { opacity: 0, y: 24 }, show: { opacity: 1, y: 0, transition: { duration: 0.6, ease: [0.22, 1, 0.36, 1] as const } } };
  return (
    <motion.div variants={stagger} initial="hidden" animate="show" className="results">
      <motion.div variants={item} className="tiles">
        {[[run.quality.validRows, "valid transactions", ""], [q.uniqueAccounts, "unique accounts", ""], [s.daily.length, "days covered", ""], [run.elapsedMs, "ms processing time", ""]].map(([v, l], i) => (
          <div key={i} className="tile"><div className="tile-num"><CountUp to={v as number} /></div><div className="tile-l">{l}</div></div>))}
      </motion.div>

      <motion.div variants={item} className="card hashcard">
        <div><div className="mono lbl">DATASET SHA-256 · {run.source.toUpperCase()}{run.seed !== undefined && ` · SEED ${run.seed}`}</div><code className="hash">{run.sha256}</code></div>
        <div className="chip-row"><button className="btn btn-ghost sm" onClick={copy}>{copied ? "Copied ✓" : "Copy hash"}</button><button className="btn btn-ghost sm" onClick={onDownload} disabled={!onDownload} title={onDownload ? "" : "Regenerate to download (CSV is kept in memory only)"}>Download CSV</button></div>
      </motion.div>

      <div className="res-grid">
        <motion.div variants={item} className="card">
          <h2>Data-quality report</h2>
          <div className="qual">
            <svg viewBox="0 0 100 100" className="ring"><circle cx="50" cy="50" r={R} className="ring-bg" /><motion.circle cx="50" cy="50" r={R} className="ring-fg" stroke={col} strokeDasharray={C} initial={{ strokeDashoffset: C }} animate={{ strokeDashoffset: C * (1 - q.score / 100) }} transition={{ duration: 1.4, ease: [0.22, 1, 0.36, 1], delay: 0.3 }} /><text x="50" y="53" textAnchor="middle" className="ring-t" fill={col}>{q.score}%</text></svg>
            <div className="qual-meta mono"><div>{nf(q.rows)} rows · {nf(q.validRows)} valid</div><div>{q.timeRange ? `${q.timeRange[0].slice(0, 10)} → ${q.timeRange[1].slice(0, 10)}` : "no time range"}</div><div>≈ ${nf(q.totalUsd)} USD-equivalent volume</div><div>labels {q.labelColumnPresent ? "present · stripped before inference" : "absent"}</div></div>
          </div>
          <div className="issues">
            {q.issues.filter((i) => i.severity !== "info").length === 0 && <div className="issue ok mono"><i style={{ background: "var(--emerald)" }} />All checks passed: schema, nulls, timestamps, amounts, currencies, IDs, duplicates</div>}
            {q.issues.map((i) => (<div key={i.check} className="issue mono"><i style={{ background: SEV[i.severity] }} /><div><b>{i.check}</b>{i.severity !== "info" && <span> × {nf(i.count)}</span>}<div className="ex">{i.examples.join(" · ")}</div></div></div>))}
          </div>
          <div className="chip-row" style={{ marginTop: 12 }}>{Object.entries(q.currencyMix).map(([c, n]) => <span key={c} className="tag">{c} {nf(n)}</span>)}</div>
        </motion.div>

        <motion.div variants={item} className="card">
          <h2>Daily volume</h2>
          <div className="bars daily">{s.daily.map((v, i) => <motion.i key={i} title={`Day ${i + 1}: ${nf(v)}`} initial={{ height: 0 }} animate={{ height: (v / maxD) * 100 + "%" }} transition={{ delay: 0.3 + i * 0.02, duration: 0.7, ease: [0.22, 1, 0.36, 1] }} />)}</div>
          <h2 style={{ marginTop: 20 }}>Hour of day (UTC)</h2>
          <div className="bars hourly">{s.hourly.map((v, i) => <motion.i key={i} title={`${i}:00 — ${nf(v)}`} initial={{ height: 0 }} animate={{ height: (v / maxH) * 100 + "%" }} transition={{ delay: 0.4 + i * 0.02, duration: 0.7 }} style={{ background: "var(--violet)" }} />)}</div>
        </motion.div>

        <motion.div variants={item} className="card">
          <h2>Channels</h2>
          <div className="chbar">{Object.entries(s.channels).map(([c, n]) => <motion.i key={c} title={c} style={{ background: CH_COL[c] }} initial={{ flexGrow: 0 }} animate={{ flexGrow: n / chTot }} transition={{ duration: 1, delay: 0.3 }} />)}</div>
          <div className="legend mono" style={{ margin: "12px 0 18px" }}>{Object.entries(s.channels).map(([c, n]) => <span key={c}><i style={{ background: CH_COL[c] }} />{c} {((n / chTot) * 100).toFixed(1)}%</span>)}</div>
          <h2>Amount (USD-eq.)</h2>
          <div className="quant mono">{(["p50", "p90", "p99", "max"] as const).map((k) => <div key={k}><span>{k}</span><b>${nf(Math.round(s.amountQuantiles[k]))}</b></div>)}</div>
        </motion.div>

        <motion.div variants={item} className="card">
          <h2>{s.scenarios ? "Injected scenarios (ground truth)" : "Busiest accounts"}</h2>
          {s.scenarios ? <>
            <div className="scen">{Object.entries(s.scenarios).sort((a, b) => b[1] - a[1]).map(([k, n]) => <div key={k} className="mono"><span style={{ color: k.startsWith("benign") ? "var(--emerald)" : "var(--crimson)" }}>{k}</span><b>{nf(n)}</b></div>)}</div>
            <p className="note mono">Mule-labelled transactions: {s.mulePct}% — labels are kept for evaluation only.</p>
          </> : <div className="scen">{s.topAccounts.map((a) => <div key={a.id} className="mono"><span>{a.id}</span><b>{nf(a.degree)} tx</b></div>)}</div>}
        </motion.div>
      </div>

      <motion.div variants={item} className="card">
        <h2>Sample rows <span className="mono" style={{ color: "var(--text-3)", fontSize: ".72rem" }}>first {run.sample.length}, chronological</span></h2>
        <div className="tbl-wrap"><table className="tbl mono"><thead><tr>{["transaction_id", "source", "destination", "amount", "cur", "timestamp", "channel"].map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{run.sample.slice(0, 12).map((r, i) => <motion.tr key={r.transaction_id} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.6 + i * 0.03 }}><td>{r.transaction_id}</td><td>{r.source_account}</td><td>{r.destination_account}</td><td className="r">{r.amount.toLocaleString()}</td><td>{r.currency}</td><td>{r.timestamp}</td><td><span className="tag" style={{ borderColor: CH_COL[r.channel] }}>{r.channel}</span></td></motion.tr>)}</tbody></table></div>
      </motion.div>
    </motion.div>
  );
}
