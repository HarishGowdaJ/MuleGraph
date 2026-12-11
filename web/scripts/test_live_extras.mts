import { readFileSync } from "node:fs";
import { LiveEngine, parseLiveCsv, counterfactual } from "../shared/live.ts";
const rows = [...parseLiveCsv(readFileSync("public/live/normal_transactions.csv", "utf8")).rows, ...parseLiveCsv(readFileSync("public/live/mule_transactions.csv", "utf8")).rows].map((r) => r.tx);
const e = new LiveEngine(); rows.forEach((t) => e.ingest(t));
let fail = false;
for (const c of e.snapshot().filter((x) => x.status === "alert")) {
  const cf = counterfactual(rows, c), g = e.ghosts(c);
  console.log(`\n${c.pattern} ${c.hub} score ${c.score.toFixed(2)} | replays ${cf.replays} in ${cf.ms.toFixed(0)} ms | base ${cf.base.toFixed(2)}`);
  console.log("  critical:", cf.perTx.filter((x) => x.critical).map((x) => `${x.id}(${x.without.toFixed(2)})`).join(" ") || "none (no single transfer is decisive)");
  console.log("  minimal set:", cf.minimal.length, "of", c.txs.length, cf.minimal.join(" "));
  console.log("  ghosts:", g.map((x) => `${x.account} ${x.score.toFixed(2)} ${x.reason}`).join(" | ") || "none");
  if (Math.abs(cf.base - c.score) > 1e-9 || cf.minimal.length === 0) fail = true;
}
if (fail) { console.error("FAIL"); process.exitCode = 1; }

// planted ghost: two funnel recipients forward to an account the detector never flagged
const t0 = Date.parse("2026-12-10T09:50:00Z");
const planted = [...rows, { id: "G1", src: "ACC001002", dst: "ACC009999", amount: 11000, currency: "INR", t: t0, channel: "upi_instant" }, { id: "G2", src: "ACC001003", dst: "ACC009999", amount: 9900, currency: "INR", t: t0 + 300_000, channel: "upi_instant" }].sort((a, b) => a.t - b.t);
const e2 = new LiveEngine(); planted.forEach((t) => e2.ingest(t));
const fun = e2.snapshot().find((c) => c.id === "funnel:ACC001001")!, gh = e2.ghosts(fun);
console.log("\nplanted ghost:", gh.map((x) => `${x.account} ${x.score.toFixed(2)} ${x.reason}`));
if (gh[0]?.account !== "ACC009999") { console.error("FAIL ghost"); process.exitCode = 1; }
