import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { GenerateRequest, IngestResult } from "../../shared/types";
import type { InMsg, OutMsg } from "../lib/ingest.worker";
import { GraphClient } from "../lib/graphClient";
import type { InitInfo } from "../lib/graph.worker";
import { ApiError, apiText, fetchServerAlerts, postJson, type ServerAlerts } from "../lib/api";
import { useEngine } from "../lib/backend";

interface Ctx { run: IngestResult | null; busy: boolean; error: string | null; generate: (r: GenerateRequest) => Promise<void>; upload: (f: File) => Promise<void>; clear: () => void; downloadCsv: () => void; canDownload: boolean; graph: GraphClient | null; graphInfo: InitInfo | null; graphState: "none" | "loading" | "ready" | "lost"; restore: () => void; computedBy: "backend" | "browser" | null; serverAlerts: ServerAlerts | null }
const C = createContext<Ctx>(null!);
export const useRun = () => useContext(C);
const KEY = "mulehunter.run", REQ = "mulehunter.req";
function saveReq(r: GenerateRequest | null) { try { r ? sessionStorage.setItem(REQ, JSON.stringify(r)) : sessionStorage.removeItem(REQ); } catch { /* ignore */ } }
function loadReq(): GenerateRequest | null { try { return JSON.parse(sessionStorage.getItem(REQ) ?? "null"); } catch { return null; } }

function load(): IngestResult | null { try { return JSON.parse(sessionStorage.getItem(KEY) ?? "null"); } catch { return null; } }
function save(r: IngestResult | null) { try { r ? sessionStorage.setItem(KEY, JSON.stringify(r)) : sessionStorage.removeItem(KEY); } catch { /* storage unavailable */ } }

export function RunProvider({ children }: { children: ReactNode }) {
  const [run, setRun] = useState<IngestResult | null>(load);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const csvRef = useRef<string | null>(null);
  const engine = useEngine();
  const [computedBy, setComputedBy] = useState<"backend" | "browser" | null>(null);
  const [serverAlerts, setServerAlerts] = useState<ServerAlerts | null>(null);
  const [graph, setGraph] = useState<GraphClient | null>(null);
  const [graphInfo, setGraphInfo] = useState<InitInfo | null>(null);
  const [graphState, setGraphState] = useState<"none" | "loading" | "ready" | "lost">(() => (load() ? "lost" : "none"));
  const graphRef = useRef<GraphClient | null>(null);
  useEffect(() => () => graphRef.current?.destroy(), []);

  const feedGraph = useCallback((csv: string) => {
    graphRef.current?.destroy(); const g = new GraphClient(); graphRef.current = g; setGraph(null); setGraphInfo(null); setGraphState("loading");
    g.init(csv).then((info) => { if (graphRef.current !== g) return; setGraph(g); setGraphInfo(info); setGraphState("ready"); }).catch(() => setGraphState("lost"));
  }, []);

  const exec = useCallback((msg: InMsg) => new Promise<void>((resolve) => {
    setBusy(true); setError(null);
    const w = new Worker(new URL("../lib/ingest.worker.ts", import.meta.url), { type: "module" });
    const minDelay = new Promise((r) => setTimeout(r, 900)); // let the progress animation read
    w.onmessage = async (e: MessageEvent<OutMsg>) => {
      await minDelay; w.terminate();
      if (e.data.ok) { setComputedBy("browser"); setServerAlerts(null); csvRef.current = e.data.csv; setRun(e.data.result); save(e.data.result); feedGraph(e.data.csv); } else setError(e.data.error);
      setBusy(false); resolve();
    };
    w.onerror = async () => { await minDelay; w.terminate(); setError("Ingestion worker failed."); setBusy(false); resolve(); };
    w.postMessage(msg);
  }), [feedGraph]);

  /** Try the FastAPI backend; returns true when handled (success or a validation error), false to fall back to the in-browser engine. */
  const viaBackend = useCallback(async (make: () => Promise<IngestResult>) => {
    if (engine !== "backend") return false;
    setBusy(true); setError(null);
    try {
      const minDelay = new Promise((r) => setTimeout(r, 900)); const result = await make(); const csv = await apiText(`/runs/${result.runId}/csv`); await minDelay;
      csvRef.current = csv; setRun(result); save(result); setComputedBy("backend"); setServerAlerts(null); feedGraph(csv); setBusy(false);
      fetchServerAlerts(result.runId).then(setServerAlerts).catch(() => setServerAlerts(null));
      return true;
    } catch (e) { setBusy(false); if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 429) { setError(e.message); return true; } return false; }
  }, [engine, feedGraph]);
  const generate = useCallback(async (req: GenerateRequest) => { saveReq(req); if (await viaBackend(() => postJson<IngestResult>("/ingest/generate", req))) return; if (req.difficulty === "hard") { setError("Hard mode needs the backend, which is not reachable right now."); return; } await exec({ kind: "generate", req }); }, [exec, viaBackend]);
  const upload = useCallback(async (f: File) => {
    if (f.size <= 9_000_000 && await viaBackend(async () => { const fd = new FormData(); fd.append("file", f); const r = await fetch("/api/v1/ingest/upload", { method: "POST", body: fd }); if (!r.ok) { let m = `backend ${r.status}`; try { const j = await r.json(); m = j.detail ?? j.error ?? m; } catch { /* */ } throw new ApiError(r.status, m); } return r.json(); })) return;
    await exec({ kind: "upload", text: await f.text() });
  }, [exec, viaBackend]);
  const clear = useCallback(() => { setRun(null); csvRef.current = null; save(null); saveReq(null); setError(null); graphRef.current?.destroy(); graphRef.current = null; setGraph(null); setGraphInfo(null); setGraphState("none"); setComputedBy(null); setServerAlerts(null); }, []);
  const restore = useCallback(() => { const r = loadReq(); if (r && run?.source === "generated") void generate(r); }, [generate, run]);
  const downloadCsv = useCallback(() => {
    if (!csvRef.current || !run) return;
    const url = URL.createObjectURL(new Blob([csvRef.current], { type: "text/csv" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `${run.runId}.csv` }); a.click(); URL.revokeObjectURL(url);
  }, [run]);
  return <C.Provider value={{ run, busy, error, generate, upload, clear, downloadCsv, canDownload: !!csvRef.current, graph, graphInfo, graphState, restore, computedBy, serverAlerts }}>{children}</C.Provider>;
}
