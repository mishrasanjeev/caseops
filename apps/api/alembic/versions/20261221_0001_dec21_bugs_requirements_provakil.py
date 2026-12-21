"""Add Dec 21 2026 additive schema columns and matter_court_cards table.

Revision ID: 20261221_0001
Revises: 20261217_0002
DATA-GOVERNANCE-MAP: updated (adds nullable matters.item_number for eCourts and
bulk/manual matter item tracking, nullable matter_hearings.court_number,
matter_hearings.item_number and matter_hearings.cause_list_notes for separate
cause-list columns and persistent per-hearing notes, and tenant-scoped
matter_court_cards for custom court-wise monitoring cards).
MIGRATION-ROLLBACK: restore-forward - strictly additive nullable columns and a
new empty table; roll forward or restore from backup instead of dropping schema
in place.
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "20261221_0001"
down_revision = "20261217_0002"
branch_labels = None
depends_on = None


def _set_postgres_timeouts() -> None:
    if op.get_bind().dialect.name == "postgresql":
        op.execute(sa.text("SET LOCAL lock_timeout = '5s'"))
        op.execute(sa.text("SET LOCAL statement_timeout = '10min'"))


def upgrade() -> None:
    _set_postgres_timeouts()
    bind = op.get_bind()
    inspector = sa.inspect(bind)

    matter_cols = {col["name"] for col in inspector.get_columns("matters")}
    if "item_number" not in matter_cols:
        op.add_column(
            "matters",
            sa.Column("item_number", sa.String(length=80), nullable=True),
        )

    hearing_cols = {col["name"] for col in inspector.get_columns("matter_hearings")}
    if "court_number" not in hearing_cols:
        op.add_column(
            "matter_hearings",
            sa.Column("court_number", sa.String(length=120), nullable=True),
        )
    if "item_number" not in hearing_cols:
        op.add_column(
            "matter_hearings",
            sa.Column("item_number", sa.String(length=80), nullable=True),
        )
    if "cause_list_notes" not in hearing_cols:
        op.add_column(
            "matter_hearings",
            sa.Column("cause_list_notes", sa.Text(), nullable=True),
        )

    if not inspector.has_table("matter_court_cards"):
        op.create_table(
            "matter_court_cards",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("created_by_membership_id", sa.String(length=36), nullable=True),
            sa.Column("title", sa.String(length=160), nullable=False),
            sa.Column("court_name", sa.String(length=255), nullable=True),
            sa.Column("forum_level", sa.String(length=40), nullable=True),
            sa.Column("practice_area", sa.String(length=120), nullable=True),
            sa.Column("position", sa.Integer(), server_default="0", nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["created_by_membership_id"],
                ["company_memberships.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["created_by_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_matter_court_cards_creator_membership_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("id", "company_id", name="uq_matter_court_cards_id_company"),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty matter_court_cards table (0 rows)
        op.create_index(
            "ix_matter_court_cards_company_position",
            "matter_court_cards",
            ["company_id", "position"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty matter_court_cards table (0 rows)
        op.create_index(
            "ix_fk_matter_court_cards_creator_membership_company",
            "matter_court_cards",
            ["created_by_membership_id", "company_id"],
            unique=False,
        )


def downgrade() -> None:
    raise RuntimeError("This migration is restore-forward only.")
