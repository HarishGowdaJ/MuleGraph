import { Link } from "react-router-dom";
import { Reveal, SplitHeading, SpotCard } from "../components/Primitives";
const G = [["🔒", "Privacy-safe", "Synthetic or licensed de-identified data only. PII stripped before any external LLM call."], ["🎯", "Not a verdict", "Scores indicate anomalous patterns, never guilt. Language stays cautious: “consistent with”, “warrants review”."], ["🧑‍⚖️", "Human decides", "No automated freezes. Analysts record every disposition, and each decision is audit-logged."], ["🧪", "Reproducible", "Global seed 42, SHA-256 dataset versioning, logged hyperparameters and saved metrics."], ["🚫", "LLM is not the classifier", "Detection is rules and models. The LLM only drafts prose from verified evidence."], ["🧾", "Fully auditable", "Dataset hash, model version, retrieved chunks and LangGraph trace stored for every alert."]];
export default function Governance() {
  return (
    <section id="governance">
      <div className="container">
        <Reveal><div className="kicker">Act VIII — governance</div></Reveal>
        <SplitHeading text={"Reproducible, privacy-safe,\nbuilt for human judgment."} />
        <div className="gov">{G.map(([i, t, d], k) => (<Reveal key={t} delay={k * 0.07}><SpotCard><div style={{ fontSize: "1.6rem" }}>{i}</div><h3 style={{ fontSize: "1.1rem", margin: "10px 0 6px" }}>{t}</h3><p style={{ color: "var(--text-2)", fontSize: ".88rem" }}>{d}</p></SpotCard></Reveal>))}</div>
        <Reveal><div className="cta card"><h2 style={{ marginBottom: 10 }}>Follow the money, <span className="gradient-text">not the myth.</span></h2><p className="lead" style={{ margin: "0 auto 22px" }}>The analyst app is live: generate or upload a dataset, then explore graphs, alerts and investigations as each view lands.</p><Link className="btn btn-primary" to="/app/dataset">Open the analyst app →</Link></div></Reveal>
        <footer className="mono">MULEHUNTER AI · research prototype · synthetic data only · human review required</footer>
      </div>
    </section>
  );
}
