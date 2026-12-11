export const CHANNELS = ["mobile", "web", "api_transfer", "upi_instant", "wire"] as const;
export type Channel = (typeof CHANNELS)[number];
export const FX_TO_USD: Record<string, number> = { USD: 1, INR: 0.012, EUR: 1.08, GBP: 1.27, AED: 0.272, SGD: 0.74 };
export const SCENARIOS = ["fan_in_fan_out", "layering_chain", "smurf_split", "cyclic_wash", "benign_payroll", "benign_merchant", "benign_split"] as const;

export interface Tx {
  transaction_id: string; source_account: string; destination_account: string; amount: number;
  currency: string; timestamp: string; channel: string; scenario_label?: string;
}
export interface Issue { check: string; severity: "error" | "warning" | "info"; count: number; examples: string[] }
export interface QualityReport {
  rows: number; validRows: number; score: number; issues: Issue[]; nullCounts: Record<string, number>;
  uniqueAccounts: number; timeRange: [string, string] | null; currencyMix: Record<string, number>;
  totalUsd: number; labelColumnPresent: boolean; labelsStrippedForInference: boolean;
}
export interface DatasetStats {
  daily: number[]; channels: Record<string, number>; amountQuantiles: { p50: number; p90: number; p99: number; max: number };
  hourly: number[]; topAccounts: { id: string; degree: number }[];
  scenarios?: Record<string, number>; mulePct?: number;
}
export interface IngestResult {
  runId: string; sha256: string; source: "generated" | "upload"; createdAt: string; seed?: number;
  quality: QualityReport; stats: DatasetStats; sample: Tx[]; elapsedMs: number;
}
export interface GenerateRequest { seed?: number; accounts?: number; days?: number; normalTx?: number; difficulty?: "standard" | "hard" }
export const API_NOTICE = "Synthetic data only. Scores indicate anomalous patterns, not guilt. Human review required.";
