"""Mailbox connector routes.

All authenticated routes are tenant-scoped and review-first. The Gmail webhook
route is token-verified and stores only hashed provider references.
"""

from __future__ import annotations

import json
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import Response
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from caseops_api.api.dependencies import DbSession, require_capability
from caseops_api.api.oauth_browser import OAuthCallbackRoute, complete_browser_oauth, oauth_callback
from caseops_api.schemas.inbound_email import (
    InboundEmailAliasCreateRequest,
    InboundEmailAliasListResponse,
    InboundEmailAliasRecord,
    InboundEmailAliasUpdateRequest,
    InboundEmailEventListResponse,
    InboundEmailEventReviewRequest,
    InboundEmailEventReviewResponse,
    InboundEmailWebhookRequest,
    InboundEmailWebhookResponse,
)
from caseops_api.schemas.mailbox import (
    InboundEmailAliasDeleteResponse,
    MailboxAttachmentCandidateListResponse,
    MailboxAttachmentCandidateReviewRequest,
    MailboxAttachmentCandidateReviewResponse,
    MailboxConnectionCallbackResponse,
    MailboxConnectionRecord,
    MailboxConnectionStartResponse,
    MailboxImportRequest,
    MailboxImportResponse,
    MailboxMessageImportRecord,
    MailboxMessagePreviewResponse,
    MailboxMessageReviewRequest,
    MailboxMessageReviewResponse,
    MailboxStatusResponse,
    MailboxWatchResponse,
    MailboxWebhookIngestResponse,
    OutlookMailCandidateCreateRequest,
)
from caseops_api.services.connector_health import refresh_connector_health_records
from caseops_api.services.gmail_sync import (
    complete_gmail_connection,
    create_outlook_mail_candidate,
    fetch_mailbox_message_attachment_content,
    import_recent_gmail_messages,
    ingest_gmail_webhook,
    list_attachment_candidates,
    list_gmail_status,
    list_message_imports,
    preview_message_import,
    review_attachment_candidate,
    review_message_import,
    revoke_gmail_connection,
    start_gmail_connection,
    start_gmail_watch,
)
from caseops_api.services.inbound_email import (
    create_inbound_email_alias,
    delete_inbound_email_alias,
    ingest_inbound_email_webhook,
    list_inbound_email_aliases,
    list_inbound_email_events,
    review_inbound_email_event,
    update_inbound_email_alias,
)
from caseops_api.services.security import require_recent_step_up
from caseops_api.services.session_context import SessionContext

router = APIRouter(route_class=OAuthCallbackRoute)
MailboxViewer = Annotated[SessionContext, Depends(require_capability("calendar:view"))]
MailboxOperator = Annotated[SessionContext, Depends(require_capability("calendar:sync"))]
WorkspaceAdmin = Annotated[SessionContext, Depends(require_capability("workspace:admin"))]

MAX_WEBHOOK_BODY_BYTES = 1_048_576  # 1 MiB bounded webhook payload cap


async def _read_bounded_webhook_body(
    request: Request,
    *,
    max_bytes: int = MAX_WEBHOOK_BODY_BYTES,
) -> bytes:
    content_length = request.headers.get("content-length")
    if content_length is not None:
        stripped = content_length.strip()
        if stripped.isdigit() and int(stripped) > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Webhook payload exceeds maximum allowed size.",
            )
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Webhook payload exceeds maximum allowed size.",
            )
        body.extend(chunk)
    return bytes(body)


@router.get(
    "/gmail/status",
    response_model=MailboxStatusResponse,
    summary="List the caller's Gmail mailbox connector status.",
)
def get_gmail_status(
    context: MailboxViewer,
    session: DbSession,
) -> MailboxStatusResponse:
    return list_gmail_status(session, context=context)


@router.post(
    "/gmail/start",
    response_model=MailboxConnectionStartResponse,
    summary="Start Gmail OAuth without exposing tokens.",
)
def start_gmail(
    context: MailboxOperator,
    session: DbSession,
) -> MailboxConnectionStartResponse:
    return start_gmail_connection(session, context=context)


@router.get(
    "/gmail/callback",
    response_model=MailboxConnectionCallbackResponse,
    summary="Complete Gmail OAuth callback.",
)
@oauth_callback("gmail")
def complete_gmail(
    request: Request,
    context: MailboxOperator,
    session: DbSession,
    code: Annotated[str, Query(min_length=1)],
    state: Annotated[str, Query(min_length=1)],
) -> MailboxConnectionCallbackResponse | Response:
    return complete_browser_oauth(
        request,
        provider="gmail",
        complete=lambda: complete_gmail_connection(
            session,
            context=context,
            code=code,
            state=state,
        ),
    )


@router.delete(
    "/connections/{connection_id}",
    response_model=MailboxConnectionRecord,
    summary="Revoke a Gmail mailbox connection for the caller.",
)
def revoke_gmail(
    context: MailboxOperator,
    session: DbSession,
    connection_id: str,
) -> MailboxConnectionRecord:
    require_recent_step_up(session, context=context, purpose="connector_disconnect")
    response = revoke_gmail_connection(
        session,
        context=context,
        connection_id=connection_id,
    )
    refresh_connector_health_records(session, context=context)
    session.commit()
    return response


@router.post(
    "/gmail/import",
    response_model=MailboxImportResponse,
    summary="Import recent Gmail metadata into review-first CaseOps records.",
)
def import_gmail(
    payload: MailboxImportRequest,
    context: MailboxOperator,
    session: DbSession,
) -> MailboxImportResponse:
    return import_recent_gmail_messages(session, context=context, payload=payload)


@router.post(
    "/gmail/watch",
    response_model=MailboxWatchResponse,
    summary="Start Gmail Pub/Sub watch for the caller's connected mailbox.",
)
def watch_gmail(
    context: MailboxOperator,
    session: DbSession,
) -> MailboxWatchResponse:
    return start_gmail_watch(session, context=context)


@router.post(
    "/gmail/webhook",
    response_model=MailboxWebhookIngestResponse,
    summary="Ingest a token-verified Gmail Pub/Sub webhook.",
)
async def gmail_webhook(
    request: Request,
    session: DbSession,
    token: str | None = Query(default=None),
) -> MailboxWebhookIngestResponse:
    raw_body = await _read_bounded_webhook_body(request)
    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Malformed Gmail webhook JSON payload.",
        ) from exc
    if not isinstance(payload, dict):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Expected a JSON object.",
        )
    return await run_in_threadpool(
        ingest_gmail_webhook,
        session,
        verification_token=token,
        payload=payload,
    )


@router.get(
    "/imports",
    response_model=MailboxImportResponse,
    summary="List tenant-safe Gmail message import records.",
)
def get_imports(
    context: MailboxViewer,
    session: DbSession,
    limit: int = Query(default=50, ge=1, le=100),
    provider: str | None = Query(default=None),
    matter_id: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    q: str | None = Query(default=None, max_length=120),
) -> MailboxImportResponse:
    return list_message_imports(
        session,
        context=context,
        limit=limit,
        provider=provider,
        matter_id=matter_id,
        status_filter=status_filter,
        q=q,
    )


@router.patch(
    "/imports/{import_id}",
    response_model=MailboxMessageReviewResponse,
    summary="Review one mailbox metadata candidate without importing raw bodies.",
)
def patch_message_import(
    import_id: str,
    payload: MailboxMessageReviewRequest,
    context: MailboxOperator,
    session: DbSession,
) -> MailboxMessageReviewResponse:
    return review_message_import(
        session,
        context=context,
        import_id=import_id,
        payload=payload,
    )


@router.get(
    "/messages/{message_id}/preview",
    response_model=MailboxMessagePreviewResponse,
    summary="Preview complete email content and attachments without persisting raw bodies.",
    tags=["mailbox"],
)
def get_mailbox_message_preview(
    message_id: str,
    context: MailboxViewer,
    session: DbSession,
) -> MailboxMessagePreviewResponse:
    return preview_message_import(
        session,
        context=context,
        message_id=message_id,
    )


@router.get(
    "/messages/{message_id}/attachments/{attachment_key}/content",
    response_model=None,
    responses={200: {"content": {"application/octet-stream": {}}}},
    summary="Stream authorized mailbox attachment bytes for read-only preview or download.",
    tags=["mailbox"],
)
def get_mailbox_message_attachment_content(
    message_id: str,
    attachment_key: str,
    context: MailboxViewer,
    session: DbSession,
    download: bool = Query(default=False),
) -> Response:
    content, media_type, filename = fetch_mailbox_message_attachment_content(
        session,
        context=context,
        message_id=message_id,
        attachment_key=attachment_key,
        download=download,
    )
    from urllib.parse import quote

    disposition = "attachment" if download else "inline"
    ascii_fallback = "".join(
        ch if 32 <= ord(ch) < 127 and ch not in {'"', "\\", ";", "/"} else "_"
        for ch in filename
    ).strip(" ._") or "attachment"
    encoded_utf8 = quote(filename, safe="")
    content_disposition = (
        f'{disposition}; filename="{ascii_fallback}"'
        if filename == ascii_fallback
        else f'{disposition}; filename="{ascii_fallback}"; filename*=UTF-8\'\'{encoded_utf8}'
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


@router.post(
    "/outlook/candidates",
    response_model=MailboxMessageImportRecord,
    summary="Create a local-safe Outlook Mail metadata review candidate.",
)
def post_outlook_mail_candidate(
    payload: OutlookMailCandidateCreateRequest,
    context: MailboxOperator,
    session: DbSession,
) -> MailboxMessageImportRecord:
    return create_outlook_mail_candidate(session, context=context, payload=payload)


@router.get(
    "/attachment-candidates",
    response_model=MailboxAttachmentCandidateListResponse,
    summary="List Gmail attachment candidates awaiting review.",
)
def get_attachment_candidates(
    context: MailboxViewer,
    session: DbSession,
    limit: int = Query(default=50, ge=1, le=100),
) -> MailboxAttachmentCandidateListResponse:
    return list_attachment_candidates(session, context=context, limit=limit)


@router.patch(
    "/attachment-candidates/{candidate_id}",
    response_model=MailboxAttachmentCandidateReviewResponse,
    summary="Approve/import or reject one Gmail attachment candidate.",
)
def patch_attachment_candidate(
    candidate_id: str,
    payload: MailboxAttachmentCandidateReviewRequest,
    context: MailboxOperator,
    session: DbSession,
) -> MailboxAttachmentCandidateReviewResponse:
    return review_attachment_candidate(
        session,
        context=context,
        candidate_id=candidate_id,
        payload=payload,
    )


@router.get(
    "/inbound-aliases",
    response_model=InboundEmailAliasListResponse,
    summary="List tenant/matter inbound email aliases.",
)
def get_inbound_email_aliases(
    context: WorkspaceAdmin,
    session: DbSession,
) -> InboundEmailAliasListResponse:
    return list_inbound_email_aliases(session, context=context)


@router.post(
    "/inbound-aliases",
    response_model=InboundEmailAliasRecord,
    summary="Create a disabled-by-default inbound email alias.",
)
def post_inbound_email_alias(
    payload: InboundEmailAliasCreateRequest,
    context: WorkspaceAdmin,
    session: DbSession,
) -> InboundEmailAliasRecord:
    return create_inbound_email_alias(session, context=context, payload=payload)


@router.patch(
    "/inbound-aliases/{alias_id}",
    response_model=InboundEmailAliasRecord,
    summary="Update inbound email alias controls.",
)
def patch_inbound_email_alias(
    alias_id: str,
    payload: InboundEmailAliasUpdateRequest,
    context: WorkspaceAdmin,
    session: DbSession,
) -> InboundEmailAliasRecord:
    return update_inbound_email_alias(
        session,
        context=context,
        alias_id=alias_id,
        payload=payload,
    )


@router.delete(
    "/inbound-aliases/{alias_id}",
    response_model=InboundEmailAliasDeleteResponse,
    summary="Delete an inbound email alias.",
    tags=["mailbox"],
)
def remove_inbound_email_alias(
    alias_id: str,
    context: WorkspaceAdmin,
    session: DbSession,
) -> InboundEmailAliasDeleteResponse:
    return delete_inbound_email_alias(
        session,
        context=context,
        alias_id=alias_id,
    )


@router.post(
    "/inbound/webhook",
    response_model=InboundEmailWebhookResponse,
    summary="Ingest a provider-verified inbound email metadata event.",
)
async def post_inbound_email_webhook(
    request: Request,
    session: DbSession,
    signature: str | None = Header(default=None, alias="X-CaseOps-Inbound-Signature"),
) -> InboundEmailWebhookResponse:
    raw_body = await _read_bounded_webhook_body(request)
    try:
        payload = InboundEmailWebhookRequest.model_validate_json(raw_body)
    except ValidationError as exc:
        raise RequestValidationError(exc.errors()) from exc
    return await run_in_threadpool(
        ingest_inbound_email_webhook,
        session,
        payload=payload,
        raw_body=raw_body,
        signature=signature,
    )


@router.get(
    "/inbound-events",
    response_model=InboundEmailEventListResponse,
    summary="List inbound email alias review events.",
)
def get_inbound_email_events(
    context: MailboxViewer,
    session: DbSession,
    status_filter: str | None = Query(default=None, alias="status"),
    matter_id: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=100),
) -> InboundEmailEventListResponse:
    return list_inbound_email_events(
        session,
        context=context,
        status_filter=status_filter,
        matter_id=matter_id,
        limit=limit,
    )


@router.patch(
    "/inbound-events/{event_id}",
    response_model=InboundEmailEventReviewResponse,
    summary="Review one inbound email event without importing raw bodies.",
)
def patch_inbound_email_event(
    event_id: str,
    payload: InboundEmailEventReviewRequest,
    context: MailboxOperator,
    session: DbSession,
) -> InboundEmailEventReviewResponse:
    return review_inbound_email_event(
        session,
        context=context,
        event_id=event_id,
        payload=payload,
    )
