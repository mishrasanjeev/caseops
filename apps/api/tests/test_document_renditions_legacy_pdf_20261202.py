"""BUG-001 (Ram, 2026-12-02): translated PDFs stored before the markup fix.

A translation finished before the fix kept its translated text (with raw
``<table>``/``<td>`` markup) and a stored PDF that prints those tags. Such a
version cannot be translated again (completed versions are not retried), and a
new translation costs money. Downloading it must therefore give a clean PDF
drawn from the stored translation: tables as tables, no tags, no provider call
and no charge. A translation made after the fix keeps serving its stored file
byte for byte.
"""

from __future__ import annotations

import json

from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.document_rendition_models import MatterAttachmentRendition
from caseops_api.db.models import AuditEvent, BillingUsageEvent
from caseops_api.db.session import get_session_factory
from caseops_api.services.document_storage import resolve_storage_path
from tests.pdf_legibility import assert_legible
from tests.test_auth_company import auth_headers
from tests.test_document_renditions_20261123 import (
    _base,
    _latest,
    _pdf,
    _setup,
    _start,
    _upload,
    _verify_costs,
    _versions,
    providers,  # noqa: F401 (pytest fixture)
)
from tests.test_document_renditions_tables_20261202 import (
    TABLE_HTML,
    TAG,
    _store_pages,
    _stored_pages,
    _table_archive,
)
from tests.test_pdf_unicode_fidelity_20261104 import compact, extracted

LEGACY_TRANSLATED = (
    "<table><tr><th>HI[Particulars]</th><th>HI[Amount]</th></tr>"
    "<tr><td>HI[Court fee]</td><td>1,000</td></tr></table>"
)


def _translated(client: TestClient, providers, code: str):  # noqa: F811
    sarvam, google = providers
    _verify_costs()
    _, token, matter_id = _setup(client, code)
    attachment_id = _upload(client, token, matter_id, "scan.pdf", _pdf([None]))
    _table_archive(sarvam)
    google.transform = lambda text: f"HI[{text}]"
    assert _start(client, token, matter_id, attachment_id, "en", "hi").status_code == 202
    translation = _latest(_versions(client, token, matter_id, attachment_id), "translation")
    assert translation["status"] == "translation_completed"
    return token, matter_id, attachment_id, translation["id"], google


def _downloads(rendition_id: str) -> list[dict]:
    with get_session_factory()() as session:
        rows = session.scalars(
            select(AuditEvent).where(
                AuditEvent.action == "matter_attachment.translation_downloaded",
                AuditEvent.target_id == rendition_id,
            ).order_by(AuditEvent.created_at.asc())
        ).all()
        return [json.loads(row.metadata_json or "{}") for row in rows]


def test_pre_fix_translation_downloads_as_a_clean_pdf_without_a_provider_call(
    client: TestClient, providers,  # noqa: F811
) -> None:
    token, matter_id, attachment_id, rendition_id, google = _translated(
        client, providers, "OCR-LEGACY-PDF"
    )
    # Put the version back in the shape a pre-fix translation stored: markup
    # in the stored text and a stored PDF that printed the tags.
    pages = _stored_pages(rendition_id)
    paragraphs = pages[0]["paragraphs"]
    table = next(item for item in paragraphs if item.get("kind") == "table")
    for key in ("source_table", "translated_table", "table_header"):
        table.pop(key, None)
    table["source"] = TABLE_HTML
    table["translated"] = LEGACY_TRANSLATED
    _store_pages(rendition_id, pages)
    with get_session_factory()() as session:
        row = session.get(MatterAttachmentRendition, rendition_id)
        assert row is not None
        stored = resolve_storage_path(row.output_storage_key)
        stored_bytes = stored.read_bytes()
    with get_session_factory()() as session:
        usage_before = len(session.scalars(select(BillingUsageEvent)).all())
    requests_before = len(google.requests)

    response = client.get(
        f"{_base(matter_id, attachment_id)}/{rendition_id}/download", headers=auth_headers(token)
    )
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["content-disposition"].startswith("attachment;")
    assert response.headers["cache-control"] == "private, no-store, max-age=0"
    text = extracted(response.content)
    for value in ("HI[Particulars]", "HI[Court fee]", "1,000"):
        assert compact(value) in compact(text), value
    assert not TAG.search(text), text
    assert_legible(response.content)

    # Redrawn from stored text only: no provider call, no charge, file untouched.
    assert len(google.requests) == requests_before
    with get_session_factory()() as session:
        assert len(session.scalars(select(BillingUsageEvent)).all()) == usage_before
    assert stored.read_bytes() == stored_bytes
    assert _downloads(rendition_id)[-1]["redrawn_from_stored_translation"] is True


def test_post_fix_translation_serves_its_stored_pdf_unchanged(
    client: TestClient, providers,  # noqa: F811
) -> None:
    token, matter_id, attachment_id, rendition_id, _ = _translated(
        client, providers, "OCR-CLEAN-PDF"
    )
    with get_session_factory()() as session:
        row = session.get(MatterAttachmentRendition, rendition_id)
        assert row is not None
        stored_bytes = resolve_storage_path(row.output_storage_key).read_bytes()
    response = client.get(
        f"{_base(matter_id, attachment_id)}/{rendition_id}/download", headers=auth_headers(token)
    )
    assert response.status_code == 200, response.text
    assert response.content == stored_bytes
    assert _downloads(rendition_id)[-1]["redrawn_from_stored_translation"] is False
