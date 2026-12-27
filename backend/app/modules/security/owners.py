"""Operator-provisioned owner accounts and API key authentication."""

import hashlib
import hmac
import secrets
import uuid
from datetime import datetime, timezone

from fastapi import Depends, Header
from sqlalchemy import Boolean, DateTime, String, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.core.database import Base, get_db
from app.core.errors import ConflictError, UnauthorizedError
from app.modules.audit.service import record_audit_event


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def hash_api_key(raw_key: str, *, salt_hex: str | None = None) -> str:
    """Hash an owner API key using PBKDF2-HMAC-SHA256 with a random salt."""
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", raw_key.encode("utf-8"), salt, 100_000)
    return f"pbkdf2_sha256${salt.hex()}${digest.hex()}"


def verify_api_key(raw_key: str, stored_hash: str) -> bool:
    """Verify a plaintext API key against its stored PBKDF2 hash in constant time."""
    try:
        algo, salt_hex, expected_hex = stored_hash.split("$", 2)
    except ValueError:
        return False
    if algo != "pbkdf2_sha256":
        return False
    candidate = hash_api_key(raw_key, salt_hex=salt_hex).split("$", 2)[2]
    return hmac.compare_digest(candidate, expected_hex)


class OwnerAccount(Base):
    """Operator-provisioned owner account that owns and controls agents."""

    __tablename__ = "owners"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False, unique=True, index=True)
    api_key_prefix: Mapped[str] = mapped_column(String(24), nullable=False, index=True)
    api_key_hash: Mapped[str] = mapped_column(String(256), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utc_now
    )


def provision_owner(
    db: Session,
    *,
    name: str,
    api_key: str | None = None,
    owner_id: str | None = None,
    actor_id: str = "operator",
) -> tuple[OwnerAccount, str]:
    """Create a new operator-provisioned owner account and return (owner, raw_api_key)."""
    existing = db.scalar(select(OwnerAccount).where(OwnerAccount.name == name))
    if existing is not None:
        raise ConflictError(f"Owner '{name}' already exists")

    raw_key = api_key or f"amk_{secrets.token_urlsafe(32)}"
    prefix = raw_key[:12]
    owner = OwnerAccount(
        id=owner_id or f"own_{uuid.uuid4().hex[:16]}",
        name=name,
        api_key_prefix=prefix,
        api_key_hash=hash_api_key(raw_key),
        is_active=True,
    )
    db.add(owner)
    record_audit_event(
        db,
        actor_id=actor_id,
        event_type="owner.provisioned",
        target_id=owner.id,
        reason="Operator provisioned test owner account",
        metadata={"owner_name": owner.name, "key_prefix": prefix},
        commit=False,
    )
    db.commit()
    db.refresh(owner)
    return owner, raw_key


def authenticate_owner_key(db: Session, raw_key: str | None) -> OwnerAccount:
    """Authenticate an owner using X-Owner-API-Key and audit failures."""
    if not raw_key or len(raw_key) < 12:
        record_audit_event(
            db,
            actor_id="anonymous",
            event_type="auth.unauthorized",
            reason="Missing or malformed X-Owner-API-Key header",
        )
        raise UnauthorizedError("Valid X-Owner-API-Key header is required")

    prefix = raw_key[:12]
    candidates = list(
        db.scalars(
            select(OwnerAccount).where(
                OwnerAccount.api_key_prefix == prefix,
                OwnerAccount.is_active.is_(True),
            )
        ).all()
    )
    for owner in candidates:
        if verify_api_key(raw_key, owner.api_key_hash):
            return owner

    record_audit_event(
        db,
        actor_id="anonymous",
        event_type="auth.unauthorized",
        reason="Invalid or inactive owner API key",
        metadata={"key_prefix": prefix},
    )
    raise UnauthorizedError("Invalid or inactive owner API key")


def get_authenticated_owner(
    x_owner_api_key: str | None = Header(default=None, alias="X-Owner-API-Key"),
    db: Session = Depends(get_db),
) -> OwnerAccount:
    """FastAPI dependency returning the authenticated owner account."""
    return authenticate_owner_key(db, x_owner_api_key)
