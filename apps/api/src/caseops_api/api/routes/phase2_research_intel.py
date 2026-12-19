"""FastAPI routes for Phase 2 Research Intelligence, Point-in-Time Statutes & Analytics.

Mounted by coordinator at `/api/research-intel`.
"""

from __future__ import annotations

import re
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query

from caseops_api.api.dependencies import (
    DbSession,
    get_current_context,
    require_capability,
)
from caseops_api.core.errors import NotFoundError
from caseops_api.db.models import (
    AuthorityDocument,
    AuthorityEditorialMetadata,
    RegulatoryCircular,
)
from caseops_api.schemas.phase2_research_intel import (
    AuthorityEditorialMetadataResponse,
    AvailableStatuteOption,
    CircularSupersessionChainResponse,
    CitationAliasRecord,
    CitationAliasResolveRequest,
    CitationAliasResolveResponse,
    CitationAliasSyncResponse,
    CounselFirmAnalyticsResponse,
    CounselFirmProfileRecord,
    JudgeContextAnalyticsResponse,
    JudgeContextProfileRecord,
    MotionVehicleAnalyticsRecord,
    MotionVehicleAnalyticsResponse,
    RedlineDiffRecord,
    RedlineTokenRecord,
    RegulatoryCircularListResponse,
    RegulatoryCircularRecord,
    StatutePointInTimeResponse,
    StatuteVersionRecord,
    TribunalForumRecord,
    TribunalOrderParseRequest,
    TribunalOrderParseResponse,
    TribunalRegistryListResponse,
)
from caseops_api.services.citation_alias_graph import (
    normalize_citation_alias_key,
    populate_citation_point_of_law,
    resolve_citation_across_aliases,
    sync_authority_citation_aliases,
)
from caseops_api.services.litigation_analytics_v2 import (
    get_counsel_firm_analytics,
    get_judge_context_analytics,
    get_motion_vehicle_analytics,
)
from caseops_api.services.point_in_time_statutes import (
    PointInTimeVersionView,
    get_circular_supersession_chain,
    get_statute_point_in_time,
    search_regulatory_circulars,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import company_today
from caseops_api.services.tribunal_and_editorial_intel import (
    extract_and_persist_editorial_metadata,
    get_or_extract_editorial_metadata,
    list_tribunal_registry,
    parse_tribunal_order,
)

router = APIRouter()
CurrentSessionContext = Annotated[SessionContext, Depends(get_current_context)]
ResearchMutationContext = Annotated[
    SessionContext,
    Depends(require_capability("authorities:search")),
]

_DMY_DATE_RE = re.compile(r"^([0-3][0-9])[-/]([0-1][0-9])[-/]((?:19|20)[0-9]{2})$")


def _parse_flexible_date(raw: str | None, *, field_name: str) -> date | None:
    if raw is None or not raw.strip():
        return None
    trimmed = raw.strip()
    m_dmy = _DMY_DATE_RE.match(trimmed)
    if m_dmy:
        try:
            return date(int(m_dmy.group(3)), int(m_dmy.group(2)), int(m_dmy.group(1)))
        except ValueError as exc:
            raise HTTPException(
                status_code=422,
                detail=f"Invalid calendar date for '{field_name}': {trimmed}",
            ) from exc
    try:
        return date.fromisoformat(trimmed)
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail=f"Invalid date format for '{field_name}' (expected YYYY-MM-DD or DD-MM-YYYY).",
        ) from exc


def _serialize_editorial(meta: AuthorityEditorialMetadata) -> AuthorityEditorialMetadataResponse:
    return AuthorityEditorialMetadataResponse(
        id=meta.id,
        authority_document_id=meta.authority_document_id,
        coram_size=meta.coram_size,
        bench_type=meta.bench_type,
        author_judge_name=meta.author_judge_name,
        concurring_judges=list(meta.concurring_judges_json or []),
        dissenting_judges=list(meta.dissenting_judges_json or []),
        disposition_code=meta.disposition_code,
        prevailing_party_side=meta.prevailing_party_side,
        motion_vehicle_code=meta.motion_vehicle_code,
        filing_date=meta.filing_date,
        disposal_days=meta.disposal_days,
        headnotes=list(meta.headnotes_json or []),
        counsel_appearances=list(meta.counsel_appearances_json or []),
        doctrinal_quotes=list(meta.doctrinal_quotes_json or []),
        pinpoint_page_map=dict(meta.pinpoint_page_map_json or {}),
        extraction_method=meta.extraction_method,
    )


def _serialize_version(ver: PointInTimeVersionView) -> StatuteVersionRecord:
    return StatuteVersionRecord(
        id=ver.id,
        statute_id=ver.statute_id,
        statute_section_id=ver.statute_section_id,
        section_number=ver.section_number,
        version_label=ver.version_label,
        effective_from=ver.effective_from,
        effective_to=ver.effective_to,
        amending_act_title=ver.amending_act_title,
        gazette_notification_ref=ver.gazette_notification_ref,
        section_text=ver.provision_body,
        change_summary=ver.change_summary,
        source_url=ver.source_url,
        is_current=ver.is_current,
    )


def _serialize_circular(row: RegulatoryCircular) -> RegulatoryCircularRecord:
    return RegulatoryCircularRecord(
        id=row.id,
        regulator_code=row.regulator_code,
        circular_number=row.circular_number,
        title=row.title,
        document_kind=row.document_kind,
        issue_date=row.issue_date,
        effective_from=row.effective_from,
        legal_status=row.legal_status,
        superseded_by_ref=row.superseded_by_ref,
        supersedes_refs=list(row.supersedes_refs_json or []),
        related_statute_codes=list(row.related_statute_codes_json or []),
        summary=row.summary,
        body_text=row.body_text,
        source_url=row.source_url,
        content_sha256=row.content_sha256,
    )


@router.post(
    "/aliases/resolve",
    response_model=CitationAliasResolveResponse,
    summary=(
        "Resolve any parallel Indian reporter, neutral citation, or docket variant across aliases."
    ),
)
def post_resolve_citation_alias(
    payload: CitationAliasResolveRequest,
    context: ResearchMutationContext,
    session: DbSession,
) -> CitationAliasResolveResponse:
    _ = context
    result = resolve_citation_across_aliases(session, payload.citation)
    if result is None:
        return CitationAliasResolveResponse(
            resolved=False,
            query=payload.citation.strip(),
            normalized_query=normalize_citation_alias_key(payload.citation),
        )
    return CitationAliasResolveResponse(
        resolved=True,
        query=result.query,
        normalized_query=result.normalized_query,
        matched_via=result.matched_via,
        authority_document_id=result.authority_document_id,
        title=result.title,
        court_name=result.court_name,
        neutral_citation=result.neutral_citation,
        case_reference=result.case_reference,
        decision_year=result.decision_year,
        aliases=[
            CitationAliasRecord(
                alias_kind=a.alias_kind,
                reporter_code=a.reporter_code,
                citation_display=a.citation_display,
                normalized_alias=a.normalized_alias,
                court_code=a.court_code,
                decision_year=a.decision_year,
                is_primary=a.is_primary,
                confidence=a.confidence,
                source=a.source,
            )
            for a in result.aliases
        ],
    )


@router.post(
    "/aliases/sync/{authority_id}",
    response_model=CitationAliasSyncResponse,
    summary="Extract header-only parallel aliases and populate outgoing point-of-law citations.",
)
def post_sync_authority_aliases(
    authority_id: str,
    context: ResearchMutationContext,
    session: DbSession,
) -> CitationAliasSyncResponse:
    _ = context
    doc = session.get(AuthorityDocument, authority_id)
    if doc is None:
        raise NotFoundError(f"Authority document '{authority_id}' not found.")
    synced = sync_authority_citation_aliases(session, doc)
    updated_cits = populate_citation_point_of_law(session, doc)
    session.commit()
    return CitationAliasSyncResponse(
        authority_document_id=doc.id,
        synced_count=len(synced),
        point_of_law_citations_updated=len(updated_cits),
        aliases=[
            CitationAliasRecord(
                alias_kind=row.alias_kind,
                reporter_code=row.reporter_code or "OTHER",
                citation_display=row.citation_display,
                normalized_alias=row.normalized_alias,
                court_code=row.court_code,
                decision_year=row.decision_year,
                is_primary=row.is_primary,
                confidence=row.confidence,
                source=row.source,
            )
            for row in synced
        ],
    )


@router.get(
    "/tribunals",
    response_model=TribunalRegistryListResponse,
    summary="List the 10 specialized Indian tribunals and regulatory adjudicatory fora.",
)
def get_tribunal_registry(
    context: CurrentSessionContext,
) -> TribunalRegistryListResponse:
    _ = context
    specs = list_tribunal_registry()
    return TribunalRegistryListResponse(
        total_count=len(specs),
        tribunals=[
            TribunalForumRecord(
                code=s.code,
                full_name=s.full_name,
                short_label=s.short_label,
                parent_statute=s.parent_statute,
                appellate_forum=s.appellate_forum,
                member_composition=s.member_composition,
                principal_seat=s.principal_seat,
                benches=list(s.benches),
                docket_prefixes=list(s.docket_prefixes),
                practice_domain=s.practice_domain,
            )
            for s in specs
        ],
    )


@router.post(
    "/tribunals/parse-order",
    response_model=TribunalOrderParseResponse,
    summary="Deterministically parse an order or judgment from any of the 10 Indian tribunals.",
)
def post_parse_tribunal_order(
    payload: TribunalOrderParseRequest,
    context: ResearchMutationContext,
) -> TribunalOrderParseResponse:
    _ = context
    parsed = parse_tribunal_order(payload.order_text, tribunal_hint=payload.tribunal_hint)
    return TribunalOrderParseResponse(
        tribunal_code=parsed.tribunal_code,
        tribunal_name=parsed.tribunal_name,
        bench_location=parsed.bench_location,
        docket_number=parsed.docket_number,
        coram_judicial_members=parsed.coram_judicial_members,
        coram_technical_members=parsed.coram_technical_members,
        statutory_provisions=parsed.statutory_provisions,
        disposition_code=parsed.disposition_code,
        operative_summary=parsed.operative_summary,
    )


@router.get(
    "/editorial/{authority_id}",
    response_model=AuthorityEditorialMetadataResponse,
    summary=(
        "Fetch or extract structured editorial headnotes, coram, counsel, and pinpoint page map."
    ),
)
def get_editorial_metadata_endpoint(
    authority_id: str,
    context: CurrentSessionContext,
    session: DbSession,
) -> AuthorityEditorialMetadataResponse:
    _ = context
    meta = get_or_extract_editorial_metadata(session, authority_id)
    session.commit()
    return _serialize_editorial(meta)


@router.post(
    "/editorial/{authority_id}/extract",
    response_model=AuthorityEditorialMetadataResponse,
    summary="Force deterministic re-extraction of editorial metadata for an authority.",
)
def post_extract_editorial_metadata_endpoint(
    authority_id: str,
    context: ResearchMutationContext,
    session: DbSession,
) -> AuthorityEditorialMetadataResponse:
    _ = context
    meta = extract_and_persist_editorial_metadata(session, authority_id)
    session.commit()
    return _serialize_editorial(meta)


@router.get(
    "/statutes/{statute_id}/point-in-time",
    response_model=StatutePointInTimeResponse,
    summary=(
        "Retrieve point-in-time statutory provision text, version timeline, and word-level redline."
    ),
)
def get_statute_point_in_time_endpoint(
    statute_id: str,
    context: CurrentSessionContext,
    session: DbSession,
    as_of_date: Annotated[str | None, Query()] = None,
    compare_to_date: Annotated[str | None, Query()] = None,
    section_number: Annotated[str | None, Query()] = None,
) -> StatutePointInTimeResponse:
    effective_as_of = _parse_flexible_date(as_of_date, field_name="as_of_date") or company_today(
        context.company
    )
    parsed_compare = _parse_flexible_date(compare_to_date, field_name="compare_to_date")
    data = get_statute_point_in_time(
        session,
        statute_id=statute_id,
        as_of_date=effective_as_of,
        section_number=section_number,
        compare_to_date=parsed_compare,
    )
    session.commit()
    return StatutePointInTimeResponse(
        statute_id=data.statute_id,
        statute_short_name=data.statute_short_name,
        statute_long_name=data.statute_long_name,
        section_number=data.section_number,
        as_of_date=data.as_of_date,
        compare_to_date=data.compare_to_date,
        resolution_status=data.resolution_status,
        active_version=_serialize_version(data.active_version) if data.active_version else None,
        compared_version=(
            _serialize_version(data.compared_version) if data.compared_version else None
        ),
        redline=(
            RedlineDiffRecord(
                tokens=[RedlineTokenRecord(op=t.op, text=t.text) for t in data.redline.tokens],
                added_word_count=data.redline.added_word_count,
                removed_word_count=data.redline.removed_word_count,
                unchanged_word_count=data.redline.unchanged_word_count,
                similarity_ratio=data.redline.similarity_ratio,
            )
            if data.redline
            else None
        ),
        timeline=[_serialize_version(v) for v in data.timeline],
        available_sections=data.available_sections,
        available_statutes=[AvailableStatuteOption(**opt) for opt in data.available_statutes],
    )


@router.get(
    "/circulars",
    response_model=RegulatoryCircularListResponse,
    summary="Search RBI, SEBI, MCA, CBIC-GST, and IBBI regulatory circulars and master directions.",
)
def get_regulatory_circulars_endpoint(
    context: CurrentSessionContext,
    session: DbSession,
    regulator_code: Annotated[str | None, Query()] = None,
    query: Annotated[str | None, Query()] = None,
    legal_status: Annotated[str | None, Query()] = None,
) -> RegulatoryCircularListResponse:
    _ = context
    rows = search_regulatory_circulars(
        session,
        regulator_code=regulator_code,
        query=query,
        legal_status=legal_status,
    )
    session.commit()
    return RegulatoryCircularListResponse(
        total_count=len(rows),
        circulars=[_serialize_circular(r) for r in rows],
    )


@router.get(
    "/circulars/{circular_id}/chain",
    response_model=CircularSupersessionChainResponse,
    summary="Get full ancestor-to-successor supersession lineage for a regulatory circular.",
)
def get_circular_supersession_chain_endpoint(
    circular_id: str,
    context: CurrentSessionContext,
    session: DbSession,
) -> CircularSupersessionChainResponse:
    _ = context
    chain_data = get_circular_supersession_chain(session, circular_id)
    session.commit()
    return CircularSupersessionChainResponse(
        focus_circular=_serialize_circular(chain_data.focus_circular),
        ancestors=[_serialize_circular(r) for r in chain_data.ancestors],
        successors=[_serialize_circular(r) for r in chain_data.successors],
        currently_in_force=(
            _serialize_circular(chain_data.currently_in_force)
            if chain_data.currently_in_force
            else None
        ),
        chain=[_serialize_circular(r) for r in chain_data.chain],
    )


@router.get(
    "/analytics/judges",
    response_model=JudgeContextAnalyticsResponse,
    summary=(
        "Lexis Context & Lex Machina judge authoring/dissent, Wilson 95% CI, and doctrinal quotes."
    ),
)
def get_judge_analytics_endpoint(
    context: CurrentSessionContext,
    session: DbSession,
    judge_name: Annotated[str | None, Query()] = None,
    court_name: Annotated[str | None, Query()] = None,
) -> JudgeContextAnalyticsResponse:
    _ = context
    items = get_judge_context_analytics(session, judge_name=judge_name, court_name=court_name)
    return JudgeContextAnalyticsResponse(
        total_count=len(items),
        judges=[
            JudgeContextProfileRecord(
                judge_name=i.judge_name,
                court_name=i.court_name,
                total_decisions=i.total_decisions,
                authored_count=i.authored_count,
                concurring_count=i.concurring_count,
                dissenting_count=i.dissenting_count,
                dissent_rate=i.dissent_rate,
                grant_count=i.grant_count,
                grant_rate=i.grant_rate,
                wilson_ci_lower=i.wilson_ci_lower,
                wilson_ci_upper=i.wilson_ci_upper,
                top_cited_authorities=i.top_cited_authorities,
                doctrinal_quotes=i.doctrinal_quotes,
                motion_breakdown=i.motion_breakdown,
                sample_source=i.sample_source,
            )
            for i in items
        ],
    )


@router.get(
    "/analytics/counsel",
    response_model=CounselFirmAnalyticsResponse,
    summary="Entity-resolved Senior Advocate, Counsel, and Law Firm litigation analytics.",
)
def get_counsel_analytics_endpoint(
    context: CurrentSessionContext,
    session: DbSession,
    query: Annotated[str | None, Query()] = None,
    court_name: Annotated[str | None, Query()] = None,
) -> CounselFirmAnalyticsResponse:
    _ = context
    items = get_counsel_firm_analytics(session, query=query, court_name=court_name)
    return CounselFirmAnalyticsResponse(
        total_count=len(items),
        counsel_entities=[
            CounselFirmProfileRecord(
                entity_key=i.entity_key,
                display_name=i.display_name,
                designation=i.designation,
                total_appearances=i.total_appearances,
                petitioner_appearances=i.petitioner_appearances,
                respondent_appearances=i.respondent_appearances,
                petitioner_share=i.petitioner_share,
                respondent_share=i.respondent_share,
                win_count=i.win_count,
                grant_rate=i.grant_rate,
                wilson_ci_lower=i.wilson_ci_lower,
                wilson_ci_upper=i.wilson_ci_upper,
                appearances_by_forum=i.appearances_by_forum,
                bench_familiarity=i.bench_familiarity,
                top_motion_vehicles=i.top_motion_vehicles,
                sample_source=i.sample_source,
            )
            for i in items
        ],
    )


@router.get(
    "/analytics/motions",
    response_model=MotionVehicleAnalyticsResponse,
    summary=(
        "Grant rates, Wilson 95% CIs, and p25/p50/p75/p90 disposal quantiles across motion "
        "vehicles."
    ),
)
def get_motion_analytics_endpoint(
    context: CurrentSessionContext,
    session: DbSession,
    court_name: Annotated[str | None, Query()] = None,
    motion_code: Annotated[str | None, Query()] = None,
) -> MotionVehicleAnalyticsResponse:
    _ = context
    items = get_motion_vehicle_analytics(session, court_name=court_name, motion_code=motion_code)
    return MotionVehicleAnalyticsResponse(
        total_count=len(items),
        motions=[
            MotionVehicleAnalyticsRecord(
                motion_code=i.motion_code,
                motion_label=i.motion_label,
                court_scope=i.court_scope,
                total_decided=i.total_decided,
                granted_count=i.granted_count,
                partial_grant_count=i.partial_grant_count,
                dismissed_count=i.dismissed_count,
                grant_rate=i.grant_rate,
                partial_grant_rate=i.partial_grant_rate,
                dismissal_rate=i.dismissal_rate,
                wilson_ci_lower=i.wilson_ci_lower,
                wilson_ci_upper=i.wilson_ci_upper,
                duration_sample_size=i.duration_sample_size,
                p25_days=i.p25_days,
                p50_median_days=i.p50_median_days,
                p75_days=i.p75_days,
                p90_days=i.p90_days,
                sample_source=i.sample_source,
            )
            for i in items
        ],
    )


__all__ = ["CurrentSessionContext", "router"]
