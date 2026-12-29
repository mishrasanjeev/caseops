"""Court / Bench / Judge read-only routes (§7.1).

v1 is read-only. Admin workflows for adding custom courts / benches /
judges per tenant come later — there's no product need until a firm
has a matter in a court we haven't catalogued, and when that happens
the `Matter.court_name` freeform column still works.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query

from caseops_api.api.dependencies import DbSession, get_current_context
from caseops_api.services.courts_analytics import (
    AnalyticsCount,
    AuthorityAnalyticsCase,
    AuthorityStub,
    CourtProfileResponse,
    CourtRecord,
    CourtsListResponse,
    DecisionVolumePoint,
    DescriptiveAnalytics,
    ForumCatalogEntryRecord,
    ForumCatalogResolveResponse,
    ForumCatalogResponse,
    JudgeAliasListResponse,
    JudgeAliasRecord,
    JudgeAppointmentRecord,
    JudgeAuthoritiesResponse,
    JudgeCoverageState,
    JudgeListRecord,
    JudgeProfileAliasRecord,
    JudgeProfileResponse,
    JudgeRecord,
    JudgesListResponse,
    MappedJudgeAuthorityRecord,
    PracticeAreaCount,
    PracticeAreaTrendPoint,
    _judge_authority_page,
    _judge_mapping_counts,
    _practice_area_histogram,
    build_court_profile,
    build_judge_profile,
    list_active_courts,
    list_catalog_judge_aliases,
    list_judges_for_court,
    list_mapped_judge_authorities,
    list_public_forum_catalog,
    resolve_public_forum_catalog,
)
from caseops_api.services.session_context import SessionContext

router = APIRouter()
CurrentContext = Annotated[SessionContext, Depends(get_current_context)]


@router.get(
    "/",
    response_model=CourtsListResponse,
    summary="List every court the catalog knows about",
)
def list_courts(
    context: CurrentContext,
    session: DbSession,
    forum_level: str | None = None,
) -> CourtsListResponse:
    # The context is consumed only to enforce the auth check — every
    # authenticated user can browse the master catalog. Kept as an
    # explicit parameter so the role-guard sweep sees a SessionContext
    # dependency on the route.
    _ = context
    return list_active_courts(session, forum_level=forum_level)


@router.get(
    "/forum-catalog",
    response_model=ForumCatalogResponse,
    summary="List the public LegalWorkspace forum selector catalog",
)
def list_forum_catalog(
    context: CurrentContext,
    session: DbSession,
    forum_type: str | None = None,
    state: str | None = None,
) -> ForumCatalogResponse:
    # Authentication is required, but the returned catalog is public product
    # metadata only. No company_id, matter count, or tenant-derived field is
    # selected here.
    _ = context
    return list_public_forum_catalog(session, forum_type=forum_type, state=state)


@router.get(
    "/forum-catalog/resolve",
    response_model=ForumCatalogResolveResponse,
    summary="Resolve an exact court name or reviewed alias",
)
def resolve_forum_catalog_entry(
    context: CurrentContext,
    session: DbSession,
    query: str = Query(min_length=2, max_length=255),
    forum_type: str | None = Query(default=None, max_length=40),
    state: str | None = Query(default=None, max_length=120),
    district: str | None = Query(default=None, max_length=120),
) -> ForumCatalogResolveResponse:
    _ = context
    return resolve_public_forum_catalog(
        session,
        query=query,
        forum_type=forum_type,
        state=state,
        district=district,
    )


@router.get(
    "/{court_id}/judges",
    response_model=JudgesListResponse,
    summary="List judges recorded against the given court",
)
def list_court_judges(
    court_id: str,
    context: CurrentContext,
    session: DbSession,
) -> JudgesListResponse:
    _ = context
    return list_judges_for_court(session, court_id=court_id)


# Slice D admin surface (MOD-TS-001-E, 2026-04-25 follow-up).
# Declared BEFORE the /judges/{judge_id} catch-all so FastAPI's
# in-order matching picks "aliases" as a literal segment.
@router.get(
    "/judges/aliases",
    response_model=JudgeAliasListResponse,
    summary=(
        "Read-only listing of every judge alias in the catalog, with "
        "the source that contributed it. Powers the /app/admin/"
        "judge-aliases admin page."
    ),
)
def list_judge_aliases(
    context: CurrentContext,
    session: DbSession,
) -> JudgeAliasListResponse:
    _ = context  # auth-gated, no per-tenant scoping (catalog is global)
    return list_catalog_judge_aliases(session)


@router.get(
    "/judges/{judge_id}/authorities",
    response_model=JudgeAuthoritiesResponse,
    summary="Browse bounded, canonical source-backed authorities mapped to one judge.",
)
def list_judge_authorities(
    judge_id: str,
    context: CurrentContext,
    session: DbSession,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    cursor: Annotated[str | None, Query(max_length=1000)] = None,
    year_from: Annotated[int | None, Query(ge=1900, le=2100)] = None,
    year_to: Annotated[int | None, Query(ge=1900, le=2100)] = None,
    mapping_confidence: Annotated[str | None, Query(max_length=24)] = None,
) -> JudgeAuthoritiesResponse:
    del context
    return list_mapped_judge_authorities(
        session,
        judge_id=judge_id,
        limit=limit,
        cursor=cursor,
        year_from=year_from,
        year_to=year_to,
        mapping_confidence=mapping_confidence,
    )


# Declared BEFORE the catch-all /{court_id} route so FastAPI's
# in-order matching picks "judges" as a literal segment instead of
# treating it as a court id.
@router.get(
    "/judges/{judge_id}",
    response_model=JudgeProfileResponse,
    summary="Judge profile — court, your matters before this judge, recent authorities",
)
def get_judge_profile(
    judge_id: str,
    context: CurrentContext,
    session: DbSession,
) -> JudgeProfileResponse:
    return build_judge_profile(
        session,
        company_id=context.company.id,
        judge_id=judge_id,
        context=context,
    )


@router.get(
    "/{court_id}",
    response_model=CourtProfileResponse,
    summary="Court profile — judges + portfolio matters + recent authorities",
)
def get_court_profile(
    court_id: str,
    context: CurrentContext,
    session: DbSession,
) -> CourtProfileResponse:
    return build_court_profile(
        session,
        company_id=context.company.id,
        court_id=court_id,
        context=context,
    )


__all__ = [
    "AnalyticsCount",
    "AuthorityAnalyticsCase",
    "AuthorityStub",
    "CourtProfileResponse",
    "CourtRecord",
    "CourtsListResponse",
    "DecisionVolumePoint",
    "DescriptiveAnalytics",
    "ForumCatalogEntryRecord",
    "ForumCatalogResolveResponse",
    "ForumCatalogResponse",
    "JudgeAliasListResponse",
    "JudgeAliasRecord",
    "JudgeAppointmentRecord",
    "JudgeAuthoritiesResponse",
    "JudgeCoverageState",
    "JudgeListRecord",
    "JudgeProfileAliasRecord",
    "JudgeProfileResponse",
    "JudgeRecord",
    "JudgesListResponse",
    "MappedJudgeAuthorityRecord",
    "PracticeAreaCount",
    "PracticeAreaTrendPoint",
    "_judge_authority_page",
    "_judge_mapping_counts",
    "_practice_area_histogram",
    "router",
]
