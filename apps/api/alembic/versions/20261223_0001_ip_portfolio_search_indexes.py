"""Add IP portfolio search indexes for parties, scopes, and normalized identifiers.

Revision ID: 20261223_0001
Revises: 20261222_0001
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml.

Adds three search indexes eliminating tenant-wide sequential scans during IP
portfolio, family, and renewal-tracker free-text searches:

1. ``ix_ip_parties_party_name_trgm``: PostgreSQL GIN trigram index on
   ``lower(party_name)`` for active party rows (``WHERE effective_until IS NULL``).
2. ``ix_tm_scopes_specification_trgm``: PostgreSQL GIN trigram index on
   ``lower(specification)`` for active Nice-class scope rows
   (``WHERE effective_until IS NULL``).
3. ``ix_ip_identifiers_company_normalized``: tenant-scoped B-tree index on
   ``(company_id, normalized_value)`` covering identifier-kind-agnostic lookup.

No column, table, stored data class, retention period, provider transmission, or
disposition changes.

MIGRATION-LOCK-RISK: acknowledged. On PostgreSQL all three indexes are created
outside a transaction block via ``CREATE INDEX CONCURRENTLY IF NOT EXISTS`` with
``indisvalid AND indisready`` verification so reads and writes are never blocked.
MIGRATION-ROLLBACK: restore-forward. Downgrade refuses before any DDL so search
indexes are rolled forward rather than dropped in place.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "20261223_0001"
down_revision = "20261222_0001"
branch_labels = None
depends_on = None

# Statically resolvable literal DDL for governance index-inventory parsing.
POSTGRES_CONCURRENT_INDEXES: tuple[tuple[str, str], ...] = (
    (
        "ix_ip_parties_party_name_trgm",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_ip_parties_party_name_trgm "
        "ON ip_parties_and_roles USING gin (lower(party_name) gin_trgm_ops) "
        "WHERE effective_until IS NULL",
    ),
    (
        "ix_tm_scopes_specification_trgm",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_tm_scopes_specification_trgm "
        "ON trademark_application_scopes USING gin (lower(specification) gin_trgm_ops) "
        "WHERE effective_until IS NULL",
    ),
    (
        "ix_ip_identifiers_company_normalized",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_ip_identifiers_company_normalized "
        "ON ip_identifiers (company_id, normalized_value)",
    ),
)

_INDEX_HEALTH = sa.text(
    "SELECT i.indisvalid AND i.indisready "
    "FROM pg_index AS i "
    "JOIN pg_class AS c ON c.oid = i.indexrelid "
    "JOIN pg_namespace AS n ON n.oid = c.relnamespace "
    "WHERE n.nspname = current_schema() AND c.relname = :name"
)


def upgrade() -> None:
    bind = op.get_bind()
    dialect = bind.dialect.name
    if dialect not in {"postgresql", "sqlite"}:
        raise RuntimeError("Unsupported dialect for IP portfolio search index migration.")

    if dialect == "postgresql":
        schema = bind.scalar(sa.text("SELECT current_schema()"))
        if not schema:
            raise RuntimeError("Active PostgreSQL schema is unavailable.")
        quoted_schema = bind.dialect.identifier_preparer.quote(schema)
        with op.get_context().autocommit_block():
            op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")
            for index_name, ddl in POSTGRES_CONCURRENT_INDEXES:
                if bind.scalar(_INDEX_HEALTH, {"name": index_name}) is False:
                    quoted_index = bind.dialect.identifier_preparer.quote(index_name)
                    bind.exec_driver_sql(
                        f"DROP INDEX CONCURRENTLY IF EXISTS {quoted_schema}.{quoted_index}"
                    )
                op.execute(ddl)
                if bind.scalar(_INDEX_HEALTH, {"name": index_name}) is not True:
                    raise RuntimeError(f"PostgreSQL search index is not ready: {index_name}")
        return

    op.create_index(
        "ix_ip_identifiers_company_normalized",
        "ip_identifiers",
        ["company_id", "normalized_value"],
        unique=False,
        if_not_exists=True,
    )


def downgrade() -> None:
    raise RuntimeError("IP portfolio search indexes are restore-forward only.")
