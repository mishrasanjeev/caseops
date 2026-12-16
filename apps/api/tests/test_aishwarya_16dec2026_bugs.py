"""Regression suite for Aishwarya 16 Dec 2026 bugs and enhancements (BUG-01..BUG-11).

Covers:
- BUG-01: Marathi/Hindi Indic OCR encoding artifact detection (leading matra,
  halant+matra, double matra, legacy KrutiDev/e-SCR font-swap tokens, embedded
  ASCII/digits), clean Marathi/Hindi/Gujarati false-positive controls, and
  translation-banner display-title hygiene.
- BUG-04: Citation Mode chronological/court plausibility gate on citation graph
  edges (rejecting 2012/2015 citing cases for 1973 citations), full case-type
  prefix preservation (`CRL.M.C. 1272/2017` excludes `W.P.(CRL) 1272/2017`),
  and accurate match-type explanations without false metadata claims.
- BUG-05: Party Mode poisoned precedent-citation title rejection (lowercase prose
  lead-in, OCR-mangled brackets `[19921`, trailing comma, summary contradiction)
  and Marathi `विरुद्ध` party caption support.
- BUG-06: Court Mode Madras HC squashed PDF header caption recovery and repeated
  eCourts portal URL watermark stripping in snippets and full judgment viewer.
- BUG-07: Act/Section Mode strict sub-section boundaries (`138` vs `138-A`,
  `13` vs `13-B`/`13(B)`/`13 B`), Act+Section co-location, deep-chunk snippet
  centering (`Article 21` vs `Article 32`), and Unicode script verification for
  language-filtered searches (rejecting English `_GUJ` / Punjabi `_MAR` leaks).
- BUG-08: `GET /api/matters/?exclude_status=disposed` vs `?status=disposed`
  filtering with accurate totals.
- BUG-09: Mailbox (`occurred_at DESC`) and Inbound Email (`received_at DESC`)
  newest-first ordering unaffected by newer `updated_at` mutations.
- BUG-10: Mailbox attachment preview and download surviving Gmail rotating
  `attachmentId` values across calls via stable MIME part keys + fresh refetch.
- BUG-11: Scheduled `poll_tracked_cases` syncing restricted company matters via
  `system_poll=True` and preserving `next_hearing_manual_lock` by recording a
  reviewable `MatterNextHearingSuggestion` instead of silently dropping updates.
"""

from __future__ import annotations

import base64
import json
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuthorityCitation,
    AuthorityDocument,
    AuthorityDocumentChunk,
    AuthorityDocumentType,
    CaseTrackingSupportMatrix,
    InboundEmailEvent,
    MailboxConnectionStatus,
    MailboxImportStatus,
    MailboxMessageImport,
    Matter,
    MatterForumLevel,
    MatterNextHearingSuggestion,
    UserMailboxConnection,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.authorities import (
    clear_authority_search_cache,
    is_broken_or_nondescriptive_title,
    resolve_display_title,
    search_authority_catalog,
)
from caseops_api.services.case_tracking import poll_tracked_cases
from caseops_api.services.case_tracking_providers import (
    CaseSearchQuery,
    ProviderBulkRefreshResult,
    ProviderCaseSnapshot,
)
from caseops_api.services.gmail_sync import (
    GmailProviderError,
    set_gmail_provider_for_tests,
)
from caseops_api.services.retrieval import (
    has_indic_ocr_encoding_artifacts,
    is_low_quality_ocr_text,
    strip_ecourts_portal_urls,
)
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
    parties: list[str] | None = None,
    sections_cited: list[str] | None = None,
    summary: str = "Judgment addressing legal principles and remedies.",
    document_text: str | None = None,
    chunks: list[str] | None = None,
    language: str = "en",
    source: str = "ecourts-sc",
    source_reference: str | None = None,
) -> str:
    doc_id = str(uuid4())
    chunk_texts = chunks or [document_text or f"{title}. Legal reasoning and holding."]
    if language == "mar":
        if source_reference and "2005_1_710_731_MAR" in source_reference:
            pad = " ਮਾਨਯੋਗ ਅਦਾਲਤ ਨੇ ਦੋਵਾਂ ਧਿਰਾਂ ਦੀਆਂ ਦਲੀਲਾਂ ਸੁਣ ਕੇ ਹੁਕਮ ਸੁਣਾਇਆ।" * 45
        else:
            pad = (
                " माननीय न्यायालयाने पक्षकारांचे युक्तिवाद आणि पुरावे विचारात घेऊन आदेश पारित केला."
                * 45
            )
        if len(chunk_texts) == 1 and len(chunk_texts[0]) < 3200:
            chunk_texts = [chunk_texts[0] + pad]
        body = document_text or "\n\n".join(chunk_texts)
        if len(body) < 3200:
            body = body + pad
    elif language == "guj":
        if source_reference and "1999_2_431_437_GUJ" in source_reference:
            if len(chunk_texts) == 1 and len(chunk_texts[0]) < 3200:
                chunk_texts = [as_ordinary_judgment_text(chunk_texts[0])]
            body = document_text or "\n\n".join(chunk_texts)
            if len(body) < 3200:
                body = as_ordinary_judgment_text(body)
        else:
            guj_pad = (
                " માનનીય અદાલતે પક્ષકારોની દલીલો અને પુરાવાઓ ધ્યાને લઈ અંતિમ હુકમ કર્યો છે." * 45
            )
            if len(chunk_texts) == 1 and len(chunk_texts[0]) < 3200:
                chunk_texts = [chunk_texts[0] + guj_pad]
            body = document_text or "\n\n".join(chunk_texts)
            if len(body) < 3200:
                body = body + guj_pad
    else:
        if len(chunk_texts) == 1 and len(chunk_texts[0]) < 3200:
            chunk_texts = [as_ordinary_judgment_text(chunk_texts[0])]
        body = document_text or "\n\n".join(chunk_texts)
        if len(body) < 3200:
            body = as_ordinary_judgment_text(body)
    with get_session_factory()() as session:
        doc = AuthorityDocument(
            id=doc_id,
            adapter_name="test-corpus",
            title=title,
            court_name=court_name,
            forum_level=forum_level,
            document_type=document_type,
            decision_date=decision_date,
            case_reference=case_reference,
            case_number=case_number,
            neutral_citation=neutral_citation,
            parties_json=json.dumps(parties) if parties else None,
            sections_cited_json=json.dumps(sections_cited) if sections_cited else None,
            summary=summary,
            document_text=body,
            extracted_char_count=len(body),
            source=source,
            source_reference=source_reference or f"{doc_id[:8]}_EN.pdf",
            source_access_state="available",
            legal_review_status="approved",
            language=language,
            canonical_key=f"aishwarya-16dec-{doc_id}",
        )
        session.add(doc)
        session.flush()
        for idx, text in enumerate(chunk_texts):
            session.add(
                AuthorityDocumentChunk(
                    authority_document_id=doc.id,
                    chunk_index=idx,
                    content=text,
                )
            )
        session.commit()
    clear_authority_search_cache()
    return doc_id


def test_bug01_indic_ocr_detection_clean_controls_and_translation_banner_title() -> None:
    """BUG-01: Marathi/Hindi OCR corruption is detected while clean Indic prose passes."""
    corrupted_samples = [
        "लदवाणी अपीि क्रमांक 565 मध्ये न्यायलनणणय पारित केला",
        "( इंग्रजीमध्ये टंकलिखित के िेल्या न्यायलनणणयाचा मराठी अनुवाद )",
        "त्ांच्य जमिनीच्या वादात मृू आणि दोषी ठरिवात",
        "परकामय धलिखलिखित अधिधनयम कलम 138 अंतर्गत नयायालय आदेश",
        "शाक बाचाबाची दरम्यान स्थानि& जस्पी5 प्रमाणपत्र",
    ]
    for sample in corrupted_samples:
        assert has_indic_ocr_encoding_artifacts(sample) is True, sample
        assert is_low_quality_ocr_text(sample) is True, sample

    clean_samples = [
        "माननीय सर्वोच्च न्यायालयाने दिवाणी अपील क्रमांक ४५/२०२४ मध्ये जमीन मालकी हक्काचा वाद निकाली काढला.",
        'उच्चतम न्यायालय [2024] में धारा 138 "परक्राम्य लिखत अधिनियम" के अंतर्गत जमानत आदेश पारित किया गया।',
        "ગુજરાત ઉચ્ચ ન્યાયાલયે ભારતીય દંડ સંહિતાની કલમ 302 હેઠળ અપીલની સુનાવણી કરી.",
    ]
    for sample in clean_samples:
        assert has_indic_ocr_encoding_artifacts(sample) is False, sample
        assert is_low_quality_ocr_text(sample) is False, sample

    banner_title = "( इंग्रजीमध्ये टंकलिखित के िेल्या न्यायलनणणयाचा मराठी अनुवाद )"
    assert is_broken_or_nondescriptive_title(banner_title) is True


def test_bug04_citation_mode_plausibility_and_strict_docket_type(client: TestClient) -> None:
    """BUG-04: Reject 2012/2015 graph leaks for 1973 citations and enforce case-type prefix."""
    _ = client
    sanjay_id = _seed_doc(
        title="State of U.P. v. Sanjay Kumar",
        decision_date=date(2012, 8, 21),
        neutral_citation="[2012] 7 S.C.R. 359",
        summary="[2012] 7 S.C.R. 359 State of U.P. v. Sanjay Kumar.",
        document_text=(
            "[2012] 7 S.C.R. 359\nState of U.P. v. Sanjay Kumar\nReferred to AIR 1973 SC 1461."
        ),
    )
    common_cause_id = _seed_doc(
        title="Common Cause v. Union of India",
        decision_date=date(2015, 5, 13),
        neutral_citation="[2015] 5 S.C.R. 29",
        summary="[2015] 5 S.C.R. 29 Common Cause v. Union of India.",
        document_text=(
            "[2015] 5 S.C.R. 29\nCommon Cause v. Union of India\nRelied on (1973) 4 SCC 225."
        ),
    )
    crlmc_id = _seed_doc(
        title="Pramod Kumar & Ors. v. State (Govt of NCT Delhi) & Anr.",
        court_name="Delhi High Court",
        forum_level=MatterForumLevel.HIGH_COURT.value,
        decision_date=date(2017, 3, 27),
        case_reference="CRL.M.C. 1272/2017",
        case_number="CRL.M.C. 1272/2017",
        document_text=(
            "IN THE HIGH COURT OF DELHI\nCRL.M.C. 1272/2017\n"
            "Pramod Kumar & Ors. v. State (Govt of NCT Delhi) & Anr."
        ),
    )
    wpcrl_id = _seed_doc(
        title="Rahul Singh Raghav & Anr. v. State NCT of Delhi & Anr.",
        court_name="Delhi High Court",
        forum_level=MatterForumLevel.HIGH_COURT.value,
        decision_date=date(2017, 5, 23),
        case_reference="W.P.(CRL) 1272/2017",
        case_number="W.P.(CRL) 1272/2017",
        document_text=(
            "IN THE HIGH COURT OF DELHI\nW.P.(CRL) 1272/2017\n"
            "Rahul Singh Raghav & Anr. v. State NCT of Delhi & Anr."
        ),
    )
    with get_session_factory()() as session:
        session.add_all(
            [
                AuthorityCitation(
                    id=str(uuid4()),
                    source_authority_document_id=crlmc_id,
                    cited_authority_document_id=sanjay_id,
                    citation_text="AIR 1973 SC 1461",
                    normalized_reference="air 1973 sc 1461",
                    treatment="referred",
                ),
                AuthorityCitation(
                    id=str(uuid4()),
                    source_authority_document_id=wpcrl_id,
                    cited_authority_document_id=common_cause_id,
                    citation_text="(1973) 4 SCC 225",
                    normalized_reference="1973 4 scc 225",
                    treatment="referred",
                ),
            ]
        )
        session.commit()
    clear_authority_search_cache()

    boot = bootstrap_company(client)
    headers = auth_headers(boot["access_token"])

    for query in ("AIR 1973 SC 1461", "  AIR   1973   SC  1461 ", "air 1973 sc 1461"):
        res = client.post(
            "/api/authorities/search",
            headers=headers,
            json={"query": query, "mode": "exact_citation", "language": "en", "limit": 10},
        )
        assert res.status_code == 200, res.text
        returned_ids = {r["authority_document_id"] for r in res.json()["results"]}
        assert sanjay_id not in returned_ids

    scc_res = client.post(
        "/api/authorities/search",
        headers=headers,
        json={"query": "(1973) 4 SCC 225", "mode": "exact_citation", "language": "en", "limit": 10},
    )
    assert scc_res.status_code == 200, scc_res.text
    assert common_cause_id not in {
        r["authority_document_id"] for r in scc_res.json()["results"]
    }

    docket_res = client.post(
        "/api/authorities/search",
        headers=headers,
        json={
            "query": "CRL.M.C. 1272/2017",
            "mode": "exact_citation",
            "language": "en",
            "limit": 10,
        },
    )
    assert docket_res.status_code == 200, docket_res.text
    docket_rows = docket_res.json()["results"]
    docket_ids = [r["authority_document_id"] for r in docket_rows]
    assert docket_ids == [crlmc_id]
    assert wpcrl_id not in docket_ids
    reason = (docket_rows[0].get("relevance_reason") or "").lower()
    assert "exact case-number match" in reason
    assert "indexed passage match" not in reason


def test_bug05_party_mode_rejects_poisoned_precedent_titles_and_supports_marathi(
    client: TestClient,
) -> None:
    """BUG-05: Poisoned precedent DB titles do not leak into Party Mode; Marathi विरुद्ध matches."""
    _ = client
    gsic_id = _seed_doc(
        title="Indra Sawhney v. Union of India & Ors., [19921 Supp. 3 SCC 210,",
        summary="G.S.I.C. KARMACHARI UNION v. GUJARAT SMALL INDUSTRIES CORPORATION",
        document_text=(
            "G.S.I.C. KARMACHARI UNION\nv.\nGUJARAT SMALL INDUSTRIES CORPORATION\n"
            "The reliance on Indra Sawhney v. Union of India & Ors., "
            "[19921 Supp. 3 SCC 210, is misplaced."
        ),
    )
    deena_id = _seed_doc(
        title="already been concluded by the decision in Bachan Singh v. State of·Punjab,",
        summary="DEENA @ DEEN DAYAL v. UNION OF INDIA",
        document_text=(
            "DEENA @ DEEN DAYAL\nv.\nUNION OF INDIA\n"
            "This question has already been concluded by the decision in "
            "Bachan Singh v. State of Punjab."
        ),
    )
    real_indra_id = _seed_doc(
        title="Indra Sawhney v. Union of India",
        parties=["Indra Sawhney", "Union of India"],
        document_text="INDRA SAWHNEY\nv.\nUNION OF INDIA\nMandal Commission reservation judgment.",
    )
    marathi_id = _seed_doc(
        title="रामेश्वर विरुद्ध महाराष्ट्र राज्य",
        language="mar",
        parties=["रामेश्वर", "महाराष्ट्र राज्य"],
        document_text="रामेश्वर विरुद्ध महाराष्ट्र राज्य\nमाननीय सर्वोच्च न्यायालयाचा आदेश.",
    )

    with get_session_factory()() as session:
        indra_hits = search_authority_catalog(
            session, query="Indra Sawhney", search_mode="party", limit=10
        )
        indra_ids = {r.authority_document_id for r in indra_hits}
        assert real_indra_id in indra_ids
        assert gsic_id not in indra_ids

        bachan_hits = search_authority_catalog(
            session, query="Bachan Singh", search_mode="party", limit=10
        )
        assert deena_id not in {r.authority_document_id for r in bachan_hits}

        marathi_hits = search_authority_catalog(
            session,
            query="रामेश्वर",
            search_mode="party",
            language_filter="mar",
            include_other_languages=True,
            limit=10,
        )
        assert marathi_id in {r.authority_document_id for r in marathi_hits}


def test_bug06_court_mode_madras_hc_squashed_caption_and_ecourts_url_stripping(
    client: TestClient,
) -> None:
    """BUG-06: Recover real Madras HC party captions and strip repeated eCourts portal URLs."""
    ecourts_url = "https://hcservices.ecourts.gov.in/hcservices/"
    squashed_text = (
        f"{ecourts_url}\n"
        "IN THE HIGH COURT OF JUDICATURE AT MADRAS\n"
        "DATED : 10.06.2016\n"
        "CORAM\n"
        "THE HONOURABLE MR.JUSTICE T.RAJA\n"
        "C.M.A. No.1188 of 2016\n"
        "State Express Transport Corporation Limited ...Appellant/Respondent"
        "VersusP. Ganapathi ...Respondent/Claimant\n"
        f"{ecourts_url}\n"
        "This Civil Miscellaneous Appeal is directed against the award dated 10.06.2016.\n"
        f"{ecourts_url}\n"
    )
    assert ecourts_url not in strip_ecourts_portal_urls(squashed_text)

    doc_id = _seed_doc(
        title="DATED : 28.04.2016",
        court_name="Madras High Court",
        forum_level=MatterForumLevel.HIGH_COURT.value,
        decision_date=date(2016, 7, 28),
        summary=f"{ecourts_url} Appeal challenging compensation award.",
        document_text=squashed_text,
    )

    with get_session_factory()() as session:
        doc = session.get(AuthorityDocument, doc_id)
        assert doc is not None
        display, is_resolved = resolve_display_title(doc, opening_text=squashed_text)
        assert is_resolved is True
        assert "State Express Transport Corporation Limited" in display
        assert "P. Ganapathi" in display
        assert "Judgment — Madras High Court" not in display

    boot = bootstrap_company(client)
    headers = auth_headers(boot["access_token"])
    court_resp = client.post(
        "/api/authorities/search",
        headers=headers,
        json={
            "query": "",
            "mode": "court",
            "court_name": "Madras High Court",
            "language": "en",
            "limit": 10,
        },
    )
    assert court_resp.status_code == 200, court_resp.text
    matched = next(
        r for r in court_resp.json()["results"] if r["authority_document_id"] == doc_id
    )
    assert "State Express Transport Corporation Limited" in matched["title"]
    assert "P. Ganapathi" in matched["title"]
    assert ecourts_url not in (matched.get("snippet") or "")
    assert ecourts_url not in (matched.get("summary") or "")

    view_resp = client.get(f"/api/authorities/documents/{doc_id}", headers=headers)
    assert view_resp.status_code == 200, view_resp.text
    view = view_resp.json()
    assert "State Express Transport Corporation Limited" in view["title"]
    assert all(ecourts_url not in page["text"] for page in view["pages"])


def test_bug07_act_section_boundaries_colocation_centering_and_language_script(
    client: TestClient,
) -> None:
    """BUG-07: Strict 138 vs 138-A, 13 vs 13-B/19, deep Article 21 snippet, and script filter."""
    _ = client
    customs_138a_id = _seed_doc(
        title="Bhanabhai v. Collector",
        sections_cited=["Section 138-A of the Customs Act, 1962"],
        document_text=(
            "Under Section 138-A of the Customs Act, 1962, the Court shall "
            "presume culpable mental state."
        ),
    )
    ni_138_id = _seed_doc(
        title="Dashrath Rupsingh Rathod v. State of Maharashtra",
        sections_cited=["Section 138 of the Negotiable Instruments Act, 1881"],
        document_text=(
            "Prosecution for dishonour of cheque under Section 138 of the "
            "Negotiable Instruments Act, 1881."
        ),
    )
    hma_13b_id = _seed_doc(
        title="Amardeep Singh v. Harveen Kaur",
        sections_cited=["Section 13-B of the Hindu Marriage Act, 1955"],
        document_text=(
            "The parties sought divorce by mutual consent under Section 13-B of "
            "the Hindu Marriage Act, 1955. Waiver of cooling-off period under "
            "Section 13(B) and Section 13 B was considered."
        ),
    )
    hma_19_id = _seed_doc(
        title="Unrelated HMA Section 19 Matter v. Respondent",
        sections_cited=[
            "Section 19 of the Hindu Marriage Act, 1955",
            "Section 13 of the Code of Civil Procedure",
        ],
        document_text=(
            "Jurisdiction under Section 19 of the Hindu Marriage Act, 1955. "
            + ("Additional procedural narration regarding territorial jurisdiction. " * 25)
            + "Separately, foreign judgment conclusiveness under Section 13 of "
            "the Code of Civil Procedure was noted."
        ),
    )
    hma_13_id = _seed_doc(
        title="Samar Ghosh v. Jaya Ghosh",
        sections_cited=["Section 13(1)(ia) of the Hindu Marriage Act, 1955"],
        document_text=(
            "Mental cruelty as a ground for divorce under Section 13(1)(ia) of "
            "the Hindu Marriage Act, 1955."
        ),
    )
    deep_art21_chunks = [
        f"Chunk {i}: Writ petition filed under Article 32 of the Constitution of India. " * 12
        for i in range(7)
    ] + [
        (
            "Chunk 7: Right to life and personal liberty under Article 21 of the "
            "Constitution of India protects dignity. "
        )
        * 8
    ]
    art21_id = _seed_doc(
        title="Jitender @ Kalla v. State",
        sections_cited=["Article 21 of the Constitution of India"],
        chunks=deep_art21_chunks,
    )
    fake_guj_english_id = _seed_doc(
        title="English Document Mislabeled Gujarati",
        language="guj",
        source_reference="1999_2_431_437_GUJ.pdf",
        sections_cited=["Section 302 Indian Penal Code"],
        document_text=(
            "Indian Penal Code Section 302 murder conviction upheld by the Supreme Court of India."
        ),
    )
    real_guj_id = _seed_doc(
        title="ગુજરાત રાજ્ય વિરુદ્ધ આરોપી",
        language="guj",
        sections_cited=["Section 302 Indian Penal Code"],
        document_text=(
            "ભારતીય દંડ સંહિતા Section 302 Indian Penal Code હેઠળ "
            "હત્યાના ગુનામાં સજા કાયમ રાખવામાં આવી."
        ),
    )
    fake_mar_punjabi_id = _seed_doc(
        title="ਪੰਜਾਬ ਰਾਜ ਬਨਾਮ ਦੋਸ਼ੀ",
        language="mar",
        source_reference="2005_1_710_731_MAR.pdf",
        sections_cited=["Section 302 Indian Penal Code"],
        document_text="ਭਾਰਤੀ ਦੰਡ ਸੰਹਿતા Section 302 Indian Penal Code ਅਧੀਨ ਅਪੀਲ ਖਾਰਜ ਕੀਤੀ ਗਈ।",
    )

    with get_session_factory()() as session:
        sec138_hits = search_authority_catalog(
            session, query="Section 138", search_mode="act_section", limit=10
        )
        sec138_ids = {r.authority_document_id for r in sec138_hits}
        assert ni_138_id in sec138_ids
        assert customs_138a_id not in sec138_ids

        hma_hits = search_authority_catalog(
            session,
            query="Hindu Marriage Act Section 13",
            search_mode="act_section",
            limit=10,
        )
        hma_ids = {r.authority_document_id for r in hma_hits}
        assert hma_13_id in hma_ids
        assert hma_13b_id not in hma_ids
        assert hma_19_id not in hma_ids

        art21_hits = search_authority_catalog(
            session,
            query="Constitution of India Article 21",
            search_mode="act_section",
            limit=10,
        )
        art21_hit = next(r for r in art21_hits if r.authority_document_id == art21_id)
        assert "Article 21" in art21_hit.snippet

        guj_hits = search_authority_catalog(
            session,
            query="Section 302 Indian Penal Code",
            search_mode="act_section",
            language_filter="guj",
            include_other_languages=True,
            limit=10,
        )
        guj_ids = {r.authority_document_id for r in guj_hits}
        assert real_guj_id in guj_ids
        assert fake_guj_english_id not in guj_ids

        mar_hits = search_authority_catalog(
            session,
            query="Section 302 Indian Penal Code",
            search_mode="act_section",
            language_filter="mar",
            include_other_languages=True,
            limit=10,
        )
        assert fake_mar_punjabi_id not in {r.authority_document_id for r in mar_hits}


def test_bug08_matters_list_exclude_status_disposed(client: TestClient) -> None:
    """BUG-08: exclude_status=disposed separates Active matters from Disposed matters."""
    boot = bootstrap_company(client)
    headers = auth_headers(boot["access_token"])

    active_resp = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "matter_code": "ACT-08-1",
            "title": "Active Commercial Dispute",
            "practice_area": "litigation",
            "forum_level": "high_court",
            "status": "active",
        },
    )
    assert active_resp.status_code == 200, active_resp.text
    active_id = active_resp.json()["id"]

    to_dispose_resp = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "matter_code": "DSP-08-1",
            "title": "Completed Recovery Suit",
            "practice_area": "litigation",
            "forum_level": "high_court",
            "status": "active",
        },
    )
    assert to_dispose_resp.status_code == 200, to_dispose_resp.text
    disposed_matter = to_dispose_resp.json()
    disposed_id = disposed_matter["id"]

    dispose_patch = client.patch(
        f"/api/matters/{disposed_id}/lifecycle/status",
        headers=headers,
        json={
            "to_status": "disposed",
            "expected_from_status": disposed_matter["status"],
            "expected_updated_at": disposed_matter["updated_at"],
            "reason": "Final decree passed.",
        },
    )
    assert dispose_patch.status_code == 200, dispose_patch.text

    active_list = client.get(
        "/api/matters/?exclude_status=disposed&include_total=true",
        headers=headers,
    )
    assert active_list.status_code == 200
    active_payload = active_list.json()
    active_ids = [m["id"] for m in active_payload["matters"]]
    assert active_id in active_ids
    assert disposed_id not in active_ids
    assert active_payload["total_count"] == 1

    disposed_list = client.get(
        "/api/matters/?status=disposed&include_total=true",
        headers=headers,
    )
    assert disposed_list.status_code == 200
    disposed_payload = disposed_list.json()
    disposed_ids = [m["id"] for m in disposed_payload["matters"]]
    assert disposed_ids == [disposed_id]
    assert disposed_payload["total_count"] == 1


def test_bug09_mailbox_and_inbound_email_sort_newest_received_first(
    client: TestClient,
) -> None:
    """BUG-09: Mailbox and Inbound Email sort newest received/occurred first, not updated_at."""
    boot = bootstrap_company(client)
    headers = auth_headers(boot["access_token"])
    company_id = boot["company"]["id"]
    membership_id = boot["membership"]["id"]
    now = datetime.now(UTC)

    with get_session_factory()() as session:
        conn = UserMailboxConnection(
            id=str(uuid4()),
            company_id=company_id,
            membership_id=membership_id,
            provider="gmail",
            display_email="mailbox@testfirm.example",
            scopes_json=["https://www.googleapis.com/auth/gmail.readonly"],
            encrypted_token_ref="stub-encrypted",
            status=MailboxConnectionStatus.CONNECTED.value,
        )
        session.add(conn)
        session.flush()
        # Older email touched more recently (higher updated_at) MUST still rank below newer email.
        oldest = MailboxMessageImport(
            id=str(uuid4()),
            company_id=company_id,
            mailbox_connection_id=conn.id,
            provider_message_id="msg-oldest",
            subject="Oldest Email Touched Recently",
            occurred_at=now - timedelta(days=5),
            status=MailboxImportStatus.UNMATCHED.value,
            created_at=now - timedelta(days=5),
            updated_at=now + timedelta(minutes=10),
        )
        newest = MailboxMessageImport(
            id=str(uuid4()),
            company_id=company_id,
            mailbox_connection_id=conn.id,
            provider_message_id="msg-newest",
            subject="Newest Email Received",
            occurred_at=now - timedelta(hours=1),
            status=MailboxImportStatus.UNMATCHED.value,
            created_at=now - timedelta(hours=1),
            updated_at=now - timedelta(hours=1),
        )
        middle = MailboxMessageImport(
            id=str(uuid4()),
            company_id=company_id,
            mailbox_connection_id=conn.id,
            provider_message_id="msg-middle",
            subject="Middle Email",
            occurred_at=now - timedelta(days=1),
            status=MailboxImportStatus.UNMATCHED.value,
            created_at=now - timedelta(days=1),
            updated_at=now + timedelta(minutes=5),
        )
        session.add_all([oldest, newest, middle])

        # Sibling check: InboundEmailEvent ordered by received_at DESC, not updated_at DESC.
        in_old = InboundEmailEvent(
            id=str(uuid4()),
            company_id=company_id,
            provider="postmark",
            provider_message_id="in-old",
            from_display="a@example.com",
            to_addresses_json=["intake@example.com"],
            subject="Older Inbound",
            received_at=now - timedelta(days=3),
            created_at=now - timedelta(days=3),
            updated_at=now + timedelta(minutes=20),
        )
        in_new = InboundEmailEvent(
            id=str(uuid4()),
            company_id=company_id,
            provider="postmark",
            provider_message_id="in-new",
            from_display="b@example.com",
            to_addresses_json=["intake@example.com"],
            subject="Newer Inbound",
            received_at=now - timedelta(minutes=5),
            created_at=now - timedelta(minutes=5),
            updated_at=now - timedelta(minutes=5),
        )
        session.add_all([in_old, in_new])
        session.commit()

    resp = client.get("/api/mailbox/imports", headers=headers)
    assert resp.status_code == 200, resp.text
    subjects = [row["subject"] for row in resp.json()["imports"]]
    assert subjects == [
        "Newest Email Received",
        "Middle Email",
        "Oldest Email Touched Recently",
    ]

    inbound_resp = client.get("/api/mailbox/inbound-events", headers=headers)
    assert inbound_resp.status_code == 200, inbound_resp.text
    assert [row["subject"] for row in inbound_resp.json()["events"]] == [
        "Newer Inbound",
        "Older Inbound",
    ]


class _RotatingIdGmailProvider:
    """Simulates Gmail API rotating body.attachmentId on every messages.get call."""

    def __init__(self, pdf_bytes: bytes) -> None:
        self.pdf_bytes = pdf_bytes
        self.fetch_count = 0
        self.current_att_id = "gmail-att-id-initial"

    @property
    def configured(self) -> bool:
        return True

    @property
    def webhook_configured(self) -> bool:
        return False

    @property
    def unavailable_reason(self) -> str | None:
        return None

    def fetch_message_full(
        self,
        *,
        token_payload: dict[str, Any],
        message_id: str,
    ) -> dict[str, Any]:
        _ = token_payload
        self.fetch_count += 1
        self.current_att_id = f"gmail-att-id-rotated-{self.fetch_count}"
        body_b64 = base64.urlsafe_b64encode(b"Please see attached resume PDF.").decode("ascii")
        return {
            "id": message_id,
            "threadId": "thr-rot-1",
            "snippet": "Please see attached resume PDF.",
            "labelIds": ["INBOX"],
            "payload": {
                "headers": [
                    {"name": "Subject", "value": "Resume Attached"},
                    {"name": "From", "value": "Aishwarya Tester <tester@example.com>"},
                    {"name": "To", "value": "owner@testfirm.example"},
                    {"name": "Date", "value": "Wed, 16 Dec 2026 10:00:00 +0000"},
                ],
                "parts": [
                    {
                        "partId": "0",
                        "mimeType": "text/plain",
                        "body": {"data": body_b64},
                    },
                    {
                        "partId": "1",
                        "mimeType": "application/pdf",
                        "filename": "Aishwarya Resume Pdf.pdf",
                        "body": {
                            "attachmentId": self.current_att_id,
                            "size": len(self.pdf_bytes),
                        },
                    },
                ],
            },
        }

    def fetch_attachment(
        self,
        *,
        token_payload: dict[str, Any],
        message_id: str,
        attachment_id: str,
    ) -> bytes:
        _ = (token_payload, message_id)
        if attachment_id != self.current_att_id:
            raise GmailProviderError(
                "Invalid attachment token.",
                status_code=400,
            )
        return self.pdf_bytes


def test_bug10_mailbox_attachment_preview_and_download_survive_rotating_gmail_ids(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """BUG-10: Preview and Download succeed even when Gmail rotates attachmentId on every call."""
    monkeypatch.setenv("CASEOPS_GMAIL_CLIENT_ID", "test-client-id")
    monkeypatch.setenv("CASEOPS_GMAIL_CLIENT_SECRET", "test-client-secret")
    monkeypatch.setenv(
        "CASEOPS_GMAIL_REDIRECT_URI", "https://api.caseops.ai/api/mailbox/gmail/callback"
    )
    get_settings.cache_clear()

    pdf_bytes = b"%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n"
    provider = _RotatingIdGmailProvider(pdf_bytes)
    set_gmail_provider_for_tests(provider)
    try:
        from caseops_api.services.calendar_sync import _encrypt_token_payload

        boot = bootstrap_company(client)
        headers = auth_headers(boot["access_token"])
        company_id = boot["company"]["id"]
        membership_id = boot["membership"]["id"]

        with get_session_factory()() as session:
            token_blob = _encrypt_token_payload(
                {
                    "access_token": "stub-access-token",
                    "refresh_token": "stub-refresh-token",
                    "expires_at": (datetime.now(UTC) + timedelta(hours=1)).isoformat(),
                }
            )
            conn = UserMailboxConnection(
                id=str(uuid4()),
                company_id=company_id,
                membership_id=membership_id,
                provider="gmail",
                display_email="owner@testfirm.example",
                scopes_json=["https://www.googleapis.com/auth/gmail.readonly"],
                encrypted_token_ref=token_blob,
                status=MailboxConnectionStatus.CONNECTED.value,
            )
            session.add(conn)
            session.flush()
            msg = MailboxMessageImport(
                id=str(uuid4()),
                company_id=company_id,
                mailbox_connection_id=conn.id,
                provider_message_id="gmsg-rot-1",
                subject="Resume Attached",
                occurred_at=datetime.now(UTC),
                attachment_count=1,
                status=MailboxImportStatus.UNMATCHED.value,
            )
            session.add(msg)
            session.commit()
            msg_id = msg.id

        preview_resp = client.get(f"/api/mailbox/messages/{msg_id}/preview", headers=headers)
        assert preview_resp.status_code == 200, preview_resp.text
        attachments = preview_resp.json()["attachments"]
        assert len(attachments) == 1
        att = attachments[0]
        assert att["filename"] == "Aishwarya Resume Pdf.pdf"
        assert att["downloadable"] is True
        assert att["preview_supported"] is True
        att_key = att["attachment_key"]
        assert att_key

        # Inline preview call (triggers fresh Gmail fetch with a NEW rotated attachmentId).
        inline_resp = client.get(
            f"/api/mailbox/messages/{msg_id}/attachments/{att_key}/content",
            headers=headers,
        )
        assert inline_resp.status_code == 200, inline_resp.text
        assert inline_resp.content == pdf_bytes
        assert "inline" in inline_resp.headers.get("content-disposition", "").lower()

        # Download call (triggers yet another rotated attachmentId).
        dl_resp = client.get(
            f"/api/mailbox/messages/{msg_id}/attachments/{att_key}/content?download=1",
            headers=headers,
        )
        assert dl_resp.status_code == 200, dl_resp.text
        assert dl_resp.content == pdf_bytes
        assert "attachment" in dl_resp.headers.get("content-disposition", "").lower()
        assert provider.fetch_count >= 3
    finally:
        set_gmail_provider_for_tests(None)
        get_settings.cache_clear()


class _StaticPollProvider:
    provider_key = "ecourtsindia"
    transport = object()

    def __init__(self, snapshots: list[ProviderCaseSnapshot]) -> None:
        self.snapshots = snapshots
        self._by_cnr = {snap.cnr_number: snap for snap in snapshots if snap.cnr_number}

    def get_case_by_cnr(self, *, cnr: str) -> ProviderCaseSnapshot:
        return self._by_cnr.get(cnr, self.snapshots[0])

    def search_cases(self, *, query: CaseSearchQuery) -> list[ProviderCaseSnapshot]:
        _ = query
        return list(self.snapshots)

    def refresh_cases(self, *, cnrs: list[str]) -> ProviderBulkRefreshResult:
        matched = [self._by_cnr[c] for c in cnrs if c in self._by_cnr]
        return ProviderBulkRefreshResult(snapshots=matched or list(self.snapshots))


def test_bug11_scheduled_poll_manual_lock_creates_suggestion_and_updates_unlocked(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """BUG-11: Scheduled poll updates unlocked/restricted matters and suggests on manual lock."""
    boot = bootstrap_company(client)
    headers = auth_headers(boot["access_token"])

    new_hearing = date.today() + timedelta(days=21)
    manual_hearing = date.today() + timedelta(days=7)

    unlocked_resp = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "matter_code": "BUG11-UNLOCK",
            "title": "Unlocked Restricted eCourts Sync Matter",
            "practice_area": "litigation",
            "forum_level": "high_court",
            "court_name": "Delhi High Court",
            "case_number": "WP(C) 11111/2026",
            "cnr_number": "DLHC010111112026",
            "status": "active",
        },
    )
    assert unlocked_resp.status_code == 200, unlocked_resp.text
    unlocked_id = unlocked_resp.json()["id"]

    # Mark unlocked matter restricted to verify system_poll=True still propagates eCourts updates.
    restrict_resp = client.post(
        f"/api/matters/{unlocked_id}/access/restricted",
        headers=headers,
        json={"restricted": True},
    )
    assert restrict_resp.status_code == 200, restrict_resp.text

    locked_resp = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "matter_code": "BUG11-LOCKED",
            "title": "Manually Locked eCourts Sync Matter",
            "practice_area": "litigation",
            "forum_level": "high_court",
            "court_name": "Delhi High Court",
            "case_number": "WP(C) 22222/2026",
            "cnr_number": "DLHC010222222026",
            "next_hearing_on": manual_hearing.isoformat(),
            "next_hearing_manual_lock": True,
            "status": "active",
        },
    )
    assert locked_resp.status_code == 200, locked_resp.text
    locked_id = locked_resp.json()["id"]

    monkeypatch.setenv("CASEOPS_CASE_TRACKING_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_PROVIDER", "ecourtsindia")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_BASE_URL", "https://provider.test")
    monkeypatch.setenv("CASEOPS_ECOURTSINDIA_API_TOKEN", "test-only")
    monkeypatch.setenv("CASEOPS_CASE_TRACKING_AUTO_LINK_LIMIT", "50")
    get_settings.cache_clear()

    try:
        with get_session_factory()() as session:
            support = session.scalar(
                select(CaseTrackingSupportMatrix).where(
                    CaseTrackingSupportMatrix.provider == "ecourtsindia",
                    CaseTrackingSupportMatrix.court == "*",
                )
            )
            if support is None:
                support = CaseTrackingSupportMatrix(
                    provider="ecourtsindia",
                    court="*",
                    bench_jurisdiction="All provider-published courts",
                    lookup_method="cnr_or_case_number",
                )
            support.legal_tos_status = "approved"
            support.enabled = True
            support.tenant_visible = True
            session.add(support)
            session.commit()

            snapshots = [
                ProviderCaseSnapshot(
                    provider="ecourtsindia",
                    cnr_number="DLHC010111112026",
                    case_number="WP(C) 11111/2026",
                    court_code="DLHC",
                    court_name="Delhi High Court",
                    case_title="State v. Unlocked Sample",
                    current_status="Pending",
                    next_hearing_on=new_hearing,
                    metadata={},
                ),
                ProviderCaseSnapshot(
                    provider="ecourtsindia",
                    cnr_number="DLHC010222222026",
                    case_number="WP(C) 22222/2026",
                    court_code="DLHC",
                    court_name="Delhi High Court",
                    case_title="State v. Locked Sample",
                    current_status="Pending",
                    next_hearing_on=new_hearing,
                    metadata={},
                ),
            ]
            poll_results = poll_tracked_cases(
                session,
                provider=_StaticPollProvider(snapshots),
                force=True,
            )
            assert len(poll_results) == 1
            assert poll_results[0].checked_count == 2
            session.commit()

        with get_session_factory()() as session:
            refreshed_unlocked = session.get(Matter, unlocked_id)
            refreshed_locked = session.get(Matter, locked_id)
            assert refreshed_unlocked is not None
            assert refreshed_locked is not None
            # Unlocked restricted matter auto-synced directly to the authoritative eCourts date.
            assert refreshed_unlocked.next_hearing_on == new_hearing
            # Manually locked matter preserved its override AND recorded a pending suggestion.
            assert refreshed_locked.next_hearing_on == manual_hearing
            suggestions = list(
                session.scalars(
                    select(MatterNextHearingSuggestion).where(
                        MatterNextHearingSuggestion.matter_id == locked_id,
                        MatterNextHearingSuggestion.status == "pending",
                    )
                )
            )
            assert len(suggestions) == 1
            assert suggestions[0].suggested_date == new_hearing
    finally:
        get_settings.cache_clear()
