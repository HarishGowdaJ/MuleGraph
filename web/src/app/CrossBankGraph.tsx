import { useMemo, useState } from "react";

export interface GraphEvidenceTx {
  tx_id: string;
  bank_id: string;
  channel: string;
  direction: string;
  source_account: string;
  destination_account: string;
  amount_inr: number;
  timestamp: string;
  local_flag?: string | null;
}

export interface CrossBankNode {
  id: string;
  node_type: "bank" | "identity" | "account" | "transaction" | "channel" | string;
  label: string;
  bank_id?: string | null;
  channel?: string | null;
  pseudo_id?: string | null;
  amount_inr?: number | null;
  timestamp?: string | null;
  suspicious: boolean;
  degree: number;
  evidence_transactions: GraphEvidenceTx[];
  evidence_count: number;
}

export interface CrossBankEdge {
  source: string;
  target: string;
  edge_type: string;
  relation: "OBSERVED" | "INFERRED" | string;
  channel?: string | null;
  amount_inr?: number | null;
  label: string;
}

const NODE_COLORS: Record<string, string> = {
  bank: "#10b981",
  identity: "#8b5cf6",
  account: "#00f0ff",
  transaction: "#ff3b5c",
  channel: "#ff9f1c",
};

const COL_X: Record<string, number> = {
  bank: 95,
  identity: 270,
  account: 470,
  transaction: 700,
  channel: 915,
};

const COL_TITLE: Record<string, string> = {
  bank: "BANKS",
  identity: "PSEUDO IDS",
  account: "ACCOUNTS",
  transaction: "TRANSACTIONS",
  channel: "CHANNELS",
};

export function CrossBankGraph({ nodes, edges }: { nodes: CrossBankNode[]; edges: CrossBankEdge[] }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showTxNodes, setShowTxNodes] = useState<boolean>(true);

  const visibleNodes = useMemo(
    () => (showTxNodes ? nodes : nodes.filter((n) => n.node_type !== "transaction")),
    [nodes, showTxNodes]
  );

  const visibleIds = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);

  const visibleEdges = useMemo(() => {
    if (showTxNodes) return edges;
    // When transaction nodes are hidden, show direct bank/identity/account relationships
    return edges.filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target));
  }, [edges, showTxNodes, visibleIds]);

  const layout = useMemo(() => {
    const grouped: Record<string, CrossBankNode[]> = {
      bank: [],
      identity: [],
      account: [],
      transaction: [],
      channel: [],
    };
    for (const n of visibleNodes) {
      (grouped[n.node_type] ?? grouped.account).push(n);
    }
    const maxRows = Math.max(1, ...Object.values(grouped).map((arr) => Math.min(arr.length, 22)));
    const height = Math.max(420, 86 + maxRows * 26);
    const pos = new Map<string, { x: number; y: number }>();

    for (const [kind, list] of Object.entries(grouped)) {
      const capped = list.slice(0, 22);
      const x = COL_X[kind] ?? 470;
      const span = height - 90;
      const step = capped.length > 1 ? span / (capped.length - 1) : 0;
      capped.forEach((n, idx) => {
        const y = capped.length === 1 ? height / 2 : 56 + idx * step;
        pos.set(n.id, { x, y });
      });
    }
    return { pos, height };
  }, [visibleNodes]);

  const selectedNode = useMemo(
    () => visibleNodes.find((n) => n.id === selectedId) ?? visibleNodes.find((n) => n.node_type === "identity") ?? visibleNodes[0] ?? null,
    [visibleNodes, selectedId]
  );

  const connectedEdges = useMemo(
    () => (selectedNode ? edges.filter((e) => e.source === selectedNode.id || e.target === selectedNode.id) : []),
    [edges, selectedNode]
  );

  if (!nodes.length) {
    return (
      <div className="empty card">
        <p className="mono">Run the live cross-bank investigation to inspect the multi-channel transaction graph.</p>
      </div>
    );
  }

  return (
    <div className="cbk-graph-wrap">
      <div className="cbk-svg-box">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 14px", borderBottom: "1px solid var(--border)", gap: 10, flexWrap: "wrap" }}>
          <div className="chip-row" style={{ fontSize: ".66rem" }}>
            {Object.entries(NODE_COLORS).map(([k, col]) => (
              <span key={k} className="mono" style={{ display: "inline-flex", alignItems: "center", gap: 5, color: "var(--text-2)" }}>
                <i style={{ width: 8, height: 8, borderRadius: "50%", background: col, display: "inline-block" }} />
                {k}
              </span>
            ))}
          </div>
          <label className="mono" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: ".68rem", color: "var(--text-2)", cursor: "pointer" }}>
            <input type="checkbox" checked={showTxNodes} onChange={(e) => setShowTxNodes(e.target.checked)} />
            Show transaction nodes
          </label>
        </div>

        <svg viewBox={`0 0 1020 ${layout.height}`} role="img" aria-label="Cross-bank multi-channel transaction graph">
          {Object.entries(COL_X).map(([kind, x]) => {
            if (!showTxNodes && kind === "transaction") return null;
            return (
              <text key={kind} x={x} y={24} fill="#8492a8" fontSize="10" textAnchor="middle" fontFamily="JetBrains Mono, monospace">
                {COL_TITLE[kind]}
              </text>
            );
          })}

          {visibleEdges.map((e, idx) => {
            const p1 = layout.pos.get(e.source);
            const p2 = layout.pos.get(e.target);
            if (!p1 || !p2) return null;
            const active = selectedNode && (e.source === selectedNode.id || e.target === selectedNode.id);
            const inferred = e.relation === "INFERRED";
            return (
              <line
                key={`${e.source}-${e.target}-${idx}`}
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={inferred ? "#a78bfa" : active ? "#00f0ff" : "#38bdf8"}
                strokeOpacity={active ? 0.85 : 0.28}
                strokeWidth={active ? 1.8 : 1.0}
                strokeDasharray={inferred ? "5 4" : undefined}
              />
            );
          })}

          {visibleNodes.map((n) => {
            const p = layout.pos.get(n.id);
            if (!p) return null;
            const col = NODE_COLORS[n.node_type] ?? "#94a3b8";
            const isSel = selectedNode?.id === n.id;
            return (
              <g key={n.id} style={{ cursor: "pointer" }} onClick={() => setSelectedId(n.id)}>
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={isSel ? 9 : n.node_type === "bank" || n.node_type === "identity" ? 7.5 : 5.5}
                  fill="#090e18"
                  stroke={isSel ? "#ffffff" : col}
                  strokeWidth={isSel ? 2.5 : 1.8}
                />
                <text
                  x={p.x + 11}
                  y={p.y + 3.5}
                  fill={isSel ? "#ffffff" : "#cbd5e1"}
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {n.label.length > 16 ? `${n.label.slice(0, 15)}…` : n.label}
                </text>
              </g>
            );
          })}
        </svg>

        <div style={{ padding: "8px 14px", borderTop: "1px solid var(--border)", display: "flex", justifyContent: "space-between", fontSize: ".66rem", color: "var(--text-3)" }} className="mono">
          <span>Solid lines: OBSERVED transactions · Dashed violet lines: INFERRED PSI identity links</span>
          <span>Click any node to inspect evidence</span>
        </div>
      </div>

      <div className="cbk-inspector">
        {selectedNode ? (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <div>
                <div className="lbl mono">SELECTED NODE · {selectedNode.node_type.toUpperCase()}</div>
                <h3 style={{ fontSize: "1.05rem" }}>{selectedNode.label}</h3>
              </div>
              <span className={`cbk-badge ${selectedNode.suspicious ? "bad" : "ok"}`}>
                deg {selectedNode.degree}
              </span>
            </div>

            <div className="cbk-kv">
              <div><span>Bank</span><b>{selectedNode.bank_id ?? "CROSS-BANK"}</b></div>
              <div><span>Pseudo ID</span><b>{selectedNode.pseudo_id ?? (selectedNode.node_type === "identity" ? selectedNode.id : "—")}</b></div>
              <div><span>Channel</span><b>{selectedNode.channel ?? "MULTI"}</b></div>
              <div><span>Evidence Count</span><b>{selectedNode.evidence_count}</b></div>
            </div>

            <div>
              <div className="lbl mono">GRAPH RELATIONSHIPS ({connectedEdges.length})</div>
              <div className="cbk-ev-list">
                {connectedEdges.slice(0, 6).map((e, i) => (
                  <div key={i} className="cbk-ev-item mono">
                    <span>{e.source} <b>{e.edge_type}</b> {e.target}</span>
                    <span style={{ color: e.relation === "INFERRED" ? "#c4b5fd" : "#6ee7b7", fontSize: ".64rem" }}>
                      {e.relation}{e.amount_inr ? ` · ₹${e.amount_inr.toLocaleString("en-IN")}` : ""}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <div className="lbl mono">SYNTHETIC TRANSACTION EVIDENCE ({selectedNode.evidence_transactions.length})</div>
              {selectedNode.evidence_transactions.length === 0 ? (
                <p className="mono" style={{ fontSize: ".72rem", color: "var(--text-3)" }}>No direct transactions on this node.</p>
              ) : (
                <div className="cbk-ev-list">
                  {selectedNode.evidence_transactions.slice(0, 8).map((tx) => (
                    <div key={tx.tx_id} className="cbk-ev-item mono">
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                        <b>{tx.tx_id}</b>
                        <span style={{ color: "var(--cyan)" }}>₹{tx.amount_inr.toLocaleString("en-IN")}</span>
                      </div>
                      <span style={{ color: "var(--text-2)" }}>
                        {tx.source_account} → {tx.destination_account} ({tx.channel})
                      </span>
                      <span style={{ color: "var(--text-3)", fontSize: ".62rem" }}>
                        {tx.timestamp}{tx.local_flag ? ` · ${tx.local_flag}` : ""}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
