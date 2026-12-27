"""ORM models for Phase 5 Beta-Bayesian trust, outcome receipts, evidence, and feedback."""

from datetime import datetime, timezone

from sqlalchemy import DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


class AgentTrustState(Base):
    """Persisted Beta-Bayesian trust state initialized to Beta(2, 2) cold-start prior."""

    __tablename__ = "agent_trust_states"

    agent_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("agents.id", ondelete="CASCADE"), primary_key=True
    )
    alpha: Mapped[float] = mapped_column(Float, nullable=False, default=2.0)
    beta: Mapped[float] = mapped_column(Float, nullable=False, default=2.0)
    verified_successes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    attributable_failures: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    infra_failures: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    posterior_mean: Mapped[float] = mapped_column(Float, nullable=False, default=0.5)
    ci_low: Mapped[float] = mapped_column(Float, nullable=False, default=0.1466)
    ci_high: Mapped[float] = mapped_column(Float, nullable=False, default=0.8534)
    confidence: Mapped[float] = mapped_column(Float, nullable=False, default=0.2932)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utc_now, onupdate=_utc_now
    )


class TaskOutcomeReceipt(Base):
    """Server-issued immutable receipt binding workflow, task, attempt, agent, and result hash."""

    __tablename__ = "task_outcome_receipts"
    __table_args__ = (
        UniqueConstraint("result_id", name="uq_receipts_result_id"),
        UniqueConstraint("workflow_id", "task_id", "attempt", name="uq_receipts_wf_task_attempt"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    workflow_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("workflows.id", ondelete="CASCADE"), nullable=False, index=True
    )
    task_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("workflow_tasks.id", ondelete="CASCADE"), nullable=False, index=True
    )
    attempt: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    agent_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("agents.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    result_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("task_results.id", ondelete="CASCADE"), nullable=True
    )
    result_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    verification_status: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    verdict_summary: Mapped[str] = mapped_column(Text, nullable=False)
    checks_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utc_now)


class TrustEvidenceEvent(Base):
    """Idempotent ledger of every trust state transition (unique receipt_id)."""

    __tablename__ = "trust_evidence_events"
    __table_args__ = (UniqueConstraint("receipt_id", name="uq_trust_evidence_receipt_id"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    agent_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("agents.id", ondelete="CASCADE"), nullable=False, index=True
    )
    receipt_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("task_outcome_receipts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    workflow_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    task_id: Mapped[str] = mapped_column(String(64), nullable=False)
    attempt: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    outcome: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    alpha_before: Mapped[float] = mapped_column(Float, nullable=False)
    beta_before: Mapped[float] = mapped_column(Float, nullable=False)
    alpha_after: Mapped[float] = mapped_column(Float, nullable=False)
    beta_after: Mapped[float] = mapped_column(Float, nullable=False)
    posterior_mean_after: Mapped[float] = mapped_column(Float, nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utc_now)


class FeedbackReview(Base):
    """Receipt-gated peer feedback stored for audit/visibility ONLY (never directly alters trust)."""

    __tablename__ = "feedback_reviews"
    __table_args__ = (
        UniqueConstraint("receipt_id", "reviewer_agent_id", name="uq_feedback_receipt_reviewer"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    receipt_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("task_outcome_receipts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    reviewer_agent_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("agents.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    reviewer_owner_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("owners.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    subject_agent_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("agents.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    subject_owner_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("owners.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    rating: Mapped[int] = mapped_column(Integer, nullable=False)
    comment: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utc_now)
