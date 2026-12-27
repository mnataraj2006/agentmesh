"""Phase 4 schema: workflows, workflow_tasks, task_results, execution_events.

Revision ID: 0004_phase4_orchestration
Revises: 0003_phase3_agent_availability
Create Date: 2026-12-27
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0004_phase4_orchestration"
down_revision: Union[str, None] = "0003_phase3_agent_availability"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "workflows",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("task_ref", sa.String(length=120), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("owner_id", sa.String(length=64), nullable=False),
        sa.Column("coordinator_agent_id", sa.String(length=64), nullable=True),
        sa.Column("status", sa.String(length=32), nullable=False, server_default="created"),
        sa.Column("context_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("timeout_seconds", sa.Float(), nullable=False, server_default="120.0"),
        sa.Column("cancel_requested", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["coordinator_agent_id"], ["agents.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["owner_id"], ["owners.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("task_ref"),
    )
    op.create_index("ix_workflows_task_ref", "workflows", ["task_ref"], unique=True)
    op.create_index("ix_workflows_owner_id", "workflows", ["owner_id"], unique=False)
    op.create_index("ix_workflows_coordinator_agent_id", "workflows", ["coordinator_agent_id"], unique=False)
    op.create_index("ix_workflows_status", "workflows", ["status"], unique=False)

    op.create_table(
        "workflow_tasks",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("workflow_id", sa.String(length=64), nullable=False),
        sa.Column("task_key", sa.String(length=80), nullable=False),
        sa.Column("role_name", sa.String(length=120), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("required_capabilities_json", sa.Text(), nullable=False, server_default="[]"),
        sa.Column("required_permissions_json", sa.Text(), nullable=False, server_default="[]"),
        sa.Column("depends_on_json", sa.Text(), nullable=False, server_default="[]"),
        sa.Column("status", sa.String(length=32), nullable=False, server_default="pending"),
        sa.Column("assigned_agent_id", sa.String(length=64), nullable=True),
        sa.Column("assignment_score", sa.Float(), nullable=True),
        sa.Column("workload_delta", sa.Float(), nullable=False, server_default="0.0"),
        sa.Column("timeout_seconds", sa.Float(), nullable=False, server_default="60.0"),
        sa.Column("input_payload_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("accepted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["assigned_agent_id"], ["agents.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["workflow_id"], ["workflows.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("workflow_id", "task_key", name="uq_workflow_tasks_wf_key"),
    )
    op.create_index("ix_workflow_tasks_workflow_id", "workflow_tasks", ["workflow_id"], unique=False)
    op.create_index("ix_workflow_tasks_status", "workflow_tasks", ["status"], unique=False)
    op.create_index("ix_workflow_tasks_assigned_agent_id", "workflow_tasks", ["assigned_agent_id"], unique=False)

    op.create_table(
        "task_results",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("task_id", sa.String(length=64), nullable=False),
        sa.Column("workflow_id", sa.String(length=64), nullable=False),
        sa.Column("agent_id", sa.String(length=64), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False, server_default="completed"),
        sa.Column("execution_mode", sa.String(length=64), nullable=False, server_default="deterministic_offline"),
        sa.Column("output_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["agent_id"], ["agents.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["task_id"], ["workflow_tasks.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["workflow_id"], ["workflows.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("task_id", name="uq_task_results_task_id"),
    )
    op.create_index("ix_task_results_task_id", "task_results", ["task_id"], unique=True)
    op.create_index("ix_task_results_workflow_id", "task_results", ["workflow_id"], unique=False)
    op.create_index("ix_task_results_agent_id", "task_results", ["agent_id"], unique=False)

    op.create_table(
        "execution_events",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("workflow_id", sa.String(length=64), nullable=False),
        sa.Column("task_id", sa.String(length=64), nullable=True),
        sa.Column("event_type", sa.String(length=80), nullable=False),
        sa.Column("actor_id", sa.String(length=64), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("metadata_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["task_id"], ["workflow_tasks.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["workflow_id"], ["workflows.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_execution_events_workflow_id", "execution_events", ["workflow_id"], unique=False)
    op.create_index("ix_execution_events_task_id", "execution_events", ["task_id"], unique=False)
    op.create_index("ix_execution_events_event_type", "execution_events", ["event_type"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_execution_events_event_type", table_name="execution_events")
    op.drop_index("ix_execution_events_task_id", table_name="execution_events")
    op.drop_index("ix_execution_events_workflow_id", table_name="execution_events")
    op.drop_table("execution_events")

    op.drop_index("ix_task_results_agent_id", table_name="task_results")
    op.drop_index("ix_task_results_workflow_id", table_name="task_results")
    op.drop_index("ix_task_results_task_id", table_name="task_results")
    op.drop_table("task_results")

    op.drop_index("ix_workflow_tasks_assigned_agent_id", table_name="workflow_tasks")
    op.drop_index("ix_workflow_tasks_status", table_name="workflow_tasks")
    op.drop_index("ix_workflow_tasks_workflow_id", table_name="workflow_tasks")
    op.drop_table("workflow_tasks")

    op.drop_index("ix_workflows_status", table_name="workflows")
    op.drop_index("ix_workflows_coordinator_agent_id", table_name="workflows")
    op.drop_index("ix_workflows_owner_id", table_name="workflows")
    op.drop_index("ix_workflows_task_ref", table_name="workflows")
    op.drop_table("workflows")
