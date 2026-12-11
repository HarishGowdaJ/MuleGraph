"""Cross-Bank Privacy-Preserving Mule Consortium.

Provides HMAC-SHA256 pseudonymous tokenization with key rotation, probabilistic
Bloom Filter membership screening, Ed25519-signed risk attestations, and an
isolated (currently unimplemented) zero-knowledge threshold proof interface.

Trust assumption: Banks holding the versioned consortium HMAC key can link
matching pseudonymous tokens within consortium scope. Tokens are pseudonymous
and linkable — NOT zero-knowledge or fully anonymous.
"""

from .workflow import ConsortiumService, get_consortium_service

__all__ = ["ConsortiumService", "get_consortium_service"]
