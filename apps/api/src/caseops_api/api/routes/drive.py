from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import Response

from caseops_api.api.dependencies import DbSession, require_capability
from caseops_api.api.oauth_browser import OAuthCallbackRoute, complete_browser_oauth, oauth_callback
from caseops_api.schemas.drive import (
    DriveCandidateListResponse,
    DriveCandidatePreviewResponse,
    DriveCandidateReviewRequest,
    DriveCandidateReviewResponse,
    DriveCandidateSyncRequest,
    DriveCandidateSyncResponse,
    DriveSyncControlRecord,
    DriveSyncControlUpdateRequest,
    GoogleDriveConnectionCallbackResponse,
    GoogleDriveConnectionRecord,
    GoogleDriveConnectionStartResponse,
    GoogleDriveFileListResponse,
    GoogleDriveStatusResponse,
)
from caseops_api.services.connector_health import refresh_connector_health_records
from caseops_api.services.drive_sync import (
    complete_google_drive_connection,
    fetch_drive_candidate_content,
    get_drive_sync_control,
    list_drive_candidates,
    list_google_drive_files,
    list_google_drive_status,
    preview_drive_candidate,
    review_drive_candidate,
    revoke_google_drive_connection,
    start_google_drive_connection,
    sync_google_drive_candidates,
    update_drive_sync_control,
)
from caseops_api.services.security import require_recent_step_up
from caseops_api.services.session_context import SessionContext

router = APIRouter(route_class=OAuthCallbackRoute)
DriveViewer = Annotated[SessionContext, Depends(require_capability("documents:upload"))]
WorkspaceAdmin = Annotated[SessionContext, Depends(require_capability("workspace:admin"))]


@router.get(
    "/google/status",
    response_model=GoogleDriveStatusResponse,
    summary="List the caller's Google Drive connector status.",
)
def get_google_drive_status(
    context: DriveViewer,
    session: DbSession,
) -> GoogleDriveStatusResponse:
    return list_google_drive_status(session, context=context)


@router.post(
    "/google/start",
    response_model=GoogleDriveConnectionStartResponse,
    summary="Start Google Drive OAuth without exposing tokens.",
)
def start_google_drive(
    context: DriveViewer,
    session: DbSession,
) -> GoogleDriveConnectionStartResponse:
    return start_google_drive_connection(session, context=context)


@router.get(
    "/google/callback",
    response_model=GoogleDriveConnectionCallbackResponse,
    summary="Complete Google Drive OAuth callback.",
)
@oauth_callback("google_drive")
def complete_google_drive(
    request: Request,
    context: DriveViewer,
    session: DbSession,
    code: Annotated[str, Query(min_length=1)],
    state: Annotated[str, Query(min_length=1)],
) -> GoogleDriveConnectionCallbackResponse | Response:
    return complete_browser_oauth(
        request,
        provider="google_drive",
        complete=lambda: complete_google_drive_connection(
            session,
            context=context,
            code=code,
            state=state,
        ),
    )


@router.delete(
    "/connections/{connection_id}",
    response_model=GoogleDriveConnectionRecord,
    summary="Revoke a Google Drive connection for the current user.",
)
def revoke_google_drive(
    connection_id: str,
    context: DriveViewer,
    session: DbSession,
) -> GoogleDriveConnectionRecord:
    require_recent_step_up(session, context=context, purpose="connector_disconnect")
    response = revoke_google_drive_connection(
        session,
        context=context,
        connection_id=connection_id,
    )
    refresh_connector_health_records(session, context=context)
    session.commit()
    return response


@router.get(
    "/google/files",
    response_model=GoogleDriveFileListResponse,
    summary="List recent Google Drive file metadata for the current user.",
)
def get_google_drive_files(
    context: DriveViewer,
    session: DbSession,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
) -> GoogleDriveFileListResponse:
    return list_google_drive_files(session, context=context, limit=limit)


@router.get(
    "/google/controls",
    response_model=DriveSyncControlRecord,
    summary="Read tenant Google Drive review/import controls.",
)
def get_google_drive_controls(
    context: WorkspaceAdmin,
    session: DbSession,
) -> DriveSyncControlRecord:
    return get_drive_sync_control(session, context=context)


@router.patch(
    "/google/controls",
    response_model=DriveSyncControlRecord,
    summary="Update tenant Google Drive controls without enabling auto-import.",
)
def patch_google_drive_controls(
    payload: DriveSyncControlUpdateRequest,
    context: WorkspaceAdmin,
    session: DbSession,
) -> DriveSyncControlRecord:
    return update_drive_sync_control(session, context=context, payload=payload)


@router.post(
    "/google/candidates/sync",
    response_model=DriveCandidateSyncResponse,
    summary="Sync Google Drive file metadata into a review-first queue.",
)
def post_google_drive_candidate_sync(
    payload: DriveCandidateSyncRequest,
    context: DriveViewer,
    session: DbSession,
) -> DriveCandidateSyncResponse:
    return sync_google_drive_candidates(session, context=context, payload=payload)


@router.get(
    "/candidates",
    response_model=DriveCandidateListResponse,
    summary="List tenant-safe Drive file candidates.",
)
def get_drive_candidates(
    context: DriveViewer,
    session: DbSession,
    provider: str | None = Query(default=None),
    matter_id: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    q: str | None = Query(default=None, max_length=120),
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> DriveCandidateListResponse:
    return list_drive_candidates(
        session,
        context=context,
        provider=provider,
        matter_id=matter_id,
        status_filter=status_filter,
        q=q,
        limit=limit,
    )


@router.patch(
    "/candidates/{candidate_id}",
    response_model=DriveCandidateReviewResponse,
    summary="Review one Drive candidate and optionally import its content.",
)
def patch_drive_candidate(
    candidate_id: str,
    payload: DriveCandidateReviewRequest,
    context: DriveViewer,
    session: DbSession,
) -> DriveCandidateReviewResponse:
    return review_drive_candidate(
        session,
        context=context,
        candidate_id=candidate_id,
        payload=payload,
    )


@router.get(
    "/candidates/{candidate_id}/preview",
    response_model=DriveCandidatePreviewResponse,
    summary="Preview Drive candidate metadata and availability without importing.",
    tags=["drive"],
)
def get_drive_candidate_preview(
    candidate_id: str,
    context: DriveViewer,
    session: DbSession,
) -> DriveCandidatePreviewResponse:
    return preview_drive_candidate(
        session,
        context=context,
        candidate_id=candidate_id,
    )


@router.get(
    "/candidates/{candidate_id}/content",
    response_model=None,
    responses={200: {"content": {"application/octet-stream": {}}}},
    summary="Stream authorized Drive candidate bytes for read-only preview or download.",
    tags=["drive"],
)
def get_drive_candidate_content(
    candidate_id: str,
    context: DriveViewer,
    session: DbSession,
) -> Response:
    content, media_type, filename = fetch_drive_candidate_content(
        session,
        context=context,
        candidate_id=candidate_id,
    )
    from urllib.parse import quote

    ascii_fallback = "".join(
        ch if 32 <= ord(ch) < 127 and ch not in {'"', "\\", ";", "/"} else "_"
        for ch in filename
    ).strip(" ._") or "drive-file"
    encoded_utf8 = quote(filename, safe="")
    content_disposition = (
        f'inline; filename="{ascii_fallback}"'
        if filename == ascii_fallback
        else f'inline; filename="{ascii_fallback}"; filename*=UTF-8\'\'{encoded_utf8}'
    )
    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Content-Disposition": content_disposition,
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, no-store, max-age=0",
            "Pragma": "no-cache",
        },
    )
