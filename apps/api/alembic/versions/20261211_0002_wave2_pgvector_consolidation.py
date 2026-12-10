"""Consolidate pgvector storage across statute chunks and private projections.

Revision ID: 20261211_0002
Revises: 20261211_0001
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml.
This migration relaxes ``statute_section_chunks.embedding_json`` to nullable so
PostgreSQL deployments can store 1024-dim statute vectors solely in pgvector's
``embedding_vector`` column without dual-writing JSON text, while SQLite test
deployments continue storing ``embedding_json``.

On PostgreSQL, this migration also adds the derived pgvector column
``private_index_projections.embedding_vector vector(1024)`` (intentionally kept
outside the portable SQLAlchemy ORM so SQLite and ``ORM_SCHEMA_FINGERPRINT``
remain unchanged), strengthens ``ck_private_projection_tombstone_shape`` to
require ``embedding_vector IS NULL`` on every tombstoned row, and builds the
partial HNSW index ``ix_private_index_projections_embedding_hnsw`` concurrently
over active non-tombstoned rows with vectors. ``ix_private_projection_retained_payload``
from ``20261106_0002`` is deliberately left untouched.

MIGRATION-LOCK-RISK: acknowledged. On PostgreSQL, ``SET LOCAL lock_timeout = '5s'``
and ``SET LOCAL statement_timeout = '60s'`` bound the metadata-only transaction:
``DROP NOT NULL`` on ``statute_section_chunks.embedding_json``,
``ADD COLUMN IF NOT EXISTS embedding_vector vector(1024)`` on
``private_index_projections``, and replacing ``ck_private_projection_tombstone_shape``
with ``NOT VALID`` do not scan or rewrite table rows. Constraint validation
(``VALIDATE CONSTRAINT``, ``SHARE UPDATE EXCLUSIVE``) and concurrent HNSW index
creation for ``ix_private_index_projections_embedding_hnsw`` run outside the
transaction in ``autocommit_block()`` without blocking reads or writes. SQLite applies ``batch_alter_table`` only on ``statute_section_chunks``.
MIGRATION-ROLLBACK: restore-forward. Downgrade refuses before any DDL so no
nullable statute column, pgvector column, hardened tombstone constraint, or
concurrent HNSW index is dropped destructively.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "20261211_0002"
down_revision = "20261211_0001"
branch_labels = None
depends_on = None

_STATUTE_TABLE = "statute_section_chunks"
_PRIVATE_TABLE = "private_index_projections"
_TOMBSTONE_CONSTRAINT = "ck_private_projection_tombstone_shape"
_PRIVATE_HNSW_INDEX = "ix_private_index_projections_embedding_hnsw"
_EMBEDDING_DIMS = 1024

_TOMBSTONE_CONSTRAINT_SQL = (
    "(is_tombstoned = false AND tombstoned_at IS NULL AND tombstone_reason IS NULL) OR "
    "(is_tombstoned = true AND tombstoned_at IS NOT NULL "
    "AND tombstone_reason IS NOT NULL AND content_text = '' "
    "AND embedding_json IS NULL AND embedding_vector IS NULL)"
)

_PG_CONSTRAINT_STATE = sa.text(
    """
    SELECT pg_get_constraintdef(c.oid) AS definition, c.convalidated AS validated
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = current_schema()
      AND t.relname = 'private_index_projections'
      AND c.conname = 'ck_private_projection_tombstone_shape'
    """
)

_PG_HNSW_INDEX_STATE = sa.text(
    """
    SELECT i.indisvalid, i.indisready
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_index i ON i.indexrelid = c.oid
    WHERE n.nspname = current_schema()
      AND c.relname = 'ix_private_index_projections_embedding_hnsw'
    """
)


def upgrade() -> None:
    bind = op.get_bind()
    dialect = bind.dialect.name
    if dialect not in {"postgresql", "sqlite"}:
        raise RuntimeError("Unsupported dialect for Wave 2 pgvector consolidation migration.")

    if dialect == "postgresql":
        op.execute("SET LOCAL lock_timeout = '5s'")
        op.execute("SET LOCAL statement_timeout = '60s'")
        op.alter_column(
            _STATUTE_TABLE,
            "embedding_json",
            existing_type=sa.Text(),
            nullable=True,
        )
        op.execute("CREATE EXTENSION IF NOT EXISTS vector")
        op.execute(
            f"ALTER TABLE {_PRIVATE_TABLE} "
            f"ADD COLUMN IF NOT EXISTS embedding_vector vector({_EMBEDDING_DIMS})"
        )

        constraint_state = bind.execute(_PG_CONSTRAINT_STATE).mappings().first()
        needs_constraint_swap = (
            constraint_state is None
            or "embedding_vector IS NULL" not in str(constraint_state["definition"] or "")
        )
        needs_validate = needs_constraint_swap or not bool(constraint_state["validated"])
        if needs_constraint_swap:
            op.execute(
                f"ALTER TABLE {_PRIVATE_TABLE} "
                f"DROP CONSTRAINT IF EXISTS {_TOMBSTONE_CONSTRAINT}"
            )
            op.execute(
                f"ALTER TABLE {_PRIVATE_TABLE} "
                f"ADD CONSTRAINT {_TOMBSTONE_CONSTRAINT} "
                f"CHECK ({_TOMBSTONE_CONSTRAINT_SQL}) NOT VALID"
            )

        with op.get_context().autocommit_block():
            if needs_validate:
                op.execute(
                    f"ALTER TABLE {_PRIVATE_TABLE} "
                    f"VALIDATE CONSTRAINT {_TOMBSTONE_CONSTRAINT}"
                )
            index_state = bind.execute(_PG_HNSW_INDEX_STATE).mappings().first()
            if index_state is not None and not (
                index_state["indisvalid"] and index_state["indisready"]
            ):
                op.execute(
                    "DROP INDEX CONCURRENTLY IF EXISTS "
                    "ix_private_index_projections_embedding_hnsw"
                )
                index_state = None
            if index_state is None:
                op.execute(
                    "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
                    "ix_private_index_projections_embedding_hnsw "
                    "ON private_index_projections "
                    "USING hnsw (embedding_vector vector_cosine_ops) "
                    "WITH (m = 16, ef_construction = 64) "
                    "WHERE is_tombstoned = false AND embedding_vector IS NOT NULL"
                )
            index_state = bind.execute(_PG_HNSW_INDEX_STATE).mappings().first()
            if (
                index_state is None
                or not index_state["indisvalid"]
                or not index_state["indisready"]
            ):
                raise RuntimeError(
                    "Private projection embedding HNSW index is not valid and ready."
                )
        return

    columns = {
        column["name"]: column
        for column in sa.inspect(bind).get_columns(_STATUTE_TABLE)
    }
    if columns.get("embedding_json", {}).get("nullable") is False:
        with op.batch_alter_table(_STATUTE_TABLE) as batch_op:
            batch_op.alter_column(
                "embedding_json",
                existing_type=sa.Text(),
                nullable=True,
            )


def downgrade() -> None:
    raise RuntimeError(
        "Wave 2 pgvector consolidation is restore-forward only."
    )
