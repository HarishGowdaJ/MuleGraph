import type { Tx } from "./types";
import { FX_TO_USD } from "./types";

export interface GNodeD { id: string; deg: number; gt?: string }
export interface GEdgeD { id: string; s: number; d: number; usd: number; amt: number; cur: string; t: number; ch: string }
export interface GraphData { nodes: GNodeD[]; edges: GEdgeD[]; truncated: boolean; totalAccounts: number; totalEdges: number }
export interface GraphIndex { gtFirst: Map<string, number>; rows: Tx[]; ms: number[]; byAcc: Map<string, number[]>; gt: Map<string, string>; hasLabels: boolean; t0: number; t1: number }

export function buildIndex(rows: Tx[]): GraphIndex {
  const byAcc = new Map<string, number[]>(), gt = new Map<string, string>(), gtFirst = new Map<string, number>(), ms: number[] = [];
  let hasLabels = false;
  rows.forEach((r, i) => {
    ms.push(Date.parse(r.timestamp));
    for (const a of [r.source_account, r.destination_account]) { let l = byAcc.get(a); if (!l) byAcc.set(a, (l = [])); l.push(i); }
    if (r.scenario_label !== undefined) hasLabels = true;
    if (r.scenario_label && r.scenario_label !== "normal") for (const a of [r.source_account, r.destination_account]) { if (!gt.has(a)) gt.set(a, r.scenario_label); if (!r.scenario_label.startsWith("benign") && !gtFirst.has(a)) gtFirst.set(a, ms[i]); }
  });
  return { gtFirst, rows, ms, byAcc, gt, hasLabels, t0: ms[0] ?? 0, t1: ms[ms.length - 1] ?? 0 };
}

function assemble(ix: GraphIndex, edgeIdx: Iterable<number>, accounts: Set<string>, truncated: boolean): GraphData {
  const id = new Map<string, number>(), nodes: GNodeD[] = [];
  const node = (a: string) => { let i = id.get(a); if (i === undefined) { i = nodes.length; id.set(a, i); nodes.push({ id: a, deg: ix.byAcc.get(a)?.length ?? 0, gt: ix.gt.get(a) }); } return i; };
  const edges: GEdgeD[] = [];
  for (const e of edgeIdx) {
    const r = ix.rows[e]; if (!accounts.has(r.source_account) || !accounts.has(r.destination_account)) continue;
    edges.push({ id: r.transaction_id, s: node(r.source_account), d: node(r.destination_account), usd: r.amount * (FX_TO_USD[r.currency] ?? 1), amt: r.amount, cur: r.currency, t: ix.ms[e], ch: r.channel });
  }
  return { nodes, edges, truncated, totalAccounts: ix.byAcc.size, totalEdges: ix.rows.length };
}

/** BFS ego network. Neighbours of each frontier node are ranked by edge count so hubs can't blow up the view. */
export function egoNetwork(ix: GraphIndex, root: string, hops = 2, maxNodes = 90, perNode = 14): GraphData {
  if (!ix.byAcc.has(root)) return { nodes: [], edges: [], truncated: false, totalAccounts: ix.byAcc.size, totalEdges: ix.rows.length };
  const seen = new Set([root]); let frontier = [root], truncated = false;
  for (let h = 0; h < hops && frontier.length; h++) {
    const next: string[] = [];
    for (const a of frontier) {
      const cnt = new Map<string, number>();
      for (const e of ix.byAcc.get(a) ?? []) { const r = ix.rows[e]; const o = r.source_account === a ? r.destination_account : r.source_account; if (o !== a) cnt.set(o, (cnt.get(o) ?? 0) + 1); }
      const ranked = [...cnt].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1));
      if (ranked.length > perNode) truncated = true;
      for (const [o] of ranked.slice(0, perNode)) { if (seen.size >= maxNodes) { truncated = true; break; } if (!seen.has(o)) { seen.add(o); next.push(o); } }
    }
    frontier = next;
  }
  const edgeSet = new Set<number>(); for (const a of seen) for (const e of ix.byAcc.get(a)!) edgeSet.add(e);
  return assemble(ix, [...edgeSet].sort((a, b) => a - b), seen, truncated);
}

/** Top accounts by degree plus the edges between them. */
export function overview(ix: GraphIndex, topN = 80): GraphData {
  const top = [...ix.byAcc].sort((a, b) => b[1].length - a[1].length).slice(0, topN).map(([a]) => a); const set = new Set(top);
  const edgeSet = new Set<number>(); for (const a of top) for (const e of ix.byAcc.get(a)!) edgeSet.add(e);
  return assemble(ix, [...edgeSet].sort((a, b) => a - b), set, ix.byAcc.size > topN);
}

/** Starting points: one example account per injected typology (only when labels exist) plus the busiest account. */
export function suggestions(ix: GraphIndex): { label: string; account: string; kind: "busiest" | "scenario" }[] {
  const out: { label: string; account: string; kind: "busiest" | "scenario" }[] = [];
  const busiest = [...ix.byAcc].sort((a, b) => b[1].length - a[1].length)[0]; if (busiest) out.push({ label: "Busiest account", account: busiest[0], kind: "busiest" });
  const best = new Map<string, [string, number]>();
  for (const [a, l] of ix.byAcc) { const g = ix.gt.get(a); if (!g) continue; const cur = best.get(g); if (!cur || l.length > cur[1]) best.set(g, [a, l.length]); }
  for (const [g, [a]] of best) out.push({ label: g, account: a, kind: "scenario" });
  return out;
}

export interface AccountStats { id: string; inCount: number; outCount: number; inUsd: number; outUsd: number; uniqueIn: number; uniqueOut: number; passThrough: number; medianHoldS: number | null }
/** Stats at evaluation time t using only edges with timestamp <= t (no future leakage). */
export function accountStatsAt(ix: GraphIndex, acct: string, t: number): AccountStats {
  const ins: [number, number][] = [], outs: [number, number][] = []; const ui = new Set<string>(), uo = new Set<string>();
  for (const e of ix.byAcc.get(acct) ?? []) { if (ix.ms[e] > t) continue; const r = ix.rows[e], usd = r.amount * (FX_TO_USD[r.currency] ?? 1); if (r.destination_account === acct) { ins.push([ix.ms[e], usd]); ui.add(r.source_account); } if (r.source_account === acct) { outs.push([ix.ms[e], usd]); uo.add(r.destination_account); } }
  const inUsd = ins.reduce((s, x) => s + x[1], 0), outUsd = outs.reduce((s, x) => s + x[1], 0);
  const holds: number[] = []; for (const [to] of outs) { let best = -1; for (const [ti] of ins) if (ti <= to && ti > best) best = ti; if (best >= 0) holds.push((to - best) / 1000); }
  holds.sort((a, b) => a - b);
  return { id: acct, inCount: ins.length, outCount: outs.length, inUsd, outUsd, uniqueIn: ui.size, uniqueOut: uo.size, passThrough: ins.length ? Math.min(10, outUsd / (inUsd + 1e-6)) : -1, medianHoldS: holds.length ? holds[Math.floor(holds.length / 2)] : null };
}
