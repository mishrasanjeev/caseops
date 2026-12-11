"""BUGS-6 regressions for Documents, File Q&A, OCR Review, Recommendations,
Strategy Plan, Communications, Compose & Send Attachments, and DD-MM-YYYY Exports."""

from __future__ import annotations

import base64
import hashlib
import json
from datetime import UTC, date, datetime, timedelta
from io import BytesIO
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, select

from caseops_api.core.settings import get_settings
from caseops_api.db.document_rendition_models import (
    MatterAttachmentRendition,
    RenditionKind,
    RenditionReviewStatus,
    RenditionStatus,
)
from caseops_api.db.models import (
    AuditEvent,
    Communication,
    CommunicationChannel,
    CommunicationDirection,
    CommunicationStatus,
    Matter,
    MatterAttachment,
    MatterAttachmentChunk,
    MatterStrategyEntry,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services import activity_reports, communications, matter_file_qa
from caseops_api.services.document_renditions import review_rendition
from caseops_api.services.hearing_packs import _build_messages as build_hearing_pack_messages
from caseops_api.services.matter_summary import (
    MatterExecutiveSummary,
    MatterSummaryTimelineEvent,
)
from caseops_api.services.matter_summary_export import (
    render_summary_docx,
    render_summary_pdf,
)
from caseops_api.services.matter_timeline import MatterTimeline, TimelineEvent
from caseops_api.services.recommendations import _build_matter_intelligence_context
from tests.test_auth_company import auth_headers, bootstrap_company


def _bootstrap_with_matter(client: TestClient, code: str) -> tuple[dict, dict[str, str], str]:
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    resp = client.post(
        "/api/matters",
        headers=headers,
        json={
            "matter_code": code,
            "title": f"Matter {code}",
            "practice_area": "Commercial",
            "forum_level": "high_court",
            "court_name": "Delhi High Court",
            "client_name": "Rahul Sharma",
            "next_hearing_on": "2026-12-15",
        },
    )
    assert resp.status_code == 200, resp.text
    return boot, headers, str(resp.json()["id"])


# ---------------------------------------------------------------------------
# BUG-044: DD-MM-YYYY Date Standardization in Exports & Reports
# ---------------------------------------------------------------------------


def test_bug044_matter_summary_docx_and_pdf_use_dd_mm_yyyy_dates() -> None:
    summary = MatterExecutiveSummary(
        overview="Summary overview text.",
        key_facts=["Fact 1"],
        timeline=[MatterSummaryTimelineEvent(date="2026-03-05", label="FIR filed")],
        legal_issues=["Maintainability"],
        sections_cited=["BNSS s.483"],
        generated_at=datetime(2026, 4, 20, 19, 5, tzinfo=UTC),
    )
    timeline = MatterTimeline(
        matter_id="m-1",
        generated_at=datetime(2026, 4, 20, 19, 5, tzinfo=UTC),
        events=[
            TimelineEvent(
                event_date=date(2026, 3, 5),
                kind="court_order",
                title="Interim order",
                summary="Status quo granted.",
            ),
            TimelineEvent(
                event_date=date(2026, 4, 10),
                kind="hearing",
                title="Arguments",
                summary="Listed for final arguments.",
            ),
        ],
    )
    docx_bytes, _ = render_summary_docx(
        matter_title="Acme v Beta",
        matter_code="COM-44",
        summary=summary,
        timeline=timeline,
    )
    from docx import Document  # type: ignore[import-not-found]

    doc = Document(BytesIO(docx_bytes))
    text = "\n".join(p.text for p in doc.paragraphs)
    assert "20-04-2026 19:05" in text
    assert "05-03-2026" in text
    assert "10-04-2026" in text
    assert "2026-03-05" not in text
    assert "20 Apr 2026" not in text

    # Fallback AI timeline also normalizes ISO dates to DD-MM-YYYY.
    empty_timeline = MatterTimeline(
        matter_id="m-1",
        generated_at=datetime(2026, 4, 20, 19, 5, tzinfo=UTC),
        events=[],
    )
    docx_fallback, _ = render_summary_docx(
        matter_title="Acme v Beta",
        matter_code="COM-44",
        summary=summary,
        timeline=empty_timeline,
    )
    fallback_text = "\n".join(p.text for p in Document(BytesIO(docx_fallback)).paragraphs)
    assert "05-03-2026" in fallback_text
    assert "2026-03-05" not in fallback_text

    # PDF renders valid bytes and contains DD-MM-YYYY text.
    pdf_bytes, pdf_name = render_summary_pdf(
        matter_title="Acme v Beta",
        matter_code="COM-44",
        summary=summary,
        timeline=timeline,
    )
    assert pdf_bytes.startswith(b"%PDF-")
    assert pdf_name.endswith(".pdf")
    import pypdfium2 as pdfium

    pdf_doc = pdfium.PdfDocument(pdf_bytes)
    pdf_text = "\n".join(pdf_doc[i].get_textpage().get_text_range() for i in range(len(pdf_doc)))
    assert "20-04-2026 19:05" in pdf_text
    assert "05-03-2026" in pdf_text
    assert "10-04-2026" in pdf_text
    assert "2026-03-05" not in pdf_text


def test_bug044_activity_report_and_hearing_pack_use_dd_mm_yyyy_dates() -> None:
    empty_period = {
        key: 0.0 if kind == "hours" else 0
        for key, _, kind in activity_reports.ACTIVITY_METRICS
    }
    empty_snap = {key: 0 for key, _, _ in activity_reports.SNAPSHOT_METRICS}
    report = {
        "generated_at": "2026-07-10T08:00:00+05:30",
        "reporting_periods": {
            "day": {"start_date": "2026-07-09", "end_date": "2026-07-09"},
            "week": {"start_date": "2026-06-29", "end_date": "2026-07-05"},
            "month": {"start_date": "2026-06-01", "end_date": "2026-06-30"},
            "till_date": {"start_date": None, "end_date": "2026-07-10"},
        },
        "segments": {
            "law_firms": {
                "company_count": 1,
                "company_names": ["Alpha Legal"],
                "periods": {p: dict(empty_period) for p in activity_reports.PERIODS},
                "accounts": [
                    {
                        "company_id": "law-1",
                        "name": "Alpha Legal",
                        "company_type": "law_firm",
                        "is_active": True,
                        "usage_status": "recent",
                        "last_meaningful_activity_at": "2026-07-08T14:30:00+05:30",
                        "current": dict(empty_snap),
                        "periods": {p: dict(empty_period) for p in activity_reports.PERIODS},
                    }
                ],
            }
        },
    }
    text, html = activity_reports.render_report(report)
    assert "09-07-2026" in html
    assert "29-06-2026 - 05-07-2026" in html
    assert "Through 10-07-2026" in html
    assert "10-07-2026 08:00 IST" in html
    assert "08-07-2026 14:30" in text
    assert "09 Jul 2026" not in html

    matter = SimpleNamespace(
        title="State v Accused",
        matter_code="HP-1",
        practice_area="Criminal",
        forum_level="high_court",
        court_name="Delhi High Court",
        judge_name=None,
        client_name="Client A",
        opposing_party="State",
        description="Bail hearing.",
    )
    hearing = SimpleNamespace(
        hearing_on=date(2026, 8, 14),
        forum_name="Delhi High Court",
        purpose="Arguments",
    )
    order = SimpleNamespace(
        order_date=date(2026, 7, 2),
        title="Notice issued",
        summary="Reply sought.",
    )
    cause = SimpleNamespace(
        listing_date=date(2026, 8, 14),
        forum_name="Court 4",
        stage="Admission",
    )
    task = SimpleNamespace(title="File rejoinder", due_on=date(2026, 8, 10))
    messages = build_hearing_pack_messages(
        matter=matter,
        hearing=hearing,
        recent_orders=[order],
        recent_cause_list=[cause],
        open_tasks=[task],
        recent_activity=[],
    )
    joined = "\n".join(m.content for m in messages)
    assert "DD-MM-YYYY" in joined
    assert "14-08-2026" in joined
    assert "02-07-2026" in joined
    assert "10-08-2026" in joined
    assert "2026-08-14" not in joined


# ---------------------------------------------------------------------------
# BUG-022 & BUG-023: Matter File Q&A Hybrid Retrieval + Prompts + Indic Unicode
# ---------------------------------------------------------------------------


def test_bug022_023_file_qa_hybrid_vector_indic_and_prompt_rules(monkeypatch) -> None:
    att = SimpleNamespace(
        id="att-1",
        original_filename="agreement.pdf",
        document_type="agreement",
    )
    chunk_en = SimpleNamespace(
        id="chk-1",
        chunk_index=0,
        content="The supplier defaulted on INR 5,00,000 payment under Invoice INV-99.",
        embedding_json=json.dumps([1.0, 0.0, 0.0]),
    )
    chunk_hi = SimpleNamespace(
        id="chk-2",
        chunk_index=1,
        content="याचिकाकर्ता को भुगतान दिनांक 12-03-2026 तक करना था। अन्य कोई राशि शेष नहीं है।",
        embedding_json=None,
    )
    cands = [
        matter_file_qa._SourceCandidate("src_1", att, chunk_en, chunk_en.content),
        matter_file_qa._SourceCandidate("src_2", att, chunk_hi, chunk_hi.content),
    ]

    # 1. Cross-language semantic vector match works with a real embedding provider.
    class _FakeSemanticProvider:
        name = "voyage"

        def embed(self, texts: list[str], *, input_type: str = "query"):
            _ = texts, input_type
            return SimpleNamespace(vectors=[[0.98, 0.02, 0.0]])

    monkeypatch.setattr(
        "caseops_api.services.embeddings.build_provider",
        lambda: _FakeSemanticProvider(),
    )
    hits = matter_file_qa._rank_sources(
        question="भुगतान चूक का विवरण क्या है?",
        candidates=[cands[0]],
        limit=3,
    )
    assert len(hits) == 1
    assert hits[0].chunk_id == "chk-1"

    # 2. Indic Unicode query matches Hindi document even without embeddings.
    hi_hits = matter_file_qa._rank_sources(
        question="याचिकाकर्ता के भुगतान की तिथि क्या है?",
        candidates=[cands[1]],
        limit=3,
    )
    assert len(hi_hits) == 1
    assert hi_hits[0].chunk_id == "chk-2"

    # 3. Dedicated instructions exist for every answer mode and every analysis language.
    for mode in ("direct", "summary", "sections", "allegations", "evidence", "chronology", "gaps"):
        msgs = matter_file_qa._build_messages(
            question="Explain key items",
            answer_mode=mode,
            analysis_language="ta",
            retrieved=hits,
        )
        assert f"ANSWER_MODE: {mode}" in msgs[1].content
        assert "MODE_INSTRUCTIONS:" in msgs[1].content
        assert "Tamil (Tamil script)" in msgs[1].content


# ---------------------------------------------------------------------------
# BUG-027: OCR & Translation Review Status Consistency
# ---------------------------------------------------------------------------


def test_bug027_review_rendition_promotes_review_required_to_completed(client: TestClient) -> None:
    boot, headers, matter_id = _bootstrap_with_matter(client, "BUG027-REV")
    with get_session_factory()() as session:
        att = MatterAttachment(
            id=str(uuid4()),
            matter_id=matter_id,
            uploaded_by_membership_id=boot["membership"]["id"],
            original_filename="order.pdf",
            storage_key=f"test/bug027/{uuid4().hex}.pdf",
            content_type="application/pdf",
            size_bytes=128,
            sha256_hex="b" * 64,
        )
        session.add(att)
        session.flush()
        ocr_parent = MatterAttachmentRendition(
            company_id=boot["company"]["id"],
            matter_id=matter_id,
            attachment_id=att.id,
            source_sha256="b" * 64,
            kind=RenditionKind.OCR,
            version=1,
            status=RenditionStatus.OCR_COMPLETED,
            review_status=RenditionReviewStatus.UNREVIEWED,
            source_language="hi",
            target_language=None,
            page_count=1,
            pages_ok=1,
            pages_review=0,
            pages_failed=0,
            requested_by_membership_id=boot["membership"]["id"],
        )
        session.add(ocr_parent)
        session.flush()
        rendition = MatterAttachmentRendition(
            company_id=boot["company"]["id"],
            matter_id=matter_id,
            attachment_id=att.id,
            source_rendition_id=ocr_parent.id,
            source_sha256="b" * 64,
            kind=RenditionKind.TRANSLATION,
            version=1,
            status=RenditionStatus.REVIEW_REQUIRED,
            review_status=RenditionReviewStatus.UNREVIEWED,
            source_language="hi",
            target_language="en",
            page_count=1,
            pages_ok=0,
            pages_review=1,
            pages_failed=0,
            requested_by_membership_id=boot["membership"]["id"],
        )
        session.add(rendition)
        session.commit()
        att_id, rend_id = att.id, rendition.id

    reviewed = client.post(
        f"/api/matters/{matter_id}/attachments/{att_id}/renditions/{rend_id}/review",
        headers=headers,
        json={"review_status": "reviewed", "note": "Verified against signed order."},
    )
    assert reviewed.status_code == 200, reviewed.text
    body = reviewed.json()
    assert body["review_status"] == "reviewed"
    assert body["status"] == "translation_completed"

    # Marking needs_correction transitions status back to review_required.
    flagged = client.post(
        f"/api/matters/{matter_id}/attachments/{att_id}/renditions/{rend_id}/review",
        headers=headers,
        json={"review_status": "needs_correction"},
    )
    assert flagged.status_code == 200, flagged.text
    assert flagged.json()["review_status"] == "needs_correction"
    assert flagged.json()["status"] == "review_required"
    assert callable(review_rendition)


# ---------------------------------------------------------------------------
# BUG-038: Batched chunk retrieval in recommendation matter context
# ---------------------------------------------------------------------------


def test_bug038_matter_intelligence_context_batches_chunk_queries(client: TestClient) -> None:
    boot, _headers, matter_id = _bootstrap_with_matter(client, "BUG038-CTX")
    with get_session_factory()() as session:
        for i in range(4):
            att = MatterAttachment(
                id=str(uuid4()),
                matter_id=matter_id,
                uploaded_by_membership_id=boot["membership"]["id"],
                original_filename=f"doc-{i}.pdf",
                storage_key=f"test/bug038/{uuid4().hex}.pdf",
                content_type="application/pdf",
                size_bytes=128,
                sha256_hex=f"{i}" * 64,
                extracted_text=None,
            )
            session.add(att)
            session.flush()
            session.add(
                MatterAttachmentChunk(
                    attachment_id=att.id,
                    chunk_index=0,
                    content=f"Chunk text for document {i}.",
                    token_count=5,
                )
            )
        session.commit()
        matter = session.get(Matter, matter_id)
        assert matter is not None
        chunk_queries: list[str] = []

        def observe(_conn, _cursor, statement, _params, _ctx, _many):
            if "matter_attachment_chunks" in statement.lower():
                chunk_queries.append(statement)

        engine = session.get_bind()
        event.listen(engine, "before_cursor_execute", observe)
        try:
            ctx_text = _build_matter_intelligence_context(session, matter=matter)
        finally:
            event.remove(engine, "before_cursor_execute", observe)

    assert len(chunk_queries) == 1
    assert "Chunk text for document 0." in ctx_text
    assert "Chunk text for document 3." in ctx_text


# ---------------------------------------------------------------------------
# BUG-041: Strategy Plan Title Validation (Create & Edit)
# ---------------------------------------------------------------------------


def test_bug041_strategy_title_validation_create_and_edit_rejects_invalid(
    client: TestClient,
) -> None:
    bad_titles = [
        "Short",
        "Plan 12",
        "1234567890",
        "@#$%^&*()",
        "Legal@Plan#2026",
        "   12345678   ",
    ]
    _boot, headers, matter_id = _bootstrap_with_matter(client, f"BUG041-{uuid4().hex[:4]}")
    for bad_title in bad_titles:
        create_bad = client.post(
            f"/api/matters/{matter_id}/strategy-entries",
            headers=headers,
            json={"title": bad_title, "body": "Valid body content for strategy."},
        )
        assert create_bad.status_code == 422, (bad_title, create_bad.text)

    # Create a valid entry with hyphens and dots.
    create_ok = client.post(
        f"/api/matters/{matter_id}/strategy-entries",
        headers=headers,
        json={"title": "Legal-Plan.2026", "body": "Initial counsel strategy plan."},
    )
    assert create_ok.status_code == 200, create_ok.text
    entry_id = create_ok.json()["id"]

    # Every invalid edit must fail with 422 and never overwrite the saved title.
    for bad_title in bad_titles:
        edit_bad = client.patch(
            f"/api/matters/{matter_id}/strategy-entries/{entry_id}",
            headers=headers,
            json={"title": bad_title},
        )
        assert edit_bad.status_code == 422, (bad_title, edit_bad.text)

    with get_session_factory()() as session:
        saved = session.get(MatterStrategyEntry, entry_id)
        assert saved is not None
        assert saved.title == "Legal-Plan.2026"


# ---------------------------------------------------------------------------
# BUG-042: Communications Validation, Descending Order, Edit & Delete
# ---------------------------------------------------------------------------


def test_bug042_communications_validation_descending_order_edit_and_delete(
    client: TestClient,
) -> None:
    boot, headers, matter_id = _bootstrap_with_matter(client, "BUG042-COMMS")

    # Reject numeric-only and symbol-only inputs.
    for bad_payload in (
        {"channel": "phone", "body": "12345678"},
        {"channel": "phone", "body": "@#$%^&*"},
        {"channel": "phone", "body": "Valid update", "recipient_name": "12345678"},
        {"channel": "phone", "body": "Valid update", "recipient_name": "@#$%"},
        {"channel": "phone", "body": "Valid update", "subject": "999999"},
    ):
        resp = client.post(
            f"/api/matters/{matter_id}/communications",
            headers=headers,
            json=bad_payload,
        )
        assert resp.status_code == 422, (bad_payload, resp.text)

    # Create two valid manual communications with distinct timestamps.
    t0 = datetime(2026, 6, 1, 10, 0, tzinfo=UTC)
    first = client.post(
        f"/api/matters/{matter_id}/communications",
        headers=headers,
        json={
            "channel": "phone",
            "direction": "outbound",
            "recipient_name": "Rahul Sharma",
            "subject": "Initial briefing",
            "body": "Discussed reply deadline with client.",
            "occurred_at": t0.isoformat(),
        },
    )
    assert first.status_code == 200, first.text
    second = client.post(
        f"/api/matters/{matter_id}/communications",
        headers=headers,
        json={
            "channel": "meeting",
            "direction": "inbound",
            "recipient_name": "Rahul Sharma",
            "subject": "Follow-up call",
            "body": "Confirmed affidavit signing tomorrow.",
            "occurred_at": (t0 + timedelta(hours=2)).isoformat(),
        },
    )
    assert second.status_code == 200, second.text

    # Timeline must be in descending chronological order (newest first).
    timeline = client.get(
        f"/api/matters/{matter_id}/communications/timeline",
        headers=headers,
    )
    assert timeline.status_code == 200, timeline.text
    items = timeline.json()["items"]
    assert [item["source_id"] for item in items[:2]] == [
        second.json()["id"],
        first.json()["id"],
    ]
    assert items[0]["metadata"]["editable"] is True
    assert items[0]["metadata"]["deletable"] is True

    # Edit manual communication.
    comm_id = second.json()["id"]
    edited = client.patch(
        f"/api/matters/{matter_id}/communications/{comm_id}",
        headers=headers,
        json={
            "subject": "Updated follow-up call",
            "body": "Confirmed affidavit signing and court fee payment.",
        },
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["subject"] == "Updated follow-up call"
    assert edited.json()["body"] == "Confirmed affidavit signing and court fee payment."

    # Invalid edit fails with 422.
    bad_edit = client.patch(
        f"/api/matters/{matter_id}/communications/{comm_id}",
        headers=headers,
        json={"body": "123456"},
    )
    assert bad_edit.status_code == 422

    # Delete manual communication.
    deleted = client.delete(
        f"/api/matters/{matter_id}/communications/{comm_id}",
        headers=headers,
    )
    assert deleted.status_code == 204, deleted.text

    # Verify audit trail recorded update and delete without raw body text.
    with get_session_factory()() as session:
        audits = list(
            session.scalars(
                select(AuditEvent).where(
                    AuditEvent.company_id == boot["company"]["id"],
                    AuditEvent.target_id == comm_id,
                )
            )
        )
        actions = {a.action for a in audits}
        assert {"communication.updated", "communication.deleted"}.issubset(actions)
        for audit in audits:
            assert "affidavit signing" not in (audit.metadata_json or "")

        # Seed a system-sent email delivery receipt; deleting or editing it must 409.
        receipt = Communication(
            company_id=boot["company"]["id"],
            matter_id=matter_id,
            direction=CommunicationDirection.OUTBOUND,
            channel=CommunicationChannel.EMAIL,
            subject="Sent hearing notice",
            body="Hearing is listed tomorrow.",
            recipient_email="client@example.com",
            status=CommunicationStatus.SENT,
            external_message_id="sg-receipt-1",
            occurred_at=datetime.now(UTC),
            metadata_json={"composition_mode": "manual"},
            created_by_membership_id=boot["membership"]["id"],
        )
        session.add(receipt)
        session.commit()
        receipt_id = receipt.id

    patch_tamper = client.patch(
        f"/api/matters/{matter_id}/communications/{receipt_id}",
        headers=headers,
        json={"body": "Attempted tamper"},
    )
    assert patch_tamper.status_code == 409
    delete_tamper = client.delete(
        f"/api/matters/{matter_id}/communications/{receipt_id}",
        headers=headers,
    )
    assert delete_tamper.status_code == 409


# ---------------------------------------------------------------------------
# BUG-043: Compose & Send Attachments + HMAC Preview Token + Validation
# ---------------------------------------------------------------------------


def test_bug043_compose_email_validation_attachments_hmac_binding_and_sendgrid(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _boot, headers, matter_id = _bootstrap_with_matter(client, "BUG043-MAIL")

    # Strict email, name, subject, and message validation.
    for bad_email in ("abc", "user@", "user@gmail", "user name@gmail.com"):
        resp = client.post(
            f"/api/matters/{matter_id}/communications/preview-email",
            headers=headers,
            json={
                "recipient_email": bad_email,
                "subject": "Hearing update",
                "body": "Please review attached filing.",
            },
        )
        assert resp.status_code == 422, (bad_email, resp.text)

    for bad_field in (
        {"recipient_name": "123456"},
        {"recipient_name": "@#$%^"},
        {"subject": "12345678"},
        {"body": "@#$%^&*"},
    ):
        payload = {
            "recipient_email": "client@example.com",
            "subject": "Hearing update",
            "body": "Please review attached filing.",
            **bad_field,
        }
        resp = client.post(
            f"/api/matters/{matter_id}/communications/preview-email",
            headers=headers,
            json=payload,
        )
        assert resp.status_code == 422, (bad_field, resp.text)

    # Upload a supporting PDF attachment (goes through file_security + ClamAV).
    pdf_bytes = b"%PDF-1.4\n1 0 obj <<>> endobj\n%%EOF\n"
    scan_calls: list[str] = []
    monkeypatch.setattr(
        "caseops_api.services.virus_scan.reject_if_infected",
        lambda path, *, filename: scan_calls.append(filename),
    )
    uploaded = client.post(
        f"/api/matters/{matter_id}/communications/email-attachments",
        headers=headers,
        files={"file": ("hearing-note.pdf", pdf_bytes, "application/pdf")},
    )
    assert uploaded.status_code == 200, uploaded.text
    att_info = uploaded.json()
    att_id = att_info["attachment_id"]
    assert att_info["filename"] == "hearing-note.pdf"
    assert att_info["sha256_hex"] == hashlib.sha256(pdf_bytes).hexdigest()
    assert "hearing-note.pdf" in scan_calls

    # Preview with attachment -> returns bound preview token & attachment summary.
    preview_payload = {
        "recipient_email": "client@example.com",
        "recipient_name": "Rahul Sharma",
        "subject": "Hearing update",
        "body": "Please review the attached hearing note.",
        "attachment_ids": [att_id],
    }
    preview = client.post(
        f"/api/matters/{matter_id}/communications/preview-email",
        headers=headers,
        json=preview_payload,
    )
    assert preview.status_code == 200, preview.text
    preview_data = preview.json()
    token = preview_data["preview_token"]
    assert token
    assert len(preview_data["attachments"]) == 1
    assert preview_data["attachments"][0]["attachment_id"] == att_id

    sent_calls: list[dict] = []
    monkeypatch.setattr(
        communications,
        "_send_via_sendgrid_with_attachments",
        lambda **kw: (sent_calls.append(kw) or (True, "sg-attach-1", None)),
    )
    monkeypatch.setenv("CASEOPS_SENDGRID_API_KEY", "offline-fixture")
    monkeypatch.setenv("CASEOPS_SENDGRID_SENDER_EMAIL", "offline@example.com")
    get_settings.cache_clear()

    # Dropping or altering attachments without a new preview must fail closed (409).
    tampered = client.post(
        f"/api/matters/{matter_id}/communications/send-email",
        headers=headers,
        json={**preview_payload, "attachment_ids": [], "preview_token": token},
    )
    assert tampered.status_code == 409, tampered.text
    assert sent_calls == []

    # Valid send dispatches base64 attachment to SendGrid and stores metadata.
    sent = client.post(
        f"/api/matters/{matter_id}/communications/send-email",
        headers=headers,
        json={**preview_payload, "preview_token": token},
    )
    assert sent.status_code == 200, sent.text
    assert len(sent_calls) == 1
    sg_attachments = sent_calls[0]["attachments"]
    assert len(sg_attachments) == 1
    assert sg_attachments[0]["filename"] == "hearing-note.pdf"
    assert sg_attachments[0]["type"] == "application/pdf"
    assert sg_attachments[0]["disposition"] == "attachment"
    assert base64.b64decode(sg_attachments[0]["content"]) == pdf_bytes

    # Persisted communication receipt stores attachment_ids metadata and
    # soft-removed attachment cannot be previewed or sent.
    with get_session_factory()() as session:
        saved_comm = session.get(Communication, sent.json()["id"])
        assert saved_comm is not None
        assert saved_comm.metadata_json["attachment_ids"] == [att_id]
        row = session.get(MatterAttachment, att_id)
        assert row is not None
        row.removed_at = datetime.now(UTC)
        session.commit()

    removed_preview = client.post(
        f"/api/matters/{matter_id}/communications/preview-email",
        headers=headers,
        json=preview_payload,
    )
    assert removed_preview.status_code == 404, removed_preview.text
