import { type Tx, CHANNELS } from "./types";

export function mulberry32(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const accId = (i: number) => "ACC" + String(i).padStart(5, "0");
const START = Date.UTC(2026, 2, 1); // 2026-03-01T00:00Z
const HOUR = 3_600_000;

// relative activity per hour of day (UTC) — daytime peaks
const HOUR_W = [1, .6, .4, .3, .3, .5, 1, 2, 3.5, 4.5, 5, 5, 4.5, 4.5, 5, 5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1.2];
const DOW_W = [.7, 1.05, 1.1, 1.1, 1.1, 1.0, .65]; // Sun..Sat
function cdf(w: number[]) { const t = w.reduce((a, b) => a + b, 0); let c = 0; return w.map((x) => (c += x / t)); }
const HOUR_CDF = cdf(HOUR_W);
function pick(c: number[], u: number) { let i = 0; while (i < c.length - 1 && u > c[i]) i++; return i; }

export interface GenResult { rows: Tx[]; accountCount: number; muleAccounts: number; scenarios: Record<string, number> }

export function generateDataset(opts: { seed?: number; accounts?: number; days?: number; normalTx?: number } = {}): GenResult {
  const seed = opts.seed ?? 42, N = Math.max(200, opts.accounts ?? 5000), days = Math.max(2, opts.days ?? 30);
  const normalTx = opts.normalTx ?? Math.round(N * 9);
  const rnd = mulberry32(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const logn = (mu: number, sd: number) => Math.exp(mu + sd * gauss());
  const rows: Tx[] = []; const scenarios: Record<string, number> = {};
  let n = 0;
  const currencyFor = () => (rnd() < 0.62 ? "USD" : rnd() < 0.85 ? "INR" : "EUR");
  const chFor = () => CHANNELS[Math.floor(rnd() * 5)];
  const ts = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");
  const add = (s: number, d: number, amt: number, ms: number, ch: string, label?: string, cur = "USD") => {
    rows.push({ transaction_id: "TX" + String(++n).padStart(7, "0"), source_account: accId(s), destination_account: accId(d), amount: Math.round(amt * 100) / 100, currency: cur, timestamp: ts(ms), channel: ch, scenario_label: label ?? "normal" });
    if (label) scenarios[label] = (scenarios[label] ?? 0) + 1;
  };
  const randomTime = () => {
    for (;;) {
      const day = Math.floor(rnd() * days); const dow = new Date(START + day * 24 * HOUR).getUTCDay();
      if (rnd() > DOW_W[dow] / 1.1) continue;
      return START + day * 24 * HOUR + pick(HOUR_CDF, rnd()) * HOUR + Math.floor(rnd() * HOUR);
    }
  };
  // account partitions: mule pool at the end (~3.5%), benign hub pool before it
  const muleTarget = Math.round(N * 0.035), benignStart = N - muleTarget - 60, muleStart = N - muleTarget;
  let mulePtr = muleStart; const takeMule = () => (mulePtr < N ? mulePtr++ : Math.floor(rnd() * muleStart));
  // activity weights: heavy-tailed so a few accounts are busy
  const weights = Array.from({ length: benignStart }, () => logn(0, 1));
  const wc = cdf(weights);
  const acc = () => pick(wc, rnd());

  for (let i = 0; i < normalTx; i++) {
    const s = acc(); let d = acc(); if (d === s) d = (d + 1) % benignStart;
    add(s, d, logn(4.2, 1.1), randomTime(), chFor(), undefined, currencyFor());
  }
  // benign controls
  for (let h = 0; h < Math.max(2, Math.floor(N / 1000)); h++) {
    const payroll = benignStart + h, merchant = benignStart + 20 + h;
    for (let m = 0; m < Math.ceil(days / 14); m++) { const t0 = START + (m * 14 + 1) * 24 * HOUR + 9 * HOUR; for (let k = 0; k < 40; k++) add(payroll, acc(), logn(7.6, 0.25), t0 + k * 20_000, "wire", "benign_payroll"); }
    for (let day = 0; day < days; day++) { const base = START + day * 24 * HOUR + 10 * HOUR; let tot = 0; for (let k = 0; k < 15; k++) { const a = logn(3.4, .8); tot += a; add(acc(), merchant, a, base + Math.floor(rnd() * 8 * HOUR), chFor(), "benign_merchant"); } add(merchant, acc(), tot * 0.97, base + 30 * HOUR, "wire", "benign_merchant"); }
    for (let b = 0; b < 6; b++) { const g = [acc(), acc(), acc(), acc()]; const t0 = randomTime(); for (let k = 1; k < 4; k++) add(g[k], g[0], logn(3, .4), t0 + k * 600_000, "upi_instant", "benign_split"); }
  }
  // mule typologies until pool is consumed
  const kinds = ["fan_in_fan_out", "layering_chain", "smurf_split", "cyclic_wash"] as const;
  let ring = 0;
  while (mulePtr < N - 4) {
    const kind = kinds[ring++ % 4]; const t0 = START + (Math.floor(rnd() * (days - 1)) + 1) * 24 * HOUR + Math.floor(rnd() * 12) * HOUR; const L = kind;
    if (kind === "fan_in_fan_out") {
      const agg = takeMule(), f = Array.from({ length: 3 + Math.floor(rnd() * 3) }, takeMule), k = Array.from({ length: 3 }, takeMule); let tot = 0;
      f.forEach((x, i) => { const a = logn(6.4, .7); tot += a; add(x, agg, a, t0 + i * 90_000, "upi_instant", L); });
      k.forEach((x, i) => add(agg, x, (tot * 0.96) / k.length, t0 + 6 * 60_000 + i * 70_000, "api_transfer", L));
    } else if (kind === "layering_chain") {
      const chain = Array.from({ length: 4 + Math.floor(rnd() * 3) }, takeMule); let a = logn(7.0, .7), t = t0;
      for (let i = 0; i < chain.length - 1; i++) { add(chain[i], chain[i + 1], a, t, "wire", L); a *= 0.97 - rnd() * 0.02; t += (2 + rnd() * 6) * 60_000; }
    } else if (kind === "smurf_split") {
      const src = takeMule(), mid = Array.from({ length: 4 }, takeMule), dst = takeMule(), total = logn(7.6, .6);
      mid.forEach((m, i) => { add(src, m, total / 4, t0 + i * 120_000, "mobile", L); add(m, dst, (total / 4) * 0.98, t0 + 25 * 60_000 + i * 90_000, "web", L); });
    } else {
      const cyc = Array.from({ length: 3 + Math.floor(rnd() * 2) }, takeMule); let a = logn(6.9, .6);
      for (let r = 0; r < 2; r++) for (let i = 0; i < cyc.length; i++) { add(cyc[i], cyc[(i + 1) % cyc.length], a, t0 + (r * cyc.length + i) * 12 * 60_000, "web", L); a *= 0.985; }
    }
  }
  rows.sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));
  rows.forEach((r, i) => (r.transaction_id = "TX" + String(i + 1).padStart(7, "0")));
  return { rows, accountCount: N, muleAccounts: mulePtr - muleStart, scenarios };
}

export const CSV_HEADER = ["transaction_id", "source_account", "destination_account", "amount", "currency", "timestamp", "channel", "scenario_label"];
export function toCsv(rows: Tx[], withLabels = true): string {
  const h = withLabels ? CSV_HEADER : CSV_HEADER.slice(0, -1);
  const out = [h.join(",")];
  for (const r of rows) out.push([r.transaction_id, r.source_account, r.destination_account, r.amount, r.currency, r.timestamp, r.channel, ...(withLabels ? [r.scenario_label ?? ""] : [])].join(","));
  return out.join("\n") + "\n";
}
