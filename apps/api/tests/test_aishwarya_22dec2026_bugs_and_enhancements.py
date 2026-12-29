"""Comprehensive backend regressions for ALL 15 Dec 22, 2026 items:
- CaseOps_Bugs_Asihwarya22Dec2026.xlsx: BUG-01, BUG-02, BUG-03, BUG-04, BUG-06, BUG-07, BUG-08
- CaseOps_Import_Order_Enhancement.docx: IMP-001 (Bulk Order & Judgment Import)
- CaseOps_Enhancements.docx: ENH-001..ENH-004 (Related Matters, Alerts, VC, Official Cause Lists)
- Player2_MoM.docx: P2-001 (eCourts Sync), P2-002 (Outside Counsel), P2-003 (Portfolio Columns)
"""

from __future__ import annotations

import csv
import io
from datetime import UTC, date, datetime, timedelta
from unittest.mock import patch
from uuid import uuid4

import openpyxl
import pypdfium2 as pdfium
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.models import (
    AuditEvent,
    AuthorityDocument,
    Communication,
    Company,
    CompanyMembership,
    EmailSuppression,
    Matter,
    MatterAttachment,
    MatterHearing,
    MatterHearingStatus,
    MatterStatus,
    TrackedCase,
    TrackedCaseBookmark,
    TrackedCaseUpdate,
    User,
    WorkspaceAlertState,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.case_tracking import (
    ProviderCaseSnapshot,
    _tracked_case_identity_key,
    apply_snapshot,
    map_ecourts_status_to_matter_status,
)
from caseops_api.services.court_vc_links import detect_vc_platform
from caseops_api.services.field_validation import validate_meaningful_text
from caseops_api.services.session_context import SessionContext
from tests.test_auth_company import auth_headers


def _bootstrap(client: TestClient, slug: str) -> dict:
    resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"Dec22 {slug}",
            "company_slug": f"dec22-{slug}",
            "company_type": "law_firm",
            "owner_full_name": f"Owner {slug.title()}",
            "owner_email": f"owner-{slug}@dec22.example",
            "owner_password": "Dec22OwnerPassword123!",
        },
    )
    assert resp.status_code == 200, resp.text
    payload = resp.json()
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


def _create_user(
    client: TestClient,
    token: str,
    full_name: str,
    email: str,
    role: str = "member",
    password: str = "Dec22UserPassword123!",
) -> dict:
    resp = client.post(
        "/api/companies/current/users",
        headers=auth_headers(token),
        json={
            "full_name": full_name,
            "email": email,
            "password": password,
            "role": role,
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _login(client: TestClient, slug: str, email: str, password: str) -> dict:
    resp = client.post(
        "/api/auth/login",
        json={"company_slug": slug, "email": email, "password": password},
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _create_matter(client: TestClient, token: str, **overrides: object) -> dict:
    payload: dict[str, object] = {
        "matter_code": f"DEC22-{uuid4().hex[:6].upper()}",
        "title": "Acme Infrastructure v. Horizon Builders",
        "matter_type": "litigation",
        "forum_level": "high_court",
        "court_name": "Delhi High Court",
        "case_number": "CS(COMM) 412/2026",
        "client_name": "Acme Infrastructure Pvt Ltd",
        "opposing_party": "Horizon Builders Ltd",
        "practice_area": "Commercial Litigation",
        "status": "active",
    }
    payload.update(overrides)
    resp = client.post("/api/matters/", headers=auth_headers(token), json=payload)
    assert resp.status_code == 200, resp.text
    return resp.json()


def _pdf_text(content: bytes) -> str:
    doc = pdfium.PdfDocument(io.BytesIO(content))
    try:
        return "\n".join(doc[i].get_textpage().get_text_range() for i in range(len(doc)))
    finally:
        doc.close()


# ---------------------------------------------------------------------------
# BUG-06: Research -> Draft markdown headings allowed; garbage still rejected
# ---------------------------------------------------------------------------


def test_bug06_markdown_headings_allowed_while_gibberish_still_rejected() -> None:
    markdown_research = (
        "# Legal Research Summary\n"
        "## Issue\n"
        "### Whether arbitration clause survives termination\n"
        "#### Authority: Perkins Eastman Architects DPC v. HSCC (India) Ltd\n"
        "Section 11(6) of the Arbitration and Conciliation Act, 1996 governs appointment."
    )
    cleaned = validate_meaningful_text(
        markdown_research,
        field_label="Research notes",
        required=True,
        min_length=5,
        max_length=10000,
        allow_multiline=True,
    )
    assert cleaned is not None
    assert "### Whether arbitration clause survives termination" in cleaned
    assert "#### Authority: Perkins Eastman" in cleaned

    # Bare repeated symbols / gibberish must STILL be rejected.
    for garbage in ("#####", "@@@@@", "!!!!!", "$$$$$", "$%%$$#$$@!#$%5", "####   \n###"):
        rejected = False
        try:
            validate_meaningful_text(
                garbage,
                field_label="Research notes",
                required=True,
                min_length=2,
                max_length=500,
                allow_multiline=True,
            )
        except ValueError:
            rejected = True
        assert rejected, f"Expected garbage text {garbage!r} to be rejected"


# ---------------------------------------------------------------------------
# BUG-07: Task assignment email notifications (create, reassign, suppression)
# ---------------------------------------------------------------------------


def test_bug07_task_assignment_and_reassignment_email_dispatch(client: TestClient) -> None:
    boot = _bootstrap(client, "bug07")
    token = str(boot["access_token"])
    alice = _create_user(client, token, "Alice Counsel", "alice-bug07@dec22.example")
    bob = _create_user(client, token, "Bob Associate", "bob-bug07@dec22.example")
    matter = _create_matter(client, token, title="Zenith Steel v. Apex Logistics")

    sent_emails: list[dict[str, object]] = []

    def _fake_send(**kwargs: object) -> tuple[bool, str, None]:
        sent_emails.append(dict(kwargs))
        return True, f"msg-{len(sent_emails)}", None

    class _FakeSettings:
        sendgrid_api_key = "SG.test-key"
        sendgrid_sender_email = "noreply@caseops.ai"
        web_base_url = "https://caseops.ai"

    with (
        patch("caseops_api.services.task_notifications.get_settings", return_value=_FakeSettings()),
        patch(
            "caseops_api.services.sendgrid_transport._send_via_sendgrid",
            side_effect=_fake_send,
        ),
    ):
        # 1. Create task assigned to Alice -> sends "New Task Assigned" email with all fields.
        create_resp = client.post(
            f"/api/matters/{matter['id']}/tasks",
            headers=auth_headers(token),
            json={
                "title": "Draft rejoinder affidavit",
                "owner_membership_id": alice["membership_id"],
                "due_on": (date.today() + timedelta(days=5)).isoformat(),
                "priority": "high",
            },
        )
        assert create_resp.status_code == 200, create_resp.text
        task = create_resp.json()

        assert len(sent_emails) == 1
        mail1 = sent_emails[0]
        assert mail1["to_email"] == "alice-bug07@dec22.example"
        assert "New Task Assigned" in str(mail1["subject"])
        body_text = str(mail1.get("body_text", ""))
        assert "Draft rejoinder affidavit" in body_text
        assert "Zenith Steel v. Apex Logistics" in body_text
        assert "Alice Counsel" in body_text
        assert "High" in body_text or "high" in body_text
        assert "Dec22 bug07" in body_text

        # 2. Reassign task to Bob -> notifies Bob.
        patch_resp = client.patch(
            f"/api/matters/{matter['id']}/tasks/{task['id']}",
            headers=auth_headers(token),
            json={"owner_membership_id": bob["membership_id"]},
        )
        assert patch_resp.status_code == 200, patch_resp.text
        assert len(sent_emails) == 2
        assert sent_emails[1]["to_email"] == "bob-bug07@dec22.example"

        # 3. Updating title without changing assignee does NOT resend assignment email.
        patch_same = client.patch(
            f"/api/matters/{matter['id']}/tasks/{task['id']}",
            headers=auth_headers(token),
            json={"title": "Draft rejoinder affidavit v2"},
        )
        assert patch_same.status_code == 200, patch_same.text
        assert len(sent_emails) == 2

        # 4. Suppressed email does NOT send.
        with get_session_factory()() as session:
            session.add(
                EmailSuppression(
                    company_id=boot["company"]["id"],
                    recipient_email="alice-bug07@dec22.example",
                    reason="bounce",
                )
            )
            session.commit()

        suppressed_resp = client.post(
            f"/api/matters/{matter['id']}/tasks",
            headers=auth_headers(token),
            json={
                "title": "Suppressed recipient task",
                "owner_membership_id": alice["membership_id"],
                "priority": "medium",
            },
        )
        assert suppressed_resp.status_code == 200, suppressed_resp.text
        assert len(sent_emails) == 2

    with get_session_factory()() as session:
        comms = list(
            session.scalars(
                select(Communication).where(Communication.matter_id == matter["id"])
            ).all()
        )
        assert len(comms) >= 2
        audits = list(
            session.scalars(
                select(AuditEvent).where(
                    AuditEvent.matter_id == matter["id"],
                    AuditEvent.action == "matter_task.assignment_email_queued",
                )
            ).all()
        )
        assert len(audits) >= 2


# ---------------------------------------------------------------------------
# BUG-08: Workflows & Agents validation rejects invalid/gibberish inputs
# ---------------------------------------------------------------------------


def test_bug08_workflow_template_validation_rejects_gibberish_and_accepts_valid(
    client: TestClient,
) -> None:
    boot = _bootstrap(client, "bug08")
    token = str(boot["access_token"])

    # Gibberish name rejected
    bad_name = client.post(
        "/api/agentic-workflows/templates",
        headers=auth_headers(token),
        json={
            "slug": "bad-name-wf",
            "name": "@@@@@@@",
            "category": "litigation",
            "description": "Valid description here",
            "steps": [
                {
                    "step_id": "step_1",
                    "node_type": "human_approval_checkpoint",
                    "title": "Review pleadings",
                }
            ],
        },
    )
    assert bad_name.status_code == 422, bad_name.text

    # Gibberish description rejected
    bad_desc = client.post(
        "/api/agentic-workflows/templates",
        headers=auth_headers(token),
        json={
            "slug": "bad-desc-wf",
            "name": "Valid Workflow Name",
            "category": "litigation",
            "description": "#####",
            "steps": [
                {
                    "step_id": "step_1",
                    "node_type": "human_approval_checkpoint",
                    "title": "Review pleadings",
                }
            ],
        },
    )
    assert bad_desc.status_code == 422, bad_desc.text

    # Invalid step ID and gibberish step title rejected
    bad_step = client.post(
        "/api/agentic-workflows/templates",
        headers=auth_headers(token),
        json={
            "slug": "bad-step-wf",
            "name": "Valid Workflow Name",
            "category": "litigation",
            "description": "Clean description",
            "steps": [
                {
                    "step_id": "123!@#",
                    "node_type": "human_approval_checkpoint",
                    "title": "!!!!!",
                }
            ],
        },
    )
    assert bad_step.status_code == 422, bad_step.text

    # Valid workflow template accepted
    good = client.post(
        "/api/agentic-workflows/templates",
        headers=auth_headers(token),
        json={
            "slug": "litigation-brief-review",
            "name": "Litigation Brief Review",
            "category": "litigation",
            "description": "Verify pleadings, citations, and annexures before filing.",
            "steps": [
                {
                    "step_id": "step_verify",
                    "node_type": "human_approval_checkpoint",
                    "title": "Verify citations and annexures",
                }
            ],
        },
    )
    assert good.status_code in (200, 201), good.text


# ---------------------------------------------------------------------------
# BUG-02: Cause List dedicated Notes column (separate from Case Title)
# ---------------------------------------------------------------------------


def test_bug02_cause_list_dedicated_notes_column_in_preview_and_pdf(client: TestClient) -> None:
    boot = _bootstrap(client, "bug02")
    token = str(boot["access_token"])
    matter = _create_matter(client, token, title="Orion Textiles v. State")
    hearing_day = (date.today() + timedelta(days=3)).isoformat()
    h = client.post(
        f"/api/matters/{matter['id']}/hearings",
        headers=auth_headers(token),
        json={
            "hearing_on": hearing_day,
            "forum_name": "Delhi High Court",
            "purpose": "Arguments",
            "status": "scheduled",
        },
    )
    assert h.status_code == 200, h.text
    hearing_id = h.json()["id"]

    note = "Carry signed board resolution and compilation of judgments"
    saved = client.patch(
        "/api/cause-lists/rows",
        headers=auth_headers(token),
        json={"source": "hearings", "source_ref": hearing_id, "hearing_notes": note},
    )
    assert saved.status_code == 200, saved.text

    pdf = client.post(
        "/api/cause-lists/download",
        headers=auth_headers(token),
        json={"date_from": hearing_day, "date_to": hearing_day, "source": "hearings"},
    )
    assert pdf.status_code == 200, pdf.text
    text = _pdf_text(pdf.content)
    flat = " ".join(text.split())
    assert "Lawyer Notes" in flat
    assert "Hearing notes:" not in flat
    assert "Carry signed board resolution" in flat


# ---------------------------------------------------------------------------
# IMP-001: Case Tracking Bulk Order & Judgment Import ("Download All Files")
# ---------------------------------------------------------------------------


def test_imp001_bulk_order_import_preview_dedup_retry_and_permissions(client: TestClient) -> None:
    boot = _bootstrap(client, "imp001")
    token = str(boot["access_token"])
    company_id = boot["company"]["id"]
    _create_user(client, token, "Viewer User", "viewer-imp001@dec22.example", role="viewer")
    viewer_login = _login(
        client, "dec22-imp001", "viewer-imp001@dec22.example", "Dec22UserPassword123!"
    )
    viewer_token = str(viewer_login["access_token"])

    matter = _create_matter(client, token, cnr_number="DLHC010099882026")
    with get_session_factory()() as session:
        identity = _tracked_case_identity_key(
            cnr_number="DLHC010099882026",
            case_number=None,
            court_code="DLHC",
        )
        tc = TrackedCase(
            company_id=company_id,
            provider="ecourtsindia",
            identity_key=identity,
            cnr_number="DLHC010099882026",
            normalized_cnr_number="DLHC010099882026",
            court_code="DLHC",
            case_number="CS(COMM) 412/2026",
            case_title=matter["title"],
            court_name="Delhi High Court",
            current_status="Pending",
        )
        session.add(tc)
        session.flush()
        bm = TrackedCaseBookmark(
            company_id=company_id,
            tracked_case_id=tc.id,
            matter_id=matter["id"],
            created_by_membership_id=boot["membership"]["id"],
            scope_key=f"matter:{matter['id']}",
            active_scope_key=f"matter:{matter['id']}",
            name=matter["matter_code"],
        )
        session.add(bm)
        session.flush()
        bm_viewer = TrackedCaseBookmark(
            company_id=company_id,
            tracked_case_id=tc.id,
            created_by_membership_id=viewer_login["membership"]["id"],
            matter_id=matter["id"],
            scope_key=matter["id"],
            active_scope_key=matter["id"],
            name=matter["matter_code"],
        )
        session.add(bm_viewer)
        session.flush()
        u1 = TrackedCaseUpdate(
            company_id=company_id,
            tracked_case_id=tc.id,
            update_type="new_order",
            source_record_key="ord-1",
            title="Interim Stay Order",
            summary="Interim stay granted.",
            order_date=date(2026, 11, 10),
            source_url="https://delhihighcourt.nic.in/orders/ord-1.pdf",
            current_hash="hash-ord-1",
        )
        u2 = TrackedCaseUpdate(
            company_id=company_id,
            tracked_case_id=tc.id,
            update_type="new_judgment",
            source_record_key="ord-2",
            title="Undated Procedural Order",
            summary="Order without source date.",
            order_date=None,
            source_url="https://delhihighcourt.nic.in/orders/ord-2.pdf",
            current_hash="hash-ord-2",
        )
        u3 = TrackedCaseUpdate(
            company_id=company_id,
            tracked_case_id=tc.id,
            update_type="new_order",
            source_record_key="ord-3",
            title="Flaky Network Order",
            summary="Transiently fails first attempt.",
            order_date=date(2026, 12, 1),
            source_url="https://delhihighcourt.nic.in/orders/ord-3.pdf",
            current_hash="hash-ord-3",
        )
        session.add_all([u1, u2, u3])
        session.commit()
        bookmark_id = bm.id
        viewer_bookmark_id = bm_viewer.id

    # Viewer lacks documents:upload -> preview shows can_upload_documents=False & POST returns 403.
    v_prev = client.get(
        f"/api/case-tracking/bookmarks/{viewer_bookmark_id}/bulk-order-import/preview",
        headers=auth_headers(viewer_token),
    )
    assert v_prev.status_code == 200, v_prev.text
    assert v_prev.json()["can_upload_documents"] is False

    v_start = client.post(
        f"/api/case-tracking/bookmarks/{viewer_bookmark_id}/bulk-order-import",
        headers=auth_headers(viewer_token),
    )
    assert v_start.status_code == 403

    # Owner preview sees all 3 files.
    prev = client.get(
        f"/api/case-tracking/bookmarks/{bookmark_id}/bulk-order-import/preview",
        headers=auth_headers(token),
    )
    assert prev.status_code == 200, prev.text
    assert prev.json()["available_count"] == 3
    assert prev.json()["can_upload_documents"] is True

    attempt_counter = {"ord-3": 0}

    def _mock_fetch(session_arg, *, context, bookmark, update, transport=None):
        _ = (session_arg, context, bookmark, transport)
        if update.source_record_key == "ord-3" and attempt_counter["ord-3"] == 0:
            attempt_counter["ord-3"] += 1
            raise RuntimeError("Upstream 503 timeout")
        payload_bytes = f"%PDF-1.4\n% mock order {update.source_record_key}\n%%EOF\n".encode()
        return payload_bytes, "application/pdf", f"{update.source_record_key}.pdf", 200

    with patch(
        "caseops_api.services.bulk_order_imports._fetch_server_side_order_bytes",
        side_effect=_mock_fetch,
    ):
        job_resp = client.post(
            f"/api/case-tracking/bookmarks/{bookmark_id}/bulk-order-import",
            headers=auth_headers(token),
        )
        assert job_resp.status_code == 201, job_resp.text
        job = job_resp.json()
        assert job["status"] == "completed_with_errors"
        assert job["imported_files"] == 2
        assert job["failed_files"] == 1
        assert job["review_required_files"] == 1

        # Second import skips the 2 already-imported files (zero duplicates!).
        dup_resp = client.post(
            f"/api/case-tracking/bookmarks/{bookmark_id}/bulk-order-import",
            headers=auth_headers(token),
        )
        assert dup_resp.status_code == 201, dup_resp.text
        assert dup_resp.json()["duplicate_files"] == 2
        assert dup_resp.json()["imported_files"] == 1
        assert dup_resp.json()["failed_files"] == 0

        # Retry on original partial_failure job skips already imported cleanly.
        retry_resp = client.post(
            f"/api/case-tracking/bookmarks/{bookmark_id}/bulk-order-import/{job['id']}/retry-failed",
            headers=auth_headers(token),
        )
        assert retry_resp.status_code == 200, retry_resp.text
        assert retry_resp.json()["failed_files"] == 0

    with get_session_factory()() as session:
        attachments = list(
            session.scalars(
                select(MatterAttachment).where(MatterAttachment.matter_id == matter["id"])
            ).all()
        )
        assert len(attachments) == 3
        assert all(a.document_type == "order_judgment" for a in attachments)
        assert all(a.lifecycle_stage == "orders" for a in attachments)


# ---------------------------------------------------------------------------
# ENH-001: Court Registry + Related Matters Search + Deduplicated Import
# ---------------------------------------------------------------------------


def test_enh001_court_registry_related_search_and_explicit_import_with_dedupe(
    client: TestClient,
) -> None:
    boot = _bootstrap(client, "enh001")
    token = str(boot["access_token"])

    reg = client.get(
        "/api/matters/court-registry?forum_hierarchy=high_court", headers=auth_headers(token)
    )
    assert reg.status_code == 200, reg.text
    courts = reg.json()["courts"]
    assert any(c["court_name"] == "Delhi High Court" for c in courts)
    dhc = next(c for c in courts if c["court_name"] == "Delhi High Court")
    assert "W.P.(C)" in dhc["case_types"]
    assert dhc["official_portal_url"].startswith("https://")

    # Seed a verified AuthorityDocument to verify related-search + explicit Add to Workspace.
    with get_session_factory()() as session:
        session.add(
            AuthorityDocument(
                source="indian_kanoon_curated",
                adapter_name="curated",
                court_name="Delhi High Court",
                forum_level="high_court",
                document_type="judgment",
                title="Solaris Energy Pvt Ltd v. Grid Corporation",
                case_number="W.P.(C) 7744/2026",
                neutral_citation="2026:DHC:7744",
                decision_date=date(2026, 9, 12),
                canonical_key="solaris:7744",
                canonical_url="https://delhihighcourt.nic.in/judgments/7744",
                summary="Writ petition challenging tariff order under Electricity Act.",
            )
        )
        session.commit()

    search = client.get(
        "/api/matters/related-search?q=Solaris&court_name=Delhi%20High%20Court",
        headers=auth_headers(token),
    )
    assert search.status_code == 200, search.text
    records = search.json()["indian_court_records"]
    assert any("Solaris Energy" in r["title"] for r in records)

    # First explicit Add to Workspace imports the record.
    imp1 = client.post(
        "/api/matters/related-search/import",
        headers=auth_headers(token),
        json={
            "title": "Solaris Energy Pvt Ltd v. Grid Corporation",
            "court_name": "Delhi High Court",
            "case_type": "W.P.(C)",
            "case_number": "7744",
            "case_year": 2026,
            "cnr_number": "DLHC010077442026",
            "petitioner": "Solaris Energy Pvt Ltd",
            "respondent": "Grid Corporation",
            "source_name": "Delhi High Court",
        },
    )
    assert imp1.status_code == 200, imp1.text
    assert imp1.json()["outcome"] == "imported"
    created_id = imp1.json()["matter_id"]

    # Second import with same CNR does NOT duplicate.
    imp2 = client.post(
        "/api/matters/related-search/import",
        headers=auth_headers(token),
        json={
            "title": "Solaris Energy Pvt Ltd v. Grid Corporation",
            "court_name": "Delhi High Court",
            "cnr_number": "DLHC010077442026",
        },
    )
    assert imp2.status_code == 200, imp2.text
    assert imp2.json()["outcome"] == "already_exists"
    assert imp2.json()["matter_id"] == created_id

    # Third import with refresh_existing=True updates court metadata cleanly.
    imp3 = client.post(
        "/api/matters/related-search/import",
        headers=auth_headers(token),
        json={
            "title": "Solaris Energy Pvt Ltd v. Grid Corporation",
            "court_name": "Delhi High Court",
            "cnr_number": "DLHC010077442026",
            "judge_name": "Hon'ble Justice R. Verma",
            "courtroom": "Court 11",
            "refresh_existing": True,
        },
    )
    assert imp3.status_code == 200, imp3.text
    assert imp3.json()["outcome"] == "refreshed"


# ---------------------------------------------------------------------------
# ENH-002: Active Alerts Centre (filters, persisted actions, party rules)
# ---------------------------------------------------------------------------


def test_enh002_active_alerts_actions_filters_and_party_rules(client: TestClient) -> None:
    boot = _bootstrap(client, "enh002")
    token = str(boot["access_token"])
    company_id = boot["company"]["id"]
    matter = _create_matter(client, token, title="Apex Motors v. Metro Finance")

    with get_session_factory()() as session:
        session.add(
            WorkspaceAlertState(
                company_id=company_id,
                alert_key=f"status_changed:{matter['id']}:intake:active",
                event_type="status_changed",
                matter_id=matter["id"],
                title=f"Matter status updated: {matter['matter_code']}",
                summary="eCourts India reported Pending.",
                matched_party="Apex Motors",
                match_confidence="confirmed",
                match_reason="Exact CNR match",
                court_name="Delhi High Court",
                source_name="eCourts India",
                last_checked_at=datetime.now(UTC),
            )
        )
        session.commit()

    feed = client.get("/api/matters/active-alerts", headers=auth_headers(token))
    assert feed.status_code == 200, feed.text
    body = feed.json()
    assert body["last_checked_at"] is not None
    assert len(body["alerts"]) >= 1
    alert = body["alerts"][0]
    assert "/orders" not in alert["href"]
    assert alert["match_confidence"] == "confirmed"

    # Mark read -> unread_count drops -> unread filter excludes it.
    act_read = client.post(
        f"/api/matters/active-alerts/{alert['id']}/action",
        headers=auth_headers(token),
        json={"action": "mark_read", "matter_id": matter["id"]},
    )
    assert act_read.status_code == 200, act_read.text
    assert act_read.json()["is_read"] is True

    unread_feed = client.get(
        "/api/matters/active-alerts?read_state=unread", headers=auth_headers(token)
    )
    assert unread_feed.status_code == 200
    assert all(a["id"] != alert["id"] for a in unread_feed.json()["alerts"])

    # Acknowledge & dismiss -> excluded unless include_dismissed=true.
    act_ack = client.post(
        f"/api/matters/active-alerts/{alert['id']}/action",
        headers=auth_headers(token),
        json={"action": "acknowledge", "matter_id": matter["id"]},
    )
    assert act_ack.status_code == 200 and act_ack.json()["acknowledged_at"] is not None

    act_dis = client.post(
        f"/api/matters/active-alerts/{alert['id']}/action",
        headers=auth_headers(token),
        json={"action": "dismiss", "matter_id": matter["id"]},
    )
    assert act_dis.status_code == 200 and act_dis.json()["dismissed_at"] is not None

    after_dismiss = client.get("/api/matters/active-alerts", headers=auth_headers(token))
    assert all(a["id"] != alert["id"] for a in after_dismiss.json()["alerts"])

    with_dismissed = client.get(
        "/api/matters/active-alerts?include_dismissed=true", headers=auth_headers(token)
    )
    assert any(a["id"] == alert["id"] for a in with_dismissed.json()["alerts"])

    # Party alias & mute rules CRUD.
    rule = client.post(
        "/api/matters/active-alerts/party-rules",
        headers=auth_headers(token),
        json={
            "rule_kind": "alias",
            "canonical_party": "Apex Motors Pvt Ltd",
            "alias_name": "Apex Motors",
        },
    )
    assert rule.status_code == 201, rule.text
    rule_id = rule.json()["id"]

    rules_list = client.get("/api/matters/active-alerts/party-rules", headers=auth_headers(token))
    assert rules_list.status_code == 200
    assert any(r["id"] == rule_id for r in rules_list.json()["rules"])

    del_rule = client.delete(
        f"/api/matters/active-alerts/party-rules/{rule_id}", headers=auth_headers(token)
    )
    assert del_rule.status_code == 204


# ---------------------------------------------------------------------------
# ENH-003: Per-court/bench/room VC Links, platform detection, version history
# ---------------------------------------------------------------------------


def test_enh003_courtroom_vc_resolution_platform_detection_and_history(client: TestClient) -> None:
    assert detect_vc_platform("https://delhihighcourt.webex.com/meet/court05") == "Cisco Webex"
    assert detect_vc_platform("https://zoom.us/j/1234567890") == "Zoom"
    assert (
        detect_vc_platform("https://delhihighcourt.nic.in/virtual-court")
        == "Official Court VC Portal"
    )

    boot = _bootstrap(client, "enh003")
    token = str(boot["access_token"])

    # Reject non-HTTPS / javascript: URLs.
    bad = client.post(
        "/api/matters/vc-links",
        headers=auth_headers(token),
        json={
            "court_name": "Delhi High Court",
            "meeting_url": "javascript:alert(1)",
        },
    )
    assert bad.status_code == 422

    # Save v1 verified courtroom link.
    v1 = client.post(
        "/api/matters/vc-links",
        headers=auth_headers(token),
        json={
            "court_name": "Delhi High Court",
            "bench_name": "Principal Seat",
            "courtroom_number": "Court 05",
            "meeting_url": "https://delhihighcourt.webex.com/meet/court05-v1",
            "meeting_id": "2511 000 0001",
            "is_portal_only": False,
            "source_name": "Delhi High Court Daily Notice",
            "source_url": "https://delhihighcourt.nic.in/virtual-court",
            "verified": True,
        },
    )
    assert v1.status_code == 201, v1.text
    assert v1.json()["platform_name"] == "Cisco Webex"
    assert v1.json()["action_label"] == "Join virtual hearing"
    assert v1.json()["needs_verification_warning"] is False

    # Resolve courtroom link directly.
    resolved = client.get(
        "/api/matters/vc-links/resolve?court_name=Delhi%20High%20Court&bench_name=Principal%20Seat&courtroom_number=Court%2005",
        headers=auth_headers(token),
    )
    assert resolved.status_code == 200, resolved.text
    assert resolved.json()["meeting_url"] == "https://delhihighcourt.webex.com/meet/court05-v1"

    # Supersede with v2 -> v1 preserved in history with is_active=False.
    v2 = client.post(
        "/api/matters/vc-links",
        headers=auth_headers(token),
        json={
            "court_name": "Delhi High Court",
            "bench_name": "Principal Seat",
            "courtroom_number": "Court 05",
            "meeting_url": "https://delhihighcourt.webex.com/meet/court05-v2",
            "is_portal_only": False,
            "verified": False,
        },
    )
    assert v2.status_code == 201, v2.text
    assert v2.json()["needs_verification_warning"] is True

    history = client.get(
        "/api/matters/vc-links?court_name=Delhi%20High%20Court&include_inactive=true",
        headers=auth_headers(token),
    )
    assert history.status_code == 200, history.text
    endpoints = history.json()["endpoints"]
    assert len(endpoints) == 2
    old = next(e for e in endpoints if e["id"] == v1.json()["id"])
    assert old["is_active"] is False
    assert old["superseded_by_id"] == v2.json()["id"]


# ---------------------------------------------------------------------------
# ENH-004: Official Cause List sync, versioned ingest, strict matching, override
# ---------------------------------------------------------------------------


def test_enh004_official_cause_list_versioned_ingest_strict_matching_and_override(
    client: TestClient,
) -> None:
    boot = _bootstrap(client, "enh004")
    token = str(boot["access_token"])
    listing_day = (date.today() + timedelta(days=4)).isoformat()

    matter = _create_matter(
        client,
        token,
        title="Sterling Power v. State Grid",
        court_name="Delhi High Court",
        case_number="W.P.(C) 9012/2026",
        cnr_number="DLHC010090122026",
    )
    h = client.post(
        f"/api/matters/{matter['id']}/hearings",
        headers=auth_headers(token),
        json={
            "hearing_on": listing_day,
            "forum_name": "Delhi High Court",
            "purpose": "Final disposal",
            "status": "scheduled",
        },
    )
    assert h.status_code == 200, h.text

    # 1. Sync returns honest CAPTCHA/manual posture + official court portal URL.
    sync_resp = client.post(
        "/api/cause-lists/official/sync",
        headers=auth_headers(token),
        json={
            "court_name": "Delhi High Court",
            "listing_date": listing_day,
            "list_type": "daily",
        },
    )
    assert sync_resp.status_code == 200, sync_resp.text
    assert sync_resp.json()["connector_status"] == "manual_step_required"
    assert sync_resp.json()["version_number"] == 1
    assert sync_resp.json()["source_url"].startswith("https://")

    # 2. Ingest v2 with exact CNR match + unmatched entry.
    ing = client.post(
        "/api/cause-lists/official/ingest",
        headers=auth_headers(token),
        json={
            "court_name": "Delhi High Court",
            "listing_date": listing_day,
            "list_type": "daily",
            "entries": [
                {
                    "cnr_number": "DLHC010090122026",
                    "case_number": "W.P.(C) 9012/2026",
                    "case_title": "Sterling Power v. State Grid",
                    "court_number": "Court 07",
                    "item_number": "33",
                    "judge_name": "Hon'ble Justice S. Khanna",
                },
                {
                    "case_number": "W.P.(C) 99999/2026",
                    "case_title": "Unrelated Stranger v. Nobody",
                    "court_number": "Court 14",
                    "item_number": "99",
                },
            ],
        },
    )
    assert ing.status_code == 200, ing.text
    snap2 = ing.json()
    assert snap2["version_number"] == 2
    assert snap2["is_latest"] is True
    assert snap2["matched_count"] == 1
    assert snap2["no_match_count"] == 1

    matched_entry = next(e for e in snap2["entries"] if e["match_status"] == "matched")
    assert matched_entry["matter_id"] == matter["id"]

    # 3. Preview Cause List overlays official item_number, court_number, and provenance!
    prev = client.post(
        "/api/cause-lists/preview",
        headers=auth_headers(token),
        json={"date_from": listing_day, "date_to": listing_day, "source": "hearings"},
    )
    assert prev.status_code == 200, prev.text
    rows = prev.json()["rows"]
    assert len(rows) == 1
    assert rows[0]["item_number"] == "33"
    assert rows[0]["court_number"] == "Court 07"
    assert rows[0]["official_version"] == 2

    # 4. Manual override preserves original parsed values.
    ov = client.patch(
        f"/api/cause-lists/official/entries/{matched_entry['id']}",
        headers=auth_headers(token),
        json={"item_number": "33A"},
    )
    assert ov.status_code == 200, ov.text
    assert ov.json()["item_number"] == "33A"
    assert ov.json()["original_values"]["item_number"] == "33"


# ---------------------------------------------------------------------------
# P2-001: Automatic Matter Status Sync with eCourts India
# ---------------------------------------------------------------------------


def test_p2_001_ecourts_automatic_matter_status_sync_pending_and_disposed(
    client: TestClient,
) -> None:
    assert map_ecourts_status_to_matter_status("Pending") == MatterStatus.ACTIVE.value
    assert map_ecourts_status_to_matter_status("Disposed") == MatterStatus.DISPOSED.value
    assert (
        map_ecourts_status_to_matter_status("Dismissed as withdrawn") == MatterStatus.DISPOSED.value
    )

    boot = _bootstrap(client, "p2001")
    token = str(boot["access_token"])
    company_id = boot["company"]["id"]
    membership_id = boot["membership"]["id"]

    matter = _create_matter(
        client,
        token,
        title="Metro Telecom v. Tower Corp",
        cnr_number="DLHC010055552026",
        status="intake",
    )
    # Schedule a future hearing so we also verify neutralization on disposal.
    client.post(
        f"/api/matters/{matter['id']}/hearings",
        headers=auth_headers(token),
        json={
            "hearing_on": (date.today() + timedelta(days=10)).isoformat(),
            "forum_name": "Delhi High Court",
            "purpose": "Admission",
            "status": "scheduled",
        },
    )

    with get_session_factory()() as session:
        company = session.get(Company, company_id)
        membership = session.get(CompanyMembership, membership_id)
        assert company is not None and membership is not None
        user = session.get(User, membership.user_id)
        assert user is not None
        ctx = SessionContext(user=user, company=company, membership=membership)

        identity = _tracked_case_identity_key(
            cnr_number="DLHC010055552026",
            case_number=None,
            court_code="DLHC",
        )
        tc = TrackedCase(
            company_id=company_id,
            provider="ecourtsindia",
            identity_key=identity,
            cnr_number="DLHC010055552026",
            normalized_cnr_number="DLHC010055552026",
            court_code="DLHC",
            case_number="CS(COMM) 555/2026",
            case_title=matter["title"],
            court_name="Delhi High Court",
        )
        session.add(tc)
        session.flush()
        session.add(
            TrackedCaseBookmark(
                company_id=company_id,
                tracked_case_id=tc.id,
                matter_id=matter["id"],
                created_by_membership_id=membership_id,
                scope_key=f"matter:{matter['id']}",
                active_scope_key=f"matter:{matter['id']}",
                name=matter["matter_code"],
            )
        )
        session.commit()
        tc_id = tc.id

        tc_obj = session.get(TrackedCase, tc_id)
        assert tc_obj is not None

        # 1. Pending snapshot moves intake -> active.
        apply_snapshot(
            session,
            context=ctx,
            tracked_case=tc_obj,
            snapshot=ProviderCaseSnapshot(
                provider="ecourtsindia",
                cnr_number="DLHC010055552026",
                case_number="CS(COMM) 555/2026",
                court_code="DLHC",
                case_title=matter["title"],
                court_name="Delhi High Court",
                current_status="Pending",
                current_stage="Arguments",
                next_hearing_on=date.today() + timedelta(days=10),
            ),
        )
        session.commit()
        refreshed = session.get(Matter, matter["id"])
        assert refreshed is not None
        assert refreshed.status == MatterStatus.ACTIVE.value
        assert refreshed.is_active is True

        # 2. Disposed snapshot moves active -> disposed (is_active=False) & cancels future hearings.
        apply_snapshot(
            session,
            context=ctx,
            tracked_case=tc_obj,
            snapshot=ProviderCaseSnapshot(
                provider="ecourtsindia",
                cnr_number="DLHC010055552026",
                case_number="CS(COMM) 555/2026",
                court_code="DLHC",
                case_title=matter["title"],
                court_name="Delhi High Court",
                current_status="Disposed",
                current_stage="Final Judgment",
                next_hearing_on=None,
            ),
        )
        session.commit()
        disposed_m = session.get(Matter, matter["id"])
        assert disposed_m is not None
        assert disposed_m.status == MatterStatus.DISPOSED.value
        assert disposed_m.is_active is False

        hearings = list(
            session.scalars(
                select(MatterHearing).where(MatterHearing.matter_id == matter["id"])
            ).all()
        )
        assert all(hh.status == MatterHearingStatus.CANCELLED.value for hh in hearings)

        sync_audits = list(
            session.scalars(
                select(AuditEvent).where(
                    AuditEvent.matter_id == matter["id"],
                    AuditEvent.action == "matter.lifecycle.ecourts_status_synced",
                )
            ).all()
        )
        assert len(sync_audits) == 2


# ---------------------------------------------------------------------------
# P2-002: Outside Counsel Search (workspace + Indian external directory)
# ---------------------------------------------------------------------------


def test_p2_002_outside_counsel_directory_search_and_import_assign(client: TestClient) -> None:
    boot = _bootstrap(client, "p2002")
    token = str(boot["access_token"])
    matter = _create_matter(client, token, title="Quantum Bio v. Generic Labs")

    res = client.get(
        "/api/outside-counsel/search?city=Delhi&practice_area=Intellectual%20Property",
        headers=auth_headers(token),
    )
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["external_directory_url"].startswith("https://lawrato.com/lawyers")
    assert len(data["external_suggestions"]) >= 1
    first = data["external_suggestions"][0]

    imp1 = client.post(
        "/api/outside-counsel/import-and-assign",
        headers=auth_headers(token),
        json={
            "name": first["name"],
            "firm_name": first["firm_name"],
            "city": first["city"],
            "state": first["state"],
            "courts": first["courts"],
            "practice_areas": first["practice_areas"],
            "email": first["contact_email"],
            "phone": first["contact_phone"],
            "matter_id": matter["id"],
            "role_summary": "IP Arguing Counsel",
        },
    )
    assert imp1.status_code == 200, imp1.text
    assert imp1.json()["created_new"] is True
    assert imp1.json()["assigned_to_matter"] is True
    counsel_id = imp1.json()["counsel_id"]

    # Re-importing deduplicates counsel cleanly.
    imp2 = client.post(
        "/api/outside-counsel/import-and-assign",
        headers=auth_headers(token),
        json={
            "name": first["name"],
            "firm_name": first["firm_name"],
            "city": first["city"],
            "email": first["contact_email"],
        },
    )
    assert imp2.status_code == 200, imp2.text
    assert imp2.json()["created_new"] is False
    assert imp2.json()["counsel_id"] == counsel_id


# ---------------------------------------------------------------------------
# P2-003: Matter Portfolio Report Customisable ON/OFF Columns + Exports
# ---------------------------------------------------------------------------


def test_p2_003_portfolio_report_columns_persistence_preview_and_exports(
    client: TestClient,
) -> None:
    boot = _bootstrap(client, "p2003")
    token = str(boot["access_token"])
    _create_matter(
        client,
        token,
        title="=SUM(A1:A2) Formula Safety Matter",
        court_name="Bombay High Court",
        case_number="COMS 101/2026",
    )

    # Empty or invalid column lists rejected.
    bad_empty = client.put(
        "/api/matters/portfolio-report/columns",
        headers=auth_headers(token),
        json={"selected_columns": []},
    )
    assert bad_empty.status_code == 422

    bad_key = client.put(
        "/api/matters/portfolio-report/columns",
        headers=auth_headers(token),
        json={"selected_columns": ["matter_code", "nonexistent_column"]},
    )
    assert bad_key.status_code == 422

    # Save 4 chosen columns and verify persistence.
    chosen = ["matter_code", "title", "court_name", "status"]
    put_resp = client.put(
        "/api/matters/portfolio-report/columns",
        headers=auth_headers(token),
        json={"selected_columns": chosen},
    )
    assert put_resp.status_code == 200, put_resp.text
    assert put_resp.json()["selected_columns"] == chosen

    get_resp = client.get("/api/matters/portfolio-report/columns", headers=auth_headers(token))
    assert get_resp.status_code == 200
    assert get_resp.json()["selected_columns"] == chosen

    # Preview returns ONLY the 4 selected columns.
    prev = client.post(
        "/api/matters/portfolio-report/preview",
        headers=auth_headers(token),
        json={},
    )
    assert prev.status_code == 200, prev.text
    assert [c["key"] for c in prev.json()["columns"]] == chosen
    assert prev.json()["total_rows"] == 1
    assert set(prev.json()["rows"][0].keys()) == set(chosen)

    # CSV export includes ONLY the 4 selected columns and neutralizes leading `=`.
    csv_resp = client.post(
        "/api/matters/portfolio-report/export",
        headers=auth_headers(token),
        json={"format": "csv"},
    )
    assert csv_resp.status_code == 200, csv_resp.text
    parsed_csv = list(csv.reader(io.StringIO(csv_resp.content.decode("utf-8-sig"))))
    assert parsed_csv[0] == ["Matter Code", "Matter Title", "Court / Forum", "Status"]
    assert not parsed_csv[1][1].startswith("=")  # formula injection neutralized

    # XLSX export includes ONLY the 4 selected columns.
    xlsx_resp = client.post(
        "/api/matters/portfolio-report/export",
        headers=auth_headers(token),
        json={"format": "xlsx"},
    )
    assert xlsx_resp.status_code == 200, xlsx_resp.text
    wb = openpyxl.load_workbook(io.BytesIO(xlsx_resp.content))
    ws = wb.active
    assert ws is not None
    xlsx_headers = [cell.value for cell in ws[1]]
    assert xlsx_headers == ["Matter Code", "Matter Title", "Court / Forum", "Status"]

    # PDF export renders ONLY the 4 selected columns cleanly.
    pdf_resp = client.post(
        "/api/matters/portfolio-report/export",
        headers=auth_headers(token),
        json={"format": "pdf"},
    )
    assert pdf_resp.status_code == 200, pdf_resp.text
    assert pdf_resp.content.startswith(b"%PDF")
    pdf_flat = " ".join(_pdf_text(pdf_resp.content).split())
    assert "Matter Code Matter Title Court / Forum Status" in pdf_flat
    assert "Opposing Party" not in pdf_flat
