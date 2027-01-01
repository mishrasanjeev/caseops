from __future__ import annotations

from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response

from caseops_api.api.dependencies import DbSession, require_capability
from caseops_api.schemas.cause_lists import (
    CauseListDigestPreviewResponse,
    CauseListDownloadResponse,
    CauseListPreviewRequest,
    CauseListPreviewResponse,
    CauseListRowNoteUpdateRequest,
    CauseListRowNoteUpdateResponse,
    CauseListWatchlistResponse,
    CauseListWatchlistUpdateRequest,
    LiveDisplayBoardResponse,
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
from caseops_api.services.cause_list_digest import build_firm_causelist_digest
from caseops_api.services.cause_lists import (
    preview_cause_list,
    render_cause_list_pdf,
    update_cause_list_row_notes,
)
from caseops_api.services.display_board_fetchers import (
    get_live_display_boards_for_workspace,
)
from caseops_api.services.official_cause_lists import (
    auto_sync_official_cause_lists,
    ingest_official_cause_list,
    list_cause_list_watchlist,
    list_official_cause_list_providers,
    list_official_cause_list_snapshots,
    override_official_cause_list_entry,
    replace_cause_list_watchlist,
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
        interactive=True,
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


@router.get(
    "/official/watchlist",
    response_model=CauseListWatchlistResponse,
    summary="List Advocate/Firm/Party cause-list watchlist terms for unlinked discovery",
)
def get_cause_list_watchlist(
    context: CauseListViewer,
    session: DbSession,
) -> CauseListWatchlistResponse:
    return list_cause_list_watchlist(session, context=context)


@router.put(
    "/official/watchlist",
    response_model=CauseListWatchlistResponse,
    summary="Replace Advocate/Firm/Party cause-list watchlist terms",
)
def put_cause_list_watchlist(
    payload: CauseListWatchlistUpdateRequest,
    context: CauseListEditor,
    session: DbSession,
) -> CauseListWatchlistResponse:
    return replace_cause_list_watchlist(session, context=context, payload=payload)


@router.get(
    "/official/digest-preview",
    response_model=CauseListDigestPreviewResponse,
    summary="Preview the consolidated Morning/Evening Firm Cause-List Board email digest",
)
def get_cause_list_digest_preview(
    context: CauseListViewer,
    session: DbSession,
    listing_date: date | None = None,
    slot: Literal["auto", "morning", "evening"] = Query(default="auto"),
) -> CauseListDigestPreviewResponse:
    return build_firm_causelist_digest(
        session,
        context=context,
        listing_date=listing_date,
        slot=slot,
    )


@router.get(
    "/display-boards",
    response_model=LiveDisplayBoardResponse,
    summary="Read live courtroom display boards matched against today's workspace matters",
)
def get_live_display_boards(
    context: CauseListViewer,
    session: DbSession,
    listing_date: date | None = None,
    refresh: bool = Query(default=False),
) -> LiveDisplayBoardResponse:
    return get_live_display_boards_for_workspace(
        session,
        context=context,
        listing_date=listing_date,
        force_refresh=refresh,
        trigger_alerts=False,
    )


@router.post(
    "/display-boards/poll",
    response_model=LiveDisplayBoardResponse,
    summary="Poll live courtroom display boards and dispatch approaching/on-board alerts",
)
def post_live_display_boards_poll(
    context: CauseListEditor,
    session: DbSession,
    listing_date: date | None = None,
) -> LiveDisplayBoardResponse:
    return get_live_display_boards_for_workspace(
        session,
        context=context,
        listing_date=listing_date,
        force_refresh=True,
        trigger_alerts=True,
    )
