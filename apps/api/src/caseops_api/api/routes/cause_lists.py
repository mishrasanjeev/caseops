from __future__ import annotations

from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response

from caseops_api.api.dependencies import DbSession, require_capability
from caseops_api.schemas.cause_lists import (
    CauseListDownloadResponse,
    CauseListPreviewRequest,
    CauseListPreviewResponse,
    CauseListRowNoteUpdateRequest,
    CauseListRowNoteUpdateResponse,
    OfficialCauseListAutoSyncRequest,
    OfficialCauseListAutoSyncResponse,
    OfficialCauseListEntryOverrideRequest,
    OfficialCauseListEntryRecord,
    OfficialCauseListIngestRequest,
    OfficialCauseListProvidersResponse,
    OfficialCauseListSnapshotListResponse,
    OfficialCauseListSnapshotRecord,
    OfficialCauseListSyncRequest,
)
from caseops_api.services.cause_lists import (
    preview_cause_list,
    render_cause_list_pdf,
    update_cause_list_row_notes,
)
from caseops_api.services.official_cause_lists import (
    auto_sync_official_cause_lists,
    ingest_official_cause_list,
    list_official_cause_list_providers,
    list_official_cause_list_snapshots,
    override_official_cause_list_entry,
    sync_official_cause_list,
)
from caseops_api.services.session_context import SessionContext

router = APIRouter()
CauseListViewer = Annotated[SessionContext, Depends(require_capability("calendar:view"))]
CauseListEditor = Annotated[SessionContext, Depends(require_capability("matters:write"))]


@router.post(
    "/preview",
    response_model=CauseListPreviewResponse,
    summary="Preview a date-wise cause list for visible matters",
)
def post_cause_list_preview(
    payload: CauseListPreviewRequest,
    context: CauseListViewer,
    session: DbSession,
) -> CauseListPreviewResponse:
    return preview_cause_list(session, context=context, payload=payload)


@router.patch(
    "/rows",
    response_model=CauseListRowNoteUpdateResponse,
    summary="Save persistent hearing notes or court/item numbers for a cause-list row",
)
def patch_cause_list_row_notes(
    payload: CauseListRowNoteUpdateRequest,
    context: CauseListEditor,
    session: DbSession,
) -> CauseListRowNoteUpdateResponse:
    return update_cause_list_row_notes(session, context=context, payload=payload)


@router.post(
    "/download",
    summary="Download a date-wise cause list PDF",
    responses={200: {"content": {"application/pdf": {}}}},
)
def post_cause_list_download(
    payload: CauseListPreviewRequest,
    context: CauseListViewer,
    session: DbSession,
) -> Response:
    body, filename, checksum, row_count = render_cause_list_pdf(
        session,
        context=context,
        payload=payload,
    )
    _ = CauseListDownloadResponse(
        file_name=filename,
        checksum=checksum,
        row_count=row_count,
    )
    return Response(
        content=body,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-CaseOps-Checksum": checksum,
            "X-CaseOps-Row-Count": str(row_count),
        },
    )


@router.get(
    "/official",
    response_model=OfficialCauseListSnapshotListResponse,
    summary="List versioned official cause-list snapshots and matched entries (ENH-004)",
)
def get_official_cause_lists(
    context: CauseListViewer,
    session: DbSession,
    date_from: date | None = None,
    date_to: date | None = None,
    court_name: str | None = Query(default=None, max_length=255),
    include_history: bool = Query(default=True),
    limit: int = Query(default=30, ge=1, le=100),
) -> OfficialCauseListSnapshotListResponse:
    return list_official_cause_list_snapshots(
        session,
        context=context,
        date_from=date_from,
        date_to=date_to,
        court_name=court_name,
        include_history=include_history,
        limit=limit,
    )


@router.get(
    "/official/providers",
    response_model=OfficialCauseListProvidersResponse,
    summary="Inspect lawful official cause-list provider readiness and coverage",
)
def get_official_cause_list_providers(
    context: CauseListViewer,
) -> OfficialCauseListProvidersResponse:
    _ = context
    return list_official_cause_list_providers()


@router.post(
    "/official/auto-sync",
    response_model=OfficialCauseListAutoSyncResponse,
    summary="Auto-sync official cause lists and dispatch instant change alerts",
)
def post_official_cause_list_auto_sync(
    payload: OfficialCauseListAutoSyncRequest,
    context: CauseListEditor,
    session: DbSession,
) -> OfficialCauseListAutoSyncResponse:
    return auto_sync_official_cause_lists(
        session,
        context=context,
        payload=payload,
    )


@router.post(
    "/official/sync",
    response_model=OfficialCauseListSnapshotRecord,
    summary="Check official court cause-list connector status for a court and date (ENH-004)",
)
def post_official_cause_list_sync(
    payload: OfficialCauseListSyncRequest,
    context: CauseListEditor,
    session: DbSession,
) -> OfficialCauseListSnapshotRecord:
    return sync_official_cause_list(session, context=context, payload=payload)


@router.post(
    "/official/ingest",
    response_model=OfficialCauseListSnapshotRecord,
    summary="Ingest official cause-list entries with versioning and strict matching (ENH-004)",
)
def post_official_cause_list_ingest(
    payload: OfficialCauseListIngestRequest,
    context: CauseListEditor,
    session: DbSession,
) -> OfficialCauseListSnapshotRecord:
    return ingest_official_cause_list(session, context=context, payload=payload)


@router.patch(
    "/official/entries/{entry_id}",
    response_model=OfficialCauseListEntryRecord,
    summary="Override parsed official cause-list values while retaining originals (ENH-004)",
)
def patch_official_cause_list_entry(
    entry_id: str,
    payload: OfficialCauseListEntryOverrideRequest,
    context: CauseListEditor,
    session: DbSession,
) -> OfficialCauseListEntryRecord:
    return override_official_cause_list_entry(
        session,
        context=context,
        entry_id=entry_id,
        payload=payload,
    )
