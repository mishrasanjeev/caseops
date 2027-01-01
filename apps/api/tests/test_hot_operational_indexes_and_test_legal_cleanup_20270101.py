"""Tests for 20270101_0001 hot composite indexes and test-legal synthetic cleanup."""

from __future__ import annotations

import json
import os
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from caseops_api.db.models import (
    AsyncAiJob,
    BillingSubscription,
    BillingUsageAttribution,
    Client,
    ClientKycDocument,
    Company,
    CompanyMembership,
    CompanyNotice,
    Contract,
    ContractAttachment,
    Draft,
    IpDocketRecord,
    LegalUpdateAlert,
    Matter,
    MatterAttachment,
    MatterClientAssignment,
    MatterComplianceItem,
    MatterCourtOrder,
    MatterDeadline,
    MatterHearing,
    MatterInvoice,
    MatterTask,
    ModelRun,
    NotificationDeliveryIntent,
    TrackedCase,
    TrackedCaseBookmark,
    TrackedCaseUpdate,
    User,
)
from caseops_api.db.session import get_session_factory
from caseops_api.scripts import cleanup_test_legal_synthetic_data
from caseops_api.services.document_storage import resolve_storage_path

_EXPECTED_NEW_INDEXES: tuple[tuple[str, str], ...] = (
    ("matters", "ix_matters_company_updated_id"),
    ("matters", "ix_matters_company_active_next_hearing"),
    ("matter_hearings", "ix_matter_hearings_company_hearing_on"),
    ("matter_hearings", "ix_matter_hearings_company_status_hearing_on"),
    ("matter_hearings", "ix_matter_hearings_matter_hearing_on"),
    ("matter_tasks", "ix_matter_tasks_company_status_due"),
    ("matter_tasks", "ix_matter_tasks_company_due"),
    ("matter_tasks", "ix_matter_tasks_matter_status_due"),
    ("matter_deadlines", "ix_matter_deadlines_company_status_due"),
    ("matter_deadlines", "ix_matter_deadlines_company_due"),
    ("drafts", "ix_drafts_company_status_updated"),
    ("drafts", "ix_drafts_company_updated"),
    ("matter_invoices", "ix_matter_invoices_company_status_due"),
    ("company_notices", "ix_company_notices_company_created"),
    ("company_notices", "ix_company_notices_company_status_reply_due"),
    ("matter_attachments", "ix_matter_attachments_matter_created_id"),
    ("matter_court_orders", "ix_matter_court_orders_matter_order_date"),
    ("tracked_cases", "ix_tracked_cases_company_next_hearing"),
    ("tracked_cases", "ix_tracked_cases_company_norm_cnr"),
    ("tracked_cases", "ix_tracked_cases_company_freshness_refresh"),
    ("tracked_case_bookmarks", "ix_tracked_case_bookmarks_company_archived_updated"),
    ("tracked_case_updates", "ix_tracked_case_updates_company_order_date"),
    ("matter_compliance_items", "ix_matter_compliance_items_company_status_due"),
    ("legal_update_alerts", "ix_legal_update_alerts_company_read_created"),
    ("notification_delivery_intents", "ix_notification_delivery_intents_status_attempt"),
    ("model_runs", "ix_model_runs_company_created"),
    ("billing_usage_attribution", "ix_billing_usage_attribution_company_created"),
    ("billing_subscriptions", "ix_billing_subscriptions_company_created"),
)

_EXPECTED_DROPPED_REDUNDANT_INDEXES: tuple[tuple[str, str], ...] = (
    ("matter_hearings", "ix_matter_hearings_company_id"),
    ("matter_tasks", "ix_matter_tasks_company_id"),
    ("matter_deadlines", "ix_matter_deadlines_company_id"),
    ("company_notices", "ix_company_notices_company_id"),
    ("matter_attachments", "ix_matter_attachments_matter_id"),
    ("matter_court_orders", "ix_matter_court_orders_matter_id"),
    ("tracked_case_updates", "ix_tracked_case_updates_company_id"),
    ("matter_compliance_items", "ix_matter_compliance_items_company_id"),
    ("legal_update_alerts", "ix_legal_update_alerts_company_id"),
    ("notification_delivery_intents", "ix_notification_delivery_intents_status"),
    ("model_runs", "ix_model_runs_company_id"),
    ("billing_usage_attribution", "ix_billing_usage_attribution_company_id"),
    ("billing_subscriptions", "ix_billing_subscriptions_company_id"),
)


def test_sqlite_schema_has_all_28_composite_indexes_and_drops_13_redundant_indexes(
    client: TestClient,
) -> None:
    del client
    with get_session_factory()() as session:
        insp = sa.inspect(session.get_bind())
        by_table: dict[str, set[str]] = {}
        for table_name, _ in _EXPECTED_NEW_INDEXES + _EXPECTED_DROPPED_REDUNDANT_INDEXES:
            if table_name not in by_table:
                by_table[table_name] = {
                    str(idx["name"]) for idx in insp.get_indexes(table_name) if idx.get("name")
                }

    for table_name, index_name in _EXPECTED_NEW_INDEXES:
        assert index_name in by_table[table_name], (
            f"Missing composite index {index_name} on {table_name}"
        )
    for table_name, index_name in _EXPECTED_DROPPED_REDUNDANT_INDEXES:
        assert index_name not in by_table[table_name], (
            f"Redundant single-column index {index_name} still present on {table_name}"
        )


def test_postgres_hot_composite_indexes_present_valid_and_used_by_planner() -> None:
    pg_url = os.environ.get("CASEOPS_POSTGRES_TEST_URL", "").strip()
    if not pg_url:
        pytest.skip("CASEOPS_POSTGRES_TEST_URL not configured")

    engine = sa.create_engine(pg_url)
    try:
        with engine.connect() as conn:
            rows = conn.execute(
                sa.text(
                    "SELECT t.relname, i.relname, ix.indisvalid AND ix.indisready "
                    "FROM pg_index ix "
                    "JOIN pg_class t ON t.oid = ix.indrelid "
                    "JOIN pg_class i ON i.oid = ix.indexrelid "
                    "JOIN pg_namespace n ON n.oid = t.relnamespace "
                    "WHERE n.nspname = current_schema()"
                )
            ).all()
            pg_idx = {(str(t), str(i)): bool(ok) for t, i, ok in rows}

            for table_name, index_name in _EXPECTED_NEW_INDEXES:
                assert pg_idx.get((table_name, index_name)) is True, (
                    f"Missing or invalid PG index {table_name}.{index_name}"
                )
            for table_name, index_name in _EXPECTED_DROPPED_REDUNDANT_INDEXES:
                assert (table_name, index_name) not in pg_idx, (
                    f"Redundant PG index still present: {table_name}.{index_name}"
                )

            # Force index preference (empty tables otherwise Seq Scan) to verify
            # PostgreSQL planner legally matches every key composite index predicate/sort.
            conn.execute(sa.text("SET LOCAL enable_seqscan = off"))
            plan_checks: list[tuple[str, str, dict[str, object], tuple[str, ...]]] = [
                (
                    "matters_updated",
                    "EXPLAIN SELECT id FROM matters WHERE company_id = :c "
                    "ORDER BY updated_at DESC, id DESC LIMIT 20",
                    {"c": "00000000-0000-0000-0000-000000000001"},
                    ("ix_matters_company_updated_id",),
                ),
                (
                    "matters_next_hearing",
                    "EXPLAIN SELECT id FROM matters WHERE company_id = :c AND is_active = true "
                    "AND next_hearing_on >= :d ORDER BY next_hearing_on, matter_code, id LIMIT 20",
                    {"c": "00000000-0000-0000-0000-000000000001", "d": date(2027, 1, 1)},
                    ("ix_matters_company_active_next_hearing",),
                ),
                (
                    "matter_hearings_today",
                    "EXPLAIN SELECT id FROM matter_hearings WHERE company_id = :c "
                    "AND status = 'scheduled' AND hearing_on >= :d1 AND hearing_on <= :d2 "
                    "ORDER BY hearing_on ASC",
                    {
                        "c": "00000000-0000-0000-0000-000000000001",
                        "d1": date(2027, 1, 1),
                        "d2": date(2027, 1, 15),
                    },
                    (
                        "ix_matter_hearings_company_status_hearing_on",
                        "ix_matter_hearings_company_hearing_on",
                    ),
                ),
                (
                    "matter_tasks_calendar",
                    "EXPLAIN SELECT id FROM matter_tasks WHERE company_id = :c "
                    "AND due_on >= :d1 AND due_on <= :d2 ORDER BY due_on ASC",
                    {
                        "c": "00000000-0000-0000-0000-000000000001",
                        "d1": date(2027, 1, 1),
                        "d2": date(2027, 1, 31),
                    },
                    ("ix_matter_tasks_company_due",),
                ),
                (
                    "matter_deadlines_status",
                    "EXPLAIN SELECT id FROM matter_deadlines WHERE company_id = :c "
                    "AND status = 'open' AND due_on <= :d ORDER BY due_on ASC",
                    {"c": "00000000-0000-0000-0000-000000000001", "d": date(2027, 1, 15)},
                    (
                        "ix_matter_deadlines_company_status_due",
                        "ix_matter_deadlines_company_due",
                    ),
                ),
                (
                    "drafts_in_review",
                    "EXPLAIN SELECT id FROM drafts WHERE company_id = :c "
                    "AND status = 'in_review' ORDER BY updated_at DESC",
                    {"c": "00000000-0000-0000-0000-000000000001"},
                    ("ix_drafts_company_status_updated", "ix_drafts_company_updated"),
                ),
                (
                    "matter_invoices_overdue",
                    "EXPLAIN SELECT id FROM matter_invoices WHERE company_id = :c "
                    "AND status = 'issued' AND due_on < :d ORDER BY due_on ASC",
                    {"c": "00000000-0000-0000-0000-000000000001", "d": date(2027, 1, 1)},
                    ("ix_matter_invoices_company_status_due",),
                ),
                (
                    "company_notices_list",
                    "EXPLAIN SELECT id FROM company_notices WHERE company_id = :c "
                    "ORDER BY created_at ASC, id ASC LIMIT 50",
                    {"c": "00000000-0000-0000-0000-000000000001"},
                    ("ix_company_notices_company_created",),
                ),
                (
                    "tracked_cases_cnr",
                    "EXPLAIN SELECT id FROM tracked_cases WHERE company_id = :c "
                    "AND normalized_cnr_number >= 'DLHC010000002019' "
                    "AND normalized_cnr_number < 'DLHC020000002019' "
                    "ORDER BY normalized_cnr_number LIMIT 10",
                    {"c": "00000000-0000-0000-0000-000000000001"},
                    ("ix_tracked_cases_company_norm_cnr",),
                ),
                (
                    "notif_intents_worker",
                    "EXPLAIN SELECT id FROM notification_delivery_intents "
                    "WHERE status = 'queued' AND next_attempt_at <= :ts "
                    "ORDER BY created_at, id LIMIT 25",
                    {"ts": datetime.now(UTC)},
                    ("ix_notification_delivery_intents_status_attempt",),
                ),
            ]
            for label, sql, params, expected_idxs in plan_checks:
                plan = "\n".join(r[0] for r in conn.execute(sa.text(sql), params).all())
                assert any(idx in plan for idx in expected_idxs), (
                    f"[{label}] Expected one of {expected_idxs} in plan:\n{plan}"
                )
    finally:
        engine.dispose()


def _seed_test_legal_and_customer_workspace(client: TestClient) -> dict[str, object]:
    del client
    now = datetime.now(UTC)
    old_ts = now - timedelta(days=3)

    with get_session_factory()() as session:
        tl = Company(
            id=str(uuid4()),
            name="Test Legal LLP",
            slug="test-legal",
            tenant_key="test-legal",
            company_type="law_firm",
            is_active=True,
        )
        cust = Company(
            id=str(uuid4()),
            name="Real Customer Firm",
            slug="real-customer-firm",
            tenant_key="real-customer-firm",
            company_type="law_firm",
            is_active=True,
        )
        u_tl = User(
            id=str(uuid4()),
            email="ram@testfirm.com",
            full_name="Ram Tester",
            password_hash="not-used",
            is_active=True,
        )
        u_cust = User(
            id=str(uuid4()),
            email="owner@customer.example",
            full_name="Customer Owner",
            password_hash="not-used",
            is_active=True,
        )
        m_tl = CompanyMembership(
            id=str(uuid4()),
            company_id=tl.id,
            user_id=u_tl.id,
            role="owner",
            is_active=True,
        )
        m_cust = CompanyMembership(
            id=str(uuid4()),
            company_id=cust.id,
            user_id=u_cust.id,
            role="owner",
            is_active=True,
        )
        session.add_all([tl, cust, u_tl, u_cust, m_tl, m_cust])
        session.flush()

        # --- IP dockets: 2 synthetic (must delete) + 1 real 4009154 (must preserve) ---
        d_ip18 = IpDocketRecord(
            id=str(uuid4()),
            company_id=tl.id,
            record_type="trademark",
            title="IP18 20270101-080258-618fc6 missing 00",
            status="draft",
            is_active=True,
            created_by_membership_id=m_tl.id,
        )
        d_foreign = IpDocketRecord(
            id=str(uuid4()),
            company_id=tl.id,
            record_type="trademark",
            title="PINE LABS foreign filing 20270101-082131-7",
            status="ready",
            is_active=True,
            created_by_membership_id=m_tl.id,
        )
        d_real = IpDocketRecord(
            id=str(uuid4()),
            company_id=tl.id,
            record_type="trademark",
            title="PINE LABS",
            primary_identifier="4009154",
            status="draft",
            is_active=True,
            created_by_membership_id=m_tl.id,
        )
        # Sibling customer docket with same synthetic title MUST never be touched
        d_cust = IpDocketRecord(
            id=str(uuid4()),
            company_id=cust.id,
            record_type="trademark",
            title="IP18 20270101-080258-618fc6 missing 00",
            status="draft",
            is_active=True,
            created_by_membership_id=m_cust.id,
        )
        session.add_all([d_ip18, d_foreign, d_real, d_cust])

        # --- Matters ---
        # 1. Synthetic disposed matter (MUST delete + its attachment file)
        m_synth_disp = Matter(
            id=str(uuid4()),
            company_id=tl.id,
            title="Row2 QA upcoming listing",
            matter_code="QA-R2U-20270101-01",
            status="disposed",
            is_active=False,
            practice_area="litigation",
            forum_level="high_court",
        )
        # 2. Active synthetic-looking matter (MUST preserve because it is NOT disposed)
        m_synth_active = Matter(
            id=str(uuid4()),
            company_id=tl.id,
            title="Active QA workflow matter",
            matter_code="QA-ACTIVE-01",
            status="active",
            is_active=True,
            practice_area="litigation",
            forum_level="high_court",
        )
        # 3. Pinned Batch3 matter EVEN IF disposed with synthetic code (MUST preserve)
        pinned_mid = next(iter(cleanup_test_legal_synthetic_data.PINNED_MATTER_IDS))
        m_pinned = Matter(
            id=pinned_mid,
            company_id=tl.id,
            title="Pinned Batch3 retained matter",
            matter_code="QA-PINNED-BATCH3",
            status="disposed",
            is_active=False,
            practice_area="litigation",
            forum_level="high_court",
        )
        # 4. Matter holding reported invoice INVR-2026-028 EVEN IF disposed (MUST preserve)
        m_inv = Matter(
            id=str(uuid4()),
            company_id=tl.id,
            title="Reported invoice matter",
            matter_code="QA-INV-028",
            status="disposed",
            is_active=False,
            practice_area="litigation",
            forum_level="high_court",
        )
        # 5. Real non-synthetic disposed matter (MUST preserve)
        m_real_disp = Matter(
            id=str(uuid4()),
            company_id=tl.id,
            title="Acme v Beta Final Decree",
            matter_code="MAT-REAL-2026-09",
            status="disposed",
            is_active=False,
            practice_area="litigation",
            forum_level="high_court",
        )
        session.add_all([m_synth_disp, m_synth_active, m_pinned, m_inv, m_real_disp])
        session.flush()

        inv_pinned = MatterInvoice(
            id=str(uuid4()),
            company_id=tl.id,
            matter_id=m_inv.id,
            invoice_number="INVR-2026-028",
            issued_on=date(2026, 10, 1),
            client_name="Acme",
            status="issued",
            currency="INR",
            subtotal_amount_minor=100000,
            tax_amount_minor=18000,
            total_amount_minor=118000,
            amount_received_minor=0,
            balance_due_minor=118000,
        )
        session.add(inv_pinned)

        # Stored document on synthetic disposed matter (MUST hard-delete DB row + file)
        synth_key = f"{tl.id}/matters/{m_synth_disp.id}/synth-doc.pdf"
        synth_path = resolve_storage_path(synth_key)
        synth_path.parent.mkdir(parents=True, exist_ok=True)
        synth_path.write_bytes(b"%PDF-1.4 synthetic\n")
        att_synth = MatterAttachment(
            id=str(uuid4()),
            matter_id=m_synth_disp.id,
            original_filename="synth-doc.pdf",
            storage_key=synth_key,
            content_type="application/pdf",
            size_bytes=19,
            sha256_hex="a" * 64,
        )
        real_key = f"{tl.id}/matters/{m_real_disp.id}/real-doc.pdf"
        real_path = resolve_storage_path(real_key)
        real_path.parent.mkdir(parents=True, exist_ok=True)
        real_path.write_bytes(b"%PDF-1.4 real\n")
        att_real = MatterAttachment(
            id=str(uuid4()),
            matter_id=m_real_disp.id,
            original_filename="real-doc.pdf",
            storage_key=real_key,
            content_type="application/pdf",
            size_bytes=14,
            sha256_hex="b" * 64,
        )
        session.add_all([att_synth, att_real])

        # --- Notices ---
        n_synth = CompanyNotice(
            id=str(uuid4()),
            company_id=tl.id,
            created_by_membership_id=m_tl.id,
            direction="sent",
            subject="N1008-mycoavve-6068f71b-1280 standalone",
            status="Open",
            currency="INR",
        )
        n_real = CompanyNotice(
            id=str(uuid4()),
            company_id=tl.id,
            created_by_membership_id=m_tl.id,
            direction="sent",
            subject="Statutory Demand Notice under Section 138 NI Act",
            status="Open",
            currency="INR",
        )
        session.add_all([n_synth, n_real])

        # --- Contracts ---
        c_synth = Contract(
            id=str(uuid4()),
            company_id=tl.id,
            title="Contract AI source QA 8db7bfb4",
            contract_code="CAI-8db7bfb4",
            contract_type="agreement",
            status="under_review",
        )
        c_pinned = Contract(
            id=next(iter(cleanup_test_legal_synthetic_data.PINNED_CONTRACT_IDS)),
            company_id=tl.id,
            title="Pinned Batch5 Contract",
            contract_code="CAI-12345678",
            contract_type="agreement",
            status="under_review",
        )
        c_real = Contract(
            id=str(uuid4()),
            company_id=tl.id,
            title="Master Service Agreement with Acme India Pvt Ltd",
            contract_code="MSA-ACME-2026-001",
            contract_type="agreement",
            status="draft",
        )
        session.add_all([c_synth, c_pinned, c_real])

        # --- Clients ---
        cl_synth = Client(
            id=str(uuid4()),
            company_id=tl.id,
            name="Nov27 KYC Client 20270101-123456",
            client_type="company",
            is_active=False,
        )
        cl_pinned = Client(
            id=next(iter(cleanup_test_legal_synthetic_data.PINNED_CLIENT_IDS)),
            company_id=tl.id,
            name="Nov27 KYC Pinned Client",
            client_type="company",
            is_active=True,
        )
        cl_real = Client(
            id=str(uuid4()),
            company_id=tl.id,
            name="Acme Industries Pvt Ltd",
            client_type="company",
            is_active=True,
        )
        session.add_all([cl_synth, cl_pinned, cl_real])
        session.flush()
        session.add(
            ClientKycDocument(
                id=str(uuid4()),
                company_id=tl.id,
                client_id=cl_synth.id,
                document_type="pan",
                original_filename="kyc.pdf",
                storage_key=f"{tl.id}/kyc/synth-kyc.pdf",
                content_type="application/pdf",
                size_bytes=12,
                sha256_hex="c" * 64,
                uploaded_by_membership_id=m_tl.id,
            )
        )
        session.add(
            MatterClientAssignment(
                id=str(uuid4()),
                matter_id=m_real_disp.id,
                client_id=cl_real.id,
            )
        )

        # --- Stale async AI job (older than 24h) + fresh active job ---
        j_stale = AsyncAiJob(
            id=str(uuid4()),
            company_id=tl.id,
            created_by_membership_id=m_tl.id,
            kind="recommendation_generate",
            status="completed",
            dedupe_key=f"stale-{uuid4().hex}",
            created_at=old_ts,
            updated_at=old_ts,
        )
        j_fresh = AsyncAiJob(
            id=str(uuid4()),
            company_id=tl.id,
            created_by_membership_id=m_tl.id,
            kind="recommendation_generate",
            status="completed",
            dedupe_key=f"fresh-{uuid4().hex}",
            created_at=now,
            updated_at=now,
        )
        session.add_all([j_stale, j_fresh])

        # Verify unused ORM imports stay referenced for type/schema parity
        assert all(
            cls is not None
            for cls in (
                BillingSubscription,
                BillingUsageAttribution,
                ContractAttachment,
                Draft,
                LegalUpdateAlert,
                MatterComplianceItem,
                MatterCourtOrder,
                MatterDeadline,
                MatterHearing,
                MatterTask,
                ModelRun,
                NotificationDeliveryIntent,
                TrackedCase,
                TrackedCaseBookmark,
                TrackedCaseUpdate,
            )
        )

        session.commit()
        return {
            "tl_id": tl.id,
            "cust_id": cust.id,
            "d_real_id": d_real.id,
            "d_cust_id": d_cust.id,
            "m_synth_active_id": m_synth_active.id,
            "m_pinned_id": m_pinned.id,
            "m_inv_id": m_inv.id,
            "m_real_disp_id": m_real_disp.id,
            "n_real_id": n_real.id,
            "c_pinned_id": c_pinned.id,
            "c_real_id": c_real.id,
            "cl_pinned_id": cl_pinned.id,
            "cl_real_id": cl_real.id,
            "j_fresh_id": j_fresh.id,
            "synth_key": synth_key,
            "real_key": real_key,
        }


def test_test_legal_cleanup_refuses_other_tenants_and_missing_confirm(
    client: TestClient,
    capsys: pytest.CaptureFixture[str],
) -> None:
    seeded = _seed_test_legal_and_customer_workspace(client)

    # 1. Refuses non-test-legal slug (customer or QA bot).
    assert (
        cleanup_test_legal_synthetic_data.main(
            [
                "--slug",
                "real-customer-firm",
                "--execute",
                "--confirm-test-legal-synthetic-purge",
            ]
        )
        == 2
    )
    assert (
        cleanup_test_legal_synthetic_data.main(
            ["--slug", "caseops-qa", "--execute", "--confirm-test-legal-synthetic-purge"]
        )
        == 2
    )
    # 2. Refuses non-test-legal company ID even when --slug is default.
    assert (
        cleanup_test_legal_synthetic_data.main(
            [
                "--company-id",
                str(seeded["cust_id"]),
                "--execute",
                "--confirm-test-legal-synthetic-purge",
            ]
        )
        == 2
    )
    # 3. Refuses --execute without --confirm-test-legal-synthetic-purge.
    assert cleanup_test_legal_synthetic_data.main(["--slug", "test-legal", "--execute"]) == 2

    # 4. Dry-run succeeds with 0 mutations.
    capsys.readouterr()
    assert cleanup_test_legal_synthetic_data.main(["--slug", "test-legal"]) == 0
    out = capsys.readouterr().out
    payload = json.loads(out.split("CASEOPS_TEST_LEGAL_SYNTHETIC_CLEANUP ", 1)[1])
    assert payload["mode"] == "dry_run"
    before = payload["company"]["before"]
    assert before["ip_dockets_total"] == 3
    assert before["synthetic_ip_dockets_targeted"] == 2
    assert before["matters_total"] == 5
    assert before["synthetic_disposed_matters_targeted"] == 1
    assert before["synthetic_notices_targeted"] == 1
    assert before["synthetic_contracts_targeted"] == 1
    assert before["synthetic_clients_targeted"] == 1
    assert before["stale_ai_async_jobs_targeted"] == 1


def test_test_legal_cleanup_purges_only_synthetic_leftovers_and_preserves_all_pinned_fixtures(
    client: TestClient,
    capsys: pytest.CaptureFixture[str],
) -> None:
    seeded = _seed_test_legal_and_customer_workspace(client)
    synth_file = resolve_storage_path(str(seeded["synth_key"]))
    real_file = resolve_storage_path(str(seeded["real_key"]))
    assert synth_file.exists()
    assert real_file.exists()

    rc = cleanup_test_legal_synthetic_data.main(
        ["--slug", "test-legal", "--execute", "--confirm-test-legal-synthetic-purge"]
    )
    assert rc == 0
    out = capsys.readouterr().out
    payload = json.loads(out.split("CASEOPS_TEST_LEGAL_SYNTHETIC_CLEANUP ", 1)[1])
    report = payload["company"]
    assert report["mode"] == "executed"
    assert report["deleted"]["synthetic_ip_dockets"] == 2
    assert report["deleted"]["synthetic_disposed_matters"] == 1
    assert report["deleted"]["synthetic_matter_attachments"] == 1
    assert report["deleted"]["synthetic_notices"] == 1
    assert report["deleted"]["synthetic_contracts"] == 1
    assert report["deleted"]["synthetic_clients"] == 1
    assert report["deleted"]["stale_ai_async_jobs"] == 1
    assert report["after"]["ip_dockets_total"] == 1
    assert report["after"]["matters_total"] == 4
    assert report["after"]["notices_total"] == 1
    assert report["after"]["contracts_total"] == 2
    assert report["after"]["clients_total"] == 2

    # Stored file of synthetic disposed matter is deleted; real matter file survives!
    assert not synth_file.exists()
    assert real_file.exists()

    # Every pinned fixture, real record, and sibling customer record is untouched!
    with get_session_factory()() as session:
        assert session.get(IpDocketRecord, str(seeded["d_real_id"])) is not None
        assert session.get(IpDocketRecord, str(seeded["d_cust_id"])) is not None
        assert session.get(Matter, str(seeded["m_synth_active_id"])) is not None
        assert session.get(Matter, str(seeded["m_pinned_id"])) is not None
        assert session.get(Matter, str(seeded["m_inv_id"])) is not None
        assert session.get(Matter, str(seeded["m_real_disp_id"])) is not None
        assert session.get(CompanyNotice, str(seeded["n_real_id"])) is not None
        assert session.get(Contract, str(seeded["c_pinned_id"])) is not None
        assert session.get(Contract, str(seeded["c_real_id"])) is not None
        assert session.get(Client, str(seeded["cl_pinned_id"])) is not None
        assert session.get(Client, str(seeded["cl_real_id"])) is not None
        assert session.get(AsyncAiJob, str(seeded["j_fresh_id"])) is not None
