"""Identity service: challenge-response proof of possession and signed envelope validation."""

import json
import secrets
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError, ForbiddenError, UnauthorizedError
from app.modules.audit.service import record_audit_event
from app.modules.identity.crypto import (
    build_challenge_payload,
    build_envelope_signing_payload,
    canonical_json_bytes,
    public_key_fingerprint,
    verify_ed25519_signature,
)
from app.modules.identity.models import ConsumedNonce, IdentityChallenge
from app.modules.identity.schemas import (
    ChallengeResponse,
    ChallengeVerifyRequest,
    ChallengeVerifyResponse,
    MessageVerifyResponse,
    SignedMessageEnvelope,
)
from app.modules.registry.service import assert_agent_active, get_agent_or_404

# Explicit allow-list of action scopes accepted on signed envelopes.
ALLOWED_MESSAGE_ACTIONS: frozenset[str] = frozenset(
    {
        "agent.ping",
        "task.discover",
        "task.assign",
        "task.request",
        "task.accept",
        "task.submit",
        "task.verify",
        "review.submit",
    }
)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _parse_iso_utc(raw: str) -> datetime:
    try:
        normalized = raw.replace("Z", "+00:00")
        parsed = datetime.fromisoformat(normalized)
        return _ensure_utc(parsed)
    except ValueError as exc:
        raise AppError("Invalid ISO-8601 timestamp", code="invalid_timestamp") from exc


def issue_challenge(db: Session, agent_id: str) -> ChallengeResponse:
    """Issue a single-use expiring challenge nonce for an active agent with a public key."""
    agent = get_agent_or_404(db, agent_id)
    assert_agent_active(db, agent, actor_id=agent.id, action="identity.challenge.issue")

    if not agent.public_key_pem:
        raise AppError(
            f"Agent '{agent.id}' has no registered Ed25519 public key",
            code="missing_public_key",
        )

    settings = get_settings()
    now = _utc_now()
    expires_at = (now + timedelta(seconds=settings.challenge_ttl_seconds)).replace(microsecond=0)
    challenge_id = f"chl_{uuid.uuid4().hex[:16]}"
    nonce = secrets.token_urlsafe(24)

    challenge = IdentityChallenge(
        id=challenge_id,
        agent_id=agent.id,
        nonce=nonce,
        expires_at=expires_at,
    )
    db.add(challenge)
    record_audit_event(
        db,
        actor_id=agent.id,
        event_type="identity.challenge_issued",
        target_id=challenge.id,
        reason="Issued single-use Ed25519 identity challenge",
        metadata={"expires_at": expires_at.isoformat()},
        commit=False,
    )
    db.commit()

    expires_iso = expires_at.isoformat()
    return ChallengeResponse(
        challenge_id=challenge.id,
        agent_id=agent.id,
        nonce=nonce,
        expires_at=expires_iso,
        canonical_payload=build_challenge_payload(agent.id, challenge.id, nonce, expires_iso),
    )


def verify_challenge(db: Session, req: ChallengeVerifyRequest) -> ChallengeVerifyResponse:
    """Verify signed challenge response and consume the challenge atomically."""
    agent = get_agent_or_404(db, req.agent_id)
    assert_agent_active(db, agent, actor_id=req.agent_id, action="identity.challenge.verify")

    if not agent.public_key_pem:
        raise AppError(
            f"Agent '{agent.id}' has no registered Ed25519 public key",
            code="missing_public_key",
        )

    challenge = db.get(IdentityChallenge, req.challenge_id)
    if challenge is None or challenge.agent_id != agent.id:
        record_audit_event(
            db,
            actor_id=req.agent_id,
            event_type="identity.impersonation_attempt",
            target_id=req.challenge_id,
            reason="Challenge not found or does not belong to claimed agent",
        )
        raise UnauthorizedError("Invalid challenge for agent")

    now = _utc_now()
    expires_at = _ensure_utc(challenge.expires_at)

    if challenge.consumed_at is not None:
        record_audit_event(
            db,
            actor_id=req.agent_id,
            event_type="identity.replay_detected",
            target_id=challenge.id,
            reason="Attempted replay of already-consumed identity challenge",
        )
        raise UnauthorizedError("Challenge has already been consumed")

    if expires_at <= now:
        record_audit_event(
            db,
            actor_id=req.agent_id,
            event_type="identity.expired_challenge",
            target_id=challenge.id,
            reason="Identity challenge expired before verification",
            metadata={"expires_at": expires_at.isoformat()},
        )
        raise UnauthorizedError("Challenge has expired")

    payload = build_challenge_payload(
        agent.id,
        challenge.id,
        challenge.nonce,
        expires_at.replace(microsecond=0).isoformat(),
    )
    message = canonical_json_bytes(payload)
    if not verify_ed25519_signature(agent.public_key_pem, message, req.signature):
        record_audit_event(
            db,
            actor_id=req.agent_id,
            event_type="identity.impersonation_attempt",
            target_id=agent.id,
            reason="Forged or invalid Ed25519 signature on identity challenge",
            metadata={"challenge_id": challenge.id},
        )
        raise UnauthorizedError("Invalid Ed25519 signature for challenge")

    # Atomic single-use consumption to prevent concurrent replay races.
    stmt = (
        update(IdentityChallenge)
        .where(
            IdentityChallenge.id == challenge.id,
            IdentityChallenge.consumed_at.is_(None),
            IdentityChallenge.expires_at > now,
        )
        .values(consumed_at=now)
        .execution_options(synchronize_session=False)
    )
    result = db.execute(stmt)
    if result.rowcount != 1:
        db.rollback()
        record_audit_event(
            db,
            actor_id=req.agent_id,
            event_type="identity.replay_detected",
            target_id=challenge.id,
            reason="Concurrent challenge replay blocked by atomic update",
        )
        raise UnauthorizedError("Challenge has already been consumed or expired")
    db.expire(challenge)

    fingerprint = public_key_fingerprint(agent.public_key_pem)
    record_audit_event(
        db,
        actor_id=agent.id,
        event_type="identity.challenge_verified",
        target_id=challenge.id,
        reason="Agent proved Ed25519 key possession",
        metadata={"key_fingerprint": fingerprint},
        commit=False,
    )
    db.commit()

    return ChallengeVerifyResponse(
        verified=True,
        agent_id=agent.id,
        challenge_id=challenge.id,
        key_fingerprint=fingerprint,
        verified_at=now.isoformat(),
    )


def verify_signed_message(db: Session, envelope: SignedMessageEnvelope) -> MessageVerifyResponse:
    """Validate a canonical signed message envelope with atomic nonce consumption."""
    settings = get_settings()
    agent = get_agent_or_404(db, envelope.sender_id)
    assert_agent_active(db, agent, actor_id=envelope.sender_id, action=envelope.action)

    if not agent.public_key_pem:
        raise AppError(
            f"Agent '{agent.id}' has no registered Ed25519 public key",
            code="missing_public_key",
        )

    # 1. Timestamp freshness / expiration validation
    now = _utc_now()
    msg_time = _parse_iso_utc(envelope.timestamp)
    age_seconds = (now - msg_time).total_seconds()
    if age_seconds > settings.message_max_age_seconds:
        record_audit_event(
            db,
            actor_id=agent.id,
            event_type="identity.expired_message",
            target_id=envelope.task_ref,
            reason="Signed message timestamp exceeded max age",
            metadata={"age_seconds": round(age_seconds, 2), "action": envelope.action},
        )
        raise UnauthorizedError("Signed message has expired")
    if age_seconds < -settings.message_max_future_skew_seconds:
        record_audit_event(
            db,
            actor_id=agent.id,
            event_type="identity.invalid_timestamp",
            target_id=envelope.task_ref,
            reason="Signed message timestamp is too far in the future",
            metadata={"skew_seconds": round(-age_seconds, 2), "action": envelope.action},
        )
        raise UnauthorizedError("Signed message timestamp is in the future")

    # 2. Cryptographic signature verification
    signing_payload = build_envelope_signing_payload(
        sender_id=envelope.sender_id,
        action=envelope.action,
        task_ref=envelope.task_ref,
        payload=envelope.payload,
        nonce=envelope.nonce,
        timestamp=envelope.timestamp,
    )
    canonical_bytes = canonical_json_bytes(signing_payload)
    if not verify_ed25519_signature(agent.public_key_pem, canonical_bytes, envelope.signature):
        record_audit_event(
            db,
            actor_id=envelope.sender_id,
            event_type="identity.forged_signature",
            target_id=envelope.task_ref or envelope.sender_id,
            reason="Invalid Ed25519 signature on signed message envelope",
            metadata={"action": envelope.action, "nonce": envelope.nonce},
        )
        raise UnauthorizedError("Invalid Ed25519 signature on message envelope")

    # 3. Action scope & agent permission enforcement
    if envelope.action not in ALLOWED_MESSAGE_ACTIONS:
        record_audit_event(
            db,
            actor_id=agent.id,
            event_type="auth.permission_denied",
            target_id=envelope.task_ref,
            reason=f"Action '{envelope.action}' is outside allowed platform scope",
            metadata={"action": envelope.action},
        )
        raise ForbiddenError(f"Action '{envelope.action}' is not in the allowed action scope")

    granted_permissions = set(json.loads(agent.permissions_json or "[]"))
    if envelope.action not in granted_permissions:
        record_audit_event(
            db,
            actor_id=agent.id,
            event_type="auth.permission_denied",
            target_id=envelope.task_ref,
            reason=f"Agent lacks required permission '{envelope.action}'",
            metadata={"action": envelope.action, "granted_permissions": sorted(granted_permissions)},
        )
        raise ForbiddenError(f"Agent '{agent.id}' lacks permission for action '{envelope.action}'")

    # 4. Atomic nonce consumption to prevent replay attacks
    expires_at = now + timedelta(seconds=settings.message_max_age_seconds)
    nonce_record = ConsumedNonce(
        id=f"nce_{uuid.uuid4().hex}",
        sender_id=agent.id,
        nonce=envelope.nonce,
        action=envelope.action,
        expires_at=expires_at,
        consumed_at=now,
    )
    db.add(nonce_record)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        record_audit_event(
            db,
            actor_id=agent.id,
            event_type="identity.replay_detected",
            target_id=envelope.task_ref or agent.id,
            reason="Duplicate message nonce rejected (replay attack)",
            metadata={"action": envelope.action, "nonce": envelope.nonce},
        )
        raise UnauthorizedError("Message nonce has already been used (replay detected)") from exc

    fingerprint = public_key_fingerprint(agent.public_key_pem)
    record_audit_event(
        db,
        actor_id=agent.id,
        event_type="identity.message_verified",
        target_id=envelope.task_ref,
        reason="Canonical signed message envelope verified and nonce consumed",
        metadata={
            "action": envelope.action,
            "nonce": envelope.nonce,
            "key_fingerprint": fingerprint,
        },
        commit=False,
    )
    db.commit()

    return MessageVerifyResponse(
        verified=True,
        sender_id=agent.id,
        action=envelope.action,
        task_ref=envelope.task_ref,
        nonce=envelope.nonce,
        key_fingerprint=fingerprint,
        verified_at=now.isoformat(),
    )
