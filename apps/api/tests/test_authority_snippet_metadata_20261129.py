"""Authority snippets come from the judgment's text, not catalogue metadata (2026-11-29).

J05/M04 (US-010, US-067..US-069), J07 and the authority consumers in drafting,
briefing, litigation strategy and recommendations. ``search_authority_catalog``
scores each candidate on lexical content that joins the title, case reference,
court, bench and the ``parties_json`` / ``judges_json`` / ``sections_cited_json``
lines with the summary and chunk text. ``rank_candidates`` then picked the
best-matching line of that joined content as the snippet. A query that repeats
section references ("section 138 cheque dishonour Section 138, Negotiable
Instruments Act, 1881", the research-answer planner query on PR #674) chose the
JSON line ``["Section 138 NI Act", "Section 143 NI Act"]``. The shared
unreadable filter read its brackets and quotes as dirty OCR tokens and dropped a
readable, on-point judgment (Meters and Instruments v. Kanchan Mehta, retrieved
with score 799 and then omitted from the answer).

The same joining let a clean summary or metadata line stand in for a judgment
whose own text is OCR-damaged. The excerpt must be the judgment's own words, so
readability is judged on that text in both directions.
"""

from __future__ import annotations

import json
from datetime import date
from uuid import uuid4

from fastapi.testclient import TestClient

from caseops_api.db.models import (
    AuthorityDocument,
    AuthorityDocumentChunk,
    AuthorityDocumentType,
    MatterForumLevel,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services import authorities, research_answers
from caseops_api.services.retrieval import (
    RetrievalCandidate,
    is_low_quality_ocr_text,
    rank_candidates,
)
from tests.authority_fixtures import ORDINARY_JUDGMENT_CHARS
from tests.test_auth_company import auth_headers, bootstrap_company

SECTIONS_CITED = ["Section 138 NI Act", "Section 143 NI Act"]
MERITS_TEXT = (
    "The offence of cheque dishonour under Section 138 is primarily compensatory. "
    "Once the cheque amount with interest and costs is paid, the court may close the "
    "proceedings and discharge the accused."
)
# The research-answer planner query on PR #674 and a typed query that repeats
# the provisions the way a lawyer lists them.
PLANNER_QUERY = "section 138 cheque dishonour Section 138, Negotiable Instruments Act, 1881"
TYPED_QUERY = "Section 138 NI Act Section 143 NI Act cheque dishonour compensation"
# The damage in tests/test_authorities.py's garbled cheque fixture: every
# sentence of the text carries it.
OCR_DAMAGE = (
    "Section 138 cheque notice insufficient funds after 35 days "
    "$O ?J '>2> 380 :J $)2J* J!'>) /=, +> +/2J?(=2>) "
    ":J ?( $!?( ! ?2J: 488 $O 477 .*J.:J. '>2> 420, 427 "
) * 3


def _seed(*, chunk_text: str | None, summary: str) -> str:
    suffix = uuid4().hex[:10]
    with get_session_factory()() as session:
        document = AuthorityDocument(
            source="test_snippet_metadata_source",
            adapter_name="caseops-test-snippet-metadata-v1",
            court_name="Supreme Court of India",
            forum_level=MatterForumLevel.SUPREME_COURT,
            document_type=AuthorityDocumentType.JUDGMENT,
            title="Meters and Instruments Private Limited v. Kanchan Mehta",
            case_reference=f"CRL.A. {suffix}/2017",
            decision_date=date(2017, 10, 5),
            canonical_key=f"test-snippet-metadata-{suffix}",
            source_reference=f"https://official.example.test/meters-{suffix}.pdf",
            summary=summary,
            document_text=chunk_text or summary,
            parties_json=json.dumps(["Meters and Instruments Private Limited", "Kanchan Mehta"]),
            judges_json=json.dumps(["Adarsh Kumar Goel", "Uday Umesh Lalit"]),
            sections_cited_json=json.dumps(SECTIONS_CITED),
            extracted_char_count=ORDINARY_JUDGMENT_CHARS,
        )
        if chunk_text is not None:
            document.chunks = [
                AuthorityDocumentChunk(chunk_index=0, content=chunk_text, token_count=40)
            ]
        session.add(document)
        session.commit()
        return document.id


def _seed_readable() -> str:
    return _seed(chunk_text=MERITS_TEXT, summary=MERITS_TEXT.split(". ")[0] + ".")


def _ids(results) -> list[str]:  # type: ignore[no-untyped-def]
    return [result.authority_document_id for result in results]


def test_the_sections_cited_line_is_what_the_filter_reads_as_ocr() -> None:
    # Precondition: the metadata line alone trips the OCR heuristic, so a
    # snippet drawn from it is enough to drop the judgment.
    assert is_low_quality_ocr_text(json.dumps(SECTIONS_CITED))
    assert not is_low_quality_ocr_text(MERITS_TEXT)


def test_rank_candidates_draws_the_snippet_from_snippet_text() -> None:
    content = "\n".join(["Meters and Instruments", json.dumps(SECTIONS_CITED), MERITS_TEXT])
    candidate = RetrievalCandidate(
        attachment_id="a",
        attachment_name="Meters",
        content=content,
        quality_text=MERITS_TEXT,
        snippet_text=MERITS_TEXT,
    )
    [result] = rank_candidates(query=PLANNER_QUERY, candidates=[candidate], limit=1)
    assert result.snippet.startswith("The offence of cheque dishonour under Section 138")
    # Scoring still reads the joined content.
    assert result.content == content

    legacy = RetrievalCandidate(attachment_id="b", attachment_name="Meters", content=content)
    [legacy_result] = rank_candidates(query=PLANNER_QUERY, candidates=[legacy], limit=1)
    assert legacy_result.snippet == json.dumps(SECTIONS_CITED)


def test_research_answer_retrieval_keeps_the_readable_judgment(
    client: TestClient,  # noqa: ARG001 - installs the isolated test database
) -> None:
    document_id = _seed_readable()
    with get_session_factory()() as session:
        picked = research_answers._retrieve_judgments(
            session, "section 138 cheque dishonour", name_query="section 138 cheque dishonour"
        )
    assert document_id in _ids(picked)
    [result] = [row for row in picked if row.authority_document_id == document_id]
    assert "[" not in (result.snippet or "")
    assert "Section 138" in (result.snippet or "")


def test_catalog_search_for_prompt_consumers_keeps_the_readable_judgment(
    client: TestClient,  # noqa: ARG001 - installs the isolated test database
) -> None:
    # Drafting, briefing, litigation strategy and recommendations call the
    # catalogue with the default suppress_unreadable=True.
    document_id = _seed_readable()
    with get_session_factory()() as session:
        for query in (PLANNER_QUERY, TYPED_QUERY):
            results = authorities.search_authority_catalog(session, query=query, limit=10)
            assert document_id in _ids(results), query
            [result] = [row for row in results if row.authority_document_id == document_id]
            assert result.snippet and result.snippet in " ".join(MERITS_TEXT.split())


def test_summary_only_judgment_keeps_its_summary_as_the_snippet(
    client: TestClient,  # noqa: ARG001 - installs the isolated test database
) -> None:
    document_id = _seed(chunk_text=None, summary=MERITS_TEXT)
    with get_session_factory()() as session:
        results = authorities.search_authority_catalog(session, query=PLANNER_QUERY, limit=10)
    [result] = [row for row in results if row.authority_document_id == document_id]
    assert result.snippet == MERITS_TEXT.split(". ")[0] + "."


def test_authority_search_route_returns_the_readable_judgment(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    document_id = _seed_readable()
    for mode in ("contextual", "keyword"):
        response = client.post(
            "/api/authorities/search",
            headers=auth_headers(token),
            json={"query": TYPED_QUERY, "mode": mode, "limit": 10, "language": "any"},
        )
        assert response.status_code == 200, response.text
        body = response.json()
        [item] = [r for r in body["results"] if r["authority_document_id"] == document_id]
        assert '["Section' not in item["snippet"], mode
        assert item["snippet"] in " ".join(MERITS_TEXT.split()), mode


def test_real_ocr_damage_in_the_judgment_text_is_still_omitted(
    client: TestClient,
) -> None:
    # Clean metadata and a clean summary must not rescue a judgment whose own
    # text is unreadable. Before the fix they did: the summary line became the
    # snippet and the damaged judgment reached the prompts, while the readable
    # one was dropped for its sections_cited_json line.
    token = str(bootstrap_company(client)["access_token"])
    damaged_id = _seed(
        chunk_text=OCR_DAMAGE,
        summary="Cheque dishonour under Section 138 of the Negotiable Instruments Act.",
    )
    readable_id = _seed_readable()
    with get_session_factory()() as session:
        prompt_results = authorities.search_authority_catalog(
            session, query=PLANNER_QUERY, limit=10
        )
        picked = research_answers._retrieve_judgments(
            session, "section 138 cheque dishonour", name_query="section 138 cheque dishonour"
        )
    assert damaged_id not in _ids(prompt_results)
    assert readable_id in _ids(prompt_results)
    assert damaged_id not in _ids(picked)
    assert readable_id in _ids(picked)

    response = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={"query": TYPED_QUERY, "mode": "contextual", "limit": 10, "language": "any"},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    ids = [r["authority_document_id"] for r in body["results"]]
    assert damaged_id not in ids
    assert readable_id in ids
    assert "$O ?J" not in json.dumps(body)
