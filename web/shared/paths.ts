import { FX_TO_USD } from "./types";
import type { GraphIndex } from "./graphQuery";

export interface PathHop { tx: string; from: string; to: string; amount: number; currency: string; usd: number; t: number }
export interface FundPath { hops: PathHop[]; accounts: string[]; elapsedS: number; flowConservation: number; holdS: number; rank: number }
export interface PathOpts { maxElapsedMs: number; maxHops: number; plausibility: number; maxPaths: number }
export const DEFAULT_PATH_OPTS: PathOpts = { maxElapsedMs: 2 * 3_600_000, maxHops: 3, plausibility: 1.15, maxPaths: 6 };

/**
 * Time-respecting DFS (not shortest path). Starts at an inbound edge to `target`, then only follows outgoing edges
 * that occur at or after the previous hop, within maxElapsed of the first hop, with amount <= plausibility x previous amount.
 */
export function findPaths(ix: GraphIndex, target: string, tEval: number, o: PathOpts = DEFAULT_PATH_OPTS): FundPath[] {
  const hopOf = (e: number): PathHop => { const r = ix.rows[e]; return { tx: r.transaction_id, from: r.source_account, to: r.destination_account, amount: r.amount, currency: r.currency, usd: r.amount * (FX_TO_USD[r.currency] ?? 1), t: ix.ms[e] }; };
  const outOf = (a: string, from: number, until: number) => { const r: number[] = []; for (const e of ix.byAcc.get(a) ?? []) { const t = ix.ms[e]; if (t < from) continue; if (t > until) break; if (ix.rows[e].source_account === a) r.push(e); } return r; };
  const found: FundPath[] = [], seen = new Set<string>(); let budget = 20000;
  const inbound = (ix.byAcc.get(target) ?? []).filter((e) => ix.rows[e].destination_account === target && ix.ms[e] <= tEval).slice(-60);
  const dfs = (hops: PathHop[], visited: Set<string>, t0: number) => {
    if (budget-- <= 0) return; const last = hops[hops.length - 1];
    if (hops.length >= 2) {
      const key = hops.map((h) => h.tx).join(">"); if (!seen.has(key)) { seen.add(key);
        const holds = hops.slice(1).map((h, i) => (h.t - hops[i].t) / 1000), holdS = holds.reduce((s, x) => s + x, 0), fc = Math.min(1.2, last.usd / (hops[0].usd || 1));
        found.push({ hops, accounts: [hops[0].from, ...hops.map((h) => h.to)], elapsedS: (last.t - t0) / 1000, flowConservation: fc, holdS, rank: 0.6 * Math.min(1, fc) + 0.4 / (1 + holdS / 600) }); }
    }
    if (hops.length >= o.maxHops) return;
    for (const e of outOf(last.to, last.t, Math.min(tEval, t0 + o.maxElapsedMs))) { const h = hopOf(e); if (visited.has(h.to) || h.usd > last.usd * o.plausibility || e === -1) continue; dfs([...hops, h], new Set([...visited, h.to]), t0); }
  };
  for (const e of inbound) { const h = hopOf(e); dfs([h], new Set([h.from, h.to]), h.t); }
  return found.sort((a, b) => b.rank - a.rank).slice(0, o.maxPaths);
}

export interface TimelineTx { id: string; counterparty: string; dir: "in" | "out"; usd: number; amount: number; currency: string; t: number; ch: string }
export function timelineOf(ix: GraphIndex, account: string, tEval: number, limit = 120): TimelineTx[] {
  const out: TimelineTx[] = [];
  for (const e of ix.byAcc.get(account) ?? []) { if (ix.ms[e] > tEval) break; const r = ix.rows[e], isIn = r.destination_account === account; out.push({ id: r.transaction_id, counterparty: isIn ? r.source_account : r.destination_account, dir: isIn ? "in" : "out", usd: r.amount * (FX_TO_USD[r.currency] ?? 1), amount: r.amount, currency: r.currency, t: ix.ms[e], ch: r.channel }); }
  return out.slice(-limit);
}
