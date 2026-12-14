"""Core backend regressions for Uday & Aishwarya Bug Lists (2026-12-14) — Lane A.

Covers:
- Migration 20261214_0001 (user_matter_recent_views + authority language index + restore-forward)
- AISH-01 (BUG-001): Per-membership recently opened matters without touching Matter.updated_at
- UDAY-01: Mailbox attachment preview metadata, latent AttributeError fix, ephemeral content fetch
- AISH-02: DD-MM-YYYY HH:MM formatting in mailbox linked note body
- UDAY-04: Workspace slug & person/org name validation parity across registration & company schemas
- AISH-03 (BUG-003): Reject past due dates on task creation & due-date edits using company_today
- AISH-04 (BUG-004): Automated overdue task reassignment to active Admin/Owner (read + scheduler)
- AISH-05 (BUG-005): Lock completed, cancelled, and past hearings against edits (409 Conflict)
"""

from __future__ import annotations

import base64
import importlib.util
import json
from datetime import UTC, datetime, timedelta
from io import BytesIO
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
import sqlalchemy as sa
from fastapi import HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import raiseload

from caseops_api.db.models import (
    AuditEvent,
    Company,
    MailboxAttachmentCandidate,
    MailboxAttachmentCandidateStatus,
    MailboxConnectionStatus,
    MailboxImportStatus,
    MailboxMessageImport,
    MailboxProvider,
    Matter,
    MatterActivity,
    MatterAttachment,
    MatterCourtOrder,
    MatterHearing,
    MatterHearingStatus,
    MatterProceedingConfidence,
    MatterProceedingReviewStatus,
    MatterProceedingSignal,
    MatterProceedingSignalType,
    MatterTask,
    MatterTaskStatus,
    UserMailboxConnection,
    UserMatterRecentView,
)
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.companies import (
    BootstrapCompanyRequest,
    CompanyProfileUpdateRequest,
    CompanyUserCreateRequest,
)
from caseops_api.schemas.saas_billing import TrialStartRequest
from caseops_api.services.calendar_sync import _encrypt_token_payload
from caseops_api.services.document_storage import persist_matter_attachment
from caseops_api.services.field_validation import (
    validate_person_or_org_name,
    validate_workspace_slug,
)
from caseops_api.services.gmail_sync import (
    _default_note_body,
    _encrypt_secret,
    _hash,
    set_gmail_provider_for_tests,
)
from caseops_api.services.matter_workflows import (
    reconcile_all_overdue_tasks,
    reconcile_overdue_task_assignments,
)
from caseops_api.services.tenant_time import company_today
from caseops_api.services.workspace_otp import WorkspaceOtpSendRequest
from tests.test_auth_company import auth_headers

REPO_ROOT = Path(__file__).resolve().parents[3]


def _bootstrap(client: TestClient, *, slug: str, email: str) -> dict[str, Any]:
    client.cookies.clear()
    response = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"Firm {slug} LLP",
            "company_slug": slug,
            "company_type": "law_firm",
            "owner_full_name": f"Owner {slug}",
            "owner_email": email,
            "owner_password": "FoundersPass123!",
        },
    )
    assert response.status_code == 200, response.text
    client.cookies.clear()
    return response.json()


def _create_matter(
    client: TestClient,
    token: str,
    code: str,
    title: str | None = None,
) -> dict[str, Any]:
    response = client.post(
        "/api/matters",
        headers=auth_headers(token),
        json={
            "matter_code": code,
            "title": title or f"Matter {code} Litigation",
            "practice_area": "Commercial Litigation",
            "forum_level": "high_court",
            "status": "active",
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def _invite_user(
    client: TestClient,
    *,
    owner_token: str,
    slug: str,
    email: str,
    full_name: str,
    role: str = "member",
) -> tuple[str, str]:
    created = client.post(
        "/api/companies/current/users",
        headers=auth_headers(owner_token),
        json={
            "full_name": full_name,
            "email": email,
            "role": role,
            "password": "StrongUserPass123!",
        },
    )
    assert created.status_code == 200, created.text
    membership_id = str(created.json()["membership_id"])
    login = client.post(
        "/api/auth/login",
        json={
            "company_slug": slug,
            "email": email,
            "password": "StrongUserPass123!",
        },
    )
    assert login.status_code == 200, login.text
    return membership_id, str(login.json()["access_token"])


# ---------------------------------------------------------------------------
# 1. Migration 20261214_0001 contract & restore-forward refusal
# ---------------------------------------------------------------------------


def test_migration_20261214_0001_schema_indexes_and_restore_forward(client: TestClient) -> None:
    migration_path = (
        REPO_ROOT
        / "apps"
        / "api"
        / "alembic"
        / "versions"
        / "20261214_0001_recent_views_and_authority_language_index.py"
    )
    assert migration_path.is_file()
    spec = importlib.util.spec_from_file_location("mig_20261214_0001", migration_path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert module.revision == "20261214_0001"
    assert module.down_revision == "20261213_0001"
    with pytest.raises(RuntimeError, match="restore-forward only"):
        module.downgrade()

    with get_session_factory()() as session:
        inspector = sa.inspect(session.get_bind())
        tables = set(inspector.get_table_names())
        assert "user_matter_recent_views" in tables
        pk = inspector.get_pk_constraint("user_matter_recent_views")
        assert pk["constrained_columns"] == ["company_id", "membership_id", "matter_id"]
        recent_indexes = {idx["name"] for idx in inspector.get_indexes("user_matter_recent_views")}
        assert "ix_user_matter_recent_views_lookup" in recent_indexes
        assert "ix_user_matter_recent_views_matter_company" in recent_indexes
        authority_indexes = {idx["name"] for idx in inspector.get_indexes("authority_documents")}
        assert "ix_authority_documents_language" in authority_indexes


# ---------------------------------------------------------------------------
# 2. AISH-01 (BUG-001): Per-Membership Recently Opened Matters
# ---------------------------------------------------------------------------


def test_aish01_per_membership_recent_views_and_isolation(client: TestClient) -> None:
    slug = f"aish01-{uuid4().hex[:6]}"
    boot = _bootstrap(client, slug=slug, email=f"owner@{slug}.example")
    owner_token = str(boot["access_token"])
    other_boot = _bootstrap(
        client,
        slug=f"aish01-other-{uuid4().hex[:6]}",
        email=f"other@{slug}.example",
    )
    other_token = str(other_boot["access_token"])
    member_id, member_token = _invite_user(
        client,
        owner_token=owner_token,
        slug=slug,
        email=f"member@{slug}.example",
        full_name="Associate Member",
        role="member",
    )

    matters = [_create_matter(client, owner_token, f"A1-{idx}") for idx in range(1, 7)]
    m1_id = matters[0]["id"]
    m2_id = matters[1]["id"]
    m3_id = matters[2]["id"]

    with get_session_factory()() as session:
        m1_before = session.get(Matter, m1_id)
        assert m1_before is not None
        m1_updated_before = m1_before.updated_at

    # Owner opens M1 -> moves to #1 without mutating Matter.updated_at
    opened = client.post(
        f"/api/matters/{m1_id}/recent-view",
        headers=auth_headers(owner_token),
    )
    assert opened.status_code == 204

    with get_session_factory()() as session:
        m1_after = session.get(Matter, m1_id)
        assert m1_after is not None
        assert m1_after.updated_at == m1_updated_before
        rv_row = session.get(
            UserMatterRecentView,
            (str(boot["company"]["id"]), str(boot["membership"]["id"]), m1_id),
        )
        assert rv_row is not None

    owner_summary = client.get(
        "/api/matters/dashboard-summary?recent_limit=5",
        headers=auth_headers(owner_token),
    )
    assert owner_summary.status_code == 200, owner_summary.text
    owner_recent_ids = [row["id"] for row in owner_summary.json()["recent_matters"]]
    assert len(owner_recent_ids) == 5
    assert owner_recent_ids[0] == m1_id

    # Member in the same company has independent recent-views ordering
    member_summary_before = client.get(
        "/api/matters/dashboard-summary?recent_limit=5",
        headers=auth_headers(member_token),
    )
    assert member_summary_before.status_code == 200
    assert member_summary_before.json()["recent_matters"][0]["id"] != m1_id

    # Member opens M2 -> M2 becomes #1 for member only
    member_open = client.post(
        f"/api/matters/{m2_id}/recent-view",
        headers=auth_headers(member_token),
    )
    assert member_open.status_code == 204
    member_summary_after = client.get(
        "/api/matters/dashboard-summary?recent_limit=5",
        headers=auth_headers(member_token),
    )
    assert member_summary_after.json()["recent_matters"][0]["id"] == m2_id

    # Owner still sees M1 first
    owner_summary_again = client.get(
        "/api/matters/dashboard-summary?recent_limit=5",
        headers=auth_headers(owner_token),
    )
    assert owner_summary_again.json()["recent_matters"][0]["id"] == m1_id

    # Editing M3 promotes M3 to #1 for the acting owner
    edited = client.patch(
        f"/api/matters/{m3_id}",
        headers=auth_headers(owner_token),
        json={
            "title": "Matter A1-3 Edited Title",
            "expected_updated_at": matters[2]["updated_at"],
        },
    )
    assert edited.status_code == 200, edited.text
    owner_summary_edited = client.get(
        "/api/matters/dashboard-summary?recent_limit=5",
        headers=auth_headers(owner_token),
    )
    assert owner_summary_edited.json()["recent_matters"][0]["id"] == m3_id

    # Ethical wall hides previously opened M2 from member and blocks recent-view
    wall = client.post(
        f"/api/matters/{m2_id}/access/walls",
        headers=auth_headers(owner_token),
        json={"excluded_membership_id": member_id, "reason": "Conflict screen"},
    )
    assert wall.status_code == 200, wall.text
    walled_summary = client.get(
        "/api/matters/dashboard-summary?recent_limit=5",
        headers=auth_headers(member_token),
    )
    assert m2_id not in [row["id"] for row in walled_summary.json()["recent_matters"]]
    walled_open = client.post(
        f"/api/matters/{m2_id}/recent-view",
        headers=auth_headers(member_token),
    )
    assert walled_open.status_code in (403, 404)

    # Cross-tenant denied
    cross_tenant = client.post(
        f"/api/matters/{m1_id}/recent-view",
        headers=auth_headers(other_token),
    )
    assert cross_tenant.status_code == 404


# ---------------------------------------------------------------------------
# 3. UDAY-01 & AISH-02: Mailbox Attachment Preview/Download + Date Format
# ---------------------------------------------------------------------------


def test_uday01_mailbox_attachment_preview_download_and_security(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    slug = f"uday01-{uuid4().hex[:6]}"
    boot = _bootstrap(client, slug=slug, email=f"owner@{slug}.example")
    other = _bootstrap(
        client,
        slug=f"uday01-other-{uuid4().hex[:6]}",
        email=f"other@{slug}.example",
    )
    headers = auth_headers(str(boot["access_token"]))
    other_headers = auth_headers(str(other["access_token"]))
    matter = _create_matter(client, str(boot["access_token"]), "UDAY01-M1")
    matter_id = str(matter["id"])

    pdf_bytes = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n"
    txt_bytes = b"Signed arbitration order notice."
    plain_body = base64.urlsafe_b64encode(b"Please review the attached pleadings.").decode()

    class _FakeGmailProvider:
        configured = True
        webhook_configured = False
        unavailable_reason = None

        def fetch_message_full(
            self, *, token_payload: dict[str, Any], message_id: str
        ) -> dict[str, Any]:
            if message_id == "gmsg-with-cand":
                return {
                    "id": message_id,
                    "payload": {
                        "headers": [
                            {"name": "Subject", "value": "Pleadings Bundle"},
                            {"name": "From", "value": "Counsel <counsel@firm.example>"},
                            {"name": "To", "value": f"owner@{slug}.example"},
                        ],
                        "parts": [
                            {"mimeType": "text/plain", "body": {"data": plain_body}},
                            {
                                "filename": "OrderCopy.pdf",
                                "mimeType": "application/pdf",
                                "headers": [
                                    {"name": "Content-Disposition", "value": "attachment"}
                                ],
                                "body": {"attachmentId": "gmail-att-1", "size": len(pdf_bytes)},
                            },
                        ],
                    },
                }
            return {
                "id": message_id,
                "payload": {
                    "headers": [{"name": "Subject", "value": "Unmatched Email"}],
                    "parts": [
                        {"mimeType": "text/plain", "body": {"data": plain_body}},
                        {
                            "filename": "Summary.txt",
                            "mimeType": "text/plain",
                            "headers": [{"name": "Content-Disposition", "value": "attachment"}],
                            "body": {"attachmentId": "gmail-att-unmatched", "size": len(txt_bytes)},
                        },
                    ],
                },
            }

        def fetch_attachment(
            self, *, token_payload: dict[str, Any], message_id: str, attachment_id: str
        ) -> bytes:
            if attachment_id == "gmail-att-1":
                return pdf_bytes
            if attachment_id == "gmail-att-unmatched":
                return txt_bytes
            raise AssertionError(f"Unexpected attachment_id: {attachment_id}")

    cand_hash = _hash("gmail-att-1")
    unmatched_hash = _hash("gmail-att-unmatched")
    imported_hash = _hash("gmail-att-imported")
    assert cand_hash and unmatched_hash and imported_hash

    with get_session_factory()() as session:
        conn = UserMailboxConnection(
            company_id=boot["company"]["id"],
            membership_id=boot["membership"]["id"],
            provider=MailboxProvider.GMAIL,
            display_email=f"owner@{slug}.example",
            status=MailboxConnectionStatus.CONNECTED,
            encrypted_token_ref=_encrypt_token_payload({"access_token": "tok-live"}),
        )
        session.add(conn)
        session.flush()

        # Message 1: connected Gmail + stored candidate (exercises latent AttributeError fix!)
        msg_with_cand = MailboxMessageImport(
            company_id=boot["company"]["id"],
            mailbox_connection_id=conn.id,
            matter_id=matter_id,
            provider_message_id="gmsg-with-cand",
            subject="Pleadings Bundle",
            sender_name="Counsel",
            occurred_at=datetime(2026, 12, 14, 9, 30, tzinfo=UTC),
            snippet="Short snippet",
            attachment_count=1,
            status=MailboxImportStatus.LINKED_METADATA,
        )
        session.add(msg_with_cand)
        session.flush()
        cand = MailboxAttachmentCandidate(
            company_id=boot["company"]["id"],
            message_import_id=msg_with_cand.id,
            matter_id=matter_id,
            provider_attachment_ref_hash=cand_hash,
            encrypted_provider_attachment_ref=_encrypt_secret("gmail-att-1"),
            filename="OrderCopy.pdf",
            content_type="application/pdf",
            size_bytes=len(pdf_bytes),
            status=MailboxAttachmentCandidateStatus.NEEDS_REVIEW,
        )
        session.add(cand)

        # Message 2: connected Gmail unmatched message with NO stored candidate row
        msg_unmatched = MailboxMessageImport(
            company_id=boot["company"]["id"],
            mailbox_connection_id=conn.id,
            matter_id=None,
            provider_message_id="gmsg-unmatched",
            subject="Unmatched Email",
            sender_name="Sender",
            snippet="Unmatched",
            attachment_count=1,
            status=MailboxImportStatus.UNMATCHED,
        )
        session.add(msg_unmatched)

        # Message 3: Gmail message with an already-imported MatterAttachment
        msg_imported = MailboxMessageImport(
            company_id=boot["company"]["id"],
            mailbox_connection_id=conn.id,
            matter_id=matter_id,
            provider_message_id="gmsg-imported",
            subject="Already Imported",
            attachment_count=1,
            status=MailboxImportStatus.CONTENT_IMPORTED,
        )
        session.add(msg_imported)
        session.flush()
        att_id = str(uuid4())
        stored = persist_matter_attachment(
            company_id=boot["company"]["id"],
            matter_id=matter_id,
            attachment_id=att_id,
            filename="ImportedBrief.pdf",
            stream=BytesIO(pdf_bytes),
        )
        matter_att = MatterAttachment(
            id=att_id,
            matter_id=matter_id,
            uploaded_by_membership_id=boot["membership"]["id"],
            original_filename="ImportedBrief.pdf",
            storage_key=stored.storage_key,
            content_type="application/pdf",
            size_bytes=len(pdf_bytes),
            sha256_hex=stored.sha256_hex,
            document_type="other",
        )
        session.add(matter_att)
        session.flush()
        imported_cand = MailboxAttachmentCandidate(
            company_id=boot["company"]["id"],
            message_import_id=msg_imported.id,
            matter_id=matter_id,
            provider_attachment_ref_hash=imported_hash,
            filename="ImportedBrief.pdf",
            content_type="application/pdf",
            size_bytes=len(pdf_bytes),
            imported_attachment_id=matter_att.id,
            status=MailboxAttachmentCandidateStatus.APPROVED_IMPORTED,
        )
        session.add(imported_cand)

        # Message 4: Outlook message without imported attachment -> 409 Conflict
        outlook_conn = UserMailboxConnection(
            company_id=boot["company"]["id"],
            membership_id=boot["membership"]["id"],
            provider=MailboxProvider.OUTLOOK_MAIL,
            provider_account_id="outlook-acc",
            display_email=f"outlook@{slug}.example",
            status=MailboxConnectionStatus.ERROR,
        )
        session.add(outlook_conn)
        session.flush()
        msg_outlook = MailboxMessageImport(
            company_id=boot["company"]["id"],
            mailbox_connection_id=outlook_conn.id,
            matter_id=matter_id,
            provider_message_id="omsg-1",
            subject="Outlook Notice",
            attachment_count=1,
            status=MailboxImportStatus.LINKED_METADATA,
        )
        session.add(msg_outlook)
        session.commit()

        # Verify AISH-02 date format in _default_note_body
        note_body = _default_note_body(msg_with_cand)
        assert "Date: 14-12-2026 09:30" in note_body
        assert "2026-12-14T" not in note_body

        conn_id = conn.id
        msg_with_cand_id = msg_with_cand.id
        cand_id = cand.id
        msg_unmatched_id = msg_unmatched.id
        msg_imported_id = msg_imported.id
        msg_outlook_id = msg_outlook.id

    set_gmail_provider_for_tests(_FakeGmailProvider())  # type: ignore[arg-type]
    try:
        # Preview works cleanly WITH stored candidates (no AttributeError!)
        preview = client.get(
            f"/api/mailbox/messages/{msg_with_cand_id}/preview",
            headers=headers,
        )
        assert preview.status_code == 200, preview.text
        pdata = preview.json()
        assert pdata["live_content_loaded"] is True
        assert len(pdata["attachments"]) == 1
        att_meta = pdata["attachments"][0]
        assert att_meta["id"] == cand_id
        assert att_meta["attachment_key"] == cand_hash
        assert att_meta["status"] == "needs_review"
        assert att_meta["downloadable"] is True
        assert att_meta["preview_kind"] == "pdf"
        assert att_meta["preview_supported"] is True

        # Inline preview via candidate encrypted ref
        inline_res = client.get(
            f"/api/mailbox/messages/{msg_with_cand_id}/attachments/{cand_hash}/content",
            headers=headers,
        )
        assert inline_res.status_code == 200, inline_res.text
        assert inline_res.content == pdf_bytes
        assert inline_res.headers["content-type"].startswith("application/pdf")
        assert inline_res.headers["content-disposition"] == 'inline; filename="OrderCopy.pdf"'
        assert inline_res.headers["x-content-type-options"] == "nosniff"
        assert inline_res.headers["cache-control"] == "private, no-store, max-age=0"

        # Download mode sets attachment disposition and emits mailbox.attachment_downloaded
        dl_res = client.get(
            f"/api/mailbox/messages/{msg_with_cand_id}/attachments/{cand_hash}/content?download=true",
            headers=headers,
        )
        assert dl_res.status_code == 200, dl_res.text
        assert dl_res.headers["content-disposition"] == 'attachment; filename="OrderCopy.pdf"'

        # Unmatched Gmail message (no candidate row) resolves via fetch_message_full
        unmatched_res = client.get(
            f"/api/mailbox/messages/{msg_unmatched_id}/attachments/{unmatched_hash}/content",
            headers=headers,
        )
        assert unmatched_res.status_code == 200, unmatched_res.text
        assert unmatched_res.content == txt_bytes
        assert unmatched_res.headers["content-type"].startswith("text/plain")

        # Outlook without imported attachment -> 409 Conflict
        outlook_res = client.get(
            f"/api/mailbox/messages/{msg_outlook_id}/attachments/{cand_hash}/content",
            headers=headers,
        )
        assert outlook_res.status_code == 409

        # Cross-tenant -> 404
        cross_res = client.get(
            f"/api/mailbox/messages/{msg_with_cand_id}/attachments/{cand_hash}/content",
            headers=other_headers,
        )
        assert cross_res.status_code == 404

        # Infected bytes blocked by reject_if_infected
        def _fake_infected(_path: str, *, filename: str) -> None:
            raise HTTPException(status_code=400, detail=f"Infected file rejected: {filename}")

        with monkeypatch.context() as mp:
            mp.setattr("caseops_api.services.virus_scan.reject_if_infected", _fake_infected)
            infected_res = client.get(
                f"/api/mailbox/messages/{msg_with_cand_id}/attachments/{cand_hash}/content",
                headers=headers,
            )
            assert infected_res.status_code == 400

        # Disconnect Gmail: already-imported attachment STILL downloads (200),
        # while unimported candidate returns 409 Conflict!
        with get_session_factory()() as session:
            c_db = session.get(UserMailboxConnection, conn_id)
            assert c_db is not None
            c_db.status = MailboxConnectionStatus.REVOKED
            c_db.encrypted_token_ref = None
            session.add(c_db)
            session.commit()

        imported_res = client.get(
            f"/api/mailbox/messages/{msg_imported_id}/attachments/{imported_hash}/content",
            headers=headers,
        )
        assert imported_res.status_code == 200, imported_res.text
        assert imported_res.content == pdf_bytes

        disconnected_unimported = client.get(
            f"/api/mailbox/messages/{msg_with_cand_id}/attachments/{cand_hash}/content",
            headers=headers,
        )
        assert disconnected_unimported.status_code == 409

        # Read-only invariant: statuses & linkage unchanged, audit events emitted
        with get_session_factory()() as session:
            m_row = session.get(MailboxMessageImport, msg_with_cand_id)
            c_row = session.get(MailboxAttachmentCandidate, cand_id)
            u_row = session.get(MailboxMessageImport, msg_unmatched_id)
            assert m_row is not None and m_row.status == MailboxImportStatus.LINKED_METADATA
            assert c_row is not None
            assert c_row.status == MailboxAttachmentCandidateStatus.NEEDS_REVIEW
            assert u_row is not None and u_row.status == MailboxImportStatus.UNMATCHED
            assert u_row.matter_id is None
            actions = set(
                session.scalars(
                    select(AuditEvent.action).where(
                        AuditEvent.company_id == str(boot["company"]["id"]),
                        AuditEvent.target_id == msg_with_cand_id,
                    )
                )
            )
            assert "mailbox.attachment_previewed" in actions
            assert "mailbox.attachment_downloaded" in actions
    finally:
        set_gmail_provider_for_tests(None)


# ---------------------------------------------------------------------------
# 4. UDAY-04: Workspace Registration & Company Name Validators
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "bad_slug",
    [
        "",
        "   ",
        " acme",
        "acme ",
        "acme law",
        "Acme-Law",
        "-acme",
        "acme-",
        "acme--law",
        "acme_law",
        "acme@law",
        "a",
        "a" * 81,
    ],
)
def test_uday04_workspace_slug_validator_rejects_invalid(bad_slug: str) -> None:
    with pytest.raises(ValueError, match="Workspace address"):
        validate_workspace_slug(bad_slug)


def test_uday04_person_or_org_name_and_schema_parity(client: TestClient) -> None:
    # Digits inside names with letters remain valid (existing E2E compatibility!)
    assert (
        validate_person_or_org_name(
            "Synthetic IP15 owner",
            field_label="Full name",
            required=True,
        )
        == "Synthetic IP15 owner"
    )
    assert (
        validate_person_or_org_name(
            "M/s. Sharma & Associates (LLP)",
            field_label="Firm / organisation name",
            required=True,
        )
        == "M/s. Sharma & Associates (LLP)"
    )

    for bad_name in ("123456", "---...", "   ", "Acme@#$", "Uday!!!", "<script>a</script>"):
        with pytest.raises(ValueError):
            validate_person_or_org_name(bad_name, field_label="Full name", required=True)

    # Step 1 OTP, Step 2 TrialStart, and BootstrapCompany all enforce identical rules
    for schema_cls, extra in (
        (WorkspaceOtpSendRequest, {}),
        (TrialStartRequest, {"owner_password": "StrongPassword123!"}),
        (BootstrapCompanyRequest, {"owner_password": "StrongPassword123!"}),
    ):
        with pytest.raises(ValidationError):
            schema_cls(
                company_name="Valid Firm LLP",
                company_slug=" bad-slug ",
                company_type="law_firm",
                owner_full_name="Synthetic IP15 owner",
                owner_email="owner@validfirm.example",
                **extra,
            )
        with pytest.raises(ValidationError):
            schema_cls(
                company_name="Acme@#$",
                company_slug="valid-firm-2026",
                company_type="law_firm",
                owner_full_name="Valid Owner",
                owner_email="owner@validfirm.example",
                **extra,
            )
        with pytest.raises(ValidationError):
            schema_cls(
                company_name="Valid Firm LLP",
                company_slug="valid-firm-2026",
                company_type="law_firm",
                owner_full_name="12345678",
                owner_email="owner@validfirm.example",
                **extra,
            )
        ok = schema_cls(
            company_name="Synthetic IP15 Legal LLP",
            company_slug="synthetic-ip15-legal",
            company_type="law_firm",
            owner_full_name="Synthetic IP15 owner",
            owner_email="owner@validfirm.example",
            **extra,
        )
        assert ok.company_slug == "synthetic-ip15-legal"

    # Sibling CompanyUserCreateRequest & CompanyProfileUpdateRequest
    with pytest.raises(ValidationError):
        CompanyUserCreateRequest(
            full_name="User@#$",
            email="u@firm.example",
            password="StrongPassword123!",
        )
    with pytest.raises(ValidationError):
        CompanyProfileUpdateRequest(name="12345")
    with pytest.raises(ValidationError):
        CompanyProfileUpdateRequest(billing_contact_name="Billing!!!")
    with pytest.raises(ValidationError):
        CompanyProfileUpdateRequest(name="   ")

    # End-to-end HTTP rejection on bootstrap
    bad_http = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": "Acme@#$",
            "company_slug": "bad--slug",
            "company_type": "law_firm",
            "owner_full_name": "123456",
            "owner_email": "owner@bad.example",
            "owner_password": "StrongPassword123!",
        },
    )
    assert bad_http.status_code == 422


# ---------------------------------------------------------------------------
# 5. AISH-03 (BUG-003): Reject Past Due Dates on Task Creation & Edits
# ---------------------------------------------------------------------------


def test_aish03_task_past_due_date_rejected_and_overdue_edits_allowed(client: TestClient) -> None:
    slug = f"aish03-{uuid4().hex[:6]}"
    boot = _bootstrap(client, slug=slug, email=f"owner@{slug}.example")
    token = str(boot["access_token"])
    matter = _create_matter(client, token, "AISH03-1")
    matter_id = str(matter["id"])

    with get_session_factory()() as session:
        company = session.get(Company, str(boot["company"]["id"]))
        assert company is not None
        today = company_today(company)

    yesterday = (today - timedelta(days=1)).isoformat()
    earlier = (today - timedelta(days=5)).isoformat()
    tomorrow = (today + timedelta(days=1)).isoformat()

    # Creation with past due_on -> 422
    past_create = client.post(
        f"/api/matters/{matter_id}/tasks",
        headers=auth_headers(token),
        json={"title": "Backdated filing task", "due_on": yesterday, "priority": "high"},
    )
    assert past_create.status_code == 422
    assert "Task due date cannot be in the past" in past_create.text

    # Creation with today -> 200
    today_create = client.post(
        f"/api/matters/{matter_id}/tasks",
        headers=auth_headers(token),
        json={"title": "Due today task", "due_on": today.isoformat(), "priority": "medium"},
    )
    assert today_create.status_code == 200, today_create.text
    task_id = str(today_create.json()["id"])

    # Updating due_on to a past date via both task routes -> 422
    patch_past = client.patch(
        f"/api/matters/{matter_id}/tasks/{task_id}",
        headers=auth_headers(token),
        json={"due_on": yesterday},
    )
    assert patch_past.status_code == 422
    assert "Task due date cannot be in the past" in patch_past.text

    manage_past = client.patch(
        f"/api/matters/{matter_id}/tasks/{task_id}/manage",
        headers=auth_headers(token),
        json={"due_on": yesterday},
    )
    assert manage_past.status_code == 422
    assert "Task due date cannot be in the past" in manage_past.text

    # Seed an already-overdue task directly in DB (simulating time passing)
    with get_session_factory()() as session:
        overdue = MatterTask(
            company_id=str(boot["company"]["id"]),
            matter_id=matter_id,
            created_by_membership_id=str(boot["membership"]["id"]),
            owner_membership_id=str(boot["membership"]["id"]),
            title="Existing overdue task",
            due_on=today - timedelta(days=3),
            status=MatterTaskStatus.TODO,
            priority="high",
        )
        session.add(overdue)
        session.commit()
        overdue_id = overdue.id
        overdue_due = overdue.due_on.isoformat()

    # Editing title/status of an already-overdue task still succeeds!
    edit_status = client.patch(
        f"/api/matters/{matter_id}/tasks/{overdue_id}",
        headers=auth_headers(token),
        json={"status": "in_progress", "priority": "urgent"},
    )
    assert edit_status.status_code == 200, edit_status.text
    assert edit_status.json()["status"] == "in_progress"

    # Re-sending unchanged past due_on alongside title edit via /manage also succeeds!
    edit_same_due = client.patch(
        f"/api/matters/{matter_id}/tasks/{overdue_id}/manage",
        headers=auth_headers(token),
        json={"title": "Updated overdue title", "due_on": overdue_due},
    )
    assert edit_same_due.status_code == 200, edit_same_due.text

    # Changing overdue task's due_on to a DIFFERENT past date -> 422
    change_to_other_past = client.patch(
        f"/api/matters/{matter_id}/tasks/{overdue_id}/manage",
        headers=auth_headers(token),
        json={"due_on": earlier},
    )
    assert change_to_other_past.status_code == 422

    # Pushing overdue task's due_on to a future date -> 200
    push_future = client.patch(
        f"/api/matters/{matter_id}/tasks/{overdue_id}/manage",
        headers=auth_headers(token),
        json={"due_on": tomorrow},
    )
    assert push_future.status_code == 200, push_future.text


# ---------------------------------------------------------------------------
# 6. AISH-04 (BUG-004): Automated Overdue Task Reassignment to Admin
# ---------------------------------------------------------------------------


def test_aish04_overdue_task_auto_reassigned_to_admin_and_scheduler(
    client: TestClient,
    capsys: pytest.CaptureFixture[str],
) -> None:
    slug = f"aish04-{uuid4().hex[:6]}"
    boot = _bootstrap(client, slug=slug, email=f"owner@{slug}.example")
    owner_token = str(boot["access_token"])
    owner_mid = str(boot["membership"]["id"])
    company_id = str(boot["company"]["id"])

    admin_mid, _admin_token = _invite_user(
        client,
        owner_token=owner_token,
        slug=slug,
        email=f"admin@{slug}.example",
        full_name="Firm Admin",
        role="admin",
    )
    emp1_mid, _emp1_token = _invite_user(
        client,
        owner_token=owner_token,
        slug=slug,
        email=f"emp1@{slug}.example",
        full_name="Junior Associate One",
        role="member",
    )
    emp2_mid, emp2_token = _invite_user(
        client,
        owner_token=owner_token,
        slug=slug,
        email=f"emp2@{slug}.example",
        full_name="Junior Associate Two",
        role="member",
    )

    matter1 = _create_matter(client, owner_token, "AISH04-M1")
    matter2 = _create_matter(client, owner_token, "AISH04-M2")
    m1_id = str(matter1["id"])
    m2_id = str(matter2["id"])

    with get_session_factory()() as session:
        company = session.get(Company, company_id)
        assert company is not None
        today = company_today(company)
        past = today - timedelta(days=2)

        # (1) Employee-created overdue task assigned to another employee -> earliest active Admin
        t_emp = MatterTask(
            company_id=company_id,
            matter_id=m1_id,
            created_by_membership_id=emp1_mid,
            owner_membership_id=emp2_mid,
            title="Employee created overdue task",
            due_on=past,
            status=MatterTaskStatus.TODO,
            priority="high",
        )
        # (2) Owner-created overdue task assigned to employee -> creator Owner (priority a)
        t_owner_created = MatterTask(
            company_id=company_id,
            matter_id=m1_id,
            created_by_membership_id=owner_mid,
            owner_membership_id=emp1_mid,
            title="Owner created overdue task",
            due_on=past,
            status=MatterTaskStatus.IN_PROGRESS,
            priority="urgent",
        )
        # (3) Source-backed overdue task with created_by=None -> earliest active Admin
        t_source = MatterTask(
            company_id=company_id,
            matter_id=m1_id,
            created_by_membership_id=None,
            owner_membership_id=emp2_mid,
            title="Signal generated overdue task",
            due_on=past,
            status=MatterTaskStatus.TODO,
            priority="medium",
        )
        # (4) Completed overdue task -> MUST NEVER be reassigned
        t_completed = MatterTask(
            company_id=company_id,
            matter_id=m1_id,
            created_by_membership_id=emp1_mid,
            owner_membership_id=emp2_mid,
            title="Completed overdue task",
            due_on=past,
            status=MatterTaskStatus.COMPLETED,
            priority="medium",
        )
        # (5) Already owned by active Admin -> NOT reassigned again
        t_already_admin = MatterTask(
            company_id=company_id,
            matter_id=m1_id,
            created_by_membership_id=owner_mid,
            owner_membership_id=admin_mid,
            title="Already admin owned task",
            due_on=past,
            status=MatterTaskStatus.TODO,
            priority="low",
        )
        # (6) Separate matter for scheduled batch job test
        t_batch = MatterTask(
            company_id=company_id,
            matter_id=m2_id,
            created_by_membership_id=emp1_mid,
            owner_membership_id=emp2_mid,
            title="Batch worker overdue task",
            due_on=past,
            status=MatterTaskStatus.TODO,
            priority="high",
        )
        session.add_all(
            [t_emp, t_owner_created, t_source, t_completed, t_already_admin, t_batch]
        )
        court_order = MatterCourtOrder(
            matter_id=m1_id,
            order_date=past,
            title="Directions order",
            summary="File reply affidavit",
            source="manual",
        )
        session.add(court_order)
        session.flush()
        session.add(
            MatterProceedingSignal(
                company_id=company_id,
                matter_id=m1_id,
                court_order_id=court_order.id,
                generated_task_id=t_source.id,
                signal_type=MatterProceedingSignalType.COMPLIANCE_DIRECTION,
                signal_text="File reply affidavit",
                action_required="File reply",
                due_on=past,
                confidence_label=MatterProceedingConfidence.HIGH,
                source_snippet="File reply affidavit within two weeks.",
                review_status=MatterProceedingReviewStatus.REVIEW_REQUIRED,
                extraction_method="deterministic",
                parser_version="v1",
                source_hash="h1",
                dedupe_key=f"sig-{uuid4().hex[:8]}",
            )
        )
        session.commit()
        ids = {
            "emp": t_emp.id,
            "owner_created": t_owner_created.id,
            "source": t_source.id,
            "completed": t_completed.id,
            "already_admin": t_already_admin.id,
            "batch": t_batch.id,
        }

    # Standard GET /api/matters/{m1_id}/tasks triggers overdue Admin reassignment!
    listed = client.get(
        f"/api/matters/{m1_id}/tasks",
        headers=auth_headers(emp2_token),
    )
    assert listed.status_code == 200, listed.text
    by_id = {row["id"]: row for row in listed.json()["tasks"]}
    assert by_id[ids["emp"]]["owner_membership_id"] == admin_mid
    assert by_id[ids["owner_created"]]["owner_membership_id"] == owner_mid
    assert by_id[ids["source"]]["owner_membership_id"] == admin_mid
    assert by_id[ids["completed"]]["owner_membership_id"] == emp2_mid
    assert by_id[ids["already_admin"]]["owner_membership_id"] == admin_mid

    with get_session_factory()() as session:
        audit_target_ids = set(
            session.scalars(
                select(AuditEvent.target_id).where(
                    AuditEvent.company_id == company_id,
                    AuditEvent.action == "matter_task.auto_reassigned_on_due_date",
                )
            )
        )
        assert audit_target_ids == {ids["emp"], ids["owner_created"], ids["source"]}
        activities = list(
            session.scalars(
                select(MatterActivity).where(
                    MatterActivity.matter_id == m1_id,
                    MatterActivity.event_type == "task_auto_reassigned",
                )
            )
        )
        assert len(activities) == 3

        # Verify raiseload safety: no lazy load on matter.company
        company_obj = session.scalar(
            select(Company).options(raiseload("*")).where(Company.id == company_id)
        )
        assert company_obj is not None
        assert (
            reconcile_overdue_task_assignments(
                session,
                company=company_obj,
                matter_id=m1_id,
                today=today,
            )
            == []
        )

    # Scheduler dry_run MUST NOT mutate m2_id batch task
    from caseops_api.scripts import send_hearing_reminders

    rc_dry = send_hearing_reminders.run(mode="dry_run", limit=50)
    assert rc_dry == 0
    dry_report = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert dry_report["overdue_task_reassignment"] == {"mode": "dry_run", "reassigned": 0}
    with get_session_factory()() as session:
        t_batch_row = session.get(MatterTask, ids["batch"])
        assert t_batch_row is not None and t_batch_row.owner_membership_id == emp2_mid

    # Scheduler auto mode reassigns m2_id overdue task to active Admin!
    rc_auto = send_hearing_reminders.run(mode="auto", limit=50)
    assert rc_auto == 0
    auto_report = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert auto_report["overdue_task_reassignment"]["reassigned"] >= 1
    with get_session_factory()() as session:
        t_batch_row = session.get(MatterTask, ids["batch"])
        assert t_batch_row is not None and t_batch_row.owner_membership_id == admin_mid

    # Subsequent batch call is idempotent (0 reassigned)
    with get_session_factory()() as session:
        assert reconcile_all_overdue_tasks(session, limit=50) == 0


# ---------------------------------------------------------------------------
# 7. AISH-05 (BUG-005): Lock Completed, Cancelled & Past Hearings Against Edits
# ---------------------------------------------------------------------------


def test_aish05_completed_cancelled_and_past_hearings_cannot_be_edited(
    client: TestClient,
) -> None:
    slug = f"aish05-{uuid4().hex[:6]}"
    boot = _bootstrap(client, slug=slug, email=f"owner@{slug}.example")
    token = str(boot["access_token"])
    matter = _create_matter(client, token, "AISH05-1")
    matter_id = str(matter["id"])
    company_id = str(boot["company"]["id"])

    with get_session_factory()() as session:
        company = session.get(Company, company_id)
        assert company is not None
        today = company_today(company)

    future_date = (today + timedelta(days=7)).isoformat()
    created = client.post(
        f"/api/matters/{matter_id}/hearings",
        headers=auth_headers(token),
        json={
            "hearing_on": future_date,
            "forum_name": "Delhi High Court, Court 2",
            "purpose": "Interim application arguments",
        },
    )
    assert created.status_code == 200, created.text
    h_completed_id = str(created.json()["id"])

    # Future scheduled hearing is editable
    ok_edit = client.patch(
        f"/api/matters/{matter_id}/hearings/{h_completed_id}/details",
        headers=auth_headers(token),
        json={"purpose": "Revised interim arguments"},
    )
    assert ok_edit.status_code == 200, ok_edit.text

    # Mark completed -> editing details must return 409 Conflict
    completed = client.post(
        f"/api/matters/{matter_id}/hearings/{h_completed_id}/complete",
        headers=auth_headers(token),
        json={"outcome_summary": "Heard and reserved."},
    )
    assert completed.status_code == 200, completed.text
    edit_completed = client.patch(
        f"/api/matters/{matter_id}/hearings/{h_completed_id}/details",
        headers=auth_headers(token),
        json={"purpose": "Attempting post-completion tamper"},
    )
    assert edit_completed.status_code == 409
    assert (
        edit_completed.json()["detail"]
        == "Completed hearings are closed records and cannot be edited."
    )

    # Cancelled hearing & past-dated scheduled hearing -> 409 Conflict
    with get_session_factory()() as session:
        h_cancelled = MatterHearing(
            company_id=company_id,
            matter_id=matter_id,
            hearing_on=today + timedelta(days=5),
            forum_name="Delhi High Court",
            purpose="Cancelled listing",
            status=MatterHearingStatus.CANCELLED,
        )
        h_past = MatterHearing(
            company_id=company_id,
            matter_id=matter_id,
            hearing_on=today - timedelta(days=2),
            forum_name="Delhi High Court",
            purpose="Past date listing",
            status=MatterHearingStatus.SCHEDULED,
        )
        session.add_all([h_cancelled, h_past])
        session.commit()
        h_cancelled_id = h_cancelled.id
        h_past_id = h_past.id

    for locked_id in (h_cancelled_id, h_past_id):
        res = client.patch(
            f"/api/matters/{matter_id}/hearings/{locked_id}/details",
            headers=auth_headers(token),
            json={"purpose": "Trying to edit closed hearing"},
        )
        assert res.status_code == 409
        assert res.json()["detail"] == "Completed hearings are closed records and cannot be edited."
