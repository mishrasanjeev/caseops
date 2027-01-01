"""Dec 31 2026 regression suite covering MOB-016/MOB-017 (Gemini schema FSM bounds),
BUG-002 (eCourtsIndia auto-enrichment & metadata), and BUG-003 (Cause list auto-retrieval).
"""

from __future__ import annotations

from datetime import date
from typing import Any

import pytest
from pydantic import BaseModel, ValidationError

from caseops_api.db.models import (
    CaseTrackingSupportMatrix,
    Company,
    CompanyMembership,
    Matter,
    MatterHearing,
    MatterHearingStatus,
    MatterStatus,
    OfficialCauseListEntry,
    OfficialCauseListSnapshot,
    TrackedCase,
    TrackedCaseBookmark,
    User,
)
from caseops_api.schemas.case_tracking import MatterEcourtsLookupRequest
from caseops_api.schemas.cause_lists import CauseListPreviewRequest
from caseops_api.services.case_tracking import (
    _search_record,
    apply_snapshot,
    lookup_matter_details_from_ecourts,
)
from caseops_api.services.case_tracking_providers import (
    ProviderCaseSnapshot,
    _extract_cause_list_fields,
)
from caseops_api.services.case_tracking_summary import SummaryPayload
from caseops_api.services.cause_lists import preview_cause_list
from caseops_api.services.causelist_providers import (
    _company_slug_blocked_for_causelist,
    _item_from_row,
)
from caseops_api.services.compliance_extraction import _AICompliancePayload
from caseops_api.services.contract_intelligence import (
    _ClauseExtractionPayload,
    _ExtractedClause,
    _ObligationExtractionPayload,
    _PartyClauseExtractionLlmPayload,
    _PlaybookComparisonPayload,
    _PlaybookLlmFinding,
)
from caseops_api.services.corpus_structured import _ExtractionPayload
from caseops_api.services.corpus_title_reextract import _TitleOnly
from caseops_api.services.drafting import _LLMDraftResponse
from caseops_api.services.hearing_packs import _LLMPackResponse
from caseops_api.services.intelligent_reviews import _LLMReview
from caseops_api.services.legal_update_sources import LegalUpdateSummaryPayload
from caseops_api.services.litigation_strategy import _LLMStrategyResponse
from caseops_api.services.llm import GeminiProvider
from caseops_api.services.matter_file_qa import _LLMMatterFileQAResponse
from caseops_api.services.matter_summary import _LLMSummary
from caseops_api.services.official_cause_lists import _match_entry_to_matter
from caseops_api.services.predictive_outcomes import _LLMOutcomeResponse
from caseops_api.services.recommendations import _LLMResponse
from caseops_api.services.research_answers import _LLMResearchAnswer, _PolishLLMOutput
from caseops_api.services.session_context import SessionContext
from caseops_api.services.workspace_assistant import _AssistantLLMResponse

ALL_STRUCTURED_LLM_SCHEMAS: list[type[BaseModel]] = [
    _ClauseExtractionPayload,
    _PlaybookComparisonPayload,
    _ObligationExtractionPayload,
    _PartyClauseExtractionLlmPayload,
    _LLMStrategyResponse,
    _LLMResponse,
    _LLMDraftResponse,
    _LLMResearchAnswer,
    _PolishLLMOutput,
    _AssistantLLMResponse,
    _LLMReview,
    _LLMPackResponse,
    _ExtractionPayload,
    _LLMSummary,
    _LLMOutcomeResponse,
    _AICompliancePayload,
    _LLMMatterFileQAResponse,
    SummaryPayload,
    LegalUpdateSummaryPayload,
    _TitleOnly,
]

STRIPPED_BOUND_KEYS = frozenset(
    {
        "minItems",
        "maxItems",
        "minLength",
        "maxLength",
        "minimum",
        "maximum",
        "exclusiveMinimum",
        "exclusiveMaximum",
        "multipleOf",
        "minProperties",
        "maxProperties",
        "uniqueItems",
        "pattern",
    }
)


def _walk_schema_nodes(node: Any) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    if not isinstance(node, dict):
        return found
    found.append(node)
    for key in ("properties", "$defs", "definitions"):
        mapping = node.get(key)
        if isinstance(mapping, dict):
            for child in mapping.values():
                found.extend(_walk_schema_nodes(child))
    for key in ("anyOf", "oneOf", "allOf", "prefixItems"):
        seq = node.get(key)
        if isinstance(seq, list):
            for child in seq:
                found.extend(_walk_schema_nodes(child))
    for key in ("items", "not", "if", "then", "else", "contains"):
        child = node.get(key)
        if isinstance(child, list):
            for item in child:
                found.extend(_walk_schema_nodes(item))
        elif isinstance(child, dict):
            found.extend(_walk_schema_nodes(child))
    return found


@pytest.mark.parametrize("schema_cls", ALL_STRUCTURED_LLM_SCHEMAS, ids=lambda c: c.__name__)
def test_mob016_mob017_all_structured_llm_schemas_strip_fsm_bounds_and_stay_closed(
    schema_cls: type[BaseModel],
) -> None:
    """Every product-wide structured LLM schema must strip Gemini FSM-exploding
    grammar bounds on the wire while keeping additionalProperties=False closed."""
    wire_schema = GeminiProvider._strict_json_schema(schema_cls)
    nodes = _walk_schema_nodes(wire_schema)
    assert nodes, f"{schema_cls.__name__} produced empty schema"
    for node in nodes:
        leaked = STRIPPED_BOUND_KEYS.intersection(node.keys())
        assert not leaked, f"{schema_cls.__name__} leaked FSM-exploding bounds {leaked} in {node}"
        if node.get("type") == "object" or "properties" in node:
            assert node.get("additionalProperties") is False, (
                f"{schema_cls.__name__} object node was not closed: {node}"
            )


def test_mob016_mob017_local_pydantic_validation_stays_strict_with_verbose_clauses() -> None:
    """Stripping wire bounds must not loosen local Pydantic validation, and verbose
    extracted clauses / playbook summaries must validate cleanly for clamping."""
    with pytest.raises(ValidationError):
        _ClauseExtractionPayload.model_validate_json('{"clauses": [], "unexpected_field": 1}')

    clause = _ExtractedClause(
        clause_type="indemnity",
        title="Indemnification and Hold Harmless Obligations of Vendor " + ("X" * 240),
        clause_text="Clause body " + ("Y" * 4500),
        risk_level="high",
        rationale="Detailed rationale " + ("Z" * 800),
    )
    assert len(clause.title) > 255
    assert len(clause.clause_text) > 4000

    finding = _PlaybookLlmFinding(
        rule_name="Indemnity Cap",
        status="deviation",
        summary="Long explanation " + ("A" * 700),
    )
    assert len(finding.summary) > 500


def test_bug002_extract_cause_list_fields_splits_combined_court_and_judge() -> None:
    """Combined eCourtsIndia courtNoAndJudge fields must split into court_number and judge_name."""
    raw = {
        "courtNoAndJudge": "Court No. 7 - Hon'ble Justice Rekha Palli",
        "itemNo": "14",
        "filingNumber": "FIL/2026/8891",
    }
    court_no, item_no, judge_name = _extract_cause_list_fields(raw)
    assert court_no == "Court No. 7"
    assert judge_name == "Hon'ble Justice Rekha Palli"
    assert item_no == "14"


def test_bug002_search_record_preserves_metadata_and_filing_number() -> None:
    """_search_record must keep snapshot metadata (court/item/judge/filing_number)."""
    snap = ProviderCaseSnapshot(
        provider="ecourts_india_api",
        cnr_number="DLHC010123452026",
        case_number="CS(COMM) 412/2026",
        court_code="DLHC01",
        court_name="High Court of Delhi",
        case_title="Alpha Corp vs. Beta Ltd",
        party_names=["Alpha Corp", "Beta Ltd"],
        current_status="Pending",
        current_stage="Arguments",
        next_hearing_on=date(2027, 1, 15),
        metadata={
            "court_number": "Court 4",
            "item_number": "19",
            "judge_name": "Justice Prathiba M. Singh",
            "filing_number": "CS-FIL-901/2026",
            "filing_date": "2026-06-12",
        },
    )
    record = _search_record(snap)
    assert record.metadata["court_number"] == "Court 4"
    assert record.metadata["item_number"] == "19"
    assert record.metadata["judge_name"] == "Justice Prathiba M. Singh"
    assert record.metadata["filing_number"] == "CS-FIL-901/2026"


def test_bug003_causelist_camelcase_parsing_and_qa_gates() -> None:
    """eCourtsIndia camelCase cause-list rows must parse court/item/judge cleanly, and
    interactive QA on test-legal must be permitted while automated QA bots remain blocked."""
    row = _item_from_row(
        {
            "cnrNumber": "DLHC010123452026",
            "caseNumber": "CS(COMM) 412/2026",
            "caseTitle": "Alpha Corp vs. Beta Ltd",
            "courtNoAndJudge": "Court Room 12 - Hon'ble Justice C. Hari Shankar",
            "itemNo": "23",
            "purpose": "Final Arguments",
        },
        default_date=date(2027, 2, 10),
    )
    assert row is not None
    assert row.cnr_number == "DLHC010123452026"
    assert row.court_number == "Court Room 12"
    assert row.judge_name == "Hon'ble Justice C. Hari Shankar"
    assert row.item_number == "23"

    # Automated QA bots are ALWAYS blocked even when interactive=True
    assert _company_slug_blocked_for_causelist("caseops-qa", interactive=False) is True
    assert _company_slug_blocked_for_causelist("caseops-qa", interactive=True) is True
    assert _company_slug_blocked_for_causelist("caseops-ip-qa", interactive=True) is True
    # test-legal is blocked on background scheduled jobs, allowed on interactive user click
    assert _company_slug_blocked_for_causelist("test-legal", interactive=False) is True
    assert _company_slug_blocked_for_causelist("test-legal", interactive=True) is False
    # Normal customer tenants are allowed on both
    assert _company_slug_blocked_for_causelist("acme-law", interactive=False) is False


def test_bug003_exact_cnr_match_succeeds_with_generic_ecourts_snapshot_court() -> None:
    """A 16-char exact CNR match must match even when snapshot_court is the generic
    'District & Taluka Court (eCourtsIndia)' fallback."""
    matter = Matter(
        id="m-cnr-1",
        company_id="c-1",
        matter_code="LIT-CNR-1",
        title="Alpha v. Beta",
        practice_area="Litigation",
        forum_level="high_court",
        status=MatterStatus.ACTIVE,
        court_name="High Court of Delhi",
        cnr_number="DLHC010123452026",
        case_number="CS(COMM) 412/2026",
    )
    matched, match_status, reason = _match_entry_to_matter(
        visible_matters=[matter],
        snapshot_court="District & Taluka Court (eCourtsIndia)",
        cnr_number="DLHC010123452026",
        case_type="CS(COMM)",
        case_number="CS(COMM) 412/2026",
        case_year=2026,
        case_title="Alpha v. Beta",
    )
    assert matched is matter
    assert match_status == "matched"
    assert "DLHC010123452026" in reason


def test_bug002_and_bug003_apply_snapshot_backfills_matter_and_preview_enriches_rows(
    client: Any,
) -> None:
    """apply_snapshot must backfill blank Matter fields without clobbering manual values,
    and preview_cause_list must enrich missing court/item/judge from TrackedCaseBookmark
    and surface matched OfficialCauseListEntry rows."""
    from sqlalchemy import select

    from caseops_api.db.session import get_session_factory

    boot = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": "Dec31 Chambers",
            "company_slug": "dec31-chambers",
            "company_type": "law_firm",
            "owner_full_name": "Adv. Dec31",
            "owner_email": "adv@dec31.in",
            "owner_password": "Password123!",
        },
    )
    assert boot.status_code == 200, boot.text
    headers = {"Authorization": f"Bearer {boot.json()['access_token']}"}

    m1_resp = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "matter_code": "DEC31-001",
            "title": "Manual Case Title Must Stay",
            "practice_area": "Commercial Litigation",
            "forum_level": "high_court",
            "court_name": "High Court of Delhi",
            "cnr_number": "DLHC010998872026",
            "case_number": "CS(COMM) 777/2026",
        },
    )
    assert m1_resp.status_code == 200, m1_resp.text
    matter1_id = m1_resp.json()["id"]

    m2_resp = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "matter_code": "DEC31-002",
            "title": "Official Only Matter",
            "practice_area": "Litigation",
            "forum_level": "high_court",
            "court_name": "High Court of Delhi",
            "case_number": "W.P.(C) 888/2026",
        },
    )
    assert m2_resp.status_code == 200, m2_resp.text
    matter2_id = m2_resp.json()["id"]

    hearing_day = date(2027, 2, 10)
    with get_session_factory()() as db_session:
        company = db_session.scalar(select(Company).where(Company.slug == "dec31-chambers"))
        assert company is not None
        user = db_session.scalar(select(User).where(User.email == "adv@dec31.in"))
        assert user is not None
        membership = db_session.scalar(
            select(CompanyMembership).where(
                CompanyMembership.company_id == company.id,
                CompanyMembership.user_id == user.id,
            )
        )
        assert membership is not None
        matter = db_session.scalar(select(Matter).where(Matter.id == matter1_id))
        assert matter is not None

        tracked = TrackedCase(
            company_id=company.id,
            provider="ecourts_india_api",
            identity_key="cnr:DLHC010998872026",
            cnr_number="DLHC010998872026",
            normalized_cnr_number="DLHC010998872026",
            case_number="CS(COMM) 777/2026",
            court_name="High Court of Delhi",
            case_title="Provider Title Should Not Clobber",
        )
        db_session.add(tracked)
        db_session.flush()
        bookmark = TrackedCaseBookmark(
            company_id=company.id,
            tracked_case_id=tracked.id,
            created_by_membership_id=membership.id,
            matter_id=matter.id,
            scope_key=f"matter:{matter.id}",
            active_scope_key=f"matter:{matter.id}",
            is_archived=False,
        )
        db_session.add(bookmark)
        db_session.flush()

        snap = ProviderCaseSnapshot(
            provider="ecourts_india_api",
            cnr_number="DLHC010998872026",
            case_number="CS(COMM) 777/2026",
            court_code="DLHC01",
            court_name="High Court of Delhi",
            case_title="Provider Title Should Not Clobber",
            party_names=["Sunrise Industries", "Moonlight Traders"],
            current_status="Pending",
            current_stage="Notice",
            next_hearing_on=hearing_day,
            metadata={
                "court_number": "Court 11",
                "item_number": "42",
                "judge_name": "Hon'ble Justice Navin Chawla",
                "filing_number": "FIL-777/2026",
                "filing_date": "2026-08-05",
            },
        )
        ctx = SessionContext(
            company=company,
            user=user,
            membership=membership,
        )
        apply_snapshot(
            db_session,
            context=ctx,
            tracked_case=tracked,
            snapshot=snap,
        )
        db_session.flush()

        # BUG-002: blank fields backfilled on Matter, manual title preserved
        assert matter.title == "Manual Case Title Must Stay"
        assert matter.judge_name == "Hon'ble Justice Navin Chawla"
        assert matter.filing_number == "FIL-777/2026"
        assert matter.filing_date == date(2026, 8, 5)
        assert matter.client_name == "Sunrise Industries"
        assert matter.opposing_party == "Moonlight Traders"

        # Add a hearing row with blank court/item to prove TrackedCaseBookmark enrichment
        hearing = MatterHearing(
            company_id=company.id,
            matter_id=matter.id,
            hearing_on=hearing_day,
            status=MatterHearingStatus.SCHEDULED,
            forum_name="High Court of Delhi",
            court_number=None,
            item_number=None,
            purpose="Arguments",
        )
        db_session.add(hearing)

        cl_snap = OfficialCauseListSnapshot(
            company_id=company.id,
            court_name="High Court of Delhi",
            normalized_court_name="high court of delhi",
            listing_date=hearing_day,
            source_name="eCourtsIndia API",
            connector_status="matched",
        )
        db_session.add(cl_snap)
        db_session.flush()
        db_session.add(
            OfficialCauseListEntry(
                company_id=company.id,
                snapshot_id=cl_snap.id,
                matter_id=matter2_id,
                listing_date=hearing_day,
                case_number="W.P.(C) 888/2026",
                case_title="Official Only Matter",
                court_number="Court 3",
                item_number="8",
                judge_name="Hon'ble Justice Vibhu Bakhru",
                match_status="matched",
                match_reason="case_number_exact",
            )
        )
        db_session.commit()

        preview = preview_cause_list(
            db_session,
            context=ctx,
            payload=CauseListPreviewRequest(date=hearing_day, source="both"),
        )
        by_code = {r.file_number: r for r in preview.rows}
        assert "DEC31-001" in by_code
        assert by_code["DEC31-001"].court_number == "Court 11"
        assert by_code["DEC31-001"].item_number == "42"
        assert by_code["DEC31-001"].judge_name == "Hon'ble Justice Navin Chawla"
        assert "DEC31-002" in by_code
        assert by_code["DEC31-002"].court_number == "Court 3"
        assert by_code["DEC31-002"].item_number == "8"
        assert by_code["DEC31-002"].judge_name == "Hon'ble Justice Vibhu Bakhru"

        res = lookup_matter_details_from_ecourts(
            db_session,
            context=ctx,
            payload=MatterEcourtsLookupRequest(cnr_number="DLHC010998872026"),
        )
        assert res.found is True
        assert res.filing_number == "FIL-777/2026"
        assert res.judge_name == "Hon'ble Justice Navin Chawla"
        assert res.court_forum_number == "Court 11"
        assert res.item_number == "42"
        _ = CaseTrackingSupportMatrix
