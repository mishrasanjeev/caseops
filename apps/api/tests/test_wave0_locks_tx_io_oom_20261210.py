"""Wave 0 regression tests: authority OOM, tx-across-I/O, billing locks, Company NO KEY UPDATE."""

from __future__ import annotations

import json
from datetime import date
from types import SimpleNamespace

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import event, select
from sqlalchemy.dialects import postgresql

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuthorityDocument,
    BillingCheckoutSession,
    BillingCheckoutStatus,
    BillingPaymentOrder,
    BillingPaymentOrderStatus,
    Communication,
    CommunicationStatus,
    Company,
    CompanyMembership,
    Contract,
    DocumentProcessingStatus,
    Draft,
    DraftStatus,
    DraftVersion,
    HearingPack,
    Matter,
    MatterAttachment,
    MatterAttachmentChunk,
    MatterStatus,
    User,
)
from caseops_api.db.session import (
    CaseOpsSession,
    _statement_acquires_row_lock,
    get_engine,
    get_session_factory,
)
from caseops_api.schemas.email_templates import EmailSendRequest
from caseops_api.schemas.matter_file_qa import MatterFileQARequest
from caseops_api.schemas.saas_billing import BillingCheckoutRequest
from caseops_api.services import (
    access_reviews,
    ai_token_governance,
    authorities,
    communications,
    contract_ai_phase,
    data_disposition,
    drafting,
    hearing_packs,
    indian_kanoon,
    ip_portfolio_workflow,
    matter_access,
    matter_file_qa,
    matter_summary,
    qa_manual_ip_entitlement,
    saas_billing,
)
from caseops_api.services.llm import LLMCompletion
from caseops_api.services.pine_labs import PineLabsCreatePaymentLinkResult
from caseops_api.services.session_context import SessionContext
from tests.test_auth_company import auth_headers, bootstrap_company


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


def _create_matter_via_api(client: TestClient, headers: dict[str, str], code: str) -> str:
    resp = client.post(
        "/api/matters",
        headers=headers,
        json={
            "matter_code": code,
            "title": f"Matter {code}",
            "practice_area": "Civil",
            "forum_level": "high_court",
            "client_name": "Acme Corp",
            "next_hearing_on": "2026-12-20",
        },
    )
    assert resp.status_code == 200, resp.text
    return str(resp.json()["id"])


def _dispose_matter_in_separate_session(matter_id: str) -> None:
    with get_session_factory()() as other:
        row = other.get(Matter, matter_id)
        assert row is not None
        row.status = MatterStatus.DISPOSED
        row.is_active = False
        row.lifecycle_version += 1
        other.commit()


def _dispose_and_reopen_matter_in_separate_session(matter_id: str) -> None:
    with get_session_factory()() as other:
        row = other.get(Matter, matter_id)
        assert row is not None
        # Simulates a dispose (+1) followed by reopen (+1) leaving the matter
        # operational again under a newer lifecycle generation.
        row.status = MatterStatus.ACTIVE
        row.is_active = True
        row.lifecycle_version += 2
        other.commit()


# --------------------------------------------------------------------------- #
# 1. Authority citation index bounded query (no full-corpus SELECT / document_text)
# --------------------------------------------------------------------------- #


def test_rebuild_authority_citations_skips_db_query_when_no_candidates(client: TestClient) -> None:
    factory = get_session_factory()
    with factory() as session:
        filler = AuthorityDocument(
            canonical_key="w0-oom-filler-1",
            source="indian_kanoon",
            adapter_name="test",
            court_name="Supreme Court of India",
            forum_level="supreme_court",
            document_type="judgment",
            title="Filler Judgment Without Matching Ref",
            case_reference="W.P.(C) 999/2020",
            decision_date=date(2020, 5, 1),
            summary="Plain summary.",
            document_text="LARGE_BODY_" * 500,
        )
        plain_doc = AuthorityDocument(
            canonical_key="w0-oom-plain-1",
            source="indian_kanoon",
            adapter_name="test",
            court_name="Delhi High Court",
            forum_level="high_court",
            document_type="judgment",
            title="Order With Zero Citations",
            case_reference="CS(COMM) 12/2026",
            decision_date=date(2026, 1, 10),
            summary="No other case numbers appear here.",
            document_text="This order cites no external case numbers at all.",
        )
        session.add_all([filler, plain_doc])
        session.commit()

        sql_statements: list[str] = []

        def _capture(_conn, _cursor, statement, _params, _ctx, _many) -> None:
            sql_statements.append(statement)

        engine = get_engine()
        event.listen(engine, "before_cursor_execute", _capture)
        try:
            authorities._rebuild_authority_citations(session, documents=[plain_doc])
        finally:
            event.remove(engine, "before_cursor_execute", _capture)

        assert plain_doc.outgoing_citations == []
        authority_selects = [
            sql for sql in sql_statements if "authority_documents" in sql.lower()
        ]
        assert authority_selects == [], f"Unexpected corpus scan: {authority_selects}"


def test_rebuild_authority_citations_queries_only_candidates_without_document_text(
    client: TestClient,
) -> None:
    factory = get_session_factory()
    with factory() as session:
        unrelated = [
            AuthorityDocument(
                canonical_key=f"w0-oom-unrelated-{i}",
                source="indian_kanoon",
                adapter_name="test",
                court_name="Bombay High Court",
                forum_level="high_court",
                document_type="judgment",
                title=f"Unrelated Dispute {i}",
                case_reference=f"FA {8000 + i}/2019",
                decision_date=date(2019, 1, 1),
                summary="Unrelated summary",
                document_text=f"UNRELATED_GIANT_BODY_{i}_" * 200,
            )
            for i in range(5)
        ]
        older_target = AuthorityDocument(
            canonical_key="w0-oom-target-old",
            source="indian_kanoon",
            adapter_name="test",
            court_name="Delhi High Court",
            forum_level="high_court",
            document_type="judgment",
            title="Alpha v. Beta",
            case_reference="W.P.(C) No. 00456 of 2023",
            decision_date=date(2023, 3, 1),
            summary="Older order",
            document_text="OLDER_GIANT_TEXT_" * 200,
        )
        newer_target = AuthorityDocument(
            canonical_key="w0-oom-target-new",
            source="indian_kanoon",
            adapter_name="test",
            court_name="Delhi High Court",
            forum_level="high_court",
            document_type="judgment",
            title="Alpha v. Beta (Final)",
            case_reference="W.P.(C) 456/2023",
            decision_date=date(2023, 9, 15),
            summary="Newer final judgment",
            document_text="NEWER_GIANT_TEXT_" * 200,
        )
        title_target = AuthorityDocument(
            canonical_key="w0-oom-title-target",
            source="indian_kanoon",
            adapter_name="test",
            court_name="Supreme Court of India",
            forum_level="supreme_court",
            document_type="judgment",
            title="Gamma v. Union (CRL.A. 789-2022)",
            case_reference=None,
            decision_date=date(2022, 11, 10),
            summary="Matched through title",
            document_text="TITLE_TARGET_GIANT_TEXT_" * 200,
        )
        citing_doc = AuthorityDocument(
            canonical_key="w0-oom-citing",
            source="indian_kanoon",
            adapter_name="test",
            court_name="Delhi High Court",
            forum_level="high_court",
            document_type="judgment",
            title="Delta v. State",
            case_reference="W.P.(C) 101/2026",
            decision_date=date(2026, 2, 1),
            summary="Cites two precedents",
            document_text=(
                "Held in W.P.(C) 456/2023; see also in CRL.A. 789/2022. "
                "Disposed in W.P.(C) 101/2026."
            ),
        )
        session.add_all([*unrelated, older_target, newer_target, title_target, citing_doc])
        session.commit()
        newer_id = newer_target.id
        title_target_id = title_target.id
        citing_id = citing_doc.id

    with factory() as fresh:
        citing = fresh.get(AuthorityDocument, citing_id)
        assert citing is not None
        sql_statements: list[str] = []

        def _capture(_conn, _cursor, statement, _params, _ctx, _many) -> None:
            sql_statements.append(statement)

        engine = get_engine()
        event.listen(engine, "before_cursor_execute", _capture)
        try:
            authorities._rebuild_authority_citations(fresh, documents=[citing])
        finally:
            event.remove(engine, "before_cursor_execute", _capture)

        doc_selects = [
            sql
            for sql in sql_statements
            if "from authority_documents" in sql.lower()
        ]
        assert doc_selects, "Expected a bounded candidate query on authority_documents"
        for sql in doc_selects:
            lowered = sql.lower()
            assert "where" in lowered, f"Unbounded query without WHERE: {sql}"
            assert "limit" in lowered, f"Unbounded query without LIMIT: {sql}"
            assert "document_text" not in lowered, f"Loaded document_text unnecessarily: {sql}"

        resolved = {
            c.normalized_reference: c.cited_authority_document_id
            for c in citing.outgoing_citations
        }
        assert resolved.get("wpc4562023") == newer_id
        assert resolved.get("crla7892022") == title_target_id
        assert "wpc1012026" not in resolved

        # Confirm resolved rows did NOT hydrate document_text into RAM.
        index = authorities._build_authority_resolution_index(
            fresh,
            citation_candidates=[("W.P.(C) 456/2023", "wpc4562023")],
        )
        assert "wpc4562023" in index
        assert "document_text" not in index["wpc4562023"].__dict__


# --------------------------------------------------------------------------- #
# 2. Release DB transaction & no pre-I/O Matter FOR UPDATE across external I/O
# --------------------------------------------------------------------------- #


def test_draft_generation_releases_tx_during_llm_and_blocks_concurrent_disposal_and_finalization(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    matter_id = _create_matter_via_api(client, headers, "W0-DRAFT-TX")

    created = client.post(
        f"/api/matters/{matter_id}/drafts",
        headers=headers,
        json={"title": "Wave 0 Bail Application", "draft_type": "brief"},
    )
    assert created.status_code == 200, created.text
    draft_id = str(created.json()["id"])

    observed: dict[str, object] = {}
    pre_provider_locks: list[str] = []

    class _InspectingProvider:
        name = "mock"
        model = "w0-draft-stub"

        def __init__(self, session: CaseOpsSession, on_call=None) -> None:
            self._session = session
            self._on_call = on_call

        def generate(self, *, messages, temperature=0.1, max_tokens=2048) -> LLMCompletion:
            observed["in_tx_during_llm"] = self._session.in_transaction()
            if self._on_call is not None:
                self._on_call()
            return LLMCompletion(
                provider="mock",
                model="w0-draft-stub",
                text=json.dumps(
                    {
                        "body": "IN THE HIGH COURT OF DELHI\n\nApplication submitted for review.",
                        "citations": [],
                        "summary": "Draft generated cleanly.",
                    }
                ),
                prompt_tokens=20,
                completion_tokens=40,
                latency_ms=5,
            )

    factory = get_session_factory()
    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        engine = get_engine()

        def _track_lock(_conn, statement, _multi, _params, _opts) -> None:
            if "in_tx_during_llm" not in observed and _statement_acquires_row_lock(statement):
                pre_provider_locks.append(_compile_pg(statement))

        event.listen(engine, "before_execute", _track_lock)
        try:
            draft = drafting.generate_draft_version(
                session,
                context=ctx,
                matter_id=matter_id,
                draft_id=draft_id,
                provider=_InspectingProvider(session),
            )
        finally:
            event.remove(engine, "before_execute", _track_lock)
        assert observed["in_tx_during_llm"] is False
        assert pre_provider_locks == [], f"Held row lock before LLM: {pre_provider_locks}"
        assert draft.current_version_id is not None

    # Concurrent finalization during LLM call must fail with 409 on Phase 2 re-check.
    def _finalize_elsewhere() -> None:
        with factory() as other:
            row = other.get(Draft, draft_id)
            assert row is not None
            row.status = DraftStatus.FINALIZED
            other.commit()

    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        with pytest.raises(HTTPException) as exc:
            drafting.generate_draft_version(
                session,
                context=ctx,
                matter_id=matter_id,
                draft_id=draft_id,
                provider=_InspectingProvider(session, on_call=_finalize_elsewhere),
            )
        assert exc.value.status_code == 409
        assert "finalized" in str(exc.value.detail).lower()

    # Reset status and test concurrent disposal during LLM call.
    with factory() as reset_sess:
        row = reset_sess.get(Draft, draft_id)
        assert row is not None
        row.status = DraftStatus.DRAFT
        reset_sess.commit()

    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        with pytest.raises(HTTPException) as exc:
            drafting.generate_draft_version(
                session,
                context=ctx,
                matter_id=matter_id,
                draft_id=draft_id,
                provider=_InspectingProvider(
                    session,
                    on_call=lambda: _dispose_matter_in_separate_session(matter_id),
                ),
            )
        assert exc.value.status_code == 409
        assert "disposed" in str(exc.value.detail).lower()

    with factory() as check:
        versions = list(
            check.scalars(select(DraftVersion).where(DraftVersion.draft_id == draft_id))
        )
        assert len(versions) == 1


def test_hearing_pack_releases_tx_during_llm_and_blocks_concurrent_disposal(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    matter_id = _create_matter_via_api(client, headers, "W0-HP-TX")

    observed: dict[str, object] = {}
    pre_provider_locks: list[str] = []

    class _StubPackProvider:
        name = "mock"
        model = "w0-pack-stub"

        def __init__(self, session: CaseOpsSession, *, dispose: bool = False) -> None:
            self._session = session
            self._dispose = dispose

        def generate(self, *, messages, temperature=0.1, max_tokens=2048) -> LLMCompletion:
            observed["in_tx"] = self._session.in_transaction()
            if self._dispose:
                _dispose_matter_in_separate_session(matter_id)
            return LLMCompletion(
                provider="mock",
                model="w0-pack-stub",
                text=json.dumps(
                    {
                        "summary": "Brief hearing summary.",
                        "items": [
                            {
                                "item_type": "oral_point",
                                "title": "Primary issue",
                                "body": "Present procedural chronology.",
                                "rank": 1,
                                "source_ref": None,
                            }
                        ],
                    }
                ),
                prompt_tokens=15,
                completion_tokens=30,
                latency_ms=4,
            )

    factory = get_session_factory()
    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        engine = get_engine()

        def _track_lock(_conn, statement, _multi, _params, _opts) -> None:
            if "in_tx" not in observed and _statement_acquires_row_lock(statement):
                pre_provider_locks.append(_compile_pg(statement))

        event.listen(engine, "before_execute", _track_lock)
        try:
            pack = hearing_packs.generate_hearing_pack(
                session,
                context=ctx,
                matter_id=matter_id,
                provider=_StubPackProvider(session),
            )
        finally:
            event.remove(engine, "before_execute", _track_lock)
        assert observed["in_tx"] is False
        assert pre_provider_locks == [], f"Held row lock before LLM: {pre_provider_locks}"
        assert pack.id

    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        with pytest.raises(HTTPException) as exc:
            hearing_packs.generate_hearing_pack(
                session,
                context=ctx,
                matter_id=matter_id,
                provider=_StubPackProvider(session, dispose=True),
            )
        assert exc.value.status_code == 409
        assert "disposed" in str(exc.value.detail).lower()

    with factory() as check:
        packs = list(check.scalars(select(HearingPack).where(HearingPack.matter_id == matter_id)))
        assert len(packs) == 1


def test_send_matter_email_releases_tx_and_records_receipt_on_concurrent_disposal(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    matter_id = _create_matter_via_api(client, headers, "W0-MAIL-TX")

    tmpl_resp = client.post(
        "/api/admin/email-templates",
        headers=headers,
        json={
            "name": "Wave 0 Hearing Notice",
            "kind": "general",
            "subject_template": "Update for {{matter_code}}",
            "body_template": "Dear {{client_name}}, matter {{matter_code}} update.",
            "variables": [],
        },
    )
    assert tmpl_resp.status_code == 200, tmpl_resp.text
    template_id = str(tmpl_resp.json()["id"])

    preview_resp = client.post(
        f"/api/matters/{matter_id}/communications/preview-email",
        headers=headers,
        json={
            "template_id": template_id,
            "recipient_email": "client@example.com",
            "recipient_name": "Acme Corp",
        },
    )
    assert preview_resp.status_code == 200, preview_resp.text
    preview_token = str(preview_resp.json()["preview_token"])

    monkeypatch.setenv("CASEOPS_SENDGRID_API_KEY", "w0-offline-key")
    monkeypatch.setenv("CASEOPS_SENDGRID_SENDER_EMAIL", "noreply@example.com")
    get_settings.cache_clear()

    observed: dict[str, object] = {}
    pre_send_locks: list[str] = []

    factory = get_session_factory()
    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        engine = get_engine()

        def _track_lock(_conn, statement, _multi, _params, _opts) -> None:
            if "in_tx_during_send" not in observed and _statement_acquires_row_lock(statement):
                pre_send_locks.append(_compile_pg(statement))

        def _fake_sendgrid(**_kwargs):
            observed["in_tx_during_send"] = session.in_transaction()
            # Dispose the matter concurrently while SendGrid HTTP is in flight.
            _dispose_matter_in_separate_session(matter_id)
            return True, "sg-w0-msg-1", None

        monkeypatch.setattr(communications, "_send_via_sendgrid", _fake_sendgrid)
        event.listen(engine, "before_execute", _track_lock)
        try:
            record = communications.send_matter_email(
                session,
                context=ctx,
                matter_id=matter_id,
                payload=EmailSendRequest(
                    template_id=template_id,
                    recipient_email="client@example.com",
                    recipient_name="Acme Corp",
                    preview_token=preview_token,
                ),
            )
        finally:
            event.remove(engine, "before_execute", _track_lock)

    assert observed["in_tx_during_send"] is False
    assert pre_send_locks == [], f"Held FOR UPDATE/FOR SHARE before SendGrid: {pre_send_locks}"
    assert record.status == CommunicationStatus.SENT
    assert record.external_message_id == "sg-w0-msg-1"

    with factory() as check:
        saved = check.get(Communication, record.id)
        assert saved is not None
        assert saved.status == CommunicationStatus.SENT
        assert (saved.metadata_json or {}).get("disposed_during_dispatch") is True


def test_matter_file_qa_and_matter_summary_release_tx_during_llm(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    matter_id = _create_matter_via_api(client, headers, "W0-QA-SUM")

    factory = get_session_factory()
    with factory() as seed:
        attachment = MatterAttachment(
            matter_id=matter_id,
            uploaded_by_membership_id=membership_id,
            original_filename="complaint.pdf",
            content_type="application/pdf",
            size_bytes=512,
            sha256_hex="a" * 64,
            storage_key="test/complaint.pdf",
            document_type="pleading",
            processing_status=DocumentProcessingStatus.INDEXED,
        )
        seed.add(attachment)
        seed.flush()
        chunk = MatterAttachmentChunk(
            attachment_id=attachment.id,
            chunk_index=0,
            content="The cheque of Rs 500000 was dishonoured on 10 January 2026 under Section 138.",
            token_count=15,
        )
        seed.add(chunk)
        seed.commit()
        att_id = attachment.id
        chunk_id = chunk.id

    # 1) Matter File Q&A releases tx during LLM and populates sources without lazy reloads.
    qa_observed: dict[str, object] = {}
    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)

        class _QAProvider:
            name = "mock"
            model = "w0-qa-stub"

            def generate(self, *, messages, temperature=0.0, max_tokens=1800) -> LLMCompletion:
                qa_observed["in_tx"] = session.in_transaction()
                return LLMCompletion(
                    provider="mock",
                    model="w0-qa-stub",
                    text=json.dumps(
                        {
                            "status": "answered",
                            "answer": "The cheque was dishonoured on 10 January 2026 [src_1].",
                            "confidence": "high",
                            "source_ids": ["src_1"],
                            "structured_items": [],
                            "limitations": [],
                        }
                    ),
                    prompt_tokens=20,
                    completion_tokens=25,
                    latency_ms=3,
                )

        monkeypatch.setattr(matter_file_qa, "build_provider", lambda **_kw: _QAProvider())
        qa_response = matter_file_qa.ask_matter_file_question(
            session,
            context=ctx,
            matter_id=matter_id,
            payload=MatterFileQARequest(question="When was the cheque dishonoured?"),
        )
        assert qa_observed["in_tx"] is False
        assert qa_response.status == "answered"
        assert len(qa_response.sources) == 1
        assert qa_response.sources[0].attachment_id == att_id
        assert qa_response.sources[0].chunk_id == chunk_id

    # 2) Matter Summary releases tx during LLM and rejects concurrent disposal.
    summary_observed: dict[str, object] = {}
    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)

        class _SummaryProvider:
            name = "mock"
            model = "w0-summary-stub"

            def __init__(self, *, dispose: bool = False) -> None:
                self._dispose = dispose

            def generate(self, *, messages, temperature=0.0, max_tokens=4096) -> LLMCompletion:
                summary_observed["in_tx"] = session.in_transaction()
                if self._dispose:
                    _dispose_matter_in_separate_session(matter_id)
                return LLMCompletion(
                    provider="mock",
                    model="w0-summary-stub",
                    text=json.dumps(
                        {
                            "overview": "Cheque dishonour proceeding.",
                            "key_facts": ["Dishonour on 10 Jan 2026."],
                            "timeline": [],
                            "legal_issues": ["Section 138 NI Act"],
                            "sections_cited": ["Section 138"],
                        }
                    ),
                    prompt_tokens=25,
                    completion_tokens=30,
                    latency_ms=3,
                )

        summary = matter_summary.generate_matter_summary(
            session,
            context=ctx,
            matter_id=matter_id,
            provider=_SummaryProvider(),
        )
        assert summary_observed["in_tx"] is False
        assert summary.overview == "Cheque dishonour proceeding."

        with pytest.raises(HTTPException) as exc:
            matter_summary.generate_matter_summary(
                session,
                context=ctx,
                matter_id=matter_id,
                provider=_SummaryProvider(dispose=True),
                force_refresh=True,
            )
        assert exc.value.status_code == 409


def test_authorities_search_and_indian_kanoon_release_clean_tx_but_preserve_locked_or_dirty_tx(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = bootstrap_company(client)
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])

    factory = get_session_factory()
    with factory() as seed:
        for i in range(4):
            seed.add(
                AuthorityDocument(
                    canonical_key=f"w0-search-rel-{i}",
                    source="indian_kanoon",
                    adapter_name="test",
                    court_name="Delhi High Court",
                    forum_level="high_court",
                    document_type="judgment",
                    title=f"Arbitration Interim Relief Case {i}",
                    case_reference=f"OMP(I) {100 + i}/2025",
                    decision_date=date(2025, 1, 1 + i),
                    summary="Section 9 arbitration interim relief principles.",
                    document_text="Section 9 arbitration interim relief judgment text.",
                )
            )
        seed.commit()

    # Clean read-only session MUST be released before rerank.
    clean_in_tx: list[bool] = []
    with factory() as session:
        session.scalar(select(AuthorityDocument.id).limit(1))
        assert session.in_transaction()

        class _SpyReranker:
            def rerank(self, query, candidates, *, top_k):
                clean_in_tx.append(session.in_transaction())
                return candidates[:top_k]

        monkeypatch.setattr("caseops_api.services.reranker.build_reranker", lambda: _SpyReranker())
        results = authorities.search_authority_catalog(
            session, query="Section 9 arbitration interim relief", limit=2
        )
        assert len(results) == 2
        assert clean_in_tx == [False]

    # Locked session (e.g., Phase 2 holding Matter/Company FOR UPDATE) MUST NOT be rolled back!
    locked_in_tx: list[bool] = []
    with factory() as session:
        session.scalar(select(Company.id).where(Company.id == company_id).with_for_update())
        assert session.in_transaction()

        class _SpyRerankerLocked:
            def rerank(self, query, candidates, *, top_k):
                locked_in_tx.append(session.in_transaction())
                return candidates[:top_k]

        monkeypatch.setattr(
            "caseops_api.services.reranker.build_reranker", lambda: _SpyRerankerLocked()
        )
        authorities.search_authority_catalog(
            session, query="Section 9 arbitration interim relief", limit=2
        )
        assert locked_in_tx == [True]
        session.rollback()

    # Indian Kanoon _call_provider releases a clean read-only unlocked tx before HTTP POST.
    ik_in_tx: list[bool] = []
    indian_kanoon.clear_indian_kanoon_cache()
    monkeypatch.setenv("CASEOPS_INDIAN_KANOON_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_INDIAN_KANOON_API_TOKEN", "w0-offline-ik-token")
    get_settings.cache_clear()
    monkeypatch.setattr(indian_kanoon, "_assert_ready", lambda _s: None)
    monkeypatch.setattr(indian_kanoon, "verified_actual_cost_minor", lambda *_a, **_kw: 100)
    monkeypatch.setattr(indian_kanoon, "assert_paid_provider_call_allowed", lambda **_kw: None)
    monkeypatch.setattr(indian_kanoon, "reserve_provider_spend", lambda **_kw: "res-w0-1")
    monkeypatch.setattr(indian_kanoon, "settle_provider_spend", lambda *_a, **_kw: None)
    monkeypatch.setattr(indian_kanoon, "_record_provider_usage", lambda *_a, **_kw: None)

    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        assert session.in_transaction()

        def _handler(request: httpx.Request) -> httpx.Response:
            ik_in_tx.append(session.in_transaction())
            return httpx.Response(200, json={"docs": []})

        mock_client = httpx.Client(transport=httpx.MockTransport(_handler))
        try:
            payload, _meta = indian_kanoon._call_provider(
                session,
                context=ctx,
                path="search/",
                params={"formInput": "bail", "pagenum": 0},
                category="legal_source_search",
                source_id="src-w0-1",
                client=mock_client,
            )
        finally:
            mock_client.close()
        assert payload == {"docs": []}
        assert ik_in_tx == [False]


# --------------------------------------------------------------------------- #
# 3. Billing GET lock-free fast path & Pine Labs two-phase create_checkout
# --------------------------------------------------------------------------- #


def test_billing_gets_take_no_company_lock_when_account_and_subscription_exist(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))

    # Warm-up request provisions BillingAccount + grandfathered subscription + included credits.
    warm = client.get("/api/billing/current", headers=headers)
    assert warm.status_code == 200, warm.text

    row_lock_statements: list[str] = []
    dml_statements: list[str] = []
    sqlite_writer_calls = 0

    original_serialize = CaseOpsSession.serialize_sqlite_writer

    def _spy_serialize(self) -> None:
        nonlocal sqlite_writer_calls
        sqlite_writer_calls += 1
        original_serialize(self)

    monkeypatch.setattr(CaseOpsSession, "serialize_sqlite_writer", _spy_serialize)

    def _track(_conn, statement, _multi, _params, _opts) -> None:
        if _statement_acquires_row_lock(statement):
            row_lock_statements.append(_compile_pg(statement))
        sql = str(statement).lstrip().upper()
        if sql.startswith(("INSERT", "UPDATE", "DELETE")):
            dml_statements.append(sql)

    engine = get_engine()
    event.listen(engine, "before_execute", _track)
    try:
        for path in ("/api/billing/current", "/api/billing/usage", "/api/billing/credit-ledger"):
            resp = client.get(path, headers=headers)
            assert resp.status_code == 200, (path, resp.text)
    finally:
        event.remove(engine, "before_execute", _track)

    assert row_lock_statements == [], f"Unexpected row locks on billing GETs: {row_lock_statements}"
    assert sqlite_writer_calls == 0, "Unexpected serialize_sqlite_writer on billing GETs"
    assert dml_statements == [], f"Unexpected writes on steady-state billing GETs: {dml_statements}"


def test_create_checkout_commits_created_rows_before_pine_labs_http_and_records_failure(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])

    # Warm-up billing account/subscription.
    warmup_resp = client.get("/api/billing/current", headers=headers)
    assert warmup_resp.status_code == 200

    monkeypatch.setenv("CASEOPS_PINE_LABS_ENV", "uat")
    monkeypatch.setenv("CASEOPS_PINE_LABS_API_BASE_URL", "https://uat.pinelabs.invalid")
    monkeypatch.setenv("CASEOPS_PINE_LABS_PAYMENT_LINK_PATH", "/api/pay/v1/orders")
    monkeypatch.setenv("CASEOPS_PINE_LABS_MERCHANT_ID", "m-w0")
    monkeypatch.setenv("CASEOPS_PINE_LABS_CLIENT_ID", "cid-w0")
    monkeypatch.setenv("CASEOPS_PINE_LABS_CLIENT_SECRET", "csec-w0")
    get_settings.cache_clear()
    monkeypatch.setattr(
        saas_billing,
        "margin_readiness",
        lambda _s: SimpleNamespace(blocked=False),
    )

    plans = client.get("/api/billing/plans").json()["plans"]
    paid_plan = next(
        p
        for p in plans
        if any(pr.get("amount_minor") is not None for pr in p["prices"])
    )
    paid_price = next(pr for pr in paid_plan["prices"] if pr.get("amount_minor") is not None)
    plan_code = str(paid_plan["plan_code"])
    interval = str(paid_price["interval"])

    factory = get_session_factory()
    observed: dict[str, object] = {}

    class _SuccessGateway:
        def create_payment_link(self, **kwargs) -> PineLabsCreatePaymentLinkResult:
            # Verify checkout + payment order are ALREADY committed before external I/O.
            with factory() as observer:
                order = observer.scalar(
                    select(BillingPaymentOrder).where(
                        BillingPaymentOrder.merchant_reference == kwargs["merchant_order_id"]
                    )
                )
                assert order is not None
                checkout = observer.get(BillingCheckoutSession, order.checkout_session_id)
                assert checkout is not None
                observed["committed_order_status"] = order.status
                observed["committed_checkout_status"] = checkout.status
            return PineLabsCreatePaymentLinkResult(
                provider_order_id="pl-w0-order-1",
                payment_url="https://uat.pinelabs.invalid/pay/pl-w0-order-1",
                provider_reference="pl-w0-ref-1",
                status="pending",
                raw_payload={"order_id": "pl-w0-order-1"},
            )

    monkeypatch.setattr(saas_billing, "PineLabsGatewayClient", _SuccessGateway)
    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        resp = saas_billing.create_checkout(
            session,
            context=ctx,
            payload=BillingCheckoutRequest(
                plan_code=plan_code,
                checkout_type="upgrade",
                interval=interval,
                quantity=1,
            ),
        )
    assert observed["committed_checkout_status"] == BillingCheckoutStatus.CREATED
    assert observed["committed_order_status"] == BillingPaymentOrderStatus.CREATED
    assert resp.status == BillingCheckoutStatus.PAYMENT_PENDING
    assert resp.provider_order_id == "pl-w0-order-1"

    # Gateway failure persists FAILED status in Transaction 2 and re-raises original error.
    failed_merchant_refs: list[str] = []

    class _FailingGateway:
        def create_payment_link(self, **kwargs):
            failed_merchant_refs.append(str(kwargs["merchant_order_id"]))
            raise HTTPException(status_code=502, detail="Pine Labs unavailable")

    monkeypatch.setattr(saas_billing, "PineLabsGatewayClient", _FailingGateway)
    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        with pytest.raises(HTTPException) as exc:
            saas_billing.create_checkout(
                session,
                context=ctx,
                payload=BillingCheckoutRequest(
                    plan_code=plan_code,
                    checkout_type="upgrade",
                    interval=interval,
                    quantity=1,
                ),
            )
        assert exc.value.status_code == 502

    assert len(failed_merchant_refs) == 1
    with factory() as verify:
        order = verify.scalar(
            select(BillingPaymentOrder).where(
                BillingPaymentOrder.merchant_reference == failed_merchant_refs[0]
            )
        )
        assert order is not None
        assert order.status == BillingPaymentOrderStatus.FAILED
        checkout = verify.get(BillingCheckoutSession, order.checkout_session_id)
        assert checkout is not None
        assert checkout.status == BillingCheckoutStatus.FAILED


def test_create_checkout_preserves_webhook_settled_terminal_state_on_phase2_success_and_error(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    warmup_resp = client.get("/api/billing/current", headers=headers)
    assert warmup_resp.status_code == 200

    monkeypatch.setenv("CASEOPS_PINE_LABS_ENV", "uat")
    monkeypatch.setenv("CASEOPS_PINE_LABS_API_BASE_URL", "https://uat.pinelabs.invalid")
    monkeypatch.setenv("CASEOPS_PINE_LABS_PAYMENT_LINK_PATH", "/api/pay/v1/orders")
    monkeypatch.setenv("CASEOPS_PINE_LABS_MERCHANT_ID", "m-w0")
    monkeypatch.setenv("CASEOPS_PINE_LABS_CLIENT_ID", "cid-w0")
    monkeypatch.setenv("CASEOPS_PINE_LABS_CLIENT_SECRET", "csec-w0")
    get_settings.cache_clear()
    monkeypatch.setattr(saas_billing, "margin_readiness", lambda _s: SimpleNamespace(blocked=False))

    plans = client.get("/api/billing/plans").json()["plans"]
    paid_plan = next(
        p for p in plans if any(pr.get("amount_minor") is not None for pr in p["prices"])
    )
    paid_price = next(pr for pr in paid_plan["prices"] if pr.get("amount_minor") is not None)
    plan_code = str(paid_plan["plan_code"])
    interval = str(paid_price["interval"])
    factory = get_session_factory()

    def _settle_order_via_webhook(merchant_order_id: str, *, provider_order_id: str) -> None:
        with factory() as webhook_session:
            order = webhook_session.scalar(
                select(BillingPaymentOrder).where(
                    BillingPaymentOrder.merchant_reference == merchant_order_id
                )
            )
            assert order is not None
            checkout = webhook_session.get(BillingCheckoutSession, order.checkout_session_id)
            assert checkout is not None
            order.status = BillingPaymentOrderStatus.PAID
            order.provider_order_id = provider_order_id
            order.provider_payload_json = {"source": "webhook", "status": "PAID"}
            checkout.status = BillingCheckoutStatus.PAID
            checkout.provider_order_id = provider_order_id
            webhook_session.commit()

    # Case A: Webhook marks checkout + order PAID before create_payment_link returns.
    settled_success_refs: list[str] = []

    class _SettledBeforeReturnGateway:
        def create_payment_link(self, **kwargs) -> PineLabsCreatePaymentLinkResult:
            ref = str(kwargs["merchant_order_id"])
            settled_success_refs.append(ref)
            _settle_order_via_webhook(ref, provider_order_id="pl-webhook-settled-1")
            return PineLabsCreatePaymentLinkResult(
                provider_order_id="pl-stale-return-1",
                payment_url="https://uat.pinelabs.invalid/pay/pl-stale-return-1",
                provider_reference="pl-ref-1",
                status="pending",
                raw_payload={"source": "create_link", "status": "PENDING"},
            )

    monkeypatch.setattr(saas_billing, "PineLabsGatewayClient", _SettledBeforeReturnGateway)
    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        resp = saas_billing.create_checkout(
            session,
            context=ctx,
            payload=BillingCheckoutRequest(
                plan_code=plan_code,
                checkout_type="upgrade",
                interval=interval,
                quantity=1,
            ),
        )
    assert resp.status == BillingCheckoutStatus.PAID
    assert resp.next_action == "complete"
    assert resp.provider_order_id == "pl-webhook-settled-1"
    with factory() as check:
        order = check.scalar(
            select(BillingPaymentOrder).where(
                BillingPaymentOrder.merchant_reference == settled_success_refs[0]
            )
        )
        assert order is not None
        assert order.status == BillingPaymentOrderStatus.PAID
        assert order.provider_order_id == "pl-webhook-settled-1"
        assert order.provider_payload_json == {"source": "webhook", "status": "PAID"}

    # Case B: Webhook marks checkout + order PAID before create_payment_link raises timeout.
    settled_error_refs: list[str] = []

    class _SettledBeforeErrorGateway:
        def create_payment_link(self, **kwargs):
            ref = str(kwargs["merchant_order_id"])
            settled_error_refs.append(ref)
            _settle_order_via_webhook(ref, provider_order_id="pl-webhook-settled-2")
            raise HTTPException(status_code=504, detail="Pine Labs response timed out")

    monkeypatch.setattr(saas_billing, "PineLabsGatewayClient", _SettledBeforeErrorGateway)
    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        with pytest.raises(HTTPException) as exc:
            saas_billing.create_checkout(
                session,
                context=ctx,
                payload=BillingCheckoutRequest(
                    plan_code=plan_code,
                    checkout_type="upgrade",
                    interval=interval,
                    quantity=1,
                ),
            )
        assert exc.value.status_code == 504

    with factory() as check:
        order = check.scalar(
            select(BillingPaymentOrder).where(
                BillingPaymentOrder.merchant_reference == settled_error_refs[0]
            )
        )
        assert order is not None
        assert order.status == BillingPaymentOrderStatus.PAID
        checkout = check.get(BillingCheckoutSession, order.checkout_session_id)
        assert checkout is not None
        assert checkout.status == BillingCheckoutStatus.PAID
        assert (checkout.metadata_json or {}).get("provider_error_type") == "HTTPException"


def test_two_phase_matter_generation_rejects_dispose_and_reopen_lifecycle_bump(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from caseops_api.db.models import MatterFileQAEntry

    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    matter_id = _create_matter_via_api(client, headers, "W0-REOPEN-409")

    created_draft = client.post(
        f"/api/matters/{matter_id}/drafts",
        headers=headers,
        json={"title": "Wave 0 Lifecycle Fence Draft", "draft_type": "brief"},
    )
    assert created_draft.status_code == 200, created_draft.text
    draft_id = str(created_draft.json()["id"])

    factory = get_session_factory()
    with factory() as seed:
        attachment = MatterAttachment(
            matter_id=matter_id,
            uploaded_by_membership_id=membership_id,
            original_filename="plaint.pdf",
            content_type="application/pdf",
            size_bytes=256,
            sha256_hex="b" * 64,
            storage_key="test/plaint.pdf",
            document_type="pleading",
            processing_status=DocumentProcessingStatus.INDEXED,
        )
        seed.add(attachment)
        seed.flush()
        seed.add(
            MatterAttachmentChunk(
                attachment_id=attachment.id,
                chunk_index=0,
                content="The contract was signed on 15 February 2026 in New Delhi.",
                token_count=12,
            )
        )
        seed.commit()

    def _make_provider(payload_dict: dict[str, object]):
        class _ReopeningProvider:
            name = "mock"
            model = "w0-reopen-stub"

            def generate(self, *, messages, temperature=0.0, max_tokens=2048) -> LLMCompletion:
                _dispose_and_reopen_matter_in_separate_session(matter_id)
                return LLMCompletion(
                    provider="mock",
                    model="w0-reopen-stub",
                    text=json.dumps(payload_dict),
                    prompt_tokens=15,
                    completion_tokens=25,
                    latency_ms=3,
                )

        return _ReopeningProvider()

    # 1) Draft generation must reject stale lifecycle_version after dispose+reopen.
    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        with pytest.raises(HTTPException) as exc:
            drafting.generate_draft_version(
                session,
                context=ctx,
                matter_id=matter_id,
                draft_id=draft_id,
                provider=_make_provider(
                    {
                        "body": (
                            "IN THE HIGH COURT OF DELHI\n\n"
                            "Stale draft body from old lifecycle."
                        ),
                        "citations": [],
                        "summary": "Stale draft.",
                    }
                ),
            )
        assert exc.value.status_code == 409
        assert "lifecycle" in str(exc.value.detail).lower()

    # 2) Hearing pack generation must reject stale lifecycle_version after dispose+reopen.
    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        with pytest.raises(HTTPException) as exc:
            hearing_packs.generate_hearing_pack(
                session,
                context=ctx,
                matter_id=matter_id,
                provider=_make_provider(
                    {
                        "summary": "Stale pack.",
                        "items": [
                            {
                                "item_type": "oral_point",
                                "title": "Issue",
                                "body": "Stale argument.",
                                "rank": 1,
                                "source_ref": None,
                            }
                        ],
                    }
                ),
            )
        assert exc.value.status_code == 409
        assert "lifecycle" in str(exc.value.detail).lower()

    # 3) Matter summary generation must reject stale lifecycle_version after dispose+reopen.
    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        with pytest.raises(HTTPException) as exc:
            matter_summary.generate_matter_summary(
                session,
                context=ctx,
                matter_id=matter_id,
                provider=_make_provider(
                    {
                        "overview": "Stale overview.",
                        "key_facts": ["Signed on 15 Feb 2026."],
                        "timeline": [],
                        "legal_issues": ["Breach"],
                        "sections_cited": [],
                    }
                ),
                force_refresh=True,
            )
        assert exc.value.status_code == 409
        assert "lifecycle" in str(exc.value.detail).lower()

    # 4) Matter File Q&A must reject stale lifecycle_version after dispose+reopen.
    monkeypatch.setattr(
        matter_file_qa,
        "build_provider",
        lambda **_kw: _make_provider(
            {
                "status": "answered",
                "answer": "Signed on 15 February 2026 [src_1].",
                "confidence": "high",
                "source_ids": ["src_1"],
                "structured_items": [],
                "limitations": [],
            }
        ),
    )
    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        with pytest.raises(HTTPException) as exc:
            matter_file_qa.ask_matter_file_question(
                session,
                context=ctx,
                matter_id=matter_id,
                payload=MatterFileQARequest(question="When was the contract signed?"),
            )
        assert exc.value.status_code == 409
        assert "lifecycle" in str(exc.value.detail).lower()

    # Confirm zero stale artifacts were persisted across all 4 services.
    with factory() as check:
        assert (
            list(check.scalars(select(DraftVersion).where(DraftVersion.draft_id == draft_id)))
            == []
        )
        assert (
            list(check.scalars(select(HearingPack).where(HearingPack.matter_id == matter_id)))
            == []
        )
        row = check.get(Matter, matter_id)
        assert row is not None and row.executive_summary_json is None
        assert (
            list(
                check.scalars(
                    select(MatterFileQAEntry).where(MatterFileQAEntry.matter_id == matter_id)
                )
            )
            == []
        )


# --------------------------------------------------------------------------- #
# 4. All Company row-lock sites emit FOR NO KEY UPDATE (key_share=True)
# --------------------------------------------------------------------------- #


def _capture_company_lock_sql(fn) -> list[str]:
    captured: list[str] = []
    engine = get_engine()

    def _listener(_conn, statement, _multi, _params, _opts) -> None:
        if not _statement_acquires_row_lock(statement):
            return
        compiled = _compile_pg(statement)
        if "FROM COMPANIES" in compiled:
            captured.append(compiled)

    event.listen(engine, "before_execute", _listener)
    try:
        fn()
    finally:
        event.remove(engine, "before_execute", _listener)
    return captured


def _assert_all_no_key_update(sqls: list[str], *, label: str) -> None:
    assert sqls, f"{label}: expected at least one Company lock statement"
    for sql in sqls:
        assert "FOR NO KEY UPDATE" in sql, f"{label}: expected FOR NO KEY UPDATE, got: {sql}"
        stripped = sql.replace("FOR NO KEY UPDATE", "")
        assert "FOR UPDATE" not in stripped, f"{label}: unexpected plain FOR UPDATE in: {sql}"


def test_all_company_row_lock_sites_emit_for_no_key_update_on_postgresql(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    matter_id = _create_matter_via_api(client, headers, "W0-LOCK-STRENGTH")
    factory = get_session_factory()

    # 1) saas_billing.ensure_billing_account (absent-row bootstrap path)
    with factory() as session:
        company = session.get(Company, company_id)
        assert company is not None
        sqls = _capture_company_lock_sql(
            lambda: saas_billing.ensure_billing_account(session, company)
        )
        session.rollback()
    _assert_all_no_key_update(sqls, label="saas_billing.ensure_billing_account")

    # 2) saas_billing.ensure_grandfathered_subscription (absent-row bootstrap path)
    with factory() as session:
        company = session.get(Company, company_id)
        assert company is not None
        sqls = _capture_company_lock_sql(
            lambda: saas_billing.ensure_grandfathered_subscription(session, company)
        )
        session.rollback()
    _assert_all_no_key_update(sqls, label="saas_billing.ensure_grandfathered_subscription")

    # 3) access_reviews._actor(write=True) (locks Company before step-up check)
    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)

        def _invoke_access_review_actor() -> None:
            with pytest.raises(HTTPException):
                access_reviews._actor(session, ctx, write=True)

        sqls = _capture_company_lock_sql(_invoke_access_review_actor)
        session.rollback()
    _assert_all_no_key_update(sqls, label="access_reviews._actor")

    # 4) ip_portfolio_workflow._lock_export_company
    with factory() as session:
        sqls = _capture_company_lock_sql(
            lambda: ip_portfolio_workflow._lock_export_company(session, company_id=company_id)
        )
        session.rollback()
    _assert_all_no_key_update(sqls, label="ip_portfolio_workflow._lock_export_company")

    # 4b) ip_portfolio_workflow._export_context(lock=True) (finalization re-lock must not upgrade
    # Company/CompanyMembership/User from NO KEY UPDATE to plain FOR UPDATE, which blocks on FK
    # FOR KEY SHARE references held by concurrent tenant writers).
    with factory() as session:
        claim = ip_portfolio_workflow._ExportClaim(
            job_id="w0-export-job",
            company_id=company_id,
            membership_id=membership_id,
            token="w0-export-token",
            filters={},
            columns=["mark"],
            row_limit=10,
        )
        all_lock_sqls: list[str] = []
        engine = get_engine()

        def _capture_all_locks(_conn, statement, _multi, _params, _opts) -> None:
            if _statement_acquires_row_lock(statement):
                all_lock_sqls.append(_compile_pg(statement))

        event.listen(engine, "before_execute", _capture_all_locks)
        try:
            ip_portfolio_workflow._export_context(session, claim=claim, lock=True)
        finally:
            event.remove(engine, "before_execute", _capture_all_locks)
        session.rollback()
    company_ctx_sqls = [sql for sql in all_lock_sqls if "FROM COMPANIES" in sql]
    _assert_all_no_key_update(
        company_ctx_sqls, label="ip_portfolio_workflow._export_context(lock=True)[Company]"
    )
    assert len(all_lock_sqls) == 3, (
        f"Expected 3 authority row locks (Company, CompanyMembership, User), got: {all_lock_sqls}"
    )
    _assert_all_no_key_update(
        all_lock_sqls, label="ip_portfolio_workflow._export_context(lock=True)[all]"
    )

    # 5) matter_access._lock_matter_access_responsibility_fence
    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        sqls = _capture_company_lock_sql(
            lambda: matter_access._lock_matter_access_responsibility_fence(
                session, context=ctx, matter_id=matter_id
            )
        )
        session.rollback()
    _assert_all_no_key_update(sqls, label="matter_access._lock_matter_access_responsibility_fence")

    # 6) matter_access._lock_ip_access_responsibility_fence (lock acquired before docket lookup)
    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)

        def _invoke_ip_fence() -> None:
            with pytest.raises(HTTPException):
                matter_access._lock_ip_access_responsibility_fence(
                    session, context=ctx, docket_id="missing-docket"
                )

        sqls = _capture_company_lock_sql(_invoke_ip_fence)
        session.rollback()
    _assert_all_no_key_update(sqls, label="matter_access._lock_ip_access_responsibility_fence")

    # 7) ai_token_governance._policy_or_default(for_update=True, create=True)
    with factory() as session:
        sqls = _capture_company_lock_sql(
            lambda: ai_token_governance._policy_or_default(
                session, company_id=company_id, for_update=True, create=True
            )
        )
        session.rollback()
    _assert_all_no_key_update(sqls, label="ai_token_governance._policy_or_default")

    # 8) qa_manual_ip_entitlement._existing_scope(lock=True) (locks Company before slug check)
    with factory() as session:

        def _invoke_qa_scope() -> None:
            with pytest.raises(qa_manual_ip_entitlement.QaManualIpGrantError):
                qa_manual_ip_entitlement._existing_scope(
                    session,
                    company_id=company_id,
                    subscription_id="missing-sub",
                    lock=True,
                )

        sqls = _capture_company_lock_sql(_invoke_qa_scope)
        session.rollback()
    _assert_all_no_key_update(sqls, label="qa_manual_ip_entitlement._existing_scope")

    # 9) data_disposition._approved_private_operation (locks Company before operation lock)
    with factory() as session:
        from caseops_api.db.models import TenantDataOperation

        op = TenantDataOperation(
            company_id=company_id,
            operation_type="retention_purge",
            execution_mode="dry_run",
            status="planned",
            approval_status="not_requested",
            request_scope_json={},
            request_scope_hash="a" * 64,
            request_evidence_ref="ticket:w0-lock-test",
            requested_by_membership_id=membership_id,
            requested_by_membership_company_id=company_id,
            requester_label_snapshot="Wave 0 Owner",
        )
        session.add(op)
        session.commit()
        op_id = op.id

    with factory() as session:

        def _invoke_disposition() -> None:
            with pytest.raises(data_disposition.DataDispositionInvariantError):
                data_disposition._approved_private_operation(session, operation_id=op_id)

        sqls = _capture_company_lock_sql(_invoke_disposition)
        session.rollback()
    _assert_all_no_key_update(sqls, label="data_disposition._approved_private_operation")

    # 10) contract_ai_phase.ContractAIPhase.finalize (when TenantAIPolicy is absent)
    with factory() as session:
        contract = Contract(
            company_id=company_id,
            contract_code="W0-CON-1",
            title="Wave 0 Contract Lock Fixture",
            contract_type="msa",
            status="draft",
            owner_membership_id=membership_id,
        )
        session.add(contract)
        session.commit()
        contract_id = contract.id

    with factory() as session:
        ctx = _session_context(session, company_id=company_id, membership_id=membership_id)
        phase = contract_ai_phase.ContractAIPhase(
            session,
            context=ctx,
            contract_id=contract_id,
            capability="contracts:edit",
            authenticate=lambda s: _session_context(
                s, company_id=company_id, membership_id=membership_id
            ),
        )
        phase.before_attempt()
        phase.release_for_provider_factory()
        sqls = _capture_company_lock_sql(
            lambda: phase.finalize(purpose="recommendations", model="gpt-5.1")
        )
        session.rollback()
    _assert_all_no_key_update(sqls, label="contract_ai_phase.ContractAIPhase.finalize")
