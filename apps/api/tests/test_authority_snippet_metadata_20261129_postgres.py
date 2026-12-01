"""PostgreSQL proof that authority snippets come from the judgment's text (2026-11-29).

See ``test_authority_snippet_metadata_20261129.py``. PostgreSQL adds the
exact-name prefilter and the trigram/vector candidate paths that SQLite skips;
these tests run the same route, prompt-consumer and research-answer retrieval
there with no chunk embeddings, the condition Docker acceptance runs under.
"""

from __future__ import annotations

import json

import pytest

from caseops_api.db.session import get_session_factory
from caseops_api.services import authorities, research_answers
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_authority_snippet_metadata_20261129 import (
    MERITS_TEXT,
    OCR_DAMAGE,
    PLANNER_QUERY,
    TYPED_QUERY,
    _seed,
    _seed_readable,
)
from tests.test_postgres_validation import _ensure_migrations  # noqa: F401

pytestmark = pytest.mark.postgres

CLEAN_SUMMARY = "Cheque dishonour under Section 138 of the Negotiable Instruments Act."


def _ids(results) -> list[str]:  # type: ignore[no-untyped-def]
    return [result.authority_document_id for result in results]


def test_readable_judgment_survives_and_damaged_text_does_not(
    isolated_postgres_client,
) -> None:
    client = isolated_postgres_client
    token = str(bootstrap_company(client)["access_token"])
    readable_id = _seed_readable()
    damaged_id = _seed(chunk_text=OCR_DAMAGE, summary=CLEAN_SUMMARY)
    with get_session_factory()() as session:
        assert not authorities._pg_embedding_scope_available(
            session, forum_level=None, court_name=None, document_type=None
        )
        for query in (PLANNER_QUERY, TYPED_QUERY):
            results = authorities.search_authority_catalog(session, query=query, limit=10)
            assert readable_id in _ids(results), query
            assert damaged_id not in _ids(results), query
            [result] = [r for r in results if r.authority_document_id == readable_id]
            assert result.snippet and result.snippet in " ".join(MERITS_TEXT.split())
        picked = research_answers._retrieve_judgments(
            session, "section 138 cheque dishonour", name_query="section 138 cheque dishonour"
        )
    assert readable_id in _ids(picked)
    assert damaged_id not in _ids(picked)

    for mode in ("contextual", "keyword"):
        response = client.post(
            "/api/authorities/search",
            headers=auth_headers(token),
            json={"query": TYPED_QUERY, "mode": mode, "limit": 10, "language": "any"},
        )
        assert response.status_code == 200, response.text
        body = response.json()
        ids = [r["authority_document_id"] for r in body["results"]]
        assert readable_id in ids, mode
        assert damaged_id not in ids, mode
        [item] = [r for r in body["results"] if r["authority_document_id"] == readable_id]
        assert item["snippet"] in " ".join(MERITS_TEXT.split()), mode
        assert "$O ?J" not in json.dumps(body), mode
