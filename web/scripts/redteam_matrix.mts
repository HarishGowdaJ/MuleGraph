/** Red-team matrix: each mule scenario × harder variants, replayed over the normal baseline. Prints detected/missed and false alerts. */
import { readFileSync } from "node:fs";
import { LiveEngine, evaluate, parseLiveCsv, type LabelledTx } from "../shared/live.ts";
const normal = parseLiveCsv(readFileSync("public/live/normal_transactions.csv", "utf8")).rows, mule = parseLiveCsv(readFileSync("public/live/mule_transactions.csv", "utf8")).rows;
let s = 5; const r = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
type V = (rows: LabelledTx[]) => LabelledTx[];
const scale = (k: number): V => (rows) => { const t0 = rows[0].tx.t; return rows.map((x) => ({ ...x, tx: { ...x.tx, t: t0 + (x.tx.t - t0) * k } })); };
const noise = (p: number): V => (rows) => rows.map((x) => ({ ...x, tx: { ...x.tx, amount: Math.round(x.tx.amount * (1 - p + r() * 2 * p)) } }));
const split3: V = (rows) => rows.flatMap((x) => [0, 1, 2].map((k) => ({ ...x, tx: { ...x.tx, id: `${x.tx.id}~${k}`, amount: x.tx.amount / 3, t: x.tx.t + k * 4 * 60_000 } })));
const jitter = (h: number): V => (rows) => { let acc = 0; return rows.map((x, i) => { acc += i ? r() * h * 3_600_000 : 0; return { ...x, tx: { ...x.tx, t: x.tx.t + acc } }; }); };
const variants: [string, V][] = [["original", (x) => x], ["2× slower", scale(2)], ["4× slower", scale(4)], ["8× slower", scale(8)], ["24× (days)", scale(24)], ["random delays ≤3 h/step", jitter(3)], ["amounts ±15%", noise(0.15)], ["amounts ±30%", noise(0.3)], ["split in 3", split3]];
const scen = [...new Set(mule.map((m) => m.label))];
const quiet = process.argv.includes("-q"); let det = 0, tot = 0, fa = 0;
const line: string[] = [];
for (const [vn, vf] of variants) {
  const row: string[] = [];
  for (const sc of scen) {
    const piece = vf(mule.filter((m) => m.label === sc)), all = [...normal, ...piece].sort((a, b) => a.tx.t - b.tx.t);
    const e = new LiveEngine(); all.forEach((x) => e.ingest(x.tx));
    const ev = evaluate(e.snapshot(), new Map(all.map((x) => [x.tx.id, x.label])), new Map(all.map((x) => [x.tx.id, x.tx.t])));
    const ok = ev.scenarios[0]?.detected; det += ok ? 1 : 0; tot++; fa += ev.falseAlerts.length;
    row.push((ok ? "✓" : "·") + (ev.falseAlerts.length ? `+${ev.falseAlerts.length}FA` : ""));
  }
  line.push(`${vn.padEnd(26)} ${row.map((x) => x.padEnd(8)).join("")}`);
}
if (!quiet) { console.log(" ".repeat(27) + scen.map((x) => x.slice(0, 7).padEnd(8)).join("")); line.forEach((l) => console.log(l)); }
console.log(`detected ${det}/${tot}, false alerts ${fa}`);
