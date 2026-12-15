"""Comprehensive regression tests for Lane B (2026-12-14):
- AISH-08 (BUG-008): Retire gpt-5-mini, OpenAI 404 diagnostics & fallback, review UX & budget
- AISH-09 (BUG-009): Multilingual research search across all 6 modes + script backfill
- AISH-10 (BUG-010): Embedding cache, bounded rerank, drafting reuse, court cache
- UDAY-03 & AISH-12: Drafting prefill fixes + 100% 46-template semantic validation
- AISH-06 (BUG-006): Tenant contract playbooks opt-in contract_type_key filter
- AISH-02: Remaining backend DD-MM-YYYY display date standardizations
"""

from __future__ import annotations

import json
import logging
import types
import uuid
from datetime import UTC, date, datetime, time
from pathlib import Path
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from pydantic import BaseModel

from caseops_api.db.models import (
    AuthorityDocument,
    AuthorityDocumentChunk,
    AuthorityDocumentType,
    Court,
    DraftingDataConfidenceBand,
    DraftingDataExtractionField,
    DraftingDataExtractionStatus,
    Matter,
    MatterForumLevel,
    MatterHearing,
)
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.drafting_templates import DraftTemplateType, get_template_schema
from caseops_api.scripts import backfill_authority_language as backfill_lang
from caseops_api.services import (
    authorities as authorities_svc,
)
from caseops_api.services import (
    courts_analytics,
    ip_portfolio_workflow,
    phone_notifications,
    research_answers,
    workspace_assistant_transcript,
)
from caseops_api.services import (
    drafting as drafting_svc,
)
from caseops_api.services import (
    intelligent_reviews as reviews_svc,
)
from caseops_api.services.drafting_prefill import (
    classify_field_semantic_role,
    validate_draft_facts_semantics,
)
from caseops_api.services.embeddings import EmbeddingResult
from caseops_api.services.llm import (
    LLMCompletion,
    LLMMessage,
    LLMModelNotFoundError,
    LLMProviderError,
    OpenAIProvider,
)
from caseops_api.services.retrieval import (
    RetrievalCandidate,
    is_low_quality_ocr_text,
    rank_candidates,
)
from tests.authority_fixtures import ORDINARY_JUDGMENT_CHARS
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_drafting_studio import _create_matter

# ---------------------------------------------------------------------------
# AISH-08: Retired model diagnostics, fallback, review UX & source budget
# ---------------------------------------------------------------------------


class _Fake404Error(Exception):
    def __init__(self, *, status_code: int = 404, code: str = "model_not_found") -> None:
        super().__init__("SENSITIVE_PROMPT_SHOULD_NOT_LEAK_IN_LOGS")
        self.status_code = status_code
        self.body = {
            "error": {
                "code": code,
                "type": "invalid_request_error",
                "message": "SENSITIVE_BODY_SHOULD_NOT_LEAK",
            }
        }


class _SimpleSchema(BaseModel):
    answer: str


def test_openai_404_raises_typed_error_logs_content_free_and_retries_default_model(
    monkeypatch: pytest.MonkeyPatch,
    live_logs: pytest.LogCaptureFixture,
) -> None:
    calls: list[str] = []

    def _fake_create(**kwargs):
        calls.append(kwargs["model"])
        if kwargs["model"] == "gpt-5-mini":
            raise _Fake404Error(status_code=404, code="model_not_found")
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="fallback ok"))],
            usage=SimpleNamespace(prompt_tokens=10, completion_tokens=5),
        )

    def _fake_parse(**kwargs):
        calls.append(kwargs["model"])
        if kwargs["model"] == "gpt-5-mini":
            raise _Fake404Error(status_code=404, code="deprecated_endpoint")
        return SimpleNamespace(
            choices=[
                SimpleNamespace(
                    message=SimpleNamespace(
                        parsed=_SimpleSchema(answer="structured ok"),
                        content='{"answer":"structured ok"}',
                        refusal=None,
                    )
                )
            ],
            usage=SimpleNamespace(prompt_tokens=12, completion_tokens=6),
        )

    fake_openai = types.SimpleNamespace(
        LengthFinishReasonError=type("LengthFinishReasonError", (Exception,), {}),
        ContentFilterFinishReasonError=type("ContentFilterFinishReasonError", (Exception,), {}),
        pydantic_function_tool=lambda s: s.model_json_schema(),
    )
    provider = object.__new__(OpenAIProvider)
    provider._deadline = None
    provider._openai = fake_openai
    provider.model = "gpt-5-mini"
    provider.timeout_seconds = 60.0
    provider._budget_retry_count = 0
    provider._client = SimpleNamespace(
        chat=SimpleNamespace(
            completions=SimpleNamespace(create=_fake_create, parse=_fake_parse)
        )
    )

    monkeypatch.setattr(
        "caseops_api.services.llm.get_settings",
        lambda: SimpleNamespace(llm_model="gpt-5.1"),
    )
    monkeypatch.setattr("caseops_api.services.llm.reserve_paid_ai_call", lambda **kw: object())
    monkeypatch.setattr("caseops_api.services.llm.assert_paid_ai_dispatch", lambda _adm: None)

    with live_logs.at_level(logging.WARNING, logger="caseops_api.services.llm"):
        completion = provider.generate([LLMMessage(role="user", content="SECRET_MATTER_TEXT")])
    assert completion.model == "gpt-5.1"
    assert completion.text == "fallback ok"
    assert calls == ["gpt-5-mini", "gpt-5.1"]
    assert "SECRET_MATTER_TEXT" not in live_logs.text
    assert "SENSITIVE_BODY_SHOULD_NOT_LEAK" not in live_logs.text
    assert "model=gpt-5-mini" in live_logs.text
    assert "status_code=404" in live_logs.text
    assert "error_code=model_not_found" in live_logs.text

    calls.clear()
    structured = provider.generate_structured(
        [LLMMessage(role="user", content="SECRET_STRUCTURED")],
        schema=_SimpleSchema,
    )
    assert structured.model == "gpt-5.1"
    assert json.loads(structured.text) == {"answer": "structured ok"}
    assert calls == ["gpt-5-mini", "gpt-5.1"]

    # When already using the default model, 404 raises LLMModelNotFoundError without looping.
    calls.clear()
    same_model_provider = provider._with_model("gpt-5.1")

    def _always_404(**kwargs):
        calls.append(kwargs["model"])
        raise _Fake404Error(status_code=404, code="model_not_found")

    same_model_provider._client = SimpleNamespace(
        chat=SimpleNamespace(completions=SimpleNamespace(create=_always_404))
    )
    with pytest.raises(LLMModelNotFoundError) as exc_info:
        same_model_provider.generate([LLMMessage(role="user", content="hi")])
    assert isinstance(exc_info.value, LLMProviderError)
    assert calls == ["gpt-5.1"]


def test_build_statute_seeds_uses_indiacode_gov_in() -> None:
    repo_root = Path(__file__).resolve().parents[3]
    text = (repo_root / "scripts" / "one-off" / "build-statute-seeds.py").read_text(
        encoding="utf-8"
    )
    assert "indiacode.nic.in" not in text
    assert "https://www.indiacode.gov.in/handle/123456789/2188" in text


def test_intelligent_review_source_budget_failure_detail_and_progress_milestones(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from tests.test_intelligent_reviews import (
        StaticReviewProvider,
        UnavailableReviewProvider,
        _queue,
        _review_payload,
        _setup,
    )

    # 1. Source budget allocates <= 28,000 chars total across 25 authorities (>= 600 chars each).
    long_docs = [
        SimpleNamespace(
            id=f"doc-{i}",
            title=f"Judgment {i}",
            neutral_citation=f"2026 INSC {i}",
            case_reference=f"CRL.A. {i}/2026",
            court_name="Supreme Court of India",
            decision_date=date(2026, 1, 1),
            document_text=(f"Paragraph {i} " + ("x" * 4000)),
            summary=f"Summary {i}",
        )
        for i in range(25)
    ]
    budgets = reviews_svc._allocate_source_budgets(long_docs)  # type: ignore[arg-type]
    assert len(budgets) == 25
    assert sum(budgets.values()) <= reviews_svc.MAX_TOTAL_SOURCE_CHARS
    assert all(b >= reviews_svc.MIN_SOURCE_CHARS_PER_AUTHORITY for b in budgets.values())

    # 2. Failed review populates failure_detail while leaving abstention_reason None.
    boot, matter_id, report_id, authority_ids, passages = _setup(client)
    token = str(boot["access_token"])
    monkeypatch.setattr(
        "caseops_api.services.intelligent_reviews.build_provider",
        lambda *a, **kw: UnavailableReviewProvider(_review_payload(authority_ids, passages)),
    )
    failed_id = _queue(
        client,
        token=token,
        matter_id=matter_id,
        report_id=report_id,
        authority_ids=authority_ids,
    )
    failed_review = client.get(
        f"/api/research/reviews/{failed_id}", headers=auth_headers(token)
    ).json()
    assert failed_review["state"] == "failed"
    assert failed_review["failure_detail"]
    assert "AI provider" in failed_review["failure_detail"]
    assert failed_review["abstention_reason"] is None

    # 3. Successful review records 20 -> 55 -> 85 -> 100 milestones and Completed message.
    milestones: list[tuple[int, str]] = []
    real_update = reviews_svc._update_review_progress

    def _spy_progress(session, review, *, progress: int, message: str) -> None:
        milestones.append((progress, message))
        real_update(session, review, progress=progress, message=message)

    monkeypatch.setattr(reviews_svc, "_update_review_progress", _spy_progress)
    monkeypatch.setattr(
        "caseops_api.services.intelligent_reviews.build_provider",
        lambda *a, **kw: StaticReviewProvider(_review_payload(authority_ids, passages)),
    )
    ok_id = _queue(
        client,
        token=token,
        matter_id=matter_id,
        report_id=report_id,
        authority_ids=authority_ids,
    )
    ok_review = client.get(f"/api/research/reviews/{ok_id}", headers=auth_headers(token)).json()
    assert ok_review["state"] == "ready"
    assert ok_review["progress"] == 100
    assert ok_review["progress_message"] == "Completed"
    assert ok_review["failure_detail"] is None
    assert [pct for pct, _ in milestones] == [20, 55, 85]


# ---------------------------------------------------------------------------
# AISH-09: Multilingual OCR readability, cross-lingual vector survival, 6 modes, backfill
# ---------------------------------------------------------------------------


def test_indic_ocr_readability_and_cross_lingual_vector_ranking() -> None:
    hindi_text = (
        'उच्चतम न्यायालय [2024] में धारा 138 "परक्राम्य लिखत अधिनियम" § 138 ¶ 12 '
        "पृष्ठ सं॰ 45 के अंतर्गत जमानत तथा\u200c\u200d चेक बाउंस प्रकरण में विस्तृत आदेश पारित किया गया।"
    )
    assert is_low_quality_ocr_text(hindi_text) is False
    # Raw JSON metadata lines still fail readability.
    assert is_low_quality_ocr_text('["Section 138 NI Act", "Section 143 NI Act"]') is True

    # Cross-lingual vector hit with 0 lexical overlap survives when similarity >= 0.35.
    high_sim = RetrievalCandidate(
        attachment_id="hin-1",
        attachment_name="Hindi Judgment",
        content=hindi_text,
        snippet_text=hindi_text,
        vector_similarity=0.52,
    )
    low_sim = RetrievalCandidate(
        attachment_id="hin-2",
        attachment_name="Low Sim",
        content=hindi_text,
        snippet_text=hindi_text,
        vector_similarity=0.20,
    )
    no_vec = RetrievalCandidate(
        attachment_id="hin-3",
        attachment_name="No Vec",
        content=hindi_text,
        snippet_text=hindi_text,
        vector_similarity=None,
    )
    ranked = rank_candidates(
        query="cheque bounce bail",
        candidates=[high_sim, low_sim, no_vec],
        limit=5,
    )
    assert [r.attachment_id for r in ranked] == ["hin-1"]
    assert ranked[0].cross_lingual_vector_hit is True
    assert ranked[0].snippet


def test_multilingual_search_all_6_modes_and_contextual_language_notice(
    client: TestClient,
) -> None:
    authorities_svc.clear_query_translation_cache()
    token = str(bootstrap_company(client)["access_token"])
    headers = auth_headers(token)

    suffix = uuid.uuid4().hex[:8]
    with get_session_factory()() as session:
        hin_doc = AuthorityDocument(
            source="ecourts-sc",
            adapter_name="test-multilingual",
            court_name="Supreme Court of India",
            forum_level=MatterForumLevel.SUPREME_COURT,
            document_type=AuthorityDocumentType.JUDGMENT,
            title=f"रमेश कुमार बनाम भारत संघ ({suffix})",
            case_reference="CRL.A. 138/2024",
            neutral_citation="2024 INSC 138",
            decision_date=date(2024, 6, 15),
            canonical_key=f"hin-multi-{suffix}",
            source_reference="2024_6_100_120_HIN.pdf",
            summary=(
                "परक्राम्य लिखत अधिनियम की धारा 138 के अंतर्गत चेक बाउंस एवं जमानत पर "
                "उच्चतम न्यायालय का महत्वपूर्ण निर्णय। Section 138 Cheque Bounce Bail."
            ),
            document_text=(
                "परक्राम्य लिखत अधिनियम की धारा 138 के अंतर्गत चेक बाउंस एवं जमानत पर "
                "उच्चतम न्यायालय का महत्वपूर्ण निर्णय। Section 138 Negotiable Instruments Act."
            ),
            parties_json=json.dumps(["रमेश कुमार", "भारत संघ"]),
            sections_cited_json=json.dumps(["Section 138 Negotiable Instruments Act"]),
            extracted_char_count=ORDINARY_JUDGMENT_CHARS,
            language="hin",
        )
        hin_doc.chunks = [
            AuthorityDocumentChunk(
                chunk_index=0,
                content=hin_doc.document_text,
                token_count=40,
            )
        ]
        en_doc = AuthorityDocument(
            source="ecourts-sc",
            adapter_name="test-multilingual",
            court_name="Supreme Court of India",
            forum_level=MatterForumLevel.SUPREME_COURT,
            document_type=AuthorityDocumentType.JUDGMENT,
            title=f"English Only Case {suffix}",
            case_reference="CRL.A. 138/2024",
            decision_date=date(2024, 6, 15),
            canonical_key=f"en-multi-{suffix}",
            source_reference="2024_6_200_220_EN.pdf",
            summary="English judgment on Section 138 Cheque Bounce Bail in Supreme Court of India.",
            document_text=(
                "English judgment on Section 138 Cheque Bounce Bail in Supreme Court of India."
            ),
            parties_json=json.dumps(["Ramesh Kumar", "Union of India"]),
            sections_cited_json=json.dumps(["Section 138 Negotiable Instruments Act"]),
            extracted_char_count=ORDINARY_JUDGMENT_CHARS,
            language="en",
        )
        en_doc.chunks = [
            AuthorityDocumentChunk(chunk_index=0, content=en_doc.document_text, token_count=30)
        ]
        session.add_all([hin_doc, en_doc])
        session.commit()
        hin_id = hin_doc.id
        en_id = en_doc.id

    # All 6 modes find the Hindi judgment when language="hin" and NEVER leak the English judgment.
    mode_queries = [
        ("keyword", "चेक बाउंस जमानत"),
        ("contextual", "चेक बाउंस धारा १३८ नोटिस"),
        ("exact_citation", "१३८/२०२४"),
        ("party", "रमेश कुमार"),
        ("court", "उच्चतम न्यायालय"),
        ("act_section", "धारा १३८"),
    ]
    for mode, query in mode_queries:
        resp = client.post(
            "/api/authorities/search",
            headers=headers,
            json={"query": query, "mode": mode, "language": "hin", "limit": 10},
        )
        assert resp.status_code == 200, f"{mode}: {resp.text}"
        ids = [r["authority_document_id"] for r in resp.json()["results"]]
        assert hin_id in ids, f"{mode} missed Hindi doc for {query!r}"
        assert en_id not in ids, f"{mode} leaked English doc into language=hin"

    # Zero-result contextual search in a non-English language names the language & All languages.
    zero = client.post(
        "/api/authorities/search",
        headers=headers,
        json={"query": "arbitration award", "mode": "contextual", "language": "tam", "limit": 10},
    )
    assert zero.status_code == 200, zero.text
    notice = zero.json()["coverage_notice"] or ""
    assert "Tamil" in notice
    assert "All languages" in notice


def test_backfill_authority_language_detect_script_flag(client: TestClient) -> None:
    _ = client
    suffix = uuid.uuid4().hex[:8]
    with get_session_factory()() as session:
        hi_doc = AuthorityDocument(
            source="ecourts-hc",
            adapter_name="script-test",
            court_name="Allahabad High Court",
            forum_level=MatterForumLevel.HIGH_COURT,
            document_type=AuthorityDocumentType.JUDGMENT,
            title="राम बनाम उत्तर प्रदेश राज्य",
            summary="धारा 138 के अंतर्गत जमानत का आदेश पारित किया गया।",
            document_text="धारा 138 के अंतर्गत जमानत का आदेश पारित किया गया।",
            decision_date=date(2024, 1, 1),
            canonical_key=f"script-hi-{suffix}",
            source_reference="UPHC010001_2024-01-01.pdf",
            extracted_char_count=ORDINARY_JUDGMENT_CHARS,
            language=None,
        )
        ta_doc = AuthorityDocument(
            source="ecourts-hc",
            adapter_name="script-test",
            court_name="Madras High Court",
            forum_level=MatterForumLevel.HIGH_COURT,
            document_type=AuthorityDocumentType.JUDGMENT,
            title="தமிழ்நாடு அரசு வழக்கு தீர்ப்பு",
            summary="உயர் நீதிமன்றம் ஜாமீன் மனு உத்தரவு பிறப்பித்தது.",
            document_text="உயர் நீதிமன்றம் ஜாமீன் மனு உத்தரவு பிறப்பித்தது.",
            decision_date=date(2024, 1, 1),
            canonical_key=f"script-ta-{suffix}",
            source_reference="TNHC010001_2024-01-01.pdf",
            extracted_char_count=ORDINARY_JUDGMENT_CHARS,
            language=None,
        )
        en_doc = AuthorityDocument(
            source="ecourts-hc",
            adapter_name="script-test",
            court_name="Delhi High Court",
            forum_level=MatterForumLevel.HIGH_COURT,
            document_type=AuthorityDocumentType.JUDGMENT,
            title="State v. Rajesh Verma",
            summary="Bail order passed by Delhi High Court.",
            document_text="Bail order passed by Delhi High Court.",
            decision_date=date(2024, 1, 1),
            canonical_key=f"script-en-{suffix}",
            source_reference="DLHC010001_2024-01-01.pdf",
            extracted_char_count=ORDINARY_JUDGMENT_CHARS,
            language=None,
        )
        session.add_all([hi_doc, ta_doc, en_doc])
        session.commit()
        ids = (hi_doc.id, ta_doc.id, en_doc.id)

    # Without --detect-script, none of the HC filenames carry a language tag.
    assert backfill_lang.main(["--apply"]) == 0
    with get_session_factory()() as session:
        assert session.get(AuthorityDocument, ids[0]).language is None
        assert session.get(AuthorityDocument, ids[1]).language is None
        assert session.get(AuthorityDocument, ids[2]).language is None

    # With --detect-script, Devanagari -> hin, Tamil -> tam, English stays None.
    assert backfill_lang.main(["--apply", "--detect-script"]) == 0
    with get_session_factory()() as session:
        assert session.get(AuthorityDocument, ids[0]).language == "hin"
        assert session.get(AuthorityDocument, ids[1]).language == "tam"
        assert session.get(AuthorityDocument, ids[2]).language is None


# ---------------------------------------------------------------------------
# AISH-10: Caching, bounded rerank, drafting batch-embed & manifest reuse
# ---------------------------------------------------------------------------


def test_query_embedding_cache_and_bounded_rerank_and_draft_manifest_reuse(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    authorities_svc.clear_query_embedding_cache()

    embed_calls: list[list[str]] = []

    class _SpyEmbedder:
        name = "voyage"
        model = "voyage-4-large"
        dimensions = 4

        def embed(self, texts: list[str], *, input_type: str = "query") -> EmbeddingResult:
            del input_type
            embed_calls.append(list(texts))
            return EmbeddingResult(
                vectors=[[0.1, 0.2, 0.3, 0.4] for _ in texts],
                provider=self.name,
                model=self.model,
                dimensions=4,
            )

    spy = _SpyEmbedder()
    v1 = authorities_svc.embed_queries_cached(spy, ["Section 138 bail"])
    v2 = authorities_svc.embed_queries_cached(spy, ["  Section   138   bail "])
    assert v1 == v2
    assert len(embed_calls) == 1

    # Mock provider skips cache.
    mock_calls = 0

    class _MockEmbedder:
        name = "mock"
        model = "mock-1"

        def embed(self, texts: list[str], *, input_type: str = "query") -> EmbeddingResult:
            nonlocal mock_calls
            del input_type
            mock_calls += 1
            return EmbeddingResult(
                vectors=[[1.0] for _ in texts], provider="mock", model="mock-1", dimensions=1
            )

    m_emb = _MockEmbedder()
    authorities_svc.embed_queries_cached(m_emb, ["same query"])
    authorities_svc.embed_queries_cached(m_emb, ["same query"])
    assert mock_calls == 2

    # update_draft_court_profile(regenerate=True) reuses source_manifest_json without retrieval.
    token = str(bootstrap_company(client)["access_token"])
    headers = auth_headers(token)
    matter_id = _create_matter(client, token, "PERF-REUSE")
    with get_session_factory()() as session:
        auth_doc = AuthorityDocument(
            source="ecourts-sc",
            adapter_name="test-perf-reuse",
            court_name="Supreme Court of India",
            forum_level=MatterForumLevel.SUPREME_COURT,
            document_type=AuthorityDocumentType.JUDGMENT,
            title="Arbitration Stay Precedent",
            case_reference="ARB.P. 77/2025",
            neutral_citation="2025 INSC 77",
            decision_date=date(2025, 3, 1),
            canonical_key=f"perf-reuse-{uuid.uuid4().hex[:8]}",
            source_reference="2025_3_10_20_EN.pdf",
            summary="Interim stay precedent in commercial arbitration and appeal matters.",
            document_text="Interim stay precedent in commercial arbitration and appeal matters.",
            extracted_char_count=ORDINARY_JUDGMENT_CHARS,
            language="en",
        )
        auth_doc.chunks = [
            AuthorityDocumentChunk(
                chunk_index=0,
                content=auth_doc.document_text,
                token_count=20,
            )
        ]
        session.add(auth_doc)
        session.commit()
    created = client.post(
        f"/api/matters/{matter_id}/drafts",
        headers=headers,
        json={"title": "Appeal Brief", "draft_type": "brief", "template_type": "appeal_memorandum"},
    )
    assert created.status_code == 200, created.text
    draft_id = created.json()["id"]
    gen = client.post(
        f"/api/matters/{matter_id}/drafts/{draft_id}/generate", headers=headers, json={}
    )
    assert gen.status_code == 200, gen.text

    retrieve_calls = 0
    real_retrieve = drafting_svc._retrieve_for_draft

    def _counting_retrieve(*args, **kwargs):
        nonlocal retrieve_calls
        retrieve_calls += 1
        return real_retrieve(*args, **kwargs)

    monkeypatch.setattr(drafting_svc, "_retrieve_for_draft", _counting_retrieve)
    updated = client.patch(
        f"/api/drafting/matters/{matter_id}/drafts/{draft_id}/court-profile",
        headers=headers,
        json={"court_profile_key": "delhi_hc", "regenerate": True},
    )
    assert updated.status_code == 200, updated.text
    # Manifest had authorities from initial generation -> zero fresh corpus retrieval calls.
    assert retrieve_calls == 0

    # _run_drafting_llm skips retry when remaining time budget is < 20s.
    llm_attempts = 0

    class _SlowBadProvider:
        name = "mock"
        model = "caseops-mock-1"
        timeout_seconds = 10.0

        def generate(self, messages, **kwargs):
            nonlocal llm_attempts
            del messages, kwargs
            llm_attempts += 1
            return LLMCompletion(
                text="not-json",
                provider="mock",
                model="caseops-mock-1",
                prompt_tokens=1,
                completion_tokens=1,
                latency_ms=1,
            )

    with get_session_factory()() as session:
        with pytest.raises(drafting_svc.HTTPException) as http_exc:
            drafting_svc._run_drafting_llm(
                session,
                llm=_SlowBadProvider(),
                messages=[LLMMessage(role="user", content="draft")],
                llm_context=drafting_svc.LLMCallContext(purpose="drafting"),
                time_budget_seconds=10.0,
            )
    assert http_exc.value.status_code == 422
    assert llm_attempts == 1


def test_research_answers_act_section_fallback_skips_rerank(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _ = client
    seen_calls: list[tuple[str, bool]] = []

    def _spy_retrieve(session, query, *, name_query, search_mode="contextual", skip_rerank=False):
        del session, query, name_query
        seen_calls.append((search_mode, skip_rerank))
        return []

    monkeypatch.setattr(research_answers, "_retrieve_judgments", _spy_retrieve)
    with get_session_factory()() as session:
        focus = research_answers._Focus(
            refs=(("ni-act-1881", "Section 138"),),
            origin="explicit",
            labels=("Section 138, NI Act",),
        )
        research_answers._select_judgments(session, "Section 138 cheque bounce", focus, None)
    assert ("act_section", True) in seen_calls


def test_court_profile_cache_keeps_portfolio_count_live(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    courts_analytics.clear_court_profile_cache()
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    headers = auth_headers(token)

    with get_session_factory()() as session:
        court = Court(
            id=str(uuid.uuid4()),
            name="Cache Test High Court",
            short_name="CTHC",
            forum_level="high_court",
            jurisdiction="India",
            is_active=True,
        )
        session.add(court)
        session.commit()
        court_id = court.id

    # Simulate PostgreSQL bind hash so cache activates in SQLite test harness.
    monkeypatch.setattr(courts_analytics, "_court_profile_bind_key", lambda _s: "pg-test-bind")
    analytics_calls: list[int] = []
    real_rows = courts_analytics._authority_rows_for_filter

    def _spy_rows(*args, **kwargs):
        analytics_calls.append(1)
        return real_rows(*args, **kwargs)

    monkeypatch.setattr(courts_analytics, "_authority_rows_for_filter", _spy_rows)

    with get_session_factory()() as session:
        first = courts_analytics.build_court_profile(
            session, company_id=company_id, court_id=court_id
        )
    assert first.portfolio_matter_count == 0
    assert len(analytics_calls) == 1

    # Add a tenant matter; corpus analytics stay cached while portfolio_count updates live.
    resp = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "title": "Live Portfolio Matter",
            "matter_code": "LIVE-PORT-1",
            "practice_area": "Civil",
            "forum_level": "high_court",
            "court_name": "Cache Test High Court",
            "client_name": "Aster Client",
            "status": "active",
        },
    )
    assert resp.status_code == 200, resp.text

    with get_session_factory()() as session:
        second = courts_analytics.build_court_profile(
            session, company_id=company_id, court_id=court_id
        )
    assert second.portfolio_matter_count == 1
    assert len(analytics_calls) == 1
    courts_analytics.clear_court_profile_cache()


# ---------------------------------------------------------------------------
# UDAY-03 & AISH-12: Drafting prefill fixes + 100% 46-template validation
# ---------------------------------------------------------------------------


def test_drafting_prefill_bug_a_transferor_case_number_and_bug_b_confirmed_extractions(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    headers = auth_headers(token)

    matter_resp = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "title": "Transfer Petition Matter",
            "matter_code": "TP-PREFILL-1",
            "practice_area": "Civil",
            "forum_level": "lower_court",
            "court_name": "District Court Patiala House",
            "case_number": "CS 789/2025",
            "client_name": "Rohan Sharma",
            "opposing_party": "Meera Nair",
            "status": "active",
        },
    )
    assert matter_resp.status_code == 200, matter_resp.text
    matter_id = matter_resp.json()["id"]

    # Seed confirmed extractions for deponent_age, deponent_occupation, counsel_enrollment_number,
    # AND instrument_type (which MUST remain excluded!).
    with get_session_factory()() as session:
        for key, label, val in (
            ("deponent_age", "Deponent age", "38"),
            ("deponent_occupation", "Deponent occupation", "Chartered Accountant"),
            ("counsel_enrollment_number", "Bar enrollment", "D/4567/2019"),
            ("instrument_type", "Instrument type", "Sale deed"),
        ):
            session.add(
                DraftingDataExtractionField(
                    company_id=company_id,
                    matter_id=matter_id,
                    field_key=key,
                    label=label,
                    proposed_value=val,
                    reviewed_value=val,
                    status=DraftingDataExtractionStatus.CONFIRMED,
                    confidence_band=DraftingDataConfidenceBand.HIGH,
                    value_hash=uuid.uuid4().hex,
                )
            )
        session.commit()

    # Bug A: case_number_in_transferor_court gets case_number, NOT court_name!
    tp = client.get(
        f"/api/drafting/matters/{matter_id}/prefill/transfer_petition",
        headers=headers,
    )
    assert tp.status_code == 200, tp.text
    assert tp.json()["values"]["case_number_in_transferor_court"] == "CS 789/2025"

    # Bug B: confirmed extractions prefill cleanly; instrument_type stays excluded.
    aff = client.get(
        f"/api/drafting/matters/{matter_id}/prefill/affidavit",
        headers=headers,
    )
    assert aff.status_code == 200, aff.text
    assert aff.json()["values"]["deponent_age"] == 38
    assert aff.json()["values"]["deponent_occupation"] == "Chartered Accountant"

    vak = client.get(
        f"/api/drafting/matters/{matter_id}/prefill/vakalatnama",
        headers=headers,
    )
    assert vak.status_code == 200, vak.text
    assert vak.json()["values"]["counsel_enrollment_number"] == "D/4567/2019"

    deed = client.get(
        f"/api/drafting/matters/{matter_id}/prefill/conveyancing_deed",
        headers=headers,
    )
    assert deed.status_code == 200, deed.text
    assert "instrument_type" not in deed.json()["values"]


def test_semantic_validation_covers_100_percent_of_46_templates_and_formats_filing_date() -> None:
    # 1. Every schema field across ALL 46 templates has a semantic role.
    for template_type in DraftTemplateType:
        schema = get_template_schema(template_type)
        for field in schema.fields:
            role = classify_field_semantic_role(
                field.name,
                label=field.label,
                kind=field.kind,
            )
            if field.kind in {"boolean", "enum"}:
                assert role == field.kind
            else:
                assert role is not None, (
                    f"{template_type.value}.{field.name} ({field.kind}) unvalidated"
                )

    # 2. Identifiers allow numeric/legal refs and reject garbage symbols.
    assert validate_draft_facts_semantics(
        "bail",
        {"fir_number": "145/2026", "police_station": "PS Saket"},
    ) == []
    assert validate_draft_facts_semantics(
        "cheque_bounce_notice",
        {"cheque_number": "001234", "cheque_amount_inr": 50000},
    ) == []
    assert validate_draft_facts_semantics(
        "written_statement",
        {"suit_number": "CS(COMM) 412/2026"},
    ) == []
    assert validate_draft_facts_semantics(
        "bail",
        {"fir_number": "@@@###"},
    )

    # 3. Bounded numeric checks across all 10 non-age numeric fields.
    assert validate_draft_facts_semantics("civil_suit", {"suit_valuation_inr": 0})
    assert validate_draft_facts_semantics("cheque_bounce_notice", {"cheque_amount_inr": -100})
    assert validate_draft_facts_semantics("probate_petition", {"estate_total_value_inr": 0})
    assert validate_draft_facts_semantics("bail", {"prior_bail_applications": 25})
    assert validate_draft_facts_semantics("criminal_complaint", {"witness_count": 99})
    assert validate_draft_facts_semantics("dv_quashing_petition", {"children_minor_count": -1})
    assert validate_draft_facts_semantics("appeal_memorandum", {"delay_condonation_days": 15000})
    assert validate_draft_facts_semantics("condonation_of_delay", {"delay_days": 25000})
    assert validate_draft_facts_semantics("filing_index_checklist", {"total_pages_estimate": 0})
    assert validate_draft_facts_semantics("property_dispute_notice", {"response_deadline_days": 3})
    assert (
        validate_draft_facts_semantics("property_dispute_notice", {"response_deadline_days": 15})
        == []
    )

    # 4. Bracketed placeholders allowed; numeric-only & blank required values rejected.
    assert (
        validate_draft_facts_semantics(
            "conveyancing_deed",
            {"governing_law": "[Law confirmed by reviewing counsel]"},
        )
        == []
    )
    assert validate_draft_facts_semantics("conveyancing_deed", {"governing_law": "123456"})
    assert validate_draft_facts_semantics("affidavit", {"deponent_name": "   "})

    # 5. Date accepts both YYYY-MM-DD and DD-MM-YYYY; error message specifies (DD-MM-YYYY).
    today = date(2026, 6, 1)
    assert (
        validate_draft_facts_semantics("affidavit", {"sworn_date": "01-06-2026"}, today=today)
        == []
    )
    assert (
        validate_draft_facts_semantics("affidavit", {"sworn_date": "2026-06-01"}, today=today)
        == []
    )
    bad_date = validate_draft_facts_semantics(
        "affidavit", {"sworn_date": "not-a-date"}, today=today
    )
    assert bad_date and "(DD-MM-YYYY)" in str(bad_date[0]["msg"])

    # 6. _recorded_matter_fact_lines formats filing_date as DD-MM-YYYY.
    fake_matter = SimpleNamespace(
        case_number="WP 10/2026",
        cnr_number=None,
        filing_number=None,
        filing_date=date(2026, 4, 9),
        court_forum_number=None,
    )
    lines = drafting_svc._recorded_matter_fact_lines(fake_matter, lawyer_name="Adv. A. Mehta")  # type: ignore[arg-type]
    assert any("09-04-2026" in line for line in lines)


# ---------------------------------------------------------------------------
# AISH-06: Tenant contract playbooks opt-in contract_type_key filter
# ---------------------------------------------------------------------------


def test_tenant_contract_playbooks_opt_in_contract_type_key_filter(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    headers = auth_headers(token)

    for name, ctype in (
        ("NDA Standard Playbook", "nda"),
        ("MSA Standard Playbook", "msa"),
        ("General Commercial Playbook", None),
    ):
        payload = {"name": name}
        if ctype is not None:
            payload["contract_type_key"] = ctype
        resp = client.post("/api/contracts/tenant-playbooks", headers=headers, json=payload)
        assert resp.status_code == 200, resp.text

    # Omitted filter returns all 3 playbooks.
    all_resp = client.get("/api/contracts/tenant-playbooks", headers=headers)
    assert all_resp.status_code == 200
    assert len(all_resp.json()["playbooks"]) == 3

    # Opt-in contract_type_key=nda returns nda + global (None), excluding msa.
    nda_resp = client.get(
        "/api/contracts/tenant-playbooks",
        headers=headers,
        params={"contract_type_key": "nda"},
    )
    assert nda_resp.status_code == 200
    names = {p["name"] for p in nda_resp.json()["playbooks"]}
    assert names == {"NDA Standard Playbook", "General Commercial Playbook"}


# ---------------------------------------------------------------------------
# AISH-02: Remaining backend display date standardizations (DD-MM-YYYY)
# ---------------------------------------------------------------------------


def test_display_dates_standardized_across_exports_transcripts_and_phone_reminders(
    client: TestClient,
) -> None:
    # 1. IP portfolio export columns use DD-MM-YYYY / DD-MM-YYYY HH:MM.
    fake_row = SimpleNamespace(
        source_application_on=date(2026, 3, 5),
        source_renewal_due_on=date(2036, 3, 5),
        application_created_at=datetime(2026, 3, 5, 14, 30, tzinfo=UTC),
        updated_at=datetime(2026, 4, 9, 8, 15, tzinfo=UTC),
    )
    assert ip_portfolio_workflow.EXPORT_COLUMNS["application_date"][1](fake_row) == "05-03-2026"
    assert ip_portfolio_workflow.EXPORT_COLUMNS["renewal_due_date"][1](fake_row) == "05-03-2036"
    assert ip_portfolio_workflow.EXPORT_COLUMNS["created_at"][1](fake_row) == "05-03-2026 14:30"
    assert ip_portfolio_workflow.EXPORT_COLUMNS["updated_at"][1](fake_row) == "09-04-2026 08:15"

    # 2. Workspace assistant transcript timestamp uses %d-%m-%Y, %H:%M <TZ>.
    when_str = workspace_assistant_transcript._when(
        datetime(2026, 4, 9, 4, 0, tzinfo=UTC), ZoneInfo("Asia/Kolkata")
    )
    assert when_str.startswith("09-04-2026, 09:30 ")

    # 3. Phone notification hearing reminder formats hearing date as DD-MM-YYYY.
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    matter_id = _create_matter(client, token, "PHONE-DATE-1")
    with get_session_factory()() as session:
        matter = session.get(Matter, matter_id)
        assert matter is not None
        hearing = MatterHearing(
            company_id=company_id,
            matter_id=matter_id,
            hearing_on=date(2026, 7, 4),
            hearing_time=time(10, 30),
            time_status="exact",
            forum_name="Delhi High Court",
            purpose="Arguments",
        )
        session.add(hearing)
        session.flush()
        intent = SimpleNamespace(
            matter=matter,
            ip_docket_id=None,
            company_id=company_id,
            source_type="hearing_reminder",
            schedule_source_type="matter_hearing",
            schedule_source_id=hearing.id,
        )
        tpl, variables = phone_notifications.template_for_intent(session, intent=intent)  # type: ignore[arg-type]
        assert tpl == "hearing_reminder"
        assert variables[1] == "04-07-2026"


def test_authority_search_cache_isolates_no_paid_providers_and_bounds_regional_cte(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from caseops_api.core.automated_test_context import (
        NO_PAID_PROVIDERS_VALUE,
        reset_automated_test_request,
        set_automated_test_request,
    )
    from caseops_api.services import authorities as authorities_service

    # 1. Verify non-English fallback CTE uses bounded lang_docs + chunk_index cap
    #    + HNSW-bypass order, and secondary query variants skip repeating the CTE scan.
    captured_sql: list[str] = []

    class _FakeSession:
        def get_bind(self):
            return SimpleNamespace(dialect=SimpleNamespace(name="postgresql"))

        def execute(self, stmt, *args, **kwargs):
            sql = str(stmt)
            captured_sql.append(sql)
            return SimpleNamespace(all=lambda: [])

        def in_transaction(self):
            return False

        def rollback(self):
            return None

    authorities_service._pg_prefilter_document_hits(
        _FakeSession(),  # type: ignore[arg-type]
        query_vector=[0.1, 0.2, 0.3],
        forum_level=None,
        court_name=None,
        document_type=None,
        limit=10,
        include_other_languages=True,
        language_filter="tam",
        allow_language_fallback=True,
    )
    assert any(
        "lang_docs" in sql and "+ " in sql and "chunk_index <" in sql for sql in captured_sql
    ), captured_sql

    captured_sql.clear()
    authorities_service._pg_prefilter_document_hits(
        _FakeSession(),  # type: ignore[arg-type]
        query_vector=[0.1, 0.2, 0.3],
        forum_level=None,
        court_name=None,
        document_type=None,
        limit=10,
        include_other_languages=True,
        language_filter="tam",
        allow_language_fallback=False,
    )
    assert not any("lang_docs" in sql for sql in captured_sql), captured_sql

    # 2. Verify search cache key separates paid-blocked vs normal requests.
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    call_flags: list[bool] = []

    def _fake_catalog(*args, **kwargs):
        blocked = authorities_service.paid_providers_blocked_for_request()
        call_flags.append(blocked)
        return []

    authorities_service._SEARCH_RESULTS_CACHE.clear()
    monkeypatch.setattr(authorities_service, "search_authority_catalog", _fake_catalog)

    tok = set_automated_test_request(NO_PAID_PROVIDERS_VALUE)
    try:
        r1 = client.post(
            "/api/authorities/search",
            headers={
                "Authorization": f"Bearer {token}",
                "x-caseops-automated-test": NO_PAID_PROVIDERS_VALUE,
            },
            json={
                "query": "cache isolation probe",
                "mode": "keyword",
                "language": "hin",
                "limit": 5,
            },
        )
        assert r1.status_code == 200
    finally:
        reset_automated_test_request(tok)

    r2 = client.post(
        "/api/authorities/search",
        headers={"Authorization": f"Bearer {token}"},
        json={"query": "cache isolation probe", "mode": "keyword", "language": "hin", "limit": 5},
    )
    assert r2.status_code == 200
    assert call_flags == [True, False]

