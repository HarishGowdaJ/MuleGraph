"""RFC-6962-style domain-separated Merkle Tree implementation.

Leaf hash: SHA256(0x00 || canonical_event_bytes)
Node hash: SHA256(0x01 || left_hash || right_hash)

Supports arbitrary (odd and even) leaf counts, Merkle root computation,
inclusion proof generation, and inclusion proof verification.
"""
from __future__ import annotations

import hashlib
from typing import Any


def leaf_hash(canonical_event_bytes: bytes) -> bytes:
    return hashlib.sha256(b"\x00" + canonical_event_bytes).digest()


def node_hash(left: bytes, right: bytes) -> bytes:
    return hashlib.sha256(b"\x01" + left + right).digest()


def build_merkle_tree(leaves_bytes: list[bytes]) -> tuple[str, list[list[bytes]]]:
    """Build Merkle tree levels from canonical leaf bytes. Returns (root_hex, levels)."""
    if not leaves_bytes:
        raise ValueError("Cannot build Merkle tree from zero leaves")
    level = [leaf_hash(b) for b in leaves_bytes]
    levels: list[list[bytes]] = [level]
    while len(level) > 1:
        nxt: list[bytes] = []
        for i in range(0, len(level), 2):
            if i + 1 < len(level):
                nxt.append(node_hash(level[i], level[i + 1]))
            else:
                # Odd node promoted directly without duplicating (RFC-6962 style)
                nxt.append(level[i])
        level = nxt
        levels.append(level)
    return level[0].hex(), levels


def generate_inclusion_proof(leaves_bytes: list[bytes], index: int) -> dict[str, Any]:
    """Generate an inclusion proof for leaf at `index`."""
    if not (0 <= index < len(leaves_bytes)):
        raise IndexError("Leaf index out of range")
    root_hex, levels = build_merkle_tree(leaves_bytes)
    proof: list[dict[str, str]] = []
    idx = index
    for level in levels[:-1]:
        if idx % 2 == 0:
            if idx + 1 < len(level):
                proof.append({"position": "right", "hash": level[idx + 1].hex()})
        else:
            proof.append({"position": "left", "hash": level[idx - 1].hex()})
        idx //= 2
    return {
        "leaf_index": index,
        "leaf_count": len(leaves_bytes),
        "leaf_hash": levels[0][index].hex(),
        "merkle_root": root_hex,
        "audit_path": proof,
    }


def verify_inclusion_proof(
    canonical_event_bytes: bytes,
    proof: dict[str, Any],
    expected_root_hex: str,
) -> bool:
    """Verify a leaf's canonical bytes against an inclusion proof and anchored Merkle root."""
    cur = leaf_hash(canonical_event_bytes)
    if cur.hex() != proof.get("leaf_hash"):
        return False
    for step in proof.get("audit_path", []):
        sib = bytes.fromhex(step["hash"])
        if step["position"] == "right":
            cur = node_hash(cur, sib)
        elif step["position"] == "left":
            cur = node_hash(sib, cur)
        else:
            return False
    return cur.hex() == expected_root_hex
