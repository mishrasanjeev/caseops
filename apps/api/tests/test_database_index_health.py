from __future__ import annotations

from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.config import Config
from alembic.script import ScriptDirectory

from caseops_api.db.index_coverage import database_foreign_key_gaps
from caseops_api.scripts import check_database_indexes


def test_required_schema_revision_is_derived_from_the_alembic_graph() -> None:
    project_root = Path(__file__).resolve().parents[1]
    config = Config(str(project_root / "alembic.ini"))
    config.set_main_option("script_location", str(project_root / "alembic"))
    expected_head = ScriptDirectory.from_config(config).get_current_head()

    assert expected_head is not None
    assert check_database_indexes._required_schema_revision() == expected_head


def test_health_report_rejects_a_database_behind_the_source_head(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine = sa.create_engine("sqlite://")
    with engine.begin() as connection:
        connection.execute(
            sa.text("CREATE TABLE alembic_version (version_num VARCHAR(32) NOT NULL)")
        )
        connection.execute(
            sa.text("INSERT INTO alembic_version (version_num) VALUES ('20260827_0001')")
        )
        monkeypatch.setattr(
            check_database_indexes,
            "_required_schema_revision",
            lambda: "20260827_0002",
        )
        monkeypatch.setattr(check_database_indexes, "_declared_indexes", dict)

        report = check_database_indexes.build_index_health_report(connection)

    assert report["status"] == "failed"
    assert report["required_schema_revision"] == "20260827_0002"
    assert report["schema_revision_mismatch"] == ["20260827_0001"]


def test_live_inspection_finds_and_then_clears_composite_fk_gap() -> None:
    engine = sa.create_engine("sqlite://")
    with engine.begin() as connection:
        connection.execute(sa.text("PRAGMA foreign_keys=ON"))
        connection.execute(
            sa.text(
                "CREATE TABLE parents (id INTEGER NOT NULL, tenant_id INTEGER NOT NULL, "
                "PRIMARY KEY (id, tenant_id))"
            )
        )
        connection.execute(
            sa.text(
                "CREATE TABLE children (id INTEGER PRIMARY KEY, parent_id INTEGER NOT NULL, "
                "tenant_id INTEGER NOT NULL, FOREIGN KEY(parent_id, tenant_id) "
                "REFERENCES parents(id, tenant_id))"
            )
        )

        gaps = database_foreign_key_gaps(sa.inspect(connection))
        assert [(gap.table_name, gap.columns) for gap in gaps] == [
            ("children", ("parent_id", "tenant_id"))
        ]

        connection.execute(
            sa.text("CREATE INDEX ix_children_fk ON children (tenant_id, parent_id)")
        )
        assert database_foreign_key_gaps(sa.inspect(connection)) == ()


def test_health_report_rejects_an_index_name_with_wrong_columns(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine = sa.create_engine("sqlite://")
    with engine.begin() as connection:
        connection.execute(
            sa.text(
                "CREATE TABLE children (id INTEGER PRIMARY KEY, parent_id INTEGER, "
                "tenant_id INTEGER)"
            )
        )
        connection.execute(
            sa.text("CREATE INDEX ix_children_expected ON children (tenant_id, parent_id)")
        )
        monkeypatch.setattr(
            check_database_indexes,
            "_declared_indexes",
            lambda: {
                "children": {
                    "ix_children_expected": check_database_indexes.DeclaredIndex(
                        columns=("parent_id", "tenant_id"),
                        requires_exact_name=True,
                    )
                }
            },
        )

        report = check_database_indexes.build_index_health_report(connection)

    assert report["status"] == "failed"
    assert report["mismatched_declared_indexes"] == [
        {
            "table_name": "children",
            "index_name": "ix_children_expected",
            "expected_columns": ["parent_id", "tenant_id"],
            "actual_columns": ["tenant_id", "parent_id"],
        }
    ]


def test_health_report_accepts_equivalent_implicit_column_index(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine = sa.create_engine("sqlite://")
    with engine.begin() as connection:
        connection.execute(
            sa.text(
                "CREATE TABLE children (id INTEGER PRIMARY KEY, parent_id INTEGER, "
                "tenant_id INTEGER)"
            )
        )
        connection.execute(
            sa.text("CREATE INDEX ix_children_covering ON children (parent_id, tenant_id)")
        )
        monkeypatch.setattr(
            check_database_indexes,
            "_declared_indexes",
            lambda: {
                "children": {
                    "ix_children_parent_id": check_database_indexes.DeclaredIndex(
                        columns=("parent_id",),
                        requires_exact_name=False,
                    )
                }
            },
        )

        report = check_database_indexes.build_index_health_report(connection)

    assert report["missing_declared_indexes"] == []


def test_health_report_detects_exact_duplicate_indexes_nonfatally_unless_strict(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine = sa.create_engine("sqlite://")
    with engine.begin() as connection:
        connection.execute(
            sa.text("CREATE TABLE alembic_version (version_num VARCHAR(32) NOT NULL)")
        )
        connection.execute(
            sa.text("INSERT INTO alembic_version (version_num) VALUES ('20261208_0001')")
        )
        connection.execute(
            sa.text(
                "CREATE TABLE tenants ("
                "id INTEGER PRIMARY KEY, "
                "slug VARCHAR(64) NOT NULL, "
                "CONSTRAINT uq_tenants_slug UNIQUE (slug))"
            )
        )
        connection.execute(sa.text("CREATE INDEX ix_tenants_slug ON tenants (slug)"))
        monkeypatch.setattr(
            check_database_indexes,
            "_required_schema_revision",
            lambda: "20261208_0001",
        )
        monkeypatch.setattr(check_database_indexes, "_declared_indexes", dict)

        advisory_report = check_database_indexes.build_index_health_report(connection)
        strict_report = check_database_indexes.build_index_health_report(
            connection,
            strict_duplicates=True,
        )

    assert advisory_report["status"] == "ok"
    assert len(advisory_report["duplicate_indexes"]) == 1
    assert advisory_report["duplicate_indexes"][0]["table_name"] == "tenants"
    assert advisory_report["duplicate_indexes"][0]["redundant_index_names"] == [
        "ix_tenants_slug"
    ]
    assert strict_report["status"] == "failed"
    assert strict_report["duplicate_indexes"] == advisory_report["duplicate_indexes"]


def test_health_report_detects_left_prefix_redundant_indexes_advisory_unless_strict(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine = sa.create_engine("sqlite://")
    with engine.begin() as connection:
        connection.execute(
            sa.text("CREATE TABLE alembic_version (version_num VARCHAR(32) NOT NULL)")
        )
        connection.execute(
            sa.text("INSERT INTO alembic_version (version_num) VALUES ('20261211_0001')")
        )
        connection.execute(
            sa.text(
                "CREATE TABLE items ("
                "id INTEGER PRIMARY KEY, "
                "company_id INTEGER NOT NULL, "
                "created_at TEXT NOT NULL, "
                "status TEXT NOT NULL)"
            )
        )
        connection.execute(sa.text("CREATE INDEX ix_items_company_id ON items (company_id)"))
        connection.execute(
            sa.text("CREATE INDEX ix_items_company_created ON items (company_id, created_at)")
        )
        # Unique and partial indexes must never be reported as left-prefix redundant.
        connection.execute(sa.text("CREATE UNIQUE INDEX uq_items_status ON items (status)"))
        connection.execute(
            sa.text(
                "CREATE INDEX ix_items_status_partial ON items (status) "
                "WHERE status = 'active'"
            )
        )
        connection.execute(
            sa.text("CREATE INDEX ix_items_status_created ON items (status, created_at)")
        )
        monkeypatch.setattr(
            check_database_indexes,
            "_required_schema_revision",
            lambda: "20261211_0001",
        )
        monkeypatch.setattr(check_database_indexes, "_declared_indexes", dict)

        advisory = check_database_indexes.build_index_health_report(connection)
        strict = check_database_indexes.build_index_health_report(
            connection,
            strict_redundant=True,
        )

    assert advisory["status"] == "ok"
    assert advisory["unused_index_warnings"] == []
    assert advisory["left_prefix_redundant_indexes"] == [
        {
            "table_name": "items",
            "index_name": "ix_items_company_id",
            "columns": ["company_id"],
            "covered_by": ["ix_items_company_created"],
        }
    ]
    assert strict["status"] == "failed"
    assert strict["left_prefix_redundant_indexes"] == advisory["left_prefix_redundant_indexes"]


@pytest.mark.postgres
def test_postgres_head_index_health_verifies_hnsw_gin_and_zero_duplicates(
    isolated_postgres_client,
) -> None:
    from caseops_api.db.session import get_engine

    engine = get_engine()
    with engine.connect() as connection:
        report = check_database_indexes.build_index_health_report(
            connection,
            strict_duplicates=True,
        )
        assert report["status"] == "ok", report
        assert report["foreign_key_gaps"] == []
        assert report["missing_declared_indexes"] == []
        assert report["mismatched_declared_indexes"] == []
        assert report["invalid_indexes"] == []
        assert report["special_index_issues"] == []
        assert report["duplicate_indexes"] == []
        assert isinstance(report["left_prefix_redundant_indexes"], list)
        assert isinstance(report["unused_index_warnings"], list)

        # Verify dropping one HNSW or GIN special index is caught immediately.
        table_names = set(sa.inspect(connection).get_table_names())
        for (
            table_name,
            _index_name,
            _method,
        ) in check_database_indexes.REQUIRED_POSTGRES_SPECIAL_INDEXES:
            assert table_name in table_names

    # Temporarily drop one GIN trigram index in a rolled-back transaction to prove
    # _special_postgres_index_issues flags missing special indexes.
    with engine.connect() as connection:
        trans = connection.begin()
        try:
            connection.execute(sa.text("DROP INDEX ix_clients_name_trgm"))
            degraded = check_database_indexes.build_index_health_report(connection)
            assert degraded["status"] == "failed"
            assert degraded["special_index_issues"] == [
                {
                    "table_name": "clients",
                    "index_name": "ix_clients_name_trgm",
                    "expected_method": "gin",
                    "problem": "missing",
                }
            ]
        finally:
            trans.rollback()
