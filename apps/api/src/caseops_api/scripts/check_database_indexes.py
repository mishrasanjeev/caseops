from __future__ import annotations

import argparse
import json
import logging
import os
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import sqlalchemy as sa
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy.engine import Connection

from caseops_api.db.base import Base
from caseops_api.db.index_coverage import columns_cover, database_foreign_key_gaps
from caseops_api.db.session import get_engine
from caseops_api.db.version_identity import version_identity_index_issues

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class DeclaredIndex:
    columns: tuple[str, ...] | None
    requires_exact_name: bool
    postgresql_only: bool = False


# PostgreSQL-only HNSW vector and GIN trigram indexes created in migrations
# (not declared on SQLAlchemy ORM metadata). Verified when their owner table exists.
REQUIRED_POSTGRES_SPECIAL_INDEXES: tuple[tuple[str, str, str], ...] = (
    ("authority_document_chunks", "ix_authority_document_chunks_embedding_hnsw", "hnsw"),
    ("matter_attachment_chunks", "ix_matter_attachment_chunks_embedding_hnsw", "hnsw"),
    ("statute_section_chunks", "ix_statute_section_chunks_embedding_hnsw", "hnsw"),
    ("private_index_projections", "ix_private_index_projections_embedding_hnsw", "hnsw"),
    ("authority_documents", "ix_authority_documents_act_section_trgm", "gin"),
    ("authority_documents", "ix_authority_documents_citation_trgm", "gin"),
    ("authority_documents", "ix_authority_documents_court_name_trgm", "gin"),
    ("authority_documents", "ix_authority_documents_judge_trgm", "gin"),
    ("authority_documents", "ix_authority_documents_name_prefilter_trgm", "gin"),
    ("authority_documents", "ix_authority_documents_party_trgm", "gin"),
    ("audit_events", "ix_audit_events_search_trgm", "gin"),
    ("clients", "ix_clients_name_trgm", "gin"),
    ("ip_assets", "ix_ip_assets_title_trgm", "gin"),
    ("ip_docket_records", "ix_ip_docket_records_identifier_trgm", "gin"),
    ("ip_docket_records", "ix_ip_docket_records_title_trgm", "gin"),
    ("ip_parties_and_roles", "ix_ip_parties_party_name_trgm", "gin"),
    ("ip_public_journal_entries", "ix_ip_public_journal_entries_search_trgm", "gin"),
    ("ip_public_journal_notices", "ix_ip_public_journal_notices_search_trgm", "gin"),
    ("matters", "ix_matters_case_number_trgm", "gin"),
    ("matters", "ix_matters_client_name_trgm", "gin"),
    ("matters", "ix_matters_cnr_number_trgm", "gin"),
    ("matters", "ix_matters_filing_number_trgm", "gin"),
    ("matters", "ix_matters_matter_code_trgm", "gin"),
    ("matters", "ix_matters_opposing_party_trgm", "gin"),
    ("matters", "ix_matters_temporary_e_case_number_trgm", "gin"),
    ("matters", "ix_matters_title_trgm", "gin"),
    ("private_index_projections", "ix_private_projection_content_trgm", "gin"),
    ("trademark_application_scopes", "ix_tm_scopes_specification_trgm", "gin"),
)

_UNUSED_INDEX_MIN_BYTES = 1024 * 1024


def _alembic_config_path() -> Path:
    configured = os.getenv("CASEOPS_ALEMBIC_CONFIG")
    candidates = [Path(configured)] if configured else []
    candidates.append(Path.cwd() / "alembic.ini")
    candidates.extend(parent / "alembic.ini" for parent in Path(__file__).resolve().parents)
    for candidate in candidates:
        if candidate.is_file():
            return candidate.resolve()
    raise RuntimeError("could not locate alembic.ini for schema-head verification")


def _required_schema_revision() -> str:
    config_path = _alembic_config_path()
    config = Config(str(config_path))
    script_location = config.get_main_option("script_location")
    if not script_location:
        raise RuntimeError("alembic.ini does not declare script_location")
    script_path = Path(script_location)
    if not script_path.is_absolute():
        config.set_main_option(
            "script_location", str((config_path.parent / script_path).resolve())
        )
    heads = ScriptDirectory.from_config(config).get_heads()
    if len(heads) != 1:
        raise RuntimeError(f"expected one Alembic head, found {sorted(heads)}")
    return heads[0]


def _declared_index_columns(index: sa.Index) -> tuple[str, ...] | None:
    names = [getattr(expression, "name", None) for expression in index.expressions]
    return tuple(str(name) for name in names) if all(names) else None


def _declared_indexes() -> dict[str, dict[str, DeclaredIndex]]:
    return {
        table.name: {
            index.name: DeclaredIndex(
                columns=_declared_index_columns(index),
                requires_exact_name=not index._column_flag,  # noqa: SLF001
                postgresql_only=bool(index.info.get("caseops_postgresql_only")),
            )
            for index in table.indexes
            if index.name and not index.name.startswith("ix_fk_")
        }
        for table in Base.metadata.tables.values()
    }


def _invalid_postgres_indexes(connection: Connection) -> list[dict[str, Any]]:
    if connection.dialect.name != "postgresql":
        return []
    rows = connection.execute(
        sa.text(
            """
            SELECT ns.nspname AS schema_name, tbl.relname AS table_name,
                   idx.relname AS index_name, i.indisvalid, i.indisready
            FROM pg_index AS i
            JOIN pg_class AS idx ON idx.oid = i.indexrelid
            JOIN pg_class AS tbl ON tbl.oid = i.indrelid
            JOIN pg_namespace AS ns ON ns.oid = tbl.relnamespace
            WHERE ns.nspname = current_schema()
              AND (NOT i.indisvalid OR NOT i.indisready)
            ORDER BY tbl.relname, idx.relname
            """
        )
    ).mappings()
    return [dict(row) for row in rows]


def _special_postgres_index_issues(
    connection: Connection,
    *,
    table_names: set[str],
) -> list[dict[str, Any]]:
    """Verify every required HNSW vector and GIN trigram index exists and is valid."""
    if connection.dialect.name != "postgresql":
        return []
    applicable = [
        spec for spec in REQUIRED_POSTGRES_SPECIAL_INDEXES if spec[0] in table_names
    ]
    if not applicable:
        return []
    expected_names = [spec[1] for spec in applicable]
    rows = connection.execute(
        sa.text(
            """
            SELECT tbl.relname AS table_name,
                   idx.relname AS index_name,
                   am.amname AS access_method,
                   i.indisvalid,
                   i.indisready
            FROM pg_index AS i
            JOIN pg_class AS idx ON idx.oid = i.indexrelid
            JOIN pg_class AS tbl ON tbl.oid = i.indrelid
            JOIN pg_namespace AS ns ON ns.oid = tbl.relnamespace
            JOIN pg_am AS am ON am.oid = idx.relam
            WHERE ns.nspname = current_schema()
              AND idx.relname = ANY(:names)
            """
        ),
        {"names": expected_names},
    ).mappings()
    observed = {row["index_name"]: dict(row) for row in rows}
    issues: list[dict[str, Any]] = []
    for table_name, index_name, expected_method in applicable:
        state = observed.get(index_name)
        if state is None:
            issues.append(
                {
                    "table_name": table_name,
                    "index_name": index_name,
                    "expected_method": expected_method,
                    "problem": "missing",
                }
            )
            continue
        if state["table_name"] != table_name or state["access_method"] != expected_method:
            issues.append(
                {
                    "table_name": table_name,
                    "index_name": index_name,
                    "expected_method": expected_method,
                    "actual_table": state["table_name"],
                    "actual_method": state["access_method"],
                    "problem": "method_or_table_mismatch",
                }
            )
            continue
        if not state["indisvalid"] or not state["indisready"]:
            issues.append(
                {
                    "table_name": table_name,
                    "index_name": index_name,
                    "expected_method": expected_method,
                    "indisvalid": bool(state["indisvalid"]),
                    "indisready": bool(state["indisready"]),
                    "problem": "invalid_or_not_ready",
                }
            )
    return issues


def _duplicate_indexes(
    connection: Connection,
    *,
    inspector: sa.Inspector,
    table_names: set[str],
) -> list[dict[str, Any]]:
    """Report exact-duplicate indexes sharing identical table, key, method, and predicate."""
    if connection.dialect.name == "postgresql":
        rows = connection.execute(
            sa.text(
                """
                SELECT
                    t.relname AS table_name,
                    am.amname AS access_method,
                    array_agg(
                        idx.relname
                        ORDER BY i.indisprimary DESC, i.indisunique DESC, idx.relname
                    ) AS index_names
                FROM pg_index AS i
                JOIN pg_class AS idx ON idx.oid = i.indexrelid
                JOIN pg_class AS t ON t.oid = i.indrelid
                JOIN pg_namespace AS ns ON ns.oid = t.relnamespace
                JOIN pg_am AS am ON am.oid = idx.relam
                WHERE ns.nspname = current_schema()
                GROUP BY
                    t.relname,
                    i.indkey,
                    am.amname,
                    pg_get_expr(i.indexprs, i.indrelid),
                    pg_get_expr(i.indpred, i.indrelid),
                    i.indclass,
                    i.indcollation,
                    i.indoption
                HAVING count(*) > 1
                ORDER BY t.relname, min(idx.relname)
                """
            )
        ).mappings()
        return [
            {
                "table_name": row["table_name"],
                "access_method": row["access_method"],
                "index_names": list(row["index_names"]),
                "redundant_index_names": list(row["index_names"])[1:],
            }
            for row in rows
        ]

    duplicates: list[dict[str, Any]] = []
    for table_name in sorted(table_names):
        grouped: dict[tuple[str, ...], list[tuple[bool, str]]] = {}
        pk_cols = tuple(inspector.get_pk_constraint(table_name).get("constrained_columns") or ())
        if pk_cols:
            grouped.setdefault(pk_cols, []).append((True, f"{table_name}_pkey"))
        for unique in inspector.get_unique_constraints(table_name):
            cols = tuple(unique.get("column_names") or ())
            if cols:
                grouped.setdefault(cols, []).append(
                    (True, str(unique.get("name") or f"uq_{table_name}"))
                )
        for index in inspector.get_indexes(table_name):
            dialect_options = index.get("dialect_options") or {}
            if dialect_options.get("sqlite_where") is not None:
                continue
            cols = tuple(index.get("column_names") or ())
            if cols and all(cols):
                grouped.setdefault(cols, []).append((bool(index.get("unique")), str(index["name"])))
        for _cols, entries in sorted(grouped.items()):
            if len(entries) <= 1:
                continue
            ordered = sorted(entries, key=lambda item: (not item[0], item[1]))
            names = [name for _is_unique, name in ordered]
            duplicates.append(
                {
                    "table_name": table_name,
                    "access_method": "btree",
                    "index_names": names,
                    "redundant_index_names": names[1:],
                }
            )
    return duplicates


def _left_prefix_redundant_indexes(
    connection: Connection,
    *,
    inspector: sa.Inspector,
    table_names: set[str],
) -> list[dict[str, Any]]:
    """Report non-unique, non-partial btree indexes strictly covered as a left prefix."""
    special_names = {spec[1] for spec in REQUIRED_POSTGRES_SPECIAL_INDEXES}
    if connection.dialect.name == "postgresql":
        rows = connection.execute(
            sa.text(
                """
                SELECT
                    t.relname AS table_name,
                    idx.relname AS index_name,
                    i.indisprimary,
                    i.indisunique,
                    i.indnkeyatts,
                    ARRAY(
                        SELECT val
                        FROM unnest(i.indkey) WITH ORDINALITY AS u(val, pos)
                        WHERE pos <= i.indnkeyatts
                        ORDER BY pos
                    ) AS key_attnums,
                    ARRAY(
                        SELECT val
                        FROM unnest(i.indclass) WITH ORDINALITY AS u(val, pos)
                        WHERE pos <= i.indnkeyatts
                        ORDER BY pos
                    ) AS key_classes,
                    ARRAY(
                        SELECT val
                        FROM unnest(i.indcollation) WITH ORDINALITY AS u(val, pos)
                        WHERE pos <= i.indnkeyatts
                        ORDER BY pos
                    ) AS key_collations,
                    ARRAY(
                        SELECT val
                        FROM unnest(i.indoption) WITH ORDINALITY AS u(val, pos)
                        WHERE pos <= i.indnkeyatts
                        ORDER BY pos
                    ) AS key_options,
                    ARRAY(
                        SELECT a.attname
                        FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, pos)
                        JOIN pg_attribute AS a
                          ON a.attrelid = i.indrelid
                         AND a.attnum = k.attnum
                        WHERE k.pos <= i.indnkeyatts
                        ORDER BY k.pos
                    ) AS column_names
                FROM pg_index AS i
                JOIN pg_class AS idx ON idx.oid = i.indexrelid
                JOIN pg_class AS t ON t.oid = i.indrelid
                JOIN pg_namespace AS ns ON ns.oid = t.relnamespace
                JOIN pg_am AS am ON am.oid = idx.relam
                WHERE ns.nspname = current_schema()
                  AND am.amname = 'btree'
                  AND i.indisvalid
                  AND i.indisready
                  AND i.indexprs IS NULL
                  AND i.indpred IS NULL
                  AND t.relname <> 'alembic_version'
                ORDER BY t.relname, idx.relname
                """
            )
        ).mappings()
        by_table: dict[str, list[dict[str, Any]]] = {}
        for row in rows:
            by_table.setdefault(row["table_name"], []).append(dict(row))
        findings: list[dict[str, Any]] = []
        for table_name, entries in sorted(by_table.items()):
            for candidate in entries:
                if (
                    candidate["indisprimary"]
                    or candidate["indisunique"]
                    or candidate["index_name"] in special_names
                ):
                    continue
                width = int(candidate["indnkeyatts"])
                if width <= 0:
                    continue
                cand_sig = (
                    tuple(candidate["key_attnums"]),
                    tuple(candidate["key_classes"]),
                    tuple(candidate["key_collations"]),
                    tuple(candidate["key_options"]),
                )
                covered_by = sorted(
                    other["index_name"]
                    for other in entries
                    if other["index_name"] != candidate["index_name"]
                    and int(other["indnkeyatts"]) > width
                    and (
                        tuple(other["key_attnums"][:width]),
                        tuple(other["key_classes"][:width]),
                        tuple(other["key_collations"][:width]),
                        tuple(other["key_options"][:width]),
                    )
                    == cand_sig
                )
                if covered_by:
                    findings.append(
                        {
                            "table_name": table_name,
                            "index_name": candidate["index_name"],
                            "columns": list(candidate["column_names"]),
                            "covered_by": covered_by,
                        }
                    )
        return findings

    findings = []
    for table_name in sorted(table_names):
        if table_name == "alembic_version":
            continue
        coverers: list[tuple[str, tuple[str, ...]]] = []
        pk_cols = tuple(inspector.get_pk_constraint(table_name).get("constrained_columns") or ())
        if pk_cols:
            coverers.append((f"{table_name}_pkey", pk_cols))
        for unique in inspector.get_unique_constraints(table_name):
            cols = tuple(unique.get("column_names") or ())
            if cols:
                coverers.append((str(unique.get("name") or f"uq_{table_name}"), cols))
        plain: list[tuple[str, tuple[str, ...]]] = []
        for index in inspector.get_indexes(table_name):
            dialect_options = index.get("dialect_options") or {}
            if dialect_options.get("sqlite_where") is not None:
                continue
            cols = tuple(index.get("column_names") or ())
            if not cols or not all(cols):
                continue
            if index.get("expressions") and any(
                str(expr) != col
                for expr, col in zip(index["expressions"], cols, strict=False)
            ):
                continue
            index_name = str(index["name"])
            coverers.append((index_name, cols))
            if not index.get("unique") and index_name not in special_names:
                plain.append((index_name, cols))
        for index_name, cols in sorted(plain):
            covered_by = sorted(
                {
                    cname
                    for cname, ccols in coverers
                    if cname != index_name
                    and len(ccols) > len(cols)
                    and ccols[: len(cols)] == cols
                }
            )
            if covered_by:
                findings.append(
                    {
                        "table_name": table_name,
                        "index_name": index_name,
                        "columns": list(cols),
                        "covered_by": covered_by,
                    }
                )
    return findings


def _unused_index_warnings(
    connection: Connection,
    *,
    min_size_bytes: int = _UNUSED_INDEX_MIN_BYTES,
) -> list[dict[str, Any]]:
    """Report non-unique, non-PK PostgreSQL indexes with zero scans at or above 1 MiB."""
    if connection.dialect.name != "postgresql":
        return []
    excluded_names = [spec[1] for spec in REQUIRED_POSTGRES_SPECIAL_INDEXES]
    rows = connection.execute(
        sa.text(
            """
            SELECT
                s.relname AS table_name,
                s.indexrelname AS index_name,
                s.idx_scan,
                pg_relation_size(s.indexrelid) AS index_size_bytes
            FROM pg_stat_user_indexes AS s
            JOIN pg_index AS i ON i.indexrelid = s.indexrelid
            WHERE s.schemaname = current_schema()
              AND s.idx_scan = 0
              AND NOT i.indisunique
              AND NOT i.indisprimary
              AND pg_relation_size(s.indexrelid) >= :min_bytes
              AND NOT (s.indexrelname = ANY(:excluded_names))
            ORDER BY pg_relation_size(s.indexrelid) DESC, s.relname, s.indexrelname
            LIMIT 50
            """
        ),
        {"min_bytes": min_size_bytes, "excluded_names": excluded_names},
    ).mappings()
    return [dict(row) for row in rows]


def _sequential_scan_warnings(connection: Connection) -> list[dict[str, Any]]:
    if connection.dialect.name != "postgresql":
        return []
    rows = connection.execute(
        sa.text(
            """
            SELECT relname AS table_name, n_live_tup, n_dead_tup,
                   seq_scan, seq_tup_read, idx_scan
            FROM pg_stat_user_tables
            WHERE seq_scan >= 1000 AND seq_tup_read >= 1000000
            ORDER BY seq_tup_read DESC
            LIMIT 25
            """
        )
    ).mappings()
    return [dict(row) for row in rows]


def build_index_health_report(
    connection: Connection,
    *,
    strict_duplicates: bool = False,
    strict_redundant: bool = False,
) -> dict[str, Any]:
    required_schema_revision = _required_schema_revision()
    inspector = sa.inspect(connection)
    table_names = set(inspector.get_table_names())
    gaps = database_foreign_key_gaps(inspector, table_names=table_names)
    missing_declared: list[dict[str, str]] = []
    mismatched_declared: list[dict[str, Any]] = []
    for table_name, expected_indexes in sorted(_declared_indexes().items()):
        if table_name not in table_names:
            continue
        actual_indexes = {
            index["name"]: tuple(index.get("column_names") or ())
            for index in inspector.get_indexes(table_name)
        }
        actual_columns = tuple(actual_indexes.values())
        for index_name, declared in sorted(expected_indexes.items()):
            if declared.postgresql_only and connection.dialect.name != "postgresql":
                continue
            if not declared.requires_exact_name and declared.columns is not None:
                if any(
                    columns_cover(candidate, declared.columns)
                    for candidate in actual_columns
                ):
                    continue
                missing_declared.append({"table_name": table_name, "index_name": index_name})
                continue
            if index_name not in actual_indexes:
                missing_declared.append({"table_name": table_name, "index_name": index_name})
            elif (
                declared.columns is not None
                and actual_indexes[index_name] != declared.columns
            ):
                mismatched_declared.append(
                    {
                        "table_name": table_name,
                        "index_name": index_name,
                        "expected_columns": list(declared.columns),
                        "actual_columns": list(actual_indexes[index_name]),
                    }
                )
    mismatched_declared.extend(version_identity_index_issues(connection))
    versions = []
    if "alembic_version" in table_names:
        versions = list(connection.scalars(sa.text("SELECT version_num FROM alembic_version")))
    invalid = _invalid_postgres_indexes(connection)
    special_issues = _special_postgres_index_issues(connection, table_names=table_names)
    duplicate_indexes = _duplicate_indexes(
        connection,
        inspector=inspector,
        table_names=table_names,
    )
    left_prefix_redundant = _left_prefix_redundant_indexes(
        connection,
        inspector=inspector,
        table_names=table_names,
    )
    failures = {
        "foreign_key_gaps": [
            {
                "table_name": gap.table_name,
                "columns": list(gap.columns),
                "constraint_name": gap.constraint_name,
                "required_index_name": gap.index_name,
            }
            for gap in gaps
        ],
        "missing_declared_indexes": missing_declared,
        "mismatched_declared_indexes": mismatched_declared,
        "invalid_indexes": invalid,
        "special_index_issues": special_issues,
        "schema_revision_mismatch": (
            [] if versions == [required_schema_revision] else versions
        ),
    }
    has_failure = (
        any(failures.values())
        or (strict_duplicates and bool(duplicate_indexes))
        or (strict_redundant and bool(left_prefix_redundant))
    )
    return {
        "status": "ok" if not has_failure else "failed",
        "required_schema_revision": required_schema_revision,
        "schema_revisions": versions,
        **failures,
        "duplicate_indexes": duplicate_indexes,
        "left_prefix_redundant_indexes": left_prefix_redundant,
        "unused_index_warnings": _unused_index_warnings(connection),
        "sequential_scan_warnings": _sequential_scan_warnings(connection),
    }


def main(argv: Iterable[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify PostgreSQL database index health.")
    parser.add_argument(
        "--strict-duplicates",
        action="store_true",
        help="Treat exact-duplicate indexes as a fatal health-check failure.",
    )
    parser.add_argument(
        "--strict-redundant",
        action="store_true",
        help="Treat left-prefix redundant indexes as a fatal health-check failure.",
    )
    args = parser.parse_args(list(argv) if argv is not None else None)
    try:
        engine = get_engine()
        if engine.dialect.name != "postgresql":
            raise RuntimeError("database index health requires PostgreSQL")
        with engine.connect() as connection, connection.begin():
            connection.execute(sa.text("SET LOCAL lock_timeout = '5s'"))
            connection.execute(sa.text("SET LOCAL statement_timeout = '30s'"))
            report = build_index_health_report(
                connection,
                strict_duplicates=args.strict_duplicates,
                strict_redundant=args.strict_redundant,
            )
    except Exception as exc:
        report = {"status": "failed", "error": str(exc)}
    print("CASEOPS_DB_INDEX_HEALTH " + json.dumps(report, sort_keys=True, default=str))
    if report["status"] != "ok":
        logger.error("Database index health failed: %s", report)
        return 2
    logger.info("Database index health passed with complete schema coverage.")
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
