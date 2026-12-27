"""Short-lived, single-use workflow-scoped WebSocket connection tickets."""

import hashlib
import secrets
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import update
from sqlalchemy.orm import Session

from app.core.errors import UnauthorizedError
from app.modules.audit.service import record_audit_event
from app.modules.security.models import WebSocketTicket

DEFAULT_WS_TICKET_TTL_SECONDS = 60


def _hash_ticket(raw_ticket: str) -> str:
    return hashlib.sha256(raw_ticket.encode("utf-8")).hexdigest()


def issue_ws_ticket(
    db: Session,
    *,
    workflow_id: str,
    owner_id: str,
    ttl_seconds: int = DEFAULT_WS_TICKET_TTL_SECONDS,
) -> dict:
    """Create a short-lived single-use ticket bound to (workflow_id, owner_id)."""
    raw_ticket = f"wst_{secrets.token_urlsafe(32)}"
    now = datetime.now(timezone.utc)
    expires_at = (now + timedelta(seconds=ttl_seconds)).replace(microsecond=0)
    ticket = WebSocketTicket(
        id=f"wtk_{uuid.uuid4().hex[:16]}",
        ticket_hash=_hash_ticket(raw_ticket),
        workflow_id=workflow_id,
        owner_id=owner_id,
        expires_at=expires_at,
    )
    db.add(ticket)
    record_audit_event(
        db,
        actor_id=owner_id,
        event_type="ws.ticket_issued",
        target_id=workflow_id,
        reason="Issued short-lived single-use WebSocket connection ticket",
        metadata={"ticket_id": ticket.id, "expires_at": expires_at.isoformat()},
        commit=False,
    )
    db.commit()
    return {
        "ticket": raw_ticket,
        "workflow_id": workflow_id,
        "expires_at": expires_at.isoformat(),
        "ttl_seconds": ttl_seconds,
    }


def consume_ws_ticket(
    db: Session,
    *,
    workflow_id: str,
    raw_ticket: str | None,
) -> WebSocketTicket:
    """Atomically verify and consume a single-use ticket for the given workflow."""
    if not raw_ticket:
        raise UnauthorizedError("Missing WebSocket connection ticket")

    now = datetime.now(timezone.utc)
    ticket_hash = _hash_ticket(raw_ticket)
    ticket = db.query(WebSocketTicket).filter_by(ticket_hash=ticket_hash).first()
    if ticket is None:
        record_audit_event(
            db,
            actor_id="anonymous",
            event_type="ws.ticket_rejected",
            target_id=workflow_id,
            reason="Unknown WebSocket ticket",
        )
        raise UnauthorizedError("Invalid WebSocket ticket")

    if ticket.workflow_id != workflow_id:
        record_audit_event(
            db,
            actor_id=ticket.owner_id,
            event_type="ws.ticket_rejected",
            target_id=workflow_id,
            reason="WebSocket ticket scoped to a different workflow",
        )
        raise UnauthorizedError("Ticket is not valid for this workflow")

    stmt = (
        update(WebSocketTicket)
        .where(
            WebSocketTicket.id == ticket.id,
            WebSocketTicket.consumed_at.is_(None),
            WebSocketTicket.expires_at > now,
        )
        .values(consumed_at=now)
        .execution_options(synchronize_session=False)
    )
    result = db.execute(stmt)
    if result.rowcount != 1:
        db.rollback()
        record_audit_event(
            db,
            actor_id=ticket.owner_id,
            event_type="ws.ticket_rejected",
            target_id=workflow_id,
            reason="Expired or already-consumed WebSocket ticket",
        )
        raise UnauthorizedError("WebSocket ticket is expired or already consumed")

    db.expire(ticket)
    db.commit()
    return ticket
