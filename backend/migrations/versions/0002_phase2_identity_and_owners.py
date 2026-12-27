"""Phase 2 schema: owners table, agents.owner_id FK, identity_challenges, consumed_nonces.

Revision ID: 0002_phase2_identity_and_owners
Revises: 0001_initial_schema
Create Date: 2026-12-27
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0002_phase2_identity_and_owners"
down_revision: Union[str, None] = "0001_initial_schema"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "owners",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("api_key_prefix", sa.String(length=24), nullable=False),
        sa.Column("api_key_hash", sa.String(length=256), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("name"),
    )
    op.create_index("ix_owners_name", "owners", ["name"], unique=True)
    op.create_index("ix_owners_api_key_prefix", "owners", ["api_key_prefix"], unique=False)

    with op.batch_alter_table("agents", schema=None) as batch_op:
        batch_op.add_column(sa.Column("owner_id", sa.String(length=64), nullable=True))
        batch_op.create_index("ix_agents_owner_id", ["owner_id"], unique=False)
        batch_op.create_foreign_key(
            "fk_agents_owner_id_owners",
            "owners",
            ["owner_id"],
            ["id"],
            ondelete="RESTRICT",
        )

    op.create_table(
        "identity_challenges",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("agent_id", sa.String(length=64), nullable=False),
        sa.Column("nonce", sa.String(length=128), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["agent_id"], ["agents.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("nonce"),
    )
    op.create_index("ix_identity_challenges_agent_id", "identity_challenges", ["agent_id"], unique=False)
    op.create_index("ix_identity_challenges_expires_at", "identity_challenges", ["expires_at"], unique=False)

    op.create_table(
        "consumed_nonces",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("sender_id", sa.String(length=64), nullable=False),
        sa.Column("nonce", sa.String(length=128), nullable=False),
        sa.Column("action", sa.String(length=120), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["sender_id"], ["agents.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("sender_id", "nonce", name="uq_consumed_nonces_sender_nonce"),
    )
    op.create_index("ix_consumed_nonces_sender_id", "consumed_nonces", ["sender_id"], unique=False)
    op.create_index("ix_consumed_nonces_expires_at", "consumed_nonces", ["expires_at"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_consumed_nonces_expires_at", table_name="consumed_nonces")
    op.drop_index("ix_consumed_nonces_sender_id", table_name="consumed_nonces")
    op.drop_table("consumed_nonces")

    op.drop_index("ix_identity_challenges_expires_at", table_name="identity_challenges")
    op.drop_index("ix_identity_challenges_agent_id", table_name="identity_challenges")
    op.drop_table("identity_challenges")

    with op.batch_alter_table("agents", schema=None) as batch_op:
        batch_op.drop_constraint("fk_agents_owner_id_owners", type_="foreignkey")
        batch_op.drop_index("ix_agents_owner_id")
        batch_op.drop_column("owner_id")

    op.drop_index("ix_owners_api_key_prefix", table_name="owners")
    op.drop_index("ix_owners_name", table_name="owners")
    op.drop_table("owners")
