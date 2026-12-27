"""Audit log Pydantic schemas."""

from datetime import datetime
from typing import Any

from pydantic import BaseModel


class AuditEventResponse(BaseModel):
    id: str
    actor_id: str
    event_type: str
    target_id: str | None
    reason: str | None
    metadata: dict[str, Any]
    created_at: datetime
