from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile, status
from fastapi.responses import Response

from caseops_api.api.dependencies import DbSession, require_capability
from caseops_api.schemas.case_tracking import (
    AssistedCaptureApplyRequest,
    AssistedCaptureApplyResponse,
    AssistedCaptureParseResponse,
    AssistedCapturePortalKind,
    AssistedCapturePortalsResponse,
    BulkOrderImportJobRecord,
    BulkOrderImportPreviewResponse,
    BulkOrderImportStartRequest,
    CaseTrackingBookmarkCreateRequest,
    CaseTrackingBookmarkListResponse,
    CaseTrackingBookmarkRecord,
    CaseTrackingBookmarkUpdateRequest,
    CaseTrackingProviderStatusResponse,
    CaseTrackingRefreshResponse,
    CaseTrackingReleaseSmokeRequest,
    CaseTrackingReleaseSmokeResponse,
    CaseTrackingSearchRequest,
    CaseTrackingSearchResponse,
    CaseTrackingUpdateListResponse,
    CompanyLitigationSearchRequest,
    CompanyLitigationSearchResponse,
    MatterCaseLinkRequest,
    MatterCaseResolutionResponse,
    MatterEcourtsLookupRequest,
    MatterEcourtsLookupResponse,
)
from caseops_api.schemas.production_safety import CaseTrackingTenantSupportMatrixResponse
from caseops_api.services.bulk_order_imports import (
    get_bulk_order_import_job,
    preview_bulk_order_import,
    retry_failed_bulk_order_import,
    start_bulk_order_import,
)
from caseops_api.services.case_tracking import (
    BOOKMARK_PAGE_MAX_SIZE,
    BOOKMARK_SEARCH_MAX_LENGTH,
    create_bookmark,
    download_case_tracking_source,
    link_matter_case,
    list_bookmarks,
    list_updates,
    lookup_matter_details_from_ecourts,
    provider_status_response,
    refresh_bookmark,
    resolve_matter_case,
    run_release_smoke,
    search_cases,
    update_bookmark,
)
from caseops_api.services.company_litigation_search import (
    export_company_litigation_csv,
    search_company_litigation,
)
from caseops_api.services.ecourts_assisted_capture import (
    MAX_UPLOAD_BYTES,
    apply_assisted_official_capture,
    list_assisted_capture_portals,
    parse_assisted_official_capture,
)
from caseops_api.services.production_safety import (
    list_support_matrix,
    support_matrix_tenant_record,
)
from caseops_api.services.session_context import SessionContext

router = APIRouter()
CaseTrackingUser = Annotated[
    SessionContext,
    Depends(require_capability("authorities:search")),
]
CaseTrackingMatterCreator = Annotated[
    SessionContext,
    Depends(require_capability("matters:create")),
]
CaseTrackingAdmin = Annotated[
    SessionContext,
    Depends(require_capability("workspace:admin")),
]


@router.get(
    "/status",
    response_model=CaseTrackingProviderStatusResponse,
    summary="Return case tracking provider availability without exposing credentials.",
)
def get_case_tracking_status(
    context: CaseTrackingUser,
    session: DbSession,
) -> CaseTrackingProviderStatusResponse:
    return provider_status_response(session, context=context)


@router.get(
    "/support-matrix",
    response_model=CaseTrackingTenantSupportMatrixResponse,
    summary="List tenant-visible court support before a user tracks a case.",
)
def get_case_tracking_support_matrix(
    context: CaseTrackingUser,
    session: DbSession,
) -> CaseTrackingTenantSupportMatrixResponse:
    _ = context
    rows = list_support_matrix(session, tenant_visible_only=True)
    return CaseTrackingTenantSupportMatrixResponse(
        rows=[support_matrix_tenant_record(row) for row in rows]
    )


@router.post(
    "/search",
    response_model=CaseTrackingSearchResponse,
    summary="Search configured provider by CNR or case number.",
)
def post_case_tracking_search(
    payload: CaseTrackingSearchRequest,
    context: CaseTrackingUser,
    session: DbSession,
) -> CaseTrackingSearchResponse:
    return search_cases(session, context=context, payload=payload)


@router.post(
    "/lookup-matter-details",
    response_model=MatterEcourtsLookupResponse,
    summary="Auto-fetch matter fields from eCourts India by CNR or case number (BUG-005).",
)
def post_case_tracking_lookup_matter_details(
    payload: MatterEcourtsLookupRequest,
    context: CaseTrackingMatterCreator,
    session: DbSession,
) -> MatterEcourtsLookupResponse:
    return lookup_matter_details_from_ecourts(session, context=context, payload=payload)


@router.post(
    "/matters/{matter_id}/resolve",
    response_model=MatterCaseResolutionResponse,
    summary="Resolve a Matter against bounded, exact eCourts case evidence.",
)
def post_matter_case_resolution(
    matter_id: str,
    context: CaseTrackingUser,
    session: DbSession,
) -> MatterCaseResolutionResponse:
    return resolve_matter_case(session, context=context, matter_id=matter_id)


@router.post(
    "/matters/{matter_id}/link",
    response_model=CaseTrackingBookmarkRecord,
    summary="Link a verified eCourts candidate to a Matter without another provider call.",
)
def post_matter_case_link(
    matter_id: str,
    payload: MatterCaseLinkRequest,
    context: CaseTrackingUser,
    session: DbSession,
) -> CaseTrackingBookmarkRecord:
    return link_matter_case(session, context=context, matter_id=matter_id, payload=payload)


@router.post(
    "/bookmarks",
    response_model=CaseTrackingBookmarkRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Create a tracked-case bookmark from a provider result.",
)
def post_case_tracking_bookmark(
    payload: CaseTrackingBookmarkCreateRequest,
    context: CaseTrackingUser,
    session: DbSession,
) -> CaseTrackingBookmarkRecord:
    return create_bookmark(session, context=context, payload=payload)


@router.get(
    "/bookmarks",
    response_model=CaseTrackingBookmarkListResponse,
    summary="List active case tracking bookmarks for the current user.",
)
def get_case_tracking_bookmarks(
    context: CaseTrackingUser,
    session: DbSession,
    q: Annotated[str | None, Query(max_length=BOOKMARK_SEARCH_MAX_LENGTH)] = None,
    limit: Annotated[int | None, Query(ge=1, le=BOOKMARK_PAGE_MAX_SIZE)] = None,
    cursor: Annotated[str | None, Query(max_length=512)] = None,
    include_total: bool = False,
) -> CaseTrackingBookmarkListResponse:
    return list_bookmarks(
        session,
        context=context,
        q=q,
        limit=limit,
        cursor=cursor,
        include_total=include_total,
    )


@router.patch(
    "/bookmarks/{bookmark_id}",
    response_model=CaseTrackingBookmarkRecord,
    summary="Rename, toggle notifications, or archive a case tracking bookmark.",
)
def patch_case_tracking_bookmark(
    bookmark_id: str,
    payload: CaseTrackingBookmarkUpdateRequest,
    context: CaseTrackingUser,
    session: DbSession,
) -> CaseTrackingBookmarkRecord:
    return update_bookmark(
        session,
        context=context,
        bookmark_id=bookmark_id,
        payload=payload,
    )


@router.post(
    "/bookmarks/{bookmark_id}/refresh",
    response_model=CaseTrackingRefreshResponse,
    summary="Refresh one bookmarked case against the configured provider.",
)
def post_case_tracking_bookmark_refresh(
    bookmark_id: str,
    context: CaseTrackingUser,
    session: DbSession,
) -> CaseTrackingRefreshResponse:
    return refresh_bookmark(session, context=context, bookmark_id=bookmark_id)


@router.post(
    "/bookmarks/{bookmark_id}/release-smoke",
    response_model=CaseTrackingReleaseSmokeResponse,
    summary="Verify tracked-case evidence for the exact deployed release.",
)
def post_case_tracking_release_smoke(
    bookmark_id: str,
    payload: CaseTrackingReleaseSmokeRequest,
    context: CaseTrackingAdmin,
    session: DbSession,
) -> CaseTrackingReleaseSmokeResponse:
    return run_release_smoke(
        session,
        context=context,
        bookmark_id=bookmark_id,
        release_sha=payload.release_sha,
    )


@router.get(
    "/bookmarks/{bookmark_id}/updates",
    response_model=CaseTrackingUpdateListResponse,
    summary="List detected updates for a bookmarked case.",
)
def get_case_tracking_bookmark_updates(
    bookmark_id: str,
    context: CaseTrackingUser,
    session: DbSession,
) -> CaseTrackingUpdateListResponse:
    return list_updates(session, context=context, bookmark_id=bookmark_id)


@router.get(
    "/bookmarks/{bookmark_id}/updates/{update_id}/source",
    summary="Download or preview a tracked-case source document through CaseOps provider auth.",
)
def get_case_tracking_update_source(
    bookmark_id: str,
    update_id: str,
    context: CaseTrackingUser,
    session: DbSession,
    inline: bool = Query(default=False),
) -> Response:
    download = download_case_tracking_source(
        session,
        context=context,
        bookmark_id=bookmark_id,
        update_id=update_id,
    )
    disposition = "inline" if inline else "attachment"
    return Response(
        content=download.content,
        media_type=download.content_type,
        headers={
            "Content-Disposition": f'{disposition}; filename="{download.filename}"',
            "X-CaseOps-Source-Format": download.source_format,
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, no-store",
        },
    )


@router.get(
    "/bookmarks/{bookmark_id}/bulk-order-import/preview",
    response_model=BulkOrderImportPreviewResponse,
    summary="Preview order/judgment files available for bulk server-side import (IMP-001).",
)
def get_case_tracking_bulk_order_import_preview(
    bookmark_id: str,
    context: CaseTrackingUser,
    session: DbSession,
) -> BulkOrderImportPreviewResponse:
    return preview_bulk_order_import(session, context=context, bookmark_id=bookmark_id)


@router.post(
    "/bookmarks/{bookmark_id}/bulk-order-import",
    response_model=BulkOrderImportJobRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Import all available order/judgment files into the linked Matter (IMP-001).",
)
def post_case_tracking_bulk_order_import(
    bookmark_id: str,
    context: CaseTrackingUser,
    session: DbSession,
    payload: BulkOrderImportStartRequest | None = None,
) -> BulkOrderImportJobRecord:
    return start_bulk_order_import(
        session,
        context=context,
        bookmark_id=bookmark_id,
        payload=payload,
    )


@router.get(
    "/bookmarks/{bookmark_id}/bulk-order-import/{job_id}",
    response_model=BulkOrderImportJobRecord,
    summary="Inspect progress and per-file outcomes of a bulk order import job (IMP-001).",
)
def get_case_tracking_bulk_order_import_job(
    bookmark_id: str,
    job_id: str,
    context: CaseTrackingUser,
    session: DbSession,
) -> BulkOrderImportJobRecord:
    return get_bulk_order_import_job(
        session,
        context=context,
        bookmark_id=bookmark_id,
        job_id=job_id,
    )


@router.post(
    "/bookmarks/{bookmark_id}/bulk-order-import/{job_id}/retry-failed",
    response_model=BulkOrderImportJobRecord,
    summary="Retry only failed items on a bulk order import job (IMP-001).",
)
def post_case_tracking_bulk_order_import_retry(
    bookmark_id: str,
    job_id: str,
    context: CaseTrackingUser,
    session: DbSession,
) -> BulkOrderImportJobRecord:
    return retry_failed_bulk_order_import(
        session,
        context=context,
        bookmark_id=bookmark_id,
        job_id=job_id,
    )


@router.get(
    "/assisted-capture/portals",
    response_model=AssistedCapturePortalsResponse,
    summary="List fixed official CAPTCHA-gated portals for human-solved assisted capture.",
)
def get_case_tracking_assisted_capture_portals(
    context: CaseTrackingUser,
) -> AssistedCapturePortalsResponse:
    _ = context
    return list_assisted_capture_portals()


@router.post(
    "/assisted-capture/parse",
    response_model=AssistedCaptureParseResponse,
    summary="Validate, scan, and parse a human-captured official portal page or text.",
)
def post_case_tracking_assisted_capture_parse(
    context: CaseTrackingUser,
    session: DbSession,
    portal_kind: Annotated[AssistedCapturePortalKind, Form()],
    pasted_text: Annotated[str | None, Form()] = None,
    file: Annotated[UploadFile | None, File()] = None,
) -> AssistedCaptureParseResponse:
    file_bytes: bytes | None = None
    filename: str | None = None
    content_type: str | None = None
    if file is not None:
        file_bytes = file.file.read(MAX_UPLOAD_BYTES + 1)
        filename = file.filename
        content_type = file.content_type
    return parse_assisted_official_capture(
        session,
        context=context,
        portal_kind=portal_kind,
        file_bytes=file_bytes,
        filename=filename,
        content_type=content_type,
        pasted_text=pasted_text,
    )


@router.post(
    "/assisted-capture/apply",
    response_model=AssistedCaptureApplyResponse,
    summary="Apply confirmed official capture fields to a visible Matter or IP Docket.",
)
def post_case_tracking_assisted_capture_apply(
    payload: AssistedCaptureApplyRequest,
    context: CaseTrackingUser,
    session: DbSession,
) -> AssistedCaptureApplyResponse:
    return apply_assisted_official_capture(
        session,
        context=context,
        payload=payload,
    )


@router.post(
    "/company-search",
    response_model=CompanyLitigationSearchResponse,
    summary="Search cases filed against or by any company across courts, corpus, and workspace.",
)
def post_case_tracking_company_search(
    payload: CompanyLitigationSearchRequest,
    context: CaseTrackingUser,
    session: DbSession,
) -> CompanyLitigationSearchResponse:
    return search_company_litigation(session, context=context, payload=payload)


@router.post(
    "/company-search/export-csv",
    summary="Export filtered company litigation results as formula-safe CSV.",
)
def post_case_tracking_company_search_export_csv(
    payload: CompanyLitigationSearchRequest,
    context: CaseTrackingUser,
    session: DbSession,
) -> Response:
    csv_bytes, filename = export_company_litigation_csv(session, context=context, payload=payload)
    return Response(
        content=csv_bytes,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, no-store",
        },
    )
