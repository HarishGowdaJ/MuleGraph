/**
 * MULEHUNTER case agent: one agent that investigates an alert by choosing tools, instead of eight separate features.
 *
 * State   : three hypotheses with a belief in [-1, 1]: shared control, victim-funded, legitimate explanation.
 * Actions : tools (follow the money, complaints, identity signals, behaviour vs own history, cash-out & recovery, disruption simulation, red-team,
 *           next-best evidence).
 * Policy  : pick the tool with the highest expected value for the least-settled hypotheses (an optional LLM may pick instead; it never sees
 *           account IDs or amounts, and its choice is validated). Stop when nothing useful is left, then rank the missing evidence.
 * Every fact comes from deterministic code over the data. Beliefs are transparent heuristics, not probabilities. Nothing here recommends
 * or takes an action against an account; disruption is a simulation for analyst decision support.
 */
import { ALERT, LiveEngine, counterfactual, type Cluster, type GhostCandidate, type LiveTx } from "./live";

export interface IdentitySignal { account: string; type: "device" | "ip" | "phone"; value: string; firstSeen: number }
export interface Complaint { id: string; victim: string; t: number; amount: number; category: string; beneficiary: string }
export type HypId = "control" | "victims" | "legit";
export type ToolId = "trace_flow" | "victim_link" | "identity_links" | "behaviour_shift" | "cash_out" | "disruption" | "red_team" | "next_best_evidence";
export interface CashOut { id: string; account: string; method: "atm" | "cash_agent" | "crypto_p2p" | "card_pos"; amount: number; t: number; city: string; terminal: string }
export interface Evidence { tool: ToolId; text: string; d: number }
export interface Hyp { id: HypId; title: string; question: string; belief: number; evidence: Evidence[] }
export type NodeKind = "victim" | "origin" | "member" | "end" | "beyond" | "signal" | "linked" | "cash";
export interface CaseNode { id: string; kind: NodeKind; label: string; sub?: string }
export interface CaseEdge { a: string; b: string; kind: "money" | "complaint" | "identity" | "link" | "cash"; amount?: number; tx?: string[] }
export interface Lead { account: string; traced: number; share: number; onward: boolean; inOtherAlert: string | null; priority: number }
export interface Bottleneck { account: string; interrupted: number; collateralTx: number; collateralAmount: number }
export interface Probe { name: string; detected: boolean; score: number }
/** Where traced funds sit now, from observed records only (an upper bound, not a balance). */
export interface RecoveryRow { account: string; received: number; movedOn: number; cashed: number; crypto: number; held: number; firstIn: number; outAfterMin: number | null; rank: number }
export interface GeoEvent { id: string; account: string; method: CashOut["method"]; amount: number; t: number; city: string; terminal: string; afterMin: number | null; flags: string[] }
export interface EvidenceRequest { request: string; accounts: string[]; resolves: HypId; value: number }
export interface StepResult {
  tool: ToolId; title: string; summary: string; facts: string[]; deltas: { h: HypId; d: number; why: string }[]; unavailable?: boolean;
  nodes?: CaseNode[]; edges?: CaseEdge[]; leads?: Lead[]; bottlenecks?: Bottleneck[]; probes?: Probe[]; requests?: EvidenceRequest[]; decisive?: string[];
  recovery?: RecoveryRow[]; geo?: GeoEvent[]; travel?: { account: string; from: string; to: string; km: number; min: number }[];
}
export interface CaseCtx { target: Cluster; clusters: Cluster[]; stream: LiveTx[]; identity: IdentitySignal[] | null; complaints: Complaint[] | null; ghosts?: GhostCandidate[]; cashouts?: CashOut[] | null; at?: number }

export const HYPS: { id: HypId; title: string; question: string }[] = [
  { id: "control", title: "Shared control", question: "Are several of these accounts operated by the same person or device?" },
  { id: "victims", title: "Victim-funded", question: "Did the money come from people who report being scammed?" },
  { id: "legit", title: "Legitimate explanation", question: "Could ordinary business or household activity explain this?" },
];
export const TOOLS: Record<ToolId, { title: string; does: string; base: number; informs: Partial<Record<HypId, number>>; always?: boolean }> = {
  trace_flow: { title: "Follow the money", does: "trace where the funds came from and where they ended up; rank leads by traced amount", base: 0.9, informs: { legit: 0.3, victims: 0.2 } },
  victim_link: { title: "Match scam complaints", does: "link complaint records (victims, reported beneficiaries) to the network", base: 0.05, informs: { victims: 0.9, legit: 0.2 } },
  identity_links: { title: "Check shared identity signals", does: "look for devices, phones and IPs shared between accounts, discounting office/NAT addresses", base: 0.05, informs: { control: 0.9, legit: 0.3 } },
  behaviour_shift: { title: "Compare with own history", does: "compare each account's activity with its own past behaviour", base: 0.05, informs: { legit: 0.7, victims: 0.3, control: 0.2 } },
  cash_out: { title: "Cash-out & recovery", does: "find where funds left the banking system (ATM, cash agent, crypto desk), where and how fast, and which accounts may still hold traced funds", base: 0.3, informs: { control: 0.5, legit: 0.4 }, always: true },
  disruption: { title: "Simulate disruption", does: "estimate how much observed flow each account carries and the legitimate activity it also has", base: 0.35, informs: {}, always: true },
  red_team: { title: "Red-team the detection", does: "replay harder variants of this pattern to see if detection still holds", base: 0.3, informs: {}, always: true },
  next_best_evidence: { title: "Rank missing evidence", does: "list the records that would best settle the open questions", base: 0, informs: {} },
};

const H = 3_600_000, clamp = (x: number, a = -1, b = 1) => Math.min(b, Math.max(a, x));
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const hrs = (ms: number) => (ms < 2 * H ? `${Math.round(ms / 60000)} min` : ms < 72 * H ? `${(ms / H).toFixed(0)} h` : `${(ms / 86_400_000).toFixed(0)} days`);

// ---- parsing of the side data ---------------------------------------------------------------------------------------------------
const rowsOf = (text: string) => text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split(",").map((x) => x.trim()));
export function parseIdentity(text: string): IdentitySignal[] {
  const [h, ...r] = rowsOf(text), i = (n: string) => h.indexOf(n);
  return r.filter((c) => ["device", "ip", "phone"].includes(c[i("signal_type")])).map((c) => ({ account: c[i("account_id")], type: c[i("signal_type")] as IdentitySignal["type"], value: c[i("signal_value")], firstSeen: Date.parse(c[i("first_seen")]) || 0 }));
}
export function parseComplaints(text: string): Complaint[] {
  const [h, ...r] = rowsOf(text), i = (n: string) => h.indexOf(n);
  return r.map((c) => ({ id: c[i("complaint_id")], victim: c[i("victim_account")], t: Date.parse(c[i("reported_at")]), amount: Number(c[i("amount")]), category: c[i("category")], beneficiary: c[i("reported_beneficiary")] })).filter((c) => c.id && !isNaN(c.t));
}

export function parseCashouts(text: string): CashOut[] {
  const [h, ...r] = rowsOf(text), i = (n: string) => h.indexOf(n), M = ["atm", "cash_agent", "crypto_p2p", "card_pos"];
  return r.filter((c) => M.includes(c[i("method")])).map((c) => ({ id: c[i("event_id")], account: c[i("account_id")], method: c[i("method")] as CashOut["method"], amount: Number(c[i("amount")]), t: Date.parse(c[i("timestamp")]), city: c[i("city")], terminal: c[i("terminal_id")] })).filter((c) => c.id && !isNaN(c.t) && c.amount > 0);
}
/** Approximate city centres (lat, lon) for the synthetic cash-out data. */
export const CITY: Record<string, [number, number]> = {
  Mumbai: [19.08, 72.88], Pune: [18.52, 73.86], Delhi: [28.61, 77.21], Bengaluru: [12.97, 77.59], Kolkata: [22.57, 88.36],
  Hyderabad: [17.39, 78.49], Chennai: [13.08, 80.27], Jaipur: [26.91, 75.79], Lucknow: [26.85, 80.95], Ahmedabad: [23.02, 72.57],
};
export function km(a: string, b: string): number | null {
  const p = CITY[a], q = CITY[b]; if (!p || !q) return null;
  const r = Math.PI / 180, dLat = (q[0] - p[0]) * r, dLon = (q[1] - p[1]) * r, x = Math.sin(dLat / 2) ** 2 + Math.cos(p[0] * r) * Math.cos(q[0] * r) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(x));
}

// ---- shared helpers -------------------------------------------------------------------------------------------------------------
interface Ix { inn: Map<string, LiveTx[]>; out: Map<string, LiveTx[]>; byId: Map<string, LiveTx> }
const ixCache = new WeakMap<LiveTx[], Ix>();
function ix(stream: LiveTx[]): Ix {
  let x = ixCache.get(stream); if (x) return x;
  x = { inn: new Map(), out: new Map(), byId: new Map() };
  for (const t of stream) { (x.inn.get(t.dst) ?? x.inn.set(t.dst, []).get(t.dst)!).push(t); (x.out.get(t.src) ?? x.out.set(t.src, []).get(t.src)!).push(t); x.byId.set(t.id, t); }
  ixCache.set(stream, x); return x;
}
/** The case is investigated as of the latest observed transfer: side records dated later (complaints filed, cash withdrawn, devices first
 *  seen after that moment) are invisible, exactly as they would be to an analyst at that time. Re-running later picks them up. */
const asOfCache = new WeakMap<CaseCtx, CaseCtx>();
export function asOf(ctx: CaseCtx): CaseCtx {
  let x = asOfCache.get(ctx); if (x) return x;
  const now = caseTime(ctx);
  x = { ...ctx, identity: ctx.identity?.filter((s) => s.firstSeen <= now) ?? null, complaints: ctx.complaints?.filter((c) => c.t <= now) ?? null, cashouts: ctx.cashouts?.filter((e) => e.t <= now) ?? null };
  asOfCache.set(ctx, x); return x;
}
/** Review time: explicit `at`, else the latest observed transfer. */
export const caseTime = (ctx: CaseCtx) => ctx.at ?? ctx.stream.reduce((m, t) => Math.max(m, t.t), 0);

/** Roles inside the flagged cluster, from its own transfers: origins only send, ends only receive, members do both. */
export function roles(ctx: CaseCtx) {
  const I = ix(ctx.stream), txs = ctx.target.txs.map((id) => I.byId.get(id)).filter((t): t is LiveTx => !!t).sort((a, b) => a.t - b.t);
  const snd = new Set(txs.map((t) => t.src)), rcv = new Set(txs.map((t) => t.dst));
  let origins = [...snd].filter((a) => !rcv.has(a)), ends = [...rcv].filter((a) => !snd.has(a)), members = [...snd].filter((a) => rcv.has(a));
  if (!origins.length && txs.length) { origins = [txs[0].src]; members = members.filter((a) => a !== txs[0].src); }   // a pure cycle: start where it started
  return { txs, origins, ends, members, all: new Set([...snd, ...rcv]) };
}
const otherAlert = (ctx: CaseCtx, a: string) => ctx.clusters.find((c) => c.id !== ctx.target.id && c.status === "alert" && c.accounts.includes(a)) ?? null;

/** Share of the cluster's observed flow that would not have moved if `removed` accounts had been unavailable (amount-weighted propagation in time order). */
export function disruptFlow(ctx: CaseCtx, removed: ReadonlySet<string>): { interrupted: number; blockedTx: Set<string> } {
  const { txs } = roles(ctx), inAmt = new Map<string, number>(), bad = new Map<string, number>(), blocked = new Set<string>();
  let total = 0, hit = 0;
  for (const t of txs) {
    const f = removed.has(t.src) || removed.has(t.dst) ? 1 : (inAmt.get(t.src) ? (bad.get(t.src) ?? 0) / inAmt.get(t.src)! : 0);
    total += t.amount; hit += t.amount * f; if (f > 0.5) blocked.add(t.id);
    inAmt.set(t.dst, (inAmt.get(t.dst) ?? 0) + t.amount); bad.set(t.dst, (bad.get(t.dst) ?? 0) + t.amount * f);
  }
  return { interrupted: total ? hit / total : 0, blockedTx: blocked };
}

// ---- tools ----------------------------------------------------------------------------------------------------------------------
function traceFlow(ctx: CaseCtx): StepResult {
  const I = ix(ctx.stream), R = roles(ctx), c = ctx.target, nodes: CaseNode[] = [], edges: CaseEdge[] = [];
  const entry = R.txs.filter((t) => R.origins.includes(t.src)).reduce((s, t) => s + t.amount, 0) || 1;
  R.origins.forEach((a) => nodes.push({ id: a, kind: "origin", label: a })); R.members.forEach((a) => nodes.push({ id: a, kind: "member", label: a })); R.ends.forEach((a) => nodes.push({ id: a, kind: "end", label: a }));
  const agg = new Map<string, CaseEdge>();
  for (const t of R.txs) { const k = t.src + ">" + t.dst, e = agg.get(k) ?? agg.set(k, { a: t.src, b: t.dst, kind: "money", amount: 0, tx: [] }).get(k)!; e.amount! += t.amount; e.tx!.push(t.id); }
  // one hop beyond the cluster, after the cluster started and within a day of its last transfer
  const leads: Lead[] = [], beyond = new Map<string, number>();
  for (const a of [...R.ends, ...R.members]) for (const t of I.out.get(a) ?? []) {
    if (R.all.has(t.dst) || t.t < c.firstT || t.t > c.lastT + 24 * H) continue;
    beyond.set(t.dst, (beyond.get(t.dst) ?? 0) + t.amount);
    const k = a + ">" + t.dst, e = agg.get(k) ?? agg.set(k, { a, b: t.dst, kind: "money", amount: 0, tx: [] }).get(k)!; e.amount! += t.amount; e.tx!.push(t.id);
  }
  beyond.forEach((_, b) => nodes.push({ id: b, kind: "beyond", label: b }));
  edges.push(...agg.values());
  const inflow = (a: string) => R.txs.filter((t) => t.dst === a).reduce((s, t) => s + t.amount, 0);
  for (const a of [...R.ends, ...beyond.keys()]) {
    const traced = R.ends.includes(a) ? inflow(a) : beyond.get(a)!, onward = (I.out.get(a) ?? []).some((t) => t.t > c.firstT), oa = otherAlert(ctx, a);
    leads.push({ account: a, traced, share: traced / entry, onward, inOtherAlert: oa ? oa.id : null, priority: (traced / entry) * (onward ? 0.6 : 1) * (oa ? 1.2 : 1) });
  }
  leads.sort((x, y) => y.priority - x.priority);
  const gh = (ctx.ghosts ?? []).filter((g) => !R.all.has(g.account) && !beyond.has(g.account));
  for (const g of gh) { nodes.push({ id: g.account, kind: "linked", label: g.account, sub: "transacts with members" }); g.members.forEach((m) => edges.push({ a: g.account, b: m, kind: "link" })); }
  const deg = (a: string) => (I.inn.get(a)?.length ?? 0) + (I.out.get(a)?.length ?? 0), endDeg = leads.length ? Math.max(...leads.map((l) => deg(l.account))) : 0;
  const deltas: StepResult["deltas"] = endDeg > 30 ? [{ h: "legit", d: 0.3, why: "the money ends in busy, long-established accounts, which can be merchants or payroll" }]
    : [{ h: "legit", d: -0.2, why: `the money ends in low-activity accounts (at most ${endDeg} transfer${endDeg === 1 ? "" : "s"} each)` }];
  const facts = [`${R.origins.length} origin account${R.origins.length > 1 ? "s" : ""} put ${inr(entry)} into the network; ${R.members.length} account${R.members.length === 1 ? "" : "s"} passed it on; ${R.ends.length} end point${R.ends.length === 1 ? "" : "s"} received it.`,
    beyond.size ? `${beyond.size} account${beyond.size > 1 ? "s" : ""} outside the cluster received ${inr([...beyond.values()].reduce((a, b) => a + b, 0))} from it within a day.` : "No onward transfers beyond the cluster are visible in the data.",
    ...gh.slice(0, 2).map((g) => `${g.account} (not flagged) ${g.reason}.`),
    ...leads.slice(0, 3).map((l) => `${l.account}: ${inr(l.traced)} traced (${Math.round(l.share * 100)} % of the entry amount)${l.onward ? ", moved on" : ", no onward transfer seen"}${l.inOtherAlert ? ", also in another alert" : ""}.`)];
  return { tool: "trace_flow", title: TOOLS.trace_flow.title, summary: `${inr(entry)} traced from ${R.origins.length} origin(s) to ${leads.length} end point(s). Traced amounts are not recoverable balances.`, facts, deltas, nodes, edges, leads };
}

function victimLink(ctx: CaseCtx): StepResult {
  if (!ctx.complaints) return { tool: "victim_link", title: TOOLS.victim_link.title, summary: "No complaint records are loaded.", facts: [], deltas: [], unavailable: true };
  const R = roles(ctx), payers = new Set(R.txs.filter((t) => R.origins.includes(t.src)).map((t) => t.src));
  const hits = ctx.complaints.filter((c) => payers.has(c.victim) || R.all.has(c.beneficiary));
  const nodes: CaseNode[] = hits.map((c) => ({ id: c.id, kind: "victim", label: c.id, sub: c.category.replace("_", " ") }));
  const edges: CaseEdge[] = hits.map((c) => ({ a: c.id, b: R.all.has(c.victim) ? c.victim : c.beneficiary, kind: "complaint", amount: c.amount }));
  const cats = [...new Set(hits.map((h) => h.category))], other = ctx.clusters.filter((k) => k.id !== ctx.target.id && k.status === "alert" && ctx.complaints!.some((c) => cats.includes(c.category) && k.accounts.includes(c.beneficiary)));
  const n = hits.length, cover = hits.reduce((s, h) => s + h.amount, 0), entry = R.txs.filter((t) => R.origins.includes(t.src)).reduce((s, t) => s + t.amount, 0) || 1;
  const deltas: StepResult["deltas"] = n ? [{ h: "victims", d: Math.min(0.85, 0.2 * n + 0.5 * Math.min(1, cover / entry)), why: `${n} complaint${n > 1 ? "s" : ""} (${cats.join(", ").replaceAll("_", " ")}) name this network or were filed by its payers` }, { h: "legit", d: -0.2 * Math.min(2, n), why: "people paying in report being scammed" }]
    : [{ h: "victims", d: -0.2, why: "no complaint names these accounts yet (complaints often arrive late)" }];
  return { tool: "victim_link", title: TOOLS.victim_link.title, summary: n ? `${n} complaint${n > 1 ? "s cover" : " covers"} ${inr(cover)} of the ${inr(entry)} entering this network.` : `None of the ${ctx.complaints.length} complaints mention these accounts.`,
    facts: [...hits.map((h) => `${h.id}: ${h.victim} reported ${inr(h.amount)} lost to ${h.category.replaceAll("_", " ")}, naming ${h.beneficiary}.`), ...(other.length ? [`The same complaint type also names accounts in ${other.length} other alert(s): a possible campaign.`] : [])], deltas, nodes, edges };
}

function identityLinks(ctx: CaseCtx): StepResult {
  if (!ctx.identity) return { tool: "identity_links", title: TOOLS.identity_links.title, summary: "No identity-signal records are loaded.", facts: [], deltas: [], unavailable: true };
  const R = roles(ctx), operators = new Set([...R.members, ...R.ends]), share = new Map<string, Set<string>>();
  for (const s of ctx.identity) { const k = s.type + ":" + s.value; (share.get(k) ?? share.set(k, new Set()).get(k)!).add(s.account); }
  const mine = ctx.identity.filter((s) => R.all.has(s.account)), missing = [...operators].filter((a) => !ctx.identity!.some((s) => s.account === a));
  const nodes: CaseNode[] = [], edges: CaseEdge[] = [], facts: string[] = [], linkedAlerts = new Set<string>(); let strong = 0, weak = 0, ignored = 0;
  for (const k of new Set(mine.map((s) => s.type + ":" + s.value))) {
    const accs = share.get(k)!, [type, value] = [k.slice(0, k.indexOf(":")), k.slice(k.indexOf(":") + 1)];
    if (accs.size < 2) continue;
    if (accs.size > 8) { ignored++; continue; }                         // office NAT, shared Wi-Fi: too common to mean anything
    const inC = [...accs].filter((a) => operators.has(a)), out = [...accs].filter((a) => !R.all.has(a));
    if (inC.length + out.length < 2 || inC.length === 0) continue;       // payers sharing a home router say nothing about the network
    if (type === "ip") weak++; else strong++;
    nodes.push({ id: k, kind: "signal", label: value, sub: type });
    for (const a of accs) { edges.push({ a, b: k, kind: "identity" }); if (!R.all.has(a)) { const oa = otherAlert(ctx, a); nodes.push({ id: a, kind: "linked", label: a, sub: oa ? "in another alert" : "not flagged" }); if (oa) linkedAlerts.add(oa.id); } }
    facts.push(`${type} ${value} is shared by ${accs.size} accounts: ${[...accs].join(", ")}.`);
  }
  if (ignored) facts.push(`${ignored} identifier(s) shared by more than 8 accounts (office or public networks) were ignored.`);
  if (missing.length) facts.push(`No identity records for ${missing.length} of ${operators.size} accounts that moved money: ${missing.join(", ")}.`);
  if (linkedAlerts.size) facts.push(`Shared identifiers connect this network to ${linkedAlerts.size} other alert(s): possibly one operator behind both.`);
  const deltas: StepResult["deltas"] = [];
  if (strong) deltas.push({ h: "control", d: Math.min(0.7, 0.4 + 0.15 * strong) + (linkedAlerts.size ? 0.2 : 0), why: `${strong} device/phone identifier(s) are shared by accounts that moved the money${linkedAlerts.size ? ", and they reach another alert" : ""}` });
  else if (weak) deltas.push({ h: "control", d: 0.15, why: "only an IP address is shared, which households and VPNs also explain" });
  else if (missing.length < operators.size) deltas.push({ h: "control", d: -0.25, why: "the accounts with records share no device, phone or IP" });
  if (strong) deltas.push({ h: "legit", d: -0.2, why: "separate customers rarely open accounts from one handset" });
  return { tool: "identity_links", title: TOOLS.identity_links.title, summary: strong || weak ? `${strong + weak} shared identifier(s) link accounts in this network${linkedAlerts.size ? " and another alert" : ""}.` : missing.length === operators.size ? "None of the accounts that moved money have identity records." : "No meaningful shared identifiers.", facts, deltas, nodes, edges };
}

function behaviourShift(ctx: CaseCtx): StepResult {
  const I = ix(ctx.stream), R = roles(ctx), c = ctx.target, facts: string[] = [], deltas: StepResult["deltas"] = [];
  const hist = (a: string) => [...(I.inn.get(a) ?? []), ...(I.out.get(a) ?? [])].filter((t) => t.t < c.firstT);
  const ops = [...R.members, ...R.ends], fresh = ops.filter((a) => hist(a).length === 0), seasoned = ops.filter((a) => hist(a).length >= 5);
  if (fresh.length) facts.push(`${fresh.length} of ${ops.length} accounts that moved or received the money had no activity before ${new Date(c.firstT).toISOString().slice(0, 16).replace("T", " ")} UTC.`);
  let odd = 0;
  for (const a of R.origins) {
    const h = hist(a).filter((t) => t.src === a); if (h.length < 2) continue;
    const med = h.map((t) => t.amount).sort((x, y) => x - y)[h.length >> 1], now = R.txs.filter((t) => t.src === a).reduce((m, t) => Math.max(m, t.amount), 0), known = new Set(h.map((t) => t.dst));
    if (now > 3 * med && !R.txs.filter((t) => t.src === a).some((t) => known.has(t.dst))) { odd++; facts.push(`${a} usually sends about ${inr(med)}; here it sent ${inr(now)} to an account it had never paid (${(now / med).toFixed(1)}× its usual).`); }
  }
  if (fresh.length >= Math.max(1, ops.length / 2)) deltas.push({ h: "legit", d: -0.3, why: "the accounts that moved the money have no history at all" }, { h: "control", d: 0.1, why: "freshly opened accounts used together" });
  if (seasoned.length >= Math.max(1, ops.length / 2)) deltas.push({ h: "legit", d: 0.3, why: "the accounts that moved the money have a long, ordinary history" });
  if (odd) deltas.push({ h: "victims", d: 0.15 * Math.min(3, odd), why: `${odd} payer(s) acted out of character, as scam victims typically do` });
  return { tool: "behaviour_shift", title: TOOLS.behaviour_shift.title, summary: `${fresh.length} new account(s) moved the money; ${odd} payer(s) broke their own pattern.`, facts, deltas };
}

function cashOut(ctx: CaseCtx): StepResult {
  const I = ix(ctx.stream), R = roles(ctx), c = ctx.target, until = c.lastT + 48 * H, co = ctx.cashouts ?? null, entry = R.txs.filter((t) => R.origins.includes(t.src)).reduce((s, t) => s + t.amount, 0) || 1;
  // recovery: accounts the traced money reached last (for a pure cycle, every account in the loop)
  const holders = R.ends.length ? R.ends : [...R.origins, ...R.members], rows: RecoveryRow[] = [];
  for (const a of holders) {
    const ins = R.txs.filter((t) => t.dst === a); if (!ins.length) continue;
    const firstIn = Math.min(...ins.map((t) => t.t)), received = ins.reduce((s, t) => s + t.amount, 0);
    const outs = (I.out.get(a) ?? []).filter((t) => t.t >= firstIn && t.t <= until), movedOn = outs.reduce((s, t) => s + t.amount, 0);
    const mine = (co ?? []).filter((e) => e.account === a && e.t >= firstIn && e.t <= until), cashed = mine.filter((e) => e.method !== "crypto_p2p").reduce((s, e) => s + e.amount, 0), crypto = mine.filter((e) => e.method === "crypto_p2p").reduce((s, e) => s + e.amount, 0);
    const firstOut = Math.min(...[...outs.map((t) => t.t), ...mine.map((e) => e.t)].filter((t) => t >= firstIn), Infinity);
    rows.push({ account: a, received, movedOn: Math.min(received, movedOn), cashed: Math.min(received - Math.min(received, movedOn), cashed), crypto: Math.min(Math.max(0, received - movedOn - cashed), crypto), held: Math.max(0, received - movedOn - cashed - crypto), firstIn, outAfterMin: isFinite(firstOut) ? Math.round((firstOut - firstIn) / 60000) : null, rank: 0 });
  }
  rows.sort((x, y) => y.held - x.held).forEach((r, i) => (r.rank = r.held > 0.02 * r.received ? i + 1 : 0));
  const heldTot = rows.reduce((s, r) => s + r.held, 0), facts: string[] = [], deltas: StepResult["deltas"] = [];
  const top = rows.filter((r) => r.rank).slice(0, 3);
  facts.push(top.length ? `Possibly still in the banking system: ${inr(heldTot)} (${Math.round(heldTot / entry * 100)} % of the entry amount), most in ${top.map((r) => `${r.account} (${inr(r.held)})`).join(", ")}.` : "No traced funds appear to remain: everything observed was moved on, withdrawn or converted.");
  if (!co) {
    facts.push("No cash-out records are loaded, so withdrawals are unknown: amounts not moved on are an upper bound.");
    return { tool: "cash_out", title: TOOLS.cash_out.title, summary: `Up to ${inr(heldTot)} of traced funds not seen moving on; cash-out data unavailable.`, facts, deltas, recovery: rows };
  }
  // geography and timing of cash-outs by accounts that moved or received the money
  const ops = new Set([...R.members, ...R.ends, ...(R.ends.length ? [] : R.origins)]), firstInOf = new Map(rows.map((r) => [r.account, r.firstIn]));
  for (const a of ops) if (!firstInOf.has(a)) { const ins = R.txs.filter((t) => t.dst === a); if (ins.length) firstInOf.set(a, Math.min(...ins.map((t) => t.t))); }
  const users = new Map<string, Set<string>>(); for (const e of co) (users.get(e.terminal) ?? users.set(e.terminal, new Set()).get(e.terminal)!).add(e.account);
  const geo: GeoEvent[] = co.filter((e) => ops.has(e.account) && e.t >= c.firstT && e.t <= until).sort((a, b) => a.t - b.t).map((e) => ({ ...e, afterMin: firstInOf.has(e.account) ? Math.round((e.t - firstInOf.get(e.account)!) / 60000) : null, flags: [] }));
  const nodes: CaseNode[] = [], edges: CaseEdge[] = [];
  for (const e of geo) { const k = "T:" + e.terminal; if (!nodes.some((n) => n.id === k)) nodes.push({ id: k, kind: "cash", label: e.terminal, sub: `${e.method.replace("_", " ")} · ${e.city}` }); edges.push({ a: e.account, b: k, kind: "cash", amount: e.amount }); }
  // 1) several accounts emptied at one (not busy) terminal within two hours
  const shared: string[] = []; let ignoredBusy = 0;
  const byTerm = new Map<string, GeoEvent[]>(); for (const e of geo) if (e.city !== "online") (byTerm.get(e.terminal) ?? byTerm.set(e.terminal, []).get(e.terminal)!).push(e);
  for (const [term, evs] of byTerm) {
    const accs = new Set(evs.map((e) => e.account)); if (accs.size < 2) continue;
    if (users.get(term)!.size > 8) { ignoredBusy++; continue; }
    const span = (Math.max(...evs.map((e) => e.t)) - Math.min(...evs.map((e) => e.t))) / 60000; if (span > 120) continue;
    shared.push(term); evs.forEach((e) => e.flags.push("shared terminal"));
    facts.push(`${accs.size} accounts (${[...accs].join(", ")}) withdrew at ${term} in ${evs[0].city} within ${Math.round(span)} min.`);
  }
  if (ignoredBusy) facts.push(`${ignoredBusy} terminal(s) used by more than 8 customers overall (busy ATMs) were ignored.`);
  // 2) one account withdrawing in two distant cities faster than anyone could travel
  const travel: NonNullable<StepResult["travel"]> = [];
  for (const a of ops) {
    const ev = geo.filter((e) => e.account === a && e.city !== "online");
    for (let i = 1; i < ev.length; i++) { const d = km(ev[i - 1].city, ev[i].city), min = (ev[i].t - ev[i - 1].t) / 60000; if (d && d > 100 && d / Math.max(min / 60, 0.01) > 500) { travel.push({ account: a, from: ev[i - 1].city, to: ev[i].city, km: Math.round(d), min: Math.round(min) }); ev[i].flags.push("impossible travel"); } }
  }
  travel.forEach((x) => facts.push(`${x.account} withdrew in ${x.from} and then in ${x.to} ${x.min} min later (about ${x.km.toLocaleString("en-IN")} km): more than one person holds its card or credentials.`));
  // 3) speed, crypto, and the accounts' own past habits
  const lags = geo.map((e) => e.afterMin).filter((x): x is number => x !== null && x >= 0).sort((a, b) => a - b), med = lags.length ? lags[lags.length >> 1] : null;
  const crypto = geo.filter((e) => e.method === "crypto_p2p"), cashT = geo.filter((e) => e.method !== "crypto_p2p").reduce((s, e) => s + e.amount, 0);
  const habitual = [...new Set(geo.map((e) => e.account))].filter((a) => { const p = co.filter((e) => e.account === a && e.t < c.firstT); return p.length >= 3 && geo.filter((e) => e.account === a).every((e) => p.some((q) => q.city === e.city)); });
  const parts = [cashT ? `${inr(cashT)} in cash` : "", crypto.length ? `${inr(crypto.reduce((s, e) => s + e.amount, 0))} converted to crypto through a P2P desk` : ""].filter(Boolean).join(" and ");
  if (geo.length) facts.push(`${geo.length} cash-out${geo.length > 1 ? "s" : ""}: ${parts}${med !== null ? `, a median ${med} min after the money arrived` : ""}.`);
  else facts.push("No cash-out by these accounts is recorded in the period.");
  if (habitual.length) facts.push(`${habitual.length} account(s) withdrew where they usually do, consistent with ordinary habits.`);
  if (shared.length) deltas.push({ h: "control", d: Math.min(0.5, 0.3 + 0.1 * (shared.length - 1)), why: `several accounts were emptied at the same terminal within two hours (${shared.join(", ")})` });
  if (travel.length) deltas.push({ h: "control", d: 0.2, why: `one card was used in ${travel[0].from} and ${travel[0].to} ${travel[0].min} min apart` });
  if (med !== null && med <= 60 && !habitual.length) deltas.push({ h: "legit", d: -0.25, why: `funds were withdrawn or converted a median ${med} min after arriving` });
  if (crypto.length) deltas.push({ h: "legit", d: -0.1, why: "funds were converted to crypto through a peer-to-peer desk" });
  if (habitual.length && habitual.length >= geo.length / 2) deltas.push({ h: "legit", d: 0.25, why: "withdrawals match the accounts' own past habits" });
  const places = new Set(geo.map((e) => e.city)).size, summary = geo.length ? `${geo.length} cash-out${geo.length > 1 ? "s" : ""} in ${places} place${places > 1 ? "s" : ""}${shared.length ? ", accounts emptied at a shared terminal" : ""}${travel.length ? ", one card in two cities at once" : ""}; up to ${inr(heldTot)} may still be held.` : `No cash-out recorded; up to ${inr(heldTot)} of traced funds may still be held.`;
  return { tool: "cash_out", title: TOOLS.cash_out.title, summary, facts: [...facts, "Held amounts are an upper bound from observed records, not balances. Any hold or recall is for an authorized investigator to decide."], deltas, nodes, edges, recovery: rows, geo, travel };
}

function disruption(ctx: CaseCtx): StepResult {
  const I = ix(ctx.stream), R = roles(ctx), c = ctx.target, out: Bottleneck[] = [];
  for (const a of [...R.members, ...R.ends]) {
    const { interrupted } = disruptFlow(ctx, new Set([a])), other = [...(I.inn.get(a) ?? []), ...(I.out.get(a) ?? [])].filter((t) => !c.txs.includes(t.id) && Math.abs(t.t - c.firstT) < 24 * H);
    out.push({ account: a, interrupted, collateralTx: other.length, collateralAmount: other.reduce((s, t) => s + t.amount, 0) });
  }
  out.sort((x, y) => y.interrupted - x.interrupted || x.collateralTx - y.collateralTx);
  const cf = counterfactual(ctx.stream, c), decisive = cf.perTx.filter((x) => x.critical).map((x) => x.id), top = out[0];
  return { tool: "disruption", title: TOOLS.disruption.title, summary: top ? `${top.account} carries ${Math.round(top.interrupted * 100)} % of the observed flow with ${top.collateralTx} unrelated transfer(s) in the same day.` : "No intermediary to simulate.",
    facts: [...out.slice(0, 3).map((b) => `If ${b.account} had been unavailable: ${Math.round(b.interrupted * 100)} % of the observed flow would not have moved; it also has ${b.collateralTx} unrelated transfer(s) (${inr(b.collateralAmount)}) that day.`),
      `The alert depends on ${decisive.length} decisive transfer(s); ${cf.minimal.length} of ${cf.perTx.length} transfers are enough to raise it.`, "Simulation for decision support only. It is not a recommendation to restrict any account."],
    deltas: [], bottlenecks: out, decisive };
}

function redTeam(ctx: CaseCtx): StepResult {
  const c = ctx.target, mine = new Set(c.txs), ca = new Set(c.accounts), base = ctx.stream.filter((t) => !mine.has(t.id) && (ca.has(t.src) || ca.has(t.dst))), own = ctx.stream.filter((t) => mine.has(t.id)), t0 = Math.min(...own.map((t) => t.t));
  let s = 11; const r = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const variants: [string, LiveTx[]][] = [
    ["8× slower", own.map((t) => ({ ...t, t: t0 + (t.t - t0) * 8 }))],
    ["spread over days (24×)", own.map((t) => ({ ...t, t: t0 + (t.t - t0) * 24 }))],
    ["noisy amounts (±30 %)", own.map((t) => ({ ...t, amount: t.amount * (0.7 + r() * 0.6) }))],
    ["each transfer split in 3", own.flatMap((t) => [0, 1, 2].map((k) => ({ ...t, id: `${t.id}~${k}`, amount: t.amount / 3, t: t.t + k * 4 * 60_000 })))],
  ];
  const probes: Probe[] = variants.map(([name, v]) => {
    const e = new LiveEngine(); for (const t of [...base, ...v].sort((a, b) => a.t - b.t)) e.ingest(t);
    const acc = new Set(c.accounts); let best = 0;
    for (const k of e.snapshot()) if (k.pattern === c.pattern && k.accounts.filter((a) => acc.has(a)).length >= 2) best = Math.max(best, k.score);
    return { name, detected: best >= ALERT, score: best };
  });
  const held = probes.filter((p) => p.detected).length;
  return { tool: "red_team", title: TOOLS.red_team.title, summary: `Detection held in ${held} of ${probes.length} harder variants.`, facts: probes.map((p) => `${p.name}: ${p.detected ? "still alerts" : "evades"} (score ${p.score.toFixed(2)}).`), deltas: [], probes };
}

function nextBestEvidence(ctx0: CaseCtx, hyps: Hyp[], steps: StepResult[]): StepResult {
  const ctx = asOf(ctx0);
  const R = roles(ctx), ops = [...R.members, ...R.ends], u = (h: HypId) => 1 - Math.abs(hyps.find((x) => x.id === h)!.belief), req: EvidenceRequest[] = [];
  const idStep = steps.find((s) => s.tool === "identity_links"), noId = ctx.identity ? ops.filter((a) => !ctx.identity!.some((s) => s.account === a)) : ops;
  if (noId.length) req.push({ request: `Device, phone and login-IP records for ${noId.length} account(s) without any (e.g. from the holding bank)`, accounts: noId, resolves: "control", value: u("control") * (0.5 + 0.5 * noId.length / Math.max(1, ops.length)) });
  const rec = steps.find((s) => s.tool === "cash_out")?.recovery, leads = steps.find((s) => s.tool === "trace_flow")?.leads ?? [];
  const open = rec ? rec.filter((r) => r.rank).slice(0, 4).map((r) => r.account) : leads.filter((l) => !l.onward).slice(0, 4).map((l) => l.account);
  if (open.length) req.push({ request: `Current balances and onboarding (KYC) records for ${open.length} account(s) that may still hold traced funds (time-sensitive)`, accounts: open, resolves: "control", value: 0.6 * u("control") + 0.3 * u("legit") + (rec ? 0.1 : 0) });
  const payers = [...new Set(R.txs.filter((t) => R.origins.includes(t.src)).map((t) => t.src))], reported = new Set((ctx.complaints ?? []).map((c) => c.victim)), silent = payers.filter((a) => !reported.has(a));
  if (silent.length) req.push({ request: `Contact or complaint checks for ${silent.length} payer(s) with no complaint on file (other banks, national cybercrime portal)`, accounts: silent, resolves: "victims", value: u("victims") * (0.4 + 0.6 * silent.length / Math.max(1, payers.length)) });
  const geo = steps.find((s) => s.tool === "cash_out")?.geo;
  if (!ctx.cashouts) req.push({ request: "ATM / cash-agent withdrawal records for the end points", accounts: R.ends, resolves: "control", value: 0.45 * u("control") + 0.15 });
  else if (geo?.some((e) => e.flags.length)) req.push({ request: `Terminal camera footage and card-present logs for ${[...new Set(geo.filter((e) => e.flags.length).map((e) => e.terminal))].join(", ")}`, accounts: [...new Set(geo.filter((e) => e.flags.length).map((e) => e.account))], resolves: "control", value: 0.4 * u("control") + 0.2 });
  if (geo?.some((e) => e.method === "crypto_p2p")) req.push({ request: "KYC and wallet records from the crypto P2P desk that received converted funds", accounts: [...new Set(geo.filter((e) => e.method === "crypto_p2p").map((e) => e.account))], resolves: "control", value: 0.35 * u("control") + 0.2 });
  if (Math.abs(hyps.find((x) => x.id === "legit")!.belief) < 0.6) req.push({ request: "Customer explanation or business documents for the busiest intermediary", accounts: R.members.slice(0, 1), resolves: "legit", value: 0.7 * u("legit") });
  req.sort((a, b) => b.value - a.value);
  void idStep;
  return { tool: "next_best_evidence", title: TOOLS.next_best_evidence.title, summary: `${req.length} evidence requests ranked by how much they would settle the open questions.`,
    facts: req.map((r) => `${r.request} (${HYPS.find((h) => h.id === r.resolves)!.title.toLowerCase()}, value ${r.value.toFixed(2)})`), deltas: [], requests: req };
}

const TOOL_FN = { trace_flow: traceFlow, victim_link: victimLink, identity_links: identityLinks, behaviour_shift: behaviourShift, cash_out: cashOut, disruption, red_team: redTeam };
export const RUN = Object.fromEntries(Object.entries(TOOL_FN).map(([k, f]) => [k, (ctx: CaseCtx) => f(asOf(ctx))])) as Record<Exclude<ToolId, "next_best_evidence">, (ctx: CaseCtx) => StepResult>;

// ---- policy -----------------------------------------------------------------------------------------------------------------------
export function available(ctx: CaseCtx, t: ToolId): boolean { return t === "victim_link" ? !!ctx.complaints : t === "identity_links" ? !!ctx.identity : true; }
export function toolValue(t: ToolId, hyps: Hyp[]): number {
  const T = TOOLS[t]; return T.base + hyps.reduce((s, h) => s + (T.informs[h.id] ?? 0) * (1 - Math.abs(h.belief)), 0);
}
export interface Decision { tool: ToolId | null; why: string; by: string }
/** Rule-based planner: highest expected value among unused, available tools; stop below 0.2. */
export function planRule(ctx: CaseCtx, hyps: Hyp[], done: ToolId[]): Decision {
  const opts = (Object.keys(RUN) as ToolId[]).filter((t) => !done.includes(t) && available(ctx, t)).map((t) => ({ t, v: toolValue(t, hyps) })).sort((a, b) => b.v - a.v);
  if (!opts.length || opts[0].v < 0.2) return { tool: null, why: "Nothing left that would change the picture.", by: "rules" };
  const t = opts[0].t, open = hyps.filter((h) => (TOOLS[t].informs[h.id] ?? 0) > 0.25 && Math.abs(h.belief) < 0.6).map((h) => h.title.toLowerCase());
  return { tool: t, why: open.length ? `“${open.join("” and “")}” ${open.length > 1 ? "are" : "is"} still open; this tool bears on it most (value ${opts[0].v.toFixed(2)}).` : `Decision support for the analyst (value ${opts[0].v.toFixed(2)}).`, by: "rules" };
}
export function applyStep(hyps: Hyp[], r: StepResult): Hyp[] {
  return hyps.map((h) => { const ds = r.deltas.filter((d) => d.h === h.id); return ds.length ? { ...h, belief: clamp(h.belief + ds.reduce((s, d) => s + d.d, 0)), evidence: [...h.evidence, ...ds.map((d) => ({ tool: r.tool, text: d.why, d: d.d }))] } : h; });
}
export const freshHyps = (): Hyp[] => HYPS.map((h) => ({ ...h, belief: 0, evidence: [] }));
export const verdict = (b: number) => (b >= 0.5 ? "supported" : b <= -0.5 ? "not supported" : "open");
export { nextBestEvidence, hrs };
