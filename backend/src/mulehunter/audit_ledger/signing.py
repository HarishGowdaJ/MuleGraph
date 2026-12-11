"""Ed25519 digital signature & key-rotation service for regulatory audit events."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
from typing import Any

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey


def canonical_bytes(obj: Any) -> bytes:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def sha256_hex(obj: Any) -> str:
    raw = obj if isinstance(obj, (bytes, bytearray)) else canonical_bytes(obj)
    return hashlib.sha256(raw).hexdigest()


def _chmod_0600(path: Path) -> None:
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


class AuditKeyStore:
    """Manages Ed25519 signing keypairs outside source control with key rotation."""

    def __init__(self, key_dir: Path | None = None) -> None:
        self.key_dir = key_dir
        self._keys: dict[str, Ed25519PrivateKey] = {}
        self._active_key_id: str = "AUDIT-ED25519-K1"
        self._load_or_create()

    def _load_or_create(self) -> None:
        if self.key_dir is not None:
            self.key_dir.mkdir(parents=True, exist_ok=True)
            pems = sorted(self.key_dir.glob("AUDIT-ED25519-K*.pem"))
            if pems:
                for p in pems:
                    kid = p.stem
                    priv = serialization.load_pem_private_key(p.read_bytes(), password=None)
                    assert isinstance(priv, Ed25519PrivateKey)
                    self._keys[kid] = priv
                    _chmod_0600(p)
                self._active_key_id = sorted(self._keys.keys())[-1]
                return
        self._generate_keypair("AUDIT-ED25519-K1")

    def _generate_keypair(self, key_id: str) -> str:
        priv = Ed25519PrivateKey.generate()
        self._keys[key_id] = priv
        self._active_key_id = key_id
        if self.key_dir is not None:
            self.key_dir.mkdir(parents=True, exist_ok=True)
            priv_path = self.key_dir / f"{key_id}.pem"
            priv_path.write_bytes(
                priv.private_bytes(
                    encoding=serialization.Encoding.PEM,
                    format=serialization.PrivateFormat.PKCS8,
                    encryption_algorithm=serialization.NoEncryption(),
                )
            )
            _chmod_0600(priv_path)
            pub_path = self.key_dir / f"{key_id}.pub.pem"
            pub_path.write_bytes(
                priv.public_key().public_bytes(
                    encoding=serialization.Encoding.PEM,
                    format=serialization.PublicFormat.SubjectPublicKeyInfo,
                )
            )
        return key_id

    @property
    def active_key_id(self) -> str:
        return self._active_key_id

    def rotate_key(self) -> str:
        next_idx = len(self._keys) + 1
        return self._generate_keypair(f"AUDIT-ED25519-K{next_idx}")

    def sign(self, message: bytes) -> tuple[str, str]:
        priv = self._keys[self._active_key_id]
        return self._active_key_id, priv.sign(message).hex()

    def verify(self, key_id: str, message: bytes, signature_hex: str) -> bool:
        priv = self._keys.get(key_id)
        if priv is None:
            return False
        pub: Ed25519PublicKey = priv.public_key()
        try:
            pub.verify(bytes.fromhex(signature_hex), message)
            return True
        except Exception:
            return False

    def public_keys_hex(self) -> dict[str, str]:
        return {
            kid: priv.public_key().public_bytes(
                encoding=serialization.Encoding.Raw,
                format=serialization.PublicFormat.Raw,
            ).hex()
            for kid, priv in self._keys.items()
        }
