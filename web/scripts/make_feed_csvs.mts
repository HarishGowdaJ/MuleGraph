/**
 * Writes two new synthetic files to ../dataset/ that continue the demo history (which ends 2026-12-10 06:39 UTC):
 *   new_normal_transactions.csv  2026-12-10 07:00 → 2026-12-11 06:59  ordinary day of banking, with benign look-alikes
 *   new_mule_transactions.csv    2026-12-11 08:00 → 2026-12-12          five mule scenarios on new accounts
 * The mule file starts after the normal file ends, so the two can be appended to a watched file one after the other,
 * or the mule file can be used on its own. Seeded and deterministic. Then checks both with the LIVE detector:
 * history + normal must raise no alert; history (+ normal) + mule must detect every scenario with no false alert.
 * Run: npx tsx scripts/make_feed_csvs.mts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { LiveEngine, parseLiveCsv, evaluate, type LabelledTx } from "../shared/live.ts";

let seed = 20261211;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
const between = (a: number, b: number) => a + rnd() * (b - a);
const acc = (n: number) => "ACC" + String(n).padStart(6, "0");
const iso = (t: number) => new Date(t).toISOString().replace(".000Z", "Z");
const T = (s: string) => Date.parse(s);
type Row = { src: string; dst: string; amount: number; t: number; channel: string; label: string };

// ---------- normal day ----------
const customers = Array.from({ length: 300 }, (_, i) => acc(i + 1));
const merchants = Array.from({ length: 15 }, (_, i) => acc(910 + i));
const billers = Array.from({ length: 10 }, (_, i) => acc(930 + i));
const normal: Row[] = [];
const n = (src: string, dst: string, amount: number, t: number, channel: string) => { if (src !== dst) normal.push({ src, dst, amount: Math.round(amount * 100) / 100, t: Math.round(t / 1000) * 1000, channel, label: "normal" }); };
const day0 = T("2026-12-10T07:00:00Z"), dayEnd = T("2026-12-11T06:59:00Z");
// shopping, with a daytime peak (IST is UTC+5:30, so busy hours are ~03:30-16:30 UTC)
for (let i = 0; i < 560; i++) {
  let t: number; do { t = day0 + rnd() * (dayEnd - day0); } while (((new Date(t).getUTCHours() + 5.5) % 24 < 8) && rnd() < 0.8);
  n(pick(customers), pick(merchants), Math.exp(between(Math.log(80), Math.log(4500))), t, pick(["upi_instant", "upi_instant", "mobile", "web", "card"]));
}
// person-to-person transfers
for (let i = 0; i < 120; i++) n(pick(customers), pick(customers), between(150, 3500), day0 + rnd() * (dayEnd - day0), pick(["upi_instant", "mobile"]));
// bills
for (let i = 0; i < 70; i++) n(pick(customers), pick(billers), between(300, 2800), day0 + rnd() * (dayEnd - day0), pick(["web", "api_transfer"]));
// benign look-alike: friends repay a dinner bill (five senders into one account), who then spends about that much at a shop
// within hours. The multi-day funnel window used to alert on this; payments to merchant-like accounts no longer count as forwarding there.
for (const [k, f] of ["ACC000041", "ACC000077", "ACC000118", "ACC000164", "ACC000203"].entries()) n(f, "ACC000052", 1240 + k * 3, T("2026-12-10T15:40:00Z") + k * 6 * 60_000, "upi_instant");
n("ACC000052", "ACC000917", 6150, T("2026-12-10T19:30:00Z"), "card");
// benign look-alike 1: rent collected by a landlord from three tenants, paid on to a housing society much later and only in part
for (const [k, f] of ["ACC000011", "ACC000095", "ACC000250"].entries()) n(f, "ACC000271", 15000 + k * 500, T("2026-12-10T05:30:00Z") + 4 * 3_600_000 + k * 20 * 60_000, "web");
n("ACC000271", "ACC000938", 9000, T("2026-12-10T21:00:00Z"), "web");
// benign look-alike 2: a parent tops up two children's accounts with equal amounts
n("ACC000180", "ACC000181", 5000, T("2026-12-10T12:00:00Z"), "upi_instant"); n("ACC000180", "ACC000182", 5000, T("2026-12-10T12:01:00Z"), "upi_instant");
normal.sort((a, b) => a.t - b.t);

// ---------- mule scenarios (new accounts ACC002xxx) ----------
const mule: Row[] = [];
const m = (src: string, dst: string, amount: number, t: number, channel: string, label: string) => mule.push({ src, dst, amount: Math.round(amount * 100) / 100, t, channel, label });
const min = 60_000;
{ // 1. fan-in / fan-out: seven scam victims pay one mule account, which forwards ~95 % within the hour
  const t0 = T("2026-12-11T08:00:00Z"), victims = ["ACC000023", "ACC000058", "ACC000094", "ACC000131", "ACC000172", "ACC000219", "ACC000266"];
  let got = 0; victims.forEach((v, i) => { const a = Math.round(between(5200, 9400)); got += a; m(v, "ACC002001", a, t0 + i * 5 * min + Math.round(between(0, 2)) * min, "upi_instant", "fan_in_fan_out"); });
  const outs = ["ACC002002", "ACC002003", "ACC002004", "ACC002005"], share = [0.31, 0.27, 0.22, 0.15];
  outs.forEach((o, i) => m("ACC002001", o, got * share[i], t0 + 42 * min + i * 4 * min, "upi_instant", "fan_in_fan_out"));
}
{ // 2. layering chain: one deposit hops through five accounts, ~9 minutes apart, each keeping 1.5-3 %
  let a = 48600, t = T("2026-12-11T10:30:00Z"); const hops = ["ACC000141", "ACC002101", "ACC002102", "ACC002103", "ACC002104", "ACC002105"];
  for (let i = 0; i < hops.length - 1; i++) { m(hops[i], hops[i + 1], a, t, i === hops.length - 2 ? "api_transfer" : "upi_instant", "layering_chain"); a *= 1 - between(0.015, 0.03); t += Math.round(between(7, 11)) * min; }
}
{ // 3. split & reconverge: one account splits ~49k into five near-equal pieces that all end up with one collector
  const t0 = T("2026-12-11T13:00:00Z"), mids = ["ACC002201", "ACC002202", "ACC002203", "ACC002204", "ACC002205"];
  const pieces = mids.map(() => Math.round(between(9600, 9950)));
  mids.forEach((x, i) => m("ACC000233", x, pieces[i], t0 + i * 7 * min, "upi_instant", "smurf_split"));
  mids.forEach((x, i) => m(x, "ACC002206", pieces[i] * between(0.975, 0.99), t0 + 45 * min + i * 5 * min, "upi_instant", "smurf_split"));
}
{ // 4. cyclic wash: money goes round four accounts and comes back to the start
  let a = 31500, t = T("2026-12-11T15:30:00Z"); const ring = ["ACC002301", "ACC002302", "ACC002303", "ACC002304", "ACC002301"];
  for (let i = 0; i < 4; i++) { m(ring[i], ring[i + 1], a, t, "api_transfer", "cyclic_wash"); a *= 1 - between(0.01, 0.02); t += Math.round(between(10, 15)) * min; }
}
{ // 5. slow funnel: the same fan-in / fan-out, spread over a working day to stay under short time windows
  const t0 = T("2026-12-11T17:00:00Z"), victims = ["ACC000037", "ACC000086", "ACC000152", "ACC000195", "ACC000238", "ACC000284"];
  let got = 0; victims.forEach((v, i) => { const a = Math.round(between(6000, 11000)); got += a; m(v, "ACC002401", a, t0 + i * 85 * min, "upi_instant", "slow_fan_in_fan_out"); });
  ["ACC002402", "ACC002403", "ACC002404"].forEach((o, i) => m("ACC002401", o, got * [0.36, 0.33, 0.24][i], t0 + 8.5 * 60 * min + i * 40 * min, "upi_instant", "slow_fan_in_fan_out"));
}
mule.sort((a, b) => a.t - b.t);

// ---------- write ----------
const HEAD = "transaction_id,source_account,destination_account,amount,currency,timestamp,channel,scenario_label";
const csv = (rows: Row[], pre: string) => HEAD + "\n" + rows.map((r, i) => `${pre}${String(i + 1).padStart(5, "0")},${r.src},${r.dst},${r.amount.toFixed(2)},INR,${iso(r.t)},${r.channel},${r.label}`).join("\n") + "\n";
const normalCsv = csv(normal, "TXN-N2-"), muleCsv = csv(mule, "TXN-M2-");
writeFileSync("../dataset/new_normal_transactions.csv", normalCsv); writeFileSync("../dataset/new_mule_transactions.csv", muleCsv);
console.log(`new_normal_transactions.csv: ${normal.length} rows, ${iso(normal[0].t)} → ${iso(normal[normal.length - 1].t)}`);
console.log(`new_mule_transactions.csv:   ${mule.length} rows, ${iso(mule[0].t)} → ${iso(mule[mule.length - 1].t)}`);

// ---------- check with the LIVE detector ----------
const hist = parseLiveCsv(readFileSync("public/live/normal_transactions.csv", "utf8")).rows;
const N = parseLiveCsv(normalCsv), M = parseLiveCsv(muleCsv);
if (N.skipped || M.skipped) { console.error("FAIL: rows rejected by the parser", N.errors, M.errors); process.exit(1); }
let fail = false;
for (const [name, stream] of [["history + new normal", [...N.rows]], ["history + new normal + new mule", [...N.rows, ...M.rows]], ["history + new mule only", [...M.rows]]] as [string, LabelledTx[]][]) {
  const e = new LiveEngine(); for (const r of hist) e.ingest(r.tx);
  const labels = new Map([...hist, ...stream].map((r) => [r.tx.id, r.label])), times = new Map([...hist, ...stream].map((r) => [r.tx.id, r.tx.t]));
  for (const r of stream) e.ingest(r.tx);
  const ev = evaluate(e.snapshot(), labels, times), want = name.includes("mule") ? 5 : 0;
  console.log(`\n${name}:`);
  for (const s of ev.scenarios) console.log(`  ${s.scenario.padEnd(20)} ${s.detected ? `detected as ${s.pattern} after ${s.txBeforeAlert}/${s.txs} transfers, ${s.lagMin! < 90 ? s.lagMin!.toFixed(0) + " min" : (s.lagMin! / 60).toFixed(1) + " h"}` : "MISSED"}`);
  console.log(`  false alerts: ${ev.falseAlerts.length ? ev.falseAlerts.map((c) => `${c.pattern}@${c.hub}`).join(", ") : "none"}`);
  if (ev.scenarios.length !== want || ev.scenarios.some((s) => !s.detected) || ev.falseAlerts.length) fail = true;
}
if (fail) { console.error("\nFAIL"); process.exitCode = 1; } else console.log("\nOK");
