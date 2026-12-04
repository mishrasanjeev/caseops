"""Public Patent and Design Journal notices, and an application-number index.

Revision ID: 20261204_0001
Revises: 20261203_0040
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml. One new table,
``ip_public_journal_notices``, holds what the official Patent and Design
Journal prints: application publications, examination reports issued, grants
and design registrations, with page lineage and a text hash. It has no tenant
column and no tenant writes it. Applicant and agent addresses are not stored.

MIGRATION-LOCK-RISK: acknowledged. The new table and its indexes are empty.
The two indexes on an existing table, ``ip_public_journal_entries
(application_number)`` and its PostgreSQL trigram search index, are built on a platform-owned store that only the
scheduled journal job writes and that has held data since 2026-11-22; the build
runs under the lock and statement budgets below.
MIGRATION-ROLLBACK: restore-forward. Downgrade refuses before DDL because the
notices are retained public-source lineage that tenant matches will point to.
"""

import sqlalchemy as sa

from alembic import op

revision = "20261204_0001"
down_revision = "20261203_0040"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if op.get_bind().dialect.name == "postgresql":
        op.execute("SET LOCAL lock_timeout = '5s'")
        op.execute("SET LOCAL statement_timeout = '60s'")
    op.create_table(
        "ip_public_journal_notices",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("document_id", sa.String(36), nullable=False),
        sa.Column("notice_index", sa.Integer(), nullable=False),
        sa.Column("notice_kind", sa.String(40), nullable=False),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("review_reason", sa.String(200), nullable=True),
        sa.Column("page_start", sa.Integer(), nullable=False),
        sa.Column("page_end", sa.Integer(), nullable=False),
        sa.Column("journal_page", sa.String(20), nullable=True),
        sa.Column("application_number", sa.String(40), nullable=True),
        sa.Column("application_key", sa.String(40), nullable=True),
        sa.Column("patent_number", sa.String(20), nullable=True),
        sa.Column("design_number", sa.String(20), nullable=True),
        sa.Column("title", sa.String(1000), nullable=True),
        sa.Column("party_names_json", sa.JSON(), nullable=False),
        sa.Column("office", sa.String(80), nullable=True),
        sa.Column("event_date", sa.Date(), nullable=True),
        sa.Column("fields_json", sa.JSON(), nullable=False),
        sa.Column("search_text", sa.Text(), nullable=True),
        sa.Column("text_sha256", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["document_id"],
            ["ip_public_journal_documents.id"],
            name="fk_ip_public_journal_notice_document",
            ondelete="RESTRICT",
        ),
        sa.UniqueConstraint(
            "document_id", "notice_index", name="uq_ip_public_journal_notice_index"
        ),
        sa.CheckConstraint(
            "status IN ('parsed', 'needs_review')",
            name="ck_ip_public_journal_notice_status",
        ),
        sa.CheckConstraint(
            "notice_kind IN ('patent_publication', 'patent_examination_report', "
            "'patent_grant', 'design_registration', 'other_notice')",
            name="ck_ip_public_journal_notice_kind",
        ),
        sa.CheckConstraint(
            "status <> 'parsed' OR application_key IS NOT NULL OR design_number IS NOT NULL",
            name="ck_ip_public_journal_notice_parsed_identifier",
        ),
    )
    op.create_index(
        "ix_ip_public_journal_notices_application",
        "ip_public_journal_notices",
        ["application_key"],
    )
    op.create_index(
        "ix_ip_public_journal_notices_patent", "ip_public_journal_notices", ["patent_number"]
    )
    op.create_index(
        "ix_ip_public_journal_notices_design", "ip_public_journal_notices", ["design_number"]
    )
    op.create_index(
        "ix_ip_public_journal_notices_kind_date",
        "ip_public_journal_notices",
        ["notice_kind", "event_date"],
    )
    op.create_index(
        "ix_ip_public_journal_entries_application",
        "ip_public_journal_entries",
        ["application_number"],
    )
    if op.get_bind().dialect.name == "postgresql":
        # Journal search matches words with LIKE; trigram indexes keep that
        # bounded as the archive grows. pg_trgm is installed by 20260708_0001.
        op.execute(
            "CREATE INDEX ix_ip_public_journal_notices_search_trgm "
            "ON ip_public_journal_notices USING gin (search_text gin_trgm_ops)"
        )
        op.execute(
            "CREATE INDEX ix_ip_public_journal_entries_search_trgm "
            "ON ip_public_journal_entries USING gin "
            "(lower(coalesce(mark_text, '') || ' ' || coalesce(proprietor_name, '')) "
            "gin_trgm_ops)"
        )


def downgrade() -> None:
    raise RuntimeError(
        "Public journal notices are retained public-source lineage; restore-forward only."
    )
