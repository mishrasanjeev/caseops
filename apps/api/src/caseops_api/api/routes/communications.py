"""Phase B / J12 / M11 — communications log routes.

Mounted under ``/api/matters`` so the URLs stay consistent with the
rest of the matter cockpit surface
(``/api/matters/{matter_id}/communications``).
"""
from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, File, Query, Response, UploadFile, status

from caseops_api.api.dependencies import (
    DbSession,
    get_current_context,
    require_capability,
)
from caseops_api.schemas.communications import (
    CommunicationCreateRequest,
    CommunicationListResponse,
    CommunicationRecord,
    CommunicationTimelineFilter,
    CommunicationTimelineResponse,
    CommunicationUpdateRequest,
    ComposeEmailAttachmentSummary,
    InboundEmailImportRequest,
    InboundEmailImportResponse,
    MatterComposeEmailPreviewRequest,
    MatterComposeEmailPreviewResponse,
    MatterComposeEmailSendRequest,
)
from caseops_api.schemas.email_templates import (
    EmailTemplateListResponse,
)
from caseops_api.services.communications import (
    create_matter_communication,
    delete_matter_communication,
    import_inbound_email,
    list_matter_communication_timeline,
    list_matter_communications,
    list_matter_email_templates,
    preview_matter_email,
    send_matter_email,
    update_matter_communication,
    upload_compose_email_attachment,
)
from caseops_api.services.session_context import SessionContext

router = APIRouter()

CurrentContext = Annotated[SessionContext, Depends(get_current_context)]
CommunicationsViewer = Annotated[
    SessionContext, Depends(require_capability("communications:view")),
]
CommunicationsWriter = Annotated[
    SessionContext, Depends(require_capability("communications:write")),
]
CommunicationTimelineQuery = Annotated[
    CommunicationTimelineFilter,
    Query(alias="filter"),
]


@router.get(
    "/{matter_id}/communications",
    response_model=CommunicationListResponse,
    summary="List communications recorded against a matter (J12 / M11).",
    tags=["communications"],
)
def list_current_matter_communications(
    matter_id: str,
    context: CommunicationsViewer,
    session: DbSession,
) -> CommunicationListResponse:
    return list_matter_communications(
        session, context=context, matter_id=matter_id,
    )


@router.get(
    "/{matter_id}/communications/timeline",
    response_model=CommunicationTimelineResponse,
    summary="List the unified communications timeline for a matter (ADP-05).",
    tags=["communications"],
)
def list_current_matter_communication_timeline(
    matter_id: str,
    context: CommunicationsViewer,
    session: DbSession,
    selected_filter: CommunicationTimelineQuery = "all",
) -> CommunicationTimelineResponse:
    return list_matter_communication_timeline(
        session,
        context=context,
        matter_id=matter_id,
        selected_filter=selected_filter,
    )


@router.post(
    "/{matter_id}/communications",
    response_model=CommunicationRecord,
    summary="Log a communication against a matter (slice 1: manual entry).",
    tags=["communications"],
)
def post_current_matter_communication(
    matter_id: str,
    payload: CommunicationCreateRequest,
    context: CommunicationsWriter,
    session: DbSession,
) -> CommunicationRecord:
    return create_matter_communication(
        session, context=context, matter_id=matter_id, payload=payload,
    )


@router.patch(
    "/{matter_id}/communications/{communication_id}",
    response_model=CommunicationRecord,
    summary="Edit a manually logged communication on a matter.",
    tags=["communications"],
)
def patch_current_matter_communication(
    matter_id: str,
    communication_id: str,
    payload: CommunicationUpdateRequest,
    context: CommunicationsWriter,
    session: DbSession,
) -> CommunicationRecord:
    return update_matter_communication(
        session,
        context=context,
        matter_id=matter_id,
        communication_id=communication_id,
        payload=payload,
    )


@router.delete(
    "/{matter_id}/communications/{communication_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a manually logged communication from a matter.",
    tags=["communications"],
)
def remove_current_matter_communication(
    matter_id: str,
    communication_id: str,
    context: CommunicationsWriter,
    session: DbSession,
) -> Response:
    delete_matter_communication(
        session,
        context=context,
        matter_id=matter_id,
        communication_id=communication_id,
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{matter_id}/communications/import-email",
    response_model=InboundEmailImportResponse,
    summary="Manually import one inbound email into an explicitly selected matter.",
    tags=["communications"],
)
def import_current_matter_inbound_email(
    matter_id: str,
    payload: InboundEmailImportRequest,
    context: CommunicationsWriter,
    session: DbSession,
) -> InboundEmailImportResponse:
    return import_inbound_email(
        session,
        context=context,
        matter_id=matter_id,
        payload=payload,
    )


@router.post(
    "/{matter_id}/communications/email-attachments",
    response_model=ComposeEmailAttachmentSummary,
    summary="Upload and scan a supporting file attachment for an outbound matter email.",
    tags=["communications"],
)
def post_compose_email_attachment(
    matter_id: str,
    context: CommunicationsWriter,
    session: DbSession,
    file: Annotated[UploadFile, File(...)],
) -> ComposeEmailAttachmentSummary:
    raw = file.file.read()
    return upload_compose_email_attachment(
        session,
        context=context,
        matter_id=matter_id,
        filename=file.filename or "attachment",
        content_type=file.content_type,
        raw_bytes=raw,
    )


@router.get(
    "/{matter_id}/communications/email-templates",
    response_model=EmailTemplateListResponse,
    summary="List active email templates available for a matter.",
    tags=["communications"],
)
def list_current_matter_email_templates(
    matter_id: str, context: CommunicationsWriter, session: DbSession,
) -> EmailTemplateListResponse:
    return list_matter_email_templates(session, context=context, matter_id=matter_id)


@router.post(
    "/{matter_id}/communications/preview-email",
    response_model=MatterComposeEmailPreviewResponse,
    summary="Preview an outbound matter email and issue a bound approval token.",
    tags=["communications"],
)
def preview_current_matter_email(
    matter_id: str, payload: MatterComposeEmailPreviewRequest,
    context: CommunicationsWriter, session: DbSession,
) -> MatterComposeEmailPreviewResponse:
    return preview_matter_email(session, context=context, matter_id=matter_id, payload=payload)


@router.post(
    "/{matter_id}/communications/send-email",
    response_model=CommunicationRecord,
    summary="Compose & send an email via a template or manual message with optional attachments.",
    tags=["communications"],
)
def send_current_matter_email(
    matter_id: str,
    payload: MatterComposeEmailSendRequest,
    context: CommunicationsWriter,
    session: DbSession,
) -> CommunicationRecord:
    return send_matter_email(
        session, context=context, matter_id=matter_id, payload=payload,
    )
