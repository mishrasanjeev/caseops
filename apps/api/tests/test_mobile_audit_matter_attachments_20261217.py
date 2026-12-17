"""Regression tests for mobile audit matter attachment, preview, and workspace fixes."""

from __future__ import annotations

import hashlib
import io
from uuid import uuid4

import pytest
from docx import Document
from fastapi.testclient import TestClient

from caseops_api.db.models import Company, CompanyMembership, MatterAttachment, User
from caseops_api.db.session import get_session_factory
from caseops_api.services import file_security
from caseops_api.services import matters as matter_services
from caseops_api.services.session_context import SessionContext
from tests.test_auth_company import auth_headers

_CANONICAL_DOCX_MIME = (
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
)


def _bootstrap_and_create_matter(
    client: TestClient, prefix: str
) -> tuple[dict[str, object], dict[str, str], str]:
    slug = f"{prefix}-{uuid4().hex[:8]}"
    boot = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"{prefix.title()} Legal",
            "company_slug": slug,
            "company_type": "law_firm",
            "owner_full_name": f"{prefix.title()} Owner",
            "owner_email": f"owner@{slug}.example",
            "owner_password": "MobileAuditPassword123!",
        },
    )
    assert boot.status_code == 200, boot.text
    payload = boot.json()
    headers = auth_headers(str(payload["access_token"]))
    matter = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "title": "Mobile Audit Matter",
            "matter_code": f"MA-{uuid4().hex[:6].upper()}",
            "practice_area": "Civil",
            "forum_level": "high_court",
        },
    )
    assert matter.status_code == 200, matter.text
    return payload, headers, str(matter.json()["id"])


def _build_large_table_docx(cell_count: int = 80, chunks_per_cell: int = 125) -> bytes:
    """Build a valid DOCX with >500,000 table characters and low ZIP compression ratio."""
    doc = Document()
    doc.add_paragraph("Opening paragraph")
    table = doc.add_table(rows=cell_count, cols=1)
    for row_index, row in enumerate(table.rows):
        row.cells[0].text = "".join(
            hashlib.sha256(f"row-{row_index}-chunk-{chunk_index}".encode()).hexdigest()
            for chunk_index in range(chunks_per_cell)
        )
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def test_matter_workspace_and_docx_preview_emit_private_cache_headers_and_bound_tables(
    client: TestClient,
) -> None:
    boot, headers, matter_id = _bootstrap_and_create_matter(client, "mob-audit-prev")

    workspace = client.get(f"/api/matters/{matter_id}/workspace", headers=headers)
    assert workspace.status_code == 200, workspace.text
    assert workspace.headers["cache-control"] == "private, no-store, max-age=0"
    assert workspace.headers["pragma"] == "no-cache"
    assert workspace.headers["x-content-type-options"] == "nosniff"

    docx_bytes = _build_large_table_docx()
    uploaded = client.post(
        f"/api/matters/{matter_id}/attachments",
        headers=headers,
        files={"file": ("tables.docx", docx_bytes, _CANONICAL_DOCX_MIME)},
    )
    assert uploaded.status_code == 200, uploaded.text
    attachment_id = str(uploaded.json()["id"])

    # Simulate an older stored attachment row whose MIME was persisted as
    # application/octet-stream or application/zip.
    factory = get_session_factory()
    with factory() as session:
        row = session.get(MatterAttachment, attachment_id)
        assert row is not None
        row.content_type = "application/octet-stream"
        session.commit()

    preview = client.get(
        f"/api/matters/{matter_id}/attachments/{attachment_id}/preview",
        headers=headers,
    )
    assert preview.status_code == 200, preview.text
    assert preview.headers["cache-control"] == "private, no-store, max-age=0"
    assert preview.headers["pragma"] == "no-cache"
    assert preview.headers["x-content-type-options"] == "nosniff"
    body = preview.json()
    assert body["content_type"] == _CANONICAL_DOCX_MIME
    total_chars = sum(len(p) for p in body["paragraphs"]) + sum(
        len(cell) for row in body["table_rows"] for cell in row
    )
    assert total_chars <= 500_000
    assert total_chars >= 490_000

    # Verify the service layer enforces the identical 500,000-char bound and MIME.
    company_id = str(boot["company"]["id"])
    user_id = str(boot["user"]["id"])
    membership_id = str(boot["membership"]["id"])
    with factory() as session:
        row = session.get(MatterAttachment, attachment_id)
        assert row is not None
        row.content_type = "application/zip"
        session.commit()
        company = session.get(Company, company_id)
        user = session.get(User, user_id)
        membership = session.get(CompanyMembership, membership_id)
        assert company is not None and user is not None and membership is not None
        context = SessionContext(company=company, user=user, membership=membership)
        svc_preview = matter_services.get_matter_attachment_preview(
            session,
            context=context,
            matter_id=matter_id,
            attachment_id=attachment_id,
        )
        assert svc_preview.content_type == _CANONICAL_DOCX_MIME
        svc_total = sum(len(p) for p in svc_preview.paragraphs) + sum(
            len(cell) for r in svc_preview.table_rows for cell in r
        )
        assert svc_total <= 500_000


def test_txt_attachment_download_normalizes_octet_stream_to_text_plain(
    client: TestClient,
) -> None:
    _, headers, matter_id = _bootstrap_and_create_matter(client, "mob-audit-txt")
    uploaded = client.post(
        f"/api/matters/{matter_id}/attachments",
        headers=headers,
        files={"file": ("notes.txt", b"Plain witness notes.\n", "text/plain")},
    )
    assert uploaded.status_code == 200, uploaded.text
    attachment_id = str(uploaded.json()["id"])

    factory = get_session_factory()
    with factory() as session:
        row = session.get(MatterAttachment, attachment_id)
        assert row is not None
        row.content_type = "application/octet-stream"
        session.commit()

    downloaded = client.get(
        f"/api/matters/{matter_id}/attachments/{attachment_id}/download",
        headers=headers,
    )
    assert downloaded.status_code == 200, downloaded.text
    assert downloaded.headers["content-type"].lower().startswith("text/plain")
    assert downloaded.content == b"Plain witness notes.\n"


def test_create_matter_attachment_passes_effective_max_upload_bytes_to_verify_upload(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _, headers, matter_id = _bootstrap_and_create_matter(client, "mob-audit-cap")
    seen_max_bytes: list[int | None] = []
    real_verify = file_security.verify_upload

    def _spy_verify_upload(*, filename: str, content_type: str | None, stream, max_bytes=None):
        seen_max_bytes.append(max_bytes)
        return real_verify(
            filename=filename,
            content_type=content_type,
            stream=stream,
            max_bytes=max_bytes,
        )

    monkeypatch.setattr(file_security, "verify_upload", _spy_verify_upload)
    monkeypatch.setattr(file_security, "effective_max_upload_bytes", lambda: 12345)

    uploaded = client.post(
        f"/api/matters/{matter_id}/attachments",
        headers=headers,
        files={"file": ("small.txt", b"hello", "text/plain")},
    )
    assert uploaded.status_code == 200, uploaded.text
    assert seen_max_bytes == [12345]

    oversized = client.post(
        f"/api/matters/{matter_id}/attachments",
        headers=headers,
        files={"file": ("too-big.txt", b"x" * 12346, "text/plain")},
    )
    assert oversized.status_code == 413, oversized.text
