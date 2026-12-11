import type { EvidenceBundle } from "../../shared/investigate";
import { DISCLAIMER } from "../../shared/investigate";
import type { Scored } from "../../shared/rules";
import { KB } from "../../shared/kb";
import { PdfDoc } from "./pdf";
import { loadAudits, type FeedbackRec } from "./feedbackStore";

const dur = (s: number) => (s < 0 ? "n/a" : s < 120 ? `${Math.round(s)}s` : s < 7200 ? `${Math.round(s / 60)}m` : `${(s / 3600).toFixed(1)}h`);
const csvCell = (v: unknown) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export interface DossierIn { b: EvidenceBundle; s: Scored; fb?: FeedbackRec }

function audit(b: EvidenceBundle) { return loadAudits().find((a) => a.alert_id === b.alert_id && a.report); }

export function dossierPdf({ b, s, fb }: DossierIn): Uint8Array {
  const d = new PdfDoc(`MuleHunter AI - ${b.alert_id}`, "Synthetic data only - human review required");
  d.h1("MuleHunter AI - Alert dossier").p(`Alert ${b.alert_id}   |   Account ${b.target_account}`).p(`Generated ${new Date().toISOString().slice(0, 19)}Z   |   Model ${b.model_version}`).add(`Dataset SHA-256: ${b.dataset_sha256}`, { font: "F2", size: 8 }).space();
  d.add(DISCLAIMER, { size: 9, rgb: [0.6, 0.3, 0] }).space(8);
  d.h2("1. Score and interpretation").p(`Score ${b.score.toFixed(3)} (${b.band} band). ${b.score_interpretation}`).p(b.confidence_note).p(`Evaluation window: ${b.evaluation_window.start.slice(0, 16)} to ${b.evaluation_window.end.slice(0, 16)} UTC.`);
  d.h2("2. Activity at evaluation time");
  const a = b.activity; [`inbound   ${a.inbound_count} transfers  USD ${a.inbound_usd.toLocaleString("en-US")}  from ${a.unique_in} unique accounts`, `outbound  ${a.outbound_count} transfers  USD ${a.outbound_usd.toLocaleString("en-US")}  to ${a.unique_out} unique accounts`, `pass-through ratio ${a.pass_through_ratio}   median holding time ${dur(a.median_hold_s)}`].forEach((l) => d.mono(l));
  d.h2("3. Rule components"); s.components.forEach((c) => d.mono(`${c.label.padEnd(26)} ${c.value.toFixed(2)}   ${c.detail}`));
  d.h2("4. Top feature drivers (z-score vs population)"); b.drivers.forEach((x) => d.mono(`${x.name.padEnd(24)} value ${String(x.value).padEnd(10)} z ${x.z}`));
  d.h2("5. Supporting time-respecting paths");
  if (!b.paths.length) d.p("No chronologically valid path within 2 hours / 3 hops was found."); b.paths.forEach((p, i) => { d.p(`Path ${i + 1}: ${p.accounts.join(" -> ")}   (elapsed ${dur(p.elapsedS)}, flow conservation ${p.flowConservation.toFixed(2)}, rank ${p.rank.toFixed(2)})`); p.hops.forEach((h) => d.mono(`${h.tx}  ${h.from} -> ${h.to}  ${h.amount.toLocaleString()} ${h.currency}  ${new Date(h.t).toISOString().slice(0, 19)}Z`)); d.space(4); });
  const au = audit(b);
  d.h2("6. Investigation report");
  if (au?.report) { au.report.claims.forEach((c, i) => d.p(`${i + 1}. ${c.text}`)); d.p(`Verified by programmatic claim checker after ${au.report.retries} retr${au.report.retries === 1 ? "y" : "ies"}; ${au.report.removed.length} unsupported sentence(s) removed.`); d.h2("7. Cited passages (demo knowledge base, paraphrased)"); au.retrieved_chunk_ids.forEach((id) => { const k = KB.find((x) => x.chunk_id === id); if (k) d.p(`[${k.chunk_id}] ${k.title} - ${k.org}, ${k.date}, section: ${k.section}`); }); }
  else d.p("No investigation has been run for this alert yet.");
  d.h2("8. Analyst disposition");
  if (fb) { d.p(`${fb.disposition}   (recorded ${fb.at.slice(0, 19)}Z)`); d.p(fb.notes || "(no notes)"); } else d.p("Not yet reviewed.");
  d.h2("Limitations"); b.limitations.forEach((l) => d.p("- " + l));
  return d.build();
}

export function dossierCsv({ b, s, fb }: DossierIn): string {
  const rows: unknown[][] = [["section", "key", "value"]]; const r = (sec: string, k: string, v: unknown) => rows.push([sec, k, v]);
  r("alert", "alert_id", b.alert_id); r("alert", "account", b.target_account); r("alert", "dataset_sha256", b.dataset_sha256); r("alert", "model_version", b.model_version); r("alert", "score", b.score); r("alert", "band", b.band); r("alert", "interpretation", b.score_interpretation);
  r("alert", "window_start", b.evaluation_window.start); r("alert", "window_end", b.evaluation_window.end);
  Object.entries(b.activity).forEach(([k, v]) => r("activity", k, v)); s.components.forEach((c) => r("component", c.key, `${c.value.toFixed(3)} | ${c.detail}`)); b.drivers.forEach((x) => r("driver", x.name, `value=${x.value}; z=${x.z}`));
  b.paths.forEach((p, i) => p.hops.forEach((h, j) => r("path", `p${i + 1}.hop${j + 1}`, `${h.tx} ${h.from}->${h.to} ${h.amount} ${h.currency} ${new Date(h.t).toISOString()}`)));
  const au = audit(b); au?.report?.claims.forEach((c, i) => r("report", `claim_${i + 1}`, c.text)); au?.retrieved_chunk_ids.forEach((id) => r("citation", id, KB.find((k) => k.chunk_id === id)?.title ?? ""));
  r("feedback", "disposition", fb?.disposition ?? "UNREVIEWED"); r("feedback", "notes", fb?.notes ?? ""); r("disclaimer", "text", DISCLAIMER);
  return rows.map((x) => x.map(csvCell).join(",")).join("\n") + "\n";
}

export function alertsCsv(list: { alert_id: string; account: string; s: Scored; pt: number; hold: number; fb?: FeedbackRec }[]) {
  const rows: unknown[][] = [["alert_id", "account", "score", "band", "rule", "pass_through", "median_hold_s", "disposition", "notes", "reviewed_at"]];
  list.forEach((x) => rows.push([x.alert_id, x.account, x.s.score.toFixed(3), x.s.band, x.s.rule, x.pt.toFixed(3), Math.round(x.hold), x.fb?.disposition ?? "UNREVIEWED", x.fb?.notes ?? "", x.fb?.at ?? ""]));
  return rows.map((x) => x.map(csvCell).join(",")).join("\n") + "\n";
}
export function download(name: string, data: BlobPart, type: string) { const url = URL.createObjectURL(new Blob([data], { type })); const a = Object.assign(document.createElement("a"), { href: url, download: name }); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
