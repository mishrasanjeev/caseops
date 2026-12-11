"""Targeted regression tests for BUG-088, BUG-089, BUG-092, BUG-048, BUG-049, BUG-107, BUG-044."""

from __future__ import annotations

import base64
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pypdfium2 as pdfium
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    BillingManualInvoice,
    DriveConnectionStatus,
    DriveFileCandidate,
    DriveProvider,
    InboundEmailEvent,
    MailboxConnectionStatus,
    MailboxImportStatus,
    MailboxMessageImport,
    MailboxProvider,
    MatterInvoice,
    ReviewCandidateStatus,
    UserDriveConnection,
    UserMailboxConnection,
    WorkspaceRegistrationOtp,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.calendar_sync import _encrypt_token_payload
from caseops_api.services.drive_sync import (
    GoogleDriveFileMetadata,
    set_google_drive_provider_for_tests,
)
from caseops_api.services.gmail_sync import (
    _parse_gmail_message_metadata,
    _sanitize_email_html,
    set_gmail_provider_for_tests,
)
from caseops_api.services.inbound_email import payload_to_raw_body
from caseops_api.services.matter_billing import render_invoice_pdf
from caseops_api.services.saas_billing import invoice_download_pdf, statement_pdf
from caseops_api.services.session_context import SessionContext
from tests.test_auth_company import auth_headers


def bootstrap_company(client: TestClient, *, slug: str, email: str) -> dict[str, Any]:
    res = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"{slug.title()} Legal LLP",
            "company_slug": slug,
            "company_type": "law_firm",
            "owner_full_name": "Workspace Owner",
            "owner_email": email,
            "owner_password": "StrongPassword!234",
        },
    )
    assert res.status_code == 200, res.text
    return res.json()


def _pdf_text(data: bytes) -> str:
    doc = pdfium.PdfDocument(data)
    try:
        chunks: list[str] = []
        for idx in range(len(doc)):
            page = doc[idx]
            textpage = page.get_textpage()
            try:
                chunks.append(textpage.get_text_range())
            finally:
                textpage.close()
                page.close()
        return "\n".join(chunks)
    finally:
        doc.close()


def _valid_profile_payload(**overrides: Any) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "name": "Standard Litigation",
        "is_default": True,
        "currency": "INR",
        "firm_legal_name": "Aster Legal LLP",
        "firm_address": "12 Barakhamba Road, Connaught Place, New Delhi 110001",
        "firm_gstin": "07AAAFK1234Q1Z2",
        "firm_pan": "AAAFK1234Q",
        "default_place_of_supply": "Delhi",
        "default_sac_hsn": "998211",
        "gst_applicable": True,
        "gstin_state_code": "07",
        "cgst_rate_bps": 900,
        "sgst_rate_bps": 900,
        "igst_rate_bps": 1800,
        "tax_rate_bps": 1800,
        "invoice_prefix": "AST",
        "next_invoice_sequence": 1,
        "payment_terms_days": 30,
        "billing_mode": "hourly",
        "default_rate_minor_per_hour": 350000,
    }
    payload.update(overrides)
    return payload


def _create_matter(client: TestClient, token: str, code: str = "MAT-BUGS6-01") -> dict[str, Any]:
    response = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "matter_code": code,
            "title": "Contract Dispute v. Apex Ltd",
            "client_name": "Acme Corp",
            "opposing_party": "Apex Ltd",
            "practice_area": "Arbitration",
            "forum_level": "high_court",
            "court_name": "Delhi High Court",
            "status": "active",
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


# ---------------------------------------------------------------------------
# BUG-088 & BUG-089: Matter Billing validation + rate rule edit/delete + PDF dates
# ---------------------------------------------------------------------------


def test_bug088_matter_billing_profile_field_wise_validation(client: TestClient) -> None:
    boot = bootstrap_company(client, slug="billing-val", email="owner@billingval.in")
    headers = auth_headers(boot["access_token"])

    invalid_cases = [
        {"name": "123456"},
        {"name": "@#$%^&"},
        {"invoice_prefix": "@#$!"},
        {"firm_legal_name": "999999"},
        {"firm_pan": "12345ABCDE"},
        {"firm_gstin": "INVALIDGSTIN"},
        {"firm_gstin": "90AAAFK1234Q1Z2", "gstin_state_code": "90"},
        {"firm_pan": "BBBFK1234Q"},  # mismatches firm_gstin PAN slice
        {"gstin_state_code": "27"},  # mismatches firm_gstin state code 07
        {"default_place_of_supply": "Atlantis"},
        {"default_sac_hsn": "ABC12"},
        {"default_sac_hsn": "99"},
        {"firm_address": "@@@@####"},
        {"default_rate_minor_per_hour": -100},
    ]
    for overrides in invalid_cases:
        res = client.post(
            "/api/admin/matter-billing",
            headers=headers,
            json=_valid_profile_payload(**overrides),
        )
        assert res.status_code == 422, (
            f"Expected 422 for {overrides}, got {res.status_code}: {res.text}"
        )

    created = client.post(
        "/api/admin/matter-billing",
        headers=headers,
        json=_valid_profile_payload(),
    )
    assert created.status_code == 200, created.text
    profile_id = created.json()["id"]

    # Cross-field PATCH validation against persisted profile fields
    bad_pan_patch = client.patch(
        f"/api/admin/matter-billing/{profile_id}",
        headers=headers,
        json={"firm_pan": "ZZZFK1234Q"},
    )
    assert bad_pan_patch.status_code == 422

    bad_state_patch = client.patch(
        f"/api/admin/matter-billing/{profile_id}",
        headers=headers,
        json={"gstin_state_code": "27"},
    )
    assert bad_state_patch.status_code == 422


def test_bug089_rate_rule_crud_and_sync(client: TestClient) -> None:
    boot = bootstrap_company(client, slug="rate-crud", email="owner@ratecrud.in")
    headers = auth_headers(boot["access_token"])

    profile = client.post(
        "/api/admin/matter-billing",
        headers=headers,
        json=_valid_profile_payload(),
    ).json()
    profile_id = profile["id"]

    # Missing qualifier on role scope rejected
    missing_role = client.post(
        f"/api/admin/matter-billing/{profile_id}/rates",
        headers=headers,
        json={"rate_scope": "role", "amount_minor_per_hour": 500000, "currency": "INR"},
    )
    assert missing_role.status_code == 422

    # Create two individual rate rules
    r1 = client.post(
        f"/api/admin/matter-billing/{profile_id}/rates",
        headers=headers,
        json={
            "rate_scope": "role",
            "role": "Partner",
            "amount_minor_per_hour": 600000,
            "currency": "INR",
        },
    )
    assert r1.status_code == 200, r1.text
    r1_id = r1.json()["id"]

    r2 = client.post(
        f"/api/admin/matter-billing/{profile_id}/rates",
        headers=headers,
        json={
            "rate_scope": "practice_area",
            "practice_area": "Arbitration",
            "amount_minor_per_hour": 450000,
            "currency": "INR",
        },
    )
    assert r2.status_code == 200, r2.text
    r2_id = r2.json()["id"]

    # Edit rate rule r1 (change scope to practice_area and update rate)
    updated = client.patch(
        f"/api/admin/matter-billing/{profile_id}/rates/{r1_id}",
        headers=headers,
        json={
            "rate_scope": "practice_area",
            "practice_area": "Corporate M&A",
            "amount_minor_per_hour": 750000,
        },
    )
    assert updated.status_code == 200, updated.text
    updated_body = updated.json()
    assert updated_body["rate_scope"] == "practice_area"
    assert updated_body["role"] is None
    assert updated_body["practice_area"] == "Corporate M&A"
    assert updated_body["amount_minor_per_hour"] == 750000

    # Delete rate rule r2
    deleted = client.delete(
        f"/api/admin/matter-billing/{profile_id}/rates/{r2_id}",
        headers=headers,
    )
    assert deleted.status_code == 200, deleted.text
    assert deleted.json() == {
        "deleted": True,
        "rate_id": r2_id,
        "billing_profile_id": profile_id,
    }

    # Profile list reflects synchronized rate count and updated rule
    listed = client.get("/api/admin/matter-billing", headers=headers)
    assert listed.status_code == 200
    rates = listed.json()["profiles"][0]["rates"]
    assert len(rates) == 1
    assert rates[0]["id"] == r1_id
    assert rates[0]["practice_area"] == "Corporate M&A"


def test_bug044_matter_and_saas_pdf_dates_dd_mm_yyyy(client: TestClient) -> None:
    boot = bootstrap_company(client, slug="pdf-dates", email="owner@pdfdates.in")
    headers = auth_headers(boot["access_token"])
    client.post("/api/admin/matter-billing", headers=headers, json=_valid_profile_payload())
    matter = _create_matter(client, boot["access_token"], code="MAT-PDF-01")

    client.post(
        f"/api/matters/{matter['id']}/time-entries",
        headers=headers,
        json={
            "work_date": "2026-11-05",
            "description": "Hearing appearance",
            "duration_minutes": 60,
            "billable": True,
            "rate_currency": "INR",
        },
    )
    inv_res = client.post(
        f"/api/matters/{matter['id']}/invoices",
        headers=headers,
        json={
            "issued_on": "2026-11-09",
            "due_on": "2026-12-09",
            "client_name": "Acme Corp",
            "include_uninvoiced_time_entries": True,
        },
    )
    assert inv_res.status_code == 200, inv_res.text
    invoice_id = inv_res.json()["id"]

    with get_session_factory()() as session:
        from caseops_api.db.models import Company, CompanyMembership, User

        company = session.get(Company, boot["company"]["id"])
        membership = session.get(CompanyMembership, boot["membership"]["id"])
        user = session.get(User, boot["user"]["id"])
        invoice = session.get(MatterInvoice, invoice_id)
        assert company and membership and user and invoice
        ctx = SessionContext(company=company, membership=membership, user=user)

        pdf_bytes, _, _ = render_invoice_pdf(session, context=ctx, invoice=invoice)
        matter_text = _pdf_text(pdf_bytes)
        assert "09-11-2026" in matter_text
        assert "09-12-2026" in matter_text
        assert "Invoice Date: 2026-11-09" not in matter_text

        manual = BillingManualInvoice(
            company_id=company.id,
            invoice_number="SAAS-2026-009",
            amount_minor=100000,
            tax_amount_minor=18000,
            currency="INR",
            status="issued",
            issued_on=date(2026, 11, 9),
            due_on=date(2026, 12, 9),
        )
        session.add(manual)
        session.commit()

        saas_pdf = invoice_download_pdf(session, context=ctx, invoice_id=manual.id)
        saas_text = _pdf_text(saas_pdf)
        assert "09-11-2026" in saas_text
        assert "09-12-2026" in saas_text

        stmt_pdf = statement_pdf(session, context=ctx)
        stmt_text = _pdf_text(stmt_pdf)
        assert "Statement date" in stmt_text


# ---------------------------------------------------------------------------
# BUG-092: Inbound email end-to-end (create, edit, validate, delete, events)
# ---------------------------------------------------------------------------


def test_bug092_inbound_email_alias_crud_and_event_review(
    client: TestClient, monkeypatch
) -> None:
    monkeypatch.setenv("CASEOPS_INBOUND_EMAIL_PROVIDER_MODE", "mock")
    monkeypatch.setenv("CASEOPS_INBOUND_EMAIL_WEBHOOK_SECRET", "test-inbound-secret")
    get_settings.cache_clear()
    try:
        boot = bootstrap_company(client, slug="inbound-e2e", email="owner@inbounde2e.in")
        headers = auth_headers(boot["access_token"])
        matter = _create_matter(client, boot["access_token"], code="MAT-INB-01")

        # Invalid allowed sender / domain rejected
        bad_sender = client.post(
            "/api/mailbox/inbound-aliases",
            headers=headers,
            json={"status": "enabled", "allowed_senders": ["not-an-email"]},
        )
        assert bad_sender.status_code == 422

        bad_domain = client.post(
            "/api/mailbox/inbound-aliases",
            headers=headers,
            json={"status": "enabled", "allowed_domains": ["bad domain!"]},
        )
        assert bad_domain.status_code == 422

        # Create matter alias with allowlists
        created = client.post(
            "/api/mailbox/inbound-aliases",
            headers=headers,
            json={
                "matter_id": matter["id"],
                "status": "enabled",
                "allowed_senders": ["counsel@chambers.in"],
                "allowed_domains": ["chambers.in"],
                "retention_days": 90,
            },
        )
        assert created.status_code == 200, created.text
        alias = created.json()
        assert alias["alias_type"] == "matter"
        assert alias["allowed_senders"] == ["counsel@chambers.in"]
        assert alias["allowed_domains"] == ["chambers.in"]

        # Edit alias
        edited = client.patch(
            f"/api/mailbox/inbound-aliases/{alias['id']}",
            headers=headers,
            json={
                "allowed_senders": [],
                "allowed_domains": ["chambers.in", "court.gov.in"],
                "retention_days": 120,
            },
        )
        assert edited.status_code == 200, edited.text
        assert edited.json()["retention_days"] == 120
        assert edited.json()["allowed_domains"] == ["chambers.in", "court.gov.in"]

        # Seed inbound event via signed webhook
        import hashlib
        import hmac

        from caseops_api.schemas.inbound_email import InboundEmailWebhookRequest

        webhook_payload = InboundEmailWebhookRequest(
            provider="local_safe",
            provider_message_id="msg-inb-1",
            from_email="clerk@court.gov.in",
            from_display="High Court Registry",
            to_addresses=[alias["alias_address"]],
            subject="Listing notice for 15-12-2026",
            received_at=datetime(2026, 12, 10, 9, 30, tzinfo=UTC),
            snippet="Matter is listed in Courtroom 4.",
        )
        raw = payload_to_raw_body(webhook_payload)
        sig = "sha256=" + hmac.new(b"test-inbound-secret", raw, hashlib.sha256).hexdigest()
        hook = client.post(
            "/api/mailbox/inbound/webhook",
            content=raw,
            headers={
                "Content-Type": "application/json",
                "X-CaseOps-Inbound-Signature": sig,
            },
        )
        assert hook.status_code == 200, hook.text
        event_id = hook.json()["event_id"]

        # Review actions: create_note & create_task
        note_res = client.patch(
            f"/api/mailbox/inbound-events/{event_id}",
            headers=headers,
            json={"action": "create_note", "matter_id": matter["id"]},
        )
        assert note_res.status_code == 200, note_res.text
        assert note_res.json()["note_id"] is not None

        task_res = client.patch(
            f"/api/mailbox/inbound-events/{event_id}",
            headers=headers,
            json={
                "action": "create_task",
                "matter_id": matter["id"],
                "task_title": "Prepare brief for listing",
            },
        )
        assert task_res.status_code == 200, task_res.text
        assert task_res.json()["task_id"] is not None

        # Delete alias detaches event cleanly
        deleted = client.delete(
            f"/api/mailbox/inbound-aliases/{alias['id']}",
            headers=headers,
        )
        assert deleted.status_code == 200, deleted.text
        assert deleted.json() == {"deleted": True, "alias_id": alias["id"]}

        with get_session_factory()() as session:
            ev = session.get(InboundEmailEvent, event_id)
            assert ev is not None
            assert ev.alias_id is None
    finally:
        get_settings.cache_clear()


# ---------------------------------------------------------------------------
# BUG-048: Mailbox View preview + accurate attachment counting
# ---------------------------------------------------------------------------


def test_bug048_gmail_attachment_count_excludes_inline_and_signature_images() -> None:
    payload = {
        "id": "gmail-msg-att-1",
        "threadId": "thr-1",
        "snippet": "Please find attached the petition.",
        "payload": {
            "headers": [
                {"name": "Subject", "value": "Petition Filing"},
                {"name": "From", "value": "Senior Counsel <counsel@firm.in>"},
                {"name": "Date", "value": "Thu, 10 Dec 2026 10:15:00 +0530"},
            ],
            "parts": [
                {"mimeType": "text/plain", "body": {"size": 25}},
                {
                    "filename": "logo-signature.png",
                    "mimeType": "image/png",
                    "headers": [
                        {"name": "Content-ID", "value": "<sig-logo-1@firm.in>"},
                        {
                            "name": "Content-Disposition",
                            "value": 'inline; filename="logo-signature.png"',
                        },
                    ],
                    "body": {"attachmentId": "att-inline-1", "size": 4096},
                },
                {
                    "filename": "banner.png",
                    "mimeType": "image/png",
                    "headers": [{"name": "Content-ID", "value": "<banner@firm.in>"}],
                    "body": {"attachmentId": "att-cid-only", "size": 2048},
                },
                {
                    "filename": "Petition.pdf",
                    "mimeType": "application/pdf",
                    "headers": [
                        {
                            "name": "Content-Disposition",
                            "value": 'attachment; filename="Petition.pdf"',
                        },
                    ],
                    "body": {"attachmentId": "att-real-1", "size": 102400},
                },
            ],
        },
    }
    parsed = _parse_gmail_message_metadata(payload)
    assert len(parsed.attachments) == 1
    assert parsed.attachments[0].filename == "Petition.pdf"
    assert parsed.received_at is not None


def test_bug048_mailbox_message_preview_sanitizes_html_and_is_read_only(client: TestClient) -> None:
    sanitized = _sanitize_email_html(
        '<p>Hello</p><script>alert(1)</script><a href="javascript:alert(2)">Bad</a>'
        '<a href="https://ecourts.gov.in/case">Good</a>'
    )
    assert sanitized is not None
    assert "<script" not in sanitized
    assert "javascript:" not in sanitized
    assert 'href="https://ecourts.gov.in/case"' in sanitized

    boot = bootstrap_company(client, slug="mbox-view", email="owner@mboxview.in")
    other = bootstrap_company(client, slug="mbox-other", email="owner@mboxother.in")
    headers = auth_headers(boot["access_token"])

    html_body = base64.urlsafe_b64encode(
        b"<p>Complete email body</p><script>evil()</script><p>Line two</p>"
    ).decode()
    plain_body = base64.urlsafe_b64encode(b"Complete email body\n\nLine two").decode()

    class _FakeGmailProvider:
        configured = True
        webhook_configured = False
        unavailable_reason = None

        def fetch_message_full(
            self, *, token_payload: dict[str, Any], message_id: str
        ) -> dict[str, Any]:
            return {
                "id": message_id,
                "payload": {
                    "headers": [
                        {"name": "Subject", "value": "Arbitration Notice"},
                        {"name": "From", "value": "Opposing Counsel <opp@law.in>"},
                        {"name": "To", "value": "owner@mboxview.in"},
                        {"name": "Date", "value": "Thu, 10 Dec 2026 09:00:00 +0000"},
                    ],
                    "parts": [
                        {"mimeType": "text/plain", "body": {"data": plain_body}},
                        {"mimeType": "text/html", "body": {"data": html_body}},
                        {
                            "filename": "Notice.pdf",
                            "mimeType": "application/pdf",
                            "headers": [{"name": "Content-Disposition", "value": "attachment"}],
                            "body": {"attachmentId": "att-1", "size": 12345},
                        },
                        {
                            "filename": "sig.png",
                            "mimeType": "image/png",
                            "headers": [{"name": "Content-Disposition", "value": "inline"}],
                            "body": {"attachmentId": "att-sig", "size": 500},
                        },
                    ],
                },
            }

    with get_session_factory()() as session:
        conn = UserMailboxConnection(
            company_id=boot["company"]["id"],
            membership_id=boot["membership"]["id"],
            provider=MailboxProvider.GMAIL,
            display_email="owner@mboxview.in",
            status=MailboxConnectionStatus.CONNECTED,
            encrypted_token_ref=_encrypt_token_payload({"access_token": "tok-1"}),
        )
        session.add(conn)
        session.flush()
        msg = MailboxMessageImport(
            company_id=boot["company"]["id"],
            mailbox_connection_id=conn.id,
            provider_message_id="gmsg-preview-1",
            subject="Arbitration Notice",
            sender_name="Opposing Counsel",
            snippet="Short snippet",
            attachment_count=1,
            status=MailboxImportStatus.UNMATCHED,
        )
        session.add(msg)
        session.commit()
        msg_id = msg.id

    set_gmail_provider_for_tests(_FakeGmailProvider())  # type: ignore[arg-type]
    try:
        res = client.get(f"/api/mailbox/messages/{msg_id}/preview", headers=headers)
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["subject"] == "Arbitration Notice"
        assert body["sender_email"] == "opp@law.in"
        assert body["recipient"] == "owner@mboxview.in"
        assert body["live_content_loaded"] is True
        assert "Complete email body" in body["body_text"]
        assert "<script" not in (body["body_html"] or "")
        assert body["attachment_count"] == 1
        assert [a["filename"] for a in body["attachments"]] == ["Notice.pdf"]

        # Read-only: status and matter_id remain unchanged
        with get_session_factory()() as session:
            refreshed = session.get(MailboxMessageImport, msg_id)
            assert refreshed is not None
            assert refreshed.status == MailboxImportStatus.UNMATCHED
            assert refreshed.matter_id is None

        # Cross-tenant denied
        denied = client.get(
            f"/api/mailbox/messages/{msg_id}/preview",
            headers=auth_headers(other["access_token"]),
        )
        assert denied.status_code == 404
    finally:
        set_gmail_provider_for_tests(None)


# ---------------------------------------------------------------------------
# BUG-049: Drive View preview metadata + read-only ephemeral content streaming
# ---------------------------------------------------------------------------


def test_bug049_drive_candidate_preview_and_content_read_only(client: TestClient) -> None:
    boot = bootstrap_company(client, slug="drive-view", email="owner@driveview.in")
    other = bootstrap_company(client, slug="drive-other", email="owner@driveother.in")
    headers = auth_headers(boot["access_token"])

    pdf_bytes = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n"

    class _FakeDriveProvider:
        configured = True
        unavailable_reason = None

        def fetch_file(
            self,
            *,
            token_payload: dict[str, Any],
            file_id: str,
            expected: GoogleDriveFileMetadata | None = None,
            expected_version: str | None = None,
            max_size_bytes: int = 25 * 1024 * 1024,
            deadline: float | None = None,
        ) -> bytes:
            return pdf_bytes

    with get_session_factory()() as session:
        conn = UserDriveConnection(
            company_id=boot["company"]["id"],
            membership_id=boot["membership"]["id"],
            provider=DriveProvider.GOOGLE_DRIVE,
            display_email="owner@driveview.in",
            status=DriveConnectionStatus.CONNECTED,
            encrypted_token_ref=_encrypt_token_payload({"access_token": "drive-tok-1"}),
        )
        session.add(conn)
        pdf_cand = DriveFileCandidate(
            company_id=boot["company"]["id"],
            provider=DriveProvider.GOOGLE_DRIVE,
            provider_file_id="gfile-pdf-1",
            provider_version="2026-12-10T00:00:00+00:00",
            name="Contract-Executed.pdf",
            mime_type="application/pdf",
            size_bytes=len(pdf_bytes),
            owner_display="Priya Sharma",
            modified_time=datetime(2026, 12, 10, 8, 0, tzinfo=UTC),
            folder_path="Clients/Acme",
            status=ReviewCandidateStatus.NEW,
        )
        gdoc_cand = DriveFileCandidate(
            company_id=boot["company"]["id"],
            provider=DriveProvider.GOOGLE_DRIVE,
            provider_file_id="gfile-doc-1",
            provider_version="2026-12-10T00:00:00+00:00",
            name="Working Notes",
            mime_type="application/vnd.google-apps.document",
            status=ReviewCandidateStatus.NEW,
        )
        session.add_all([pdf_cand, gdoc_cand])
        session.commit()
        pdf_id, gdoc_id = pdf_cand.id, gdoc_cand.id

    set_google_drive_provider_for_tests(_FakeDriveProvider())  # type: ignore[arg-type]
    try:
        prev = client.get(f"/api/drive/candidates/{pdf_id}/preview", headers=headers)
        assert prev.status_code == 200, prev.text
        meta = prev.json()
        assert meta["preview_kind"] == "pdf"
        assert meta["preview_supported"] is True
        assert meta["content_available"] is True

        content_res = client.get(f"/api/drive/candidates/{pdf_id}/content", headers=headers)
        assert content_res.status_code == 200, content_res.text
        assert content_res.content == pdf_bytes
        assert content_res.headers["content-type"].startswith("application/pdf")
        assert content_res.headers["x-content-type-options"] == "nosniff"
        assert "no-store" in content_res.headers["cache-control"]

        # Read-only: status remains NEW and no attachment imported
        with get_session_factory()() as session:
            refreshed = session.get(DriveFileCandidate, pdf_id)
            assert refreshed is not None
            assert refreshed.status == ReviewCandidateStatus.NEW
            assert refreshed.imported_attachment_id is None

        # Unsupported Google native doc returns preview_supported=False and 415 on /content
        gdoc_prev = client.get(f"/api/drive/candidates/{gdoc_id}/preview", headers=headers)
        assert gdoc_prev.status_code == 200
        assert gdoc_prev.json()["preview_kind"] == "unsupported"
        assert gdoc_prev.json()["preview_supported"] is False

        gdoc_content = client.get(f"/api/drive/candidates/{gdoc_id}/content", headers=headers)
        assert gdoc_content.status_code == 415

        # Cross-tenant denied
        denied = client.get(
            f"/api/drive/candidates/{pdf_id}/content",
            headers=auth_headers(other["access_token"]),
        )
        assert denied.status_code == 404
    finally:
        set_google_drive_provider_for_tests(None)


# ---------------------------------------------------------------------------
# BUG-107: Workspace creation Email OTP verification
# ---------------------------------------------------------------------------


def test_bug107_workspace_creation_otp_full_lifecycle_and_guards(
    client: TestClient, monkeypatch
) -> None:
    send_payload = {
        "company_name": "Veritas Chambers LLP",
        "company_slug": "veritas-chambers",
        "company_type": "law_firm",
        "owner_full_name": "Meera Nair",
        "owner_email": "meera@veritaschambers.in",
    }
    sent = client.post("/api/billing/trials/otp/send", json=send_payload)
    assert sent.status_code == 200, sent.text
    sent_body = sent.json()
    challenge_id = sent_body["challenge_id"]
    otp_code = sent_body["debug_otp"]
    assert otp_code is not None and len(otp_code) == 6 and otp_code.isdigit()

    # Immediate resend hits 45s cooldown -> 429
    resend_early = client.post("/api/billing/trials/otp/send", json=send_payload)
    assert resend_early.status_code == 429

    # Bypassing Step 2 (posting /trials without otp_challenge_id after OTP sent) is blocked
    bypass = client.post(
        "/api/billing/trials",
        json={
            **send_payload,
            "owner_password": "StrongPassword!234",
            "source": "sign_in",
        },
    )
    assert bypass.status_code == 400

    # Wrong OTP increments attempts and returns 400
    wrong = client.post(
        "/api/billing/trials/otp/verify",
        json={
            "challenge_id": challenge_id,
            "email": send_payload["owner_email"],
            "otp_code": "000000" if otp_code != "000000" else "999999",
        },
    )
    assert wrong.status_code == 400
    assert "attempts remaining" in wrong.json()["detail"]

    # Unverified OTP challenge cannot create workspace
    unverified = client.post(
        "/api/billing/trials",
        json={
            **send_payload,
            "owner_password": "StrongPassword!234",
            "source": "sign_in",
            "otp_challenge_id": challenge_id,
        },
    )
    assert unverified.status_code == 400

    # Valid OTP verifies cleanly
    verified = client.post(
        "/api/billing/trials/otp/verify",
        json={
            "challenge_id": challenge_id,
            "email": send_payload["owner_email"],
            "otp_code": otp_code,
        },
    )
    assert verified.status_code == 200, verified.text
    assert verified.json()["verified"] is True

    # Workspace creation succeeds with verified OTP challenge
    created = client.post(
        "/api/billing/trials",
        json={
            **send_payload,
            "owner_password": "StrongPassword!234",
            "source": "sign_in",
            "otp_challenge_id": challenge_id,
        },
    )
    assert created.status_code == 200, created.text
    assert created.json()["auth"]["company"]["slug"] == "veritas-chambers"

    # Replaying the same consumed challenge fails cleanly (409)
    replay = client.post(
        "/api/billing/trials",
        json={
            **send_payload,
            "owner_password": "StrongPassword!234",
            "source": "sign_in",
            "otp_challenge_id": challenge_id,
        },
    )
    assert replay.status_code == 409

    # Expired OTP is rejected cleanly
    with get_session_factory()() as session:
        exp_challenge = WorkspaceRegistrationOtp(
            email="expired@veritas2.in",
            company_slug="veritas-two",
            otp_hash="deadbeef",
            expires_at=datetime.now(UTC) - timedelta(minutes=1),
            resend_available_at=datetime.now(UTC) - timedelta(minutes=2),
        )
        session.add(exp_challenge)
        session.commit()
        exp_id = exp_challenge.id

    exp_res = client.post(
        "/api/billing/trials/otp/verify",
        json={
            "challenge_id": exp_id,
            "email": "expired@veritas2.in",
            "otp_code": "123456",
        },
    )
    assert exp_res.status_code == 400
    assert "expired" in exp_res.json()["detail"].lower()

    # In production mode, direct /trials without OTP is rejected even with no prior OTP row
    monkeypatch.setenv("CASEOPS_ENV", "production")
    get_settings.cache_clear()
    try:
        prod_bypass = client.post(
            "/api/billing/trials",
            json={
                "company_name": "Prod Firm LLP",
                "company_slug": "prod-firm-otp",
                "company_type": "law_firm",
                "owner_full_name": "Asha Rao",
                "owner_email": "asha@prodfirmotp.in",
                "owner_password": "StrongPassword!234",
                "source": "sign_in",
            },
        )
        assert prod_bypass.status_code == 400
        assert "otp" in prod_bypass.json()["detail"].lower()
        # Verify consumed challenge stayed recorded
        with get_session_factory()() as session:
            row = session.scalar(
                select(WorkspaceRegistrationOtp).where(
                    WorkspaceRegistrationOtp.id == challenge_id
                )
            )
            assert row is not None and row.consumed_at is not None
    finally:
        get_settings.cache_clear()
