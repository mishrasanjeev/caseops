"""Wave 1 Track 2: release DB transactions before file/GCS/ClamAV/OAuth/HTTP I/O."""

from __future__ import annotations

import io
import zipfile
from collections.abc import AsyncGenerator
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from docx import Document
from fastapi import HTTPException
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import event, select
from sqlalchemy.dialects import postgresql

from caseops_api.api.routes import matters as matter_routes
from caseops_api.db.models import (
    AuditEvent,
    AuditExportJob,
    AuditExportJobStatus,
    Company,
    CompanyMembership,
    Contract,
    ContractAttachment,
    IpPortfolioExportJob,
    MatterAttachment,
    MatterAttachmentRendition,
    Statute,
    StatuteSection,
    StatuteSourceVersion,
    User,
)
from caseops_api.db.session import (
    CaseOpsSession,
    _statement_acquires_row_lock,
    get_db_session,
    get_engine,
    get_session_factory,
)
from caseops_api.services import (
    audit_exports,
    client_kyc_documents,
    contracts,
    document_branding,
    document_renditions,
    filing_bundle,
    google_workspace,
    ip_portfolio_workflow,
    notices,
    statute_source_governance,
    virus_scan,
)
from caseops_api.services.document_storage import (
    persist_workspace_attachment,
    resolve_storage_path,
)
from caseops_api.services.session_context import SessionContext
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_drafting_studio import (
    _create_draft,
    _create_matter,
    _generate,
    _seed_attachment,
    _seed_authority,
)

_MINIMAL_PDF = (
    b"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n"
    b"2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n"
    b"3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n"
    b"trailer<</Root 1 0 R>>\n%%EOF\n"
)


def _session_context(
    session: CaseOpsSession, *, company_id: str, membership_id: str
) -> SessionContext:
    company = session.get(Company, company_id)
    membership = session.get(CompanyMembership, membership_id)
    assert company is not None and membership is not None
    user = session.get(User, membership.user_id)
    assert user is not None
    return SessionContext(company=company, user=user, membership=membership)


def _compile_pg(statement) -> str:
    return str(statement.compile(dialect=postgresql.dialect())).upper()


def _bootstrap_unique(client: TestClient, prefix: str) -> dict[str, object]:
    slug = f"{prefix}-{uuid4().hex[:8]}"
    resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"{prefix.title()} Legal",
            "company_slug": slug,
            "company_type": "law_firm",
            "owner_full_name": f"{prefix.title()} Owner",
            "owner_email": f"owner@{slug}.example",
            "owner_password": "Wave1Password123!",
        },
    )
    assert resp.status_code == 200, resp.text
    payload = resp.json()
    payload["_slug"] = slug
    return payload


def _create_contract(client: TestClient, headers: dict[str, str], code: str) -> str:
    resp = client.post(
        "/api/contracts/",
        headers=headers,
        json={
            "title": f"Contract {code}",
            "contract_code": code,
            "contract_type": "MSA",
            "counterparty_name": "Counterparty Pvt Ltd",
        },
    )
    assert resp.status_code == 200, resp.text
    return str(resp.json()["id"])


def _make_docx_bytes(text: str = "Wave 1 DOCX preview paragraph.") -> bytes:
    doc = Document()
    doc.add_paragraph(text)
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def _make_png_bytes(width: int = 240, height: int = 120) -> bytes:
    image = Image.new("RGB", (width, height), (20, 60, 120))
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    return buf.getvalue()


# --------------------------------------------------------------------------- #
# 1. Contract attachment upload: tx-free ClamAV & storage + orphan cleanup
# --------------------------------------------------------------------------- #


def test_contract_attachment_upload_releases_tx_during_clamav_and_storage(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = _bootstrap_unique(client, "w1-contract-up")
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    contract_id = _create_contract(client, headers, "W1-CTR-001")

    observed: dict[str, object] = {}
    pre_io_writes_or_locks: list[str] = []
    real_persist = contracts.persist_contract_attachment
    real_scan = virus_scan.reject_if_infected

    factory = get_session_factory()
    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        engine = get_engine()

        def _track_sql(_conn, statement, _multi, _params, _opts) -> None:
            if "in_tx_during_persist" not in observed:
                compiled = _compile_pg(statement)
                if (
                    _statement_acquires_row_lock(statement)
                    or compiled.lstrip().startswith(("INSERT", "UPDATE", "DELETE"))
                ):
                    pre_io_writes_or_locks.append(compiled)

        def _spy_scan(path: Path, *, filename: str) -> None:
            observed["in_tx_during_clamav"] = session.in_transaction()
            real_scan(path, filename=filename)

        def _spy_persist(**kwargs):
            observed["in_tx_during_persist"] = session.in_transaction()
            return real_persist(**kwargs)

        monkeypatch.setattr(virus_scan, "reject_if_infected", _spy_scan)
        monkeypatch.setattr(contracts, "persist_contract_attachment", _spy_persist)

        event.listen(engine, "before_execute", _track_sql)
        try:
            record, job_id = contracts.create_contract_attachment(
                session,
                context=ctx,
                contract_id=contract_id,
                filename="agreement.pdf",
                content_type="application/pdf",
                stream=io.BytesIO(_MINIMAL_PDF),
            )
        finally:
            event.remove(engine, "before_execute", _track_sql)

    assert observed["in_tx_during_persist"] is False
    assert observed["in_tx_during_clamav"] is False
    assert pre_io_writes_or_locks == [], f"Unexpected pre-I/O write/lock: {pre_io_writes_or_locks}"
    assert record.id
    assert job_id


def test_contract_attachment_upload_cleans_up_orphan_blob_on_phase2_contract_deletion(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = _bootstrap_unique(client, "w1-contract-orphan")
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    contract_id = _create_contract(client, headers, "W1-CTR-ORPHAN")

    stored_keys: list[str] = []
    deleted_keys: list[str] = []
    real_persist = contracts.persist_contract_attachment
    real_delete = contracts.delete_stored_document

    def _persist_then_delete_contract(**kwargs):
        stored = real_persist(**kwargs)
        stored_keys.append(stored.storage_key)
        assert resolve_storage_path(stored.storage_key).exists()
        with get_session_factory()() as other:
            row = other.get(Contract, contract_id)
            assert row is not None
            other.delete(row)
            other.commit()
        return stored

    def _spy_delete(storage_key: str) -> None:
        deleted_keys.append(storage_key)
        real_delete(storage_key)

    monkeypatch.setattr(contracts, "persist_contract_attachment", _persist_then_delete_contract)
    monkeypatch.setattr(contracts, "delete_stored_document", _spy_delete)

    with get_session_factory()() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        with pytest.raises(HTTPException) as exc:
            contracts.create_contract_attachment(
                session,
                context=ctx,
                contract_id=contract_id,
                filename="orphan-check.pdf",
                content_type="application/pdf",
                stream=io.BytesIO(_MINIMAL_PDF),
            )

    assert exc.value.status_code == 404
    assert len(stored_keys) == 1
    assert deleted_keys == stored_keys
    assert not resolve_storage_path(stored_keys[0]).exists()
    with get_session_factory()() as verify:
        rows = list(
            verify.scalars(
                select(ContractAttachment).where(ContractAttachment.contract_id == contract_id)
            )
        )
        assert rows == []


def test_contract_attachment_upload_cleans_up_orphan_blob_on_phase2_actor_revocation(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = _bootstrap_unique(client, "w1-contract-revoke")
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    contract_id = _create_contract(client, headers, "W1-CTR-REVOKE")

    stored_keys: list[str] = []
    deleted_keys: list[str] = []
    real_persist = contracts.persist_contract_attachment
    real_delete = contracts.delete_stored_document

    def _persist_then_revoke_actor(**kwargs):
        stored = real_persist(**kwargs)
        stored_keys.append(stored.storage_key)
        with get_session_factory()() as other:
            member = other.get(CompanyMembership, membership_id)
            assert member is not None
            member.is_active = False
            other.commit()
        return stored

    def _spy_delete(storage_key: str) -> None:
        deleted_keys.append(storage_key)
        real_delete(storage_key)

    monkeypatch.setattr(contracts, "persist_contract_attachment", _persist_then_revoke_actor)
    monkeypatch.setattr(contracts, "delete_stored_document", _spy_delete)

    with get_session_factory()() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        with pytest.raises(HTTPException) as exc:
            contracts.create_contract_attachment(
                session,
                context=ctx,
                contract_id=contract_id,
                filename="revoked-actor.pdf",
                content_type="application/pdf",
                stream=io.BytesIO(_MINIMAL_PDF),
            )

    assert exc.value.status_code == 403
    assert len(stored_keys) == 1
    assert deleted_keys == stored_keys
    assert not resolve_storage_path(stored_keys[0]).exists()


# --------------------------------------------------------------------------- #
# 2. Release read-only DB transactions before resolve_storage_path downloads
# --------------------------------------------------------------------------- #


def test_contract_attachment_download_releases_tx_before_resolve_storage_path(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = _bootstrap_unique(client, "w1-contract-dl")
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    contract_id = _create_contract(client, headers, "W1-CTR-DL")

    upload = client.post(
        f"/api/contracts/{contract_id}/attachments",
        headers=headers,
        files={"file": ("signed.pdf", _MINIMAL_PDF, "application/pdf")},
    )
    assert upload.status_code == 200, upload.text
    attachment_id = str(upload.json()["id"])

    tx_states: list[bool] = []
    real_resolve = contracts.resolve_storage_path

    with get_session_factory()() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)

        def _spy_resolve(key: str) -> Path:
            tx_states.append(session.in_transaction())
            return real_resolve(key)

        monkeypatch.setattr(contracts, "resolve_storage_path", _spy_resolve)
        att, path = contracts.get_contract_attachment_download(
            session,
            context=ctx,
            contract_id=contract_id,
            attachment_id=attachment_id,
        )
        assert Path(path).exists()
        assert att.id == attachment_id

    assert tx_states == [False]


def test_notice_download_releases_tx_before_resolve_storage_path(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = _bootstrap_unique(client, "w1-notice-dl")
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])

    created = client.post(
        "/api/notices/",
        headers=headers,
        json={
            "direction": "received",
            "subject": "Tax demand notice",
            "type": "Legal notice",
            "received_on": "2026-12-01",
        },
    )
    assert created.status_code == 201, created.text
    notice = created.json()
    notice_id = str(notice["id"])

    uploaded = client.post(
        f"/api/notices/{notice_id}/file",
        headers=headers,
        data={"expected_updated_at": str(notice["updated_at"])},
        files={"file": ("demand-notice.pdf", _MINIMAL_PDF, "application/pdf")},
    )
    assert uploaded.status_code == 200, uploaded.text

    tx_states: list[bool] = []
    real_resolve = notices.resolve_storage_path

    with get_session_factory()() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)

        def _spy_resolve(key: str) -> Path:
            tx_states.append(session.in_transaction())
            return real_resolve(key)

        monkeypatch.setattr(notices, "resolve_storage_path", _spy_resolve)
        storage_path, filename, content_type = notices.get_notice_download(
            session,
            context=ctx,
            notice_id=notice_id,
        )
        assert session.in_transaction() is False
        assert Path(storage_path).exists()
        assert filename == "demand-notice.pdf"
        assert content_type == "application/pdf"

    assert tx_states == [False]


def test_filing_bundle_releases_tx_before_all_resolve_storage_path_calls(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    matter_id = _create_matter(client, token, "W1-BUNDLE-TX")
    _seed_authority(neutral_citation="2024 SCC OnLine SC 2091")
    draft = _create_draft(client, token, matter_id)
    _generate(client, token, matter_id, draft["id"])

    for idx, fname in enumerate(("exhibit-1.pdf", "exhibit-2.pdf"), start=1):
        att_id = _seed_attachment(
            matter_id, extracted_text=f"exhibit {idx}", original_filename=fname
        )
        with get_session_factory()() as seed_sess:
            att_row = seed_sess.get(MatterAttachment, att_id)
            assert att_row is not None
            path = resolve_storage_path(att_row.storage_key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(_MINIMAL_PDF)

    tx_states: list[bool] = []
    real_resolve = filing_bundle.resolve_storage_path

    with get_session_factory()() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)

        def _spy_resolve(key: str) -> Path:
            tx_states.append(session.in_transaction())
            return real_resolve(key)

        monkeypatch.setattr(filing_bundle, "resolve_storage_path", _spy_resolve)
        result = filing_bundle.render_filing_bundle(
            session,
            context=ctx,
            matter_id=matter_id,
            draft_id=str(draft["id"]),
        )
        assert session.in_transaction() is False

    assert tx_states == [False, False]
    assert result.exhibit_count == 2
    with zipfile.ZipFile(io.BytesIO(result.zip_bytes)) as zf:
        names = zf.namelist()
        assert "00-index.pdf" in names
        assert any(name.startswith("04-exhibits/01-") for name in names)
        assert any(name.startswith("04-exhibits/02-") for name in names)


def test_audit_export_download_releases_tx_before_resolve_storage_path(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = _bootstrap_unique(client, "w1-audit-exp")
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])

    stored = persist_workspace_attachment(
        company_id=company_id,
        workspace_id="audit-exports",
        attachment_id=str(uuid4()),
        filename="audit-test.jsonl",
        stream=io.BytesIO(b'{"action":"test.event"}\n'),
        namespace="exports",
    )
    with get_session_factory()() as seed_sess:
        job = AuditExportJob(
            company_id=company_id,
            requested_by_membership_id=membership_id,
            status=AuditExportJobStatus.COMPLETED,
            format="jsonl",
            storage_key=stored.storage_key,
            size_bytes=stored.size_bytes,
            row_count=1,
            completed_at=datetime.now(UTC),
        )
        seed_sess.add(job)
        seed_sess.commit()
        job_id = job.id

    tx_states: list[bool] = []
    real_resolve = audit_exports.resolve_storage_path

    with get_session_factory()() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        loaded_job = audit_exports.get_export_job(session, context=ctx, job_id=job_id)
        assert session.in_transaction() is True

        def _spy_resolve(key: str) -> Path:
            tx_states.append(session.in_transaction())
            return real_resolve(key)

        monkeypatch.setattr(audit_exports, "resolve_storage_path", _spy_resolve)
        body = b"".join(audit_exports.read_export_bytes(loaded_job))
        assert session.in_transaction() is False

    assert tx_states == [False]
    assert body == b'{"action":"test.event"}\n'


def test_document_branding_reads_release_tx_before_resolve_storage_path(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = _bootstrap_unique(client, "w1-branding-dl")
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    png_bytes = _make_png_bytes()

    for kind in ("logo", "signature"):
        up = client.put(
            f"/api/admin/document-branding/{kind}",
            headers=headers,
            files={"file": (f"{kind}.png", png_bytes, "image/png")},
        )
        assert up.status_code == 200, up.text

    tx_states_bytes: list[bool] = []
    tx_states_load: list[bool] = []
    real_resolve = document_branding.resolve_storage_path

    with get_session_factory()() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)

        def _spy_bytes(key: str) -> Path:
            tx_states_bytes.append(session.in_transaction())
            return real_resolve(key)

        monkeypatch.setattr(document_branding, "resolve_storage_path", _spy_bytes)
        logo_bytes = document_branding.branding_image_bytes(session, context=ctx, kind="logo")
        assert session.in_transaction() is False
        assert logo_bytes.startswith(b"\x89PNG")

    with get_session_factory()() as session:
        def _spy_load(key: str) -> Path:
            tx_states_load.append(session.in_transaction())
            return real_resolve(key)

        monkeypatch.setattr(document_branding, "resolve_storage_path", _spy_load)
        branding = document_branding.load_firm_branding(session, company_id)
        assert session.in_transaction() is False
        assert branding.logo_png is not None and branding.logo_png.startswith(b"\x89PNG")
        assert branding.signature_png is not None and branding.signature_png.startswith(b"\x89PNG")

    assert tx_states_bytes == [False]
    assert tx_states_load == [False, False]


def test_matter_attachment_download_preview_and_bulk_release_tx_before_resolve_storage_path(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = _bootstrap_unique(client, "w1-matter-dl")
    headers = auth_headers(str(boot["access_token"]))
    matter_resp = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "title": "Matter Download Tx",
            "matter_code": "W1-MAT-DL",
            "practice_area": "Civil",
            "forum_level": "high_court",
        },
    )
    assert matter_resp.status_code == 200, matter_resp.text
    matter_id = str(matter_resp.json()["id"])

    pdf_up = client.post(
        f"/api/matters/{matter_id}/attachments",
        headers=headers,
        files={"file": ("order.pdf", _MINIMAL_PDF, "application/pdf")},
    )
    assert pdf_up.status_code == 200, pdf_up.text
    pdf_att_id = str(pdf_up.json()["id"])

    docx_bytes = _make_docx_bytes("Matter preview text for Wave 1.")
    docx_mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    docx_up = client.post(
        f"/api/matters/{matter_id}/attachments",
        headers=headers,
        files={"file": ("pleading.docx", docx_bytes, docx_mime)},
    )
    assert docx_up.status_code == 200, docx_up.text
    docx_att_id = str(docx_up.json()["id"])

    active_sessions: list[CaseOpsSession] = []
    real_resolve = matter_routes.resolve_storage_path
    tx_states: dict[str, list[bool]] = {"download": [], "preview": [], "bulk": []}
    current_mode = "download"

    async def _capturing_db_session() -> AsyncGenerator[CaseOpsSession]:
        factory = get_session_factory()
        session = factory()
        active_sessions.append(session)
        try:
            yield session
        finally:
            session.close()

    def _spy_resolve(key: str) -> Path:
        assert active_sessions
        tx_states[current_mode].append(active_sessions[-1].in_transaction())
        return real_resolve(key)

    monkeypatch.setattr(matter_routes, "resolve_storage_path", _spy_resolve)
    client.app.dependency_overrides[get_db_session] = _capturing_db_session
    try:
        current_mode = "download"
        dl_resp = client.get(
            f"/api/matters/{matter_id}/attachments/{pdf_att_id}/download",
            headers=headers,
        )
        assert dl_resp.status_code == 200, dl_resp.text
        assert dl_resp.content == _MINIMAL_PDF

        current_mode = "preview"
        prev_resp = client.get(
            f"/api/matters/{matter_id}/attachments/{docx_att_id}/preview",
            headers=headers,
        )
        assert prev_resp.status_code == 200, prev_resp.text
        assert "Matter preview text for Wave 1." in prev_resp.json()["paragraphs"]

        current_mode = "bulk"
        bulk_resp = client.get(
            f"/api/matters/{matter_id}/attachments/bulk-download",
            params=[("attachment_ids", pdf_att_id), ("attachment_ids", docx_att_id)],
            headers=headers,
        )
        assert bulk_resp.status_code == 200, bulk_resp.text
        assert bulk_resp.headers["x-caseops-attachment-count"] == "2"
    finally:
        client.app.dependency_overrides.pop(get_db_session, None)

    assert tx_states["download"] == [False]
    assert tx_states["preview"] == [False]
    assert tx_states["bulk"] == [False, False]


def test_rendition_portfolio_and_kyc_downloads_release_tx_before_resolve_storage_path(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = _bootstrap_unique(client, "w1-extra-dl")
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])

    # 1) Document rendition download
    matter_resp = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "title": "Rendition Matter",
            "matter_code": "W1-REND-DL",
            "practice_area": "Civil",
            "forum_level": "high_court",
        },
    )
    assert matter_resp.status_code == 200, matter_resp.text
    matter_id = str(matter_resp.json()["id"])
    att_resp = client.post(
        f"/api/matters/{matter_id}/attachments",
        headers=headers,
        files={"file": ("vernacular.pdf", _MINIMAL_PDF, "application/pdf")},
    )
    assert att_resp.status_code == 200, att_resp.text
    att_id = str(att_resp.json()["id"])
    stored_rendition = persist_workspace_attachment(
        company_id=company_id,
        workspace_id=matter_id,
        attachment_id=str(uuid4()),
        filename="translated.pdf",
        stream=io.BytesIO(_MINIMAL_PDF),
        namespace="renditions",
    )
    with get_session_factory()() as seed_sess:
        ocr_rendition = MatterAttachmentRendition(
            company_id=company_id,
            matter_id=matter_id,
            attachment_id=att_id,
            kind="ocr",
            source_language="hi",
            version=1,
            status="ocr_completed",
            source_sha256="a" * 64,
            pages_json="[]",
            requested_by_membership_id=membership_id,
        )
        seed_sess.add(ocr_rendition)
        seed_sess.flush()
        rendition = MatterAttachmentRendition(
            company_id=company_id,
            matter_id=matter_id,
            attachment_id=att_id,
            source_rendition_id=ocr_rendition.id,
            kind="translation",
            source_language="hi",
            target_language="en",
            version=1,
            status="translation_completed",
            source_sha256="a" * 64,
            output_storage_key=stored_rendition.storage_key,
            pages_json="[]",
            requested_by_membership_id=membership_id,
        )
        seed_sess.add(rendition)
        seed_sess.commit()
        rendition_id = rendition.id

    rendition_tx: list[bool] = []
    real_rendition_resolve = document_renditions.resolve_storage_path
    with get_session_factory()() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        def _spy_rendition(key: str) -> Path:
            rendition_tx.append(session.in_transaction())
            return real_rendition_resolve(key)

        monkeypatch.setattr(document_renditions, "resolve_storage_path", _spy_rendition)
        dl = document_renditions.get_rendition_download(
            session,
            context=ctx,
            matter_id=matter_id,
            attachment_id=att_id,
            rendition_id=rendition_id,
        )
        assert dl.path is not None and Path(dl.path).exists()
        assert session.in_transaction() is False
    assert rendition_tx == [False]

    # 2) IP portfolio export download
    stored_export = persist_workspace_attachment(
        company_id=company_id,
        workspace_id="ip-portfolio",
        attachment_id=str(uuid4()),
        filename="portfolio.csv",
        stream=io.BytesIO(b"mark,class\nASTER,42\n"),
        namespace="exports",
    )
    with get_session_factory()() as seed_sess:
        export_job = IpPortfolioExportJob(
            company_id=company_id,
            requested_by_membership_id=membership_id,
            status="completed",
            filters_json={},
            columns_json=["mark", "class"],
            storage_key=stored_export.storage_key,
            row_count=1,
            size_bytes=stored_export.size_bytes,
            completed_at=datetime.now(UTC),
        )
        seed_sess.add(export_job)
        seed_sess.commit()
        export_job_id = export_job.id

    portfolio_tx: list[bool] = []
    real_portfolio_resolve = ip_portfolio_workflow.resolve_storage_path
    with get_session_factory()() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        def _spy_portfolio(key: str) -> Path:
            portfolio_tx.append(session.in_transaction())
            return real_portfolio_resolve(key)

        monkeypatch.setattr(ip_portfolio_workflow, "resolve_storage_path", _spy_portfolio)
        _row, chunks = ip_portfolio_workflow.read_portfolio_export(
            session, context=ctx, job_id=export_job_id
        )
        assert session.in_transaction() is False
        assert b"".join(chunks) == b"mark,class\nASTER,42\n"
    assert portfolio_tx == [False]

    # 3) Client KYC document download
    client_resp = client.post(
        "/api/clients/",
        headers=headers,
        json={"name": "KYC Tx Client", "client_type": "corporate"},
    )
    assert client_resp.status_code == 200, client_resp.text
    client_id = str(client_resp.json()["id"])
    kyc_up = client.post(
        f"/api/clients/{client_id}/kyc/documents",
        headers=headers,
        data={"document_type": "pan"},
        files={"file": ("pan.pdf", _MINIMAL_PDF, "application/pdf")},
    )
    assert kyc_up.status_code in (200, 201), kyc_up.text
    kyc_doc_id = str(kyc_up.json()["id"])

    kyc_tx: list[bool] = []
    real_kyc_resolve = client_kyc_documents.resolve_storage_path
    with get_session_factory()() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        monkeypatch.setattr(
            client_kyc_documents,
            "resolve_storage_path",
            lambda key: (kyc_tx.append(session.in_transaction()), real_kyc_resolve(key))[1],
        )
        _doc, path, media_type, disposition = client_kyc_documents.get_client_kyc_document_download(
            session,
            context=ctx,
            client_id=client_id,
            document_id=kyc_doc_id,
            inline=False,
        )
        assert session.in_transaction() is False
        assert Path(path).exists()
        assert media_type == "application/pdf"
        assert disposition == "attachment"
    assert kyc_tx == [False]


# --------------------------------------------------------------------------- #
# 3. Google Workspace OAuth refresh releases read-only unlocked tx before HTTP
# --------------------------------------------------------------------------- #


def test_google_workspace_token_refresh_releases_tx_before_http_and_preserves_caller_writes(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = _bootstrap_unique(client, "w1-gws-oauth")
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])

    config_resp = client.patch(
        "/api/admin/google-workspace-configuration",
        headers=headers,
        json={
            "client_id": "w1-google-client-id",
            "client_secret": "w1-google-client-secret",
            "calendar_redirect_uri": (
                "https://app.caseops.in/api/calendar/connections/google-calendar/callback"
            ),
            "gmail_redirect_uri": "https://app.caseops.in/api/mailbox/gmail/callback",
            "drive_redirect_uri": "https://app.caseops.in/api/drive/google/callback",
            "scopes": [
                "openid",
                "email",
                "https://www.googleapis.com/auth/calendar.events",
                "https://www.googleapis.com/auth/drive.readonly",
                "https://www.googleapis.com/auth/gmail.readonly",
            ],
            "oauth_consent_model_approved": True,
            "scopes_approved": True,
            "enabled": True,
            "calendar_enabled": True,
            "gmail_enabled": True,
            "drive_enabled": True,
        },
    )
    assert config_resp.status_code == 200, config_resp.text

    tx_during_post: list[bool] = []
    with get_session_factory()() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        assert session.in_transaction() is True

        def _fake_post(url: str, **kwargs: object) -> httpx.Response:
            tx_during_post.append(session.in_transaction())
            return httpx.Response(
                200,
                request=httpx.Request("POST", url),
                json={"access_token": "w1-fresh-access", "expires_in": 3600},
            )

        monkeypatch.setattr(httpx, "post", _fake_post)
        refreshed = google_workspace.refresh_google_workspace_access_token(
            session,
            context=ctx,
            connector="drive",
            token_payload={"access_token": "old", "refresh_token": "keep-refresh"},
        )
        assert session.in_transaction() is False

    assert tx_during_post == [False]
    assert refreshed["access_token"] == "w1-fresh-access"
    assert refreshed["refresh_token"] == "keep-refresh"

    # When caller owns uncommitted writes, refresh must NOT roll them back.
    tx_during_dirty_post: list[bool] = []
    with get_session_factory()() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        session.add(
            AuditEvent(
                company_id=company_id,
                actor_type="system",
                actor_label="w1-dirty-guard",
                action="w1.caller.uncommitted_write",
                target_type="company",
                target_id=company_id,
                result="success",
                created_at=datetime.now(UTC),
            )
        )
        session.flush()

        def _fake_dirty_post(url: str, **kwargs: object) -> httpx.Response:
            tx_during_dirty_post.append(session.in_transaction())
            return httpx.Response(
                200,
                request=httpx.Request("POST", url),
                json={"access_token": "w1-dirty-safe-access", "expires_in": 3600},
            )

        monkeypatch.setattr(httpx, "post", _fake_dirty_post)
        refreshed_dirty = google_workspace.refresh_google_workspace_access_token(
            session,
            context=ctx,
            connector="gmail",
            token_payload={"access_token": "old", "refresh_token": "keep-refresh"},
        )
        assert refreshed_dirty["access_token"] == "w1-dirty-safe-access"
        session.commit()

    assert tx_during_dirty_post == [True]
    with get_session_factory()() as verify:
        saved = verify.scalar(
            select(AuditEvent).where(
                AuditEvent.company_id == company_id,
                AuditEvent.action == "w1.caller.uncommitted_write",
            )
        )
        assert saved is not None


# --------------------------------------------------------------------------- #
# 4. Statute source governance external HTTP probes (two-phase, zero pre-locks)
# --------------------------------------------------------------------------- #


def _seed_statute_section() -> str:
    statute_id = f"w1-statute-{uuid4().hex[:8]}"
    with get_session_factory()() as session:
        statute = Statute(
            id=statute_id,
            short_name="Wave1 Act",
            long_name="Wave 1 Governance Act, 2026",
            enacted_year=2026,
            source_url=f"https://indiacode.gov.in/handle/123456789/{statute_id}",
        )
        section = StatuteSection(
            statute_id=statute.id,
            section_number="14",
            section_label="Two-phase probe",
            section_text="Initial unverified text.",
            section_text_source="seed_catalog",
            section_text_fetched_at=datetime.now(UTC),
            source_publisher="India Code",
            verification_status="unverified",
            source_status="official",
            source_locator_type="section_deep_link",
            section_url=f"https://indiacode.gov.in/show-data?actid={statute_id}&orderno=14",
            source_version=1,
            is_provisional=True,
        )
        session.add_all([statute, section])
        session.commit()
        return section.id


def _create_second_admin(client: TestClient, boot: dict[str, object]) -> tuple[str, str]:
    token = str(boot["access_token"])
    slug = str(boot["_slug"])
    email = f"reviewer-{uuid4().hex[:8]}@{slug}.example"
    created = client.post(
        "/api/companies/current/users",
        headers=auth_headers(token),
        json={
            "full_name": "Wave 1 Reviewer",
            "email": email,
            "password": "ReviewerPass123!",
            "role": "admin",
        },
    )
    assert created.status_code == 200, created.text
    return str(created.json()["membership_id"]), email


def test_decide_statute_source_version_two_phase_probe_and_conflict_guard(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = _bootstrap_unique(client, "w1-statute-dec")
    company_id = str(boot["company"]["id"])
    proposer_id = str(boot["membership"]["id"])
    reviewer_id, _ = _create_second_admin(client, boot)
    section_id = _seed_statute_section()

    with get_session_factory()() as session:
        proposer_ctx = _session_context(session, company_id=company_id, membership_id=proposer_id)
        proposal = statute_source_governance.propose_statute_source_version(
            session,
            context=proposer_ctx,
            section_id=section_id,
            expected_source_version=1,
            candidate_text=(
                "Section 14. Official enacted provision verified through two-phase review."
            ),
            source_url="https://indiacode.gov.in/show-data?actid=w1-approve&orderno=14",
            source_publisher="India Code",
            issuing_body="Legislative Department",
            source_category="consolidated_statute",
            source_status="official",
            legal_status="enacted",
            source_locator_type="section_deep_link",
            exact_source_version="2026-12-10",
            retrieved_at=datetime.now(UTC),
            publication_date=None,
            effective_from=None,
            effective_to=None,
            amendment_metadata={},
            source_policy={},
        )
        proposal_id = proposal.id

    observed: dict[str, object] = {}
    pre_probe_locks: list[str] = []

    with get_session_factory()() as session:
        reviewer_ctx = _session_context(session, company_id=company_id, membership_id=reviewer_id)
        engine = get_engine()

        def _track_lock(_conn, statement, _multi, _params, _opts) -> None:
            if "in_tx_during_probe" not in observed and _statement_acquires_row_lock(statement):
                pre_probe_locks.append(_compile_pg(statement))

        def _spy_probe(**kwargs):
            observed["in_tx_during_probe"] = session.in_transaction()
            return ("available", None)

        monkeypatch.setattr(statute_source_governance, "probe_statute_source", _spy_probe)
        event.listen(engine, "before_execute", _track_lock)
        try:
            approved = statute_source_governance.decide_statute_source_version(
                session,
                context=reviewer_ctx,
                proposal_id=proposal_id,
                expected_source_version=1,
                decision="approve",
                reason="Verified text against official gazette.",
            )
        finally:
            event.remove(engine, "before_execute", _track_lock)

    assert observed["in_tx_during_probe"] is False
    assert pre_probe_locks == [], f"Held row lock before HTTP probe: {pre_probe_locks}"
    assert approved.status == "approved"

    # Concurrent version bump during probe must fail Phase 2 with 409.
    section_id_2 = _seed_statute_section()
    with get_session_factory()() as session:
        proposer_ctx = _session_context(session, company_id=company_id, membership_id=proposer_id)
        proposal_2 = statute_source_governance.propose_statute_source_version(
            session,
            context=proposer_ctx,
            section_id=section_id_2,
            expected_source_version=1,
            candidate_text="Section 14. Second candidate subject to concurrent version bump.",
            source_url="https://indiacode.gov.in/show-data?actid=w1-race&orderno=14",
            source_publisher="India Code",
            issuing_body="Legislative Department",
            source_category="consolidated_statute",
            source_status="official",
            legal_status="enacted",
            source_locator_type="section_deep_link",
            exact_source_version="2026-12-10",
            retrieved_at=datetime.now(UTC),
            publication_date=None,
            effective_from=None,
            effective_to=None,
            amendment_metadata={},
            source_policy={},
        )
        proposal_2_id = proposal_2.id

    with get_session_factory()() as session:
        reviewer_ctx = _session_context(session, company_id=company_id, membership_id=reviewer_id)

        def _probe_with_concurrent_bump(**kwargs):
            assert session.in_transaction() is False
            with get_session_factory()() as other:
                sec = other.get(StatuteSection, section_id_2)
                assert sec is not None
                sec.source_version += 1
                other.commit()
            return ("available", None)

        monkeypatch.setattr(
            statute_source_governance, "probe_statute_source", _probe_with_concurrent_bump
        )
        with pytest.raises(HTTPException) as exc:
            statute_source_governance.decide_statute_source_version(
                session,
                context=reviewer_ctx,
                proposal_id=proposal_2_id,
                expected_source_version=1,
                decision="approve",
                reason="Concurrent race check during external probe.",
            )

    assert exc.value.status_code == 409
    with get_session_factory()() as verify:
        row = verify.get(StatuteSourceVersion, proposal_2_id)
        assert row is not None and row.status == "pending"


def test_check_statute_section_link_two_phase_probe_and_stale_version_guard(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = _bootstrap_unique(client, "w1-statute-lnk")
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    section_id = _seed_statute_section()

    observed: dict[str, object] = {}
    pre_probe_locks: list[str] = []

    with get_session_factory()() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        engine = get_engine()

        def _track_lock(_conn, statement, _multi, _params, _opts) -> None:
            if "in_tx_during_probe" not in observed and _statement_acquires_row_lock(statement):
                pre_probe_locks.append(_compile_pg(statement))

        def _spy_probe(**kwargs):
            observed["in_tx_during_probe"] = session.in_transaction()
            return ("available", None)

        monkeypatch.setattr(statute_source_governance, "probe_statute_source", _spy_probe)
        event.listen(engine, "before_execute", _track_lock)
        try:
            checked = statute_source_governance.check_statute_section_link(
                session,
                context=ctx,
                section_id=section_id,
            )
        finally:
            event.remove(engine, "before_execute", _track_lock)

    assert observed["in_tx_during_probe"] is False
    assert pre_probe_locks == [], f"Held row lock before link probe: {pre_probe_locks}"
    assert checked.link_health_status == "available"

    # Concurrent source_version update during link probe must fail with 409.
    with get_session_factory()() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)

        def _probe_with_version_bump(**kwargs):
            assert session.in_transaction() is False
            with get_session_factory()() as other:
                sec = other.get(StatuteSection, section_id)
                assert sec is not None
                sec.source_version += 1
                other.commit()
            return ("missing", "http_404")

        monkeypatch.setattr(
            statute_source_governance, "probe_statute_source", _probe_with_version_bump
        )
        with pytest.raises(HTTPException) as exc:
            statute_source_governance.check_statute_section_link(
                session,
                context=ctx,
                section_id=section_id,
            )

    assert exc.value.status_code == 409
    with get_session_factory()() as verify:
        sec = verify.get(StatuteSection, section_id)
        assert sec is not None
        assert sec.link_health_status == "available"
