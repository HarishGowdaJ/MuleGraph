import { readFileSync } from "node:fs";
import { LiveEngine, parseLiveCsv, evaluate } from "../shared/live.ts";
const load = (f: string) => parseLiveCsv(readFileSync(`public/live/${f}`, "utf8"));
const labelsOf = (rows: { tx: { id: string; t: number }; label: string }[]) => ({ labels: new Map(rows.map((r) => [r.tx.id, r.label])), times: new Map(rows.map((r) => [r.tx.id, r.tx.t])) });
for (const mode of ["baseline+mule", "full replay"]) {
  const e = new LiveEngine(); const n = load("normal_transactions.csv"), m = load("mule_transactions.csv"), c = load("live_demo_combined.csv");
  console.log(`\n=== ${mode}  (rows normal ${n.rows.length}, mule ${m.rows.length}, combined ${c.rows.length}, skipped ${n.skipped + m.skipped + c.skipped})`);
  const stream = mode === "full replay" ? c.rows : [...n.rows, ...m.rows], { labels, times } = labelsOf(stream);
  let ms = 0; const raised: string[] = [];
  stream.forEach((r, i) => { const x = e.ingest(r.tx); ms += x.ms; for (const k of x.raised) raised.push(`#${i + 1} ${r.tx.id} ${k.pattern} ${k.hub} score ${k.score.toFixed(2)} label=${labels.get(r.tx.id)}`); });
  console.log("raised in order:\n  " + raised.join("\n  "));
  const cl = e.snapshot(); console.log("clusters", cl.length, "alerts", cl.filter((x) => x.status === "alert").length, "suspicious", cl.filter((x) => x.status === "suspicious").length, "watching", cl.filter((x) => x.status === "watching").length, "| avg ms/tx", (ms / stream.length).toFixed(3));
  for (const x of cl.filter((x) => x.status !== "watching")) console.log(" ", x.status, x.pattern, x.hub, x.score.toFixed(2), "|", x.reasons[0]);
  const ev = evaluate(cl, labels, times);
  for (const s of ev.scenarios) console.log("  GT", s.scenario, s.detected ? `DETECTED as ${s.pattern} after ${s.txBeforeAlert}/${s.txs} txs, +${s.lagMin?.toFixed(0)} min` : "MISSED");
  console.log("  false alert clusters:", ev.falseAlerts.map((x) => `${x.pattern}:${x.hub}`));
  if (ev.scenarios.length !== 4 || ev.scenarios.some((s) => !s.detected) || ev.falseAlerts.length) { console.error("FAIL"); process.exitCode = 1; }
}
