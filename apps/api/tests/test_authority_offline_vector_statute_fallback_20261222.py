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


def _seed_criminal_bail_authority(session, *, suffix: str) -> str:
    body = (
        f"Bail petition under Section 302 of CrPC and Section 439 CrPC ({suffix}) "
        "considering custody period, FIR investigation at Connaught Place, New Delhi, "
        "and grant of regular bail by the Delhi High Court. "
    ) * 15
    doc = AuthorityDocument(
        source="test-hc-criminal",
        adapter_name="test",
        court_name="Delhi High Court",
        forum_level="high_court",
        document_type=AuthorityDocumentType.JUDGMENT,
        title=f"State v. Accused Bail Probe {suffix}",
        case_reference=f"BAIL APPLN. {suffix}/2026",
        neutral_citation=f"2026 DHC {suffix}",
        decision_date=date(2026, 2, 1),
        canonical_key=f"bail-probe-{suffix}-{uuid4().hex[:8]}",
        source_reference=f"https://official.example.test/dhc/bail-{suffix}.pdf",
        summary=(
            "Delhi High Court bail order discussing CrPC Section 302 and Section 439 "
            "principles for regular bail after investigation."
        ),
        document_text=body,
        sections_cited_json=json.dumps(["Section 302 of CrPC", "Section 439 of CrPC"]),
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
    return doc.id


def test_primary_recommendation_revalidates_locked_sources_without_second_catalog_scan(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """BUG-024/BUG-029 regression: primary path verifies locked sources once without false 409."""
    boot = bootstrap_company(client)
    headers = {
        **auth_headers(boot["access_token"]),
        NO_PAID_PROVIDERS_HEADER: NO_PAID_PROVIDERS_VALUE,
    }
    with get_session_factory()() as session:
        _seed_criminal_bail_authority(session, suffix="101")
        _seed_criminal_bail_authority(session, suffix="102")
        session.commit()

    original = recommendations._gather_authorities_with_trace
    gather_calls = 0

    def _flip_if_called_twice(*args, **kwargs):
        nonlocal gather_calls
        gather_calls += 1
        picked, trace = original(*args, **kwargs)
        if gather_calls > 1:
            return list(reversed(picked)), trace
        return picked, trace

    monkeypatch.setattr(recommendations, "_gather_authorities_with_trace", _flip_if_called_twice)

    matter_resp = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "title": "BUG-024 citation grounding probe",
            "matter_code": f"BUG024-{uuid4().hex[:6]}",
            "practice_area": "Criminal",
            "forum_level": "high_court",
            "court_name": "Delhi High Court",
            "client_name": "Probe Client",
            "description": (
                "Bail application for accused under IPC s.302 at Connaught Place, New Delhi. "
                "Application under CrPC s.439."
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
    assert gather_calls == 1


@pytest.mark.parametrize("mutation", ["authority_edition", "authority_chunk", "matter_description"])
def test_primary_recommendation_still_rejects_409_when_source_or_matter_changes_during_llm(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    mutation: str,
) -> None:
    """Lock-backed primary revalidation still fails closed with 409 on mid-flight edits."""
    from sqlalchemy import select

    from caseops_api.db.models import Matter, ModelRun, Recommendation
    from caseops_api.services.llm import MockProvider

    boot = bootstrap_company(client)
    headers = auth_headers(boot["access_token"])
    with get_session_factory()() as session:
        doc_id = _seed_section34_judgment(session, via_sections_cited=True)
        session.commit()

    matter_resp = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "title": "Section 34 patent illegality challenge",
            "matter_code": f"MUT-{uuid4().hex[:6]}",
            "practice_area": "Arbitration",
            "forum_level": "high_court",
            "court_name": "Delhi High Court",
            "client_name": "Acme Pvt Ltd",
            "description": (
                "Challenge under Section 34 of the Arbitration and Conciliation Act, 1996."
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

    class _MutatingPrimary(MockProvider):
        def generate(self, messages, **kwargs):
            with get_session_factory()() as writer:
                if mutation == "authority_edition":
                    doc = writer.get(AuthorityDocument, doc_id)
                    assert doc is not None
                    doc.source_version = "corrected-mid-flight"
                elif mutation == "authority_chunk":
                    chunk = writer.scalar(
                        select(AuthorityDocumentChunk).where(
                            AuthorityDocumentChunk.authority_document_id == doc_id
                        )
                    )
                    assert chunk is not None
                    chunk.content = "Corrected authority passage mid-flight."
                else:
                    row = writer.get(Matter, matter["id"])
                    assert row is not None
                    row.description = "Substantively updated matter facts mid-flight."
                writer.commit()
            return super().generate(messages, **kwargs)

    monkeypatch.setattr(
        recommendations,
        "build_provider",
        lambda *a, **k: _MutatingPrimary(model="mock-primary"),
    )

    rec_resp = client.post(
        f"/api/matters/{matter['id']}/recommendations",
        headers=headers,
        json={"type": "authority"},
    )
    assert rec_resp.status_code == 409, rec_resp.text
    with get_session_factory()() as session:
        assert session.scalar(
            select(Recommendation.id).where(Recommendation.matter_id == matter["id"])
        ) is None
        assert session.scalar(
            select(ModelRun.id).where(
                ModelRun.matter_id == matter["id"],
                ModelRun.purpose == "recommendation:authority",
            )
        ) is None


def test_lookup_statute_reference_document_ids_orders_deterministically() -> None:
    """Statute reference lookup must order by authority_id before applying LIMIT."""
    captured = []

    class _ScalarsRecorder:
        def scalars(self, statement):
            captured.append(statement)
            return []

    parsed = authorities.parse_act_section_query(SECTION_34_QUERY)
    assert authorities._lookup_statute_reference_document_ids(
        _ScalarsRecorder(),  # type: ignore[arg-type]
        parsed=parsed,
        limit=30,
    ) == set()
    assert len(captured) == 1
    sql = str(captured[0].compile(dialect=postgresql.dialect())).lower()
    assert "order by authority_statute_references.authority_id" in sql
    assert "limit" in sql


def test_ecourts_authority_catalog_fallback_uses_indexed_pg_queries_without_recency_scan() -> None:
    """PG authority lookup uses indexed btree/GIN expressions, defers text, avoids recency scan."""
    from caseops_api.services import case_tracking

    captured = []

    class _PgScalarsRecorder:
        bind = SimpleNamespace(dialect=SimpleNamespace(name="postgresql"))

        def get_bind(self):
            return self.bind

        def scalars(self, statement):
            captured.append(statement)
            return []

    result = case_tracking._lookup_indexed_authority_for_case(
        _PgScalarsRecorder(),  # type: ignore[arg-type]
        needle="CS(COMM) 905-12345/2026",
    )
    assert result is None
    assert len(captured) == 3
    compiled = [str(stmt.compile(dialect=postgresql.dialect())).lower() for stmt in captured]
    # 1. Exact btree check on case_reference / neutral_citation.
    assert "authority_documents.case_reference =" in compiled[0]
    assert "authority_documents.neutral_citation =" in compiled[0]
    # 2. GIN trigram on (case_reference || ' ' || neutral_citation).
    assert "coalesce(authority_documents.case_reference" in compiled[1]
    assert "coalesce(authority_documents.neutral_citation" in compiled[1]
    # 3. GIN trigram on (parties_json || ' ' || title).
    assert "coalesce(authority_documents.parties_json" in compiled[2]
    assert "coalesce(authority_documents.title" in compiled[2]
    for sql in compiled:
        where_clause = sql.split("\nwhere ", 1)[1]
        assert "order by" not in sql
        assert "authority_documents.case_number" not in where_clause
        assert "authority_documents.document_text" not in sql
        assert "limit" in sql


def test_bulk_import_preview_skips_authority_catalog_and_live_provider_for_unknown_case(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Bulk import preview never scans AuthorityDocument or calls live eCourts provider."""
    import io

    from caseops_api.services import case_tracking

    boot = bootstrap_company(client)
    headers = auth_headers(boot["access_token"])

    def _forbid_catalog(*args, **kwargs):
        raise AssertionError("bulk import preview must not scan authority_documents")

    def _forbid_live(*args, **kwargs):
        raise AssertionError("bulk import preview must not call live eCourts provider")

    monkeypatch.setattr(case_tracking, "_lookup_indexed_authority_for_case", _forbid_catalog)
    monkeypatch.setattr(case_tracking, "search_cases", _forbid_live)

    csv_body = (
        b"Matter Title,Matter Code,Practice Area,Forum,Court,Case Number\n"
        b"Unknown Case Preview,IMP-FAST-01,Civil,High Court,"
        b"Delhi High Court,CS(COMM) 905-99999/2026\n"
    )
    resp = client.post(
        "/api/matters/imports/preview",
        files={"file": ("fast-preview.csv", io.BytesIO(csv_body), "text/csv")},
        headers=headers,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["valid_rows"] == 1


def test_grounding_lineage_preserves_raw_title_and_summary_when_display_cleaned(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Cleaned display_title or stripped summary URLs must not break grounding baseline."""
    boot = bootstrap_company(client)
    headers = {
        **auth_headers(boot["access_token"]),
        NO_PAID_PROVIDERS_HEADER: NO_PAID_PROVIDERS_VALUE,
    }
    raw_title = "Judgment — Delhi High Court"
    raw_summary = (
        "Bail order under Section 302 of CrPC and Section 439 of CrPC "
        "https://services.ecourts.gov.in/ecourtindia_v6/ for regular bail."
    )
    body = (
        "IN THE HIGH COURT OF DELHI AT NEW DELHI\n"
        "State v. Rajesh Kumar\n"
        "Bail application under Section 302 CrPC and Section 439 CrPC considering "
        "Connaught Place investigation and judicial custody period. "
    ) * 15
    with get_session_factory()() as session:
        doc = AuthorityDocument(
            source="test-hc-cleaned",
            adapter_name="test",
            court_name="Delhi High Court",
            forum_level="high_court",
            document_type=AuthorityDocumentType.JUDGMENT,
            title=raw_title,
            case_reference="BAIL APPLN. 999/2026",
            neutral_citation="2026 DHC 999",
            decision_date=date(2026, 2, 1),
            canonical_key=f"cleaned-lineage-{uuid4().hex[:8]}",
            source_reference="https://official.example.test/dhc/bail-999.pdf",
            summary=raw_summary,
            document_text=body,
            parties_json=json.dumps(["State", "Rajesh Kumar"]),
            sections_cited_json=json.dumps(["Section 302 of CrPC", "Section 439 of CrPC"]),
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
        session.commit()

    # Open a fresh session (matching real HTTP requests, avoiding SQLite's
    # expire_on_commit=False keeping tz-aware updated_at in the identity map).
    with get_session_factory()() as session:
        # Verify display_title and cleaned_summary genuinely differ from raw DB columns.
        results = authorities.search_authority_catalog(
            session,
            query="Bail application under Section 302 CrPC and Section 439 CrPC",
            limit=6,
            search_mode="act_section",
            skip_rerank=True,
        )
        assert results
        hit = results[0]
        assert hit.title != raw_title
        assert hit.summary != raw_summary
        assert hit._grounding_lineage is not None
        assert hit._grounding_lineage[1] == raw_title
        assert hit._grounding_lineage[3] == raw_summary

        # Baseline grounding fingerprint succeeds immediately (never raises 409).
        picked, _ = recommendations._gather_authorities_with_trace(
            session,
            query="Criminal Bail application under IPC s.302 and CrPC s.439",
            forum_level="high_court",
        )
        fingerprint = recommendations._authority_grounding_state(session, picked)
        assert len(fingerprint) == 64

    # Full HTTP path runs _gather_authorities_with_trace only once and returns 200.
    original = recommendations._gather_authorities_with_trace
    calls = 0

    def _count_and_flip(*args, **kwargs):
        nonlocal calls
        calls += 1
        picked, trace = original(*args, **kwargs)
        if calls > 1:
            return [], trace
        return picked, trace

    monkeypatch.setattr(recommendations, "_gather_authorities_with_trace", _count_and_flip)

    matter_resp = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "title": "BUG-024 cleaned-title probe",
            "matter_code": f"CLN-{uuid4().hex[:6]}",
            "practice_area": "Criminal",
            "forum_level": "high_court",
            "court_name": "Delhi High Court",
            "client_name": "Probe Client",
            "description": (
                "Bail application for accused under IPC s.302 at Connaught Place, New Delhi. "
                "Application under CrPC s.439."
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
    assert calls == 1


