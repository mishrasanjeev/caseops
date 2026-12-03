"""Let a user delete an assistant conversation from their workspace.

Revision ID: 20261202_0001
Revises: 20261129_0001
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml. Only the allowed values
of ``assistant_sessions.status`` change: ``deleted`` joins ``active`` and
``archived``. No column, index, retention, provider transmission or
disposition changes. A deleted conversation is hidden from its creator and
cannot be reopened, asked, exported or rated; its row and turns stay retained
until ``retention_expires_at`` and destruction remains the governed
legal-hold-aware disposition workflow's decision (IPLF-071).

MIGRATION-LOCK-RISK: acknowledged. Replacing one CHECK constraint on a bounded
tenant table validates existing rows (all are 'active' or 'archived') under
env.py's lock and statement budgets; no backfill runs.
MIGRATION-ROLLBACK: restore-forward. Once a conversation is deleted, restoring
the narrower constraint would refuse the row or require resurrecting a
conversation its owner deleted, so the downgrade refuses before any DDL.
"""

from __future__ import annotations

from alembic import op

revision = "20261202_0001"
down_revision = "20261129_0001"
branch_labels = None
depends_on = None

_TABLE = "assistant_sessions"
_CHECK = "ck_assistant_session_status"


def upgrade() -> None:
    if op.get_bind().dialect.name == "postgresql":
        op.execute("SET LOCAL lock_timeout = '5s'")
        op.execute("SET LOCAL statement_timeout = '60s'")
    with op.batch_alter_table(_TABLE) as batch:
        batch.drop_constraint(_CHECK, type_="check")
        batch.create_check_constraint(_CHECK, "status IN ('active', 'archived', 'deleted')")


def downgrade() -> None:
    raise RuntimeError(
        "Assistant conversation deletion is restore-forward only; narrowing the status "
        "constraint would refuse or resurrect conversations their owners deleted."
    )
