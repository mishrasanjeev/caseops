"""HC-15: one definition of "this title is not in Latin letters".

The count of production on 2026-12-07 found that the title detector left out
the Bengali, Gujarati and Urdu scripts while 5,480 Bengali and 1,612 Gujarati
copies of Supreme Court judgments were held. Five places decided the question,
with four different lists:

- ``corpus_title_validation._NON_LATIN_RE`` (the case-name predicate, used by
  the quality probe, the title re-extract and research answers);
- ``corpus_title_reextract`` (the SQL detector on PostgreSQL);
- ``retrieval_normalisers`` (is a query in another script);
- ``scripts.backfill_corpus_quality._INDIC_SCRIPT_RE`` (is a judgment English);
- the detection SQL in the corpus-ingest skill.

``authorities._title_is_predominantly_ascii`` answers a different question
(mostly English letters) with a share of ASCII letters, not a script list; it
is checked here only for agreement on titles wholly in another script.

The sample titles are Kesavananda Bharati v. State of Kerala as the three
scripts write it.
"""
from __future__ import annotations

import re
from pathlib import Path

import pytest

from caseops_api.db.models import AuthorityDocument, utcnow
from caseops_api.db.session import get_session_factory
from caseops_api.scripts import backfill_corpus_quality
from caseops_api.services import corpus_title_reextract, retrieval_normalisers
from caseops_api.services.authorities import _title_is_predominantly_ascii
from caseops_api.services.corpus_title_reextract import run_reextract_sweep
from caseops_api.services.corpus_title_validation import (
    NON_LATIN_CHARACTER_CLASS,
    NON_LATIN_SCRIPT_RANGES,
    contains_non_latin_script,
    title_is_case_name,
)

BENGALI_TITLE = "কেশবানন্দ ভারতী বনাম কেরল রাজ্য"
GUJARATI_TITLE = "કેશવાનંદ ભારતી વિરુદ્ધ કેરળ રાજ્ય"
URDU_TITLE = "کیشوانند بھارتی بنام ریاست کیرالہ"
# The same Urdu words as a PDF text layer often gives them: presentation forms.
URDU_PRESENTATION_FORMS_TITLE = "ﮐﯿﺸﻮﺍﻧﻨﺪ ﺑﮭﺎﺭﺗﯽ ﺑﻨﺎﻡ ﺭﯾﺎﺳﺖ"

SCRIPT_TITLES = [
    pytest.param(BENGALI_TITLE, id="bengali"),
    pytest.param(GUJARATI_TITLE, id="gujarati"),
    pytest.param(URDU_TITLE, id="urdu"),
    pytest.param(URDU_PRESENTATION_FORMS_TITLE, id="urdu-presentation-forms"),
]

REPO_ROOT = Path(__file__).resolve().parents[3]


@pytest.mark.parametrize("title", SCRIPT_TITLES)
def test_a_title_in_another_script_is_named_non_latin(title: str) -> None:
    assert title_is_case_name(title) == (False, "non_latin")
    assert contains_non_latin_script(title)


@pytest.mark.parametrize(
    "title",
    [
        pytest.param(f"{BENGALI_TITLE} State of Kerala v. Kesavananda Bharati", id="bengali"),
        pytest.param(f"{GUJARATI_TITLE} State of Gujarat v. Kesavananda Bharati", id="gujarati"),
        pytest.param(f"{URDU_TITLE} Union of India and Others", id="urdu"),
    ],
)
def test_a_latin_party_separator_does_not_excuse_another_script(title: str) -> None:
    # Before the scripts were added these read as valid case names.
    assert title_is_case_name(title) == (False, "non_latin")


@pytest.mark.parametrize(
    "title",
    [
        pytest.param("Kesavananda Bharati v. State of Kerala", id="english"),
        pytest.param("\ufeffKesavananda Bharati v. State of Kerala", id="byte-order-mark"),
        pytest.param("Nestlé India Limited v. Food Safety Authority", id="latin-accents"),
        pytest.param("Škoda Auto Volkswagen India v. State of Maharashtra", id="latin-extended"),
    ],
)
def test_latin_titles_are_not_named_non_latin(title: str) -> None:
    assert not contains_non_latin_script(title)
    assert title_is_case_name(title)[0] is True


def test_the_script_list_is_ordered_whole_and_leaves_latin_alone() -> None:
    previous_last = -1
    for first, last, script in NON_LATIN_SCRIPT_RANGES:
        assert script
        assert previous_last < first <= last, script
        previous_last = last
        assert contains_non_latin_script(chr(first)), script
        assert contains_non_latin_script(chr(last)), script
    covered = {(first, last) for first, last, _ in NON_LATIN_SCRIPT_RANGES}
    for required in ((0x0980, 0x09FF), (0x0A80, 0x0AFF), (0x0600, 0x06FF), (0x0750, 0x077F)):
        assert required in covered
    # Latin, its supplements and the byte-order mark never count as another script.
    for code_point in (*range(0x0000, 0x0250), 0x1E00, 0x1EFF, 0x2019, 0xFEFF):
        assert not contains_non_latin_script(chr(code_point)), hex(code_point)


def test_the_sql_detector_uses_the_predicates_own_character_class() -> None:
    assert (
        corpus_title_reextract._DETECTOR_SQL_PARAMS["non_latin_pattern"]
        == NON_LATIN_CHARACTER_CLASS
    )
    # The class is plain ``\uXXXX`` ranges, which PostgreSQL reads as Python does.
    assert re.fullmatch(r"\[(?:\\u[0-9A-F]{4}-\\u[0-9A-F]{4})+\]", NON_LATIN_CHARACTER_CLASS)
    assert NON_LATIN_CHARACTER_CLASS.count("-") == len(NON_LATIN_SCRIPT_RANGES)


@pytest.mark.parametrize("title", SCRIPT_TITLES)
def test_a_query_in_another_script_is_detected(title: str) -> None:
    assert retrieval_normalisers.is_non_english_script(title)
    assert set(retrieval_normalisers._INDIC_SCRIPT_RANGES) == {
        (first, last) for first, last, _ in NON_LATIN_SCRIPT_RANGES
    }


@pytest.mark.parametrize("title", SCRIPT_TITLES)
def test_the_research_language_filter_agrees_for_a_title_wholly_in_another_script(
    title: str,
) -> None:
    assert _title_is_predominantly_ascii(title) is False


def _unsuffixed_document(title: str) -> AuthorityDocument:
    return AuthorityDocument(
        title=title, source_reference="HBHC010000012024_1_2024-01-05.pdf", document_text=""
    )


@pytest.mark.parametrize(
    "title",
    [pytest.param(BENGALI_TITLE, id="bengali"), pytest.param(GUJARATI_TITLE, id="gujarati")],
)
def test_the_details_backfill_agrees_on_bengali_and_gujarati(title: str) -> None:
    assert backfill_corpus_quality._doc_appears_english(_unsuffixed_document(title)) is False


@pytest.mark.xfail(
    strict=True,
    reason=(
        "scripts/backfill_corpus_quality.py keeps its own script list, which has no "
        "Arabic-script range. That file is being changed by the High Court repair work, "
        "so it is left alone here; when its list is replaced by NON_LATIN_SCRIPT_RANGES "
        "this test passes and the marker must be removed."
    ),
)
def test_the_details_backfill_agrees_on_urdu() -> None:
    assert backfill_corpus_quality._doc_appears_english(_unsuffixed_document(URDU_TITLE)) is False


def test_the_details_backfill_list_is_inside_the_shared_list() -> None:
    covered = [(first, last) for first, last, _ in NON_LATIN_SCRIPT_RANGES]
    for code_point in range(0x0000, 0x10000):
        if backfill_corpus_quality._INDIC_SCRIPT_RE.search(chr(code_point)):
            assert any(first <= code_point <= last for first, last in covered), hex(code_point)


def test_the_skills_detection_sql_uses_the_same_character_class() -> None:
    skill = (REPO_ROOT / ".codex/skills/corpus-ingest/SKILL.md").read_text(encoding="utf-8")
    assert f"WHERE title ~ '{NON_LATIN_CHARACTER_CLASS}'" in skill


def test_the_reextract_dry_run_counts_the_three_scripts_as_non_latin(client) -> None:
    del client
    with get_session_factory()() as session:
        for index, title in enumerate((BENGALI_TITLE, GUJARATI_TITLE, URDU_TITLE)):
            session.add(
                AuthorityDocument(
                    source="ecourts-sc",
                    adapter_name="corpus-ingest",
                    court_name="Supreme Court of India",
                    forum_level="supreme_court",
                    document_type="judgment",
                    title=title,
                    canonical_key=f"hc15-non-latin-{index}",
                    summary="Translated copy.",
                    document_text="Translated copy.",
                    ingested_at=utcnow(),
                )
            )
        session.add(
            AuthorityDocument(
                source="ecourts-sc",
                adapter_name="corpus-ingest",
                court_name="Supreme Court of India",
                forum_level="supreme_court",
                document_type="judgment",
                title="Kesavananda Bharati v. State of Kerala",
                canonical_key="hc15-non-latin-english",
                summary="English original.",
                document_text="English original.",
                ingested_at=utcnow(),
            )
        )
        session.commit()
        report = run_reextract_sweep(
            session, provider=None, tenant_id="unused", budget_usd=0.0, dry_run=True
        )
    assert report.attempted == 3
    assert report.skip_reasons == {"non_latin": 3}
