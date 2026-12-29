"""Regression tests for the 2026-12-29 multi-pass end-to-end product audit fixes."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.models import (
    CalendarEventCandidate,
    CalendarEventCandidateStatus,
    Client,
    Company,
    CompanyMembership,
    Court,
    EthicalWall,
    InAppNotification,
    IpDocketRecord,
    Judge,
    MatterHearing,
    MatterTask,
    NotificationDeliveryIntent,
    User,
)
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.cause_lists import LiveDisplayBoardCourtItem
from caseops_api.services.display_board_fetchers import get_live_display_boards_for_workspace
from caseops_api.services.drive_sync import _safe_drive_download_filename
from caseops_api.services.notification_links import resolve_notification_action_path
from caseops_api.services.official_cause_lists import _case_number_matches
from caseops_api.services.session_context import SessionContext
from tests import test_ip_specialist as specialist_intake
from tests import test_ip_specialist_workflows as specialist_workflows

registered_intake = specialist_intake.registered_intake


def _bootstrap(
    client: TestClient,
    *,
    slug: str,
    email: str,
    full_name: str = "Adv. Meera Sharma",
) -> tuple[str, str, str]:
    resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"Chambers {slug}",
            "company_slug": slug,
            "company_type": "law_firm",
            "owner_full_name": full_name,
            "owner_email": email,
            "owner_password": "AuditPass123!",
        },
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    return data["access_token"], data["company"]["id"], data["membership"]["id"]


def _add_lawyer(
    client: TestClient,
    *,
    admin_token: str,
    slug: str,
    email: str,
    full_name: str,
    role: str = "member",
) -> tuple[str, str]:
    created = client.post(
        "/api/companies/current/users",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={
            "email": email,
            "full_name": full_name,
            "role": role,
            "password": "LawyerPass123!",
        },
    )
    assert created.status_code in (200, 201), created.text
    body = created.json()
    membership_id = body.get("membership_id") or body["id"]
    signed_in = client.post(
        "/api/auth/login",
        json={
            "company_slug": slug,
            "email": email,
            "password": "LawyerPass123!",
        },
    )
    assert signed_in.status_code == 200, signed_in.text
    return signed_in.json()["access_token"], membership_id


def _create_matter(
    client: TestClient,
    token: str,
    *,
    code: str,
    title: str,
    case_number: str | None = None,
    court_name: str = "High Court of Delhi",
    forum_city: str | None = "New Delhi",
    judge_name: str | None = None,
) -> dict:
    payload: dict = {
        "matter_code": code,
        "title": title,
        "practice_area": "Commercial Litigation",
        "forum_level": "high_court",
        "court_name": court_name,
    }
    if case_number:
        payload["case_number"] = case_number
    if forum_city:
        payload["forum_city"] = forum_city
    if judge_name:
        payload["judge_name"] = judge_name
    resp = client.post(
        "/api/matters",
        headers={"Authorization": f"Bearer {token}"},
        json=payload,
    )
    assert resp.status_code in (200, 201), resp.text
    return resp.json()


def test_official_cause_list_case_number_matching_rejects_substrings_and_cross_prefix() -> None:
    matter_cs = SimpleNamespace(case_number="CS(COMM) 412/2026")
    matter_wp = SimpleNamespace(case_number="W.P.(C) No. 012 of 2026")

    # Substring '12' inside '412' and different prefix must never collide.
    assert not _case_number_matches(
        matter_cs, case_type="WP(C)", case_number="12", case_year=2026
    )
    assert not _case_number_matches(
        matter_cs, case_type="CS(COMM)", case_number="12", case_year=2026
    )
    assert not _case_number_matches(
        matter_wp, case_type="CS(COMM)", case_number="12", case_year=2026
    )

    # Exact structural match across formatting variations succeeds.
    assert _case_number_matches(
        matter_cs, case_type="CS(COMM)", case_number="412", case_year=2026
    )
    assert _case_number_matches(
        matter_wp, case_type="WP(C)", case_number="12", case_year=2026
    )


def test_official_cause_list_override_enforces_ethical_wall_and_disposed_matter_fence(
    client: TestClient,
) -> None:
    admin_token, company_id, admin_mid = _bootstrap(
        client, slug="audit-cl-wall", email="owner@clwall.in"
    )
    lawyer_token, lawyer_mid = _add_lawyer(
        client,
        admin_token=admin_token,
        slug="audit-cl-wall",
        email="walled@clwall.in",
        full_name="Adv. Walled Lawyer",
    )
    matter = _create_matter(
        client,
        admin_token,
        code="CL-2026-001",
        title="Cause List Fence Matter",
        case_number="WP(C) 88/2026",
    )
    matter_id = matter["id"]

    listing_date = (date.today() + timedelta(days=1)).isoformat()
    ingest = client.post(
        "/api/cause-lists/official/ingest",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={
            "court_name": "High Court of Delhi",
            "listing_date": listing_date,
            "list_type": "daily",
            "entries": [
                {
                    "case_type": "WP(C)",
                    "case_number": "88",
                    "case_year": 2026,
                    "court_number": "Court 4",
                    "item_number": "15",
                    "judge_name": "Hon'ble Justice R. Verma",
                }
            ],
        },
    )
    assert ingest.status_code in (200, 201), ingest.text
    entries = ingest.json()["entries"]
    assert len(entries) == 1
    entry_id = entries[0]["id"]
    assert entries[0]["matter_id"] == matter_id

    # Wall off the second lawyer from the matched matter.
    with get_session_factory()() as db:
        db.add(
            EthicalWall(
                company_id=company_id,
                matter_id=matter_id,
                excluded_membership_id=lawyer_mid,
                reason="Conflict wall",
                created_by_membership_id=admin_mid,
            )
        )
        db.commit()

    walled_resp = client.patch(
        f"/api/cause-lists/official/entries/{entry_id}",
        headers={"Authorization": f"Bearer {lawyer_token}"},
        json={"court_number": "Court 9"},
    )
    assert walled_resp.status_code == 404, walled_resp.text

    # Reload matter after cause-list ingest (which updates updated_at) and dispose it;
    # override must now fail with 409 operational fence.
    refreshed = client.get(
        f"/api/matters/{matter_id}",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert refreshed.status_code == 200, refreshed.text
    current_matter = refreshed.json()
    dispose = client.patch(
        f"/api/matters/{matter_id}/lifecycle/status",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={
            "to_status": "disposed",
            "expected_from_status": current_matter["status"],
            "expected_updated_at": current_matter["updated_at"],
            "reason": "Disposed for audit fence test",
        },
    )
    assert dispose.status_code == 200, dispose.text

    disposed_override = client.patch(
        f"/api/cause-lists/official/entries/{entry_id}",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"court_number": "Court 12"},
    )
    assert disposed_override.status_code == 409, disposed_override.text


def test_judge_profile_portfolio_count_respects_ethical_wall(
    client: TestClient,
) -> None:
    admin_token, company_id, admin_mid = _bootstrap(
        client, slug="audit-judge-wall", email="owner@judgewall.in"
    )
    lawyer_token, lawyer_mid = _add_lawyer(
        client,
        admin_token=admin_token,
        slug="audit-judge-wall",
        email="walled@judgewall.in",
        full_name="Adv. Walled Counsel",
    )
    judge_name = "Justice Arvind Deshmukh"
    matter = _create_matter(
        client,
        admin_token,
        code="JDG-2026-001",
        title="Confidential Judge Matter",
        judge_name=judge_name,
    )
    matter_id = matter["id"]

    with get_session_factory()() as db:
        court = Court(
            name=f"Audit Wall High Court {uuid4().hex[:6]}",
            short_name="AWHC",
            forum_level="high_court",
        )
        db.add(court)
        db.flush()
        judge = Judge(court_id=court.id, full_name=judge_name)
        db.add(judge)
        db.add(
            EthicalWall(
                company_id=company_id,
                matter_id=matter_id,
                excluded_membership_id=lawyer_mid,
                reason="Ethical wall on judge matter",
                created_by_membership_id=admin_mid,
            )
        )
        db.commit()
        judge_id = judge.id

    admin_profile = client.get(
        f"/api/courts/judges/{judge_id}",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    lawyer_profile = client.get(
        f"/api/courts/judges/{judge_id}",
        headers={"Authorization": f"Bearer {lawyer_token}"},
    )
    assert admin_profile.status_code == 200, admin_profile.text
    assert lawyer_profile.status_code == 200, lawyer_profile.text
    assert admin_profile.json()["portfolio_matter_count"] == 1
    assert lawyer_profile.json()["portfolio_matter_count"] == 0


def test_recipient_inbox_updates_operational_ip_docket_notification(
    client: TestClient,
) -> None:
    admin_token, company_id, admin_mid = _bootstrap(
        client, slug="audit-ip-inbox", email="owner@ipinbox.in"
    )
    with get_session_factory()() as db:
        docket = IpDocketRecord(
            company_id=company_id,
            record_type="trademark",
            title="CASEOPS WORD MARK",
            status="active",
            created_by_membership_id=admin_mid,
        )
        db.add(docket)
        db.flush()
        note = InAppNotification(
            company_id=company_id,
            recipient_membership_id=admin_mid,
            event_type="ip_deadline_due",
            source_type="ip_deadline",
            source_id=docket.id,
            title="IP deadline due in 3 days",
            body="File renewal statement before deadline.",
            status="unread",
        )
        db.add(note)
        db.flush()
        intent = NotificationDeliveryIntent(
            company_id=company_id,
            recipient_membership_id=admin_mid,
            ip_docket_id=docket.id,
            in_app_notification_id=note.id,
            channel="in_app",
            event_type=note.event_type,
            source_type=note.source_type,
            source_id=note.source_id,
            idempotency_key=f"audit-ip-{uuid4().hex[:12]}",
            status="delivered",
            delivered_at=datetime.now(UTC),
            title=note.title,
            body=note.body,
        )
        db.add(intent)
        db.commit()
        note_id = note.id

    inbox = client.get(
        "/api/recipient-inbox",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert inbox.status_code == 200, inbox.text
    ids = [item["id"] for item in inbox.json()["items"]]
    assert note_id in ids

    mark_read = client.patch(
        f"/api/recipient-inbox/{note_id}",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"status": "read", "expected_status": "unread"},
    )
    assert mark_read.status_code == 200, mark_read.text
    assert mark_read.json()["status"] == "read"

    dismiss = client.patch(
        f"/api/recipient-inbox/{note_id}",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"status": "dismissed", "expected_status": "read"},
    )
    assert dismiss.status_code == 200, dismiss.text
    assert dismiss.json()["status"] == "dismissed"


def test_drive_filename_sanitization_strips_controls_and_preserves_unicode() -> None:
    cleaned = _safe_drive_download_filename('प्रपत्र\r\n"2026"/\\file\x00.pdf')
    assert "\r" not in cleaned
    assert "\n" not in cleaned
    assert '"' not in cleaned
    assert "/" not in cleaned
    assert "\\" not in cleaned
    assert "\x00" not in cleaned
    assert "प्रपत्र" in cleaned


def test_calendar_event_update_invalid_task_status_returns_422(
    client: TestClient,
) -> None:
    token, _, _ = _bootstrap(client, slug="audit-cal-422", email="owner@cal422.in")
    matter = _create_matter(client, token, code="CAL-2026-001", title="Calendar Status Matter")
    task_resp = client.post(
        f"/api/matters/{matter['id']}/tasks",
        headers={"Authorization": f"Bearer {token}"},
        json={"title": "File reply affidavit", "priority": "high"},
    )
    assert task_resp.status_code in (200, 201), task_resp.text
    task_id = task_resp.json()["id"]

    bad_patch = client.patch(
        f"/api/calendar/events/task:{task_id}",
        headers={"Authorization": f"Bearer {token}"},
        json={"status": "cancelled"},
    )
    assert bad_patch.status_code == 422, bad_patch.text


def test_hearing_patch_clears_outcome_note_and_calendar_exposes_vc_fields(
    client: TestClient,
) -> None:
    token, _, _ = _bootstrap(client, slug="audit-hearing-vc", email="owner@hearingvc.in")
    matter = _create_matter(client, token, code="HRG-2026-001", title="VC Hearing Matter")
    hearing_day = (date.today() + timedelta(days=2)).isoformat()
    created = client.post(
        f"/api/matters/{matter['id']}/hearings",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "hearing_on": hearing_day,
            "forum_name": "High Court of Delhi",
            "purpose": "Final arguments",
            "hearing_mode": "virtual",
            "meeting_url": "https://meet.nic.in/court-room-4",
            "location_text": "Courtroom 4 VC",
            "outcome_note": "Initial adjourned note",
        },
    )
    assert created.status_code in (200, 201), created.text
    hearing = created.json()
    assert hearing["outcome_note"] == "Initial adjourned note"

    # Calendar events response must include VC hearing fields.
    cal = client.get(
        f"/api/calendar/events?from={hearing_day}&to={hearing_day}",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert cal.status_code == 200, cal.text
    matching = [ev for ev in cal.json()["events"] if ev["source_id"] == hearing["id"]]
    assert len(matching) == 1
    assert matching[0]["hearing_mode"] == "virtual"
    assert matching[0]["meeting_url"] == "https://meet.nic.in/court-room-4"
    assert matching[0]["location_text"] == "Courtroom 4 VC"

    # Explicitly clearing outcome_note to null must persist None.
    cleared = client.patch(
        f"/api/matters/{matter['id']}/hearings/{hearing['id']}",
        headers={"Authorization": f"Bearer {token}"},
        json={"outcome_note": None},
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["outcome_note"] is None


def test_delete_task_linked_to_ip_obligation_returns_409(
    client: TestClient,
    registered_intake,
) -> None:
    from caseops_api.db.ip_specialist_models import IpSpecialistObligationLink

    headers, record, pin = specialist_workflows.start(client, "licensing")
    instrument = specialist_workflows.source_set(client, headers, record, pin, "instrument")
    facts = specialist_workflows.licence_facts(instrument)
    facts.update(
        extracted_by="document_extraction",
        interpretation="issues_open",
        issues=[{"clause": "Clause 3", "question": "Scope", "source": pin}],
    )
    draft = specialist_workflows.save(client, headers, record, facts, status=201).json()
    reviewed = {
        **facts,
        "interpretation": "reviewed",
        "review_reason": "Reviewed for obligation test",
        "issues": [{**facts["issues"][0], "resolution": "Resolved"}],
        "status": "active",
    }
    active = specialist_workflows.save(client, headers, record, reviewed, draft, status=200).json()
    obligation_resp = client.post(
        specialist_workflows.url(record, active) + "/obligations",
        headers={**headers, "Idempotency-Key": str(uuid4())},
        json={
            "expected_version": active["version"],
            "expected_lifecycle_version": record["lifecycle_version"],
            "kind": "notice",
            "title": "Contractual notice",
            "due_on_as_supplied": "2026-10-03",
            "source": pin,
        },
    )
    assert obligation_resp.status_code == 201, obligation_resp.text
    obligation_task_id = obligation_resp.json()["task_id"]

    # Create a matter-scoped task and bind the specialist obligation link to it
    # (valid under the FK on matter_tasks(id, company_id)) to prove delete_matter_task
    # returns HTTP 409 instead of a 500 IntegrityError.
    token = headers["Authorization"].removeprefix("Bearer ")
    matter = _create_matter(client, token, code="IPOB-2026-001", title="Obligation Linked Matter")
    task_resp = client.post(
        f"/api/matters/{matter['id']}/tasks",
        headers=headers,
        json={"title": "Obligation-linked matter task", "priority": "high"},
    )
    assert task_resp.status_code in (200, 201), task_resp.text
    matter_task_id = task_resp.json()["id"]

    with get_session_factory()() as db:
        from caseops_api.db.models import IpRelatedRightObligation

        existing_link = db.scalar(
            select(IpSpecialistObligationLink).where(
                IpSpecialistObligationLink.task_id == obligation_task_id
            )
        )
        assert existing_link is not None
        existing_ob = db.get(IpRelatedRightObligation, existing_link.obligation_id)
        assert existing_ob is not None
        matter_ob = IpRelatedRightObligation(
            company_id=existing_ob.company_id,
            docket_id=existing_ob.docket_id,
            title_interest_id=existing_ob.title_interest_id,
            obligation_type="notice",
            title="Matter-task linked specialist obligation",
            due_on=existing_ob.due_on,
            owner_membership_id=existing_ob.owner_membership_id,
            status="open",
            evidence_reference=existing_ob.evidence_reference,
        )
        db.add(matter_ob)
        db.flush()
        db.add(
            IpSpecialistObligationLink(
                obligation_id=matter_ob.id,
                docket_id=existing_link.docket_id,
                company_id=existing_link.company_id,
                workflow_id=existing_link.workflow_id,
                task_id=matter_task_id,
                document_id=existing_link.document_id,
                document_version_id=existing_link.document_version_id,
                content_sha256=existing_link.content_sha256,
                locator=existing_link.locator,
            )
        )
        db.commit()

    delete_resp = client.delete(
        f"/api/matters/{matter['id']}/tasks/{matter_task_id}",
        headers=headers,
    )
    assert delete_resp.status_code == 409, delete_resp.text
    with get_session_factory()() as db:
        assert db.get(MatterTask, matter_task_id) is not None

    # Positive control: an unlinked task on the same matter still deletes cleanly.
    plain_task_resp = client.post(
        f"/api/matters/{matter['id']}/tasks",
        headers=headers,
        json={"title": "Ordinary deletable matter task", "priority": "medium"},
    )
    assert plain_task_resp.status_code in (200, 201), plain_task_resp.text
    plain_task_id = plain_task_resp.json()["id"]
    plain_delete = client.delete(
        f"/api/matters/{matter['id']}/tasks/{plain_task_id}",
        headers=headers,
    )
    assert plain_delete.status_code == 200, plain_delete.text
    with get_session_factory()() as db:
        assert db.get(MatterTask, plain_task_id) is None


def test_ios_billing_403_copy_is_apple_311_neutral(client: TestClient) -> None:
    token, _, _ = _bootstrap(client, slug="audit-ios-311", email="owner@ios311.in")
    resp = client.post(
        "/api/billing/wallet/topup",
        headers={
            "Authorization": f"Bearer {token}",
            "X-CaseOps-Client-Platform": "ios",
        },
        json={"amount_minor": 100000},
    )
    assert resp.status_code == 403, resp.text
    detail = resp.json().get("detail", "")
    assert detail == "This billing action is not available in the iOS app."
    for forbidden in ("web", "android", "browser", "caseops.ai", "http"):
        assert forbidden not in detail.lower()


def test_notification_links_resolve_real_routes() -> None:
    docket_id = "11111111-1111-4111-8111-111111111111"
    pub_id = "22222222-2222-4222-8222-222222222222"
    portal_path = resolve_notification_action_path(
        source_type="portal_publication",
        source_id=pub_id,
        ip_docket_id=docket_id,
        metadata={"publication_id": pub_id},
        portal_recipient=True,
    )
    assert portal_path == f"/portal/ip/{docket_id}"

    no_docket_portal = resolve_notification_action_path(
        source_type="portal_publication",
        source_id=pub_id,
        metadata={"publication_id": pub_id},
        portal_recipient=True,
    )
    assert no_docket_portal == "/portal"


def test_calendar_candidate_accept_idempotent_and_reject_after_accept_409(
    client: TestClient,
) -> None:
    token, company_id, _ = _bootstrap(
        client, slug="audit-cand-lock", email="owner@candlock.in"
    )
    matter = _create_matter(client, token, code="CND-2026-001", title="Candidate Lock Matter")
    matter_id = matter["id"]

    with get_session_factory()() as db:
        candidate = CalendarEventCandidate(
            company_id=company_id,
            provider="google_calendar",
            provider_event_id="evt-audit-lock-1",
            title="High Court Hearing - CND-2026-001",
            starts_at=datetime.now(UTC) + timedelta(days=3),
            ends_at=datetime.now(UTC) + timedelta(days=3, hours=1),
            suggested_matter_id=matter_id,
            status=CalendarEventCandidateStatus.NEW,
        )
        db.add(candidate)
        db.commit()
        cand_id = candidate.id

    first = client.patch(
        f"/api/calendar/provider-event-candidates/{cand_id}",
        headers={"Authorization": f"Bearer {token}"},
        json={"action": "accept", "matter_id": matter_id},
    )
    assert first.status_code == 200, first.text
    first_hearing_id = first.json()["hearing_id"]
    assert first_hearing_id

    # Second accept must be idempotent and never create a duplicate hearing.
    second = client.patch(
        f"/api/calendar/provider-event-candidates/{cand_id}",
        headers={"Authorization": f"Bearer {token}"},
        json={"action": "accept", "matter_id": matter_id},
    )
    assert second.status_code == 200, second.text
    assert second.json()["hearing_id"] == first_hearing_id

    with get_session_factory()() as db:
        hearings = db.scalars(
            select(MatterHearing).where(MatterHearing.matter_id == matter_id)
        ).all()
        assert len(hearings) == 1

    # Rejecting an already-accepted candidate must fail with 409.
    rejected = client.patch(
        f"/api/calendar/provider-event-candidates/{cand_id}",
        headers={"Authorization": f"Bearer {token}"},
        json={"action": "reject"},
    )
    assert rejected.status_code == 409, rejected.text


def test_display_board_bench_aware_matching(client: TestClient) -> None:
    token, company_id, admin_mid = _bootstrap(
        client, slug="audit-bench-match", email="owner@benchmatch.in"
    )
    matter = _create_matter(
        client,
        token,
        code="NCLT-2026-001",
        title="NCLT Mumbai CIRP",
        court_name="NCLT",
        forum_city="Mumbai",
    )
    matter_id = matter["id"]
    today = date.today()
    with get_session_factory()() as db:
        db.add(
            MatterHearing(
                company_id=company_id,
                matter_id=matter_id,
                hearing_on=today,
                forum_name="NCLT",
                court_number="Court 1",
                item_number="12",
                purpose="Admission",
            )
        )
        db.commit()

        company = db.get(Company, company_id)
        membership = db.get(CompanyMembership, admin_mid)
        assert company is not None and membership is not None
        user = db.get(User, membership.user_id)
        assert user is not None
        ctx = SessionContext(
            company=company,
            membership=membership,
            user=user,
        )
        now = datetime.now(UTC)
        prefetched_rooms = [
            LiveDisplayBoardCourtItem(
                portal_key="nclt_blr",
                court_name="NCLT",
                bench_name="Bengaluru Bench",
                court_number="Court 1",
                running_item_number="11",
                session_status="in_session",
                source_url="https://nclt.gov.in/display-board/bengaluru",
                updated_at=now,
            ),
            LiveDisplayBoardCourtItem(
                portal_key="nclt_mum",
                court_name="NCLT",
                bench_name="Mumbai Bench",
                court_number="Court 1",
                running_item_number="10",
                session_status="in_session",
                source_url="https://nclt.gov.in/display-board/mumbai",
                updated_at=now,
            ),
        ]
        res = get_live_display_boards_for_workspace(
            db,
            context=ctx,
            listing_date=today,
            prefetched=(prefetched_rooms, ["nclt_blr", "nclt_mum"], {}, False),
        )
        matches = [m for m in res.matched_matters if m.matter_id == matter_id]
        assert len(matches) == 1
        assert matches[0].running_item_number == "10"


def test_clients_list_supports_server_side_type_and_kyc_filters(
    client: TestClient,
) -> None:
    token, _, _ = _bootstrap(client, slug="audit-clients-filter", email="owner@clientsfilter.in")
    c1 = client.post(
        "/api/clients/",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "name": "Apex Industries Ltd",
            "client_type": "corporate",
        },
    )
    assert c1.status_code in (200, 201), c1.text
    c1_id = c1.json()["id"]
    with get_session_factory()() as db:
        row = db.get(Client, c1_id)
        assert row is not None
        row.kyc_status = "verified"
        db.commit()

    c2 = client.post(
        "/api/clients/",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "name": "Rohan Kulkarni",
            "client_type": "individual",
        },
    )
    assert c2.status_code in (200, 201), c2.text

    filtered = client.get(
        "/api/clients/?client_type=corporate&kyc_status=verified",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert filtered.status_code == 200, filtered.text
    names = [row["name"] for row in filtered.json()["clients"]]
    assert names == ["Apex Industries Ltd"]


def test_portal_oc_invite_validates_task_matter_id_and_routes_multi_matter_tasks(
    client: TestClient,
) -> None:
    token, _, _ = _bootstrap(client, slug="audit-oc-invite", email="owner@ocinvite.in")
    m1 = _create_matter(client, token, code="OC-2026-001", title="Matter One")
    m2 = _create_matter(client, token, code="OC-2026-002", title="Matter Two")
    m3 = _create_matter(client, token, code="OC-2026-003", title="Uninvited Matter Three")

    # Reject a task whose explicit matter_id is not included in matter_ids.
    bad = client.post(
        "/api/admin/portal/invitations",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "email": "counsel@external.in",
            "full_name": "External Counsel",
            "role": "outside_counsel",
            "matter_ids": [m1["id"], m2["id"]],
            "can_upload": True,
            "tasks": [
                {
                    "title": "Draft written submissions",
                    "matter_id": m3["id"],
                    "requires_document": False,
                }
            ],
        },
    )
    assert bad.status_code == 422, bad.text

    # Explicit matter_id inside matter_ids routes the task cleanly to that exact matter.
    good = client.post(
        "/api/admin/portal/invitations",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "email": "counsel@external.in",
            "full_name": "External Counsel",
            "role": "outside_counsel",
            "matter_ids": [m1["id"], m2["id"]],
            "can_upload": True,
            "tasks": [
                {
                    "title": "Draft Matter Two reply",
                    "matter_id": m2["id"],
                    "requires_document": False,
                }
            ],
        },
    )
    assert good.status_code == 201, good.text
    tasks = good.json()["tasks"]
    assert len(tasks) == 1
    assert tasks[0]["matter_id"] == m2["id"]
