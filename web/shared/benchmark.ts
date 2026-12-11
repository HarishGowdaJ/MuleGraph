import { F, FEATURE_NAMES, computeFeatures, type FeatureTable } from "./features";
import type { GraphIndex } from "./graphQuery";
import { DEFAULT_RULES, scoreRow, type Ablate } from "./rules";

export interface ModelResult { id: string; name: string; group: "E1" | "E2" | "E5"; note: string; prAuc: number; rocAuc: number; p50: number; r50: number; ece: number; fpHubs: number; flagged: number; tp: number; curve: [number, number][]; reliability: { conf: number; acc: number; n: number }[] }
export interface BenchResult { split: { t18: number; t23: number; t30: number; nTrain: number; posTrain: number; nVal: number; posVal: number; nTest: number; posTest: number; benignTest: number }; models: ModelResult[]; threshold: number; ms: number }

const DAY = 86_400_000, NF = FEATURE_NAMES.length;
const HOLD_PT = ["pass_through", "net_retention", "median_hold_s", "min_hold_s"], STRUCT = ["in_degree", "out_degree", "unique_in", "unique_out", "pagerank", "betweenness_approx", "fan_symmetry", "two_hop_chains", "three_cycles_24h", "nbr_mean_out_vel", "nbr_max_pass_through"];

export function metrics(scores: number[], y: number[], hub: boolean[], thr: number) {
  const n = scores.length, ord = scores.map((_, i) => i).sort((a, b) => scores[b] - scores[a] || a - b), P = y.reduce((s, v) => s + v, 0);
  let tp = 0, ap = 0; const curve: [number, number][] = [[0, 1]];
  ord.forEach((i, r) => { if (y[i]) { tp++; ap += tp / (r + 1); } if (y[i] || r % Math.ceil(n / 80) === 0) curve.push([P ? tp / P : 0, tp / (r + 1)]); });
  // ROC-AUC via rank-sum (average ranks for ties)
  const asc = scores.map((_, i) => i).sort((a, b) => scores[a] - scores[b]); const rank = new Float64Array(n); for (let i = 0; i < n;) { let j = i; while (j + 1 < n && scores[asc[j + 1]] === scores[asc[i]]) j++; const r = (i + j) / 2 + 1; for (let k = i; k <= j; k++) rank[asc[k]] = r; i = j + 1; }
  let sr = 0; for (let i = 0; i < n; i++) if (y[i]) sr += rank[i]; const Nn = n - P, roc = P && Nn ? (sr - (P * (P + 1)) / 2) / (P * Nn) : 0.5;
  const top = ord.slice(0, 50), tp50 = top.filter((i) => y[i]).length;
  const bins = Array.from({ length: 10 }, () => ({ s: 0, a: 0, n: 0 })); ord.forEach((i) => { const b = Math.min(9, Math.floor(scores[i] * 10)); bins[b].s += scores[i]; bins[b].a += y[i]; bins[b].n++; });
  const ece = bins.reduce((s, b) => s + (b.n ? (b.n / n) * Math.abs(b.s / b.n - b.a / b.n) : 0), 0);
  const flagged = ord.filter((i) => scores[i] >= thr);
  return { prAuc: P ? ap / P : 0, rocAuc: roc, p50: top.length ? tp50 / top.length : 0, r50: P ? tp50 / P : 0, ece, fpHubs: flagged.filter((i) => hub[i]).length, flagged: flagged.length, tp: flagged.filter((i) => y[i]).length, curve, reliability: bins.map((b) => ({ conf: b.n ? b.s / b.n : 0, acc: b.n ? b.a / b.n : 0, n: b.n })) };
}

const slog = (x: number) => Math.sign(x) * Math.log1p(Math.abs(x));
function design(ft: FeatureTable, rows: number[], cols: number[]) { return rows.map((i) => cols.map((c) => slog(ft.data[i * NF + c]))); }
function trainLR(X: number[][], y: number[], l2 = 1e-3, iters = 500, lr = 0.2) {
  const d = X[0].length, mu = new Array(d).fill(0), sd = new Array(d).fill(1); X.forEach((r) => r.forEach((v, j) => (mu[j] += v / X.length))); X.forEach((r) => r.forEach((v, j) => (sd[j] += (v - mu[j]) ** 2 / X.length))); for (let j = 0; j < d; j++) sd[j] = Math.sqrt(sd[j] - 1) || 1;
  const pos = y.reduce((s, v) => s + v, 0), wp = Math.min(50, (y.length - pos) / Math.max(1, pos)), Z = X.map((r) => r.map((v, j) => (v - mu[j]) / sd[j])); let w = new Array(d).fill(0), b = 0;
  for (let it = 0; it < iters; it++) { const g = new Array(d).fill(0); let gb = 0, sw = 0; for (let i = 0; i < Z.length; i++) { let z = b; for (let j = 0; j < d; j++) z += w[j] * Z[i][j]; const p = 1 / (1 + Math.exp(-z)), wt = y[i] ? wp : 1, e = (p - y[i]) * wt; sw += wt; gb += e; for (let j = 0; j < d; j++) g[j] += e * Z[i][j]; } for (let j = 0; j < d; j++) w[j] -= lr * (g[j] / sw + l2 * w[j]); b -= lr * (gb / sw); }
  return (r: number[]) => { let z = b; for (let j = 0; j < d; j++) z += w[j] * ((r[j] - mu[j]) / sd[j]); return 1 / (1 + Math.exp(-z)); };
}
/** Isotonic regression (pool-adjacent-violators) fitted on validation scores; returns a step function. */
function isotonic(scores: number[], y: number[]) {
  const ord = scores.map((_, i) => i).sort((a, b) => scores[a] - scores[b]); const blocks: { x: number; sum: number; n: number }[] = [];
  for (const i of ord) { blocks.push({ x: scores[i], sum: y[i], n: 1 }); while (blocks.length > 1 && blocks[blocks.length - 2].sum / blocks[blocks.length - 2].n > blocks[blocks.length - 1].sum / blocks[blocks.length - 1].n) { const b = blocks.pop()!, a = blocks.pop()!; blocks.push({ x: a.x, sum: a.sum + b.sum, n: a.n + b.n }); } }
  return (s: number) => { let lo = 0, hi = blocks.length - 1, r = 0; while (lo <= hi) { const m = (lo + hi) >> 1; if (blocks[m].x <= s) { r = m; lo = m + 1; } else hi = m - 1; } return blocks[r].sum / blocks[r].n; };
}

/** Chronological protocol: train at day 18, calibrate at day 23, test at day 30 on rings first seen after day 23 (disjoint from train/val). */
export function runBenchmark(ix: GraphIndex): BenchResult {
  const t0 = performance.now(), start = Math.floor(ix.t0 / DAY) * DAY, span = (ix.t1 - start) / DAY, scale = span / 30;
  const t18 = start + 18 * scale * DAY, t23 = start + 23 * scale * DAY, t30 = ix.t1;
  const f18 = computeFeatures(ix, t18), f23 = computeFeatures(ix, t23), f30 = computeFeatures(ix, t30);
  const active = (ft: FeatureTable, i: number) => ft.data[i * NF + F.in_degree] + ft.data[i * NF + F.out_degree] > 0;
  const first = (id: string) => ix.gtFirst.get(id);
  const sel = (ft: FeatureTable, keep: (id: string) => 0 | 1 | null) => { const rows: number[] = [], y: number[] = []; ft.ids.forEach((id, i) => { if (!active(ft, i)) return; const k = keep(id); if (k === null) return; rows.push(i); y.push(k); }); return { rows, y }; };
  const train = sel(f18, (id) => { const t = first(id); return t !== undefined && t <= t18 ? 1 : 0; });
  const val = sel(f23, (id) => { const t = first(id); if (t === undefined) return 0; return t > t18 && t <= t23 ? 1 : t <= t18 ? null : null; });
  const test = sel(f30, (id) => { const t = first(id); if (t === undefined) return 0; return t > t23 ? 1 : null; });
  const hubTest = test.rows.map((i) => (f30.labels[i] ?? "").startsWith("benign"));
  const allCols = FEATURE_NAMES.map((_, i) => i), idxOf = (names: string[]) => names.map((n) => FEATURE_NAMES.indexOf(n as never));
  const thr = DEFAULT_RULES.alertThreshold, models: ModelResult[] = [];
  const add = (id: string, name: string, group: ModelResult["group"], note: string, scores: number[]) => models.push({ id, name, group, note, ...metrics(scores, test.y, hubTest, group === "E2" ? 0.5 : thr) });
  const e1 = (ab: Ablate) => test.rows.map((i) => scoreRow(f30, i, DEFAULT_RULES, ab).score);
  add("E1", "Rule engine", "E1", "Transparent thresholds (fan-in/out, pass-through band, holding time) plus relay/cycle motifs.", e1({}));
  const fit = (cols: number[]) => {
    const m = trainLR(design(f18, train.rows, cols), train.y), vs = design(f23, val.rows, cols).map(m), iso = isotonic(vs, val.y);
    const raw = design(f30, test.rows, cols).map(m); return { raw, cal: raw.map(iso) };
  };
  const full = fit(allCols);
  add("E2", "E2-lite · logistic regression + isotonic", "E2", "Browser stand-in for the XGBoost baseline: log-scaled features, class-weighted, isotonic calibration on days 19–23.", full.cal);
  add("E2u", "E2-lite (uncalibrated)", "E2", "Same model before isotonic calibration, to show the effect on ECE.", full.raw);
  const dropHP = allCols.filter((c) => !idxOf(HOLD_PT).includes(c)), dropSt = allCols.filter((c) => !idxOf(STRUCT).includes(c));
  add("E5a", "E5 · E1 without holding-time / pass-through", "E5", "Rule engine with the holding-time and pass-through conditions disabled.", e1({ holdAndPt: true }));
  add("E5b", "E5 · E1 without structural features", "E5", "Rule engine with fan breadth and motif conditions disabled.", e1({ structure: true }));
  add("E5c", "E5 · E2-lite without holding-time / pass-through", "E5", "Retrained without holding-time, pass-through and retention features.", fit(dropHP).cal);
  add("E5d", "E5 · E2-lite without structural features", "E5", "Retrained without degree, PageRank, betweenness, fan symmetry, motif and neighbourhood features.", fit(dropSt).cal);
  const sum = (s: { y: number[] }) => s.y.reduce((a, b) => a + b, 0);
  return { split: { t18, t23, t30, nTrain: train.y.length, posTrain: sum(train), nVal: val.y.length, posVal: sum(val), nTest: test.y.length, posTest: sum(test), benignTest: hubTest.filter(Boolean).length }, models, threshold: thr, ms: Math.round(performance.now() - t0) };
}
