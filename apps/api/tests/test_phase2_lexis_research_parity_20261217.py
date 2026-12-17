"""Phase 2 comprehensive verification suite: Parallel Citation Crosswalk, 10-Tribunal Parser,
Editorial Headnotes & Pinpoint Page Maps, Point-in-Time Statutes & Circulars, and
Lex Machina / Context Litigation Analytics."""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import date
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from caseops_api.api.dependencies import get_current_context
from caseops_api.api.routes.phase2_research_intel import router as phase2_router
from caseops_api.core.errors import NotFoundError
from caseops_api.db.base import Base
from caseops_api.db.models import (
    AuthorityCitation,
    AuthorityDocument,
    AuthorityDocumentType,
    Statute,
    StatuteSection,
)
from caseops_api.db.session import get_db_session
from caseops_api.services.authority_treatments import find_authorities_with_adverse_treatment
from caseops_api.services.citation_alias_graph import (
    extract_header_parallel_aliases,
    normalize_citation_alias_key,
    populate_citation_point_of_law,
    resolve_citation_across_aliases,
    sync_authority_citation_aliases,
)
from caseops_api.services.litigation_analytics_v2 import (
    compute_duration_quantiles,
    get_counsel_firm_analytics,
    get_judge_context_analytics,
    get_motion_vehicle_analytics,
    wilson_confidence_interval_95,
)
from caseops_api.services.point_in_time_statutes import (
    compute_word_level_redline,
    ensure_seeded_regulatory_circulars,
    ensure_seeded_statute_versions,
    get_circular_supersession_chain,
    get_statute_point_in_time,
    search_regulatory_circulars,
)
from caseops_api.services.tribunal_and_editorial_intel import (
    extract_and_persist_editorial_metadata,
    list_tribunal_registry,
    parse_tribunal_order,
)


@pytest.fixture()
def db_session() -> Session:
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        yield session


@pytest.fixture()
def standalone_api_client(db_session: Session) -> TestClient:
    app = FastAPI()

    @app.exception_handler(NotFoundError)
    def _handle_not_found(_request, exc: NotFoundError) -> JSONResponse:
        return JSONResponse(status_code=404, content={"detail": exc.message})

    def _override_db():
        yield db_session

    def _override_ctx():
        return SimpleNamespace(
            company=SimpleNamespace(id="comp-test", timezone="Asia/Kolkata"),
            membership=SimpleNamespace(
                id="mem-test",
                user_id="usr-test",
                role="owner",
                custom_role_id=None,
                is_active=True,
            ),
            user=SimpleNamespace(id="usr-test"),
        )

    app.dependency_overrides[get_db_session] = _override_db
    app.dependency_overrides[get_current_context] = _override_ctx
    app.include_router(phase2_router, prefix="/api/research-intel")
    return TestClient(app)


def _create_authority(
    session: Session,
    *,
    title: str,
    court_name: str = "Supreme Court of India",
    forum_level: str = "supreme_court",
    neutral_citation: str | None = None,
    case_reference: str | None = None,
    case_number: str | None = None,
    judges: list[str] | None = None,
    advocates: list[str] | None = None,
    outcome_label: str | None = None,
    decision_date: date = date(2020, 9, 14),
    document_text: str = "1. Standard judgment paragraph.",
) -> AuthorityDocument:
    doc = AuthorityDocument(
        id=str(uuid4()),
        source="ecourts-sc",
        adapter_name="test-phase2",
        court_name=court_name,
        forum_level=forum_level,
        document_type=AuthorityDocumentType.JUDGMENT,
        title=title,
        neutral_citation=neutral_citation,
        case_reference=case_reference,
        case_number=case_number,
        judges_json=json.dumps(judges) if judges is not None else None,
        advocates_json=json.dumps(advocates) if advocates is not None else None,
        outcome_label=outcome_label,
        decision_date=decision_date,
        canonical_key=f"canon-{uuid4()}",
        source_reference=f"ref-{uuid4()}.pdf",
        summary=title,
        document_text=document_text,
        extracted_char_count=len(document_text),
    )
    session.add(doc)
    session.flush()
    return doc


# ---------------------------------------------------------------------------
# 1. Parallel Citation Alias Crosswalk, Header-Only Immunity & Adverse Join
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("raw_citation", "expected_norm"),
    [
        ("2020 INSC 210", "insc:2020:210"),
        ("2024:DHC:1234", "hc_neutral:2024:dhc:1234"),
        ("2024:BHC-OS:456", "hc_neutral:2024:bhc-os:456"),
        ("2024:MHC:789", "hc_neutral:2024:mhc:789"),
        ("2024:KHC:101", "hc_neutral:2024:khc:101"),
        ("(2020) 5 SCC 100", "scc:2020:5:100"),
        ("2020 (5) S.C.C. 100", "scc:2020:5:100"),
        ("AIR 2020 SC 450", "air:2020:sc:450"),
        ("(2020) 3 SCR 200", "scr:2020:3:200"),
        ("2020 (4) SCALE 150", "scale:2020:4:150"),
        ("290 (2022) DLT 15", "dlt:2022:290:15"),
        ("(2023) 4 Bom CR 210", "bomcr:2023:4:210"),
        ("(2023) 2 MLJ 340", "mlj:2023:2:340"),
        ("(2021) 125 CWN 80", "cwn:2021:125:80"),
        ("[2023] 452 ITR 110", "itr:2023:452:110"),
        ("[2022] 231 Comp Cas 45", "compcas:2022:231:45"),
        ("[2019] 98 STC 210", "stc:2019:98:210"),
        ("2021 (376) ELT 12", "elt:2021:376:12"),
        ("(2023) ibclaw.in 412 NCLAT", "ibc:2023:nclat:412"),
        ("2023 NCLAT 412", "nclat:2023:412"),
    ],
)
def test_normalize_citation_alias_key_across_indian_reporters(
    raw_citation: str,
    expected_norm: str,
) -> None:
    assert normalize_citation_alias_key(raw_citation) == expected_norm


def test_header_only_self_citation_immunity_excludes_body_precedents(
    db_session: Session,
) -> None:
    # Note: body citations (2018) 2 SCC 500 and AIR 2017 SC 999 sit at char ~210,
    # well inside the 1,200-char window, right after JUDGMENT! They MUST NOT become self-aliases.
    judgment_text = (
        "IN THE SUPREME COURT OF INDIA\n"
        "2020 INSC 210 | (2020) 5 SCC 100 | AIR 2020 SC 450 | (2020) 3 SCR 200\n"
        "Civil Appeal No. 1234 of 2020\n"
        "Alpha Infra Ltd. v. Beta Power Corp.\n"
        "JUDGMENT\n"
        "1. Learned Senior Counsel placed heavy reliance on (2018) 2 SCC 500 and "
        "AIR 2017 SC 999 as well as [2016] 380 ITR 55 to contend that Section 34 applies.\n"
    )
    doc = _create_authority(
        db_session,
        title="Alpha Infra Ltd. v. Beta Power Corp.",
        neutral_citation="2020 INSC 210",
        case_reference="(2020) 5 SCC 100",
        case_number="Civil Appeal No. 1234 of 2020",
        document_text=judgment_text,
    )

    aliases = extract_header_parallel_aliases(doc)
    norms = {a.normalized_alias for a in aliases}
    assert "insc:2020:210" in norms
    assert "scc:2020:5:100" in norms
    assert "air:2020:sc:450" in norms
    assert "scr:2020:3:200" in norms
    assert "docket:insc:ca-1234-2020:2020" in norms

    # Precedents after JUDGMENT must NEVER be misassigned as self-aliases
    assert "scc:2018:2:500" not in norms
    assert "air:2017:sc:999" not in norms
    assert "itr:2016:380:55" not in norms

    # Idempotent DB sync + cross-reporter resolution
    first_sync = sync_authority_citation_aliases(db_session, doc)
    second_sync = sync_authority_citation_aliases(db_session, doc)
    assert len(first_sync) == len(second_sync) == 5

    for variant in ("AIR 2020 SC 450", "2020 (5) SCC 100", "(2020) 3 S.C.R. 200", "2020 INSC 210"):
        resolved = resolve_citation_across_aliases(db_session, variant)
        assert resolved is not None
        assert resolved.authority_document_id == doc.id
        assert len(resolved.aliases) == 5


def test_adverse_treatment_caught_via_parallel_reporter_alias_and_point_of_law(
    db_session: Session,
) -> None:
    statute = Statute(
        id="arb-test-act",
        short_name="Arbitration Act",
        long_name="Arbitration and Conciliation Act, 1996",
        enacted_year=1996,
    )
    db_session.add(statute)
    db_session.flush()
    sec87 = StatuteSection(
        id=str(uuid4()),
        statute_id=statute.id,
        section_number="Section 87",
        section_label="Automatic stay amendment",
    )
    db_session.add(sec87)
    db_session.flush()

    target_2j = _create_authority(
        db_session,
        title="Old Automatic Stay Precedent v. Union",
        neutral_citation="2020 INSC 210",
        case_reference="(2020) 5 SCC 100",
        judges=["Justice A", "Justice B"],
        document_text=(
            "SUPREME COURT OF INDIA\n"
            "2020 INSC 210 | (2020) 5 SCC 100 | AIR 2020 SC 450\n"
            "JUDGMENT\n"
            "1. Main body."
        ),
    )
    sync_authority_citation_aliases(db_session, target_2j)

    overruling_5j = _create_authority(
        db_session,
        title="Five Judge Bench v. Union of India",
        neutral_citation="2024 INSC 888",
        judges=["J1", "J2", "J3", "J4", "J5"],
        document_text=(
            "SUPREME COURT OF INDIA\n"
            "2024 INSC 888\n"
            "JUDGMENT\n"
            "14. The view taken in AIR 2020 SC 450 is manifestly arbitrary and stands overruled, "
            "and Section 87 of the Act is hereby struck down as manifestly arbitrary and "
            "unconstitutional.\n"
        ),
    )
    cit = AuthorityCitation(
        id=str(uuid4()),
        source_authority_document_id=overruling_5j.id,
        cited_authority_document_id=None,  # Unresolved initially; cites AIR alias!
        citation_text="AIR 2020 SC 450",
        normalized_reference="air_sc:2020:450",
        treatment="overruled",
        treatment_confidence=0.96,
    )
    db_session.add(cit)
    db_session.flush()

    updated = populate_citation_point_of_law(db_session, overruling_5j)
    assert len(updated) == 1
    assert updated[0].cited_authority_document_id == target_2j.id
    assert updated[0].paragraph_ref == "Para 14"
    assert updated[0].statutory_outcome == "struck_down"
    assert updated[0].statute_section_id == sec87.id
    assert "AIR 2020 SC 450" in (updated[0].proposition_text or "")

    # Now verify find_authorities_with_adverse_treatment catches adverse treatment
    # regardless of whether the brief cites AIR 2020 SC 450, (2020) 5 SCC 100, or 2020 INSC 210!
    for cited_in_brief in ("AIR 2020 SC 450", "2020 (5) SCC 100", "2020 INSC 210"):
        adverse = find_authorities_with_adverse_treatment(db_session, [cited_in_brief])
        assert target_2j.id in adverse
        assert adverse[target_2j.id].worst_treatment == "overruled"
        assert adverse[target_2j.id].has_adverse_treatment is True


# ---------------------------------------------------------------------------
# 2. 10-Tribunal Registry & Order Parser + Editorial Headnotes & Pinpoint Map
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class _TribunalSampleCase:
    code: str
    sample_text: str
    expected_docket_fragment: str
    expected_disposition: str


_TEN_TRIBUNAL_CASES: tuple[_TribunalSampleCase, ...] = (
    _TribunalSampleCase(
        "NCLT",
        "NATIONAL COMPANY LAW TRIBUNAL, MUMBAI BENCH\nC.P. (IB) No. 1024/MB/2023\n"
        "Shri K.R. Saji Kumar, Member (Judicial)\nShri Sanjiv Dutt, Member (Technical)\n"
        "ORDER\n1. Application under Section 7 of Insolvency and Bankruptcy Code, 2016 is "
        "hereby admitted.",
        "1024/MB/2023",
        "admitted",
    ),
    _TribunalSampleCase(
        "NCLAT",
        "NATIONAL COMPANY LAW APPELLATE TRIBUNAL, PRINCIPAL BENCH, NEW DELHI\n"
        "Company Appeal (AT) (Insolvency) No. 412 of 2024\n"
        "Justice Ashok Bhushan, Chairperson\nShri Barun Mitra, Member (Technical)\n"
        "JUDGMENT\n1. Appeal under Section 61 of IBC, 2016 is dismissed.",
        "Company Appeal (AT) (Insolvency) No. 412 of 2024",
        "dismissed",
    ),
    _TribunalSampleCase(
        "ITAT",
        "INCOME TAX APPELLATE TRIBUNAL, MUMBAI BENCH\nI.T.A. No. 2345/Mum/2023\n"
        "Shri Amit Shukla, Judicial Member\nShri B.R. Baskaran, Accountant Member\n"
        "ORDER\n1. Disallowance under Section 14A of the Income-tax Act, 1961 is deleted. "
        "Appeal is allowed.",
        "I.T.A. No. 2345/Mum/2023",
        "allowed",
    ),
    _TribunalSampleCase(
        "SAT",
        "BEFORE THE SECURITIES APPELLATE TRIBUNAL, MUMBAI\nAppeal No. 310 of 2023\n"
        "Justice Tarun Agarwala, Presiding Officer\nMs. Meera Swarup, Technical Member\n"
        "ORDER\n1. Impugned order under Regulation 4 of SEBI (PFUTP) Regulations is set "
        "aside. Appeal is allowed.",
        "Appeal No. 310 of 2023",
        "allowed",
    ),
    _TribunalSampleCase(
        "APTEL",
        "APPELLATE TRIBUNAL FOR ELECTRICITY AT NEW DELHI\nAppeal No. 188 of 2023\n"
        "Justice Ramesh Ranganathan, Chairperson\nShri Sandesh Kumar Sharma, Technical Member\n"
        "JUDGMENT\n1. Tariff redetermination under Section 62 of the Electricity Act, "
        "2003 is partly allowed.",
        "Appeal No. 188 of 2023",
        "partly_allowed",
    ),
    _TribunalSampleCase(
        "CESTAT",
        "CUSTOMS, EXCISE AND SERVICE TAX APPELLATE TRIBUNAL, CHENNAI\n"
        "Customs Appeal No. 40215 of 2022\n"
        "Shri P. Dinesha, Member (Judicial)\nShri M. Ajit Kumar, Member (Technical)\n"
        "ORDER\n1. Demand under Section 28 of the Customs Act, 1962 is unsustainable. "
        "Appeal is allowed.",
        "Customs Appeal No. 40215 of 2022",
        "allowed",
    ),
    _TribunalSampleCase(
        "NGT",
        "BEFORE THE NATIONAL GREEN TRIBUNAL, WESTERN ZONE BENCH, PUNE\n"
        "Original Application No. 85/2023 (WZ)\n"
        "Justice Dinesh Kumar Singh, Judicial Member\nDr. Vijay Kulkarni, Expert Member\n"
        "ORDER\n1. Under Section 15 of the National Green Tribunal Act, 2010, application "
        "is allowed.",
        "Original Application No. 85/2023 (WZ)",
        "allowed",
    ),
    _TribunalSampleCase(
        "CAT",
        "CENTRAL ADMINISTRATIVE TRIBUNAL, PRINCIPAL BENCH, NEW DELHI\nO.A. No. 1560/2023\n"
        "Justice Ranjit More, Chairman\nShri Anand Mathur, Member (Administrative)\n"
        "ORDER\n1. O.A. under Section 19 of the Administrative Tribunals Act, 1985 is dismissed.",
        "O.A. No. 1560/2023",
        "dismissed",
    ),
    _TribunalSampleCase(
        "CCI",
        "COMPETITION COMMISSION OF INDIA, NEW DELHI\nCase No. 28 of 2023\n"
        "Ms. Ravneet Kaur, Chairperson\n"
        "ORDER\n1. Contravention of Section 4 of the Competition Act, 2002 is proved; "
        "cease and desist and penalty is imposed.",
        "Case No. 28 of 2023",
        "penalty_imposed",
    ),
    _TribunalSampleCase(
        "NCDRC",
        "NATIONAL CONSUMER DISPUTES REDRESSAL COMMISSION, NEW DELHI\n"
        "Consumer Case No. 118 of 2022\n"
        "Justice Ram Surat Ram Maurya, Presiding Member\nDr. Inder Jit Singh, Member (Technical)\n"
        "ORDER\n1. Complaint under Section 58 of the Consumer Protection Act, 2019 is "
        "partly allowed.",
        "Consumer Case No. 118 of 2022",
        "partly_allowed",
    ),
)


def test_10_tribunal_registry_completeness_and_deterministic_order_parser() -> None:
    registry = list_tribunal_registry()
    codes = [spec.code for spec in registry]
    assert codes == [
        "NCLT",
        "NCLAT",
        "ITAT",
        "SAT",
        "APTEL",
        "CESTAT",
        "NGT",
        "CAT",
        "CCI",
        "NCDRC",
    ]

    for sample in _TEN_TRIBUNAL_CASES:
        parsed = parse_tribunal_order(sample.sample_text)
        assert parsed.tribunal_code == sample.code
        assert sample.expected_docket_fragment in (parsed.docket_number or "")
        assert parsed.disposition_code == sample.expected_disposition
        assert len(parsed.statutory_provisions) >= 1
        assert len(parsed.coram_judicial_members) >= 1


def test_editorial_metadata_extraction_coram_dissent_headnotes_and_pinpoint_map(
    db_session: Session,
) -> None:
    text_body = (
        "IN THE SUPREME COURT OF INDIA\n"
        "Filed on: 10-01-2023\n"
        "For the Petitioner: Mr. Harish Salve, Sr. Adv.; Cyril Amarchand Mangaldas\n"
        "For the Respondent: Mr. Tushar Mehta, Solicitor General; Khaitan & Co.\n"
        "[Page 1]\n"
        "Per D.Y. Chandrachud, CJI.\n"
        "1. This petition under Section 34 of the Arbitration and Conciliation Act, 1996 "
        "challenges an arbitral award on grounds of patent illegality.\n"
        "[Page 8]\n"
        "2. We hold that patent illegality under Section 34 of the Arbitration and Conciliation "
        "Act, 1996 must appear on the face of the award and never permits reappreciation "
        "of evidence.\n"
        "[Page 14]\n"
        "B.V. Nagarathna, J. (dissenting)\n"
        "3. I respectfully dissent on the severability of the interest component. However, "
        "by majority, the appeal is allowed.\n"
    )
    doc = _create_authority(
        db_session,
        title=" Zenith Metro Rail Ltd. v. National Highways Authority",
        judges=[
            "D.Y. Chandrachud",
            "Sanjiv Khanna",
            "B.R. Gavai",
            "Surya Kant",
            "B.V. Nagarathna",
        ],
        decision_date=date(2023, 7, 19),
        document_text=text_body,
    )

    meta = extract_and_persist_editorial_metadata(db_session, doc.id)
    assert meta.coram_size == 5
    assert meta.bench_type == "constitution_bench"
    assert meta.author_judge_name == "D.Y. Chandrachud"
    assert meta.dissenting_judges_json == ["B.V. Nagarathna"]
    assert set(meta.concurring_judges_json or []) == {"Sanjiv Khanna", "B.R. Gavai", "Surya Kant"}
    assert meta.motion_vehicle_code == "arb_s34"
    assert meta.disposition_code == "allowed"
    assert meta.prevailing_party_side == "petitioner"
    assert meta.filing_date == date(2023, 1, 10)
    assert meta.disposal_days == (date(2023, 7, 19) - date(2023, 1, 10)).days

    # Pinpoint page map [Para N, Page M]
    pmap = meta.pinpoint_page_map_json or {}
    assert pmap["has_explicit_page_markers"] is True
    assert pmap["para_to_page"]["1"] == 1
    assert pmap["para_to_page"]["2"] == 8
    assert pmap["para_to_page"]["3"] == 14

    # Headnotes with verified verbatim quote
    headnotes = meta.headnotes_json or []
    assert len(headnotes) >= 1
    assert headnotes[0]["pinpoint_citation"] == "[Para 2, Page 8]"
    assert headnotes[0]["verified_verbatim"] is True
    assert headnotes[0]["verbatim_ratio_quote"] in text_body

    # Counsel entity classification
    counsel = meta.counsel_appearances_json or []
    designations = {c["normalized_entity"]: c["designation"] for c in counsel}
    assert designations["harish-salve"] == "senior_advocate"
    assert designations["cyril-amarchand-mangaldas"] == "law_firm"
    assert designations["khaitan-co"] == "law_firm"

    # Lexis Context doctrinal quotes
    doctrinal = meta.doctrinal_quotes_json or []
    assert any(q["doctrine_tag"] == "patent_illegality_s34" for q in doctrinal)


# ---------------------------------------------------------------------------
# 3. Point-in-Time Statutes, Redlines & 5-Regulator Circulars
# ---------------------------------------------------------------------------


def test_point_in_time_statutes_time_travel_and_word_redline_without_mutating_sections(
    db_session: Session,
) -> None:
    sec_count_before = db_session.scalar(select(func.count()).select_from(StatuteSection)) or 0
    inserted = ensure_seeded_statute_versions(db_session)
    assert inserted >= 18
    sec_count_after = db_session.scalar(select(func.count()).select_from(StatuteSection)) or 0
    assert sec_count_after == sec_count_before

    # Arbitration Act Section 11 in 2010 (Original Chief Justice era) vs 2017 (2015 Amendment s. 6A)
    pit_2010 = get_statute_point_in_time(
        db_session,
        statute_id="arbitration-1996",
        section_number="Section 11",
        as_of_date=date(2010, 5, 1),
        compare_to_date=date(2017, 5, 1),
    )
    assert pit_2010.active_version is not None
    assert "Chief Justice" in pit_2010.active_version.provision_body
    assert pit_2010.compared_version is not None
    assert "(6A)" in pit_2010.compared_version.provision_body
    assert pit_2010.redline is not None
    assert any(
        tok.op == "removed" and "Chief Justice" in tok.text for tok in pit_2010.redline.tokens
    )
    added_joined = " ".join(tok.text for tok in pit_2010.redline.tokens if tok.op == "added")
    assert "6A" in added_joined
    assert "examination" in added_joined
    assert "existence" in added_joined

    # IBC Section 31 before vs after 2019 Clean-Slate Statutory Dues amendment
    ibc_2018 = get_statute_point_in_time(
        db_session,
        statute_id="ibc-2016",
        section_number="Section 31",
        as_of_date=date(2018, 1, 1),
    )
    ibc_2022 = get_statute_point_in_time(
        db_session,
        statute_id="ibc-2016",
        section_number="Section 31",
        as_of_date=date(2022, 1, 1),
    )
    assert ibc_2018.active_version is not None
    assert "Central Government" not in ibc_2018.active_version.provision_body
    assert ibc_2022.active_version is not None
    assert "Central Government" in ibc_2022.active_version.provision_body

    # IT Act Section 43A -> DPDP Act 2023 transition
    it_2024 = get_statute_point_in_time(
        db_session,
        statute_id="it-act-2000",
        section_number="Section 43A",
        as_of_date=date(2024, 6, 1),
    )
    assert it_2024.active_version is not None
    assert "Digital Personal Data Protection Act, 2023" in it_2024.active_version.provision_body

    diff = compute_word_level_redline("The Chief Justice appoints.", "The Supreme Court appoints.")
    assert diff.added_word_count == 2
    assert diff.removed_word_count == 2
    assert diff.unchanged_word_count == 2


def test_regulatory_circulars_all_5_regulators_and_3_node_supersession_chain(
    db_session: Session,
) -> None:
    seeded = ensure_seeded_regulatory_circulars(db_session)
    assert seeded >= 18

    for reg in ("RBI", "SEBI", "MCA", "CBIC_GST", "IBBI"):
        rows = search_regulatory_circulars(db_session, regulator_code=reg)
        assert len(rows) >= 3, f"Expected >= 3 circulars for {reg}"

    # 3-node SEBI LODR Reg. 30 supersession chain traversal from middle node
    chain = get_circular_supersession_chain(
        db_session,
        "SEBI/HO/CFD/CFD-PoD-1/P/CIR/2023/123",
    )
    assert [c.circular_number for c in chain.chain] == [
        "CIR/CFD/CMD/4/2015",
        "SEBI/HO/CFD/CFD-PoD-1/P/CIR/2023/123",
        "SEBI/HO/CFD/PoD2/CIR/P/0155",
    ]
    assert chain.currently_in_force is not None
    assert chain.currently_in_force.circular_number == "SEBI/HO/CFD/PoD2/CIR/P/0155"


# ---------------------------------------------------------------------------
# 4. Lex Machina & Context Litigation Analytics
# ---------------------------------------------------------------------------


def test_litigation_analytics_wilson_ci_quantiles_judges_counsel_and_motions(
    db_session: Session,
) -> None:
    lo, hi = wilson_confidence_interval_95(8, 10)
    assert 0.49 < lo < 0.80 < hi <= 1.0
    assert wilson_confidence_interval_95(0, 0) == (0.0, 0.0)

    q = compute_duration_quantiles([60, 120, 180, 240, 300])
    assert (q.p25_days, q.p50_median_days, q.p75_days, q.p90_days) == (120.0, 180.0, 240.0, 276.0)

    # Seed 3 live Section 34 judgments with known durations and entity-variant counsel names
    disposal_offsets = [
        (date(2023, 1, 1), date(2023, 4, 1), "appeal is allowed", "Mr. Harish Salve, Sr. Adv."),
        (
            date(2023, 1, 1),
            date(2023, 7, 1),
            "appeal is dismissed",
            "Harish Salve, Senior Advocate",
        ),
        (date(2023, 1, 1), date(2023, 10, 1), "appeal is allowed", "Mr. Harish Salve, Sr. Adv."),
    ]
    for idx, (f_dt, d_dt, outcome_phrase, counsel_str) in enumerate(disposal_offsets, start=1):
        doc = _create_authority(
            db_session,
            title=f"Arbitration Challenge Case {idx}",
            judges=["R.F. Nariman", "Navin Sinha"],
            decision_date=d_dt,
            document_text=(
                f"Filed on: {f_dt.isoformat()}\n"
                f"For the Petitioner: {counsel_str}; Cyril Amarchand Mangaldas\n"
                "For the Respondent: Mr. K.K. Venugopal, Sr. Adv.\n"
                "Per R.F. Nariman, J.\n"
                "1. Petition under Section 34 of the Arbitration and Conciliation Act, 1996 "
                "testing patent illegality on the face of the award.\n"
                f"2. We hold that the {outcome_phrase}.\n"
            ),
        )
        extract_and_persist_editorial_metadata(db_session, doc.id)

    judges = get_judge_context_analytics(db_session, judge_name="Nariman")
    assert len(judges) == 1
    assert judges[0].authored_count == 3
    assert judges[0].grant_count == 2
    assert judges[0].grant_rate == pytest.approx(0.6667, abs=1e-3)
    assert len(judges[0].doctrinal_quotes) >= 1

    # Entity resolution merges "Mr. Harish Salve, Sr. Adv." and "Harish Salve, Senior Advocate"
    counsel = get_counsel_firm_analytics(db_session, query="Harish Salve")
    assert len(counsel) == 1
    assert counsel[0].total_appearances == 3
    assert counsel[0].petitioner_appearances == 3
    assert counsel[0].designation == "senior_advocate"
    assert counsel[0].win_count == 2

    motions = get_motion_vehicle_analytics(db_session, motion_code="arb_s34")
    assert len(motions) == 1
    assert motions[0].sample_source == "live_corpus"
    assert motions[0].total_decided == 3
    assert motions[0].granted_count == 2
    assert motions[0].dismissed_count == 1
    assert motions[0].p50_median_days == 181.0


# ---------------------------------------------------------------------------
# 5. FastAPI /api/research-intel/* Endpoint Roundtrips
# ---------------------------------------------------------------------------


def test_phase2_research_intel_fastapi_endpoints_roundtrip(
    standalone_api_client: TestClient,
    db_session: Session,
) -> None:
    doc = _create_authority(
        db_session,
        title="Endpoint Roundtrip Corp. v. State",
        neutral_citation="2024:DHC:1234",
        case_reference="(2024) 310 DLT 55",
        court_name="High Court of Delhi",
        forum_level="high_court",
        judges=["Vibhu Bakhru", "Tara Vitasta Ganju"],
        document_text=(
            "IN THE HIGH COURT OF DELHI AT NEW DELHI\n"
            "2024:DHC:1234 | (2024) 310 DLT 55\n"
            "Filed on: 15-01-2024\n"
            "For the Petitioner: Mr. Dayan Krishnan, Sr. Adv.\n"
            "JUDGMENT\n"
            "[Page 1]\n"
            "Per Vibhu Bakhru, J.\n"
            "1. Writ petition under Article 226 of the Constitution of India.\n"
            "[Page 5]\n"
            "2. We hold that principles of natural justice require a speaking order. "
            "The petition is allowed.\n"
        ),
        decision_date=date(2024, 5, 15),
    )
    db_session.commit()

    # 1. Sync & resolve aliases
    sync_res = standalone_api_client.post(f"/api/research-intel/aliases/sync/{doc.id}")
    assert sync_res.status_code == 200, sync_res.text
    assert sync_res.json()["synced_count"] >= 2

    res_alias = standalone_api_client.post(
        "/api/research-intel/aliases/resolve",
        json={"citation": "310 (2024) DLT 55"},
    )
    assert res_alias.status_code == 200
    assert res_alias.json()["resolved"] is True
    assert res_alias.json()["authority_document_id"] == doc.id

    # 2. Tribunals list & order parser
    trib_res = standalone_api_client.get("/api/research-intel/tribunals")
    assert trib_res.status_code == 200
    assert trib_res.json()["total_count"] == 10

    parse_res = standalone_api_client.post(
        "/api/research-intel/tribunals/parse-order",
        json={
            "order_text": (
                "NATIONAL COMPANY LAW TRIBUNAL, MUMBAI BENCH\n"
                "C.P. (IB) No. 901/MB/2024\n"
                "Shri K.R. Saji Kumar, Member (Judicial)\n"
                "ORDER\n1. Petition under Section 7 of IBC, 2016 is hereby admitted."
            )
        },
    )
    assert parse_res.status_code == 200
    assert parse_res.json()["tribunal_code"] == "NCLT"
    assert parse_res.json()["disposition_code"] == "admitted"

    # 3. Editorial extract & get
    ed_post = standalone_api_client.post(f"/api/research-intel/editorial/{doc.id}/extract")
    assert ed_post.status_code == 200
    assert ed_post.json()["bench_type"] == "division_bench"
    assert ed_post.json()["motion_vehicle_code"] == "art_226_writ"

    ed_get = standalone_api_client.get(f"/api/research-intel/editorial/{doc.id}")
    assert ed_get.status_code == 200
    assert ed_get.json()["author_judge_name"] == "Vibhu Bakhru"

    # 4. Point-in-time statutes (accepting DD-MM-YYYY query parameter!)
    pit_res = standalone_api_client.get(
        "/api/research-intel/statutes/arbitration-1996/point-in-time",
        params={
            "section_number": "Section 36",
            "as_of_date": "15-06-2022",
            "compare_to_date": "01-01-2014",
        },
    )
    assert pit_res.status_code == 200, pit_res.text
    assert "fraud or corruption" in pit_res.json()["active_version"]["section_text"]
    assert pit_res.json()["redline"]["added_word_count"] > 10

    # 5. Circulars search & supersession chain
    circ_res = standalone_api_client.get(
        "/api/research-intel/circulars",
        params={"regulator_code": "RBI", "query": "Digital Lending"},
    )
    assert circ_res.status_code == 200
    assert circ_res.json()["total_count"] >= 2
    first_circ_id = circ_res.json()["circulars"][0]["id"]

    chain_res = standalone_api_client.get(f"/api/research-intel/circulars/{first_circ_id}/chain")
    assert chain_res.status_code == 200
    assert len(chain_res.json()["chain"]) == 2

    # 6. Judges, Counsel & Motions analytics
    j_res = standalone_api_client.get("/api/research-intel/analytics/judges")
    assert j_res.status_code == 200
    assert j_res.json()["total_count"] >= 1

    c_res = standalone_api_client.get("/api/research-intel/analytics/counsel")
    assert c_res.status_code == 200
    assert c_res.json()["total_count"] >= 1

    m_res = standalone_api_client.get("/api/research-intel/analytics/motions")
    assert m_res.status_code == 200
    assert m_res.json()["total_count"] == 11
