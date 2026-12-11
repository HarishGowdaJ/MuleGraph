/** Thin client for the FastAPI backend via the Worker proxy (/api/v1/*). Throws ApiError with the HTTP status. */
export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }
async function ok(r: Response) {
  if (r.ok) return r;
  let msg = `backend ${r.status}`; try { const j = await r.clone().json(); msg = typeof j.detail === "string" ? j.detail : j.error ?? msg; } catch { /* not json */ }
  throw new ApiError(r.status, msg);
}
export const apiJson = async <T,>(path: string, init?: RequestInit): Promise<T> => (await ok(await fetch("/api/v1" + path, init))).json();
export const apiText = async (path: string): Promise<string> => (await ok(await fetch("/api/v1" + path))).text();
export const postJson = <T,>(path: string, body: unknown) => apiJson<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
export interface ServerAlerts { total: number; modelVersion: string; ids: string[] }
export async function fetchServerAlerts(runId: string): Promise<ServerAlerts> {
  await postJson("/pipeline/run", { run_id: runId, model: "E1" });
  fetch(`/api/v1/pipeline/metrics?run_id=${runId}`).catch(() => { /* warm the benchmark in the background */ });
  const a = await apiJson<{ items: { alert_id: string; model_version: string }[]; total: number }>(`/alerts?run_id=${runId}&page_size=200`);
  return { total: a.total, modelVersion: a.items[0]?.model_version ?? "E1", ids: a.items.map((x) => x.alert_id) };
}

/** The backend benchmark takes up to ~3 minutes the first time: it answers 202 while computing, so poll until the result is ready. */
export async function pollMetrics<T = never>(runId: string, alive: () => boolean, tries = 120): Promise<T> {
  for (let k = 0; k < tries && alive(); k++) {
    const r = await fetch(`/api/v1/pipeline/metrics?run_id=${runId}`);
    if (r.status === 200) return r.json();
    if (r.status !== 202) throw new ApiError(r.status, `backend ${r.status}`);
    await new Promise((res) => setTimeout(res, 3000));
  }
  throw new ApiError(504, "benchmark did not finish in time");
}
