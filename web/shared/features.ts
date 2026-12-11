import { FX_TO_USD } from "./types";
import type { GraphIndex } from "./graphQuery";

export const FEATURE_NAMES = [
  "in_cnt_1h", "in_cnt_6h", "in_cnt_24h", "in_cnt_7d", "out_cnt_1h", "out_cnt_6h", "out_cnt_24h", "out_cnt_7d",
  "burst_ratio", "pass_through", "net_retention", "in_sum_usd", "out_sum_usd", "median_hold_s", "min_hold_s",
  "in_degree", "out_degree", "unique_in", "unique_out", "pagerank", "betweenness_approx", "fan_symmetry",
  "two_hop_chains", "three_cycles_24h", "nbr_mean_out_vel", "nbr_max_pass_through",
  "amount_mean_log", "amount_cv", "night_ratio", "channel_entropy",
] as const;
export type FeatureName = (typeof FEATURE_NAMES)[number];
export const F = Object.fromEntries(FEATURE_NAMES.map((n, i) => [n, i])) as Record<FeatureName, number>;
export interface FeatureTable { ids: string[]; names: readonly string[]; data: Float64Array; tEval: number; labels: (string | null)[] }

const EPS = 1e-6, H = 3_600_000, CHAIN_MS = 1_800_000, CYCLE_MS = 24 * H;
const usdOf = (ix: GraphIndex, e: number) => ix.rows[e].amount * (FX_TO_USD[ix.rows[e].currency] ?? 1);

/** Leakage-free: every statistic for an account uses only transactions with timestamp <= tEval. */
export function computeFeatures(ix: GraphIndex, tEval: number, seed = 42): FeatureTable {
  const ids = [...ix.byAcc.keys()], n = ids.length, nf = FEATURE_NAMES.length, data = new Float64Array(n * nf).fill(0);
  const idx = new Map(ids.map((a, i) => [a, i]));
  const visible = (a: string) => { const l = ix.byAcc.get(a)!; let lo = 0, hi = l.length; while (lo < hi) { const m = (lo + hi) >> 1; if (ix.ms[l[m]] <= tEval) lo = m + 1; else hi = m; } return l.slice(0, lo); };

  // pass 1: per-account base features
  const nbrs: string[][] = new Array(n);
  const outAdj: number[][] = Array.from({ length: n }, () => []);
  const prW: { to: number; w: number }[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    const a = ids[i], es = visible(a), o = i * nf;
    const inT: number[] = [], inU: number[] = [], outT: number[] = [], outU: number[] = [], ui = new Set<string>(), uo = new Set<string>(), amts: number[] = [], ch = new Map<string, number>();
    let night = 0;
    for (const e of es) {
      const r = ix.rows[e], u = usdOf(ix, e), t = ix.ms[e]; amts.push(u); ch.set(r.channel, (ch.get(r.channel) ?? 0) + 1); if (new Date(t).getUTCHours() < 6) night++;
      if (r.destination_account === a) { inT.push(t); inU.push(u); ui.add(r.source_account); }
      if (r.source_account === a) { outT.push(t); outU.push(u); uo.add(r.destination_account); const j = idx.get(r.destination_account)!; prW[i].push({ to: j, w: u }); if (!outAdj[i].includes(j)) outAdj[i].push(j); }
    }
    const cnt = (ts: number[], w: number) => { let c = 0; for (let k = ts.length - 1; k >= 0 && ts[k] > tEval - w; k--) c++; return c; };
    const wins = [H, 6 * H, 24 * H, 168 * H];
    wins.forEach((w, k) => { data[o + F.in_cnt_1h + k] = cnt(inT, w); data[o + F.out_cnt_1h + k] = cnt(outT, w); });
    const c1 = data[o + F.in_cnt_1h] + data[o + F.out_cnt_1h], c24 = data[o + F.in_cnt_24h] + data[o + F.out_cnt_24h];
    data[o + F.burst_ratio] = c1 / (c24 / 24 + 1e-3);
    const inS = inU.reduce((s, x) => s + x, 0), outS = outU.reduce((s, x) => s + x, 0);
    data[o + F.pass_through] = inT.length ? Math.min(10, outS / (inS + EPS)) : -1;
    data[o + F.net_retention] = inT.length ? Math.max(-10, Math.min(1, (inS - outS) / (inS + EPS))) : 0; // 0 when no inflow (edge case, documented)
    data[o + F.in_sum_usd] = inS; data[o + F.out_sum_usd] = outS;
    const holds: number[] = []; let p = -1;
    for (const to of outT) { while (p + 1 < inT.length && inT[p + 1] <= to) p++; if (p >= 0) holds.push((to - inT[p]) / 1000); }
    holds.sort((x, y) => x - y);
    data[o + F.median_hold_s] = holds.length ? holds[holds.length >> 1] : -1; data[o + F.min_hold_s] = holds.length ? holds[0] : -1;
    data[o + F.in_degree] = inT.length; data[o + F.out_degree] = outT.length; data[o + F.unique_in] = ui.size; data[o + F.unique_out] = uo.size;
    data[o + F.fan_symmetry] = (2 * ui.size * uo.size) / (ui.size + uo.size + EPS);
    // rapid two-hop chains: in(u->a at t1) then out(a->w at t2), 0 < t2-t1 <= 1800 s, w != u
    let chains = 0; const inFrom: string[] = [], outTo: string[] = [];
    for (const e of es) { const r = ix.rows[e]; if (r.destination_account === a) inFrom.push(r.source_account); }
    for (const e of es) { const r = ix.rows[e]; if (r.source_account === a) outTo.push(r.destination_account); }
    for (let x = 0; x < inT.length; x++) for (let y = 0; y < outT.length; y++) { const dt = outT[y] - inT[x]; if (dt > 0 && dt <= CHAIN_MS && outTo[y] !== inFrom[x]) chains++; }
    data[o + F.two_hop_chains] = chains;
    const m = amts.length ? amts.reduce((s, x) => s + x, 0) / amts.length : 0, sd = amts.length > 1 ? Math.sqrt(amts.reduce((s, x) => s + (x - m) ** 2, 0) / amts.length) : 0;
    data[o + F.amount_mean_log] = Math.log1p(m); data[o + F.amount_cv] = m ? sd / m : 0; data[o + F.night_ratio] = es.length ? night / es.length : 0;
    let ent = 0; for (const c of ch.values()) { const q = c / es.length; ent -= q * Math.log2(q); } data[o + F.channel_entropy] = ent;
    nbrs[i] = [...new Set([...ui, ...uo])].slice(0, 50);
  }
  // three-cycles within 24h: a->b (t1) , b->c (t2>t1), c->a (t3>t2), t3-t1 <= 24h
  const outEdges = (a: string, after: number, until: number) => { const r: number[] = []; const l = ix.byAcc.get(a)!; for (let k = l.length - 1; k >= 0 && r.length < 40; k--) { const e = l[k], t = ix.ms[e]; if (t > until) continue; if (t <= after) break; if (ix.rows[e].source_account === a) r.push(e); } return r; };
  for (let i = 0; i < n; i++) {
    const a = ids[i]; if (data[i * nf + F.out_degree] === 0 || data[i * nf + F.in_degree] === 0) continue; let cyc = 0;
    for (const e1 of outEdges(a, -Infinity, tEval).slice(0, 12)) { const t1 = ix.ms[e1], b = ix.rows[e1].destination_account; if (b === a) continue;
      for (const e2 of outEdges(b, t1, Math.min(tEval, t1 + CYCLE_MS)).slice(0, 12)) { const t2 = ix.ms[e2], c = ix.rows[e2].destination_account; if (c === a || c === b) continue;
        for (const e3 of outEdges(c, t2, Math.min(tEval, t1 + CYCLE_MS))) if (ix.rows[e3].destination_account === a) { cyc++; break; } } }
    data[i * nf + F.three_cycles_24h] = cyc;
  }
  // weighted PageRank (alpha 0.85) on the visible graph
  let pr = new Float64Array(n).fill(1 / n); const wout = prW.map((l) => l.reduce((s, x) => s + x.w, 0));
  for (let it = 0; it < 25; it++) { const nx = new Float64Array(n).fill(0.15 / n); let dang = 0; for (let i = 0; i < n; i++) { if (!wout[i]) { dang += pr[i]; continue; } for (const { to, w } of prW[i]) nx[to] += 0.85 * pr[i] * (w / wout[i]); } const add = (0.85 * dang) / n; for (let i = 0; i < n; i++) nx[i] += add; pr = nx; }
  for (let i = 0; i < n; i++) data[i * nf + F.pagerank] = pr[i] * n; // normalised so the mean is ~1
  // approximate betweenness (Brandes, k=256 seeded pivots)
  const bc = new Float64Array(n); let s = seed >>> 0; const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const K = Math.min(256, n), pivots = new Set<number>(); while (pivots.size < K) pivots.add(Math.floor(rnd() * n));
  const dist = new Int32Array(n), sigma = new Float64Array(n), delta = new Float64Array(n);
  for (const src of pivots) {
    dist.fill(-1); sigma.fill(0); delta.fill(0); const order: number[] = [src], pred: number[][] = []; dist[src] = 0; sigma[src] = 1;
    for (let h = 0; h < order.length; h++) { const v = order[h]; for (const w of outAdj[v]) { if (dist[w] < 0) { dist[w] = dist[v] + 1; order.push(w); } if (dist[w] === dist[v] + 1) { sigma[w] += sigma[v]; (pred[w] ??= []).push(v); } } }
    for (let h = order.length - 1; h > 0; h--) { const w = order[h]; for (const v of pred[w] ?? []) delta[v] += (sigma[v] / sigma[w]) * (1 + delta[w]); bc[w] += delta[w]; }
  }
  for (let i = 0; i < n; i++) data[i * nf + F.betweenness_approx] = (bc[i] * n) / K;
  // neighbourhood aggregates
  for (let i = 0; i < n; i++) { let sum = 0, mx = 0, c = 0; for (const b of nbrs[i]) { const j = idx.get(b)!; sum += data[j * nf + F.out_cnt_24h]; mx = Math.max(mx, data[j * nf + F.pass_through]); c++; } data[i * nf + F.nbr_mean_out_vel] = c ? sum / c : 0; data[i * nf + F.nbr_max_pass_through] = mx; }
  return { ids, names: FEATURE_NAMES, data, tEval, labels: ids.map((a) => ix.gt.get(a) ?? null) };
}
