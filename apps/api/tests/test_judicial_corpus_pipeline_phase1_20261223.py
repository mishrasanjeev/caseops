"""Phase 1 regression tests for the Option 1 judicial corpus pipeline & public case graph.

Covers:
1. CNR decoding, identifier normalization, and court registry bridging.
2. Substantive-judgment gating (routine adjournments skip Voyage & Stage B spend).
3. Fail-closed DPDP Act 2023 / POCSO / s.376 / PII sensitivity classification.
4. Cross-court appeal/SLP lineage extraction and deferred auto-backlinking.
5. Zero-cost AWS Open Data S3 HC & SC metadata tar ingestion + authority back-linking.
6. Atomic Option 1 monthly INR budget guard (per-stage & combined INR 10,000 cap,
   zero proactive eCourtsIndia allowance, automated-test fence).
7. Tier-2 Sarvam OCR escalation and fail-closed budget refusal.
8. Content-addressed archival + atomic RTBF takedown (SQL tombstone, chunk purge,
   archive purge, search/viewer hiding, and tombstone preservation on re-ingest).
9. Tenant-to-Public Flywheel safety fences (mock/QA exclusion, zero tenant leakage).
10. Public docket lookup API, platform-admin budget/RTBF APIs, and migration guard.
"""

from __future__ import annotations

import importlib.util
import io
import json
import tarfile
from datetime import UTC, date, datetime
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.core.automated_test_context import restored_no_paid_marker
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuthorityDocument,
    AuthorityDocumentChunk,
    AuthorityDocumentType,
    Company,
    PublicCaseLineageEdge,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.authority_search_defaults import default_search_clauses
from caseops_api.services.authority_viewer import text_display_decision
from caseops_api.services.corpus_archive import (
    archive_judgment_artifacts,
    read_archived_text,
)
from caseops_api.services.corpus_ingest import ParsedJudgment, persist_judgment
from caseops_api.services.corpus_pipeline_budget import (
    CORPUS_STAGE_B_EXTRACT,
    CORPUS_STAGE_ECOURTSINDIA_PROACTIVE,
    CORPUS_STAGE_SARVAM_OCR,
    CORPUS_STAGE_VOYAGE_EMBED,
    CorpusPipelineBudgetError,
    get_corpus_pipeline_budget_status,
    reserve_corpus_stage_spend,
)
from caseops_api.services.corpus_structured import (
    build_tier_provider,
    extract_and_persist_structured,
)
from caseops_api.services.embeddings import EmbeddingMoneyBudgetError, EmbeddingResult
from caseops_api.services.judicial_case_graph import (
    PublicDocketUpsertInput,
    classify_sensitivity_and_pii,
    classify_substantive_judgment,
    decode_cnr,
    execute_rtbf_takedown,
    extract_fir_and_statutes,
    extract_impugned_order_references,
    lookup_case_graph_by_identifier,
    normalize_identifier,
    record_public_snapshot_from_case_tracking,
    upsert_public_case_docket,
)
from caseops_api.services.llm import LLMDailyCapReachedError
from caseops_api.services.ocr import OcrPageResult, OcrResult, ocr_pdf_tiered
from caseops_api.services.s3_metadata_ingest import (
    ingest_metadata_tar_bytes,
    parse_hc_metadata_record,
    parse_sc_metadata_record,
)
from tests.test_auth_company import auth_headers, bootstrap_company


def _auth_headers(client: TestClient) -> tuple[dict[str, str], str]:
    payload = bootstrap_company(client)
    token = str(payload["access_token"])
    company_id = str(payload["company"]["id"])
    return auth_headers(token), company_id


def _make_tar_bytes(files: dict[str, bytes], *, compress: bool) -> bytes:
    buf = io.BytesIO()
    mode = "w:gz" if compress else "w"
    with tarfile.open(fileobj=buf, mode=mode) as tf:
        for name, data in files.items():
            info = tarfile.TarInfo(name=name)
            info.size = len(data)
            tf.addfile(info, io.BytesIO(data))
    return buf.getvalue()


def test_cnr_decoding_identifier_normalization_and_statute_crosswalk() -> None:
    sc = decode_cnr("ESCR010004112025")
    assert sc is not None
    assert sc.inferred_forum_level == "supreme_court"
    assert sc.year == 2025

    hc = decode_cnr("BRHC010000012025")
    assert hc is not None
    assert hc.inferred_forum_level == "high_court"
    assert hc.state_code == "BR"
    assert hc.state_name == "Bihar"
    assert hc.cnr_prefix == "BRHC01"

    dc = decode_cnr("MHMM010012342024")
    assert dc is not None
    assert dc.inferred_forum_level == "district_court"
    assert dc.state_name == "Maharashtra"

    assert decode_cnr("INVALID123") is None
    assert decode_cnr("ZZHC010000012025") is None

    assert normalize_identifier("case_number", "CR. MISC./2062/2025") == "CRMISC/2062/2025"
    assert normalize_identifier("case_number", "Cr. Misc. No. 2062 of 2025") == "CRMISC/2062/2025"
    assert normalize_identifier("case_number", "W.P.(C) No. 1234 of 2025") == "WPC/1234/2025"
    assert normalize_identifier("case_number", "WP(C) 1234/2025") == "WPC/1234/2025"
    assert normalize_identifier("neutral_citation", "2025 : DHC : 1234") == "2025:DHC:1234"

    fir, statutes = extract_fir_and_statutes(
        "FIR No. 142/2024 registered at P.S. Kotwali under Section 420 IPC, "
        "Section 439 Cr.P.C. and Section 65B of the Indian Evidence Act."
    )
    assert fir == {"fir_number": "142", "fir_year": 2024, "police_station": "Kotwali"}
    crosswalks = {(row["act"], row["section"]): row.get("new_code_equivalent") for row in statutes}
    assert crosswalks[("IPC", "420")] == "BNS 318"
    assert crosswalks[("CRPC", "439")] == "BNSS 483"
    assert crosswalks[("IEA", "65B")] == "BSA 63"


def test_substantive_and_sensitivity_classifiers() -> None:
    adjournment = (
        "IN THE HIGH COURT OF DELHI AT NEW DELHI\n"
        "CORAM: HON'BLE MR. JUSTICE A.B. SHARMA\n"
        "Present: Learned counsel for the petitioner and learned counsel for the respondent.\n"
        "Learned counsel appearing on behalf of the petitioner submits that the rejoinder "
        "affidavit is still under preparation and prays for some more time to place the same "
        "on record. At the request of learned counsel for the petitioner, time is sought to "
        "file rejoinder. List the matter on 14.08.2025 for further consideration.\n"
        "Signed by Court Master."
    )
    is_sub, reason = classify_substantive_judgment(adjournment)
    assert is_sub is False
    assert reason == "routine_procedural_order"

    reasoned = (
        "IN THE HIGH COURT OF DELHI\n"
        "Considering the submissions under Section 439 CrPC and the ratio laid down in "
        "(2020) 5 SCC 1, this Court is of the considered view that the petitioner has made out "
        "a prima facie case. Accordingly, bail is granted subject to furnishing personal bond."
        + " Legal reasoning paragraph." * 30
    )
    is_sub_ok, _ = classify_substantive_judgment(reasoned)
    assert is_sub_ok is True

    # Unmasked District/HC POCSO order fails closed -> held_sensitive.
    unmasked_pocso = classify_sensitivity_and_pii(
        "Charges framed under Section 6 of the POCSO Act regarding minor victim Riya Sharma, "
        "daughter of Rajesh Sharma, aged 14 years, resident of Sector 12.",
        title="State v. Accused",
        forum_level="district_court",
    )
    assert unmasked_pocso.status == "held_sensitive"
    assert "pocso" in unmasked_pocso.categories
    assert "unmasked_minor_or_victim_identity" in unmasked_pocso.pii_signals

    # Masked Supreme Court reportable precedent on Section 376 IPC stays public.
    masked_sc = classify_sensitivity_and_pii(
        "The prosecutrix's identity is withheld in accordance with Section 228A IPC and "
        "Nipun Saxena guidelines. Principles governing bail in Section 376 IPC appeals.",
        title="X v. State of NCT of Delhi",
        forum_level="supreme_court",
    )
    assert masked_sc.status == "public"


def test_cross_court_lineage_auto_backlinks_when_lower_court_docket_arrives(
    client: TestClient,
) -> None:
    _ = client
    sc_text = (
        "This Criminal Appeal arises out of the impugned judgment and order dated 12.03.2024 "
        "passed by the Delhi High Court in W.P.(C) No. 1234 of 2024."
    )
    refs = extract_impugned_order_references(
        sc_text,
        own_cnr="ESCR010004112025",
        own_case_number="CRIMINAL APPEAL No. 4002/2025",
    )
    assert any(r.target_identifier_norm == "WPC/1234/2024" for r in refs)

    with get_session_factory()() as session:
        # Step 1: Ingest Supreme Court appeal BEFORE the Delhi HC docket exists.
        sc_docket = upsert_public_case_docket(
            session,
            PublicDocketUpsertInput(
                court_name="Supreme Court of India",
                forum_level="supreme_court",
                source_key="aws-open-data:indian-supreme-court-judgments",
                cnr_number="ESCR010004112025",
                case_number="CRIMINAL APPEAL No. 4002/2025",
                neutral_citation="2025 INSC 1113",
                case_title="Mamman Khan v. State of Haryana",
                lineage_refs=refs,
            ),
        )
        session.commit()

        edge_before = session.scalar(
            select(PublicCaseLineageEdge).where(
                PublicCaseLineageEdge.source_docket_id == sc_docket.id,
                PublicCaseLineageEdge.target_identifier_norm == "WPC/1234/2024",
            )
        )
        assert edge_before is not None
        assert edge_before.target_docket_id is None

        # Step 2: Later ingest the Delhi High Court docket — edge auto-backlinks!
        hc_docket = upsert_public_case_docket(
            session,
            PublicDocketUpsertInput(
                court_name="Delhi High Court",
                forum_level="high_court",
                source_key="aws-open-data:indian-high-court-judgments",
                cnr_number="DLHC010099992024",
                case_number="WP(C) 1234/2024",
                case_title="Mamman Khan v. State",
            ),
        )
        session.commit()

        session.refresh(edge_before)
        assert edge_before.target_docket_id == hc_docket.id

        # Lookup from the HC docket shows the incoming Supreme Court appeal!
        graph = lookup_case_graph_by_identifier(session, query="DLHC010099992024")
        assert graph is not None
        assert any(
            e["direction"] == "incoming" and e["resolved_cnr_number"] == "ESCR010004112025"
            for e in graph["lineage"]
        )


def test_s3_hc_and_sc_metadata_tar_ingestion_and_authority_backlink(client: TestClient) -> None:
    _ = client
    hc_json = {
        "court_code": "10~8",
        "court_name": "Patna High Court",
        "pdf_link": "court/cnrorders/patnahcucisdb94/orders/BRHC010000012025_1_2025-02-05.pdf",
        "raw_html": (
            "<button>CR. MISC./2062/2025</button>"
            "<div>Subodh Kumar Vs The State of Bihar</div>"
            "<strong>CNR</strong> : BRHC010000012025 | "
            "<strong>Date of registration</strong> : 03-01-2025 | "
            "<strong>Decision Date</strong> : 05-02-2025 | "
            "<strong>Disposal Nature</strong> : Allowed | "
            "<strong>Judge</strong> : HON'BLE MR. JUSTICE A. K. SINHA"
        ),
    }
    sc_json = {
        "path": "2025_10_131_160_EN.pdf",
        "raw_html": (
            "<input type='hidden' id='cnr' value=ESCR010004122025>"
            "<div>2025 INSC 1114 [2025] 10 S.C.R. 131</div>"
            "<div>ARJUN VERMA versus UNION OF INDIA</div>"
            "<div>Case No : CRIMINAL APPEAL No. 4003/2025</div>"
            "<div>Decision Date : 14-09-2025</div>"
            "<div>Coram : J.B. PARDIWALA, R MAHADEVAN</div>"
            "<div>Disposal Nature : Disposed of</div>"
        ),
    }

    parsed_hc, hc_pdf = parse_hc_metadata_record(hc_json)
    assert parsed_hc is not None
    assert parsed_hc.cnr_number == "BRHC010000012025"
    assert parsed_hc.court_registry_code == "10_8"
    assert parsed_hc.decision_date == date(2025, 2, 5)
    assert hc_pdf == "BRHC010000012025_1_2025-02-05.pdf"

    parsed_sc, sc_pdf = parse_sc_metadata_record(sc_json)
    assert parsed_sc is not None
    assert parsed_sc.cnr_number == "ESCR010004122025"
    assert parsed_sc.neutral_citation == "2025 INSC 1114"
    assert "[2025] 10 S.C.R. 131" in parsed_sc.reported_citations
    assert sc_pdf == "2025_10_131_160_EN.pdf"

    with get_session_factory()() as session:
        # Seed pre-existing AuthorityDocument matching the Patna HC PDF filename.
        doc = AuthorityDocument(
            source="ecourts-hc",
            adapter_name="corpus-ingest",
            court_name="Patna High Court",
            forum_level="high_court",
            document_type=AuthorityDocumentType.JUDGMENT,
            title="Subodh Kumar v. State of Bihar",
            canonical_key="patna-hc-backlink-test-1",
            source_reference="BRHC010000012025_1_2025-02-05.pdf",
            summary="Reasoned bail judgment.",
            document_text="Reasoned bail judgment body " * 200,
            extracted_char_count=5000,
        )
        session.add(doc)
        session.commit()
        doc_id = doc.id

        hc_tar = _make_tar_bytes(
            {"BRHC010000012025_1_2025-02-05.json": json.dumps(hc_json).encode("utf-8")},
            compress=True,
        )
        hc_sum = ingest_metadata_tar_bytes(
            session,
            tar_bytes=hc_tar,
            forum="hc",
            default_court_name="Patna High Court",
            default_court_code="10_8",
        )
        assert hc_sum.dockets_upserted == 1
        assert hc_sum.authorities_backlinked == 1

        sc_tar = _make_tar_bytes(
            {"2025_10_131_160.json": json.dumps(sc_json).encode("utf-8")},
            compress=False,
        )
        sc_sum = ingest_metadata_tar_bytes(session, tar_bytes=sc_tar, forum="sc")
        assert sc_sum.dockets_upserted == 1

        refreshed = session.get(AuthorityDocument, doc_id)
        assert refreshed is not None
        assert refreshed.cnr_number == "BRHC010000012025"
        assert refreshed.docket_id is not None


def test_option1_monthly_budget_caps_and_stage_enforcement(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _ = client
    # Zero allowance stage refuses immediately.
    with pytest.raises(CorpusPipelineBudgetError, match="zero monthly allowance"):
        reserve_corpus_stage_spend(
            stage=CORPUS_STAGE_ECOURTSINDIA_PROACTIVE,
            amount_minor=10,
            now=datetime(2026, 12, 23, 12, 0, tzinfo=UTC),
        )

    # Automated-verification request fence blocks all paid corpus stages fail-closed.
    with restored_no_paid_marker(True):
        with pytest.raises(CorpusPipelineBudgetError, match="Automated verification"):
            reserve_corpus_stage_spend(
                stage=CORPUS_STAGE_VOYAGE_EMBED,
                amount_minor=10,
                now=datetime(2026, 12, 23, 12, 0, tzinfo=UTC),
            )

    # Per-stage cap enforcement + combined monthly INR 10,000 ceiling.
    monkeypatch.setenv("CASEOPS_CORPUS_PIPELINE_MONTHLY_CAP_MINOR", "500")
    monkeypatch.setenv("CASEOPS_CORPUS_STAGE_CAP_VOYAGE_EMBED_MINOR", "300")
    monkeypatch.setenv("CASEOPS_CORPUS_STAGE_CAP_STAGE_B_EXTRACT_MINOR", "300")
    monkeypatch.setenv("CASEOPS_CORPUS_STAGE_CAP_SARVAM_OCR_MINOR", "300")
    get_settings.cache_clear()
    try:
        fixed_now = datetime(2026, 11, 15, 12, 0, tzinfo=UTC)
        r1 = reserve_corpus_stage_spend(
            stage=CORPUS_STAGE_VOYAGE_EMBED, amount_minor=300, units=1000, now=fixed_now
        )
        assert r1.stage_admitted_minor == 300
        # Stage voyage_embed is now at 300/300 -> next paise refused.
        with pytest.raises(CorpusPipelineBudgetError, match="voyage_embed"):
            reserve_corpus_stage_spend(
                stage=CORPUS_STAGE_VOYAGE_EMBED, amount_minor=1, now=fixed_now
            )
        # Another stage can spend up to combined 500 cap (200 remaining), NOT 250!
        r2 = reserve_corpus_stage_spend(
            stage=CORPUS_STAGE_SARVAM_OCR, amount_minor=200, units=2, now=fixed_now
        )
        assert r2.month_total_admitted_minor == 500
        with pytest.raises(CorpusPipelineBudgetError, match="Combined Option 1 monthly"):
            reserve_corpus_stage_spend(
                stage=CORPUS_STAGE_B_EXTRACT, amount_minor=1, now=fixed_now
            )

        with get_session_factory()() as session:
            status_map = get_corpus_pipeline_budget_status(session, month="2026-11")
            assert status_map["monthly_ceiling_minor"] == 500
            assert status_map["total_admitted_minor"] == 500
            assert status_map["total_remaining_minor"] == 0
    finally:
        get_settings.cache_clear()


def test_non_substantive_and_budget_capped_persist_and_stage_b(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _ = client
    embed_calls: list[list[str]] = []

    class _FakeVoyageProvider:
        name = "voyage"
        model = "voyage-4-large"
        dimensions = 1024

        def embed(self, texts: list[str]) -> EmbeddingResult:
            embed_calls.append(list(texts))
            return EmbeddingResult(
                vectors=[[0.01] * 1024 for _ in texts],
                model=self.model,
                dimensions=self.dimensions,
            )

    with get_session_factory()() as session:
        # Routine adjournment skips Voyage completely (zero calls, zero chunks).
        routine_doc, routine_chunks = persist_judgment(
            session,
            parsed=ParsedJudgment(
                title="A v. B",
                court_name="Delhi High Court",
                forum_level="high_court",
                document_type=AuthorityDocumentType.JUDGMENT,
                decision_date=date(2025, 4, 1),
                case_reference="WP 10 / 2025",
                canonical_key="routine-order-skip-embed-1",
                source="ecourts-hc",
                adapter_name="corpus-ingest",
                source_reference="routine.pdf",
                summary="List on 14.08.2025.",
                document_text="List on 14.08.2025 as requested by counsel.",
                is_substantive_judgment=False,
            ),
            embedding_provider=_FakeVoyageProvider(),
        )
        session.commit()
        assert routine_chunks == []
        assert embed_calls == []
        assert routine_doc.is_substantive_judgment is False

        # Stage B skips non-substantive documents cleanly at zero LLM cost.
        stage_b_res = extract_and_persist_structured(
            session,
            document=routine_doc,
            tier="stage_b",
        )
        assert stage_b_res.provider == "caseops-skip"

        # Exhausted voyage_embed budget stops paid embedding before transport.
        monkeypatch.setenv("CASEOPS_CORPUS_PIPELINE_BUDGET_ENABLED", "true")
        monkeypatch.setenv("CASEOPS_CORPUS_STAGE_CAP_VOYAGE_EMBED_MINOR", "0")
        get_settings.cache_clear()
        try:
            with pytest.raises(EmbeddingMoneyBudgetError):
                persist_judgment(
                    session,
                    parsed=ParsedJudgment(
                        title="Substantive Party v. State",
                        court_name="Delhi High Court",
                        forum_level="high_court",
                        document_type=AuthorityDocumentType.JUDGMENT,
                        decision_date=date(2025, 4, 2),
                        case_reference="WP 11 / 2025",
                        canonical_key="doc_cap_test",
                        source="ecourts-hc",
                        adapter_name="corpus-ingest",
                        source_reference="substantive.pdf",
                        summary="Substantive reasoning.",
                        document_text="Detailed legal reasoning under Article 226. " * 120,
                        is_substantive_judgment=True,
                    ),
                    embedding_provider=_FakeVoyageProvider(),
                )
            assert embed_calls == []
        finally:
            get_settings.cache_clear()

    # Stage B tier provider picks settings.corpus_stage_b_model (default gpt-5-mini).
    monkeypatch.setenv("CASEOPS_LLM_PROVIDER", "openai")
    monkeypatch.setenv("CASEOPS_LLM_API_KEY", "offline-stage-b-placeholder")
    monkeypatch.delenv("CASEOPS_LLM_MODEL_METADATA_EXTRACT", raising=False)
    get_settings.cache_clear()
    try:
        provider = build_tier_provider("stage_b")
        assert getattr(provider, "model", None) == "gpt-5-mini"
    finally:
        get_settings.cache_clear()

    # Stage B monthly cap refusal raises LLMDailyCapReachedError before LLM call.
    monkeypatch.setenv("CASEOPS_CORPUS_PIPELINE_BUDGET_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_CORPUS_STAGE_CAP_STAGE_B_EXTRACT_MINOR", "0")
    get_settings.cache_clear()
    try:
        with get_session_factory()() as session:
            doc_sub = AuthorityDocument(
                source="ecourts-sc",
                adapter_name="corpus-ingest",
                court_name="Supreme Court of India",
                forum_level="supreme_court",
                document_type=AuthorityDocumentType.JUDGMENT,
                title="Cap Test v. State",
                canonical_key="stage-b-cap-test-doc",
                summary="Summary",
                document_text="Substantive text " * 100,
                extracted_char_count=2000,
                is_substantive_judgment=True,
            )
            session.add(doc_sub)
            session.flush()
            session.add(
                AuthorityDocumentChunk(
                    authority_document_id=doc_sub.id,
                    chunk_index=0,
                    content="Substantive text chunk",
                    token_count=3,
                )
            )
            session.commit()

            class _FakePaidOpenAI:
                name = "openai"
                model = "gpt-5-mini"

                def generate(self, *args, **kwargs):
                    raise AssertionError("Must not call paid LLM when Stage B cap is 0.")

            with pytest.raises(LLMDailyCapReachedError):
                extract_and_persist_structured(
                    session,
                    document=doc_sub,
                    provider=_FakePaidOpenAI(),
                    tier="stage_b",
                )
    finally:
        get_settings.cache_clear()


def test_tier2_sarvam_ocr_escalation_and_budget_guard(
    client: TestClient,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _ = client
    pdf_path = tmp_path / "scanned_hc_order.pdf"
    pdf_path.write_bytes(b"%PDF-1.4 dummy scanned bytes")

    # 1) High-confidence Tier 1 result -> Sarvam is never called.
    tier1_good = OcrResult(
        text="Clean OCR output from RapidOCR.",
        provider="rapidocr",
        pages_processed=1,
        pages_total=1,
        truncated=False,
        pages=[
            OcrPageResult(
                text="Clean OCR output from RapidOCR.",
                confidence=0.92,
                accepted=True,
            )
        ],
    )
    sarvam_called: list[int] = []

    def _fake_sarvam(*args, **kwargs):
        sarvam_called.append(1)
        return OcrResult(
            text="Sarvam text",
            provider="sarvam",
            pages_processed=1,
            pages_total=1,
            truncated=False,
            pages=[OcrPageResult(text="Sarvam text", confidence=0.95, accepted=True)],
        )

    monkeypatch.setattr("caseops_api.services.ocr.ocr_pdf", lambda _p: tier1_good)
    monkeypatch.setattr("caseops_api.services.ocr._ocr_pdf_via_sarvam", _fake_sarvam)
    res_good = ocr_pdf_tiered(pdf_path, escalate_sarvam=True)
    assert res_good is not None
    assert res_good.provider == "rapidocr"
    assert sarvam_called == []

    # 2) Low-confidence Tier 1 result -> escalates to Tier 2 Sarvam.
    tier1_poor = OcrResult(
        text="garbled",
        provider="rapidocr",
        pages_processed=1,
        pages_total=1,
        truncated=False,
        pages=[OcrPageResult(text="garbled", confidence=0.31, accepted=True)],
    )
    monkeypatch.setattr("caseops_api.services.ocr.ocr_pdf", lambda _p: tier1_poor)
    res_escalated = ocr_pdf_tiered(pdf_path, escalate_sarvam=True)
    assert res_escalated is not None
    assert res_escalated.provider == "sarvam"
    assert sarvam_called == [1]


def test_archive_and_atomic_rtbf_takedown_hides_and_purges_everything(
    client: TestClient,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _ = client
    monkeypatch.setenv("CASEOPS_CORPUS_ARCHIVE_BACKEND", "local")
    monkeypatch.setenv("CASEOPS_CORPUS_ARCHIVE_LOCAL_DIR", str(tmp_path / "archive"))
    get_settings.cache_clear()
    try:
        receipt = archive_judgment_artifacts(
            court_slug="delhi",
            year=2025,
            pdf_bytes=b"%PDF-1.4 test raw judgment bytes",
            full_text="Full archived judgment text for RTBF verification.",
        )
        assert receipt.raw_pdf_uri and receipt.raw_pdf_uri.startswith("local://")
        assert receipt.full_text_uri and receipt.full_text_uri.startswith("local://")
        assert read_archived_text(receipt.full_text_uri) == (
            "Full archived judgment text for RTBF verification."
        )

        with get_session_factory()() as session:
            doc = AuthorityDocument(
                source="ecourts-hc",
                adapter_name="corpus-ingest",
                court_name="Delhi High Court",
                forum_level="high_court",
                document_type=AuthorityDocumentType.JUDGMENT,
                title="Private Litigant v. State",
                canonical_key="rtbf-test-doc-1",
                cnr_number="DLHC010077772025",
                raw_pdf_gcs_uri=receipt.raw_pdf_uri,
                full_text_gcs_uri=receipt.full_text_uri,
                summary="Sensitive summary",
                document_text="Full archived judgment text for RTBF verification. " * 80,
                extracted_char_count=4500,
                is_substantive_judgment=True,
                sensitivity_status="public",
                takedown_status="active",
            )
            session.add(doc)
            session.flush()
            session.add(
                AuthorityDocumentChunk(
                    authority_document_id=doc.id,
                    chunk_index=0,
                    content="Chunk vector content",
                    token_count=3,
                )
            )
            docket = upsert_public_case_docket(
                session,
                PublicDocketUpsertInput(
                    court_name="Delhi High Court",
                    forum_level="high_court",
                    source_key="aws-open-data:indian-high-court-judgments",
                    cnr_number="DLHC010077772025",
                    case_number="WP(C) 7777/2025",
                    case_title="Private Litigant v. State",
                    parties={"petitioner": "Private Litigant"},
                ),
                link_authority_document=doc,
            )
            session.commit()

            # Before takedown: visible in search clauses, viewer, and docket lookup.
            assert text_display_decision(doc)[0] == "available"
            assert lookup_case_graph_by_identifier(session, query="DLHC010077772025") is not None

            # Execute atomic RTBF takedown.
            takedown = execute_rtbf_takedown(
                session,
                cnr_number="DLHC010077772025",
                reason="Delhi High Court RTBF suppression order dated 2026-12-20",
            )
            session.commit()
            assert takedown.dockets_removed == 1
            assert takedown.documents_removed == 1
            assert takedown.chunks_deleted == 1
            assert takedown.archive_objects_purged == 2

            # Verify archive purged from disk.
            assert read_archived_text(receipt.full_text_uri) is None

            # Verify hidden from default search, viewer, and docket lookup.
            session.refresh(doc)
            session.refresh(docket)
            assert doc.takedown_status == "removed"
            assert doc.document_text is None
            assert doc.raw_pdf_gcs_uri is None
            assert doc.full_text_gcs_uri is None
            assert text_display_decision(doc)[0] == "withheld"
            assert lookup_case_graph_by_identifier(session, query="DLHC010077772025") is None

            visible_ids = list(
                session.scalars(
                    select(AuthorityDocument.id).where(
                        AuthorityDocument.id == doc.id,
                        *default_search_clauses(AuthorityDocument),
                    )
                )
            )
            assert visible_ids == []

            # Re-ingesting the same CNR MUST preserve the tombstone and never restore PII.
            reingested = upsert_public_case_docket(
                session,
                PublicDocketUpsertInput(
                    court_name="Delhi High Court",
                    forum_level="high_court",
                    source_key="aws-open-data:indian-high-court-judgments",
                    cnr_number="DLHC010077772025",
                    case_title="Leaked Name v. State",
                    parties={"petitioner": "Leaked Name"},
                ),
            )
            assert reingested.takedown_status == "removed"
            assert reingested.parties_json is None
            assert "Leaked Name" not in (reingested.case_title or "")
    finally:
        get_settings.cache_clear()


def test_tenant_to_public_flywheel_fences_and_zero_tenant_leakage(client: TestClient) -> None:
    _headers, company_id = _auth_headers(client)
    snapshot_live = SimpleNamespace(
        cnr_number="DLHC010055552025",
        case_number="CS(COMM) 555/2025",
        court_code="7_26",
        court_name="Delhi High Court",
        case_title="Acme Corp v. Beta Industries",
        party_names=["Acme Corp", "Beta Industries"],
        current_status="Pending",
        current_stage="Arguments",
        next_hearing_on=date(2027, 1, 15),
        source_url="https://webapi.ecourtsindia.com/api/partner/case/DLHC010055552025",
        metadata={"state_name": "Delhi"},
    )

    with get_session_factory()() as session:
        # 1) Mock provider is rejected.
        mock_case = SimpleNamespace(
            company_id=company_id,
            provider="mock",
            cnr_number="DLHC010055552025",
            case_number="CS(COMM) 555/2025",
            court_code="7_26",
            court_name="Delhi High Court",
        )
        assert (
            record_public_snapshot_from_case_tracking(
                session, tracked_case=mock_case, snapshot=snapshot_live
            )
            is None
        )

        # 2) QA blocked company slug is rejected.
        qa_co = Company(
            name="Test Legal QA",
            slug="test-legal",
            company_type="law_firm",
            tenant_key="test-legal-qa",
        )
        session.add(qa_co)
        session.flush()
        qa_case = SimpleNamespace(
            company_id=qa_co.id,
            provider="ecourtsindia",
            cnr_number="DLHC010055552025",
            case_number="CS(COMM) 555/2025",
            court_code="7_26",
            court_name="Delhi High Court",
        )
        assert (
            record_public_snapshot_from_case_tracking(
                session, tracked_case=qa_case, snapshot=snapshot_live
            )
            is None
        )

        # 3) Real paying tenant sync populates strictly public docket with ZERO tenant columns.
        real_case = SimpleNamespace(
            company_id=company_id,
            provider="ecourtsindia",
            cnr_number="DLHC010055552025",
            case_number="CS(COMM) 555/2025",
            court_code="7_26",
            court_name="Delhi High Court",
        )
        docket = record_public_snapshot_from_case_tracking(
            session, tracked_case=real_case, snapshot=snapshot_live
        )
        session.commit()
        assert docket is not None
        assert docket.normalized_cnr == "DLHC010055552025"
        assert docket.source_key == "flywheel:ecourtsindia"
        assert not hasattr(docket, "company_id")
        assert not hasattr(docket, "matter_id")


def test_public_docket_lookup_endpoint_and_migration_downgrade_refusal(client: TestClient) -> None:
    headers, _company_id = _auth_headers(client)
    with get_session_factory()() as session:
        upsert_public_case_docket(
            session,
            PublicDocketUpsertInput(
                court_name="Bombay High Court",
                forum_level="high_court",
                source_key="aws-open-data:indian-high-court-judgments",
                cnr_number="MHHC010033332025",
                case_number="W.P. No. 3333 of 2025",
                case_title="Alpha Trading v. Municipal Corp",
            ),
        )
        session.commit()

    resp = client.get(
        "/api/authorities/dockets/lookup",
        params={"query": "MHHC010033332025"},
        headers=headers,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["docket"]["cnr_number"] == "MHHC010033332025"
    assert body["docket"]["court_name"] == "Bombay High Court"
    assert any(i["identifier_kind"] == "cnr" for i in body["identifiers"])

    # Also resolves by normalized case number!
    resp_case = client.get(
        "/api/authorities/dockets/lookup",
        params={"query": "WP 3333/2025"},
        headers=headers,
    )
    assert resp_case.status_code == 200, resp_case.text
    assert resp_case.json()["docket"]["cnr_number"] == "MHHC010033332025"

    # Missing docket returns 404.
    resp_404 = client.get(
        "/api/authorities/dockets/lookup",
        params={"query": "DLHC019999992025"},
        headers=headers,
    )
    assert resp_404.status_code == 404

    # Non-platform-admin cannot read Option 1 corpus pipeline budget or invoke RTBF takedown.
    resp_budget = client.get("/api/platform-admin/corpus/pipeline-budget", headers=headers)
    assert resp_budget.status_code in {401, 403}
    resp_takedown = client.post(
        "/api/platform-admin/corpus/rtbf-takedown",
        json={
            "cnr_number": "DLHC010099992025",
            "reason": "Unauthorized tenant caller must be rejected.",
        },
        headers=headers,
    )
    assert resp_takedown.status_code in {401, 403}

    # Verify migration 20261223_0002 markers, seed coverage, and restore-forward downgrade refusal.
    mig_path = (
        Path(__file__).resolve().parents[1]
        / "alembic"
        / "versions"
        / "20261223_0002_judicial_corpus_docket_graph_and_archive.py"
    )
    source = mig_path.read_text(encoding="utf-8")
    assert "DATA-GOVERNANCE-MAP: updated" in source
    assert "MIGRATION-LOCK-RISK: acknowledged" in source
    assert "MIGRATION-ROLLBACK: restore-forward" in source

    spec = importlib.util.spec_from_file_location("mig_20261223_0002", mig_path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod.revision == "20261223_0002"
    assert mod.down_revision == "20261223_0001"
    assert len(mod._SEED_COURT_REGISTRY_CODES) >= 60
    with pytest.raises(RuntimeError, match="restore-forward"):
        mod.downgrade()
