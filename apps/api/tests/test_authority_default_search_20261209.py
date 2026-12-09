"""A judgment search leaves out short judgments and copies in another language.

J05/M04, M15 (US-010, FT-020B, FT-020C). Owner decision D3 of
``docs/SALES_MEETING_PLAN_2026-12-07.md`` (8 December 2026): judgments under
3,000 extracted characters, and the translated copies of Supreme Court
judgments, are kept and are not returned by a default search. Counted in
production on 7 December: 199,985 judgments under 3,000 characters and 57,247
copies in seventeen other languages, a fifth of the vector index.

The rule lives in ``services/authority_search_defaults.py`` and is applied by
``search_authority_catalog``, the one function the Research search and every
feature that grounds a model on retrieved judgments read through. These tests
run on SQLite, where a search takes the recency read or a structured mode;
the vector read and the name read are proven on PostgreSQL in
``test_authority_default_search_20261209_postgres.py``.
"""
from __future__ import annotations

import ast
import json
from datetime import date
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.models import (
    AuthorityDocument,
    AuthorityDocumentChunk,
    AuthorityDocumentType,
    AuthoritySearchObservation,
)
from caseops_api.db.session import get_session_factory
from caseops_api.scripts import backfill_authority_language as backfill
from caseops_api.scripts import eval_hnsw_recall as probe
from caseops_api.services import authorities, corpus_ingest
from caseops_api.services.authority_search_defaults import (
    SHORT_JUDGMENT_CHARS,
    language_from_source_reference,
)
from caseops_api.services.embeddings import MockProvider
from tests.test_auth_company import auth_headers, bootstrap_company

MERITS = (
    "The offence of cheque dishonour under Section 138 is primarily compensatory. "
    "Once the cheque amount with interest and costs is paid, the court may close the "
    "proceedings and discharge the accused."
)
QUERY = "cheque dishonour compensatory Section 138"
# What ingest records for a judgment of ordinary length.
ORDINARY = 12_000
SRC = Path(__file__).resolve().parents[1] / "src" / "caseops_api"


def _judgment(
    *,
    title: str = "Meters and Instruments Private Limited v. Kanchan Mehta",
    chars: int = ORDINARY,
    language: str | None = None,
    document_type: str = AuthorityDocumentType.JUDGMENT,
    source_reference: str | None = None,
    structured_version: int | None = None,
) -> str:
    """Store one Supreme Court document whose text answers ``QUERY``."""
    suffix = uuid4().hex[:10]
    with get_session_factory()() as session:
        document = AuthorityDocument(
            source="ecourts-sc",
            adapter_name="corpus-ingest",
            court_name="Supreme Court of India",
            forum_level="supreme_court",
            document_type=document_type,
            title=title,
            case_reference="CRL.A. 1272/2017",
            bench_name="Adarsh Kumar Goel, Uday Umesh Lalit",
            decision_date=date(2017, 10, 5),
            canonical_key=f"default-search-{suffix}",
            source_reference=source_reference or f"2017_10_{suffix}_1_EN.pdf",
            summary=MERITS.split(". ")[0] + ".",
            document_text=MERITS,
            parties_json=json.dumps(["Meters and Instruments Private Limited", "Kanchan Mehta"]),
            judges_json=json.dumps(["Adarsh Kumar Goel", "Uday Umesh Lalit"]),
            sections_cited_json=json.dumps(["Section 138 NI Act"]),
            extracted_char_count=chars,
            language=language,
            structured_version=structured_version,
        )
        document.chunks = [AuthorityDocumentChunk(chunk_index=0, content=MERITS, token_count=40)]
        session.add(document)
        session.commit()
        return document.id


@pytest.fixture
def token(client: TestClient) -> str:
    return str(bootstrap_company(client)["access_token"])


def _search(client: TestClient, token: str, **body) -> list[str]:
    response = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={"query": QUERY, "limit": 20, **body},
    )
    assert response.status_code == 200, response.text
    return [result["authority_document_id"] for result in response.json()["results"]]


# -- short judgments -------------------------------------------------------


def test_a_search_leaves_out_a_short_judgment_until_it_is_asked_for(
    client: TestClient, token: str
) -> None:
    ordinary = _judgment()
    short = _judgment(chars=2_400)

    assert _search(client, token) == [ordinary]
    assert sorted(_search(client, token, include_short=True)) == sorted([ordinary, short])


def test_three_thousand_characters_is_not_short(client: TestClient, token: str) -> None:
    at_the_line = _judgment(chars=SHORT_JUDGMENT_CHARS)
    _judgment(chars=SHORT_JUDGMENT_CHARS - 1)

    assert SHORT_JUDGMENT_CHARS == 3000
    assert _search(client, token) == [at_the_line]


def test_a_judgment_whose_length_was_never_recorded_is_not_hidden(
    client: TestClient, token: str
) -> None:
    """Zero means "not measured": a row from before the column was filled,
    or a source that keeps no text. It is not known to be short."""
    unmeasured = _judgment(chars=0)

    assert _search(client, token) == [unmeasured]


@pytest.mark.parametrize(
    ("document_type", "hidden"),
    [
        (AuthorityDocumentType.JUDGMENT, True),
        (AuthorityDocumentType.ORDER, True),
        (AuthorityDocumentType.NOTICE, False),
        (AuthorityDocumentType.PRACTICE_DIRECTION, False),
        ("statute", False),
    ],
)
def test_the_length_rule_is_about_judgments_and_orders(
    client: TestClient, token: str, document_type: str, hidden: bool
) -> None:
    """A notice or a practice direction is short by nature."""
    short = _judgment(chars=600, document_type=document_type)

    assert _search(client, token) == ([] if hidden else [short])


# -- copies in another language ---------------------------------------------


def test_a_search_leaves_out_a_copy_in_another_language_whatever_its_title(
    client: TestClient, token: str
) -> None:
    """The title check that existed before reads only the title's script. A
    Hindi copy stored under an English case name passed it."""
    english = _judgment(language="en")
    untagged = _judgment(language=None)
    hindi_copy = _judgment(language="hin")

    assert sorted(_search(client, token)) == sorted([english, untagged])
    assert sorted(_search(client, token, language="any")) == sorted(
        [english, untagged, hindi_copy]
    )


def test_the_two_choices_do_not_stand_in_for_each_other(client: TestClient, token: str) -> None:
    ordinary = _judgment()
    short = _judgment(chars=900)
    hindi_copy = _judgment(language="hin")
    short_hindi_copy = _judgment(chars=900, language="hin")

    assert sorted(_search(client, token, language="any")) == sorted([ordinary, hindi_copy])
    assert sorted(_search(client, token, include_short=True)) == sorted([ordinary, short])
    assert sorted(_search(client, token, include_short=True, language="any")) == sorted(
        [ordinary, short, hindi_copy, short_hindi_copy]
    )


# -- every way a search reads ------------------------------------------------


@pytest.mark.parametrize(
    ("mode", "query"),
    [
        ("keyword", QUERY),
        ("contextual", QUERY),
        ("party", "Kanchan Mehta"),
        ("exact_citation", "CRL.A. 1272/2017"),
        ("judge", "Adarsh Kumar Goel"),
        ("act_section", "Section 138"),
        ("court", "Supreme Court of India"),
    ],
)
def test_every_search_mode_follows_the_rule(
    client: TestClient, token: str, mode: str, query: str
) -> None:
    ordinary = _judgment()
    short = _judgment(chars=1_200)
    hindi_copy = _judgment(language="hin")

    assert _search(client, token, query=query, mode=mode) == [ordinary]
    assert sorted(
        _search(client, token, query=query, mode=mode, include_short=True, language="any")
    ) == sorted([ordinary, short, hindi_copy])


def test_model_grounding_reads_follow_the_rule_without_asking(client: TestClient) -> None:
    """Research answers, drafting, recommendations, strategy and briefing
    call ``search_authority_catalog`` and say nothing about scope."""
    _ = client
    ordinary = _judgment()
    _judgment(chars=1_200)
    _judgment(language="hin")

    with get_session_factory()() as session:
        results = authorities.search_authority_catalog(session, query=QUERY, limit=10)

    assert [result.authority_document_id for result in results] == [ordinary]


def test_only_the_research_search_can_ask_for_hidden_judgments() -> None:
    """A feature that grounds a model must not widen its own reading. The
    two flags are passed in one place: ``search_authorities``, from what the
    lawyer chose."""
    widened: list[str] = []
    for path in SRC.rglob("*.py"):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            name = getattr(node.func, "attr", None) or getattr(node.func, "id", None)
            if name != "search_authority_catalog":
                continue
            keywords = {keyword.arg for keyword in node.keywords}
            if keywords & {"include_short", "include_other_languages"}:
                widened.append(f"{path.relative_to(SRC).as_posix()}:{node.lineno}")

    assert len(widened) == 1 and widened[0].startswith("services/authorities.py:"), widened


def test_reading_a_hidden_judgment_by_its_id_still_works(client: TestClient, token: str) -> None:
    """Hidden from search is not removed: the judgment opens."""
    short = _judgment(chars=900, language="hin")
    assert _search(client, token) == []

    response = client.get(
        f"/api/authorities/documents/{short}", headers=auth_headers(token)
    )

    assert response.status_code == 200, response.text


def test_the_search_record_keeps_what_was_asked(client: TestClient, token: str) -> None:
    _judgment()
    _search(client, token, include_short=True, language="any")

    with get_session_factory()() as session:
        observation = session.scalars(
            select(AuthoritySearchObservation).order_by(
                AuthoritySearchObservation.created_at.desc()
            )
        ).first()

    assert observation is not None
    assert observation.filters_json["include_short"] is True
    assert observation.filters_json["language"] == "any"


def test_a_short_flag_that_is_not_a_boolean_is_refused(client: TestClient, token: str) -> None:
    response = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={"query": QUERY, "include_short": "sometimes"},
    )

    assert response.status_code == 422


# -- where the language comes from ------------------------------------------


@pytest.mark.parametrize(
    ("source_reference", "language"),
    [
        ("2025_4_1816_1845_EN.pdf", "en"),
        ("S_2004_6_866_868_EN.pdf", "en"),
        ("2024_2_231_238_HIN.pdf", "hin"),
        ("S_2000_5_249_275_PUN.pdf", "pun"),
        ("sc/2019/2019_7_100_120_ben.pdf", "ben"),
        ("sc\\2019\\2019_7_100_120_TAM.PDF", "tam"),
        # The dataset's shape with a code that is not a known language:
        # not recorded, so the judgment is not hidden.
        ("2019_1_15_22_WP.pdf", None),
        ("NCLT_2021_3_4_1_IB.pdf", None),
        ("2019_1_15_22_ENG.pdf", None),
        # High Court names end in a date and carry no tag.
        ("DLHC010333202014_1_2014-03-12.pdf", None),
        ("UPHC010058412020_1_2020-01-13.pdf", None),
        # Not the Supreme Court shape: an ending that only looks like a tag.
        ("orders_ABC.pdf", None),
        ("WP_1234_of_2019.pdf", None),
        ("2025_4_1816_EN.pdf", None),
        ("https://official.example.test/meters.pdf", None),
        ("2025_4_1816_1845_EN.PDF.txt", None),
        ("", None),
        (None, None),
    ],
)
def test_the_language_is_the_tag_in_a_supreme_court_file_name(
    source_reference: str | None, language: str | None
) -> None:
    assert language_from_source_reference(source_reference) == language


def test_ingest_records_the_language_of_a_new_judgment(client: TestClient) -> None:
    _ = client
    stored = {}
    for tag in ("EN", "HIN"):
        parsed = corpus_ingest.ParsedJudgment(
            title="Meters and Instruments Private Limited v. Kanchan Mehta",
            court_name="Supreme Court of India",
            forum_level="supreme_court",
            document_type=AuthorityDocumentType.JUDGMENT,
            decision_date=date(2017, 10, 5),
            case_reference=None,
            canonical_key=f"ingest-language-{uuid4().hex[:10]}",
            source="ecourts-sc",
            adapter_name="corpus-ingest",
            source_reference=f"2017_10_1_25_{tag}.pdf",
            summary="A summary.",
            document_text=MERITS * 20,
        )
        with get_session_factory()() as session:
            document, _chunks = corpus_ingest.persist_judgment(
                session, parsed=parsed, embedding_provider=MockProvider(dimensions=64)
            )
            session.commit()
            stored[tag] = (document.language, document.extracted_char_count)

    assert stored["EN"] == ("en", len(MERITS * 20))
    assert stored["HIN"] == ("hin", len(MERITS * 20))


# -- judgments already held ---------------------------------------------------


def _languages() -> dict[str, str | None]:
    with get_session_factory()() as session:
        return dict(session.execute(select(AuthorityDocument.id, AuthorityDocument.language)).all())


def test_the_backfill_tags_held_judgments_from_their_file_names(client: TestClient) -> None:
    _ = client
    hindi = _judgment(source_reference="2024_2_231_238_HIN.pdf")
    english = _judgment(source_reference="S_2004_6_866_868_EN.pdf")
    high_court = _judgment(source_reference="DLHC010333202014_1_2014-03-12.pdf")
    already = _judgment(source_reference="2024_2_231_238_PUN.pdf", language="pun")
    with get_session_factory()() as session:
        before = dict(
            session.execute(select(AuthorityDocument.id, AuthorityDocument.updated_at)).all()
        )

    with get_session_factory()() as session:
        reported = backfill.backfill(session, apply=False, batch_size=2)
    assert _languages() == {hindi: None, english: None, high_court: None, already: "pun"}
    assert dict(reported) == {"hin": 1, "en": 1, backfill.NO_TAG: 1}

    with get_session_factory()() as session:
        written = backfill.backfill(session, apply=True, batch_size=2)
    assert dict(written) == dict(reported)
    assert _languages() == {hindi: "hin", english: "en", high_court: None, already: "pun"}

    # A judgment's content has not changed, so its place in a recency
    # ordering must not move.
    with get_session_factory()() as session:
        after = dict(
            session.execute(select(AuthorityDocument.id, AuthorityDocument.updated_at)).all()
        )
    assert after == before

    with get_session_factory()() as session:
        again = backfill.backfill(session, apply=True, batch_size=2)
    assert dict(again) == {backfill.NO_TAG: 1}


def test_a_backfilled_copy_leaves_the_default_search(client: TestClient, token: str) -> None:
    english = _judgment(source_reference="2017_10_1_25_EN.pdf")
    hindi_copy = _judgment(source_reference="2017_10_1_25_HIN.pdf")
    assert sorted(_search(client, token)) == sorted([english, hindi_copy])

    assert backfill.main(["--apply"]) == 0

    assert _search(client, token) == [english]


def test_the_backfill_reports_without_writing_unless_told(
    client: TestClient, capsys: pytest.CaptureFixture[str]
) -> None:
    _ = client
    hindi = _judgment(source_reference="2024_2_231_238_HIN.pdf")

    assert backfill.main([]) == 0

    assert _languages() == {hindi: None}
    assert "mode=report tagged=1 left_untagged=0 unrecognised=0 hin=1" in capsys.readouterr().out


def test_the_backfill_reports_a_tag_it_does_not_know_and_leaves_the_row_visible(
    client: TestClient, token: str, capsys: pytest.CaptureFixture[str]
) -> None:
    """A new code in the language position may be a new language or may be
    something else. Either way it is not guessed at: the row stays in the
    default search and the run says so."""
    unknown = _judgment(source_reference="2019_1_15_22_WP.pdf")

    assert backfill.main(["--apply"]) == 0

    printed = capsys.readouterr().out
    assert "tagged=0 left_untagged=0 unrecognised=1" in printed
    assert "unrecognised tags, left untagged and still shown in a default search: wp=1" in printed
    assert _languages() == {unknown: None}
    assert _search(client, token) == [unknown]


# -- the quality probe ---------------------------------------------------------


def test_the_probe_samples_only_judgments_a_default_search_can_return(
    client: TestClient,
) -> None:
    """Each probe runs a default search. Sampling a judgment the rule hides
    would record the rule as a retrieval miss."""
    _ = client
    ordinary = _judgment(structured_version=1)
    _judgment(chars=1_200, structured_version=1)
    _judgment(language="hin", structured_version=1)

    with get_session_factory()() as session:
        probes, _skipped = probe._sample_probes(session, sample_size=10, seed=42)

    assert [item.document_id for item in probes] == [ordinary]
