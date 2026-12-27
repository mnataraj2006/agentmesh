"""Append-only audit logging service."""

import json
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.audit.models import AuditLog


def record_audit_event(
    db: Session,
    *,
    actor_id: str,
    event_type: str,
    target_id: str | None = None,
    reason: str | None = None,
    metadata: dict[str, Any] | None = None,
    commit: bool = True,
) -> AuditLog:
    """Persist an append-only audit event."""
    entry = AuditLog(
        id=f"aud_{uuid.uuid4().hex}",
        actor_id=actor_id,
        event_type=event_type,
        target_id=target_id,
        reason=reason,
        metadata_json=json.dumps(metadata or {}, sort_keys=True),
    )
    db.add(entry)
    if commit:
        db.commit()
        db.refresh(entry)
    else:
        db.flush()
    return entry


def list_audit_events(
    db: Session,
    *,
    event_type: str | None = None,
    actor_id: str | None = None,
    target_id: str | None = None,
    limit: int = 100,
) -> list[AuditLog]:
    """Return recent audit events ordered newest-first."""
    stmt = select(AuditLog)
    if event_type:
        stmt = stmt.where(AuditLog.event_type == event_type)
    if actor_id:
        stmt = stmt.where(AuditLog.actor_id == actor_id)
    if target_id:
        stmt = stmt.where(AuditLog.target_id == target_id)
    stmt = stmt.order_by(AuditLog.created_at.desc()).limit(min(max(limit, 1), 500))
    return list(db.scalars(stmt).all())
