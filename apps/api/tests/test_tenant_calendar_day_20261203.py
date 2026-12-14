"""Every "today" a user sees is the workspace's calendar day (Aishwarya, nova-legal, 3 Dec 2026).

Cloud Run runs in UTC; every tenant's legal calendar is its own timezone
(``Company.timezone``, India by default). Between midnight and 05:30 in India
the server's own ``date.today()`` is still yesterday, so overdue, due today,
days remaining, upcoming listings and issue dates were a day wrong for five
and a half hours every day. The Hearings page showing "Past listing date"
twice (row 2) was one symptom; these tests pin the same rule everywhere else
a user reads or acts on "today".

The clock is frozen at 20:00 UTC on 15 June 2031, which is 01:30 on 16 June in
India. Fixtures sit on the 15th (yesterday for the tenant, still "today" for
a UTC server) and the 16th, so a server-day reading fails deterministically
whatever the real date is.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    BillingCreditNote,
    BillingManualInvoice,
    BillingUsageAttribution,
    Company,
    CompanyMembership,
    IpDeadline,
    IpRuleSet,
    IpRuleVersion,
    LegalWorkingCalendar,
    LegalWorkingCalendarVersion,
    Matter,
    MatterCauseListEntry,
    MatterHearing,
    MatterHearingStatus,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services import ip_renewals, saas_billing, tenant_time
from caseops_api.services.session_context import SessionContext
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_clients import _mk_matter
from tests.test_ip_portfolio_listing import _application, _asset, _docket
from tests.test_ip_renewals import _confirm_sources, _deadline, _seed_renewal_fixture
from tests.test_today_view import _create_matter, _seed_task

FROZEN = datetime(2031, 6, 15, 20, 0, tzinfo=UTC)
SERVER_DAY = date(2031, 6, 15)  # what a UTC server's date.today() says
TENANT_TODAY = date(2031, 6, 16)  # the day in India


class _FrozenDatetime(datetime):
    @classmethod
    def now(cls, tz=None):  # type: ignore[override]
        return FROZEN.astimezone(tz) if tz is not None else FROZEN.replace(tzinfo=None)


@pytest.fixture
def ist_after_midnight(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(tenant_time, "datetime", _FrozenDatetime)
    # Modules that read their own injectable clock pass it to the tenant
    # calendar; freeze it to the same instant.
    for module in (ip_renewals, saas_billing):
        monkeypatch.setattr(module, "_now", lambda: FROZEN)


def _headers(client: TestClient) -> tuple[dict[str, Any], dict[str, str]]:
    boot = bootstrap_company(client)
    return boot, auth_headers(str(boot["access_token"]))


# --------------------------------------------------------------------------
# Matters: notice reply, next action, cause-list listing, next hearing, timeline
# --------------------------------------------------------------------------


def _upload_notice(client: TestClient, headers: dict[str, str], matter_id: str, **fields) -> dict:
    data = {
        "document_type": "notice",
        "notice_direction": "received",
        "notice_subject": "Demand notice",
        "notice_type": "Legal demand",
        "notice_received_on": "2026-07-02",
        "notice_reply_required": "true",
        "notice_reply_sent": "false",
        **fields,
    }
    response = client.post(
        f"/api/matters/{matter_id}/attachments",
        headers=headers,
        data=data,
        files={"file": ("notice.txt", data["notice_subject"].encode(), "text/plain")},
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_notice_reply_due_yesterday_is_overdue_after_indian_midnight(
    client: TestClient, ist_after_midnight: None
) -> None:
    _, headers = _headers(client)
    matter = _mk_matter(client, headers["Authorization"].split()[1], "TZ-NOTICE")

    due_yesterday = _upload_notice(
        client, headers, matter["id"], notice_reply_due_on=SERVER_DAY.isoformat()
    )
    assert due_yesterday["notice_reply_status"] == "reply_overdue"
    assert due_yesterday["notice_reply_days_remaining"] == -1

    due_today = _upload_notice(
        client,
        headers,
        matter["id"],
        notice_subject="Second notice",
        notice_reply_due_on=TENANT_TODAY.isoformat(),
    )
    assert due_today["notice_reply_status"] == "reply_due_today"
    assert due_today["notice_reply_days_remaining"] == 0

    deadlines = client.get(f"/api/matters/{matter['id']}/deadlines", headers=headers)
    assert deadlines.status_code == 200, deadlines.text
    by_due = {row["due_on"]: row for row in deadlines.json()["deadlines"]}
    # The reply deadline the overdue notice keeps is marked missed, not open.
    assert by_due[SERVER_DAY.isoformat()]["status"] == "missed"
    assert by_due[TENANT_TODAY.isoformat()]["status"] == "open"


def test_reply_without_a_date_is_recorded_on_the_workspace_day(
    client: TestClient, ist_after_midnight: None
) -> None:
    _, headers = _headers(client)
    matter = _mk_matter(client, headers["Authorization"].split()[1], "TZ-REPLY")
    notice = _upload_notice(
        client, headers, matter["id"], notice_reply_due_on=TENANT_TODAY.isoformat()
    )
    reply = client.post(
        f"/api/matters/{matter['id']}/attachments",
        headers=headers,
        data={
            "document_type": "notice",
            "notice_direction": "received",
            "notice_document_role": "reply",
            "notice_parent_attachment_id": notice["id"],
            "notice_subject": "Reply to demand notice",
            "notice_type": "Legal demand",
        },
        files={"file": ("reply.txt", b"Reply body", "text/plain")},
    )
    assert reply.status_code == 200, reply.text
    workspace = client.get(f"/api/matters/{matter['id']}/workspace", headers=headers)
    assert workspace.status_code == 200, workspace.text
    parent = next(row for row in workspace.json()["attachments"] if row["id"] == notice["id"])
    assert parent["notice_reply_sent"] is True
    assert parent["notice_reply_sent_on"] == TENANT_TODAY.isoformat()


def test_matter_next_action_reads_yesterdays_task_as_overdue(
    client: TestClient, ist_after_midnight: None
) -> None:
    boot, headers = _headers(client)
    token = str(boot["access_token"])
    matter_id = _create_matter(client, token, "TZ-NEXT-ACTION")
    _seed_task(matter_id, due_on=SERVER_DAY)

    response = client.get(f"/api/matters/{matter_id}/next-action", headers=headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body is not None, "a task due yesterday must be the next action"
    assert body["kind"] == "task"
    assert body["severity"] == "urgent"
    assert body["due_on_iso"] == SERVER_DAY.isoformat()


def _seed_listings(matter_id: str) -> dict[date, str]:
    ids: dict[date, str] = {}
    with get_session_factory()() as session:
        for day in (SERVER_DAY, TENANT_TODAY + timedelta(days=3)):
            row = MatterCauseListEntry(
                matter_id=matter_id,
                listing_date=day,
                forum_name="Delhi High Court, courtroom 12",
                bench_name="Hon'ble Justice A",
                source="test",
            )
            session.add(row)
            session.flush()
            ids[day] = row.id
        session.commit()
    return ids


def _capture_next_listing(monkeypatch: pytest.MonkeyPatch) -> list[str | None]:
    from caseops_api.services import bench_strategy_context

    seen: list[str | None] = []
    original = bench_strategy_context.build_bench_strategy_context

    def capture(*args, **kwargs):
        seen.append(kwargs.get("next_listing_id"))
        return original(*args, **kwargs)

    monkeypatch.setattr(bench_strategy_context, "build_bench_strategy_context", capture)
    return seen


def test_bench_strategy_uses_the_next_listing_on_the_workspace_day(
    client: TestClient, ist_after_midnight: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    boot, headers = _headers(client)
    matter_id = _create_matter(client, str(boot["access_token"]), "TZ-BENCH")
    listings = _seed_listings(matter_id)
    seen = _capture_next_listing(monkeypatch)

    response = client.get(f"/api/matters/{matter_id}/bench-strategy-context", headers=headers)
    assert response.status_code == 200, response.text
    # Yesterday's listing has passed; the bench that hears the matter next is
    # the one listed after today.
    assert seen == [listings[TENANT_TODAY + timedelta(days=3)]]


def test_draft_bench_context_uses_the_next_listing_on_the_workspace_day(
    client: TestClient, ist_after_midnight: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    boot, headers = _headers(client)
    matter_id = _create_matter(client, str(boot["access_token"]), "TZ-DRAFT")
    listings = _seed_listings(matter_id)
    seen = _capture_next_listing(monkeypatch)
    draft = client.post(
        f"/api/matters/{matter_id}/drafts",
        headers=headers,
        json={"title": "Bail application", "draft_type": "brief", "template_type": "bail"},
    )
    assert draft.status_code == 200, draft.text

    client.post(
        f"/api/matters/{matter_id}/drafts/{draft.json()['id']}/generate",
        headers=headers,
        json={},
    )
    assert seen == [listings[TENANT_TODAY + timedelta(days=3)]]


def test_provider_next_hearing_dated_yesterday_is_rejected_as_past(
    client: TestClient, ist_after_midnight: None
) -> None:
    from caseops_api.services.next_hearing import apply_next_hearing_update

    boot, _ = _headers(client)
    matter_id = _create_matter(client, str(boot["access_token"]), "TZ-NEXT-HEARING")
    with get_session_factory()() as session:
        matter = session.get(Matter, matter_id)
        assert matter is not None
        past = apply_next_hearing_update(
            session,
            matter=matter,
            new_date=SERVER_DAY,
            source="ecourtsindia",
            source_ref_type="tracked_case",
            source_ref_id="tz-provider-case",
            reason="provider_sync",
            authoritative_automatic=True,
        )
        assert past.applied is False
        assert past.reason == "past_date_rejected"
        assert matter.next_hearing_on is None

        today = apply_next_hearing_update(
            session,
            matter=matter,
            new_date=TENANT_TODAY,
            source="ecourtsindia",
            source_ref_type="tracked_case",
            source_ref_id="tz-provider-case",
            reason="provider_sync",
            authoritative_automatic=True,
        )
        assert today.applied is True
        assert matter.next_hearing_on == TENANT_TODAY
        session.rollback()


def test_court_sync_fallback_dates_use_the_indian_court_day(ist_after_midnight: None) -> None:
    from caseops_api.services import court_sync_sources

    # An undated cause-list match is placed a week after the court's today.
    assert court_sync_sources._infer_listing_date(None) == (
        TENANT_TODAY + timedelta(days=7)
    ).isoformat()


def test_timeline_marks_yesterdays_hearing_past(
    client: TestClient, ist_after_midnight: None
) -> None:
    boot, headers = _headers(client)
    matter_id = _create_matter(client, str(boot["access_token"]), "TZ-TIMELINE")
    with get_session_factory()() as session:
        for day, purpose in ((SERVER_DAY, "Yesterday"), (TENANT_TODAY, "Today")):
            session.add(
                MatterHearing(
                    matter_id=matter_id,
                    hearing_on=day,
                    forum_name="Delhi High Court",
                    purpose=purpose,
                    status=MatterHearingStatus.SCHEDULED,
                )
            )
        session.commit()
    response = client.get(
        f"/api/matters/{matter_id}/timeline", headers=headers, params={"types": "hearing"}
    )
    assert response.status_code == 200, response.text
    badges = {
        row["event_date"]: row["badges"]
        for row in response.json()["items"]
        if row["event_type"] == "hearing"
    }
    # Policy A4 / BUG-017 (2026-12-10): past-dated scheduled hearings on SERVER_DAY
    # (< TENANT_TODAY) categorize as "completed" rather than "past", while
    # TENANT_TODAY stays "upcoming" (still proving tenant_today drives the boundary).
    assert badges[SERVER_DAY.isoformat()] == ["completed"]
    assert badges[TENANT_TODAY.isoformat()] == ["upcoming"]


# --------------------------------------------------------------------------
# IP: deadline overdue and renewal window
# --------------------------------------------------------------------------


def _seed_ip_deadline(company_id: str, docket_id: str, membership_id: str, result_on: date):
    now = datetime.now(UTC)
    with get_session_factory()() as session:
        calendar = LegalWorkingCalendar(
            company_id=company_id,
            key=f"tz-calendar-{docket_id[:8]}",
            name="India trademark calendar",
            jurisdiction="IN",
            office="Trade Marks Registry",
            created_by_membership_id=membership_id,
        )
        rule_set = IpRuleSet(
            key=f"tz-rule-{docket_id}",
            rule_kind="deadline",
            jurisdiction="IN",
            office="Trade Marks Registry",
            right_kind="trademark",
            stage="examination",
        )
        session.add_all([calendar, rule_set])
        session.flush()
        calendar_version = LegalWorkingCalendarVersion(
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
            approver_label_snapshot="Owner",
            approved_at=now,
            proposer_label_snapshot="System fixture",
        )
        rule_version = IpRuleVersion(
            rule_set_id=rule_set.id,
            version=1,
            status="active",
            source_record_id="tz-rule-v1",
            source_hash="b" * 64,
            source_reference="registry://rules/v1",
            effective_from=date(2026, 1, 1),
            engine_compatibility="test-v1",
            fixture_set_json=[],
            definition_json={"duration": 1, "unit": "months"},
            proposer_label_snapshot="System fixture",
            legal_approved_by_membership_id=membership_id,
            legal_approver_label_snapshot="Owner",
            fixtures_passed_at=now,
            activated_at=now,
        )
        session.add_all([calendar_version, rule_version])
        session.flush()
        session.add(
            _deadline(
                company_id=company_id,
                docket_id=docket_id,
                event_id=None,
                rule_version_id=rule_version.id,
                calendar_version_id=calendar_version.id,
                membership_id=membership_id,
                kind="examination_reply",
                title="Reply to examination report",
                result_on=result_on,
            )
        )
        session.commit()


def test_ip_portfolio_counts_a_deadline_due_yesterday_as_overdue(
    client: TestClient, ist_after_midnight: None
) -> None:
    boot, headers = _headers(client)
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    matter = _mk_matter(client, str(boot["access_token"]), "TZ-IP-OVERDUE")
    overdue_docket = _docket(client, headers, matter_id=matter["id"], title="Overdue Mark")
    current_docket = _docket(client, headers, matter_id=matter["id"], title="Current Mark")
    for docket, due in ((overdue_docket, SERVER_DAY), (current_docket, TENANT_TODAY)):
        asset = _asset(client, headers, docket_id=docket["id"], title=docket["title"])
        _application(client, headers, docket_id=docket["id"], asset_id=asset["id"])
        _seed_ip_deadline(company_id, docket["id"], membership_id, due)

    portfolio = client.get("/api/ip/portfolio", headers=headers)
    assert portfolio.status_code == 200, portfolio.text
    body = portfolio.json()
    assert body["counts"]["overdue_records"] == 1
    overdue_by_docket = {row["docket_id"]: row["overdue_deadline_count"] for row in body["rows"]}
    assert overdue_by_docket == {overdue_docket["id"]: 1, current_docket["id"]: 0}

    filtered = client.get(
        "/api/ip/portfolio", headers=headers, params={"deadline_state": "overdue"}
    )
    assert filtered.status_code == 200, filtered.text
    assert [row["docket_id"] for row in filtered.json()["rows"]] == [overdue_docket["id"]]


def test_ip_renewal_due_yesterday_is_in_grace_after_indian_midnight(
    client: TestClient, ist_after_midnight: None
) -> None:
    _, headers, ids = _seed_renewal_fixture(client)
    _confirm_sources(ids)
    created = client.post(
        f"/api/ip/dockets/{ids['docket']}/renewal-terms",
        headers=headers,
        json={
            "registration_event_id": ids["registration"],
            "renewal_deadline_id": ids["renewal"],
            "grace_deadline_id": ids["grace"],
        },
    )
    assert created.status_code == 201, created.text
    with get_session_factory()() as session:
        renewal = session.get(IpDeadline, ids["renewal"])
        grace = session.get(IpDeadline, ids["grace"])
        assert renewal is not None and grace is not None
        renewal.result_on = SERVER_DAY
        grace.result_on = SERVER_DAY + timedelta(days=180)
        session.commit()

    report = client.get("/api/ip/renewals/portfolio", headers=headers)
    assert report.status_code == 200, report.text
    item = report.json()["items"][0]
    assert item["calendar_phase"] == "grace"
    assert item["reporting_state"] == "grace"
    assert item["days_until_renewal"] == -1
    assert item["days_until_grace_end"] == 179


# --------------------------------------------------------------------------
# Billing: invoice, payment, credit note and statement dates
# --------------------------------------------------------------------------


def _platform_context(client: TestClient, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("CASEOPS_PLATFORM_SUPER_ADMIN_EMAIL", "owner@asterlegal.in")
    get_settings.cache_clear()
    boot = bootstrap_company(client)
    return boot


def test_platform_invoice_payment_and_credit_note_dates_are_the_tenant_day(
    client: TestClient, ist_after_midnight: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    from caseops_api.schemas.production_safety import CreditNoteCreateRequest
    from caseops_api.schemas.saas_billing import (
        PlatformManualInvoiceCreateRequest,
        PlatformManualInvoicePaidRequest,
    )
    from caseops_api.services.platform_admin import ensure_configured_platform_super_admin
    from caseops_api.services.production_safety import create_credit_note
    from caseops_api.services.saas_billing import (
        platform_create_manual_invoice,
        platform_mark_manual_invoice_paid,
    )

    boot = _platform_context(client, monkeypatch)
    try:
        company_id = str(boot["company"]["id"])
        with get_session_factory()() as session:
            platform_admin = ensure_configured_platform_super_admin(session)
            assert platform_admin is not None
            membership = session.get(CompanyMembership, str(boot["membership"]["id"]))
            assert membership is not None
            context = SessionContext(
                company=membership.company, user=membership.user, membership=membership
            )
            created = platform_create_manual_invoice(
                session,
                payload=PlatformManualInvoiceCreateRequest(
                    company_id=company_id,
                    invoice_number="TZ-INV-001",
                    amount_minor=1000,
                    reason="Tenant calendar day",
                ),
                platform_admin=platform_admin,
                context=context,
            )
            platform_mark_manual_invoice_paid(
                session,
                invoice_id=str(created["id"]),
                payload=PlatformManualInvoicePaidRequest(
                    amount_received_minor=1000,
                    payment_reference="UTR-TZ-001",
                    reason="Tenant calendar day",
                ),
                platform_admin=platform_admin,
                context=context,
            )
            create_credit_note(
                session,
                context=context,
                platform_admin=platform_admin,
                payload=CreditNoteCreateRequest(
                    company_id=company_id,
                    credit_note_number="TZ-CN-001",
                    amount_minor=100,
                ),
            )
        with get_session_factory()() as session:
            invoice = session.scalar(
                select(BillingManualInvoice).where(
                    BillingManualInvoice.invoice_number == "TZ-INV-001"
                )
            )
            note = session.scalar(
                select(BillingCreditNote).where(BillingCreditNote.credit_note_number == "TZ-CN-001")
            )
            assert invoice is not None and note is not None
            assert invoice.issued_on == TENANT_TODAY
            assert invoice.paid_on == TENANT_TODAY
            assert note.issued_on == TENANT_TODAY
    finally:
        get_settings.cache_clear()


def test_billing_statement_is_dated_on_the_workspace_day(
    client: TestClient, ist_after_midnight: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    _, headers = _headers(client)
    numbers: list[str | None] = []
    original = saas_billing._pdf_bytes

    def capture(*args, **kwargs):
        numbers.append(kwargs.get("document_number"))
        return original(*args, **kwargs)

    monkeypatch.setattr(saas_billing, "_pdf_bytes", capture)
    response = client.get("/api/billing/statement?format=pdf", headers=headers)
    assert response.status_code == 200, response.text
    assert numbers == [f"Statement {TENANT_TODAY.strftime('%d-%m-%Y')}"]


def test_daily_manual_refresh_count_restarts_at_the_workspace_midnight(
    client: TestClient, ist_after_midnight: None
) -> None:
    boot, headers = _headers(client)
    company_id = str(boot["company"]["id"])
    with get_session_factory()() as session:
        for created_at in (
            datetime(2031, 6, 15, 17, 30, tzinfo=UTC),  # 23:00 on the 15th in India
            datetime(2031, 6, 15, 19, 0, tzinfo=UTC),  # 00:30 on the 16th in India
        ):
            session.add(
                BillingUsageAttribution(
                    company_id=company_id,
                    feature_key="case_tracking_manual_refresh",
                    provider_units=1,
                    tenant_visible=True,
                    created_at=created_at,
                )
            )
        session.commit()

    current = client.get("/api/billing/current", headers=headers)
    assert current.status_code == 200, current.text
    # Only the refresh made after midnight in India counts against "today".
    assert current.json()["usage"]["manual_refreshes_used_today"] == 1


# --------------------------------------------------------------------------
# The rule holds for a workspace behind UTC too, and never falls back to UTC.
# --------------------------------------------------------------------------


def test_workspace_behind_utc_keeps_its_own_day(
    client: TestClient, ist_after_midnight: None
) -> None:
    boot, headers = _headers(client)
    token = str(boot["access_token"])
    with get_session_factory()() as session:
        company = session.get(Company, str(boot["company"]["id"]))
        assert company is not None
        company.timezone = "America/Los_Angeles"  # 13:00 on 15 June there
        session.commit()
    matter_id = _create_matter(client, token, "TZ-BEHIND-UTC")
    _seed_task(matter_id, due_on=SERVER_DAY)

    response = client.get(f"/api/matters/{matter_id}/next-action", headers=headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body is not None
    assert body["severity"] == "soon", "a task due on the workspace's today is due, not overdue"
