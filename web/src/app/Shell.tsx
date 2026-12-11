import { Logo } from "../components/Logo";
import ThemeToggle from "../components/ThemeToggle";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { Link, NavLink, useLocation, useOutlet } from "react-router-dom";
import { useRun } from "./RunContext";
import { useEngine } from "../lib/backend";

const VIEWS = [["live", "Live", "◔", true], ["dataset", "Dataset", "◫", true], ["network", "Network", "◉", true], ["alerts", "Alerts", "⚑", true], ["copilot", "Copilot", "✦", true], ["benchmarks", "Benchmarks", "▤", true], ["feedback", "Feedback", "✓", true], ["cross-bank-intelligence", "Cross-Bank", "⛨", true]] as const;

export default function Shell() {
  const loc = useLocation(); const { run } = useRun(); const engine = useEngine();
  return (
    <div className="shell">
      <aside className="side" aria-label="Primary">
        <Link to="/" className="brand" aria-label="MuleHunter AI home"><Logo /><span>MULEHUNTER <b>AI</b></span></Link>
        <nav className="side-nav" aria-label="Analyst views">
          {VIEWS.map(([to, label, ic, live], i) => (
            <motion.div key={to} initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.1 + i * 0.05 }}>
              <NavLink to={to} aria-label={label} className={({ isActive }) => "side-link" + (isActive ? " on" : "")}>
                {({ isActive }) => (<>
                  {isActive && <motion.span layoutId="side-pill" className="side-pill" transition={{ type: "spring", stiffness: 400, damping: 34 }} />}
                  <span className="side-ic">{ic}</span><span className="side-label">{label}</span>
                  {!live && <em className="soon mono">soon</em>}
                </>)}
              </NavLink>
            </motion.div>))}
        </nav>
        <div className="side-foot mono">
          <div className={"engine " + engine} title="Where heavy compute runs"><i />engine: {engine === "checking" ? "…" : engine}</div>
          <div className="pill-status"><span className="dot" />HUMAN-IN-THE-LOOP</div>
          <p>Synthetic data only. Scores flag anomalous patterns, not guilt.</p>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <div className="mono crumb">workspace / <b>{VIEWS.find(([t]) => loc.pathname.endsWith(t))?.[1] ?? "app"}</b></div>
          <div className="topbar-r"><ThemeToggle /><div className="run-chip mono">{run ? <><i className="live-dot" />{run.runId}<span>sha256:{run.sha256.slice(0, 10)}…</span></> : <span style={{ color: "var(--text-3)" }}>no dataset loaded</span>}</div></div>
        </header>
        <AnimatePresence mode="wait">
          <motion.main id="main" tabIndex={-1} key={loc.pathname} className="page" initial={{ opacity: 0, y: 18, filter: "blur(6px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} exit={{ opacity: 0, y: -10, filter: "blur(4px)" }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}>
            <FrozenOutlet />
          </motion.main>
        </AnimatePresence>
      </div>
    </div>
  );
}

/** Keeps an exiting page showing its own route (otherwise the new route renders inside the old, exiting wrapper). */
function FrozenOutlet() { const o = useOutlet(); const [frozen] = useState(o); return frozen; }
