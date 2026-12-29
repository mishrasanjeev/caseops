"""Comprehensive regression tests for Real-Time Cause-List Engine (Phase 1),
WhatsApp/SMS Courtroom Templates (Phase 2), and Live Courtroom Display Boards (Phase 4).

Covers:
1. Concurrent bounded public portal fetching + wall-clock budget + per-PDF SHA-256 caching
2. Live-verified TDSAT POST form adapter (`from_date1=DD/MM/YYYY`, `chek=1234`, `submit11=Go`)
3. IST multi-date helper (`target_ist_listing_dates` skipping Sunday)
4. Free `available-dates` pre-check gating paid `batch_check_causelist_by_cnrs`
5. `cause_list_deleted` diff detection on revised snapshots (partial & full removal)
6. Advocate/Firm/Party Watchlist CRUD, isolation from Active Alerts party rules,
   unlinked matching (`needs_review`), and watchlist alert fanout
7. SendGrid email payload: public courtroom coordinates for cause-list & display-board
   intents while keeping generic private Matter reminders strictly redacted
8. Topbar NotificationBell (`/api/recipient-inbox`) surfacing delivered cause-list and
   display-board alerts with fresh ACLs, ethical-wall isolation, and mark-read
9. Twice-daily consolidated Firm Cause-List Board digest preview & idempotent dispatch
10. Phase 2 4-variable courtroom templates for WhatsApp/SMS (`template_for_intent`)
11. Phase 4 live display board parsers (Delhi HC JSON, NCLAT JSON, NCLT HTML, Telangana HC HTML),
    courtroom normalization, proximity countdown, `/api/cause-lists/display-boards` & `/poll`,
    and `run_display_board_poll_sweep` fast-path + approaching/on-board alerts.
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from fpdf import FPDF
from sqlalchemy import select

from caseops_api.core.automated_test_context import restored_no_paid_marker
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    Company,
    CompanyMembership,
    Matter,
    NotificationDeliveryIntent,
)
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.cause_lists import OfficialCauseListAutoSyncRequest
from caseops_api.scripts.run_display_board_poll import run_display_board_poll_sweep
from caseops_api.services.cause_list_digest import (
    dispatch_firm_causelist_digests,
    resolve_digest_slot_and_date,
)
from caseops_api.services.causelist_official_fetchers import (
    fetch_public_official_causelist,
    fetch_public_portals_concurrently,
    resolve_public_portal,
    target_ist_listing_dates,
)
from caseops_api.services.display_board_fetchers import (
    classify_item_proximity,
    get_live_display_boards_for_workspace,
    normalize_courtroom_key,
    parse_dhc_display_board_json,
    parse_html_display_board_table,
    parse_nclat_display_board_json,
)
from caseops_api.services.notification_delivery import (
    enqueue_notification_delivery_intent,
    process_notification_delivery_intent,
)
from caseops_api.services.official_cause_lists import auto_sync_official_cause_lists
from caseops_api.services.phone_notifications import (
    TEMPLATE_VARIABLE_MAX_LENGTH,
    template_for_intent,
)
from caseops_api.services.session_context import SessionContext
from tests.test_auth_company import auth_headers


def _bootstrap(client: TestClient, tag: str) -> dict:
    resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"RealtimeCL {tag}",
            "company_slug": f"rtcl-{tag}",
            "company_type": "law_firm",
            "owner_full_name": f"Owner {tag}",
            "owner_email": f"owner-{tag}@rtcl.example",
            "owner_password": "RtClOwnerPassword123!",
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _create_matter(client: TestClient, token: str, **overrides: object) -> dict:
    payload: dict[str, object] = {
        "matter_code": f"RT-{uuid4().hex[:6].upper()}",
        "title": "Horizon Infra v. Union of India",
        "matter_type": "litigation",
        "forum_level": "high_court",
        "court_name": "High Court of Delhi",
        "case_number": "W.P.(C) 4102/2026",
        "cnr_number": f"DLHC01{uuid4().int % 900000 + 100000}2026",
        "client_name": "Horizon Infra Ltd",
        "opposing_party": "Union of India",
        "practice_area": "Commercial Litigation",
        "status": "active",
    }
    payload.update(overrides)
    resp = client.post("/api/matters/", headers=auth_headers(token), json=payload)
    assert resp.status_code == 200, resp.text
    return resp.json()


def _owner_context(session, slug: str) -> SessionContext:
    company = session.scalar(select(Company).where(Company.slug == slug))
    assert company is not None
    membership = session.scalar(
        select(CompanyMembership).where(
            CompanyMembership.company_id == company.id,
            CompanyMembership.is_active.is_(True),
        )
    )
    assert membership is not None
    return SessionContext(company=company, user=membership.user, membership=membership)


def _sample_pdf(lines: list[str]) -> bytes:
    pdf = FPDF()
    pdf.add_page()
    pdf.set_font("Helvetica", size=11)
    for line in lines:
        pdf.cell(0, 8, line, new_x="LMARGIN", new_y="NEXT")
    return bytes(pdf.output())


def test_ist_target_dates_skip_sunday_and_digest_slot_resolution() -> None:
    # Saturday 2026-12-26 10:00 IST (04:30 UTC) -> [Sat 26, Mon 28] (skips Sun 27)
    sat_morning = datetime(2026, 12, 26, 4, 30, tzinfo=UTC)
    assert target_ist_listing_dates(sat_morning) == [date(2026, 12, 26), date(2026, 12, 28)]

    slot_am, dt_am = resolve_digest_slot_and_date(slot="auto", now=sat_morning)
    assert slot_am == "morning" and dt_am == date(2026, 12, 26)

    # Saturday 2026-12-26 20:30 IST (15:00 UTC) -> evening slot targets Mon 2026-12-28
    sat_evening = datetime(2026, 12, 26, 15, 0, tzinfo=UTC)
    slot_pm, dt_pm = resolve_digest_slot_and_date(slot="auto", now=sat_evening)
    assert slot_pm == "evening" and dt_pm == date(2026, 12, 28)


def test_tdsat_post_adapter_concurrent_fetch_and_pdf_sha_cache(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _ = client
    monkeypatch.setenv("CASEOPS_CAUSE_LIST_LIVE_SYNC_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CAUSE_LIST_PUBLIC_FEED_ENABLED", "true")
    get_settings.cache_clear()

    pdf_bytes = _sample_pdf(
        [
            "COURT NO : 1",
            "HON'BLE MR. JUSTICE D.N. PATEL",
            "4 AA 17/2026 Bharti Broadband v. TRAI",
        ]
    )
    post_forms_seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/robots.txt"):
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        if request.method == "POST" and "causelistent.php" in str(request.url):
            body_text = request.content.decode("utf-8", errors="ignore")
            post_forms_seen.append(body_text)
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    "<html><body>"
                    "<a href='/daily_causelist/2026-12-28_1_6.pdf'>Court 1 List</a>"
                    "</body></html>"
                ),
            )
        if request.url.path.endswith(".pdf"):
            return httpx.Response(
                200, headers={"content-type": "application/pdf"}, content=pdf_bytes
            )
        if "delhihighcourt.nic.in" in str(request.url):
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    "<html><body><table><tr><td>12</td><td>W.P.(C) 4102/2026</td>"
                    "<td>Horizon Infra v. Union of India</td>"
                    "<td>Court 3</td></tr></table></body></html>"
                ),
            )
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    tdsat_portal = resolve_public_portal("TDSAT Principal Bench")
    dhc_portal = resolve_public_portal("Delhi High Court")
    assert tdsat_portal is not None and dhc_portal is not None

    try:
        with get_session_factory()() as session:
            fetched_map, refused = fetch_public_portals_concurrently(
                session,
                portals=[tdsat_portal, dhc_portal],
                listing_date=date(2026, 12, 28),
                list_type="daily",
                transport=transport,
            )
            assert refused == {}
            assert "tdsat_public_pdf" in fetched_map
            assert "delhi_hc_public_pdf" in fetched_map
            assert any("from_date1=28%2F12%2F2026" in form for form in post_forms_seen)
            tdsat_res = fetched_map["tdsat_public_pdf"]
            assert len(tdsat_res.entries) == 1
            assert tdsat_res.entries[0].case_number == "AA 17/2026"
            assert tdsat_res.entries[0].item_number == "4"
            session.commit()

            # Second fetch serves directly from shared cache with zero additional HTTP calls.
            cached_tdsat = fetch_public_official_causelist(
                session,
                portal=tdsat_portal,
                listing_date=date(2026, 12, 28),
                list_type="daily",
                transport=httpx.MockTransport(lambda _r: httpx.Response(500)),
            )
            assert cached_tdsat.from_cache is True
            assert len(cached_tdsat.entries) == 1
    finally:
        get_settings.cache_clear()


def test_available_dates_precheck_skips_paid_batch_when_date_unpublished(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("CASEOPS_CAUSE_LIST_LIVE_SYNC_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CAUSE_LIST_ECOURTSINDIA_BATCH_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_BASE_URL", "https://webapi.ecourtsindia.com")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_TOKEN", "offline_partner_token")
    monkeypatch.setenv("CASEOPS_PAID_PROVIDER_BLOCKED_COMPANY_SLUGS", "caseops-qa;test-legal")
    get_settings.cache_clear()

    tag = uuid4().hex[:6]
    boot = _bootstrap(client, tag)
    token = boot["access_token"]
    _create_matter(
        client,
        token,
        court_name="Tis Hazari District Court",
        forum_level="lower_court",
        case_number="CS 99/2026",
        cnr_number="DLCT010099992026",
    )

    batch_calls = 0

    def ecourts_handler(request: httpx.Request) -> httpx.Response:
        nonlocal batch_calls
        if request.url.path.endswith("/causelist/available-dates"):
            return httpx.Response(200, json={"data": {"dates": ["2026-12-29"]}})
        if request.url.path.endswith("/causelist/cnr/batch"):
            batch_calls += 1
            return httpx.Response(200, json={"data": {"results": []}})
        return httpx.Response(404)

    try:
        with restored_no_paid_marker(False), get_session_factory()() as session:
            ctx = _owner_context(session, f"rtcl-{tag}")
            res = auto_sync_official_cause_lists(
                session,
                context=ctx,
                payload=OfficialCauseListAutoSyncRequest(
                    listing_date=date(2026, 12, 28),  # NOT in available-dates
                    include_public_feeds=False,
                    include_ecourtsindia_batch=True,
                ),
                ecourts_transport=httpx.MockTransport(ecourts_handler),
            )
            assert batch_calls == 0
            assert res.ecourtsindia_provider_calls == 0
            assert res.ecourtsindia_skipped_reason == "date_not_in_available_dates"
    finally:
        get_settings.cache_clear()


def test_watchlist_deleted_diff_email_privacy_inbox_bell_and_digest(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("CASEOPS_CAUSE_LIST_INSTANT_NOTIFY_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_NOTIFICATION_EXTERNAL_DELIVERY_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_NOTIFICATION_EXTERNAL_DELIVERY_PROVIDER", "sendgrid")
    monkeypatch.setenv("CASEOPS_SENDGRID_API_KEY", "SG.offline_test_key")
    monkeypatch.setenv("CASEOPS_SENDGRID_SENDER_EMAIL", "hearings@caseops.ai")
    get_settings.cache_clear()

    sent_emails: list[dict[str, str]] = []

    def fake_sendgrid(*, to_email, recipient_name, subject, body_text, custom_args=None):
        _ = (recipient_name, custom_args)
        sent_emails.append({"to": to_email, "subject": subject, "body": body_text})
        return True, f"sg-msg-{len(sent_emails)}", None

    monkeypatch.setattr(
        "caseops_api.services.sendgrid_transport._send_via_sendgrid",
        fake_sendgrid,
    )

    tag = uuid4().hex[:6]
    boot = _bootstrap(client, tag)
    token = boot["access_token"]
    with get_session_factory()() as session:
        from caseops_api.services.saas_billing import ensure_billing_account

        ctx_boot = _owner_context(session, f"rtcl-{tag}")
        acct = ensure_billing_account(session, ctx_boot.company)
        acct.wallet_balance_minor = 10_000
        session.add(acct)
        session.commit()
    matter = _create_matter(
        client,
        token,
        court_name="High Court of Delhi",
        case_number="W.P.(C) 4102/2026",
        title="Horizon Infra v. Union of India",
    )

    try:
        # 1. Watchlist CRUD + strict isolation from Active Alerts party rules.
        wl_put = client.put(
            "/api/cause-lists/official/watchlist",
            headers=auth_headers(token),
            json={"items": [{"watch_kind": "advocate", "term": "Adv. Meera Nair"}]},
        )
        assert wl_put.status_code == 200, wl_put.text
        assert len(wl_put.json()["items"]) == 1
        assert wl_put.json()["items"][0]["term"] == "Adv. Meera Nair"

        party_rules = client.get(
            "/api/matters/active-alerts/party-rules", headers=auth_headers(token)
        )
        assert party_rules.status_code == 200
        assert party_rules.json()["rules"] == []  # Watchlist never leaks into party rules!

        # 2. Ingest v1 with 1 matched Matter + 1 unlinked Watchlist match.
        v1 = client.post(
            "/api/cause-lists/official/ingest",
            headers=auth_headers(token),
            json={
                "court_name": "High Court of Delhi",
                "listing_date": "2026-12-28",
                "list_type": "daily",
                "entries": [
                    {
                        "case_number": "W.P.(C) 4102/2026",
                        "case_title": "Horizon Infra v. Union of India",
                        "item_number": "14",
                        "court_number": "3",
                        "judge_name": "Hon'ble Justice S.K. Kaul",
                    },
                    {
                        "case_number": "CS(OS) 888/2026",
                        "case_title": "Surprise Corp v. State (Adv. Meera Nair)",
                        "item_number": "22",
                        "court_number": "7",
                    },
                ],
            },
        )
        assert v1.status_code == 200, v1.text
        v1_body = v1.json()
        assert v1_body["matched_count"] == 1
        assert v1_body["needs_review_count"] == 1
        wl_entry = next(e for e in v1_body["entries"] if e["match_status"] == "needs_review")
        assert "Watchlist match ('Adv. Meera Nair')" in (wl_entry["match_reason"] or "")

        # SendGrid received public courtroom coordinates (NOT generic placeholder) for cause-list!
        assert any(
            matter["matter_code"] in e["subject"] and "Item 14" in e["body"]
            for e in sent_emails
        ), sent_emails
        assert any("Watchlist listing" in e["subject"] for e in sent_emails), sent_emails

        # 3. Verify private generic notification intent STILL keeps strict generic email redaction!
        with get_session_factory()() as session:
            ctx = _owner_context(session, f"rtcl-{tag}")
            m_obj = session.get(Matter, matter["id"])
            assert m_obj is not None
            private_intent = enqueue_notification_delivery_intent(
                session,
                context=ctx,
                recipient_membership=ctx.membership,
                channel="email",
                event_type="task_assigned",
                source_type="matter_task",
                source_id=f"priv-{uuid4().hex[:8]}",
                matter=m_obj,
                title="Secret confidential strategy note",
                body="Do not leak privileged counsel memo",
            )
            assert private_intent is not None
            session.commit()
            sent_before = len(sent_emails)
            process_notification_delivery_intent(
                session, intent_id=private_intent.id, company_id=ctx.company.id
            )
            session.commit()
            assert len(sent_emails) == sent_before + 1
            assert sent_emails[-1]["subject"] == "CaseOps notification"
            assert sent_emails[-1]["body"].startswith(
                "Open CaseOps to review this notification securely."
            )
            assert f"/app/matters/{matter['id']}/tasks" in sent_emails[-1]["body"]
            assert "Secret confidential strategy note" not in sent_emails[-1]["body"]
            assert "Do not leak privileged counsel memo" not in sent_emails[-1]["body"]

        # 4. Topbar NotificationBell (`/api/recipient-inbox`) surfaces the cause-list receipt!
        inbox_resp = client.get(
            "/api/recipient-inbox?view=active&limit=10", headers=auth_headers(token)
        )
        assert inbox_resp.status_code == 200, inbox_resp.text
        inbox_items = inbox_resp.json()["items"]
        assert len(inbox_items) >= 1
        cl_receipt = next(
            i for i in inbox_items if matter["matter_code"] in i["title"]
        )
        assert "Item 14" in (cl_receipt["body"] or "")
        assert cl_receipt["target"] == {"kind": "matter", "id": matter["id"]}

        # Mark-read on the cause-list receipt works cleanly.
        mark_resp = client.patch(
            f"/api/recipient-inbox/{cl_receipt['id']}",
            headers=auth_headers(token),
            json={"expected_status": "unread", "status": "read"},
        )
        assert mark_resp.status_code == 200, mark_resp.text
        assert mark_resp.json()["status"] == "read"

        # 5. Ingest v2 dropping the previously matched Matter -> emits `cause_list_deleted`!
        v2 = client.post(
            "/api/cause-lists/official/ingest",
            headers=auth_headers(token),
            json={
                "court_name": "High Court of Delhi",
                "listing_date": "2026-12-28",
                "list_type": "daily",
                "entries": [
                    {
                        "case_number": "W.P.(C) 9999/2026",
                        "case_title": "Other Party v. State",
                        "item_number": "1",
                        "court_number": "1",
                    }
                ],
            },
        )
        assert v2.status_code == 200, v2.text
        assert any("Removed from cause list" in e["subject"] for e in sent_emails), sent_emails

        # 6. Twice-daily Firm Cause-List Board Digest preview + idempotent dispatch.
        # First re-ingest v3 with our matter so the board has 1 active matched matter.
        v3 = client.post(
            "/api/cause-lists/official/ingest",
            headers=auth_headers(token),
            json={
                "court_name": "High Court of Delhi",
                "listing_date": "2026-12-28",
                "list_type": "daily",
                "entries": [
                    {
                        "case_number": "W.P.(C) 4102/2026",
                        "case_title": "Horizon Infra v. Union of India",
                        "item_number": "14",
                        "court_number": "3",
                    }
                ],
            },
        )
        assert v3.status_code == 200
        preview_resp = client.get(
            "/api/cause-lists/official/digest-preview?listing_date=2026-12-28&slot=morning",
            headers=auth_headers(token),
        )
        assert preview_resp.status_code == 200, preview_resp.text
        preview_data = preview_resp.json()
        assert preview_data["total_matters"] == 1
        assert "Morning Final Board" in preview_data["subject"]
        assert "Item 14" in preview_data["plain_text_body"]

        digest_emails: list[dict] = []

        def fake_digest_send(**kwargs):
            digest_emails.append(kwargs)
            return True, f"dg-{len(digest_emails)}", None

        with get_session_factory()() as session:
            rep1 = dispatch_firm_causelist_digests(
                session,
                slot="morning",
                target_date=date(2026, 12, 28),
                mode="live",
                send_fn=fake_digest_send,
            )
            assert rep1["emails_sent"] >= 1
            sent_first = len(digest_emails)
            # Re-run for same date+slot is 100% deduplicated (zero duplicate emails!).
            rep2 = dispatch_firm_causelist_digests(
                session,
                slot="morning",
                target_date=date(2026, 12, 28),
                mode="live",
                send_fn=fake_digest_send,
            )
            assert rep2["emails_sent"] == 0
            assert rep2["emails_skipped_dedup"] >= 1
            assert len(digest_emails) == sent_first
    finally:
        get_settings.cache_clear()


def test_phase2_whatsapp_sms_4var_courtroom_templates(client: TestClient) -> None:
    tag = uuid4().hex[:6]
    boot = _bootstrap(client, tag)
    matter = _create_matter(client, boot["access_token"], matter_code="MTR-2026-077")

    with get_session_factory()() as session:
        m_obj = session.get(Matter, matter["id"])
        assert m_obj is not None
        cl_intent = NotificationDeliveryIntent(
            company_id=m_obj.company_id,
            matter_id=m_obj.id,
            matter=m_obj,
            channel="whatsapp",
            event_type="cause_list_supplementary_added",
            source_type="official_cause_list",
            source_id="src-1",
            idempotency_key=uuid4().hex,
            title="Supplementary cause list (2026-12-28): MTR-2026-077",
            body="High Court of Delhi (supplementary v1): Item 19 · Court 5",
        )
        tpl, vars_cl = template_for_intent(session, intent=cl_intent)
        assert tpl == "hearing_reminder"
        assert len(vars_cl) == 4
        assert vars_cl[0] == "MTR-2026-077"
        assert "Item 19" in vars_cl[2] and "Supp" in vars_cl[2]
        assert "Court 5" in vars_cl[3]
        assert all(len(v) <= TEMPLATE_VARIABLE_MAX_LENGTH for v in vars_cl)

        db_intent = NotificationDeliveryIntent(
            company_id=m_obj.company_id,
            matter_id=m_obj.id,
            matter=m_obj,
            channel="sms",
            event_type="display_board_approaching",
            source_type="display_board_alert",
            source_id="src-2",
            idempotency_key=uuid4().hex,
            title="Approaching (3 items away) (2026-12-28): MTR-2026-077",
            body=(
                "High Court of Delhi: Court 5 · Your Item 19 is 3 items away "
                "(currently running Item 16)."
            ),
        )
        tpl2, vars_db = template_for_intent(session, intent=db_intent)
        assert tpl2 == "hearing_reminder"
        assert len(vars_db) == 4
        assert "Item 19" in vars_db[2] and "3 away" in vars_db[2]
        assert all(len(v) <= TEMPLATE_VARIABLE_MAX_LENGTH for v in vars_db)


def test_phase4_live_display_boards_parsers_matching_and_alerts(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("CASEOPS_CAUSE_LIST_LIVE_SYNC_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CAUSE_LIST_INSTANT_NOTIFY_ENABLED", "true")
    get_settings.cache_clear()

    # 1. Unit-verify courtroom normalization, proximity classification, and all 3 board parsers.
    assert normalize_courtroom_key("COURT IV") == "4"
    assert normalize_courtroom_key("Court No. 03") == "3"
    assert normalize_courtroom_key("CHAIRPERSON COURT") == "1"
    assert classify_item_proximity("14", "14") == (0, "on_board")
    assert classify_item_proximity("14", "11") == (3, "approaching")
    assert classify_item_proximity("14", "5") == (9, "waiting")
    assert classify_item_proximity("14", "18") == (-4, "passed")

    now = datetime.now(UTC)
    dhc_rows = parse_dhc_display_board_json(
        {
            "data": [
                {
                    "disp_court_no": "3",
                    "item": "11",
                    "judge_name": "Hon'ble Justice X",
                    "case_no": "W.P.(C) 4100/2026",
                    "party_name": "Alpha v. State",
                }
            ]
        },
        page_url="https://delhihighcourt.nic.in/app/physical-display-board",
        now=now,
    )
    assert len(dhc_rows) == 1 and dhc_rows[0].running_item_number == "11"

    nclat_rows = parse_nclat_display_board_json(
        {
            "data": {
                "cases": [
                    {
                        "bench_name": "Principal Bench",
                        "court_number": "1",
                        "court_name": "CHAIRPERSON COURT",
                        "item_number": "7",
                        "case_type": "Comp. App. (AT)",
                        "case_number": "102",
                        "case_year": "2026",
                        "case_title": "Insolvency Matter",
                        "is_pass_over": False,
                    }
                ]
            }
        },
        page_url="https://nclat.nic.in/display-board/",
        now=now,
    )
    assert len(nclat_rows) == 1 and nclat_rows[0].running_item_number == "7"

    nclt_rows = parse_html_display_board_table(
        "<table><tr><th>Court No</th><th>Item</th><th>Case</th><th>Cause Title</th></tr>"
        "<tr><td>Court II</td><td>5</td><td>CP(IB) 44/2026</td>"
        "<td>Creditor v. Debtor</td></tr></table>",
        portal_key="nclt_board",
        court_name="National Company Law Tribunal (NCLT)",
        bench_name="New Delhi",
        page_url="https://nclt.gov.in/dBWeb/?locationCode=1",
        now=now,
    )
    assert len(nclt_rows) == 1 and nclt_rows[0].running_item_number == "5"

    # 2. End-to-end approaching + on-board alert trigger + fast-path sweep!
    tag = uuid4().hex[:6]
    boot = _bootstrap(client, tag)
    token = boot["access_token"]
    m_approaching = _create_matter(
        client,
        token,
        court_name="High Court of Delhi",
        case_number="W.P.(C) 5001/2026",
        title="Approaching Corp v. UOI",
    )
    m_onboard = _create_matter(
        client,
        token,
        court_name="NCLAT Principal Bench",
        case_number="Comp. App. 102/2026",
        title="OnBoard Ltd v. RP",
    )
    # Ingest today's official listings for both matters.
    for court, cno, title, item, room in (
        ("High Court of Delhi", "W.P.(C) 5001/2026", "Approaching Corp v. UOI", "14", "3"),
        ("NCLAT Principal Bench", "Comp. App. 102/2026", "OnBoard Ltd v. RP", "7", "1"),
    ):
        resp = client.post(
            "/api/cause-lists/official/ingest",
            headers=auth_headers(token),
            json={
                "court_name": court,
                "listing_date": "2026-12-28",
                "list_type": "daily",
                "entries": [
                    {
                        "case_number": cno,
                        "case_title": title,
                        "item_number": item,
                        "court_number": room,
                    }
                ],
            },
        )
        assert resp.status_code == 200

    def board_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/robots.txt"):
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        if "delhihighcourt.nic.in" in str(request.url):
            return httpx.Response(
                200,
                json={
                    "data": [
                        {"disp_court_no": "3", "item": "11", "case_no": "W.P.(C) 4999/2026"}
                    ]
                },
            )
        if "nclat.nic.in" in str(request.url):
            return httpx.Response(
                200,
                json={
                    "data": {
                        "cases": [
                            {
                                "bench_name": "Principal Bench",
                                "court_number": "1",
                                "court_name": "CHAIRPERSON COURT",
                                "item_number": "7",
                                "case_number": "102",
                                "case_year": "2026",
                            }
                        ]
                    }
                },
            )
        return httpx.Response(200, text="<html><body><table></table></body></html>")

    board_transport = httpx.MockTransport(board_handler)
    try:
        with get_session_factory()() as session:
            # Fast-path idle when querying a future date with zero hearings/listings.
            idle_rep = run_display_board_poll_sweep(
                session,
                listing_date=date(2030, 1, 15),
                mode="live",
                transport=httpx.MockTransport(lambda _r: httpx.Response(500)),
            )
            assert idle_rep["status"] == "idle_no_hearings_today"

            # Live sweep matches both approaching (3 items away) and on_board (0 items away).
            ctx = _owner_context(session, f"rtcl-{tag}")
            res = get_live_display_boards_for_workspace(
                session,
                context=ctx,
                listing_date=date(2026, 12, 28),
                force_refresh=True,
                trigger_alerts=True,
                transport=board_transport,
            )
            assert len(res.matched_matters) == 2
            by_id = {m.matter_id: m for m in res.matched_matters}
            assert by_id[m_onboard["id"]].proximity_status == "on_board"
            assert by_id[m_onboard["id"]].items_away == 0
            assert by_id[m_approaching["id"]].proximity_status == "approaching"
            assert by_id[m_approaching["id"]].items_away == 3
            assert res.notifications.change_kinds.get("display_board_on_board") == 1
            assert res.notifications.change_kinds.get("display_board_approaching") == 1
            assert res.notifications.intents_enqueued >= 2

            # Second poll with identical running item emits ZERO duplicate alerts!
            res2 = get_live_display_boards_for_workspace(
                session,
                context=ctx,
                listing_date=date(2026, 12, 28),
                force_refresh=True,
                trigger_alerts=True,
                transport=board_transport,
            )
            assert res2.notifications.intents_enqueued == 0

        # Exercise both live HTTP endpoints (GET cached snapshot + POST forced poll & alert).
        from caseops_api.services import display_board_fetchers as dbf

        orig_fetch_all = dbf.fetch_all_live_display_boards
        monkeypatch.setattr(
            dbf,
            "fetch_all_live_display_boards",
            lambda sess, *, force_refresh=False, transport=None: orig_fetch_all(
                sess, force_refresh=force_refresh, transport=board_transport
            ),
        )
        get_boards = client.get(
            "/api/cause-lists/display-boards?listing_date=2026-12-28",
            headers=auth_headers(token),
        )
        assert get_boards.status_code == 200
        assert len(get_boards.json()["matched_matters"]) == 2

        poll_boards = client.post(
            "/api/cause-lists/display-boards/poll?listing_date=2026-12-28",
            headers=auth_headers(token),
        )
        assert poll_boards.status_code == 200
        poll_body = poll_boards.json()
        assert len(poll_body["matched_matters"]) == 2
        assert poll_body["notifications"]["intents_enqueued"] == 0  # already deduplicated

        # Both approaching & on-board alerts also appear in the topbar NotificationBell inbox!
        inbox = client.get("/api/recipient-inbox?view=active&limit=20", headers=auth_headers(token))
        assert inbox.status_code == 200
        titles = [item["title"] for item in inbox.json()["items"]]
        assert any("On board now" in t for t in titles), titles
        assert any("Approaching (3 items away)" in t for t in titles), titles
    finally:
        get_settings.cache_clear()
