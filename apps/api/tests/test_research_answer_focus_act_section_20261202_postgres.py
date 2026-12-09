"""An implied focus provision is placed from recorded citations (2026-12-02).

prod-verify 46792469007 (release a15823bf): Ram's cheque-dishonour question
names no Act. Its focus is Section 138 NI Act, implied from the facts. Without
a query vector the contextual search ranks only the newest judgments of the
828,210-judgment corpus, and since PR #681 none of the planner's Act words can
match a party, so the question's own search and the search on the focus label
found no judgment citing Section 138. The answer fell back to three unrelated
judgments marked "context_only", which the production journey rejects.

The fixture crowds the corpus with more newer off-topic judgments than that
fallback reads, and proves both searches miss every Section 138 judgment
before asking: on a small corpus they would find them and the test could not
fail.
"""

from __future__ import annotations

import json
from datetime import UTC, date, datetime, timedelta

import pytest

from caseops_api.db.models import (
    AuthorityDocument,
    AuthorityDocumentChunk,
    AuthorityDocumentType,
    MatterForumLevel,
    ResearchAnswer,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services import research_answers as service
from tests.authority_fixtures import ORDINARY_JUDGMENT_CHARS
from tests.test_auth_company import bootstrap_company
from tests.test_authority_name_query_20261129_postgres import SECTION_138
from tests.test_authority_name_query_20261129_postgres import _seed as _seed_mixed_corpus
from tests.test_postgres_validation import _ensure_migrations  # noqa: F401
from tests.test_research_answers_20261124 import _answer, _ask, _Scripted, _seed_sources

pytestmark = pytest.mark.postgres

# The production journey's question (tests/e2e/research-answer-2026-11-26.spec.ts).
UNNAMED_ACT_QUESTION = (
    "My client's cheque given to a supplier bounced for insufficient funds. What are the "
    "essential ingredients, notice period, limitation and jurisdiction for the complaint?"
)
FOCUS_138 = ("ni-act-1881", "Section 138")
# More than the newest-judgment candidates a vectorless contextual search reads.
CROWD = 160


def _crowd_with_newer_off_topic_judgments() -> None:
    newest = date(2026, 11, 30)
    with get_session_factory()() as session:
        for index in range(CROWD):
            text = (
                f"Claim {index} under a marine insurance policy was repudiated because the "
                "surveyor found the loss excluded; the consumer commission restored the claim."
            )
            document = AuthorityDocument(
                source="test_focus_act_section_source",
                adapter_name="caseops-test-focus-act-section-v1",
                court_name="National Consumer Disputes Redressal Commission",
                forum_level=MatterForumLevel.TRIBUNAL,
                document_type=AuthorityDocumentType.JUDGMENT,
                title=f"Oriental Marine Claim {index} v. Insurer",
                decision_date=newest - timedelta(days=index),
                canonical_key=f"test-focus-act-section-crowd-{index}",
                source_reference=f"https://official.example.test/crowd-{index}.pdf",
                summary="A marine insurance claim was restored.",
                document_text=text,
                parties_json=json.dumps([f"Oriental Marine Claim {index}", "Insurer"]),
                sections_cited_json=json.dumps(["Section 12 Consumer Protection Act"]),
                extracted_char_count=ORDINARY_JUDGMENT_CHARS,
                retrieved_at=datetime(2026, 11, 1, tzinfo=UTC),
            )
            document.chunks = [
                AuthorityDocumentChunk(chunk_index=0, content=text, token_count=len(text.split()))
            ]
            session.add(document)
        session.commit()


def test_implied_focus_is_researched_from_judgments_that_cite_it(
    isolated_postgres_client, monkeypatch: pytest.MonkeyPatch
) -> None:
    client = isolated_postgres_client
    _seed_sources()
    ids = _seed_mixed_corpus()
    _crowd_with_newer_off_topic_judgments()
    section_138 = {ids[key] for key in SECTION_138}
    token = bootstrap_company(client)["access_token"]
    monkeypatch.setattr(service, "build_provider", lambda **_: _Scripted(_answer()))

    # Preconditions: the focus is implied from the facts, and both searches
    # that rank by wording reach no Section 138 judgment.
    with get_session_factory()() as session:
        focus = service._resolve_focus(session, UNNAMED_ACT_QUESTION, None)
        assert focus.refs == (FOCUS_138,), focus
        assert focus.origin == "inferred"
        worded = service._retrieve_judgments(
            session,
            service._retrieval_query(UNNAMED_ACT_QUESTION, focus, None),
            name_query=UNNAMED_ACT_QUESTION,
        )
        anchored = service._retrieve_judgments(session, " ".join(focus.labels), name_query="")
    assert worded and anchored
    reached = {row.authority_document_id for row in [*worded, *anchored]}
    assert not reached & section_138, "the crowd must hide every Section 138 judgment"

    record = _ask(client, token, query=UNNAMED_ACT_QUESTION)

    assert record["status"] == "answered", (record["status"], record["error_code"])
    # Every judgment offered to the model, not only those the answer cited.
    with get_session_factory()() as session:
        manifest = json.loads(session.get(ResearchAnswer, record["id"]).source_manifest_json)
    offered = [item for item in manifest if item["kind"] == "judgment"]
    assert len(offered) >= service.MIN_FOCUSED_JUDGMENTS, [item["title"] for item in offered]
    for item in offered:
        assert item["focus_engagement"] in {"cites", "names"}, item["title"]
    assert len({item["id"] for item in offered} & section_138) >= service.MIN_FOCUSED_JUDGMENTS
    assert manifest[0]["title"].startswith("Section 138, Negotiable Instruments Act")
    # What the page lists: the production journey's assertion.
    for source in record["sources"]:
        if source["kind"] == "judgment":
            assert source["focus_engagement"] in {"cites", "names"}, source["title"]
