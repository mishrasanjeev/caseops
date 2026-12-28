"""Add assistant session attachments, contract auto-archive fields, and notice email delivery fields.

Revision ID: 20261228_0002
Revises: 20261228_0001
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml.

Changes:
1. ``assistant_session_attachments``: persists chat-uploaded extracted document text
   bound to one Ask Workspace session (tenant + session + actor composite FKs,
   aligned retention_expires_at, content_sha256 deduplication per session).
2. ``contracts``: adds nullable ``previous_status`` and ``archived_at`` columns plus
   ``ix_contracts_company_archived_updated`` index, and backfills ``archived_at`` for
   existing ``status = 'terminated'`` rows so terminated contracts move into the
   Archived section without deleting any data.
3. ``company_notices``: adds nullable email delivery tracking columns
   (``last_emailed_at``, ``last_emailed_to``, ``last_email_status``,
   ``last_email_error``, ``last_email_communication_id``).

MIGRATION-LOCK-RISK: acknowledged. ``contracts`` and ``company_notices`` are low-row
tenant operational tables; PostgreSQL lock_timeout (5s) and statement_timeout (30s)
are set, all new columns are nullable, and index creation/backfill are bounded.
MIGRATION-ROLLBACK: restore-forward. Downgrade refuses before any DDL so session
attachment audit history, archived contract records, and notice email delivery logs
are never silently dropped.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "20261228_0002"
down_revision = "20261228_0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    is_pg = bind.dialect.name == "postgresql"
    if is_pg:
        op.execute("SET LOCAL lock_timeout = '5s'")
        op.execute("SET LOCAL statement_timeout = '30s'")

    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())

    if "assistant_session_attachments" not in existing_tables:
        op.create_table(
            "assistant_session_attachments",
            sa.Column("id", sa.String(length=36), primary_key=True, nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("session_id", sa.String(length=36), nullable=False),
            sa.Column("created_by_membership_id", sa.String(length=36), nullable=False),
            sa.Column("filename", sa.String(length=255), nullable=False),
            sa.Column("content_sha256", sa.String(length=64), nullable=False),
            sa.Column("char_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("page_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("content_text", sa.Text(), nullable=False),
            sa.Column("retention_expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(
                ["session_id", "company_id"],
                ["assistant_sessions.id", "assistant_sessions.company_id"],
                name="fk_assistant_attachment_session_company",
                ondelete="CASCADE",
            ),
            sa.ForeignKeyConstraint(
                ["created_by_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_assistant_attachment_actor_company",
                ondelete="RESTRICT",
            ),
            sa.UniqueConstraint(
                "session_id",
                "content_sha256",
                name="uq_assistant_attachment_session_sha256",
            ),
            sa.CheckConstraint("char_count >= 0", name="ck_assistant_attachment_char_count"),
            sa.CheckConstraint("page_count >= 0", name="ck_assistant_attachment_page_count"),
            sa.CheckConstraint(
                "length(trim(filename)) > 0",
                name="ck_assistant_attachment_filename_nonempty",
            ),
        )
        op.create_index(
            "ix_assistant_attachments_company_session",
            "assistant_session_attachments",
            ["company_id", "session_id"],
        )
        op.create_index(
            "ix_assistant_attachments_session_created",
            "assistant_session_attachments",
            ["session_id", "created_at"],
        )
        op.create_index(
            "ix_assistant_attachments_actor_company",
            "assistant_session_attachments",
            ["created_by_membership_id", "company_id"],
        )
        op.create_index(
            "ix_assistant_session_attachments_retention_expires_at",
            "assistant_session_attachments",
            ["retention_expires_at"],
        )

    contract_cols = {c["name"] for c in inspector.get_columns("contracts")}
    contract_indexes = {idx["name"] for idx in inspector.get_indexes("contracts")}
    if "previous_status" not in contract_cols:
        op.add_column(
            "contracts",
            sa.Column("previous_status", sa.String(length=24), nullable=True),
        )
    if "archived_at" not in contract_cols:
        op.add_column(
            "contracts",
            sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
        )
    if is_pg:
        existing_checks = {
            c["name"] for c in inspector.get_check_constraints("contracts")
        }
        if "ck_contracts_previous_status" not in existing_checks:
            op.create_check_constraint(
                "ck_contracts_previous_status",
                "contracts",
                "previous_status IS NULL OR previous_status IN "
                "('draft', 'under_review', 'negotiation', 'executed', 'expired', 'terminated')",
            )
    if "ix_contracts_company_archived_updated" not in contract_indexes:
        op.create_index(
            "ix_contracts_company_archived_updated",
            "contracts",
            ["company_id", "archived_at", "updated_at"],
        )
    op.execute(
        sa.text(
            "UPDATE contracts "
            "SET archived_at = COALESCE(updated_at, created_at) "
            "WHERE status = 'terminated' AND archived_at IS NULL"
        )
    )

    notice_cols = {c["name"] for c in inspector.get_columns("company_notices")}
    for col_name, col_type in (
        ("last_emailed_at", sa.DateTime(timezone=True)),
        ("last_emailed_to", sa.String(length=320)),
        ("last_email_status", sa.String(length=32)),
        ("last_email_error", sa.Text()),
        ("last_email_communication_id", sa.String(length=36)),
    ):
        if col_name not in notice_cols:
            op.add_column(
                "company_notices",
                sa.Column(col_name, col_type, nullable=True),
            )


def downgrade() -> None:
    raise RuntimeError(
        "20261228_0002 is restore-forward only; refusing destructive downgrade "
        "of assistant session attachments, contract archive state, and notice email logs."
    )
