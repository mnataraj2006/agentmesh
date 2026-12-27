"""Phase 6 schema: ws_tickets, attack_runs, recovery columns, and attempt-scoped task_results.

Revision ID: 0006_phase6_security_and_recovery
Revises: 0005_phase5_trust_and_verification
Create Date: 2026-12-27
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0006_phase6_security_and_recovery"
down_revision: Union[str, None] = "0005_phase5_trust_and_verification"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "ws_tickets",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("ticket_hash", sa.String(length=64), nullable=False),
        sa.Column("workflow_id", sa.String(length=64), nullable=False),
        sa.Column("owner_id", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["owner_id"], ["owners.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["workflow_id"], ["workflows.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("ticket_hash"),
    )
    op.create_index("ix_ws_tickets_ticket_hash", "ws_tickets", ["ticket_hash"], unique=True)
    op.create_index("ix_ws_tickets_workflow_id", "ws_tickets", ["workflow_id"])
    op.create_index("ix_ws_tickets_owner_id", "ws_tickets", ["owner_id"])
    op.create_index("ix_ws_tickets_expires_at", "ws_tickets", ["expires_at"])

    op.create_table(
        "attack_runs",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("owner_id", sa.String(length=64), nullable=False),
        sa.Column("attack_type", sa.String(length=40), nullable=False),
        sa.Column("attempted_action", sa.Text(), nullable=False),
        sa.Column("expected_defense", sa.Text(), nullable=False),
        sa.Column("actual_response_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("audit_event_types_json", sa.Text(), nullable=False, server_default="[]"),
        sa.Column("affected_agent_id", sa.String(length=64), nullable=True),
        sa.Column("victim_agent_id", sa.String(length=64), nullable=True),
        sa.Column("trust_before_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("trust_after_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("passed", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("summary", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["owner_id"], ["owners.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_attack_runs_owner_id", "attack_runs", ["owner_id"])
    op.create_index("ix_attack_runs_attack_type", "attack_runs", ["attack_type"])

    with op.batch_alter_table("workflow_tasks", schema=None) as batch_op:
        batch_op.add_column(sa.Column("attempt", sa.Integer(), nullable=False, server_default="1"))
        batch_op.add_column(sa.Column("max_attempts", sa.Integer(), nullable=False, server_default="3"))
        batch_op.add_column(sa.Column("failed_agent_ids_json", sa.Text(), nullable=False, server_default="[]"))
        batch_op.add_column(sa.Column("recovery_status", sa.String(length=40), nullable=False, server_default="none"))

    with op.batch_alter_table("task_results", schema=None) as batch_op:
        batch_op.add_column(sa.Column("attempt", sa.Integer(), nullable=False, server_default="1"))
        batch_op.drop_index("ix_task_results_task_id")
        batch_op.drop_constraint("uq_task_results_task_id", type_="unique")
        batch_op.create_index("ix_task_results_task_id", ["task_id"], unique=False)
        batch_op.create_unique_constraint("uq_task_results_task_attempt", ["task_id", "attempt"])


def downgrade() -> None:
    with op.batch_alter_table("task_results", schema=None) as batch_op:
        batch_op.drop_constraint("uq_task_results_task_attempt", type_="unique")
        batch_op.drop_index("ix_task_results_task_id")
        batch_op.create_unique_constraint("uq_task_results_task_id", ["task_id"])
        batch_op.create_index("ix_task_results_task_id", ["task_id"], unique=True)
        batch_op.drop_column("attempt")

    with op.batch_alter_table("workflow_tasks", schema=None) as batch_op:
        batch_op.drop_column("recovery_status")
        batch_op.drop_column("failed_agent_ids_json")
        batch_op.drop_column("max_attempts")
        batch_op.drop_column("attempt")

    op.drop_index("ix_attack_runs_attack_type", table_name="attack_runs")
    op.drop_index("ix_attack_runs_owner_id", table_name="attack_runs")
    op.drop_table("attack_runs")

    op.drop_index("ix_ws_tickets_expires_at", table_name="ws_tickets")
    op.drop_index("ix_ws_tickets_owner_id", table_name="ws_tickets")
    op.drop_index("ix_ws_tickets_workflow_id", table_name="ws_tickets")
    op.drop_index("ix_ws_tickets_ticket_hash", table_name="ws_tickets")
    op.drop_table("ws_tickets")
