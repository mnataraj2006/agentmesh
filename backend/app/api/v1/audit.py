"""Read-only Audit Log API endpoints (authenticated owners)."""

import json

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.modules.audit.schemas import AuditEventResponse
from app.modules.audit.service import list_audit_events
from app.modules.security.owners import OwnerAccount, get_authenticated_owner

router = APIRouter(prefix="/audit", tags=["audit"])


@router.get("/events", response_model=list[AuditEventResponse])
def get_audit_events(
    event_type: str | None = Query(default=None),
    actor_id: str | None = Query(default=None),
    target_id: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    _owner: OwnerAccount = Depends(get_authenticated_owner),
    db: Session = Depends(get_db),
) -> list[AuditEventResponse]:
    events = list_audit_events(
        db,
        event_type=event_type,
        actor_id=actor_id,
        target_id=target_id,
        limit=limit,
    )
    return [
        AuditEventResponse(
            id=e.id,
            actor_id=e.actor_id,
            event_type=e.event_type,
            target_id=e.target_id,
            reason=e.reason,
            metadata=json.loads(e.metadata_json or "{}"),
            created_at=e.created_at,
        )
        for e in events
    ]
