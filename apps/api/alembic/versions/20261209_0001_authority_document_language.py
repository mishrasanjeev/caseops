"""Record the language a judgment's source file is tagged with.

Revision ID: 20261209_0001
Revises: 20261204_0001
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml.
``authority_documents.language`` holds the language tag the public source put
in a judgment's file name ("en", "hin", "pun", ...), lower-cased, or NULL
when the name carries none. It is a fact about a public court document under
the table's existing public-authority profile; it adds no personal data, no
retention, no provider transmission and no disposition. A default judgment
search leaves out a row whose tag is not "en"
(``services/authority_search_defaults.py``); the row itself is kept.

The column is nullable and is NULL for every existing row, so code released
before this migration keeps reading and writing the table unchanged, and
until the backfill runs no judgment is hidden by it.

MIGRATION-LOCK-RISK: acknowledged. One additive nullable column with no
default and no index: a catalogue change that rewrites no row, within env.py's
migration lock and statement budgets. This migration deliberately runs no
backfill. Filling the column for the judgments already held is a separate,
batched step (``python -m caseops_api.scripts.backfill_authority_language``),
because an UPDATE of some 88,000 rows inside this transaction would hold the
table's exclusive lock, and with it every judgment search, until it finished.
MIGRATION-ROLLBACK: restore-forward. Do not downgrade after the backfill or
any ingest has filled the column: the tags would be lost and translated
copies would return to every default search.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "20261209_0001"
down_revision = "20261204_0001"
branch_labels = None
depends_on = None

_TABLE = "authority_documents"


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute("SET LOCAL lock_timeout = '5s'")
        op.execute("SET LOCAL statement_timeout = '60s'")
    columns = {column["name"] for column in sa.inspect(bind).get_columns(_TABLE)}
    if "language" not in columns:
        with op.batch_alter_table(_TABLE) as batch:
            batch.add_column(sa.Column("language", sa.String(8), nullable=True))


def downgrade() -> None:
    raise RuntimeError(
        "The judgment language tag is restore-forward only; dropping it would return "
        "translated copies to every default search."
    )
