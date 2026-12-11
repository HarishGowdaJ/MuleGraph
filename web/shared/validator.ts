import { CHANNELS, FX_TO_USD, type DatasetStats, type Issue, type QualityReport, type Tx } from "./types";

const REQUIRED = ["transaction_id", "source_account", "destination_account", "amount", "currency", "timestamp", "channel"];
const ACC_RE = /^ACC\d{5}$/;
const TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|\+00:00)$/;

export function parseCsv(text: string): { header: string[]; rows: string[][] } {
  const rows: string[][] = []; let cur: string[] = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ",") { cur.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; cur.push(f); f = ""; if (cur.length > 1 || cur[0] !== "") rows.push(cur); cur = []; }
    else f += c;
  }
  if (f !== "" || cur.length) { cur.push(f); rows.push(cur); }
  const header = (rows.shift() ?? []).map((h) => h.trim().replace(/^﻿/, ""));
  return { header, rows };
}

export interface ValidationOutput { clean: Tx[]; quality: QualityReport; fatal?: string }

export function validateCsv(text: string): ValidationOutput {
  const { header, rows } = parseCsv(text);
  const empty: QualityReport = { rows: 0, validRows: 0, score: 0, issues: [], nullCounts: {}, uniqueAccounts: 0, timeRange: null, currencyMix: {}, totalUsd: 0, labelColumnPresent: false, labelsStrippedForInference: true };
  const missing = REQUIRED.filter((c) => !header.includes(c));
  if (missing.length) {
    empty.issues.push({ check: "required_columns", severity: "error", count: missing.length, examples: missing });
    return { clean: [], quality: empty, fatal: `Missing required columns: ${missing.join(", ")}` };
  }
  const ix = Object.fromEntries(header.map((h, i) => [h, i]));
  const bag: Record<string, { sev: Issue["severity"]; n: number; ex: string[] }> = {};
  const flag = (check: string, sev: Issue["severity"], ex: string) => { const b = (bag[check] ??= { sev, n: 0, ex: [] }); b.n++; if (b.ex.length < 4) b.ex.push(ex); };
  const nulls: Record<string, number> = Object.fromEntries(header.map((h) => [h, 0]));
  const seen = new Set<string>(), accts = new Set<string>(), cur: Record<string, number> = {};
  const clean: Tx[] = []; let usd = 0, lo = "", hi = "";
  for (const r of rows) {
    const g = (c: string) => (r[ix[c]] ?? "").trim();
    header.forEach((h, i) => { if ((r[i] ?? "").trim() === "") nulls[h]++; });
    const id = g("transaction_id"), s = g("source_account"), d = g("destination_account"), cs = g("currency").toUpperCase(), ts = g("timestamp"), ch = g("channel").toLowerCase();
    const amt = Number(g("amount")); let ok = true;
    if (!id) { flag("missing_transaction_id", "error", "(blank)"); ok = false; }
    else if (seen.has(id)) { flag("duplicate_transaction_id", "error", id); ok = false; } else seen.add(id);
    if (!ACC_RE.test(s)) { flag("bad_source_account", "error", `${id}: ${s || "(blank)"}`); ok = false; }
    if (!ACC_RE.test(d)) { flag("bad_destination_account", "error", `${id}: ${d || "(blank)"}`); ok = false; }
    if (s && s === d) flag("self_loop", "warning", `${id}: ${s}`);
    if (g("amount") === "" || !Number.isFinite(amt) || amt <= 0) { flag("invalid_amount", "error", `${id}: ${g("amount") || "(blank)"}`); ok = false; }
    if (!(cs in FX_TO_USD)) { flag("unsupported_currency", "error", `${id}: ${cs || "(blank)"}`); ok = false; }
    if (!TS_RE.test(ts) || Number.isNaN(Date.parse(ts))) { flag("invalid_timestamp_utc", "error", `${id}: ${ts || "(blank)"}`); ok = false; }
    if (!(CHANNELS as readonly string[]).includes(ch)) { flag("invalid_channel", "error", `${id}: ${ch || "(blank)"}`); ok = false; }
    if (!ok) continue;
    const iso = new Date(ts).toISOString(); accts.add(s); accts.add(d); cur[cs] = (cur[cs] ?? 0) + 1; usd += amt * FX_TO_USD[cs];
    if (!lo || iso < lo) lo = iso; if (!hi || iso > hi) hi = iso;
    clean.push({ transaction_id: id, source_account: s, destination_account: d, amount: amt, currency: cs, timestamp: iso.replace(".000Z", "Z"), channel: ch, ...("scenario_label" in ix ? { scenario_label: g("scenario_label") } : {}) });
  }
  clean.sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));
  const issues: Issue[] = Object.entries(bag).map(([check, b]) => ({ check, severity: b.sev, count: b.n, examples: b.ex }));
  if ("scenario_label" in ix) issues.push({ check: "scenario_label_present", severity: "info", count: 1, examples: ["column retained for evaluation only; stripped before model inference"] });
  const errors = issues.filter((i) => i.severity === "error").reduce((a, b) => a + b.count, 0);
  return { clean, quality: { rows: rows.length, validRows: clean.length, score: rows.length ? Math.max(0, Math.round((clean.length / rows.length) * 1000) / 10) : 0, issues: errors || issues.length ? issues : [], nullCounts: nulls, uniqueAccounts: accts.size, timeRange: lo ? [lo, hi] : null, currencyMix: cur, totalUsd: Math.round(usd), labelColumnPresent: "scenario_label" in ix, labelsStrippedForInference: true } };
}

export function computeStats(rows: Tx[], withScenarios: boolean): DatasetStats {
  const t0 = rows.length ? Date.parse(rows[0].timestamp) : 0; const dayMs = 86_400_000;
  const days = rows.length ? Math.floor((Date.parse(rows[rows.length - 1].timestamp) - t0) / dayMs) + 1 : 0;
  const daily = new Array(days).fill(0), hourly = new Array(24).fill(0), channels: Record<string, number> = {}, deg = new Map<string, number>();
  const amts: number[] = [], scen: Record<string, number> = {}; let mule = 0;
  for (const r of rows) {
    const t = Date.parse(r.timestamp); daily[Math.floor((t - t0) / dayMs)]++; hourly[new Date(t).getUTCHours()]++;
    channels[r.channel] = (channels[r.channel] ?? 0) + 1;
    deg.set(r.source_account, (deg.get(r.source_account) ?? 0) + 1); deg.set(r.destination_account, (deg.get(r.destination_account) ?? 0) + 1);
    amts.push(r.amount * (r.currency ? (({ USD: 1, INR: 0.012, EUR: 1.08, GBP: 1.27, AED: 0.272, SGD: 0.74 } as Record<string, number>)[r.currency] ?? 1) : 1));
    if (withScenarios && r.scenario_label && r.scenario_label !== "normal") { scen[r.scenario_label] = (scen[r.scenario_label] ?? 0) + 1; if (!r.scenario_label.startsWith("benign")) mule++; }
  }
  amts.sort((a, b) => a - b); const q = (p: number) => Math.round((amts[Math.min(amts.length - 1, Math.floor(amts.length * p))] ?? 0) * 100) / 100;
  return { daily, hourly, channels, amountQuantiles: { p50: q(0.5), p90: q(0.9), p99: q(0.99), max: q(1) }, topAccounts: [...deg].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id, degree]) => ({ id, degree })), ...(withScenarios ? { scenarios: scen, mulePct: rows.length ? Math.round((mule / rows.length) * 10000) / 100 : 0 } : {}) };
}
