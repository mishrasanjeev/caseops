"""Regression suite for Aishwarya 17 Dec 2026 bugs and enhancements (BUG-01..BUG-08).

Covers:
- BUG-01: Marathi and Hindi SUVAS/Tesseract OCR artifact detection (Vedic tone marks
  U+0951/U+0952, SUVAS word corruptions, isolated ASCII English OCR bleed inside
  predominantly Devanagari prose), clean Devanagari & bilingual negative controls,
  search + viewer detection parity, word-preserving layout cleanup, and Marathi/Hindi
  translation-banner display-title recovery.
- BUG-02: Number-only case number search classification (`1272/2017`, `393/2014`) as
  `partial_case_number_year` ("partial case-number and year match") instead of
  `exact_case_number`, while preserving `exact_case_number` for full docket-typed
  queries (`CRL.M.C. 1272/2017`) across both own-metadata and citation-graph paths.
- BUG-03: Actual judgment case-name extraction across Madras HC (squashed headers,
  bail-slip preambles, glued CamelCase `S/o`, numbered multi-party, no-space `vsState`),
  Calcutta HC (`-Versus-` / `-Vs-`), Allahabad HC (`Petitioner :- ... Respondent :- ...`),
  Bombay HC (multi-line address/city/prison skips), Karnataka HC (`BETWEEN: ... AND`),
  Marathi (`विरुध्द`/`विरुद्ध`) and Hindi (`बनाम`/`विरुद्ध`), synthetic chunk-0
  non-shadowing, bare docket-placeholder upgrade, and `corpus_ingest._derive_title`.
- BUG-04: Employee Add and Edit strict field-wise validation (rejecting `%$%$%$%^%`,
  `&^^%^^`, `&^&&&`, `^%^%%^56`, invalid employee codes, and blank edited names;
  accepting valid Indian names, departments, designations, mobiles, and employee codes)
  plus sibling Custom Role name/description validation.
- BUG-05: Employee Bulk Upload validation parity across both CSV and XLSX files
  (field-wise row-numbered errors for invalid Name/Department/Designation/Mobile/
  EmployeeCode, numeric Excel phone normalization, mixed valid+invalid file blocking
  commit, valid CSV & XLSX clean commits, and formula-injection defense retained).
"""

from __future__ import annotations

import io
import zipfile
from datetime import date
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import openpyxl
import pytest
from fastapi.testclient import TestClient

from caseops_api.db.models import (
    AuthorityCitation,
    AuthorityDocument,
    AuthorityDocumentChunk,
    AuthorityDocumentType,
    MatterForumLevel,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.authorities import (
    _extract_case_caption_from_text,
    clear_authority_search_cache,
    is_broken_or_nondescriptive_title,
    resolve_display_title,
)
from caseops_api.services.corpus_ingest import _derive_title
from caseops_api.services.retrieval import (
    clean_judgment_display_text,
    has_devanagari_english_ocr_bleed,
    has_indic_ocr_encoding_artifacts,
)
from tests.authority_fixtures import as_ordinary_judgment_text
from tests.test_auth_company import auth_headers, bootstrap_company


def _seed_authority(
    *,
    title: str,
    court_name: str = "Supreme Court of India",
    forum_level: str = MatterForumLevel.SUPREME_COURT.value,
    decision_date: date | None = date(2024, 3, 18),
    case_reference: str | None = None,
    case_number: str | None = None,
    neutral_citation: str | None = None,
    parties: list[str] | None = None,
    summary: str = "",
    chunks: list[str] | None = None,
    language: str = "en",
    source: str = "ecourts-sc",
    source_reference: str | None = None,
) -> str:
    import json

    doc_id = str(uuid4())
    chunk_texts = list(chunks or [f"{title}. Legal reasoning and final holding."])
    if language == "en":
        if len(chunk_texts[-1]) < 3200:
            chunk_texts[-1] = as_ordinary_judgment_text(chunk_texts[-1])
    body = "\n\n".join(chunk_texts)
    with get_session_factory()() as session:
        doc = AuthorityDocument(
            id=doc_id,
            adapter_name="test-corpus",
            title=title,
            court_name=court_name,
            forum_level=forum_level,
            document_type=AuthorityDocumentType.JUDGMENT.value,
            decision_date=decision_date,
            case_reference=case_reference,
            case_number=case_number,
            neutral_citation=neutral_citation,
            parties_json=json.dumps(parties) if parties is not None else None,
            summary=summary,
            document_text=body,
            extracted_char_count=len(body),
            language=language,
            source=source,
            source_reference=source_reference or f"test-17dec/{doc_id}.pdf",
            source_access_state="available",
            legal_review_status="approved",
            canonical_key=f"aishwarya-17dec-{doc_id}",
        )
        session.add(doc)
        session.flush()
        for idx, text in enumerate(chunk_texts):
            session.add(
                AuthorityDocumentChunk(
                    authority_document_id=doc_id,
                    chunk_index=idx,
                    content=text,
                )
            )
        session.commit()
    return doc_id


def _build_xlsx_bytes(headers: list[str], rows: list[list[object]]) -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    assert ws is not None
    ws.append(headers)
    for row in rows:
        ws.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


# ---------------------------------------------------------------------------
# BUG-01 — Marathi & Hindi OCR/Unicode detection, title recovery, layout cleanup
# ---------------------------------------------------------------------------


def test_bug01_detects_verbatim_prod_marathi_and_hindi_ocr_artifacts() -> None:
    """Verbatim Marathi & Hindi SUVAS/Tesseract prod samples must trigger OCR flags."""
    marathi_shoma = (
        "(इंग्रजीमध्ये टंकलिखित केलेल्या न्यायनिर्णयाचा मराठी अनुवाद)\n"
        "शोमा कांती सेन विरुध्द महाराष्ट्र राज्य आणि इतर\n"
        "अपीलकर्ता आशक्षेप घेतो की फेटाछ\u0952ला आणि बेकादेशीर आदेश नह्हते.\n"
        "Wl HM van आणि HSC MUR तसेच cat पी. आय. Aaa व SR या नोंदी आहेत."
    )
    marathi_somnath = (
        "सोमनाथ विरुद्ध महाराष्ट्र राज्य व इतर\n"
        "निर्णय दिनांक १९८ मार्च २०२४ रोजी अधिकाय्यावर व अधिकाय्यांच्या कृतीबाबत\n"
        "फौजदारी गुन्हा आणि शिक्षा या प्रकरणात आढकले."
    )
    hindi_acit = (
        "सहायक आयकर आयुक्त (छूट) बनाम अहमदाबाद शहरी विकास प्राधिकरण\n"
        "यह क्षेत्रीय थाषा में अचुवादित निर्णय है जिसमें निर्बिधत तथा अग्रेजी पाठ है.\n"
        "Ura तथा UR और We एवं Ao तथा QV व Baa इस पाठ में मिले हैं."
    )
    hindi_bleed = (
        "उच्चतम न्यायालय का अंतिम निर्णय fest तथा quis और Re तथा Va एवं feet\n"
        "और weer तथा ees a के साथ संविधान के अनुच्छेद 21 पर विचार करता है।"
    )

    for label, sample in (
        ("marathi_shoma", marathi_shoma),
        ("marathi_somnath", marathi_somnath),
        ("hindi_acit", hindi_acit),
        ("hindi_bleed", hindi_bleed),
    ):
        assert has_indic_ocr_encoding_artifacts(sample), f"Expected OCR flag for {label}"

    # Verify the English-bleed helper triggers specifically on ASCII OCR junk in Devanagari.
    assert has_devanagari_english_ocr_bleed(hindi_bleed) is True
    assert has_devanagari_english_ocr_bleed(marathi_shoma) is True


def test_bug01_clean_marathi_hindi_and_bilingual_legal_text_never_false_positives() -> None:
    """Clean Marathi, Hindi, and bilingual Devanagari + English legal prose must pass."""
    clean_samples = [
        (
            "माननीय सर्वोच्च न्यायालयाने फौजदारी अपील क्रमांक २५९५/२०२३ मध्ये "
            "महाराष्ट्र राज्य विरुद्ध सोमनाथ या प्रकरणावर अंतिम निर्णय दिला आहे."
        ),
        (
            "भारतीय दंड संहिता की धारा 302 एवं दंड प्रक्रिया संहिता (CrPC) की धारा 439 के अंतर्गत "
            "जमानत याचिका पर माननीय उच्च न्यायालय ने सुनवाई की और FIR क्रमांक 145/2024 पर आदेश पारित किया।"
        ),
        (
            "संविधान के अनुच्छेद 21 के तहत Personal Liberty के अधिकार पर "
            "Supreme Court (2024) 3 SCC 1014 एवं IPC धारा 120B तथा UAPA का संदर्भ दिया गया।"
        ),
        (
            "Negotiable Instruments Act, 1881 की धारा 138 के अंतर्गत चेक अनादरण के मामले में "
            "अपीलार्थी द्वारा प्रस्तुत पुनरीक्षण याचिका निरस्त की गई।"
        ),
    ]
    for sample in clean_samples:
        assert has_indic_ocr_encoding_artifacts(sample) is False, sample
        assert has_devanagari_english_ocr_bleed(sample) is False, sample


def test_bug01_layout_cleanup_preserves_legal_text_and_strips_repeated_headers() -> None:
    """clean_judgment_display_text strips URLs/page banners without rewriting legal words."""
    raw = (
        "https://judgments.ecourts.gov.in/pdfsearch/sample.pdf\n"
        "Page 1 of 4\n"
        "IN THE SUPREME COURT OF INDIA\n"
        "फौजदारी अपील क्रमांक 2595/2023\n"
        "1. माननीय न्यायालयाने आरोपीला दोषी ठरवले.\n"
        "Page 2 of 4\n"
        "https://judgments.ecourts.gov.in/pdfsearch/sample.pdf\n"
        "2. भारतीय दंड संहिता कलम 302 अन्वये शिक्षा कायम ठेवली."
    )
    cleaned = clean_judgment_display_text(raw)
    assert "judgments.ecourts.gov.in" not in cleaned
    assert "Page 2 of 4" not in cleaned
    assert "फौजदारी अपील क्रमांक 2595/2023" in cleaned
    assert "माननीय न्यायालयाने आरोपीला दोषी ठरवले." in cleaned
    assert "भारतीय दंड संहिता कलम 302 अन्वये शिक्षा कायम ठेवली." in cleaned


def test_bug01_search_and_viewer_flag_ocr_and_recover_marathi_title(
    client: TestClient,
) -> None:
    """Marathi search and viewer both flag OCR artifacts and recover real party title."""
    clear_authority_search_cache()
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))

    pad = " फौजदारी गुन्हा आणि शिक्षा या प्रकरणात माननीय न्यायालयाने साक्षीपुरावे तपासले." * 50
    doc_id = _seed_authority(
        title="(इंग्रजीत टं",
        court_name="Supreme Court of India",
        language="mar",
        summary="(इंग्रजीत टंकलिखित केलेल्या न्यायनिर्णयाचा मराठी अनुवाद)",
        chunks=[
            "(इंग्रजीत टंकलिखित केलेल्या न्यायनिर्णयाचा मराठी अनुवाद)",
            (
                "शोमा कांती सेन\nविरुध्द\nमहाराष्ट्र राज्य आणि इतर\n"
                "अपीलकर्ता आशक्षेप घेतो की फेटाछ\u0952ला आदेश बेकादेशीर होता. "
                "Wl HM van आणि HSC MUR नोंदी आढळल्या." + pad
            ),
        ],
    )

    search_resp = client.post(
        "/api/authorities/search",
        headers=headers,
        json={
            "query": "फौजदारी गुन्हा आणि शिक्षा",
            "mode": "contextual",
            "language": "mar",
            "limit": 10,
        },
    )
    assert search_resp.status_code == 200, search_resp.text
    rows = search_resp.json()["results"]
    hit = next((r for r in rows if r["authority_document_id"] == doc_id), None)
    assert hit is not None
    assert hit["has_ocr_encoding_artifacts"] is True
    assert hit["text_quality_warning"]
    assert "शोमा कांती सेन" in hit["title"]
    assert "महाराष्ट्र राज्य" in hit["title"]
    assert "(इंग्रजीत टं" not in hit["title"]

    view_resp = client.get(f"/api/authorities/documents/{doc_id}", headers=headers)
    assert view_resp.status_code == 200, view_resp.text
    view = view_resp.json()
    assert view["has_ocr_encoding_artifacts"] is True
    assert view["text_quality_warning"]
    assert "शोमा कांती सेन" in view["title"]


# ---------------------------------------------------------------------------
# BUG-02 — Number-only case number search classification
# ---------------------------------------------------------------------------


def test_bug02_number_only_case_search_classified_as_partial_not_exact(
    client: TestClient,
) -> None:
    """Number-only `1272/2017` returns partial match; typed `CRL.M.C. 1272/2017` returns exact."""
    clear_authority_search_cache()
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))

    crl_id = _seed_authority(
        title="Ramesh Sharma v. State of NCT of Delhi",
        court_name="Delhi High Court",
        forum_level=MatterForumLevel.HIGH_COURT.value,
        decision_date=date(2017, 11, 14),
        case_number="CRL.M.C. 1272/2017",
        case_reference="CRL.M.C. 1272/2017",
        chunks=[
            "IN THE HIGH COURT OF DELHI AT NEW DELHI\n"
            "CRL.M.C. 1272/2017\nRamesh Sharma v. State of NCT of Delhi\n"
            "Petition under Section 482 CrPC for quashing of FIR."
        ],
    )
    wp_id = _seed_authority(
        title="Suresh Kumar v. Union of India",
        court_name="Delhi High Court",
        forum_level=MatterForumLevel.HIGH_COURT.value,
        decision_date=date(2017, 9, 20),
        case_number="W.P.(C) 1272/2017",
        case_reference="W.P.(C) 1272/2017",
        chunks=[
            "IN THE HIGH COURT OF DELHI AT NEW DELHI\n"
            "W.P.(C) 1272/2017\nSuresh Kumar v. Union of India\n"
            "Writ petition challenging administrative order."
        ],
    )
    # Also seed a citation-graph edge for number-only docket lookup.
    citing_id = _seed_authority(
        title="Aarti Devi v. Municipal Corporation",
        court_name="Delhi High Court",
        forum_level=MatterForumLevel.HIGH_COURT.value,
        decision_date=date(2018, 4, 12),
        case_number="W.P.(C) 8881/2018",
        chunks=["Relies upon order in W.P.(C) 1272/2017."],
    )
    with get_session_factory()() as session:
        session.add(
            AuthorityCitation(
                id=str(uuid4()),
                source_authority_document_id=citing_id,
                cited_authority_document_id=wp_id,
                citation_text="1272/2017",
                normalized_reference="1272/2017",
                treatment="referred",
            )
        )
        session.commit()

    # 1. Number-only search (`1272/2017`) -> partial case-number and year match, NEVER exact.
    partial_resp = client.post(
        "/api/authorities/search",
        headers=headers,
        json={"query": "1272/2017", "mode": "exact_citation", "limit": 20},
    )
    assert partial_resp.status_code == 200, partial_resp.text
    partial_rows = partial_resp.json()["results"]
    partial_by_id = {r["authority_document_id"]: r for r in partial_rows}
    assert crl_id in partial_by_id
    assert wp_id in partial_by_id
    for doc_key in (crl_id, wp_id):
        row = partial_by_id[doc_key]
        reason = (row["relevance_reason"] or "").lower()
        assert "partial case-number and year match" in reason
        assert "exact case-number match" not in reason
    if citing_id in partial_by_id:
        assert "exact case-number match" not in (
            partial_by_id[citing_id]["relevance_reason"] or ""
        ).lower()

    # 2. Full typed case number (`CRL.M.C. 1272/2017`) -> exact case-number match only for CRL.M.C.
    exact_resp = client.post(
        "/api/authorities/search",
        headers=headers,
        json={"query": "CRL.M.C. 1272/2017", "mode": "exact_citation", "limit": 20},
    )
    assert exact_resp.status_code == 200, exact_resp.text
    exact_rows = exact_resp.json()["results"]
    exact_by_id = {r["authority_document_id"]: r for r in exact_rows}
    assert crl_id in exact_by_id
    assert "exact case-number match" in (exact_by_id[crl_id]["relevance_reason"] or "").lower()
    assert wp_id not in exact_by_id


# ---------------------------------------------------------------------------
# BUG-03 — Multi-High-Court actual judgment case-name extraction
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("label", "opening_text", "expected_left", "expected_right"),
    [
        (
            "madras_sathiyaveni",
            (
                "IN THE HIGH COURT OF JUDICATURE AT MADRAS\n"
                "DATED : 24.02.2017\nCORAM\nTHE HONOURABLE MR.JUSTICE V.BHARATHIDASAN\n"
                "Criminal Appeal No.393 of 2014\n"
                "B.Sathiyaveni .. Appellant\nVs.\n"
                "State rep. by Inspector of Police, Vigilance and Anti Corruption .. Respondent"
            ),
            "B. Sathiyaveni",
            "State",
        ),
        (
            "madras_bail_slip_glued_so",
            (
                "B A I L   S L I P\nThe appellant was released on bail.\n"
                "IN THE HIGH COURT OF JUDICATURE AT MADRAS\n"
                "Crl.A.No.115 of 2010\n"
                "State by Inspector of Police..AppellantVs."
                "Pudukottai Povanan @ R.PavananS/o Ramanathan..Respondent"
            ),
            "State",
            "Pudukottai Povanan @ R. Pavanan",
        ),
        (
            "madras_numbered_multiparty_nospace_vs",
            (
                "IN THE HIGH COURT OF JUDICATURE AT MADRAS\n"
                "Crl.A.No.88 of 2012"
                "1.Sivalingam2.Raji..Appellants vsState rep. by Inspector of Police..Respondent"
            ),
            "Sivalingam & Ors.",
            "State",
        ),
        (
            "calcutta_dashed_versus",
            (
                "IN THE HIGH COURT AT CALCUTTA\n"
                "Civil Appellate Jurisdiction\nF.M.A. 450 of 2009\n"
                "Smt. Mamata Das and Others\n-Versus-\nThe State of West Bengal and Others\n"
                "For the Appellants: Mr. A. Roy"
            ),
            "Smt. Mamata Das and Others",
            "The State of West Bengal and Others",
        ),
        (
            "allahabad_kv_header",
            (
                "Court No. - 45\n"
                "Case :- CRIMINAL MISC. BAIL APPLICATION No. - 12345 of 2021\n"
                "Applicant :- Naeem\n"
                "Opposite Party :- State of U.P.\n"
                "Counsel for Applicant :- Mohd. Tariq\n"
                "Hon'ble Justice X"
            ),
            "Naeem",
            "State of U.P.",
        ),
        (
            "bombay_multiline_prison_city",
            (
                "IN THE HIGH COURT OF JUDICATURE AT BOMBAY\n"
                "BENCH AT AURANGABAD\n"
                "CRIMINAL APPEAL NO. 612 OF 2016\n"
                "Balaji\nAge : 32 years, Occ : Labour\nCentral Prison,\nAurangabad\n"
                "Versus\n"
                "The State of Maharashtra\nThrough Police Station Officer"
            ),
            "Balaji",
            "The State of Maharashtra",
        ),
        (
            "karnataka_between_and",
            (
                "IN THE HIGH COURT OF KARNATAKA AT BENGALURU\n"
                "WRIT PETITION NO. 4412 OF 2020\n"
                "BETWEEN:\n"
                "1. Ramesh Gowda\n2. Suresh Gowda\n"
                "AND\n"
                "The State of Karnataka\nRepresented by Principal Secretary"
            ),
            "Ramesh Gowda & Ors.",
            "The State of Karnataka",
        ),
        (
            "marathi_viruddha_spelling",
            (
                "(इंग्रजीमध्ये टंकलिखित केलेल्या न्यायनिर्णयाचा मराठी अनुवाद)\n"
                "शोमा कांती सेन\nविरुध्द\nमहाराष्ट्र राज्य आणि इतर"
            ),
            "शोमा कांती सेन",
            "महाराष्ट्र राज्य आणि इतर",
        ),
        (
            "madras_madurai_bench_sole_accused_vs_state",
            (
                "1BEFORE THE MADURAI BENCH OF MADRAS HIGH COURT( Criminal Jurisdiction )"
                "Monday, the Twenty Fifth day of November Two Thousand Thirteen"
                "PRESENTThe Hon`ble Mr.Justice C.T.SELVAMCRL OP(MD) No.21020 of 2013"
                "PACKIYARAJ ... PETITIONER/SOLE ACCUSED VsTHE STATE REP.BY THE INSPECTOR OF POLICE "
                "ALL WOMEN POLICE STATION, KEERANUR ... RESPONDENT/COMPLAINANT"
            ),
            "PACKIYARAJ",
            "State",
        ),
        (
            "madras_madurai_bench_space_numbered_multiparty",
            (
                "BEFORE THE MADURAI BENCH OF MADRAS HIGH COURT( Criminal Jurisdiction )"
                "PRESENTThe Hon`ble Mr.Justice C.T.SELVAMCRL OP(MD) No.21085 of 2013"
                "1 MAYILAMMAL 2 SARASWATHI ... PETITIONERS/ACCUSED NOS.2 & 3 Vs"
                "THE STATE REP.BY THE SUB INSPECTOR OF POLICE ... RESPONDENT/ COMPLAINANT"
            ),
            "MAYILAMMAL & Ors.",
            "State",
        ),
        (
            "madras_unicode_ellipsis_and_tax_case",
            (
                "IN THE HIGH COURT OF JUDICATURE AT MADRASDATED: 07.11.2014CORAM"
                "THE HONOURABLE MR. JUSTICE C.T.SELVAMCrl.R.C.No.1095 of 2008"
                "1.Jothi2.Ammasi @ Karuppayee… Petitioners/Appellants/Accused.vs."
                "The State of Tamil Nadurepresented by The Inspector of Police… Respondent"
            ),
            "Jothi & Ors.",
            "The State of Tamil Nadu",
        ),
        (
            "madras_tax_case_appeal",
            (
                "IN THE HIGH COURT OF JUDICATURE AT MADRASDATED: 03.12.2014CORAM"
                "THE HONOURABLE MR.JUSTICE R.SUDHAKARANDTHE HONOURABLE MR.JUSTICE R.KARUPPIAH"
                "Tax Case (Appeal) No.968 of 2014Commissioner of Income Tax....AppellantVs."
                "M/s.Mark Hospitals (P) Ltd.,Chennai....Respondent"
            ),
            "Commissioner of Income Tax",
            "M/s. Mark Hospitals (P) Ltd.",
        ),
        (
            "bombay_aurangabad_age_address_block",
            (
                "Apeal286-05.odt\n\n"
                "IN THE HIGH COURT OF JUDICATURE AT BOMBAY\nBENCH AT AURANGABAD\n"
                "CRIMINAL APPEAL NO. 286 OF 2005\n... Appellant\n"
                "Nivrutti s/o Ganpati Sadekar\n"
                "Age 49 years, Occu:Service as\nJunior Assistant, Zilla Parishad\n"
                "Education Department, Osmanabad.\nVERSUS\nState of Maharashtra\n...\nRespondent"
            ),
            "Nivrutti",
            "State of Maharashtra",
        ),
        (
            "bombay_lok_adalat_versis_typo",
            (
                "IN THE NATIONAL LOK ADALAT\nFIRST APPEAL NO. 3116 OF 2017\n"
                "M.K.V.D.C. PUNE (WANGI JAWALA STORAGE TANK)\nVERSIS\n"
                "SOMNATH PANDURANG SHELKE"
            ),
            "M.K.V.D.C. PUNE",
            "SOMNATH PANDURANG SHELKE",
        ),
        (
            "madras_undotted_cma_and_sa_dockets",
            (
                "IN THE HIGH COURT OF JUDICATURE AT MADRASRESERVED ON : 07.11.2016 "
                "DATED : 15.12.2016 CORAM :THE HONOURABLE MR. JUSTICE G.CHOCKALINGAM"
                "CMA.No.1313 of 2011M.Vadivelu... AppellantVs.1.P.V.Balaji"
                "(set exparte in the trial Court)2.The New India Assurance Co. Ltd.... Respondents"
            ),
            "M. Vadivelu",
            "P.V. Balaji",
        ),
        (
            "madras_undotted_sa_multirange_rank_v_dot",
            (
                "IN THE HIGH COURT OF JUDICATURE OF MADRASDATED : 05.01.2015"
                "THE HON'BLE Ms.JUSTICE K.B.K.VASUKI"
                "SA.No.1517 OF 19971.Anumathappa2.Muniamma"
                ".. Appellants/Defendants 1 to 3 & 5 to 7V.1.Govindaraj2.Goopalliamma.. respondents"
            ),
            "Anumathappa & Ors.",
            "Govindaraj & Ors.",
        ),
        (
            "madras_tax_case_tca_and_in_all_appeals",
            (
                "IN THE HIGH COURT OF JUDICATURE AT MADRAS DATED: 22.8.2014 CORAM "
                "THE HON'BLE MR.JUSTICE R.SUDHAKAR AND THE HON'BLE MR.JUSTICE G.M.AKBAR ALI "
                "T.C.(A).Nos.309 to 311 of 2014 The Commissioner of Income Tax Central Circle "
                "Salem. .. Appellant in all appeals Vs. Victory Paper Mills Ltd. .. Respondent"
            ),
            "The Commissioner of Income Tax",
            "Victory Paper Mills Ltd.",
        ),
        (
            "madras_wmp_bracketed_petitioner_vs",
            (
                "IN THE HIGH COURT OF JUDICATURE AT MADRASDated : 04.04.2016Coram"
                "The Hon'ble Mr.Justice M.DURAISWAMYW.P.Nos.10540 to 10543 and 11236 to 11239 of "
                "2016 andW.M.P.No.9243 to 9249 and 9753 to 9756 of 2016 M/s. Viom Networks Ltd "
                "Rep. by its Additional Vice PresidentNo.45 Damodaran Street"
                "[ Petitioner in all WPs ] Vs1 The Asst. Commissioner (CT) (FAC) Chennai-600 006"
            ),
            "M/s. Viom Networks Ltd",
            "The Asst. Commissioner",
        ),
        (
            "marathi_inline_viruddha_after_banner",
            (
                "(इंग्रजीत टंकलिखित न्यायनिर्णयाचा मराठी अनुवाद) "
                "रामचंद्र देशमुख विरुद्ध महाराष्ट्र शासन (फौजदारी अपील क्र. 42/2018)"
            ),
            "रामचंद्र देशमुख",
            "महाराष्ट्र शासन",
        ),
    ],
)
def test_bug03_extracts_captions_across_indian_courts(
    label: str,
    opening_text: str,
    expected_left: str,
    expected_right: str,
) -> None:
    caption = _extract_case_caption_from_text(opening_text)
    assert caption is not None, f"No caption extracted for {label}"
    assert expected_left in caption, f"{label}: expected {expected_left!r} in {caption!r}"
    assert expected_right in caption, f"{label}: expected {expected_right!r} in {caption!r}"


def test_bug03_live_prod_hc_edge_cases_and_negative_guards() -> None:
    """Verify Calcutta In Re precedence, HC banner/filename hygiene, Karnataka window, V. guard."""
    # 1. Calcutta HC bail order: In Re: PREM CHAND YADAV must win over body precedent citation.
    calcutta_bail = (
        "IN THE HIGH COURT AT CALCUTTA\n"
        "CRIMINAL MISCELLANEOUS JURISDICTION\n"
        "CRM (NDPS) 68 of 2025\n"
        "In Re: - An application for bail under Section 439 of the Code of Criminal Procedure\n"
        "And\n"
        "In the matter of: - PREM CHAND YADAV\n"
        "Mr. Souvik Mitter ... for the petitioner.\n"
        "1. Relying on Narcotics Control Bureau v. Kashif "
        "passed in Criminal Appeal No. 5544 of 2024.\n"
    )
    assert _extract_case_caption_from_text(calcutta_bail) == "In re: PREM CHAND YADAV"

    # 2. Banner / form / filename titles must be detected as broken so caption recovery runs.
    for bad_title in [
        "Court No. - 45",
        "In Chamber",
        ": DISMISSED",
        "DATED 27.09.2016",
        "Form No. J(2)",
        "Form No.J(2)",
        "IN THE HIGHCOURT OF JUDICATURE AT MADRAS",
        "BEFORE THE MADURAI BENCH OF MADRAS HIGH COURT( Criminal Jurisdiction )CRL OP(MD) No.21020",
        "1BEFORE THE MADURAI BENCH OF MADRAS HIGH COURT( Criminal Jurisdiction )",
        "Apeal286-05.odt",
        "1 4538.2019wp.doc",
        "953wp3955a3974a4797o18",
        "1 Sr945FA1229.2017",
    ]:
        assert is_broken_or_nondescriptive_title(bad_title) is True, (
            f"Missed broken title: {bad_title!r}"
        )

    # 3. Advocate middle initial "Mr.K.V. Rajarajan" must NOT be mistaken for "v." separator.
    advocate_initial_text = (
        "BEFORE THE MADURAI BENCH OF MADRAS HIGH COURT\n"
        "For Petitioner : Mr. S.A.THIRUMATHY Advocate\n"
        "For Respondent : Mr.K.V. Rajarajan, Government Advocate (Crl. Side)\n"
        "Order passed in open court."
    )
    adv_caption = _extract_case_caption_from_text(advocate_initial_text)
    assert adv_caption is None or "Rajarajan" not in adv_caption

    # 4. Karnataka multi-petitioner BETWEEN...AND (>4,500 chars) + lowercase "and" rejection.
    petitioners_block = "\n".join(
        f"{i}. SRI. FARMER PETITIONER {i}\n"
        "AGE: 45 YEARS, OCC: AGRICULTURE\nR/O: GULEDGUDDA, DIST: BAGALKOT\n"
        for i in range(1, 55)
    )
    karnataka_large = (
        "IN THE HIGH COURT OF KARNATAKA, DHARWAD BENCH\n"
        "WRIT PETITION NOS.100605-100667/2020 (CS-EL/M)\n"
        "BETWEEN:\n"
        f"{petitioners_block}\n"
        "and\nconnected matters dated 13.03.2020\n"
        "AND\n"
        "1. THE STATE OF KARNATAKA\n"
        "2. THE DEPUTY REGISTRAR OF CO-OP SOCIETIES\n"
    )
    kar_caption = _extract_case_caption_from_text(karnataka_large)
    assert kar_caption == "SRI. FARMER PETITIONER 1 & Ors. v. THE STATE OF KARNATAKA & Ors."


def test_bug03_does_not_capture_counsel_lines_as_allahabad_caption() -> None:
    """Madras HC counsel lines ('For Appellant: ... For Respondent: ...') must not be captured."""
    text = (
        "IN THE HIGH COURT OF JUDICATURE AT MADRAS\n"
        "Crl.A.No.411 of 2010\n"
        "For Appellant: Mrs. Jayasri Baskar\n"
        "For Respondent: Mr. N. Manokaran\n"
        "Judgment delivered in open court."
    )
    caption = _extract_case_caption_from_text(text)
    assert caption is None or "Jayasri" not in caption


def test_bug03_court_mode_and_viewer_resolve_generic_and_docket_titles(
    client: TestClient,
) -> None:
    """Court Mode & Viewer replace generic 'Judgment — Madras High Court' and bare docket titles."""
    clear_authority_search_cache()
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))

    doc_generic = _seed_authority(
        title="Judgment — Madras High Court (2017-02-24)",
        court_name="Madras High Court",
        forum_level=MatterForumLevel.HIGH_COURT.value,
        decision_date=date(2017, 2, 24),
        case_number="Criminal Appeal No. 393 of 2014",
        summary="",
        chunks=[
            # Synthetic chunk 0 containing only the generic title (must not shadow chunk 1!)
            "Judgment — Madras High Court (2017-02-24)",
            (
                "IN THE HIGH COURT OF JUDICATURE AT MADRAS\n"
                "Criminal Appeal No.393 of 2014\n"
                "B.Sathiyaveni .. Appellant\nVs.\n"
                "State rep. by Inspector of Police .. Respondent\n"
                "Judgment delivered by Hon'ble Mr. Justice V. Bharathidasan."
            ),
        ],
    )
    doc_docket = _seed_authority(
        title="Criminal Appeal No. 395 of 2009 — Madras High Court",
        court_name="Madras High Court",
        forum_level=MatterForumLevel.HIGH_COURT.value,
        decision_date=date(2016, 8, 10),
        case_number="Criminal Appeal No. 395 of 2009",
        chunks=[
            "Criminal Appeal No. 395 of 2009 — Madras High Court",
            (
                "IN THE HIGH COURT OF JUDICATURE AT MADRAS\n"
                "Criminal Appeal No.395 of 2009\n"
                "K. Murugan .. Appellant\nVs.\n"
                "State rep. by Inspector of Police .. Respondent"
            ),
        ],
    )

    assert is_broken_or_nondescriptive_title("Judgment — Madras High Court (2017-02-24)") is True

    resp = client.post(
        "/api/authorities/search",
        headers=headers,
        json={"query": "", "mode": "court", "court_name": "Madras High Court", "limit": 20},
    )
    assert resp.status_code == 200, resp.text
    by_id = {r["authority_document_id"]: r for r in resp.json()["results"]}
    assert doc_generic in by_id
    assert by_id[doc_generic]["title"] == "B. Sathiyaveni v. State"
    assert doc_docket in by_id
    assert by_id[doc_docket]["title"] == "K. Murugan v. State"

    # Viewer must agree with search result title.
    view_resp = client.get(f"/api/authorities/documents/{doc_generic}", headers=headers)
    assert view_resp.status_code == 200
    assert view_resp.json()["title"] == "B. Sathiyaveni v. State"

    # Also verify corpus_ingest._derive_title extracts party captions for newly ingested PDFs.
    derived = _derive_title(
        Path("madras_393_2014.pdf"),
        "IN THE HIGH COURT OF JUDICATURE AT MADRAS\n"
        "Criminal Appeal No.393 of 2014\nB.Sathiyaveni .. Appellant\nVs.\nState .. Respondent",
    )
    assert derived == "B. Sathiyaveni v. State"

    # Bare docket placeholder with no extractable parties keeps its docket title safely.
    docket_only_doc = SimpleNamespace(
        title="Criminal Appeal No. 999 of 2015 — Madras High Court",
        parties_json=None,
        summary="Order passed by the court.",
        court_name="Madras High Court",
        decision_date=date(2015, 5, 5),
        case_reference="Criminal Appeal No. 999 of 2015",
        case_number="Criminal Appeal No. 999 of 2015",
        neutral_citation=None,
        document_type="judgment",
    )
    title_out, was_broken = resolve_display_title(docket_only_doc, "Order passed.")
    assert title_out == "Criminal Appeal No. 999 of 2015 — Madras High Court"
    assert was_broken is False


# ---------------------------------------------------------------------------
# BUG-04 — Add & Edit Employee validation + sibling Custom Roles validation
# ---------------------------------------------------------------------------


def test_bug04_employee_create_and_edit_reject_special_char_inputs_and_accept_valid(
    client: TestClient,
) -> None:
    """Create and Edit Employee enforce field-wise validation; sibling Custom Roles matches."""
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))

    # 1. Reject exact BUG-04 tester payload on Add Employee.
    bad_create = client.post(
        "/api/companies/current/employees",
        headers=headers,
        json={
            "full_name": "%$%$%$%^%",
            "email": "invalid.emp@example.com",
            "role": "member",
            "department": "&^^%^^",
            "designation": "&^&&&",
            "mobile": "^%^%%^56",
            "employee_code": "!!!",
        },
    )
    assert bad_create.status_code == 422, bad_create.text
    bad_create_payload = bad_create.json()
    create_errs = bad_create_payload.get("errors") or bad_create_payload.get("detail") or []
    err_fields = {
        err["loc"][-1] for err in create_errs if isinstance(err, dict) and err.get("loc")
    }
    assert {"full_name", "department", "designation", "mobile", "employee_code"} <= err_fields

    # 2. Valid employee creation succeeds.
    good_create = client.post(
        "/api/companies/current/employees",
        headers=headers,
        json={
            "full_name": "Adv. Meera Nair",
            "email": "meera.nair@example.com",
            "role": "member",
            "department": "Litigation & Dispute Resolution",
            "designation": "Senior Associate",
            "mobile": "+91 98765 43210",
            "employee_code": "EMP-104",
        },
    )
    assert good_create.status_code == 200, good_create.text
    membership_id = good_create.json()["employee"]["membership_id"]

    # 3. Edit Employee rejects invalid special-character values & blank name.
    bad_edit = client.patch(
        f"/api/companies/current/employees/{membership_id}",
        headers=headers,
        json={
            "full_name": "%$%$%$%^%",
            "department": "&^^%^^",
            "designation": "&^&&&",
            "mobile": "^%^%%^56",
            "employee_code": "@@@",
        },
    )
    assert bad_edit.status_code == 422, bad_edit.text
    bad_edit_payload = bad_edit.json()
    edit_errs = bad_edit_payload.get("errors") or bad_edit_payload.get("detail") or []
    edit_err_fields = {
        err["loc"][-1] for err in edit_errs if isinstance(err, dict) and err.get("loc")
    }
    assert {"full_name", "department", "designation", "mobile", "employee_code"} <= edit_err_fields

    blank_name_edit = client.patch(
        f"/api/companies/current/employees/{membership_id}",
        headers=headers,
        json={"full_name": "   "},
    )
    assert blank_name_edit.status_code == 422

    # 4. Valid Edit succeeds and persists.
    good_edit = client.patch(
        f"/api/companies/current/employees/{membership_id}",
        headers=headers,
        json={
            "full_name": "Meera K. Nair",
            "department": "Corporate & M&A",
            "designation": "Principal Associate",
            "mobile": "9876543210",
            "employee_code": "EMP-105",
        },
    )
    assert good_edit.status_code == 200, good_edit.text
    assert good_edit.json()["full_name"] == "Meera K. Nair"
    assert good_edit.json()["department"] == "Corporate & M&A"

    # 5. Sibling Custom Roles rejects special-character-only name/description on create & edit.
    bad_role = client.post(
        "/api/companies/current/roles",
        headers=headers,
        json={
            "name": "%$%$%$%^%",
            "description": "&^^%^^",
            "permissions": ["clients:view"],
        },
    )
    assert bad_role.status_code == 422, bad_role.text
    bad_role_payload = bad_role.json()
    role_errs = bad_role_payload.get("errors") or bad_role_payload.get("detail") or []
    role_err_fields = {
        err["loc"][-1] for err in role_errs if isinstance(err, dict) and err.get("loc")
    }
    assert {"name", "description"} <= role_err_fields

    good_role = client.post(
        "/api/companies/current/roles",
        headers=headers,
        json={
            "name": "Litigation Reviewer",
            "description": "Read-only access to active litigation matters.",
            "permissions": ["clients:view"],
        },
    )
    assert good_role.status_code == 200, good_role.text
    role_id = good_role.json()["id"]

    bad_role_update = client.patch(
        f"/api/companies/current/roles/{role_id}",
        headers=headers,
        json={"name": "&^&&&", "description": "!!!"},
    )
    assert bad_role_update.status_code == 422


# ---------------------------------------------------------------------------
# BUG-05 — Employee Bulk Upload CSV & XLSX validation parity
# ---------------------------------------------------------------------------


def test_bug05_bulk_upload_csv_and_xlsx_enforce_identical_field_validation(
    client: TestClient,
) -> None:
    """CSV and XLSX bulk previews flag row+field errors, block commit, and accept valid rows."""
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))

    col_headers = ["Name", "Email", "Role", "Department", "Designation", "Mobile", "EmployeeCode"]
    mixed_rows: list[list[object]] = [
        [
            "Rohan Deshmukh",
            "rohan.deshmukh@example.com",
            "member",
            "Litigation",
            "Associate",
            9876543210,  # Numeric cell in XLSX -> must normalize cleanly to 10-digit string
            "EMP-201",
        ],
        [
            "%$%$%$%^%",
            "bad.row@example.com",
            "member",
            "&^^%^^",
            "&^&&&",
            "^%^%%^56",
            "!!!",
        ],
    ]

    # 1. Mixed XLSX upload: row 2 valid, row 3 invalid with all 5 field errors; commit blocked.
    xlsx_bytes = _build_xlsx_bytes(col_headers, mixed_rows)
    xlsx_preview = client.post(
        "/api/companies/current/employees/imports/preview",
        headers=headers,
        files={
            "file": (
                "employees_mixed.xlsx",
                xlsx_bytes,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert xlsx_preview.status_code == 200, xlsx_preview.text
    xlsx_job = xlsx_preview.json()
    assert xlsx_job["valid_rows"] == 1
    assert xlsx_job["invalid_rows"] == 1
    assert xlsx_job["rows"][0]["row_number"] == 2
    assert xlsx_job["rows"][0]["status"] == "valid"
    assert xlsx_job["rows"][0]["normalized"]["mobile"] == "9876543210"

    bad_xlsx_row = xlsx_job["rows"][1]
    assert bad_xlsx_row["row_number"] == 3
    assert bad_xlsx_row["status"] == "invalid"
    xlsx_error_fields = {e.split(":", 1)[0].strip() for e in bad_xlsx_row["errors"]}
    assert {"Name", "Department", "Designation", "Mobile", "EmployeeCode"} <= xlsx_error_fields

    commit_blocked = client.post(
        f"/api/companies/current/employees/imports/{xlsx_job['id']}/commit",
        headers=headers,
    )
    assert commit_blocked.status_code == 400

    # 2. Equivalent CSV upload: exact same field-wise error set and commit block.
    csv_text = (
        "Name,Email,Role,Department,Designation,Mobile,EmployeeCode\n"
        "Rohan Deshmukh,rohan.csv@example.com,member,Litigation,Associate,9876543210,EMP-202\n"
        "%$%$%$%^%,bad.csv@example.com,member,&^^%^^,&^&&&,^%^%%^56,!!!\n"
    )
    csv_preview = client.post(
        "/api/companies/current/employees/imports/preview",
        headers=headers,
        files={"file": ("employees_mixed.csv", csv_text.encode("utf-8"), "text/csv")},
    )
    assert csv_preview.status_code == 200, csv_preview.text
    csv_job = csv_preview.json()
    assert csv_job["valid_rows"] == 1
    assert csv_job["invalid_rows"] == 1
    csv_error_fields = {e.split(":", 1)[0].strip() for e in csv_job["rows"][1]["errors"]}
    assert csv_error_fields == xlsx_error_fields

    # 3. Clean XLSX upload commits successfully without breaking valid bulk import.
    clean_xlsx = _build_xlsx_bytes(
        col_headers,
        [
            [
                "Priya Kulkarni",
                "priya.kulkarni@example.com",
                "paralegal",
                "IP Prosecution",
                "Senior Paralegal",
                9812345678,
                "EMP-301",
            ]
        ],
    )
    clean_preview = client.post(
        "/api/companies/current/employees/imports/preview",
        headers=headers,
        files={
            "file": (
                "employees_clean.xlsx",
                clean_xlsx,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert clean_preview.status_code == 200, clean_preview.text
    assert clean_preview.json()["invalid_rows"] == 0
    clean_commit = client.post(
        f"/api/companies/current/employees/imports/{clean_preview.json()['id']}/commit",
        headers=headers,
    )
    assert clean_commit.status_code == 200, clean_commit.text
    assert clean_commit.json()["job"]["created_count"] == 1

    # 4. Formula-injection protection remains enforced alongside field validation.
    formula_csv = (
        "Name,Email,Role,Mobile\n"
        "Valid Person,formula.emp@example.com,member,=SUM(A1:A2)\n"
    )
    formula_preview = client.post(
        "/api/companies/current/employees/imports/preview",
        headers=headers,
        files={"file": ("formula.csv", formula_csv.encode("utf-8"), "text/csv")},
    )
    assert formula_preview.status_code == 200
    formula_errors = formula_preview.json()["rows"][0]["errors"]
    assert any("Unsafe formula-like" in e for e in formula_errors)


def test_bug05_xlsx_custom_sheet_filename_resolution() -> None:
    """XLSX workbooks whose first sheet is not named sheet1.xml still parse cleanly."""
    from caseops_api.services.employee_imports import _parse_xlsx

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr(
            "xl/workbook.xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
            ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            '<sheets><sheet name="Employees" sheetId="1" r:id="rIdCustom"/></sheets>'
            "</workbook>",
        )
        zf.writestr(
            "xl/_rels/workbook.xml.rels",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rIdCustom" Target="worksheets/custom_sheet.xml"/>'
            "</Relationships>",
        )
        zf.writestr(
            "xl/worksheets/custom_sheet.xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            "<sheetData>"
            '<row r="1"><c r="A1" t="inlineStr"><is><t>Name</t></is></c>'
            '<c r="B1" t="inlineStr"><is><t>Mobile</t></is></c></row>'
            '<row r="2"><c r="A2" t="inlineStr"><is><t>Asha Rao</t></is></c>'
            '<c r="B2"><v>9876543210.0</v></c></row>'
            "</sheetData></worksheet>",
        )
    rows = _parse_xlsx(buf.getvalue())
    assert len(rows) == 1
    assert rows[0].row_number == 2
    assert rows[0].raw == {"Name": "Asha Rao", "Mobile": "9876543210"}
