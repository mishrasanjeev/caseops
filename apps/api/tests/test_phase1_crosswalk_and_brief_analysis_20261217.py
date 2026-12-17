"""Phase 1 Parity Suite (2026-12-17): Criminal Code Crosswalk & Opposing Brief Analyzer.

Covers:
1. ``GET /api/statutes/crosswalk`` — filtering across ``ipc_bns``, ``crpc_bnss``,
   ``iea_bsa``, and ``all`` (80+ curated entries), query matching (``420``/``318``,
   ``438``/``482``, ``65B``/``63``), pagination bounds (``limit <= 100``), 422 validation,
   and 401 unauthenticated fence.
2. ``GET /api/statutes/{statute_id}/sections/{section_number}/crosswalk`` — live
   ``StatuteSection`` hydration using ``selectable_statute_section_sql``, parent-section
   hydration for ``318(4)`` -> ``Section 318``, fail-closed withholding of unverified text,
   token-level word diff summary, bidirectional symmetry, 404 unknown statute, and 401.
3. Dual-era query expansion in ``statute_resolver.expand_dual_era_statute_references`` and
   ``parse_act_section_query`` without disturbing non-criminal Act boundaries.
4. ``POST /api/research/brief-analysis/analyze`` and
   ``POST /api/research/brief-analysis/extract-file`` — corpus-grounded citation
   resolution, ``supra``/``ibid.`` resolution, Shepard's ``Followed`` vs ``Overruled``
   detection, verbatim quote pass, altered misquote detection, ellipsis-negation
   distortion detection, fail-closed ``source_not_in_corpus``, crosswalk hydration,
   counter-authority recommendation, DOCX/TXT multipart extraction, 401, and 422 checks.
"""

from __future__ import annotations

import hashlib
import io
import json
from datetime import UTC, date, datetime
from uuid import uuid4

from docx import Document as DocxDocument
from fastapi.testclient import TestClient

from caseops_api.db.models import (
    AuthorityCitation,
    AuthorityDocument,
    AuthorityDocumentChunk,
    AuthorityDocumentType,
    MatterForumLevel,
    Statute,
    StatuteSection,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.authorities import clear_authority_search_cache
from caseops_api.services.statute_crosswalk import total_curated_crosswalk_entries
from caseops_api.services.statute_resolver import (
    expand_dual_era_statute_references,
    parse_act_section_query,
    parse_section_references,
)
from tests.test_auth_company import auth_headers, bootstrap_company


def _seed_verified_statute_section(
    *,
    statute_id: str,
    short_name: str,
    long_name: str,
    enacted_year: int,
    legal_status: str,
    section_number: str,
    section_label: str,
    section_text: str,
    verified: bool = True,
) -> str:
    now = datetime.now(UTC)
    digest = hashlib.sha256(section_text.encode("utf-8")).hexdigest()
    section_id = str(uuid4())
    with get_session_factory()() as session:
        statute = Statute(
            id=statute_id,
            short_name=short_name,
            long_name=long_name,
            enacted_year=enacted_year,
            jurisdiction="IN-central",
            legal_status=legal_status,
            is_active=True,
        )
        session.merge(statute)
        session.flush()

        policy = {"edition_scope": "historical_repealed_law"} if legal_status == "repealed" else {}
        sec = StatuteSection(
            id=section_id,
            statute_id=statute_id,
            section_number=section_number,
            section_label=section_label,
            section_text=section_text,
            legal_status=legal_status,
            verification_status="verified_official" if verified else "unverified",
            is_provisional=not verified,
            source_sha256=digest if verified else "",
            source_publisher="India Code" if verified else "",
            issuing_body="Ministry of Law and Justice" if verified else "",
            section_text_fetched_at=now if verified else None,
            exact_source_version="gazette-2024-07-01" if verified else "",
            source_locator_type="section_deep_link" if verified else "unavailable",
            link_health_status="available" if verified else "not_checked",
            section_url=(
                f"https://www.indiacode.gov.in/show-data?actid={statute_id}"
                f"&section={section_number}"
            ),
            source_policy_json=policy,
            ordinal=1,
            is_active=True,
        )
        session.add(sec)
        session.commit()
    return section_id


def _seed_corpus_judgment(
    *,
    title: str,
    court_name: str = "Supreme Court of India",
    forum_level: str = MatterForumLevel.SUPREME_COURT.value,
    decision_date: date = date(2023, 8, 14),
    case_reference: str | None = None,
    neutral_citation: str | None = None,
    sections_cited: list[str] | None = None,
    document_text: str,
) -> str:
    doc_id = str(uuid4())
    # Ensure extracted_char_count >= 3,000 so default search scope includes it.
    padded_text = (
        document_text
        + "\n\n"
        + (
            "Procedural history and detailed analysis of statutory interpretation, evidentiary "
            "thresholds, commercial and criminal pleadings, and appellate jurisdiction. " * 24
        )
    )
    with get_session_factory()() as session:
        doc = AuthorityDocument(
            id=doc_id,
            adapter_name="phase1-test",
            court_name=court_name,
            forum_level=forum_level,
            document_type=AuthorityDocumentType.JUDGMENT.value,
            title=title,
            decision_date=decision_date,
            case_reference=case_reference,
            neutral_citation=neutral_citation,
            bench_name="Justice R. Subramanian and Justice K. Menon",
            parties_json=json.dumps(title.split(" v. ")) if " v. " in title else None,
            sections_cited_json=json.dumps(sections_cited or []),
            summary=document_text[:400],
            document_text=padded_text,
            extracted_char_count=len(padded_text),
            language="en",
            source="ecourts-sc",
            source_reference=f"{doc_id[:8]}_EN.pdf",
            source_access_state="available",
            legal_review_status="approved",
            canonical_key=f"phase1-20261217-{doc_id}",
        )
        session.add(doc)
        session.flush()
        session.add(
            AuthorityDocumentChunk(
                authority_document_id=doc.id,
                chunk_index=0,
                content=document_text[:1800],
                token_count=len(document_text.split()),
            )
        )
        session.commit()
    clear_authority_search_cache()
    return doc_id


def _seed_citation_treatment(
    *,
    citing_doc_id: str,
    cited_doc_id: str,
    citation_text: str,
    normalized_reference: str,
    treatment: str,
    evidence_text: str,
) -> None:
    with get_session_factory()() as session:
        session.add(
            AuthorityCitation(
                id=str(uuid4()),
                source_authority_document_id=citing_doc_id,
                cited_authority_document_id=cited_doc_id,
                citation_text=citation_text,
                normalized_reference=normalized_reference,
                treatment=treatment,
                treatment_confidence=0.95,
                treatment_evidence_text=evidence_text,
                treatment_classified_at=datetime.now(UTC),
            )
        )
        session.commit()


# ---------------------------------------------------------------------------
# 1. Crosswalk Catalog, Filtering, Hydration, Symmetry & Auth/Validation
# ---------------------------------------------------------------------------


def test_statutes_crosswalk_catalog_filters_queries_pagination_and_auth(
    client: TestClient,
) -> None:
    # Unauthenticated requests must be rejected with 401.
    unauth = client.get("/api/statutes/crosswalk")
    assert unauth.status_code == 401

    token = str(bootstrap_company(client)["access_token"])
    assert total_curated_crosswalk_entries() >= 80

    # All criminal codes
    all_resp = client.get(
        "/api/statutes/crosswalk",
        params={"limit": 100, "offset": 0},
        headers=auth_headers(token),
    )
    assert all_resp.status_code == 200, all_resp.text
    all_body = all_resp.json()
    assert all_body["total"] >= 80
    assert len(all_body["entries"]) == 100
    assert all_body["effective_date"] == "2024-07-01"

    # IPC <-> BNS filter + query 420 / 318
    for q_val in ("420", "318"):
        ipc_resp = client.get(
            "/api/statutes/crosswalk",
            params={"code_pair": "ipc_bns", "q": q_val},
            headers=auth_headers(token),
        )
        assert ipc_resp.status_code == 200
        entries = ipc_resp.json()["entries"]
        assert any(
            e["old_provision"]["section_number"] == "420"
            and e["new_provision"]["section_number"] == "318(4)"
            for e in entries
        ), q_val

    # CrPC <-> BNSS filter + query 438 / 482
    for q_val in ("438", "482"):
        crpc_resp = client.get(
            "/api/statutes/crosswalk",
            params={"code_pair": "crpc_bnss", "q": q_val},
            headers=auth_headers(token),
        )
        assert crpc_resp.status_code == 200
        entries = crpc_resp.json()["entries"]
        assert any(
            e["old_provision"]["section_number"] == "438"
            and e["new_provision"]["section_number"] == "482"
            for e in entries
        ), q_val

    # IEA <-> BSA filter + query 65B / 63
    for q_val in ("65B", "63"):
        iea_resp = client.get(
            "/api/statutes/crosswalk",
            params={"code_pair": "iea_bsa", "q": q_val},
            headers=auth_headers(token),
        )
        assert iea_resp.status_code == 200
        entries = iea_resp.json()["entries"]
        assert any(
            e["old_provision"]["section_number"] == "65B"
            and e["new_provision"]["section_number"] == "63"
            for e in entries
        ), q_val

    # Validation 422 on limit > 100 or invalid code_pair
    bad_limit = client.get(
        "/api/statutes/crosswalk",
        params={"limit": 101},
        headers=auth_headers(token),
    )
    assert bad_limit.status_code == 422

    bad_pair = client.get(
        "/api/statutes/crosswalk",
        params={"code_pair": "unknown_pair"},
        headers=auth_headers(token),
    )
    assert bad_pair.status_code == 422


def test_section_crosswalk_hydrates_verified_text_parent_subsections_and_symmetry(
    client: TestClient,
) -> None:
    unauth = client.get("/api/statutes/ipc-1860/sections/420/crosswalk")
    assert unauth.status_code == 401

    token = str(bootstrap_company(client)["access_token"])

    ipc_420_text = (
        "Whoever cheats and thereby dishonestly induces the person deceived to deliver any "
        "property to any person, shall be punished with imprisonment of either description "
        "for a term which may extend to seven years, and shall also be liable to fine."
    )
    bns_318_parent_text = (
        "(1) Whoever, by deceiving any person, fraudulently or dishonestly induces the person "
        "so deceived to deliver any property, is said to cheat. "
        "(4) Whoever cheats and thereby dishonestly induces the person deceived to deliver any "
        "property to any person, shall be punished with imprisonment of either description "
        "for a term which may extend to seven years, and shall also be liable to fine."
    )
    _seed_verified_statute_section(
        statute_id="ipc-1860",
        short_name="IPC",
        long_name="Indian Penal Code, 1860",
        enacted_year=1860,
        legal_status="repealed",
        section_number="Section 420",
        section_label="Cheating and dishonestly inducing delivery of property",
        section_text=ipc_420_text,
        verified=True,
    )
    _seed_verified_statute_section(
        statute_id="bns-2023",
        short_name="BNS",
        long_name="Bharatiya Nyaya Sanhita, 2023",
        enacted_year=2023,
        legal_status="enacted",
        section_number="Section 318",
        section_label="Cheating",
        section_text=bns_318_parent_text,
        verified=True,
    )
    # Seed an unverified CrPC 438 row to verify fail-closed withholding of unverified text.
    _seed_verified_statute_section(
        statute_id="crpc-1973",
        short_name="CrPC",
        long_name="Code of Criminal Procedure, 1973",
        enacted_year=1973,
        legal_status="repealed",
        section_number="Section 438",
        section_label="Direction for grant of bail to person apprehending arrest",
        section_text="UNVERIFIED_SENTINEL_MUST_NEVER_LEAK",
        verified=False,
    )

    fwd = client.get(
        "/api/statutes/ipc-1860/sections/420/crosswalk",
        headers=auth_headers(token),
    )
    assert fwd.status_code == 200, fwd.text
    fwd_body = fwd.json()
    assert fwd_body["direction"] == "old_to_new"
    assert len(fwd_body["mappings"]) == 1
    fwd_entry = fwd_body["mappings"][0]
    assert fwd_entry["old_provision"]["is_verified_text"] is True
    assert fwd_entry["old_provision"]["section_text"] == ipc_420_text
    assert fwd_entry["new_provision"]["is_verified_text"] is True
    assert fwd_entry["new_provision"]["hydrated_from_parent"] is True
    assert fwd_entry["new_provision"]["matched_db_section_number"] == "Section 318"
    assert fwd_entry["new_provision"]["section_text"] == bns_318_parent_text
    assert fwd_entry["word_diff"] is not None
    assert fwd_entry["word_diff"]["unchanged_word_count"] > 20

    # Bidirectional symmetry from BNS 318(4) -> IPC 420
    rev = client.get(
        "/api/statutes/bns-2023/sections/318(4)/crosswalk",
        headers=auth_headers(token),
    )
    assert rev.status_code == 200, rev.text
    rev_body = rev.json()
    assert rev_body["direction"] == "new_to_old"
    assert len(rev_body["mappings"]) == 1
    assert rev_body["mappings"][0]["id"] == fwd_entry["id"]
    assert rev_body["mappings"][0]["old_provision"]["section_text"] == ipc_420_text
    assert rev_body["mappings"][0]["new_provision"]["section_text"] == bns_318_parent_text

    # Unverified row never leaks text
    unverified_resp = client.get(
        "/api/statutes/crpc-1973/sections/438/crosswalk",
        headers=auth_headers(token),
    )
    assert unverified_resp.status_code == 200
    u_entry = unverified_resp.json()["mappings"][0]
    assert u_entry["old_provision"]["is_verified_text"] is False
    assert u_entry["old_provision"]["section_text"] is None

    # Unknown statute returns 404
    missing = client.get(
        "/api/statutes/nonexistent-act-9999/sections/1/crosswalk",
        headers=auth_headers(token),
    )
    assert missing.status_code == 404


def test_dual_era_statute_resolver_expansion_preserves_exact_boundaries() -> None:
    assert expand_dual_era_statute_references("ipc-1860", "420") == [
        ("ipc-1860", "Section 420"),
        ("bns-2023", "Section 318(4)"),
    ]
    assert expand_dual_era_statute_references("bns-2023", "Section 318(4)") == [
        ("bns-2023", "Section 318(4)"),
        ("ipc-1860", "Section 420"),
    ]
    assert expand_dual_era_statute_references("crpc-1973", "Section 438") == [
        ("crpc-1973", "Section 438"),
        ("bnss-2023", "Section 482"),
    ]
    assert expand_dual_era_statute_references("iea-1872", "65B") == [
        ("iea-1872", "Section 65B"),
        ("bsa-2023", "Section 63"),
    ]
    # Non-criminal statute remains untouched.
    assert expand_dual_era_statute_references("ni-act-1881", "Section 138") == [
        ("ni-act-1881", "Section 138"),
    ]

    parsed = parse_act_section_query("Section 420 IPC")
    assert parsed.statute_id == "ipc-1860"
    assert parsed.canonical_provision == "Section 420"
    assert parsed.dual_era_counterparts == (("bns-2023", "Section 318(4)"),)

    default_refs = parse_section_references("Offence under Section 420 IPC and Section 138 NI Act")
    assert default_refs == [("ipc-1860", "Section 420"), ("ni-act-1881", "Section 138")]

    expanded_refs = parse_section_references(
        "Offence under Section 420 IPC and Section 138 NI Act",
        include_dual_era=True,
    )
    assert ("bns-2023", "Section 318(4)") in expanded_refs
    assert ("ni-act-1881", "Section 138") in expanded_refs


# ---------------------------------------------------------------------------
# 2. Opposing Brief & Pleading Analyzer (Analyze + Extract-File)
# ---------------------------------------------------------------------------


def test_brief_analysis_detects_overruled_cite_quote_distortions_crosswalk_and_counters(
    client: TestClient,
) -> None:
    # 401 unauthenticated checks for both POST endpoints (invalid bearer reaches auth dependency).
    bad_bearer = {"Authorization": "Bearer invalid.unauthenticated.token"}
    assert (
        client.post(
            "/api/research/brief-analysis/analyze",
            headers=bad_bearer,
            json={"brief_text": "Valid length brief text for auth check here."},
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/api/research/brief-analysis/extract-file",
            headers=bad_bearer,
            files={"file": ("brief.txt", b"Sample opposing pleading text content.", "text/plain")},
        ).status_code
        == 401
    )

    token = str(bootstrap_company(client)["access_token"])

    # Seed verified IPC 420 & BNS 318 for crosswalk hydration inside brief analysis.
    _seed_verified_statute_section(
        statute_id="ipc-1860",
        short_name="IPC",
        long_name="Indian Penal Code, 1860",
        enacted_year=1860,
        legal_status="repealed",
        section_number="Section 420",
        section_label="Cheating and dishonestly inducing delivery of property",
        section_text=(
            "Whoever cheats and thereby dishonestly induces delivery of property "
            "shall be punished up to seven years."
        ),
    )
    _seed_verified_statute_section(
        statute_id="bns-2023",
        short_name="BNS",
        long_name="Bharatiya Nyaya Sanhita, 2023",
        enacted_year=2023,
        legal_status="enacted",
        section_number="Section 318",
        section_label="Cheating",
        section_text=(
            "(4) Whoever cheats and thereby dishonestly induces delivery of property "
            "shall be punished up to seven years."
        ),
    )

    # 1. Seed a FOLLOWED authority with a verbatim passage.
    followed_doc_id = _seed_corpus_judgment(
        title="Komal Enterprises v. Metro Textiles Ltd.",
        case_reference="(2021) 4 SCC 210",
        neutral_citation="2021 INSC 210",
        sections_cited=["Section 420 IPC"],
        document_text=(
            "Para 14. A mere breach of contractual payment schedule without fraudulent "
            "inducement at the inception of the transaction does not constitute criminal cheating."
        ),
    )
    affirming_doc_id = _seed_corpus_judgment(
        title="Bharat Spinners Pvt. Ltd. v. State of Maharashtra",
        case_reference="(2023) 9 SCC 115",
        neutral_citation="2023 INSC 512",
        sections_cited=["Section 420 IPC", "Section 318 BNS"],
        document_text=(
            "Para 9. Following Komal Enterprises v. Metro Textiles Ltd., (2021) 4 SCC 210, "
            "commercial non-payment lacking dishonest intention at inception cannot "
            "sustain a prosecution."
        ),
    )
    _seed_citation_treatment(
        citing_doc_id=affirming_doc_id,
        cited_doc_id=followed_doc_id,
        citation_text="(2021) 4 SCC 210",
        normalized_reference="scc:2021:4:210",
        treatment="followed",
        evidence_text="Following Komal Enterprises v. Metro Textiles Ltd., (2021) 4 SCC 210.",
    )

    # 2. Seed an OVERRULED authority + the later Constitution Bench judgment that overruled it.
    overruled_doc_id = _seed_corpus_judgment(
        title="Sterling Finlease v. National Housing Bank",
        case_reference="(2019) 7 SCC 512",
        neutral_citation="2019 INSC 411",
        sections_cited=["Section 420 IPC"],
        document_text=(
            "Para 22. Inherent jurisdiction cannot be exercised to examine indisputable "
            "sterling public documents prior to framing of charge."
        ),
    )
    overruling_doc_id = _seed_corpus_judgment(
        title="Apex Sovereign Bank v. Sterling Finlease",
        case_reference="(2024) 2 SCC 88",
        neutral_citation="2024 INSC 402",
        decision_date=date(2024, 9, 10),
        sections_cited=["Section 420 IPC", "Section 482 CrPC"],
        document_text=(
            "Para 31. The contrary ratio in Sterling Finlease v. National Housing Bank, "
            "(2019) 7 SCC 512 stands overruled; High Courts may consider unimpeachable "
            "public documents to prevent abuse of criminal process."
        ),
    )
    _seed_citation_treatment(
        citing_doc_id=overruling_doc_id,
        cited_doc_id=overruled_doc_id,
        citation_text="(2019) 7 SCC 512",
        normalized_reference="scc:2019:7:512",
        treatment="overruled",
        evidence_text=(
            "The contrary ratio in Sterling Finlease v. National Housing Bank, "
            "(2019) 7 SCC 512 stands overruled."
        ),
    )

    # 3. Seed an authority whose proviso/negation will be distorted via ellipsis.
    ellipsis_doc_id = _seed_corpus_judgment(
        title="Vanguard Logistics v. Union of India",
        case_reference="(2022) 6 SCC 304",
        neutral_citation="2022 INSC 304",
        sections_cited=["Section 438 CrPC"],
        document_text=(
            "Para 18. Anticipatory bail may be granted in an economic investigation, "
            "provided that the accused has not absconded or defied a proclamation order, "
            "upon cooperating with the investigating agency."
        ),
    )

    opposing_brief = (
        "WRITTEN SUBMISSIONS ON BEHALF OF THE COMPLAINANT / RESPONDENT\n\n"
        "1. That the FIR registered under Section 420 IPC discloses cognizable "
        "ingredients of cheating. Even in Komal Enterprises v. Metro Textiles Ltd., "
        "(2021) 4 SCC 210, this Hon'ble Court noted: "
        '"A mere breach of contractual payment schedule without fraudulent inducement '
        'at the inception of the transaction does not constitute criminal cheating."\n\n'
        "2. However, the petition to quash is barred at the threshold. Reliance is "
        "placed on Sterling Finlease v. National Housing Bank, (2019) 7 SCC 512, "
        "wherein it was held: "
        '"Inherent jurisdiction must never under any circumstance be invoked at any '
        'stage before completion of full defence trial."\n\n'
        "3. As reiterated in Sterling Finlease (supra), defence materials are "
        "inadmissible.\n\n"
        "4. Further, on pre-arrest relief, in Vanguard Logistics v. Union of India, "
        "(2022) 6 SCC 304, the Supreme Court observed: "
        '"Anticipatory bail may be granted in an economic investigation ... upon '
        'cooperating with the investigating agency."\n\n'
        "5. Lastly, in Unindexed Vintage Ruling, AIR 1974 Bom 888, it was stated: "
        '"Every commercial default raises a presumption of dishonest inducement '
        'until rebutted at trial."'
    )

    resp = client.post(
        "/api/research/brief-analysis/analyze",
        headers=auth_headers(token),
        json={
            "title": "Complainant Written Submissions",
            "brief_text": opposing_brief,
            "forum_level": "high_court",
            "court_name": "Delhi High Court",
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()

    # Summary KPI assertions
    summary = body["summary"]
    assert summary["citations_audited"] == 4
    assert summary["corpus_resolved_citations"] == 3
    assert summary["unresolved_external_citations"] == 1
    assert summary["supra_or_ibid_resolved"] >= 1
    assert summary["overruled_or_adverse_count"] >= 1
    assert summary["quotes_audited"] == 4
    assert summary["exact_quote_matches"] == 1
    assert summary["quote_discrepancies"] == 2
    assert summary["statutes_extracted"] >= 1
    assert summary["new_code_crosswalk_matches"] >= 1
    assert summary["counter_authorities_found"] >= 1

    # Cited authorities Shepard's signal assertions
    cites_by_doc = {
        c["authority_document_id"]: c
        for c in body["cited_authorities"]
        if c["authority_document_id"]
    }
    assert cites_by_doc[followed_doc_id]["signal_color"] == "green"
    assert cites_by_doc[followed_doc_id]["signal_label"] == "Followed"
    assert cites_by_doc[followed_doc_id]["is_adverse"] is False

    sterling_cite = cites_by_doc[overruled_doc_id]
    assert sterling_cite["signal_color"] == "red"
    assert sterling_cite["signal_label"] == "Overruled"
    assert sterling_cite["is_adverse"] is True
    assert sterling_cite["supra_mentions_resolved"] == 1
    assert sterling_cite["occurrence_count"] == 2
    assert any(
        s["citing_authority_id"] == overruling_doc_id
        for s in sterling_cite["adverse_citing_samples"]
    )

    unindexed_cite = next(c for c in body["cited_authorities"] if not c["resolved_in_corpus"])
    assert unindexed_cite["signal_label"] == "Not in corpus"

    # Quote verification assertions across all 4 quote verification statuses.
    quotes_by_status = {q["verification_status"]: q for q in body["quote_audits"]}
    assert "exact_match" in quotes_by_status
    assert quotes_by_status["exact_match"]["authority_document_id"] == followed_doc_id
    assert quotes_by_status["exact_match"]["paragraph_ref"] == "Para 14"

    assert "quote_mismatch" in quotes_by_status
    mismatch_q = quotes_by_status["quote_mismatch"]
    assert mismatch_q["authority_document_id"] == overruled_doc_id
    assert "indisputable sterling public documents" in (mismatch_q["actual_corpus_passage"] or "")

    assert "ellipsis_omission_risk" in quotes_by_status
    ellipsis_q = quotes_by_status["ellipsis_omission_risk"]
    assert ellipsis_q["authority_document_id"] == ellipsis_doc_id
    assert "not absconded" in (ellipsis_q["omitted_text"] or "")
    assert "provided that" in ellipsis_q["detected_qualifiers"]
    assert "not" in ellipsis_q["detected_qualifiers"]

    assert "source_not_in_corpus" in quotes_by_status
    assert quotes_by_status["source_not_in_corpus"]["actual_corpus_passage"] is None

    # Statute IPC 420 <-> BNS 318(4) crosswalk hydration assertion
    ipc_stat = next(s for s in body["statute_references"] if s["statute_id"] == "ipc-1860")
    assert ipc_stat["section_number"] == "420"
    assert ipc_stat["is_repealed_code"] is True
    assert any(
        ce["new_provision"]["section_number"] == "318(4)"
        and ce["new_provision"]["is_verified_text"] is True
        for ce in ipc_stat["crosswalk_entries"]
    )

    # Counter-authority recommendation: overruling Constitution Bench judgment surfaced.
    counter_ids = [c["authority_document_id"] for c in body["counter_authorities"]]
    assert overruling_doc_id in counter_ids
    top_counter = next(
        c for c in body["counter_authorities"] if c["authority_document_id"] == overruling_doc_id
    )
    assert top_counter["recommendation_kind"] == "overrules_opponent_authority"
    assert "stands overruled" in top_counter["verbatim_passage"]

    # 422 validation on too-short brief_text
    short_resp = client.post(
        "/api/research/brief-analysis/analyze",
        headers=auth_headers(token),
        json={"brief_text": "Too short"},
    )
    assert short_resp.status_code == 422


def test_brief_analysis_extract_file_supports_txt_and_docx_and_rejects_invalid(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])

    # 1. Valid .txt upload
    txt_content = (
        b"IN THE HIGH COURT OF DELHI\n"
        b"Written submissions opposing bail under Section 438 CrPC and Section 420 IPC."
    )
    txt_resp = client.post(
        "/api/research/brief-analysis/extract-file",
        headers=auth_headers(token),
        files={"file": ("opposing_reply.txt", txt_content, "text/plain")},
    )
    assert txt_resp.status_code == 200, txt_resp.text
    txt_body = txt_resp.json()
    assert txt_body["filename"] == "opposing_reply.txt"
    assert txt_body["file_extension"] == "txt"
    assert "Section 438 CrPC" in txt_body["extracted_text"]
    assert txt_body["truncated"] is False

    # 2. Valid .docx upload built with python-docx
    docx_buf = io.BytesIO()
    doc = DocxDocument()
    doc.add_paragraph("OPPOSING WRITTEN SUBMISSIONS IN COMMERCIAL APPEAL")
    doc.add_paragraph(
        "Reliance is placed on Komal Enterprises v. Metro Textiles Ltd., (2021) 4 SCC 210 "
        "and Section 65B of the Indian Evidence Act, 1872."
    )
    doc.save(docx_buf)
    docx_bytes = docx_buf.getvalue()

    docx_resp = client.post(
        "/api/research/brief-analysis/extract-file",
        headers=auth_headers(token),
        files={
            "file": (
                "opponent_submissions.docx",
                docx_bytes,
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
    )
    assert docx_resp.status_code == 200, docx_resp.text
    docx_body = docx_resp.json()
    assert docx_body["file_extension"] == "docx"
    assert "Section 65B" in docx_body["extracted_text"]

    # 3. Unsupported extension -> 422
    bad_ext = client.post(
        "/api/research/brief-analysis/extract-file",
        headers=auth_headers(token),
        files={
            "file": ("payload.exe", b"MZ-binary-payload-content-here", "application/octet-stream")
        },
    )
    assert bad_ext.status_code == 422

    # 4. Empty 0-byte upload -> 422
    empty_resp = client.post(
        "/api/research/brief-analysis/extract-file",
        headers=auth_headers(token),
        files={"file": ("empty.txt", b"", "text/plain")},
    )
    assert empty_resp.status_code == 422
