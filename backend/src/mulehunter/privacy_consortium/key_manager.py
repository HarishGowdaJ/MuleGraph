"""Key management for the Cross-Bank Privacy Consortium.

Manages:
  1. Versioned HMAC-SHA256 consortium secret keys (loaded from env
     `MULEHUNTER_CONSORTIUM_SECRET` / `MULEHUNTER_CONSORTIUM_KEYS_JSON` or
     auto-generated in a 0600-protected local key file outside source control).
  2. Per-bank Ed25519 signing keypairs (with key IDs and rotation) used to
     digitally sign and verify cross-bank risk attestations.

Trust assumption:
  - Consortium banks share derived versioned HMAC keys to compute matching
    pseudonymous tokens. Therefore tokens are linkable within consortium scope.
  - Private signing keys are never exposed in logs or API responses.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
from pathlib import Path
from typing import Any

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey


def _secure_chmod_0600(path: Path) -> None:
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


class ConsortiumKeyManager:
    """Versioned HMAC secret + per-bank Ed25519 signing key manager."""

    def __init__(self, key_dir: Path | None = None) -> None:
        self.key_dir = key_dir
        self._hmac_keys: dict[str, bytes] = {}
        self._active_hmac_version: str = "v1"
        self._bank_signing_keys: dict[str, dict[str, Ed25519PrivateKey]] = {}
        self._active_bank_key_id: dict[str, str] = {}
        self._init_hmac_keys()
        self._init_bank_keys()

    def _init_hmac_keys(self) -> None:
        # 1. Check explicit multi-version JSON env var
        raw_json = os.environ.get("MULEHUNTER_CONSORTIUM_KEYS_JSON", "").strip()
        if raw_json:
            parsed = json.loads(raw_json)
            for ver, sec in parsed.items():
                self._hmac_keys[str(ver)] = str(sec).encode("utf-8")
            self._active_hmac_version = sorted(self._hmac_keys.keys())[-1]
            return

        # 2. Check single secret env var
        env_secret = os.environ.get("MULEHUNTER_CONSORTIUM_SECRET", "").strip()
        if env_secret:
            self._hmac_keys["v1"] = env_secret.encode("utf-8")
            self._active_hmac_version = "v1"
            return

        # 3. Local dev key file outside source control (0600 permissions)
        if self.key_dir is not None:
            self.key_dir.mkdir(parents=True, exist_ok=True)
            kf = self.key_dir / "consortium_hmac_keys.json"
            if kf.exists():
                data = json.loads(kf.read_text(encoding="utf-8"))
                for ver, hex_k in data.get("keys", {}).items():
                    self._hmac_keys[ver] = bytes.fromhex(hex_k)
                self._active_hmac_version = data.get("active", "v1")
                return
            key_bytes = secrets.token_bytes(32)
            self._hmac_keys["v1"] = key_bytes
            self._active_hmac_version = "v1"
            kf.write_text(json.dumps({"active": "v1", "keys": {"v1": key_bytes.hex()}}), encoding="utf-8")
            _secure_chmod_0600(kf)
            return

        # 4. In-memory ephemeral key for isolated tests
        self._hmac_keys["v1"] = secrets.token_bytes(32)
        self._active_hmac_version = "v1"

    def _init_bank_keys(self) -> None:
        for bank_id in ("BANK_A", "BANK_B", "BANK_C"):
            self._create_bank_keypair(bank_id, f"{bank_id}-ED25519-K1")

    def _create_bank_keypair(self, bank_id: str, key_id: str) -> str:
        if self.key_dir is not None:
            self.key_dir.mkdir(parents=True, exist_ok=True)
            priv_path = self.key_dir / f"{key_id}.pem"
            if priv_path.exists():
                priv = serialization.load_pem_private_key(priv_path.read_bytes(), password=None)
                assert isinstance(priv, Ed25519PrivateKey)
            else:
                priv = Ed25519PrivateKey.generate()
                pem = priv.private_bytes(
                    encoding=serialization.Encoding.PEM,
                    format=serialization.PrivateFormat.PKCS8,
                    encryption_algorithm=serialization.NoEncryption(),
                )
                priv_path.write_bytes(pem)
                _secure_chmod_0600(priv_path)
        else:
            priv = Ed25519PrivateKey.generate()

        self._bank_signing_keys.setdefault(bank_id, {})[key_id] = priv
        self._active_bank_key_id[bank_id] = key_id
        return key_id

    @property
    def active_hmac_version(self) -> str:
        return self._active_hmac_version

    def rotate_hmac_key(self, new_secret: bytes | None = None) -> str:
        """Create a new versioned HMAC key and promote it to active."""
        next_num = len(self._hmac_keys) + 1
        ver = f"v{next_num}"
        while ver in self._hmac_keys:
            next_num += 1
            ver = f"v{next_num}"
        self._hmac_keys[ver] = new_secret if new_secret is not None else secrets.token_bytes(32)
        self._active_hmac_version = ver
        if self.key_dir is not None:
            kf = self.key_dir / "consortium_hmac_keys.json"
            kf.write_text(
                json.dumps(
                    {
                        "active": self._active_hmac_version,
                        "keys": {k: v.hex() for k, v in self._hmac_keys.items()},
                    }
                ),
                encoding="utf-8",
            )
            _secure_chmod_0600(kf)
        return ver

    def derive_versioned_hmac_key(self, version: str | None = None) -> tuple[str, bytes]:
        ver = version or self._active_hmac_version
        if ver not in self._hmac_keys:
            raise KeyError(f"Unknown HMAC key version: {ver}")
        master = self._hmac_keys[ver]
        # Domain-separated key derivation for token generation
        derived = hmac.new(master, f"MULEHUNTER-CONSORTIUM-TOKEN|{ver}".encode("utf-8"), hashlib.sha256).digest()
        return ver, derived

    def rotate_bank_signing_key(self, bank_id: str) -> str:
        """Rotate a bank's Ed25519 signing key while keeping older public keys for verification."""
        existing = self._bank_signing_keys.get(bank_id, {})
        key_id = f"{bank_id}-ED25519-K{len(existing) + 1}"
        return self._create_bank_keypair(bank_id, key_id)

    def sign_with_bank_key(self, bank_id: str, message: bytes) -> tuple[str, str]:
        """Sign canonical bytes with the bank's active Ed25519 private key."""
        key_id = self._active_bank_key_id[bank_id]
        priv = self._bank_signing_keys[bank_id][key_id]
        return key_id, priv.sign(message).hex()

    def verify_bank_signature(self, bank_id: str, key_id: str, message: bytes, signature_hex: str) -> bool:
        """Verify an Ed25519 signature using the bank's public key for `key_id`."""
        priv = self._bank_signing_keys.get(bank_id, {}).get(key_id)
        if priv is None:
            return False
        pub: Ed25519PublicKey = priv.public_key()
        try:
            pub.verify(bytes.fromhex(signature_hex), message)
            return True
        except Exception:
            return False

    def public_keyring(self) -> dict[str, Any]:
        """Safe public-only keyring view (never exposes private keys or HMAC secrets)."""
        return {
            "active_hmac_version": self._active_hmac_version,
            "available_hmac_versions": sorted(self._hmac_keys.keys()),
            "bank_public_keys": {
                bank_id: {
                    kid: priv.public_key().public_bytes(
                        encoding=serialization.Encoding.Raw,
                        format=serialization.PublicFormat.Raw,
                    ).hex()
                    for kid, priv in keys.items()
                }
                for bank_id, keys in self._bank_signing_keys.items()
            },
        }
