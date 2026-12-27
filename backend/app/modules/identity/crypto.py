"""Cryptographic helpers for Ed25519 public keys and canonical signed envelopes.

IMPORTANT: The server MUST NEVER generate or store agent private keys.
Only public-key validation and signature verification belong in this module.
"""

import base64
import hashlib
import json
from typing import Any

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from app.core.errors import AppError


def canonical_json_bytes(data: dict[str, Any]) -> bytes:
    """Serialize a dictionary into deterministic canonical UTF-8 JSON bytes."""
    return json.dumps(
        data,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode("utf-8")


def validate_ed25519_public_key_pem(pem_text: str) -> str:
    """Parse and normalize a PEM-encoded Ed25519 public key."""
    try:
        loaded = serialization.load_pem_public_key(pem_text.encode("utf-8"))
    except Exception as exc:
        raise AppError("Invalid PEM public key", code="invalid_public_key") from exc

    if not isinstance(loaded, Ed25519PublicKey):
        raise AppError("Public key must be an Ed25519 key", code="invalid_public_key_type")

    # Reject anything that somehow carries private key markers.
    if "PRIVATE KEY" in pem_text.upper():
        raise AppError("Private keys must never be submitted to the server", code="private_key_rejected")

    normalized = loaded.public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    ).decode("utf-8")
    return normalized


def public_key_fingerprint(pem_text: str) -> str:
    """Return a short SHA-256 fingerprint of the raw Ed25519 public key bytes."""
    loaded = serialization.load_pem_public_key(pem_text.encode("utf-8"))
    if not isinstance(loaded, Ed25519PublicKey):
        raise AppError("Public key must be an Ed25519 key", code="invalid_public_key_type")
    raw = loaded.public_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PublicFormat.Raw,
    )
    return hashlib.sha256(raw).hexdigest()[:24]


def verify_ed25519_signature(
    public_key_pem: str,
    message: bytes,
    signature_b64: str,
) -> bool:
    """Verify a base64-encoded Ed25519 signature against a PEM public key."""
    try:
        loaded = serialization.load_pem_public_key(public_key_pem.encode("utf-8"))
        if not isinstance(loaded, Ed25519PublicKey):
            return False
        signature = base64.b64decode(signature_b64.encode("ascii"), validate=True)
        loaded.verify(signature, message)
        return True
    except (InvalidSignature, ValueError, TypeError):
        return False


def build_challenge_payload(agent_id: str, challenge_id: str, nonce: str, expires_at: str) -> dict[str, Any]:
    """Build the canonical challenge dictionary that an agent must sign."""
    return {
        "agent_id": agent_id,
        "challenge_id": challenge_id,
        "expires_at": expires_at,
        "nonce": nonce,
        "purpose": "agentmesh.identity.challenge.v1",
    }


def build_envelope_signing_payload(
    *,
    sender_id: str,
    action: str,
    task_ref: str | None,
    payload: dict[str, Any],
    nonce: str,
    timestamp: str,
) -> dict[str, Any]:
    """Build the canonical dictionary covered by a signed message envelope signature."""
    return {
        "action": action,
        "nonce": nonce,
        "payload": payload,
        "sender_id": sender_id,
        "task_ref": task_ref,
        "timestamp": timestamp,
    }
