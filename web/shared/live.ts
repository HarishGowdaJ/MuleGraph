/**
 * MULEHUNTER LIVE — incremental, offline money-mule detection on a transaction stream.
 *
 * Pure TypeScript (no DOM, no network) so it runs in the browser, in a Worker, or under Node.
 * The engine only ever sees `LiveTx`; the dataset's `scenario_label` is split off by the parser and used solely by `evaluate()`
 * *after* the fact, so the detector cannot read the answer.
 *
 * Detection is evidence-based and progressive: every pattern accumulates a score as transfers arrive.
 * A single transfer never raises an alert; a cluster is "watching" (>= WATCH), "suspicious" (>= SUSPECT) or "alert" (>= ALERT).
 * Patterns: funnel (fan-in -> rapid pass-through -> fan-out), layering chain, split-and-reconverge (smurfing), and cyclic wash.
 * Scores are anomaly indicators for human review, not findings about anyone.
 */

export interface LiveTx { id: string; src: string; dst: string; amount: number; currency: string; t: number; channel: string }
export interface LabelledTx { tx: LiveTx; label: string }
export type Pattern = "funnel" | "chain" | "smurf" | "cycle";
export type Status = "watching" | "suspicious" | "alert";
export interface Cluster {
  id: string; pattern: Pattern; status: Status; score: number; accounts: string[]; txs: string[]; reasons: string[];
  hub: string; firstT: number; lastT: number; firstSeq: number; alertT?: number; alertSeq?: number;
}
export interface IngestResult { changed: Cluster[]; raised: Cluster[]; ms: number }

export const WATCH = 0.15, SUSPECT = 0.5, ALERT = 0.7;
const MIN = 60_000, HOUR = 60 * MIN;
const FUNNEL_W = 3 * HOUR, CHAIN_GAP = 30 * MIN, SPLIT_W = HOUR, RECON_W = 2 * HOUR, CYCLE_W = 3 * HOUR;
/**
 * Time scales. Every detector runs at its original windows (×1) and again with all windows and speed thresholds stretched ×8 (~a day)
 * and ×24 (~three days), so slowed-down variants are still caught. Slower evidence counts for less (FACTOR), so it needs a stronger
 * structure to reach an alert.
 */
export const SCALES = [1, 8, 24] as const;
const FACTOR: Record<number, number> = { 1: 1, 8: 0.92, 24: 0.85 };
const PRUNE_AFTER = 6 * HOUR, KEEP = 4 * 24 * HOUR;   // stale 'watching' clusters go after 6 h; edges are kept long enough for the ×24 windows
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const mins = (ms: number) => (ms < MIN ? "<1 min" : ms < 90 * MIN ? `${Math.round(ms / MIN)} min` : `${(ms / HOUR).toFixed(1)} h`);
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

interface E { id: string; src: string; dst: string; amt: number; t: number }

/** Parses CSV rows (any account/transaction id format). Returns rows sorted by time. Unknown/extra columns are ignored. */
export function parseLiveCsv(text: string, maxRows = 60_000): { rows: LabelledTx[]; errors: string[]; skipped: number } {
  const errors: string[] = []; let skipped = 0;
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return { rows: [], errors: ["The file is empty."], skipped: 0 };
  const split = (l: string) => { const o: string[] = []; let cur = "", q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === "," && !q) { o.push(cur); cur = ""; } else cur += ch; } o.push(cur); return o.map((x) => x.trim()); };
  const head = split(lines[0]).map((h) => h.toLowerCase()), ix = (n: string) => head.indexOf(n);
  const need = ["transaction_id", "source_account", "destination_account", "amount", "timestamp"], miss = need.filter((n) => ix(n) < 0);
  if (miss.length) return { rows: [], errors: [`Missing required column(s): ${miss.join(", ")}.`], skipped: 0 };
  const [iId, iS, iD, iA, iT, iC, iH, iL] = [ix("transaction_id"), ix("source_account"), ix("destination_account"), ix("amount"), ix("timestamp"), ix("currency"), ix("channel"), ix("scenario_label")];
  const seen = new Set<string>(), rows: LabelledTx[] = [], ID = /^[A-Za-z0-9_.:-]{1,40}$/;
  for (let i = 1; i < lines.length && rows.length < maxRows; i++) {
    const c = split(lines[i]), amount = Number(c[iA]), t = Date.parse(c[iT]);
    const bad = !ID.test(c[iId] ?? "") || !ID.test(c[iS] ?? "") || !ID.test(c[iD] ?? "") || c[iS] === c[iD] || !(amount > 0) || !isFinite(amount) || isNaN(t) || seen.has(c[iId]);
    if (bad) { skipped++; if (errors.length < 5) errors.push(`Row ${i + 1} skipped (invalid or duplicate).`); continue; }
    seen.add(c[iId]);
    rows.push({ tx: { id: c[iId], src: c[iS], dst: c[iD], amount, currency: iC >= 0 ? c[iC] || "INR" : "INR", t, channel: iH >= 0 ? c[iH] || "unknown" : "unknown" }, label: iL >= 0 ? c[iL] || "unlabelled" : "unlabelled" });
  }
  if (lines.length - 1 > maxRows) errors.push(`Only the first ${maxRows.toLocaleString()} rows were loaded.`);
  rows.sort((a, b) => a.tx.t - b.tx.t);
  return { rows, errors, skipped };
}

export class LiveEngine {
  private inE = new Map<string, E[]>(); private outE = new Map<string, E[]>();
  private links = SCALES.map(() => new Map<string, { len: number; prev: string | null }>()); private byId = new Map<string, E>();
  private clusters = new Map<string, Cluster>(); private deg = new Map<string, number>();
  private payers = new Map<string, Set<string>>(); private outN = new Map<string, number>();   // for recognising merchant-like accounts
  seq = 0; lastT = 0;

  reset(): void { this.inE.clear(); this.outE.clear(); this.links.forEach((l) => l.clear()); this.byId.clear(); this.clusters.clear(); this.deg.clear(); this.payers.clear(); this.outN.clear(); this.seq = 0; this.lastT = 0; }
  snapshot(): Cluster[] { return [...this.clusters.values()].sort((a, b) => b.score - a.score || b.lastT - a.lastT); }

  private recent(m: Map<string, E[]>, a: string, tmin: number): E[] {
    const l = m.get(a); if (!l) return []; const o: E[] = [];
    for (let i = l.length - 1; i >= 0 && l[i].t >= tmin; i--) o.push(l[i]);
    return o.reverse();
  }

  ingest(tx: LiveTx): IngestResult {
    const t0 = performance.now(); this.seq++; this.lastT = Math.max(this.lastT, tx.t);
    const e: E = { id: tx.id, src: tx.src, dst: tx.dst, amt: tx.amount, t: tx.t };
    (this.inE.get(e.dst) ?? this.inE.set(e.dst, []).get(e.dst)!).push(e);
    (this.outE.get(e.src) ?? this.outE.set(e.src, []).get(e.src)!).push(e);
    { const p = this.payers.get(e.dst) ?? this.payers.set(e.dst, new Set()).get(e.dst)!; if (p.size < 64) p.add(e.src); } this.outN.set(e.src, (this.outN.get(e.src) ?? 0) + 1);
    this.byId.set(e.id, e); this.deg.set(e.src, (this.deg.get(e.src) ?? 0) + 1); this.deg.set(e.dst, (this.deg.get(e.dst) ?? 0) + 1);
    const touched: Cluster[] = [], raised: Cluster[] = [];
    const up = (c: Cluster | null) => { if (!c) return; touched.push(c); if (c.status === "alert" && c.alertSeq === this.seq) raised.push(c); };

    SCALES.forEach((k, i) => {
      up(this.evalChain(e, k, i)); up(this.evalFunnel(e.dst, e.t, k)); up(this.evalFunnel(e.src, e.t, k));
      for (const s of this.smurfSources(e, k)) up(this.evalSmurf(s, e.t, k));
      up(this.evalCycle(e, k));
    });
    if (this.seq % 200 === 0) this.prune(e.t);
    return { changed: [...new Map(touched.map((c) => [c.id, c])).values()], raised, ms: performance.now() - t0 };
  }

  /**
   * Ghost network: accounts outside a flagged cluster that transact with several of its members around the same time.
   * Busy hubs (payroll, merchants) touch many accounts by nature, so each candidate's link count is discounted by its overall activity.
   * Candidates are leads for an analyst, not detections.
   */
  ghosts(c: Cluster, limit = 6, padMs = 6 * HOUR): GhostCandidate[] {
    const members = new Set(c.accounts), lo = c.firstT - padMs, hi = c.lastT + padMs, links = new Map<string, { m: Set<string>; amt: number; n: number; dir: Set<"sends" | "receives"> }>();
    for (const a of members) {
      for (const [list, dir] of [[this.inE.get(a) ?? [], "sends"], [this.outE.get(a) ?? [], "receives"]] as const)
        for (const x of list) {
          if (x.t < lo || x.t > hi) continue;
          const o = dir === "sends" ? x.src : x.dst; if (members.has(o)) continue;
          const g = links.get(o) ?? links.set(o, { m: new Set(), amt: 0, n: 0, dir: new Set() }).get(o)!; g.m.add(a); g.amt += x.amt; g.n++; g.dir.add(dir);
        }
    }
    const out: GhostCandidate[] = [];
    for (const [acct, g] of links) {
      if (g.m.size < 2) continue;                                       // one shared counterparty is everyday life
      const activity = this.deg.get(acct) ?? g.n, focus = g.n / activity;  // share of this account's activity that touches the cluster
      const score = clamp((g.m.size - 1) / 3) * 0.6 + focus * 0.4;
      out.push({ account: acct, score, members: [...g.m], transfers: g.n, amount: g.amt, activity, reason: `${g.dir.has("sends") && g.dir.has("receives") ? "sends to and receives from" : g.dir.has("sends") ? "sends to" : "receives from"} ${g.m.size} cluster accounts (${g.n} of its ${activity} transfers, ${inr(g.amt)})` });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  /** Inserts/updates a cluster. Scores only ever rise (evidence is latched) so an alert does not silently disappear when the window slides. */
  private upsert(id: string, pattern: Pattern, hub: string, score: number, accounts: string[], txs: string[], reasons: string[], t: number, k = 1): Cluster | null {
    const prev = this.clusters.get(id); score *= FACTOR[k];
    if (k > 1 && score >= WATCH) reasons = [...reasons, `slow variant: matched with time windows stretched ${k}×`];
    if (k > 1 && score < SUSPECT * 0.8) return null;   // slow windows only open or refresh a cluster on substantial evidence
    if (score < WATCH && !prev) return null;
    const sc = Math.max(prev?.score ?? 0, score), status: Status = sc >= ALERT ? "alert" : sc >= SUSPECT ? "suspicious" : "watching";
    const c: Cluster = prev ?? { id, pattern, status, score: sc, accounts: [], txs: [], reasons: [], hub, firstT: t, lastT: t, firstSeq: this.seq };
    c.score = sc; c.status = status; c.lastT = t; c.reasons = score >= (prev?.score ?? 0) - 0.05 ? reasons : c.reasons;
    c.accounts = [...new Set([...c.accounts, ...accounts])]; c.txs = [...new Set([...c.txs, ...txs])];
    if (status === "alert" && c.alertSeq === undefined) { c.alertSeq = this.seq; c.alertT = t; }
    this.clusters.set(id, c); return c;
  }

  private prune(now: number): void {
    for (const [k, c] of this.clusters) if (c.status === "watching" && now - c.lastT > PRUNE_AFTER) this.clusters.delete(k);
    for (const m of [this.inE, this.outE]) for (const [a, l] of m) { const cut = now - KEEP; if (l.length && l[0].t < cut) { let i = 0; while (i < l.length && l[i].t < cut) i++; m.set(a, l.slice(i)); } }
  }

  // ---- funnel: several senders -> one account that rapidly forwards (most of) the money to several recipients -------------------
  /** Many distinct payers and hardly any payments out: a shop, biller or other collection account. */
  private merchantLike(a: string): boolean { const p = this.payers.get(a)?.size ?? 0; return p >= 10 && (this.outN.get(a) ?? 0) <= p * 0.1; }

  private evalFunnel(a: string, now: number, k = 1): Cluster | null {
    const ins = this.recent(this.inE, a, now - FUNNEL_W * k), uIn = new Set(ins.map((x) => x.src));
    if (uIn.size < 3) return null;
    // In the slow (multi-day) variants, payments to merchant-like accounts (many distinct payers, almost no payments out) are
    // ordinary spending, not forwarding: someone repaid by friends who then shops is not a funnel. Fast variants still count them.
    const allOuts = this.recent(this.outE, a, ins[0].t), outs = k > 1 ? allOuts.filter((x) => !this.merchantLike(x.dst)) : allOuts, spent = allOuts.length - outs.length, uOut = new Set(outs.map((x) => x.dst));
    const inSum = ins.reduce((s, x) => s + x.amt, 0), outSum = outs.reduce((s, x) => s + x.amt, 0);
    const fanIn = clamp((uIn.size - 2) / 4);
    let score = 0.3 * fanIn; const reasons = [`${uIn.size} distinct senders paid ${a} within ${mins(ins[ins.length - 1].t - ins[0].t)} (${inr(inSum)})`];
    if (outs.length) {
      const pt = outSum / inSum, ptS = pt <= 1.1 ? clamp((pt - 0.5) / 0.4) : clamp(1 - (pt - 1.1) / 0.3),   // paying out far more than came in = own balance, not pass-through
      hold = median(outs.map((x) => x.t)) - median(ins.map((x) => x.t));
      const speed = hold <= 60 * MIN * k ? 1 : hold >= 240 * MIN * k ? 0 : 1 - (hold - 60 * MIN * k) / (180 * MIN * k), fanOut = clamp((uOut.size - 1) / 3), gate = Math.min(1, ptS * 2);
      score = 0.2 * fanIn + 0.3 * ptS + 0.25 * speed * gate + 0.25 * fanOut * gate;
      reasons.push(`${Math.round(Math.min(pt, 1.2) * 100)}% of received funds forwarded (${inr(outSum)}) with a median holding time of ${mins(Math.max(0, hold))}`, `fan-out to ${uOut.size} account${uOut.size > 1 ? "s" : ""}`);
    }
    if (spent) reasons.push(`${spent} payment${spent > 1 ? "s" : ""} to merchant-like accounts not counted as forwarding (slow variant)`);
    const sDeg = median([...uIn].map((x) => this.deg.get(x) ?? 0));
    if (sDeg > 30) { score *= 0.6; reasons.push(`senders are busy accounts (median ${Math.round(sDeg)} transfers each), typical of business sweeps — weighted down`); }
    return this.upsert(`funnel:${a}`, "funnel", a, score, [a, ...uIn, ...uOut], [...ins, ...outs].map((x) => x.id), reasons, now, k);
  }

  // ---- layering chain: time-respecting hops that forward ~all of what they received, quickly ---------------------------------
  private evalChain(e: E, k = 1, si = 0): Cluster | null {
    let best: { len: number; prev: string } | null = null; const link = this.links[si];
    for (const p of this.recent(this.inE, e.src, e.t - CHAIN_GAP * k)) {
      if (p.id === e.id || e.amt < 0.7 * p.amt || e.amt > 1.15 * p.amt) continue;   // a hop may keep a cut or add a little of its own
      const l = link.get(p.id)?.len ?? 1; if (!best || l >= best.len) best = { len: l, prev: p.id };
    }
    link.set(e.id, best ? { len: best.len + 1, prev: best.prev } : { len: 1, prev: null });
    if (!best) return null;
    const hops: E[] = []; for (let id: string | null = e.id; id; id = link.get(id)?.prev ?? null) { const x = this.byId.get(id); if (!x) break; hops.unshift(x); }
    const len = hops.length; if (len < 2) return null;
    const gaps = hops.slice(1).map((h, i) => h.t - hops[i].t), meanGap = gaps.reduce((s, g) => s + g, 0) / gaps.length;
    const ratios = hops.slice(1).map((h, i) => h.amt / hops[i].amt), dev = Math.max(...ratios.map((x) => Math.abs(1 - x))), cons = Math.min(1, hops[len - 1].amt / hops[0].amt), speed = meanGap <= 15 * MIN * k ? 1 : meanGap >= 30 * MIN * k ? 0.5 : 1 - ((meanGap - 15 * MIN * k) / (15 * MIN * k)) * 0.5;
    const score = clamp((len - 1) / 2.5) * (0.6 + 0.4 * clamp((cons - 0.7) / 0.3)) * speed * (dev <= 0.05 ? 1 : 1 - 0.4 * clamp((dev - 0.05) / 0.25));   // noisy hops count for less
    const accts = [hops[0].src, ...hops.map((h) => h.dst)];
    if (new Set(accts).size < accts.length) return null;   // a chain that returns to an earlier account is a cycle; the cycle detector owns that
    return this.upsert(`chain:${hops[0].id}`, "chain", accts[0], score, accts, hops.map((h) => h.id),
      [`${len}-hop time-respecting chain ${accts.join(" → ")}`, `each hop forwards ${Math.round(cons ** (1 / (len - 1)) * 100)}% of what it received, on average ${mins(meanGap)} apart`], e.t, k);
  }

  // ---- smurfing: one source splits into near-equal pieces over several accounts that then reconverge on one account ------------
  private smurfSources(e: E, k = 1): string[] {
    const s = new Set<string>([e.src]);
    for (const p of this.recent(this.inE, e.dst, e.t - RECON_W * k)) for (const q of this.recent(this.inE, p.src, e.t - RECON_W * k)) if (q.t < p.t) s.add(q.src);
    return [...s];
  }
  private evalSmurf(s: string, now: number, sk = 1): Cluster | null {
    const all = this.recent(this.outE, s, now - RECON_W * sk), outs = all.filter((o) => o.t - all[0].t <= SPLIT_W * sk), dests = [...new Set(outs.map((x) => x.dst))];   // one split burst
    if (dests.length < 3) return null;
    const first = new Map<string, E>(); for (const o of outs) if (!first.has(o.dst)) first.set(o.dst, o);
    const amts = [...first.values()].map((x) => x.amt), mean = amts.reduce((a, b) => a + b, 0) / amts.length, cv = Math.sqrt(amts.reduce((a, b) => a + (b - mean) ** 2, 0) / amts.length) / mean;
    if (cv > 0.2) return null;
    const splitS = clamp((dests.length - 2) / 2) * clamp(1 - cv / 0.2 * 0.5);
    const back = new Map<string, E[]>();   // reconverge target -> forwards of the pieces
    for (const d of dests) for (const f of this.recent(this.outE, d, first.get(d)!.t)) if (f.dst !== s) (back.get(f.dst) ?? back.set(f.dst, []).get(f.dst)!).push(f);
    let bestD = "", bestL: E[] = [];
    for (const [d, l] of back) { const k = new Set(l.map((x) => x.src)).size; if (k > new Set(bestL.map((x) => x.src)).size) { bestD = d; bestL = l; } }
    const k = new Set(bestL.map((x) => x.src)).size, fwd = new Set(bestL.map((x) => x.src));
    const splitSum = [...first].filter(([d]) => fwd.has(d)).reduce((a, [, x]) => a + x.amt, 0) || 1, backSum = bestL.reduce((a, x) => a + x.amt, 0);   // compare with the pieces that actually forwarded
    const recon = clamp((k - 1) / 3) * (backSum / splitSum >= 0.8 ? 1 : 0.7), score = 0.35 * splitS + 0.65 * recon;
    const reasons = [`${s} split funds into ${dests.length} near-equal transfers (spread ${Math.round(cv * 100)}%)`];
    if (k >= 2) reasons.push(`${k} of those recipients forwarded to ${bestD} (${Math.round(Math.min(backSum / splitSum, 1.2) * 100)}% of the split amount)`);
    return this.upsert(`smurf:${s}`, "smurf", s, score, [s, ...dests, ...(k >= 2 ? [bestD] : [])], [...outs, ...bestL].map((x) => x.id), reasons, now, sk);
  }

  // ---- cyclic wash: the new transfer closes a short time-ordered loop of near-equal amounts --------------------------------------
  private evalCycle(e: E, k = 1): Cluster | null {
    const path: E[] = []; let found: E[] | null = null;
    const dfs = (at: string, tAfter: number, depth: number) => {
      if (found || depth > 3) return;
      for (const o of this.recent(this.outE, at, e.t - CYCLE_W * k)) {
        if (o.t <= tAfter || o.t >= e.t || o.id === e.id || path.some((p) => p.dst === o.dst)) continue;
        path.push(o);
        if (o.dst === e.src && path.length >= 2) { found = [...path]; path.pop(); return; }
        dfs(o.dst, o.t, depth + 1); path.pop(); if (found) return;
      }
    };
    dfs(e.dst, e.t - CYCLE_W * k - 1, 1);
    if (!found) return null;
    const cyc: E[] = [...(found as E[]), e], amts = cyc.map((x) => x.amt), cons = Math.min(...amts) / Math.max(...amts);
    if (cons < 0.7) return null;
    const span = e.t - cyc[0].t, accts = [...new Set(cyc.flatMap((x) => [x.src, x.dst]))].sort();
    const score = 0.5 + 0.4 * clamp((cons - 0.7) / 0.3) + (span <= HOUR * k ? 0.1 : 0);
    const c = this.upsert(`cycle:${accts.join("|")}`, "cycle", accts[0], score, accts, cyc.map((x) => x.id),
      [`${accts.length}-account cycle ${[...cyc.map((x) => x.src), cyc[0].src].join(" → ")} closed within ${mins(span)}`, `amounts conserved around the loop (${Math.round(cons * 100)}%)`], e.t, k);
    if (c) c.firstT = Math.min(c.firstT, cyc[0].t);   // the evidence started with the first transfer of the loop, not the closing one
    return c;
  }
}

export interface GhostCandidate { account: string; score: number; members: string[]; transfers: number; amount: number; activity: number; reason: string }

// ---- counterfactual: which transfers does an alert actually depend on? -----------------------------------------------------------
export interface CfTx { id: string; src: string; dst: string; amount: number; without: number; critical: boolean }
export interface Counterfactual { base: number; perTx: CfTx[]; minimal: string[]; replays: number; ms: number }

/** Best score of a cluster of the same pattern that overlaps the target's accounts, after replaying `stream` (the evidence as it existed). */
function rescore(stream: LiveTx[], target: Cluster): number {
  const e = new LiveEngine(); for (const t of stream) e.ingest(t);
  const acc = new Set(target.accounts); let best = 0;
  for (const c of e.snapshot()) if (c.pattern === target.pattern && c.accounts.filter((a) => acc.has(a)).length >= 2) best = Math.max(best, c.score);
  return best;
}

/**
 * Leave-one-out replay over the cluster's transfers (everything else unchanged), then a greedy reduction to a minimal set of the
 * cluster's transfers that still raises the alert. Explains the alert; it does not recommend any action.
 */
export function counterfactual(stream: LiveTx[], target: Cluster): Counterfactual {
  const acc = new Set(target.accounts); stream = stream.filter((t) => acc.has(t.src) || acc.has(t.dst));   // detectors only read edges of the cluster's accounts
  const t0 = performance.now(), mine = new Set(target.txs), byId = new Map(stream.map((t) => [t.id, t])); let replays = 0;
  const run = (drop: Set<string>) => { replays++; return rescore(stream.filter((t) => !drop.has(t.id)), target); };
  const base = run(new Set());
  const perTx: CfTx[] = target.txs.filter((id) => byId.has(id)).map((id) => { const t = byId.get(id)!, w = run(new Set([id])); return { id, src: t.src, dst: t.dst, amount: t.amount, without: w, critical: base >= ALERT && w < ALERT }; });
  const drop = new Set<string>();
  for (const c of [...perTx].sort((a, b) => b.without - a.without)) { drop.add(c.id); if (run(drop) < ALERT) drop.delete(c.id); }   // least important first
  return { base, perTx, minimal: [...mine].filter((id) => byId.has(id) && !drop.has(id)), replays, ms: performance.now() - t0 };
}

// ------------------------------------------------------------------------------------------------------------------------------
export interface ScenarioEval { scenario: string; txs: number; detected: boolean; pattern?: Pattern; alertT?: number; firstT: number; txBeforeAlert?: number; lagMin?: number }
export interface Evaluation { scenarios: ScenarioEval[]; falseAlerts: Cluster[]; normalFlaggedTx: number }

/** Compares alerts with the ground-truth labels. Labels are used here only — never during detection. */
export function evaluate(clusters: Cluster[], labels: Map<string, string>, txTime: Map<string, number>): Evaluation {
  const by = new Map<string, string[]>(); for (const [id, l] of labels) if (l !== "normal" && l !== "unlabelled") (by.get(l) ?? by.set(l, []).get(l)!).push(id);
  const alerts = clusters.filter((c) => c.status === "alert"), scenarios: ScenarioEval[] = [];
  for (const [sc, ids] of by) {
    const set = new Set(ids); let best: Cluster | undefined, bestN = 0;
    for (const c of alerts) { const n = c.txs.filter((t) => set.has(t)).length; if (n > bestN) { best = c; bestN = n; } }
    const times = ids.map((i) => txTime.get(i) ?? 0).filter(Boolean), firstT = Math.min(...times), ok = !!best && bestN >= Math.max(2, Math.ceil(ids.length * 0.4));
    scenarios.push({ scenario: sc, txs: ids.length, detected: ok, pattern: ok ? best!.pattern : undefined, alertT: ok ? best!.alertT : undefined, firstT, lagMin: ok && best!.alertT ? (best!.alertT - firstT) / MIN : undefined,
      txBeforeAlert: ok ? ids.filter((i) => (txTime.get(i) ?? 0) <= best!.alertT!).length : undefined });
  }
  const falseAlerts = alerts.filter((c) => c.txs.filter((t) => { const l = labels.get(t); return l && l !== "normal" && l !== "unlabelled"; }).length === 0);
  return { scenarios, falseAlerts, normalFlaggedTx: new Set(falseAlerts.flatMap((c) => c.txs)).size };
}
