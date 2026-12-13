"""Add append-only trademark filing transaction correction lineage.

Revision ID: 20261213_0001
Revises: 20261210_0002

MIGRATION-LOCK-RISK: acknowledged - creates one empty additive append-only
table, its covering indexes, and append-only triggers; no existing rows are
scanned or rewritten. On PostgreSQL, ``SET LOCAL lock_timeout = '5s'`` and
``SET LOCAL statement_timeout = '10min'`` bound the transaction.
MIGRATION-ROLLBACK: restore-forward after any filing transaction correction
exists because the rows are retained legal evidence.
DATA-GOVERNANCE-MAP: updated for ip_filing_transaction_corrections append-only
correction lineage.
"""

from __future__ import annotations

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "20261213_0001"
down_revision = "20261210_0002"
branch_labels = None
depends_on = None


def _jsonb_type() -> sa.types.TypeEngine:
    return sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def _set_postgres_timeouts() -> None:
    if op.get_bind().dialect.name == "postgresql":
        op.execute(sa.text("SET LOCAL lock_timeout = '5s'"))
        op.execute(sa.text("SET LOCAL statement_timeout = '10min'"))


def _create_append_only_guard() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute(
            sa.text(
                """
                CREATE OR REPLACE FUNCTION prevent_ip_filing_txn_correction_mutation()
                RETURNS trigger AS $$
                BEGIN
                    RAISE EXCEPTION 'IP filing transaction corrections are append-only';
                END;
                $$ LANGUAGE plpgsql
                """
            )
        )
        op.execute(
            sa.text(
                """
                CREATE TRIGGER trg_ip_filing_txn_corrections_append_only
                BEFORE UPDATE OR DELETE ON ip_filing_transaction_corrections
                FOR EACH ROW EXECUTE FUNCTION prevent_ip_filing_txn_correction_mutation()
                """
            )
        )
        op.execute(
            sa.text(
                """
                CREATE TRIGGER trg_ip_filing_txn_corrections_append_only_truncate
                BEFORE TRUNCATE ON ip_filing_transaction_corrections
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_ip_filing_txn_correction_mutation()
                """
            )
        )
    elif bind.dialect.name == "sqlite":
        for operation in ("UPDATE", "DELETE"):
            op.execute(
                sa.text(
                    f"""
                    CREATE TRIGGER trg_ip_filing_txn_corrections_append_only_{operation.lower()}
                    BEFORE {operation} ON ip_filing_transaction_corrections
                    BEGIN
                        SELECT RAISE(ABORT, 'IP filing transaction corrections are append-only');
                    END
                    """
                )
            )


def _drop_append_only_guard() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute(
            sa.text(
                "DROP TRIGGER IF EXISTS trg_ip_filing_txn_corrections_append_only_truncate "
                "ON ip_filing_transaction_corrections"
            )
        )
        op.execute(
            sa.text(
                "DROP TRIGGER IF EXISTS trg_ip_filing_txn_corrections_append_only "
                "ON ip_filing_transaction_corrections"
            )
        )
        op.execute(
            sa.text("DROP FUNCTION IF EXISTS prevent_ip_filing_txn_correction_mutation()")
        )
    elif bind.dialect.name == "sqlite":
        op.execute(
            sa.text("DROP TRIGGER IF EXISTS trg_ip_filing_txn_corrections_append_only_update")
        )
        op.execute(
            sa.text("DROP TRIGGER IF EXISTS trg_ip_filing_txn_corrections_append_only_delete")
        )


def upgrade() -> None:
    _set_postgres_timeouts()
    op.create_table(
        "ip_filing_transaction_corrections",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("company_id", sa.String(length=36), nullable=False),
        sa.Column("docket_id", sa.String(length=36), nullable=False),
        sa.Column("application_id", sa.String(length=36), nullable=False),
        sa.Column("transaction_id", sa.String(length=36), nullable=False),
        sa.Column("external_reference", sa.String(length=255), nullable=False),
        sa.Column("evidence_reference", sa.String(length=500), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("correction_reason", sa.String(length=500), nullable=False),
        sa.Column("details_json", _jsonb_type(), nullable=False),
        sa.Column("corrected_by_membership_id", sa.String(length=36), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "length(trim(correction_reason)) >= 5",
            name="ck_ip_filing_txn_corr_reason_nonblank",
        ),
        sa.ForeignKeyConstraint(
            ["transaction_id", "company_id"],
            ["ip_filing_transactions.id", "ip_filing_transactions.company_id"],
            name="fk_ip_filing_txn_corr_transaction_company",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_filing_txn_corr_docket_company",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["application_id", "company_id"],
            ["trademark_applications.id", "trademark_applications.company_id"],
            name="fk_ip_filing_txn_corr_application_company",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["corrected_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_filing_txn_corr_actor_company",
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("id", "company_id", name="uq_ip_filing_txn_correction_id_company"),
    )
    op.create_index(
        "ix_ip_filing_txn_corrections_company_txn_created",
        "ip_filing_transaction_corrections",
        ["company_id", "transaction_id", "created_at"],
    )
    op.create_index(
        "ix_ip_filing_txn_corrections_docket_company",
        "ip_filing_transaction_corrections",
        ["docket_id", "company_id"],
    )
    op.create_index(
        "ix_ip_filing_txn_corrections_application_company",
        "ip_filing_transaction_corrections",
        ["application_id", "company_id"],
    )
    op.create_index(
        "ix_ip_filing_txn_corrections_actor_company",
        "ip_filing_transaction_corrections",
        ["corrected_by_membership_id", "company_id"],
    )
    _create_append_only_guard()


def downgrade() -> None:
    _set_postgres_timeouts()
    retained = (
        op.get_bind()
        .execute(sa.text("SELECT count(*) FROM ip_filing_transaction_corrections"))
        .scalar_one()
    )
    if retained:
        raise RuntimeError(
            "refusing to downgrade: retained IP filing transaction correction evidence exists"
        )
    _drop_append_only_guard()
    for index_name in (
        "ix_ip_filing_txn_corrections_actor_company",
        "ix_ip_filing_txn_corrections_application_company",
        "ix_ip_filing_txn_corrections_docket_company",
        "ix_ip_filing_txn_corrections_company_txn_created",
    ):
        op.drop_index(index_name, table_name="ip_filing_transaction_corrections")
    op.drop_table("ip_filing_transaction_corrections")
