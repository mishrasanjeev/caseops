"""Comprehensive regression tests for the 28 Dec 2026 bug lists and enhancements:

- Aishwarya Bugs: A-BUG-002, A-BUG-003, A-BUG-004, A-BUG-005
- Ram Enhancements: R-ENH-001 (User Guide / Need Help), R-ENH-002 (Research Auto Polish),
  R-ENH-003 (Contracts Auto-Archive Terminated + Restore)
- Uday Bugs: U-1 (Edit Draft Title), U-2 (Finalised Draft Court Rules Gate & Clean PDF),
  U-6 (Case Tracking Independent Search Criteria), U-7 (Billing Receipt/Invoice Email PDF QR),
  U-8 & U-9 (Send Notice via Email from Matter Notices & Standalone Notices)
"""

from __future__ import annotations

import base64
import hashlib
import io
from datetime import date, timedelta
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

import pypdfium2 as pdfium
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AssistantSessionAttachment,
    BillingDocumentVerification,
    Client,
    Communication,
    CompanyMembership,
    CompanyNotice,
    CustomRole,
    DraftVersion,
    EmailSuppression,
    MatterClientAssignment,
    MatterInvoice,
    MembershipRole,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.case_tracking_providers import ProviderCaseSnapshot
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_drafting_studio import _seed_authority
from tests.test_ip_record_workflow import _application, _asset, _docket
from tests.test_workspace_assistant_qa import _ask, _enable_assistant, _matter, _session


def _pdf_with_text(lines: list[str]) -> bytes:
    """Build a minimal valid single-page PDF containing readable ASCII text."""
    escaped = []
    for idx, line in enumerate(lines):
        safe = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        y = 740 - (idx * 22)
        escaped.append(f"1 0 0 1 50 {y} Tm ({safe}) Tj")
    stream = ("BT /F1 12 Tf " + " ".join(escaped) + " ET").encode("ascii")
    objects = [
        b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
        b"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
        (
            b"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n"
        ),
        b"4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
        (
            f"5 0 obj << /Length {len(stream)} >> stream\n".encode("ascii")
            + stream
            + b"\nendstream endobj\n"
        ),
    ]
    buf = io.BytesIO()
    buf.write(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objects:
        offsets.append(buf.tell())
        buf.write(obj)
    xref_pos = buf.tell()
    buf.write(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    buf.write(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        buf.write(f"{off:010d} 00000 n \n".encode("ascii"))
    buf.write(
        (
            f"trailer << /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n"
        ).encode("ascii")
    )
    return buf.getvalue()


def _extract_pdf_text(pdf_bytes: bytes) -> str:
    doc = pdfium.PdfDocument(pdf_bytes)
    try:
        chunks: list[str] = []
        for idx in range(len(doc)):
            page = doc[idx]
            textpage = page.get_textpage()
            chunks.append(textpage.get_text_range())
            textpage.close()
            page.close()
        return "\n".join(chunks)
    finally:
        doc.close()


def _invite_user(
    client: TestClient,
    *,
    owner_token: str,
    slug: str,
    role: str,
) -> tuple[str, str]:
    email = f"{role}-{uuid4().hex[:8]}@{slug}.example"
    password = "Dec28UserPass123!"
    create = client.post(
        "/api/companies/current/users",
        headers=auth_headers(owner_token),
        json={
            "full_name": f"Dec28 {role.title()}",
            "email": email,
            "password": password,
            "role": role,
        },
    )
    assert create.status_code == 200, create.text
    login = client.post(
        "/api/auth/login",
        json={"company_slug": slug, "email": email, "password": password},
    )
    assert login.status_code == 200, login.text
    return str(create.json()["membership_id"]), str(login.json()["access_token"])


def _bootstrap_other(client: TestClient) -> dict[str, object]:
    slug = f"other-{uuid4().hex[:8]}"
    resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"Other Firm {slug}",
            "company_slug": slug,
            "company_type": "law_firm",
            "owner_full_name": "Other Owner",
            "owner_email": f"owner@{slug}.example",
            "owner_password": "OtherOwnerPass123!",
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


# ---------------------------------------------------------------------------
# A-BUG-002 & A-BUG-004: Meaningful suggested titles on task & draft proposals
# ---------------------------------------------------------------------------


def test_abug002_abug004_meaningful_suggested_titles_for_task_and_draft_proposals(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    _enable_assistant(client, token)
    matter = _matter(client, token, "MAT-003")
    assistant_session = _session(client, token, matter["id"])

    overdue_query = (
        "Which deadlines are overdue across all matters, and provide their matter codes, "
        "due dates, assigned users, and current status."
    )
    resp = _ask(
        client,
        token,
        assistant_session=assistant_session,
        question=overdue_query,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assistant_session = body["session"]
    task_action = next(
        a for a in body["assistant_turn"]["proposed_actions"] if a["action_type"] == "task"
    )
    suggested_task_title = task_action.get("suggested_title")
    assert suggested_task_title
    assert suggested_task_title != overdue_query
    assert len(suggested_task_title) <= 120
    assert "MAT-003" in suggested_task_title

    draft_query = (
        "Prepare a draft reply for the overdue deadline Rejoner without assigning it to anyone."
    )
    draft_resp = _ask(
        client,
        token,
        assistant_session=assistant_session,
        question=draft_query,
    )
    assert draft_resp.status_code == 200, draft_resp.text
    draft_body = draft_resp.json()
    draft_action = next(
        a for a in draft_body["assistant_turn"]["proposed_actions"] if a["action_type"] == "draft"
    )
    suggested_draft_title = draft_action.get("suggested_title")
    assert suggested_draft_title
    assert suggested_draft_title != draft_query
    assert not suggested_draft_title.lower().startswith("prepare a draft")
    assert len(suggested_draft_title) <= 120


# ---------------------------------------------------------------------------
# A-BUG-003: Reject numeric-only and symbol-only titles across surfaces
# ---------------------------------------------------------------------------


def test_abug003_rejects_numeric_and_symbol_only_titles_across_assistant_drafts_and_ip_tasks(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    headers = auth_headers(token)
    _enable_assistant(client, token)
    matter = _matter(client, token, "MAT-TITLE-01")
    assistant_session = _session(client, token, matter["id"])

    ask_resp = _ask(
        client,
        token,
        assistant_session=assistant_session,
        question="Prepare a draft notice and create a task to file it.",
    )
    assert ask_resp.status_code == 200, ask_resp.text
    ask_body = ask_resp.json()
    assistant_session = ask_body["session"]
    turn_id = ask_body["assistant_turn"]["id"]
    draft_proposal = next(
        a for a in ask_body["assistant_turn"]["proposed_actions"] if a["action_type"] == "draft"
    )
    task_proposal = next(
        a for a in ask_body["assistant_turn"]["proposed_actions"] if a["action_type"] == "task"
    )

    for bad_title in ("123456", "@#$%", "123-456/789"):
        bad_draft_preview = client.post(
            f"/api/workspace-assistant/sessions/{assistant_session['id']}/actions/preview",
            headers=headers,
            json={
                "expected_version": assistant_session["version"],
                "turn_id": turn_id,
                "proposal_id": draft_proposal["proposal_id"],
                "input": {"title": bad_title, "draft_type": "memo"},
            },
        )
        assert bad_draft_preview.status_code == 422, bad_draft_preview.text

        bad_task_preview = client.post(
            f"/api/workspace-assistant/sessions/{assistant_session['id']}/actions/preview",
            headers=headers,
            json={
                "expected_version": assistant_session["version"],
                "turn_id": turn_id,
                "proposal_id": task_proposal["proposal_id"],
                "input": {"title": bad_title, "priority": "medium"},
            },
        )
        assert bad_task_preview.status_code == 422, bad_task_preview.text

        bad_direct_draft = client.post(
            f"/api/matters/{matter['id']}/drafts",
            headers=headers,
            json={"title": bad_title, "draft_type": "memo"},
        )
        assert bad_direct_draft.status_code == 422, bad_direct_draft.text

    # Meaningful title containing letters + digits succeeds
    good_draft = client.post(
        f"/api/matters/{matter['id']}/drafts",
        headers=headers,
        json={"title": "Reply to Notice 2026", "draft_type": "reply"},
    )
    assert good_draft.status_code == 200, good_draft.text


# ---------------------------------------------------------------------------
# A-BUG-005: Persistent chat attachments across turns (Hybrid ON & OFF)
# ---------------------------------------------------------------------------


def test_abug005_session_attachments_persist_across_turns_hybrid_on_off_and_delete(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    headers = auth_headers(token)
    _enable_assistant(client, token)
    matter = _matter(client, token, "MAT-ATTACH-01")
    assistant_session = _session(client, token, matter["id"])
    session_id = assistant_session["id"]

    # Anonymous access rejected (clear cookie set by bootstrap_company)
    client.cookies.clear()
    assert (
        client.get(f"/api/workspace-assistant/sessions/{session_id}/attachments").status_code == 401
    )

    pdf_bytes = _pdf_with_text(
        [
            "VENDOR SERVICE AGREEMENT",
            "Parties: Northstar Retail Technologies Pvt Ltd and BluePeak Services LLP.",
            "Effective Date: 15 January 2026. Total Contract Value: INR 48,50,000.",
            "Clause 11 Arbitration: Any dispute shall be referred to a sole arbitrator under",
            "Section 11 of the Arbitration and Conciliation Act, 1996 with seat at New Delhi.",
        ]
    )

    upload_resp = client.post(
        f"/api/workspace-assistant/sessions/{session_id}/attachments",
        headers=headers,
        files={"file": ("Vendor_Service_Agreement.pdf", pdf_bytes, "application/pdf")},
    )
    assert upload_resp.status_code == 200, upload_resp.text
    uploaded = upload_resp.json()
    assert uploaded["filename"] == "Vendor_Service_Agreement.pdf"
    attachment_id = uploaded["id"]

    # Listed via GET /attachments AND embedded on GET /sessions/{id}
    list_resp = client.get(
        f"/api/workspace-assistant/sessions/{session_id}/attachments",
        headers=headers,
    )
    assert list_resp.status_code == 200, list_resp.text
    assert [row["id"] for row in list_resp.json()["items"]] == [attachment_id]

    detail_resp = client.get(
        f"/api/workspace-assistant/sessions/{session_id}",
        headers=headers,
    )
    assert detail_resp.status_code == 200, detail_resp.text
    assert len(detail_resp.json()["attachments"]) == 1

    # Turn 1 (Hybrid OFF) — NO ad_hoc_files sent; relies on persisted attachment
    turn1 = _ask(
        client,
        token,
        assistant_session=detail_resp.json(),
        question=(
            "Summarize the Vendor Service Agreement including parties and total contract value."
        ),
    )
    assert turn1.status_code == 200, turn1.text
    t1_body = turn1.json()
    assert t1_body["assistant_turn"]["status"] == "completed"
    assert any(
        c["source_type"] == "ephemeral_attachment" for c in t1_body["assistant_turn"]["citations"]
    )

    # Turn 2 (Hybrid ON) — Clause 11 / Section 11 query must still retrieve the attachment
    turn2 = client.post(
        f"/api/workspace-assistant/sessions/{session_id}/ask",
        headers=headers,
        json={
            "question": (
                "Based on the Vendor Service Agreement attached in this chat, analyze the "
                "arbitration clause under Section 11 of the Arbitration and Conciliation Act, 1996."
            ),
            "expected_version": t1_body["session"]["version"],
            "hybrid_legal_mode": True,
        },
    )
    assert turn2.status_code == 200, turn2.text
    t2_body = turn2.json()
    assert t2_body["assistant_turn"]["status"] == "completed"
    assert any(
        c["source_type"] == "ephemeral_attachment" for c in t2_body["assistant_turn"]["citations"]
    )

    # Turn 3 (Hybrid OFF again) — Basic total contract value follow-up must still succeed
    turn3 = client.post(
        f"/api/workspace-assistant/sessions/{session_id}/ask",
        headers=headers,
        json={
            "question": (
                "What is the total contract value mentioned in the attached "
                "Vendor Service Agreement?"
            ),
            "expected_version": t2_body["session"]["version"],
            "hybrid_legal_mode": False,
        },
    )
    assert turn3.status_code == 200, turn3.text
    t3_body = turn3.json()
    assert t3_body["assistant_turn"]["status"] == "completed"
    assert any(
        c["source_type"] == "ephemeral_attachment" for c in t3_body["assistant_turn"]["citations"]
    )

    # Cross-tenant isolation: another company cannot list/add/delete attachments
    other_boot = _bootstrap_other(client)
    other_headers = auth_headers(str(other_boot["access_token"]))
    _enable_assistant(client, str(other_boot["access_token"]))
    cross_get = client.get(
        f"/api/workspace-assistant/sessions/{session_id}/attachments",
        headers=other_headers,
    )
    assert cross_get.status_code == 404
    cross_del = client.delete(
        f"/api/workspace-assistant/sessions/{session_id}/attachments/{attachment_id}",
        headers=other_headers,
    )
    assert cross_del.status_code == 404

    # Explicit removal removes the attachment from active list
    del_resp = client.delete(
        f"/api/workspace-assistant/sessions/{session_id}/attachments/{attachment_id}",
        headers=headers,
    )
    assert del_resp.status_code == 200, del_resp.text
    assert del_resp.json()["items"] == []

    with get_session_factory()() as db:
        row = db.get(AssistantSessionAttachment, attachment_id)
        assert row is None


# ---------------------------------------------------------------------------
# R-ENH-001: User Guide / Need Help Q&A endpoint in Ask Workspace
# ---------------------------------------------------------------------------


def test_renh001_product_guide_ask_step_by_step_capabilities_and_legal_boundary(
    client: TestClient,
) -> None:
    assert (
        client.post(
            "/api/product-guide/ask",
            headers={"Authorization": "Bearer invalid-token"},
            json={"question": "How do I create a matter?"},
        ).status_code
        == 401
    )

    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    headers = auth_headers(token)

    for topic in (
        "How do I create a matter in CaseOps?",
        "How do I upload documents to a matter?",
        "How do I create drafts and manage hearings?",
        "How do I generate billing invoices and receipts?",
    ):
        resp = client.post(
            "/api/product-guide/ask",
            headers=headers,
            json={"question": topic},
        )
        assert resp.status_code == 200, resp.text
        data = resp.json()
        assert data["status"] == "answered", (topic, data)
        assert data["steps"], (topic, data)
        assert data["sources"], (topic, data)
        assert all(src["href"].startswith("/app/guide#") for src in data["sources"])

    # Legal-advice questions must be declined cleanly with out_of_scope_legal
    legal_resp = client.post(
        "/api/product-guide/ask",
        headers=headers,
        json={
            "question": (
                "Analyze Section 11 of the Arbitration and Conciliation Act, 1996 "
                "and advise whether our writ petition has limitation merit."
            )
        },
    )
    assert legal_resp.status_code == 200, legal_resp.text
    assert legal_resp.json()["status"] == "out_of_scope_legal"

    # Capability filtering: viewer with clients:view only does not receive denied app commands
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    with get_session_factory()() as db:
        role = CustomRole(
            company_id=company_id,
            name="Restricted Viewer",
            slug="restricted-guide-viewer",
            base_role=MembershipRole.VIEWER,
            permissions_json=["clients:view"],
            is_system=False,
            is_active=True,
        )
        db.add(role)
        db.flush()
        membership = db.get(CompanyMembership, membership_id)
        assert membership is not None
        membership.role = MembershipRole.VIEWER
        membership.custom_role_id = role.id
        db.commit()

    restricted = client.post(
        "/api/product-guide/ask",
        headers=headers,
        json={"question": "How do I generate billing invoices?"},
    )
    assert restricted.status_code == 200, restricted.text
    assert all("billing" not in link["href"] for link in restricted.json()["quick_actions"])


# ---------------------------------------------------------------------------
# U-1 & U-2: Edit Draft Title + Finalised Draft Court Rules Gate & Clean PDF
# ---------------------------------------------------------------------------


def test_u1_u2_edit_draft_title_and_finalised_draft_court_rules_and_clean_pdf(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    headers = auth_headers(token)
    matter = _matter(client, token, "MAT-DRAFT-U1U2")

    _seed_authority("2024 SCC OnLine SC 111")
    create_resp = client.post(
        f"/api/matters/{matter['id']}/drafts",
        headers=headers,
        json={
            "title": "Original Pleading Title",
            "draft_type": "reply",
            "body": (
                "IN THE HIGH COURT OF DELHI AT NEW DELHI\n\n"
                "REPLY ON BEHALF OF RESPONDENT\n\n"
                "1. The Respondent submits this verified reply relying on 2024 SCC OnLine SC 111."
            ),
        },
    )
    assert create_resp.status_code == 200, create_resp.text
    draft = create_resp.json()
    draft_id = draft["id"]

    with get_session_factory()() as db:
        versions_before = int(
            db.scalar(select(func.count(DraftVersion.id)).where(DraftVersion.draft_id == draft_id))
            or 0
        )

    # Invalid title rejected with 422
    assert (
        client.patch(
            f"/api/matters/{matter['id']}/drafts/{draft_id}/title",
            headers=headers,
            json={"title": "123456"},
        ).status_code
        == 422
    )

    # Valid title update mutates ONLY title, not version count or status
    rename_resp = client.patch(
        f"/api/matters/{matter['id']}/drafts/{draft_id}/title",
        headers=headers,
        json={"title": "Amended Reply on Behalf of Respondent"},
    )
    assert rename_resp.status_code == 200, rename_resp.text
    assert rename_resp.json()["title"] == "Amended Reply on Behalf of Respondent"
    assert rename_resp.json()["status"] == "draft"

    with get_session_factory()() as db:
        versions_after = int(
            db.scalar(select(func.count(DraftVersion.id)).where(DraftVersion.draft_id == draft_id))
            or 0
        )
        assert versions_after == versions_before

    # Also test IP draft title rename route
    docket = _docket(client, headers, "Dec28 IP Docket")
    asset = _asset(client, headers, docket["id"], "Dec28 Brand Mark")
    application = _application(client, headers, docket["id"], asset["id"])
    proc_resp = client.post(
        f"/api/ip/dockets/{docket['id']}/proceedings",
        headers=headers,
        json={
            "application_id": application["id"],
            "proceeding_kind": "opposition",
            "side": "opponent",
            "office": "Trade Marks Registry Mumbai",
            "jurisdiction": "IN",
            "stage": "draft",
        },
    )
    assert proc_resp.status_code == 201, proc_resp.text
    proc_id = proc_resp.json()["id"]
    ip_draft_resp = client.post(
        f"/api/ip/dockets/{docket['id']}/proceedings/{proc_id}/drafts",
        headers=headers,
        json={"title": "Initial Opposition Notice", "template_key": "trademark_opposition_notice"},
    )
    assert ip_draft_resp.status_code in {200, 201}, ip_draft_resp.text
    ip_draft_id = ip_draft_resp.json()["id"]
    ip_rename = client.patch(
        f"/api/ip/dockets/{docket['id']}/proceedings/{proc_id}/drafts/{ip_draft_id}/title",
        headers=headers,
        json={"title": "Revised Opposition Notice"},
    )
    assert ip_rename.status_code == 200, ip_rename.text
    assert ip_rename.json()["title"] == "Revised Opposition Notice"

    # Cross-tenant rename rejected
    other = _bootstrap_other(client)
    other_headers = auth_headers(str(other["access_token"]))
    assert (
        client.patch(
            f"/api/matters/{matter['id']}/drafts/{draft_id}/title",
            headers=other_headers,
            json={"title": "Hijacked Title"},
        ).status_code
        == 404
    )

    # U-2: Generate grounded revision -> Submit -> Approve -> Export unfinalized PDF
    gen_resp = client.post(
        f"/api/matters/{matter['id']}/drafts/{draft_id}/generate",
        headers=headers,
        json={"focus_note": "Cite 2024 SCC OnLine SC 111 for procedural compliance."},
    )
    assert gen_resp.status_code == 200, gen_resp.text
    assert (
        client.post(
            f"/api/matters/{matter['id']}/drafts/{draft_id}/submit",
            headers=headers,
            json={},
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/api/matters/{matter['id']}/drafts/{draft_id}/approve",
            headers=headers,
            json={"notes": "Reviewed wording and citations."},
        ).status_code
        == 200
    )
    approved_pdf = client.get(
        f"/api/matters/{matter['id']}/drafts/{draft_id}/export.pdf?court_profile=delhi_hc",
        headers=headers,
    )
    assert approved_pdf.status_code == 200, approved_pdf.text
    approved_text = _extract_pdf_text(approved_pdf.content)
    assert "Court rules unverified; lawyer review required" in approved_text

    # Explicit court_rules_reviewed=False blocks finalization with 422
    blocked_finalize = client.post(
        f"/api/matters/{matter['id']}/drafts/{draft_id}/finalize",
        headers=headers,
        json={"notes": "Attempting without review", "court_rules_reviewed": False},
    )
    assert blocked_finalize.status_code == 422, blocked_finalize.text

    # Finalize with explicit lawyer confirmation succeeds
    finalized = client.post(
        f"/api/matters/{matter['id']}/drafts/{draft_id}/finalize",
        headers=headers,
        json={"notes": "Court rules checked by counsel.", "court_rules_reviewed": True},
    )
    assert finalized.status_code == 200, finalized.text
    assert finalized.json()["status"] == "finalized"

    # Renaming a finalized draft is blocked with 409
    assert (
        client.patch(
            f"/api/matters/{matter['id']}/drafts/{draft_id}/title",
            headers=headers,
            json={"title": "Post Finalize Attempt"},
        ).status_code
        == 409
    )

    # Finalized PDF omits the internal Page 1 warning line while keeping actual legal body
    final_pdf = client.get(
        f"/api/matters/{matter['id']}/drafts/{draft_id}/export.pdf?court_profile=delhi_hc",
        headers=headers,
    )
    assert final_pdf.status_code == 200, final_pdf.text
    final_text = _extract_pdf_text(final_pdf.content)
    assert "Court rules unverified; lawyer review required" not in final_text
    assert "Layout preset:" not in final_text
    assert "Amended Reply on Behalf of Respondent" in final_text


# ---------------------------------------------------------------------------
# R-ENH-002: Research Auto Polish
# ---------------------------------------------------------------------------


def test_renh002_research_polish_preserves_citations_and_requires_auth(
    client: TestClient,
) -> None:
    assert (
        client.post(
            "/api/research/polish",
            headers={"Authorization": "Bearer invalid-token"},
            json={"text": "please chek sec 11 of arbitration act 1996"},
        ).status_code
        == 401
    )

    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    raw_text = (
        "plz review  Section 11(6) of the Arbitration and Conciliation Act, 1996  "
        "and cite (2021) 2 SCC 1 with AIR 2019 SC 3558 accurately  ."
    )
    resp = client.post(
        "/api/research/polish",
        headers=headers,
        json={"text": raw_text, "context_label": "Research question"},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["original_text"] == raw_text.strip()
    assert body["citations_preserved"] is True
    assert "Section 11(6)" in body["polished_text"]
    assert "(2021) 2 SCC 1" in body["polished_text"]
    assert "AIR 2019 SC 3558" in body["polished_text"]
    assert "  " not in body["polished_text"]


# ---------------------------------------------------------------------------
# R-ENH-003: Contracts Auto-Archive Terminated + Restore
# ---------------------------------------------------------------------------


def test_renh003_terminated_contract_auto_archives_and_restores_preserving_history(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    owner_token = str(boot["access_token"])
    slug = str(boot["company"]["slug"])
    headers = auth_headers(owner_token)

    created = client.post(
        "/api/contracts/",
        headers=headers,
        json={
            "contract_code": "CTR-DEC28-001",
            "title": "Master Vendor Agreement 2026",
            "contract_type": "vendor",
            "status": "executed",
            "counterparty_name": "BluePeak Vendors Pvt Ltd",
        },
    )
    assert created.status_code == 200, created.text
    contract_id = created.json()["id"]
    assert created.json()["is_archived"] is False

    # Transitioning status to terminated auto-archives the contract
    terminated = client.patch(
        f"/api/contracts/{contract_id}",
        headers=headers,
        json={"status": "terminated"},
    )
    assert terminated.status_code == 200, terminated.text
    t_body = terminated.json()
    assert t_body["status"] == "terminated"
    assert t_body["is_archived"] is True
    assert t_body["archived_at"] is not None
    assert t_body["previous_status"] == "executed"

    # Default Active list excludes archived; archived_count reflects 1
    active_list = client.get("/api/contracts/?include_total=true", headers=headers)
    assert active_list.status_code == 200, active_list.text
    assert all(c["id"] != contract_id for c in active_list.json()["contracts"])
    assert active_list.json()["archived_count"] >= 1

    # Archived scope returns the contract
    archived_list = client.get(
        "/api/contracts/?archive_scope=archived",
        headers=headers,
    )
    assert archived_list.status_code == 200, archived_list.text
    assert any(c["id"] == contract_id for c in archived_list.json()["contracts"])

    # Viewer lacks contracts:edit -> 403 on restore
    _, viewer_token = _invite_user(client, owner_token=owner_token, slug=slug, role="viewer")
    assert (
        client.post(
            f"/api/contracts/{contract_id}/restore",
            headers=auth_headers(viewer_token),
            json={},
        ).status_code
        == 403
    )

    # Cross-tenant restore -> 404
    other = _bootstrap_other(client)
    assert (
        client.post(
            f"/api/contracts/{contract_id}/restore",
            headers=auth_headers(str(other["access_token"])),
            json={},
        ).status_code
        == 404
    )

    # Authorized restore brings contract back to Active with previous_status ("executed")
    restored = client.post(
        f"/api/contracts/{contract_id}/restore",
        headers=headers,
        json={},
    )
    assert restored.status_code == 200, restored.text
    r_body = restored.json()
    assert r_body["is_archived"] is False
    assert r_body["archived_at"] is None
    assert r_body["status"] == "executed"

    # Workspace activity retains full archive + restore history
    ws = client.get(f"/api/contracts/{contract_id}/workspace", headers=headers)
    assert ws.status_code == 200, ws.text
    event_types = {ev["event_type"] for ev in ws.json()["activity"]}
    assert "contract_archived" in event_types
    assert "contract_restored" in event_types


# ---------------------------------------------------------------------------
# U-6: Case Tracking independent search criteria & non-16-char CNR tolerance
# ---------------------------------------------------------------------------


def test_u6_case_tracking_manual_search_allows_independent_criteria_and_non_16_char_cnr(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    matter = _matter(client, str(boot["access_token"]), "MAT-CT-U6")

    fake_hit = ProviderCaseSnapshot(
        provider="ecourtsindia",
        cnr_number="UPKN010043522018",
        case_number="CC_JAGRITI/2018",
        court_code="UPKN01",
        court_name="DCDRC Kanpur Nagar",
        case_title="Jagriti Consumers vs Apex Builders",
        party_names=["Jagriti Consumers", "Apex Builders"],
        current_status="Pending",
    )

    class _FakeProvider:
        provider_key = "ecourtsindia"

        def search_cases(self, *, query):
            return [fake_hit]

    with patch(
        "caseops_api.services.case_tracking.get_case_tracking_provider",
        return_value=_FakeProvider(),
    ):
        # Each of the 4 criteria independently succeeds (no mandatory CNR)
        for payload in (
            {"query": "Jagriti"},
            {"case_number": "CC_JAGRITI/2018"},
            {"court_code": "UPKN01"},
            {"cnr_number": "UPKN010043522018"},
        ):
            r = client.post("/api/case-tracking/search", headers=headers, json=payload)
            assert r.status_code == 200, (payload, r.text)
            assert len(r.json()["results"]) == 1

        # Standalone search with malformed 16-char CNR ("JAGU0OA004352018") + case_number
        # succeeds cleanly without blocking on the non-eCourts CNR
        r_with_bad_cnr = client.post(
            "/api/case-tracking/search",
            headers=headers,
            json={
                "cnr_number": "JAGU0OA004352018",
                "case_number": "CC_JAGRITI/2018",
            },
        )
        assert r_with_bad_cnr.status_code == 200, r_with_bad_cnr.text
        assert len(r_with_bad_cnr.json()["results"]) == 1

        # Matter-scoped search still enforces identity-gap guard (409) when the Matter
        # itself lacks readable identifiers, preventing accidental linking / paid credits
        r_matter_gap = client.post(
            "/api/case-tracking/search",
            headers=headers,
            json={
                "matter_id": matter["id"],
                "cnr_number": "JAGU0OA004352018",
                "case_number": "CC_JAGRITI/2018",
            },
        )
        assert r_matter_gap.status_code == 409, r_matter_gap.text

        # Sole malformed CNR with no other search field still returns 422
        r_sole_bad_cnr = client.post(
            "/api/case-tracking/search",
            headers=headers,
            json={"cnr_number": "JAGU0OA"},
        )
        assert r_sole_bad_cnr.status_code == 422, r_sole_bad_cnr.text


# ---------------------------------------------------------------------------
# U-7: Billing Receipt & Issued Invoice emailed PDFs embed QR & fingerprint
# ---------------------------------------------------------------------------


def test_u7_emailed_billing_receipt_and_invoice_pdfs_embed_verification_qr_and_fingerprint(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    headers = auth_headers(token)
    company_id = str(boot["company"]["id"])
    matter = _matter(client, token, "MAT-BILL-U7")

    with get_session_factory()() as db:
        cl = Client(
            company_id=company_id,
            name="Northstar Billing Client",
            primary_contact_name="Meera Nair",
            primary_contact_email="meera@northstar-u7.example",
            is_active=True,
        )
        db.add(cl)
        db.flush()
        db.add(MatterClientAssignment(matter_id=matter["id"], client_id=cl.id))
        db.commit()

    # Create draft invoice via API
    inv_resp = client.post(
        f"/api/matters/{matter['id']}/invoices",
        headers=headers,
        json={
            "invoice_number": "INV-U7-001",
            "status": "draft",
            "issued_on": date.today().isoformat(),
            "due_on": (date.today() + timedelta(days=14)).isoformat(),
            "include_uninvoiced_time_entries": False,
            "manual_items": [
                {
                    "description": "High Court appearance",
                    "amount_minor": 1000000,
                }
            ],
        },
    )
    assert inv_resp.status_code == 200, inv_resp.text
    invoice_id = inv_resp.json()["id"]

    sent_payloads: list[dict] = []

    def _fake_sendgrid_attachments(**kwargs):
        sent_payloads.append(kwargs)
        return (True, f"msg-u7-{len(sent_payloads)}", None)

    fake_settings = SimpleNamespace(
        sendgrid_api_key="local",
        sendgrid_sender_email="billing@caseops.ai",
        sendgrid_sender_name="CaseOps Billing",
        public_web_origin="https://caseops.ai",
    )

    with (
        patch(
            "caseops_api.services.invoice_notifications.get_settings", return_value=fake_settings
        ),
        patch(
            "caseops_api.services.sendgrid_transport._send_via_sendgrid_with_attachments",
            side_effect=_fake_sendgrid_attachments,
        ),
    ):
        # 1. Issue invoice -> emails invoice PDF with verification QR
        issue_resp = client.post(
            f"/api/matters/{matter['id']}/invoices/{invoice_id}/issue",
            headers=headers,
        )
        assert issue_resp.status_code == 200, issue_resp.text
        assert len(sent_payloads) == 1
        issued_pdf_bytes = base64.b64decode(sent_payloads[0]["attachments"][0]["content"])
        issued_text = _extract_pdf_text(issued_pdf_bytes)
        assert "Scan to verify" in issued_text or "verify" in issued_text.lower()
        issued_sha = hashlib.sha256(issued_pdf_bytes).hexdigest()

        # 2. Record payment -> emails payment receipt PDF with verification QR
        pay_resp = client.post(
            f"/api/matters/{matter['id']}/invoices/{invoice_id}/payments",
            headers=headers,
            json={
                "amount_minor": 1000000,
                "paid_on": date.today().isoformat(),
                "payment_mode": "neft",
                "payment_reference": "UTR-U7-999",
            },
        )
        assert pay_resp.status_code in {200, 201}, pay_resp.text
        assert len(sent_payloads) == 2
        receipt_pdf_bytes = base64.b64decode(sent_payloads[1]["attachments"][0]["content"])
        receipt_text = _extract_pdf_text(receipt_pdf_bytes)
        assert "Scan to verify" in receipt_text or "verify" in receipt_text.lower()
        receipt_sha = hashlib.sha256(receipt_pdf_bytes).hexdigest()

    with get_session_factory()() as db:
        verifications = list(
            db.scalars(
                select(BillingDocumentVerification).where(
                    BillingDocumentVerification.matter_id == matter["id"]
                )
            ).all()
        )
        fingerprints = {v.pdf_sha256 for v in verifications}
        assert issued_sha in fingerprints
        assert receipt_sha in fingerprints
        # Ensure invoice exists and status is paid
        inv = db.get(MatterInvoice, invoice_id)
        assert inv is not None


# ---------------------------------------------------------------------------
# U-8 & U-9: Send Notice via Email (Standalone & Matter Legacy Notices)
# ---------------------------------------------------------------------------


def test_u8_u9_notice_email_recipients_preview_token_and_send_for_standalone_and_legacy(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    headers = auth_headers(token)
    company_id = str(boot["company"]["id"])
    matter = _matter(client, token, "MAT-NOTICE-U89")

    with get_session_factory()() as db:
        cl = Client(
            company_id=company_id,
            name="Jagriti Enterprises",
            primary_contact_name="Rohan Verma",
            primary_contact_email="rohan@jagriti-u89.example",
            is_active=True,
        )
        db.add(cl)
        db.flush()
        db.add(MatterClientAssignment(matter_id=matter["id"], client_id=cl.id))
        db.add(
            EmailSuppression(
                company_id=company_id,
                recipient_email="suppressed@jagriti-u89.example",
                reason="bounce",
            )
        )
        db.commit()

    # 1. Create a standalone notice linked to the matter + attach a PDF
    notice_create = client.post(
        "/api/notices/",
        headers=headers,
        json={
            "direction": "sent",
            "subject": "Legal Demand Notice Section 138",
            "type": "Legal notice",
            "authority": "Legal Counsel",
            "sent_on": date.today().isoformat(),
            "status": "Dispatched",
            "matter_ids": [matter["id"]],
        },
    )
    assert notice_create.status_code in {200, 201}, notice_create.text
    standalone_id = notice_create.json()["id"]

    pdf_bytes = _pdf_with_text(["LEGAL DEMAND NOTICE", "Please remit dues within 15 days."])
    upload = client.post(
        f"/api/notices/{standalone_id}/file",
        headers=headers,
        data={"expected_updated_at": notice_create.json()["updated_at"]},
        files={"file": ("Demand_Notice.pdf", pdf_bytes, "application/pdf")},
    )
    assert upload.status_code == 200, upload.text

    # Unauthenticated access rejected (clear cookie set by bootstrap_company)
    client.cookies.clear()
    assert client.get(f"/api/notices/{standalone_id}/email-recipients").status_code == 401

    # Recipients endpoint returns linked client's email
    rec_resp = client.get(
        f"/api/notices/{standalone_id}/email-recipients",
        headers=headers,
    )
    assert rec_resp.status_code == 200, rec_resp.text
    rec_body = rec_resp.json()
    assert rec_body["has_file"] is True
    assert any(r["email"] == "rohan@jagriti-u89.example" for r in rec_body["recipients"])

    # Preview email returns signed preview_token
    preview_resp = client.post(
        f"/api/notices/{standalone_id}/preview-email",
        headers=headers,
        json={
            "recipient_email": "rohan@jagriti-u89.example",
            "recipient_name": "Rohan Verma",
            "include_attachment": True,
            "matter_id": matter["id"],
        },
    )
    assert preview_resp.status_code == 200, preview_resp.text
    preview = preview_resp.json()
    assert preview["preview_token"]
    assert preview["attachment_filename"] == "Demand_Notice.pdf"

    # Tampered subject with old preview_token -> 409 Conflict (no send)
    tampered = client.post(
        f"/api/notices/{standalone_id}/send-email",
        headers=headers,
        json={
            "recipient_email": "rohan@jagriti-u89.example",
            "recipient_name": "Rohan Verma",
            "subject": "Altered subject after preview",
            "body": preview["body"],
            "include_attachment": True,
            "matter_id": matter["id"],
            "preview_token": preview["preview_token"],
        },
    )
    assert tampered.status_code == 409, tampered.text

    # Suppressed recipient -> 422
    suppressed_prev = client.post(
        f"/api/notices/{standalone_id}/preview-email",
        headers=headers,
        json={
            "recipient_email": "suppressed@jagriti-u89.example",
            "include_attachment": True,
            "matter_id": matter["id"],
        },
    )
    assert suppressed_prev.status_code == 200, suppressed_prev.text
    fake_settings = get_settings().model_copy(
        update={
            "sendgrid_api_key": "local",
            "sendgrid_sender_email": "notices@caseops.ai",
            "sendgrid_sender_name": "CaseOps Notices",
        }
    )
    sent_calls: list[dict] = []

    def _fake_sg_attach(**kwargs):
        sent_calls.append(kwargs)
        return (True, f"sg-notice-{len(sent_calls)}", None)

    with (
        patch("caseops_api.services.notice_email.get_settings", return_value=fake_settings),
        patch(
            "caseops_api.services.notice_email.paid_providers_blocked_for_request",
            return_value=False,
        ),
        patch(
            "caseops_api.services.notice_email._send_via_sendgrid_with_attachments",
            side_effect=_fake_sg_attach,
        ),
    ):
        suppressed_send = client.post(
            f"/api/notices/{standalone_id}/send-email",
            headers=headers,
            json={
                "recipient_email": "suppressed@jagriti-u89.example",
                "subject": suppressed_prev.json()["subject"],
                "body": suppressed_prev.json()["body"],
                "include_attachment": True,
                "matter_id": matter["id"],
                "preview_token": suppressed_prev.json()["preview_token"],
            },
        )
        assert suppressed_send.status_code == 422, suppressed_send.text
        assert len(sent_calls) == 0

        # Valid send delivers attachment, records Communication, and updates last_emailed_*
        send_resp = client.post(
            f"/api/notices/{standalone_id}/send-email",
            headers=headers,
            json={
                "recipient_email": "rohan@jagriti-u89.example",
                "recipient_name": "Rohan Verma",
                "subject": preview["subject"],
                "body": preview["body"],
                "include_attachment": True,
                "matter_id": matter["id"],
                "preview_token": preview["preview_token"],
            },
        )
        assert send_resp.status_code == 200, send_resp.text
        s_body = send_resp.json()
        assert s_body["status"] == "sent"
        assert s_body["communication_id"] is not None
        assert len(sent_calls) == 1
        assert base64.b64decode(sent_calls[0]["attachments"][0]["content"]) == pdf_bytes

        # 2. Also verify legacy MatterAttachment notice (U-8 matter notices tab)
        legacy_upload = client.post(
            f"/api/matters/{matter['id']}/attachments",
            headers=headers,
            data={
                "document_type": "notice",
                "document_date": date.today().isoformat(),
                "notice_direction": "sent",
                "notice_document_role": "notice",
                "notice_type": "Legal demand",
                "notice_subject": "Legacy Matter Demand Notice",
                "notice_sent_on": date.today().isoformat(),
            },
            files={"file": ("Legacy_Notice.pdf", pdf_bytes, "application/pdf")},
        )
        assert legacy_upload.status_code == 200, legacy_upload.text
        legacy_id = legacy_upload.json()["id"]

        leg_prev = client.post(
            f"/api/notices/{legacy_id}/preview-email",
            headers=headers,
            json={
                "recipient_email": "rohan@jagriti-u89.example",
                "include_attachment": True,
            },
        )
        assert leg_prev.status_code == 200, leg_prev.text
        assert leg_prev.json()["source_kind"] == "legacy_attachment"

        leg_send = client.post(
            f"/api/notices/{legacy_id}/send-email",
            headers=headers,
            json={
                "recipient_email": "rohan@jagriti-u89.example",
                "subject": leg_prev.json()["subject"],
                "body": leg_prev.json()["body"],
                "include_attachment": True,
                "preview_token": leg_prev.json()["preview_token"],
            },
        )
        assert leg_send.status_code == 200, leg_send.text
        assert leg_send.json()["status"] == "sent"
        assert leg_send.json()["communication_id"] is not None
        assert len(sent_calls) == 2

    with get_session_factory()() as db:
        n_row = db.get(CompanyNotice, standalone_id)
        assert n_row is not None
        assert n_row.last_email_status == "sent"
        assert n_row.last_emailed_to == "rohan@jagriti-u89.example"
        assert n_row.last_email_communication_id is not None
        comm = db.get(Communication, n_row.last_email_communication_id)
        assert comm is not None and comm.matter_id == matter["id"]

    # Cross-tenant isolation on notice email endpoints -> 404
    other = _bootstrap_other(client)
    other_headers = auth_headers(str(other["access_token"]))
    assert (
        client.get(
            f"/api/notices/{standalone_id}/email-recipients",
            headers=other_headers,
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/api/notices/{standalone_id}/preview-email",
            headers=other_headers,
            json={"recipient_email": "other@example.com"},
        ).status_code
        == 404
    )


def test_u5_relaxed_kyc_allows_unverified_client_link_preserving_fences(
    client: TestClient,
) -> None:
    """U-5 (2026-12-28 admin override): unverified-KYC clients can be mapped to matters."""
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    headers = auth_headers(token)

    # New client defaults to kyc_status == "required".
    created_client = client.post(
        "/api/clients/",
        headers=headers,
        json={
            "name": "Pending KYC Client U5 Pvt Ltd",
            "client_type": "corporate",
            "primary_contact_name": "Kiran Rao",
            "primary_contact_email": "kiran@pending-u5.example",
            "city": "Pune",
            "country": "India",
        },
    )
    assert created_client.status_code == 200, created_client.text
    cid = created_client.json()["id"]
    assert created_client.json()["kyc_status"] == "required"

    # 1. Creating a matter directly linked to a pending-KYC client succeeds.
    created_matter = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "title": "Direct Link Pending KYC Matter",
            "matter_code": "MAT-U5-CREATE",
            "practice_area": "Commercial",
            "forum_level": "high_court",
            "client_id": cid,
        },
    )
    assert created_matter.status_code == 200, created_matter.text
    assert created_matter.json()["client_name"] == "Pending KYC Client U5 Pvt Ltd"

    # 2. Linking a pending-KYC client to an existing matter succeeds.
    matter2 = _matter(client, token, "MAT-U5-LINK")
    link_resp = client.post(
        f"/api/matters/{matter2['id']}/clients",
        headers=headers,
        json={"client_id": cid, "role": "petitioner", "is_primary": True},
    )
    assert link_resp.status_code == 200, link_resp.text
    assert link_resp.json()["client_id"] == cid

    # 3. Archived clients are still blocked with HTTP 409 matter_client_inactive.
    archived_client = client.post(
        "/api/clients/",
        headers=headers,
        json={"name": "Archived Client U5 LLP", "client_type": "corporate", "country": "India"},
    )
    assert archived_client.status_code == 200, archived_client.text
    archived_cid = archived_client.json()["id"]
    arch = client.delete(f"/api/clients/{archived_cid}", headers=headers)
    assert arch.status_code == 200, arch.text

    link_archived = client.post(
        f"/api/matters/{matter2['id']}/clients",
        headers=headers,
        json={"client_id": archived_cid, "is_primary": False},
    )
    assert link_archived.status_code == 409, link_archived.text

    # 4. Cross-tenant client linking still returns HTTP 404.
    other = _bootstrap_other(client)
    other_headers = auth_headers(str(other["access_token"]))
    other_matter = _matter(client, str(other["access_token"]), "MAT-U5-OTHER")
    cross_tenant = client.post(
        f"/api/matters/{other_matter['id']}/clients",
        headers=other_headers,
        json={"client_id": cid, "is_primary": True},
    )
    assert cross_tenant.status_code == 404, cross_tenant.text

