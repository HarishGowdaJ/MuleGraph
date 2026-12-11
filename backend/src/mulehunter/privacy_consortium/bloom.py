"""Probabilistic Bloom Filter for fast consortium token membership screening.

Positive Bloom Filter hits are probabilistic (subject to configurable false-positive
rate) and MUST always be verified against the authoritative ConsortiumRegistry.
"""
from __future__ import annotations

import hashlib
import math
import time
from typing import Any


class ConsortiumBloomFilter:
    """Space-efficient bit-array Bloom Filter using double hashing (SHA-256 + BLAKE2b)."""

    def __init__(self, expected_items: int = 10_000, false_positive_rate: float = 0.005) -> None:
        if expected_items < 1 or not (0.0 < false_positive_rate < 1.0):
            raise ValueError("Invalid Bloom Filter parameters")
        self.expected_items = expected_items
        self.target_fp_rate = false_positive_rate
        # Optimal bit size m and hash count k
        m = int(math.ceil(-(expected_items * math.log(false_positive_rate)) / (math.log(2) ** 2)))
        k = max(1, int(round((m / expected_items) * math.log(2))))
        self.bit_size = max(64, m)
        self.hash_count = k
        self._bits = bytearray((self.bit_size + 7) // 8)
        self.item_count = 0

    def _positions(self, item: str) -> list[int]:
        raw = item.encode("utf-8")
        h1 = int.from_bytes(hashlib.sha256(raw).digest()[:8], "big")
        h2 = int.from_bytes(hashlib.blake2b(raw, digest_size=8).digest(), "big") or 1
        return [(h1 + i * h2) % self.bit_size for i in range(self.hash_count)]

    def add(self, token: str) -> None:
        for pos in self._positions(token):
            self._bits[pos >> 3] |= 1 << (pos & 7)
        self.item_count += 1

    def might_contain(self, token: str) -> tuple[bool, float]:
        """Return (maybe_present, lookup_latency_ms). False is guaranteed absent; True requires registry check."""
        t0 = time.perf_counter()
        present = all((self._bits[pos >> 3] & (1 << (pos & 7))) != 0 for pos in self._positions(token))
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 4)
        return present, latency_ms

    def estimated_fp_rate(self) -> float:
        """Current theoretical false-positive probability given inserted item_count."""
        if self.item_count == 0:
            return 0.0
        exp_term = math.exp(-(self.hash_count * self.item_count) / self.bit_size)
        return round((1.0 - exp_term) ** self.hash_count, 6)

    def stats(self) -> dict[str, Any]:
        return {
            "bit_size": self.bit_size,
            "hash_count": self.hash_count,
            "item_count": self.item_count,
            "target_fp_rate": self.target_fp_rate,
            "estimated_fp_rate": self.estimated_fp_rate(),
            "note": "Bloom Filter hit is probabilistic only — authoritative registry verification is mandatory.",
        }
