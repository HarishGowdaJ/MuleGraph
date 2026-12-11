import { F, FEATURE_NAMES, type FeatureTable } from "./features";
import type { FundPath, TimelineTx } from "./paths";
import { retrieve, type Retrieved } from "./kb";
import { bandOf, drivers, type Scored } from "./rules";

export const DISCLAIMER = "Synthetic data only. This report describes anomalous transaction patterns and is not a finding of wrongdoing. Human analyst review is required before any action.";
export const BANNED = /\b(guilty|criminal|launderer|launderers|fraudster|culprit|convicted|crook)\b/i;

export interface EvidenceBundle {
  alert_id: string; dataset_sha256: string; model_version: string; target_account: string;
  score: number; band: string; score_interpretation: string; confidence_note: string; evaluation_window: { start: string; end: string };
  activity: { inbound_count: number; outbound_count: number; inbound_usd: number; outbound_usd: number; unique_in: number; unique_out: number; pass_through_ratio: number; median_hold_s: number };
  drivers: { name: string; value: number; z: number }[]; paths: FundPath[]; counterparties_out: { account: string; usd: number }[];
  subgraph_nodes: string[]; allowed_tx: string[]; allowed_accounts: string[]; limitations: string[];
}
export type Mode = "clean" | "hallucinate_once" | "hallucinate_persistent";
export interface Claim { text: string; numbers: { key: string; value: number }[]; kind: string }
export interface ClaimCheck { ok: boolean; errors: string[] }
export interface Verification { checks: ClaimCheck[]; errors: string[]; ok: boolean }
export interface TraceEvent { node: string; status: "start" | "done" | "retry" | "error" | "info"; detail: string; t: number }
export interface Report { claims: Claim[]; removed: Claim[]; retries: number; verified: boolean; disclaimer: string; question: string }
export interface Audit { alert_id: string; dataset_sha256: string; model_version: string; bundle_sha256: string; retrieved_chunk_ids: string[]; trace: TraceEvent[]; created_at: string }

export function buildEvidence(a: { ft: FeatureTable; s: Scored; sha: string; paths: FundPath[]; tl: TimelineTx[] }): EvidenceBundle {
  const { ft, s, sha, paths, tl } = a, nf = FEATURE_NAMES.length, g = (n: (typeof FEATURE_NAMES)[number]) => ft.data[s.i * nf + F[n]];
  const out = new Map<string, number>(); tl.filter((t) => t.dir === "out").forEach((t) => out.set(t.counterparty, (out.get(t.counterparty) ?? 0) + t.usd));
  const accts = new Set<string>([s.id]); tl.forEach((t) => accts.add(t.counterparty)); paths.forEach((p) => p.accounts.forEach((x) => accts.add(x)));
  const txs = new Set<string>(tl.map((t) => t.id)); paths.forEach((p) => p.hops.forEach((h) => txs.add(h.tx)));
  return {
    alert_id: `ALT-${sha.slice(0, 6).toUpperCase()}-${s.id.slice(3)}`, dataset_sha256: sha, model_version: "e1-rules-0.1", target_account: s.id, score: round(s.score, 3), band: s.band,
    score_interpretation: "Rule-based anomaly indicator in [0,1]; not a probability and not a finding of wrongdoing.", confidence_note: `Based on ${g("in_degree") + g("out_degree")} transfers visible at the evaluation time.`,
    evaluation_window: { start: tl.length ? new Date(tl[0].t).toISOString() : "", end: new Date(ft.tEval).toISOString() },
    activity: { inbound_count: g("in_degree"), outbound_count: g("out_degree"), inbound_usd: round(g("in_sum_usd"), 2), outbound_usd: round(g("out_sum_usd"), 2), unique_in: g("unique_in"), unique_out: g("unique_out"), pass_through_ratio: round(g("pass_through"), 3), median_hold_s: Math.round(g("median_hold_s")) },
    drivers: drivers(ft, s.i, 5).map((d) => ({ name: d.name, value: round(d.value, 3), z: round(d.z, 2) })), paths: paths.slice(0, 3),
    counterparties_out: [...out].sort((x, y) => y[1] - x[1]).slice(0, 5).map(([account, usd]) => ({ account, usd: round(usd, 2) })),
    subgraph_nodes: [...accts].sort(), allowed_tx: [...txs].sort(), allowed_accounts: [...accts].sort(),
    limitations: ["Synthetic data.", "Rule-based score, not calibrated.", "Legitimate hubs may resemble pass-through patterns.", "Counts reflect only transfers at or before the evaluation time."],
  };
}
const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;
const usd = (n: number) => "$" + Math.round(n).toLocaleString("en-US");
const dur = (s: number) => (s < 0 ? "n/a" : s < 1 ? "under a second" : s < 120 ? `${Math.round(s)} seconds` : s < 7200 ? `${Math.round(s / 60)} minutes` : `${(s / 3600).toFixed(1)} hours`);

export function queryFor(b: EvidenceBundle, question: string) {
  const a = b.activity; return [question, a.unique_in >= 3 && a.unique_out >= 3 ? "fan-in fan-out funnel aggregation" : "", a.pass_through_ratio >= 0.8 ? "pass-through forwarding" : "", a.median_hold_s >= 0 && a.median_hold_s < 3600 ? "rapid movement short holding time" : "", b.paths.some((p) => p.accounts.length >= 4) ? "layering chain intermediary" : "", b.drivers.some((d) => d.name === "three_cycles_24h") ? "circular cyclic round-trip" : "", "mule indicators false positive legitimate risk-based human review time-respecting"].join(" ");
}

/** Deterministic, template-based drafting. This stands in for the LLM; the verifier below is the real safeguard. */
export function synthesize(b: EvidenceBundle, passages: Retrieved[], question: string, mode: Mode, attempt: number, feedback: string[]): Claim[] {
  const a = b.activity, claims: Claim[] = [], ids = new Set(passages.map((p) => p.chunk.chunk_id)), q = question.toLowerCase();
  claims.push({ kind: "activity", text: `Account ${b.target_account} received ${a.inbound_count} inbound transfers totalling ${usd(a.inbound_usd)} from ${a.unique_in} unique accounts and sent ${a.outbound_count} outbound transfers totalling ${usd(a.outbound_usd)} to ${a.unique_out} unique accounts, up to ${b.evaluation_window.end.slice(0, 16).replace("T", " ")} UTC.`, numbers: [{ key: "inbound_count", value: a.inbound_count }, { key: "inbound_usd", value: a.inbound_usd }, { key: "outbound_count", value: a.outbound_count }, { key: "outbound_usd", value: a.outbound_usd }, { key: "unique_in", value: a.unique_in }, { key: "unique_out", value: a.unique_out }] });
  claims.push({ kind: "timing", text: `For ${b.target_account}, the pass-through ratio is ${a.pass_through_ratio.toFixed(2)} and the median holding time is ${dur(a.median_hold_s)}, which is consistent with rapid forwarding of received funds.`, numbers: [{ key: "pass_through_ratio", value: a.pass_through_ratio }, { key: "median_hold_s", value: a.median_hold_s }] });
  const p = b.paths[0];
  if (p) claims.push({ kind: "path", text: `A chronologically valid path ${p.accounts.join(" → ")} (${p.hops.map((h) => h.tx).join(", ")}) moved funds within ${dur(p.elapsedS)} with a flow-conservation ratio of ${p.flowConservation.toFixed(2)}.`, numbers: [{ key: "flow_conservation", value: round(p.flowConservation, 2) }] });
  if (/who|receiv|where|recipient|destination|beneficiar/.test(q) && b.counterparties_out.length) claims.push({ kind: "recipients", text: `The largest outbound recipients were ${b.counterparties_out.slice(0, 3).map((c) => `${c.account} (${usd(c.usd)})`).join(", ")}.`, numbers: b.counterparties_out.slice(0, 3).map((c, i) => ({ key: `out_usd_${i}`, value: c.usd })) });
  const main = passages[0]?.chunk.chunk_id, ctx = passages.find((x) => x.chunk.chunk_id === "KB-BENIGN-007") ?? null;
  if (main) claims.push({ kind: "typology", text: `This pattern is consistent with the behaviour summarised in [${main}] and warrants analyst review.`, numbers: [] });
  claims.push({ kind: "score", text: `The E1 rule score is ${b.score.toFixed(2)} (${bandOf(b.score)} band); it is an anomaly indicator, not a finding about the account holder.`, numbers: [{ key: "score", value: b.score }] });
  if (ctx || ids.has("KB-RBA-008") || /limit|false|legit|why not|benign/.test(q)) claims.push({ kind: "limits", text: `Busy legitimate accounts such as payroll or merchant settlement can look similar${ctx ? ` [${ctx.chunk.chunk_id}]` : ""}; checking business context is recommended before escalation.`, numbers: [] });
  // simulated model failures, so the verifier / retry / removal paths are demonstrable
  const bad = mode === "hallucinate_persistent" || (mode === "hallucinate_once" && attempt === 0);
  if (bad) { claims.splice(2, 0, { kind: "hallucination", text: `The funds were also sent to ACC99999 in TX9999999, so the holder is a known launderer.`, numbers: [] }, { kind: "hallucination", text: `The pass-through ratio is ${(a.pass_through_ratio + 0.43).toFixed(2)}, the highest in the dataset.`, numbers: [{ key: "pass_through_ratio", value: round(a.pass_through_ratio + 0.43, 2) }] }); }
  void feedback; return claims;
}

const ID_ACC = /\bACC\d{5}\b/g, ID_TX = /\bTX\d{7}\b/g, ID_CH = /\bKB-[A-Z]+-\d{3}\b/g;
function expected(b: EvidenceBundle, key: string): number | undefined {
  const a = b.activity; const m: Record<string, number | undefined> = { inbound_count: a.inbound_count, inbound_usd: a.inbound_usd, outbound_count: a.outbound_count, outbound_usd: a.outbound_usd, unique_in: a.unique_in, unique_out: a.unique_out, pass_through_ratio: a.pass_through_ratio, median_hold_s: a.median_hold_s, score: b.score, flow_conservation: b.paths[0] ? round(b.paths[0].flowConservation, 2) : undefined };
  const o = /^out_usd_(\d)$/.exec(key); if (o) return b.counterparties_out[+o[1]]?.usd; return m[key];
}
/** Programmatic claim verification: every account, transaction, chunk ID and numeric value must match the evidence. */
export function verify(claims: Claim[], b: EvidenceBundle, passages: Retrieved[]): Verification {
  const accs = new Set(b.allowed_accounts), txs = new Set(b.allowed_tx), chs = new Set(passages.map((p) => p.chunk.chunk_id)); const all: string[] = [];
  const checks = claims.map((c, i) => {
    const e: string[] = [];
    for (const a of c.text.match(ID_ACC) ?? []) if (!accs.has(a)) e.push(`unknown account ${a}`);
    for (const t of c.text.match(ID_TX) ?? []) if (!txs.has(t)) e.push(`unknown transaction ${t}`);
    for (const k of c.text.match(ID_CH) ?? []) if (!chs.has(k)) e.push(`chunk ${k} was not retrieved`);
    const bw = c.text.match(BANNED); if (bw) e.push(`banned term “${bw[0]}”`);
    for (const n of c.numbers) { const x = expected(b, n.key); if (x === undefined || Math.abs(x - n.value) > Math.max(0.011, Math.abs(x) * 0.005)) e.push(`${n.key}=${n.value} does not match evidence${x === undefined ? "" : ` (${x})`}`); }
    if (c.kind !== "limits" && c.kind !== "score" && !(c.text.match(ID_ACC) || c.text.match(ID_TX) || c.text.match(ID_CH))) e.push("no citation to an account, transaction or chunk");
    e.forEach((x) => all.push(`claim ${i + 1}: ${x}`)); return { ok: e.length === 0, errors: e };
  });
  return { checks, errors: all, ok: all.length === 0 };
}

export interface RunInput { b: EvidenceBundle; question: string; mode: Mode; knownAlertIds: Set<string>; bundleHash: string }
export interface RunResult { report: Report; passages: Retrieved[]; audit: Audit; verifications: Verification[]; drafts: Claim[][] }
const sleepDefault = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Seven-node workflow: intake → evidence → retrieval → synthesis → verifier → revise_or_finish (≤2 retries) → finalize. */
export async function runWorkflow(inp: RunInput, emit: (e: TraceEvent, state: Partial<{ passages: Retrieved[]; draft: Claim[]; verification: Verification; attempt: number }>) => void, sleep = sleepDefault): Promise<RunResult> {
  const trace: TraceEvent[] = []; const ev = (node: string, status: TraceEvent["status"], detail: string, state = {}) => { const e = { node, status, detail, t: Date.now() }; trace.push(e); emit(e, state); };
  const { b } = inp;
  ev("intake_node", "start", `validating ${b.alert_id}`); await sleep(500);
  if (!inp.knownAlertIds.has(b.alert_id)) { ev("intake_node", "error", "alert not found"); throw new Error("Alert not found"); }
  ev("intake_node", "done", "alert exists · question accepted");
  ev("evidence_node", "start", "reading evidence bundle (read-only)"); await sleep(600);
  ev("evidence_node", "done", `${b.paths.length} paths · ${b.allowed_tx.length} transactions · ${b.drivers.length} drivers · bundle ${inp.bundleHash.slice(0, 10)}…`);
  ev("retrieval_node", "start", "hybrid BM25 + cosine retrieval, top 4"); await sleep(700);
  const passages = retrieve(queryFor(b, inp.question), 4);
  ev("retrieval_node", "done", passages.map((p) => `${p.chunk.chunk_id} (${p.score.toFixed(2)})`).join(", "), { passages });
  let attempt = 0, draft: Claim[] = [], ver: Verification = { checks: [], errors: [], ok: false }; const drafts: Claim[][] = [], vers: Verification[] = []; let feedback: string[] = [];
  for (;;) {
    ev("synthesis_node", attempt ? "retry" : "start", attempt ? `redraft ${attempt}/2 with ${feedback.length} verifier error(s)` : "drafting structured report"); await sleep(800);
    draft = synthesize(b, passages, inp.question, inp.mode, attempt, feedback); drafts.push(draft);
    ev("synthesis_node", "done", `draft v${attempt + 1} · ${draft.length} claims`, { draft, attempt });
    ev("verifier_node", "start", "checking IDs, numbers, banned terms"); await sleep(800);
    ver = verify(draft, b, passages); vers.push(ver);
    ev("verifier_node", ver.ok ? "done" : "error", ver.ok ? "all claims supported" : `${ver.checks.filter((c) => !c.ok).length} unsupported claim(s): ${ver.errors.slice(0, 2).join("; ")}`, { verification: ver, draft });
    await sleep(500);
    if (ver.ok) { ev("revise_or_finish", "done", "no revision needed"); break; }
    if (attempt >= 2) { ev("revise_or_finish", "done", "retries exhausted → removing unsupported sentences"); break; }
    attempt++; feedback = ver.errors; ev("revise_or_finish", "retry", `returning to synthesis (retry ${attempt}/2)`); await sleep(400);
  }
  const keep = draft.filter((_, i) => ver.checks[i]?.ok), removed = draft.filter((_, i) => !ver.checks[i]?.ok);
  ev("finalize_node", "start", "persisting report and trace"); await sleep(500);
  const audit: Audit = { alert_id: b.alert_id, dataset_sha256: b.dataset_sha256, model_version: b.model_version, bundle_sha256: inp.bundleHash, retrieved_chunk_ids: passages.map((p) => p.chunk.chunk_id), trace, created_at: new Date().toISOString() };
  ev("finalize_node", "done", `report saved · ${keep.length} claims kept, ${removed.length} removed · disclaimer attached`);
  return { report: { claims: keep, removed, retries: attempt, verified: true, disclaimer: DISCLAIMER, question: inp.question }, passages, audit, verifications: vers, drafts };
}
