"""Wave 2 Track 2.1 verification: index hygiene, expression alignment, and metadata drift gate."""

from __future__ import annotations

import importlib.util
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import pytest
import sqlalchemy as sa
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from fastapi.testclient import TestClient
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from caseops_api.core.settings import get_settings
from caseops_api.db.base import Base
from caseops_api.db.index_coverage import database_foreign_key_gaps, ensure_foreign_key_indexes
from caseops_api.db.migrations import run_migrations
from caseops_api.db.models import (
    AuditEvent,
    Client,
    Company,
    CompanyMembership,
    InAppNotification,
    IpAsset,
    IpClientInstruction,
    IpDeadline,
    IpDocketEvent,
    IpDocketRecord,
    IpPortfolioRenewalOccurrence,
    IpPortfolioRenewalSeries,
    IpRenewalTerm,
    IpRuleSet,
    IpRuleVersion,
    IpTrademarkParticularVersion,
    LegalWorkingCalendar,
    LegalWorkingCalendarVersion,
    Matter,
    NotificationDeliveryIntent,
    User,
)
from caseops_api.db.session import clear_engine_cache, get_engine, get_session_factory
from caseops_api.schemas.matters import MatterListFilters
from caseops_api.scripts import check_database_indexes
from caseops_api.services.in_app_notifications import _eligible_receipt_links
from caseops_api.services.ip_portfolio_dates import iso_text_as_date
from caseops_api.services.ip_renewal_tracker_source import source_stop_reason_expression
from caseops_api.services.matter_audit import _audit_filters
from caseops_api.services.matters import _apply_list_filters
from caseops_api.services.session_context import SessionContext

_MIGRATION_PATH = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20261211_0001_wave2_index_hygiene_trgm_and_fk_cleanup.py"
)

_PROTECTED_HEAD_INDEXES: set[tuple[str, str]] = {
    ("audit_events", "ix_audit_events_company_id"),
    ("ethical_walls", "ix_ethical_walls_excluded_team_id"),
    ("matter_access_grants", "ix_matter_access_grants_team_id"),
}

_INTENTIONALLY_RETAINED_PREFIX_INDEXES_PG: set[tuple[str, str]] = _PROTECTED_HEAD_INDEXES | {
    # Required on SQLite where fk_ip_control_review_predecessor_company is absent:
    ("ip_docket_control_reviews", "ix_ip_control_review_predecessor"),
    # Declared in db/document_rendition_models.py outside Wave 2.1 ownership:
    ("matter_attachment_renditions", "ix_matter_attachment_renditions_attachment_id"),
}

_INTENTIONALLY_RETAINED_PREFIX_INDEXES_SQLITE: set[tuple[str, str]] = _PROTECTED_HEAD_INDEXES | {
    ("matter_attachment_renditions", "ix_matter_attachment_renditions_attachment_id"),
}

_NEW_WAVE2_TRGM_INDEXES: set[tuple[str, str]] = {
    ("matters", "ix_matters_title_trgm"),
    ("matters", "ix_matters_matter_code_trgm"),
    ("ip_docket_records", "ix_ip_docket_records_title_trgm"),
    ("ip_docket_records", "ix_ip_docket_records_identifier_trgm"),
    ("ip_assets", "ix_ip_assets_title_trgm"),
    ("audit_events", "ix_audit_events_search_trgm"),
}

_DEFERRED_FK_PAIRS: set[tuple[str, str, str]] = {
    ("bulk_import_jobs", "created_by_membership_id", "fk_bulk_import_job_creator_company"),
    (
        "ip_deadline_coverages",
        "emergency_escalation_membership_id",
        "fk_ip_coverage_emergency_escalation_company",
    ),
    (
        "ip_deadline_coverages",
        "pending_replacement_membership_id",
        "fk_ip_coverage_pending_replacement_company",
    ),
    (
        "ip_docket_control_reviews",
        "created_by_membership_id",
        "fk_ip_control_review_creator_company",
    ),
    (
        "ip_docket_control_reviews",
        "signed_off_by_membership_id",
        "fk_ip_control_review_signer_company",
    ),
    ("ip_docket_queues", "created_by_membership_id", "fk_ip_docket_queue_creator_company"),
    ("ip_import_rows", "created_docket_id", "fk_ip_import_row_created_docket_company"),
}

# Documented reflection/dialect exclusions for alembic.autogenerate.compare_metadata.
# Any new table, column, index, or constraint outside these explicit legacy/dialect items
# fails the drift gate immediately.
_PGVECTOR_COLUMNS: set[tuple[str, str]] = {
    ("authority_document_chunks", "embedding_vector"),
    ("matter_attachment_chunks", "embedding_vector"),
    ("statute_section_chunks", "embedding_vector"),
    ("private_index_projections", "embedding_vector"),
}

_PG_EXPRESSION_INDEXES: set[tuple[str, str]] = {
    ("ip_patent_application_versions", "ix_patent_application_versions_identity_key"),
    ("ip_patent_family_versions", "ix_patent_family_versions_identity_key"),
}

_SQLITE_ONLY_INDEX_REFLECTION_EXCLUSIONS: set[tuple[str, str]] = {
    # PG-only descending index declared with caseops_postgresql_only=True:
    ("authority_documents", "ix_authority_documents_decision_updated"),
    # PG-only composite FK support index (SQLite lacks the self-FK):
    (
        "ip_docket_control_reviews",
        "ix_fk_ip_docket_control_reviews_predecessor_rev_0ecfa732",
    ),
    # SQLite reflects unique indexes created via create_index separately from UniqueConstraint:
    ("ip_docket_control_reviews", "uq_ip_control_review_id_company"),
    ("ip_docket_control_reviews", "uq_ip_control_review_id_company_manifest"),
}

_LEGACY_UNIQUE_INDEX_AS_CONSTRAINT: set[tuple[str, str]] = {
    ("payment_webhook_events", "uq_payment_webhook_event_idempotency"),
}

_LEGACY_UNIQUE_CONSTRAINTS: set[tuple[str, tuple[str, ...]]] = {
    ("payment_webhook_events", ("provider", "provider_event_id")),
    ("tenant_ai_policies", ("company_id",)),
}

_SQLITE_LEGACY_UNIQUE_CONSTRAINTS: set[tuple[str, tuple[str, ...]]] = {
    ("ip_docket_control_reviews", ("id", "company_id")),
    ("ip_docket_control_reviews", ("id", "company_id", "manifest_sha256")),
}

# Historical pre-Wave-2 single-column FK differences between ORM metadata and early migrations.
_LEGACY_ADD_FKS_PG: set[tuple[str, tuple[str, ...]]] = {
    ("matter_deadlines", ("company_id",)),
    ("matter_hearings", ("company_id",)),
    ("matter_invoices", ("billing_profile_id",)),
    ("matter_tasks", ("company_id",)),
    ("matter_time_entries", ("billing_rate_id",)),
    ("matters", ("billing_profile_id",)),
    ("notification_delivery_intents", ("recipient_membership_id",)),
}

_LEGACY_REMOVE_FKS_PG: set[tuple[str, tuple[str, ...]]] = {
    ("notification_delivery_intents", ("recipient_membership_id",)),
}

_LEGACY_ADD_FKS_SQLITE: set[tuple[str, tuple[str, ...]]] = _LEGACY_ADD_FKS_PG | {
    ("calendar_event_syncs", ("reconciliation_candidate_id",)),
    ("ip_docket_control_reviews", ("predecessor_review_id", "company_id")),
    ("judges", ("merged_into_judge_id",)),
    ("matters", ("court_id",)),
    ("matters", ("forum_catalog_entry_id",)),
    # SQLite does not reflect DEFERRABLE INITIALLY DEFERRED on composite FKs:
    ("bulk_import_jobs", ("created_by_membership_id", "company_id")),
    ("ip_deadline_coverages", ("emergency_escalation_membership_id", "company_id")),
    ("ip_deadline_coverages", ("pending_replacement_membership_id", "company_id")),
    ("ip_docket_control_reviews", ("created_by_membership_id", "company_id")),
    ("ip_docket_control_reviews", ("signed_off_by_membership_id", "company_id")),
    ("ip_docket_queues", ("created_by_membership_id", "company_id")),
    ("ip_import_rows", ("created_docket_id", "company_id")),
}


def _load_wave2_migration():
    spec = importlib.util.spec_from_file_location("wave2_migration_20261211", _MIGRATION_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _fk_core_sig(
    fk: sa.ForeignKeyConstraint,
) -> tuple[str, tuple[str, ...], str, tuple[str, ...], str]:
    return (
        fk.table.name,
        tuple(el.parent.name for el in fk.elements),
        fk.referred_table.name,
        tuple(el.column.name for el in fk.elements),
        (fk.ondelete or "NO ACTION").upper(),
    )


def _filter_compare_metadata_diffs(
    diffs: list,
    *,
    dialect_name: str,
    shadowed_fks: set[tuple[str, tuple[str, ...]]],
) -> list:
    special_indexes = {
        (table_name, index_name)
        for table_name, index_name, _method in (
            check_database_indexes.REQUIRED_POSTGRES_SPECIAL_INDEXES
        )
    }
    # SQLite does not reflect DEFERRABLE INITIALLY DEFERRED on foreign keys, so
    # alembic compare_metadata emits a matched (add_fk, remove_fk) pair for every
    # deferred composite FK. Match only complete pairs with identical table,
    # columns, referent, and ondelete so a genuinely missing or stray FK still
    # fails the drift gate immediately.
    matched_sqlite_deferred_sigs: set[
        tuple[str, tuple[str, ...], str, tuple[str, ...], str]
    ] = set()
    if dialect_name == "sqlite":
        deferred_adds = {
            _fk_core_sig(diff[1])
            for diff in diffs
            if diff[0] == "add_fk"
            and diff[1].deferrable is True
            and (diff[1].initially or "").upper() == "DEFERRED"
        }
        non_deferred_removes = {
            _fk_core_sig(diff[1])
            for diff in diffs
            if diff[0] == "remove_fk" and not diff[1].deferrable
        }
        matched_sqlite_deferred_sigs = deferred_adds & non_deferred_removes

    unexpected: list = []
    for diff in diffs:
        op_kind = diff[0]
        if op_kind == "remove_column":
            _kind, _schema, table_name, column = diff
            if (table_name, column.name) in _PGVECTOR_COLUMNS:
                continue
        elif op_kind in {"add_index", "remove_index"}:
            idx = diff[1]
            key = (idx.table.name, idx.name)
            if key in special_indexes or key in _PG_EXPRESSION_INDEXES:
                continue
            if key in _LEGACY_UNIQUE_INDEX_AS_CONSTRAINT:
                continue
            if dialect_name == "sqlite" and key in _SQLITE_ONLY_INDEX_REFLECTION_EXCLUSIONS:
                continue
        elif op_kind in {"add_constraint", "remove_constraint"}:
            constraint = diff[1]
            if isinstance(constraint, sa.UniqueConstraint):
                key = (constraint.table.name, tuple(col.name for col in constraint.columns))
                if key in _LEGACY_UNIQUE_CONSTRAINTS:
                    continue
                if dialect_name == "sqlite" and key in _SQLITE_LEGACY_UNIQUE_CONSTRAINTS:
                    continue
        elif op_kind == "add_fk":
            fk = diff[1]
            key = (fk.table.name, tuple(el.parent.name for el in fk.elements))
            allowed = _LEGACY_ADD_FKS_SQLITE if dialect_name == "sqlite" else _LEGACY_ADD_FKS_PG
            if key in allowed:
                continue
            if (
                dialect_name == "sqlite"
                and fk.deferrable is True
                and (fk.initially or "").upper() == "DEFERRED"
                and _fk_core_sig(fk) in matched_sqlite_deferred_sigs
            ):
                continue
        elif op_kind == "remove_fk":
            fk = diff[1]
            key = (fk.table.name, tuple(el.parent.name for el in fk.elements))
            if key in _LEGACY_REMOVE_FKS_PG:
                continue
            if dialect_name == "sqlite":
                # SQLite does not reflect DEFERRABLE INITIALLY DEFERRED and skips 16-table
                # shadowed single-col FK rewrites to avoid trigger churn.
                if key in shadowed_fks or key in _LEGACY_ADD_FKS_SQLITE:
                    continue
                if not fk.deferrable and _fk_core_sig(fk) in matched_sqlite_deferred_sigs:
                    continue
        unexpected.append(diff)
    return unexpected


def _collect_explain_indexes(plan_root: dict) -> set[str]:
    found: set[str] = set()
    stack = [plan_root]
    while stack:
        node = stack.pop()
        if "Index Name" in node:
            found.add(str(node["Index Name"]))
        stack.extend(node.get("Plans", []))
    return found


def _seed_tenant_actor(session: Session) -> tuple[Company, User, CompanyMembership, SessionContext]:
    suffix = uuid4().hex[:8]
    company = Company(
        id=str(uuid4()),
        name=f"Wave2 Firm {suffix}",
        slug=f"wave2-firm-{suffix}",
        company_type="law_firm",
        tenant_key=f"wave2-tenant-{suffix}",
    )
    user = User(
        id=str(uuid4()),
        email=f"wave2-{suffix}@example.test",
        full_name="Wave2 Counsel",
        password_hash="not-used-in-unit-test",
    )
    membership = CompanyMembership(
        id=str(uuid4()),
        company_id=company.id,
        user_id=user.id,
        role="admin",
    )
    session.add_all([company, user, membership])
    session.flush()
    context = SessionContext(user=user, company=company, membership=membership)
    return company, user, membership, context


def _seed_deadline_support(
    session: Session,
    *,
    company_id: str,
    docket_id: str,
    membership_id: str,
) -> tuple[IpDocketEvent, IpRuleVersion, LegalWorkingCalendarVersion]:
    now = datetime.now(UTC)
    event = IpDocketEvent(
        id=str(uuid4()),
        company_id=company_id,
        docket_id=docket_id,
        sequence=1,
        event_kind="registration",
        source="registry",
        source_reference=f"registry://registration/{uuid4().hex[:8]}",
        effective_at=now - timedelta(days=30),
        responsible_membership_id=membership_id,
        entered_by_membership_id=membership_id,
        evidence_refs_json=["registry://registration/1"],
        document_refs_json=[],
        resulting_deadline_refs_json=[],
        candidate_status="confirmed",
        payload_json={"registration_number": "123456"},
    )
    calendar = LegalWorkingCalendar(
        id=str(uuid4()),
        company_id=company_id,
        key=f"in-trademark-{uuid4().hex[:8]}",
        name="India trademark renewal calendar",
        jurisdiction="IN",
        office="Trade Marks Registry",
        created_by_membership_id=membership_id,
    )
    rule_set = IpRuleSet(
        id=str(uuid4()),
        key=f"renewal-{uuid4().hex[:8]}",
        rule_kind="deadline",
        jurisdiction="IN",
        office="Trade Marks Registry",
        right_kind="trademark",
        stage="registered",
    )
    session.add_all([event, calendar, rule_set])
    session.flush()
    calendar_version = LegalWorkingCalendarVersion(
        id=str(uuid4()),
        company_id=company_id,
        calendar_id=calendar.id,
        version=1,
        status="active",
        timezone="Asia/Kolkata",
        weekend_days_json=[5, 6],
        holidays_json=[],
        exceptional_working_days_json=[],
        source_priority_json=["registry"],
        source_reference="registry://calendar/v1",
        source_hash="a" * 64,
        effective_from=date(2026, 1, 1),
        approved_by_membership_id=membership_id,
        approver_label_snapshot="Wave2 Counsel",
        approved_at=now,
        proposer_label_snapshot="System fixture",
    )
    rule_version = IpRuleVersion(
        id=str(uuid4()),
        rule_set_id=rule_set.id,
        version=1,
        status="active",
        source_record_id=f"renewal-rule-{uuid4().hex[:8]}",
        source_hash="b" * 64,
        source_reference="registry://rules/renewal/v1",
        effective_from=date(2026, 1, 1),
        engine_compatibility="test-v1",
        fixture_set_json=[],
        definition_json={"duration": 10, "unit": "years"},
        proposer_label_snapshot="System fixture",
        legal_approved_by_membership_id=membership_id,
        legal_approver_label_snapshot="Wave2 Counsel",
        fixtures_passed_at=now,
        activated_at=now,
    )
    session.add_all([calendar_version, rule_version])
    session.flush()
    return event, rule_version, calendar_version


def _make_renewal_deadline(
    *,
    company_id: str,
    docket_id: str,
    event_id: str,
    rule_version_id: str,
    calendar_version_id: str,
    membership_id: str,
    title: str,
    result_on: date,
    state: str,
) -> IpDeadline:
    return IpDeadline(
        id=str(uuid4()),
        company_id=company_id,
        docket_id=docket_id,
        trigger_event_id=event_id,
        rule_version_id=rule_version_id,
        calendar_version_id=calendar_version_id,
        deadline_kind="renewal",
        title=title,
        trigger_kind="registration",
        base_date=date(2026, 8, 1),
        duration_value=10,
        duration_unit="years",
        calendar_method="calendar_years",
        timezone="Asia/Kolkata",
        date_precision="date",
        certainty="verified",
        result_on=result_on,
        calculation_inputs_json={"registration_date": "2026-08-01"},
        calculation_trace_json=[{"operation": "add_years", "value": 10}],
        explanation="Wave 2 date-alignment fixture",
        rule_citation="Trade Marks Act",
        engine_version="test-v1",
        source_version="registry-fixture-v1",
        state=state,
        version=1,
        created_by_membership_id=membership_id,
        creator_label_snapshot="Wave2 Counsel",
    )


def test_wave2_migration_downgrade_refuses_before_ddl() -> None:
    migration = _load_wave2_migration()
    with pytest.raises(RuntimeError, match="restore-forward"):
        migration.downgrade()


def test_run_migrations_fails_closed_on_non_empty_unversioned_db(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db_path = tmp_path / "unversioned.db"
    db_url = f"sqlite+pysqlite:///{db_path.as_posix()}"
    engine = sa.create_engine(db_url)
    try:
        with engine.begin() as conn:
            conn.execute(sa.text("CREATE TABLE stray_legacy_table (id INTEGER PRIMARY KEY)"))
    finally:
        engine.dispose()

    monkeypatch.setenv("CASEOPS_DATABASE_URL", db_url)
    get_settings.cache_clear()
    clear_engine_cache()
    try:
        with pytest.raises(RuntimeError, match="Refusing to silently stamp or create_all"):
            run_migrations()
        verify_engine = sa.create_engine(db_url)
        try:
            tables = set(sa.inspect(verify_engine).get_table_names())
            assert tables == {"stray_legacy_table"}
        finally:
            verify_engine.dispose()
    finally:
        clear_engine_cache()
        get_settings.cache_clear()


def test_run_migrations_fails_closed_on_empty_alembic_version_table(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db_path = tmp_path / "empty_version.db"
    db_url = f"sqlite+pysqlite:///{db_path.as_posix()}"
    engine = sa.create_engine(db_url)
    try:
        with engine.begin() as conn:
            conn.execute(
                sa.text("CREATE TABLE alembic_version (version_num VARCHAR(32) NOT NULL)")
            )
            conn.execute(sa.text("CREATE TABLE companies (id VARCHAR(36) PRIMARY KEY)"))
    finally:
        engine.dispose()

    monkeypatch.setenv("CASEOPS_DATABASE_URL", db_url)
    get_settings.cache_clear()
    clear_engine_cache()
    try:
        with pytest.raises(RuntimeError, match="Refusing to silently stamp or create_all"):
            run_migrations()
        verify_engine = sa.create_engine(db_url)
        try:
            with verify_engine.connect() as conn:
                rows = conn.execute(sa.text("SELECT version_num FROM alembic_version")).fetchall()
            assert rows == []
        finally:
            verify_engine.dispose()
    finally:
        clear_engine_cache()
        get_settings.cache_clear()


def test_iso_text_as_date_compiles_dialect_safely() -> None:
    expr = IpPortfolioRenewalSeries.due_on == iso_text_as_date(sa.literal("2026-08-15"))

    pg_sql = str(expr.compile(dialect=postgresql.dialect()))
    sqlite_sql = str(expr.compile(dialect=sqlite.dialect()))

    assert "CAST(" in pg_sql and "AS DATE)" in pg_sql
    assert "CAST(ip_portfolio_renewal_series.due_on" not in pg_sql
    assert "CAST(" not in sqlite_sql
    assert "AS DATE" not in sqlite_sql


def test_sqlite_metadata_drift_gate_and_index_hygiene(client: TestClient) -> None:
    migration = _load_wave2_migration()
    pruned = set(migration.REDUNDANT_INDEXES_TO_DROP)
    shadowed = {(t, (c,)) for t, c, _rt in migration.SHADOWED_SINGLE_COL_FKS}
    assert len(pruned) == 301
    assert len(migration.SHADOWED_SINGLE_COL_FKS) == 17
    for table_name, _col_name, _ref_table in migration.SHADOWED_SINGLE_COL_FKS:
        assert Base.metadata.tables[table_name].c["company_id"].nullable is False, table_name
    assert ensure_foreign_key_indexes(Base.metadata) == ()

    with get_engine().connect() as connection:
        inspector = sa.inspect(connection)
        assert database_foreign_key_gaps(inspector) == ()

        report = check_database_indexes.build_index_health_report(
            connection,
            strict_duplicates=True,
        )
        assert report["status"] == "ok", report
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
        assert pruned.isdisjoint(all_indexes), sorted(pruned & all_indexes)
        assert _PROTECTED_HEAD_INDEXES <= all_indexes

        renewal_fk = next(
            fk
            for fk in inspector.get_foreign_keys("ip_client_instructions")
            if fk.get("name") == "fk_ip_client_instruction_renewal_company"
        )
        assert (renewal_fk.get("options") or {}).get("ondelete") == "RESTRICT"

        mc = MigrationContext.configure(connection)
        diffs = compare_metadata(mc, Base.metadata)
        unexpected = _filter_compare_metadata_diffs(
            diffs,
            dialect_name="sqlite",
            shadowed_fks=shadowed,
        )
        assert unexpected == [], unexpected


def _assert_iso_text_as_date_queries(session: Session) -> None:
    company, _user, membership, context = _seed_tenant_actor(session)
    due_date = date(2028, 6, 15)
    other_date = date(2028, 7, 15)
    now = datetime.now(UTC)

    docket = IpDocketRecord(
        id=str(uuid4()),
        company_id=company.id,
        record_type="trademark",
        title="IsoDate Align Mark",
        primary_identifier=f"TM-{uuid4().hex[:8]}",
        status="active",
        is_active=True,
        restricted=False,
        current_version=1,
        created_by_membership_id=membership.id,
    )
    session.add(docket)
    session.flush()

    version = IpTrademarkParticularVersion(
        id=str(uuid4()),
        company_id=company.id,
        docket_id=docket.id,
        version=1,
        form_key="renewal_fixture",
        form_version="1",
        mark_kind="word",
        representation_json={
            "portfolio_dates": {
                "renewal_due_date": {
                    "origin": "manual",
                    "value": due_date.isoformat(),
                }
            }
        },
        classes_json=[9],
        parties_json=[],
        filing_manifest_json=[],
        readiness_status="draft",
        readiness_errors_json=[],
        created_by_membership_id=membership.id,
    )
    session.add(version)
    session.flush()
    series = IpPortfolioRenewalSeries(
        id=str(uuid4()),
        company_id=company.id,
        docket_id=docket.id,
        recipient_membership_id=membership.id,
        source_version=1,
        generation=1,
        due_on=due_date,
        start_on=due_date - timedelta(days=30),
        timezone="Asia/Kolkata",
        cadence_days=7,
        delivery_time="09:00",
    )
    session.add(series)
    session.flush()

    delivery_key = f"renewal-key-{uuid4().hex}"
    occurrence_id = str(uuid4())
    notification = InAppNotification(
        id=str(uuid4()),
        company_id=company.id,
        recipient_membership_id=membership.id,
        event_type="renewal_source_date_occurrence",
        source_type="ip_portfolio_renewal_occurrence",
        source_id=occurrence_id,
        title="Renewal due",
        body="Upcoming renewal",
        status="unread",
    )
    session.add(notification)
    session.flush()

    intent = NotificationDeliveryIntent(
        id=str(uuid4()),
        company_id=company.id,
        ip_docket_id=docket.id,
        recipient_membership_id=membership.id,
        channel="in_app",
        event_type="renewal_source_date_occurrence",
        source_type="ip_portfolio_renewal_occurrence",
        source_id=occurrence_id,
        schedule_source_type="ip_portfolio_renewal_series",
        schedule_source_id=series.id,
        idempotency_key=delivery_key,
        in_app_notification_id=notification.id,
        status="delivered",
        delivered_at=now,
    )
    session.add(intent)
    session.flush()

    occurrence = IpPortfolioRenewalOccurrence(
        id=occurrence_id,
        company_id=company.id,
        series_id=series.id,
        docket_id=docket.id,
        recipient_membership_id=membership.id,
        source_version=1,
        generation=1,
        due_on=due_date,
        local_on=due_date - timedelta(days=30),
        scheduled_for=now - timedelta(hours=1),
        delivery_key=delivery_key,
    )
    session.add(occurrence)
    session.flush()

    # 1. Matching due date: receipt is eligible!
    eligible = _eligible_receipt_links(session, context=context, docket_id=docket.id)
    matched_ids = list(session.scalars(sa.select(eligible.c.id)))
    assert matched_ids == [notification.id]

    event, rule_version, calendar_version = _seed_deadline_support(
        session,
        company_id=company.id,
        docket_id=docket.id,
        membership_id=membership.id,
    )

    # 2. Add a completed renewal deadline/term on a DIFFERENT date -> still no stop reason.
    other_deadline = _make_renewal_deadline(
        company_id=company.id,
        docket_id=docket.id,
        event_id=event.id,
        rule_version_id=rule_version.id,
        calendar_version_id=calendar_version.id,
        membership_id=membership.id,
        title="Other renewal",
        result_on=other_date,
        state="completed",
    )
    session.add(other_deadline)
    session.flush()
    other_term = IpRenewalTerm(
        id=str(uuid4()),
        company_id=company.id,
        docket_id=docket.id,
        term_sequence=1,
        registration_event_id=event.id,
        renewal_deadline_id=other_deadline.id,
        state="cancelled",
        created_by_membership_id=membership.id,
        updated_by_membership_id=membership.id,
    )
    session.add(other_term)
    session.flush()

    stop_stmt = (
        sa.select(source_stop_reason_expression(sa.literal(due_date.isoformat())))
        .select_from(IpDocketRecord)
        .join(
            IpTrademarkParticularVersion,
            sa.and_(
                IpTrademarkParticularVersion.company_id == IpDocketRecord.company_id,
                IpTrademarkParticularVersion.docket_id == IpDocketRecord.id,
                IpTrademarkParticularVersion.version == IpDocketRecord.current_version,
            ),
        )
        .where(IpDocketRecord.id == docket.id)
    )
    assert session.scalar(stop_stmt) is None

    # 3. Add a completed renewal deadline/term on the EXACT due date -> stop reason triggers!
    matching_deadline = _make_renewal_deadline(
        company_id=company.id,
        docket_id=docket.id,
        event_id=event.id,
        rule_version_id=rule_version.id,
        calendar_version_id=calendar_version.id,
        membership_id=membership.id,
        title="Matching renewal",
        result_on=due_date,
        state="completed",
    )
    session.add(matching_deadline)
    session.flush()
    matching_term = IpRenewalTerm(
        id=str(uuid4()),
        company_id=company.id,
        docket_id=docket.id,
        term_sequence=2,
        registration_event_id=event.id,
        renewal_deadline_id=matching_deadline.id,
        state="cancelled",
        created_by_membership_id=membership.id,
        updated_by_membership_id=membership.id,
    )
    session.add(matching_term)
    session.flush()

    assert session.scalar(stop_stmt) == "source_renewal_completed_or_cancelled"
    # And the receipt link query now respects the stop condition and returns empty!
    eligible_after_stop = _eligible_receipt_links(session, context=context, docket_id=docket.id)
    assert list(session.scalars(sa.select(eligible_after_stop.c.id))) == []


def test_iso_text_as_date_queries_on_sqlite(client: TestClient) -> None:
    with get_session_factory()() as session:
        _assert_iso_text_as_date_queries(session)
        session.rollback()


@pytest.mark.postgres
def test_postgres_metadata_drift_gate_fks_and_index_hygiene(isolated_postgres_client) -> None:
    migration = _load_wave2_migration()
    pruned = set(migration.REDUNDANT_INDEXES_TO_DROP)
    shadowed = {(t, (c,)) for t, c, _rt in migration.SHADOWED_SINGLE_COL_FKS}
    assert ensure_foreign_key_indexes(Base.metadata) == ()

    engine = get_engine()
    with engine.connect() as connection:
        inspector = sa.inspect(connection)
        assert database_foreign_key_gaps(inspector) == ()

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
        retained_redundant = {
            (row["table_name"], row["index_name"])
            for row in report["left_prefix_redundant_indexes"]
        }
        assert retained_redundant <= _INTENTIONALLY_RETAINED_PREFIX_INDEXES_PG

        # Confirm all 6 new trigram indexes exist, are valid, and are GIN.
        all_indexes: set[tuple[str, str]] = set()
        for table_name in inspector.get_table_names():
            for idx in inspector.get_indexes(table_name):
                if idx.get("name"):
                    all_indexes.add((table_name, str(idx["name"])))
        assert pruned.isdisjoint(all_indexes), sorted(pruned & all_indexes)
        assert _PROTECTED_HEAD_INDEXES <= all_indexes
        assert _NEW_WAVE2_TRGM_INDEXES <= all_indexes

        # Confirm all 17 non-deferred shadowed single-col FKs on NOT NULL company_id
        # tables are gone on PG, while nullable-company_id shared-work tables retain
        # their single-column FKs (MATCH SIMPLE safety).
        for table_name, col_name, ref_table in migration.SHADOWED_SINGLE_COL_FKS:
            single_matches = [
                fk
                for fk in inspector.get_foreign_keys(table_name)
                if fk["constrained_columns"] == [col_name]
                and fk["referred_table"] == ref_table
            ]
            assert single_matches == [], (table_name, col_name, single_matches)

        for table_name, col_name, ref_table in (
            ("ethical_walls", "matter_id", "matters"),
            ("matter_access_grants", "matter_id", "matters"),
            ("matter_deadlines", "matter_id", "matters"),
            ("matter_hearings", "matter_id", "matters"),
            ("matter_tasks", "matter_id", "matters"),
        ):
            retained = [
                fk
                for fk in inspector.get_foreign_keys(table_name)
                if fk["constrained_columns"] == [col_name]
                and fk["referred_table"] == ref_table
            ]
            assert retained, (table_name, col_name, ref_table)

        # Confirm all 7 DEFERRED FK pairs remain intact on PG.
        for table_name, col_name, comp_name in _DEFERRED_FK_PAIRS:
            fks = inspector.get_foreign_keys(table_name)
            assert any(fk["constrained_columns"] == [col_name] for fk in fks), (
                table_name,
                col_name,
            )
            comp = next(fk for fk in fks if fk.get("name") == comp_name)
            opts = comp.get("options") or {}
            assert opts.get("deferrable") is True
            assert (opts.get("initially") or "").upper() == "DEFERRED"

        # Confirm fk_ip_client_instruction_renewal_company is ON DELETE RESTRICT.
        renewal_fk = next(
            fk
            for fk in inspector.get_foreign_keys("ip_client_instructions")
            if fk.get("name") == "fk_ip_client_instruction_renewal_company"
        )
        assert (renewal_fk.get("options") or {}).get("ondelete") == "RESTRICT"

        # Strict compare_metadata drift gate on PostgreSQL 17.
        mc = MigrationContext.configure(connection)
        diffs = compare_metadata(mc, Base.metadata)
        unexpected = _filter_compare_metadata_diffs(
            diffs,
            dialect_name="postgresql",
            shadowed_fks=shadowed,
        )
        assert unexpected == [], unexpected


@pytest.mark.postgres
def test_iso_text_as_date_queries_on_postgres(isolated_postgres_client) -> None:
    with get_session_factory()() as session:
        _assert_iso_text_as_date_queries(session)
        session.rollback()


@pytest.mark.postgres
def test_postgres_fk_ip_client_instruction_renewal_company_enforces_restrict(
    isolated_postgres_client,
) -> None:
    with get_session_factory()() as session:
        company, _user, membership, _context = _seed_tenant_actor(session)
        docket = IpDocketRecord(
            id=str(uuid4()),
            company_id=company.id,
            record_type="trademark",
            title="Restrict Renewal Mark",
            primary_identifier=f"TM-R-{uuid4().hex[:6]}",
            status="active",
            is_active=True,
            restricted=False,
            created_by_membership_id=membership.id,
        )
        session.add(docket)
        session.flush()

        event, rule_version, calendar_version = _seed_deadline_support(
            session,
            company_id=company.id,
            docket_id=docket.id,
            membership_id=membership.id,
        )
        deadline = _make_renewal_deadline(
            company_id=company.id,
            docket_id=docket.id,
            event_id=event.id,
            rule_version_id=rule_version.id,
            calendar_version_id=calendar_version.id,
            membership_id=membership.id,
            title="Renewal due",
            result_on=date(2028, 10, 1),
            state="confirmed",
        )
        session.add(deadline)
        session.flush()

        term = IpRenewalTerm(
            id=str(uuid4()),
            company_id=company.id,
            docket_id=docket.id,
            term_sequence=1,
            registration_event_id=event.id,
            renewal_deadline_id=deadline.id,
            state="due",
            created_by_membership_id=membership.id,
            updated_by_membership_id=membership.id,
        )
        session.add(term)
        session.flush()

        instruction = IpClientInstruction(
            id=str(uuid4()),
            company_id=company.id,
            docket_id=docket.id,
            renewal_term_id=term.id,
            instruction_thread_key=f"renewal-thread-{uuid4().hex[:8]}",
            instruction_kind="renewal",
            instruction_version=1,
            decision="renew",
            scope_json={"docket_id": docket.id},
            options_json=[{"decision": "renew", "label": "Renew mark"}],
            source_channel="email",
            authority_name="Director",
            received_at=datetime.now(UTC),
            created_by_membership_id=membership.id,
            creator_label_snapshot="Wave2 Counsel",
        )
        session.add(instruction)
        session.flush()

        with pytest.raises(IntegrityError):
            session.execute(sa.delete(IpRenewalTerm).where(IpRenewalTerm.id == term.id))
            session.flush()
        session.rollback()


@pytest.mark.postgres
def test_postgres_explain_uses_trigram_indexes_and_health_checks_work(
    isolated_postgres_client,
) -> None:
    with get_session_factory()() as session:
        company, _user, membership, context = _seed_tenant_actor(session)
        token = f"trgmprobe{uuid4().hex[:6]}"
        client_row = Client(
            id=str(uuid4()),
            company_id=company.id,
            name=f"Acme {token} Corp",
            client_type="corporate",
            is_active=True,
        )
        matter_row = Matter(
            id=str(uuid4()),
            company_id=company.id,
            matter_code=f"MAT-{token}",
            title=f"Dispute {token} Title",
            practice_area="commercial",
            forum_level="high_court",
            client_name=f"Client {token} Name",
            opposing_party=f"Opp {token} Party",
            case_number=f"CS-{token}-2026",
            status="active",
            is_active=True,
        )
        docket_row = IpDocketRecord(
            id=str(uuid4()),
            company_id=company.id,
            record_type="trademark",
            title=f"Docket {token} Mark",
            primary_identifier=f"ID-{token}-99",
            status="active",
            is_active=True,
            restricted=False,
            created_by_membership_id=membership.id,
        )
        session.add_all([client_row, matter_row, docket_row])
        session.flush()

        asset_row = IpAsset(
            id=str(uuid4()),
            company_id=company.id,
            docket_id=docket_row.id,
            asset_kind="trademark",
            jurisdiction="IN",
            title=f"Asset {token} Brand",
        )
        audit_row = AuditEvent(
            id=str(uuid4()),
            company_id=company.id,
            matter_id=matter_row.id,
            actor_type="user",
            actor_membership_id=membership.id,
            actor_label=f"Advocate {token}",
            action=f"matter.{token}.updated",
            target_type="matter",
            target_id=matter_row.id,
        )
        session.add_all([asset_row, audit_row])
        # Seed realistic decoy rows so PG's cost model genuinely prefers GIN trigram
        # bitmap scans over btree scans on composite / partial unique / matter_id indexes.
        decoy_matters = [
            {
                "id": str(uuid4()),
                "company_id": company.id,
                "matter_code": f"DEC-MAT-{idx:04d}",
                "title": f"Unrelated Commercial Dispute {idx}",
                "practice_area": "commercial",
                "forum_level": "high_court",
                "client_name": f"Decoy Client {idx}",
                "opposing_party": f"Decoy Counterparty {idx}",
                "case_number": f"CS-DEC-{idx:04d}-2026",
                "status": "active",
                "is_active": True,
            }
            for idx in range(1500)
        ]
        session.execute(sa.insert(Matter), decoy_matters)
        decoy_dockets = [
            {
                "id": str(uuid4()),
                "company_id": company.id,
                "record_type": "trademark",
                "title": f"Unrelated Mark {idx}",
                "primary_identifier": f"DEC-{idx:04d}",
                "status": "active",
                "is_active": True,
                "restricted": False,
                "created_by_membership_id": membership.id,
            }
            for idx in range(1500)
        ]
        session.execute(sa.insert(IpDocketRecord), decoy_dockets)
        session.execute(
            sa.insert(AuditEvent),
            [
                {
                    "id": str(uuid4()),
                    "company_id": company.id,
                    "matter_id": matter_row.id,
                    "actor_type": "user",
                    "actor_membership_id": membership.id,
                    "actor_label": f"Decoy User {idx}",
                    "action": "matter.viewed",
                    "target_type": "matter",
                    "target_id": matter_row.id,
                }
                for idx in range(1500)
            ],
        )
        session.flush()
        # Flush GIN fastupdate pending lists before ANALYZE so PG estimates
        # steady-state GIN posting-tree costs rather than pending-list scan costs.
        for gin_index in (
            "ix_matters_title_trgm",
            "ix_matters_matter_code_trgm",
            "ix_matters_client_name_trgm",
            "ix_matters_opposing_party_trgm",
            "ix_matters_case_number_trgm",
            "ix_ip_docket_records_title_trgm",
            "ix_ip_docket_records_identifier_trgm",
            "ix_audit_events_search_trgm",
        ):
            session.execute(sa.text(f"SELECT gin_clean_pending_list('{gin_index}')"))
        for table_name in ("clients", "matters", "ip_docket_records", "ip_assets", "audit_events"):
            session.execute(sa.text(f"ANALYZE {table_name}"))

        # Disable seqscan locally so PG selects every matching trigram index regardless
        # of table size; any expression or predicate mismatch fails to use the index.
        session.execute(sa.text("SET LOCAL enable_seqscan = off"))
        pattern = f"%{token}%"

        def explain_indexes(stmt) -> set[str]:
            compiled = str(
                stmt.compile(
                    dialect=session.get_bind().dialect,
                    compile_kwargs={"literal_binds": True},
                )
            )
            plan = session.connection().exec_driver_sql(
                f"EXPLAIN (FORMAT JSON) {compiled}",
                execution_options={"no_parameters": True},
            ).scalar_one()
            return _collect_explain_indexes(plan[0]["Plan"])

        # 1. Client.name -> ix_clients_name_trgm
        assert "ix_clients_name_trgm" in explain_indexes(
            sa.select(Client.id).where(sa.func.lower(Client.name).like(pattern, escape="\\"))
        )

        # 2. Matter trigram indexes (title, matter_code, client, opposing_party, case_number)
        assert "ix_matters_title_trgm" in explain_indexes(
            sa.select(Matter.id).where(sa.func.lower(Matter.title).like(pattern, escape="\\"))
        )
        assert "ix_matters_matter_code_trgm" in explain_indexes(
            sa.select(Matter.id).where(
                sa.func.lower(Matter.matter_code).like(pattern, escape="\\")
            )
        )
        client_filter_stmt = _apply_list_filters(
            sa.select(Matter.id),
            MatterListFilters(client_name=token),
        )
        assert "ix_matters_client_name_trgm" in explain_indexes(client_filter_stmt)

        opposing_filter_stmt = _apply_list_filters(
            sa.select(Matter.id),
            MatterListFilters(opposing_party=token),
        )
        assert "ix_matters_opposing_party_trgm" in explain_indexes(opposing_filter_stmt)

        assert "ix_matters_case_number_trgm" in explain_indexes(
            sa.select(Matter.id).where(Matter.case_number.ilike(pattern, escape="\\"))
        )

        # 3. IpDocketRecord title & partial primary_identifier trigram indexes
        assert "ix_ip_docket_records_title_trgm" in explain_indexes(
            sa.select(IpDocketRecord.id).where(
                sa.func.lower(IpDocketRecord.title).like(pattern, escape="\\")
            )
        )
        assert "ix_ip_docket_records_identifier_trgm" in explain_indexes(
            sa.select(IpDocketRecord.id).where(
                sa.and_(
                    IpDocketRecord.primary_identifier.is_not(None),
                    sa.func.lower(IpDocketRecord.primary_identifier).like(pattern, escape="\\"),
                )
            )
        )

        # 4. IpAsset title trigram index
        assert "ix_ip_assets_title_trgm" in explain_indexes(
            sa.select(IpAsset.id).where(sa.func.lower(IpAsset.title).like(pattern, escape="\\"))
        )

        # 5. AuditEvent search trigram index via matter_audit._audit_filters
        audit_filters = _audit_filters(
            session,
            context=context,
            matter_id=matter_row.id,
            since=None,
            until=None,
            actor=token,
            action=None,
            keyword=None,
        )
        audit_actor_stmt = sa.select(AuditEvent.id).where(*audit_filters)
        assert "ix_audit_events_search_trgm" in explain_indexes(audit_actor_stmt)

        session.rollback()

    # 6. Verify PG left_prefix_redundant_indexes (advisory vs strict) and _unused_index_warnings
    engine = get_engine()
    with engine.connect() as connection:
        trans = connection.begin()
        try:
            connection.execute(
                sa.text(
                    "CREATE TABLE w2_probe_tbl ("
                    "id TEXT PRIMARY KEY, "
                    "a TEXT NOT NULL, "
                    "b TEXT NOT NULL)"
                )
            )
            connection.execute(sa.text("CREATE INDEX ix_w2_probe_a ON w2_probe_tbl (a)"))
            connection.execute(sa.text("CREATE INDEX ix_w2_probe_a_b ON w2_probe_tbl (a, b)"))

            advisory = check_database_indexes.build_index_health_report(connection)
            strict = check_database_indexes.build_index_health_report(
                connection,
                strict_redundant=True,
            )
            assert advisory["status"] == "ok"
            assert strict["status"] == "failed"
            assert any(
                row["table_name"] == "w2_probe_tbl"
                and row["index_name"] == "ix_w2_probe_a"
                and row["covered_by"] == ["ix_w2_probe_a_b"]
                for row in advisory["left_prefix_redundant_indexes"]
            )

            # With min_size_bytes=0, unused_index_warnings queries pg_stat_user_indexes
            # and excludes PK, unique, and REQUIRED_POSTGRES_SPECIAL_INDEXES.
            unused = check_database_indexes._unused_index_warnings(
                connection,
                min_size_bytes=0,
            )
            special_names = {
                spec[1] for spec in check_database_indexes.REQUIRED_POSTGRES_SPECIAL_INDEXES
            }
            assert all(row["index_name"] not in special_names for row in unused)
            assert all(row["idx_scan"] == 0 for row in unused)
        finally:
            trans.rollback()
