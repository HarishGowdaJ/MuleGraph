import { useEffect, useState } from "react";
import { DECISIONS, listCases, type CaseDecision, type CaseSummary } from "../lib/caseFile";

const NAMES: Record<string, string> = { funnel: "Funnel", chain: "Layering chain", smurf: "Split & reconverge", cycle: "Cyclic wash" };
const ORDER: CaseDecision[] = ["escalate", "more_evidence", "close"];

/** Recorded analyst decisions: shared via the backend when it is up, otherwise this browser's. */
export default function CaseQueue({ refresh, onOpen }: { refresh: number; onOpen: (caseId: string) => void }) {
  const [d, setD] = useState<{ items: CaseSummary[]; shared: boolean } | null>(null);
  useEffect(() => { let on = true; listCases().then((x) => on && setD(x)); return () => { on = false; }; }, [refresh]);
  const by = new Map<string, Record<CaseDecision, number>>();
  for (const c of d?.items ?? []) { const r = by.get(c.pattern) ?? { escalate: 0, more_evidence: 0, close: 0 }; r[c.decision]++; by.set(c.pattern, r); }
  return (
    <div className="card live-queue">
      <div className="live-alerts-head"><h2>Case queue</h2><span className="mono dim" style={{ fontSize: ".66rem" }}>{!d ? "loading…" : d.shared ? "shared · backend" : "this browser only"}</span></div>
      {!d?.items.length ? <div className="live-empty mono">No decisions recorded yet. Open an alert, run the agent, record a decision.</div> : (<>
        <div className="q-stats">{[...by].map(([p, r]) => { const n = r.escalate + r.more_evidence + r.close; return (
          <div key={p} className="q-stat"><div className="mono q-p">{NAMES[p] ?? p} · {n}</div>
            <div className="q-bar">{ORDER.map((k) => r[k] ? <i key={k} className={k} style={{ flex: r[k] }} title={`${DECISIONS[k].label}: ${r[k]}`} /> : null)}</div>
            <div className="mono q-l">{ORDER.map((k) => `${r[k]} ${k === "more_evidence" ? "more evidence" : k}`).join(" · ")}</div></div>); })}</div>
        <div className="tbl-wrap"><table className="tbl"><thead><tr><th>case</th><th>decision</th><th>analyst</th><th>when (UTC)</th><th /></tr></thead>
          <tbody>{d.items.slice(0, 12).map((c) => (
            <tr key={c.case_id}><td className="mono"><button className="linkish" onClick={() => onOpen(c.case_id)}>{NAMES[c.pattern] ?? c.pattern} · {c.hub}</button></td>
              <td><span className={`chip q-${c.decision}`}>{DECISIONS[c.decision]?.label ?? c.decision}</span></td><td className="mono">{c.analyst || "—"}</td>
              <td className="mono">{c.decided_at.slice(5, 16).replace("T", " ")}</td><td className="mono dim">{c.shared ? (c.seal_ok ? `v${c.version} ✓ seal` : `v${c.version} seal ✗`) : "local"}</td></tr>))}</tbody></table></div>
        <p className="note mono">Analyst outcomes per pattern show where the detector produces useful alerts and where it mostly creates work. They are not used to retrain anything automatically.</p>
      </>)}
    </div>
  );
}
