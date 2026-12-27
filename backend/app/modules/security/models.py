"""ORM models for Phase 6 WebSocket connection tickets and Security Attack Laboratory runs."""

from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


class WebSocketTicket(Base):
    """Short-lived, single-use workflow-scoped WebSocket authentication ticket (hashed at rest)."""

    __tablename__ = "ws_tickets"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    ticket_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True, index=True)
    workflow_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("workflows.id", ondelete="CASCADE"), nullable=False, index=True
    )
    owner_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("owners.id", ondelete="CASCADE"), nullable=False, index=True
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utc_now)


class AttackRun(Base):
    """Persistent report of a real, isolated Security Attack Laboratory execution."""

    __tablename__ = "attack_runs"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    owner_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("owners.id", ondelete="CASCADE"), nullable=False, index=True
    )
    attack_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    attempted_action: Mapped[str] = mapped_column(Text, nullable=False)
    expected_defense: Mapped[str] = mapped_column(Text, nullable=False)
    actual_response_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    audit_event_types_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    affected_agent_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    victim_agent_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    trust_before_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    trust_after_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    passed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utc_now)
