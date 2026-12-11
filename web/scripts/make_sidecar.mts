/**
 * Generates SYNTHETIC side-channel data for the LIVE demo: identity signals (device / ip / phone), scam complaints and cash-outs.
 * Links are PLANTED to demonstrate the case-agent workflow; they say nothing about detection power. Deterministic (seed 7).
 * Traps for false links: a payroll company's office IP shared by 40 employees, households sharing a router IP, merchant disputes.
 * Gaps on purpose: no identity records for the layering-chain accounts (another bank) and for ~10 % of ordinary accounts.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { parseLiveCsv } from "../shared/live.ts";

let s = 7; const rnd = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const hex = (n = 6) => Array.from({ length: n }, () => Math.floor(rnd() * 16).toString(16)).join("");
const normal = parseLiveCsv(readFileSync("public/live/normal_transactions.csv", "utf8")).rows.map((r) => r.tx);
const mule = parseLiveCsv(readFileSync("public/live/mule_transactions.csv", "utf8")).rows.map((r) => r.tx);
const accts = [...new Set([...normal, ...mule].flatMap((t) => [t.src, t.dst]))].sort();
const employees = [...new Set(normal.filter((t) => t.src === "ACC000901").map((t) => t.dst))].sort();
const chain = new Set(["ACC001101", "ACC001102", "ACC001103", "ACC001104"]);
const rows: string[][] = [], seen = "2026-11-15T00:00:00Z";
const add = (a: string, type: string, v: string, at = seen) => rows.push([a, type, v, at]);

for (const a of accts) {
  if (chain.has(a)) continue;                                   // held at another bank: no records
  if (!a.startsWith("ACC0010") && !a.startsWith("ACC0012") && !a.startsWith("ACC0013") && rnd() < 0.1) continue;   // ordinary gaps
  add(a, "device", "DEV-" + hex()); add(a, "phone", "PH-" + hex(8)); add(a, "ip", "IP-" + hex(5));
}
employees.slice(0, 40).forEach((a) => add(a, "ip", "IP-OFFICE-PAYROLL-CO"));                       // trap: office NAT
for (let i = 0; i < 25; i++) { const a = accts[Math.floor(rnd() * 300)], b = accts[Math.floor(rnd() * 300)]; if (a !== b) { const ip = "IP-HOME-" + hex(4); add(a, "ip", ip); add(b, "ip", ip); } }   // trap: households
// planted operator: the funnel's dispersal accounts and the split recipients were opened from one handset
for (const a of ["ACC001001", "ACC001002", "ACC001003", "ACC001201", "ACC001202", "ACC001204", "ACC001205"]) add(a, "device", "DEV-OP-7F3A91", "2026-12-08T21:10:00Z");
for (const a of ["ACC001001", "ACC001201", "ACC001205"]) add(a, "ip", "IP-VPN-5D21", "2026-12-08T21:12:00Z");
for (const a of ["ACC001301", "ACC001302", "ACC001303"]) add(a, "phone", "PH-91X0042", "2026-12-09T10:00:00Z");   // cycle accounts: one phone number
writeFileSync("public/live/identity_signals.csv", "account_id,signal_type,signal_value,first_seen\n" + rows.map((r) => r.join(",")).join("\n") + "\n");

const c: string[][] = []; let n = 0;
const comp = (victim: string, at: string, amt: number, cat: string, ben: string) => c.push([`CMP-${String(++n).padStart(4, "0")}`, victim, at, amt.toFixed(2), cat, ben]);
const fan = mule.filter((t) => t.dst === "ACC001001");
fan.slice(0, 4).forEach((t, i) => comp(t.src, `2026-12-10T${String(12 + i).padStart(2, "0")}:30:00Z`, t.amount, "investment_scam", "ACC001001"));
const job = mule.find((t) => t.src === "ACC000112")!; comp(job.src, "2026-12-10T16:05:00Z", job.amount, "job_scam", job.dst);
for (let i = 0; i < 6; i++) { const t = normal[Math.floor(rnd() * normal.length)]; comp(t.src, "2026-12-09T1" + i + ":00:00Z", t.amount, i % 2 ? "merchant_dispute" : "phishing", t.dst); }   // unrelated noise
writeFileSync("public/live/complaints.csv", "complaint_id,victim_account,reported_at,amount,category,reported_beneficiary\n" + c.map((r) => r.join(",")).join("\n") + "\n");

// ---- cash-outs: where money leaves the banking system (ATM, cash agent, crypto P2P desk, card purchase) ------------------------------
// Ordinary habit: ~70 accounts withdraw a few times from terminals in their home city; one busy mall ATM is shared by 30 of them (trap).
const cities = ["Mumbai", "Pune", "Delhi", "Bengaluru", "Kolkata", "Hyderabad", "Chennai", "Jaipur", "Lucknow", "Ahmedabad"], co: string[][] = []; let m = 0;
const cash = (a: string, method: string, amt: number, at: string, city: string, term: string) => co.push([`CO-${String(++m).padStart(5, "0")}`, a, method, amt.toFixed(2), at, city, term]);
const ordinary = accts.filter((a) => a < "ACC000900").filter(() => rnd() < 0.3);
ordinary.forEach((a, i) => {
  const city = cities[Math.floor(rnd() * cities.length)], term = i < 30 ? "ATM-MUM-0001" : `ATM-${city.slice(0, 3).toUpperCase()}-${String(Math.floor(rnd() * 9000) + 1000)}`;
  const k = 2 + Math.floor(rnd() * 3), base = [500, 1000, 2000, 3000][Math.floor(rnd() * 4)];
  for (let j = 0; j < k; j++) { const d = 1 + Math.floor(rnd() * 10), h = 8 + Math.floor(rnd() * 12); cash(a, rnd() < 0.15 ? "card_pos" : "atm", base * (1 + Math.floor(rnd() * 2)), `2026-12-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:${String(Math.floor(rnd() * 60)).padStart(2, "0")}:00Z`, i < 30 ? "Mumbai" : city, term); }
});
cash(ordinary[40], "atm", 2000, "2026-12-03T10:00:00Z", "Delhi", "ATM-DEL-3310"); cash(ordinary[40], "atm", 2000, "2026-12-06T18:00:00Z", "Chennai", "ATM-CHE-7781");   // trap: travelled over days
// planted: the funnel's dispersal accounts empty out at one Pune ATM and a cash agent nearby; one card is then used in Kolkata 45 min later
cash("ACC001002", "atm", 10000, "2026-12-10T09:52:00Z", "Pune", "ATM-PUN-0417"); cash("ACC001002", "atm", 1500, "2026-12-10T09:58:00Z", "Pune", "ATM-PUN-0417");
cash("ACC001003", "atm", 10000, "2026-12-10T10:05:00Z", "Pune", "ATM-PUN-0417"); cash("ACC001003", "atm", 400, "2026-12-10T10:50:00Z", "Kolkata", "ATM-KOL-2290");
cash("ACC001004", "cash_agent", 9500, "2026-12-10T10:12:00Z", "Pune", "CA-PUN-088");
// ACC001005 withdraws nothing: its funds may still be in the system. The chain's end converts to crypto; the split's collector withdraws part.
cash("ACC001104", "crypto_p2p", 20000, "2026-12-10T11:48:00Z", "online", "P2P-USDT-DESK-3");
cash("ACC001205", "atm", 10000, "2026-12-10T14:20:00Z", "Mumbai", "ATM-MUM-1102");
co.sort((a, b) => a[4].localeCompare(b[4]) || a[1].localeCompare(b[1])).forEach((r, i) => (r[0] = `CO-${String(i + 1).padStart(5, "0")}`));
writeFileSync("public/live/cashouts.csv", "event_id,account_id,method,amount,timestamp,city,terminal_id\n" + co.map((r) => r.join(",")).join("\n") + "\n");
console.log("identity rows", rows.length, "complaints", c.length, "cash-outs", co.length);
