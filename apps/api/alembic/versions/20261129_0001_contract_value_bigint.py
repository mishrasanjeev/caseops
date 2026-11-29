"""Widen contracts.total_value_minor to BIGINT.

Revision ID: 20261129_0001
Revises: 20261126_0201
DATA-GOVERNANCE-MAP: updated
MIGRATION-LOCK-RISK: acknowledged. INTEGER to BIGINT rewrites the contracts
table under an ACCESS EXCLUSIVE lock on PostgreSQL. The table holds one row per
tenant contract (no blobs; attachments live in their own tables), so the rewrite
is short; lock and statement timeouts bound it and fail the deploy instead of
queueing writers. Every stored value is kept exactly: the cast is widening.
MIGRATION-ROLLBACK: restore-forward. Once a contract above Rs 2,14,74,836.47 is
saved, narrowing the column would refuse or corrupt a lawyer's recorded value,
so the downgrade refuses before any DDL, like the heads below it.

The column was a 32-bit INTEGER, which capped a contract at about Rs 2.1 crore.
The API now accepts the same range as Matter claim amounts (BIGINT, bounded at
the largest integer a browser represents exactly).
"""

import sqlalchemy as sa

from alembic import op

revision = "20261129_0001"
down_revision = "20261126_0201"
branch_labels = None
depends_on = None

_TABLE = "contracts"
_COLUMN = "total_value_minor"


def upgrade() -> None:
    if op.get_bind().dialect.name == "postgresql":
        op.execute("SET LOCAL lock_timeout = '5s'")
        op.execute("SET LOCAL statement_timeout = '60s'")
    with op.batch_alter_table(_TABLE) as batch:
        batch.alter_column(
            _COLUMN,
            existing_type=sa.Integer(),
            type_=sa.BigInteger(),
            existing_nullable=True,
        )


def downgrade() -> None:
    raise RuntimeError(
        "Contract values above the 32-bit range are retained; restore-forward only."
    )
