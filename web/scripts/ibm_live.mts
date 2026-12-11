/** Replays the derived IBM AMLworld slice (local only, CDLA-Sharing licence, not published) through the LIVE engine: alert volume and precision. */
import { readFileSync } from "node:fs";
import { LiveEngine, parseLiveCsv } from "../shared/live.ts";
const N = Number(process.argv[2] ?? 300000);
const { rows } = parseLiveCsv(readFileSync("../backend/data_external/derived/ibm_jan22-24.csv", "utf8"), N);
const lab = new Map(rows.map((x) => [x.tx.id, x.label !== "normal"]));
const e = new LiveEngine(), t0 = performance.now(); rows.forEach((x) => e.ingest(x.tx)); const ms = performance.now() - t0;
const alerts = e.snapshot().filter((c) => c.status === "alert"), by: Record<string, [number, number]> = {};
for (const c of alerts) { const hit = c.txs.some((t) => lab.get(t)); (by[c.pattern] ??= [0, 0])[hit ? 0 : 1]++; }
const tp = alerts.filter((c) => c.txs.some((t) => lab.get(t))).length, pos = rows.filter((x) => x.label !== "normal").length;
console.log(`${rows.length} tx (${pos} laundering) in ${(ms / 1000).toFixed(1)} s (${(ms / rows.length * 1000).toFixed(0)} µs/tx); alerts ${alerts.length}, with laundering tx ${tp} (precision ${(alerts.length ? tp / alerts.length : 0).toFixed(3)}, base rate ${(pos / rows.length).toFixed(4)})`);
console.log("by pattern [hit, miss]:", JSON.stringify(by));
