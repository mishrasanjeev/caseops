"""Wave 4A contract tests for the CI ``raiseload("*")`` / accidental lazy-load guard.

Verifies:
1. Negative controls: bare ``select(Matter)`` -> ``matter.court_orders`` and bare
   ``select(CompanyMembership)`` -> ``membership.company`` raise immediately
   under ``forbid_lazy_loads()``.
2. Defense-in-depth tripwire: accessing an unloaded relationship on an object
   already sitting in the session identity map BEFORE entering
   ``forbid_lazy_loads()`` raises ``AssertionError`` via ``_lazy_loaded_from``.
3. Positive controls: explicit ``selectinload(...)`` / ``joinedload(...)``,
   aggregates/scalars, Core ``select(Table)``, and nested guard contexts succeed.
4. Core hot read endpoints under ``strict_raiseload`` against richly seeded
   multi-child workspace data (tasks, notes, hearings, deadlines, notice
   attachments, time entries, invoices + line items + payment attempts, court
   orders, tags, activity events, cause list entries, court sync runs & jobs,
   clients, IP documents/portfolio, notices, audit events, work queue,
   contracts) on both SQLite and PostgreSQL (``@pytest.mark.postgres``).
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.exc import InvalidRequestError
from sqlalchemy.orm import joinedload, selectinload

from caseops_api.db.models import (
    AuditEvent,
    Client,
    CompanyMembership,
    CompanyNotice,
    CompanyNoticeMatterLink,
    Contract,
    IpDocument,
    IpDocumentTaxonomyEntry,
    Matter,
    MatterActivity,
    MatterAttachment,
    MatterCauseListEntry,
    MatterClientAssignment,
    MatterCourtOrder,
    MatterCourtSyncJob,
    MatterCourtSyncRun,
    MatterDeadline,
    MatterHearing,
    MatterInvoice,
    MatterInvoiceLineItem,
    MatterInvoicePaymentAttempt,
    MatterNote,
    MatterTag,
    MatterTagAssignment,
    MatterTask,
    MatterTimeEntry,
)
from caseops_api.db.session import get_session_factory
from tests.raiseload_guard import forbid_lazy_loads
from tests.test_auth_company import auth_headers
from tests.test_ip_portfolio_listing import _application, _asset, _docket


def _bootstrap_firm(client: TestClient, slug: str) -> dict:
    client.cookies.clear()
    response = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"Wave4 Firm {slug}",
            "company_slug": slug,
            "company_type": "law_firm",
            "owner_full_name": f"Owner {slug}",
            "owner_email": f"owner@{slug}.example",
            "owner_password": "Wave4OwnerPass123!",
        },
    )
    assert response.status_code == 200, response.text
    client.cookies.clear()
    return response.json()


def _seed_rich_workspace_data(client: TestClient, slug: str) -> dict[str, object]:
    """Seed a richly populated tenant covering every hot read serializer branch."""
    boot = _bootstrap_firm(client, slug)
    owner_token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    owner_mid = str(boot["membership"]["id"])

    # Create a second lawyer so assignee != responsible_lawyer paths are exercised.
    member_resp = client.post(
        "/api/companies/current/users",
        headers=auth_headers(owner_token),
        json={
            "full_name": "Associate Counsel",
            "email": f"associate@{slug}.example",
            "role": "member",
            "password": "Wave4MemberPass123!",
        },
    )
    assert member_resp.status_code == 200, member_resp.text
    associate_mid = str(member_resp.json()["membership_id"])

    today = date(2026, 12, 12)
    now = datetime(2026, 12, 12, 9, 0, 0, tzinfo=UTC)

    matter_resp = client.post(
        "/api/matters/",
        headers=auth_headers(owner_token),
        json={
            "title": "Wave4 Raiseload Master Suit",
            "matter_code": f"W4-{slug[:8].upper()}-001",
            "practice_area": "Commercial Litigation",
            "forum_level": "high_court",
            "status": "active",
            "assignee_membership_id": owner_mid,
            "responsible_lawyer_membership_id": associate_mid,
            "next_hearing_on": (today + timedelta(days=5)).isoformat(),
        },
    )
    assert matter_resp.status_code == 200, matter_resp.text
    matter_id = str(matter_resp.json()["id"])

    session_factory = get_session_factory()
    with session_factory() as session:
        # 1. Tasks (assigned + unassigned for matter-work-queue coverage)
        task_mine = MatterTask(
            company_id=company_id,
            matter_id=matter_id,
            created_by_membership_id=owner_mid,
            owner_membership_id=owner_mid,
            title="File written submissions",
            description="Prepare consolidated written arguments.",
            due_on=today + timedelta(days=2),
            status="todo",
            priority="high",
            created_at=now,
            updated_at=now,
        )
        task_unassigned = MatterTask(
            company_id=company_id,
            matter_id=matter_id,
            created_by_membership_id=owner_mid,
            owner_membership_id=None,
            title="Collect certified copy of interim order",
            due_on=today + timedelta(days=4),
            status="in_progress",
            priority="medium",
            created_at=now,
            updated_at=now,
        )
        session.add_all([task_mine, task_unassigned])

        # 2. Note
        note = MatterNote(
            matter_id=matter_id,
            author_membership_id=owner_mid,
            body="Bench indicated stay application will be heard next week.",
            created_at=now,
        )
        session.add(note)

        # 3. Hearing & Deadline
        hearing = MatterHearing(
            company_id=company_id,
            matter_id=matter_id,
            hearing_on=today + timedelta(days=5),
            forum_name="Delhi High Court",
            purpose="Arguments on interim stay",
            status="scheduled",
            created_at=now,
        )
        deadline = MatterDeadline(
            company_id=company_id,
            matter_id=matter_id,
            source="manual",
            kind="filing",
            title="Rejoinder affidavit filing",
            due_on=today + timedelta(days=3),
            status="open",
            created_at=now,
            updated_at=now,
        )
        session.add_all([hearing, deadline])
        session.flush()

        # 4. Court sync run, sync job, cause list entry, and court order (with interim/stay)
        sync_run = MatterCourtSyncRun(
            matter_id=matter_id,
            triggered_by_membership_id=owner_mid,
            source="delhi_high_court",
            status="completed",
            summary="Imported 1 cause list entry and 1 interim order",
            imported_cause_list_count=1,
            imported_order_count=1,
            started_at=now,
            completed_at=now,
        )
        session.add(sync_run)
        session.flush()

        sync_job = MatterCourtSyncJob(
            company_id=company_id,
            matter_id=matter_id,
            requested_by_membership_id=owner_mid,
            sync_run_id=sync_run.id,
            source="delhi_high_court",
            source_reference="CS(COMM)/101/2026",
            adapter_name="mock",
            status="completed",
            imported_cause_list_count=1,
            imported_order_count=1,
            queued_at=now,
            started_at=now,
            completed_at=now,
            updated_at=now,
        )
        cause_entry = MatterCauseListEntry(
            matter_id=matter_id,
            sync_run_id=sync_run.id,
            listing_date=today + timedelta(days=5),
            forum_name="Delhi High Court",
            bench_name="Court No. 12",
            courtroom="12",
            item_number="14",
            stage="Arguments",
            source="delhi_high_court",
            synced_at=now,
            created_at=now,
        )
        court_order = MatterCourtOrder(
            matter_id=matter_id,
            sync_run_id=sync_run.id,
            order_date=today - timedelta(days=1),
            title="Interim Stay Order",
            summary="Status quo granted pending next hearing.",
            order_text="Detailed interim stay order text.",
            source="delhi_high_court",
            order_kind="interim_order",
            is_interim_order=True,
            stay_status="granted",
            stay_effective_until=today + timedelta(days=30),
            synced_at=now,
            created_at=now,
        )
        session.add_all([sync_job, cause_entry, court_order])
        session.flush()

        # 5. Attachment (received legal notice with reply_due_on)
        attachment = MatterAttachment(
            matter_id=matter_id,
            uploaded_by_membership_id=owner_mid,
            original_filename="received-demand-notice.pdf",
            storage_key=f"test/{uuid4().hex}/received-demand-notice.pdf",
            content_type="application/pdf",
            size_bytes=4096,
            sha256_hex="a" * 64,
            processing_status="indexed",
            document_type="notice",
            notice_direction="received",
            notice_subject="Section 138 Statutory Demand Notice",
            notice_received_on=today - timedelta(days=2),
            notice_reply_due_on=today + timedelta(days=10),
            notice_reply_required=True,
            notice_reply_sent=False,
            notice_status="open",
            linked_court_order_id=court_order.id,
            hearing_id=hearing.id,
            created_at=now,
        )
        session.add(attachment)

        # 6. Time entry + Invoice + Line item + Payment attempt
        time_entry = MatterTimeEntry(
            matter_id=matter_id,
            author_membership_id=owner_mid,
            work_date=today - timedelta(days=1),
            description="Drafted interim stay application",
            duration_minutes=90,
            billable=True,
            rate_currency="INR",
            rate_amount_minor=1_500_000,
            total_amount_minor=2_250_000,
            created_at=now,
        )
        invoice = MatterInvoice(
            company_id=company_id,
            matter_id=matter_id,
            issued_by_membership_id=owner_mid,
            invoice_number=f"INV-{slug[:6].upper()}-001",
            client_name="Acme Legal Holdings",
            status="issued",
            currency="INR",
            subtotal_amount_minor=2_250_000,
            taxable_value_minor=2_250_000,
            total_amount_minor=2_250_000,
            balance_due_minor=2_250_000,
            issued_on=today,
            due_on=today + timedelta(days=15),
            created_at=now,
            updated_at=now,
        )
        session.add_all([time_entry, invoice])
        session.flush()

        line_item = MatterInvoiceLineItem(
            invoice_id=invoice.id,
            time_entry_id=time_entry.id,
            description="Interim stay drafting (1.5h)",
            duration_minutes=90,
            unit_rate_amount_minor=1_500_000,
            line_total_amount_minor=2_250_000,
            created_at=now,
        )
        payment_attempt = MatterInvoicePaymentAttempt(
            company_id=company_id,
            invoice_id=invoice.id,
            initiated_by_membership_id=owner_mid,
            provider="pine_labs",
            merchant_order_id=f"ORD-{uuid4().hex[:10]}",
            status="pending",
            amount_minor=2_250_000,
            currency="INR",
            created_at=now,
            updated_at=now,
        )
        session.add_all([line_item, payment_attempt])

        # 7. Tag + Tag Assignment + Activity Event
        tag = MatterTag(
            company_id=company_id,
            name="Urgent Stay",
            slug=f"urgent-stay-{uuid4().hex[:6]}",
            color_key="amber",
            created_at=now,
        )
        session.add(tag)
        session.flush()

        tag_assignment = MatterTagAssignment(
            company_id=company_id,
            matter_id=matter_id,
            tag_id=tag.id,
            created_at=now,
        )
        activity = MatterActivity(
            matter_id=matter_id,
            actor_membership_id=owner_mid,
            event_type="order_recorded",
            title="Interim stay order uploaded",
            detail="Linked to next hearing.",
            created_at=now,
        )
        session.add_all([tag_assignment, activity])

        # 8. Client + Matter link
        client_row = Client(
            company_id=company_id,
            name="Acme Legal Holdings Pvt Ltd",
            created_at=now,
            updated_at=now,
        )
        session.add(client_row)
        session.flush()
        session.add(
            MatterClientAssignment(
                matter_id=matter_id,
                client_id=client_row.id,
                created_at=now,
            )
        )

        # 9. Standalone Notice + Matter link
        notice_row = CompanyNotice(
            company_id=company_id,
            owner_membership_id=owner_mid,
            created_by_membership_id=owner_mid,
            direction="received",
            subject="Commercial Lease Cure Notice",
            notice_type="legal_notice",
            status="open",
            received_on=today - timedelta(days=1),
            reply_due_on=today + timedelta(days=7),
            reply_required=True,
            created_at=now,
            updated_at=now,
        )
        session.add(notice_row)
        session.flush()
        session.add(
            CompanyNoticeMatterLink(
                company_id=company_id,
                notice_id=notice_row.id,
                matter_id=matter_id,
                created_at=now,
            )
        )

        # 10. IP Document (taxonomy + document)
        taxonomy = IpDocumentTaxonomyEntry(
            company_id=company_id,
            key=f"office-action-{uuid4().hex[:6]}",
            label="Office Action",
            updated_by_membership_id=owner_mid,
            created_at=now,
            updated_at=now,
        )
        session.add(taxonomy)
        session.flush()

        ip_doc = IpDocument(
            company_id=company_id,
            taxonomy_entry_id=taxonomy.id,
            title="Examination Report Response Draft",
            created_by_membership_id=owner_mid,
            created_at=now,
            updated_at=now,
        )
        session.add(ip_doc)

        # 11. Matter Audit Event
        audit_event = AuditEvent(
            company_id=company_id,
            actor_type="membership",
            actor_membership_id=owner_mid,
            action="matter.workspace.seeded",
            target_type="matter",
            target_id=matter_id,
            matter_id=matter_id,
            created_at=now,
        )
        session.add(audit_event)

        # 12. Contract
        contract = Contract(
            company_id=company_id,
            linked_matter_id=matter_id,
            owner_membership_id=owner_mid,
            title="Master Services Agreement 2026",
            contract_code=f"CTR-{slug[:6].upper()}-001",
            counterparty_name="Global Vendor LLP",
            contract_type="msa",
            status="executed",
            effective_on=today - timedelta(days=30),
            expires_on=today + timedelta(days=335),
            created_at=now,
            updated_at=now,
        )
        session.add(contract)
        session.commit()

    # Seed a full IP portfolio docket + asset + trademark application via API so
    # GET /api/ip/portfolio exercises every portfolio row serializer branch.
    headers = auth_headers(owner_token)
    docket_payload = _docket(
        client, headers, matter_id=matter_id, title=f"CaseOps Mark {slug[:6]}"
    )
    asset_payload = _asset(
        client, headers, docket_id=str(docket_payload["id"]), title="CaseOps Wordmark"
    )
    _application(
        client,
        headers,
        docket_id=str(docket_payload["id"]),
        asset_id=str(asset_payload["id"]),
    )

    return {
        "client": client,
        "owner_token": owner_token,
        "company_id": company_id,
        "owner_mid": owner_mid,
        "associate_mid": associate_mid,
        "matter_id": matter_id,
    }


def _assert_all_hot_read_endpoints_succeed(seeded: dict[str, object]) -> None:
    client = seeded["client"]
    assert isinstance(client, TestClient)
    headers = auth_headers(str(seeded["owner_token"]))
    matter_id = str(seeded["matter_id"])

    # 1. GET /api/matters/
    matters_resp = client.get("/api/matters/", headers=headers)
    assert matters_resp.status_code == 200, matters_resp.text
    matters_payload = matters_resp.json()
    assert any(item["id"] == matter_id for item in matters_payload["matters"])

    # 2. GET /api/matters/{id}/workspace
    ws_resp = client.get(f"/api/matters/{matter_id}/workspace", headers=headers)
    assert ws_resp.status_code == 200, ws_resp.text
    ws = ws_resp.json()
    assert ws["matter"]["id"] == matter_id
    assert ws["responsible_lawyer_name"] == "Associate Counsel"
    assert len(ws["tasks"]) >= 2
    assert len(ws["notes"]) >= 1
    assert len(ws["hearings"]) >= 1
    assert len(ws["attachments"]) >= 1
    assert len(ws["time_entries"]) >= 1
    assert len(ws["invoices"]) >= 1
    assert len(ws["invoices"][0]["line_items"]) >= 1
    assert len(ws["invoices"][0]["payment_attempts"]) >= 1
    assert len(ws["court_orders"]) >= 1
    assert len(ws["matter"]["tags"]) >= 1
    assert len(ws["activity"]) >= 1
    assert len(ws["cause_list_entries"]) >= 1
    assert len(ws["court_sync_runs"]) >= 1
    assert len(ws["court_sync_jobs"]) >= 1

    # 3. GET /api/clients/
    clients_resp = client.get("/api/clients/", headers=headers)
    assert clients_resp.status_code == 200, clients_resp.text
    assert len(clients_resp.json()["clients"]) >= 1

    # 4. GET /api/ip/documents
    ip_docs_resp = client.get("/api/ip/documents", headers=headers)
    assert ip_docs_resp.status_code == 200, ip_docs_resp.text
    assert len(ip_docs_resp.json()["items"]) >= 1

    # 5. GET /api/ip/portfolio
    ip_portfolio_resp = client.get("/api/ip/portfolio", headers=headers)
    assert ip_portfolio_resp.status_code == 200, ip_portfolio_resp.text
    assert len(ip_portfolio_resp.json()["rows"]) >= 1

    # 6. GET /api/notices/
    notices_resp = client.get("/api/notices/", headers=headers)
    assert notices_resp.status_code == 200, notices_resp.text
    assert len(notices_resp.json()["notices"]) >= 1

    # 7. GET /api/matters/{id}/audit-events
    audit_resp = client.get(f"/api/matters/{matter_id}/audit-events", headers=headers)
    assert audit_resp.status_code == 200, audit_resp.text
    assert len(audit_resp.json()["events"]) >= 1

    # 8. GET /api/matter-work-queue
    for ownership in ("mine", "team", "unassigned"):
        queue_resp = client.get(
            f"/api/matter-work-queue?ownership={ownership}",
            headers=headers,
        )
        assert queue_resp.status_code == 200, (ownership, queue_resp.text)
        if ownership in {"mine", "unassigned"}:
            assert len(queue_resp.json()["items"]) >= 1

    # 9. GET /api/contracts/
    contracts_resp = client.get("/api/contracts/", headers=headers)
    assert contracts_resp.status_code == 200, contracts_resp.text
    assert len(contracts_resp.json()["contracts"]) >= 1


# ---------------------------------------------------------------------------
# Negative & positive unit controls for forbid_lazy_loads()
# ---------------------------------------------------------------------------


def test_forbid_lazy_loads_blocks_unloaded_matter_and_membership_relationships(
    client: TestClient,
) -> None:
    seeded = _seed_rich_workspace_data(client, "w4-neg-ctrl")
    matter_id = str(seeded["matter_id"])
    owner_mid = str(seeded["owner_mid"])
    session_factory = get_session_factory()

    # Negative control 1: bare select(Matter) -> matter.court_orders raises immediately.
    with session_factory() as session, forbid_lazy_loads():
        matter = session.scalar(select(Matter).where(Matter.id == matter_id))
        assert matter is not None
        with pytest.raises(InvalidRequestError, match="court_orders"):
            _ = matter.court_orders

    # Negative control 2: bare select(CompanyMembership) -> membership.company raises immediately.
    with session_factory() as session, forbid_lazy_loads():
        membership = session.scalar(
            select(CompanyMembership).where(CompanyMembership.id == owner_mid)
        )
        assert membership is not None
        with pytest.raises(InvalidRequestError, match="company"):
            _ = membership.company

    # Negative control 3: session.get(...) lazy load is also caught.
    with session_factory() as session, forbid_lazy_loads():
        matter = session.get(Matter, matter_id)
        assert matter is not None
        with pytest.raises(InvalidRequestError, match="tasks"):
            _ = matter.tasks


def test_forbid_lazy_loads_tripwire_catches_preloaded_identity_map_objects(
    client: TestClient,
) -> None:
    """Defense-in-depth: objects loaded BEFORE entering the guard still trip on lazy load."""
    seeded = _seed_rich_workspace_data(client, "w4-tripwire")
    matter_id = str(seeded["matter_id"])
    session_factory = get_session_factory()

    with session_factory() as session:
        # Load bare Matter BEFORE entering forbid_lazy_loads() so statement-level
        # raiseload("*") was not attached to this instance.
        matter = session.scalar(select(Matter).where(Matter.id == matter_id))
        assert matter is not None

        with forbid_lazy_loads():
            with pytest.raises(AssertionError, match="Unexpected ORM lazy load detected"):
                _ = matter.court_orders


def test_forbid_lazy_loads_allows_eager_loads_scalars_core_and_nesting(
    client: TestClient,
) -> None:
    seeded = _seed_rich_workspace_data(client, "w4-pos-ctrl")
    matter_id = str(seeded["matter_id"])
    owner_mid = str(seeded["owner_mid"])
    session_factory = get_session_factory()

    with session_factory() as session:
        with forbid_lazy_loads():
            with forbid_lazy_loads():
                matter = session.scalar(
                    select(Matter)
                    .options(selectinload(Matter.court_orders))
                    .where(Matter.id == matter_id)
                )
                assert matter is not None
                assert len(matter.court_orders) == 1

                membership = session.scalar(
                    select(CompanyMembership)
                    .options(joinedload(CompanyMembership.company))
                    .where(CompanyMembership.id == owner_mid)
                )
                assert membership is not None
                assert membership.company.id == seeded["company_id"]

                # Scalar, aggregate, and Core selects remain completely unaffected.
                assert session.scalar(select(func.count(Matter.id))) >= 1
                assert session.scalar(select(Matter.title).where(Matter.id == matter_id))
                assert session.scalar(
                    select(Matter.__table__.c.id).where(Matter.__table__.c.id == matter_id)
                )

            # Exiting the inner context keeps the outer guard active.
            session.expire_all()
            bare_matter = session.scalar(select(Matter).where(Matter.id == matter_id))
            assert bare_matter is not None
            with pytest.raises(InvalidRequestError, match="notes"):
                _ = bare_matter.notes

        # Exiting the outer guard cleanly restores normal session behavior.
        session.expire_all()
        restored_matter = session.scalar(select(Matter).where(Matter.id == matter_id))
        assert restored_matter is not None
        assert len(restored_matter.court_orders) == 1


# ---------------------------------------------------------------------------
# Rich seeded hot read endpoint verification under strict_raiseload
# ---------------------------------------------------------------------------


@pytest.fixture
def seeded_rich_workspace(client: TestClient) -> dict[str, object]:
    return _seed_rich_workspace_data(client, "w4-hot-reads")


def test_hot_read_endpoints_pass_under_strict_raiseload(
    seeded_rich_workspace: dict[str, object],
    strict_raiseload: None,
) -> None:
    """All 9 core hot read endpoints execute zero accidental lazy loads."""
    _assert_all_hot_read_endpoints_succeed(seeded_rich_workspace)


def test_env_toggle_strict_raiseload_routes_enforces_get_requests(
    seeded_rich_workspace: dict[str, object],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("CASEOPS_STRICT_RAISELOAD_ROUTES", "1")
    _assert_all_hot_read_endpoints_succeed(seeded_rich_workspace)


@pytest.mark.postgres
def test_hot_read_endpoints_pass_under_strict_raiseload_postgres(
    isolated_postgres_client: TestClient,
) -> None:
    seeded = _seed_rich_workspace_data(isolated_postgres_client, "w4-hot-reads-pg")
    with forbid_lazy_loads():
        _assert_all_hot_read_endpoints_succeed(seeded)
