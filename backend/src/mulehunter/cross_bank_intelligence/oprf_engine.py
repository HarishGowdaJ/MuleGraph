"""Real Blinded Diffie-Hellman OPRF & Commutative DH-PSI over RFC 3526 Group 14 (2048-bit MODP).

Mathematically:
  - Safe prime p = 2q + 1 (RFC 3526 2048-bit MODP Group 14), where q is prime.
  - Hash-to-subgroup H_G(x): maps arbitrary string x into the order-q subgroup G_q
    via domain-separated SHA-512 expansion followed by squaring modulo p.
  - Blinded DH-OPRF:
      Client blinds g = H_G(x) as u = g^r mod p (r in Z_q^*),
      Server evaluates v = u^k mod p (k in Z_q^*),
      Client unblinds w = v^(r^-1 mod q) mod p == H_G(x)^k mod p.
  - Commutative DH-PSI (Meadows / Huberman-Franklin-Hogg):
      Party A raises its set to k_A, Party B raises its set to k_B and raises
      A's elements to k_B, Party A raises B's elements to k_A. Matches occur
      iff H_G(x)^(k_A * k_B) == H_G(y)^(k_B * k_A) (mod p).

Note on deployment mode: The cryptographic operations (2048-bit prime-order
subgroup arithmetic, blinding/unblinding, commutative exponentiation) are real;
the three bank parties are executed locally inside this Python process.
"""
from __future__ import annotations

import hashlib
import secrets
from dataclasses import dataclass

# RFC 3526 Section 3 — 2048-bit MODP Group (Group 14) safe prime p = 2q + 1
_RFC3526_G14_HEX = (
    "FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD1"
    "29024E088A67CC74020BBEA63B139B22514A08798E3404DD"
    "EF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245"
    "E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7ED"
    "EE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3D"
    "C2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F"
    "83655D23DCA3AD961C62F356208552BB9ED529077096966D"
    "670C354E4ABC9804F1746C08CA18217C32905E462E36CE3B"
    "E39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9"
    "DE2BCBF6955817183995497CEA956AE515D2261898FA0510"
    "15728E5A8AACAA68FFFFFFFFFFFFFFFF"
)
PRIME_P = int(_RFC3526_G14_HEX, 16)
SUBGROUP_Q = (PRIME_P - 1) // 2
GROUP_BITS = 2048
_DOMAIN = b"MULEHUNTER-DH-OPRF-RFC3526-G14-V1|"


def hash_to_subgroup(value: str) -> int:
    """Deterministically map a string into the prime-order subgroup G_q of Z_p^*."""
    raw = value.strip().upper().encode("utf-8")
    counter = 0
    while True:
        blocks = []
        for idx in range(4):  # 4 * 64 bytes = 256 bytes = 2048 bits
            h = hashlib.sha512(_DOMAIN + counter.to_bytes(4, "big") + idx.to_bytes(1, "big") + raw).digest()
            blocks.append(h)
        candidate = int.from_bytes(b"".join(blocks), "big") % PRIME_P
        elem = pow(candidate, 2, PRIME_P)  # squaring projects into order-q quadratic residues
        if elem > 1:
            return elem
        counter += 1


def random_scalar() -> int:
    """Sample a secret scalar uniformly from [2, q - 1]."""
    return secrets.randbelow(SUBGROUP_Q - 2) + 2


def token_digest(element: int) -> str:
    """Compact non-reversible fingerprint of a subgroup element for audit display."""
    return hashlib.sha256(element.to_bytes(256, "big")).hexdigest()[:24]


@dataclass
class BlindedQuery:
    """Client-side blinded OPRF state."""

    blinding_factor: int
    blinded_element: int


class DHOPRFParty:
    """Single party capable of both OPRF evaluation and blinded client queries."""

    def __init__(self, party_id: str, secret_key: int | None = None) -> None:
        self.party_id = party_id
        self._secret_key = secret_key if secret_key is not None else random_scalar()

    def blind(self, value: str) -> BlindedQuery:
        g = hash_to_subgroup(value)
        r = random_scalar()
        return BlindedQuery(blinding_factor=r, blinded_element=pow(g, r, PRIME_P))

    def evaluate_blinded(self, blinded_element: int) -> int:
        if not (1 < blinded_element < PRIME_P - 1):
            raise ValueError("Invalid group element")
        return pow(blinded_element, self._secret_key, PRIME_P)

    def unblind(self, query: BlindedQuery, evaluated_element: int) -> int:
        r_inv = pow(query.blinding_factor, -1, SUBGROUP_Q)
        return pow(evaluated_element, r_inv, PRIME_P)

    def direct_evaluate(self, value: str) -> int:
        """Direct H_G(value)^k mod p for local self-verification against unblind()."""
        return pow(hash_to_subgroup(value), self._secret_key, PRIME_P)

    def exponentiate_set(self, values: list[str]) -> list[int]:
        """Raise each local identifier's subgroup element to this party's secret scalar."""
        return [pow(hash_to_subgroup(v), self._secret_key, PRIME_P) for v in values]

    def co_exponentiate(self, elements: list[int]) -> list[int]:
        """Raise peer-exponentiated subgroup elements to this party's secret scalar."""
        return [pow(e, self._secret_key, PRIME_P) for e in elements]
