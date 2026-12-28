from __future__ import annotations

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile, status
from fastapi.responses import FileResponse

from caseops_api.api.dependencies import (
    DbSession,
    get_current_context,
    require_capability,
)
from caseops_api.schemas.notices import (
    NoticeCreateRequest,
    NoticeEmailPreviewRequest,
    NoticeEmailPreviewResponse,
    NoticeEmailRecipientsResponse,
    NoticeEmailSendRequest,
    NoticeEmailSendResponse,
    NoticeListFilters,
    NoticeListResponse,
    NoticeOwnerOption,
    NoticeRecord,
    NoticeSourceKind,
    NoticeSummaryResponse,
    NoticeUpdateRequest,
)
from caseops_api.schemas.storage_governance import StorageUploadPolicy
from caseops_api.services.notice_email import (
    list_notice_email_recipients,
    preview_notice_email,
    send_notice_email,
)
from caseops_api.services.notices import (
    create_notice,
    get_notice,
    get_notice_download,
    get_notice_summary,
    list_notice_owners,
    list_notices,
    update_notice,
    upload_notice_file,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.storage_governance import get_storage_upload_policy

router = APIRouter()

CurrentContext = Annotated[SessionContext, Depends(get_current_context)]
NoticeCreator = Annotated[
    SessionContext,
    Depends(require_capability("documents:upload")),
]
NoticeManager = Annotated[
    SessionContext,
    Depends(require_capability("documents:manage")),
]
NoticeFileUploader = Annotated[
    SessionContext,
    Depends(require_capability("documents:upload")),
]
NoticeEmailSender = Annotated[
    SessionContext,
    Depends(require_capability("communications:write")),
]


@router.get(
    "/",
    response_model=NoticeListResponse,
    summary="List standalone and legacy notices visible to the current company member",
)
def current_company_notices(
    context: CurrentContext,
    session: DbSession,
    filters: Annotated[NoticeListFilters, Depends()],
) -> NoticeListResponse:
    return list_notices(session, context=context, filters=filters)


@router.post(
    "/",
    response_model=NoticeRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Create a standalone notice without requiring a document",
)
def post_current_company_notice(
    payload: NoticeCreateRequest,
    context: NoticeCreator,
    session: DbSession,
) -> NoticeRecord:
    return create_notice(session, context=context, payload=payload)


@router.get(
    "/summary",
    response_model=NoticeSummaryResponse,
    summary="Aggregate counts for visible notices independent of pagination and filters",
)
def get_current_company_notice_summary(
    context: CurrentContext,
    session: DbSession,
    matter_id: Annotated[str | None, Query(max_length=36)] = None,
    source_kind: Annotated[NoticeSourceKind | None, Query()] = None,
) -> NoticeSummaryResponse:
    return get_notice_summary(
        session,
        context=context,
        matter_id=matter_id,
        source_kind=source_kind,
    )


@router.get(
    "/owners",
    response_model=list[NoticeOwnerOption],
    summary="List active company members eligible for notice assignment",
)
def get_current_company_notice_owners(
    context: NoticeManager,
    session: DbSession,
) -> list[NoticeOwnerOption]:
    return list_notice_owners(session, context=context)


@router.get(
    "/upload-policy",
    response_model=StorageUploadPolicy,
    summary="Upload allow-list, size cap and quota that apply to notice documents",
)
def get_current_company_notice_upload_policy(
    context: CurrentContext,
    session: DbSession,
) -> StorageUploadPolicy:
    return get_storage_upload_policy(session, company_id=context.company.id)


@router.get(
    "/{notice_id}",
    response_model=NoticeRecord,
    summary="Get a visible standalone or primary legacy notice",
)
def get_current_company_notice(
    notice_id: str,
    context: CurrentContext,
    session: DbSession,
) -> NoticeRecord:
    return get_notice(
        session,
        context=context,
        notice_id=notice_id,
    )


@router.patch(
    "/{notice_id}",
    response_model=NoticeRecord,
    summary="Update standalone notice metadata, assignment, or matter links",
)
def patch_current_company_notice(
    notice_id: str,
    payload: NoticeUpdateRequest,
    context: NoticeManager,
    session: DbSession,
) -> NoticeRecord:
    return update_notice(
        session,
        context=context,
        notice_id=notice_id,
        payload=payload,
    )


@router.post(
    "/{notice_id}/file",
    response_model=NoticeRecord,
    summary="Upload or replace the optional file on a standalone notice",
)
def post_current_company_notice_file(
    notice_id: str,
    expected_updated_at: Annotated[datetime, Form(...)],
    file: Annotated[UploadFile, File(...)],
    context: NoticeFileUploader,
    session: DbSession,
) -> NoticeRecord:
    return upload_notice_file(
        session,
        context=context,
        notice_id=notice_id,
        filename=file.filename or "document",
        content_type=file.content_type,
        expected_updated_at=expected_updated_at,
        stream=file.file,
    )


@router.get(
    "/{notice_id}/download",
    response_class=FileResponse,
    responses={
        200: {
            "description": "Notice document bytes",
            "content": {
                "application/octet-stream": {"schema": {"type": "string", "format": "binary"}}
            },
        }
    },
    summary="Download a standalone or legacy notice file",
)
def download_current_company_notice_file(
    notice_id: str,
    context: CurrentContext,
    session: DbSession,
) -> FileResponse:
    storage_path, filename, content_type = get_notice_download(
        session,
        context=context,
        notice_id=notice_id,
    )
    return FileResponse(
        path=storage_path,
        media_type=content_type or "application/octet-stream",
        filename=filename,
    )


@router.get(
    "/{notice_id}/email-recipients",
    response_model=NoticeEmailRecipientsResponse,
    summary="List suggested client recipients and default email content for a notice",
)
def get_current_company_notice_email_recipients(
    notice_id: str,
    context: NoticeEmailSender,
    session: DbSession,
) -> NoticeEmailRecipientsResponse:
    return list_notice_email_recipients(
        session,
        context=context,
        notice_id=notice_id,
    )


@router.post(
    "/{notice_id}/preview-email",
    response_model=NoticeEmailPreviewResponse,
    summary="Preview and sign an outbound notice email before delivery",
)
def post_current_company_notice_email_preview(
    notice_id: str,
    payload: NoticeEmailPreviewRequest,
    context: NoticeEmailSender,
    session: DbSession,
) -> NoticeEmailPreviewResponse:
    return preview_notice_email(
        session,
        context=context,
        notice_id=notice_id,
        payload=payload,
    )


@router.post(
    "/{notice_id}/send-email",
    response_model=NoticeEmailSendResponse,
    summary="Send a reviewed notice email to a client and record delivery history",
)
def post_current_company_notice_email_send(
    notice_id: str,
    payload: NoticeEmailSendRequest,
    context: NoticeEmailSender,
    session: DbSession,
) -> NoticeEmailSendResponse:
    return send_notice_email(
        session,
        context=context,
        notice_id=notice_id,
        payload=payload,
    )


__all__ = ["router"]
