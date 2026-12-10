"""Wave 0 regression tests for migration 20261210_0001 (SQLite + static contracts).

Verifies:
1. No ORM table retains a composite ``ON DELETE SET NULL`` foreign key that
   includes a ``NOT NULL`` column, and all six hardened foreign keys declare
   ``ondelete="NO ACTION"``.
2. Frozen v1 schema helpers (``20261027_0006``, ``20261027_0008``) remain intact
   and pass their SHA-256 integrity checks, while
   ``deferred_trigger_narrowing_v2`` stays byte-aligned with migration
   ``20261210_0001``.
3. On SQLite, ``20261210_0001`` refuses to rebuild while ``PRAGMA foreign_keys``
   is ON, converts all six composite FKs from ``SET NULL`` to ``NO ACTION`` while
   preserving all 90+ triggers, indexes, unique/check constraints, and rows,
   rejects deleting any referenced membership with a clean FK error (never
   ``NOT NULL constraint failed: ...company_id``), refuses downgrade, and allows
   whole-firm cascade deletes to succeed cleanly.
"""

from __future__ import annotations

import importlib.util
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import event, inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.pool import Pool

from alembic import command
from caseops_api.db import deferred_trigger_narrowing_v2
from caseops_api.db.index_coverage import database_foreign_key_gaps
from caseops_api.db.models import (
    Base,
    IpDocketRecord,
    IpEvidenceCandidate,
    IpTrademarkParticularVersion,
    PortalPublication,
    PortalUser,
    ReportArtifact,
)
from tests.test_platform_console_migration import fresh_engine, migration_config
from tests.test_postgres_validation import _seed_company, _seed_membership

PREVIOUS = "20261209_0001"
REVISION = "20261210_0001"

TARGET_FKS: tuple[tuple[str, str, str], ...] = (
    ("ip_docket_records", "fk_ip_docket_creator_company", "created_by_membership_id"),
    (
        "ip_trademark_particular_versions",
        "fk_ip_tm_version_creator_company",
        "created_by_membership_id",
    ),
    (
        "ip_evidence_candidates",
        "fk_ip_evidence_candidate_reviewer_company",
        "reviewed_by_membership_id",
    ),
    ("report_artifacts", "fk_report_artifact_generator_company", "generated_by_membership_id"),
    ("report_artifacts", "fk_report_artifact_approver_company", "approved_by_membership_id"),
    ("portal_publications", "fk_portal_publication_approver_company", "approved_by_membership_id"),
)
TARGET_TABLES = tuple(dict.fromkeys(table for table, _fk, _col in TARGET_FKS))


def _load_migration(filename: str):
    path = Path(__file__).resolve().parents[1] / "alembic" / "versions" / filename
    spec = importlib.util.spec_from_file_location(path.stem, path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _enforce_sqlite_fks(engine) -> None:
    if engine.dialect.name != "sqlite":
        return

    @event.listens_for(engine, "connect")
    def _on_connect(dbapi_connection, _record) -> None:
        dbapi_connection.execute("PRAGMA foreign_keys=ON")

    engine.dispose()
    with engine.connect() as connection:
        assert connection.exec_driver_sql("PRAGMA foreign_keys").scalar_one() == 1


def _fk_ondelete(engine, table_name: str, fk_name: str) -> str:
    for fk in inspect(engine).get_foreign_keys(table_name):
        if fk.get("name") == fk_name:
            return ((fk.get("options") or {}).get("ondelete") or "NO ACTION").upper()
    raise AssertionError(f"Foreign key {table_name}.{fk_name} not found")


def seed_six_membership_references(engine) -> dict[str, object]:
    """Seed one firm with six distinct memberships—one per hardened FK—plus a spare."""

    now = datetime(2026, 12, 10, 8, 0, 0, tzinfo=UTC)
    with Session(engine) as session:
        firm_a = _seed_company(session)
        firm_b = _seed_company(session)
        members = {
            fk_name: _seed_membership(session, firm_a)
            for _table, fk_name, _col in TARGET_FKS
        }
        spare_member = _seed_membership(session, firm_a)
        other_member = _seed_membership(session, firm_b)

        docket = IpDocketRecord(
            company_id=firm_a,
            record_type="trademark",
            title="Wave0 Docket",
            status="draft",
            is_active=True,
            lifecycle_version=0,
            access_policy_version=1,
            created_by_membership_id=members["fk_ip_docket_creator_company"],
            created_at=now,
            updated_at=now,
        )
        session.add(docket)
        session.flush()

        tm_version = IpTrademarkParticularVersion(
            company_id=firm_a,
            docket_id=docket.id,
            version=1,
            form_key="tm_a",
            form_version="1.0",
            mark_kind="word",
            representation_json={"text": "CASEOPS"},
            classes_json=[9],
            parties_json=[],
            filing_manifest_json=[],
            readiness_status="draft",
            readiness_errors_json=[],
            created_by_membership_id=members["fk_ip_tm_version_creator_company"],
            created_at=now,
        )
        evidence = IpEvidenceCandidate(
            company_id=firm_a,
            docket_id=docket.id,
            source_type="notice",
            source_id=str(uuid4()),
            source_fingerprint="a" * 64,
            evidence_kind="use",
            suggested_link_kind="evidence",
            status="needs_review",
            reviewed_by_membership_id=members["fk_ip_evidence_candidate_reviewer_company"],
            created_at=now,
        )
        artifact = ReportArtifact(
            company_id=firm_a,
            report_kind="portfolio_summary",
            schema_version="1.0",
            audience="client_portal",
            confidentiality="client_shareable",
            filters_json={},
            freshness_json={},
            summary_json={},
            rows_json=[],
            exclusions_json=[],
            source_versions_json={},
            row_count=0,
            truncated=False,
            snapshot_sha256="b" * 64,
            generated_at=now,
            generated_by_membership_id=members["fk_report_artifact_generator_company"],
            generated_by_label_snapshot="Generator",
            approved_by_membership_id=members["fk_report_artifact_approver_company"],
            approved_by_label_snapshot="Approver",
            approved_at=now,
            created_at=now,
        )
        portal_user = PortalUser(
            company_id=firm_a,
            email=f"portal-{uuid4().hex[:8]}@wave0.example",
            full_name="Wave0 Portal User",
            role="client_viewer",
            is_active=True,
            created_at=now,
        )
        session.add_all([tm_version, evidence, artifact, portal_user])
        session.flush()

        publication = PortalPublication(
            company_id=firm_a,
            portal_user_id=portal_user.id,
            report_artifact_id=artifact.id,
            title="Wave0 Portal Publication",
            status="published",
            published_at=now,
            approved_by_membership_id=members["fk_portal_publication_approver_company"],
            approved_by_label_snapshot="Approver",
            approved_at=now,
            created_at=now,
        )
        session.add(publication)
        session.commit()
        return {
            "firm_a": firm_a,
            "firm_b": firm_b,
            "members": members,
            "spare_member": spare_member,
            "other_member": other_member,
            "docket_id": docket.id,
            "tm_version_id": tm_version.id,
            "evidence_id": evidence.id,
            "artifact_id": artifact.id,
            "portal_user_id": portal_user.id,
            "publication_id": publication.id,
        }


TWO_HOP_DEFERRED_FKS = frozenset(
    {
        "fk_ip_tm_version_creator_company",
        "fk_ip_evidence_candidate_reviewer_company",
    }
)


def test_orm_has_zero_composite_set_null_foreign_keys_on_not_null_columns() -> None:
    offenders: list[str] = []
    for table in sorted(Base.metadata.tables.values(), key=lambda t: t.name):
        for fk in table.foreign_key_constraints:
            if fk.ondelete and fk.ondelete.upper() == "SET NULL" and len(fk.column_keys) > 1:
                not_null_cols = [col for col in fk.column_keys if not table.c[col].nullable]
                if not_null_cols:
                    offenders.append(f"{table.name}.{fk.name}({not_null_cols})")
    assert offenders == []

    for table_name, fk_name, member_col in TARGET_FKS:
        table = Base.metadata.tables[table_name]
        by_name = {fk.name: fk for fk in table.foreign_key_constraints if fk.name}
        fk = by_name[fk_name]
        assert list(fk.column_keys) == [member_col, "company_id"]
        assert fk.referred_table.name == "company_memberships"
        assert [el.column.name for el in fk.elements] == ["id", "company_id"]
        assert (fk.ondelete or "").upper() == "NO ACTION"
        if fk_name in TWO_HOP_DEFERRED_FKS:
            assert fk.deferrable is True
            assert (fk.initially or "").upper() == "DEFERRED"
        else:
            assert not fk.deferrable


def test_migration_trigger_sql_matches_deferred_trigger_narrowing_v2() -> None:
    migration = _load_migration("20261210_0001_fix_composite_set_null_and_trigger_scope.py")
    assert (
        tuple(deferred_trigger_narrowing_v2.postgres_statements(include_readthrough=True))
        == migration._POSTGRES_TRIGGER_NARROWING_STATEMENTS
    )
    assert deferred_trigger_narrowing_v2.postgres_statements(include_readthrough=False) == [
        "DROP TRIGGER IF EXISTS counsel_user_insert_v1 ON public.users"
    ]
    assert migration.revision == REVISION
    assert migration.down_revision == PREVIOUS


def test_frozen_v1_schema_helpers_retain_sha256_integrity() -> None:
    m0006 = _load_migration("20261027_0006_matter_task_queue_pages.py")
    m0008 = _load_migration("20261027_0008_matter_readthrough_pages.py")
    assert m0006._load_schema_v1()["GROUPS"] == "matter_task_queue_groups"
    assert "matters" in m0008._load_schema_v1()["SOURCE_TABLES"]


def test_sqlite_migration_hardens_all_six_fks_preserves_triggers_and_cascades_firm(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with fresh_engine("sqlite", tmp_path) as engine:
        config = migration_config(engine, monkeypatch)
        command.upgrade(config, PREVIOUS)
        _enforce_sqlite_fks(engine)
        seeded = seed_six_membership_references(engine)

        for table_name, fk_name, _col in TARGET_FKS:
            assert _fk_ondelete(engine, table_name, fk_name) == "SET NULL"

        # Before 20261210_0001, deleting a referenced membership hits NOT NULL on company_id.
        with pytest.raises(IntegrityError) as old_err:
            with engine.begin() as conn:
                conn.execute(
                    text("DELETE FROM company_memberships WHERE id = :id"),
                    {"id": seeded["members"]["fk_ip_docket_creator_company"]},
                )
        assert "NOT NULL constraint failed" in str(old_err.value)

        with engine.connect() as conn:
            before_triggers = conn.execute(
                text(
                    "SELECT tbl_name, name, sql FROM sqlite_master "
                    "WHERE type = 'trigger' ORDER BY tbl_name, name"
                )
            ).all()
        before_schema = inspect(engine)
        before_indexes = {
            t: sorted(i["name"] for i in before_schema.get_indexes(t)) for t in TARGET_TABLES
        }
        before_uniques = {
            t: sorted(u["name"] for u in before_schema.get_unique_constraints(t))
            for t in TARGET_TABLES
        }
        before_checks = {
            t: sorted(c["name"] for c in before_schema.get_check_constraints(t))
            for t in TARGET_TABLES
        }

        # Rebuilding on SQLite MUST refuse while PRAGMA foreign_keys=ON.
        def _enforce_all(dbapi_connection, _record) -> None:
            dbapi_connection.execute("PRAGMA foreign_keys=ON")

        event.listen(Pool, "connect", _enforce_all)
        try:
            with pytest.raises(RuntimeError, match="PRAGMA foreign_keys=OFF"):
                command.upgrade(config, REVISION)
        finally:
            event.remove(Pool, "connect", _enforce_all)

        with engine.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == PREVIOUS

        # Now run with PRAGMA foreign_keys=OFF (Alembic's default SQLite connection).
        command.upgrade(config, REVISION)
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == REVISION
            after_triggers = conn.execute(
                text(
                    "SELECT tbl_name, name, sql FROM sqlite_master "
                    "WHERE type = 'trigger' ORDER BY tbl_name, name"
                )
            ).all()
            assert after_triggers == before_triggers
            for t in TARGET_TABLES:
                ddl = conn.scalar(
                    text("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = :name"),
                    {"name": t},
                )
                assert ddl is not None and "_alembic_tmp" not in ddl

        after_schema = inspect(engine)
        for table_name, fk_name, _col in TARGET_FKS:
            assert _fk_ondelete(engine, table_name, fk_name) == "NO ACTION"
        for t in TARGET_TABLES:
            assert sorted(i["name"] for i in after_schema.get_indexes(t)) == before_indexes[t]
            assert (
                sorted(u["name"] for u in after_schema.get_unique_constraints(t))
                == before_uniques[t]
            )
            assert (
                sorted(c["name"] for c in after_schema.get_check_constraints(t))
                == before_checks[t]
            )
        assert database_foreign_key_gaps(after_schema, table_names=set(TARGET_TABLES)) == ()

        # Deleting any membership referenced by each of the 6 FKs raises a clean FK error.
        for _table_name, fk_name, _col in TARGET_FKS:
            with pytest.raises(IntegrityError) as fk_err:
                with engine.begin() as conn:
                    conn.execute(
                        text("DELETE FROM company_memberships WHERE id = :id"),
                        {"id": seeded["members"][fk_name]},
                    )
            assert "FOREIGN KEY constraint failed" in str(fk_err.value)
            assert "NOT NULL constraint failed" not in str(fk_err.value)

        # Deleting an unreferenced membership succeeds cleanly.
        with engine.begin() as conn:
            conn.execute(
                text("DELETE FROM company_memberships WHERE id = :id"),
                {"id": seeded["spare_member"]},
            )

        # Downgrade refuses before touching schema or revision.
        with pytest.raises(RuntimeError, match="restore-forward only"):
            command.downgrade(config, PREVIOUS)
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == REVISION

        # Whole-firm SQL delete cascades cleanly across memberships and all five tables
        # (removing the RESTRICT portal_publication -> report_artifact edge first, since
        # fk_portal_publication_report_company is intentionally RESTRICT).
        with engine.begin() as conn:
            conn.execute(
                text("DELETE FROM portal_publications WHERE id = :id"),
                {"id": seeded["publication_id"]},
            )
            conn.execute(
                text("DELETE FROM companies WHERE id = :id"),
                {"id": seeded["firm_a"]},
            )
        with engine.connect() as conn:
            for t in TARGET_TABLES:
                assert (
                    conn.scalar(
                        text(f"SELECT count(*) FROM {t} WHERE company_id = :firm"),
                        {"firm": seeded["firm_a"]},
                    )
                    == 0
                )
            assert (
                conn.scalar(
                    text("SELECT count(*) FROM company_memberships WHERE id = :id"),
                    {"id": seeded["other_member"]},
                )
                == 1
            )
