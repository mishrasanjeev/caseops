"""Tie a communication's client to the communication's own firm.

Revision ID: 20261205_0001
Revises: 20261204_0001
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml.
``communications.client_id`` referenced ``clients.id`` alone, so the database
accepted a row of one firm that named another firm's client. The key becomes
``(client_id, company_id)`` referencing ``clients (id, company_id)``, which
``uq_clients_id_company`` already makes unique. No column, data class,
retention, provider transmission or disposition changes.

This migration writes, moves and clears no row. It first finds every row the
new key would reject (a client of another firm, or on SQLite one that no
longer exists) and refuses to run while any exist; what to do with such a row
is the owner's decision, not this migration's.

Delete behaviour changes from SET NULL to NO ACTION: deleting a client that a
communication names is refused, where the old key cleared the link. A
composite key with plain SET NULL would also clear ``company_id``, which is
NOT NULL; PostgreSQL's column-list form (``SET NULL (client_id)``) does not
exist on SQLite, where the local schema and tests run. NO ACTION rather than
RESTRICT because it checks at the end of the statement: a SQL delete of a
whole firm cascades to its clients and communications on SQLite whatever order
the tables were created in. No application path hard-deletes a client
(removal is an archive) or a firm.

MIGRATION-LOCK-RISK: acknowledged. On PostgreSQL both tables are locked
ACCESS EXCLUSIVE before anything else, ``clients`` first because requests read
a client before writing a communication; taking ``clients`` later, to drop the
old key, deadlocked with such a request. Reads and writes of ``clients`` and
``communications`` wait for one index build and one foreign-key validation on
``communications`` (one row per logged or sent communication). The 5 s lock
and 60 s statement budgets bound the wait; exceeding either fails the
migration with nothing changed.
MIGRATION-ROLLBACK: restore-forward. Code released before this migration needs
no schema change to run against it, so an application rollback needs no
downgrade. That code stores ``client_id`` unchecked, so during the window it
still serves, a request naming another firm's client fails at the insert
instead of being stored; on send-email the message has already gone out.
Dropping the key would let a cross-firm client be stored again.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "20261205_0001"
down_revision = "20261204_0001"
branch_labels = None
depends_on = None

_TABLE = "communications"
_KEY = "fk_communications_client_company"
_INDEX = "ix_communications_company_client"
# SQLite stored the original single-column key without a name; batch mode can
# drop it only under a naming convention that gives it this one. The rebuilt
# table also carries convention names for its three other foreign keys.
_UNNAMED_KEYS = {"fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s"}
_OLD_KEY_ON_SQLITE = "fk_communications_client_id_clients"

# Every row the new key would reject. On PostgreSQL the old key guarantees the
# client exists, so these are exactly the rows of
# CROSS_FIRM_COMMUNICATION_CLIENTS_SQL in
# tests/test_communication_client_tenant_scope_20261205.py, the read-only audit
# the owner runs by hand. SQLite's table rebuild does not validate keys, so
# there a dangling id must be found here or it would be copied silently.
_REJECTED_ROWS = sa.text(
    """
    SELECT c.id
    FROM communications AS c
    LEFT JOIN clients AS cl
      ON cl.id = c.client_id AND cl.company_id = c.company_id
    WHERE c.client_id IS NOT NULL AND cl.id IS NULL
    ORDER BY c.created_at, c.id
    """
)
_REPORTED_IDS = 20


def communications_the_key_rejects(bind) -> list[str]:
    """Ids of communications whose client is not one of their own firm's."""

    return [str(row[0]) for row in bind.execute(_REJECTED_ROWS)]


def upgrade() -> None:
    bind = op.get_bind()
    postgres = bind.dialect.name == "postgresql"
    if postgres:
        op.execute("SET LOCAL lock_timeout = '5s'")
        op.execute("SET LOCAL statement_timeout = '60s'")
        # Every lock this migration needs on the two tables, taken at once and
        # before any other statement, so it never holds one while waiting for
        # the other. It also keeps writers out from the check to the key.
        op.execute(f"LOCK TABLE clients, {_TABLE} IN ACCESS EXCLUSIVE MODE")
    elif bind.exec_driver_sql("PRAGMA foreign_keys").scalar():
        # The batch rebuild drops and recreates the table. With foreign keys
        # enforced that drop would delete or clear the rows that reference
        # communications (calendar candidates, mailbox imports, instructions).
        raise RuntimeError(
            "Refusing to rebuild communications on SQLite while foreign keys are "
            "enforced on the migration connection; its child rows would be "
            "deleted or cleared. Run the migration with PRAGMA foreign_keys=OFF."
        )

    rejected = communications_the_key_rejects(bind)
    if rejected:
        shown = ", ".join(rejected[:_REPORTED_IDS])
        more = len(rejected) - _REPORTED_IDS
        raise RuntimeError(
            f"{len(rejected)} communication row(s) name a client that belongs to "
            f"another firm or no longer exists; refusing to add {_KEY}. This "
            "migration changes no data. Run the read-only audit "
            "(CROSS_FIRM_COMMUNICATION_CLIENTS_SQL in "
            "apps/api/tests/test_communication_client_tenant_scope_20261205.py), "
            "have the owner decide on every row it returns, then run the migration "
            f"again. Communication ids: {shown}"
            + (f" and {more} more." if more > 0 else ".")
        )

    inspector = sa.inspect(bind)
    if _INDEX not in {index["name"] for index in inspector.get_indexes(_TABLE)}:
        op.create_index(_INDEX, _TABLE, ["company_id", "client_id"])

    foreign_keys = inspector.get_foreign_keys(_TABLE)
    if _KEY in {foreign_key["name"] for foreign_key in foreign_keys}:
        return
    if postgres:
        op.create_foreign_key(
            _KEY,
            _TABLE,
            "clients",
            ["client_id", "company_id"],
            ["id", "company_id"],
            ondelete="NO ACTION",
        )
        for foreign_key in foreign_keys:
            if (
                foreign_key["referred_table"] == "clients"
                and foreign_key["constrained_columns"] == ["client_id"]
            ):
                op.drop_constraint(foreign_key["name"], _TABLE, type_="foreignkey")
        return
    with op.batch_alter_table(_TABLE, naming_convention=_UNNAMED_KEYS) as batch:
        batch.drop_constraint(_OLD_KEY_ON_SQLITE, type_="foreignkey")
        batch.create_foreign_key(
            _KEY,
            "clients",
            ["client_id", "company_id"],
            ["id", "company_id"],
            ondelete="NO ACTION",
        )


def downgrade() -> None:
    raise RuntimeError(
        "The communication client firm key is restore-forward only; dropping it "
        "would let a communication name another firm's client again."
    )
