"""Regression suite for Aishwarya 15 Dec 2026 Research bugs (BUG-03 through BUG-09).

Covers:
- BUG-03: Short/long CID `(cid:N)` and mixed-script OCR artifact detection,
  clean Devanagari/Marathi preservation, search demotion/warning, honest
  viewer quality warning without mutating judgment text, withheld-text safety,
  OCR fallback trigger, and Marathi Tesseract language fallback.
- BUG-04: Cross-UUID logical judgment deduplication across neutral citations,
  (title, court, date), (case_ref, court, date), and snippet similarity,
  keeping the richest/cleanest record with accurate total_after_filter.
- BUG-05: Context mode semantic/legal sufficiency validation (Scenarios A-I),
  natural-language non-jargon acceptance, meaningless/non-legal/generic/blank
  rejection, Scenario G Context + Act/Section overlap enforcement, stopword
  hygiene, and same-language vs cross-lingual vector gating.
- BUG-06: Citation mode parsing, normalization (AIR, SCC, SCC OnLine, SCR,
  INSC, HC neutral, CrLJ, docket), AuthorityCitation graph lookup, boundary
  rejection of partial numeric collisions, clear no-match message, and
  invalid-format validation.
- BUG-07: Party mode strict Unicode word-boundary matching, role/in-person
  boilerplate stripping, rejection of body-only and precedent-citation-sentence
  titles, and corpus_ingest._derive_title guard.
- BUG-08: Display-title hygiene & cause-title recovery for URL/DATED/banner/
  citation-sentence titles in both search and judgment viewer, Court mode
  demotion of broken-titled orders, and corpus_title_reextract detection.
- BUG-09: Act/Section mode full-name & abbreviation parsing in Act-first and
  Section-first orders, AuthorityStatuteReference FK lookup, exact provision
  number boundary checks (138 vs 138A/1380), wrong-Act rejection, snippet
  chunk alignment, and deduplication.
"""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path
from uuid import uuid4

from fastapi.testclient import TestClient

from caseops_api.db.models import (
    AuthorityCitation,
    AuthorityDocument,
    AuthorityDocumentChunk,
    AuthorityDocumentType,
    AuthorityStatuteReference,
    MatterForumLevel,
    Statute,
    StatuteSection,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.authorities import (
    clear_authority_search_cache,
    resolve_display_title,
    search_authority_catalog,
)
from caseops_api.services.corpus_ingest import _derive_title
from caseops_api.services.corpus_title_reextract import _reextract_title_check
from caseops_api.services.ocr import (
    _detect_tesseract_lang,
    _looks_like_marathi,
    _tesseract_lang_fallback_chain,
    should_fallback_to_ocr,
)
from caseops_api.services.retrieval import (
    OCR_ENCODING_ARTIFACT_WARNING,
    RetrievalCandidate,
    has_cid_encoding_artifacts,
    is_low_quality_ocr_text,
    rank_candidates,
)
from caseops_api.services.statute_resolver import parse_act_section_query, parse_section_string
from tests.authority_fixtures import as_ordinary_judgment_text
from tests.test_auth_company import auth_headers, bootstrap_company


def _seed_doc(
    *,
    title: str,
    court_name: str = "Supreme Court of India",
    forum_level: str = MatterForumLevel.SUPREME_COURT.value,
    document_type: str = AuthorityDocumentType.JUDGMENT.value,
    decision_date: date | None = date(2024, 5, 1),
    case_reference: str | None = None,
    case_number: str | None = None,
    neutral_citation: str | None = None,
    bench_name: str | None = "Justice A. Sharma",
    parties: list[str] | None = None,
    judges: list[str] | None = None,
    sections_cited: list[str] | None = None,
    summary: str = "Judgment addressing legal principles and remedies.",
    document_text: str | None = None,
    chunks: list[str] | None = None,
    language: str = "en",
    source: str = "ecourts-sc",
    source_reference: str | None = None,
    source_access_state: str = "available",
    legal_review_status: str = "approved",
) -> str:
    body = document_text or as_ordinary_judgment_text(summary)
    doc_id = str(uuid4())
    with get_session_factory()() as session:
        doc = AuthorityDocument(
            id=doc_id,
            adapter_name="test-corpus",
            court_name=court_name,
            forum_level=forum_level,
            document_type=document_type,
            title=title,
            decision_date=decision_date,
            case_reference=case_reference,
            case_number=case_number,
            neutral_citation=neutral_citation,
            bench_name=bench_name,
            parties_json=json.dumps(parties) if parties is not None else None,
            judges_json=json.dumps(judges) if judges is not None else None,
            sections_cited_json=json.dumps(sections_cited) if sections_cited is not None else None,
            summary=summary,
            document_text=body,
            extracted_char_count=len(body),
            language=language,
            source=source,
            source_reference=source_reference or f"{doc_id[:8]}_EN.pdf",
            source_access_state=source_access_state,
            legal_review_status=legal_review_status,
            canonical_key=f"aishwarya-15dec-{doc_id}",
        )
        session.add(doc)
        session.flush()
        chunk_texts = chunks if chunks is not None else [body[:2000]]
        for idx, text_val in enumerate(chunk_texts):
            session.add(
                AuthorityDocumentChunk(
                    authority_document_id=doc.id,
                    chunk_index=idx,
                    content=text_val,
                )
            )
        session.commit()
    clear_authority_search_cache()
    return doc_id


# ---------------------------------------------------------------------------
# BUG-03: CID `(cid:N)` & OCR Artifact Detection / Honest Viewer Warning
# ---------------------------------------------------------------------------


def test_bug03_short_cid_and_indic_ascii_artifacts_detected_while_clean_indic_passes() -> None:
    # Even short strings (< 40 chars) with (cid:N) or embedded ASCII in Devanagari must be flagged.
    assert has_cid_encoding_artifacts("(cid:12)")
    assert is_low_quality_ocr_text("(cid:12)") is True
    assert is_low_quality_ocr_text("(cid:7009)") is True
    assert is_low_quality_ocr_text("निद(cid:12)ीप") is True
    assert is_low_quality_ocr_text("न्यायनि(cid:21)र्ण(cid:23)य") is True
    assert is_low_quality_ocr_text("अलिKकार") is True
    assert is_low_quality_ocr_text("Kumaran v. Kerala State (cid:30)") is True

    # Clean Marathi & Hindi with ZWJ, ZWNJ, abbreviation sign `॰`, and matras must pass.
    clean_marathi = (
        "इंग्रजीत टंकलिखित केलेल्या न्यायनिर्णयाचा मराठीत अनुवाद — "
        "धारा १३८ अंतर्गत तक्रार\u200dदार व आरोपी॰ यांचा न्यायालयीन निर्णय."
    )
    clean_hindi = (
        "न्यायालय ने परक्राम्य लिखत अधिनियम की धारा १३८ के अंतर्गत "
        "चेक अनादरण एवं विधिक नोटिस\u200c पर विस्तृत विचार किया।"
    )
    assert is_low_quality_ocr_text(clean_marathi) is False
    assert is_low_quality_ocr_text(clean_hindi) is False


def test_bug03_search_demotes_cid_judgment_and_viewer_warns_without_mutating_text(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    clean_id = _seed_doc(
        title="Kumaran v. State of Kerala",
        case_reference="CRL.A. 896/2017",
        summary=(
            "Section 138 Negotiable Instruments Act cheque dishonour compensation "
            "and statutory notice principles."
        ),
        document_text=as_ordinary_judgment_text(
            "Clean extracted judgment under Section 138 Negotiable Instruments Act "
            "explaining cheque dishonour and statutory notice requirements."
        ),
    )
    corrupted_raw_text = as_ordinary_judgment_text(
        "न्यायनि(cid:21)र्ण(cid:23)य निद(cid:12)ीप अलिKकार — Section 138 cheque dishonour "
        "(cid:30) broken extraction in Subodh S. Salaskar v. Jayprakash M. Shah."
    )
    corrupted_id = _seed_doc(
        title="Subodh S. Salaskar v. Jayprakash M. Shah (cid:30)",
        case_reference="CRL.A. 1190/2008",
        summary="निद(cid:12)ीप Section 138 cheque dishonour (cid:30) notice.",
        document_text=corrupted_raw_text,
        language="hin",
        source_reference="salaskar_HIN.pdf",
    )

    with get_session_factory()() as session:
        catalog_results = search_authority_catalog(
            session,
            query="Section 138 cheque dishonour",
            limit=10,
            suppress_unreadable=False,
            include_other_languages=True,
            language_filter="any",
        )
    by_id = {r.authority_document_id: r for r in catalog_results}
    assert clean_id in by_id and corrupted_id in by_id
    # Clean readable judgment ranks strictly above CID-corrupted judgment.
    ids = [r.authority_document_id for r in catalog_results]
    assert ids.index(clean_id) < ids.index(corrupted_id)
    assert by_id[clean_id].has_ocr_encoding_artifacts is False
    assert by_id[clean_id].text_quality_warning is None
    assert by_id[corrupted_id].has_ocr_encoding_artifacts is True
    assert by_id[corrupted_id].text_quality_warning == OCR_ENCODING_ARTIFACT_WARNING

    # Viewer returns honest warning WITHOUT rewriting or mutating legal text.
    viewer_corrupted = client.get(
        f"/api/authorities/documents/{corrupted_id}",
        headers=auth_headers(token),
    )
    assert viewer_corrupted.status_code == 200, viewer_corrupted.text
    v_body = viewer_corrupted.json()
    assert v_body["has_ocr_encoding_artifacts"] is True
    assert v_body["text_quality_warning"] == OCR_ENCODING_ARTIFACT_WARNING
    combined_pages = "\n".join(p["text"] for p in v_body["pages"])
    assert "निद(cid:12)ीप" in combined_pages
    assert "अलिKकार" in combined_pages

    # Clean document has no warning.
    viewer_clean = client.get(
        f"/api/authorities/documents/{clean_id}",
        headers=auth_headers(token),
    )
    assert viewer_clean.status_code == 200
    assert viewer_clean.json()["has_ocr_encoding_artifacts"] is False
    assert viewer_clean.json()["text_quality_warning"] is None

    # Withheld document must NOT leak withheld text into OCR detection or title recovery.
    withheld_id = _seed_doc(
        title="Clean Title Withheld Authority",
        summary="Secret withheld summary (cid:99) that must not be inspected.",
        document_text=as_ordinary_judgment_text("Withheld body with (cid:99) artifact."),
        source_access_state="unavailable",
    )
    viewer_withheld = client.get(
        f"/api/authorities/documents/{withheld_id}",
        headers=auth_headers(token),
    )
    assert viewer_withheld.status_code == 200
    w_body = viewer_withheld.json()
    assert w_body["text_state"] == "withheld"
    assert w_body["has_ocr_encoding_artifacts"] is False
    assert w_body["text_quality_warning"] is None


def test_bug03_ocr_fallback_triggers_on_cid_and_supports_marathi_fallback() -> None:
    # Even a long PDF text layer (> 500 chars) must trigger OCR fallback if it has (cid:N).
    long_cid_text = ("This judgment discusses Section 138 and statutory notice. " * 25) + "(cid:12)"
    assert len(long_cid_text) > 500
    assert should_fallback_to_ocr(long_cid_text) is True

    # Marathi script detection distinguishes Marathi from Hindi and builds safe fallback chain.
    marathi_sample = "इंग्रजीत टंकलिखित केलेल्या न्यायनिर्णयाचा मराठीत अनुवाद आणि आहे."
    assert _looks_like_marathi(marathi_sample) is True
    assert _detect_tesseract_lang(marathi_sample, "eng") == "mar"
    chain = _tesseract_lang_fallback_chain("mar")
    assert chain[0] == "mar+hin+eng"
    assert "hin+eng" in chain and "eng" in chain


# ---------------------------------------------------------------------------
# BUG-04: Cross-ID Logical Judgment Deduplication
# ---------------------------------------------------------------------------


def test_bug04_cross_uuid_duplicate_judgments_consolidated_with_accurate_totals(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    shared_snippet = (
        "Section 138 Negotiable Instruments Act complaint quashing petition "
        "concerning director liability and cheque dishonour."
    )
    dup_a = _seed_doc(
        title="Crl. M.C. Nos. 3669/2011 and 602-604,606/2012",
        court_name="High Court of Delhi",
        forum_level=MatterForumLevel.HIGH_COURT.value,
        decision_date=date(2013, 3, 18),
        case_reference="Crl. M.C. Nos. 3669/2011",
        neutral_citation=None,
        summary=shared_snippet,
        document_text=as_ordinary_judgment_text(shared_snippet),
    )
    dup_b = _seed_doc(
        title="Crl. M.C. Nos. 3669/2011 and 602-604,606/2012",
        court_name="High Court of Delhi",
        forum_level=MatterForumLevel.HIGH_COURT.value,
        decision_date=date(2013, 3, 18),
        case_reference="Crl. M.C. Nos. 3669/2011",
        neutral_citation="2013:DHC:1455",
        summary=shared_snippet,
        document_text=as_ordinary_judgment_text(shared_snippet),
    )
    distinct = _seed_doc(
        title="SMS Pharmaceuticals Ltd. v. Neeta Bhalla",
        court_name="Supreme Court of India",
        decision_date=date(2005, 9, 20),
        case_reference="(2005) 8 SCC 89",
        summary=(
            "Section 138 Negotiable Instruments Act vicarious liability of company "
            "directors for cheque dishonour."
        ),
        document_text=as_ordinary_judgment_text(
            "Section 138 Negotiable Instruments Act vicarious liability of company "
            "directors for cheque dishonour."
        ),
    )

    resp = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={
            "query": "Section 138 Negotiable Instruments Act cheque dishonour",
            "mode": "keyword",
            "language": "en",
            "limit": 10,
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["total_after_filter"] == 2
    returned_ids = [r["authority_document_id"] for r in body["results"]]
    assert len(returned_ids) == 2
    assert distinct in returned_ids
    # Richest duplicate (with neutral_citation) wins and the other copy is suppressed.
    assert dup_b in returned_ids
    assert dup_a not in returned_ids


# ---------------------------------------------------------------------------
# BUG-05: Context Mode Semantic/Legal Sufficiency Validation & Noise Elimination
# ---------------------------------------------------------------------------


def test_bug05_context_validation_rejects_meaningless_nonlegal_generic_blank_and_accepts_disputes(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    consumer_id = _seed_doc(
        title="Flipkart Internet Pvt. Ltd. v. Ajay Sharma",
        court_name="National Consumer Disputes Redressal Commission",
        forum_level=MatterForumLevel.TRIBUNAL.value,
        sections_cited=[
            "Section 2(1)(f) Consumer Protection Act",
            "Section 35 Consumer Protection Act",
        ],
        summary=(
            "A customer purchased a defective mobile phone from an online shopping "
            "website and the seller refused replacement or refund under consumer protection law."
        ),
        document_text=as_ordinary_judgment_text(
            "Consumer dispute regarding defective mobile phone sold on an online shopping "
            "platform where seller refused replacement or refund; remedies under Consumer "
            "Protection Act include refund and compensation."
        ),
    )
    termination_id = _seed_doc(
        title="Mohinder Singh Gill v. Chief Election Commissioner",
        court_name="Supreme Court of India",
        sections_cited=["Article 14 Constitution of India", "Article 21 Constitution of India"],
        summary=(
            "Termination of employment without prior show-cause notice or opportunity of "
            "hearing violates principles of natural justice and audi alteram partem."
        ),
        document_text=as_ordinary_judgment_text(
            "An employer terminated an employee without prior notice or an opportunity to "
            "explain and defend himself; termination set aside for violation of natural justice."
        ),
    )
    ni_only_id = _seed_doc(
        title="Jalveen Rosha v. State of Punjab",
        court_name="Supreme Court of India",
        sections_cited=["Section 138 Negotiable Instruments Act, 1881"],
        summary=(
            "Cheque dishonour prosecution under Section 138 of the Negotiable Instruments "
            "Act regarding dishonour memo and statutory demand notice."
        ),
        document_text=as_ordinary_judgment_text(
            "Criminal appeal arising from cheque bounce under Section 138 Negotiable "
            "Instruments Act; nothing about weather, sky, or mobile phones."
        ),
    )

    # Scenario A: Valid legal context (consumer defective phone + refund/replacement).
    r_a = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={
            "query": (
                "A customer purchased a mobile phone from an online shopping website. "
                "The phone was defective, and the seller refused to provide a replacement "
                "or refund. The customer wants to understand the legal remedies available "
                "under consumer protection law."
            ),
            "mode": "contextual",
            "language": "en",
        },
    )
    assert r_a.status_code == 200
    body_a = r_a.json()
    assert body_a["outcome"] == "results_found"
    assert body_a["results"][0]["authority_document_id"] == consumer_id

    # Scenario B: Valid natural-language context WITHOUT legal jargon.
    r_b = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={
            "query": (
                "My employer terminated my employment without giving me prior notice or "
                "an opportunity to explain my side. I want to challenge this decision."
            ),
            "mode": "contextual",
            "language": "en",
        },
    )
    assert r_b.status_code == 200
    body_b = r_b.json()
    assert body_b["outcome"] == "results_found"
    assert termination_id in {r["authority_document_id"] for r in body_b["results"]}

    # Valid natural-justice context with show-cause notice.
    r_b2 = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={
            "query": (
                "An employee was terminated without receiving a show-cause notice or an "
                "opportunity to defend himself. The employee wants to challenge the "
                "termination on the grounds of violation of principles of natural justice."
            ),
            "mode": "contextual",
            "language": "en",
        },
    )
    assert r_b2.status_code == 200
    assert r_b2.json()["outcome"] == "results_found"
    assert termination_id in {r["authority_document_id"] for r in r_b2.json()["results"]}

    # Scenario C: Meaningless / placeholder inputs.
    for meaningless in (
        "This case is about nothing",
        "nothing",
        "test",
        "asdf",
        "abc 123",
        "lorem ipsum",
    ):
        resp = client.post(
            "/api/authorities/search",
            headers=auth_headers(token),
            json={"query": meaningless, "mode": "contextual", "language": "en"},
        )
        assert resp.status_code == 200, meaningless
        b = resp.json()
        assert b["outcome"] == "query_invalid", (meaningless, b)
        assert b["results"] == []
        assert "meaningful legal context" in (b["coverage_notice"] or "").casefold()

    # Scenario D: Clearly non-legal everyday statements.
    for non_legal in (
        "The weather is pleasant today and the sky is blue",
        "I like eating pizza with extra cheese on weekends",
    ):
        resp = client.post(
            "/api/authorities/search",
            headers=auth_headers(token),
            json={"query": non_legal, "mode": "contextual", "language": "en"},
        )
        assert resp.status_code == 200
        b = resp.json()
        assert b["outcome"] == "query_invalid", (non_legal, b)
        assert b["results"] == []
        assert "relevant legal issue" in (b["coverage_notice"] or "").casefold()

    # Scenarios E & F: Overly generic or incomplete transaction statements without a dispute.
    for incomplete in (
        "A person did something wrong",
        "A mobile phone was purchased",
        "I bought a new mobile phone from an online shopping website",
        "A person purchased a car",
    ):
        resp = client.post(
            "/api/authorities/search",
            headers=auth_headers(token),
            json={"query": incomplete, "mode": "contextual", "language": "en"},
        )
        assert resp.status_code == 200
        b = resp.json()
        assert b["outcome"] == "query_invalid", (incomplete, b)
        assert b["results"] == []
        assert "too brief or generic" in (b["coverage_notice"] or "").casefold()

    # Scenario G (invalid context + act_section): Act/Section filter must not rescue invalid input.
    r_g1 = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={
            "query": "A person purchased a car",
            "mode": "contextual",
            "act_section": "Section 138 NI Act",
            "language": "en",
        },
    )
    assert r_g1.status_code == 200
    assert r_g1.json()["outcome"] == "query_invalid"
    assert r_g1.json()["results"] == []

    # Scenario G (valid context + mismatched act_section): 0-contextual-overlap NI Act doc rejected.
    r_g2 = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={
            "query": (
                "My employer terminated my employment without giving me prior notice "
                "or an opportunity to explain my side."
            ),
            "mode": "contextual",
            "act_section": "Section 138 NI Act",
            "language": "en",
        },
    )
    assert r_g2.status_code == 200
    g2_ids = {r["authority_document_id"] for r in r_g2.json()["results"]}
    assert ni_only_id not in g2_ids

    # Scenario H: Empty / whitespace context rejected cleanly.
    for blank in ("", "    "):
        r_h = client.post(
            "/api/authorities/search",
            headers=auth_headers(token),
            json={"query": blank, "mode": "contextual", "language": "en"},
        )
        assert r_h.status_code == 200
        b_h = r_h.json()
        assert b_h["outcome"] == "query_invalid"
        assert b_h["results"] == []
        assert b_h["coverage_notice"] == (
            "Context is required. Please enter a description of the legal issue."
        )


def test_bug05_same_language_weak_vector_rejected_while_cross_lingual_survives() -> None:
    english_cand = RetrievalCandidate(
        attachment_id="en-1",
        attachment_name="Unrelated Land Case",
        content="Agricultural land acquisition compensation award under Land Acquisition Act.",
        vector_similarity=0.50,
    )
    hindi_cand = RetrievalCandidate(
        attachment_id="hi-1",
        attachment_name="चेक अनादरण निर्णय",
        content="चेक अनादरण और धारा १३८ के अंतर्गत जमानत आवेदन।",
        vector_similarity=0.52,
    )
    ranked = rank_candidates(
        query="cheque bounce bail",
        candidates=[english_cand, hindi_cand],
        limit=5,
    )
    ids = [r.attachment_id for r in ranked]
    assert "hi-1" in ids
    assert "en-1" not in ids
    hi_hit = next(r for r in ranked if r.attachment_id == "hi-1")
    assert hi_hit.cross_lingual_vector_hit is True


# ---------------------------------------------------------------------------
# BUG-06: Citation Mode Parsing, Normalization & Indexed Lookup
# ---------------------------------------------------------------------------


def test_bug06_citation_mode_normalizes_formats_queries_graph_and_validates_errors(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    kesavananda_id = _seed_doc(
        title="Kesavananda Bharati v. State of Kerala",
        court_name="Supreme Court of India",
        decision_date=date(1973, 4, 24),
        case_reference="Writ Petition (Civil) 135 of 1970",
        neutral_citation=None,
        summary="Basic structure doctrine of the Constitution of India.",
    )
    citing_id = _seed_doc(
        title="Minerva Mills Ltd. v. Union of India",
        court_name="Supreme Court of India",
        decision_date=date(1980, 7, 31),
        case_reference="AIR 1980 SC 1789",
        summary="Follows Kesavananda Bharati (1973) 4 SCC 225 and AIR 1973 SC 1461.",
    )
    insc_id = _seed_doc(
        title="State of Uttar Pradesh v. Example Respondent",
        court_name="Supreme Court of India",
        decision_date=date(2024, 2, 15),
        neutral_citation="2024 INSC 123",
        case_reference="2024 SCC OnLine SC 456",
        summary="Supreme Court neutral citation judgment.",
    )
    scr_id = _seed_doc(
        title="Maneka Gandhi v. Union of India",
        court_name="Supreme Court of India",
        decision_date=date(1978, 1, 25),
        case_reference="AIR 1978 SC 597; [1978] 2 SCR 621",
        summary="Personal liberty under Article 21 and natural justice.",
    )

    # Link parallel reporter citations in authority_citations graph to Kesavananda Bharati.
    with get_session_factory()() as session:
        session.add_all([
            AuthorityCitation(
                source_authority_document_id=citing_id,
                cited_authority_document_id=kesavananda_id,
                citation_text="AIR 1973 SC 1461",
                normalized_reference="air_sc:1973:1461",
            ),
            AuthorityCitation(
                source_authority_document_id=citing_id,
                cited_authority_document_id=kesavananda_id,
                citation_text="(1973) 4 SCC 225",
                normalized_reference="scc:1973:4:225",
            ),
        ])
        session.commit()

    # Exact & formatting-variant citation queries hit Kesavananda via citation graph.
    for variant in (
        "AIR 1973 SC 1461",
        "A.I.R. 1973 S.C. 1461",
        "1973 AIR SC 1461",
        "(1973) 4 SCC 225",
        "1973 (4) SCC 225",
        "1973 4 SCC 225",
    ):
        resp = client.post(
            "/api/authorities/search",
            headers=auth_headers(token),
            json={"query": variant, "mode": "exact_citation", "language": "en"},
        )
        assert resp.status_code == 200, variant
        body = resp.json()
        assert body["outcome"] == "results_found", (variant, body)
        assert kesavananda_id in {r["authority_document_id"] for r in body["results"]}, variant

    # INSC, SCC OnLine, and SCR formats resolve accurately.
    for q, expected_id in (
        ("2024 INSC 123", insc_id),
        ("2024 SCC OnLine SC 456", insc_id),
        ("[1978] 2 SCR 621", scr_id),
        ("AIR 1978 SC 597", scr_id),
    ):
        resp = client.post(
            "/api/authorities/search",
            headers=auth_headers(token),
            json={"query": q, "mode": "exact_citation", "language": "en"},
        )
        assert resp.status_code == 200
        assert expected_id in {r["authority_document_id"] for r in resp.json()["results"]}, q

    # Partial numeric prefix collision MUST NOT match (page 22 != page 225).
    r_partial = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={"query": "(1973) 4 SCC 22", "mode": "exact_citation", "language": "en"},
    )
    assert r_partial.status_code == 200
    assert r_partial.json()["outcome"] == "no_matching_documents"
    assert r_partial.json()["results"] == []
    assert (
        r_partial.json()["coverage_notice"]
        == "No matching citation found in the indexed corpus."
    )

    # Malformed / non-citation inputs return query_invalid with format guidance.
    for invalid_cit in ("", "!!!", "not a citation", "2024 hello 123", "AIR SC"):
        r_inv = client.post(
            "/api/authorities/search",
            headers=auth_headers(token),
            json={"query": invalid_cit, "mode": "exact_citation", "language": "en"},
        )
        assert r_inv.status_code == 200, invalid_cit
        b_inv = r_inv.json()
        assert b_inv["outcome"] == "query_invalid", (invalid_cit, b_inv)
        assert b_inv["results"] == []


# ---------------------------------------------------------------------------
# BUG-07: Party Mode Precision, Word Boundaries & Citation-Title Guard
# ---------------------------------------------------------------------------


def test_bug07_party_mode_word_boundaries_boilerplate_stripping_and_caption_guard(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    bachan_id = _seed_doc(
        title="Bachan Singh v. State of Punjab",
        parties=["Bachan Singh", "State of Punjab"],
        decision_date=date(1980, 5, 9),
        summary="Rarest of rare doctrine for death penalty.",
    )
    gurbachan_id = _seed_doc(
        title="Gurbachan Singh Sachdeva v. Gurbachan Singh Puri",
        parties=["Gurbachan Singh Sachdeva", "Gurbachan Singh Puri"],
        decision_date=date(2015, 7, 12),
        summary="Property dispute between Gurbachan Singh Sachdeva and respondent.",
    )
    in_person_id = _seed_doc(
        title="Ramesh Kumar (Petitioner in person) v. Rajesh Verma (Respondent No.2 in person)",
        parties=["Ramesh Kumar (petitioner in person)", "Respondent No.2 in person"],
        decision_date=date(2022, 4, 10),
        summary="Petitioners in person appeared before the High Court.",
    )
    vishaka_id = _seed_doc(
        title="Vishaka and Others v. State of Rajasthan",
        parties=["Vishaka and Others", "State of Rajasthan"],
        decision_date=date(1997, 8, 13),
        summary="Guidelines against sexual harassment at workplace.",
    )
    body_citing_vishaka_id = _seed_doc(
        title="Anil Kumar v. Union of India",
        parties=["Anil Kumar", "Union of India"],
        decision_date=date(2021, 6, 1),
        summary="Following Vishaka v. State of Rajasthan, workplace inquiry guidelines apply.",
    )
    mistitled_indra_id = _seed_doc(
        title="Indra Sawhney and Ors. v. Union of India and Ors. (1992] Supp. 3 SCC",
        parties=["State of Rajasthan", "Anand Prakash Solanki"],
        decision_date=date(2003, 8, 12),
        summary=(
            "State of Rajasthan v. Anand Prakash Solanki — Consumer Forum transfer "
            "power referring to Indra Sawhney."
        ),
    )

    # "Person" must NOT match "petitioner in person" / "Respondent No.2 in person".
    r_person = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={"query": "Person", "mode": "party", "language": "en"},
    )
    assert r_person.status_code == 200
    assert r_person.json()["results"] == []
    assert r_person.json()["outcome"] == "no_matching_documents"
    assert in_person_id not in {r["authority_document_id"] for r in r_person.json()["results"]}

    # "Bachan Singh" matches Bachan Singh and strictly excludes Gurbachan Singh!
    r_bachan = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={"query": "Bachan Singh", "mode": "party", "language": "en"},
    )
    assert r_bachan.status_code == 200
    bachan_ids = {r["authority_document_id"] for r in r_bachan.json()["results"]}
    assert bachan_id in bachan_ids
    assert gurbachan_id not in bachan_ids

    # "Vishaka" matches Vishaka v. State of Rajasthan and excludes body-only citations.
    r_vishaka = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={"query": "Vishaka", "mode": "party", "language": "en"},
    )
    assert r_vishaka.status_code == 200
    vishaka_ids = {r["authority_document_id"] for r in r_vishaka.json()["results"]}
    assert vishaka_id in vishaka_ids
    assert body_citing_vishaka_id not in vishaka_ids

    # "Indra Sawhney" must NOT match State of Rajasthan v. Anand Prakash Solanki.
    r_indra = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={"query": "Indra Sawhney", "mode": "party", "language": "en"},
    )
    assert r_indra.status_code == 200
    indra_ids = {r["authority_document_id"] for r in r_indra.json()["results"]}
    assert mistitled_indra_id not in indra_ids

    # Negative queries absent from corpus return no_matching_documents.
    for absent in ("Olga Tellis", "Bachan Singh XYZ987"):
        r_abs = client.post(
            "/api/authorities/search",
            headers=auth_headers(token),
            json={"query": absent, "mode": "party", "language": "en"},
        )
        assert r_abs.status_code == 200
        assert r_abs.json()["results"] == []
        assert r_abs.json()["outcome"] == "no_matching_documents"

    # Future ingests reject precedent citation-sentence lines as document titles.
    derived = _derive_title(
        Path("fallback.pdf"),
        "Indra Sawhney and Ors. v. Union of India and Ors. (1992] Supp. 3 SCC\n"
        "State of Rajasthan v. Anand Prakash Solanki\n"
        "Judgment text discussing consumer forum jurisdiction.",
    )
    assert "Indra Sawhney" not in derived
    assert "Anand Prakash Solanki" in derived


# ---------------------------------------------------------------------------
# BUG-08: Court Mode & Global Judgment Display-Title Hygiene
# ---------------------------------------------------------------------------


def test_bug08_broken_titles_recovered_in_search_and_viewer_and_flagged_by_reextract(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    clean_madras_id = _seed_doc(
        title="R. Sundaram v. State of Tamil Nadu",
        court_name="Madras High Court",
        forum_level=MatterForumLevel.HIGH_COURT.value,
        decision_date=date(2020, 3, 12),
        case_reference="W.P. No. 4120 of 2020",
        summary="Madras High Court writ judgment on service benefits.",
    )
    dated_broken_id = _seed_doc(
        title="DATED : 28.04.2016",
        court_name="Madras High Court",
        forum_level=MatterForumLevel.HIGH_COURT.value,
        decision_date=date(2016, 4, 28),
        case_reference="C.M.A. No. 1024 of 2016",
        summary=(
            "DATED : 28.04.2016 The Managing Director, Tamil Nadu State Transport "
            "Corporation Ltd. v. R. Koonthai and Others, C.M.A. No. 1024 of 2016. "
            "Motor accident compensation appeal before Madras High Court."
        ),
    )
    url_broken_id = _seed_doc(
        title="https://hcservices.ecourts.gov.in/hcservices/",
        court_name="Madras High Court",
        forum_level=MatterForumLevel.HIGH_COURT.value,
        decision_date=date(2019, 8, 9),
        case_reference="C.M.A. No. 2310 of 2018",
        summary=(
            "https://hcservices.ecourts.gov.in/hcservices/ "
            "Murugan and Manikandan v. P. Sivakumar and The Oriental Insurance Co. Ltd."
        ),
    )
    fallback_only_id = _seed_doc(
        title="https://hcservices.ecourts.gov.in/hcservices/cases/display_pdf.php",
        court_name="Madras High Court",
        forum_level=MatterForumLevel.HIGH_COURT.value,
        decision_date=date(2021, 1, 15),
        case_reference="W.P. No. 9012 of 2020",
        summary="Order directing disposal of representation within eight weeks.",
    )

    resp = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={"query": "Madras High Court", "mode": "court", "language": "en", "limit": 10},
    )
    assert resp.status_code == 200, resp.text
    results = resp.json()["results"]
    by_id = {r["authority_document_id"]: r for r in results}
    assert {clean_madras_id, dated_broken_id, url_broken_id, fallback_only_id} <= set(by_id)

    # Cleanly titled judgment ranks ahead of broken-titled orders in Court mode.
    ids = [r["authority_document_id"] for r in results]
    assert ids.index(clean_madras_id) < ids.index(dated_broken_id)
    assert ids.index(clean_madras_id) < ids.index(url_broken_id)

    # Recovered display titles replace DATED: and raw URLs cleanly.
    assert by_id[dated_broken_id]["title"] == (
        "The Managing Director, Tamil Nadu State Transport Corporation Ltd. "
        "v. R. Koonthai and Others"
    )
    assert by_id[url_broken_id]["title"] == (
        "Murugan and Manikandan v. P. Sivakumar and The Oriental Insurance Co. Ltd."
    )
    assert "http" not in by_id[fallback_only_id]["title"].casefold()
    assert "W.P. No. 9012 of 2020" in by_id[fallback_only_id]["title"]
    assert "Madras High Court" in by_id[fallback_only_id]["title"]

    # Judgment viewer ALSO shows the recovered display title.
    v_url = client.get(
        f"/api/authorities/documents/{url_broken_id}",
        headers=auth_headers(token),
    )
    assert v_url.status_code == 200
    assert v_url.json()["title"] == (
        "Murugan and Manikandan v. P. Sivakumar and The Oriental Insurance Co. Ltd."
    )

    # corpus_title_reextract flags URL, DATED:, and citation-sentence titles as broken.
    assert _reextract_title_check("https://hcservices.ecourts.gov.in/hcservices/")[0] is False
    assert _reextract_title_check("DATED : 28.04.2016")[0] is False
    assert (
        _reextract_title_check(
            "Indra Sawhney and Ors. v. Union of India and Ors. (1992] Supp. 3 SCC"
        )[0]
        is False
    )

    # Direct helper check for metadata fallback when parties and opening text have no caption.
    class _StubDoc:
        title = "BENCH AT AURANGABAD"
        parties_json = None
        summary = "Short adjournment order."
        court_name = "Bombay High Court"
        decision_date = date(2023, 2, 10)
        case_reference = "WP 512/2023"
        case_number = None
        neutral_citation = None
        document_type = "order"

    resolved, was_broken = resolve_display_title(_StubDoc())
    assert was_broken is True
    assert resolved == "WP 512/2023 — Bombay High Court"

    _StubDoc.case_reference = "WP 512"
    resolved_with_year, was_broken_2 = resolve_display_title(_StubDoc())
    assert was_broken_2 is True
    assert resolved_with_year == "WP 512 — Bombay High Court (2023)"


# ---------------------------------------------------------------------------
# BUG-09: Act / Section Mode Parsing, Aliases, Statute References & Snippets
# ---------------------------------------------------------------------------


def test_bug09_statute_resolver_parses_full_names_abbreviations_and_both_orders() -> None:
    assert parse_section_string("Indian Penal Code Section 302") == ("ipc-1860", "Section 302")
    assert parse_section_string("Section 302 IPC") == ("ipc-1860", "Section 302")
    assert parse_section_string("Constitution of India Article 21") == (
        "constitution-india",
        "Article 21",
    )
    assert parse_section_string("Hindu Marriage Act Section 13") == (
        "hindu-marriage-1955",
        "Section 13",
    )
    assert parse_section_string("Section 138 Negotiable Instruments Act, 1881") == (
        "ni-act-1881",
        "Section 138",
    )

    p_act_only = parse_act_section_query("Negotiable Instruments Act, 1881")
    assert p_act_only.statute_id == "ni-act-1881"
    assert p_act_only.provision_number is None
    assert "NI Act" in p_act_only.act_aliases

    p_sec_only = parse_act_section_query("Section 138")
    assert p_sec_only.statute_id is None
    assert p_sec_only.provision_number == "138"
    assert p_sec_only.canonical_provision == "Section 138"


def test_bug09_act_section_search_resolves_aliases_fks_boundaries_and_snippet_alignment(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])

    ipc_doc_id = _seed_doc(
        title="Virsa Singh v. State of Punjab",
        court_name="Supreme Court of India",
        decision_date=date(1958, 3, 11),
        sections_cited=["Section 302 IPC"],
        summary="Murder conviction under Section 302 IPC and Section 300 clause thirdly.",
        chunks=[
            "Opening procedural recitals of the criminal appeal.",
            (
                "The appellant was convicted under Section 302 IPC for murder "
                "with intent to cause injury."
            ),
        ],
    )
    art21_doc_id = _seed_doc(
        title="K.S. Puttaswamy v. Union of India",
        court_name="Supreme Court of India",
        decision_date=date(2017, 8, 24),
        sections_cited=["Article 21"],
        summary="Right to privacy is an intrinsic part of Article 21.",
        chunks=[
            "Article 21 protects life and personal liberty including informational privacy.",
        ],
    )
    hma_doc_id = _seed_doc(
        title="Naveen Kohli v. Neelu Kohli",
        court_name="Supreme Court of India",
        decision_date=date(2006, 3, 21),
        sections_cited=["Section 13 HMA"],
        summary="Divorce on the ground of mental cruelty under Section 13 HMA.",
        chunks=[
            (
                "The petition sought dissolution of marriage under Section 13 "
                "of the Hindu Marriage Act."
            ),
        ],
    )
    # Two cross-UUID duplicates of Jalveen Rosha where chunk 0 is header and chunk 1 cites S.138.
    jalveen_chunks = [
        "IN THE HIGH COURT OF PUNJAB AND HARYANA — opening appearance sheet without statute text.",
        (
            "The complaint under Section 138 of the Negotiable Instruments Act, 1881 "
            "was filed after cheque dishonour and statutory demand notice."
        ),
    ]
    jalveen_1 = _seed_doc(
        title="Jalveen Rosha v. State of Punjab",
        court_name="Punjab and Haryana High Court",
        forum_level=MatterForumLevel.HIGH_COURT.value,
        decision_date=date(2018, 11, 2),
        case_reference="CRM-M-12345-2018",
        sections_cited=["Section 138 Negotiable Instruments Act, 1881"],
        summary="Opening appearance sheet without section text.",
        chunks=jalveen_chunks,
    )
    jalveen_2 = _seed_doc(
        title="Jalveen Rosha v. State of Punjab",
        court_name="Punjab and Haryana High Court",
        forum_level=MatterForumLevel.HIGH_COURT.value,
        decision_date=date(2018, 11, 2),
        case_reference="CRM-M-12345-2018",
        neutral_citation="2018:PHHC:091234",
        sections_cited=["Section 138 Negotiable Instruments Act, 1881"],
        summary="Opening appearance sheet without section text.",
        chunks=jalveen_chunks,
    )
    # Negative controls: Section 138A (must NOT match Section 138) & Water Act (must NOT match NI).
    sec138a_doc_id = _seed_doc(
        title="Tax Assessee v. Commissioner of Income Tax",
        court_name="Bombay High Court",
        forum_level=MatterForumLevel.HIGH_COURT.value,
        sections_cited=["Section 138A Income Tax Act"],
        summary="Assessment appeal concerning Section 138A and Section 1380 procedural rules.",
        chunks=["Discussion limited strictly to Section 138A and Section 1380."],
    )
    water_act_doc_id = _seed_doc(
        title="State Pollution Control Board v. Factory Owner",
        court_name="Supreme Court of India",
        sections_cited=["Section 25 Water (Prevention and Control of Pollution) Act, 1974"],
        summary="Effluent discharge compliance under the Water Act, 1974.",
        chunks=["Environmental compliance order under Section 25 of the Water Act, 1974."],
    )
    # FK-only document (no Act text in sections_cited_json, linked via AuthorityStatuteReference).
    fk_only_doc_id = _seed_doc(
        title="Rameshwar v. State of Rajasthan",
        court_name="Supreme Court of India",
        sections_cited=[],
        summary="Criminal conviction examined on appeal.",
        chunks=["Trial court judgment examining culpability in detail."],
    )
    with get_session_factory()() as session:
        statute = Statute(
            id="ipc-1860",
            short_name="IPC",
            long_name="Indian Penal Code, 1860",
            enacted_year=1860,
        )
        session.merge(statute)
        session.flush()
        sec = StatuteSection(
            statute_id="ipc-1860",
            section_number="Section 302",
            section_label="Punishment for murder",
        )
        session.add(sec)
        session.flush()
        session.add(
            AuthorityStatuteReference(
                authority_id=fk_only_doc_id,
                section_id=sec.id,
                occurrence_count=2,
            )
        )
        session.commit()

    # 1. Both Act-first and Section-first IPC 302 queries hit IPC doc AND FK-linked doc.
    for q in ("Indian Penal Code Section 302", "Section 302 IPC"):
        resp = client.post(
            "/api/authorities/search",
            headers=auth_headers(token),
            json={"query": q, "mode": "act_section", "language": "en"},
        )
        assert resp.status_code == 200, q
        ids = {r["authority_document_id"] for r in resp.json()["results"]}
        assert ipc_doc_id in ids, q
        assert fk_only_doc_id in ids, q
        assert water_act_doc_id not in ids

    # 2. Constitution of India Article 21 matches doc storing only ["Article 21"].
    r_art21 = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={"query": "Constitution of India Article 21", "mode": "act_section", "language": "en"},
    )
    assert r_art21.status_code == 200
    assert art21_doc_id in {r["authority_document_id"] for r in r_art21.json()["results"]}

    # 3. Hindu Marriage Act Section 13 matches doc storing ["Section 13 HMA"].
    r_hma = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={"query": "Hindu Marriage Act Section 13", "mode": "act_section", "language": "en"},
    )
    assert r_hma.status_code == 200
    assert hma_doc_id in {r["authority_document_id"] for r in r_hma.json()["results"]}

    # 4. Negotiable Instruments Act, 1881 matches Jalveen Rosha (deduped!) and rejects Water Act.
    r_ni = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={"query": "Negotiable Instruments Act, 1881", "mode": "act_section", "language": "en"},
    )
    assert r_ni.status_code == 200
    ni_results = r_ni.json()["results"]
    ni_ids = [r["authority_document_id"] for r in ni_results]
    assert water_act_doc_id not in ni_ids
    assert jalveen_2 in ni_ids
    assert jalveen_1 not in ni_ids  # deduped cross-UUID copy

    # 5. "Section 138" aligns snippet to the chunk mentioning Section 138 & rejects Section 138A.
    r_138 = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={"query": "Section 138", "mode": "act_section", "language": "en"},
    )
    assert r_138.status_code == 200
    s138_results = r_138.json()["results"]
    s138_ids = [r["authority_document_id"] for r in s138_results]
    assert jalveen_2 in s138_ids
    assert jalveen_1 not in s138_ids
    assert sec138a_doc_id not in s138_ids
    jalveen_card = next(r for r in s138_results if r["authority_document_id"] == jalveen_2)
    assert "section 138" in jalveen_card["snippet"].casefold()
