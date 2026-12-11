import { readFileSync } from "node:fs";
import { LiveEngine, parseLiveCsv } from "../shared/live.ts";
import { RUN, applyStep, freshHyps, nextBestEvidence, parseCashouts, parseComplaints, parseIdentity, planRule, verdict, type CaseCtx, type StepResult, type ToolId } from "../shared/agent.ts";
const rows = [...parseLiveCsv(readFileSync("public/live/normal_transactions.csv", "utf8")).rows, ...parseLiveCsv(readFileSync("public/live/mule_transactions.csv", "utf8")).rows].map((r) => r.tx);
const identity = parseIdentity(readFileSync("public/live/identity_signals.csv", "utf8")), complaints = parseComplaints(readFileSync("public/live/complaints.csv", "utf8")), cashouts = parseCashouts(readFileSync("public/live/cashouts.csv", "utf8"));
const e = new LiveEngine(); rows.forEach((t) => e.ingest(t));
const clusters = e.snapshot(); let fail = false; const recov: Record<string, { account: string; held: number; rank: number }[]> = {}, travel: Record<string, number> = {}, dl: Record<string, string> = {};
for (const target of clusters.filter((c) => c.status === "alert")) {
  const ctx: CaseCtx = { target, clusters, stream: rows, identity, complaints, cashouts, at: Date.parse("2026-12-10T23:59:00Z") /* reviewed at the end of the day */ }; let hyps = freshHyps(); const done: ToolId[] = [], steps: StepResult[] = [];
  console.log(`\n=== ${target.pattern} ${target.hub}`);
  for (let i = 0; i < 8; i++) {
    const d = planRule(ctx, hyps, done); if (!d.tool) { console.log("  stop:", d.why); break; }
    const t1 = performance.now(), r = RUN[d.tool as Exclude<ToolId, "next_best_evidence">](ctx); done.push(d.tool); steps.push(r); hyps = applyStep(hyps, r);
    console.log(`  ${d.tool} (${(performance.now() - t1).toFixed(0)} ms) — ${r.summary}\n     why: ${d.why}`); r.facts.slice(0, d.tool === "cash_out" ? 9 : 4).forEach((f) => console.log("     ·", f));
    if (r.recovery) recov[target.pattern] = r.recovery; if (r.travel) travel[target.pattern] = r.travel.length; if (r.deltas.length) dl[target.pattern + ":" + d.tool] = r.deltas.map((x) => x.h + (x.d > 0 ? "+" : "") + x.d.toFixed(2)).join(" ");
  }
  const nb = nextBestEvidence(ctx, hyps, steps); nb.facts.slice(0, 3).forEach((f) => console.log("  NB", f));
  console.log("  beliefs:", hyps.map((h) => `${h.id}=${h.belief.toFixed(2)} (${verdict(h.belief)})`).join("  "));
  const b = Object.fromEntries(hyps.map((h) => [h.id, h.belief]));
  if (b.legit > 0) fail = true;
  if (["funnel", "smurf"].includes(target.pattern) && b.control < 0.5) fail = true;
  if (target.pattern === "funnel" && b.victims < 0.5) fail = true;
  if (target.pattern === "chain" && (b.control > 0.3 || b.victims < 0.5)) fail = true;   // no identity records: must stay open
}
// cash-out & recovery: planted facts must be found, decoys must not
{ const top = (p: string) => recov[p]?.find((r) => r.rank === 1)?.account;
  console.log("\nrecovery top:", Object.fromEntries(Object.keys(recov).map((p) => [p, top(p)])), "travel:", travel, "\ncash_out deltas:", Object.fromEntries(Object.entries(dl).filter(([k]) => k.endsWith("cash_out"))));
  if (top("funnel") !== "ACC001005" || travel.funnel !== 1 || !dl["funnel:cash_out"]?.includes("control+")) fail = true;
  if (top("smurf") !== "ACC001205" || dl["smurf:cash_out"]?.includes("control+")) fail = true;
  if (dl["chain:cash_out"]?.includes("control+") || (recov.chain ?? []).reduce((s, r) => s + r.held, 0) > 1000) fail = true;
  if (recov.cycle && (recov.cycle.reduce((s, r) => s + r.held, 0) < 12000)) fail = true; }
// decoy: two ordinary accounts at a busy mall ATM, withdrawing where they always do, must not look like shared control
{ const T = Date.parse("2026-12-10T10:00:00Z"), M = 60_000, tx = (id: string, src: string, dst: string, t: number, amount: number) => ({ id, src, dst, t, amount }) as unknown as import("../shared/live.ts").LiveTx;
  const stream = [tx("D1", "XA", "XB", T, 5000), tx("D2", "XB", "XC", T + 10 * M, 4900)];
  const target = { id: "d", pattern: "chain", status: "alert", score: 0.8, accounts: ["XA", "XB", "XC"], txs: ["D1", "D2"], reasons: [], hub: "XA", firstT: T, lastT: T + 10 * M, firstSeq: 0 } as unknown as import("../shared/live.ts").Cluster;
  const co = (id: string, account: string, t: number, terminal = "ATM-MUM-0001") => ({ id, account, method: "atm" as const, amount: 2000, t, city: "Mumbai", terminal });
  const cashouts = [...Array.from({ length: 9 }, (_, i) => co("o" + i, "OTHER" + i, T - 86_400_000)), ...[1, 2, 3].flatMap((d) => [co("hb" + d, "XB", T - d * 86_400_000), co("hc" + d, "XC", T - d * 86_400_000)]), co("x1", "XB", T + 20 * M), co("x2", "XC", T + 30 * M)];
  const r = RUN.cash_out({ target, clusters: [target], stream, identity: null, complaints: null, cashouts, at: T + 120 * M });
  console.log("decoy:", r.deltas.map((d) => d.h + d.d.toFixed(2)).join(" "), "|", r.facts.filter((f) => /busy|habit/.test(f)).join(" | "));
  if (r.deltas.some((d) => d.h === "control" && d.d > 0) || !r.deltas.some((d) => d.h === "legit" && d.d > 0)) fail = true; }
// as of the alert moment the agent must not see later complaints or cash-outs
{ const early = rows.filter((t) => t.t <= Date.parse("2026-12-10T09:40:00Z")), e2 = new LiveEngine(); early.forEach((t) => e2.ingest(t));
  const cl = e2.snapshot(), f = cl.find((c) => c.pattern === "funnel" && c.status === "alert")!, ctx: CaseCtx = { target: f, clusters: cl, stream: early, identity, complaints, cashouts };
  const v = RUN.victim_link(ctx), co = RUN.cash_out(ctx); console.log("as of 09:40:", v.summary, "|", co.summary);
  if (v.deltas.some((d) => d.h === "victims" && d.d > 0) || (co.geo ?? []).length || (co.recovery ?? []).reduce((s, r) => s + r.held, 0) < 30000) fail = true; }
// no side data: agent must still work and must not claim control
{ const target = clusters.find((c) => c.pattern === "funnel" && c.status === "alert")!, ctx: CaseCtx = { target, clusters, stream: rows, identity: null, complaints: null }; let hyps = freshHyps(); const done: ToolId[] = [];
  for (let i = 0; i < 8; i++) { const d = planRule(ctx, hyps, done); if (!d.tool) break; done.push(d.tool); hyps = applyStep(hyps, RUN[d.tool as Exclude<ToolId, "next_best_evidence">](ctx)); }
  console.log("\nno side data:", done.join(" → "), hyps.map((h) => `${h.id}=${h.belief.toFixed(2)}`).join(" ")); if (hyps[0].belief >= 0.5 || done.includes("identity_links")) fail = true; }
if (fail) { console.error("FAIL"); process.exitCode = 1; } else console.log("\nOK");
