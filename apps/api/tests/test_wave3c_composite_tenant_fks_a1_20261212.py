"""Wave 3C (Wave A-1) regression tests: composite tenant FKs on non-SET NULL paths.

Verifies:
1. ORM metadata emits zero SAWarnings on ``configure_mappers()`` and
   ``Base.metadata.sorted_tables``, has zero remaining Wave A-1 single-column
   tenant FKs, declares all 54 composite FKs with exact ``CASCADE``/``RESTRICT``
   semantics, retains single-column FKs on the 2 nullable-``company_id`` tables
   for PostgreSQL ``MATCH SIMPLE`` safety, and satisfies ``ensure_foreign_key_indexes``.
2. Migration ``20261212_0001`` refuses downgrade before DDL, refuses SQLite rebuild
   while ``PRAGMA foreign_keys=ON``, and refuses upgrade before any DDL when a
   synthetic cross-tenant/orphan row exists (zero data or schema mutation).
3. After upgrading to ``20261212_0001`` on SQLite (and PostgreSQL 17), all 54
   composite FKs and 39 new composite support indexes exist, all 35 shadowed
   single-column indexes are removed, triggers and partial indexes survive intact,
   ``compare_metadata`` has zero unexpected drift, ``database_foreign_key_gaps``
   is empty, and ``check_database_indexes`` reports zero Wave 3C redundancy.
4. Database-boundary cross-tenant ``INSERT`` is rejected across all 5 parent
   tables, nullable-``company_id`` ``MATCH SIMPLE`` single-column enforcement
   remains intact, ``RESTRICT`` enforcement remains intact, and whole-firm
   ``DELETE FROM companies`` cascades cleanly without leaving orphans or touching
   other tenants.
"""

from __future__ import annotations

import importlib.util
import warnings
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest
import sqlalchemy as sa
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from fastapi.testclient import TestClient
from sqlalchemy import event, inspect, text
from sqlalchemy.exc import IntegrityError, SAWarning
from sqlalchemy.orm import Session, configure_mappers
from sqlalchemy.pool import Pool

from alembic import command
from caseops_api.db.base import Base
from caseops_api.db.index_coverage import database_foreign_key_gaps, ensure_foreign_key_indexes
from caseops_api.db.models import (
    AccountSetupToken,
    CalendarEventSync,
    Communication,
    Company,
    CompanyMembership,
    EmployeeProfile,
    HearingReminder,
    InAppNotification,
    InboundEmailAlias,
    IpDeadlineCoverage,
    IpDocketRecord,
    MatterConflictCheck,
    MatterDeadline,
    MatterStrategyEntry,
    PredictiveOutcomeAggregateSnapshot,
    PredictiveOutcomeClassification,
    TrackedCase,
    TrackedCaseBookmark,
    TrackedCaseUpdate,
    User,
    UserCalendarConnection,
    UserNotificationPreference,
)
from caseops_api.db.session import get_engine
from caseops_api.scripts import check_database_indexes
from tests.test_platform_console_migration import fresh_engine, migration_config
from tests.test_wave2_index_hygiene_and_drift_20261211 import (
    _INTENTIONALLY_RETAINED_PREFIX_INDEXES_PG,
    _INTENTIONALLY_RETAINED_PREFIX_INDEXES_SQLITE,
    _filter_compare_metadata_diffs,
    _load_wave2_migration,
)

PREVIOUS_REVISION = "20261211_0002"
WAVE3C_REVISION = "20261212_0001"
_MIGRATION_PATH = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20261212_0001_wave3c_composite_tenant_fks_a1.py"
)


def _load_wave3c_migration():
    spec = importlib.util.spec_from_file_location("wave3c_migration_20261212", _MIGRATION_PATH)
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


def _seed_firm_bundle(session: Session, label: str) -> dict[str, str]:
    """Seed one firm with parents across all 5 Wave A-1 parent tables."""
    suffix = uuid4().hex[:8]
    now = datetime(2026, 12, 12, 9, 0, 0, tzinfo=UTC)
    company = Company(
        id=str(uuid4()),
        name=f"Wave3C {label} {suffix}",
        slug=f"wave3c-{label.lower()}-{suffix}",
        company_type="law_firm",
        tenant_key=f"wave3c-{label.lower()}-{suffix}",
    )
    user = User(
        id=str(uuid4()),
        email=f"wave3c-{label.lower()}-{suffix}@example.test",
        full_name=f"Wave3C {label} User",
        password_hash="not-used-in-test",
    )
    membership = CompanyMembership(
        id=str(uuid4()),
        company_id=company.id,
        user_id=user.id,
        role="admin",
    )
    matter_id = str(uuid4())
    docket = IpDocketRecord(
        id=str(uuid4()),
        company_id=company.id,
        record_type="trademark",
        title=f"Wave3C {label} Docket",
        status="active",
        is_active=True,
        restricted=False,
        created_by_membership_id=membership.id,
    )
    tracked_case = TrackedCase(
        id=str(uuid4()),
        company_id=company.id,
        provider="ecourts_test",
        identity_key=f"case-{label}-{suffix}",
        case_title=f"Wave3C {label} Tracked Case",
    )
    session.add_all([company, user])
    session.flush()
    session.add(membership)
    session.flush()
    now_ts = datetime.now(UTC)
    bind = session.get_bind()
    matter_cols = {c["name"] for c in inspect(bind).get_columns("matters")}
    matter_values = {
        k: v
        for k, v in {
            "id": matter_id,
            "company_id": company.id,
            "matter_code": f"W3C-{label}-{suffix}",
            "title": f"Wave3C {label} Matter",
            "practice_area": "commercial",
            "forum_level": "high_court",
            "status": "active",
            "is_active": True,
            "restricted_access": False,
            "created_at": now_ts,
            "updated_at": now_ts,
        }.items()
        if k in matter_cols
    }
    session.execute(
        text(
            f"INSERT INTO matters ({', '.join(matter_values)}) "
            f"VALUES ({', '.join(':' + k for k in matter_values)})"
        ),
        matter_values,
    )
    session.add_all([docket, tracked_case])
    session.flush()

    hearing_id = str(uuid4())
    hearing_cols = {c["name"] for c in inspect(bind).get_columns("matter_hearings")}
    hearing_values = {
        k: v
        for k, v in {
            "id": hearing_id,
            "company_id": company.id,
            "matter_id": matter_id,
            "hearing_on": date(2026, 12, 20),
            "time_status": "time_not_published",
            "timezone": "Asia/Kolkata",
            "source": "manual",
            "forum_name": "High Court",
            "purpose": "Arguments",
            "status": "scheduled",
            "cancelled_by_matter_disposal": False,
            "created_at": now_ts,
        }.items()
        if k in hearing_cols
    }
    session.execute(
        text(
            f"INSERT INTO matter_hearings ({', '.join(hearing_values)}) "
            f"VALUES ({', '.join(':' + k for k in hearing_values)})"
        ),
        hearing_values,
    )
    matter = SimpleNamespace(id=matter_id)
    hearing = SimpleNamespace(id=hearing_id)
    deadline = MatterDeadline(
        id=str(uuid4()),
        company_id=company.id,
        matter_id=matter.id,
        source="manual",
        kind="filing",
        title=f"Wave3C {label} Filing Deadline",
        due_on=date(2026, 12, 25),
        status="open",
    )
    calendar_conn = UserCalendarConnection(
        id=str(uuid4()),
        company_id=company.id,
        membership_id=membership.id,
        provider="outlook",
        status="connected",
    )
    session.add_all([deadline, calendar_conn])
    session.flush()

    calendar_sync = CalendarEventSync(
        id=str(uuid4()),
        company_id=company.id,
        calendar_connection_id=calendar_conn.id,
        source_type="matter_deadline",
        source_id=deadline.id,
        sync_status="synced",
        attempts=1,
        max_attempts=3,
        drift_status="unchecked",
        created_at=now,
        updated_at=now,
    )
    session.add(calendar_sync)
    session.flush()

    return {
        "company_id": company.id,
        "user_id": user.id,
        "membership_id": membership.id,
        "matter_id": matter.id,
        "docket_id": docket.id,
        "tracked_case_id": tracked_case.id,
        "hearing_id": hearing.id,
        "deadline_id": deadline.id,
        "calendar_conn_id": calendar_conn.id,
        "calendar_sync_id": calendar_sync.id,
    }


def _seed_cascade_children(session: Session, bundle: dict[str, str], label: str) -> None:
    """Seed valid same-tenant rows across representative Wave A-1 CASCADE child tables."""
    now = datetime(2026, 12, 12, 10, 0, 0, tzinfo=UTC)
    suffix = uuid4().hex[:8]
    cid = bundle["company_id"]
    uid = bundle["user_id"]
    mid = bundle["membership_id"]
    matter_id = bundle["matter_id"]
    hearing_id = bundle["hearing_id"]
    tracked_case_id = bundle["tracked_case_id"]

    session.add_all(
        [
            AccountSetupToken(
                id=str(uuid4()),
                company_id=cid,
                user_id=uid,
                membership_id=mid,
                token_hash=f"{label.lower()}{suffix}" + "0" * (64 - len(label) - len(suffix)),
                purpose="invite",
                expires_at=now + timedelta(days=2),
                created_at=now,
            ),
            EmployeeProfile(
                id=str(uuid4()),
                company_id=cid,
                membership_id=mid,
                employment_status="active",
                force_password_change=False,
            ),
            MatterConflictCheck(
                id=str(uuid4()),
                company_id=cid,
                matter_id=matter_id,
                opposing_party_name=f"Opponent {label}",
            ),
            MatterStrategyEntry(
                id=str(uuid4()),
                company_id=cid,
                matter_id=matter_id,
                title=f"Strategy {label}",
                body="Primary defense plan",
            ),
            Communication(
                id=str(uuid4()),
                company_id=cid,
                matter_id=matter_id,
                direction="outbound",
                channel="email",
                body="Update sent",
                status="logged",
                occurred_at=now,
            ),
            InAppNotification(
                id=str(uuid4()),
                company_id=cid,
                recipient_membership_id=mid,
                matter_id=matter_id,
                event_type="matter.updated",
                source_type="matter",
                source_id=f"src-{suffix}",
                title=f"Notif {label}",
                status="unread",
            ),
            InboundEmailAlias(
                id=str(uuid4()),
                company_id=cid,
                matter_id=matter_id,
                alias_type="matter",
                alias_address=f"matter-{label.lower()}-{suffix}@inbound.test",
                status="active",
            ),
            HearingReminder(
                id=str(uuid4()),
                company_id=cid,
                matter_id=matter_id,
                hearing_id=hearing_id,
                channel="email",
                scheduled_for=now + timedelta(hours=24),
                schedule_generation=1,
                status="queued",
            ),
            TrackedCaseBookmark(
                id=str(uuid4()),
                company_id=cid,
                tracked_case_id=tracked_case_id,
                created_by_membership_id=mid,
                scope_key=f"scope-{suffix}",
                active_scope_key=f"scope-{suffix}",
            ),
            TrackedCaseUpdate(
                id=str(uuid4()),
                company_id=cid,
                tracked_case_id=tracked_case_id,
                update_type="order",
                source_record_key=f"ord-{suffix}",
                title="Order uploaded",
                current_hash="a" * 64,
            ),
            PredictiveOutcomeClassification(
                id=str(uuid4()),
                source_type="matter_court_order",
                source_id=f"ord-{label}-{suffix}",
                source_hash="b" * 64,
                company_id=cid,
                matter_id=matter_id,
                classification_label="favorable",
                signal_type="interim_relief",
            ),
            PredictiveOutcomeAggregateSnapshot(
                id=str(uuid4()),
                scope_type="matter",
                scope_key=f"matter:{cid}:{matter_id}:{suffix}",
                company_id=cid,
                matter_id=matter_id,
                signal_type="interim_relief",
            ),
            UserNotificationPreference(
                id=str(uuid4()),
                company_id=cid,
                membership_id=mid,
            ),
        ]
    )
    session.flush()


def _assert_cross_tenant_insert_fails(
    engine,
    statement: str,
    params: dict[str, object],
) -> None:
    with pytest.raises(IntegrityError):
        with engine.begin() as conn:
            conn.execute(text(statement), params)


def _assert_cross_tenant_and_cascade_behavior(engine) -> None:
    """Prove cross-tenant rejection, MATCH SIMPLE, RESTRICT, and whole-firm cascade."""
    now = datetime(2026, 12, 12, 11, 0, 0, tzinfo=UTC)
    with Session(engine) as session:
        firm_a = _seed_firm_bundle(session, "A")
        firm_b = _seed_firm_bundle(session, "B")
        _seed_cascade_children(session, firm_a, "A")
        _seed_cascade_children(session, firm_b, "B")

        # Valid public-authority row on nullable-company_id table (company_id=NULL, matter_id=NULL).
        public_cls = PredictiveOutcomeClassification(
            id=str(uuid4()),
            source_type="authority_document",
            source_id=f"auth-pub-{uuid4().hex[:8]}",
            source_hash="c" * 64,
            company_id=None,
            matter_id=None,
            classification_label="allowed",
            signal_type="appeal",
        )
        session.add(public_cls)
        session.commit()
        public_cls_id = public_cls.id

    # Cross-tenant INSERT rejection across all 5 parent tables, both nullable-company_id
    # tables, and RESTRICT tables (every target ID exists in firm B, so only the
    # composite tenant FK can reject pairing it with firm A's company_id).
    cross_tenant_cases: list[tuple[str, dict[str, object]]] = [
        # 1. company_memberships (CASCADE)
        (
            "INSERT INTO account_setup_tokens "
            "(id, company_id, user_id, membership_id, token_hash, purpose, expires_at, created_at) "
            "VALUES (:id, :cid_a, :uid_a, :mid_b, :hash, 'invite', :exp, :now)",
            {
                "id": str(uuid4()),
                "cid_a": firm_a["company_id"],
                "uid_a": firm_a["user_id"],
                "mid_b": firm_b["membership_id"],
                "hash": uuid4().hex + uuid4().hex,
                "exp": now + timedelta(days=1),
                "now": now,
            },
        ),
        # 2. matters (CASCADE, NOT NULL)
        (
            "INSERT INTO matter_conflict_checks "
            "(id, company_id, matter_id, matter_lifecycle_version, opposing_party_name, "
            " related_party_names_json, candidates_json, status, ran_at, created_at) "
            "VALUES (:id, :cid_a, :matter_b, 0, 'Cross Opp', '[]', '[]', 'pending', :now, :now)",
            {
                "id": str(uuid4()),
                "cid_a": firm_a["company_id"],
                "matter_b": firm_b["matter_id"],
                "now": now,
            },
        ),
        # 3. matters (CASCADE, nullable matter_id)
        (
            "INSERT INTO communications "
            "(id, company_id, matter_id, direction, channel, body, status, occurred_at, "
            " created_at, updated_at) "
            "VALUES (:id, :cid_a, :matter_b, 'outbound', 'email', 'Leak', 'logged', "
            " :now, :now, :now)",
            {
                "id": str(uuid4()),
                "cid_a": firm_a["company_id"],
                "matter_b": firm_b["matter_id"],
                "now": now,
            },
        ),
        # 4. matter_hearings (CASCADE)
        (
            "INSERT INTO hearing_reminders "
            "(id, company_id, matter_id, hearing_id, channel, scheduled_for, "
            " schedule_generation, status, attempts, created_at, updated_at) "
            "VALUES (:id, :cid_a, :matter_a, :hearing_b, 'email', :now, 1, 'queued', "
            " 0, :now, :now)",
            {
                "id": str(uuid4()),
                "cid_a": firm_a["company_id"],
                "matter_a": firm_a["matter_id"],
                "hearing_b": firm_b["hearing_id"],
                "now": now,
            },
        ),
        # 5. tracked_cases (CASCADE)
        (
            "INSERT INTO tracked_case_updates "
            "(id, company_id, tracked_case_id, update_type, source_record_key, title, "
            " source_text_truncated, current_hash, created_at) "
            "VALUES (:id, :cid_a, :tc_b, 'order', :key, 'Cross update', false, :h, :now)",
            {
                "id": str(uuid4()),
                "cid_a": firm_a["company_id"],
                "tc_b": firm_b["tracked_case_id"],
                "key": f"k-{uuid4().hex[:8]}",
                "h": "d" * 64,
                "now": now,
            },
        ),
        # 6. tracked_case_bookmarks.created_by_membership_id (CASCADE)
        (
            "INSERT INTO tracked_case_bookmarks "
            "(id, company_id, tracked_case_id, created_by_membership_id, scope_key, "
            " notification_enabled, is_archived, created_at, updated_at) "
            "VALUES (:id, :cid_a, :tc_a, :mid_b, :key, true, false, :now, :now)",
            {
                "id": str(uuid4()),
                "cid_a": firm_a["company_id"],
                "tc_a": firm_a["tracked_case_id"],
                "mid_b": firm_b["membership_id"],
                "key": f"s-{uuid4().hex[:8]}",
                "now": now,
            },
        ),
        # 7. in_app_notifications (recipient_membership_id -> company_memberships)
        (
            "INSERT INTO in_app_notifications "
            "(id, company_id, recipient_membership_id, event_type, source_type, source_id, "
            " title, status, created_at) "
            "VALUES (:id, :cid_a, :mid_b, 'alert', 'matter', :sid, 'Cross notif', 'unread', :now)",
            {
                "id": str(uuid4()),
                "cid_a": firm_a["company_id"],
                "mid_b": firm_b["membership_id"],
                "sid": f"n-{uuid4().hex[:8]}",
                "now": now,
            },
        ),
        # 8. predictive_outcome_classifications (nullable company_id, CASCADE)
        (
            "INSERT INTO predictive_outcome_classifications "
            "(id, source_type, source_id, source_hash, company_id, matter_id, "
            " classification_label, signal_type, judge_ids_json, method, status, "
            " created_at, updated_at) "
            "VALUES (:id, 'matter_court_order', :sid, :h, :cid_a, :matter_b, "
            " 'dismissed', 'stay', '[]', 'deterministic', 'classified', :now, :now)",
            {
                "id": str(uuid4()),
                "sid": f"cls-{uuid4().hex[:8]}",
                "h": "e" * 64,
                "cid_a": firm_a["company_id"],
                "matter_b": firm_b["matter_id"],
                "now": now,
            },
        ),
        # 9. predictive_outcome_aggregate_snapshots (nullable company_id, CASCADE)
        (
            "INSERT INTO predictive_outcome_aggregate_snapshots "
            "(id, scope_type, scope_key, company_id, matter_id, signal_type, sample_size, "
            " positive_count, negative_count, neutral_count, consistency, confidence_label, "
            " evidence_source_ids_json, feature_summary_json, status, created_at, refreshed_at) "
            "VALUES (:id, 'matter', :sk, :cid_a, :matter_b, 'stay', 0, 0, 0, 0, 0.0, "
            " 'insufficient', '[]', '{}', 'insufficient_evidence', :now, :now)",
            {
                "id": str(uuid4()),
                "sk": f"snap-{uuid4().hex[:8]}",
                "cid_a": firm_a["company_id"],
                "matter_b": firm_b["matter_id"],
                "now": now,
            },
        ),
        # 10. ip_deadline_coverages -> matter_deadlines (RESTRICT)
        (
            "INSERT INTO ip_deadline_coverages "
            "(id, company_id, docket_id, matter_deadline_id, responsible_membership_id, "
            " coverage_status, calendar_projection_status, replacement_decision, "
            " reassignment_version, created_at, updated_at) "
            "VALUES (:id, :cid_a, :docket_a, :deadline_b, :mid_a, 'accepted', 'pending', "
            " 'none', 1, :now, :now)",
            {
                "id": str(uuid4()),
                "cid_a": firm_a["company_id"],
                "docket_a": firm_a["docket_id"],
                "deadline_b": firm_b["deadline_id"],
                "mid_a": firm_a["membership_id"],
                "now": now,
            },
        ),
        # 11. calendar_projection_reconciliation_candidates -> company_memberships (RESTRICT)
        (
            "INSERT INTO calendar_projection_reconciliation_candidates "
            "(id, company_id, calendar_event_sync_id, calendar_connection_id, source_type, "
            " source_id, drift_status, snapshot_schema_version, expected_snapshot_json, "
            " observed_snapshot_json, snapshot_sha256, status, detected_by_membership_id, "
            " created_at) "
            "VALUES (:id, :cid_a, :sync_a, :conn_a, 'matter_deadline', :dl_a, 'moved', 1, "
            " '{}', '{}', :sha, 'pending', :mid_b, :now)",
            {
                "id": str(uuid4()),
                "cid_a": firm_a["company_id"],
                "sync_a": firm_a["calendar_sync_id"],
                "conn_a": firm_a["calendar_conn_id"],
                "dl_a": firm_a["deadline_id"],
                "sha": "f" * 64,
                "mid_b": firm_b["membership_id"],
                "now": now,
            },
        ),
    ]
    for stmt, params in cross_tenant_cases:
        _assert_cross_tenant_insert_fails(engine, stmt, params)

    # MATCH SIMPLE safety check on nullable-company_id table: when company_id IS NULL,
    # the retained single-column matter_id FK MUST still reject a non-existent matter_id!
    _assert_cross_tenant_insert_fails(
        engine,
        "INSERT INTO predictive_outcome_classifications "
        "(id, source_type, source_id, source_hash, company_id, matter_id, "
        " classification_label, signal_type, judge_ids_json, method, status, "
        " created_at, updated_at) "
        "VALUES (:id, 'matter_court_order', :sid, :h, NULL, :missing_matter, "
        " 'dismissed', 'stay', '[]', 'deterministic', 'classified', :now, :now)",
        {
            "id": str(uuid4()),
            "sid": f"null-cid-{uuid4().hex[:8]}",
            "h": "1" * 64,
            "missing_matter": str(uuid4()),
            "now": now,
        },
    )

    # RESTRICT enforcement check on ip_deadline_coverages.matter_deadline_id:
    coverage_id = str(uuid4())
    with Session(engine) as session:
        session.add(
            IpDeadlineCoverage(
                id=coverage_id,
                company_id=firm_b["company_id"],
                docket_id=firm_b["docket_id"],
                matter_deadline_id=firm_b["deadline_id"],
                responsible_membership_id=firm_b["membership_id"],
            )
        )
        session.commit()

    with pytest.raises(IntegrityError):
        with engine.begin() as conn:
            conn.execute(
                text("DELETE FROM matter_deadlines WHERE id = :id"),
                {"id": firm_b["deadline_id"]},
            )

    # Whole-firm DELETE FROM companies cascades cleanly across all Firm A Wave A-1 CASCADE rows
    # while preserving Firm B rows and the public-authority row!
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM companies WHERE id = :id"), {"id": firm_a["company_id"]})

    cascade_tables = (
        "account_setup_tokens",
        "employee_profiles",
        "matter_conflict_checks",
        "matter_strategy_entries",
        "communications",
        "in_app_notifications",
        "inbound_email_aliases",
        "hearing_reminders",
        "tracked_case_bookmarks",
        "tracked_case_updates",
        "predictive_outcome_classifications",
        "predictive_outcome_aggregate_snapshots",
        "user_notification_preferences",
    )
    with engine.connect() as conn:
        for table_name in cascade_tables:
            assert (
                conn.scalar(
                    text(f"SELECT count(*) FROM {table_name} WHERE company_id = :cid"),
                    {"cid": firm_a["company_id"]},
                )
                == 0
            ), f"{table_name} retained Firm A rows after whole-firm delete"
            assert (
                conn.scalar(
                    text(f"SELECT count(*) FROM {table_name} WHERE company_id = :cid"),
                    {"cid": firm_b["company_id"]},
                )
                >= 1
            ), f"{table_name} lost Firm B rows during Firm A delete"
        assert (
            conn.scalar(
                text(
                    "SELECT count(*) FROM predictive_outcome_classifications WHERE id = :id"
                ),
                {"id": public_cls_id},
            )
            == 1
        )


def test_wave3c_orm_metadata_zero_warnings_and_exact_54_composite_fks() -> None:
    migration = _load_wave3c_migration()
    assert migration.revision == WAVE3C_REVISION
    assert migration.down_revision == PREVIOUS_REVISION
    assert len(migration.WAVE3C_COMPOSITE_FKS) == 54
    assert len({row[0] for row in migration.WAVE3C_COMPOSITE_FKS}) == 51
    assert len({row[2] for row in migration.WAVE3C_COMPOSITE_FKS}) == 5
    assert len(migration.COMPOSITE_INDEXES_TO_CREATE) == 39
    assert len(migration.SHADOWED_SINGLE_COL_INDEXES_TO_DROP) == 35
    assert len(migration._POSTGRES_LOCK_TABLES) == 56

    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always", SAWarning)
        configure_mappers()
        sorted_tables = Base.metadata.sorted_tables
    assert [str(item.message) for item in caught] == []
    assert len(sorted_tables) == len(Base.metadata.tables)
    assert len(sorted_tables) == 417
    assert ensure_foreign_key_indexes(Base.metadata) == ()

    # Verify _POSTGRES_LOCK_TABLES is strictly topologically ordered (parent before child)
    # for all non-use_alter FKs present at revision 20261212_0001 (excluding FKs added by
    # later migrations).
    later_fks = {
        ("matter_invoices", "matter_outside_counsel_assignments"),
        ("matter_court_cards", "company_memberships"),
    }
    lock_pos = {name: idx for idx, name in enumerate(migration._POSTGRES_LOCK_TABLES)}
    assert len(lock_pos) == len(migration._POSTGRES_LOCK_TABLES)
    for child in migration._POSTGRES_LOCK_TABLES:
        for fk in Base.metadata.tables[child].foreign_key_constraints:
            parent = fk.referred_table.name
            if (
                fk.use_alter
                or parent == child
                or parent not in lock_pos
                or (child, parent) in later_fks
            ):
                continue
            assert lock_pos[parent] < lock_pos[child], (child, parent, fk.name)

    # Verify every Wave 3C composite FK is declared in Base.metadata with valid length <= 63,
    # and check single-col FK retention/removal by company_id nullability.
    for (
        table_name,
        col_name,
        parent_table,
        fk_name,
        ondelete,
        keep_single_col_fk,
    ) in migration.WAVE3C_COMPOSITE_FKS:
        assert len(fk_name) <= 63, fk_name
        table = Base.metadata.tables[table_name]
        assert bool(table.c["company_id"].nullable) is keep_single_col_fk, table_name

        comp_matches = [
            fk
            for fk in table.foreign_key_constraints
            if fk.name == fk_name
            and list(fk.column_keys) == [col_name, "company_id"]
            and fk.referred_table.name == parent_table
            and [el.column.name for el in fk.elements] == ["id", "company_id"]
            and (fk.ondelete or "").upper() == ondelete
        ]
        assert len(comp_matches) == 1, (table_name, fk_name)

        single_matches = [
            fk
            for fk in table.foreign_key_constraints
            if list(fk.column_keys) == [col_name] and fk.referred_table.name == parent_table
        ]
        if keep_single_col_fk:
            assert len(single_matches) == 1, (table_name, col_name)
        else:
            assert single_matches == [], (table_name, col_name, single_matches)

    # Verify zero remaining non-SET NULL single-column tenant-to-tenant FKs across all 378 tables.
    uq_parents = {
        tname
        for tname, tbl in Base.metadata.tables.items()
        if any(
            isinstance(c, sa.UniqueConstraint)
            and {col.name for col in c.columns} == {"id", "company_id"}
            for c in tbl.constraints
        )
    }
    remaining_non_set_null: list[tuple[str, str, str, str]] = []
    remaining_set_null: list[tuple[str, str, str]] = []
    for tname, tbl in sorted(Base.metadata.tables.items()):
        if "company_id" not in tbl.c:
            continue
        comp_pairs = {
            (
                [el.parent.name for el in fk.elements if el.parent.name != "company_id"][0],
                fk.referred_table.name,
            )
            for fk in tbl.foreign_key_constraints
            if len(fk.elements) == 2
            and "company_id" in {el.parent.name for el in fk.elements}
        }
        for fk in tbl.foreign_key_constraints:
            cols = tuple(el.parent.name for el in fk.elements)
            ref_cols = tuple(el.column.name for el in fk.elements)
            ref_tbl = fk.referred_table.name
            if (
                len(cols) == 1
                and ref_cols == ("id",)
                and ref_tbl in uq_parents
                and (cols[0], ref_tbl) not in comp_pairs
            ):
                ondel = (fk.ondelete or "").upper()
                if ondel == "SET NULL":
                    remaining_set_null.append((tname, cols[0], ref_tbl))
                else:
                    remaining_non_set_null.append((tname, cols[0], ref_tbl, ondel))
    assert remaining_non_set_null == [], remaining_non_set_null
    # Wave 3D (migrations 20261212_0004..0006) backfilled all 151 tenant-scoped Wave A-2
    # SET NULL FKs; platform_admin_audit_events.actor_membership_id is intentionally
    # cross-company because platform admins administer target customer companies.
    assert remaining_set_null == [
        ("platform_admin_audit_events", "actor_membership_id", "company_memberships"),
    ], remaining_set_null


def test_wave3c_downgrade_refuses_before_ddl() -> None:
    migration = _load_wave3c_migration()
    with pytest.raises(RuntimeError, match="restore-forward"):
        migration.downgrade()


def test_wave3c_sqlite_pre_audit_fk_guard_trigger_preservation_and_downgrade(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with fresh_engine("sqlite", tmp_path) as engine:
        config = migration_config(engine, monkeypatch)
        command.upgrade(config, PREVIOUS_REVISION)

        with engine.connect() as conn:
            before_triggers = conn.execute(
                text(
                    "SELECT tbl_name, name, sql FROM sqlite_master "
                    "WHERE type = 'trigger' ORDER BY tbl_name, name"
                )
            ).all()
        assert any(t[0] == "matter_outside_counsel_assignments" for t in before_triggers)
        assert any(t[0] == "outside_counsel_spend_records" for t in before_triggers)

        # 1. Refuses on SQLite when PRAGMA foreign_keys=ON.
        def _enforce_all(dbapi_connection, _record) -> None:
            dbapi_connection.execute("PRAGMA foreign_keys=ON")

        event.listen(Pool, "connect", _enforce_all)
        try:
            with pytest.raises(RuntimeError, match="PRAGMA foreign_keys=OFF"):
                command.upgrade(config, WAVE3C_REVISION)
        finally:
            event.remove(Pool, "connect", _enforce_all)

        with engine.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == PREVIOUS_REVISION

        # 2. Refuses before any DDL when synthetic cross-tenant rows exist (zero mutation).
        now = datetime(2026, 12, 12, 8, 0, 0, tzinfo=UTC)
        with Session(engine) as session:
            firm_a = _seed_firm_bundle(session, "PreAuditA")
            firm_b = _seed_firm_bundle(session, "PreAuditB")
            session.commit()

        bad_conflict_id = str(uuid4())
        bad_cls_id = str(uuid4())
        with engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO matter_conflict_checks "
                    "(id, company_id, matter_id, matter_lifecycle_version, opposing_party_name, "
                    " related_party_names_json, candidates_json, status, ran_at, created_at) "
                    "VALUES (:id, :cid_a, :matter_b, 0, 'Bad Cross', '[]', '[]', "
                    " 'pending', :now, :now)"
                ),
                {
                    "id": bad_conflict_id,
                    "cid_a": firm_a["company_id"],
                    "matter_b": firm_b["matter_id"],
                    "now": now,
                },
            )
            conn.execute(
                text(
                    "INSERT INTO predictive_outcome_classifications "
                    "(id, source_type, source_id, source_hash, company_id, matter_id, "
                    " classification_label, signal_type, judge_ids_json, method, status, "
                    " created_at, updated_at) "
                    "VALUES (:id, 'matter_court_order', :sid, :h, :cid_a, :matter_b, "
                    " 'dismissed', 'stay', '[]', 'deterministic', 'classified', :now, :now)"
                ),
                {
                    "id": bad_cls_id,
                    "sid": f"bad-cls-{uuid4().hex[:8]}",
                    "h": "9" * 64,
                    "cid_a": firm_a["company_id"],
                    "matter_b": firm_b["matter_id"],
                    "now": now,
                },
            )

        with pytest.raises(RuntimeError) as audit_err:
            command.upgrade(config, WAVE3C_REVISION)
        msg = str(audit_err.value)
        assert "matter_conflict_checks.matter_id -> matters" in msg
        assert "predictive_outcome_classifications.matter_id -> matters" in msg
        assert bad_conflict_id in msg
        assert bad_cls_id in msg

        # Verify zero schema or data mutation happened on refusal.
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == PREVIOUS_REVISION
            assert (
                conn.scalar(
                    text("SELECT count(*) FROM matter_conflict_checks WHERE id = :id"),
                    {"id": bad_conflict_id},
                )
                == 1
            )
            conflict_indexes = {
                idx["name"] for idx in inspect(conn).get_indexes("matter_conflict_checks")
            }
            assert "ix_matter_conflict_checks_matter_id" in conflict_indexes

        # 3. Clean up bad rows and upgrade cleanly; verify triggers, partial indexes, and downgrade.
        with engine.begin() as conn:
            conn.execute(
                text("DELETE FROM matter_conflict_checks WHERE id = :id"),
                {"id": bad_conflict_id},
            )
            conn.execute(
                text("DELETE FROM predictive_outcome_classifications WHERE id = :id"),
                {"id": bad_cls_id},
            )

        command.upgrade(config, WAVE3C_REVISION)
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == WAVE3C_REVISION
            after_triggers = conn.execute(
                text(
                    "SELECT tbl_name, name, sql FROM sqlite_master "
                    "WHERE type = 'trigger' ORDER BY tbl_name, name"
                )
            ).all()
            assert after_triggers == before_triggers

            # Partial unique indexes must survive SQLite batch rebuild intact.
            rend_ddl = conn.scalar(
                text(
                    "SELECT sql FROM sqlite_master "
                    "WHERE type = 'index' AND name = 'uq_matter_attachment_rendition_active'"
                )
            )
            assert rend_ddl is not None and "WHERE" in rend_ddl.upper()
            ops_ddl = conn.scalar(
                text(
                    "SELECT sql FROM sqlite_master "
                    "WHERE type = 'index' AND name = 'uq_tracking_operation_one_running'"
                )
            )
            assert ops_ddl is not None and "WHERE" in ops_ddl.upper()

            # No leftover _alembic_tmp references.
            bad_tmp = conn.execute(
                text(
                    "SELECT name FROM sqlite_master "
                    "WHERE sql IS NOT NULL AND sql LIKE '%_alembic_tmp%'"
                )
            ).all()
            assert bad_tmp == []

        # Downgrade refuses cleanly before DDL.
        with pytest.raises(RuntimeError, match="restore-forward"):
            command.downgrade(config, PREVIOUS_REVISION)
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == WAVE3C_REVISION

        # Upgrade to head so live ORM models match the database before runtime checks.
        command.upgrade(config, "head")

        # Live runtime FK enforcement + whole-firm cascade on the upgraded SQLite DB.
        _enforce_sqlite_fks(engine)
        _assert_cross_tenant_and_cascade_behavior(engine)


def test_wave3c_sqlite_compare_metadata_zero_drift_and_index_hygiene(client: TestClient) -> None:
    migration = _load_wave3c_migration()
    wave2 = _load_wave2_migration()
    shadowed = {(t, (c,)) for t, c, _rt in wave2.SHADOWED_SINGLE_COL_FKS}
    expected_new_indexes = {(t, ix) for t, ix, _c, _ddl in migration.COMPOSITE_INDEXES_TO_CREATE}
    expected_dropped_indexes = set(migration.SHADOWED_SINGLE_COL_INDEXES_TO_DROP)

    with get_engine().connect() as connection:
        inspector = sa.inspect(connection)
        assert database_foreign_key_gaps(inspector) == ()

        report = check_database_indexes.build_index_health_report(
            connection,
            strict_duplicates=True,
        )
        assert report["status"] == "ok", report
        assert report["schema_revisions"] == [report["required_schema_revision"]]
        assert report["foreign_key_gaps"] == []
        assert report["missing_declared_indexes"] == []
        assert report["mismatched_declared_indexes"] == []
        assert report["duplicate_indexes"] == []
        retained_redundant = {
            (row["table_name"], row["index_name"])
            for row in report["left_prefix_redundant_indexes"]
        }
        assert retained_redundant <= _INTENTIONALLY_RETAINED_PREFIX_INDEXES_SQLITE

        all_indexes: set[tuple[str, str]] = set()
        for table_name in inspector.get_table_names():
            for idx in inspector.get_indexes(table_name):
                if idx.get("name"):
                    all_indexes.add((table_name, str(idx["name"])))
        assert expected_new_indexes <= all_indexes, sorted(expected_new_indexes - all_indexes)
        assert expected_dropped_indexes.isdisjoint(all_indexes), sorted(
            expected_dropped_indexes & all_indexes
        )

        # Verify all 54 composite FKs in live SQLite schema.
        for (
            table_name,
            col_name,
            parent_table,
            fk_name,
            ondelete,
            keep_single_col_fk,
        ) in migration.WAVE3C_COMPOSITE_FKS:
            fks = inspector.get_foreign_keys(table_name)
            comp = [
                fk
                for fk in fks
                if fk.get("name") == fk_name
                and fk["constrained_columns"] == [col_name, "company_id"]
                and fk["referred_table"] == parent_table
                and fk["referred_columns"] == ["id", "company_id"]
                and ((fk.get("options") or {}).get("ondelete") or "NO ACTION").upper() == ondelete
            ]
            assert len(comp) == 1, (table_name, fk_name, fks)
            single = [
                fk
                for fk in fks
                if fk["constrained_columns"] == [col_name]
                and fk["referred_table"] == parent_table
            ]
            if keep_single_col_fk:
                assert len(single) == 1, (table_name, col_name, fks)
            else:
                assert single == [], (table_name, col_name, single)

        mc = MigrationContext.configure(connection)
        diffs = compare_metadata(mc, Base.metadata)
        unexpected = _filter_compare_metadata_diffs(
            diffs,
            dialect_name="sqlite",
            shadowed_fks=shadowed,
        )
        assert unexpected == [], unexpected


@pytest.mark.postgres
def test_wave3c_postgres_fks_indexes_cross_tenant_rejection_and_whole_firm_cascade(
    isolated_postgres_client,
) -> None:
    migration = _load_wave3c_migration()
    wave2 = _load_wave2_migration()
    shadowed = {(t, (c,)) for t, c, _rt in wave2.SHADOWED_SINGLE_COL_FKS}
    expected_new_indexes = {(t, ix) for t, ix, _c, _ddl in migration.COMPOSITE_INDEXES_TO_CREATE}
    expected_dropped_indexes = set(migration.SHADOWED_SINGLE_COL_INDEXES_TO_DROP)

    engine = get_engine()
    with engine.connect() as connection:
        inspector = sa.inspect(connection)
        assert database_foreign_key_gaps(inspector) == ()

        report = check_database_indexes.build_index_health_report(
            connection,
            strict_duplicates=True,
        )
        assert report["status"] == "ok", report
        assert report["schema_revisions"] == [report["required_schema_revision"]]
        assert report["foreign_key_gaps"] == []
        assert report["missing_declared_indexes"] == []
        assert report["mismatched_declared_indexes"] == []
        assert report["invalid_indexes"] == []
        assert report["special_index_issues"] == []
        assert report["duplicate_indexes"] == []
        retained_redundant = {
            (row["table_name"], row["index_name"])
            for row in report["left_prefix_redundant_indexes"]
        }
        assert retained_redundant <= _INTENTIONALLY_RETAINED_PREFIX_INDEXES_PG

        all_indexes: set[tuple[str, str]] = set()
        for table_name in inspector.get_table_names():
            for idx in inspector.get_indexes(table_name):
                if idx.get("name"):
                    all_indexes.add((table_name, str(idx["name"])))
        assert expected_new_indexes <= all_indexes
        assert expected_dropped_indexes.isdisjoint(all_indexes)

        for (
            table_name,
            col_name,
            parent_table,
            fk_name,
            ondelete,
            keep_single_col_fk,
        ) in migration.WAVE3C_COMPOSITE_FKS:
            fks = inspector.get_foreign_keys(table_name)
            comp = [
                fk
                for fk in fks
                if fk.get("name") == fk_name
                and fk["constrained_columns"] == [col_name, "company_id"]
                and fk["referred_table"] == parent_table
                and fk["referred_columns"] == ["id", "company_id"]
                and ((fk.get("options") or {}).get("ondelete") or "NO ACTION").upper() == ondelete
            ]
            assert len(comp) == 1, (table_name, fk_name, fks)
            single = [
                fk
                for fk in fks
                if fk["constrained_columns"] == [col_name]
                and fk["referred_table"] == parent_table
            ]
            if keep_single_col_fk:
                assert len(single) == 1, (table_name, col_name, fks)
            else:
                assert single == [], (table_name, col_name, single)

        mc = MigrationContext.configure(connection)
        diffs = compare_metadata(mc, Base.metadata)
        unexpected = _filter_compare_metadata_diffs(
            diffs,
            dialect_name="postgresql",
            shadowed_fks=shadowed,
        )
        assert unexpected == [], unexpected

    _assert_cross_tenant_and_cascade_behavior(engine)
