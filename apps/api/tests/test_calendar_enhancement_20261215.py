"""Calendar Enhancement (2026-12-15) API regressions covering all 7 Table-2 areas
of CaseOps_Calendar_Enhancement_1.docx plus the 8 real defects uncovered during
the codebase & live production audit.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

from caseops_api.db.models import (
    CalendarConnectionStatus,
    CalendarEventCandidate,
    CalendarEventCandidateStatus,
    CompanyNotice,
    IpClientInstruction,
    IpDocketRecord,
    Matter,
    MatterAttachment,
    MatterCauseListEntry,
    MatterComplianceExtractionRun,
    MatterComplianceItem,
    MatterComplianceReviewStatus,
    MatterCourtOrder,
    MatterDeadline,
    MatterHearing,
    MatterHearingStatus,
    MatterNextHearingSource,
    MatterNextHearingSuggestion,
    MatterNextHearingSuggestionStatus,
    MatterTask,
    UserCalendarConnection,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.next_hearing import apply_next_hearing_update
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_calendar import _create_matter, _create_task


def _add_member(
    client: TestClient, owner_headers: dict[str, str], slug: str, email: str, name: str
):
    resp = client.post(
        "/api/companies/current/users",
        headers=owner_headers,
        json={
            "full_name": name,
            "email": email,
            "password": "CalendarMember!2026",
            "role": "member",
        },
    )
    assert resp.status_code == 200, resp.text
    client.cookies.clear()
    login = client.post(
        "/api/auth/login",
        json={"company_slug": slug, "email": email, "password": "CalendarMember!2026"},
    )
    assert login.status_code == 200, login.text
    body = login.json()
    client.cookies.clear()
    return body["membership"]["id"], auth_headers(str(body["access_token"]))


def test_calendar_filters_quick_views_detail_inplace_update_and_history(
    client: TestClient,
) -> None:
    bootstrap = bootstrap_company(client)
    headers = auth_headers(str(bootstrap["access_token"]))
    slug = str(bootstrap["company"]["slug"])
    member_id, _ = _add_member(client, headers, slug, "assoc-cal@example.com", "Asha Counsel")

    matter_resp = client.post(
        "/api/matters",
        headers=headers,
        json={
            "matter_code": "CAL-ENH-001",
            "title": "Acme Corp v Zenith Ltd",
            "practice_area": "Commercial",
            "forum_level": "high_court",
            "client_name": "Acme Corp",
            "case_number": "CS(COMM)/42/2026",
            "court_name": "Delhi High Court",
        },
    )
    assert matter_resp.status_code == 200, matter_resp.text
    matter_id = matter_resp.json()["id"]

    today = date.today()
    tomorrow = today + timedelta(days=1)
    next_week = today + timedelta(days=5)
    next_month = today + timedelta(days=20)
    past_day = today - timedelta(days=3)

    h_resp = client.post(
        f"/api/matters/{matter_id}/hearings",
        headers=headers,
        json={
            "hearing_on": tomorrow.isoformat(),
            "forum_name": "Delhi High Court",
            "purpose": "Interim injunction arguments",
            "time_status": "exact",
            "hearing_time": "10:30:00",
            "timezone": "Asia/Kolkata",
        },
    )
    assert h_resp.status_code == 200, h_resp.text
    hearing_id = h_resp.json()["id"]

    task_id = _create_task(client, headers, matter_id, "File written submissions", next_week)
    dl_resp = client.post(
        f"/api/matters/{matter_id}/deadlines",
        headers=headers,
        json={
            "title": "Overdue statutory reply",
            "due_on": past_day.isoformat(),
            "kind": "filing_deadline",
        },
    )
    assert dl_resp.status_code == 200, dl_resp.text
    overdue_dl_id = dl_resp.json()["id"]

    # Enriched fields & quick views
    feed = client.get(
        "/api/calendar/events",
        headers=headers,
        params={
            "from": (today - timedelta(days=7)).isoformat(),
            "to": next_month.isoformat(),
        },
    )
    assert feed.status_code == 200, feed.text
    events = feed.json()["events"]
    hearing_ev = next(e for e in events if e["id"] == f"hearing:{hearing_id}")
    assert hearing_ev["client_name"] == "Acme Corp"
    assert hearing_ev["case_number"] == "CS(COMM)/42/2026"
    assert hearing_ev["priority"] == "high"
    assert hearing_ev["source_label"] == "Scheduled hearing"
    assert hearing_ev["is_overdue"] is False

    # Quick view: overdue
    overdue_res = client.get(
        "/api/calendar/events",
        headers=headers,
        params={
            "from": (today - timedelta(days=14)).isoformat(),
            "to": next_month.isoformat(),
            "quick_view": "overdue",
        },
    )
    assert overdue_res.status_code == 200
    assert [e["id"] for e in overdue_res.json()["events"]] == [f"deadline:{overdue_dl_id}"]

    # Filter by court & client
    court_filtered = client.get(
        "/api/calendar/events",
        headers=headers,
        params={
            "from": today.isoformat(),
            "to": next_month.isoformat(),
            "court_q": "Delhi High",
            "client_q": "Acme",
            "display_types": ["hearing"],
        },
    )
    assert court_filtered.status_code == 200
    assert [e["id"] for e in court_filtered.json()["events"]] == [f"hearing:{hearing_id}"]

    # Side panel detail + in-place reschedule + reassign + adjourn + complete
    detail = client.get(f"/api/calendar/events/hearing:{hearing_id}/detail", headers=headers)
    assert detail.status_code == 200, detail.text
    detail_body = detail.json()
    assert detail_body["matter_url"] == f"/app/matters/{matter_id}"
    assert detail_body["source_url"] == f"/app/matters/{matter_id}/hearings"
    assert any(m["membership_id"] == member_id for m in detail_body["assignable_members"])
    assert any(h["action"] == "hearing.created" for h in detail_body["history"])

    postponed_day = today + timedelta(days=4)
    patched = client.patch(
        f"/api/calendar/events/hearing:{hearing_id}",
        headers=headers,
        json={
            "occurs_on": postponed_day.isoformat(),
            "assignee_membership_id": member_id,
            "status": "adjourned",
            "reason": "Bench not sitting; adjourned by court",
        },
    )
    assert patched.status_code == 200, patched.text
    patched_body = patched.json()
    assert patched_body["event"]["occurs_on"] == postponed_day.isoformat()
    assert patched_body["event"]["assignee_membership_id"] == member_id
    assert patched_body["event"]["assignee_name"] == "Asha Counsel"
    assert patched_body["event"]["status"] == "adjourned"
    assert any(
        h["action"] == "hearing.adjourned" and postponed_day.isoformat() in h["summary"]
        for h in patched_body["history"]
    )

    # Updating from calendar updated the original record in place — still 1 hearing!
    after_feed = client.get(
        "/api/calendar/events",
        headers=headers,
        params={"from": today.isoformat(), "to": next_month.isoformat(), "kinds": ["hearing"]},
    )
    assert [e["id"] for e in after_feed.json()["events"]] == [f"hearing:{hearing_id}"]

    # Filter by assignee
    assignee_feed = client.get(
        "/api/calendar/events",
        headers=headers,
        params={
            "from": today.isoformat(),
            "to": next_month.isoformat(),
            "assignee_membership_id": member_id,
        },
    )
    assert [e["id"] for e in assignee_feed.json()["events"]] == [f"hearing:{hearing_id}"]

    # Complete task from calendar side panel and verify Completed quick view returns it
    complete_task = client.patch(
        f"/api/calendar/events/task:{task_id}",
        headers=headers,
        json={"status": "completed"},
    )
    assert complete_task.status_code == 200, complete_task.text
    assert complete_task.json()["event"]["is_completed"] is True

    completed_view = client.get(
        "/api/calendar/events",
        headers=headers,
        params={
            "from": today.isoformat(),
            "to": next_month.isoformat(),
            "quick_view": "completed",
        },
    )
    assert completed_view.status_code == 200
    assert f"task:{task_id}" in [e["id"] for e in completed_view.json()["events"]]


def test_duplicate_next_hearing_and_compliance_task_deadline_deduplication(
    client: TestClient,
) -> None:
    bootstrap = bootstrap_company(client)
    headers = auth_headers(str(bootstrap["access_token"]))
    company_id = str(bootstrap["company"]["id"])
    membership_id = str(bootstrap["membership"]["id"])
    matter_id = _create_matter(client, headers, "CAL-DEDUP-01", "Deduplication Matter")
    target_day = date.today() + timedelta(days=6)

    with get_session_factory()() as session:
        matter = session.get(Matter, matter_id)
        assert matter is not None
        # Repeated court sync runs confirming the same date must NOT create duplicate hearings.
        apply_next_hearing_update(
            session,
            matter=matter,
            new_date=target_day,
            source="court_sync",
            actor_membership_id=membership_id,
            source_ref_type="court_sync_run",
            source_ref_id="sync-run-1",
            reason="court_sync_first",
        )
        apply_next_hearing_update(
            session,
            matter=matter,
            new_date=target_day,
            source="court_sync",
            actor_membership_id=membership_id,
            source_ref_type="court_sync_run",
            source_ref_id="sync-run-2",
            reason="court_sync_second",
        )
        # Compliance item linked to BOTH a task and a deadline on the same due date
        order = MatterCourtOrder(
            matter_id=matter_id,
            order_date=date.today(),
            title="Interim compliance order",
            summary="File counter affidavit",
            order_text="[Page 2] Counter affidavit shall be filed by next week.",
            source="manual",
        )
        session.add(order)
        session.flush()
        run = MatterComplianceExtractionRun(
            company_id=company_id,
            matter_id=matter_id,
            court_order_id=order.id,
            source_type="court_order",
            trigger="manual",
            status="completed",
            parser_version="test-v1",
            source_hash="a" * 64,
        )
        session.add(run)
        session.flush()
        task = MatterTask(
            company_id=company_id,
            matter_id=matter_id,
            title="File counter affidavit",
            due_on=target_day,
            status="todo",
            priority="high",
        )
        deadline = MatterDeadline(
            company_id=company_id,
            matter_id=matter_id,
            source="compliance_extraction",
            kind="filing_deadline",
            title="File counter affidavit",
            due_on=target_day,
            status="open",
        )
        session.add_all([task, deadline])
        session.flush()
        session.add(
            MatterComplianceItem(
                company_id=company_id,
                matter_id=matter_id,
                court_order_id=order.id,
                extraction_run_id=run.id,
                description="File counter affidavit",
                due_on=target_day,
                source_snippet="Counter affidavit shall be filed by next week.",
                source_page=2,
                review_status=MatterComplianceReviewStatus.CONFIRMED,
                generated_task_id=task.id,
                generated_deadline_id=deadline.id,
                dedupe_key=uuid4().hex,
            )
        )
        session.commit()

    resp = client.get(
        "/api/calendar/events",
        headers=headers,
        params={"from": target_day.isoformat(), "to": target_day.isoformat()},
    )
    assert resp.status_code == 200, resp.text
    events = resp.json()["events"]
    hearings = [e for e in events if e["kind"] == "hearing"]
    assert len(hearings) == 1
    # Redundant task suppressed because compliance item projects its deadline on the same date!
    assert [e["kind"] for e in events if "counter affidavit" in e["title"].lower()] == ["deadline"]

    summary = client.get(
        "/api/calendar/summary",
        headers=headers,
        params={"from": target_day.isoformat(), "to": target_day.isoformat()},
    )
    assert summary.status_code == 200
    assert summary.json()["total"] == len(events)

    # Historical live-prod reproduction (AGR-2640-2025 on 2026-12-03): two persisted
    # untimed "Next hearing" rows where one came from case_tracking and one from manual
    # next-hearing materialization must collapse to 1 in both events and summary, while
    # an explicit custom-purpose or timed hearing on the same date stays visible.
    hist_day = target_day + timedelta(days=2)
    with get_session_factory()() as session:
        session.add_all(
            [
                MatterHearing(
                    company_id=company_id,
                    matter_id=matter_id,
                    hearing_on=hist_day,
                    time_status="time_not_published",
                    hearing_time=None,
                    timezone="Asia/Kolkata",
                    source="case_tracking",
                    forum_name="District Court Agra",
                    judge_name="Sushri Divya Chaudhary",
                    purpose="Next hearing",
                    status=MatterHearingStatus.SCHEDULED,
                ),
                MatterHearing(
                    company_id=company_id,
                    matter_id=matter_id,
                    hearing_on=hist_day,
                    time_status="time_not_published",
                    hearing_time=None,
                    timezone="Asia/Kolkata",
                    source="manual",
                    forum_name="District Court Agra",
                    judge_name="Sushri Divya Chaudhary",
                    purpose="Next hearing",
                    status=MatterHearingStatus.SCHEDULED,
                ),
                MatterHearing(
                    company_id=company_id,
                    matter_id=matter_id,
                    hearing_on=hist_day,
                    time_status="exact",
                    hearing_time=time(10, 30),
                    timezone="Asia/Kolkata",
                    source="manual",
                    forum_name="District Court Agra",
                    judge_name="Sushri Divya Chaudhary",
                    purpose="Arguments on interim application",
                    status=MatterHearingStatus.SCHEDULED,
                ),
            ]
        )
        session.commit()

    hist_resp = client.get(
        "/api/calendar/events",
        headers=headers,
        params={"from": hist_day.isoformat(), "to": hist_day.isoformat()},
    )
    assert hist_resp.status_code == 200, hist_resp.text
    hist_events = hist_resp.json()["events"]
    assert sorted(e["title"] for e in hist_events) == [
        "Arguments on interim application",
        "Next hearing",
    ]
    hist_summary = client.get(
        "/api/calendar/summary",
        headers=headers,
        params={"from": hist_day.isoformat(), "to": hist_day.isoformat()},
    )
    assert hist_summary.status_code == 200
    assert hist_summary.json()["total"] == 2


def test_ip_docket_work_client_instructions_and_company_notices_feed_calendar(
    client: TestClient,
) -> None:
    bootstrap = bootstrap_company(client)
    headers = auth_headers(str(bootstrap["access_token"]))
    company_id = str(bootstrap["company"]["id"])
    membership_id = str(bootstrap["membership"]["id"])
    target_day = date.today() + timedelta(days=8)

    with get_session_factory()() as session:
        docket = IpDocketRecord(
            company_id=company_id,
            record_type="trademark",
            title="CASEOPS BRAND MARK",
            primary_identifier="TM-2026-9991",
            status="registered",
            is_active=True,
            created_by_membership_id=membership_id,
        )
        session.add(docket)
        session.flush()
        # IP-docket-only hearing (matter_id is NULL)
        ip_hearing = MatterHearing(
            company_id=company_id,
            matter_id=None,
            ip_docket_id=docket.id,
            hearing_on=target_day,
            forum_name="Trade Marks Registry Mumbai",
            purpose="Show cause hearing",
            status=MatterHearingStatus.SCHEDULED,
        )
        # Client instruction with deadline
        instr = IpClientInstruction(
            company_id=company_id,
            docket_id=docket.id,
            instruction_thread_key="thr-1",
            instruction_kind="renewal",
            instruction_version=1,
            decision="renew",
            status="pending",
            scope_json={},
            options_json=[],
            instruction_deadline_at=datetime.combine(target_day, time(10, 0), tzinfo=UTC),
            source_channel="email",
            authority_name="IP Client GC",
            evidence_refs_json=[],
            received_at=datetime.now(UTC),
            created_by_membership_id=membership_id,
            creator_label_snapshot="Owner",
        )
        # Standalone CompanyNotice with reply due date
        notice = CompanyNotice(
            company_id=company_id,
            created_by_membership_id=membership_id,
            direction="received",
            subject="Tax regulatory compliance notice",
            status="Open",
            authority="GST Commissionerate",
            reply_required=True,
            reply_sent=False,
            reply_due_on=target_day,
        )
        session.add_all([ip_hearing, instr, notice])
        session.commit()
        docket_id = docket.id
        instr_id = instr.id
        notice_id = notice.id

    events_resp = client.get(
        "/api/calendar/events",
        headers=headers,
        params={"from": target_day.isoformat(), "to": target_day.isoformat()},
    )
    assert events_resp.status_code == 200, events_resp.text
    events = events_resp.json()["events"]
    by_dt = {e["display_type"]: e for e in events}
    assert "hearing" in by_dt and by_dt["hearing"]["ip_docket_id"] == docket_id
    assert (
        "client_instruction" in by_dt
        and by_dt["client_instruction"]["id"] == f"client_instruction:{instr_id}"
    )
    assert "filing_deadline" in by_dt and by_dt["filing_deadline"]["id"] == f"notice:{notice_id}"

    # Year summary must stay in 100% parity with events feed
    summary = client.get(
        "/api/calendar/summary",
        headers=headers,
        params={"from": target_day.isoformat(), "to": target_day.isoformat()},
    )
    assert summary.status_code == 200
    assert summary.json()["total"] == 3


def test_legal_date_suggestions_review_required_flow_and_permissions(
    client: TestClient,
) -> None:
    bootstrap = bootstrap_company(client)
    headers = auth_headers(str(bootstrap["access_token"]))
    company_id = str(bootstrap["company"]["id"])
    slug = str(bootstrap["company"]["slug"])
    _, member_headers = _add_member(
        client, headers, slug, "walled-sug@example.com", "Walled Member"
    )

    matter_id = _create_matter(client, headers, "SUG-001", "Order & Notice Matter")
    suggested_day = date.today() + timedelta(days=12)

    with get_session_factory()() as session:
        order = MatterCourtOrder(
            matter_id=matter_id,
            order_date=date.today(),
            title="High Court Interim Order",
            summary="File rejoinder",
            order_text=(
                f"[Page 3] Rejoinder shall be filed on or before {suggested_day.isoformat()}."
            ),
            source="manual",
        )
        session.add(order)
        session.flush()
        run = MatterComplianceExtractionRun(
            company_id=company_id,
            matter_id=matter_id,
            court_order_id=order.id,
            source_type="court_order",
            trigger="manual",
            status="completed",
            parser_version="test-v1",
            source_hash="b" * 64,
        )
        session.add(run)
        session.flush()
        comp = MatterComplianceItem(
            company_id=company_id,
            matter_id=matter_id,
            court_order_id=order.id,
            extraction_run_id=run.id,
            description="File rejoinder affidavit",
            due_on=suggested_day,
            source_snippet=f"Rejoinder shall be filed on or before {suggested_day.isoformat()}.",
            source_page=3,
            review_status=MatterComplianceReviewStatus.REVIEW_REQUIRED,
            dedupe_key=uuid4().hex,
        )
        cause_list = MatterCauseListEntry(
            matter_id=matter_id,
            listing_date=suggested_day + timedelta(days=2),
            forum_name="Delhi High Court",
            stage="Final disposal",
            source="ecourts",
        )
        hearing_sug = MatterNextHearingSuggestion(
            company_id=company_id,
            matter_id=matter_id,
            suggested_date=suggested_day + timedelta(days=3),
            source=MatterNextHearingSource.PROCEEDING_INTELLIGENCE,
            source_ref_type="court_order",
            source_ref_id=order.id,
            confidence_label="high",
            reason="Extracted next hearing date from court order",
            status=MatterNextHearingSuggestionStatus.PENDING,
        )
        notice_att = MatterAttachment(
            matter_id=matter_id,
            original_filename="demand-notice.pdf",
            storage_key=f"test/{matter_id}/demand-notice.pdf",
            content_type="application/pdf",
            size_bytes=512,
            sha256_hex="c" * 64,
            document_type="notice",
            notice_subject="Statutory demand notice",
            extracted_text=(
                f"[Page 2] Please reply on or before {suggested_day.strftime('%d-%m-%Y')} "
                "failing which proceedings will follow."
            ),
        )
        # Restricted provider candidate for BUG #1 permission check
        cand = CalendarEventCandidate(
            company_id=company_id,
            provider="google_calendar",
            provider_event_id="gcal-restricted-1",
            title="Restricted hearing candidate",
            starts_at=datetime.combine(suggested_day, time(11, 0), tzinfo=UTC),
            suggested_matter_id=matter_id,
            status=CalendarEventCandidateStatus.NEW,
        )
        session.add_all([comp, cause_list, hearing_sug, notice_att, cand])
        session.commit()
        comp_id = comp.id
        cause_list_id = cause_list.id
        hearing_sug_id = hearing_sug.id
        notice_att_id = notice_att.id
        cand_id = cand.id

    # Before confirmation, NONE of these suggestions appear on the calendar!
    before_cal = client.get(
        "/api/calendar/events",
        headers=headers,
        params={
            "from": date.today().isoformat(),
            "to": (suggested_day + timedelta(days=5)).isoformat(),
        },
    )
    assert before_cal.json()["events"] == []

    extracted = client.post(
        "/api/calendar/date-suggestions/extract",
        headers=headers,
        json={"matter_id": matter_id, "limit": 50},
    )
    assert extracted.status_code == 200, extracted.text
    ex_body = extracted.json()
    assert ex_body["review_required_count"] >= 4
    assert any(s["id"] == f"notice_doc:{notice_att_id}" for s in ex_body["suggestions"])

    listed = client.get("/api/calendar/date-suggestions", headers=headers)
    assert listed.status_code == 200, listed.text
    sugs = listed.json()["suggestions"]
    sug_ids = {s["id"] for s in sugs}
    assert f"compliance:{comp_id}" in sug_ids
    assert f"cause_list:{cause_list_id}" in sug_ids
    assert f"hearing_suggestion:{hearing_sug_id}" in sug_ids
    assert f"notice_doc:{notice_att_id}" in sug_ids
    comp_sug = next(s for s in sugs if s["id"] == f"compliance:{comp_id}")
    assert comp_sug["status"] == "review_required"
    assert comp_sug["source_page"] == 3
    assert "Rejoinder" in (comp_sug["source_passage"] or "")

    # Confirm compliance suggestion -> lands on calendar!
    confirmed = client.post(
        f"/api/calendar/date-suggestions/compliance:{comp_id}/review",
        headers=headers,
        json={"action": "confirm", "title": "Confirmed rejoinder filing"},
    )
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["created_event_id"].startswith("deadline:")

    # Confirm MatterNextHearingSuggestion -> calls decide_next_hearing_suggestion cleanly!
    confirmed_hearing = client.post(
        f"/api/calendar/date-suggestions/hearing_suggestion:{hearing_sug_id}/review",
        headers=headers,
        json={"action": "confirm"},
    )
    assert confirmed_hearing.status_code == 200, confirmed_hearing.text
    assert confirmed_hearing.json()["suggestion"]["status"] == "confirmed"
    assert confirmed_hearing.json()["created_event_id"].startswith("hearing:")

    # Reject cause list suggestion -> does NOT create a calendar hearing!
    rejected = client.post(
        f"/api/calendar/date-suggestions/cause_list:{cause_list_id}/review",
        headers=headers,
        json={"action": "reject", "reason": "Duplicate listing"},
    )
    assert rejected.status_code == 200, rejected.text
    assert rejected.json()["created_event_id"] is None

    after_cal = client.get(
        "/api/calendar/events",
        headers=headers,
        params={
            "from": date.today().isoformat(),
            "to": (suggested_day + timedelta(days=5)).isoformat(),
        },
    )
    titles = [e["title"] for e in after_cal.json()["events"]]
    assert "Confirmed rejoinder filing" in titles
    assert len(titles) == 2

    # BUG #1 regression: restrict matter and prove walled member cannot reject/ignore candidate.
    with get_session_factory()() as session:
        m = session.get(Matter, matter_id)
        assert m is not None
        m.restricted_access = True
        session.commit()

    blocked = client.patch(
        f"/api/calendar/provider-event-candidates/{cand_id}",
        headers=member_headers,
        json={"action": "reject"},
    )
    assert blocked.status_code in (403, 404), blocked.text


def test_daily_briefing_availability_and_external_sync_preview(
    client: TestClient,
) -> None:
    bootstrap = bootstrap_company(client)
    headers = auth_headers(str(bootstrap["access_token"]))
    company_id = str(bootstrap["company"]["id"])
    membership_id = str(bootstrap["membership"]["id"])
    matter_id = _create_matter(client, headers, "BRF-001", "Briefing & Sync Matter")
    today = datetime.now(ZoneInfo("Asia/Kolkata")).date()

    h_resp = client.post(
        f"/api/matters/{matter_id}/hearings",
        headers=headers,
        json={
            "hearing_on": today.isoformat(),
            "forum_name": "Supreme Court of India",
            "purpose": "Morning mention",
            "time_status": "exact",
            "hearing_time": "10:00:00",
            "timezone": "Asia/Kolkata",
        },
    )
    assert h_resp.status_code == 200, h_resp.text

    briefing = client.get("/api/calendar/daily-briefing", headers=headers)
    assert briefing.status_code == 200, briefing.text
    b_body = briefing.json()
    assert b_body["today_count"] == 1
    assert b_body["highlights"]

    avail = client.get(
        "/api/calendar/availability",
        headers=headers,
        params={"date": today.isoformat(), "duration_minutes": 60, "hours_mode": "business"},
    )
    assert avail.status_code == 200, avail.text
    a_body = avail.json()
    assert a_body["external_busy_checked"] is False
    slot_10 = next(s for s in a_body["suggested_free_slots"] if s["start_time"] == "10:00")
    slot_11 = next(s for s in a_body["suggested_free_slots"] if s["start_time"] == "11:00")
    assert slot_10["status"] == "busy"
    assert slot_11["status"] == "free"

    # Seed a connected Google Calendar account and verify sync preview requires confirmation
    with get_session_factory()() as session:
        session.add(
            UserCalendarConnection(
                company_id=company_id,
                membership_id=membership_id,
                provider="google_calendar",
                display_email="advocate@example.com",
                status=CalendarConnectionStatus.CONNECTED,
                scopes_json=["https://www.googleapis.com/auth/calendar.events"],
                encrypted_token_ref="enc",
            )
        )
        session.commit()

    preview = client.post(
        "/api/calendar/sync/preview",
        headers=headers,
        json={
            "provider": "google_calendar",
            "from": today.isoformat(),
            "to": (today + timedelta(days=7)).isoformat(),
            "operation": "upsert",
        },
    )
    assert preview.status_code == 200, preview.text
    p_body = preview.json()
    assert p_body["connected"] is True
    assert p_body["requires_confirmation"] is True
    assert p_body["create_count"] == 1
    assert p_body["display_email"] == "advocate@example.com"
