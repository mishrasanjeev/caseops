"""Phase 1 regression suite: Shepard's citation engine, corpus fixes & litigation outcomes."""
from __future__ import annotations

import json
from datetime import UTC, date, datetime
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import Session

import caseops_api.services.authority_sources as authority_sources
from caseops_api.db.base import Base
from caseops_api.db.models import (
    AuthorityCitation,
    AuthorityCitationTreatment,
    AuthorityDocument,
    AuthorityDocumentType,
)
from caseops_api.services.authority_treatments import (
    compute_search_result_treatment_signals,
    compute_search_result_treatments,
    effective_hierarchical_treatment,
    find_authorities_with_adverse_treatment,
    summarize_treatments,
)
from caseops_api.services.citation_extraction import (
    extract_citations_from_text,
    extract_for_one_document,
)
from caseops_api.services.citation_treatment import (
    TreatmentResult,
    classify_citation_treatment,
    extract_citation_context_metadata,
    signal_color_for_treatment,
)
from caseops_api.services.corpus_ingest import (
    HC_COURT_CATALOG,
    interleave_s3_keys_by_bench,
    resolve_hc_courts,
)
from caseops_api.services.predictive_outcomes import (
    _deterministic_candidates,
    _infer_party_side,
    classify_authority_document,
)


@pytest.fixture()
def db_session() -> Session:
    engine = create_engine("sqlite+pysqlite:///:memory:", future=True)
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        yield session


def _make_authority(
    session: Session,
    *,
    title: str,
    court_name: str = "Supreme Court of India",
    forum_level: str = "supreme_court",
    neutral_citation: str | None = None,
    case_reference: str | None = None,
    judges: list[str] | None = None,
    document_text: str = "Judgment text placeholder with sufficient length for classification.",
    source: str = "ecourts-sc",
    decision_date: date = date(2024, 5, 10),
) -> AuthorityDocument:
    doc = AuthorityDocument(
        id=str(uuid4()),
        source=source,
        adapter_name="test-phase1",
        court_name=court_name,
        forum_level=forum_level,
        document_type=AuthorityDocumentType.JUDGMENT,
        title=title,
        case_reference=case_reference,
        neutral_citation=neutral_citation,
        judges_json=json.dumps(judges) if judges is not None else None,
        decision_date=decision_date,
        canonical_key=f"canon-{uuid4()}",
        source_reference=f"ref-{uuid4()}.pdf",
        summary=title,
        document_text=document_text,
        extracted_char_count=len(document_text),
        ingested_at=datetime(2024, 6, 1, tzinfo=UTC),
    )
    session.add(doc)
    session.flush()
    return doc


# ---------------------------------------------------------------------------
# 1. Target-Scoped Multi-Occurrence Citation Treatment Classifier
# ---------------------------------------------------------------------------


def test_polarity_inversion_immunity_gian_singh_followed_while_hc_reversed() -> None:
    text_a = (
        "14. Following Gian Singh v. State of Punjab, (2012) 10 SCC 303, "
        "the impugned order of the High Court is set aside and reversed."
    )
    res_a = classify_citation_treatment(text_a, "(2012) 10 SCC 303")
    assert res_a.treatment == AuthorityCitationTreatment.FOLLOWED
    assert signal_color_for_treatment(res_a.treatment.value) == "green"
    assert res_a.paragraph_ref == "Para 14"
    assert res_a.proposition_text is not None
    assert "(2012) 10 SCC 303" in res_a.proposition_text

    text_b = (
        "[22] In view of the ratio in (2012) 10 SCC 303, the appeal is allowed "
        "and the impugned judgment of the High Court is reversed and quashed."
    )
    res_b = classify_citation_treatment(text_b, "(2012) 10 SCC 303")
    assert res_b.treatment == AuthorityCitationTreatment.FOLLOWED
    assert signal_color_for_treatment(res_b.treatment.value) == "green"
    assert res_b.paragraph_ref == "Para 22"

    text_c = (
        "The impugned judgment of the High Court is hereby set aside in light of "
        "Gian Singh v. State of Punjab, (2012) 10 SCC 303."
    )
    res_c = classify_citation_treatment(text_c, "(2012) 10 SCC 303")
    assert res_c.treatment == AuthorityCitationTreatment.FOLLOWED

    # Separate dispositive sentence nearby must not taint a neutral citation as REVERSED.
    text_d = (
        "See Gian Singh v. State of Punjab, (2012) 10 SCC 303. "
        "Consequently, the impugned order of the High Court is set aside."
    )
    res_d = classify_citation_treatment(text_d, "(2012) 10 SCC 303")
    assert res_d.treatment != AuthorityCitationTreatment.REVERSED


def test_genuine_reversal_targeting_cited_decision_remains_red() -> None:
    res_1 = classify_citation_treatment(
        "The decision in (2020) 7 SCC 1 was reversed on appeal by a larger bench.",
        "(2020) 7 SCC 1",
    )
    assert res_1.treatment == AuthorityCitationTreatment.REVERSED
    assert signal_color_for_treatment(res_1.treatment.value) == "red"

    res_2 = classify_citation_treatment(
        "The view in 2023:DHC:8921 stands reversed.",
        "2023:DHC:8921",
    )
    assert res_2.treatment == AuthorityCitationTreatment.REVERSED

    res_3 = classify_citation_treatment(
        "The Constitution Bench, reversing (2019) 3 SCC 410, restored the decree.",
        "(2019) 3 SCC 410",
    )
    assert res_3.treatment == AuthorityCitationTreatment.REVERSED


def test_counsel_submission_guard_and_judicial_endorsement() -> None:
    unendorsed_red = (
        "8. Learned senior counsel submitted that (2019) 4 SCC 500 is per incuriam "
        "and no longer good law."
    )
    res_unendorsed = classify_citation_treatment(unendorsed_red, "(2019) 4 SCC 500")
    assert res_unendorsed.treatment == AuthorityCitationTreatment.NEUTRAL
    assert signal_color_for_treatment(res_unendorsed.treatment.value) == "blue_i"

    unendorsed_yellow = (
        "It was argued on behalf of the respondent that (2019) 4 SCC 500 is "
        "distinguishable and not applicable to the present case."
    )
    res_yellow = classify_citation_treatment(unendorsed_yellow, "(2019) 4 SCC 500")
    assert res_yellow.treatment == AuthorityCitationTreatment.NEUTRAL

    endorsed = (
        "12. Learned counsel rightly contended that (2019) 4 SCC 500 is "
        "distinguishable on facts."
    )
    res_endorsed = classify_citation_treatment(endorsed, "(2019) 4 SCC 500")
    assert res_endorsed.treatment == AuthorityCitationTreatment.DISTINGUISHED

    endorsed_next_sentence = (
        "Learned counsel urged that (2019) 4 SCC 500 has no application. "
        "We agree with the submission of learned counsel."
    )
    res_endorsed_2 = classify_citation_treatment(
        endorsed_next_sentence, "(2019) 4 SCC 500"
    )
    assert res_endorsed_2.treatment == AuthorityCitationTreatment.DISTINGUISHED

    judicial_pivot = (
        "Learned counsel for the appellant relied upon (2019) 4 SCC 500; "
        "however, we find that the said judgment is distinguishable on facts."
    )
    res_pivot = classify_citation_treatment(judicial_pivot, "(2019) 4 SCC 500")
    assert res_pivot.treatment == AuthorityCitationTreatment.DISTINGUISHED


def test_multi_occurrence_scanning_and_context_metadata() -> None:
    filler = " ".join(["Procedural narration of facts and pleadings."] * 25)
    document = (
        "HEADNOTE: Cases cited: (2018) 6 SCC 1.\n\n"
        f"{filler}\n"
        "6. Learned counsel for the respondent contended that (2018) 6 SCC 1 is "
        "per incuriam and distinguishable.\n\n"
        f"{filler}\n"
        "19. We reject the respondent's objection. Following (2018) 6 SCC 1, "
        "we hold that the statutory mandate is binding."
    )
    res = classify_citation_treatment(document, "(2018) 6 SCC 1")
    assert res.treatment == AuthorityCitationTreatment.FOLLOWED
    assert res.paragraph_ref == "Para 19"
    assert res.proposition_text is not None
    assert "Following (2018) 6 SCC 1" in res.proposition_text
    assert len(res.proposition_text) <= 400

    # Long single sentence (>500 chars) is bounded cleanly to <= 400 chars.
    long_sentence = (
        "Para 31: "
        + ("In examining constitutional proportionality across administrative actions, " * 5)
        + "we apply the settled doctrine in (2018) 6 SCC 1 "
        + ("to safeguard fundamental rights against arbitrary executive action." * 4)
    )
    para_ref, prop_text = extract_citation_context_metadata(
        long_sentence, "(2018) 6 SCC 1"
    )
    assert para_ref == "Para 31"
    assert prop_text is not None
    assert len(prop_text) <= 400
    assert "(2018) 6 SCC 1" in prop_text

    # Backward-compatible 3-arg positional construction on TreatmentResult.
    legacy = TreatmentResult(AuthorityCitationTreatment.NEUTRAL, 0.0, None)
    assert legacy.paragraph_ref is None
    assert legacy.proposition_text is None


# ---------------------------------------------------------------------------
# 2. Neutral + High Court + Tribunal Reporters & Non-Clobbering Persistence
# ---------------------------------------------------------------------------


def test_extract_neutral_hc_tribunal_and_specialist_reporters() -> None:
    sample = """
    Supreme Court neutral: 2024 INSC 123.
    High Court neutrals: 2023:DHC:8921, 2024:BHC-AS:1234, 2024:KHC:456,
    2024:MHC:789, 2024:PHHC:1020, 2024:AHC:551.
    AIR High Courts: AIR 2021 Del 45, AIR 2019 Bom 112, AIR 2020 Mad 88,
    AIR 2018 Cal 33, AIR 2022 All 19, AIR 2020 Kar 77, AIR 2021 Ker 14,
    AIR 2019 Guj 52, AIR 2020 Pat 11, AIR 2021 P&H 30.
    SCC OnLine forums: 2023 SCC OnLine NCLAT 210, 2022 SCC OnLine Del 775,
    2023 SCC OnLine NCLT 89, 2021 SCC OnLine ITAT 44, 2022 SCC OnLine SAT 19,
    2020 SCC OnLine CCI 12, 2021 SCC OnLine APTEL 31, 2022 SCC OnLine NGT 56,
    2021 SCC OnLine CESTAT 78, 2020 SCC OnLine CAT 90, 2023 SCC OnLine NCDRC 105,
    2021 SCC OnLine P&H 33.
    Specialist & HC reporters: (2021) 278 DLT 45, 280 (2022) DLT 110,
    (2020) 3 Bom CR 112, (2019) 4 MLJ 88, 2021 (2) KLT 55,
    [2020] 420 ITR 115, (2019) 410 ITR 22, [2019] 215 Comp Cas 301.
    """
    extracted = extract_citations_from_text(sample)
    by_text = {ctext: (norm, rep) for norm, ctext, rep in extracted}

    expected_texts = [
        "2024 INSC 123",
        "2023:DHC:8921",
        "2024:BHC-AS:1234",
        "2024:KHC:456",
        "2024:MHC:789",
        "2024:PHHC:1020",
        "2024:AHC:551",
        "AIR 2021 Del 45",
        "AIR 2019 Bom 112",
        "AIR 2020 Mad 88",
        "AIR 2018 Cal 33",
        "AIR 2022 All 19",
        "AIR 2020 Kar 77",
        "AIR 2021 Ker 14",
        "AIR 2019 Guj 52",
        "AIR 2020 Pat 11",
        "AIR 2021 P&H 30",
        "2023 SCC OnLine NCLAT 210",
        "2022 SCC OnLine Del 775",
        "2023 SCC OnLine NCLT 89",
        "2021 SCC OnLine ITAT 44",
        "2022 SCC OnLine SAT 19",
        "2020 SCC OnLine CCI 12",
        "2021 SCC OnLine APTEL 31",
        "2022 SCC OnLine NGT 56",
        "2021 SCC OnLine CESTAT 78",
        "2020 SCC OnLine CAT 90",
        "2023 SCC OnLine NCDRC 105",
        "2021 SCC OnLine P&H 33",
        "(2021) 278 DLT 45",
        "(2022) 280 DLT 110",
        "(2020) 3 Bom CR 112",
        "(2019) 4 MLJ 88",
        "2021 (2) KLT 55",
        "[2020] 420 ITR 115",
        "[2019] 410 ITR 22",
        "[2019] 215 Comp Cas 301",
    ]
    for expected in expected_texts:
        assert expected in by_text, f"Missing citation: {expected}"


def test_citation_persistence_populates_metadata_and_never_clobbers_non_neutral(
    db_session: Session,
) -> None:
    target_sc = _make_authority(
        db_session,
        title="Landmark v. Union of India",
        neutral_citation="2024 INSC 123",
    )
    target_hc = _make_authority(
        db_session,
        title="Alpha v. NCT of Delhi",
        court_name="Delhi High Court",
        forum_level="high_court",
        neutral_citation="2023:DHC:8921",
        source="ecourts-hc",
    )
    citing_body = (
        "15. Following 2024 INSC 123, we hold that the notice was valid.\n"
        "18. See also 2023:DHC:8921 listed in the chronology."
    )
    citing_doc = _make_authority(
        db_session,
        title="Beta v. State",
        document_text=citing_body,
    )

    n_extracted, n_resolved, _ = extract_for_one_document(
        db_session, citing_doc.id, citing_body
    )
    db_session.commit()
    assert n_extracted == 2
    assert n_resolved == 2

    sc_cit = db_session.query(AuthorityCitation).filter_by(
        source_authority_document_id=citing_doc.id,
        cited_authority_document_id=target_sc.id,
    ).one()
    assert sc_cit.treatment == "followed"
    assert sc_cit.paragraph_ref == "Para 15"
    assert sc_cit.proposition_text is not None
    assert "2024 INSC 123" in sc_cit.proposition_text

    # Simulate an LLM/curated non-neutral classification on target_hc with missing para metadata.
    db_session.execute(
        text(
            "UPDATE authority_citations "
            "SET treatment = 'distinguished', "
            "    treatment_confidence = 0.91, "
            "    paragraph_ref = NULL, "
            "    proposition_text = NULL "
            "WHERE source_authority_document_id = :src "
            "  AND cited_authority_document_id = :cited"
        ),
        {"src": citing_doc.id, "cited": target_hc.id},
    )
    db_session.commit()

    # Re-extraction where heuristic sees only "neutral" must NEVER clobber 'distinguished'
    # with 'neutral', while still backfilling paragraph_ref & proposition_text!
    extract_for_one_document(db_session, citing_doc.id, citing_body)
    db_session.commit()

    hc_cit = db_session.query(AuthorityCitation).filter_by(
        source_authority_document_id=citing_doc.id,
        cited_authority_document_id=target_hc.id,
    ).one()
    assert hc_cit.treatment == "distinguished"
    assert hc_cit.paragraph_ref == "Para 18"
    assert hc_cit.proposition_text is not None
    assert "2023:DHC:8921" in hc_cit.proposition_text


# ---------------------------------------------------------------------------
# 3. Article 141 Court-Hierarchy & Coram Precedence + Indexed Adverse Lookup
# ---------------------------------------------------------------------------


def test_article_141_hierarchy_and_coram_downgrading_unit_and_db(
    db_session: Session,
) -> None:
    # 1) HC cannot overrule SC -> distinguished (YELLOW)
    assert (
        effective_hierarchical_treatment(
            "overruled",
            citing_forum_level="high_court",
            citing_court_name="Delhi High Court",
            citing_coram=2,
            target_forum_level="supreme_court",
            target_court_name="Supreme Court of India",
            target_coram=2,
        )
        == "distinguished"
    )
    # 2) Tribunal cannot overrule HC -> distinguished (YELLOW)
    assert (
        effective_hierarchical_treatment(
            "reversed",
            citing_forum_level="tribunal",
            citing_court_name="NCLAT",
            citing_coram=3,
            target_forum_level="high_court",
            target_court_name="Bombay High Court",
            target_coram=1,
        )
        == "distinguished"
    )
    # 3) HC A cannot overrule HC B -> dissented (YELLOW)
    assert (
        effective_hierarchical_treatment(
            "overruled",
            citing_forum_level="high_court",
            citing_court_name="Bombay High Court",
            citing_coram=3,
            target_forum_level="high_court",
            target_court_name="High Court of Delhi",
            target_coram=1,
        )
        == "dissented"
    )
    # Same HC with spelling variants + larger bench CAN overrule smaller bench -> overruled (RED)
    assert (
        effective_hierarchical_treatment(
            "overruled",
            citing_forum_level="high_court",
            citing_court_name="High Court of Delhi",
            citing_coram=3,
            target_forum_level="high_court",
            target_court_name="Delhi High Court",
            target_coram=1,
        )
        == "overruled"
    )
    # 4) 2-judge SC bench cannot overrule 5-judge SC Constitution Bench -> questioned (ORANGE)
    assert (
        effective_hierarchical_treatment(
            "overruled",
            citing_forum_level="supreme_court",
            citing_court_name="Supreme Court of India",
            citing_coram=2,
            target_forum_level="supreme_court",
            target_court_name="Supreme Court of India",
            target_coram=5,
        )
        == "questioned"
    )
    # 5) 5-judge SC bench CAN overrule 2-judge SC bench -> overruled (RED)
    assert (
        effective_hierarchical_treatment(
            "overruled",
            citing_forum_level="supreme_court",
            citing_court_name="Supreme Court of India",
            citing_coram=5,
            target_forum_level="supreme_court",
            target_court_name="Supreme Court of India",
            target_coram=2,
        )
        == "overruled"
    )

    # End-to-end DB verification across summarize_treatments & bulk search signals
    sc_5j = _make_authority(
        db_session,
        title="Constitution Bench Ratio v. Union",
        neutral_citation="2020 INSC 10",
        judges=["J1", "J2", "J3", "J4", "J5"],
    )
    sc_2j = _make_authority(
        db_session,
        title="Two Judge Ratio v. State",
        neutral_citation="2021 INSC 20",
        judges=["J1", "J2"],
    )
    hc_citing = _make_authority(
        db_session,
        title="HC Citing Case v. State",
        court_name="Bombay High Court",
        forum_level="high_court",
        judges=["HJ1", "HJ2"],
        source="ecourts-hc",
    )

    # Case A: HC purportedly "overruled" sc_2j -> downgrades to distinguished (yellow)
    db_session.add(
        AuthorityCitation(
            id=str(uuid4()),
            source_authority_document_id=hc_citing.id,
            cited_authority_document_id=sc_2j.id,
            citation_text="2021 INSC 20",
            normalized_reference="insc:2021:20",
            treatment="overruled",
            treatment_confidence=0.85,
        )
    )
    # Case B: 2-judge SC bench purportedly "overruled" 5-judge SC bench -> questioned (orange)
    db_session.add(
        AuthorityCitation(
            id=str(uuid4()),
            source_authority_document_id=sc_2j.id,
            cited_authority_document_id=sc_5j.id,
            citation_text="2020 INSC 10",
            normalized_reference="insc:2020:10",
            treatment="overruled",
            treatment_confidence=0.85,
        )
    )
    db_session.commit()

    sum_sc_2j = summarize_treatments(db_session, sc_2j.id)
    assert sum_sc_2j.signal_color == "yellow"
    assert sum_sc_2j.has_adverse_treatment is False
    assert sum_sc_2j.adverse_count == 0
    assert sum_sc_2j.counts_by_treatment == {"distinguished": 1}

    sum_sc_5j = summarize_treatments(db_session, sc_5j.id)
    assert sum_sc_5j.signal_color == "orange"
    assert sum_sc_5j.worst_treatment == "questioned"
    assert sum_sc_5j.counts_by_treatment == {"questioned": 1}

    bulk_legacy = compute_search_result_treatments(db_session, [sc_2j.id, sc_5j.id])
    assert sc_2j.id not in bulk_legacy
    assert bulk_legacy[sc_5j.id] == ("questioned", 1)

    bulk_signals = compute_search_result_treatment_signals(
        db_session, [sc_2j.id, sc_5j.id]
    )
    assert bulk_signals[sc_2j.id].signal_color == "yellow"
    assert bulk_signals[sc_5j.id].signal_color == "orange"


def test_find_authorities_with_adverse_treatment_uses_bounded_in_query(
    db_session: Session,
) -> None:
    overruled_target = _make_authority(
        db_session,
        title="Old Two Judge Case v. State",
        neutral_citation="2019 INSC 55",
        judges=["J1", "J2"],
    )
    overruling_5j = _make_authority(
        db_session,
        title="Larger Bench v. Union",
        neutral_citation="2024 INSC 99",
        judges=["J1", "J2", "J3", "J4", "J5"],
    )
    db_session.add(
        AuthorityCitation(
            id=str(uuid4()),
            source_authority_document_id=overruling_5j.id,
            cited_authority_document_id=overruled_target.id,
            citation_text="2019 INSC 55",
            normalized_reference="insc:2019:55",
            treatment="overruled",
            treatment_confidence=0.95,
        )
    )
    db_session.commit()

    executed_sql: list[str] = []

    def _capture_sql(_conn, _cursor, statement, _parameters, _context, _executemany):
        executed_sql.append(statement)

    engine = db_session.get_bind()
    event.listen(engine, "before_cursor_execute", _capture_sql)
    try:
        # Pass >200 synthetic citations + 1 real adverse citation to exercise chunking too.
        inputs = [f"2022 INSC {i}" for i in range(1, 215)] + ["  2019 INSC 55  "]
        found = find_authorities_with_adverse_treatment(db_session, inputs)
    finally:
        event.remove(engine, "before_cursor_execute", _capture_sql)

    assert set(found.keys()) == {overruled_target.id}
    assert found[overruled_target.id].worst_treatment == "overruled"

    authority_doc_queries = [
        sql for sql in executed_sql if "FROM authority_documents" in sql
    ]
    assert len(authority_doc_queries) == 2  # 216 unique needles -> 2 chunks of <= 200
    for sql in authority_doc_queries:
        assert "IS NOT NULL" not in sql.upper()
        assert "LOWER(TRIM(NEUTRAL_CITATION)) IN" in sql.upper()
        assert "LOWER(TRIM(CASE_REFERENCE)) IN" in sql.upper()


# ---------------------------------------------------------------------------
# 4. Corpus Catalog 25-HC Completeness, Bench Interleaving & 250k PDF Limit
# ---------------------------------------------------------------------------


def test_hc_court_catalog_has_all_25_high_courts_and_gauhati() -> None:
    unique_codes = {meta["code"] for meta in HC_COURT_CATALOG.values()}
    assert len(unique_codes) == 25
    assert HC_COURT_CATALOG["gauhati"] == {
        "code": "18_6",
        "display": "Gauhati High Court",
    }
    assert HC_COURT_CATALOG["orissa"]["code"] == "21_11"
    assert HC_COURT_CATALOG["himachal"]["code"] == "2_5"
    assert HC_COURT_CATALOG["andhra-pradesh"]["code"] == "28_2"
    assert HC_COURT_CATALOG["telangana"]["code"] == "36_29"

    resolved = resolve_hc_courts(["gauhati", "guwahati", "orissa", "himachal-pradesh"])
    assert resolved == [
        ("18_6", "Gauhati High Court"),
        ("21_11", "Orissa High Court"),
        ("2_5", "Himachal Pradesh High Court"),
    ]


def test_interleave_s3_keys_by_bench_prevents_subbench_starvation() -> None:
    aurangabad = [
        f"data/pdf/year=2023/court=27_1/bench=hcaurdb/aur_{i:03d}.pdf"
        for i in range(50)
    ]
    principal = [
        f"data/pdf/year=2023/court=27_1/bench=hcbom/bom_{i:03d}.pdf"
        for i in range(10)
    ]
    nagpur = [
        f"data/pdf/year=2023/court=27_1/bench=hcnag/nag_{i:03d}.pdf"
        for i in range(5)
    ]
    alphabetical_keys = aurangabad + principal + nagpur

    interleaved = interleave_s3_keys_by_bench(alphabetical_keys)
    assert len(interleaved) == len(alphabetical_keys)
    assert set(interleaved) == set(alphabetical_keys)

    # First 6 items under --limit 6 give 2 from each bench instead of 6 from hcaurdb!
    first_six = interleaved[:6]
    assert sum("bench=hcaurdb" in k for k in first_six) == 2
    assert sum("bench=hcbom" in k for k in first_six) == 2
    assert sum("bench=hcnag" in k for k in first_six) == 2


def test_live_pdf_limit_raised_to_250k(monkeypatch: pytest.MonkeyPatch) -> None:
    assert authority_sources.MAX_PDF_TEXT_CHARS == 250_000

    long_pdf_text = "A" * 180_000
    monkeypatch.setattr(
        authority_sources,
        "_fetch_bytes",
        lambda _url: (b"%PDF-mock", "application/pdf"),
    )
    monkeypatch.setattr(
        authority_sources,
        "_extract_pdf_text_from_bytes",
        lambda _raw: long_pdf_text,
    )
    extracted = authority_sources._try_extract_pdf_text("https://example.org/order.pdf")
    assert extracted is not None
    assert len(extracted) == 180_000


# ---------------------------------------------------------------------------
# 5. Operative-Tail Litigation Outcomes & Prevailing Party-Side Attribution
# ---------------------------------------------------------------------------


def test_operative_tail_outcome_ignores_opening_procedural_narration() -> None:
    opening_narration = (
        "1. The Petitioner challenges the recovery notice dated 10.04.2021. "
        "When this petition came up for admission in May 2021, an ad-interim stay "
        "was granted by this Court subject to deposit. "
        "2. Learned counsel for the Petitioner placed reliance on an earlier order "
        "where bail was allowed and the appeal succeeded in a connected prosecution.\n"
    )
    middle_analysis = (
        "3. We have examined the statutory scheme and the rival contentions in detail. "
        * 60
    )
    operative_tail = (
        "\nORDER\n"
        "28. Accordingly, the writ petition stands dismissed and the interim stay "
        "granted earlier is vacated. No order as to costs."
    )
    long_judgment = opening_narration + middle_analysis + operative_tail
    assert len(long_judgment) > 4500

    candidates = _deterministic_candidates(
        long_judgment, filing_year=2021, decision_year=2024
    )
    labels = {c.label for c in candidates}
    assert "dismissed" in labels
    assert "stay_denied" in labels
    assert "allowed" not in labels
    assert "stay_granted" not in labels
    assert "interim_relief_granted" not in labels
    assert "bail_granted" not in labels

    # Short daily court order <= 3,500 chars still classifies full text accurately.
    short_order = (
        "Heard learned counsel for the petitioner. Issue notice returnable in four weeks. "
        "In the meantime, interim stay is granted till the next date of hearing."
    )
    short_labels = {c.label for c in _deterministic_candidates(short_order)}
    assert "notice_issued" in short_labels
    assert "stay_granted" in short_labels


def test_prevailing_party_side_attribution_and_end_to_end_classification(
    db_session: Session,
) -> None:
    caption_writ = (
        "Acme Infrastructure Pvt. Ltd. ... Petitioner "
        "versus Union of India & Ors. ... Respondents. "
    )
    caption_suit = "Ramesh Kumar ... Plaintiff versus Suresh Gupta ... Defendant. "
    caption_appeal = (
        "State of Maharashtra ... Respondent versus Anil Deshmukh ... Appellant. "
    )

    assert _infer_party_side(caption_writ, outcome_category="allowed") == "petitioner"
    assert _infer_party_side(caption_appeal, outcome_category="allowed") == "appellant"
    assert _infer_party_side(caption_suit, outcome_category="decree_granted") == "plaintiff"
    assert _infer_party_side(caption_writ, outcome_category="stay_granted") == "petitioner"
    assert _infer_party_side(caption_writ, outcome_category="bail_granted") == "petitioner"

    assert _infer_party_side(caption_writ, outcome_category="dismissed") == "respondent"
    assert _infer_party_side(caption_writ, outcome_category="rejected") == "respondent"
    assert _infer_party_side(caption_writ, outcome_category="bail_denied") == "respondent"
    assert _infer_party_side(caption_writ, outcome_category="stay_vacated") == "respondent"
    assert _infer_party_side(caption_suit, outcome_category="dismissed") == "defendant"

    # Safe fallbacks for partly_allowed, single-party short fixtures, and party-free text.
    assert (
        _infer_party_side(caption_writ, outcome_category="partly_allowed")
        == "petitioner"
    )
    assert (
        _infer_party_side(
            "Writ petition of the petitioner stands dismissed.",
            outcome_category="dismissed",
        )
        == "petitioner"
    )
    assert (
        _infer_party_side("Matter stands dismissed.", outcome_category="dismissed")
        is None
    )

    # End-to-end classify_authority_document check
    dismissed_doc = _make_authority(
        db_session,
        title="Acme Infrastructure Pvt. Ltd. v. Union of India",
        court_name="Delhi High Court",
        forum_level="high_court",
        source="ecourts-hc",
        document_text=(
            caption_writ
            + ("Detailed consideration of statutory provisions and record. " * 70)
            + "\nCONCLUSION\nAccordingly, the writ petition is dismissed "
            + "and interim stay is vacated."
        ),
    )
    rows = classify_authority_document(db_session, dismissed_doc)
    assert rows
    emitted_labels = {r.classification_label for r in rows}
    assert "dismissed" in emitted_labels
    assert "allowed" not in emitted_labels
    assert all(r.party_side == "respondent" for r in rows)
