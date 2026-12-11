"""Wave 4C tests: task-queue trigger narrowing, GUC fast-path, and legacy table retirement.

Covers both SQLite and live PostgreSQL 17 (`@pytest.mark.postgres`):
1. Historical immutability of frozen `task_queue_page_schema_v1.py` (SHA-256) and
   `deferred_finalize_v2.py` (20261208_0001 alignment), plus `after_create` hook ordering.
2. Static SQL contract of `task_queue_trigger_narrowing_v2.py` and migration
   `20261212_0002` (markers, no literal `CREATE INDEX`, fail-closed `downgrade()`).
3. Clean full retirement of `counsel_read_page_members` from ORM metadata, exports,
   governance registry, SQLite (all 8 triggers + table dropped; canonical writes stay
   healthy), and PostgreSQL (non-empty pre-check refuses atomically; empty table drops
   cleanly; zero `compare_metadata` drift on both dialects).
4. Live PG17 verification of narrowed triggers (`caseops_task_queue_{insert,update,delete}`),
   exact 6-function / 5-trigger catalog with `PUBLIC` execute revoked, O(1) transaction-local
   GUC fast-path in `caseops_finalize_task_queue()`, `SET CONSTRAINTS IMMEDIATE` followed by
   more task writes, direct SQL dirty-table inserts with unset GUC, and `after_create` hook
   parity.
"""

from __future__ import annotations

import hashlib
import importlib.util
import re
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest
import sqlalchemy as sa
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import delete, inspect, select, text, update

from alembic import command
from caseops_api.db import (
    counsel_page_models,
    deferred_finalize_v2,
    deferred_trigger_narrowing_v2,
    models,
    task_queue_page_schema_v1,
    task_queue_trigger_narrowing_v2,
)
from caseops_api.db.base import Base
from caseops_api.db.models import (
    Company,
    CompanyMembership,
    IpDocketRecord,
    Matter,
    MatterOutsideCounselAssignment,
    MatterTask,
    MatterTaskQueueDirty,
    MatterTaskQueueGroup,
    MatterTaskQueuePage,
    OutsideCounsel,
    OutsideCounselSpendRecord,
    User,
)
from caseops_api.db.session import get_engine, get_session_factory
from caseops_api.governance import generated_data_class_projection as compiled
from caseops_api.governance.schema_fingerprint import orm_schema_fingerprint
from tests.test_platform_console_migration import fresh_engine, migration_config
from tests.test_wave2_index_hygiene_and_drift_20261211 import (
    _filter_compare_metadata_diffs,
    _load_wave2_migration,
)

PREVIOUS_REVISION = "20261212_0001"
WAVE4C_REVISION = "20261212_0002"
TASK_QUEUE_V1_EXPECTED_SHA256 = (
    "132f299ca614172b5437f51a8477e4bb3be38d7d8b0ed64f1470c034d18f7146"
)

_API_ROOT = Path(__file__).resolve().parents[1]
_WAVE4C_MIGRATION_PATH = (
    _API_ROOT
    / "alembic"
    / "versions"
    / "20261212_0002_wave4c_trigger_narrowing_and_drop_counsel_members.py"
)
_MIGRATION_20261208_PATH = (
    _API_ROOT
    / "alembic"
    / "versions"
    / "20261208_0001_per_tenant_der1_and_duplicate_index_cleanup.py"
)

SQLITE_RETIRED_TRIGGERS = frozenset(
    {
        "counsel_assignment_source_insert_v1",
        "counsel_assignment_source_update_v1",
        "counsel_assignment_source_delete_v1",
        "counsel_spend_source_insert_v1",
        "counsel_spend_source_update_v1",
        "counsel_spend_source_delete_v1",
        "counsel_assignment_label_update_v1",
        "counsel_spend_label_update_v1",
    }
)


def _load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_frozen_v1_and_v2_modules_and_after_create_hook_order() -> None:
    v1_path = Path(task_queue_page_schema_v1.__file__).resolve()
    actual_sha256 = hashlib.sha256(v1_path.read_bytes()).hexdigest()
    assert actual_sha256 == TASK_QUEUE_V1_EXPECTED_SHA256

    migration_20261208 = _load_module("wave4c_check_20261208", _MIGRATION_20261208_PATH)
    assert (
        tuple(deferred_finalize_v2.postgres_statements(include_counsel=True))
        == migration_20261208._POSTGRES_FINALIZER_STATEMENTS
    )

    listeners = list(Base.metadata.dispatch.after_create.listeners)
    assert task_queue_trigger_narrowing_v2.install_model_schema in listeners
    v2_idx = listeners.index(task_queue_trigger_narrowing_v2.install_model_schema)
    assert listeners.index(task_queue_page_schema_v1.install_model_schema) < v2_idx
    assert listeners.index(deferred_finalize_v2.install_model_schema) < v2_idx
    assert listeners.index(deferred_trigger_narrowing_v2.install_model_schema) < v2_idx


def test_task_queue_trigger_narrowing_sql_contract() -> None:
    all_statements = task_queue_trigger_narrowing_v2.postgres_statements(include_finalizer=True)
    assert len(all_statements) == 8

    fn_statements = all_statements[:4]
    revoke_statements = all_statements[4:]

    for stmt in fn_statements:
        assert "CREATE OR REPLACE FUNCTION public." in stmt
        assert "LANGUAGE plpgsql" in stmt
        assert "VOLATILE" in stmt
        assert "SET search_path = pg_catalog, public" in stmt
        assert "SECURITY DEFINER" not in stmt
        assert "DROP TRIGGER" not in stmt

    insert_sql, update_sql, delete_sql, finalize_sql = fn_statements
    for source_sql in (insert_sql, update_sql, delete_sql):
        assert "ip_docket_id IS NULL" in source_sql
        assert "status IN ('todo', 'in_progress', 'blocked')" in source_sql
        assert "cancelled_by_matter_disposal = false" in source_sql
        assert "neutralized_at IS NULL" in source_sql
        assert "neutralized_by_ip_lifecycle_event_id IS NULL" in source_sql
        assert "neutralized_by_ip_lifecycle_version IS NULL" in source_sql
        assert "set_config('caseops.task_queue_dirty_pending', '1', true)" in source_sql

    assert "(SELECT * FROM old_proj EXCEPT SELECT * FROM new_proj)" in update_sql
    assert "(SELECT * FROM new_proj EXCEPT SELECT * FROM old_proj)" in update_sql
    for non_projected in ("description", "created_by_membership_id", "completed_at"):
        assert non_projected not in update_sql

    assert "current_setting('caseops.task_queue_dirty_pending', true) = '0'" in finalize_sql
    assert "set_config('caseops.task_queue_dirty_pending', '0', true)" in finalize_sql
    assert "pg_advisory_xact_lock_shared(1145393713, 0)" in finalize_sql
    assert "pg_advisory_xact_lock(1145393714," in finalize_sql
    assert "pg_advisory_xact_lock(1297371441," in finalize_sql

    assert revoke_statements == [
        "REVOKE ALL ON FUNCTION public.caseops_task_queue_insert() FROM PUBLIC",
        "REVOKE ALL ON FUNCTION public.caseops_task_queue_update() FROM PUBLIC",
        "REVOKE ALL ON FUNCTION public.caseops_task_queue_delete() FROM PUBLIC",
        "REVOKE ALL ON FUNCTION public.caseops_finalize_task_queue() FROM PUBLIC",
    ]

    without_finalizer = task_queue_trigger_narrowing_v2.postgres_statements(include_finalizer=False)
    assert len(without_finalizer) == 6
    assert all("caseops_finalize_task_queue" not in stmt for stmt in without_finalizer)

    sqlite_stub = SimpleNamespace(dialect=SimpleNamespace(name="sqlite"))
    task_queue_trigger_narrowing_v2.apply_postgres_schema(sqlite_stub)

    unknown_stub = SimpleNamespace(dialect=SimpleNamespace(name="mysql"))
    with pytest.raises(RuntimeError, match="reviewed database dialect"):
        task_queue_trigger_narrowing_v2.apply_postgres_schema(unknown_stub)


def test_wave4c_migration_markers_and_downgrade_refusal() -> None:
    source = _WAVE4C_MIGRATION_PATH.read_text(encoding="utf-8")
    assert "DATA-GOVERNANCE-MAP: updated" in source
    assert "MIGRATION-LOCK-RISK: acknowledged" in source
    assert "MIGRATION-ROLLBACK: restore-forward" in source
    assert not re.search(r"\bCREATE\s+(?:UNIQUE\s+)?INDEX\b", source, re.IGNORECASE)

    migration = _load_module("wave4c_migration_20261212_0002", _WAVE4C_MIGRATION_PATH)
    assert migration.revision == WAVE4C_REVISION
    assert migration.down_revision == PREVIOUS_REVISION
    assert migration.branch_labels is None
    assert migration.depends_on is None
    assert set(migration.SQLITE_COUNSEL_MEMBER_TRIGGERS) == SQLITE_RETIRED_TRIGGERS

    with pytest.raises(RuntimeError, match="restore-forward only"):
        migration.downgrade()


def test_counsel_read_page_members_retired_from_orm_and_governance() -> None:
    assert not hasattr(counsel_page_models, "CounselReadPageMember")
    assert not hasattr(models, "CounselReadPageMember")
    assert "CounselReadPageMember" not in models.__all__
    assert "counsel_read_page_members" not in Base.metadata.tables
    assert "counsel_read_page_members" not in compiled.INVENTORIED_SQL_TABLES
    assert {"counsel_read_pages", "counsel_read_page_dirty"} <= set(Base.metadata.tables)
    assert {"counsel_read_pages", "counsel_read_page_dirty"} <= compiled.INVENTORIED_SQL_TABLES
    assert compiled.ORM_SCHEMA_FINGERPRINT == orm_schema_fingerprint()


def test_wave4c_sqlite_upgrade_drops_triggers_and_table_with_zero_drift(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    wave2_migration = _load_wave2_migration()
    shadowed = {
        (tbl, (col,)) for tbl, col, _ref in wave2_migration.SHADOWED_SINGLE_COL_FKS
    }

    with fresh_engine("sqlite", tmp_path) as engine:
        config = migration_config(engine, monkeypatch)
        command.upgrade(config, PREVIOUS_REVISION)

        with engine.begin() as conn:
            assert inspect(conn).has_table("counsel_read_page_members")
            pre_triggers = {
                row[0]
                for row in conn.exec_driver_sql(
                    "SELECT name FROM sqlite_master WHERE type = 'trigger'"
                ).all()
            }
            assert SQLITE_RETIRED_TRIGGERS <= pre_triggers

            now = datetime(2026, 12, 12, 10, 0, 0, tzinfo=UTC)
            company_id = str(uuid4())
            matter_id = str(uuid4())
            counsel_id = str(uuid4())
            assignment_id = str(uuid4())
            spend_id = str(uuid4())
            conn.execute(
                sa.insert(Company).values(
                    id=company_id,
                    name="Wave4C SQLite Firm",
                    slug=f"w4c-sqlite-{uuid4().hex[:8]}",
                    tenant_key=f"w4c-sqlite-{uuid4().hex[:8]}",
                    company_type="law_firm",
                    created_at=now,
                )
            )
            conn.execute(
                sa.insert(Matter).values(
                    id=matter_id,
                    company_id=company_id,
                    matter_code=f"W4C-{uuid4().hex[:6]}",
                    title="Wave4C Counsel Matter",
                    practice_area="Commercial Litigation",
                    forum_level="high_court",
                    status="active",
                    created_at=now,
                    updated_at=now,
                )
            )
            conn.execute(
                sa.insert(OutsideCounsel).values(
                    id=counsel_id,
                    company_id=company_id,
                    name="Wave4C Counsel LLP",
                    panel_status="preferred",
                    jurisdictions_json="[]",
                    practice_areas_json="[]",
                    created_at=now,
                    updated_at=now,
                )
            )
            conn.execute(
                sa.insert(MatterOutsideCounselAssignment).values(
                    id=assignment_id,
                    company_id=company_id,
                    matter_id=matter_id,
                    counsel_id=counsel_id,
                    currency="INR",
                    status="approved",
                    created_at=now,
                    updated_at=now,
                )
            )
            conn.execute(
                sa.insert(OutsideCounselSpendRecord).values(
                    id=spend_id,
                    company_id=company_id,
                    matter_id=matter_id,
                    counsel_id=counsel_id,
                    assignment_id=assignment_id,
                    description="Initial spend",
                    currency="INR",
                    amount_minor=1000,
                    approved_amount_minor=1000,
                    status="approved",
                    created_at=now,
                    updated_at=now,
                )
            )
            pre_count = conn.scalar(text("SELECT count(*) FROM counsel_read_page_members"))
            assert pre_count == 2

        command.upgrade(config, WAVE4C_REVISION)

        with engine.begin() as conn:
            assert not inspect(conn).has_table("counsel_read_page_members")
            post_triggers = {
                row[0]
                for row in conn.exec_driver_sql(
                    "SELECT name FROM sqlite_master WHERE type = 'trigger'"
                ).all()
            }
            assert SQLITE_RETIRED_TRIGGERS.isdisjoint(post_triggers)

            # Canonical writes to counsel tables succeed cleanly with zero dangling triggers.
            conn.execute(
                update(OutsideCounsel)
                .where(OutsideCounsel.id == counsel_id)
                .values(name="Renamed After Retirement")
            )
            conn.execute(
                update(MatterOutsideCounselAssignment)
                .where(MatterOutsideCounselAssignment.id == assignment_id)
                .values(role_summary="Updated role")
            )
            conn.execute(
                update(OutsideCounselSpendRecord)
                .where(OutsideCounselSpendRecord.id == spend_id)
                .values(description="Updated spend")
            )
            conn.execute(
                delete(OutsideCounselSpendRecord).where(OutsideCounselSpendRecord.id == spend_id)
            )
            conn.execute(
                delete(MatterOutsideCounselAssignment).where(
                    MatterOutsideCounselAssignment.id == assignment_id
                )
            )

        with pytest.raises(RuntimeError, match="restore-forward only"):
            command.downgrade(config, PREVIOUS_REVISION)

        with engine.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == WAVE4C_REVISION

        # Idempotent forward re-entry.
        command.upgrade(config, WAVE4C_REVISION)

        # Upgrade to head before comparing against current Base.metadata.
        command.upgrade(config, "head")
        with engine.connect() as conn:
            mc = MigrationContext.configure(conn)
            diffs = compare_metadata(mc, Base.metadata)
            unexpected = _filter_compare_metadata_diffs(
                diffs, dialect_name="sqlite", shadowed_fks=shadowed
            )
            assert unexpected == [], unexpected


def _assert_pg_task_queue_catalog(conn) -> None:
    expected_signatures = {
        "caseops_refresh_task_queue_group": "text, text, text",
        "caseops_finalize_task_queue": "",
        "caseops_task_queue_insert": "",
        "caseops_task_queue_update": "",
        "caseops_task_queue_delete": "",
        "caseops_task_queue_truncate": "",
    }
    functions = conn.execute(
        text(
            "SELECT p.proname, p.prosecdef, p.proconfig, oidvectortypes(p.proargtypes), "
            "p.proacl IS NOT NULL, p.provolatile, "
            "EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) "
            "a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'), "
            "pg_get_functiondef(p.oid) "
            "FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace "
            "WHERE n.nspname = 'public' AND p.proname LIKE 'caseops%task_queue%' "
            "ORDER BY p.proname"
        )
    ).all()
    assert len(functions) == 6
    assert {row[0]: row[3] for row in functions} == expected_signatures
    defs = {}
    for row in functions:
        name, prosecdef, proconfig, _sig, has_acl, provolatile, public_exec, fn_def = row
        assert prosecdef is False, name
        assert has_acl is True, name
        assert provolatile == "v", name
        assert public_exec is False, name
        assert len(proconfig) == 1
        key, value = proconfig[0].split("=", 1)
        assert key == "search_path"
        assert [part.strip() for part in value.split(",")] == ["pg_catalog", "public"]
        defs[name] = fn_def

    assert "EXCEPT" in defs["caseops_task_queue_update"]
    assert "caseops.task_queue_dirty_pending" in defs["caseops_task_queue_update"]
    assert "caseops.task_queue_dirty_pending" in defs["caseops_task_queue_insert"]
    assert "caseops.task_queue_dirty_pending" in defs["caseops_task_queue_delete"]
    assert "caseops.task_queue_dirty_pending" in defs["caseops_finalize_task_queue"]

    triggers = conn.execute(
        text(
            "SELECT t.tgname, pg_get_triggerdef(t.oid) FROM pg_trigger t "
            "JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace "
            "WHERE n.nspname = 'public' AND t.tgname LIKE 'trg_task_queue_%' "
            "ORDER BY t.tgname"
        )
    ).all()
    assert [row[0] for row in triggers] == [
        "trg_task_queue_delete",
        "trg_task_queue_finalize",
        "trg_task_queue_insert",
        "trg_task_queue_truncate",
        "trg_task_queue_update",
    ]
    update_trig = dict(triggers)["trg_task_queue_update"]
    assert "OLD TABLE AS old_tasks NEW TABLE AS new_tasks" in update_trig


@pytest.mark.postgres
def test_wave4c_postgres_upgrade_catalog_drift_and_non_empty_refusal(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    wave2_migration = _load_wave2_migration()
    shadowed = {
        (tbl, (col,)) for tbl, col, _ref in wave2_migration.SHADOWED_SINGLE_COL_FKS
    }

    with fresh_engine("postgres", tmp_path) as engine:
        config = migration_config(engine, monkeypatch)
        command.upgrade(config, PREVIOUS_REVISION)

        # Seed a synthetic row into counsel_read_page_members and prove fail-closed refusal.
        with engine.begin() as conn:
            assert inspect(conn).has_table("counsel_read_page_members")
            conn.exec_driver_sql(
                "INSERT INTO public.counsel_read_page_members "
                "(company_id, matter_id, record_kind, source_id, page_number, slot_number) "
                "VALUES ('c1', 'm1', 'assignment', 's1', 0, 0)"
            )

        with pytest.raises(RuntimeError, match="Refusing to drop non-empty"):
            command.upgrade(config, WAVE4C_REVISION)

        # Verify full rollback: version, table, row, and pre-Wave-4C function remain untouched.
        with engine.begin() as conn:
            assert (
                conn.scalar(text("SELECT version_num FROM alembic_version")) == PREVIOUS_REVISION
            )
            assert inspect(conn).has_table("counsel_read_page_members")
            assert conn.scalar(text("SELECT count(*) FROM public.counsel_read_page_members")) == 1
            pre_def = conn.scalar(
                text(
                    "SELECT pg_get_functiondef("
                    "'public.caseops_task_queue_update()'::regprocedure)"
                )
            )
            assert "caseops.task_queue_dirty_pending" not in pre_def
            conn.exec_driver_sql("DELETE FROM public.counsel_read_page_members")

        # Now empty: upgrade succeeds cleanly.
        command.upgrade(config, WAVE4C_REVISION)

        with engine.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == WAVE4C_REVISION
            assert not inspect(conn).has_table("counsel_read_page_members")
            _assert_pg_task_queue_catalog(conn)

        with pytest.raises(RuntimeError, match="restore-forward only"):
            command.downgrade(config, PREVIOUS_REVISION)

        with engine.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == WAVE4C_REVISION

        # Idempotent forward re-entry.
        command.upgrade(config, WAVE4C_REVISION)

        # Upgrade to head before comparing against current Base.metadata.
        command.upgrade(config, "head")
        with engine.connect() as conn:
            mc = MigrationContext.configure(conn)
            diffs = compare_metadata(mc, Base.metadata)
            unexpected = _filter_compare_metadata_diffs(
                diffs, dialect_name="postgresql", shadowed_fks=shadowed
            )
            assert unexpected == [], unexpected


@pytest.mark.postgres
def test_wave4c_postgres_after_create_hook_installs_narrowed_functions(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with fresh_engine("postgres", tmp_path) as engine:
        config = migration_config(engine, monkeypatch)
        command.upgrade(config, PREVIOUS_REVISION)
        with engine.begin() as conn:
            pre_def = conn.scalar(
                text(
                    "SELECT pg_get_functiondef("
                    "'public.caseops_task_queue_update()'::regprocedure)"
                )
            )
            assert "caseops.task_queue_dirty_pending" not in pre_def

            task_queue_trigger_narrowing_v2.install_model_schema(
                Base.metadata,
                conn,
                tables=[
                    MatterTask.__table__,
                    MatterTaskQueueDirty.__table__,
                    MatterTaskQueuePage.__table__,
                ],
            )
            _assert_pg_task_queue_catalog(conn)


def _page_task_map(
    session, company_id: str, matter_id: str, owner_id: str | None
) -> dict[str, dict]:
    group = session.scalar(
        select(MatterTaskQueueGroup).where(
            MatterTaskQueueGroup.company_id == company_id,
            MatterTaskQueueGroup.matter_id == matter_id,
            MatterTaskQueueGroup.owner_is_null == (owner_id is None),
            MatterTaskQueueGroup.owner_key == (owner_id or ""),
        )
    )
    if group is None:
        return {}
    pages = list(
        session.scalars(
            select(MatterTaskQueuePage)
            .where(MatterTaskQueuePage.group_id == group.id)
            .order_by(MatterTaskQueuePage.page_no)
        )
    )
    found: dict[str, dict] = {}
    for page in pages:
        for slot in range(page.entry_count):
            tid = getattr(page, f"s{slot}_id")
            found[tid] = {
                "title": getattr(page, f"s{slot}_title"),
                "status": getattr(page, f"s{slot}_status"),
                "priority": getattr(page, f"s{slot}_priority"),
                "due_on": getattr(page, f"s{slot}_due_on"),
            }
    return found


def _dirty_count(conn) -> int:
    return int(
        conn.scalar(
            text(
                "SELECT count(*) FROM public.matter_task_queue_dirty "
                "WHERE transaction_id = txid_current()"
            )
        )
        or 0
    )


def _dirty_guc(conn) -> str | None:
    return conn.scalar(
        text("SELECT current_setting('caseops.task_queue_dirty_pending', true)")
    )


@pytest.mark.postgres
def test_wave4c_postgres_narrowed_triggers_and_guc_fast_path(
    isolated_postgres_client,  # noqa: ARG001 - provisions isolated migrated PG17 DB
) -> None:
    now = datetime(2026, 12, 12, 12, 0, 0, tzinfo=UTC)
    company_id = str(uuid4())
    creator_user_id = str(uuid4())
    owner_a_user_id = str(uuid4())
    owner_b_user_id = str(uuid4())
    creator_mem_id = str(uuid4())
    owner_a_mem_id = str(uuid4())
    owner_b_mem_id = str(uuid4())
    matter_1_id = str(uuid4())
    matter_2_id = str(uuid4())
    docket_id = str(uuid4())
    open_task_id = str(uuid4())
    completed_task_id = str(uuid4())
    disposed_task_id = str(uuid4())
    docket_task_id = str(uuid4())

    engine = get_engine()
    with engine.begin() as conn:
        conn.execute(
            sa.insert(Company).values(
                id=company_id,
                name="Wave4C PG Firm",
                slug=f"w4c-pg-{uuid4().hex[:8]}",
                tenant_key=f"w4c-pg-{uuid4().hex[:8]}",
                company_type="law_firm",
                created_at=now,
            )
        )
        for uid, email, full_name in (
            (creator_user_id, f"creator-{uuid4().hex[:6]}@example.com", "Creator User"),
            (owner_a_user_id, f"ownera-{uuid4().hex[:6]}@example.com", "Owner A"),
            (owner_b_user_id, f"ownerb-{uuid4().hex[:6]}@example.com", "Owner B"),
        ):
            conn.execute(
                sa.insert(User).values(
                    id=uid,
                    email=email,
                    full_name=full_name,
                    password_hash="synthetic-not-authentication",
                    is_active=True,
                    created_at=now,
                )
            )
        for mid, uid in (
            (creator_mem_id, creator_user_id),
            (owner_a_mem_id, owner_a_user_id),
            (owner_b_mem_id, owner_b_user_id),
        ):
            conn.execute(
                sa.insert(CompanyMembership).values(
                    id=mid,
                    company_id=company_id,
                    user_id=uid,
                    role="member",
                    is_active=True,
                    created_at=now,
                )
            )
        for mat_id, code, title in (
            (matter_1_id, f"W4C-M1-{uuid4().hex[:5]}", "Matter One"),
            (matter_2_id, f"W4C-M2-{uuid4().hex[:5]}", "Matter Two"),
        ):
            conn.execute(
                sa.insert(Matter).values(
                    id=mat_id,
                    company_id=company_id,
                    matter_code=code,
                    title=title,
                    practice_area="Commercial Litigation",
                    forum_level="high_court",
                    status="active",
                    created_at=now,
                    updated_at=now,
                )
            )
        conn.execute(
            sa.insert(IpDocketRecord).values(
                id=docket_id,
                company_id=company_id,
                record_type="trademark",
                title="Wave4C Docket",
                primary_identifier=f"TM-W4C-{uuid4().hex[:6]}",
                status="active",
                is_active=True,
                restricted=False,
                created_by_membership_id=owner_a_mem_id,
                created_at=now,
                updated_at=now,
            )
        )

    # 1. Insert open eligible task -> dirty count == 1, GUC == '1', synced on COMMIT.
    with engine.begin() as conn:
        conn.execute(
            sa.insert(MatterTask).values(
                id=open_task_id,
                company_id=company_id,
                matter_id=matter_1_id,
                created_by_membership_id=creator_mem_id,
                owner_membership_id=owner_a_mem_id,
                title="Initial Open Task",
                description="Initial description",
                due_on=date(2026, 12, 20),
                status="todo",
                priority="medium",
                cancelled_by_matter_disposal=False,
                created_at=now,
                updated_at=now,
            )
        )
        assert _dirty_count(conn) == 1
        assert _dirty_guc(conn) == "1"

    with get_session_factory()() as session:
        assert _page_task_map(session, company_id, matter_1_id, owner_a_mem_id) == {
            open_task_id: {
                "title": "Initial Open Task",
                "status": "todo",
                "priority": "medium",
                "due_on": date(2026, 12, 20),
            }
        }

    # 2. Raw SQL non-projected column updates on an open task produce ZERO dirty rows!
    #    (SQLAlchemy `update(MatterTask)` invokes `onupdate=utcnow` on projected `updated_at`,
    #    which MUST dirty; raw SQL updating only `description` or `completed_at` must NOT!)
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE public.matter_tasks SET description = :desc WHERE id = :id"),
            {"desc": "Edited description only", "id": open_task_id},
        )
        assert _dirty_count(conn) == 0
        assert _dirty_guc(conn) != "1"

        conn.execute(
            text("UPDATE public.matter_tasks SET completed_at = :ts WHERE id = :id"),
            {"ts": now + timedelta(minutes=1), "id": open_task_id},
        )
        assert _dirty_count(conn) == 0
        assert _dirty_guc(conn) != "1"

        # Contrast: changing projected `updated_at` (e.g., via ORM onupdate) DOES dirty.
        conn.execute(
            update(MatterTask)
            .where(MatterTask.id == open_task_id)
            .values(description="ORM onupdate bumps updated_at")
        )
        assert _dirty_count(conn) == 1
        assert _dirty_guc(conn) == "1"

    # 3. Deleting creator membership cascades created_by_membership_id = NULL -> ZERO dirty rows!
    with engine.begin() as conn:
        conn.execute(delete(CompanyMembership).where(CompanyMembership.id == creator_mem_id))
        assert _dirty_count(conn) == 0
        assert _dirty_guc(conn) != "1"
        refreshed_creator = conn.scalar(
            select(MatterTask.created_by_membership_id).where(MatterTask.id == open_task_id)
        )
        assert refreshed_creator is None

    # 4. Ineligible INSERT / UPDATE / DELETE produce ZERO dirty rows:
    #    completed task, disposed task, and IP-docket task.
    with engine.begin() as conn:
        conn.execute(
            sa.insert(MatterTask).values(
                id=completed_task_id,
                company_id=company_id,
                matter_id=matter_1_id,
                owner_membership_id=owner_a_mem_id,
                title="Already Completed",
                status="completed",
                priority="low",
                cancelled_by_matter_disposal=False,
                created_at=now,
                updated_at=now,
            )
        )
        conn.execute(
            sa.insert(MatterTask).values(
                id=disposed_task_id,
                company_id=company_id,
                matter_id=matter_1_id,
                owner_membership_id=owner_a_mem_id,
                title="Disposed Task",
                status="todo",
                priority="low",
                cancelled_by_matter_disposal=True,
                created_at=now,
                updated_at=now,
            )
        )
        conn.execute(
            sa.insert(MatterTask).values(
                id=docket_task_id,
                company_id=company_id,
                ip_docket_id=docket_id,
                owner_membership_id=owner_a_mem_id,
                title="IP Docket Task",
                status="todo",
                priority="high",
                cancelled_by_matter_disposal=False,
                created_at=now,
                updated_at=now,
            )
        )
        assert _dirty_count(conn) == 0
        assert _dirty_guc(conn) != "1"

        conn.execute(
            update(MatterTask)
            .where(MatterTask.id.in_([completed_task_id, disposed_task_id, docket_task_id]))
            .values(title="Renamed Ineligible", updated_at=now + timedelta(minutes=2))
        )
        assert _dirty_count(conn) == 0
        assert _dirty_guc(conn) != "1"

        conn.execute(
            delete(MatterTask).where(MatterTask.id.in_([disposed_task_id, docket_task_id]))
        )
        assert _dirty_count(conn) == 0
        assert _dirty_guc(conn) != "1"

    # 5. Projected column updates, owner move, matter move, and eligibility transitions sync!
    with engine.begin() as conn:
        conn.execute(
            update(MatterTask)
            .where(MatterTask.id == open_task_id)
            .values(
                title="Updated Title",
                status="in_progress",
                priority="high",
                due_on=date(2026, 12, 25),
                owner_membership_id=owner_b_mem_id,
                updated_at=now + timedelta(minutes=3),
            )
        )
        # Moved from owner A to owner B -> 2 dirty scopes!
        assert _dirty_count(conn) == 2
        assert _dirty_guc(conn) == "1"

    with get_session_factory()() as session:
        assert _page_task_map(session, company_id, matter_1_id, owner_a_mem_id) == {}
        assert _page_task_map(session, company_id, matter_1_id, owner_b_mem_id) == {
            open_task_id: {
                "title": "Updated Title",
                "status": "in_progress",
                "priority": "high",
                "due_on": date(2026, 12, 25),
            }
        }

    # Transition completed -> todo and open -> completed in one transaction.
    with engine.begin() as conn:
        conn.execute(
            update(MatterTask)
            .where(MatterTask.id == open_task_id)
            .values(status="completed", updated_at=now + timedelta(minutes=4))
        )
        conn.execute(
            update(MatterTask)
            .where(MatterTask.id == completed_task_id)
            .values(status="todo", title="Reopened Task", updated_at=now + timedelta(minutes=4))
        )
        assert _dirty_count(conn) == 2
        assert _dirty_guc(conn) == "1"

    with get_session_factory()() as session:
        assert _page_task_map(session, company_id, matter_1_id, owner_b_mem_id) == {}
        assert _page_task_map(session, company_id, matter_1_id, owner_a_mem_id) == {
            completed_task_id: {
                "title": "Reopened Task",
                "status": "todo",
                "priority": "low",
                "due_on": None,
            }
        }

    # 6. Multi-scope transaction + SET CONSTRAINTS IMMEDIATE sets GUC to '0', and a
    #    subsequent update in the SAME transaction flips GUC back to '1' and finalizes!
    extra_ids = [str(uuid4()) for _ in range(3)]
    with engine.begin() as conn:
        # Touch 4 distinct scopes in one tx: (m1, ownerA), (m1, ownerB), (m1, NULL), (m2, NULL).
        conn.execute(
            sa.insert(MatterTask).values(
                [
                    dict(
                        id=extra_ids[0],
                        company_id=company_id,
                        matter_id=matter_1_id,
                        owner_membership_id=owner_b_mem_id,
                        title="Scope B Task",
                        status="todo",
                        priority="medium",
                        cancelled_by_matter_disposal=False,
                        created_at=now,
                        updated_at=now,
                    ),
                    dict(
                        id=extra_ids[1],
                        company_id=company_id,
                        matter_id=matter_1_id,
                        owner_membership_id=None,
                        title="Scope Null M1",
                        status="blocked",
                        priority="medium",
                        cancelled_by_matter_disposal=False,
                        created_at=now,
                        updated_at=now,
                    ),
                    dict(
                        id=extra_ids[2],
                        company_id=company_id,
                        matter_id=matter_2_id,
                        owner_membership_id=None,
                        title="Scope Null M2",
                        status="todo",
                        priority="high",
                        cancelled_by_matter_disposal=False,
                        created_at=now,
                        updated_at=now,
                    ),
                ]
            )
        )
        conn.execute(
            update(MatterTask)
            .where(MatterTask.id == completed_task_id)
            .values(title="Wave 1 Title")
        )
        assert _dirty_count(conn) == 4
        assert _dirty_guc(conn) == "1"

        conn.exec_driver_sql("SET CONSTRAINTS trg_task_queue_finalize IMMEDIATE")
        assert _dirty_count(conn) == 0
        assert _dirty_guc(conn) == "0"

        # Second write while constraint remains IMMEDIATE: source trigger flips GUC '0' -> '1'
        # so the immediate finalizer runs (not fast-skipped) and resets GUC back to '0'.
        conn.execute(
            update(MatterTask)
            .where(MatterTask.id == completed_task_id)
            .values(title="Wave 2 While Immediate")
        )
        assert _dirty_count(conn) == 0
        assert _dirty_guc(conn) == "0"
        immediate_title = conn.scalar(
            text(
                "SELECT p.s0_title FROM public.matter_task_queue_pages p "
                "JOIN public.matter_task_queue_groups g ON g.id = p.group_id "
                "WHERE g.company_id = :c AND g.matter_id = :m AND g.owner_key = :o"
            ),
            {"c": company_id, "m": matter_1_id, "o": owner_a_mem_id},
        )
        assert immediate_title == "Wave 2 While Immediate"

        # Switching back to DEFERRED and writing again flips GUC '0' -> '1' until COMMIT.
        conn.exec_driver_sql("SET CONSTRAINTS trg_task_queue_finalize DEFERRED")
        conn.execute(
            update(MatterTask)
            .where(MatterTask.id == completed_task_id)
            .values(title="Wave 3 Deferred After Immediate")
        )
        assert _dirty_count(conn) == 1
        assert _dirty_guc(conn) == "1"

    with get_session_factory()() as session:
        assert (
            _page_task_map(session, company_id, matter_1_id, owner_a_mem_id)[completed_task_id][
                "title"
            ]
            == "Wave 3 Deferred After Immediate"
        )
        assert extra_ids[0] in _page_task_map(session, company_id, matter_1_id, owner_b_mem_id)
        assert extra_ids[1] in _page_task_map(session, company_id, matter_1_id, None)
        assert extra_ids[2] in _page_task_map(session, company_id, matter_2_id, None)

    # 7. Direct SQL insert into matter_task_queue_dirty (GUC unset/NULL) still finalizes!
    with engine.begin() as conn:
        assert _dirty_guc(conn) in (None, "")
        conn.exec_driver_sql("DELETE FROM public.matter_task_queue_pages")
        conn.execute(
            text(
                "INSERT INTO public.matter_task_queue_dirty "
                "(transaction_id, company_id, matter_id, owner_is_null, owner_key) "
                "VALUES (txid_current(), :company_id, :matter_id, false, :owner_key)"
            ),
            {
                "company_id": company_id,
                "matter_id": matter_1_id,
                "owner_key": owner_a_mem_id,
            },
        )
        assert _dirty_count(conn) == 1
        assert _dirty_guc(conn) in (None, "")

    with get_session_factory()() as session:
        assert (
            _page_task_map(session, company_id, matter_1_id, owner_a_mem_id)[completed_task_id][
                "title"
            ]
            == "Wave 3 Deferred After Immediate"
        )

    # 8. Eligible DELETE removes row and cleans empty group on COMMIT.
    with engine.begin() as conn:
        conn.execute(delete(MatterTask).where(MatterTask.id == extra_ids[2]))
        assert _dirty_count(conn) == 1
        assert _dirty_guc(conn) == "1"

    with get_session_factory()() as session:
        assert _page_task_map(session, company_id, matter_2_id, None) == {}
