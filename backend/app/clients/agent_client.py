"""Agent-side Ed25519 cryptographic client.

Generates and manages Ed25519 keypairs strictly on the agent side.
Private keys MUST NEVER be transmitted to or stored on the AgentMesh server.
"""

import base64
import secrets
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from app.modules.identity.crypto import (
    build_envelope_signing_payload,
    canonical_json_bytes,
)


@dataclass(frozen=True)
class AgentKeypair:
    """In-memory Ed25519 keypair held exclusively by an agent client."""

    private_key: Ed25519PrivateKey

    @classmethod
    def generate(cls) -> "AgentKeypair":
        return cls(private_key=Ed25519PrivateKey.generate())

    @property
    def public_key_pem(self) -> str:
        return (
            self.private_key.public_key()
            .public_bytes(
                encoding=serialization.Encoding.PEM,
                format=serialization.PublicFormat.SubjectPublicKeyInfo,
            )
            .decode("utf-8")
        )

    def sign_bytes(self, data: bytes) -> str:
        return base64.b64encode(self.private_key.sign(data)).decode("ascii")

    def sign_canonical_dict(self, data: dict[str, Any]) -> str:
        return self.sign_bytes(canonical_json_bytes(data))

    def save_private_key(self, path: Path) -> None:
        """Persist private key locally on the agent side (gitignored directory)."""
        path.parent.mkdir(parents=True, exist_ok=True)
        pem = self.private_key.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.PKCS8,
            encryption_algorithm=serialization.NoEncryption(),
        )
        path.write_bytes(pem)

    @classmethod
    def load_private_key(cls, path: Path) -> "AgentKeypair":
        loaded = serialization.load_pem_private_key(path.read_bytes(), password=None)
        if not isinstance(loaded, Ed25519PrivateKey):
            raise ValueError("Loaded key is not an Ed25519 private key")
        return cls(private_key=loaded)

    def build_signed_envelope(
        self,
        *,
        sender_id: str,
        action: str,
        task_ref: str | None = None,
        payload: dict[str, Any] | None = None,
        nonce: str | None = None,
        timestamp: str | None = None,
    ) -> dict[str, Any]:
        """Create a canonical signed message envelope ready for submission."""
        msg_nonce = nonce or secrets.token_urlsafe(18)
        msg_ts = timestamp or datetime.now(timezone.utc).replace(microsecond=0).isoformat()
        msg_payload = payload or {}
        signing_dict = build_envelope_signing_payload(
            sender_id=sender_id,
            action=action,
            task_ref=task_ref,
            payload=msg_payload,
            nonce=msg_nonce,
            timestamp=msg_ts,
        )
        return {
            "sender_id": sender_id,
            "action": action,
            "task_ref": task_ref,
            "payload": msg_payload,
            "nonce": msg_nonce,
            "timestamp": msg_ts,
            "signature": self.sign_canonical_dict(signing_dict),
        }
