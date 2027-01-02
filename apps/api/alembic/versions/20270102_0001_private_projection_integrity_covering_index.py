"""Add covering partial index for active-generation private projection integrity scans.

Revision ID: 20270102_0001
Revises: 20270101_0001
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml.

``inspect_private_index_integrity`` reads every live (non-tombstoned) row of a
tenant's active generation ordered by ``id`` to compute the generation manifest
hash and source-currentness map. Previously the best index on
``private_index_projections`` was ``ix_private_projection_prefilter
(company_id, generation_id, is_tombstoned, source_type, source_id)``, which did
not cover ``id``, ``source_version``, or ``content_sha256`` and forced heap
fetches over wide ``content_text`` / ``embedding_json`` pages plus an in-memory
sort (~8-18s on 48k-projection tenants and >10s timeouts on cold cache).

This migration adds ``ix_private_projection_live_integrity`` concurrently on
PostgreSQL (and with matching partial predicate ``WHERE NOT is_tombstoned`` on
SQLite) over ``(company_id, generation_id, id, source_type, source_id,
source_version, content_sha256)`` so PostgreSQL serves the scan in order via an
Index-Only Scan with zero sort and minimal I/O.

No column, table, stored data class, retention period, provider transmission, or
disposition changes.

MIGRATION-LOCK-RISK: acknowledged. On PostgreSQL the partial covering index is
built concurrently outside a transaction block; an interrupted invalid build of
the same shape is dropped concurrently and rebuilt, and any conflicting index
shape refuses before DDL.
MIGRATION-ROLLBACK: safe. Downgrade removes only this support index; no column,
row, generation, tombstone, or audit record changes.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "20270102_0001"
down_revision = "20270101_0001"
branch_labels = None
depends_on = None

TABLE = "private_index_projections"
NAME = "ix_private_projection_live_integrity"
COLUMNS = [
    "company_id",
    "generation_id",
    "id",
    "source_type",
    "source_id",
    "source_version",
    "content_sha256",
]
SQLITE_PREDICATE = "NOT is_tombstoned"
POSTGRES_PREDICATES = frozenset({"(NOT is_tombstoned)", "NOT is_tombstoned"})

# Statically resolvable literal DDL for governance index-inventory parsing.
POSTGRES_CONCURRENT_INDEX_DDL = (
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_private_projection_live_integrity "
    "ON private_index_projections "
    "(company_id, generation_id, id, source_type, source_id, source_version, content_sha256) "
    "WHERE NOT is_tombstoned"
)

_INDEX_STATE = sa.text("""
    SELECT c.relkind, t.relname AS owner, tn.nspname AS owner_schema,
           am.amname AS method, i.indisvalid, i.indisready, i.indisunique,
           i.indexprs IS NULL AS expression_free,
           pg_get_expr(i.indpred, i.indrelid) AS predicate,
           i.indnkeyatts = i.indnatts AS no_includes,
           ARRAY(SELECT a.attname FROM unnest(i.indkey) WITH ORDINALITY k(attnum, pos)
                 JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
                 ORDER BY k.pos) AS columns,
           current_schema() AS schema
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_index i ON i.indexrelid = c.oid
    LEFT JOIN pg_class t ON t.oid = i.indrelid
    LEFT JOIN pg_namespace tn ON tn.oid = t.relnamespace
    LEFT JOIN pg_am am ON am.oid = c.relam
    WHERE n.nspname = current_schema() AND c.relname = :name
""")


def _postgres_state(bind):
    state = bind.execute(_INDEX_STATE, {"name": NAME}).mappings().first()
    if state is not None and not (
        state["relkind"] == "i"
        and state["owner"] == TABLE
        and state["owner_schema"] == state["schema"]
        and state["method"] == "btree"
        and state["indisunique"] is False
        and state["expression_free"]
        and state["predicate"] in POSTGRES_PREDICATES
        and state["no_includes"]
        and list(state["columns"]) == COLUMNS
    ):
        raise RuntimeError("Private projection live integrity index has a conflicting shape.")
    return state


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        schema = bind.scalar(sa.text("SELECT current_schema()"))
        if not schema:
            raise RuntimeError("Private projection live integrity index schema is unavailable.")
        with op.get_context().autocommit_block():
            state = _postgres_state(bind)
            if state is not None and not (state["indisvalid"] and state["indisready"]):
                op.drop_index(NAME, table_name=TABLE, schema=schema, postgresql_concurrently=True)
                state = None
            if state is None:
                op.execute(sa.text(POSTGRES_CONCURRENT_INDEX_DDL))
                state = _postgres_state(bind)
            if state is None or not (state["indisvalid"] and state["indisready"]):
                raise RuntimeError("Private projection live integrity index is invalid.")
        return

    existing = {idx["name"] for idx in sa.inspect(bind).get_indexes(TABLE)}
    if NAME not in existing:
        op.create_index(
            NAME,
            TABLE,
            COLUMNS,
            unique=False,
            sqlite_where=sa.text(SQLITE_PREDICATE),
        )


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        schema = bind.scalar(sa.text("SELECT current_schema()"))
        if not schema:
            raise RuntimeError("Private projection live integrity index schema is unavailable.")
        with op.get_context().autocommit_block():
            state = _postgres_state(bind)
            if state is not None:
                op.drop_index(NAME, table_name=TABLE, schema=schema, postgresql_concurrently=True)
        return

    existing = {idx["name"] for idx in sa.inspect(bind).get_indexes(TABLE)}
    if NAME in existing:
        op.drop_index(NAME, table_name=TABLE)
