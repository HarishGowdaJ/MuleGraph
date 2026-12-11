import { useEffect, useState } from "react";

export type EngineStatus = "checking" | "in-browser" | "backend" | "offline";
/** Reads /api/health once; the UI shows which engine is serving results. Views still fall back to in-browser engines. */
export function useEngine(): EngineStatus {
  const [s, setS] = useState<EngineStatus>("checking");
  useEffect(() => {
    const c = new AbortController();
    fetch("/api/health", { signal: c.signal }).then((r) => r.json()).then((d) => setS(d.engine === "backend" ? "backend" : "in-browser")).catch(() => { if (!c.signal.aborted) setS("offline"); });
    return () => c.abort();
  }, []);
  return s;
}
