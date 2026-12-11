"""HMAC-SHA256 pseudonymous consortium token generation.

Tokens are deterministic per key version:
    token = HMAC-SHA256(derived_versioned_key, normalized_identifier)

Important:
  - Tokens are pseudonymous and linkable within consortium scope.
  - They are NOT zero-knowledge proofs and NOT anonymous data.
  - Raw identifiers are never logged or returned in token objects.
"""
from __future__ import annotations

import hashlib
import hmac
import re
from dataclasses import dataclass

from .key_manager import ConsortiumKeyManager

_CLEAN_RE = re.compile(r"[^A-Z0-9@.]")


def normalize_identifier(identifier: str) -> str:
    """Consistently normalize a PAN or account identifier before HMAC tokenization."""
    cleaned = _CLEAN_RE.sub("", identifier.strip().upper())
    if len(cleaned) < 4:
        raise ValueError("Identifier too short after normalization")
    return cleaned


@dataclass(frozen=True)
class ConsortiumToken:
    """Versioned pseudonymous consortium token (contains no raw identifier)."""

    token: str
    key_version: str
    algorithm: str = "HMAC-SHA256"

    @property
    def qualified(self) -> str:
        return f"{self.key_version}:{self.token}"


def generate_consortium_token(
    identifier: str,
    key_manager: ConsortiumKeyManager,
    key_version: str | None = None,
) -> ConsortiumToken:
    """Generate HMAC-SHA256(CONSORTIUM_SECRET, normalized_identifier)."""
    norm = normalize_identifier(identifier)
    ver, key = key_manager.derive_versioned_hmac_key(key_version)
    digest = hmac.new(key, norm.encode("utf-8"), hashlib.sha256).hexdigest()
    return ConsortiumToken(token=digest, key_version=ver)
