/// <reference lib="webworker" />
import { accountStatsAt, buildIndex, egoNetwork, overview, suggestions, type AccountStats, type GraphData, type GraphIndex } from "../../shared/graphQuery";
import { computeFeatures, type FeatureTable } from "../../shared/features";
import { findPaths, timelineOf, type FundPath, type TimelineTx } from "../../shared/paths";
import { runBenchmark, type BenchResult } from "../../shared/benchmark";
import { validateCsv } from "../../shared/validator";

export type GReq = { id: number } & (
  | { op: "init"; csv: string }
  | { op: "ego"; account: string; hops: number; maxNodes?: number }
  | { op: "overview"; topN?: number }
  | { op: "stats"; account: string; t: number }
  | { op: "benchmark" }
  | { op: "features"; t: number }
  | { op: "paths"; account: string; t: number }
  | { op: "timeline"; account: string; t: number });
export type GRes = { id: number; ok: true; data: unknown } | { id: number; ok: false; error: string };
export interface InitInfo { t0: number; t1: number; hasLabels: boolean; suggestions: ReturnType<typeof suggestions>; accounts: number }
export type { AccountStats, GraphData, FeatureTable, FundPath, TimelineTx, BenchResult };

let ix: GraphIndex | null = null;
self.onmessage = (e: MessageEvent<GReq>) => {
  const m = e.data;
  try {
    if (m.op === "init") { ix = buildIndex(validateCsv(m.csv).clean); post(m.id, { t0: ix.t0, t1: ix.t1, hasLabels: ix.hasLabels, suggestions: suggestions(ix), accounts: ix.byAcc.size } satisfies InitInfo); return; }
    if (!ix) throw new Error("Graph not initialised");
    if (m.op === "ego") post(m.id, egoNetwork(ix, m.account, m.hops, m.maxNodes));
    else if (m.op === "overview") post(m.id, overview(ix, m.topN));
    else if (m.op === "benchmark") post(m.id, runBenchmark(ix));
    else if (m.op === "features") post(m.id, computeFeatures(ix, m.t));
    else if (m.op === "paths") post(m.id, findPaths(ix, m.account, m.t));
    else if (m.op === "timeline") post(m.id, timelineOf(ix, m.account, m.t));
    else post(m.id, accountStatsAt(ix, m.account, m.t));
  } catch (err) { self.postMessage({ id: m.id, ok: false, error: err instanceof Error ? err.message : "Graph error" } satisfies GRes); }
};
function post(id: number, data: unknown) { self.postMessage({ id, ok: true, data } satisfies GRes); }
