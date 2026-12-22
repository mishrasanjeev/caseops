"""Regressions for offline-vector model compatibility and recommendation Act+Section fallback.

Prod-verify runs 50933979058 (dbad1b17) and 50971696316 (9bfd2e34) surfaced a
422 in ``recommendations-grounding-2026-04-29-prod.spec.ts`` after PR #842
correctly added generic legal nouns ("Arbitration", "Conciliation") to
``_CASE_NAME_STOPWORDS``:

1. Under ``X-CaseOps-Automated-Test: no-paid-providers``, ``embeddings.build_provider``
   returns ``MockProvider(model="caseops-automated-test-embed")`` whose SHA-256
   vectors live in an incomparable vector space relative to production
   PostgreSQL's ``voyage-4-large`` HNSW index.
2. When vector search is unavailable (offline automated verification or a live
   embedding outage), ``recommendations._gather_authorities_with_trace`` now
   mirrors ``research_answers.py`` by running an explicit indexed
   ``search_mode="act_section"`` pass whenever the matter explicitly names both
   a recognised Act and Section — while keeping ``search_authority_catalog``'s
   ``keyword``/``contextual`` contract untouched.
"""

from __future__ import annotations

import json
from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.dialects import postgresql

from caseops_api.core.automated_test_context import (
    NO_PAID_PROVIDERS_HEADER,
    NO_PAID_PROVIDERS_VALUE,
    reset_automated_test_request,
    set_automated_test_request,
)
from caseops_api.db.models import (
    AuthorityDocument,
    AuthorityDocumentChunk,
    AuthorityDocumentType,
    AuthorityStatuteReference,
    Statute,
    StatuteSection,
)
from caseops_api.db.session import _proven_read_statement, get_session_factory
from caseops_api.services import authorities, recommendations
from tests.test_auth_company import auth_headers, bootstrap_company

SECTION_34_QUERY = (
    "Section 34 patent illegality challenge Arbitration Limited challenge under "
    "Section 34 of the Arbitration and Conciliation Act, 1996 on patent "
    "illegality grounds."
)
ORDINARY_CHARS = 12_000


class _ProbeRecorder:
    bind = SimpleNamespace(dialect=SimpleNamespace(name="postgresql"))

    def __init__(self, first_row):
        self.first_row = first_row
        self.statements = []

    def execute(self, statement, *_args, **_kwargs):
        self.statements.append(statement)
        return SimpleNamespace(first=lambda: self.first_row)


def _seed_unrelated_recent_docs(session, count: int) -> list[str]:
    base_date = date(2026, 12, 1)
    ids: list[str] = []
    for idx in range(count):
        body = (
            f"Routine municipal electricity tariff miscellaneous docket {idx} "
            "concerning meter inspection schedule and billing ledger reconciliation. "
        ) * 15
        doc = AuthorityDocument(
            source="test-crowded-corpus",
            adapter_name="test",
            court_name="High Court of Judicature",
            forum_level="high_court",
            document_type=AuthorityDocumentType.JUDGMENT,
            title=f"Municipal Tariff Matter {idx} v. Electricity Board",
            case_reference=f"W.P.(C) {9000 + idx}/2026",
            decision_date=base_date - timedelta(days=idx % 10),
            canonical_key=f"crowd-unrelated-{idx}-{uuid4().hex[:8]}",
            source_reference=f"https://official.example.test/crowd/{idx}.pdf",
            summary="Routine electricity meter inspection and tariff dispute.",
            document_text=body,
            extracted_char_count=ORDINARY_CHARS,
            language="en",
            retrieved_at=datetime(2026, 12, 1, tzinfo=UTC),
        )
        doc.chunks = [
            AuthorityDocumentChunk(
                chunk_index=0,
                content=body[:1200],
                token_count=120,
            )
        ]
        session.add(doc)
        session.flush()
        ids.append(doc.id)
    return ids


def _seed_section34_judgment(
    session,
    *,
    via_statute_ref: bool = False,
    via_sections_cited: bool = True,
    short: bool = False,
    language: str = "en",
) -> str:
    body = (
        "Under Section 34 of the Arbitration and Conciliation Act, 1996, an "
        "arbitral award may be set aside where patent illegality appears on the "
        "face of the award going to the root of the matter and contravening "
        "fundamental Indian arbitration jurisprudence. "
    ) * 15
    doc = AuthorityDocument(
        source="test-sc-arbitration",
        adapter_name="test",
        court_name="Supreme Court of India",
        forum_level="supreme_court",
        document_type=AuthorityDocumentType.JUDGMENT,
        title="Ssangyong Engineering & Construction Co. Ltd. v. NHAI",
        case_reference="2019 INSC 645",
        neutral_citation="2019 INSC 645",
        decision_date=date(2019, 5, 8),
        canonical_key=f"arb-s34-{uuid4().hex[:10]}",
        source_reference="https://official.example.test/sc/2019-insc-645.pdf",
        summary=(
            "Leading Supreme Court precedent on patent illegality under "
            "Section 34 of the Arbitration and Conciliation Act, 1996."
        ),
        document_text=body,
        sections_cited_json=(
            json.dumps(["Section 34 of the Arbitration and Conciliation Act, 1996"])
            if via_sections_cited
            else None
        ),
        extracted_char_count=300 if short else ORDINARY_CHARS,
        language=language,
        retrieved_at=datetime(2026, 12, 1, tzinfo=UTC),
    )
    doc.chunks = [
        AuthorityDocumentChunk(
            chunk_index=0,
            content=body[:1200],
            token_count=120,
        )
    ]
    session.add(doc)
    session.flush()

    if via_statute_ref:
        statute = session.get(Statute, "arbitration-1996")
        if statute is None:
            statute = Statute(
                id="arbitration-1996",
                short_name="Arbitration and Conciliation Act, 1996",
                long_name="The Arbitration and Conciliation Act, 1996",
                jurisdiction="India",
                source_status="verified",
                verification_status="verified_official",
            )
            session.add(statute)
            session.flush()
        section = StatuteSection(
            statute_id="arbitration-1996",
            section_number="Section 34",
            section_label="Application for setting aside arbitral award",
            section_text=(
                "Recourse to a Court against an arbitral award may be made only by an "
                "application for setting aside such award."
            ),
            ordinal=34,
        )
        session.add(section)
        session.flush()
        session.add(
            AuthorityStatuteReference(
                authority_id=doc.id,
                section_id=section.id,
            )
        )
        session.flush()

    return doc.id


def test_pg_embedding_compatible_with_request_skips_probe_on_human_traffic() -> None:
    recorder = _ProbeRecorder(first_row=None)
    assert authorities._pg_embedding_compatible_with_request(recorder) is True  # type: ignore[arg-type]
    assert recorder.statements == []


def test_pg_embedding_compatible_with_request_probes_indexed_model_under_no_paid_header() -> None:
    token = set_automated_test_request(NO_PAID_PROVIDERS_VALUE)
    try:
        mismatched = _ProbeRecorder(first_row=None)
        assert authorities._pg_embedding_compatible_with_request(mismatched) is False  # type: ignore[arg-type]
        assert len(mismatched.statements) == 1
        stmt = mismatched.statements[0]
        assert _proven_read_statement(stmt)
        sql = str(stmt.compile(dialect=postgresql.dialect()))
        assert "authority_document_chunks" in sql
        assert "embedding_model" in sql
        assert stmt._limit_clause.value == 1

        compatible = _ProbeRecorder(first_row=(1,))
        assert authorities._pg_embedding_compatible_with_request(compatible) is True  # type: ignore[arg-type]
        assert len(compatible.statements) == 1
    finally:
        reset_automated_test_request(token)


def test_search_authority_catalog_skips_hnsw_for_mismatched_offline_embedder(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    del client
    with get_session_factory()() as session:
        _seed_unrelated_recent_docs(session, 60)
        arb_id = _seed_section34_judgment(session, via_sections_cited=True)
        session.commit()

    embed_calls: list[list[str]] = []
    hnsw_calls: list[object] = []
    monkeypatch.setattr(authorities, "_pg_embedding_scope_available", lambda *a, **kw: True)
    monkeypatch.setattr(authorities, "_pg_embedding_compatible_with_request", lambda _s: False)
    monkeypatch.setattr(
        authorities,
        "_embed_query_variants",
        lambda queries: embed_calls.append(list(queries)) or [[0.1] * 1024],
    )
    monkeypatch.setattr(
        authorities,
        "_pg_prefilter_document_hits",
        lambda *a, **kw: hnsw_calls.append(a) or [],
    )

    token = set_automated_test_request(NO_PAID_PROVIDERS_VALUE)
    try:
        with get_session_factory()() as session:
            # Keyword/contextual search skips mismatched HNSW AND stays on its
            # existing vectorless recency contract (never hiding contextual
            # preconditions such as test_research_answer_focus_act_section).
            contextual_results = authorities.search_authority_catalog(
                session,
                query=SECTION_34_QUERY,
                limit=18,
                forum_level=None,
            )
    finally:
        reset_automated_test_request(token)

    assert embed_calls == []
    assert hnsw_calls == []
    assert arb_id not in {row.authority_document_id for row in contextual_results}


@pytest.mark.parametrize(
    ("via_statute_ref", "via_sections_cited"),
    [(True, False), (False, True)],
    ids=["statute-reference-join", "sections-cited-trigram"],
)
def test_recommendations_gather_authorities_rescues_act_section_over_crowded_corpus(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    via_statute_ref: bool,
    via_sections_cited: bool,
) -> None:
    del client
    with get_session_factory()() as session:
        _seed_unrelated_recent_docs(session, 60)
        short_id = _seed_section34_judgment(session, short=True)
        hindi_id = _seed_section34_judgment(session, language="hi")
        arb_id = _seed_section34_judgment(
            session,
            via_statute_ref=via_statute_ref,
            via_sections_cited=via_sections_cited,
        )
        session.commit()

    monkeypatch.setattr(authorities, "_pg_embedding_scope_available", lambda *a, **kw: True)
    monkeypatch.setattr(authorities, "_pg_embedding_compatible_with_request", lambda _s: False)

    token = set_automated_test_request(NO_PAID_PROVIDERS_VALUE)
    try:
        with get_session_factory()() as session:
            picked, _trace = recommendations._gather_authorities_with_trace(
                session,
                query=SECTION_34_QUERY,
                forum_level="high_court",
            )
    finally:
        reset_automated_test_request(token)

    picked_ids = [item.authority_document_id for item in picked]
    assert arb_id in picked_ids
    assert short_id not in picked_ids
    assert hindi_id not in picked_ids


def test_recommendations_gather_authorities_does_not_call_act_section_for_bare_section_queries(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    del client
    calls: list[dict[str, object]] = []

    def _spy(session, **kwargs):
        del session
        calls.append(kwargs)
        return []

    monkeypatch.setattr(recommendations, "search_authority_catalog", _spy)
    with get_session_factory()() as session:
        recommendations._gather_authorities_with_trace(
            session,
            query="explain the section 138?",
            forum_level="high_court",
        )
    assert len(calls) == 1
    assert "search_mode" not in calls[0]


def test_recommendations_grounding_section34_succeeds_under_no_paid_header_with_crowded_corpus(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """End-to-end mirror of recommendations-grounding-2026-04-29-prod.spec.ts."""
    boot = bootstrap_company(client)
    headers = {
        **auth_headers(boot["access_token"]),
        NO_PAID_PROVIDERS_HEADER: NO_PAID_PROVIDERS_VALUE,
    }
    with get_session_factory()() as session:
        _seed_unrelated_recent_docs(session, 65)
        _seed_section34_judgment(session, via_sections_cited=True)
        session.commit()

    monkeypatch.setattr(authorities, "_pg_embedding_scope_available", lambda *a, **kw: True)
    monkeypatch.setattr(authorities, "_pg_embedding_compatible_with_request", lambda _s: False)

    matter_resp = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "title": "Section 34 patent illegality challenge",
            "matter_code": f"GROUND-{uuid4().hex[:6]}",
            "practice_area": "Arbitration",
            "forum_level": "high_court",
            "court_name": "Delhi High Court",
            "client_name": "Acme Pvt Ltd",
            "opposing_party": "Beta Engineering Ltd",
            "description": (
                "Limited challenge under Section 34 of the Arbitration and "
                "Conciliation Act, 1996 on patent illegality grounds."
            ),
        },
    )
    assert matter_resp.status_code == 200, matter_resp.text
    matter = matter_resp.json()
    if matter.get("status") != "active":
        patch_resp = client.patch(
            f"/api/matters/{matter['id']}",
            headers=headers,
            json={"status": "active", "expected_updated_at": matter["updated_at"]},
        )
        assert patch_resp.status_code == 200, patch_resp.text

    rec_resp = client.post(
        f"/api/matters/{matter['id']}/recommendations",
        headers=headers,
        json={"type": "authority"},
    )
    assert rec_resp.status_code == 200, rec_resp.text
    payload = rec_resp.json()
    assert payload["review_required"] is True
    assert payload["options"]
    citations = [
        cit
        for option in payload["options"]
        for cit in option["supporting_citations"]
    ]
    assert "2019 INSC 645" in citations
