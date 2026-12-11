// Contract the FastAPI backend must implement (mirrors §8 of the spec). The web app calls these through the Worker proxy.
import type { IngestResult, GenerateRequest } from "./types";
export type { GenerateRequest, IngestResult };
export interface PipelineRunRequest { run_id: string; model: "E1" | "E2" | "E3" | "E4"; seed?: number }
export interface PipelineRunResponse { run_id: string; model_version: string; dataset_sha256: string; accounts_scored: number; elapsed_ms: number }
export interface MetricsRow { model: string; pr_auc: number; roc_auc: number; recall_at_50: number; precision_at_50: number; ece: number; detection_delay_h: number | null; hub_false_positives: number }
export interface AlertRow { alert_id: string; account_id: string; score: number; band: "high" | "medium" | "low"; model_version: string; top_drivers: { name: string; value: number }[] }
export interface Page<T> { items: T[]; total: number; page: number; page_size: number }
export interface FeedbackBody { disposition: "TRUE_POSITIVE" | "FALSE_POSITIVE" | "NEEDS_REVIEW"; notes: string }
export interface Endpoint { method: "GET" | "POST"; path: string; purpose: string }
export const ENDPOINTS: Endpoint[] = [
  { method: "POST", path: "/api/v1/ingest/generate", purpose: "generate dataset → run id, hash, stats" },
  { method: "POST", path: "/api/v1/ingest/upload", purpose: "validate CSV → quality report, run id" },
  { method: "POST", path: "/api/v1/pipeline/run", purpose: "graph + features + selected model" },
  { method: "GET", path: "/api/v1/pipeline/metrics", purpose: "model comparison metrics" },
  { method: "GET", path: "/api/v1/graph/subgraph/{account_id}", purpose: "nodes, timestamped edges, paths" },
  { method: "GET", path: "/api/v1/alerts", purpose: "paginated, sortable ranked alerts" },
  { method: "POST", path: "/api/v1/investigate/{alert_id}", purpose: "execute LangGraph investigation" },
  { method: "POST", path: "/api/v1/alerts/{alert_id}/feedback", purpose: "save disposition and notes" },
  { method: "GET", path: "/api/v1/alerts/{alert_id}/export", purpose: "PDF / CSV dossier" },
];
