import type { EvidenceRequest, Hyp, StepResult } from "../../shared/agent";
import { verdict } from "../../shared/agent";
import type { Cluster } from "../../shared/live";
import { PdfDoc } from "./pdf";

export type CaseDecision = "escalate" | "more_evidence" | "close";
export const DECISIONS: Record<CaseDecision, { label: string; help: string }> = {
  escalate: { label: "Escalate for investigation", help: "Hand to the investigations team with this case file." },
  more_evidence: { label: "Request more evidence", help: "Keep open; obtain the records listed under next-best evidence." },
  close: { label: "Close: not suspicious", help: "The activity has an acceptable explanation." },
};
export interface AuditEvent { at: string; event: string; detail: string }
export interface DecisionRec { decision: CaseDecision; notes: string; analyst: string; at: string }
export interface CaseFile {
  schema: "mulehunter.live-case/1"; case_id: string; created_at: string; notice: string;
  alert: { id: string; pattern: string; hub: string; score: number; status: string; accounts: string[]; transfers: string[]; reasons: string[]; first_t: string; alert_t: string | null };
  data: { synthetic_side_data: boolean; transfers_seen: number };
  questions: { id: string; title: string; belief: number; verdict: string; evidence: { tool: string; text: string; delta: number }[] }[];
  steps: { n: number; tool: string; title: string; chosen_by: string; why: string; summary: string; facts: string[]; unavailable: boolean }[];
  evidence_requests: EvidenceRequest[]; decision: DecisionRec | null; audit: AuditEvent[]; sha256?: string;
}

export const NOTICE = "Decision support on synthetic data. Scores and findings indicate patterns for human review, not guilt. No automated action is taken against any account.";
const iso = (t: number | undefined) => (t ? new Date(t).toISOString() : null);

export function buildCase(o: { caseId: string; target: Cluster; hyps: Hyp[]; steps: (StepResult & { n: number; decision: { by: string; why: string } })[]; final: StepResult | null; decision: DecisionRec | null; audit: AuditEvent[]; side: boolean; seen: number }): CaseFile {
  const t = o.target;
  return {
    schema: "mulehunter.live-case/1", case_id: o.caseId, created_at: new Date().toISOString(), notice: NOTICE,
    alert: { id: t.id, pattern: t.pattern, hub: t.hub, score: Math.round(t.score * 1000) / 1000, status: t.status, accounts: t.accounts, transfers: t.txs, reasons: t.reasons, first_t: iso(t.firstT)!, alert_t: iso(t.alertT) },
    data: { synthetic_side_data: o.side, transfers_seen: o.seen },
    questions: o.hyps.map((h) => ({ id: h.id, title: h.title, belief: Math.round(h.belief * 100) / 100, verdict: verdict(h.belief), evidence: h.evidence.map((e) => ({ tool: e.tool, text: e.text, delta: Math.round(e.d * 100) / 100 })) })),
    steps: o.steps.map((s) => ({ n: s.n, tool: s.tool, title: s.title, chosen_by: s.decision.by, why: s.decision.why, summary: s.summary, facts: s.facts, unavailable: !!s.unavailable })),
    evidence_requests: o.final?.requests ?? [], decision: o.decision, audit: o.audit,
  };
}

/** SHA-256 over the canonical JSON (without the hash field) so a reviewer can check the file was not edited. */
export async function sealCase(c: CaseFile): Promise<CaseFile> {
  const { sha256: _, ...body } = c; void _;
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(body)));
  return { ...c, sha256: [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("") };
}

export function casePdf(c: CaseFile): Uint8Array {
  const d = new PdfDoc(`MULEHUNTER LIVE case ${c.case_id}`, "Synthetic data - for analyst review only - no automated action");
  d.h1(`Case ${c.case_id}`).p(`${c.alert.pattern} alert on ${c.alert.hub} - score ${c.alert.score.toFixed(2)} - ${c.alert.accounts.length} accounts, ${c.alert.transfers.length} transfers`)
    .p(`Evidence from ${c.alert.first_t}${c.alert.alert_t ? `, alert at ${c.alert.alert_t}` : ""}. File created ${c.created_at}.`).space().add(c.notice, { size: 9, rgb: [0.55, 0.3, 0.05] });
  d.h2("Decision");
  if (c.decision) d.p(`${DECISIONS[c.decision.decision].label} - by ${c.decision.analyst || "(not given)"} at ${c.decision.at}`).p(`Notes: ${c.decision.notes}`);
  else d.p("No decision recorded yet.");
  d.h2("Questions");
  for (const q of c.questions) { d.add(`${q.title}: ${q.verdict} (level ${q.belief >= 0 ? "+" : ""}${q.belief.toFixed(2)})`, { font: "F3", size: 10, gap: 4 }); q.evidence.forEach((e) => d.add(`${e.delta > 0 ? "+" : ""}${e.delta.toFixed(2)}  ${e.text}`, { size: 9, x: 10 })); }
  d.add("Levels are transparent heuristics from the listed evidence, not probabilities.", { size: 8, rgb: [0.4, 0.4, 0.45], gap: 4 });
  d.h2("Alert evidence"); c.alert.reasons.forEach((r) => d.add("- " + r, { size: 9, x: 6 }));
  d.h2("Agent trace");
  for (const s of c.steps) {
    d.add(`${s.n}. ${s.title}  [chosen by ${s.chosen_by === "rules" ? "rule planner" : "LLM " + s.chosen_by}]`, { font: "F3", size: 10, gap: 6 });
    if (s.title !== "Stop") d.add(`why: ${s.why}`, { size: 8.5, x: 10, rgb: [0.4, 0.4, 0.45] });
    d.add(s.summary, { size: 9.5, x: 10 }); s.facts.forEach((f) => d.add("- " + f, { size: 8.5, x: 16 }));
  }
  if (c.evidence_requests.length) { d.h2("Next-best evidence (for an authorized investigator to decide)"); c.evidence_requests.forEach((r, i) => d.add(`${i + 1}. ${r.request} - settles: ${r.resolves}, value ${r.value.toFixed(2)}${r.accounts.length ? ` - accounts: ${r.accounts.join(", ")}` : ""}`, { size: 9, x: 6 })); }
  d.h2("Accounts and transfers"); d.mono(c.alert.accounts.join(", ")); d.mono(c.alert.transfers.join(", "));
  d.h2("Audit trail"); c.audit.forEach((a) => d.mono(`${a.at}  ${a.event.padEnd(16)} ${a.detail}`, 0));
  d.space().add(`Data: ${c.data.transfers_seen} transfers seen${c.data.synthetic_side_data ? "; device/complaint side data is synthetic with planted links" : "; no side data used"}.`, { size: 8.5 });
  if (c.sha256) d.mono(`SHA-256 of the JSON case file (without this field): ${c.sha256}`, 0);
  return d.build();
}

const KEY = "mulehunter.live-cases";
export function loadCases(): Record<string, { decision: DecisionRec; audit: AuditEvent[] }> { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}"); } catch { return {}; } }
export function saveCase(id: string, rec: { decision: DecisionRec; audit: AuditEvent[] }): boolean {
  try { const all = loadCases(); all[id] = rec; const keys = Object.keys(all); for (const k of keys.slice(0, Math.max(0, keys.length - 30))) delete all[k]; localStorage.setItem(KEY, JSON.stringify(all)); return true; } catch { return false; }
}

export interface CaseSummary { case_id: string; pattern: string; hub: string; score: number | null; decision: CaseDecision; analyst: string; decided_at: string; seal_ok?: boolean; version?: number; shared: boolean }
/** Saves a sealed case file to the backend (shared between analysts). Returns null when the backend is unavailable. */
export async function shareCase(c: CaseFile): Promise<{ version: number; seal_ok: boolean } | null> {
  try { const r = await fetch(`/api/v1/live-cases/${encodeURIComponent(c.case_id)}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(c), signal: AbortSignal.timeout(12000) }); return r.ok ? await r.json() : null; } catch { return null; }
}
/** Shared cases from the backend, or this browser's cases when the backend is unavailable. */
export async function listCases(): Promise<{ items: CaseSummary[]; shared: boolean }> {
  try {
    const r = await fetch("/api/v1/live-cases", { signal: AbortSignal.timeout(8000) });
    if (r.ok) { const d = await r.json() as { items: Omit<CaseSummary, "shared">[] }; return { items: d.items.map((x) => ({ ...x, shared: true })), shared: true }; }
  } catch { /* fall through */ }
  const local = Object.entries(loadCases()).map(([id, v]) => { const m = /^LC-([a-z]+)-(.+)-(\d+)$/.exec(id); return { case_id: id, pattern: m?.[1] ?? "?", hub: m?.[2] ?? "?", score: null, decision: v.decision.decision, analyst: v.decision.analyst, decided_at: v.decision.at, shared: false }; });
  return { items: local.sort((a, b) => b.decided_at.localeCompare(a.decided_at)), shared: false };
}
