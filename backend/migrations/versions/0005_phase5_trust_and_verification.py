"""Phase 5 schema: agent_trust_states, task_outcome_receipts, trust_evidence_events, feedback_reviews.

Revision ID: 0005_phase5_trust_and_verification
Revises: 0004_phase4_orchestration
Create Date: 2026-12-27
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0005_phase5_trust_and_verification"
down_revision: Union[str, None] = "0004_phase4_orchestration"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "agent_trust_states",
        sa.Column("agent_id", sa.String(length=64), nullable=False),
        sa.Column("alpha", sa.Float(), nullable=False, server_default="2.0"),
        sa.Column("beta", sa.Float(), nullable=False, server_default="2.0"),
        sa.Column("verified_successes", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("attributable_failures", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("infra_failures", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("posterior_mean", sa.Float(), nullable=False, server_default="0.5"),
        sa.Column("ci_low", sa.Float(), nullable=False, server_default="0.1466"),
        sa.Column("ci_high", sa.Float(), nullable=False, server_default="0.8534"),
        sa.Column("confidence", sa.Float(), nullable=False, server_default="0.2932"),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["agent_id"], ["agents.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("agent_id"),
    )

    op.create_table(
        "task_outcome_receipts",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("workflow_id", sa.String(length=64), nullable=False),
        sa.Column("task_id", sa.String(length=64), nullable=False),
        sa.Column("attempt", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("agent_id", sa.String(length=64), nullable=False),
        sa.Column("result_id", sa.String(length=64), nullable=True),
        sa.Column("result_hash", sa.String(length=64), nullable=False),
        sa.Column("verification_status", sa.String(length=40), nullable=False),
        sa.Column("verdict_summary", sa.Text(), nullable=False),
        sa.Column("checks_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("issued_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["agent_id"], ["agents.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["result_id"], ["task_results.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["task_id"], ["workflow_tasks.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["workflow_id"], ["workflows.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("result_id", name="uq_receipts_result_id"),
        sa.UniqueConstraint("workflow_id", "task_id", "attempt", name="uq_receipts_wf_task_attempt"),
    )
    op.create_index("ix_task_outcome_receipts_workflow_id", "task_outcome_receipts", ["workflow_id"])
    op.create_index("ix_task_outcome_receipts_task_id", "task_outcome_receipts", ["task_id"])
    op.create_index("ix_task_outcome_receipts_agent_id", "task_outcome_receipts", ["agent_id"])
    op.create_index("ix_task_outcome_receipts_verification_status", "task_outcome_receipts", ["verification_status"])

    op.create_table(
        "trust_evidence_events",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("agent_id", sa.String(length=64), nullable=False),
        sa.Column("receipt_id", sa.String(length=64), nullable=False),
        sa.Column("workflow_id", sa.String(length=64), nullable=False),
        sa.Column("task_id", sa.String(length=64), nullable=False),
        sa.Column("attempt", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("outcome", sa.String(length=40), nullable=False),
        sa.Column("alpha_before", sa.Float(), nullable=False),
        sa.Column("beta_before", sa.Float(), nullable=False),
        sa.Column("alpha_after", sa.Float(), nullable=False),
        sa.Column("beta_after", sa.Float(), nullable=False),
        sa.Column("posterior_mean_after", sa.Float(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["agent_id"], ["agents.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["receipt_id"], ["task_outcome_receipts.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("receipt_id", name="uq_trust_evidence_receipt_id"),
    )
    op.create_index("ix_trust_evidence_events_agent_id", "trust_evidence_events", ["agent_id"])
    op.create_index("ix_trust_evidence_events_receipt_id", "trust_evidence_events", ["receipt_id"])
    op.create_index("ix_trust_evidence_events_workflow_id", "trust_evidence_events", ["workflow_id"])
    op.create_index("ix_trust_evidence_events_outcome", "trust_evidence_events", ["outcome"])

    op.create_table(
        "feedback_reviews",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("receipt_id", sa.String(length=64), nullable=False),
        sa.Column("reviewer_agent_id", sa.String(length=64), nullable=False),
        sa.Column("reviewer_owner_id", sa.String(length=64), nullable=False),
        sa.Column("subject_agent_id", sa.String(length=64), nullable=False),
        sa.Column("subject_owner_id", sa.String(length=64), nullable=False),
        sa.Column("rating", sa.Integer(), nullable=False),
        sa.Column("comment", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["receipt_id"], ["task_outcome_receipts.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["reviewer_agent_id"], ["agents.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["reviewer_owner_id"], ["owners.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["subject_agent_id"], ["agents.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["subject_owner_id"], ["owners.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("receipt_id", "reviewer_agent_id", name="uq_feedback_receipt_reviewer"),
    )
    op.create_index("ix_feedback_reviews_receipt_id", "feedback_reviews", ["receipt_id"])
    op.create_index("ix_feedback_reviews_reviewer_agent_id", "feedback_reviews", ["reviewer_agent_id"])
    op.create_index("ix_feedback_reviews_subject_agent_id", "feedback_reviews", ["subject_agent_id"])


def downgrade() -> None:
    op.drop_index("ix_feedback_reviews_subject_agent_id", table_name="feedback_reviews")
    op.drop_index("ix_feedback_reviews_reviewer_agent_id", table_name="feedback_reviews")
    op.drop_index("ix_feedback_reviews_receipt_id", table_name="feedback_reviews")
    op.drop_table("feedback_reviews")

    op.drop_index("ix_trust_evidence_events_outcome", table_name="trust_evidence_events")
    op.drop_index("ix_trust_evidence_events_workflow_id", table_name="trust_evidence_events")
    op.drop_index("ix_trust_evidence_events_receipt_id", table_name="trust_evidence_events")
    op.drop_index("ix_trust_evidence_events_agent_id", table_name="trust_evidence_events")
    op.drop_table("trust_evidence_events")

    op.drop_index("ix_task_outcome_receipts_verification_status", table_name="task_outcome_receipts")
    op.drop_index("ix_task_outcome_receipts_agent_id", table_name="task_outcome_receipts")
    op.drop_index("ix_task_outcome_receipts_task_id", table_name="task_outcome_receipts")
    op.drop_index("ix_task_outcome_receipts_workflow_id", table_name="task_outcome_receipts")
    op.drop_table("task_outcome_receipts")

    op.drop_table("agent_trust_states")
