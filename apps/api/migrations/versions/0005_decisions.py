"""Add decisions: every graded Drill and practice-table decision of a signed-in user, the raw material
for the rank (docs/rank-mvp.md).

Revision ID: 0005
Revises: 0004
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "decisions",
        sa.Column("user_id", UUID(as_uuid=True), primary_key=True),
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("source", sa.String(16), nullable=False),
        sa.Column("spot_id", sa.String(64), nullable=False),
        sa.Column("verdict", sa.String(8), nullable=False),
        sa.Column("points", sa.Float, nullable=False),
        sa.Column("decided_at", sa.BigInteger, nullable=False),
    )
    op.create_index("ix_decisions_user_decided", "decisions", ["user_id", "decided_at"])


def downgrade() -> None:
    op.drop_index("ix_decisions_user_decided", table_name="decisions")
    op.drop_table("decisions")
