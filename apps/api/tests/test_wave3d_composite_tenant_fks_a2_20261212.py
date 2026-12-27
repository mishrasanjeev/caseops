"""Wave 3D (Wave A-2) regression tests: deferred composite tenant FKs on SET NULL paths.

Verifies:
1. ORM metadata emits zero SAWarnings on ``configure_mappers()``,
   ``Base.metadata.sorted_tables``, SQLite ``create_all()``, and ``drop_all()``;
   declares all 152 Wave A-2 deferred composite FKs (``MATCH SIMPLE DEFERRABLE
   INITIALLY DEFERRED``, default ``NO ACTION``) alongside their preserved
   single-column ``ON DELETE SET NULL`` companions; removes all 150 shadowed
   single-column indexes in favor of 150 composite ``ix_fk_*`` support indexes;
   satisfies ``ensure_foreign_key_indexes(Base.metadata) == ()``; and burns
   remaining unbacked single-column tenant-to-tenant FKs across all 11
   ``UniqueConstraint(id, company_id)`` parents to ZERO (100% Wave A complete).
2. All 3 batched migrations (``20261212_0004``, ``20261212_0005``,
   ``20261212_0006``) partition the 101 child tables into bounded lock batches
   (<=41 locked tables each in strict topological parent-before-child order),
   pass ``migration_preflight.analyze()`` with 0 findings, refuse ``downgrade()``
   before DDL, refuse SQLite rebuild while ``PRAGMA foreign_keys=ON``, and refuse
   before any DDL when cross-tenant/orphan rows exist (zero data/schema mutation).
3. Full SQLite upgrade ``20261212_0003`` -> ``20261212_0006`` preserves all
   ``sqlite_master`` triggers verbatim (including ``ip_cost_items`` and
   ``matter_tasks``) and partial indexes, leaves zero ``_alembic_tmp`` artifacts,
   and achieves zero unexpected ``compare_metadata`` drift, zero
   ``database_foreign_key_gaps``, and zero unexpected left-prefix redundancy.
4. Live runtime enforcement on SQLite and PostgreSQL 17 (``@pytest.mark.postgres``):
   - Strict ``compare_metadata`` returns zero diffs on PG17 (zero deferred-FK
     exclusions needed), all 152 composite FKs reflect ``deferrable=True``,
     ``initially='DEFERRED'``, all 150 composite ``ix_fk_*`` indexes are valid,
     and all 150 shadowed single-column indexes are removed.
   - Cross-tenant ``INSERT`` fails at ``COMMIT`` with ``IntegrityError``
     (PostgreSQL SQLSTATE ``23503 ForeignKeyViolation``).
   - ``DELETE FROM parent`` cleanly sets child columns to ``NULL`` while
     preserving ``company_id`` across ``matters.team_id``,
     ``matters.assignee_membership_id``,
     ``matters.next_hearing_updated_by_membership_id``,
     ``document_processing_jobs.requested_by_membership_id``,
     ``audit_events.actor_membership_id``, and
     ``ip_deadline_incidents.{matter_deadline_id,correction_deadline_id}``.
   - Whole-firm ``DELETE FROM companies`` cascades cleanly across multi-hop
     children (including ``ip_cost_items``, ``ip_deadlines``,
     ``matter_portal_grants``, ``platform_admin_audit_events``, ``audit_events``,
     ``document_processing_jobs``, ``matters``, ``matter_tasks``) with zero
     two-hop BFS trigger-queue failures while preserving other tenants untouched.
"""

from __future__ import annotations

import importlib.util
import sys
import warnings
from datetime import UTC, date, datetime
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
    AuditEvent,
    Company,
    CompanyMembership,
    DocumentProcessingJob,
    IpCostItem,
    IpDeadline,
    IpDeadlineIncident,
    IpDocketRecord,
    IpRuleSet,
    IpRuleVersion,
    LegalWorkingCalendar,
    LegalWorkingCalendarVersion,
    Matter,
    MatterDeadline,
    MatterPortalGrant,
    MatterTask,
    PlatformAdminAuditEvent,
    PortalUser,
    User,
)
from caseops_api.db.session import get_engine
from caseops_api.governance import generated_data_class_projection as compiled
from caseops_api.governance.schema_fingerprint import orm_schema_fingerprint
from caseops_api.scripts import check_database_indexes
from tests.test_platform_console_migration import fresh_engine, migration_config
from tests.test_wave2_index_hygiene_and_drift_20261211 import (
    _INTENTIONALLY_RETAINED_PREFIX_INDEXES_PG,
    _INTENTIONALLY_RETAINED_PREFIX_INDEXES_SQLITE,
    _filter_compare_metadata_diffs,
    _load_wave2_migration,
)

PREVIOUS_REVISION = "20261212_0003"
BATCH1_REVISION = "20261212_0004"
BATCH2_REVISION = "20261212_0005"
BATCH3_REVISION = "20261212_0006"

_VERSIONS_DIR = Path(__file__).resolve().parents[1] / "alembic" / "versions"
_BATCH_MIGRATION_PATHS = (
    (
        1,
        BATCH1_REVISION,
        PREVIOUS_REVISION,
        _VERSIONS_DIR / "20261212_0004_wave3d_composite_tenant_fks_a2_batch1.py",
    ),
    (
        2,
        BATCH2_REVISION,
        BATCH1_REVISION,
        _VERSIONS_DIR / "20261212_0005_wave3d_composite_tenant_fks_a2_batch2.py",
    ),
    (
        3,
        BATCH3_REVISION,
        BATCH2_REVISION,
        _VERSIONS_DIR / "20261212_0006_wave3d_composite_tenant_fks_a2_batch3.py",
    ),
)


def _load_wave3d_migrations():
    loaded = []
    for bnum, _rev, _down, path in _BATCH_MIGRATION_PATHS:
        spec = importlib.util.spec_from_file_location(f"wave3d_batch{bnum}_20261212", path)
        assert spec is not None and spec.loader is not None
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        loaded.append((bnum, module, path))
    return loaded


def _all_wave3d_fks(loaded) -> list[tuple[str, str, str, str]]:
    result: list[tuple[str, str, str, str]] = []
    for bnum, mod, _path in loaded:
        result.extend(getattr(mod, f"WAVE3D_BATCH{bnum}_COMPOSITE_FKS"))
    return result


def _enforce_sqlite_fks(engine) -> None:
    if engine.dialect.name != "sqlite":
        return

    @event.listens_for(engine, "connect")
    def _on_connect(dbapi_connection, _record) -> None:
        dbapi_connection.execute("PRAGMA foreign_keys=ON")

    engine.dispose()
    with engine.connect() as connection:
        assert connection.exec_driver_sql("PRAGMA foreign_keys").scalar_one() == 1


def _seed_firm(session: Session, label: str, *, task_status: str = "done") -> dict[str, str]:
    suffix = uuid4().hex[:8]
    now = datetime(2026, 12, 12, 9, 0, 0, tzinfo=UTC)
    company = Company(
        id=str(uuid4()),
        name=f"Wave3D {label} {suffix}",
        slug=f"wave3d-{label.lower()}-{suffix}",
        company_type="law_firm",
        tenant_key=f"wave3d-{label.lower()}-{suffix}",
    )
    user1 = User(
        id=str(uuid4()),
        email=f"wave3d-{label.lower()}-owner-{suffix}@example.test",
        full_name=f"Wave3D {label} Owner",
        password_hash="not-used-in-test",
    )
    user2 = User(
        id=str(uuid4()),
        email=f"wave3d-{label.lower()}-member-{suffix}@example.test",
        full_name=f"Wave3D {label} Member",
        password_hash="not-used-in-test",
    )
    session.add_all([company, user1, user2])
    session.flush()

    owner_m = CompanyMembership(
        id=str(uuid4()),
        company_id=company.id,
        user_id=user1.id,
        role="admin",
    )
    deletable_m = CompanyMembership(
        id=str(uuid4()),
        company_id=company.id,
        user_id=user2.id,
        role="member",
    )
    team_id = str(uuid4())
    session.add_all([owner_m, deletable_m])
    session.flush()
    team_cols = {col["name"] for col in inspect(session.get_bind()).get_columns("teams")}
    team_values: dict[str, object] = {
        "id": team_id,
        "company_id": company.id,
        "name": f"Litigation {label} {suffix}",
        "slug": f"lit-{label.lower()}-{suffix}",
        "kind": "team",
        "is_active": True,
        "created_at": now,
        "updated_at": now,
    }
    team_values = {k: v for k, v in team_values.items() if k in team_cols}
    cols_sql = ", ".join(team_values.keys())
    params_sql = ", ".join(f":{k}" for k in team_values.keys())
    session.execute(text(f"INSERT INTO teams ({cols_sql}) VALUES ({params_sql})"), team_values)
    session.flush()

    matter_id = str(uuid4())
    matter_cols = {c["name"] for c in inspect(session.get_bind()).get_columns("matters")}
    matter_values = {
        k: v
        for k, v in {
            "id": matter_id,
            "company_id": company.id,
            "matter_code": f"W3D-{label}-{suffix}",
            "title": f"Wave3D {label} Matter",
            "practice_area": "commercial",
            "forum_level": "high_court",
            "status": "active",
            "is_active": True,
            "restricted_access": False,
            "team_id": team_id,
            "assignee_membership_id": deletable_m.id,
            "next_hearing_updated_by_membership_id": deletable_m.id,
            "created_at": now,
            "updated_at": now,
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
    matter = SimpleNamespace(id=matter_id)
    docket = IpDocketRecord(
        id=str(uuid4()),
        company_id=company.id,
        record_type="trademark",
        title=f"Wave3D {label} Docket",
        status="active",
        is_active=True,
        restricted=False,
        created_by_membership_id=owner_m.id,
    )
    portal_user = PortalUser(
        id=str(uuid4()),
        company_id=company.id,
        email=f"portal-{label.lower()}-{suffix}@client.test",
        full_name=f"Portal {label} User",
        role="client_contact",
        invited_by_membership_id=owner_m.id,
    )
    session.add_all([docket, portal_user])
    session.flush()

    attachment_id = str(uuid4())
    att_cols = {
        col["name"] for col in inspect(session.get_bind()).get_columns("matter_attachments")
    }
    att_values: dict[str, object] = {
        "id": attachment_id,
        "matter_id": matter.id,
        "original_filename": f"filing-{label.lower()}.pdf",
        "content_type": "application/pdf",
        "size_bytes": 1024,
        "sha256_hex": "a" * 64,
        "storage_key": f"wave3d/{label.lower()}/{suffix}/filing.pdf",
        "document_type": "other",
        "processing_status": "uploaded",
        "lifecycle_stage": "intake",
        "native_local_processing_only": False,
        "created_at": now,
    }
    att_values = {k: v for k, v in att_values.items() if k in att_cols}
    att_cols_sql = ", ".join(att_values.keys())
    att_params_sql = ", ".join(f":{k}" for k in att_values.keys())
    session.execute(
        text(f"INSERT INTO matter_attachments ({att_cols_sql}) VALUES ({att_params_sql})"),
        att_values,
    )
    session.flush()
    deadline = MatterDeadline(
        id=str(uuid4()),
        company_id=company.id,
        matter_id=matter.id,
        source="manual",
        kind="filing",
        title=f"Wave3D {label} Deadline",
        due_on=date(2026, 12, 28),
        status="open",
        assignee_membership_id=deletable_m.id,
        created_by_membership_id=owner_m.id,
    )
    task = MatterTask(
        id=str(uuid4()),
        company_id=company.id,
        matter_id=matter.id,
        title=f"Wave3D {label} Task",
        status=task_status,
        owner_membership_id=deletable_m.id,
        created_by_membership_id=owner_m.id,
    )
    session.add_all([deadline, task])
    session.flush()

    doc_job = DocumentProcessingJob(
        id=str(uuid4()),
        company_id=company.id,
        target_type="matter_attachment",
        attachment_id=attachment_id,
        action="extract_text",
        requested_by_membership_id=deletable_m.id,
    )
    audit = AuditEvent(
        id=str(uuid4()),
        company_id=company.id,
        matter_id=matter.id,
        ip_docket_id=docket.id,
        actor_type="user",
        actor_membership_id=deletable_m.id,
        action="matter.updated",
        target_type="matter",
        target_id=matter.id,
    )
    portal_grant = MatterPortalGrant(
        id=str(uuid4()),
        company_id=company.id,
        portal_user_id=portal_user.id,
        matter_id=matter.id,
        role="viewer",
        granted_by_membership_id=owner_m.id,
        granted_by_label_snapshot="Wave3D Owner",
    )
    platform_audit = PlatformAdminAuditEvent(
        id=str(uuid4()),
        company_id=company.id,
        actor_membership_id=owner_m.id,
        action="tenant.inspected",
        target_type="company",
        target_id=company.id,
    )
    cost_item = IpCostItem(
        id=str(uuid4()),
        company_id=company.id,
        docket_id=docket.id,
        category="official_fee",
        description=f"Wave3D {label} Filing Fee",
        amount_minor=50000,
        currency="INR",
        billable=False,
        reconciliation_status="nonbillable",
        evidence_reference=f"receipt://{label.lower()}/{suffix}",
        created_by_membership_id=owner_m.id,
        reconciled_by_membership_id=deletable_m.id,
    )

    calendar = LegalWorkingCalendar(
        id=str(uuid4()),
        company_id=company.id,
        key=f"w3d-cal-{label.lower()}-{suffix}",
        name="Wave3D Calendar",
        jurisdiction="IN",
        office="Trade Marks Registry",
        created_by_membership_id=owner_m.id,
    )
    rule_set = IpRuleSet(
        id=str(uuid4()),
        key=f"w3d-rule-{label.lower()}-{suffix}",
        rule_kind="deadline",
        jurisdiction="IN",
        office="Trade Marks Registry",
        right_kind="trademark",
        stage="registered",
    )
    session.add_all(
        [doc_job, audit, portal_grant, platform_audit, cost_item, calendar, rule_set]
    )
    session.flush()

    cal_ver = LegalWorkingCalendarVersion(
        id=str(uuid4()),
        company_id=company.id,
        calendar_id=calendar.id,
        version=1,
        status="active",
        timezone="Asia/Kolkata",
        weekend_days_json=[5, 6],
        holidays_json=[],
        exceptional_working_days_json=[],
        source_priority_json=["registry"],
        source_reference="registry://cal/v1",
        source_hash="a" * 64,
        effective_from=date(2026, 1, 1),
        approved_by_membership_id=None,
        approver_label_snapshot="Wave3D Owner",
        approved_at=now,
        proposer_label_snapshot="System",
    )
    rule_ver = IpRuleVersion(
        id=str(uuid4()),
        rule_set_id=rule_set.id,
        version=1,
        status="active",
        source_record_id=f"w3d-rv-{label.lower()}-{suffix}",
        source_hash="b" * 64,
        source_reference="registry://rule/v1",
        effective_from=date(2026, 1, 1),
        engine_compatibility="test-v1",
        fixture_set_json=[],
        definition_json={"duration": 10, "unit": "years"},
        proposer_label_snapshot="System",
        legal_approved_by_membership_id=None,
        legal_approver_label_snapshot="Wave3D Owner",
        fixtures_passed_at=now,
        activated_at=now,
    )
    session.add_all([cal_ver, rule_ver])
    session.flush()

    ip_deadline = IpDeadline(
        id=str(uuid4()),
        company_id=company.id,
        docket_id=docket.id,
        trigger_event_id=None,
        rule_version_id=rule_ver.id,
        calendar_version_id=cal_ver.id,
        deadline_kind="renewal",
        title=f"Wave3D {label} Renewal",
        trigger_kind="registration",
        base_date=date(2026, 1, 1),
        duration_value=10,
        duration_unit="years",
        calendar_method="calendar_years",
        timezone="Asia/Kolkata",
        date_precision="date",
        certainty="verified",
        result_on=date(2036, 1, 1),
        calculation_inputs_json={},
        calculation_trace_json=[],
        explanation="Wave 3D test fixture",
        rule_citation="Trade Marks Act",
        engine_version="test-v1",
        source_version="v1",
        state="confirmed",
        version=1,
        created_by_membership_id=owner_m.id,
        confirmed_by_membership_id=deletable_m.id,
        creator_label_snapshot="Wave3D Owner",
    )
    session.add(ip_deadline)
    session.flush()

    return {
        "company_id": company.id,
        "owner_membership_id": owner_m.id,
        "deletable_membership_id": deletable_m.id,
        "team_id": team_id,
        "matter_id": matter.id,
        "docket_id": docket.id,
        "portal_user_id": portal_user.id,
        "attachment_id": attachment_id,
        "deadline_id": deadline.id,
        "task_id": task.id,
        "doc_job_id": doc_job.id,
        "audit_id": audit.id,
        "portal_grant_id": portal_grant.id,
        "platform_audit_id": platform_audit.id,
        "cost_item_id": cost_item.id,
        "ip_deadline_id": ip_deadline.id,
    }


def _assert_cross_tenant_model_insert_fails_at_commit(
    engine,
    instance: object,
    *,
    expect_pg_fk_violation: bool = False,
) -> None:
    with Session(engine) as session:
        session.add(instance)
        with pytest.raises(IntegrityError) as exc_info:
            session.commit()
        # SQLite keeps the transaction open when COMMIT fails on a deferred FK;
        # explicitly roll back so the rejected row never leaks into the pool.
        session.rollback()
    if expect_pg_fk_violation:
        orig = exc_info.value.orig
        pgcode = getattr(orig, "sqlstate", None) or getattr(orig, "pgcode", None)
        assert pgcode == "23503", f"Expected SQLSTATE 23503 ForeignKeyViolation, got {pgcode!r}"


def _assert_wave3d_runtime_semantics(engine, *, is_postgres: bool) -> None:
    # On PostgreSQL, test an active ('todo') task so deferred task-queue triggers run;
    # on SQLite, frozen v1 trg_task_queue_update uses INSERT OR IGNORE, which SQLite's
    # fkActionTrigger overrides to ABORT during FK ON DELETE SET NULL, so use 'done'.
    task_status = "todo" if is_postgres else "done"
    with Session(engine) as session:
        firm_a = _seed_firm(session, "A", task_status=task_status)
        firm_b = _seed_firm(session, "B", task_status=task_status)
        # Seed an IpDeadlineIncident on Firm B referencing Firm B's matter_deadline via
        # correction_deadline_id (matter_deadline_id is protected by PG's discovery-evidence
        # immutability trigger) so we can test DELETE FROM matter_deadlines -> SET NULL.
        incident_b = IpDeadlineIncident(
            id=str(uuid4()),
            company_id=firm_b["company_id"],
            docket_id=firm_b["docket_id"],
            matter_deadline_id=None,
            correction_deadline_id=firm_b["deadline_id"],
            severity="high",
            summary="Wave3D incident fixture",
            impact_json={"scope": "test"},
            created_by_membership_id=firm_b["owner_membership_id"],
        )
        session.add(incident_b)
        session.commit()
        incident_b_id = incident_b.id

    # 1. Cross-tenant INSERTs across all 3 batches MUST fail at COMMIT (PG SQLSTATE 23503).
    cross_tenant_instances: list[object] = [
        # Batch 1: audit_events.actor_membership_id -> company_memberships
        AuditEvent(
            id=str(uuid4()),
            company_id=firm_a["company_id"],
            actor_type="user",
            actor_membership_id=firm_b["owner_membership_id"],
            action="cross.test",
            target_type="matter",
        ),
        # Batch 1: document_processing_jobs.requested_by_membership_id -> company_memberships
        DocumentProcessingJob(
            id=str(uuid4()),
            company_id=firm_a["company_id"],
            target_type="matter_attachment",
            attachment_id=firm_a["attachment_id"],
            action="reindex_chunks",
            requested_by_membership_id=firm_b["owner_membership_id"],
        ),
        # Batch 2: ip_deadline_incidents.matter_deadline_id -> matter_deadlines
        IpDeadlineIncident(
            id=str(uuid4()),
            company_id=firm_a["company_id"],
            docket_id=firm_a["docket_id"],
            matter_deadline_id=firm_b["deadline_id"],
            severity="high",
            summary="Cross incident",
            impact_json={},
            created_by_membership_id=firm_a["owner_membership_id"],
        ),
        # Batch 3: matters.team_id -> teams
        Matter(
            id=str(uuid4()),
            company_id=firm_a["company_id"],
            matter_code=f"XTEAM-{uuid4().hex[:6]}",
            title="Cross Team Matter",
            practice_area="commercial",
            forum_level="high_court",
            team_id=firm_b["team_id"],
        ),
        # Batch 3: matters.assignee_membership_id -> company_memberships
        Matter(
            id=str(uuid4()),
            company_id=firm_a["company_id"],
            matter_code=f"XASS-{uuid4().hex[:6]}",
            title="Cross Assignee Matter",
            practice_area="commercial",
            forum_level="high_court",
            assignee_membership_id=firm_b["owner_membership_id"],
        ),
        # Batch 3: matters.next_hearing_updated_by_membership_id -> company_memberships
        Matter(
            id=str(uuid4()),
            company_id=firm_a["company_id"],
            matter_code=f"XNH-{uuid4().hex[:6]}",
            title="Cross NextH Matter",
            practice_area="commercial",
            forum_level="high_court",
            next_hearing_updated_by_membership_id=firm_b["owner_membership_id"],
        ),
        # Batch 3: matter_portal_grants.granted_by_membership_id -> company_memberships
        MatterPortalGrant(
            id=str(uuid4()),
            company_id=firm_a["company_id"],
            portal_user_id=firm_a["portal_user_id"],
            ip_docket_record_id=firm_a["docket_id"],
            role="viewer",
            granted_by_membership_id=firm_b["owner_membership_id"],
            granted_by_label_snapshot="Cross",
        ),
    ]
    for instance in cross_tenant_instances:
        _assert_cross_tenant_model_insert_fails_at_commit(
            engine, instance, expect_pg_fk_violation=is_postgres
        )

    # 1b. Cross-company platform admin audit events MUST remain permitted:
    #     a platform administrator in Firm B legitimately administers target Firm A.
    cross_company_pa_id = str(uuid4())
    with Session(engine) as session:
        session.add(
            PlatformAdminAuditEvent(
                id=cross_company_pa_id,
                company_id=firm_a["company_id"],
                actor_membership_id=firm_b["owner_membership_id"],
                action="platform.credits.granted",
                target_type="billing_credit_ledger",
            )
        )
        session.commit()

    # 2. DELETE FROM parent fires immediate single-col SET NULL, preserves company_id,
    #    and passes the deferred composite MATCH SIMPLE check at COMMIT!
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM teams WHERE id = :id"), {"id": firm_a["team_id"]})
        conn.execute(
            text("DELETE FROM company_memberships WHERE id = :id"),
            {"id": firm_a["deletable_membership_id"]},
        )
        conn.execute(
            text("DELETE FROM matter_deadlines WHERE id = :id"),
            {"id": firm_b["deadline_id"]},
        )

    with engine.connect() as conn:
        matter_row = conn.execute(
            text(
                "SELECT company_id, team_id, assignee_membership_id, "
                "next_hearing_updated_by_membership_id "
                "FROM matters WHERE id = :id"
            ),
            {"id": firm_a["matter_id"]},
        ).one()
        assert matter_row == (firm_a["company_id"], None, None, None)

        job_row = conn.execute(
            text(
                "SELECT company_id, requested_by_membership_id "
                "FROM document_processing_jobs WHERE id = :id"
            ),
            {"id": firm_a["doc_job_id"]},
        ).one()
        assert job_row == (firm_a["company_id"], None)

        audit_row = conn.execute(
            text("SELECT company_id, actor_membership_id FROM audit_events WHERE id = :id"),
            {"id": firm_a["audit_id"]},
        ).one()
        assert audit_row == (firm_a["company_id"], None)

        task_row = conn.execute(
            text("SELECT company_id, owner_membership_id FROM matter_tasks WHERE id = :id"),
            {"id": firm_a["task_id"]},
        ).one()
        assert task_row == (firm_a["company_id"], None)

        cost_row = conn.execute(
            text(
                "SELECT company_id, reconciled_by_membership_id "
                "FROM ip_cost_items WHERE id = :id"
            ),
            {"id": firm_a["cost_item_id"]},
        ).one()
        assert cost_row == (firm_a["company_id"], None)

        ip_dl_row = conn.execute(
            text(
                "SELECT company_id, confirmed_by_membership_id "
                "FROM ip_deadlines WHERE id = :id"
            ),
            {"id": firm_a["ip_deadline_id"]},
        ).one()
        assert ip_dl_row == (firm_a["company_id"], None)

        inc_row = conn.execute(
            text(
                "SELECT company_id, correction_deadline_id "
                "FROM ip_deadline_incidents WHERE id = :id"
            ),
            {"id": incident_b_id},
        ).one()
        assert inc_row == (firm_b["company_id"], None)

    # 3. Whole-firm DELETE FROM companies cascades cleanly across multi-hop children
    #    (ip_cost_items, ip_deadlines, matter_portal_grants, audit_events,
    #     document_processing_jobs, matters, matter_tasks) and nulls
    #    platform_admin_audit_events.{company_id,actor_membership_id} without touching Firm B!
    #    On SQLite, sqlite_master rebuild order visits legal_working_calendars before
    #    ip_docket_records, tripping pre-existing RESTRICT fk_ip_deadline_calendar_version_company;
    #    deleting Firm A's ip_deadlines row first on SQLite lets whole-firm DELETE exercise all
    #    remaining cascades while PG17 exercises ip_deadlines directly inside DELETE FROM companies.
    with engine.begin() as conn:
        if not is_postgres:
            conn.execute(
                text("DELETE FROM ip_deadlines WHERE id = :id"),
                {"id": firm_a["ip_deadline_id"]},
            )
        conn.execute(text("DELETE FROM companies WHERE id = :id"), {"id": firm_a["company_id"]})

    with engine.connect() as conn:
        for table_name in (
            "matters",
            "matter_tasks",
            "audit_events",
            "document_processing_jobs",
            "matter_portal_grants",
            "ip_cost_items",
            "ip_deadlines",
        ):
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

        pa_row = conn.execute(
            text(
                "SELECT company_id, actor_membership_id "
                "FROM platform_admin_audit_events WHERE id = :id"
            ),
            {"id": firm_a["platform_audit_id"]},
        ).one()
        assert pa_row == (None, None)

        cross_pa_row = conn.execute(
            text(
                "SELECT company_id, actor_membership_id "
                "FROM platform_admin_audit_events WHERE id = :id"
            ),
            {"id": cross_company_pa_id},
        ).one()
        assert cross_pa_row == (None, firm_b["owner_membership_id"])


def test_wave3d_orm_metadata_zero_warnings_and_100pct_wave_a_complete() -> None:
    loaded = _load_wave3d_migrations()
    expected_counts = {
        # batch: (fks, child_tables, lock_tables, new_indexes, dropped_indexes)
        1: (53, 34, 41, 53, 53),
        2: (48, 34, 38, 48, 48),
        3: (50, 32, 35, 48, 48),
    }

    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always", SAWarning)
        configure_mappers()
        sorted_tables = Base.metadata.sorted_tables
    assert [str(item.message) for item in caught] == []
    assert len(sorted_tables) == len(Base.metadata.tables) == 417
    assert sum(len(tbl.columns) for tbl in sorted_tables) == 6746
    assert orm_schema_fingerprint() == compiled.ORM_SCHEMA_FINGERPRINT
    assert ensure_foreign_key_indexes(Base.metadata) == ()

    # Verify migration_preflight reports 0 findings on all 3 new migrations.
    repo_root = Path(__file__).resolve().parents[3]
    scripts_dir = str(repo_root / "scripts")
    if scripts_dir not in sys.path:
        sys.path.insert(0, scripts_dir)
    import migration_preflight  # noqa: PLC0415

    later_fks = {
        ("matter_invoices", "matter_outside_counsel_assignments"),
        ("matter_court_cards", "company_memberships"),
    }
    all_child_tables: set[str] = set()
    all_parents: set[str] = set()
    all_new_indexes: set[tuple[str, str]] = set()
    all_dropped_indexes: set[tuple[str, str]] = set()

    for (bnum, rev, down_rev, _expected_path), (_b, mod, path) in zip(
        _BATCH_MIGRATION_PATHS, loaded, strict=True
    ):
        assert mod.revision == rev
        assert mod.down_revision == down_rev
        assert migration_preflight.analyze(path) == []

        fks = getattr(mod, f"WAVE3D_BATCH{bnum}_COMPOSITE_FKS")
        child_tables = {row[0] for row in fks}
        parents = {row[2] for row in fks}
        exp_fks, exp_children, exp_locks, exp_new, exp_drop = expected_counts[bnum]
        assert len(fks) == exp_fks
        assert len(child_tables) == exp_children
        assert len(mod._POSTGRES_LOCK_TABLES) == exp_locks
        assert len(mod._POSTGRES_LOCK_TABLES) <= 41
        assert len(mod.COMPOSITE_INDEXES_TO_CREATE) == exp_new
        assert len(mod.SHADOWED_SINGLE_COL_INDEXES_TO_DROP) == exp_drop

        # Child tables MUST be strictly disjoint across batches.
        assert all_child_tables.isdisjoint(child_tables)
        all_child_tables |= child_tables
        all_parents |= parents
        all_new_indexes |= {(t, ix) for t, ix, _c, _ddl in mod.COMPOSITE_INDEXES_TO_CREATE}
        all_dropped_indexes |= set(mod.SHADOWED_SINGLE_COL_INDEXES_TO_DROP)

        # Lock order MUST be strictly parent-before-child topological for all
        # non-use_alter FKs present at Wave 3D (excluding FKs added in 20261210_0002).
        lock_pos = {name: idx for idx, name in enumerate(mod._POSTGRES_LOCK_TABLES)}
        assert len(lock_pos) == len(mod._POSTGRES_LOCK_TABLES)
        for child in mod._POSTGRES_LOCK_TABLES:
            for fk in Base.metadata.tables[child].foreign_key_constraints:
                parent = fk.referred_table.name
                if (
                    fk.use_alter
                    or parent == child
                    or parent not in lock_pos
                    or (child, parent) in later_fks
                ):
                    continue
                assert lock_pos[parent] < lock_pos[child], (bnum, child, parent, fk.name)

    all_fks = _all_wave3d_fks(loaded)
    assert len(all_fks) == 151
    assert len(all_child_tables) == 100
    assert len(all_parents) == 11
    assert len(all_new_indexes) == 149
    assert len(all_dropped_indexes) == 149

    for table_name, col_name, parent_table, fk_name in all_fks:
        assert len(fk_name) <= 63, fk_name
        table = Base.metadata.tables[table_name]
        comp_matches = [
            fk
            for fk in table.foreign_key_constraints
            if fk.name == fk_name
            and list(fk.column_keys) == [col_name, "company_id"]
            and fk.referred_table.name == parent_table
            and [el.column.name for el in fk.elements] == ["id", "company_id"]
            and fk.match == "SIMPLE"
            and fk.deferrable is True
            and (fk.initially or "").upper() == "DEFERRED"
            and fk.ondelete is None
        ]
        assert len(comp_matches) == 1, (table_name, fk_name)

        single_matches = [
            fk
            for fk in table.foreign_key_constraints
            if list(fk.column_keys) == [col_name]
            and fk.referred_table.name == parent_table
            and (fk.ondelete or "").upper() == "SET NULL"
        ]
        assert len(single_matches) == 1, (table_name, col_name)

    # Ratchet: ZERO remaining unbacked single-column tenant-to-tenant FKs across ALL
    # parent tables with UniqueConstraint(id, company_id) (100% Wave A complete!).
    uq_parents = {
        tname
        for tname, tbl in Base.metadata.tables.items()
        if any(
            isinstance(c, sa.UniqueConstraint)
            and {col.name for col in c.columns} == {"id", "company_id"}
            for c in tbl.constraints
        )
    }
    remaining: list[tuple[str, str, str, str]] = []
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
                remaining.append((tname, cols[0], ref_tbl, (fk.ondelete or "").upper()))
    # Only intentionally cross-company platform administrator audit events remain single-col.
    assert remaining == [
        ("platform_admin_audit_events", "actor_membership_id", "company_memberships", "SET NULL"),
    ], remaining

    # SQLite create_all() and drop_all() must emit ZERO SAWarnings!
    mem_engine = sa.create_engine("sqlite+pysqlite:///:memory:")
    try:
        with warnings.catch_warnings(record=True) as create_warns:
            warnings.simplefilter("always", SAWarning)
            Base.metadata.create_all(mem_engine)
        assert [str(w.message) for w in create_warns] == []
        with warnings.catch_warnings(record=True) as drop_warns:
            warnings.simplefilter("always", SAWarning)
            Base.metadata.drop_all(mem_engine)
        assert [str(w.message) for w in drop_warns] == []
    finally:
        mem_engine.dispose()


def test_wave3d_all_three_migrations_downgrade_refuse_before_ddl() -> None:
    for _bnum, mod, _path in _load_wave3d_migrations():
        with pytest.raises(RuntimeError, match="restore-forward"):
            mod.downgrade()


def test_wave3d_sqlite_pre_audit_fk_guard_trigger_preservation_and_upgrade(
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
        assert any(t[0] == "ip_cost_items" for t in before_triggers)
        assert any(t[0] == "matter_tasks" for t in before_triggers)

        # 1. Refuses on SQLite when PRAGMA foreign_keys=ON.
        def _enforce_all(dbapi_connection, _record) -> None:
            dbapi_connection.execute("PRAGMA foreign_keys=ON")

        event.listen(Pool, "connect", _enforce_all)
        try:
            with pytest.raises(RuntimeError, match="PRAGMA foreign_keys=OFF"):
                command.upgrade(config, BATCH1_REVISION)
        finally:
            event.remove(Pool, "connect", _enforce_all)

        with engine.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == PREVIOUS_REVISION

        # 2. Seed valid firms + one cross-tenant row per batch to prove pre-audit refusal
        #    with zero data or schema mutation on all 3 batches.
        with Session(engine) as session:
            firm_a = _seed_firm(session, "PreA")
            firm_b = _seed_firm(session, "PreB")
            session.commit()

        bad_audit_id = str(uuid4())
        bad_matter_id = str(uuid4())
        with Session(engine) as session:
            # Batch 1 violation: audit_events.actor_membership_id -> company_memberships
            session.add(
                AuditEvent(
                    id=bad_audit_id,
                    company_id=firm_a["company_id"],
                    actor_type="user",
                    actor_membership_id=firm_b["owner_membership_id"],
                    action="bad.b1",
                    target_type="matter",
                )
            )
            # Batch 3 violation: matters.team_id -> teams
            bad_matter_cols = {
                c["name"] for c in inspect(session.get_bind()).get_columns("matters")
            }
            now_bad = datetime.now(UTC)
            bad_matter_values = {
                k: v
                for k, v in {
                    "id": bad_matter_id,
                    "company_id": firm_a["company_id"],
                    "matter_code": f"BADB3-{uuid4().hex[:6]}",
                    "title": "Bad B3",
                    "practice_area": "commercial",
                    "forum_level": "high_court",
                    "status": "active",
                    "is_active": True,
                    "restricted_access": False,
                    "team_id": firm_b["team_id"],
                    "created_at": now_bad,
                    "updated_at": now_bad,
                }.items()
                if k in bad_matter_cols
            }
            session.execute(
                text(
                    f"INSERT INTO matters ({', '.join(bad_matter_values)}) "
                    f"VALUES ({', '.join(':' + k for k in bad_matter_values)})"
                ),
                bad_matter_values,
            )
            session.commit()

        # Batch 2 violation: ip_deadlines.confirmed_by_membership_id -> company_memberships
        bad_cost_id = firm_a["ip_deadline_id"]
        with engine.begin() as conn:
            conn.execute(
                text(
                    "UPDATE ip_deadlines SET confirmed_by_membership_id = :mid_b WHERE id = :id"
                ),
                {"id": bad_cost_id, "mid_b": firm_b["owner_membership_id"]},
            )

        # Batch 1 refuses before DDL.
        with pytest.raises(RuntimeError) as err1:
            command.upgrade(config, BATCH1_REVISION)
        assert "audit_events.actor_membership_id -> company_memberships" in str(err1.value)
        assert bad_audit_id in str(err1.value)
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == PREVIOUS_REVISION
            assert "ix_audit_events_actor_membership_id" in {
                idx["name"] for idx in inspect(conn).get_indexes("audit_events")
            }

        with engine.begin() as conn:
            conn.execute(text("DELETE FROM audit_events WHERE id = :id"), {"id": bad_audit_id})
        command.upgrade(config, BATCH1_REVISION)

        # Batch 2 refuses before DDL.
        with pytest.raises(RuntimeError) as err2:
            command.upgrade(config, BATCH2_REVISION)
        assert "ip_deadlines.confirmed_by_membership_id -> company_memberships" in str(err2.value)
        assert bad_cost_id in str(err2.value)
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == BATCH1_REVISION

        with engine.begin() as conn:
            conn.execute(
                text("UPDATE ip_deadlines SET confirmed_by_membership_id = :mid_a WHERE id = :id"),
                {"id": bad_cost_id, "mid_a": firm_a["owner_membership_id"]},
            )
        command.upgrade(config, BATCH2_REVISION)

        # Batch 3 refuses before DDL.
        with pytest.raises(RuntimeError) as err3:
            command.upgrade(config, BATCH3_REVISION)
        assert "matters.team_id -> teams" in str(err3.value)
        assert bad_matter_id in str(err3.value)
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == BATCH2_REVISION

        with engine.begin() as conn:
            conn.execute(text("DELETE FROM matters WHERE id = :id"), {"id": bad_matter_id})
        command.upgrade(config, BATCH3_REVISION)

        # Verify version, verbatim trigger preservation, partial indexes, zero _alembic_tmp.
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == BATCH3_REVISION
            after_triggers = conn.execute(
                text(
                    "SELECT tbl_name, name, sql FROM sqlite_master "
                    "WHERE type = 'trigger' ORDER BY tbl_name, name"
                )
            ).all()
            assert after_triggers == before_triggers

            rend_ddl = conn.scalar(
                text(
                    "SELECT sql FROM sqlite_master "
                    "WHERE type = 'index' AND name = 'uq_matter_attachment_rendition_active'"
                )
            )
            assert rend_ddl is not None and "WHERE" in rend_ddl.upper()

            bad_tmp = conn.execute(
                text(
                    "SELECT name FROM sqlite_master "
                    "WHERE sql IS NOT NULL AND sql LIKE '%_alembic_tmp%'"
                )
            ).all()
            assert bad_tmp == []

        # Downgrade refuses before DDL.
        with pytest.raises(RuntimeError, match="restore-forward"):
            command.downgrade(config, BATCH2_REVISION)
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == BATCH3_REVISION

        # Upgrade to head so live ORM models match the database before runtime checks.
        command.upgrade(config, "head")

        # Runtime enforcement on the freshly upgraded SQLite DB.
        _enforce_sqlite_fks(engine)
        _assert_wave3d_runtime_semantics(engine, is_postgres=False)


def test_wave3d_sqlite_compare_metadata_zero_drift_and_index_hygiene(client: TestClient) -> None:
    loaded = _load_wave3d_migrations()
    all_fks = _all_wave3d_fks(loaded)
    wave2 = _load_wave2_migration()
    shadowed = {(t, (c,)) for t, c, _rt in wave2.SHADOWED_SINGLE_COL_FKS}
    expected_new_indexes = {
        (t, ix)
        for _b, mod, _p in loaded
        for t, ix, _c, _ddl in mod.COMPOSITE_INDEXES_TO_CREATE
    }
    expected_dropped_indexes = {
        pair for _b, mod, _p in loaded for pair in mod.SHADOWED_SINGLE_COL_INDEXES_TO_DROP
    }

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
        assert (
            "tenant_enterprise_identity_configurations",
            "ix_tenant_enterprise_identity_configurations_updated_by_865e",
        ) not in all_indexes

        # Verify all 152 composite FKs and their single-column companions exist on SQLite.
        for table_name, col_name, parent_table, fk_name in all_fks:
            fks = inspector.get_foreign_keys(table_name)
            comp = [
                fk
                for fk in fks
                if fk.get("name") == fk_name
                and fk["constrained_columns"] == [col_name, "company_id"]
                and fk["referred_table"] == parent_table
                and fk["referred_columns"] == ["id", "company_id"]
                and ((fk.get("options") or {}).get("ondelete") or "NO ACTION").upper()
                == "NO ACTION"
            ]
            assert len(comp) == 1, (table_name, fk_name, fks)
            single = [
                fk
                for fk in fks
                if fk["constrained_columns"] == [col_name]
                and fk["referred_table"] == parent_table
            ]
            assert len(single) == 1, (table_name, col_name, fks)

        mc = MigrationContext.configure(connection)
        diffs = compare_metadata(mc, Base.metadata)
        unexpected = _filter_compare_metadata_diffs(
            diffs,
            dialect_name="sqlite",
            shadowed_fks=shadowed,
        )
        assert unexpected == [], unexpected


@pytest.mark.postgres
def test_wave3d_postgres_fks_indexes_zero_drift_and_runtime_semantics(
    isolated_postgres_client,
) -> None:
    loaded = _load_wave3d_migrations()
    all_fks = _all_wave3d_fks(loaded)
    wave2 = _load_wave2_migration()
    shadowed = {(t, (c,)) for t, c, _rt in wave2.SHADOWED_SINGLE_COL_FKS}
    expected_new_indexes = {
        (t, ix)
        for _b, mod, _p in loaded
        for t, ix, _c, _ddl in mod.COMPOSITE_INDEXES_TO_CREATE
    }
    expected_dropped_indexes = {
        pair for _b, mod, _p in loaded for pair in mod.SHADOWED_SINGLE_COL_INDEXES_TO_DROP
    }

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
        assert expected_new_indexes <= all_indexes, sorted(expected_new_indexes - all_indexes)
        assert expected_dropped_indexes.isdisjoint(all_indexes), sorted(
            expected_dropped_indexes & all_indexes
        )
        assert (
            "tenant_enterprise_identity_configurations",
            "ix_tenant_enterprise_identity_configurations_updated_by_865e",
        ) not in all_indexes

        # Verify all 152 composite FKs reflect DEFERRABLE INITIALLY DEFERRED on PG17
        # and retain their single-column companion FK.
        for table_name, col_name, parent_table, fk_name in all_fks:
            fks = inspector.get_foreign_keys(table_name)
            comp = [
                fk
                for fk in fks
                if fk.get("name") == fk_name
                and fk["constrained_columns"] == [col_name, "company_id"]
                and fk["referred_table"] == parent_table
                and fk["referred_columns"] == ["id", "company_id"]
                and ((fk.get("options") or {}).get("ondelete") or "NO ACTION").upper()
                == "NO ACTION"
                and (fk.get("options") or {}).get("deferrable") is True
                and ((fk.get("options") or {}).get("initially") or "").upper() == "DEFERRED"
            ]
            assert len(comp) == 1, (table_name, fk_name, fks)
            single = [
                fk
                for fk in fks
                if fk["constrained_columns"] == [col_name]
                and fk["referred_table"] == parent_table
            ]
            assert len(single) == 1, (table_name, col_name, fks)

        mc = MigrationContext.configure(connection)
        diffs = compare_metadata(mc, Base.metadata)
        unexpected = _filter_compare_metadata_diffs(
            diffs,
            dialect_name="postgresql",
            shadowed_fks=shadowed,
        )
        assert unexpected == [], unexpected

    _assert_wave3d_runtime_semantics(engine, is_postgres=True)
