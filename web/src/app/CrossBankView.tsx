import { useCallback, useEffect, useState, type FormEvent } from "react";
import { apiJson, postJson } from "../lib/api";
import { CrossBankGraph, type CrossBankEdge, type CrossBankNode } from "./CrossBankGraph";
import "../styles/cross_bank.css";

interface OverviewData {
  has_run: boolean;
  case_id?: string | null;
  participating_banks: number;
  transactions_analysed: number;
  cross_bank_identity_matches: number;
  suspicious_transaction_patterns: number;
  active_investigation_cases: number;
  blockchain_audit_events: number;
  combined_risk_score: number;
  risk_band?: string;
  human_review_status: string;
}

interface BankItem {
  bank_id: string;
  bank_name: string;
  channels: string[];
  status: string;
  transaction_count: number;
  incoming_count: number;
  outgoing_count: number;
  channel_counts: Record<string, number>;
  total_volume_inr: number;
  local_identity_count: number;
  local_account_count: number;
  local_risk_indicators: string[];
  risk_contribution: number;
  last_sync: string;
}

interface MatchItem {
  pseudo_id: string;
  banks_matched: string[];
  accounts_by_bank: Record<string, string[]>;
  protocol: string;
  cryptographic_tag: string;
  match_confidence: string;
}

interface PatternItem {
  pattern_id: string;
  pattern_type: string;
  title: string;
  severity: string;
  pseudo_ids: string[];
  banks_involved: string[];
  channels_involved: string[];
  sequence_label: string;
  observed_count: number;
  inferred_count: number;
  total_amount_inr: number;
  summary: string;
  hops: Array<{
    step: number;
    bank_id: string;
    channel: string;
    relation_type: string;
    source: string;
    target: string;
    amount_inr: number | null;
    timestamp: string;
    tx_id?: string | null;
    evidence_note: string;
  }>;
}

interface RiskAssessment {
  combined_score: number;
  normalized_score: number;
  risk_band: string;
  weights: Record<string, number>;
  components: Record<string, number>;
  bank_contributions: Record<
    string,
    {
      bank_name: string;
      local_score: number;
      share_pct: number;
      weighted_contribution: number;
      flagged_events: number;
      drivers: string[];
    }
  >;
  detection_indicators: string[];
  risk_explanation: string;
  disclaimer: string;
}

interface AuthRequest {
  request_id: string;
  case_id: string;
  requesting_bank: string;
  receiving_bank: string;
  purpose: string;
  identity_refs: string[];
  status: "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | string;
  tx_hash: string;
  evidence_hash: string;
  created_at: string;
  updated_at: string;
  decision_by?: string | null;
  decision_notes?: string;
}

interface AuditEvent {
  block_index: number;
  tx_type: string;
  actor_bank: string;
  tx_hash: string;
  evidence_hash: string;
  block_hash: string;
  timestamp: string;
  metadata: Record<string, unknown>;
}

interface BlockchainAudit {
  network_status: string;
  fabric_status: string;
  mode_label: string;
  integrity: { valid: boolean; blocks_checked: number; reason: string };
  requests: AuthRequest[];
  audit_events: AuditEvent[];
  event_count: number;
  on_chain_privacy: string;
}

interface AgentOutput {
  case_id: string;
  generation_mode: string;
  llm_provider?: string | null;
  llm_model?: string | null;
  matched_identity_references: string[];
  involved_banks: string[];
  transaction_channels: string[];
  suspicious_sequences: Array<{
    pattern_id: string;
    sequence: string;
    severity: string;
    observed_tx: number;
    inferred_links: number;
    total_amount_inr: number;
    summary: string;
  }>;
  why_flagged: string;
  missing_evidence: string[];
  recommended_actions: string[];
  risk_score: number;
  risk_band: string;
  evidence_references: {
    flagged_tx_ids?: string[];
    identity_refs?: string[];
    approved_request_ids?: string[];
    latest_tx_hash?: string;
    latest_evidence_hash?: string;
  };
  human_review_status: string;
  automated_enforcement: string;
}

interface PhaseStatus {
  phase: number;
  key: string;
  title: string;
  status: string;
  duration_ms: number;
  summary: string;
}

const PHASE_TEMPLATE = [
  "Bank Initialization",
  "Transaction Ingestion",
  "Privacy-Preserving PAN Matching",
  "Multi-Channel Detection",
  "Transaction Graph Analysis",
  "Collaborative Risk Scoring",
  "Blockchain Authorization & Audit",
  "AI Investigation Agent & Report",
];

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function CrossBankView() {
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [banks, setBanks] = useState<BankItem[]>([]);
  const [matches, setMatches] = useState<MatchItem[]>([]);
  const [matchStats, setMatchStats] = useState<Record<string, unknown>>({});
  const [patterns, setPatterns] = useState<PatternItem[]>([]);
  const [primarySeq, setPrimarySeq] = useState("UPI → ATM → CASH DEPOSIT → IMPS → WALLET");
  const [graphNodes, setGraphNodes] = useState<CrossBankNode[]>([]);
  const [graphEdges, setGraphEdges] = useState<CrossBankEdge[]>([]);
  const [graphMetrics, setGraphMetrics] = useState<Record<string, number>>({});
  const [risk, setRisk] = useState<RiskAssessment | null>(null);
  const [audit, setAudit] = useState<BlockchainAudit | null>(null);
  const [agent, setAgent] = useState<AgentOutput | null>(null);
  const [report, setReport] = useState<{ markdown?: string; case_id?: string } | null>(null);

  const [phases, setPhases] = useState<PhaseStatus[]>([]);
  const [running, setRunning] = useState(false);
  const [activePhase, setActivePhase] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const [selectedPattern, setSelectedPattern] = useState<string>("PAT-XBK-001");

  // Authorization request creation form
  const [reqFrom, setReqFrom] = useState("BANK_A");
  const [reqTo, setReqTo] = useState("BANK_B");
  const [reqPurpose, setReqPurpose] = useState("Correlate ATM cash-out & CDM deposit logs for matched MH-ID references");
  const [authBusy, setAuthBusy] = useState(false);

  const loadAllFromBackend = useCallback(async () => {
    try {
      setError(null);
      const [ov, bk, mt, gr, rk, au, rep] = await Promise.all([
        apiJson<OverviewData>("/cross-bank/overview"),
        apiJson<{ has_run: boolean; items: BankItem[] }>("/cross-bank/banks"),
        apiJson<{ has_run: boolean; items: MatchItem[]; stats: Record<string, unknown> }>("/cross-bank/matches"),
        apiJson<{
          has_run: boolean;
          detection: { patterns: PatternItem[]; primary_sequence?: string };
          metrics: Record<string, number>;
          graph: { nodes: CrossBankNode[]; edges: CrossBankEdge[] };
        }>("/cross-bank/transaction-graph"),
        apiJson<{ has_run: boolean; assessment: RiskAssessment | null }>("/cross-bank/risk-assessment"),
        apiJson<BlockchainAudit>("/cross-bank/blockchain/audit"),
        apiJson<{ has_run: boolean; agent_output: AgentOutput | null; report: { markdown?: string; case_id?: string } | null }>(
          "/cross-bank/investigation-report"
        ),
      ]);
      setOverview(ov);
      setBanks(bk.items ?? []);
      setMatches(mt.items ?? []);
      setMatchStats(mt.stats ?? {});
      setPatterns(gr.detection?.patterns ?? []);
      if (gr.detection?.primary_sequence) setPrimarySeq(gr.detection.primary_sequence);
      setGraphMetrics(gr.metrics ?? {});
      setGraphNodes(gr.graph?.nodes ?? []);
      setGraphEdges(gr.graph?.edges ?? []);
      setRisk(rk.assessment ?? null);
      setAudit(au);
      setAgent(rep.agent_output ?? null);
      setReport(rep.report ?? null);
      if (gr.detection?.patterns?.[0]?.pattern_id) {
        setSelectedPattern(gr.detection.patterns[0].pattern_id);
      }
    } catch (e) {
      setError(
        `Backend API unavailable (${e instanceof Error ? e.message : String(e)}). Ensure FastAPI is running on :8080 and web/.dev.vars matches MULEHUNTER_BACKEND_TOKEN.`
      );
    }
  }, []);

  useEffect(() => {
    void loadAllFromBackend();
  }, [loadAllFromBackend]);

  const applyFullState = useCallback((st: Record<string, unknown>) => {
    const ov = st.overview as OverviewData;
    const bk = st.banks as BankItem[];
    const mt = st.matches as { items: MatchItem[]; stats: Record<string, unknown> };
    const dt = st.detection as { patterns: PatternItem[]; primary_sequence?: string };
    const tg = st.transaction_graph as { metrics: Record<string, number>; graph: { nodes: CrossBankNode[]; edges: CrossBankEdge[] } };
    const rk = st.risk_assessment as RiskAssessment;
    const au = st.blockchain_audit as BlockchainAudit;
    const ag = st.agent_output as AgentOutput;
    const rp = st.report as { markdown?: string; case_id?: string };
    const ph = (st.phases as PhaseStatus[]) ?? [];

    setOverview(ov);
    setBanks(bk ?? []);
    setMatches(mt?.items ?? []);
    setMatchStats(mt?.stats ?? {});
    setPatterns(dt?.patterns ?? []);
    if (dt?.primary_sequence) setPrimarySeq(dt.primary_sequence);
    setGraphMetrics(tg?.metrics ?? {});
    setGraphNodes(tg?.graph?.nodes ?? []);
    setGraphEdges(tg?.graph?.edges ?? []);
    setRisk(rk ?? null);
    setAudit(au ?? null);
    setAgent(ag ?? null);
    setReport(rp ?? null);
    setPhases(ph);
    if (dt?.patterns?.[0]?.pattern_id) {
      setSelectedPattern(dt.patterns[0].pattern_id);
    }
  }, []);

  const runLiveInvestigation = async () => {
    setRunning(true);
    setError(null);
    setPhases([]);
    setActivePhase(1);
    try {
      // Stream real phase completions from backend SSE endpoint
      const resp = await fetch("/api/v1/cross-bank/run-stream?seed=42&auto_approve=true");
      if (!resp.ok || !resp.body) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let completed = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() ?? "";
        for (const chunk of chunks) {
          const lines = chunk.split("\n");
          const evLine = lines.find((l) => l.startsWith("event:"));
          const dataLine = lines.find((l) => l.startsWith("data:"));
          if (!evLine || !dataLine) continue;
          const evType = evLine.slice(6).trim();
          const payload = JSON.parse(dataLine.slice(5).trim());
          if (evType === "phase") {
            const p = payload as PhaseStatus;
            setPhases((prev) => [...prev.filter((x) => x.phase !== p.phase), p]);
            setActivePhase(Math.min(8, p.phase + 1));
          } else if (evType === "complete") {
            applyFullState(payload);
            completed = true;
          }
        }
      }

      if (!completed) {
        await loadAllFromBackend();
      }
    } catch {
      // Fallback to direct POST execution on the same backend engine
      try {
        const full = await postJson<Record<string, unknown>>("/cross-bank/run-investigation", {
          seed: 42,
          auto_approve: true,
          use_llm: true,
        });
        applyFullState(full);
      } catch (err2) {
        setError(
          `Failed to execute backend investigation (${err2 instanceof Error ? err2.message : String(err2)}).`
        );
      }
    } finally {
      setRunning(false);
      setActivePhase(0);
    }
  };

  const handleCreateRequest = async (e: FormEvent) => {
    e.preventDefault();
    if (reqFrom === reqTo) {
      setError("Requesting bank and receiving bank must be different.");
      return;
    }
    setAuthBusy(true);
    setError(null);
    try {
      const res = await postJson<{ audit: BlockchainAudit }>("/cross-bank/authorization/request", {
        requesting_bank: reqFrom,
        receiving_bank: reqTo,
        purpose: reqPurpose,
      });
      setAudit(res.audit);
      setOverview((prev) => (prev ? { ...prev, blockchain_audit_events: res.audit.event_count } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleDecision = async (action: "approve" | "reject", req: AuthRequest) => {
    setAuthBusy(true);
    setError(null);
    try {
      const res = await postJson<{ audit: BlockchainAudit }>(`/cross-bank/authorization/${action}`, {
        request_id: req.request_id,
        bank_id: req.receiving_bank,
        actor: `${req.receiving_bank.toLowerCase()}_compliance`,
        notes:
          action === "approve"
            ? "Approved scoped inter-bank metadata disclosure."
            : "Rejected: requires additional supervisory justification.",
      });
      setAudit(res.audit);
      setOverview((prev) => (prev ? { ...prev, blockchain_audit_events: res.audit.event_count } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const currentPattern = patterns.find((p) => p.pattern_id === selectedPattern) ?? patterns[0] ?? null;

  return (
    <div className="view cbk-page">
      {/* Header + Main Action Button */}
      <div className="cbk-head">
        <div>
          <div className="kicker">Cross-Bank Consortium · Privacy-Preserving & Blockchain-Audited</div>
          <h1>CROSS-BANK INTELLIGENCE NETWORK</h1>
          <p className="lead" style={{ fontSize: ".96rem" }}>
            Collaborative multi-channel money-mule detection across Bank A, Bank B, and Bank C using Blinded DH-OPRF /
            Commutative DH-PSI identity matching, NetworkX multi-channel graph analysis, and a tamper-evident
            permissioned authorization ledger.
          </p>
        </div>
        <div className="cbk-actions">
          <button className="btn btn-primary" disabled={running} onClick={runLiveInvestigation}>
            {running ? (
              <>
                <span className="spin" />
                Running Phase {activePhase || 1}/8…
              </>
            ) : (
              "RUN LIVE CROSS-BANK INVESTIGATION"
            )}
          </button>
          <button className="btn btn-ghost" disabled={running} onClick={loadAllFromBackend}>
            Refresh Backend State
          </button>
        </div>
      </div>

      <div className="cbk-note mono">
        <b>REAL BACKEND EXECUTION:</b> Both this page and <code>python -m cross_bank_intelligence.demo_runner</code>{" "}
        run the exact same Python engine. Synthetic data only — scores prioritize analyst review, never guilt.
      </div>

      {error && <div className="alert-err mono">✗ {error}</div>}

      {/* Live 8-Phase Progress Strip */}
      {(running || phases.length > 0) && (
        <div className="card">
          <div className="lbl mono">BACKEND WORKFLOW EXECUTION PROGRESS</div>
          <div className="cbk-progress-list">
            {PHASE_TEMPLATE.map((title, idx) => {
              const pNum = idx + 1;
              const done = phases.find((p) => p.phase === pNum);
              const isRun = running && activePhase === pNum;
              return (
                <div key={title} className={`cbk-step ${done ? "done" : isRun ? "running" : ""}`}>
                  <div className="cbk-step-top">
                    <span>PHASE 0{pNum}</span>
                    <span>{done ? `${done.duration_ms} ms ✓` : isRun ? "RUNNING…" : "QUEUED"}</span>
                  </div>
                  <b>{title}</b>
                  {done && <span style={{ color: "var(--text-3)", fontSize: ".68rem" }}>{done.summary}</span>}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* A. NETWORK OVERVIEW */}
      <section style={{ padding: 0 }}>
        <div className="lbl mono">A · NETWORK OVERVIEW (LIVE BACKEND COUNTERS)</div>
        <div className="cbk-tiles-6">
          <div className="tile">
            <div className="tile-num">{overview?.participating_banks ?? 3}</div>
            <div className="tile-l">Participating banks</div>
          </div>
          <div className="tile">
            <div className="tile-num">{overview?.transactions_analysed ?? 0}</div>
            <div className="tile-l">Transactions analysed</div>
          </div>
          <div className="tile">
            <div className="tile-num" style={{ color: "var(--violet)" }}>
              {overview?.cross_bank_identity_matches ?? 0}
            </div>
            <div className="tile-l">Cross-bank identity matches</div>
          </div>
          <div className="tile">
            <div className="tile-num" style={{ color: "var(--amber)" }}>
              {overview?.suspicious_transaction_patterns ?? 0}
            </div>
            <div className="tile-l">Suspicious patterns</div>
          </div>
          <div className="tile">
            <div className="tile-num">{overview?.active_investigation_cases ?? 0}</div>
            <div className="tile-l">Active investigation cases</div>
          </div>
          <div className="tile">
            <div className="tile-num" style={{ color: "var(--emerald)" }}>
              {overview?.blockchain_audit_events ?? audit?.event_count ?? 0}
            </div>
            <div className="tile-l">Blockchain audit events</div>
          </div>
        </div>
      </section>

      {/* B. PARTICIPATING BANKS */}
      <section style={{ padding: 0 }}>
        <div className="lbl mono">B · PARTICIPATING BANKS (ISOLATED ENCLAVES)</div>
        {banks.length === 0 ? (
          <div className="card mono" style={{ color: "var(--text-3)", fontSize: ".8rem" }}>
            Click <b>RUN LIVE CROSS-BANK INVESTIGATION</b> to ingest independent datasets from Bank A, Bank B, and Bank C.
          </div>
        ) : (
          <div className="cbk-bank-grid">
            {banks.map((b) => (
              <div key={b.bank_id} className="card cbk-bank-card">
                <div className="cbk-bank-top">
                  <div>
                    <div className="lbl mono">{b.bank_id}</div>
                    <h2 style={{ margin: 0 }}>{b.bank_name}</h2>
                  </div>
                  <span className="cbk-badge ok">{b.status}</span>
                </div>

                <div className="chip-row">
                  {b.channels.map((ch) => (
                    <span key={ch} className="tag">
                      {ch}: {b.channel_counts[ch] ?? 0}
                    </span>
                  ))}
                </div>

                <div className="cbk-kv">
                  <div>
                    <span>Transactions</span>
                    <b>{b.transaction_count}</b>
                  </div>
                  <div>
                    <span>Risk contribution</span>
                    <b style={{ color: "var(--crimson)" }}>{b.risk_contribution.toFixed(2)}</b>
                  </div>
                  {b.bank_id === "BANK_A" && (
                    <>
                      <div>
                        <span>Incoming UPI</span>
                        <b>{b.incoming_count}</b>
                      </div>
                      <div>
                        <span>Outgoing UPI</span>
                        <b>{b.outgoing_count}</b>
                      </div>
                    </>
                  )}
                  {b.bank_id === "BANK_B" && (
                    <>
                      <div>
                        <span>ATM withdrawals</span>
                        <b>{b.channel_counts.ATM ?? 0}</b>
                      </div>
                      <div>
                        <span>Cash deposits</span>
                        <b>{b.channel_counts.CASH_DEPOSIT ?? 0}</b>
                      </div>
                    </>
                  )}
                  {b.bank_id === "BANK_C" && (
                    <>
                      <div>
                        <span>IMPS transfers</span>
                        <b>{b.channel_counts.IMPS ?? 0}</b>
                      </div>
                      <div>
                        <span>Digital wallet tx</span>
                        <b>{b.channel_counts.WALLET ?? 0}</b>
                      </div>
                    </>
                  )}
                </div>

                <div>
                  <div className="lbl mono">LOCAL RISK INDICATORS</div>
                  <div className="chip-row">
                    {b.local_risk_indicators.map((ind) => (
                      <span key={ind} className="cbk-badge warn">
                        {ind}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="mono" style={{ fontSize: ".64rem", color: "var(--text-3)" }}>
                  Last sync: {b.last_sync}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* C. SECURE IDENTITY MATCHING (PSI / OPRF) */}
      <section className="card" style={{ display: "grid", gap: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
          <div>
            <div className="lbl mono">C · PRIVACY-PRESERVING PAN MATCHING</div>
            <h2>SECURE IDENTITY MATCHING</h2>
            <p className="sub" style={{ marginBottom: 0 }}>
              Original PAN identifiers remain strictly inside each bank enclave. Matching uses Blinded Diffie-Hellman OPRF
              and Commutative DH-PSI over RFC 3526 2048-bit MODP; only pseudonymous references are revealed.
            </p>
          </div>
          <span className="cbk-badge ok">
            RAW PAN EXCHANGE: {String(matchStats.raw_pan_exchange ?? "DISABLED")}
          </span>
        </div>

        <div className="cbk-kv" style={{ gridTemplateColumns: "repeat(4, minmax(0, 1fr))" }}>
          <div>
            <span>Protocol Status</span>
            <b>{String(matchStats.protocol_status ?? "IDLE")}</b>
          </div>
          <div>
            <span>Identities Processed</span>
            <b>{String(matchStats.identities_processed ?? 0)}</b>
          </div>
          <div>
            <span>OPRF Self-Check</span>
            <b style={{ color: "var(--emerald)" }}>{String(matchStats.oprf_blinding_self_check ?? "—")}</b>
          </div>
          <div>
            <span>Completion Status</span>
            <b>{String(matchStats.completion_status ?? "IDLE")}</b>
          </div>
        </div>

        {matchStats.execution_mode ? (
          <div className="cbk-warn mono">
            <b>DISCLOSURE:</b> {String(matchStats.execution_mode)} · {String(matchStats.protocol ?? "")}
          </div>
        ) : null}

        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Pseudonymous Ref</th>
                <th>Matched Banks</th>
                <th>Local Account References</th>
                <th>Cryptographic Intersection Tag</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {matches.length === 0 ? (
                <tr>
                  <td colSpan={5} className="mono" style={{ color: "var(--text-3)" }}>
                    No PSI matches loaded yet.
                  </td>
                </tr>
              ) : (
                matches.map((m) => (
                  <tr key={m.pseudo_id}>
                    <td className="mono" style={{ color: "var(--cyan)", fontWeight: 700 }}>
                      {m.pseudo_id}
                    </td>
                    <td>{m.banks_matched.join(", ")}</td>
                    <td className="mono">
                      {Object.entries(m.accounts_by_bank)
                        .map(([b, accs]) => `${b}: ${accs.join(", ")}`)
                        .join(" · ")}
                    </td>
                    <td className="mono">{m.cryptographic_tag}</td>
                    <td>
                      <span className="cbk-badge ok">{m.match_confidence}</span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* D. MULTI-CHANNEL INTELLIGENCE & TRANSACTION GRAPH */}
      <section className="card" style={{ display: "grid", gap: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
          <div>
            <div className="lbl mono">D · MULTI-CHANNEL INTELLIGENCE & NETWORKX GRAPH</div>
            <h2>CROSS-BANK FLOW & TRANSACTION GRAPH</h2>
          </div>
          <div className="chip-row mono" style={{ fontSize: ".7rem" }}>
            <span className="tag">Nodes: {graphMetrics.nodes_detected ?? 0}</span>
            <span className="tag">Edges: {graphMetrics.edges_detected ?? 0}</span>
            <span className="tag">Components: {graphMetrics.connected_components ?? 0}</span>
            <span className="tag">Clusters: {graphMetrics.suspicious_clusters_count ?? 0}</span>
          </div>
        </div>

        <div className="cbk-seq">
          {primarySeq.split("→").map((ch, idx, arr) => (
            <span key={ch + idx} style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <span className="cbk-seq-node">{ch.trim()}</span>
              {idx < arr.length - 1 && <span className="cbk-seq-arrow">→</span>}
            </span>
          ))}
        </div>

        <CrossBankGraph nodes={graphNodes} edges={graphEdges} />

        {patterns.length > 0 && (
          <div style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <div className="lbl mono">DETECTED PATTERNS (OBSERVED VS INFERRED HOPS)</div>
              <div className="chip-row">
                {patterns.map((p) => (
                  <button
                    key={p.pattern_id}
                    className={`tag chip-btn ${currentPattern?.pattern_id === p.pattern_id ? "on" : ""}`}
                    onClick={() => setSelectedPattern(p.pattern_id)}
                  >
                    {p.pattern_id} · {p.sequence_label}
                  </button>
                ))}
              </div>
            </div>

            {currentPattern && (
              <div className="tbl-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Step</th>
                      <th>Relation</th>
                      <th>Bank</th>
                      <th>Channel</th>
                      <th>Source → Target</th>
                      <th>Amount (INR)</th>
                      <th>Timestamp / Evidence</th>
                    </tr>
                  </thead>
                  <tbody>
                    {currentPattern.hops.map((h) => (
                      <tr key={h.step}>
                        <td className="mono">{h.step}</td>
                        <td>
                          <span className={`cbk-badge ${h.relation_type === "OBSERVED" ? "obs" : "inf"}`}>
                            {h.relation_type}
                          </span>
                        </td>
                        <td className="mono">{h.bank_id}</td>
                        <td className="mono">{h.channel}</td>
                        <td className="mono">
                          {h.source} → {h.target}
                        </td>
                        <td className="mono r">
                          {h.amount_inr !== null ? `₹${h.amount_inr.toLocaleString("en-IN")}` : "— (identity link)"}
                        </td>
                        <td>
                          <span className="mono" style={{ color: "var(--text-3)" }}>
                            {h.tx_id ? `${h.tx_id} · ` : ""}
                          </span>
                          {h.evidence_note}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {/* E. COLLABORATIVE RISK ASSESSMENT */}
      <section className="card" style={{ display: "grid", gap: 14 }}>
        <div>
          <div className="lbl mono">E · EXPLAINABLE COLLABORATIVE RISK SCORING</div>
          <h2>COLLABORATIVE RISK ASSESSMENT</h2>
        </div>

        {!risk ? (
          <p className="mono" style={{ color: "var(--text-3)", fontSize: ".8rem" }}>
            Run investigation to compute collaborative payment, withdrawal, and graph risk scores.
          </p>
        ) : (
          <>
            <div className="cbk-risk-grid">
              <div className="cbk-score-box">
                <div className="lbl mono">COMBINED SCORE</div>
                <div
                  className="cbk-score-num"
                  style={{
                    color:
                      risk.risk_band === "HIGH"
                        ? "var(--crimson)"
                        : risk.risk_band === "MEDIUM"
                          ? "var(--amber)"
                          : "var(--emerald)",
                  }}
                >
                  {risk.combined_score.toFixed(2)}
                </div>
                <div className="mono" style={{ fontSize: ".74rem", color: "var(--text-2)" }}>
                  out of 100 · Band: <b>{risk.risk_band}</b>
                </div>
              </div>

              <div style={{ display: "grid", gap: 10 }}>
                <div className="cbk-bar-row">
                  <span>Payment Behaviour ({(risk.weights.payment_behaviour * 100).toFixed(0)}%)</span>
                  <div className="cbk-bar-track">
                    <div className="cbk-bar-fill" style={{ width: `${risk.components.payment_behaviour}%` }} />
                  </div>
                  <b className="mono">{risk.components.payment_behaviour.toFixed(1)}</b>
                </div>
                <div className="cbk-bar-row">
                  <span>Withdrawal Behaviour ({(risk.weights.withdrawal_behaviour * 100).toFixed(0)}%)</span>
                  <div className="cbk-bar-track">
                    <div className="cbk-bar-fill" style={{ width: `${risk.components.withdrawal_behaviour}%` }} />
                  </div>
                  <b className="mono">{risk.components.withdrawal_behaviour.toFixed(1)}</b>
                </div>
                <div className="cbk-bar-row">
                  <span>Graph Risk ({(risk.weights.graph_relationship_risk * 100).toFixed(0)}%)</span>
                  <div className="cbk-bar-track">
                    <div className="cbk-bar-fill" style={{ width: `${risk.components.graph_relationship_risk}%` }} />
                  </div>
                  <b className="mono">{risk.components.graph_relationship_risk.toFixed(1)}</b>
                </div>

                <div className="cbk-bank-grid" style={{ marginTop: 6 }}>
                  {Object.entries(risk.bank_contributions).map(([bid, bc]) => (
                    <div key={bid} style={{ padding: 10, borderRadius: 10, border: "1px solid var(--border)", background: "rgba(2,6,14,.5)" }}>
                      <div className="lbl mono">{bc.bank_name} CONTRIBUTION</div>
                      <b className="mono" style={{ color: "var(--cyan)" }}>
                        {bc.weighted_contribution.toFixed(2)} ({bc.share_pct}%)
                      </b>
                      <div style={{ fontSize: ".68rem", color: "var(--text-3)", marginTop: 4 }}>
                        {bc.drivers.join(" · ")}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="cbk-note">{risk.risk_explanation}</div>
            <ul className="cbk-list">
              {risk.detection_indicators.map((ind) => (
                <li key={ind}>{ind}</li>
              ))}
            </ul>
            <p className="mono" style={{ fontSize: ".68rem", color: "var(--text-3)" }}>
              ⚠ {risk.disclaimer}
            </p>
          </>
        )}
      </section>

      {/* F. BLOCKCHAIN TRUST & AUTHORIZATION */}
      <section className="card" style={{ display: "grid", gap: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
          <div>
            <div className="lbl mono">F · PERMISSIONED AUDIT & REQUEST WORKFLOW</div>
            <h2>BLOCKCHAIN TRUST & AUTHORIZATION</h2>
            <p className="sub" style={{ marginBottom: 0 }}>
              {audit?.mode_label ?? "Simulated Local Permissioned Ledger (SHA-256 + Ed25519)"} · {audit?.on_chain_privacy ?? "HASH_ONLY"}
            </p>
          </div>
          <div className="chip-row">
            <span className={`cbk-badge ${audit?.integrity?.valid ? "ok" : "bad"}`}>
              CHAIN INTEGRITY: {audit?.integrity?.valid ? "VERIFIED" : "TAMPERED"} ({audit?.integrity?.blocks_checked ?? 0} blocks)
            </span>
          </div>
        </div>

        <div className="cbk-warn mono">
          <b>LEDGER DISCLOSURE:</b> {audit?.fabric_status ?? "Hyperledger Fabric is not deployed locally; running local hash-linked ledger simulator with Fabric-compatible smart-contract methods."}
        </div>

        {/* Create new information request */}
        <form onSubmit={handleCreateRequest} className="cbk-form-row">
          <label className="field" style={{ marginBottom: 0 }}>
            <span className="lbl mono">Requesting Bank</span>
            <select className="inp" value={reqFrom} onChange={(e) => setReqFrom(e.target.value)}>
              <option value="BANK_A">Bank A</option>
              <option value="BANK_B">Bank B</option>
              <option value="BANK_C">Bank C</option>
            </select>
          </label>
          <label className="field" style={{ marginBottom: 0 }}>
            <span className="lbl mono">Requested Bank</span>
            <select className="inp" value={reqTo} onChange={(e) => setReqTo(e.target.value)}>
              <option value="BANK_B">Bank B</option>
              <option value="BANK_C">Bank C</option>
              <option value="BANK_A">Bank A</option>
            </select>
          </label>
          <label className="field" style={{ marginBottom: 0 }}>
            <span className="lbl mono">Request Purpose</span>
            <input className="inp" value={reqPurpose} onChange={(e) => setReqPurpose(e.target.value)} required minLength={5} />
          </label>
          <button type="submit" className="btn btn-ghost" disabled={authBusy}>
            Create Info Request
          </button>
        </form>

        {/* Authorization Requests Table */}
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Request ID</th>
                <th>From → To</th>
                <th>Purpose</th>
                <th>Status</th>
                <th>Tx Hash / Evidence Hash</th>
                <th>Timestamp</th>
                <th>Receiving Bank Decision</th>
              </tr>
            </thead>
            <tbody>
              {(audit?.requests ?? []).length === 0 ? (
                <tr>
                  <td colSpan={7} className="mono" style={{ color: "var(--text-3)" }}>
                    No authorization requests recorded yet.
                  </td>
                </tr>
              ) : (
                (audit?.requests ?? []).map((r) => (
                  <tr key={r.request_id}>
                    <td className="mono" style={{ color: "var(--cyan)" }}>
                      {r.request_id}
                    </td>
                    <td className="mono">
                      {r.requesting_bank} → {r.receiving_bank}
                    </td>
                    <td style={{ whiteSpace: "normal", minWidth: 200 }}>{r.purpose}</td>
                    <td>
                      <span
                        className={`cbk-badge ${
                          r.status === "APPROVED" ? "ok" : r.status === "REJECTED" ? "bad" : "warn"
                        }`}
                      >
                        {r.status}
                      </span>
                    </td>
                    <td className="mono" style={{ fontSize: ".66rem" }}>
                      <div>tx: {r.tx_hash.slice(0, 18)}…</div>
                      <div style={{ color: "var(--text-3)" }}>ev: {r.evidence_hash.slice(0, 18)}…</div>
                    </td>
                    <td className="mono" style={{ fontSize: ".66rem" }}>
                      {r.updated_at}
                    </td>
                    <td>
                      {r.status === "PENDING_APPROVAL" ? (
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            className="cbk-btn-sm approve"
                            disabled={authBusy}
                            onClick={() => handleDecision("approve", r)}
                          >
                            Approve
                          </button>
                          <button
                            className="cbk-btn-sm reject"
                            disabled={authBusy}
                            onClick={() => handleDecision("reject", r)}
                          >
                            Reject
                          </button>
                        </div>
                      ) : (
                        <span className="mono" style={{ fontSize: ".66rem", color: "var(--text-3)" }}>
                          {r.decision_by ?? r.status}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Audit Event History */}
        <div>
          <div className="lbl mono">AUDIT EVENT HISTORY ({audit?.audit_events?.length ?? 0} BLOCKS)</div>
          <div className="tbl-wrap" style={{ maxHeight: 260 }}>
            <table className="tbl">
              <thead>
                <tr>
                  <th>Block</th>
                  <th>Event Type</th>
                  <th>Actor Bank</th>
                  <th>Tx Hash</th>
                  <th>Evidence Hash</th>
                  <th>Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {(audit?.audit_events ?? []).map((ev) => (
                  <tr key={ev.block_hash}>
                    <td className="mono">#{ev.block_index}</td>
                    <td className="mono" style={{ color: "var(--cyan)" }}>
                      {ev.tx_type}
                    </td>
                    <td className="mono">{ev.actor_bank}</td>
                    <td className="mono">{ev.tx_hash.slice(0, 20)}…</td>
                    <td className="mono">{ev.evidence_hash.slice(0, 20)}…</td>
                    <td className="mono">{ev.timestamp}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* G. AI INVESTIGATION AGENT & REPORT */}
      <section className="card" style={{ display: "grid", gap: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
          <div>
            <div className="lbl mono">G · CASE SYNTHESIS & EXPORT</div>
            <h2>AI INVESTIGATION AGENT</h2>
          </div>
          {agent && (
            <div className="chip-row">
              <span className="cbk-badge ok">{agent.generation_mode}</span>
              <span className="cbk-badge warn">{agent.human_review_status}</span>
            </div>
          )}
        </div>

        {!agent ? (
          <p className="mono" style={{ color: "var(--text-3)", fontSize: ".8rem" }}>
            Run investigation to generate the structured cross-bank intelligence report.
          </p>
        ) : (
          <>
            <div className="cbk-kv" style={{ gridTemplateColumns: "repeat(4, minmax(0, 1fr))" }}>
              <div>
                <span>Case ID</span>
                <b style={{ color: "var(--cyan)" }}>{agent.case_id}</b>
              </div>
              <div>
                <span>Matched Identities</span>
                <b>{agent.matched_identity_references.join(", ")}</b>
              </div>
              <div>
                <span>Involved Banks</span>
                <b>{agent.involved_banks.join(", ")}</b>
              </div>
              <div>
                <span>Channels</span>
                <b>{agent.transaction_channels.join(", ")}</b>
              </div>
            </div>

            <div className="cbk-note">{agent.why_flagged}</div>

            <div className="cbk-grid-2">
              <div style={{ padding: 14, borderRadius: 12, border: "1px solid var(--border)", background: "rgba(2,6,14,.55)" }}>
                <div className="lbl mono">MISSING EVIDENCE TO REQUEST</div>
                <ul className="cbk-list">
                  {agent.missing_evidence.map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                </ul>
              </div>
              <div style={{ padding: 14, borderRadius: 12, border: "1px solid var(--border)", background: "rgba(2,6,14,.55)" }}>
                <div className="lbl mono">RECOMMENDED AUTHORIZED INVESTIGATION STEPS</div>
                <ul className="cbk-list">
                  {agent.recommended_actions.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
              <span className="mono" style={{ fontSize: ".72rem", color: "var(--text-3)" }}>
                {agent.automated_enforcement}
              </span>
              <div className="chip-row">
                {report?.markdown && (
                  <button
                    className="btn btn-ghost sm"
                    onClick={() => downloadFile(`${agent.case_id}_report.md`, report.markdown ?? "", "text/markdown")}
                  >
                    Export Report (.md)
                  </button>
                )}
                <button
                  className="btn btn-ghost sm"
                  onClick={() =>
                    downloadFile(`${agent.case_id}_report.json`, JSON.stringify(report ?? agent, null, 2), "application/json")
                  }
                >
                  Export Report (.json)
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
