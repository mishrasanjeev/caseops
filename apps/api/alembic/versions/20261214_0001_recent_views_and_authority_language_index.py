"""Add user_matter_recent_views table and authority_documents.language partial index.

Revision ID: 20261214_0001
Revises: 20261213_0001

MIGRATION-LOCK-RISK: acknowledged - creates one empty additive table
(``user_matter_recent_views``) with its composite tenant foreign keys and
lookup/FK support indexes, plus one partial B-tree index
(``ix_authority_documents_language``) over the small ``authority_documents``
metadata table (``WHERE language IS NOT NULL``). On PostgreSQL,
``SET LOCAL lock_timeout = '5s'`` and ``SET LOCAL statement_timeout = '10min'``
bound the transaction.
MIGRATION-ROLLBACK: restore-forward - per-membership recent matter view history
and the language filter index are retained additive schema; roll forward or
restore from backup instead of dropping schema in place.
DATA-GOVERNANCE-MAP: updated for user_matter_recent_views and
ix_authority_documents_language.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "20261214_0001"
down_revision = "20261213_0001"
branch_labels = None
depends_on = None


def _set_postgres_timeouts() -> None:
    if op.get_bind().dialect.name == "postgresql":
        op.execute(sa.text("SET LOCAL lock_timeout = '5s'"))
        op.execute(sa.text("SET LOCAL statement_timeout = '10min'"))


def upgrade() -> None:
    _set_postgres_timeouts()
    op.create_table(
        "user_matter_recent_views",
        sa.Column("company_id", sa.String(length=36), nullable=False),
        sa.Column("membership_id", sa.String(length=36), nullable=False),
        sa.Column("matter_id", sa.String(length=36), nullable=False),
        sa.Column("last_opened_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_user_matter_recent_views_matter_company",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_user_matter_recent_views_membership_company",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("company_id", "membership_id", "matter_id"),
    )
    op.create_index(
        "ix_user_matter_recent_views_lookup",
        "user_matter_recent_views",
        ["company_id", "membership_id", "last_opened_at", "matter_id"],
    )
    op.create_index(
        "ix_user_matter_recent_views_matter_company",
        "user_matter_recent_views",
        ["matter_id", "company_id"],
    )
    op.create_index(
        "ix_authority_documents_language",
        "authority_documents",
        ["language"],
        postgresql_where=sa.text("language IS NOT NULL"),
    )


def downgrade() -> None:
    raise RuntimeError("This migration is restore-forward only.")
