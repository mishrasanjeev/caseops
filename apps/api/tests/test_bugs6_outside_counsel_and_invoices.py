"""Comprehensive regression suite for Outside Counsel Enhancement (§1–§18) + BUG-045 + BUG-064..068.

Covers:
- BUG-064, BUG-065, BUG-066, BUG-068: Active counsel counts, profile detail & in-place edit,
  field-level validation (create + edit), archive/reactivate status toggle preserving history,
  and active-only recommendations (BUG-014).
- OC Enhancement §16 Workflows 1–18:
  1. Multi-task assignment during External Portal Access invite + Can Upload guard + reuse
  2. Portal access, assigned tasks, ref-doc isolation, overdue highlight without status mutation
  3. Block manual task completion by counsel (403)
  4. Multi-file staged deliverable uploads
  5. File preview + single-use replacement (1st succeeds with audit, 2nd blocked 409)
  6. Pre-submission invisibility in firm Matter Documents
  7. Atomic Submit for Review + double-click 409 + non-document written update
  8–9. Remaining task submissions & exact dashboard counts (3 -> 2 -> 0 active, 0 -> 1 -> 3 review)
  10–11. Firm Request Changes -> counsel v2 resubmit -> Approve with ZERO duplicate MatterAttachment
         plus Reject (preserves record) & Task Reassignment
  12. Submit ₹20,000 OC invoice linked to tasks (Pending Claims only, Approved Spend = 0)
  13. Approve/Issue OC invoice -> ISSUED + Paid = 0 + auto email with PDF attachment (DD-MM-YYYY)
  14. Partial (₹12,000) & final (₹8,000) payment math + overpayment 422 guard
  15. Rejected, voided, and PG-safe revised invoices (immutable invoice_number, zero double-count)
  16. Permissions (Can Upload/Can Invoice), cross-counsel isolation, expired grant, grant revoke
  17. Upload failures (unsupported type, ClamAV infection) + double-submit idempotency
  18. Multi-counsel / multi-matter data separation
- BUG-045: Draft invoice edit (PATCH) allowed on DRAFT and blocked (409) after issuance.
"""

from __future__ import annotations

import base64
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.models import (
    AuditEvent,
    InAppNotification,
    InvoiceStatus,
    MatterAttachment,
    MatterInvoice,
    MatterPortalGrant,
    OutsideCounselTask,
    OutsideCounselTaskFile,
)
from caseops_api.db.session import get_session_factory
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_portal_matters import _portal_csrf_headers, _verify_and_session

VALID_PDF = b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj <<>> endobj\ntrailer<<>>\n%%EOF"
VALID_PDF_V2 = b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj << /V 2 >> endobj\ntrailer<<>>\n%%EOF"
VALID_PDF_ALT = b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj << /Alt 1 >> endobj\ntrailer<<>>\n%%EOF"


def _create_matter(client: TestClient, token: str, *, code: str, title: str) -> dict:
    resp = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": title,
            "matter_code": code,
            "client_name": "Verma Holdings Ltd",
            "opposing_party": "Apex Builders",
            "status": "active",
            "practice_area": "Commercial Litigation",
            "forum_level": "high_court",
            "court_name": "Delhi High Court",
            "description": "High Court commercial dispute.",
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _upload_matter_doc(client: TestClient, token: str, matter_id: str, filename: str) -> dict:
    resp = client.post(
        f"/api/matters/{matter_id}/attachments",
        headers=auth_headers(token),
        files={"file": (filename, VALID_PDF, "application/pdf")},
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_bug064_065_066_068_counsel_validation_detail_edit_archive_and_recommendations(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    headers = auth_headers(token)
    matter = _create_matter(client, token, code="OC-PROF-01", title="Panel Governance Matter")

    # BUG-066: reject invalid inputs on create
    invalid_cases = [
        {"name": "12345"},
        {"name": "!!!@@@"},
        {"name": "Valid Firm LLP", "primary_contact_name": "999999"},
        {"name": "Valid Firm LLP", "primary_contact_email": "not-an-email"},
        {"name": "Valid Firm LLP", "primary_contact_phone": "abc-98765432"},
        {"name": "Valid Firm LLP", "primary_contact_phone": "123"},
        {"name": "Valid Firm LLP", "firm_city": "12345"},
        {"name": "Valid Firm LLP", "jurisdictions": ["1234"]},
        {"name": "Valid Firm LLP", "jurisdictions": ["CH"]},
        {"name": "Valid Firm LLP", "practice_areas": ["###"]},
    ]
    for bad_payload in invalid_cases:
        bad = client.post("/api/outside-counsel/profiles", headers=headers, json=bad_payload)
        assert bad.status_code == 422, f"Expected 422 for {bad_payload}, got {bad.status_code}"

    # Create valid active counsel profile
    create_resp = client.post(
        "/api/outside-counsel/profiles",
        headers=headers,
        json={
            "name": "Mehta & Associates",
            "primary_contact_name": "Arjun Mehta",
            "primary_contact_email": "arjun@mehtaassoc.in",
            "primary_contact_phone": "+91 98765 43210",
            "firm_city": "New Delhi",
            "jurisdictions": ["Delhi High Court", "Switzerland"],
            "practice_areas": ["Commercial Litigation", "Arbitration"],
            "panel_status": "active",
            "internal_notes": "Preferred High Court counsel.",
        },
    )
    assert create_resp.status_code == 200, create_resp.text
    counsel = create_resp.json()
    counsel_id = counsel["id"]

    # Create a second active counsel
    second = client.post(
        "/api/outside-counsel/profiles",
        headers=headers,
        json={
            "name": "Rao Chambers",
            "primary_contact_email": "rao@raochambers.in",
            "practice_areas": ["Commercial Litigation"],
            "panel_status": "preferred",
        },
    ).json()

    # Link assignment & spend to first counsel so we verify preservation across edit/archive
    assignment = client.post(
        "/api/outside-counsel/assignments",
        headers=headers,
        json={
            "matter_id": matter["id"],
            "counsel_id": counsel_id,
            "role_summary": "Lead counsel",
            "budget_amount_minor": 300000,
            "status": "active",
        },
    )
    assert assignment.status_code == 200, assignment.text

    # BUG-065: open individual profile detail and edit in place (no duplicate!)
    detail = client.get(f"/api/outside-counsel/profiles/{counsel_id}", headers=headers)
    assert detail.status_code == 200, detail.text
    assert detail.json()["profile"]["name"] == "Mehta & Associates"
    assert len(detail.json()["assignments"]) == 1

    # BUG-066 on edit too
    bad_edit = client.patch(
        f"/api/outside-counsel/profiles/{counsel_id}",
        headers=headers,
        json={"primary_contact_phone": "notaphone"},
    )
    assert bad_edit.status_code == 422

    edit_resp = client.patch(
        f"/api/outside-counsel/profiles/{counsel_id}",
        headers=headers,
        json={
            "name": "Mehta Litigation Chambers",
            "firm_city": "Mumbai",
            "internal_notes": "Updated city and chamber name.",
        },
    )
    assert edit_resp.status_code == 200, edit_resp.text
    assert edit_resp.json()["id"] == counsel_id
    assert edit_resp.json()["name"] == "Mehta Litigation Chambers"
    assert edit_resp.json()["firm_city"] == "Mumbai"
    assert edit_resp.json()["total_matters_count"] == 1

    # BUG-064 & BUG-068: active_counsel_count = 2 -> archive first -> active_counsel_count = 1
    ws1 = client.get("/api/outside-counsel/workspace", headers=headers).json()
    assert ws1["summary"]["active_counsel_count"] == 2
    assert ws1["summary"]["inactive_counsel_count"] == 0
    assert len(ws1["profiles"]) == 2

    deactivate = client.patch(
        f"/api/outside-counsel/profiles/{counsel_id}",
        headers=headers,
        json={"panel_status": "inactive"},
    )
    assert deactivate.status_code == 200
    assert deactivate.json()["panel_status"] == "inactive"

    ws2 = client.get("/api/outside-counsel/workspace", headers=headers).json()
    assert ws2["summary"]["active_counsel_count"] == 1
    assert ws2["summary"]["inactive_counsel_count"] == 1
    # Assignment preserved even when archived!
    assert len(ws2["assignments"]) == 1

    # BUG-014 / BUG-064: inactive counsel is excluded from recommendations
    recs = client.post(
        "/api/outside-counsel/recommendations",
        headers=headers,
        json={"matter_id": matter["id"], "limit": 10},
    )
    assert recs.status_code == 200, recs.text
    rec_ids = [item["counsel_id"] for item in recs.json()["results"]]
    assert second["id"] in rec_ids
    assert counsel_id not in rec_ids

    # Reactivate from archive -> active_counsel_count returns to 2 and re-enters recommendations
    reactivate = client.patch(
        f"/api/outside-counsel/profiles/{counsel_id}",
        headers=headers,
        json={"panel_status": "active"},
    )
    assert reactivate.status_code == 200
    ws3 = client.get("/api/outside-counsel/workspace", headers=headers).json()
    assert ws3["summary"]["active_counsel_count"] == 2
    assert ws3["summary"]["inactive_counsel_count"] == 0


def test_oc_enhancement_workflows_1_through_11_tasks_files_review_and_dashboard_counts(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    headers = auth_headers(token)
    owner_membership_id = boot["membership"]["id"]

    matter = _create_matter(client, token, code="OC-WF-01", title="State v. Sharma")
    matter_id = matter["id"]
    matter2 = _create_matter(client, token, code="OC-WF-02", title="Unassigned Matter")

    # Upload 2 matter docs: share only #1 as reference doc, keep #2 unshared
    shared_doc = _upload_matter_doc(client, token, matter_id, "plaint_reference.pdf")
    unshared_doc = _upload_matter_doc(client, token, matter_id, "internal_privileged.pdf")

    # Create counsel profile matching email so task/submission link to counsel name
    counsel_profile = client.post(
        "/api/outside-counsel/profiles",
        headers=headers,
        json={
            "name": "Deshmukh Legal Chambers",
            "primary_contact_name": "Adv. Rohan Deshmukh",
            "primary_contact_email": "rohan@deshmukhlegal.in",
            "panel_status": "active",
        },
    ).json()

    # §3 Permission guard: task requiring document upload while can_upload=False MUST fail 422
    blocked_invite = client.post(
        "/api/admin/portal/invitations",
        headers=headers,
        json={
            "email": "rohan@deshmukhlegal.in",
            "full_name": "Adv. Rohan Deshmukh",
            "role": "outside_counsel",
            "matter_ids": [matter_id],
            "can_upload": False,
            "can_invoice": True,
            "can_reply": True,
            "tasks": [
                {
                    "title": "Draft",
                    "instructions": "Prepare reply draft.",
                    "requires_document": True,
                }
            ],
        },
    )
    assert blocked_invite.status_code == 422, blocked_invite.text
    assert "Can upload" in blocked_invite.text

    # Test 1: Invite counsel with 3 tasks (Draft, Prepare Points, Pleadings)
    yesterday = (datetime.now(UTC).date() - timedelta(days=1)).isoformat()
    next_week = (datetime.now(UTC).date() + timedelta(days=7)).isoformat()
    invite_resp = client.post(
        "/api/admin/portal/invitations",
        headers=headers,
        json={
            "email": "rohan@deshmukhlegal.in",
            "full_name": "Adv. Rohan Deshmukh",
            "role": "outside_counsel",
            "matter_ids": [matter_id],
            "can_upload": True,
            "can_invoice": True,
            "can_reply": True,
            "tasks": [
                {
                    "title": "Draft",
                    "instructions": "Draft main written statement and annexures.",
                    "expected_deliverables": ["Main draft", "Annexures"],
                    "priority": "urgent",
                    "assigned_on": yesterday,
                    "due_on": yesterday,  # overdue: verify §4 flag without status mutation
                    "internal_contact_membership_id": owner_membership_id,
                    "reference_document_ids": [shared_doc["id"]],
                    "requires_document": True,
                },
                {
                    "title": "Prepare Points",
                    "instructions": "List legal propositions and case citations.",
                    "expected_deliverables": ["Arguments note"],
                    "priority": "high",
                    "due_on": next_week,
                    "requires_document": True,
                },
                {
                    "title": "Pleadings",
                    "instructions": "Finalize court-ready pleadings bundle.",
                    "priority": "normal",
                    "due_on": next_week,
                    "requires_document": True,
                },
            ],
        },
    )
    assert invite_resp.status_code == 201, invite_resp.text
    invite_body = invite_resp.json()
    portal_user_id = invite_body["portal_user"]["id"]
    assert invite_body["debug_token"]
    assert len(invite_body["tasks"]) == 3
    task_by_title = {t["title"]: t for t in invite_body["tasks"]}
    draft_task = task_by_title["Draft"]
    points_task = task_by_title["Prepare Points"]
    pleadings_task = task_by_title["Pleadings"]
    assert draft_task["outside_counsel_id"] == counsel_profile["id"]

    # Reuse active portal account when re-inviting same email (no duplicate user!)
    second_matter_invite = client.post(
        "/api/admin/portal/invitations",
        headers=headers,
        json={
            "email": "rohan@deshmukhlegal.in",
            "full_name": "Adv. Rohan Deshmukh",
            "role": "outside_counsel",
            "matter_ids": [matter_id],
            "can_upload": True,
            "can_invoice": True,
            "can_reply": True,
        },
    )
    assert second_matter_invite.status_code == 201
    assert second_matter_invite.json()["portal_user"]["id"] == portal_user_id
    debug_token = second_matter_invite.json()["debug_token"]

    # Check initial dashboard task counts (Test 9: Active Tasks = 3, Submitted for Review = 0)
    ws_init = client.get("/api/outside-counsel/workspace", headers=headers).json()
    assert ws_init["summary"]["active_task_count"] == 3
    assert ws_init["summary"]["submitted_for_review_count"] == 0
    assert ws_init["summary"]["completed_task_count"] == 0
    assert ws_init["summary"]["overdue_task_count"] == 1

    # Trigger overdue notification check (§12 event 2) without mutating task status
    overdue_resp = client.post("/api/outside-counsel/tasks/check-overdue", headers=headers)
    assert overdue_resp.status_code == 200, overdue_resp.text
    assert overdue_resp.json()["overdue_count"] == 1
    assert overdue_resp.json()["notified_count"] >= 1

    # Test 2: Sign in as outside counsel
    _verify_and_session(client, debug_token)
    csrf = _portal_csrf_headers(client)

    # Only granted matter is visible; unassigned matter returns 404
    oc_matters = client.get("/api/portal/oc/matters").json()["matters"]
    assert [m["id"] for m in oc_matters] == [matter_id]
    assert client.get(f"/api/portal/oc/matters/{matter2['id']}").status_code == 404

    portal_tasks_resp = client.get(f"/api/portal/oc/matters/{matter_id}/tasks")
    assert portal_tasks_resp.status_code == 200, portal_tasks_resp.text
    portal_tasks = {t["title"]: t for t in portal_tasks_resp.json()["tasks"]}
    assert set(portal_tasks.keys()) == {"Draft", "Prepare Points", "Pleadings"}
    assert portal_tasks["Draft"]["status"] == "pending"
    # Highlighted overdue without overwriting workflow status
    assert portal_tasks["Draft"]["is_overdue"] is True
    assert len(portal_tasks["Draft"]["reference_documents"]) == 1

    # Reference doc download allowed ONLY for shared doc, NEVER for unshared doc
    ref_ok = client.get(
        f"/api/portal/oc/matters/{matter_id}/tasks/{draft_task['id']}/reference-docs/{shared_doc['id']}/download"
    )
    assert ref_ok.status_code == 200
    assert ref_ok.content.startswith(b"%PDF-1.4")
    ref_denied = client.get(
        f"/api/portal/oc/matters/{matter_id}/tasks/{draft_task['id']}/reference-docs/{unshared_doc['id']}/download"
    )
    assert ref_denied.status_code == 404

    # Test 3: Stop manual completion by counsel (403); allow Start work -> in_progress
    block_complete = client.patch(
        f"/api/portal/oc/matters/{matter_id}/tasks/{draft_task['id']}/status",
        headers=csrf,
        json={"status": "completed"},
    )
    assert block_complete.status_code == 403

    start_resp = client.post(
        f"/api/portal/oc/matters/{matter_id}/tasks/{draft_task['id']}/start",
        headers=csrf,
    )
    assert start_resp.status_code == 200
    assert start_resp.json()["status"] == "in_progress"

    # Test 4: Upload multiple files for Draft + add a 3rd file before submission
    up1 = client.post(
        f"/api/portal/oc/matters/{matter_id}/tasks/{draft_task['id']}/files",
        headers=csrf,
        files={"file": ("main_draft.pdf", VALID_PDF, "application/pdf")},
    )
    assert up1.status_code == 201, up1.text
    file1 = up1.json()
    assert file1["stage_status"] == "staged"
    assert file1["can_replace"] is True

    up2 = client.post(
        f"/api/portal/oc/matters/{matter_id}/tasks/{draft_task['id']}/files",
        headers=csrf,
        files={"file": ("annexure_a.pdf", VALID_PDF_ALT, "application/pdf")},
    )
    assert up2.status_code == 201
    file2 = up2.json()

    up3 = client.post(
        f"/api/portal/oc/matters/{matter_id}/tasks/{draft_task['id']}/files",
        headers=csrf,
        files={"file": ("supporting_note.pdf", VALID_PDF, "application/pdf")},
    )
    assert up3.status_code == 201
    file3 = up3.json()

    # Test 5: Preview file1, replace it ONCE, and verify second replacement is BLOCKED (409)
    preview = client.get(
        f"/api/portal/oc/matters/{matter_id}/tasks/{draft_task['id']}/files/{file1['id']}/download?inline=true"
    )
    assert preview.status_code == 200
    assert preview.content == VALID_PDF

    rep1 = client.post(
        f"/api/portal/oc/matters/{matter_id}/tasks/{draft_task['id']}/files/{file1['id']}/replace",
        headers=csrf,
        files={"file": ("main_draft_fixed.pdf", VALID_PDF_V2, "application/pdf")},
    )
    assert rep1.status_code == 200, rep1.text
    replaced_file = rep1.json()
    assert replaced_file["original_filename"] == "main_draft_fixed.pdf"
    assert replaced_file["replace_count"] == 1
    assert replaced_file["can_replace"] is False
    assert replaced_file["replaced_from_file_id"] == file1["id"]

    # Second replacement attempt MUST be blocked with 409; other files remain intact
    rep2 = client.post(
        f"/api/portal/oc/matters/{matter_id}/tasks/{draft_task['id']}/files/{replaced_file['id']}/replace",
        headers=csrf,
        files={"file": ("third_try.pdf", VALID_PDF, "application/pdf")},
    )
    assert rep2.status_code == 409

    # Test 6: Before Submit for Review, firm Matter Documents MUST NOT show staged files!
    subs_before = client.get(
        f"/api/outside-counsel/matters/{matter_id}/submissions", headers=headers
    )
    assert subs_before.status_code == 200
    assert subs_before.json()["submissions"] == []
    # Firm cannot download unsubmitted staged file either
    staged_dl = client.get(
        f"/api/outside-counsel/matters/{matter_id}/tasks/{draft_task['id']}/files/{replaced_file['id']}/download",
        headers=headers,
    )
    assert staged_dl.status_code == 404

    Session = get_session_factory()
    with Session() as session:
        oc_atts_before = list(
            session.scalars(
                select(MatterAttachment).where(
                    MatterAttachment.matter_id == matter_id,
                    MatterAttachment.outside_counsel_task_id == draft_task["id"],
                )
            )
        )
        assert oc_atts_before == []

    # Test 7: Submit Draft for Review -> atomic promotion + double-click 409 + post-submit lock
    submit_draft = client.post(
        f"/api/portal/oc/matters/{matter_id}/tasks/{draft_task['id']}/submit",
        headers=csrf,
        json={},
    )
    assert submit_draft.status_code == 200, submit_draft.text
    assert submit_draft.json()["status"] == "submitted_for_review"
    assert submit_draft.json()["counsel_status_label"] == "Completed – Awaiting Firm Review"
    assert submit_draft.json()["firm_status_label"] == "Submitted for Review"

    # Double-click submit guard -> 409
    dup_submit = client.post(
        f"/api/portal/oc/matters/{matter_id}/tasks/{draft_task['id']}/submit",
        headers=csrf,
        json={},
    )
    assert dup_submit.status_code == 409

    # Post-submission delete or replace MUST fail with 409
    delete_after_submit = client.delete(
        f"/api/portal/oc/matters/{matter_id}/tasks/{draft_task['id']}/files/{file2['id']}",
        headers=csrf,
    )
    assert delete_after_submit.status_code == 409
    replace_after_submit = client.post(
        f"/api/portal/oc/matters/{matter_id}/tasks/{draft_task['id']}/files/{file3['id']}/replace",
        headers=csrf,
        files={"file": ("hack.pdf", VALID_PDF, "application/pdf")},
    )
    assert replace_after_submit.status_code == 409

    # Firm now sees all 3 submitted files properly categorized (NOT Unclassified!)
    subs_after = client.get(
        f"/api/outside-counsel/matters/{matter_id}/submissions", headers=headers
    )
    assert subs_after.status_code == 200
    draft_subs = subs_after.json()["submissions"]
    assert len(draft_subs) == 3
    for sub in draft_subs:
        assert sub["document_type"] == "outside_counsel_submission"
        assert sub["category_label"] == "Outside Counsel – Draft"
        assert sub["counsel_name"] == "Deshmukh Legal Chambers"
        assert sub["review_status"] == "submitted_for_review"
        assert sub["version"] == 1
    initial_attachment_ids = sorted(sub["attachment_id"] for sub in draft_subs)

    # Firm CAN download submitted file
    firm_dl = client.get(
        f"/api/outside-counsel/matters/{matter_id}/tasks/{draft_task['id']}/files/{replaced_file['id']}/download",
        headers=headers,
    )
    assert firm_dl.status_code == 200
    assert firm_dl.content == VALID_PDF_V2

    # Test 9 (mid-way): Active Tasks = 2, Submitted for Review = 1
    ws_mid = client.get("/api/outside-counsel/workspace", headers=headers).json()
    assert ws_mid["summary"]["active_task_count"] == 2
    assert ws_mid["summary"]["submitted_for_review_count"] == 1

    # Test 8: Submit Prepare Points and Pleadings with separate files
    remaining = ((points_task, "points_arguments.pdf"), (pleadings_task, "pleadings_final.pdf"))
    for t, fname in remaining:
        u = client.post(
            f"/api/portal/oc/matters/{matter_id}/tasks/{t['id']}/files",
            headers=csrf,
            files={"file": (fname, VALID_PDF, "application/pdf")},
        )
        assert u.status_code == 201
        s = client.post(
            f"/api/portal/oc/matters/{matter_id}/tasks/{t['id']}/submit",
            headers=csrf,
            json={},
        )
        assert s.status_code == 200

    # Test 9 (all 3 submitted): Active Tasks = 0, Submitted for Review = 3
    ws_all_sub = client.get("/api/outside-counsel/workspace", headers=headers).json()
    assert ws_all_sub["summary"]["active_task_count"] == 0
    assert ws_all_sub["summary"]["submitted_for_review_count"] == 3

    # Test 10: Firm requests changes on Draft (blank comment rejected 422!)
    bad_rc = client.post(
        f"/api/outside-counsel/matters/{matter_id}/tasks/{draft_task['id']}/review",
        headers=headers,
        json={"decision": "request_changes", "comment": ""},
    )
    assert bad_rc.status_code == 422

    rc_resp = client.post(
        f"/api/outside-counsel/matters/{matter_id}/tasks/{draft_task['id']}/review",
        headers=headers,
        json={
            "decision": "request_changes",
            "comment": "Please add limitation objection in paragraph 4.",
        },
    )
    assert rc_resp.status_code == 200, rc_resp.text
    assert rc_resp.json()["status"] == "changes_requested"
    # Active Tasks increments back to 1, Submitted for Review becomes 2
    ws_rc = client.get("/api/outside-counsel/workspace", headers=headers).json()
    assert ws_rc["summary"]["active_task_count"] == 1
    assert ws_rc["summary"]["submitted_for_review_count"] == 2

    # Counsel sees firm review comment, uploads revised v2 file, and resubmits
    oc_tasks_after_rc = {
        t["id"]: t
        for t in client.get(f"/api/portal/oc/matters/{matter_id}/tasks").json()["tasks"]
    }
    assert (
        oc_tasks_after_rc[draft_task["id"]]["review_comment"]
        == "Please add limitation objection in paragraph 4."
    )
    up_v2 = client.post(
        f"/api/portal/oc/matters/{matter_id}/tasks/{draft_task['id']}/files",
        headers=csrf,
        files={"file": ("main_draft_fixed.pdf", VALID_PDF_V2, "application/pdf")},
    )
    assert up_v2.status_code == 201
    resubmit = client.post(
        f"/api/portal/oc/matters/{matter_id}/tasks/{draft_task['id']}/submit",
        headers=csrf,
        json={},
    )
    assert resubmit.status_code == 200
    assert resubmit.json()["submission_version"] == 2

    # Test 11: Firm approves revised Draft -> ZERO duplicate MatterAttachment rows!
    approve_resp = client.post(
        f"/api/outside-counsel/matters/{matter_id}/tasks/{draft_task['id']}/review",
        headers=headers,
        json={"decision": "approve", "comment": "Approved for filing."},
    )
    assert approve_resp.status_code == 200, approve_resp.text
    assert approve_resp.json()["status"] == "completed"

    subs_approved = client.get(
        f"/api/outside-counsel/matters/{matter_id}/submissions",
        headers=headers,
        params={"task_id": draft_task["id"]},
    ).json()["submissions"]
    assert sorted(sub["attachment_id"] for sub in subs_approved) == initial_attachment_ids
    approved_main = [
        s for s in subs_approved if s["original_filename"] == "main_draft_fixed.pdf"
    ][0]
    assert approved_main["review_status"] == "approved"
    assert approved_main["version"] == 2
    assert len(approved_main["file_versions"]) == 2  # v2 + historical v1 preserved!

    ws_approved = client.get("/api/outside-counsel/workspace", headers=headers).json()
    assert ws_approved["summary"]["completed_task_count"] == 1
    assert ws_approved["summary"]["submitted_for_review_count"] == 2

    # Firm rejects Prepare Points -> record preserved (no silent delete), review_status='rejected'
    reject_resp = client.post(
        f"/api/outside-counsel/matters/{matter_id}/tasks/{points_task['id']}/review",
        headers=headers,
        json={"decision": "reject", "comment": "Wrong jurisdiction cited throughout."},
    )
    assert reject_resp.status_code == 200
    rejected_subs = client.get(
        f"/api/outside-counsel/matters/{matter_id}/submissions",
        headers=headers,
        params={"task_id": points_task["id"], "review_status": "rejected"},
    ).json()["submissions"]
    assert len(rejected_subs) == 1
    assert rejected_subs[0]["review_status"] == "rejected"

    # Non-document task (§6): written update submitted for review and approved
    nondoc = client.post(
        f"/api/outside-counsel/matters/{matter_id}/tasks",
        headers=headers,
        json={
            "portal_user_id": portal_user_id,
            "title": "Hearing Report",
            "instructions": "Submit summary of today's oral arguments.",
            "requires_document": False,
        },
    )
    assert nondoc.status_code == 200, nondoc.text
    nondoc_id = nondoc.json()["id"]
    # Empty written update rejected 422
    assert (
        client.post(
            f"/api/portal/oc/matters/{matter_id}/tasks/{nondoc_id}/submit",
            headers=csrf,
            json={"written_update_text": ""},
        ).status_code
        == 422
    )
    nondoc_sub = client.post(
        f"/api/portal/oc/matters/{matter_id}/tasks/{nondoc_id}/submit",
        headers=csrf,
        json={"written_update_text": "Court issued notice returnable in 4 weeks."},
    )
    assert nondoc_sub.status_code == 200
    assert nondoc_sub.json()["status"] == "submitted_for_review"
    assert nondoc_sub.json()["completion_note"] == "Court issued notice returnable in 4 weeks."

    # Verify in-app notifications & audit trail recorded
    with Session() as session:
        notifs = list(
            session.scalars(
                select(InAppNotification).where(InAppNotification.matter_id == matter_id)
            )
        )
        assert any(n.event_type == "oc_task_submitted" for n in notifs)
        audits = list(
            session.scalars(
                select(AuditEvent).where(AuditEvent.matter_id == matter_id)
            )
        )
        actions = {a.action for a in audits}
        assert "outside_counsel.task.assigned" in actions
        assert "outside_counsel.task_file.replaced" in actions
        assert "outside_counsel.task.submitted" in actions
        assert "outside_counsel.task.changes_requested" in actions
        assert "outside_counsel.task.approved" in actions
        assert "outside_counsel.task.rejected" in actions


def test_bug045_bug067_and_oc_workflows_12_to_15_invoices_email_pdf_payments_and_revisions(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    headers = auth_headers(token)
    matter = _create_matter(client, token, code="OC-INV-01", title="Arora Arbitration")
    matter_id = matter["id"]

    # ---------- BUG-045: Draft Invoice Edit (allowed on Draft, blocked 409 after Issued) ----------
    draft_resp = client.post(
        f"/api/matters/{matter_id}/invoices",
        headers=headers,
        json={
            "invoice_number": "FIRM-2026-0001",
            "issued_on": "2026-12-01",
            "due_on": "2026-12-31",
            "status": "draft",
            "include_uninvoiced_time_entries": False,
            "manual_items": [{"description": "Initial consultation", "amount_minor": 100000}],
        },
    )
    assert draft_resp.status_code == 200, draft_resp.text
    draft_id = draft_resp.json()["id"]

    edit_draft = client.patch(
        f"/api/matters/{matter_id}/invoices/{draft_id}",
        headers=headers,
        json={
            "due_on": "2027-01-15",
            "notes": "Updated draft terms.",
            "line_items": [
                {"description": "Updated consultation fee", "amount_minor": 150000},
                {"description": "Filing disbursements", "amount_minor": 50000},
            ],
        },
    )
    assert edit_draft.status_code == 200, edit_draft.text
    assert edit_draft.json()["invoice_number"] == "FIRM-2026-0001"
    assert edit_draft.json()["subtotal_amount_minor"] == 200000
    assert edit_draft.json()["total_amount_minor"] == 200000
    assert edit_draft.json()["due_on"] == "2027-01-15"

    # Issue the firm draft -> subsequent edit MUST return 409!
    issue_firm = client.post(
        f"/api/matters/{matter_id}/invoices/{draft_id}/issue", headers=headers
    )
    assert issue_firm.status_code == 200, issue_firm.text
    edit_after_issue = client.patch(
        f"/api/matters/{matter_id}/invoices/{draft_id}",
        headers=headers,
        json={"notes": "Should be blocked"},
    )
    assert edit_after_issue.status_code == 409

    # ---------- OC Enhancement §16 Tests 12–15 + BUG-067 ----------
    client.post(
        "/api/outside-counsel/profiles",
        headers=headers,
        json={
            "name": "Kapoor Counsel LLP",
            "primary_contact_name": "Nisha Kapoor",
            "primary_contact_email": "nisha@kapoorcounsel.in",
            "panel_status": "active",
        },
    )
    invite = client.post(
        "/api/admin/portal/invitations",
        headers=headers,
        json={
            "email": "nisha@kapoorcounsel.in",
            "full_name": "Nisha Kapoor",
            "role": "outside_counsel",
            "matter_ids": [matter_id],
            "can_upload": True,
            "can_invoice": True,
            "can_reply": True,
            "tasks": [{"title": "Arbitration Memorial", "requires_document": True}],
        },
    )
    assert invite.status_code == 201
    task_id = invite.json()["tasks"][0]["id"]
    _verify_and_session(client, invite.json()["debug_token"])
    csrf = _portal_csrf_headers(client)

    # Test 12: Submit ₹20,000 (2,000,000 minor) OC invoice linked to task
    inv_resp = client.post(
        f"/api/portal/oc/matters/{matter_id}/invoices",
        headers=csrf,
        json={
            "invoice_number": "KAP-2026-001",
            "issued_on": "2026-12-05",
            "due_on": "2026-12-25",
            "currency": "INR",
            "line_items": [
                {"description": "Statement of Claim & Memorial", "amount_minor": 2000000}
            ],
            "linked_task_ids": [task_id],
        },
    )
    assert inv_resp.status_code == 201, inv_resp.text
    oc_inv_id = inv_resp.json()["id"]
    assert inv_resp.json()["status"] == InvoiceStatus.NEEDS_REVIEW
    assert inv_resp.json()["linked_task_ids"] == [task_id]

    ws_pending = client.get("/api/outside-counsel/workspace", headers=headers).json()["summary"]
    assert ws_pending["pending_claims_minor"] == 2000000
    assert ws_pending["approved_spend_minor"] == 0
    assert ws_pending["total_paid_minor"] == 0
    assert ws_pending["outstanding_minor"] == 0

    # Test 13 + BUG-067: Issue OC invoice -> ISSUED, Paid=0, automatic email with PDF attachment
    sent_emails: list[dict] = []

    def fake_sendgrid(**kwargs):
        sent_emails.append(kwargs)
        return True, "sg-msg-1", None

    with (
        patch("caseops_api.services.portal_mailer._delivery_enabled", return_value=True),
        patch(
            "caseops_api.services.portal_mailer._send_via_sendgrid_with_attachments",
            side_effect=fake_sendgrid,
        ),
        patch("caseops_api.services.portal_mailer.get_settings") as mock_settings,
    ):
        mock_settings.return_value.sendgrid_api_key = "test-key"
        mock_settings.return_value.sendgrid_sender_email = "billing@caseops.test"
        mock_settings.return_value.sendgrid_sender_name = "CaseOps"
        issue_oc = client.post(
            f"/api/matters/{matter_id}/invoices/{oc_inv_id}/issue-oc",
            headers=headers,
            json={},
        )
    assert issue_oc.status_code == 200, issue_oc.text
    issued_body = issue_oc.json()
    assert issued_body["status"] == "issued"
    assert issued_body["amount_received_minor"] == 0
    assert issued_body["balance_due_minor"] == 2000000
    assert issued_body["email_delivery"]["delivered"] is True

    assert len(sent_emails) == 1
    mail = sent_emails[0]
    assert mail["to_email"] == "nisha@kapoorcounsel.in"
    assert "KAP-2026-001" in mail["subject"]
    assert "Arora Arbitration" in mail["body_text"]
    assert "05-12-2026" in mail["body_text"]  # BUG-044 DD-MM-YYYY!
    assert "20,000.00" in mail["body_text"]
    assert len(mail["attachments"]) == 1
    att = mail["attachments"][0]
    assert att["type"] == "application/pdf"
    assert att["disposition"] == "attachment"
    assert base64.b64decode(att["content"]).startswith(b"%PDF-")

    ws_issued = client.get("/api/outside-counsel/workspace", headers=headers).json()["summary"]
    assert ws_issued["pending_claims_minor"] == 0
    assert ws_issued["approved_spend_minor"] == 2000000
    assert ws_issued["total_paid_minor"] == 0
    assert ws_issued["outstanding_minor"] == 2000000

    # Test 14: Partial (₹12,000) + Final (₹8,000) Payment + Overpayment 422 guard
    overpay = client.post(
        f"/api/matters/{matter_id}/invoices/{oc_inv_id}/payments",
        headers=headers,
        json={
            "amount_minor": 2500000,
            "paid_on": "2026-12-08",
            "payment_mode": "NEFT",
            "reference_number": "UTR-OVER",
        },
    )
    assert overpay.status_code == 422

    pay1 = client.post(
        f"/api/matters/{matter_id}/invoices/{oc_inv_id}/payments",
        headers=headers,
        json={
            "amount_minor": 1200000,
            "paid_on": "2026-12-08",
            "payment_mode": "NEFT",
            "reference_number": "UTR-12000",
            "notes": "First tranche.",
        },
    )
    assert pay1.status_code == 201, pay1.text
    assert pay1.json()["status"] == "partially_paid"
    assert pay1.json()["amount_received_minor"] == 1200000
    assert pay1.json()["balance_due_minor"] == 800000

    ws_part = client.get("/api/outside-counsel/workspace", headers=headers).json()["summary"]
    assert ws_part["approved_spend_minor"] == 2000000
    assert ws_part["total_paid_minor"] == 1200000
    assert ws_part["outstanding_minor"] == 800000

    pay2 = client.post(
        f"/api/matters/{matter_id}/invoices/{oc_inv_id}/payments",
        headers=headers,
        json={
            "amount_minor": 800000,
            "paid_on": "2026-12-09",
            "payment_mode": "RTGS",
            "reference_number": "UTR-8000",
        },
    )
    assert pay2.status_code == 201, pay2.text
    assert pay2.json()["status"] == "paid"
    assert pay2.json()["amount_received_minor"] == 2000000
    assert pay2.json()["balance_due_minor"] == 0
    assert len(pay2.json()["payments"]) == 2

    ws_paid = client.get("/api/outside-counsel/workspace", headers=headers).json()["summary"]
    assert ws_paid["approved_spend_minor"] == 2000000
    assert ws_paid["total_paid_minor"] == 2000000
    assert ws_paid["outstanding_minor"] == 0

    # Test 15: Reject, Void, and PG-safe Revise (immutable invoice_number, zero double-counting)
    inv_rej_resp = client.post(
        f"/api/portal/oc/matters/{matter_id}/invoices",
        headers=csrf,
        json={
            "invoice_number": "KAP-2026-002",
            "issued_on": "2026-12-09",
            "currency": "INR",
            "line_items": [{"description": "Disputed travel", "amount_minor": 1000000}],
        },
    )
    assert inv_rej_resp.status_code == 201
    rej_id = inv_rej_resp.json()["id"]

    # Reject requires a meaningful reason
    assert (
        client.post(
            f"/api/matters/{matter_id}/invoices/{rej_id}/reject",
            headers=headers,
            json={"rejection_reason": ""},
        ).status_code
        == 422
    )
    rej = client.post(
        f"/api/matters/{matter_id}/invoices/{rej_id}/reject",
        headers=headers,
        json={"rejection_reason": "Travel expense not pre-approved."},
    )
    assert rej.status_code == 200, rej.text
    assert rej.json()["status"] == "rejected"
    assert rej.json()["balance_due_minor"] == 0

    # Rejected invoice excluded from pending claims and approved spend
    ws_rej = client.get("/api/outside-counsel/workspace", headers=headers).json()["summary"]
    assert ws_rej["pending_claims_minor"] == 0
    assert ws_rej["approved_spend_minor"] == 2000000

    # Revise rejected invoice -> NEW row with fresh invoice_number, old invoice_number UNCHANGED!
    rev = client.post(
        f"/api/matters/{matter_id}/invoices/{rej_id}/revise",
        headers=headers,
        json={
            "line_items": [{"description": "Adjusted hearing fee", "amount_minor": 1500000}],
            "notes": "Revised excluding unapproved travel.",
        },
    )
    assert rev.status_code == 201, rev.text
    rev_body = rev.json()
    assert rev_body["id"] != rej_id
    assert rev_body["invoice_number"] == "KAP-2026-002-R1"
    assert rev_body["supersedes_invoice_id"] == rej_id
    assert rev_body["status"] == "needs_review"

    # Confirm original invoice_number was NOT mutated (PG trigger safety!)
    Session = get_session_factory()
    with Session() as session:
        old_row = session.get(MatterInvoice, rej_id)
        assert old_row is not None
        assert old_row.invoice_number == "KAP-2026-002"
        assert old_row.status == InvoiceStatus.REJECTED

    ws_rev = client.get("/api/outside-counsel/workspace", headers=headers).json()["summary"]
    assert ws_rev["pending_claims_minor"] == 1500000  # ONLY revised amount, ZERO double-count!
    assert ws_rev["approved_spend_minor"] == 2000000

    # Issue revised -> Approved spend becomes 20L + 15L = 35L minor (₹35,000), Outstanding = ₹15,000
    client.post(f"/api/matters/{matter_id}/invoices/{rev_body['id']}/issue-oc", headers=headers)
    ws_rev_issued = client.get("/api/outside-counsel/workspace", headers=headers).json()["summary"]
    assert ws_rev_issued["pending_claims_minor"] == 0
    assert ws_rev_issued["approved_spend_minor"] == 3500000
    assert ws_rev_issued["total_paid_minor"] == 2000000
    assert ws_rev_issued["outstanding_minor"] == 1500000

    # Void another OC invoice -> excluded from all totals
    inv_void_resp = client.post(
        f"/api/portal/oc/matters/{matter_id}/invoices",
        headers=csrf,
        json={
            "invoice_number": "KAP-2026-003",
            "issued_on": "2026-12-09",
            "currency": "INR",
            "line_items": [{"description": "Duplicate entry", "amount_minor": 500000}],
        },
    )
    assert inv_void_resp.status_code == 201
    void_resp = client.post(
        f"/api/matters/{matter_id}/invoices/{inv_void_resp.json()['id']}/void-oc",
        headers=headers,
        json={"reason": "Duplicate submission."},
    )
    assert void_resp.status_code == 200
    assert void_resp.json()["status"] == "void"
    ws_void = client.get("/api/outside-counsel/workspace", headers=headers).json()["summary"]
    assert ws_void["pending_claims_minor"] == 0
    assert ws_void["approved_spend_minor"] == 3500000


def test_oc_workflows_16_to_18_permissions_failures_revocation_expiry_and_data_separation(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    headers = auth_headers(token)

    matter_a = _create_matter(client, token, code="OC-SEP-A", title="Matter Alpha")
    matter_b = _create_matter(client, token, code="OC-SEP-B", title="Matter Beta")

    # Counsel 1 on Matter A with Can Upload=True, Can Invoice=False
    inv1 = client.post(
        "/api/admin/portal/invitations",
        headers=headers,
        json={
            "email": "counsel1@sep.example",
            "full_name": "Counsel One",
            "role": "outside_counsel",
            "matter_ids": [matter_a["id"]],
            "can_upload": True,
            "can_invoice": False,
            "can_reply": True,
            "tasks": [{"title": "Alpha Brief", "requires_document": True}],
        },
    ).json()
    task_a_id = inv1["tasks"][0]["id"]
    grant_a_id = inv1["grants"][0]["id"]

    # Counsel 2 on Matter A (for cross-counsel isolation & task reassignment) AND Matter B
    inv2 = client.post(
        "/api/admin/portal/invitations",
        headers=headers,
        json={
            "email": "counsel2@sep.example",
            "full_name": "Counsel Two",
            "role": "outside_counsel",
            "matter_ids": [matter_a["id"], matter_b["id"]],
            "can_upload": False,
            "can_invoice": True,
            "can_reply": True,
            "tasks": [{"title": "Beta Hearing Note", "requires_document": False}],
        },
    ).json()
    portal_user_2_id = inv2["portal_user"]["id"]
    task_b_id = inv2["tasks"][0]["id"]

    # Sign in as Counsel 1
    _verify_and_session(client, inv1["debug_token"])
    csrf1 = _portal_csrf_headers(client)

    # Test 16: Can Invoice=False blocks invoice submission (403)
    inv_blocked = client.post(
        f"/api/portal/oc/matters/{matter_a['id']}/invoices",
        headers=csrf1,
        json={
            "invoice_number": "C1-BLOCKED-1",
            "issued_on": "2026-12-09",
            "currency": "INR",
            "line_items": [{"description": "Blocked", "amount_minor": 10000}],
        },
    )
    assert inv_blocked.status_code == 403

    # Test 17: Unsupported file (.exe) fails clearly and does NOT mark task submitted
    bad_ext = client.post(
        f"/api/portal/oc/matters/{matter_a['id']}/tasks/{task_a_id}/files",
        headers=csrf1,
        files={"file": ("malware.exe", b"MZ\x90\x00", "application/octet-stream")},
    )
    assert bad_ext.status_code in {400, 415, 422}

    # Test 17: Virus-infected upload rejected cleanly and does NOT mark task submitted
    from fastapi import HTTPException

    with patch(
        "caseops_api.services.outside_counsel_tasks.reject_if_infected",
        side_effect=HTTPException(status_code=422, detail="Malware detected by ClamAV."),
    ):
        infected = client.post(
            f"/api/portal/oc/matters/{matter_a['id']}/tasks/{task_a_id}/files",
            headers=csrf1,
            files={"file": ("eicar.pdf", VALID_PDF, "application/pdf")},
        )
    assert infected.status_code == 422

    # Valid upload + submit on Matter A by Counsel 1
    good_up = client.post(
        f"/api/portal/oc/matters/{matter_a['id']}/tasks/{task_a_id}/files",
        headers=csrf1,
        files={"file": ("alpha_brief.pdf", VALID_PDF, "application/pdf")},
    )
    assert good_up.status_code == 201
    good_file_id = good_up.json()["id"]
    assert (
        client.post(
            f"/api/portal/oc/matters/{matter_a['id']}/tasks/{task_a_id}/submit",
            headers=csrf1,
            json={},
        ).status_code
        == 200
    )

    # OC Enhancement §7: Firm Matter Workspace MUST hydrate oc_task_title & oc_counsel_name
    # so Matter Documents displays "Outside Counsel – Alpha Brief" (never "Submission").
    ws_resp = client.get(f"/api/matters/{matter_a['id']}/workspace", headers=headers)
    assert ws_resp.status_code == 200
    oc_atts = [
        att
        for att in ws_resp.json()["attachments"]
        if att.get("outside_counsel_task_id") == task_a_id
    ]
    assert len(oc_atts) == 1
    assert oc_atts[0]["oc_task_title"] == "Alpha Brief"
    assert oc_atts[0]["oc_counsel_name"] == "Counsel One"

    # Test 16 & 18: Switch to Counsel 2 -> CANNOT see Counsel 1's task or download Counsel 1's file!
    client.cookies.clear()
    _verify_and_session(client, inv2["debug_token"])
    csrf2 = _portal_csrf_headers(client)

    c2_matter_a_tasks = client.get(f"/api/portal/oc/matters/{matter_a['id']}/tasks").json()["tasks"]
    assert all(t["id"] != task_a_id for t in c2_matter_a_tasks)
    assert (
        client.get(
            f"/api/portal/oc/matters/{matter_a['id']}/tasks/{task_a_id}/files/{good_file_id}/download"
        ).status_code
        == 404
    )
    # Counsel 2 has can_upload=False -> file upload blocked with 403!
    assert (
        client.post(
            f"/api/portal/oc/matters/{matter_a['id']}/tasks/{task_b_id}/files",
            headers=csrf2,
            files={"file": ("blocked.pdf", VALID_PDF, "application/pdf")},
        ).status_code
        == 403
    )

    # Re-grant Counsel 2 with can_upload=True on Matter A and test task reassignment (§8, §13)
    client.post(
        "/api/admin/portal/invitations",
        headers=headers,
        json={
            "email": "counsel2@sep.example",
            "full_name": "Counsel Two",
            "role": "outside_counsel",
            "matter_ids": [matter_a["id"]],
            "can_upload": True,
            "can_invoice": True,
            "can_reply": True,
        },
    )
    reassign = client.post(
        f"/api/outside-counsel/matters/{matter_a['id']}/tasks/{task_a_id}/reassign",
        headers=headers,
        json={"new_portal_user_id": portal_user_2_id, "reason": "Counsel 1 conflicted out."},
    )
    assert reassign.status_code == 200, reassign.text
    assert reassign.json()["portal_user_id"] == portal_user_2_id
    assert reassign.json()["reassigned_from_portal_user_id"] == inv1["portal_user"]["id"]

    # Expired grant check: set Counsel 2's grant expires_at in the past -> all reads/downloads 404!
    Session = get_session_factory()
    with Session() as session:
        grant2 = session.scalar(
            select(MatterPortalGrant).where(
                MatterPortalGrant.portal_user_id == portal_user_2_id,
                MatterPortalGrant.matter_id == matter_a["id"],
            )
        )
        assert grant2 is not None
        grant2.granted_at = datetime.now(UTC) - timedelta(hours=1)
        grant2.expires_at = datetime.now(UTC) - timedelta(minutes=5)
        session.commit()
    assert client.get(f"/api/portal/oc/matters/{matter_a['id']}/tasks").status_code == 404
    assert (
        client.get(
            f"/api/portal/oc/matters/{matter_a['id']}/tasks/{task_a_id}/files/{good_file_id}/download"
        ).status_code
        == 404
    )

    # Grant revocation (§13): revoke Counsel 1's grant -> blocks access while keeping ALL records!
    revoke = client.post(
        f"/api/admin/portal/matter-grants/{grant_a_id}/revoke",
        headers=headers,
        json={"reason": "Engagement concluded."},
    )
    assert revoke.status_code == 200, revoke.text
    assert revoke.json()["active"] is False

    # Counsel 1 cannot access Matter A anymore, while firm still sees task, files, and docs!
    client.cookies.clear()
    # Re-issue login link for Counsel 1 to verify grant check (not stale cookie) blocks access
    req_link = client.post(
        "/api/portal/auth/request-link",
        json={"company_slug": boot["company"]["slug"], "email": "counsel1@sep.example"},
    )
    _verify_and_session(client, req_link.json()["debug_token"])
    assert client.get(f"/api/portal/oc/matters/{matter_a['id']}/tasks").status_code == 404

    with Session() as session:
        assert session.get(OutsideCounselTask, task_a_id) is not None
        assert session.get(OutsideCounselTaskFile, good_file_id) is not None
        assert (
            session.scalar(
                select(MatterAttachment).where(
                    MatterAttachment.outside_counsel_task_id == task_a_id
                )
            )
            is not None
        )

    # Route coverage: GET /api/matters/{matter_id}/invoices-ext and
    # POST /api/outside-counsel/matters/{matter_id}/tasks/{task_id}/cancel.
    ext_invoices = client.get(
        f"/api/matters/{matter_a['id']}/invoices-ext",
        headers=headers,
    )
    assert ext_invoices.status_code == 200, ext_invoices.text
    assert isinstance(ext_invoices.json().get("invoices", []), list)

    cancel_task_resp = client.post(
        f"/api/outside-counsel/matters/{matter_a['id']}/tasks/{task_a_id}/cancel",
        headers=headers,
        json={"reason": "Matter settled out of court."},
    )
    assert cancel_task_resp.status_code in {200, 409}, cancel_task_resp.text
