"""Add ranked_sets: the sets of spots the server deals for ranked play, so it can grade the answers against what it
dealt and refuse a second submit (docs/ranked-6max.md).

Revision ID: 0006
Revises: 0005
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "ranked_sets",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("user_id", UUID(as_uuid=True), nullable=False),
        sa.Column("seed", sa.BigInteger, nullable=False),
        sa.Column("spots", JSONB, nullable=False),
        sa.Column("dealt_at", sa.BigInteger, nullable=False),
        sa.Column("expires_at", sa.BigInteger, nullable=False),
        sa.Column("submitted_at", sa.BigInteger, nullable=True),
        sa.Column("correct", sa.Integer, nullable=True),
    )
    op.create_index("ix_ranked_sets_user_dealt", "ranked_sets", ["user_id", "dealt_at"])


def downgrade() -> None:
    op.drop_index("ix_ranked_sets_user_dealt", table_name="ranked_sets")
    op.drop_table("ranked_sets")
