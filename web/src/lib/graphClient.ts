import type { GReq, GRes, InitInfo, FeatureTable, FundPath, TimelineTx, BenchResult } from "./graph.worker";
import type { AccountStats, GraphData } from "../../shared/graphQuery";

type Distribute<T> = T extends unknown ? Omit<T, "id"> : never;
export class GraphClient {
  private w = new Worker(new URL("./graph.worker.ts", import.meta.url), { type: "module" });
  private pending = new Map<number, { res: (v: unknown) => void; rej: (e: Error) => void }>();
  private n = 0;
  constructor() {
    this.w.onmessage = (e: MessageEvent<GRes>) => { const p = this.pending.get(e.data.id); if (!p) return; this.pending.delete(e.data.id); e.data.ok ? p.res(e.data.data) : p.rej(new Error(e.data.error)); };
  }
  private call<T>(req: Distribute<GReq>): Promise<T> {
    const id = ++this.n;
    return new Promise<T>((res, rej) => { this.pending.set(id, { res: res as (v: unknown) => void, rej }); this.w.postMessage({ ...req, id }); });
  }
  init(csv: string) { return this.call<InitInfo>({ op: "init", csv }); }
  ego(account: string, hops = 2, maxNodes?: number) { return this.call<GraphData>({ op: "ego", account, hops, maxNodes }); }
  overview(topN?: number) { return this.call<GraphData>({ op: "overview", topN }); }
  stats(account: string, t: number) { return this.call<AccountStats>({ op: "stats", account, t }); }
  private fcache = new Map<number, Promise<FeatureTable>>();
  features(t: number) { let p = this.fcache.get(t); if (!p) this.fcache.set(t, (p = this.call<FeatureTable>({ op: "features", t }))); return p; }
  paths(account: string, t: number) { return this.call<FundPath[]>({ op: "paths", account, t }); }
  timeline(account: string, t: number) { return this.call<TimelineTx[]>({ op: "timeline", account, t }); }
  private bench: Promise<BenchResult> | null = null;
  benchmark() { return (this.bench ??= this.call<BenchResult>({ op: "benchmark" })); }
  destroy() { this.w.terminate(); }
}
