"""PostgreSQL 17 live verification for Wave 0 migration 20261210_0001.

Proves on real PostgreSQL 17:
1. Upgrading from ``20261209_0001`` to ``20261210_0001`` converts all six
   composite ``(<membership_col>, company_id)`` FKs from ``SET NULL`` (which
   raises SQLSTATE ``23502`` NotNullViolation on ``company_id``) to validated
   ``NO ACTION`` (raising SQLSTATE ``23503`` ForeignKeyViolation naming the exact
   constraint, while whole-firm SQL delete cascades cleanly).
2. Routine ``INSERT INTO matters``, ``UPDATE matters SET title=...``, and
   ``INSERT/UPDATE matter_hearings`` do NOT dirty ``matter_readthrough_dirty``
   or trigger readthrough rebuilds, while deleting a hearing linked to a pack,
   mutating any of the five readthrough source families, or deleting a matter
   STILL synchronizes all readthrough pages identically.
3. ``INSERT INTO users`` does NOT insert into ``counsel_read_page_dirty`` and
   does NOT acquire the cluster-wide EXCLUSIVE ``DER1`` advisory lock
   ``(1145393713, 0)`` (proven live while another connection holds SHARED
   ``DER1``), while ``UPDATE users SET full_name=...`` STILL acquires EXCLUSIVE
   ``DER1`` and updates ``counsel_read_pages.actor_name``.
4. The ``after_create`` model-schema hook (``deferred_trigger_narrowing_v2``) is
   registered after the v1 readthrough and v2 finalizer hooks and installs the
   identical narrowed trigger set on PostgreSQL.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from threading import Event
from uuid import uuid4

import pytest
from sqlalchemy import delete, func, select, text, update
from sqlalchemy.exc import IntegrityError

from alembic import command
from caseops_api.db.models import (
    Base,
    CounselReadPage,
    CounselReadPageDirty,
    HearingPack,
    HearingPackItem,
    Matter,
    MatterDecisionReadPage,
    MatterHearing,
    MatterHearingPackReadPage,
    MatterOptionReadPage,
    MatterPackItemReadPage,
    MatterReadthroughDirty,
    MatterRecommendationReadPage,
    Recommendation,
    RecommendationDecision,
    RecommendationOption,
    User,
)
from caseops_api.db.session import get_engine, get_session_factory
from tests.test_counsel_read_pages_20261027_postgres import (
    begin,
    entered_or_exception,
    require_blocker,
)
from tests.test_per_tenant_der1_concurrency_20261208_postgres import _seed_tenant
from tests.test_platform_console_migration import fresh_engine, migration_config
from tests.test_wave0_fk_and_trigger_scope_20261210 import (
    PREVIOUS,
    REVISION,
    TARGET_FKS,
    TARGET_TABLES,
    TWO_HOP_DEFERRED_FKS,
    seed_six_membership_references,
)

pytestmark = pytest.mark.postgres
STAMP = datetime(2026, 12, 10, 9, 0, 0, tzinfo=UTC)


def _pg_fk_meta(connection, table_name: str, fk_name: str) -> tuple[str, bool, bool, bool]:
    row = connection.execute(
        text(
            "SELECT c.confdeltype::text, c.convalidated, c.condeferrable, c.condeferred "
            "FROM pg_constraint c "
            "JOIN pg_class r ON r.oid = c.conrelid "
            "JOIN pg_namespace n ON n.oid = r.relnamespace "
            "WHERE n.nspname = 'public' AND r.relname = :table AND c.conname = :fk"
        ),
        {"table": table_name, "fk": fk_name},
    ).one()
    return str(row[0]), bool(row[1]), bool(row[2]), bool(row[3])


def _pg_triggers(connection, table_name: str) -> dict[str, str]:
    rows = connection.execute(
        text(
            "SELECT t.tgname, pg_get_triggerdef(t.oid) "
            "FROM pg_trigger t "
            "JOIN pg_class c ON c.oid = t.tgrelid "
            "JOIN pg_namespace n ON n.oid = c.relnamespace "
            "WHERE n.nspname = 'public' AND c.relname = :table AND NOT t.tgisinternal "
            "ORDER BY t.tgname"
        ),
        {"table": table_name},
    ).all()
    return {str(name): str(defn) for name, defn in rows}


def test_postgres_migration_hardens_all_six_composite_fks_and_narrows_triggers(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with fresh_engine("postgres", tmp_path) as engine:
        config = migration_config(engine, monkeypatch)
        command.upgrade(config, PREVIOUS)
        seeded = seed_six_membership_references(engine)

        with engine.connect() as conn:
            for table_name, fk_name, _col in TARGET_FKS:
                confdeltype, validated, _deferrable, _deferred = _pg_fk_meta(
                    conn, table_name, fk_name
                )
                assert confdeltype == "n"  # SET NULL before 20261210_0001
                assert validated is True
            assert "counsel_user_insert_v1" in _pg_triggers(conn, "users")
            assert "readthrough_source_v1" in _pg_triggers(conn, "matter_hearings")
            assert "INSERT" in _pg_triggers(conn, "matters")["readthrough_source_v1"]

        # Before 20261210_0001, deleting a referenced membership hits SQLSTATE 23502
        # (NotNullViolation on company_id) instead of a clean foreign-key error.
        with pytest.raises(IntegrityError) as old_err:
            with engine.begin() as conn:
                conn.execute(
                    text("DELETE FROM company_memberships WHERE id = :id"),
                    {"id": seeded["members"]["fk_ip_docket_creator_company"]},
                )
        assert old_err.value.orig.sqlstate == "23502"
        assert old_err.value.orig.diag.column_name == "company_id"

        # Upgrade to 20261210_0001.
        command.upgrade(config, REVISION)

        with engine.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == REVISION
            for table_name, fk_name, _col in TARGET_FKS:
                confdeltype, validated, deferrable, deferred = _pg_fk_meta(
                    conn, table_name, fk_name
                )
                assert confdeltype == "a"  # NO ACTION
                assert validated is True
                expected_deferred = fk_name in TWO_HOP_DEFERRED_FKS
                assert deferrable is expected_deferred
                assert deferred is expected_deferred

            user_triggers = _pg_triggers(conn, "users")
            assert "counsel_user_insert_v1" not in user_triggers
            assert "counsel_user_update_v1" in user_triggers
            assert "counsel_user_delete_v1" in user_triggers

            hearing_triggers = _pg_triggers(conn, "matter_hearings")
            assert "readthrough_source_v1" not in hearing_triggers

            matter_triggers = _pg_triggers(conn, "matters")
            matters_def = matter_triggers["readthrough_source_v1"]
            assert "AFTER DELETE OR UPDATE OF id, company_id ON public.matters" in matters_def
            assert "INSERT" not in matters_def

        # Each of the 6 FKs now raises SQLSTATE 23503 naming that exact FK (never 23502).
        for _table_name, fk_name, _col in TARGET_FKS:
            with pytest.raises(IntegrityError) as fk_err:
                with engine.begin() as conn:
                    conn.execute(
                        text("DELETE FROM company_memberships WHERE id = :id"),
                        {"id": seeded["members"][fk_name]},
                    )
            assert fk_err.value.orig.sqlstate == "23503", str(fk_err.value)
            assert fk_err.value.orig.diag.constraint_name == fk_name

        # Deleting an unreferenced membership succeeds cleanly.
        with engine.begin() as conn:
            conn.execute(
                text("DELETE FROM company_memberships WHERE id = :id"),
                {"id": seeded["spare_member"]},
            )

        # Downgrade refuses without altering schema or revision.
        with pytest.raises(RuntimeError, match="restore-forward only"):
            command.downgrade(config, PREVIOUS)
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == REVISION

        # Idempotent re-run of upgrade head succeeds cleanly.
        command.upgrade(config, "head")

        # Deleting a whole firm still cascades cleanly across memberships and child tables.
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


def test_postgres_routine_matter_and_hearing_writes_skip_readthrough_dirty_while_sources_sync(
    isolated_postgres_client,
) -> None:
    tenant = _seed_tenant(
        isolated_postgres_client,
        slug="w0-readthrough-scope",
        email="w0-rt@wave0test.in",
    )
    company_id = tenant["company_id"]
    matter_id = tenant["matter_id"]
    rec_id = tenant["rec_id"]
    hearing_id = str(uuid4())
    option_id = str(uuid4())
    decision_id = str(uuid4())
    pack_id = str(uuid4())
    pack_item_id = str(uuid4())

    with get_session_factory()() as session:
        session.add(
            MatterHearing(
                id=hearing_id,
                company_id=company_id,
                matter_id=matter_id,
                hearing_on=STAMP.date(),
                forum_name="Delhi High Court",
                purpose="Initial hearing",
                status="scheduled",
                created_at=STAMP,
                reminder_policy_json={"channels": [], "critical": False},
            )
        )
        session.flush()
        session.add_all(
            [
                RecommendationOption(
                    id=option_id,
                    recommendation_id=rec_id,
                    rank=0,
                    label="Initial option",
                    confidence="medium",
                    rationale="Initial option rationale",
                    supporting_citations_json="[]",
                ),
                RecommendationDecision(
                    id=decision_id,
                    recommendation_id=rec_id,
                    decision="deferred",
                    notes="Initial decision note",
                    created_at=STAMP,
                ),
                HearingPack(
                    id=pack_id,
                    matter_id=matter_id,
                    hearing_id=hearing_id,
                    status="draft",
                    review_required=True,
                    summary="Initial pack summary",
                    generated_at=STAMP,
                ),
            ]
        )
        session.flush()
        session.add(
            HearingPackItem(
                id=pack_item_id,
                pack_id=pack_id,
                rank=0,
                item_type="chronology",
                title="Initial pack item",
                body="Initial body",
                created_at=STAMP,
            )
        )
        session.commit()

    # 1. INSERT INTO matters, routine UPDATE matters, and INSERT/UPDATE matter_hearings
    # MUST NOT insert any row into matter_readthrough_dirty.
    extra_matter_id = str(uuid4())
    extra_hearing_id = str(uuid4())
    with get_session_factory()() as session:
        session.add(
            Matter(
                id=extra_matter_id,
                company_id=company_id,
                matter_code="W0-RT-EXTRA",
                title="Extra matter insert",
                practice_area="Commercial",
                forum_level="high_court",
                status="intake",
                created_at=STAMP,
                updated_at=STAMP,
            )
        )
        session.flush()
        session.execute(
            update(Matter)
            .where(Matter.id == matter_id)
            .values(
                title="Routine updated title",
                status="active",
                updated_at=STAMP + timedelta(seconds=5),
            )
        )
        session.add(
            MatterHearing(
                id=extra_hearing_id,
                company_id=company_id,
                matter_id=matter_id,
                hearing_on=STAMP.date(),
                forum_name="Delhi High Court",
                purpose="Unlinked hearing insert",
                status="scheduled",
                created_at=STAMP,
                reminder_policy_json={"channels": [], "critical": False},
            )
        )
        session.flush()
        session.execute(
            update(MatterHearing)
            .where(MatterHearing.id == hearing_id)
            .values(purpose="Routine updated hearing purpose")
        )
        dirty_count = session.scalar(
            select(func.count())
            .select_from(MatterReadthroughDirty)
            .where(MatterReadthroughDirty.transaction_id == func.txid_current())
        )
        assert dirty_count == 0
        session.commit()

    # 2. Mutating each of the 5 source families STILL dirties matter_readthrough_dirty
    # and updates its corresponding readthrough page table.
    with get_session_factory()() as session:
        session.execute(
            update(Recommendation)
            .where(Recommendation.id == rec_id)
            .values(title="Updated recommendation", updated_at=STAMP + timedelta(seconds=10))
        )
        session.execute(
            update(RecommendationOption)
            .where(RecommendationOption.id == option_id)
            .values(label="Updated option")
        )
        session.execute(
            update(RecommendationDecision)
            .where(RecommendationDecision.id == decision_id)
            .values(notes="Updated decision note")
        )
        session.execute(
            update(HearingPack)
            .where(HearingPack.id == pack_id)
            .values(summary="Updated pack summary")
        )
        session.execute(
            update(HearingPackItem)
            .where(HearingPackItem.id == pack_item_id)
            .values(title="Updated pack item")
        )
        dirty_count = session.scalar(
            select(func.count())
            .select_from(MatterReadthroughDirty)
            .where(
                MatterReadthroughDirty.transaction_id == func.txid_current(),
                MatterReadthroughDirty.company_id == company_id,
                MatterReadthroughDirty.matter_id == matter_id,
            )
        )
        assert dirty_count == 1
        session.commit()

    with get_session_factory()() as session:
        rec_page = session.scalar(
            select(MatterRecommendationReadPage).where(
                MatterRecommendationReadPage.company_id == company_id,
                MatterRecommendationReadPage.matter_id == matter_id,
                MatterRecommendationReadPage.layout == "chron",
            )
        )
        opt_page = session.scalar(
            select(MatterOptionReadPage).where(
                MatterOptionReadPage.company_id == company_id,
                MatterOptionReadPage.matter_id == matter_id,
            )
        )
        dec_page = session.scalar(
            select(MatterDecisionReadPage).where(
                MatterDecisionReadPage.company_id == company_id,
                MatterDecisionReadPage.matter_id == matter_id,
            )
        )
        pack_page = session.scalar(
            select(MatterHearingPackReadPage).where(
                MatterHearingPackReadPage.company_id == company_id,
                MatterHearingPackReadPage.matter_id == matter_id,
                MatterHearingPackReadPage.layout == "id",
            )
        )
        item_page = session.scalar(
            select(MatterPackItemReadPage).where(
                MatterPackItemReadPage.company_id == company_id,
                MatterPackItemReadPage.matter_id == matter_id,
            )
        )
        assert rec_page is not None and rec_page.payload[0]["title"] == "Updated recommendation"
        assert opt_page is not None and opt_page.payload[0]["label"] == "Updated option"
        assert dec_page is not None and dec_page.payload[0]["notes"] == "Updated decision note"
        assert pack_page is not None and pack_page.payload[0]["summary"] == "Updated pack summary"
        assert item_page is not None and item_page.payload[0]["title"] == "Updated pack item"

    # 3. Deleting a linked matter_hearing clears hearing_packs.hearing_id via ON DELETE SET NULL,
    # which fires hearing_packs.readthrough_source_v1 and re-keys latest layout cleanly.
    with get_session_factory()() as session:
        session.execute(delete(MatterHearing).where(MatterHearing.id == hearing_id))
        session.commit()
    with get_session_factory()() as session:
        latest_page = session.scalar(
            select(MatterHearingPackReadPage).where(
                MatterHearingPackReadPage.company_id == company_id,
                MatterHearingPackReadPage.matter_id == matter_id,
                MatterHearingPackReadPage.layout == "latest",
            )
        )
        assert latest_page is not None
        assert latest_page.parent_key == ""
        assert latest_page.payload[0]["hearing_id"] is None

    # 4. Deleting the matter fires matters.readthrough_source_v1 (AFTER DELETE) and clears
    # all five readthrough page tables for that scope.
    with get_session_factory()() as session:
        session.execute(delete(Matter).where(Matter.id == matter_id))
        dirty_count = session.scalar(
            select(func.count())
            .select_from(MatterReadthroughDirty)
            .where(
                MatterReadthroughDirty.transaction_id == func.txid_current(),
                MatterReadthroughDirty.company_id == company_id,
                MatterReadthroughDirty.matter_id == matter_id,
            )
        )
        assert dirty_count == 1
        session.commit()

    with get_session_factory()() as session:
        assert session.scalar(select(func.count()).select_from(MatterReadthroughDirty)) == 0
        for model in (
            MatterRecommendationReadPage,
            MatterOptionReadPage,
            MatterDecisionReadPage,
            MatterHearingPackReadPage,
            MatterPackItemReadPage,
        ):
            assert (
                session.scalar(
                    select(func.count())
                    .select_from(model)
                    .where(model.company_id == company_id, model.matter_id == matter_id)
                )
                == 0
            )


def test_postgres_user_insert_skips_exclusive_der1_while_user_rename_still_serializes(
    isolated_postgres_client,
) -> None:
    tenant = _seed_tenant(
        isolated_postgres_client,
        slug="w0-user-der1",
        email="w0-user@wave0test.in",
    )
    engine = get_engine()
    rename_ready = Event()
    rename_pid: dict[str, int] = {}

    def insert_new_user_concurrently() -> str:
        new_user_id = str(uuid4())
        with get_session_factory()() as session:
            session.execute(text("SET LOCAL lock_timeout = '2s'"))
            session.execute(text("SET LOCAL statement_timeout = '5s'"))
            session.add(
                User(
                    id=new_user_id,
                    email=f"signup-{new_user_id[:8]}@wave0test.in",
                    full_name="Concurrent Signup User",
                    password_hash="synthetic-unusable",
                )
            )
            session.flush()
            # Must NOT dirty counsel_read_page_dirty on INSERT INTO users!
            dirty = session.scalar(
                select(func.count())
                .select_from(CounselReadPageDirty)
                .where(CounselReadPageDirty.transaction_id == func.txid_current())
            )
            assert dirty == 0
            session.commit()
        return new_user_id

    def rename_existing_user() -> None:
        with get_session_factory()() as session:
            session.execute(text("SET LOCAL lock_timeout = '5s'"))
            session.execute(text("SET LOCAL statement_timeout = '5s'"))
            rename_pid["pid"] = int(session.scalar(text("SELECT pg_backend_pid()")))
            session.execute(
                update(User)
                .where(User.id == tenant["user_id"])
                .values(full_name="Renamed Under Narrowed Trigger")
            )
            dirty = session.scalar(
                select(func.count())
                .select_from(CounselReadPageDirty)
                .where(
                    CounselReadPageDirty.transaction_id == func.txid_current(),
                    CounselReadPageDirty.record_kind == "user",
                    CounselReadPageDirty.source_user_id == tenant["user_id"],
                )
            )
            assert dirty == 1
            rename_ready.set()
            # Enters caseops_counsel_finalize_v1 and requests EXCLUSIVE DER1 (1145393713, 0),
            # which MUST block on shared_der1_holder!
            session.commit()

    # Hold SHARED DER1 (1145393713, 0) — the exact lock held by any active tenant commit.
    with engine.connect() as shared_der1_holder, ThreadPoolExecutor(max_workers=2) as pool:
        holder_pid = begin(shared_der1_holder)
        shared_der1_holder.execute(text("SELECT pg_advisory_xact_lock_shared(1145393713, 0)"))

        # 1. INSERT INTO users MUST commit immediately without blocking on SHARED DER1.
        inserted_user_id = pool.submit(insert_new_user_concurrently).result(timeout=3)
        assert inserted_user_id

        # 2. UPDATE users SET full_name=... MUST still block on SHARED DER1 until released.
        rename_future = pool.submit(rename_existing_user)
        try:
            entered_or_exception(rename_ready, rename_future)
            require_blocker(rename_pid["pid"], holder_pid, rename_future)
            assert not rename_future.done()
        finally:
            shared_der1_holder.commit()

        rename_future.result(timeout=5)

    with get_session_factory()() as session:
        assert session.scalar(select(func.count()).select_from(CounselReadPageDirty)) == 0
        page = session.scalar(
            select(CounselReadPage).where(
                CounselReadPage.company_id == tenant["company_id"],
                CounselReadPage.matter_id == tenant["matter_id"],
                CounselReadPage.record_kind == "assignment",
            )
        )
        assert page is not None
        assert page.payload[0]["actor_name"] == "Renamed Under Narrowed Trigger"


def test_postgres_after_create_hook_also_installs_narrowed_triggers(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from caseops_api.db import (
        deferred_finalize_v2,
        deferred_trigger_narrowing_v2,
        matter_readthrough_page_schema_v1,
    )

    listeners = list(Base.metadata.dispatch.after_create.listeners)
    assert deferred_trigger_narrowing_v2.install_model_schema in listeners
    narrowing_idx = listeners.index(deferred_trigger_narrowing_v2.install_model_schema)
    assert listeners.index(matter_readthrough_page_schema_v1.install_model_schema) < narrowing_idx
    assert listeners.index(deferred_finalize_v2.install_model_schema) < narrowing_idx

    # Against a real PG17 schema at 20261209_0001 (which holds the unfiltered v1 triggers),
    # invoking install_model_schema narrows all three triggers identically to 20261210_0001.
    with fresh_engine("postgres", tmp_path) as engine:
        config = migration_config(engine, monkeypatch)
        command.upgrade(config, PREVIOUS)
        with engine.begin() as conn:
            assert "counsel_user_insert_v1" in _pg_triggers(conn, "users")
            assert "readthrough_source_v1" in _pg_triggers(conn, "matter_hearings")
            assert "INSERT" in _pg_triggers(conn, "matters")["readthrough_source_v1"]
            deferred_trigger_narrowing_v2.install_model_schema(
                Base.metadata,
                conn,
                tables=[User.__table__, Matter.__table__, MatterHearing.__table__],
            )
            assert "counsel_user_insert_v1" not in _pg_triggers(conn, "users")
            assert "counsel_user_update_v1" in _pg_triggers(conn, "users")
            assert "counsel_user_delete_v1" in _pg_triggers(conn, "users")
            assert "readthrough_source_v1" not in _pg_triggers(conn, "matter_hearings")
            matters_def = _pg_triggers(conn, "matters")["readthrough_source_v1"]
            assert "AFTER DELETE OR UPDATE OF id, company_id ON public.matters" in matters_def
            assert "INSERT" not in matters_def
