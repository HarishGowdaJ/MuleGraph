// Demo AML/CFT typology knowledge base. These chunks are PARAPHRASED, project-authored summaries of well-known
// typology concepts — not excerpts of FATF/FinCEN documents. Phase 7 replaces them with curated, cited public sources.
export interface Chunk { chunk_id: string; title: string; org: string; date: string; section: string; url: string; text: string }
const ORG = "MuleHunter demo KB (paraphrased summary)", DATE = "2026-12-10";
export const KB: Chunk[] = [
  { chunk_id: "KB-FUNNEL-001", title: "Funnel and fan-in / fan-out accounts", org: ORG, date: DATE, section: "Pass-through aggregation", url: "", text: "Several unrelated senders pay into one account that then forwards most of the funds to a different set of recipients. The aggregator keeps little, so the ratio of outgoing to incoming value stays close to one. Many unique senders and recipients combined with near-complete forwarding is a recognised money mule indicator and warrants review." },
  { chunk_id: "KB-RAPID-002", title: "Rapid movement of funds", org: ORG, date: DATE, section: "Short holding time", url: "", text: "Funds that leave an account minutes after they arrive leave little dwell time. Short holding times, especially across instant payment rails, suggest the account is used as a relay rather than for ordinary spending or saving. Timing should be judged against the account's own history and its customer type." },
  { chunk_id: "KB-LAYER-003", title: "Layering through intermediary chains", org: ORG, date: DATE, section: "Multi-hop layering", url: "", text: "Value is passed along a chain of intermediary accounts, each hop close in time to the last, with small reductions at each step. The chain obscures the link between origin and destination. Reconstructing the sequence requires following transfers in chronological order, not simply the shortest route between two accounts." },
  { chunk_id: "KB-STRUCT-004", title: "Splitting and reconvergence (structuring)", org: ORG, date: DATE, section: "Smurfing patterns", url: "", text: "A large amount is divided into several smaller transfers sent through different accounts, which later reconverge on one destination. Each piece may look unremarkable alone, but the shared origin, similar amounts and tight timing across the set are consistent with deliberate splitting." },
  { chunk_id: "KB-CYCLE-005", title: "Round-tripping and circular flows", org: ORG, date: DATE, section: "Cyclic transfers", url: "", text: "Funds travel around a closed loop of accounts and return close to their origin. Circular flows inflate apparent activity without a clear economic purpose and can be used to blur provenance. Short cycles completed within a day deserve closer attention." },
  { chunk_id: "KB-MULE-006", title: "Money mule account indicators", org: ORG, date: DATE, section: "Behavioural indicators", url: "", text: "Typical indicators include many unrelated counterparties, rapid forwarding of received funds, low net retention and bursts of activity. No single indicator is conclusive; mule accounts may be operated by people who are unaware of the origin of the funds, so findings call for careful, human review." },
  { chunk_id: "KB-BENIGN-007", title: "Legitimate look-alikes", org: ORG, date: DATE, section: "False-positive context", url: "", text: "Payroll distributors, merchant settlement accounts and groups splitting a bill can all show high activity, many counterparties and heavy forwarding. Their volumes follow predictable schedules and business explanations. Analysts should check for such context before escalating." },
  { chunk_id: "KB-RBA-008", title: "Risk-based approach and human judgement", org: ORG, date: DATE, section: "Using indicators responsibly", url: "", text: "Indicators and scores support prioritisation; they do not establish wrongdoing. Decisions about customers or accounts should rest on human review of the evidence, documented reasoning and applicable procedures, and should avoid automated adverse action." },
  { chunk_id: "KB-TEMPORAL-009", title: "Sequence and timing in flow analysis", org: ORG, date: DATE, section: "Time-respecting paths", url: "", text: "A valid fund-flow path must respect time: each onward transfer happens after the funds arrived, within a plausible window, and for an amount no larger than what was received. Paths that violate this ordering are artefacts of the graph rather than evidence of movement." },
  { chunk_id: "KB-CHANNEL-010", title: "Channel switching", org: ORG, date: DATE, section: "Payment rails", url: "", text: "Moving value from instant payment rails to API transfers or wires within a short span can make onward tracing harder. Channel changes along a fast chain are an additional contextual signal, not a standalone indicator." },
];

const tok = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));
const STOP = new Set(["the", "and", "that", "with", "for", "are", "can", "not", "this", "from", "they", "than", "such", "each", "into", "its", "one", "has", "have", "was", "were", "which", "who", "may", "but", "all"]);
const docs = KB.map((c) => tok(c.title + " " + c.section + " " + c.text));
const N = docs.length, avg = docs.reduce((s, d) => s + d.length, 0) / N;
const df = new Map<string, number>(); docs.forEach((d) => new Set(d).forEach((w) => df.set(w, (df.get(w) ?? 0) + 1)));
const idf = (w: string) => Math.log(1 + (N - (df.get(w) ?? 0) + 0.5) / ((df.get(w) ?? 0) + 0.5));

export interface Retrieved { chunk: Chunk; score: number; bm25: number; cosine: number }
/** Hybrid retrieval: BM25 keyword score + TF-IDF cosine (stand-in for MiniLM dense embeddings until the backend exists). */
export function retrieve(query: string, k = 4): Retrieved[] {
  const q = tok(query), qs = new Set(q); const qv = new Map<string, number>(); q.forEach((w) => qv.set(w, (qv.get(w) ?? 0) + 1));
  const raw = docs.map((d, i) => {
    const tf = new Map<string, number>(); d.forEach((w) => tf.set(w, (tf.get(w) ?? 0) + 1));
    let bm = 0; for (const w of qs) { const f = tf.get(w) ?? 0; if (f) bm += idf(w) * ((f * 2.5) / (f + 1.5 * (0.25 + 0.75 * (d.length / avg)))); }
    let dot = 0, dn = 0, qn = 0; for (const [w, f] of tf) { const x = f * idf(w); dn += x * x; const y = (qv.get(w) ?? 0) * idf(w); dot += x * y; } for (const [w, f] of qv) qn += (f * idf(w)) ** 2;
    return { i, bm, cos: dn && qn ? dot / Math.sqrt(dn * qn) : 0 };
  });
  const mb = Math.max(...raw.map((r) => r.bm), 1e-9), mc = Math.max(...raw.map((r) => r.cos), 1e-9);
  return raw.map((r) => ({ chunk: KB[r.i], bm25: r.bm / mb, cosine: r.cos / mc, score: 0.5 * (r.bm / mb) + 0.5 * (r.cos / mc) })).filter((r) => r.score > 0).sort((a, b) => b.score - a.score).slice(0, k);
}
