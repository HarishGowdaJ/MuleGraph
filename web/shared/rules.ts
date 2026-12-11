import { F, FEATURE_NAMES, type FeatureTable } from "./features";

export interface RuleConfig { minUniqueIn: number; minUniqueOut: number; ptLo: number; ptHi: number; maxHoldS: number; minTx: number; alertThreshold: number }
export const DEFAULT_RULES: RuleConfig = { minUniqueIn: 3, minUniqueOut: 3, ptLo: 0.8, ptHi: 1.05, maxHoldS: 3600, minTx: 2, alertThreshold: 0.6 };
export interface Component { key: string; label: string; value: number; detail: string }
export interface Scored { id: string; i: number; score: number; band: "high" | "medium" | "low"; rule: "fan_pass_through" | "relay_motif" | "none"; hard: boolean; components: Component[] }

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
export const bandOf = (s: number): Scored["band"] => (s >= 0.8 ? "high" : s >= 0.6 ? "medium" : "low");

/** E1 transparent rule engine. Returns a normalised score in [0,1]; never a probability or a verdict. */
export interface Ablate { holdAndPt?: boolean; structure?: boolean }
export function scoreRow(ft: FeatureTable, i: number, c: RuleConfig, ab: Ablate = {}): Scored {
  const g = (n: (typeof FEATURE_NAMES)[number]) => ft.data[i * FEATURE_NAMES.length + F[n]];
  const ui = g("unique_in"), uo = g("unique_out"), pt = g("pass_through"), hold = g("median_hold_s"), tx = g("in_degree") + g("out_degree");
  const chains = g("two_hop_chains"), cycles = g("three_cycles_24h"), burst = g("burst_ratio");
  const fan0 = clamp01(Math.min(ui / c.minUniqueIn, uo / c.minUniqueOut)), fan = ab.structure ? 1 : fan0;
  const ptS0 = pt < 0 ? 0 : pt >= c.ptLo && pt <= c.ptHi ? 1 : clamp01(1 - (pt < c.ptLo ? c.ptLo - pt : pt - c.ptHi) / 0.25);
  const holdS0 = hold < 0 ? 0 : hold <= c.maxHoldS ? 1 : clamp01(1 - (hold - c.maxHoldS) / (3 * c.maxHoldS));
  const ptS = ab.holdAndPt ? 1 : ptS0, holdS = ab.holdAndPt ? 1 : holdS0;
  const motif = ab.structure ? 0 : clamp01((chains + 2 * cycles) / 2), vel = clamp01(burst / 8);
  const A = Math.cbrt(fan * ptS * holdS), B = Math.cbrt(ptS * holdS * motif);
  const hardA = !ab.holdAndPt && !ab.structure && ui >= c.minUniqueIn && uo >= c.minUniqueOut && pt >= c.ptLo && pt <= c.ptHi && hold >= 0 && hold <= c.maxHoldS;
  let score = tx < c.minTx ? 0 : 0.88 * Math.max(A, B) + 0.12 * vel * Math.max(A, B);
  if (hardA) score = Math.max(score, 0.85); score = clamp01(score);
  const rule = score === 0 ? "none" : hardA || A >= B ? "fan_pass_through" : "relay_motif";
  return { id: ft.ids[i], i, score, band: bandOf(score), rule, hard: hardA, components: [
    { key: "fan", label: "Fan-in / fan-out breadth", value: fan, detail: `${ui} unique in · ${uo} unique out (need ${c.minUniqueIn}/${c.minUniqueOut})` },
    { key: "pt", label: "Pass-through in band", value: ptS, detail: `ratio ${pt < 0 ? "n/a" : pt.toFixed(2)} (band ${c.ptLo}–${c.ptHi})` },
    { key: "hold", label: "Short holding time", value: holdS, detail: `median ${hold < 0 ? "n/a" : Math.round(hold) + "s"} (limit ${c.maxHoldS}s)` },
    { key: "motif", label: "Relay / cycle motif", value: motif, detail: `${chains} rapid 2-hop · ${cycles} 3-cycles` },
    { key: "vel", label: "Burst velocity", value: vel, detail: `burst ratio ${burst.toFixed(1)}×` }] };
}
export function scoreAll(ft: FeatureTable, c: RuleConfig): Scored[] { const r: Scored[] = []; for (let i = 0; i < ft.ids.length; i++) r.push(scoreRow(ft, i, c)); return r; }

/** Top risk-direction deviations vs the population (z-scores), for the "feature drivers" panel. */
export function drivers(ft: FeatureTable, i: number, k = 6) {
  const nf = FEATURE_NAMES.length, n = ft.ids.length, risky = new Set(["burst_ratio", "pass_through", "two_hop_chains", "three_cycles_24h", "fan_symmetry", "nbr_max_pass_through", "betweenness_approx", "out_cnt_1h", "out_cnt_6h"]);
  const out: { name: string; value: number; z: number }[] = [];
  for (let f = 0; f < nf; f++) { let m = 0, s = 0; for (let r = 0; r < n; r++) m += ft.data[r * nf + f]; m /= n; for (let r = 0; r < n; r++) s += (ft.data[r * nf + f] - m) ** 2; const sd = Math.sqrt(s / n) || 1; const v = ft.data[i * nf + f]; out.push({ name: FEATURE_NAMES[f], value: v, z: (v - m) / sd }); }
  return out.filter((d) => (risky.has(d.name) ? d.z > 0 : false) || d.name === "median_hold_s").map((d) => d.name === "median_hold_s" ? { ...d, z: d.value < 0 ? 0 : -d.z } : d).sort((a, b) => b.z - a.z).slice(0, k);
}

export interface EvalMetrics { positives: number; precisionAt50: number; recallAt50: number; ap: number; flagged: number; flaggedMule: number; flaggedBenignHub: number }
const isMule = (l: string | null) => !!l && !l.startsWith("benign"), isBenign = (l: string | null) => !!l && l.startsWith("benign");
export function evaluate(ft: FeatureTable, scored: Scored[], threshold: number): EvalMetrics {
  const ranked = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score), pos = ft.labels.filter(isMule).length;
  let tp = 0, ap = 0; ranked.forEach((s, r) => { if (isMule(ft.labels[s.i])) { tp++; ap += tp / (r + 1); } });
  const top = ranked.slice(0, 50), tp50 = top.filter((s) => isMule(ft.labels[s.i])).length, fl = ranked.filter((s) => s.score >= threshold);
  return { positives: pos, precisionAt50: top.length ? tp50 / top.length : 0, recallAt50: pos ? tp50 / pos : 0, ap: pos ? ap / pos : 0, flagged: fl.length, flaggedMule: fl.filter((s) => isMule(ft.labels[s.i])).length, flaggedBenignHub: fl.filter((s) => isBenign(ft.labels[s.i])).length };
}
