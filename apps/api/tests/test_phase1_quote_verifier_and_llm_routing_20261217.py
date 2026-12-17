"""Phase 1 (2026-12-17) — Universal Quote/Polarity Verifier & LLM ZDR/Reasoning Tests.

Covers:
1. GAP-38: ``quote_verifier`` (``extract_quoted_spans``, ``verify_quotes_against_sources``,
   ``check_citation_polarity_alignment``), ``citations.verify_citations`` +
   ``citations.verify_text_grounding``, and ``draft_validators.validate_draft`` /
   ``run_validators`` with user-supplied ``facts`` quote exemptions.
2. GAP-39: Purpose-aware ``_reasoning_effort_for_purpose`` & ``OpenAIProvider``
   ``reasoning_effort`` routing, Zero-Data-Retention (``store=False``) enforcement,
   ``is_zdr_required_for_tenant``, and ``PATCH /api/admin/tenant-ai-policy`` controls
   for ``allowed_models_drafting``, ``allowed_models_recommendations``,
   ``allowed_models_hearing_pack``, ``max_tokens_per_session``, and ``training_opt_in``.
"""
from __future__ import annotations

import sys
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import BaseModel
from sqlalchemy import select

from caseops_api.core.settings import get_settings
from caseops_api.db.models import Company
from caseops_api.db.session import get_session_factory
from caseops_api.services.citations import (
    Claim,
    SourceDoc,
    verify_citations,
    verify_text_grounding,
)
from caseops_api.services.draft_validators import run_validators, validate_draft
from caseops_api.services.llm import (
    PURPOSE_ASSISTANT,
    PURPOSE_RESEARCH,
    LLMCallContext,
    LLMMessage,
    OpenAIProvider,
    _reasoning_effort_for_purpose,
    build_provider,
    clear_openai_client_cache,
    generate_structured,
    zero_data_retention_context,
)
from caseops_api.services.quote_verifier import (
    QuoteSource,
    check_citation_polarity_alignment,
    extract_quoted_spans,
    verify_quotes_against_sources,
)
from caseops_api.services.tenant_ai_policy import (
    is_model_allowed,
    is_session_token_budget_allowed,
    is_zdr_required_for_tenant,
    resolve_tenant_policy,
)
from tests.test_auth_company import auth_headers, bootstrap_company

# ---------------------------------------------------------------------------
# 1. Quote Extraction, Verbatim Match, Ellipsis-Splice & Negation Omission
# ---------------------------------------------------------------------------

_SARFAESI_SOURCE = QuoteSource(
    identifier="2023:INSC:812",
    full_text=(
        "The High Court observed: “A writ petition under Article 226 of the "
        "Constitution is not maintainable where an efficacious statutory remedy "
        "under Section 17 of the SARFAESI Act is available to the aggrieved borrower.” "
        "Further, where principles of natural justice are flagrantly breached, "
        "extraordinary writ jurisdiction may be exercised sparingly by the High Court."
    ),
)


def test_extract_quoted_spans_captures_quotes_and_skips_defined_terms() -> None:
    draft_text = (
        'The Securitisation Act ("the Act") governs enforcement by the creditor '
        '(hereinafter referred to as "the Secured Respondent Corporation"). '
        'The Supreme Court held that "extraordinary writ jurisdiction may be '
        'exercised sparingly by the High Court" and further cautioned: '
        "“A writ petition under Article 226 of the Constitution is not maintainable "
        "where an efficacious statutory remedy under Section 17 of the SARFAESI Act "
        'is available.”\n\n'
        "> Where principles of natural justice are flagrantly breached,\n"
        "> extraordinary writ jurisdiction may be exercised sparingly by the High Court."
    )
    spans = extract_quoted_spans(draft_text)
    assert len(spans) == 3
    kinds = [s.kind for s in spans]
    assert kinds.count("inline_quote") == 2
    assert kinds.count("blockquote") == 1
    extracted_texts = " | ".join(s.text for s in spans)
    assert "the Act" not in extracted_texts
    assert "Secured Respondent Corporation" not in extracted_texts


def test_verbatim_quote_passes_with_typography_and_case_normalization() -> None:
    draft_text = (
        'In [2023:INSC:812], the Bench held that "[w]here principles of natural '
        "justice are flagrantly breached, extraordinary writ jurisdiction may be "
        'exercised sparingly by the High Court."'
    )
    report = verify_quotes_against_sources(draft_text, [_SARFAESI_SOURCE])
    assert report.has_quotes
    assert report.all_verified
    assert report.checks[0].status == "verified"
    assert report.checks[0].source_identifier == "2023:INSC:812"


def test_fabricated_quote_is_rejected_as_unverified_quote() -> None:
    draft_text = (
        'In [2023:INSC:812], the Supreme Court declared that "every borrower has an '
        "unconditional fundamental right to invoke Article 226 prior to Section 17 "
        'proceedings."'
    )
    report = verify_quotes_against_sources(draft_text, [_SARFAESI_SOURCE])
    assert not report.all_verified
    assert len(report.unverified_checks) == 1
    assert report.unverified_checks[0].status == "unverified_quote"


def test_valid_ellipsis_splice_passes_when_ordered_within_window_without_negation() -> None:
    source = QuoteSource(
        identifier="2024:DHC:410",
        full_text=(
            "Under Section 34 of the Arbitration and Conciliation Act, 1996, "
            "an arbitral award rendered in a domestic commercial dispute between "
            "Indian companies may be set aside on the ground of patent illegality "
            "appearing on the face of the award."
        ),
    )
    draft_text = (
        'As held in [2024:DHC:410], "an arbitral award rendered in a domestic '
        "commercial dispute ... may be set aside on the ground of patent illegality "
        'appearing on the face of the award."'
    )
    report = verify_quotes_against_sources(draft_text, [source])
    assert report.all_verified
    assert report.checks[0].status == "ellipsis_verified"


def test_ellipsis_splice_hiding_not_is_flagged_as_ellipsis_negation_omitted() -> None:
    distorted_draft = (
        'The Supreme Court held in [2023:INSC:812]: “A writ petition under '
        "Article 226 of the Constitution ... maintainable where an efficacious "
        'statutory remedy under Section 17 of the SARFAESI Act is available.”'
    )
    report = verify_quotes_against_sources(distorted_draft, [_SARFAESI_SOURCE])
    assert not report.all_verified
    issue = report.unverified_checks[0]
    assert issue.status == "ellipsis_negation_omitted"
    assert issue.omitted_qualifier == "not"


def test_ellipsis_splice_beyond_2000_char_window_is_rejected() -> None:
    filler = " The tribunal recorded extensive procedural history regarding exhibits." * 40
    assert len(filler) > 2200
    long_source = QuoteSource(
        identifier="2024:DHC:999",
        full_text=(
            "The preliminary objection raised by the first respondent was heard."
            + filler
            + " Eventually final costs were awarded in favour of the claimant."
        ),
    )
    spliced = (
        '"The preliminary objection raised by the first respondent ... '
        'final costs were awarded in favour of the claimant."'
    )
    report = verify_quotes_against_sources(spliced, [long_source])
    assert not report.all_verified
    assert report.unverified_checks[0].status == "unverified_quote"


def test_draft_validators_flags_fabricated_blockquote_but_exempts_user_facts() -> None:
    client_facts = [
        "Client served a demand notice dated 14.02.2026 stating: "
        '"You are hereby called upon to pay Rs. 45,00,000 within fifteen days '
        'from receipt of this notice failing which recovery proceedings will follow."'
    ]
    sources = [
        SourceDoc(
            identifier="2023:INSC:812",
            text=_SARFAESI_SOURCE.full_text,
        )
    ]

    # 1. Draft quoting the client's demand notice from `facts` + valid source quote -> clean.
    clean_body = (
        "The Petitioner issued a demand notice stating:\n\n"
        "> You are hereby called upon to pay Rs. 45,00,000 within fifteen days "
        "from receipt of this notice failing which recovery proceedings will follow.\n\n"
        'As settled in [2023:INSC:812], "extraordinary writ jurisdiction may be '
        'exercised sparingly by the High Court."'
    )
    clean_findings = validate_draft(
        clean_body,
        ["2023:INSC:812"],
        sources=sources,
        facts=client_facts,
    )
    quote_codes = {
        f.code
        for f in clean_findings
        if f.code
        in {
            "citation.unverified_quote",
            "citation.ellipsis_negation_omitted",
            "citation.polarity_contradiction",
        }
    }
    assert quote_codes == set()

    # 2. Draft with a fabricated blockquote (>= 25 chars) + ellipsis negation distortion -> flagged.
    bad_body = (
        "In [2023:INSC:812], the Court laid down:\n\n"
        "> Every High Court is mandatorily bound to stay auction proceedings under "
        "Article 226 without requiring any statutory pre-deposit.\n\n"
        'Further, "A writ petition under Article 226 of the Constitution ... '
        "maintainable where an efficacious statutory remedy under Section 17 of "
        'the SARFAESI Act is available."'
    )
    bad_findings = run_validators(
        bad_body,
        ["2023:INSC:812"],
        sources=sources,
        facts=client_facts,
    )
    bad_codes = {f.code for f in bad_findings}
    assert "citation.unverified_quote" in bad_codes
    assert "citation.ellipsis_negation_omitted" in bad_codes


# ---------------------------------------------------------------------------
# 2. Proposition Polarity Entailment & Double-Negative Handling
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("claim_sentence", "source_passage", "expected_concept"),
    [
        (
            "The present writ petition is maintainable before this Court [1].",
            "Held: The writ petition is not maintainable in view of the statutory appeal.",
            "maintainability",
        ),
        (
            "Delay beyond the statutory period and limitation is condonable under Section 5 [1].",
            "The application is barred by limitation and delay cannot be condoned.",
            "limitation",
        ),
        (
            "An ad-interim injunction must be granted to restrain alienation [1].",
            "An interim injunction cannot be granted where damages provide adequate relief.",
            "relief_grant",
        ),
        (
            "The arbitration clause binds non-signatories in the corporate group [1].",
            "Held that the arbitration clause does not bind non-signatories without consent.",
            "binding_effect",
        ),
    ],
)
def test_polarity_contradictions_are_detected(
    claim_sentence: str,
    source_passage: str,
    expected_concept: str,
) -> None:
    result = check_citation_polarity_alignment(claim_sentence, source_passage)
    assert result.contradicted
    assert not result.aligned
    assert result.reason == "polarity_contradiction"
    assert any(c.concept == expected_concept for c in result.contradictions)


@pytest.mark.parametrize(
    ("claim_sentence", "double_negative_source"),
    [
        (
            "The writ petition is maintainable under Article 226 [1].",
            "It cannot be said to be not maintainable before the High Court.",
        ),
        (
            "The claim is within limitation and condonable on the record [1].",
            "The suit is not barred by limitation under the Limitation Act.",
        ),
        (
            "The writ petition is maintainable where natural justice is violated [1].",
            "There is no doubt that the writ petition is maintainable in such cases.",
        ),
    ],
)
def test_double_negatives_are_not_false_flagged(
    claim_sentence: str,
    double_negative_source: str,
) -> None:
    result = check_citation_polarity_alignment(claim_sentence, double_negative_source)
    assert result.aligned
    assert not result.contradicted
    assert result.contradictions == ()


def test_citations_service_polarity_and_verify_text_grounding() -> None:
    adverse_source = SourceDoc(
        identifier="2023:INSC:501",
        text="The Supreme Court held that the writ petition is not maintainable in law.",
    )
    report = verify_citations(
        [
            Claim(
                citation="[1] 2023:INSC:501",
                proposition="The writ petition is maintainable in law.",
            )
        ],
        [adverse_source],
    )
    assert not report.all_verified
    assert report.checks[0].reason == "polarity_contradiction"

    grounding = verify_text_grounding(
        "Therefore, the writ petition is maintainable in law [1].",
        [adverse_source],
    )
    assert not grounding.verified
    assert len(grounding.polarity_contradictions) == 1
    assert grounding.warnings


# ---------------------------------------------------------------------------
# 3. Purpose-Aware reasoning_effort, ZDR store=False, & Tenant AI Policy PATCH
# ---------------------------------------------------------------------------


class _SimpleSchema(BaseModel):
    ok: bool


def _install_fake_openai_capture(
    monkeypatch: pytest.MonkeyPatch, captured_calls: list[dict[str, Any]]
) -> None:
    import openai as real_openai

    class _FakeCompletions:
        def create(self, **kwargs: Any) -> Any:
            captured_calls.append({"method": "create", **kwargs})

            class _Choice:
                class message:
                    content = '{"ok": true}'

            class _Resp:
                choices = [_Choice()]
                usage = type("U", (), {"prompt_tokens": 4, "completion_tokens": 2})()

            return _Resp()

        def parse(self, **kwargs: Any) -> Any:
            captured_calls.append({"method": "parse", **kwargs})
            schema = kwargs["response_format"]

            class _Message:
                content = '{"ok": true}'
                refusal = None
                parsed = schema(ok=True)

            class _Choice:
                message = _Message()

            class _Resp:
                choices = [_Choice()]
                usage = type("U", (), {"prompt_tokens": 4, "completion_tokens": 2})()

            return _Resp()

    class _FakeChat:
        completions = _FakeCompletions()

    class _FakeClient:
        def __init__(self, *_args: Any, **_kwargs: Any) -> None:
            self.chat = _FakeChat()

    fake_mod = type(
        "FakeOpenAI",
        (),
        {
            "OpenAI": _FakeClient,
            "pydantic_function_tool": staticmethod(real_openai.pydantic_function_tool),
            "LengthFinishReasonError": type("LengthErr", (Exception,), {}),
            "ContentFilterFinishReasonError": type("FilterErr", (Exception,), {}),
        },
    )
    clear_openai_client_cache()
    monkeypatch.setitem(sys.modules, "openai", fake_mod)


def test_purpose_aware_reasoning_effort_helper_and_provider_routing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    get_settings.cache_clear()
    assert _reasoning_effort_for_purpose("research") == "medium"
    assert _reasoning_effort_for_purpose("brief_analysis") == "medium"
    assert _reasoning_effort_for_purpose("intelligent_review") == "medium"
    assert _reasoning_effort_for_purpose("assistant") == "low"
    assert _reasoning_effort_for_purpose("preview") == "low"
    assert _reasoning_effort_for_purpose("classification") == "low"
    assert _reasoning_effort_for_purpose(None) == "low"

    captured: list[dict[str, Any]] = []
    _install_fake_openai_capture(monkeypatch, captured)
    monkeypatch.setenv("CASEOPS_LLM_PROVIDER", "openai")
    monkeypatch.setenv("CASEOPS_LLM_API_KEY", "sk-test-routing")
    monkeypatch.setenv("CASEOPS_LLM_MODEL", "gpt-5.1")
    monkeypatch.setattr("caseops_api.services.llm.reserve_paid_ai_call", lambda **_kw: object())
    monkeypatch.setattr("caseops_api.services.llm.assert_paid_ai_dispatch", lambda _a: None)
    get_settings.cache_clear()

    try:
        research_provider = build_provider(
            purpose=PURPOSE_RESEARCH, availability_fallback=False
        )
        assistant_provider = build_provider(
            purpose=PURPOSE_ASSISTANT, availability_fallback=False
        )
        research_provider.generate([LLMMessage(role="user", content="Analyze authorities")])
        assistant_provider.generate([LLMMessage(role="user", content="Quick lookup")])
    finally:
        get_settings.cache_clear()
        clear_openai_client_cache()

    assert captured[0]["reasoning_effort"] == "medium"
    assert captured[1]["reasoning_effort"] == "low"


def test_zdr_store_false_via_env_context_and_tenant_policy(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    company_id = str(bootstrap["company"]["id"])

    Session = get_session_factory()
    with Session() as session:
        default_policy = resolve_tenant_policy(session, company_id=company_id)
        assert default_policy.training_opt_in is False
        assert is_zdr_required_for_tenant(default_policy) is True
        assert is_zdr_required_for_tenant(session, company_id=company_id) is True

    captured: list[dict[str, Any]] = []
    _install_fake_openai_capture(monkeypatch, captured)
    monkeypatch.setattr("caseops_api.services.llm.reserve_paid_ai_call", lambda **_kw: object())
    monkeypatch.setattr("caseops_api.services.llm.assert_paid_ai_dispatch", lambda _a: None)

    provider = OpenAIProvider(model="gpt-5.1", api_key="sk-zdr")

    # 1. Context-scoped ZDR -> store=False
    with zero_data_retention_context(True):
        provider.generate([LLMMessage(role="user", content="Privileged brief")])
    assert captured[-1]["store"] is False

    # 2. Tenant policy default (training_opt_in=False) on generate_structured -> store=False
    with Session() as session:
        validated, _ = generate_structured(
            provider,
            schema=_SimpleSchema,
            messages=[LLMMessage(role="user", content="Research query")],
            context=LLMCallContext(tenant_id=company_id, purpose="research"),
            session=session,
        )
    assert validated.ok is True
    assert captured[-1]["store"] is False
    assert captured[-1]["reasoning_effort"] == "medium"

    # 3. Admin opts tenant into training_opt_in=True -> ZDR no longer required
    opt_in_resp = client.patch(
        "/api/admin/tenant-ai-policy",
        headers=auth_headers(token),
        json={"training_opt_in": True},
    )
    assert opt_in_resp.status_code == 200, opt_in_resp.text
    assert opt_in_resp.json()["training_opt_in"] is True
    assert opt_in_resp.json()["zero_data_retention_required"] is False

    with Session() as session:
        updated_policy = resolve_tenant_policy(session, company_id=company_id)
        assert is_zdr_required_for_tenant(updated_policy) is False
        generate_structured(
            provider,
            schema=_SimpleSchema,
            messages=[LLMMessage(role="user", content="Opted-in query")],
            context=LLMCallContext(tenant_id=company_id, purpose="assistant"),
            session=session,
        )
    assert "store" not in captured[-1]
    assert captured[-1]["reasoning_effort"] == "low"
    clear_openai_client_cache()


def test_patch_tenant_ai_policy_updates_all_purpose_allowlists_and_session_cap(
    client: TestClient,
) -> None:
    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])

    initial = client.get("/api/admin/tenant-ai-policy", headers=auth_headers(token))
    assert initial.status_code == 200, initial.text
    assert initial.json()["allowed_models_drafting"] == []
    assert initial.json()["max_tokens_per_session"] == 16384
    assert initial.json()["zero_data_retention_required"] is True

    patched = client.patch(
        "/api/admin/tenant-ai-policy",
        headers=auth_headers(token),
        json={
            "allowed_models_drafting": ["gpt-5.1", "gpt-6-luna"],
            "allowed_models_recommendations": ["gpt-6-luna"],
            "allowed_models_hearing_pack": ["gpt-5.1"],
            "allowed_models_assistant": ["gpt-6-luna"],
            "max_tokens_per_session": 24576,
            "training_opt_in": False,
            "expected_version": 1,
        },
    )
    assert patched.status_code == 200, patched.text
    body = patched.json()
    assert body["allowed_models_drafting"] == ["gpt-5.1", "gpt-6-luna"]
    assert body["allowed_models_recommendations"] == ["gpt-6-luna"]
    assert body["allowed_models_hearing_pack"] == ["gpt-5.1"]
    assert body["allowed_models_assistant"] == ["gpt-6-luna"]
    assert body["max_tokens_per_session"] == 24576
    assert body["training_opt_in"] is False
    assert body["zero_data_retention_required"] is True
    assert body["policy_version"] == 2

    # Verify DB resolution & helper guards match the patched values.
    Session = get_session_factory()
    with Session() as session:
        company = session.scalar(select(Company))
        assert company is not None
        resolved = resolve_tenant_policy(session, company_id=company.id)
        assert is_model_allowed(resolved, purpose="drafting", model="gpt-5.1") is True
        assert is_model_allowed(resolved, purpose="drafting", model="unapproved-model") is False
        assert is_model_allowed(resolved, purpose="recommendations", model="gpt-6-luna") is True
        assert is_model_allowed(resolved, purpose="hearing_pack", model="gpt-6-luna") is False
        assert is_session_token_budget_allowed(resolved, requested_tokens=24576) is True
        assert is_session_token_budget_allowed(resolved, requested_tokens=24577) is False

    # Blank model names are rejected with 422 just like assistant allowlist validation.
    invalid = client.patch(
        "/api/admin/tenant-ai-policy",
        headers=auth_headers(token),
        json={"allowed_models_drafting": ["   "]},
    )
    assert invalid.status_code == 422
