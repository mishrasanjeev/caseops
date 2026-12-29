"""Comprehensive backend tests for BUG-6 Lane C (hearings, tasks, notices, signals)."""

from __future__ import annotations

import os
from datetime import date, timedelta
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuditEvent,
    Client,
    Communication,
    CommunicationStatus,
    Company,
    EmailSuppression,
    EmailSuppressionReason,
    HearingReminder,
    LitigationIntelligenceReviewAction,
    Matter,
    MatterClientAssignment,
    MatterComplianceExtractionRun,
    MatterComplianceItem,
    MatterComplianceReviewStatus,
    MatterCourtOrder,
    MatterHearing,
    MatterHearingStatus,
    MatterNextHearingSource,
    MatterProceedingReviewStatus,
    MatterProceedingSignal,
    MatterTask,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.hearing_reminders import schedule_reminders_for_hearing
from caseops_api.services.matter_timeline import build_matter_timeline
from caseops_api.services.next_hearing import apply_next_hearing_update
from caseops_api.services.tenant_time import company_today


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _bootstrap(client: TestClient, slug: str) -> dict[str, object]:
    response = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"{slug.title()} Chambers",
            "company_slug": slug,
            "company_type": "law_firm",
            "owner_full_name": f"{slug.title()} Owner",
            "owner_email": f"owner@{slug}.in",
            "owner_password": "StrongPass123!",
        },
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    with get_session_factory()() as session:
        from caseops_api.db.models import Company
        from caseops_api.services.saas_billing import ensure_billing_account

        company = session.get(Company, payload["company"]["id"])
        if company is not None:
            acct = ensure_billing_account(session, company)
            acct.wallet_balance_minor = 100_000
            session.add(acct)
            session.commit()
    return payload


def _invite_member(
    client: TestClient,
    *,
    owner_token: str,
    company_slug: str,
    email: str,
    full_name: str = "Associate Counsel",
    role: str = "member",
) -> tuple[str, str]:
    response = client.post(
        "/api/companies/current/users",
        headers=_auth(owner_token),
        json={
            "full_name": full_name,
            "email": email,
            "role": role,
            "password": "MemberPass123!",
        },
    )
    assert response.status_code == 200, response.text
    membership_id = str(response.json()["membership_id"])
    login = client.post(
        "/api/auth/login",
        json={
            "company_slug": company_slug,
            "email": email,
            "password": "MemberPass123!",
        },
    )
    assert login.status_code == 200, login.text
    return membership_id, str(login.json()["access_token"])


def _create_matter(client: TestClient, token: str, code: str) -> dict[str, object]:
    response = client.post(
        "/api/matters/",
        headers=_auth(token),
        json={
            "title": f"Acme v. State {code}",
            "matter_code": code,
            "case_number": f"WP(C) 102/{code}",
            "client_name": "Acme Industries",
            "opposing_party": "State of Delhi",
            "practice_area": "Commercial",
            "forum_level": "high_court",
            "court_name": "Delhi High Court",
            "status": "active",
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_bug017_timeline_categorizes_cancelled_completed_and_upcoming_hearings(
    client: TestClient,
) -> None:
    slug = f"bug017-{uuid4().hex[:6]}"
    boot = _bootstrap(client, slug)
    token = str(boot["access_token"])
    matter = _create_matter(client, token, "B017")
    matter_id = str(matter["id"])

    factory = get_session_factory()
    with factory() as session:
        company = session.get(Company, str(boot["company"]["id"]))
        today = company_today(company)
        h_past_open = MatterHearing(
            company_id=str(boot["company"]["id"]),
            matter_id=matter_id,
            hearing_on=today - timedelta(days=5),
            forum_name="Delhi High Court",
            purpose="Past unclosed hearing",
            status=MatterHearingStatus.SCHEDULED,
        )
        h_future_cancelled = MatterHearing(
            company_id=str(boot["company"]["id"]),
            matter_id=matter_id,
            hearing_on=today + timedelta(days=10),
            forum_name="Delhi High Court",
            purpose="Cancelled future hearing",
            status=MatterHearingStatus.CANCELLED,
        )
        h_future_upcoming = MatterHearing(
            company_id=str(boot["company"]["id"]),
            matter_id=matter_id,
            hearing_on=today + timedelta(days=14),
            forum_name="Delhi High Court",
            purpose="Upcoming final arguments",
            status=MatterHearingStatus.SCHEDULED,
        )
        session.add_all([h_past_open, h_future_cancelled, h_future_upcoming])
        session.commit()

        matter_row = session.get(Matter, matter_id)
        assert matter_row is not None
        timeline = build_matter_timeline(session=session, matter=matter_row)

    by_title = {event.title: event for event in timeline.events if event.kind == "hearing"}
    assert by_title["Past unclosed hearing"].status == "completed"
    assert by_title["Past unclosed hearing"].badges == ["completed"]
    assert by_title["Past unclosed hearing"].extra["category"] == "completed"

    assert by_title["Cancelled future hearing"].status == "cancelled"
    assert by_title["Cancelled future hearing"].badges == ["cancelled"]
    assert by_title["Cancelled future hearing"].extra["category"] == "cancelled"

    assert by_title["Upcoming final arguments"].status == "scheduled"
    assert by_title["Upcoming final arguments"].badges == ["upcoming"]
    assert by_title["Upcoming final arguments"].extra["category"] == "upcoming"


def test_bug018_task_edit_reassign_due_date_return_and_delete(client: TestClient) -> None:
    slug = f"bug018-{uuid4().hex[:6]}"
    boot = _bootstrap(client, slug)
    owner_token = str(boot["access_token"])
    owner_membership_id = str(boot["membership"]["id"])
    assoc_id, _ = _invite_member(
        client,
        owner_token=owner_token,
        company_slug=slug,
        email=f"assoc@{slug}.in",
        full_name="Meera Associate",
    )
    partner_id, _ = _invite_member(
        client,
        owner_token=owner_token,
        company_slug=slug,
        email=f"partner@{slug}.in",
        full_name="Rajesh Partner",
        role="partner",
    )
    matter = _create_matter(client, owner_token, "B018")
    matter_id = str(matter["id"])

    factory = get_session_factory()
    with factory() as session:
        today = company_today(session.get(Company, str(boot["company"]["id"])))

    future_due = (today + timedelta(days=10)).isoformat()
    created = client.post(
        f"/api/matters/{matter_id}/tasks",
        headers=_auth(owner_token),
        json={
            "title": "Prepare written arguments",
            "due_on": future_due,
            "priority": "high",
            "owner_membership_id": assoc_id,
        },
    )
    assert created.status_code == 200, created.text
    task_id = str(created.json()["id"])

    # Reject invalid numeric-only title
    bad = client.patch(
        f"/api/matters/{matter_id}/tasks/{task_id}/manage",
        headers=_auth(owner_token),
        json={"title": "123456"},
    )
    assert bad.status_code == 422

    # Valid edit + reassignment before due date
    edited = client.patch(
        f"/api/matters/{matter_id}/tasks/{task_id}/manage",
        headers=_auth(owner_token),
        json={
            "title": "Prepare revised written arguments",
            "priority": "urgent",
            "owner_membership_id": partner_id,
        },
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["title"] == "Prepare revised written arguments"
    assert edited.json()["owner_membership_id"] == partner_id

    # Move due date to today; reassigning away from creator must now be refused (400)
    due_today = client.patch(
        f"/api/matters/{matter_id}/tasks/{task_id}/manage",
        headers=_auth(owner_token),
        json={"due_on": today.isoformat()},
    )
    assert due_today.status_code == 200, due_today.text

    blocked = client.patch(
        f"/api/matters/{matter_id}/tasks/{task_id}/manage",
        headers=_auth(owner_token),
        json={"owner_membership_id": assoc_id},
    )
    assert blocked.status_code == 400

    # Managed read automatically returns due-today incomplete task to original creator
    managed = client.get(
        f"/api/matters/{matter_id}/tasks/managed",
        headers=_auth(owner_token),
    )
    assert managed.status_code == 200, managed.text
    task_row = next(t for t in managed.json()["tasks"] if t["id"] == task_id)
    assert task_row["owner_membership_id"] == owner_membership_id

    with factory() as session:
        audit = session.scalar(
            select(AuditEvent).where(
                AuditEvent.company_id == str(boot["company"]["id"]),
                AuditEvent.action == "matter_task.auto_reassigned_on_due_date",
                AuditEvent.target_id == task_id,
            )
        )
        assert audit is not None

    # Delete task cleanly
    deleted = client.delete(
        f"/api/matters/{matter_id}/tasks/{task_id}",
        headers=_auth(owner_token),
    )
    assert deleted.status_code == 200, deleted.text
    assert deleted.json() == {"deleted": True, "task_id": task_id}

    with factory() as session:
        assert session.get(MatterTask, task_id) is None
        del_audit = session.scalar(
            select(AuditEvent).where(
                AuditEvent.company_id == str(boot["company"]["id"]),
                AuditEvent.action == "matter_task.deleted",
                AuditEvent.target_id == task_id,
            )
        )
        assert del_audit is not None


def test_bug024_025_032_hearing_edit_complete_and_reminder_deduplication(
    client: TestClient,
) -> None:
    slug = f"bug024-{uuid4().hex[:6]}"
    boot = _bootstrap(client, slug)
    token = str(boot["access_token"])
    matter = _create_matter(client, token, "B024")
    matter_id = str(matter["id"])

    factory = get_session_factory()
    with factory() as session:
        today = company_today(session.get(Company, str(boot["company"]["id"])))

    d1 = today + timedelta(days=5)
    d2 = today + timedelta(days=12)
    h1 = client.post(
        f"/api/matters/{matter_id}/hearings",
        headers=_auth(token),
        json={
            "hearing_on": d1.isoformat(),
            "forum_name": "Delhi High Court, Court 4",
            "purpose": "Interim arguments",
            "judge_name": "Justice Verma",
        },
    )
    assert h1.status_code == 200, h1.text
    h1_id = str(h1.json()["id"])

    h2 = client.post(
        f"/api/matters/{matter_id}/hearings",
        headers=_auth(token),
        json={
            "hearing_on": d2.isoformat(),
            "forum_name": "Delhi High Court, Court 4",
            "purpose": "Final arguments",
        },
    )
    assert h2.status_code == 200, h2.text

    # BUG-032: duplicate offsets and repeated scheduling never create duplicate reminder rows
    with factory() as session:
        hearing_row = session.get(MatterHearing, h1_id)
        assert hearing_row is not None
        hearing_row.reminder_policy_json = {
            "channels": ["email", "in_app"],
            "offsets_hours": [24, 24, 1, 1],
        }
        session.add(hearing_row)
        session.flush()
        schedule_reminders_for_hearing(session, hearing=hearing_row)
        schedule_reminders_for_hearing(session, hearing=hearing_row)
        session.commit()
        rows = list(
            session.scalars(
                select(HearingReminder).where(HearingReminder.hearing_id == h1_id)
            )
        )
        # Exactly 4 rows (2 offsets x 2 unique channels), no duplicates
        assert len(rows) == 4
        assert len({(r.channel, r.scheduled_for, r.recipient_membership_id) for r in rows}) == 4

    # BUG-024/025: reject invalid numeric-only purpose on edit
    invalid = client.patch(
        f"/api/matters/{matter_id}/hearings/{h1_id}/details",
        headers=_auth(token),
        json={"purpose": "99999"},
    )
    assert invalid.status_code == 422

    # Valid edit updates fields and next hearing date
    d1_new = today + timedelta(days=7)
    updated = client.patch(
        f"/api/matters/{matter_id}/hearings/{h1_id}/details",
        headers=_auth(token),
        json={
            "hearing_on": d1_new.isoformat(),
            "purpose": "Revised interim arguments",
            "judge_name": "Justice Khanna",
        },
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["hearing_on"] == d1_new.isoformat()
    assert updated.json()["purpose"] == "Revised interim arguments"
    assert updated.json()["judge_name"] == "Justice Khanna"

    # Mark h1 completed -> advances matter.next_hearing_on to h2 (d2)
    completed = client.post(
        f"/api/matters/{matter_id}/hearings/{h1_id}/complete",
        headers=_auth(token),
        json={"outcome_summary": "Arguments partly heard; listed for final disposal."},
    )
    assert completed.status_code == 200, completed.text
    assert completed.json()["status"] == "completed"
    assert "partly heard" in (completed.json()["outcome_note"] or "")

    ws = client.get(f"/api/matters/{matter_id}/workspace", headers=_auth(token))
    assert ws.status_code == 200
    assert ws.json()["matter"]["next_hearing_on"] == d2.isoformat()


def test_bug033_037_109_validated_order_extraction_and_bidirectional_sync(
    client: TestClient,
) -> None:
    slug = f"bug033-{uuid4().hex[:6]}"
    boot = _bootstrap(client, slug)
    token = str(boot["access_token"])
    matter = _create_matter(client, token, "B033")
    matter_id = str(matter["id"])

    # BUG-033: invalid numeric/symbol-only inputs rejected with 422
    for bad_payload in [
        {"order_date": "2026-08-10", "title": "12345", "summary": "Valid court order text."},
        {"order_date": "2026-08-10", "title": "Stay order", "summary": "@@@###"},
        {
            "order_date": "2026-08-10",
            "title": "Stay order",
            "summary": "Valid court order text.",
            "bench_name": "12345",
        },
        {
            "order_date": "2026-08-10",
            "title": "Stay order",
            "summary": "Valid court order text.",
            "judge_names": ["7777"],
        },
    ]:
        bad = client.post(
            f"/api/matters/{matter_id}/orders/create-and-extract",
            headers=_auth(token),
            json=bad_payload,
        )
        assert bad.status_code == 422, f"Expected 422 for {bad_payload}, got {bad.status_code}"

    # BUG-037: valid manual order immediately appears in Proceeding Intelligence & Compliance
    ok = client.post(
        f"/api/matters/{matter_id}/orders/create-and-extract",
        headers=_auth(token),
        json={
            "order_date": "2026-08-10",
            "title": "Interim Reply Direction",
            "summary": (
                "Respondent shall file reply affidavit within two weeks. "
                "List on 28.08.2026."
            ),
            "order_kind": "interim_order",
            "is_interim_order": True,
            "stay_status": "granted",
            "bench_name": "Division Bench I",
            "judge_names": ["Justice A. Rao"],
        },
    )
    assert ok.status_code == 200, ok.text
    order_id = str(ok.json()["order"]["id"])
    assert ok.json()["proceeding_signals_count"] >= 1

    pi = client.get(
        f"/api/matters/{matter_id}/proceeding-intelligence",
        headers=_auth(token),
    )
    assert pi.status_code == 200, pi.text
    assert any(
        o["court_order_id"] == order_id and len(o["signals"]) >= 1
        for o in pi.json()["orders"]
    )

    # BUG-109 Direction 1: Accepting a proceeding signal confirms matching compliance item
    factory = get_session_factory()
    with factory() as session:
        signal = session.scalar(
            select(MatterProceedingSignal).where(
                MatterProceedingSignal.matter_id == matter_id,
                MatterProceedingSignal.court_order_id == order_id,
                MatterProceedingSignal.signal_type == "reply_affidavit_deadline",
            )
        )
        assert signal is not None
        comp_items = list(
            session.scalars(
                select(MatterComplianceItem).where(
                    MatterComplianceItem.matter_id == matter_id,
                    MatterComplianceItem.court_order_id == order_id,
                )
            )
        )
        assert len(comp_items) >= 1
        signal_id = signal.id

    accept_resp = client.post(
        f"/api/matters/{matter_id}/litigation-intelligence/review/actions",
        headers=_auth(token),
        json={
            "item_id": f"proceeding:{signal_id}",
            "item_type": "proceeding_signal",
            "action": "accept",
            "note": "Verified against signed order sheet.",
        },
    )
    assert accept_resp.status_code == 200, accept_resp.text

    with factory() as session:
        synced_items = list(
            session.scalars(
                select(MatterComplianceItem).where(
                    MatterComplianceItem.matter_id == matter_id,
                    MatterComplianceItem.court_order_id == order_id,
                )
            )
        )
        assert any(
            item.review_status == MatterComplianceReviewStatus.CONFIRMED
            and item.reviewed_at is not None
            for item in synced_items
        )

    # BUG-109 Direction 2: Rejecting/confirming a compliance item updates matching signal
    with factory() as session:
        order2 = MatterCourtOrder(
            matter_id=matter_id,
            order_date=date(2026, 8, 12),
            title="Second Compliance Order",
            summary="Petitioner shall cure registry defects by 30.08.2026.",
            order_text="Petitioner shall cure registry defects by 30.08.2026.",
            source="manual_remarks",
        )
        session.add(order2)
        session.flush()
        sig2 = MatterProceedingSignal(
            company_id=str(boot["company"]["id"]),
            matter_id=matter_id,
            court_order_id=order2.id,
            signal_type="filing_defect",
            signal_text="Petitioner shall cure registry defects by 30.08.2026.",
            action_required="Cure registry defects",
            due_on=date(2026, 8, 30),
            confidence_label="medium",
            source_snippet="Petitioner shall cure registry defects by 30.08.2026.",
            review_status=MatterProceedingReviewStatus.REVIEW_REQUIRED,
            extraction_method="deterministic",
            parser_version="v1",
            source_hash="h" * 64,
            dedupe_key=f"sync-{uuid4().hex[:12]}",
        )
        run2 = MatterComplianceExtractionRun(
            company_id=str(boot["company"]["id"]),
            matter_id=matter_id,
            court_order_id=order2.id,
            source_type="court_order",
            trigger="manual_order_create",
            status="completed",
            parser_version="compliance-v1",
        )
        session.add_all([sig2, run2])
        session.flush()
        comp2 = MatterComplianceItem(
            company_id=str(boot["company"]["id"]),
            matter_id=matter_id,
            court_order_id=order2.id,
            extraction_run_id=run2.id,
            description="Petitioner shall cure registry defects by 30.08.2026.",
            due_on=date(2026, 8, 30),
            source_snippet="Petitioner shall cure registry defects by 30.08.2026.",
            confidence_label="medium",
            status="pending",
            review_status=MatterComplianceReviewStatus.REVIEW_REQUIRED,
            dedupe_key=f"comp-{uuid4().hex[:12]}",
        )
        session.add(comp2)
        session.commit()
        sig2_id = sig2.id
        comp2_id = comp2.id

    reject_comp = client.patch(
        f"/api/matters/{matter_id}/compliance/{comp2_id}",
        headers=_auth(token),
        json={"action": "reject", "reason": "Defects already cured."},
    )
    assert reject_comp.status_code == 200, reject_comp.text

    with factory() as session:
        refreshed_sig2 = session.get(MatterProceedingSignal, sig2_id)
        assert refreshed_sig2 is not None
        assert refreshed_sig2.review_status == MatterProceedingReviewStatus.REVIEWED
        review_action = session.scalar(
            select(LitigationIntelligenceReviewAction).where(
                LitigationIntelligenceReviewAction.matter_id == matter_id,
                LitigationIntelligenceReviewAction.item_id == f"proceeding:{sig2_id}",
            )
        )
        assert review_action is not None
        assert review_action.action == "reject"
        assert review_action.status_after == "rejected"


def test_bug110_client_email_on_current_and_future_hearing_only(
    client: TestClient,
    monkeypatch,
) -> None:
    slug = f"bug110-{uuid4().hex[:6]}"
    boot = _bootstrap(client, slug)
    token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    matter = _create_matter(client, token, "B110")
    matter_id = str(matter["id"])

    sent_emails: list[dict[str, object]] = []

    def fake_send(**kwargs):
        sent_emails.append(kwargs)
        return True, f"sg-msg-{len(sent_emails)}", None

    os.environ["CASEOPS_SENDGRID_API_KEY"] = "SG.test-key"
    os.environ["CASEOPS_SENDGRID_SENDER_EMAIL"] = "updates@caseops.in"
    get_settings.cache_clear()
    monkeypatch.setattr("caseops_api.services.sendgrid_transport._send_via_sendgrid", fake_send)

    factory = get_session_factory()
    try:
        with factory() as session:
            c1 = Client(
                company_id=company_id,
                name="Acme Primary Client",
                primary_contact_name="Ananya Sharma",
                primary_contact_email="client@acme.in",
            )
            c_suppressed = Client(
                company_id=company_id,
                name="Suppressed Client",
                primary_contact_email="bounced@acme.in",
            )
            session.add_all([c1, c_suppressed])
            session.flush()
            session.add_all(
                [
                    MatterClientAssignment(matter_id=matter_id, client_id=c1.id, is_primary=True),
                    MatterClientAssignment(
                        matter_id=matter_id, client_id=c_suppressed.id, is_primary=False
                    ),
                    EmailSuppression(
                        company_id=company_id,
                        recipient_email="bounced@acme.in",
                        reason=EmailSuppressionReason.BOUNCE,
                    ),
                ]
            )
            session.commit()
            today = company_today(session.get(Company, company_id))

        # 1. Past date -> MUST NOT send email!
        with factory() as session:
            m = session.get(Matter, matter_id)
            assert m is not None
            apply_next_hearing_update(
                session,
                matter=m,
                new_date=today - timedelta(days=3),
                source=MatterNextHearingSource.MANUAL,
                force=True,
            )
            session.commit()
        assert len(sent_emails) == 0

        # 2. Future date -> MUST send email with exact subject, DD-MM-YYYY date, and firm name!
        future_date = today + timedelta(days=15)
        with factory() as session:
            m = session.get(Matter, matter_id)
            assert m is not None
            apply_next_hearing_update(
                session,
                matter=m,
                new_date=future_date,
                source=MatterNextHearingSource.MANUAL,
                force=True,
            )
            session.commit()
        assert len(sent_emails) == 1
        em = sent_emails[0]
        assert em["to_email"] == "client@acme.in"
        assert em["subject"] == "Update on Acme v. State B110 – Next Hearing Date"
        expected_ddmmyyyy = future_date.strftime("%d-%m-%Y")
        assert f"Next Hearing Date: {expected_ddmmyyyy}" in str(em["body_text"])
        assert "Case Name: Acme v. State B110" in str(em["body_text"])
        assert "Case Number: WP(C) 102/B110" in str(em["body_text"])
        assert "Court: Delhi High Court" in str(em["body_text"])
        assert f"{slug.title()} Chambers" in str(em["body_text"])

        with factory() as session:
            comms = list(
                session.scalars(
                    select(Communication).where(
                        Communication.matter_id == matter_id,
                        Communication.recipient_email == "client@acme.in",
                    )
                )
            )
            assert len(comms) == 1
            assert comms[0].status == CommunicationStatus.SENT

        # 3. Same unchanged date -> MUST NOT resend!
        with factory() as session:
            m = session.get(Matter, matter_id)
            assert m is not None
            apply_next_hearing_update(
                session,
                matter=m,
                new_date=future_date,
                source=MatterNextHearingSource.MANUAL,
                force=True,
            )
            session.commit()
        assert len(sent_emails) == 1

        # 4. Today (current date) -> MUST send!
        with factory() as session:
            m = session.get(Matter, matter_id)
            assert m is not None
            apply_next_hearing_update(
                session,
                matter=m,
                new_date=today,
                source=MatterNextHearingSource.MANUAL,
                force=True,
            )
            session.commit()
        assert len(sent_emails) == 2
        today_ddmmyyyy = today.strftime("%d-%m-%Y")
        assert f"Next Hearing Date: {today_ddmmyyyy}" in str(sent_emails[1]["body_text"])
    finally:
        os.environ.pop("CASEOPS_SENDGRID_API_KEY", None)
        os.environ.pop("CASEOPS_SENDGRID_SENDER_EMAIL", None)
        get_settings.cache_clear()


def test_bug028_notice_meaningful_text_validation_and_mode_parity(client: TestClient) -> None:
    slug = f"bug028-{uuid4().hex[:6]}"
    boot = _bootstrap(client, slug)
    token = str(boot["access_token"])

    # Numeric-only subject rejected
    bad_subject = client.post(
        "/api/notices/",
        headers=_auth(token),
        json={
            "direction": "received",
            "subject": "123456",
            "type": "Legal demand",
            "received_on": "2026-07-01",
            "reply_required": False,
        },
    )
    assert bad_subject.status_code == 422

    # Sent notice supports delivery mode and counsel_engaged just like received
    sent_ok = client.post(
        "/api/notices/",
        headers=_auth(token),
        json={
            "direction": "sent",
            "subject": "Demand Notice u/s 138 NI Act",
            "type": "Recovery notice",
            "status": "Dispatched",
            "mode": "Registered Post",
            "authority": "Commercial Debtor Pvt Ltd",
            "counsel_engaged": "Rao & Associates",
            "sent_on": "2026-07-02",
        },
    )
    assert sent_ok.status_code == 201, sent_ok.text
    assert sent_ok.json()["mode"] == "Registered Post"
    assert sent_ok.json()["counsel_engaged"] == "Rao & Associates"
