// Cloudflare Worker: serves the SPA (static assets) and a thin, safe /api surface.
//  - /api/health         → liveness + whether a FastAPI backend is configured
//  - /api/v1/*           → reverse proxy to BACKEND_URL when configured, otherwise 503 so the UI falls back to its in-browser engines
// Heavy compute stays out of the Worker (free-plan 10 ms CPU limit): it runs in the browser or in the backend.
interface Env { BACKEND_URL?: string; BACKEND_TOKEN?: string }
const NOTICE = "Synthetic data only. Scores indicate anomalous patterns, not guilt. Human review required.";
const ALLOWED = new Set(["GET", "POST", "PUT", "DELETE"]);
const PATH_RE = /^\/api\/(v1|cross-bank)\/[A-Za-z0-9._~\-/]*$/; // no encoded slashes, no query smuggling in the path
const MAX_BODY = 10_000_000, TIMEOUT_MS = 25_000;

function backendBase(env: Env): URL | null {
  if (!env.BACKEND_URL) return null;
  try { const u = new URL(env.BACKEND_URL); return u.protocol === "https:" || u.hostname === "localhost" || u.hostname === "127.0.0.1" ? u : null; } catch { return null; }
}
const json = (data: unknown, status = 200, extra: HeadersInit = {}) => Response.json(data, { status, headers: { "cache-control": "no-store", "x-mulehunter-notice": NOTICE, ...extra } });

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url), { pathname } = url, base = backendBase(env);
    if (pathname === "/api/health") return json({ status: "ok", service: "mulehunter-web", backend: base ? "configured" : "not_configured", engine: base ? "backend" : "in-browser", notice: NOTICE, ts: new Date().toISOString() });

    if (pathname.startsWith("/api/v1/") || pathname.startsWith("/api/cross-bank/")) {
      if (!base) return json({ error: "backend_not_configured", engine: "in-browser", detail: "No FastAPI backend is attached; the UI uses its in-browser engines." }, 503);
      if (!ALLOWED.has(request.method)) return json({ error: "method_not_allowed" }, 405, { allow: [...ALLOWED].join(", ") });
      if (!PATH_RE.test(pathname) || pathname.includes("..") || pathname.includes("//")) return json({ error: "bad_path" }, 400);
      if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return json({ error: "payload_too_large" }, 413);
      const target = new URL(pathname + url.search, base); // host is always the configured backend
      const h = new Headers(); for (const k of ["content-type", "accept"]) { const v = request.headers.get(k); if (v) h.set(k, v); }
      const rid = crypto.randomUUID().replace(/-/g, "").slice(0, 16); h.set("x-request-id", rid);
      if (env.BACKEND_TOKEN) h.set("authorization", `Bearer ${env.BACKEND_TOKEN}`);
      try {
        const res = await fetch(target, { method: request.method, headers: h, body: request.method === "GET" ? undefined : request.body, signal: AbortSignal.timeout(url.pathname.includes("/investigate/") ? 70_000 : TIMEOUT_MS) });
        const out = new Headers(); for (const k of ["content-type", "content-disposition", "content-length"]) { const v = res.headers.get(k); if (v) out.set(k, v); }
        out.set("cache-control", "no-store"); out.set("x-mulehunter-engine", "backend"); out.set("x-request-id", rid);
        return new Response(res.body, { status: res.status, headers: out });
      } catch { return json({ error: "backend_unreachable" }, 502); }
    }
    if (pathname.startsWith("/api/")) return json({ error: "not_found" }, 404);
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
