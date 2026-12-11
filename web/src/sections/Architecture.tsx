import { motion } from "motion/react";
import { Reveal, SplitHeading, SpotCard } from "../components/Primitives";

const VIEWS = [["01", "Dataset", "Generate or upload CSVs, run quality checks, see statistics.", "◫"], ["02", "Network", "Directed graph, amount-weighted edges, time slider.", "◉"], ["03", "Alerts", "Ranked queue with drivers, timeline and fund-flow paths.", "⚑"], ["04", "Copilot", "Seven-node trace, cited passages, grounded Q&A.", "✦"], ["05", "Benchmarks", "Model table and precision–recall curves.", "▤"], ["06", "Feedback", "True / false positive, needs review, PDF/CSV export.", "✓"]];
const API: [string, string, string][] = [["POST", "/api/v1/ingest/generate", "generate dataset"], ["POST", "/api/v1/ingest/upload", "validate CSV"], ["POST", "/api/v1/pipeline/run", "graph + features + model"], ["GET", "/api/v1/pipeline/metrics", "model comparison"], ["GET", "/api/v1/graph/subgraph/{account_id}", "nodes, edges, paths"], ["GET", "/api/v1/alerts", "ranked, paginated"], ["POST", "/api/v1/investigate/{alert_id}", "LangGraph run"], ["POST", "/api/v1/alerts/{alert_id}/feedback", "save disposition"], ["GET", "/api/v1/alerts/{alert_id}/export", "PDF / CSV dossier"]];

export default function Architecture() {
  return (
    <section id="architecture">
      <div className="container">
        <Reveal><div className="kicker">Act VII — product surface</div></Reveal>
        <SplitHeading text={"Six analyst views.\nNine auditable endpoints."} />
        <div className="views">{VIEWS.map(([n, t, d, ic], i) => (
          <Reveal key={n} delay={i * 0.07}><SpotCard><div className="view-ic">{ic}</div><div className="mono" style={{ color: "var(--cyan)", fontSize: ".72rem" }}>VIEW {n}</div><h3 style={{ fontSize: "1.2rem", margin: "4px 0 8px" }}>{t}</h3><p style={{ color: "var(--text-2)", fontSize: ".88rem" }}>{d}</p></SpotCard></Reveal>))}</div>
        <Reveal><div className="card api"><h3 style={{ fontSize: "1.35rem", marginBottom: 16 }}>FastAPI REST surface</h3>
          {API.map(([m, p, d], i) => (
            <motion.div key={p} className="api-row mono" initial={{ opacity: 0, x: -20 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.05 }} whileHover={{ x: 6, backgroundColor: "rgba(0,240,255,.06)" }}>
              <span className={"verb " + m}>{m}</span><span>{p}</span><span className="d">{d}</span></motion.div>))}
        </div></Reveal>
      </div>
    </section>
  );
}
