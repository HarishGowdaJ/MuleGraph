"""Cross-bank multi-channel transaction graph engine using NetworkX.

Connects banks, pseudonymous identities (MH-ID-*), accounts, transactions,
and payment channels, and extracts connected components, suspicious clusters,
and inspectable node/edge evidence for the frontend visualization.
"""
from __future__ import annotations

from typing import Any

import networkx as nx

from .models import BankTransaction, IdentityMatch


def build_cross_bank_graph(
    transactions: list[BankTransaction],
    matches: list[IdentityMatch],
    account_to_pseudo: dict[str, list[str]],
    detection: dict[str, Any],
) -> dict[str, Any]:
    """Build a NetworkX MultiDiGraph and extract clusters + UI graph payload."""
    G = nx.MultiDiGraph()
    flagged_tx_ids = set(detection.get("flagged_tx_ids", []))
    matched_accounts = set(account_to_pseudo.keys())

    # Bank nodes
    bank_labels = {"BANK_A": "Bank A", "BANK_B": "Bank B", "BANK_C": "Bank C"}
    for bid, label in bank_labels.items():
        G.add_node(bid, node_type="bank", label=label, bank_id=bid, suspicious=True)

    # Pseudonymous identity nodes (MH-ID-*)
    for m in matches:
        G.add_node(
            m.pseudo_id,
            node_type="identity",
            label=m.pseudo_id,
            banks=m.banks_matched,
            protocol=m.protocol,
            suspicious=True,
        )
        for bid, accts in m.accounts_by_bank.items():
            for acct in accts:
                G.add_node(
                    acct,
                    node_type="account",
                    label=acct,
                    bank_id=bid,
                    pseudo_id=m.pseudo_id,
                    suspicious=True,
                )
                G.add_edge(
                    m.pseudo_id,
                    acct,
                    edge_type="ASSOCIATED_WITH",
                    relation="INFERRED",
                    label="ASSOCIATED_WITH",
                )
                G.add_edge(
                    acct,
                    bid,
                    edge_type="ASSOCIATED_WITH",
                    relation="OBSERVED",
                    label="HELD_AT",
                )

    # Channel nodes
    for ch in sorted({tx.channel for tx in transactions}):
        ch_id = f"CH:{ch}"
        G.add_node(ch_id, node_type="channel", label=ch, channel=ch, suspicious=ch in {"UPI", "ATM", "CASH_DEPOSIT", "IMPS", "WALLET"})

    # Transaction + Account nodes and directed edges
    tx_by_node: dict[str, list[dict[str, Any]]] = {}

    def _record_evidence(node_id: str, tx: BankTransaction) -> None:
        tx_by_node.setdefault(node_id, []).append(
            {
                "tx_id": tx.tx_id,
                "bank_id": tx.bank_id,
                "channel": tx.channel,
                "direction": tx.direction,
                "source_account": tx.source_account,
                "destination_account": tx.destination_account,
                "amount_inr": tx.amount_inr,
                "timestamp": tx.timestamp,
                "local_flag": tx.local_flag,
            }
        )

    for tx in transactions:
        is_flagged = tx.tx_id in flagged_tx_ids or tx.local_flag is not None
        for acct in (tx.source_account, tx.destination_account):
            if acct not in G:
                G.add_node(
                    acct,
                    node_type="account",
                    label=acct,
                    bank_id=tx.bank_id,
                    pseudo_id=(account_to_pseudo.get(acct) or [None])[0],
                    suspicious=(acct in matched_accounts) or is_flagged,
                )
            _record_evidence(acct, tx)

        G.add_node(
            tx.tx_id,
            node_type="transaction",
            label=tx.tx_id,
            bank_id=tx.bank_id,
            channel=tx.channel,
            amount_inr=tx.amount_inr,
            timestamp=tx.timestamp,
            suspicious=is_flagged,
        )
        _record_evidence(tx.tx_id, tx)
        _record_evidence(f"CH:{tx.channel}", tx)
        _record_evidence(tx.bank_id, tx)
        for pid in account_to_pseudo.get(tx.source_account, []) + account_to_pseudo.get(tx.destination_account, []):
            _record_evidence(pid, tx)

        out_edge = "WITHDRAWN_THROUGH" if tx.channel == "ATM" else "TRANSFERRED_TO"
        G.add_edge(
            tx.source_account,
            tx.tx_id,
            edge_type=out_edge,
            relation="OBSERVED",
            channel=tx.channel,
            amount_inr=tx.amount_inr,
            label=out_edge,
        )
        G.add_edge(
            tx.tx_id,
            tx.destination_account,
            edge_type="RECEIVED_FROM",
            relation="OBSERVED",
            channel=tx.channel,
            amount_inr=tx.amount_inr,
            label="RECEIVED_FROM",
        )
        G.add_edge(
            tx.tx_id,
            f"CH:{tx.channel}",
            edge_type="WITHDRAWN_THROUGH" if tx.channel == "ATM" else "ASSOCIATED_WITH",
            relation="OBSERVED",
            label="CHANNEL",
        )

    # Undirected connected components on the full NetworkX graph
    undirected = G.to_undirected()
    components = sorted(nx.connected_components(undirected), key=len, reverse=True)

    # Identify suspicious clusters (components containing matched identities or >=2 flagged transactions)
    suspicious_clusters: list[dict[str, Any]] = []
    for idx, comp in enumerate(components, start=1):
        comp_identities = sorted(n for n in comp if G.nodes[n].get("node_type") == "identity")
        comp_flagged_tx = sorted(
            n for n in comp if G.nodes[n].get("node_type") == "transaction" and G.nodes[n].get("suspicious")
        )
        comp_banks = sorted(
            {
                G.nodes[n].get("bank_id")
                for n in comp
                if G.nodes[n].get("bank_id") in {"BANK_A", "BANK_B", "BANK_C"}
            }
        )
        if comp_identities or len(comp_flagged_tx) >= 2:
            suspicious_clusters.append(
                {
                    "cluster_id": f"CLU-{idx:02d}",
                    "node_count": len(comp),
                    "identity_refs": comp_identities,
                    "banks_spanned": comp_banks,
                    "flagged_transactions": len(comp_flagged_tx),
                    "cross_bank": len(comp_banks) > 1,
                }
            )

    # Build a focused interactive subgraph for the UI (all banks, identities, channels, matched accounts, and flagged tx + immediate neighbors)
    focus_nodes: set[str] = set()
    for n, attrs in G.nodes(data=True):
        nt = attrs.get("node_type")
        if nt in {"bank", "identity", "channel"} or attrs.get("suspicious"):
            focus_nodes.add(n)
    # Include immediate counterparties of flagged transactions so fan-in senders & wallet exits appear
    for n in list(focus_nodes):
        if G.nodes[n].get("node_type") == "transaction":
            for nbr in set(G.predecessors(n)) | set(G.successors(n)):
                focus_nodes.add(nbr)

    ui_nodes: list[dict[str, Any]] = []
    for nid in sorted(focus_nodes):
        attrs = dict(G.nodes[nid])
        ev = tx_by_node.get(nid, [])
        ui_nodes.append(
            {
                "id": nid,
                "node_type": attrs.get("node_type", "unknown"),
                "label": attrs.get("label", nid),
                "bank_id": attrs.get("bank_id"),
                "channel": attrs.get("channel"),
                "pseudo_id": attrs.get("pseudo_id"),
                "amount_inr": attrs.get("amount_inr"),
                "timestamp": attrs.get("timestamp"),
                "suspicious": bool(attrs.get("suspicious", False)),
                "degree": int(G.degree(nid)),
                "evidence_transactions": ev[:25],
                "evidence_count": len(ev),
            }
        )

    ui_edges: list[dict[str, Any]] = []
    for u, v, data in G.edges(data=True):
        if u in focus_nodes and v in focus_nodes:
            ui_edges.append(
                {
                    "source": u,
                    "target": v,
                    "edge_type": data.get("edge_type", "ASSOCIATED_WITH"),
                    "relation": data.get("relation", "OBSERVED"),
                    "channel": data.get("channel"),
                    "amount_inr": data.get("amount_inr"),
                    "label": data.get("label", ""),
                }
            )

    # Cross-bank relationship count: identity bridges + cross-bank counterparty refs
    cross_bank_links = sum(1 for e in ui_edges if e["relation"] == "INFERRED") + sum(
        1 for tx in transactions if tx.counterparty_bank and tx.counterparty_bank != tx.bank_id
    )

    return {
        "metrics": {
            "nodes_detected": G.number_of_nodes(),
            "edges_detected": G.number_of_edges(),
            "connected_components": len(components),
            "suspicious_clusters_count": len(suspicious_clusters),
            "cross_bank_relationships": cross_bank_links,
            "focus_subgraph_nodes": len(ui_nodes),
            "focus_subgraph_edges": len(ui_edges),
        },
        "suspicious_clusters": suspicious_clusters,
        "related_sequences": [
            {
                "pattern_id": p["pattern_id"],
                "sequence_label": p["sequence_label"],
                "observed_count": p["observed_count"],
                "inferred_count": p["inferred_count"],
                "total_amount_inr": p["total_amount_inr"],
            }
            for p in detection.get("patterns", [])
        ],
        "graph": {
            "nodes": ui_nodes,
            "edges": ui_edges,
        },
    }
