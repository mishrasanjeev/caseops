"""Targeted regression tests for Bugs 6 Research, Citation Quality & Shepard's Colour Coding.

Covers:
- Shepard's Citation Colour Coding Rules (all 8 categories, mixed treatment,
  court/bench hierarchy separation, proposition/paragraph scope, statutory
  provision scope, Grey "Not checked" default)
- BUG-080: Research Answer citation retry pass on uncited key_points/paragraphs
- BUG-081: Research Answer in-app viewer link for readable judgments
- BUG-082: Labour termination query planning (no false Section 138 demand notice),
  Industrial Disputes Act 1947 seed data & focus resolution
- BUG-084: Complete judgment snippets (abbreviation-safe, newline reflow, sentence boundaries)
- BUG-085: Intelligent Review accepts CaseOps-indexed ecourts-hc/ecourts-sc judgments
  while failing closed on unregistered or rejected sources
- BUG-087: All Languages & individual Indian language filtering + Unicode tokenization/OCR
"""
from __future__ import annotations

import hashlib
import json
import uuid
from datetime import UTC, date, datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from caseops_api.db.models import (
    AuthorityCitationTreatment,
    AuthorityDocument,
    AuthorityDocumentChunk,
    AuthorityDocumentType,
    AuthorityResearchReport,
    AuthorityResearchReportSource,
    MatterForumLevel,
    Statute,
    StatuteSection,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services import research_answers as research_service
from caseops_api.services.authorities import _build_contextual_query_plan
from caseops_api.services.authority_treatments import (
    compute_search_result_treatment_signals,
    summarize_treatments,
)
from caseops_api.services.citation_treatment import (
    classify_citation_treatment,
    signal_color_for_treatment,
    summarize_signal_colors,
    treatment_label_for_code,
)
from caseops_api.services.llm import LLMCompletion
from caseops_api.services.retrieval import (
    RetrievalCandidate,
    _split_sentences,
    _tokenize,
    is_low_quality_ocr_text,
    rank_candidates,
)
from tests.authority_fixtures import ORDINARY_JUDGMENT_CHARS
from tests.test_auth_company import auth_headers, bootstrap_company

SEED_STATUTES_PATH = (
    Path(__file__).resolve().parents[1]
    / "src"
    / "caseops_api"
    / "scripts"
    / "seed_data"
    / "statutes.json"
)


def _seed_doc(
    *,
    title: str,
    court_name: str = "High Court of Delhi",
    forum_level: str = MatterForumLevel.HIGH_COURT.value,
    source: str = "ecourts-hc",
    source_reference: str | None = "DLHC010459842019_1_2023-02-14.pdf",
    canonical_url: str | None = None,
    document_text: str = "Complete legal judgment text discussing notice and termination.",
    summary: str = "Judgment summary.",
    language: str | None = "en",
    neutral_citation: str | None = None,
    case_reference: str | None = None,
    bench_name: str | None = "Justice A. Sharma",
    judges: list[str] | None = None,
    sections_cited: list[str] | None = None,
    legal_review_status: str = "unreviewed",
    source_access_state: str = "available",
    decision_date: date = date(2024, 6, 15),
    chars: int = ORDINARY_JUDGMENT_CHARS,
) -> str:
    suffix = uuid.uuid4().hex[:10]
    digest = hashlib.sha256(f"{title}-{suffix}".encode()).hexdigest()
    with get_session_factory()() as session:
        doc = AuthorityDocument(
            source=source,
            adapter_name="bugs6-test",
            court_name=court_name,
            forum_level=forum_level,
            document_type=AuthorityDocumentType.JUDGMENT.value,
            title=title,
            case_reference=case_reference or f"W.P.(C) {suffix[:4]}/2024",
            neutral_citation=neutral_citation,
            bench_name=bench_name,
            judges_json=json.dumps(judges) if judges is not None else None,
            sections_cited_json=json.dumps(sections_cited or []),
            decision_date=decision_date,
            canonical_key=f"bugs6-{suffix}",
            source_reference=source_reference,
            canonical_url=canonical_url,
            content_hash=digest,
            source_version="corpus-v1",
            retrieved_at=datetime.now(UTC),
            source_access_state=source_access_state,
            legal_review_status=legal_review_status,
            summary=summary,
            document_text=document_text,
            extracted_char_count=chars,
            language=language,
            ingested_at=datetime.now(UTC),
        )
        doc.chunks = [
            AuthorityDocumentChunk(
                chunk_index=0,
                content=document_text,
                token_count=max(10, len(document_text.split())),
            )
        ]
        session.add(doc)
        session.commit()
        return doc.id


def _insert_citation_row(
    *,
    source_id: str,
    cited_id: str,
    citation_text: str,
    treatment: AuthorityCitationTreatment,
    proposition_text: str | None = None,
    paragraph_ref: str | None = None,
    statute_section_id: str | None = None,
    statutory_outcome: str | None = None,
    confidence: float = 0.85,
) -> None:
    with get_session_factory()() as session:
        session.execute(
            text(
                "INSERT INTO authority_citations "
                "(id, source_authority_document_id, cited_authority_document_id, "
                " citation_text, normalized_reference, treatment, "
                " treatment_evidence_text, treatment_confidence, "
                " treatment_classified_at, proposition_text, paragraph_ref, "
                " statute_section_id, statutory_outcome, created_at) "
                "VALUES (:id, :src, :cited, :ctext, :norm, :t, :ev, :conf, "
                " CURRENT_TIMESTAMP, :prop, :para, :sec_id, :stat_out, CURRENT_TIMESTAMP)"
            ),
            {
                "id": str(uuid.uuid4()),
                "src": source_id,
                "cited": cited_id,
                "ctext": citation_text,
                "norm": f"{citation_text.lower()}-{uuid.uuid4().hex[:6]}",
                "t": treatment.value,
                "ev": f"The bench {treatment.value} {citation_text} on this point.",
                "conf": confidence,
                "prop": proposition_text,
                "para": paragraph_ref,
                "sec_id": statute_section_id,
                "stat_out": statutory_outcome,
            },
        )
        session.commit()


# --------------------------------------------------------------------------- #
# Shepard's Citation Colour Coding Rules
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize(
    ("passage", "citation", "expected_treatment", "expected_color", "expected_label"),
    [
        (
            "The ruling in (2015) 4 SCC 10 stands superseded by the 2020 amendment.",
            "(2015) 4 SCC 10",
            AuthorityCitationTreatment.SUPERSEDED,
            "red",
            "Superseded",
        ),
        (
            "The notification in (2016) 2 SCC 50 stands revoked by later order.",
            "(2016) 2 SCC 50",
            AuthorityCitationTreatment.REVOKED,
            "red",
            "Revoked",
        ),
        (
            "The old doctrine in (1998) 1 SCC 12 is rendered obsolete.",
            "(1998) 1 SCC 12",
            AuthorityCitationTreatment.OBSOLETE,
            "red",
            "Obsolete",
        ),
        (
            "The direction in (2014) 5 SCC 80 stands rescinded.",
            "(2014) 5 SCC 80",
            AuthorityCitationTreatment.RESCINDED,
            "red",
            "Rescinded",
        ),
        (
            "The Bench questioned the validity of (2017) 3 SCC 99 and referred to a larger bench.",
            "(2017) 3 SCC 99",
            AuthorityCitationTreatment.QUESTIONED,
            "orange",
            "Questioned",
        ),
        (
            "The holding in (2018) 2 SCC 40 is limited to its own facts.",
            "(2018) 2 SCC 40",
            AuthorityCitationTreatment.LIMITED,
            "yellow",
            "Limited",
        ),
        (
            "The High Court criticised the approach in (2019) 1 SCC 70.",
            "(2019) 1 SCC 70",
            AuthorityCitationTreatment.CRITICISED,
            "yellow",
            "Criticised",
        ),
        (
            "The interim order in (2020) 4 SCC 15 stands modified to this extent.",
            "(2020) 4 SCC 15",
            AuthorityCitationTreatment.MODIFIED,
            "yellow",
            "Modified",
        ),
        (
            "The computation in (2021) 3 SCC 18 stands corrected.",
            "(2021) 3 SCC 18",
            AuthorityCitationTreatment.CORRECTED,
            "yellow",
            "Corrected",
        ),
        (
            "The Constitution Bench affirmed the decree in (2012) 6 SCC 200.",
            "(2012) 6 SCC 200",
            AuthorityCitationTreatment.AFFIRMED,
            "green",
            "Affirmed",
        ),
        (
            "The Supreme Court approved the principle in (2013) 8 SCC 300.",
            "(2013) 8 SCC 300",
            AuthorityCitationTreatment.APPROVED,
            "green",
            "Approved",
        ),
        (
            "The Bench explained the scope of (2011) 9 SCC 400 in detail.",
            "(2011) 9 SCC 400",
            AuthorityCitationTreatment.EXPLAINED,
            "blue_a",
            "Explained",
        ),
        (
            "Counsel cited only (2009) 2 SCC 11 without further discussion.",
            "(2009) 2 SCC 11",
            AuthorityCitationTreatment.CITED_ONLY,
            "blue_i",
            "Cited only",
        ),
    ],
)
def test_shepards_classifier_covers_all_categories(
    passage: str,
    citation: str,
    expected_treatment: AuthorityCitationTreatment,
    expected_color: str,
    expected_label: str,
) -> None:
    res = classify_citation_treatment(passage, citation)
    assert res.treatment == expected_treatment
    assert signal_color_for_treatment(res.treatment.value) == expected_color
    assert treatment_label_for_code(res.treatment.value) == expected_label


def test_shepards_mixed_signals_never_cancel_each_other() -> None:
    color, label, is_mixed, present, _ = summarize_signal_colors(
        {"overruled": 1, "followed": 3}
    )
    assert color == "mixed"
    assert label == "Mixed treatment"
    assert is_mixed is True
    assert present == ["red", "green"]

    # Zero citations => CaseOps Grey ("Not checked"), never Green.
    empty_color, empty_label, empty_mixed, empty_present, _ = summarize_signal_colors({})
    assert empty_color == "grey"
    assert empty_label == "Not checked"
    assert empty_mixed is False
    assert empty_present == []


def test_shepards_treatment_endpoint_returns_mixed_hierarchy_proposition_and_statute(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    target_id = _seed_doc(
        title="Workmen of Metro Industries v. Metro Industries Ltd.",
        court_name="Supreme Court of India",
        forum_level=MatterForumLevel.SUPREME_COURT.value,
        neutral_citation="2020 INSC 500",
    )
    overruling_sc = _seed_doc(
        title="Five-Judge Bench Decision v. Union of India",
        court_name="Supreme Court of India",
        forum_level=MatterForumLevel.SUPREME_COURT.value,
        neutral_citation="2025 INSC 101",
        judges=["CJI A. Khan", "J. B. Rao", "J. C. Sen", "J. D. Verma", "J. E. Nair"],
        decision_date=date(2025, 3, 10),
    )
    following_hc = _seed_doc(
        title="State Workers Union v. Apex Mills",
        court_name="High Court of Delhi",
        forum_level=MatterForumLevel.HIGH_COURT.value,
        neutral_citation="2024:DHC:900",
        judges=["J. R. Mehta", "J. S. Iyer"],
        decision_date=date(2024, 8, 20),
    )

    with get_session_factory()() as session:
        statute = session.get(Statute, "industrial-disputes-1947")
        if statute is None:
            statute = Statute(
                id="industrial-disputes-1947",
                short_name="ID Act",
                long_name="Industrial Disputes Act, 1947",
                enacted_year=1947,
            )
            session.add(statute)
            session.flush()
        sec = StatuteSection(
            statute_id="industrial-disputes-1947",
            section_number="Section 25F",
            section_label="Conditions precedent to retrenchment",
            ordinal=25,
        )
        session.add(sec)
        session.commit()
        sec_id = sec.id

    _insert_citation_row(
        source_id=overruling_sc,
        cited_id=target_id,
        citation_text="2020 INSC 500",
        treatment=AuthorityCitationTreatment.OVERRULED,
        proposition_text="Calculation of interest on back wages",
        paragraph_ref="14",
        statute_section_id=sec_id,
        statutory_outcome="read_down",
    )
    _insert_citation_row(
        source_id=following_hc,
        cited_id=target_id,
        citation_text="2020 INSC 500",
        treatment=AuthorityCitationTreatment.FOLLOWED,
        proposition_text="Mandatory notice pay before retrenchment",
        paragraph_ref="9",
    )

    resp = client.get(
        f"/api/authorities/{target_id}/treatments",
        headers=auth_headers(token),
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["signal_color"] == "mixed"
    assert body["signal_label"] == "Mixed treatment"
    assert body["is_mixed"] is True
    assert body["present_colors"] == ["red", "green"]
    assert body["total_incoming"] == 2
    assert body["adverse_count"] == 1

    # Court hierarchy and bench strength are exposed separately from treatment colour.
    overruled_bucket = next(b for b in body["buckets"] if b["treatment"] == "overruled")
    assert overruled_bucket["signal_color"] == "red"
    sample = overruled_bucket["samples"][0]
    assert sample["citing_forum_level"] == "supreme_court"
    assert sample["citing_court_name"] == "Supreme Court of India"
    assert sample["citing_bench_strength"] == 5

    # Proposition-level scoping keeps para 14 red and para 9 green separately.
    props = {p["paragraph_ref"]: p for p in body["proposition_treatments"]}
    assert props["14"]["signal_color"] == "red"
    assert props["9"]["signal_color"] == "green"

    # Statutory scoping stays attached to Section 25F only.
    assert len(body["statutory_treatments"]) == 1
    stat_out = body["statutory_treatments"][0]
    assert stat_out["section_number"] == "Section 25F"
    assert stat_out["statutory_outcome"] == "read_down"
    assert stat_out["signal_color"] == "yellow"

    # Bulk search signals also return grey ("Not checked") for an uncited doc.
    uncited_id = _seed_doc(title="Uncited Clean Authority")
    with get_session_factory()() as session:
        signals = compute_search_result_treatment_signals(session, [target_id, uncited_id])
    assert signals[target_id].signal_color == "mixed"
    assert signals[uncited_id].signal_color == "grey"
    assert signals[uncited_id].signal_label == "Not checked"

    # Direct summarize_treatments on uncited doc returns grey.
    with get_session_factory()() as session:
        empty_summary = summarize_treatments(session, uncited_id)
    assert empty_summary.signal_color == "grey"
    assert empty_summary.signal_label == "Not checked"


# --------------------------------------------------------------------------- #
# BUG-082: Indian labour law termination / notice period accuracy
# --------------------------------------------------------------------------- #


def test_bug082_labour_termination_query_does_not_trigger_section_138_demand_notice() -> None:
    query = (
        "Can an employer terminate an employee without prior notice or payment of "
        "notice period under Indian labour laws? What are the remedies available?"
    )
    plan = _build_contextual_query_plan(query)
    joined_facts = " ".join(plan.key_facts).lower()
    joined_sections = " ".join(plan.statutes_or_sections).lower()
    assert "statutory demand notice" not in joined_facts
    assert "section 138" not in joined_sections
    assert "negotiable instruments" not in joined_sections
    assert "section 25f industrial disputes act, 1947" in joined_sections
    assert "section 2a industrial disputes act, 1947" in joined_sections
    assert "section 11a industrial disputes act, 1947" in joined_sections

    # Cheque dishonour queries STILL retain Section 138 demand notice planning.
    cheque_plan = _build_contextual_query_plan(
        "Cheque bounced for insufficient funds and notice was sent after 35 days"
    )
    assert "statutory demand notice" in [item.lower() for item in cheque_plan.key_facts]
    assert any("138" in s for s in cheque_plan.statutes_or_sections)


def test_bug082_statutes_seed_includes_industrial_disputes_act_1947() -> None:
    catalog = json.loads(SEED_STATUTES_PATH.read_text(encoding="utf-8"))
    id_acts = [item for item in catalog if item["id"] == "industrial-disputes-1947"]
    assert len(id_acts) == 1
    id_act = id_acts[0]
    assert id_act["long_name"] == "Industrial Disputes Act, 1947"
    sections = {s["section_number"]: s["section_text"] for s in id_act["sections"]}
    expected = {
        "Section 2(oo)",
        "Section 2(s)",
        "Section 2A",
        "Section 25B",
        "Section 25F",
        "Section 25G",
        "Section 10",
        "Section 11A",
    }
    assert expected <= set(sections)
    for sec_num in expected:
        assert sections[sec_num] and len(sections[sec_num]) > 60


# --------------------------------------------------------------------------- #
# BUG-080 & BUG-081: Research Answer citation retry & in-app Source viewer link
# --------------------------------------------------------------------------- #


class _SequentialProvider:
    name = "scripted"
    model = "scripted-bugs6"

    def __init__(self, responses: list[dict]) -> None:
        self.responses = list(responses)
        self.prompts: list[str] = []

    def generate(self, messages, **_kwargs) -> LLMCompletion:
        self.prompts.append("\n".join(m.content for m in messages))
        payload = self.responses.pop(0) if len(self.responses) > 1 else self.responses[0]
        return LLMCompletion(
            text=json.dumps(payload),
            provider=self.name,
            model=self.model,
            prompt_tokens=20,
            completion_tokens=40,
            latency_ms=2,
        )


def test_bug080_and_bug081_research_answer_retries_uncited_and_sets_in_app_viewer_href(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Seed verified Industrial Disputes Act Section 25F + readable ecourts-hc judgment
    with get_session_factory()() as session:
        statute = Statute(
            id="industrial-disputes-1947",
            short_name="ID Act",
            long_name="Industrial Disputes Act, 1947",
            enacted_year=1947,
        )
        session.add(statute)
        session.flush()
        sec = StatuteSection(
            statute_id="industrial-disputes-1947",
            section_number="Section 25F",
            section_label="Conditions precedent to retrenchment of workmen",
            ordinal=25,
            section_text=(
                "No workman in continuous service for one year shall be retrenched "
                "without one month written notice or wages in lieu of notice and "
                "fifteen days average pay per completed year of continuous service."
            ),
            section_text_source="official_source",
            section_text_fetched_at=datetime.now(UTC),
            verification_status="verified_official",
            source_sha256="a" * 64,
            source_publisher="India Code",
            issuing_body="Legislative Department",
            source_status="official",
            legal_status="enacted",
            exact_source_version="2026-12-01",
            source_locator_type="section_deep_link",
            link_health_status="available",
            section_url="https://indiacode.gov.in/",
            is_active=True,
        )
        session.add(sec)
        session.commit()

    doc_id = _seed_doc(
        title="Ramesh Kumar v. Horizon Engineering Pvt. Ltd.",
        source="ecourts-hc",
        source_reference="DLHC010459842019_1_2023-02-14.pdf",
        canonical_url=None,
        document_text=(
            "12. Termination of a workman without one month notice or notice pay "
            "violates Section 25F of the Industrial Disputes Act, 1947 and entitles "
            "the workman to reinstatement or compensation."
        ),
        sections_cited=["Section 25F Industrial Disputes Act, 1947"],
    )

    # First draft has an uncited key_point and uncited substantive paragraph -> triggers retry!
    first_draft = {
        "short_answer": (
            "Retrenchment without prior notice or notice pay breaches Section 25F [1][2]."
        ),
        "key_points": [
            "One month notice or wages in lieu of notice is mandatory."
        ],
        "facts_insufficient": False,
        "missing_facts": [],
        "assumptions": [],
        "sections": [
            {
                "key": "applicable_law",
                "paragraphs": [
                    "Section 25F mandates notice and compensation before retrenchment."
                ],
            }
        ],
        "authorities": [
            {
                "source": 2,
                "disposition": "supporting",
                "proposition": "Mandatory compliance with Section 25F.",
                "relevance": "Directly addresses termination without notice pay.",
                "passage": (
                    "Termination of a workman without one month notice or "
                    "notice pay violates Section 25F"
                ),
            }
        ],
    }
    second_draft = {
        **first_draft,
        "key_points": ["One month notice or wages in lieu of notice is mandatory [1][2]."],
        "sections": [
            {
                "key": "applicable_law",
                "paragraphs": [
                    "Section 25F mandates notice and compensation before retrenchment [1][2]."
                ],
            }
        ],
    }
    provider = _SequentialProvider([first_draft, second_draft])
    monkeypatch.setattr(research_service, "build_provider", lambda **_: provider)

    token = str(bootstrap_company(client)["access_token"])
    queued = client.post(
        "/api/research/answers",
        headers=auth_headers(token),
        json={
            "query": (
                "Can an employer terminate an employee without prior notice or "
                "payment of notice period under Indian labour laws?"
            )
        },
    )
    assert queued.status_code == 202, queued.text
    record = client.get(
        f"/api/research/answers/{queued.json()['id']}",
        headers=auth_headers(token),
    ).json()

    assert record["status"] == "answered", record
    # BUG-080: retry pass ran because the first draft omitted citations on key_points/paragraphs.
    assert len(provider.prompts) == 2
    assert "VERIFICATION_RETRY" in provider.prompts[1]
    assert record["answer"]["verification"]["uncited_paragraphs"] == 0
    assert record["answer"]["key_points"][0]["unsupported"] is False

    # BUG-081: judgment with bare PDF source_reference has clickable in-app viewer href.
    judgment = next(s for s in record["sources"] if s["kind"] == "judgment")
    assert judgment["id"] == doc_id
    assert judgment["source_action"]["state"] == "blocked"
    assert judgment["in_app_href"] == f"/app/research/authorities/{doc_id}"


# --------------------------------------------------------------------------- #
# BUG-084: Complete judgment snippets (abbreviation-safe, sentence boundaries)
# --------------------------------------------------------------------------- #


def test_bug084_snippets_preserve_legal_abbreviations_and_complete_sentences() -> None:
    content = (
        "In Ramesh Kumar v. Horizon Pvt. Ltd. & Ors., W.P.(C) No. 1234/2024,\n"
        "the Hon'ble Court examined Sec. 25F of the Industrial Disputes Act, 1947.\n"
        "The employer terminated the workman without prior notice or retrenchment\n"
        "compensation as mandated under Sec. 25F(a) and (b). Accordingly, the termination\n"
        "was declared void ab initio and reinstatement with continuity of service was ordered."
    )
    sentences = _split_sentences(content)
    assert len(sentences) == 3
    assert "v. Horizon Pvt. Ltd. & Ors." in sentences[0]
    assert "W.P.(C) No. 1234/2024" in sentences[0]
    assert "Sec. 25F of the Industrial Disputes Act, 1947." in sentences[0]

    ranked = rank_candidates(
        query="employer terminate workman without prior notice Section 25F",
        candidates=[
            RetrievalCandidate(
                attachment_id="doc-1:0",
                attachment_name="Ramesh Kumar v. Horizon Pvt. Ltd.",
                content=content,
                snippet_text=content,
            )
        ],
        limit=5,
    )
    assert len(ranked) == 1
    snippet = ranked[0].snippet
    # Must NOT be chopped at "Sec." or hard newline; must end at a full sentence.
    assert "Sec. 25F(a) and (b)." in snippet
    assert "reinstatement with continuity of service was ordered." in snippet
    assert snippet.endswith(".")
    assert len(snippet) > 150


# --------------------------------------------------------------------------- #
# BUG-085: Intelligent Review accepts CaseOps-indexed ecourts-hc/ecourts-sc
# --------------------------------------------------------------------------- #


def test_bug085_intelligent_review_runs_on_ecourts_indexed_judgments(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    company_id = str(bootstrap["company"]["id"])
    membership_id = str(bootstrap["membership"]["id"])

    matter_resp = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": "Labour termination challenge",
            "matter_code": "LAB-085",
            "practice_area": "Labour",
            "forum_level": "high_court",
            "court_name": "High Court of Delhi",
            "status": "active",
        },
    )
    assert matter_resp.status_code == 200, matter_resp.text
    matter_id = str(matter_resp.json()["id"])

    p1 = "Termination without one month notice or wages in lieu violates Section 25F."
    p2 = "Where misconduct is proved in a fair domestic enquiry, retrenchment rules do not apply."
    d1 = _seed_doc(
        title="Workman A v. Employer Co.",
        source="ecourts-hc",
        source_reference="DLHC010459842019_1_2023-02-14.pdf",
        canonical_url=None,
        document_text=p1,
    )
    d2 = _seed_doc(
        title="Employer Co. v. Workman B",
        source="ecourts-sc",
        source_reference="2023_4_100_120_EN.pdf",
        canonical_url=None,
        document_text=p2,
        court_name="Supreme Court of India",
        forum_level=MatterForumLevel.SUPREME_COURT.value,
    )

    with get_session_factory()() as session:
        report = AuthorityResearchReport(
            company_id=company_id,
            created_by_membership_id=membership_id,
            name="Indexed ecourts labour report",
            query="termination without prior notice Section 25F",
            mode="keyword",
            criteria_json={"language": "en"},
            result_snapshot_json=[
                {"authority_document_id": d1, "title": "Workman A v. Employer Co."},
                {"authority_document_id": d2, "title": "Employer Co. v. Workman B"},
            ],
            analysis_version="authority-search-v3",
            generated_at=datetime.now(UTC),
        )
        session.add(report)
        session.flush()
        for aid in (d1, d2):
            doc = session.get(AuthorityDocument, aid)
            assert doc is not None
            session.add(
                AuthorityResearchReportSource(
                    report_id=report.id,
                    authority_document_id=aid,
                    content_hash=doc.content_hash,
                    source_version=doc.source_version,
                )
            )
        session.commit()
        report_id = report.id

    payload = {
        "issue_summary": "Whether termination without notice pay violates Section 25F.",
        "relevant_facts": ["Workman completed 240 days continuous service."],
        "applicable_provisions": [
            {
                "text": "Section 25F requires prior notice or wages in lieu.",
                "authority_document_ids": [d1],
            }
        ],
        "authorities": [
            {
                "authority_document_id": d1,
                "disposition": "supporting",
                "passage": p1,
                "relevance": "Supports invalidity of retrenchment without notice pay.",
                "treatment": "Followed",
            },
            {
                "authority_document_id": d2,
                "disposition": "contrary",
                "passage": p2,
                "relevance": "Carves out proved disciplinary misconduct.",
                "treatment": "Distinguished",
            },
        ],
        "factual_analogies": [
            {
                "text": "Requires checking whether termination was disciplinary.",
                "authority_document_ids": [d1, d2],
            }
        ],
        "gaps": [],
        "lawyer_checks": ["Verify continuous service record."],
        "unresolved_contradictions": [],
    }
    monkeypatch.setattr(
        "caseops_api.services.intelligent_reviews.build_provider",
        lambda *args, **kwargs: _SequentialProvider([payload]),
    )

    queued = client.post(
        "/api/research/reviews",
        headers=auth_headers(token),
        json={
            "matter_id": matter_id,
            "source_research_report_id": report_id,
            "issue": "Does termination without notice violate Section 25F?",
            "included_authority_ids": [d1, d2],
        },
    )
    assert queued.status_code == 202, queued.text
    review = client.get(
        f"/api/research/reviews/{queued.json()['id']}",
        headers=auth_headers(token),
    ).json()
    assert review["state"] == "ready", review
    assert len(review["supporting_authorities"]) == 1
    assert len(review["contrary_authorities"]) == 1


# --------------------------------------------------------------------------- #
# BUG-087: All Languages & Indian language search + Unicode tokenization/OCR
# --------------------------------------------------------------------------- #


def test_bug087_unicode_tokenization_and_ocr_detector_preserve_indian_languages() -> None:
    hindi = (
        "माननीय उच्च न्यायालय ने कर्मचारी की बिना पूर्व नोटिस के की गई बर्खास्तगी को "
        "औद्योगिक विवाद अधिनियम की धारा 25एफ के विरुद्ध अवैध घोषित किया।"
    )
    tamil = (
        "உயர் நீதிமன்றம் முன்னறிவிப்பு இல்லாமல் தொழிலாளர் பணிநீக்கம் செய்யப்பட்டது "
        "சட்டத்திற்கு எதிரானது என்று தீர்ப்பளித்தது."
    )
    assert "न्यायालय" in _tokenize(hindi)
    assert "कर्मचारी" in _tokenize(hindi)
    assert "பணிநீக்கம்" in _tokenize(tamil)
    assert is_low_quality_ocr_text(hindi) is False
    assert is_low_quality_ocr_text(tamil) is False
    # Real OCR mojibake is still caught.
    assert is_low_quality_ocr_text(
        "120-?J, '>2> 420, 427, 488 $O 477 .*J.:J. : '>2> 380 ?( '>2> 420 :J $)2J* J!'>)"
    ) is True


def test_bug087_search_supports_all_languages_and_specific_language_filtering(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    en_id = _seed_doc(
        title="Workman Termination Notice Appeal",
        language="en",
        document_text="Termination of employment without notice pay under Section 25F.",
        summary="English employment termination judgment.",
    )
    hin_id = _seed_doc(
        title="कर्मचारी बर्खास्तगी नोटिस अपील",
        language="hin",
        document_text=(
            "माननीय न्यायालय ने कर्मचारी की बिना पूर्व नोटिस के बर्खास्तगी को अवैध ठहराया "
            "और Section 25F के तहत मुआवजा देने का आदेश दिया।"
        ),
        summary="कर्मचारी की बिना नोटिस बर्खास्तगी पर हिंदी निर्णय।",
    )

    # Specific language: Hindi only returns the Hindi judgment, never English.
    hin_resp = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={"query": "कर्मचारी बर्खास्तगी नोटिस", "language": "hin", "limit": 10},
    )
    assert hin_resp.status_code == 200, hin_resp.text
    hin_ids = [r["authority_document_id"] for r in hin_resp.json()["results"]]
    assert hin_ids == [hin_id]

    # All languages: returns both English and Hindi when matching shared token.
    any_resp = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={"query": "Section 25F", "language": "any", "limit": 10},
    )
    assert any_resp.status_code == 200, any_resp.text
    any_ids = {r["authority_document_id"] for r in any_resp.json()["results"]}
    assert {en_id, hin_id} <= any_ids

    # Specific language with zero matching documents returns honest notice, never English.
    tam_resp = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={"query": "Section 25F", "language": "tam", "limit": 10},
    )
    assert tam_resp.status_code == 200, tam_resp.text
    tam_body = tam_resp.json()
    assert tam_body["results"] == []
    assert tam_body["outcome"] == "no_matching_documents"
    assert tam_body["coverage_notice"] and "Tamil" in tam_body["coverage_notice"]

    # Invalid language tag is rejected cleanly with 422.
    bad_resp = client.post(
        "/api/authorities/search",
        headers=auth_headers(token),
        json={"query": "Section 25F", "language": "klingon", "limit": 10},
    )
    assert bad_resp.status_code == 422
