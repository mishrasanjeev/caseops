"""Record a retained removal on matter documents (Delete, never a hard delete).

Revision ID: 20261203_0040
Revises: 20261202_0001
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml.
``matter_attachments.removed_at``, ``removed_by_membership_id`` and
``removal_reason`` record who deleted a matter document, when and why, under
the table's existing tenant-restricted legal-content profile. The row, its
stored bytes and its derived records are retained; no new retention, provider
transmission or disposition is authorized. ``db/matter_document_visibility.py``
hides a removed document from every ORM read.

All three columns are nullable and empty for every existing document, so code
released before this migration keeps reading and writing the table unchanged.
A partial index over removed rows keeps the derived-content filter (an
anti-join on removed documents) cheap.

MIGRATION-LOCK-RISK: acknowledged. Additive nullable columns, one foreign key,
its support index and one partial index on a bounded tenant table, within
env.py's migration lock and statement budgets; no backfill runs.
MIGRATION-ROLLBACK: restore-forward. Do not downgrade after any document was
deleted: the removal evidence would be lost and deleted documents would
reappear in every list, search and retrieval.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "20261203_0040"
down_revision = "20261202_0001"
branch_labels = None
depends_on = None

_TABLE = "matter_attachments"


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute("SET LOCAL lock_timeout = '5s'")
        op.execute("SET LOCAL statement_timeout = '60s'")
    columns = {column["name"] for column in sa.inspect(bind).get_columns(_TABLE)}
    with op.batch_alter_table(_TABLE) as batch:
        if "removed_at" not in columns:
            batch.add_column(sa.Column("removed_at", sa.DateTime(timezone=True), nullable=True))
        if "removed_by_membership_id" not in columns:
            batch.add_column(sa.Column("removed_by_membership_id", sa.String(36), nullable=True))
        if "removal_reason" not in columns:
            batch.add_column(sa.Column("removal_reason", sa.String(1000), nullable=True))
    with op.batch_alter_table(_TABLE) as batch:
        batch.create_foreign_key(
            "fk_matter_attachments_removed_by_membership_id",
            "company_memberships",
            ["removed_by_membership_id"],
            ["id"],
            ondelete="SET NULL",
        )
    indexes = {index["name"] for index in sa.inspect(bind).get_indexes(_TABLE)}
    if "ix_matter_attachments_removed_by_membership_id" not in indexes:
        op.create_index(
            "ix_matter_attachments_removed_by_membership_id",
            _TABLE,
            ["removed_by_membership_id"],
        )
    if "ix_matter_attachments_removed" not in indexes:
        op.create_index(
            "ix_matter_attachments_removed",
            _TABLE,
            ["id"],
            postgresql_where=sa.text("removed_at IS NOT NULL"),
            sqlite_where=sa.text("removed_at IS NOT NULL"),
        )


def downgrade() -> None:
    raise RuntimeError(
        "Matter document removal is restore-forward only; dropping it would return "
        "deleted documents to every list, search and retrieval."
    )
