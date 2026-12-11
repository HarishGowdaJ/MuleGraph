/// <reference lib="webworker" />
// Heavy ingestion (generate / validate / hash / stats) runs in a browser Web Worker so the
// Cloudflare Worker stays within the free plan's 10 ms CPU limit.
import { generateDataset, toCsv } from "../../shared/generator";
import { computeStats, validateCsv } from "../../shared/validator";
import type { GenerateRequest, IngestResult, Tx } from "../../shared/types";

export type InMsg = { kind: "generate"; req: GenerateRequest } | { kind: "upload"; text: string };
export type OutMsg = { ok: true; result: IngestResult; csv: string } | { ok: false; error: string };

async function sha256(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const clamp = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);

async function pack(source: "generated" | "upload", csv: string, rows: Tx[], quality: IngestResult["quality"], t0: number, seed?: number): Promise<OutMsg> {
  const sha = await sha256(csv);
  return { ok: true, csv, result: { runId: "run_" + sha.slice(0, 8), sha256: sha, source, createdAt: new Date().toISOString(), seed, quality, stats: computeStats(rows, quality.labelColumnPresent), sample: rows.slice(0, 40), elapsedMs: Math.round(performance.now() - t0) } };
}

self.onmessage = async (e: MessageEvent<InMsg>) => {
  const t0 = performance.now();
  try {
    const m = e.data;
    if (m.kind === "generate") {
      const seed = clamp(m.req.seed, 0, 2 ** 31, 42);
      const gen = generateDataset({ seed, accounts: clamp(m.req.accounts, 200, 5000, 5000), days: clamp(m.req.days, 2, 30, 30), normalTx: m.req.normalTx });
      const csv = toCsv(gen.rows); const v = validateCsv(csv);
      self.postMessage(await pack("generated", csv, v.clean, v.quality, t0, seed));
    } else {
      if (m.text.length > 25_000_000) throw new Error("File too large (25 MB limit).");
      const v = validateCsv(m.text);
      if (v.fatal) throw new Error(v.fatal);
      self.postMessage(await pack("upload", m.text, v.clean, v.quality, t0));
    }
  } catch (err) { self.postMessage({ ok: false, error: err instanceof Error ? err.message : "Ingestion failed" } satisfies OutMsg); }
};
