"""Statute + Bare Acts read API — Slice S2 (MOD-TS-017).

Per docs/PRD_STATUTE_MODEL_2026-04-25.md §3 Slice S2. v1 surface is
read-only; matter reference + drafting prompt extension lands in
Slice S4. v1 endpoints:

- GET /api/statutes — list every Act in the catalog
- GET /api/statutes/{statute_id} — Act detail + section count
- GET /api/statutes/{statute_id}/sections — sections under an Act
- GET /api/statutes/{statute_id}/sections/{section_number} — one
  section detail (text + url + parent + cross-refs)

All endpoints are auth-gated (catalog is global; no per-tenant
scoping). 404 on unknown id / section_number.
"""

from __future__ import annotations

from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Response, status

from caseops_api.api.dependencies import (
    DbSession,
    get_current_context,
    require_capability,
)
from caseops_api.schemas.legal_updates import (
    LegalUpdateActionRequest,
    LegalUpdateDigestPreviewResponse,
    LegalUpdateListResponse,
    LegalUpdateRecord,
    LegalUpdateRunRequest,
    LegalUpdateRunResponse,
    LegalUpdateSourceRecordListResponse,
    LegalUpdateSourceRunRecord,
    LegalUpdateWatchlistCreateRequest,
    LegalUpdateWatchlistListResponse,
    LegalUpdateWatchlistRecord,
    LegalUpdateWatchlistUpdateRequest,
    StatuteAmendmentHistoryResponse,
)
from caseops_api.services.legal_update_sources import (
    list_source_records,
    sync_source,
)
from caseops_api.services.legal_updates import (
    create_legal_update_watchlist,
    list_legal_update_watchlists,
    list_legal_updates,
    preview_legal_update_digest,
    run_legal_update_watchlist,
    update_legal_update,
    update_legal_update_watchlist,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.statute_crosswalk import (
    CodePairFilterLiteral,
    StatuteCrosswalkListResponse,
    StatuteSectionCrosswalkResponse,
    get_section_crosswalk,
    list_statute_crosswalk,
)
from caseops_api.services.statute_selection import (
    is_selectable_statute_section as _is_selectable_statute_section,
)
from caseops_api.services.statute_selection import (
    selectable_statute_section_sql as _selectable_statute_section_sql,
)
from caseops_api.services.statute_source_governance import (
    check_statute_section_link,
    create_statute_source_conflict,
    decide_statute_source_conflict,
    decide_statute_source_version,
    propose_statute_source_version,
)
from caseops_api.services.statutes_catalog import (
    MatterStatuteReferenceCreateRequest,
    MatterStatuteReferenceListResponse,
    MatterStatuteReferenceRecord,
    StatuteLinkHealthRecord,
    StatuteListItem,
    StatuteListResponse,
    StatuteRecord,
    StatuteSectionCatalogListItem,
    StatuteSectionDetailResponse,
    StatuteSectionListItem,
    StatuteSectionRecord,
    StatuteSectionsListResponse,
    StatuteSourceConflictCreateRequest,
    StatuteSourceConflictDecisionRequest,
    StatuteSourceConflictRecord,
    StatuteSourceVersionDecisionRequest,
    StatuteSourceVersionListResponse,
    StatuteSourceVersionProposalRequest,
    StatuteSourceVersionRecord,
    StatuteVerificationAuditResponse,
    StatuteVerificationRequest,
    StatuteVerificationSectionListResponse,
    apply_statute_section_verification,
    attach_matter_statute_reference,
    build_statute_verification_audit,
    get_active_statute,
    get_active_statute_amendment_history,
    get_active_statute_section,
    list_active_statute_sections,
    list_active_statutes,
    list_curator_statute_sections,
    list_matter_attached_statute_references,
    list_statute_source_versions,
    remove_matter_statute_reference,
    sync_legal_update_source,
)

router = APIRouter()
matter_scoped_router = APIRouter()
CurrentContext = Annotated[SessionContext, Depends(get_current_context)]
MatterEditor = Annotated[SessionContext, Depends(require_capability("matters:edit"))]
LegalUpdateUser = Annotated[SessionContext, Depends(require_capability("authorities:search"))]
LegalUpdateAdmin = Annotated[SessionContext, Depends(require_capability("notifications:manage"))]


@router.get(
    "/",
    response_model=StatuteListResponse,
    summary=(
        "List every Act in the catalog with a denormalised "
        "section_count. Powers /app/statutes index."
    ),
)
def list_statutes(
    context: CurrentContext,
    session: DbSession,
) -> StatuteListResponse:
    _ = context  # auth-gated, no per-tenant scoping (catalog is global)
    return list_active_statutes(session)


@router.get(
    "/legal-updates/watchlists",
    response_model=LegalUpdateWatchlistListResponse,
    summary="List this tenant's legal update watchlists.",
)
def get_legal_update_watchlists(
    context: LegalUpdateUser,
    session: DbSession,
) -> LegalUpdateWatchlistListResponse:
    return list_legal_update_watchlists(session, context=context)


@router.post(
    "/legal-updates/watchlists",
    response_model=LegalUpdateWatchlistRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Create a bounded in-app legal update watchlist.",
)
def post_legal_update_watchlist(
    payload: LegalUpdateWatchlistCreateRequest,
    context: LegalUpdateUser,
    session: DbSession,
) -> LegalUpdateWatchlistRecord:
    return create_legal_update_watchlist(session, context=context, payload=payload)


@router.patch(
    "/legal-updates/watchlists/{watchlist_id}",
    response_model=LegalUpdateWatchlistRecord,
    summary="Update or archive a legal update watchlist.",
)
def patch_legal_update_watchlist(
    watchlist_id: str,
    payload: LegalUpdateWatchlistUpdateRequest,
    context: LegalUpdateUser,
    session: DbSession,
) -> LegalUpdateWatchlistRecord:
    return update_legal_update_watchlist(
        session,
        context=context,
        watchlist_id=watchlist_id,
        payload=payload,
    )


@router.post(
    "/legal-updates/watchlists/{watchlist_id}/run",
    response_model=LegalUpdateRunResponse,
    summary=(
        "Run or preview deterministic in-app legal update matches against existing records only."
    ),
)
def post_legal_update_watchlist_run(
    watchlist_id: str,
    payload: LegalUpdateRunRequest,
    context: LegalUpdateUser,
    session: DbSession,
) -> LegalUpdateRunResponse:
    return run_legal_update_watchlist(
        session,
        context=context,
        watchlist_id=watchlist_id,
        payload=payload,
    )


@router.get(
    "/legal-updates",
    response_model=LegalUpdateListResponse,
    summary="List this tenant's in-app legal update alerts.",
)
def get_legal_updates(
    context: LegalUpdateUser,
    session: DbSession,
    include_dismissed: bool = False,
    limit: int = 50,
) -> LegalUpdateListResponse:
    safe_limit = max(1, min(limit, 100))
    return list_legal_updates(
        session,
        context=context,
        include_dismissed=include_dismissed,
        limit=safe_limit,
    )


@router.get(
    "/legal-updates/digest-preview",
    response_model=LegalUpdateDigestPreviewResponse,
    summary="Preview an in-app-only legal update digest.",
)
def get_legal_update_digest_preview(
    context: LegalUpdateUser,
    session: DbSession,
    limit: int = 10,
) -> LegalUpdateDigestPreviewResponse:
    safe_limit = max(1, min(limit, 50))
    return preview_legal_update_digest(session, context=context, limit=safe_limit)


@router.patch(
    "/legal-updates/{update_id}",
    response_model=LegalUpdateRecord,
    summary="Mark an in-app legal update alert read or dismissed.",
)
def patch_legal_update(
    update_id: str,
    payload: LegalUpdateActionRequest,
    context: LegalUpdateUser,
    session: DbSession,
) -> LegalUpdateRecord:
    return update_legal_update(
        session,
        context=context,
        update_id=update_id,
        payload=payload,
    )


@router.post(
    "/legal-updates/sources/{source_key}/sync",
    response_model=LegalUpdateSourceRunRecord,
    summary="Manually sync a configured legal update source.",
)
def post_legal_update_source_sync(
    source_key: str,
    context: LegalUpdateAdmin,
    session: DbSession,
    limit: int = 100,
) -> LegalUpdateSourceRunRecord:
    return sync_legal_update_source(
        session,
        source_key=source_key,
        limit=limit,
        context=context,
        sync_fn=sync_source,
    )


@router.get(
    "/legal-updates/source-records",
    response_model=LegalUpdateSourceRecordListResponse,
    summary="List normalized source-backed legal update records.",
)
def get_legal_update_source_records(
    context: LegalUpdateUser,
    session: DbSession,
    source_key: str | None = None,
    update_type: str | None = None,
    statute_id: str | None = None,
    summary_status: str | None = None,
    since_date: date | None = None,
    until_date: date | None = None,
    limit: int = 50,
) -> LegalUpdateSourceRecordListResponse:
    _ = context
    return list_source_records(
        session,
        source_key=source_key,
        update_type=update_type,
        statute_id=statute_id,
        summary_status=summary_status,
        since_date=since_date,
        until_date=until_date,
        limit=limit,
    )


@router.get(
    "/verification/audit",
    response_model=StatuteVerificationAuditResponse,
    summary="Audit statute source provenance without publishing replacement text.",
)
def audit_statute_verification(
    context: LegalUpdateAdmin,
    session: DbSession,
) -> StatuteVerificationAuditResponse:
    _ = context
    return build_statute_verification_audit(session)


@router.post(
    "/verification/sections/{section_id}",
    response_model=StatuteSectionRecord,
    summary="Apply an optimistic, audited curator decision to statute text.",
)
def verify_statute_section(
    section_id: str,
    payload: StatuteVerificationRequest,
    context: LegalUpdateAdmin,
    session: DbSession,
) -> StatuteSectionRecord:
    return apply_statute_section_verification(
        session,
        context=context,
        section_id=section_id,
        payload=payload,
    )


@router.post(
    "/verification/sections/{section_id}/source-versions",
    response_model=StatuteSourceVersionRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Propose an immutable statute-text source version for independent review.",
)
def post_statute_source_version(
    section_id: str,
    payload: StatuteSourceVersionProposalRequest,
    context: LegalUpdateAdmin,
    session: DbSession,
) -> StatuteSourceVersionRecord:
    row = propose_statute_source_version(
        session,
        context=context,
        section_id=section_id,
        **payload.model_dump(),
    )
    return StatuteSourceVersionRecord.model_validate(row)


@router.get(
    "/verification/sections",
    response_model=StatuteVerificationSectionListResponse,
    summary="Search the complete curator corpus, including quarantined records.",
)
def list_statute_verification_sections(
    context: LegalUpdateAdmin,
    session: DbSession,
    statute_id: str | None = None,
    verification_status: Literal[
        "unverified",
        "verified_official",
        "verified_licensed",
        "quarantined",
        "retired",
    ]
    | None = None,
    limit: int = 100,
) -> StatuteVerificationSectionListResponse:
    _ = context
    return list_curator_statute_sections(
        session,
        statute_id=statute_id,
        verification_status=verification_status,
        limit=limit,
    )


@router.get(
    "/verification/sections/{section_id}/source-versions",
    response_model=StatuteSourceVersionListResponse,
    summary="List immutable source proposals and their independent-review decisions.",
)
def get_statute_source_versions(
    section_id: str,
    context: LegalUpdateAdmin,
    session: DbSession,
) -> StatuteSourceVersionListResponse:
    _ = context
    return list_statute_source_versions(session, section_id=section_id)


@router.post(
    "/verification/source-versions/{proposal_id}/decision",
    response_model=StatuteSourceVersionRecord,
    summary="Approve or reject a proposal as a distinct legal reviewer.",
)
def post_statute_source_version_decision(
    proposal_id: str,
    payload: StatuteSourceVersionDecisionRequest,
    context: LegalUpdateAdmin,
    session: DbSession,
) -> StatuteSourceVersionRecord:
    row = decide_statute_source_version(
        session,
        context=context,
        proposal_id=proposal_id,
        **payload.model_dump(),
    )
    return StatuteSourceVersionRecord.model_validate(row)


@router.post(
    "/verification/sections/{section_id}/link-check",
    response_model=StatuteLinkHealthRecord,
    summary="Check and persist typed health for an approved section-level source link.",
)
def post_statute_section_link_check(
    section_id: str,
    context: LegalUpdateAdmin,
    session: DbSession,
) -> StatuteLinkHealthRecord:
    section = check_statute_section_link(session, context=context, section_id=section_id)
    return StatuteLinkHealthRecord(
        section_id=section.id,
        source_version=section.source_version,
        status=section.link_health_status,
        checked_at=section.link_last_checked_at,
        error_class=section.link_last_error,
    )


@router.post(
    "/verification/sections/{section_id}/conflicts",
    response_model=StatuteSourceConflictRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Open a source conflict and immediately quarantine affected statutory text.",
)
def post_statute_source_conflict(
    section_id: str,
    payload: StatuteSourceConflictCreateRequest,
    context: LegalUpdateAdmin,
    session: DbSession,
) -> StatuteSourceConflictRecord:
    row = create_statute_source_conflict(
        session,
        context=context,
        section_id=section_id,
        **payload.model_dump(),
    )
    return StatuteSourceConflictRecord.model_validate(row)


@router.post(
    "/verification/conflicts/{conflict_id}/decision",
    response_model=StatuteSourceConflictRecord,
    summary="Record an independent legal decision while keeping text quarantined.",
)
def post_statute_source_conflict_decision(
    conflict_id: str,
    payload: StatuteSourceConflictDecisionRequest,
    context: LegalUpdateAdmin,
    session: DbSession,
) -> StatuteSourceConflictRecord:
    row = decide_statute_source_conflict(
        session,
        context=context,
        conflict_id=conflict_id,
        decision=payload.decision,
    )
    return StatuteSourceConflictRecord.model_validate(row)


@router.get(
    "/crosswalk",
    response_model=StatuteCrosswalkListResponse,
    summary=(
        "List and search bidirectional old <-> new criminal code crosswalk mappings "
        "(IPC <-> BNS, CrPC <-> BNSS, IEA <-> BSA) hydrated with verified statutory text."
    ),
)
def get_statutes_crosswalk(
    context: CurrentContext,
    session: DbSession,
    code_pair: CodePairFilterLiteral = "all",
    q: str | None = None,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
) -> StatuteCrosswalkListResponse:
    _ = context
    return list_statute_crosswalk(
        session,
        code_pair=code_pair,
        q=q,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/{statute_id}/amendment-history",
    response_model=StatuteAmendmentHistoryResponse,
    summary="List source-backed amendment and change events for an Act.",
)
def get_statute_amendment_history(
    statute_id: str,
    context: CurrentContext,
    session: DbSession,
    limit: int = 50,
) -> StatuteAmendmentHistoryResponse:
    _ = context
    return get_active_statute_amendment_history(
        session,
        statute_id=statute_id,
        limit=limit,
    )


@router.get(
    "/{statute_id}",
    response_model=StatuteRecord,
    summary="One Act's metadata (without the full section list).",
)
def get_statute(
    statute_id: str,
    context: CurrentContext,
    session: DbSession,
) -> StatuteRecord:
    _ = context
    return get_active_statute(session, statute_id=statute_id)


@router.get(
    "/{statute_id}/sections",
    response_model=StatuteSectionsListResponse,
    summary="Sections under an Act, ordered by ordinal.",
)
def list_statute_sections(
    statute_id: str,
    context: CurrentContext,
    session: DbSession,
) -> StatuteSectionsListResponse:
    _ = context
    return list_active_statute_sections(session, statute_id=statute_id)


@router.get(
    "/{statute_id}/sections/{section_number}/crosswalk",
    response_model=StatuteSectionCrosswalkResponse,
    summary=(
        "Return bidirectional old <-> new criminal code crosswalk mappings "
        "and hydrated official statutory text for a specific section."
    ),
)
def get_statute_section_crosswalk(
    statute_id: str,
    section_number: str,
    context: CurrentContext,
    session: DbSession,
) -> StatuteSectionCrosswalkResponse:
    _ = context
    return get_section_crosswalk(
        session,
        statute_id=statute_id,
        section_number=section_number,
    )


@router.get(
    "/{statute_id}/sections/{section_number:path}",
    response_model=StatuteSectionDetailResponse,
    summary=(
        "One section detail. Includes parent + child rows when "
        "section is hierarchical (e.g. Section 173(8))."
    ),
)
def get_statute_section(
    statute_id: str,
    section_number: str,
    context: CurrentContext,
    session: DbSession,
) -> StatuteSectionDetailResponse:
    _ = context
    return get_active_statute_section(
        session,
        statute_id=statute_id,
        section_number=section_number,
    )


@matter_scoped_router.get(
    "/{matter_id}/statute-references",
    response_model=MatterStatuteReferenceListResponse,
    summary=(
        "List statute references attached to a matter. Joins to "
        "StatuteSection + Statute so the UI can render section "
        "metadata without extra round-trips."
    ),
)
def list_matter_statute_references(
    matter_id: str,
    context: CurrentContext,
    session: DbSession,
) -> MatterStatuteReferenceListResponse:
    return list_matter_attached_statute_references(
        session,
        context=context,
        matter_id=matter_id,
    )


@matter_scoped_router.post(
    "/{matter_id}/statute-references",
    response_model=MatterStatuteReferenceRecord,
    status_code=status.HTTP_201_CREATED,
    summary=(
        "Attach a statute section to a matter. Idempotent on the "
        "uq_matter_statute_references_unique constraint — re-posting "
        "the same (section_id, relevance) tuple returns the existing "
        "row instead of erroring."
    ),
)
def add_matter_statute_reference(
    matter_id: str,
    payload: MatterStatuteReferenceCreateRequest,
    context: MatterEditor,
    session: DbSession,
) -> MatterStatuteReferenceRecord:
    return attach_matter_statute_reference(
        session,
        context=context,
        matter_id=matter_id,
        payload=payload,
    )


@matter_scoped_router.delete(
    "/{matter_id}/statute-references/{reference_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Remove a statute reference from a matter.",
)
def delete_matter_statute_reference(
    matter_id: str,
    reference_id: str,
    context: MatterEditor,
    session: DbSession,
):
    remove_matter_statute_reference(
        session,
        context=context,
        matter_id=matter_id,
        reference_id=reference_id,
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


__all__ = [
    "MatterStatuteReferenceCreateRequest",
    "MatterStatuteReferenceListResponse",
    "MatterStatuteReferenceRecord",
    "StatuteLinkHealthRecord",
    "StatuteListItem",
    "StatuteListResponse",
    "StatuteRecord",
    "StatuteSectionCatalogListItem",
    "StatuteSectionDetailResponse",
    "StatuteSectionListItem",
    "StatuteSectionRecord",
    "StatuteSectionsListResponse",
    "StatuteSourceConflictCreateRequest",
    "StatuteSourceConflictDecisionRequest",
    "StatuteSourceConflictRecord",
    "StatuteSourceVersionDecisionRequest",
    "StatuteSourceVersionListResponse",
    "StatuteSourceVersionProposalRequest",
    "StatuteSourceVersionRecord",
    "StatuteVerificationAuditResponse",
    "StatuteVerificationRequest",
    "StatuteVerificationSectionListResponse",
    "_is_selectable_statute_section",
    "_selectable_statute_section_sql",
    "matter_scoped_router",
    "router",
    "sync_source",
]
