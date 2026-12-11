import { motion, AnimatePresence } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Reveal, SplitHeading } from "../components/Primitives";

const STAGES = [
  { t: "Ingest, generate & validate", b: "Upload CSVs or synthesize a reproducible 30-day dataset (~5,000 accounts, ~45,000 normal transactions plus injected rings and benign controls). Timestamps, currencies, amounts, IDs and duplicates are all checked.", tags: ["SHA-256 hash", "Quality report", "Label stripping"], file: "ingest_validator.json",
    lines: ['{ "run_id": "run_7f3a91", "rows": 50214,', '  "dataset_sha256": "9c1e…b04d",', '  "invalid_timestamps": 0, "duplicate_ids": 0,', '  "self_loops_flagged": 3, "fx_normalised": true,', '  "scenario_label": "stripped_before_inference" }'] },
  { t: "Temporal directed multigraph", b: "Accounts become nodes; every transfer is a parallel timestamped edge carrying transaction ID, normalised amount, UTC time and channel. Exported to PyTorch Geometric and 6-hour chronological snapshots.", tags: ["NetworkX MultiDiGraph", "PyG edge index", "5 channels"], file: "graph_builder.json",
    lines: ['{ "nodes": 5000, "edges": 50214,', '  "channels": ["mobile","web","api_transfer",', '               "upi_instant","wire"],', '  "snapshots": { "window": "6h", "count": 120 },', '  "edge_order": "chronological" }'] },
  { t: "Leakage-free feature engineering", b: "28+ features from 1h / 6h / 24h / 7d windows using only transactions at or before the evaluation time: burst ratio, pass-through, holding time, PageRank, betweenness, motifs.", tags: ["t ≤ t_eval", "28+ features", "Edge-case tested"], file: "feature_extractor.json",
    lines: ['{ "account": "ACC48120", "t_eval": "2026-04-14T14:00Z",', '  "burst_ratio": 8.41, "pass_through": 0.94,', '  "median_hold_s": 258, "fan_symmetry": 0.91,', '  "pagerank": 0.0031, "two_hop_chains": 6,', '  "future_edges_used": 0 }'] },
  { t: "Progressive risk scoring", b: "Transparent rules (E1), calibrated XGBoost (E2), GraphSAGE / GATv2 (E3) and a temporal GNN with a node-wise GRU over 6-hour snapshots (E4), evaluated on a chronological split.", tags: ["GraphSAGE + GRU", "Isotonic calibration", "Ranked queue"], file: "model_scores.json",
    lines: ['{ "E1_rules":  { "pr_auc": 0.71 },', '  "E2_xgboost": { "pr_auc": 0.82 },', '  "E3_graphsage": { "pr_auc": 0.89 },', '  "E4_temporal": { "pr_auc": 0.93, "ece": 0.021 },', '  "split": "d1-18 | d19-23 | d24-30" }'] },
  { t: "Deterministic evidence bundle", b: "A 2-hop subgraph, top feature drivers, a score interpretation and chronologically valid multi-hop fund paths — found with time-respecting DFS, never plain shortest path.", tags: ["Time-respecting DFS", "2-hop subgraph", "Immutable facts"], file: "evidence_bundle.json",
    lines: ['{ "alert_id": "ALT-2026-0419",', '  "path": ["ACC30211","ACC48120","ACC51907"],', '  "elapsed_s": 351, "flow_conservation": 0.97,', '  "amount_ratio_max": 1.15,', '  "limitations": ["synthetic data"] }'] },
  { t: "Hybrid AML/CFT retrieval", b: "FATF and FinCEN typology guidance chunked by heading, indexed in ChromaDB, retrieved with dense embeddings plus BM25 keywords. Source metadata is preserved for every passage.", tags: ["ChromaDB", "Vector + BM25", "Top-4 rerank"], file: "retrieval.json",
    lines: ['{ "query": "rapid pass-through fan-in fan-out",', '  "top": [ { "chunk_id": "FATF-RBA-014", "score": 0.83 },', '           { "chunk_id": "FINCEN-ADV-031", "score": 0.79 } ],', '  "embedder": "all-MiniLM-L6-v2",', '  "metadata": "title|org|date|section|url" }'] },
  { t: "Bounded 7-node investigation", b: "A cautious narrative is drafted from read-only evidence, then every account, transaction, number and chunk ID is verified in code. Retry twice, or strip unsupported sentences.", tags: ["Programmatic verifier", "Max 2 retries", "PII stripped"], file: "langgraph_trace.json",
    lines: ['{ "nodes": ["intake","evidence","retrieval",', '           "synthesis","verifier","revise_or_finish",', '           "finalize"],', '  "verifier": { "unsupported": 0, "banned_terms": 0 },', '  "retries": 1 }'] },
  { t: "Analyst dashboard, audit & export", b: "Six views for exploring graphs, alerts, investigations and benchmarks. Analysts record dispositions, every run is audit-logged, and PDF/CSV dossiers export in one click.", tags: ["FastAPI", "PDF / CSV dossier", "Audit trail"], file: "audit_log.json",
    lines: ['{ "disposition": "NEEDS_REVIEW",', '  "analyst_note": "confirm with branch records",', '  "model_version": "e4-temporal-0.3.1",', '  "retrieved_chunks": ["FATF-RBA-014"],', '  "export": ["dossier.pdf","dossier.csv"] }'] },
];

export default function Pipeline() {
  const [active, setActive] = useState(0);
  const refs = useRef<(HTMLDivElement | null)[]>([]);
  useEffect(() => {
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.i)); }), { rootMargin: "-45% 0px -45% 0px" });
    refs.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, []);
  const s = STAGES[active];
  return (
    <section id="pipeline">
      <div className="container">
        <Reveal><div className="kicker">Act II — end-to-end architecture</div></Reveal>
        <SplitHeading text={"Eight deterministic stages.\nZero black-box guesswork."} />
        <Reveal delay={0.15}><p className="lead">Scroll through the pipeline. Every hand-off preserves dataset hashes and chronological ordering, and keeps ML scoring strictly apart from evidence-grounded reporting.</p></Reveal>
        <div className="scrolly">
          <div className="scrolly-steps">
            {STAGES.map((st, i) => (
              <motion.div key={i} data-i={i} ref={(el) => { refs.current[i] = el; }} className={"step" + (active === i ? " active" : "")}
                animate={{ opacity: active === i ? 1 : 0.82, x: active === i ? 0 : -8 }} transition={{ duration: 0.4 }}>
                <div className="step-rail"><motion.i animate={{ scale: active === i ? 1 : 0.6, backgroundColor: active >= i ? "#00f0ff" : "#334155" }} /></div>
                <div>
                  <div className="step-num mono">STAGE {String(i + 1).padStart(2, "0")} / 08</div>
                  <h3>{st.t}</h3><p>{st.b}</p>
                  <div className="chip-row">{st.tags.map((t) => <span key={t} className="tag">{t}</span>)}</div>
                </div>
              </motion.div>
            ))}
          </div>
          <div className="scrolly-sticky">
            <div className="console">
              <div className="console-bar mono"><div className="dots"><span /><span /><span /></div><span>stage_{String(active + 1).padStart(2, "0")}_{s.file}</span><span style={{ color: "var(--cyan)" }}>STEP {active + 1}/8</span></div>
              <div className="console-body mono">
                <AnimatePresence mode="wait">
                  <motion.div key={active} initial="h" animate="s" exit={{ opacity: 0, transition: { duration: 0.15 } }} transition={{ staggerChildren: 0.09 }}>
                    {s.lines.map((l, i) => <motion.div key={i} variants={{ h: { opacity: 0, x: -14 }, s: { opacity: 1, x: 0 } }} className="code-line"><span className="ln">{i + 1}</span><span>{l}</span></motion.div>)}
                    <span className="caret" />
                  </motion.div>
                </AnimatePresence>
              </div>
              <div className="console-progress"><motion.i animate={{ width: ((active + 1) / 8) * 100 + "%" }} transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }} /></div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
