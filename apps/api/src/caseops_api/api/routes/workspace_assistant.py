from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, Query, UploadFile, status
from fastapi.responses import Response, StreamingResponse
from starlette.concurrency import run_in_threadpool

from caseops_api.api.dependencies import DbSession, require_capability
from caseops_api.core.settings import get_settings
from caseops_api.schemas.workspace_assistant import (
    AssistantActionConfirmRequest,
    AssistantActionPreviewRequest,
    AssistantActionPreviewResponse,
    AssistantAskRequest,
    AssistantAskResponse,
    AssistantCitationOpenResponse,
    AssistantExtractedAttachmentResponse,
    AssistantScopeReplaceRequest,
    AssistantScopeSearchResponse,
    AssistantSessionArchiveRequest,
    AssistantSessionAttachmentListResponse,
    AssistantSessionAttachmentRecord,
    AssistantSessionCreateRequest,
    AssistantSessionExportResponse,
    AssistantSessionListResponse,
    AssistantSessionRecord,
    AssistantTurnListResponse,
)
from caseops_api.services.assistant_actions import (
    confirm_assistant_action,
    preview_assistant_action,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.workspace_assistant import (
    MAX_EPHEMERAL_UPLOAD_BYTES,
    archive_assistant_session,
    ask_workspace_assistant,
    attach_file_to_assistant_session,
    create_assistant_session,
    delete_assistant_session_attachment,
    export_assistant_session,
    extract_assistant_ephemeral_attachment,
    get_assistant_session,
    list_assistant_session_attachments,
    list_assistant_sessions,
    list_assistant_turns,
    record_assistant_citation_open,
    replace_assistant_scopes,
    search_assistant_scopes,
    stream_workspace_assistant,
)
from caseops_api.services.workspace_assistant import (
    delete_assistant_session as delete_owned_assistant_session,
)
from caseops_api.services.workspace_assistant_transcript import (
    assistant_transcript_pdf,
    assistant_transcript_text,
    transcript_file_name,
    transcript_scope_labels,
)

router = APIRouter()
AssistantUser = Annotated[SessionContext, Depends(require_capability("ai:generate"))]


@router.get(
    "/scope-options",
    response_model=AssistantScopeSearchResponse,
    summary="Find currently permitted records for an explicit assistant scope.",
)
def get_assistant_scope_options(
    context: AssistantUser,
    session: DbSession,
    query: Annotated[str, Query(alias="q", min_length=2, max_length=160)],
    limit: Annotated[int, Query(ge=1, le=20)] = 12,
) -> AssistantScopeSearchResponse:
    return search_assistant_scopes(
        session,
        context=context,
        query=query,
        limit=limit,
    )


@router.post(
    "/sessions",
    response_model=AssistantSessionRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Create a permission-scoped workspace assistant session.",
)
def post_assistant_session(
    payload: AssistantSessionCreateRequest,
    context: AssistantUser,
    session: DbSession,
) -> AssistantSessionRecord:
    return create_assistant_session(
        session,
        context=context,
        title=payload.title,
        scopes=payload.scopes,
    )


@router.get(
    "/sessions",
    response_model=AssistantSessionListResponse,
    summary="List the signed-in user's bounded assistant session history.",
)
def get_assistant_sessions(
    context: AssistantUser,
    session: DbSession,
    session_status: Annotated[Literal["active", "archived"] | None, Query(alias="status")] = None,
    session_title: Annotated[str | None, Query(alias="title", min_length=1, max_length=160)] = None,
    query: Annotated[str | None, Query(alias="q", min_length=1, max_length=160)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    offset: Annotated[int, Query(ge=0, le=10000)] = 0,
    cursor: Annotated[str | None, Query(max_length=512)] = None,
    include_total: Annotated[bool, Query()] = True,
) -> AssistantSessionListResponse:
    return list_assistant_sessions(
        session,
        context=context,
        session_status=session_status,
        session_title=session_title,
        query=query,
        limit=limit,
        offset=offset,
        cursor=cursor,
        include_total=include_total,
    )


@router.get(
    "/sessions/{session_id}",
    response_model=AssistantSessionRecord,
    summary="Read a session after reauthorizing every active scope.",
)
def get_assistant_session_route(
    session_id: str,
    context: AssistantUser,
    session: DbSession,
) -> AssistantSessionRecord:
    return get_assistant_session(
        session,
        context=context,
        session_id=session_id,
    )


@router.put(
    "/sessions/{session_id}/scopes",
    response_model=AssistantSessionRecord,
    summary="Atomically replace active scopes with optimistic concurrency.",
)
def put_assistant_session_scopes(
    session_id: str,
    payload: AssistantScopeReplaceRequest,
    context: AssistantUser,
    session: DbSession,
) -> AssistantSessionRecord:
    return replace_assistant_scopes(
        session,
        context=context,
        session_id=session_id,
        expected_version=payload.expected_version,
        scopes=payload.scopes,
    )


@router.post(
    "/sessions/{session_id}/archive",
    response_model=AssistantSessionRecord,
    summary="Archive a session without deleting retained legal work product.",
)
def post_assistant_session_archive(
    session_id: str,
    payload: AssistantSessionArchiveRequest,
    context: AssistantUser,
    session: DbSession,
) -> AssistantSessionRecord:
    return archive_assistant_session(
        session,
        context=context,
        session_id=session_id,
        expected_version=payload.expected_version,
    )


@router.post(
    "/extract-attachment",
    response_model=AssistantExtractedAttachmentResponse,
    summary="Scan and extract ephemeral text and page markers from an ad-hoc attachment.",
)
async def post_extract_assistant_attachment(
    context: AssistantUser,
    session: DbSession,
    file: Annotated[UploadFile, File(...)],
) -> AssistantExtractedAttachmentResponse:
    payload_bytes = await file.read(MAX_EPHEMERAL_UPLOAD_BYTES + 1)
    return await run_in_threadpool(
        extract_assistant_ephemeral_attachment,
        session,
        context=context,
        filename=file.filename,
        payload_bytes=payload_bytes,
    )


@router.get(
    "/sessions/{session_id}/attachments",
    response_model=AssistantSessionAttachmentListResponse,
    summary="List active chat-uploaded attachments persisted on an assistant session.",
)
def get_assistant_session_attachments(
    session_id: str,
    context: AssistantUser,
    session: DbSession,
) -> AssistantSessionAttachmentListResponse:
    return list_assistant_session_attachments(
        session,
        context=context,
        session_id=session_id,
    )


@router.post(
    "/sessions/{session_id}/attachments",
    response_model=AssistantSessionAttachmentRecord,
    summary="Scan, extract, and persist a chat-uploaded file for subsequent turns in this session.",
)
async def post_assistant_session_attachment(
    session_id: str,
    context: AssistantUser,
    session: DbSession,
    file: Annotated[UploadFile, File(...)],
) -> AssistantSessionAttachmentRecord:
    payload_bytes = await file.read(MAX_EPHEMERAL_UPLOAD_BYTES + 1)
    return await run_in_threadpool(
        attach_file_to_assistant_session,
        session,
        context=context,
        session_id=session_id,
        filename=file.filename,
        payload_bytes=payload_bytes,
    )


@router.delete(
    "/sessions/{session_id}/attachments/{attachment_id}",
    response_model=AssistantSessionAttachmentListResponse,
    summary="Remove a persisted chat-uploaded attachment from an assistant session.",
)
def remove_assistant_session_attachment(
    session_id: str,
    attachment_id: str,
    context: AssistantUser,
    session: DbSession,
) -> AssistantSessionAttachmentListResponse:
    return delete_assistant_session_attachment(
        session,
        context=context,
        session_id=session_id,
        attachment_id=attachment_id,
    )


@router.post(
    "/sessions/{session_id}/ask",
    response_model=AssistantAskResponse,
    summary="Answer from explicit, currently permitted workspace scopes.",
)
def post_assistant_question(
    session_id: str,
    payload: AssistantAskRequest,
    context: AssistantUser,
    session: DbSession,
) -> AssistantAskResponse:
    return ask_workspace_assistant(
        session,
        context=context,
        session_id=session_id,
        expected_version=payload.expected_version,
        question=payload.question,
        include_public_law=payload.include_public_law,
        ephemeral_attachments=payload.ephemeral_attachments,
    )


@router.post(
    "/sessions/{session_id}/ask/stream",
    response_class=StreamingResponse,
    summary="Stream real-time retrieval progress and verified tokens over SSE.",
)
def post_assistant_question_stream(
    session_id: str,
    payload: AssistantAskRequest,
    context: AssistantUser,
    session: DbSession,
) -> StreamingResponse:
    events = stream_workspace_assistant(
        session,
        context=context,
        session_id=session_id,
        expected_version=payload.expected_version,
        question=payload.question,
        include_public_law=payload.include_public_law,
        ephemeral_attachments=payload.ephemeral_attachments,
    )
    return StreamingResponse(
        events,
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.post(
    "/sessions/{session_id}/actions/preview",
    response_model=AssistantActionPreviewResponse,
    summary="Preview one proposed assistant write without changing its target.",
)
def post_assistant_action_preview(
    session_id: str,
    payload: AssistantActionPreviewRequest,
    context: AssistantUser,
    session: DbSession,
) -> AssistantActionPreviewResponse:
    return preview_assistant_action(
        session,
        context=context,
        session_id=session_id,
        payload=payload,
    )


@router.post(
    "/sessions/{session_id}/actions/{preview_id}/confirm",
    response_model=AssistantActionPreviewResponse,
    summary="Confirm an unchanged preview through the canonical domain writer.",
)
def post_assistant_action_confirmation(
    session_id: str,
    preview_id: str,
    payload: AssistantActionConfirmRequest,
    context: AssistantUser,
    session: DbSession,
) -> AssistantActionPreviewResponse:
    return confirm_assistant_action(
        session,
        context=context,
        session_id=session_id,
        preview_id=preview_id,
        payload=payload,
    )


@router.get(
    "/sessions/{session_id}/turns",
    response_model=AssistantTurnListResponse,
    summary="List retained turns after citation reauthorization.",
)
def get_assistant_turns(
    session_id: str,
    context: AssistantUser,
    session: DbSession,
    limit: Annotated[int, Query(ge=1, le=50)] = 50,
    offset: Annotated[int, Query(ge=0, le=10000)] = 0,
    cursor: Annotated[str | None, Query(max_length=512)] = None,
    snapshot: bool = False,
    latest: bool = False,
) -> AssistantTurnListResponse:
    return list_assistant_turns(
        session,
        context=context,
        session_id=session_id,
        limit=limit,
        offset=offset,
        cursor=cursor,
        snapshot=snapshot,
        latest=latest,
    )


@router.post(
    "/sessions/{session_id}/citations/{citation_id}/open",
    response_model=AssistantCitationOpenResponse,
    summary="Reauthorize and resolve one assistant citation target.",
)
def post_assistant_citation_open(
    session_id: str,
    citation_id: str,
    context: AssistantUser,
    session: DbSession,
) -> AssistantCitationOpenResponse:
    return record_assistant_citation_open(
        session,
        context=context,
        session_id=session_id,
        citation_id=citation_id,
    )


@router.get(
    "/sessions/{session_id}/export",
    response_model=AssistantSessionExportResponse,
    summary="Export a retained session after current permission checks.",
    description=(
        "`format=json` (default) returns the versioned export object for integrations. "
        "`format=txt` and `format=pdf` return a readable transcript of the same, "
        "equally redacted content as a file download."
    ),
    responses={
        200: {
            "content": {
                "application/json": {},
                "text/plain": {},
                "application/pdf": {},
            }
        }
    },
)
def get_assistant_session_export(
    session_id: str,
    context: AssistantUser,
    session: DbSession,
    export_format: Annotated[
        Literal["json", "txt", "pdf"], Query(alias="format")
    ] = "json",
) -> AssistantSessionExportResponse | Response:
    exported = export_assistant_session(
        session,
        context=context,
        session_id=session_id,
        export_format=export_format,
    )
    if export_format == "json":
        return exported
    options = {
        "workspace_name": context.company.name,
        "scope_labels": transcript_scope_labels(session, context=context, export=exported),
        "timezone": context.company.timezone,
        "app_origin": str(get_settings().public_app_url),
    }
    if export_format == "txt":
        body = assistant_transcript_text(exported, **options).encode("utf-8")
        media_type = "text/plain; charset=utf-8"
    else:
        body = assistant_transcript_pdf(exported, **options)
        media_type = "application/pdf"
    file_name = transcript_file_name(exported, export_format)
    access_changed = exported.session.scope_state == "permission_changed" or any(
        turn.render_status == "permission_changed" for turn in exported.turns
    )
    return Response(
        content=body,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{file_name}"',
            "X-CaseOps-Access-Changed": "1" if access_changed else "0",
        },
    )


@router.delete(
    "/sessions/{session_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a conversation from its owner's workspace (content stays retained).",
)
def delete_assistant_session(
    session_id: str,
    context: AssistantUser,
    session: DbSession,
) -> None:
    delete_owned_assistant_session(
        session,
        context=context,
        session_id=session_id,
    )
