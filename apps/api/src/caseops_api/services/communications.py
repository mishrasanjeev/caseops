"""Phase B / J12 / M11 — communications log service.

Slice 1: manual logging only. The lawyer types into a "Log
communication" form and we record what they pasted in. Slice 2 will
add a Send-via-SendGrid path on the same row (status pivots from
``logged`` → ``queued`` → ``sent`` → ``delivered``).

Tenant isolation contract: every read and every write joins on
``Matter.company_id == context.company.id``. Without that join a
matter_id could be guessed and another tenant's history disclosed.
The service helper that loads the matter (``_load_matter``) raises
404 — we never report 403 on a matter the caller doesn't own
because that confirms the matter exists.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import logging
from datetime import UTC, datetime
from io import BytesIO
from uuid import uuid4

import httpx
from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, load_only

from caseops_api.core.automated_test_context import paid_providers_blocked_for_request
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    Communication,
    CommunicationChannel,
    CommunicationDirection,
    CommunicationStatus,
    CompanyMembership,
    DocumentProcessingAction,
    DocumentProcessingTargetType,
    EmailTemplate,
    Matter,
    MatterActivity,
    MatterAttachment,
    MatterNote,
    PortalUser,
    PortalUserRole,
    User,
)
from caseops_api.schemas.communications import (
    CommunicationCreateRequest,
    CommunicationListResponse,
    CommunicationRecord,
    CommunicationTimelineAttachmentReference,
    CommunicationTimelineFilter,
    CommunicationTimelineItem,
    CommunicationTimelineResponse,
    CommunicationUpdateRequest,
    ComposeEmailAttachmentSummary,
    InboundEmailAttachmentImport,
    InboundEmailImportRequest,
    InboundEmailImportResponse,
    MatterComposeEmailPreviewRequest,
    MatterComposeEmailPreviewResponse,
    MatterComposeEmailSendRequest,
)
from caseops_api.schemas.email_templates import (
    EmailRenderResponse,
    EmailSendRequest,
    EmailTemplateListResponse,
    MatterEmailPreviewRequest,
)
from caseops_api.services.assignment_memberships import (
    lock_company_memberships_for_assignment,
    require_locked_membership_capability,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.client_access import get_client_model
from caseops_api.services.communication_email_preview import (
    issue_preview_token,
    require_preview_token,
)
from caseops_api.services.document_jobs import enqueue_processing_job
from caseops_api.services.document_storage import (
    delete_stored_document,
    persist_matter_attachment,
    resolve_storage_path,
    sanitize_filename,
)
from caseops_api.services.email_templates import (
    list_email_templates,
    render_template,
    template_placeholders,
)
from caseops_api.services.matter_access import assert_access
from caseops_api.services.matter_operational_guard import (
    matter_is_operational,
    require_operational_matter,
)
from caseops_api.services.matter_write_fence import (
    lock_matter_private_authority,
    require_read_only_upload_session,
)
from caseops_api.services.provider_text import (
    communication_text_is_escaped,
    provider_plain_text,
)
from caseops_api.services.sendgrid_transport import _send_via_sendgrid as _send_via_sendgrid
from caseops_api.services.session_context import SessionContext
from caseops_api.services.storage_governance import (
    StorageQuotaExceeded,
    assert_storage_quota_allows_upload,
    record_storage_quota_blocked_upload,
)

logger = logging.getLogger(__name__)

_EMAIL_BODY_ATTACHMENT_TYPE = "correspondence"
_EMAIL_BODY_LIFECYCLE_STAGE = "administrative"
_MAX_AUDIT_HASH_LEN = 16
_TIMELINE_LIMIT = 500
_MAX_COMPOSE_EMAIL_ATTACHMENTS = 10
_MAX_COMPOSE_EMAIL_TOTAL_BYTES = 20 * 1024 * 1024


def _load_matter(
    session: Session, *, context: SessionContext, matter_id: str,
) -> Matter:
    matter = session.scalar(
        select(Matter).where(
            Matter.id == matter_id,
            Matter.company_id == context.company.id,
        )
    )
    if matter is None:
        # Same 404 the rest of the matter surface returns when the
        # caller doesn't own the matter — never confirm existence to
        # an unauthorised tenant.
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Matter not found.",
        )
    assert_access(session, context=context, matter=matter)
    return matter


def _named_client_id(
    session: Session, *, context: SessionContext, client_id: str | None,
) -> str | None:
    """The optional client a communication names, resolved for this caller.

    The id is never stored as sent. The shared loader answers a client of
    another firm exactly like one that does not exist. Any client it returns
    may be named, whether or not it is linked to the Matter. The database key
    ``fk_communications_client_company`` refuses another firm's client too,
    but only when the row is written, which for an email is after it was
    sent and would surface as a server error; this check comes first.
    """
    if client_id is None:
        return None
    return get_client_model(session, context=context, client_id=client_id).id


def list_matter_communications(
    session: Session, *, context: SessionContext, matter_id: str,
) -> CommunicationListResponse:
    matter = _load_matter(session, context=context, matter_id=matter_id)
    rows = list(
        session.scalars(
            select(Communication)
            .where(Communication.matter_id == matter.id)
            .order_by(Communication.occurred_at.desc(), Communication.id.desc())
        )
    )
    return CommunicationListResponse(
        matter_id=matter.id,
        communications=[_communication_record(r) for r in rows],
    )


def _as_value(value: object) -> str:
    return str(getattr(value, "value", value))


def _timeline_preview(text: str | None, *, max_chars: int = 320) -> str | None:
    if text is None:
        return None
    cleaned = " ".join(text.split())
    if not cleaned:
        return None
    if len(cleaned) <= max_chars:
        return cleaned
    return cleaned[: max_chars - 1].rstrip() + "…"


def _plain_body(row: Communication) -> str | None:
    """The body as text: a Gmail-copied snippet is decoded once, nothing else is."""

    if communication_text_is_escaped(row.metadata_json):
        return provider_plain_text(row.body)
    return row.body


def _communication_record(row: Communication) -> CommunicationRecord:
    record = CommunicationRecord.model_validate(row)
    if communication_text_is_escaped(row.metadata_json):
        record = record.model_copy(update={"body": provider_plain_text(record.body)})
    return record


def _is_imported_email(row: Communication) -> bool:
    metadata = row.metadata_json or {}
    return isinstance(metadata, dict) and (
        metadata.get("source") == "manual_inbound_email_import"
        or metadata.get("automation_mode") == "manual_only"
    )


def _is_manual_communication(row: Communication) -> bool:
    """True only for manually logged firm communications (not email receipts/imports/portal)."""
    if _as_value(row.status) != CommunicationStatus.LOGGED.value:
        return False
    if row.external_message_id is not None:
        return False
    if _is_imported_email(row):
        return False
    metadata = row.metadata_json or {}
    if isinstance(metadata, dict) and (
        metadata.get("portal_user_id")
        or metadata.get("outside_counsel_portal_user_id")
        or metadata.get("actor_surface") == "outside_counsel_portal"
        or metadata.get("composition_mode") in {"template", "manual"}
    ):
        return False
    return True


def _communication_visibility(row: Communication) -> str:
    metadata = row.metadata_json or {}
    if _is_imported_email(row):
        return "imported_email"
    if isinstance(metadata, dict):
        if metadata.get("portal_visible") is False:
            return "internal"
        if metadata.get("portal_user_id"):
            return "client_visible"
        if (
            metadata.get("outside_counsel_portal_user_id")
            or metadata.get("actor_surface") == "outside_counsel_portal"
        ):
            return "outside_counsel_visible"
    return "firm_only"


def _communication_item_type(row: Communication) -> str:
    metadata = row.metadata_json or {}
    if _is_imported_email(row):
        return "imported_email"
    if (
        _as_value(row.channel) == CommunicationChannel.NOTE.value
        and isinstance(metadata, dict)
        and metadata.get("portal_user_id")
    ):
        return "client_visible_note"
    if (
        isinstance(metadata, dict)
        and (
            metadata.get("outside_counsel_portal_user_id")
            or metadata.get("actor_surface") == "outside_counsel_portal"
        )
    ):
        return "outside_counsel_visible_update"
    return "platform_message"


def _communication_thread_key(row: Communication) -> str | None:
    if _as_value(row.channel) != CommunicationChannel.EMAIL.value:
        return None
    metadata = row.metadata_json or {}
    if isinstance(metadata, dict):
        for key in (
            "provider_thread_id",
            "thread_id",
            "conversation_id",
            "provider_conversation_id",
        ):
            value = metadata.get(key)
            if isinstance(value, str) and value.strip():
                provider = _normalised_provider(
                    str(metadata.get("provider") or "email")
                )
                return f"{provider}:{value.strip()}"
    return row.external_message_id


def _communication_title(row: Communication) -> str:
    if row.subject and row.subject.strip():
        return row.subject.strip()
    channel = _as_value(row.channel)
    direction = _as_value(row.direction)
    if _is_imported_email(row):
        return "Imported email"
    return f"{str(channel).replace('_', ' ').title()} ({direction})"


def _communication_actor(row: Communication) -> str | None:
    metadata = row.metadata_json or {}
    if _is_imported_email(row):
        sender_name = metadata.get("sender_name") if isinstance(metadata, dict) else None
        return str(sender_name).strip() if sender_name else "Imported email sender"
    if isinstance(metadata, dict):
        if metadata.get("portal_user_id"):
            return "Client portal"
        if (
            metadata.get("outside_counsel_portal_user_id")
            or metadata.get("actor_surface") == "outside_counsel_portal"
        ):
            return "Outside counsel portal"
    if row.recipient_name:
        return row.recipient_name
    return "Firm user"


def _timeline_attachment_reference(
    attachment: MatterAttachment,
) -> CommunicationTimelineAttachmentReference:
    return CommunicationTimelineAttachmentReference(
        id=attachment.id,
        filename=attachment.original_filename,
        content_type=attachment.content_type,
        size_bytes=attachment.size_bytes,
        document_type=attachment.document_type,
        uploaded_by_membership_id=attachment.uploaded_by_membership_id,
        submitted_by_portal_user_id=attachment.submitted_by_portal_user_id,
        created_at=attachment.created_at,
    )


def _attachment_visibility(
    attachment: MatterAttachment,
    *,
    email_attachment_ids: set[str],
    portal_roles_by_id: dict[str, str],
) -> str:
    if attachment.id in email_attachment_ids:
        return "imported_email"
    if attachment.submitted_by_portal_user_id:
        role = portal_roles_by_id.get(attachment.submitted_by_portal_user_id)
        if role == PortalUserRole.OUTSIDE_COUNSEL.value:
            return "outside_counsel_visible"
        return "client_visible"
    return "firm_only"


def _attachment_preview(
    attachment: MatterAttachment, *, email_attachment_ids: set[str],
) -> str:
    if attachment.id in email_attachment_ids:
        if attachment.original_filename == "email-body.txt":
            return "Email body is stored as a matter attachment; body content is not shown here."
        return "Attachment imported from a manually selected email."
    if attachment.submitted_by_portal_user_id:
        return "Portal-uploaded matter attachment reference."
    return "Matter attachment reference."


def _timeline_filter_matches(
    item: CommunicationTimelineItem,
    selected: CommunicationTimelineFilter,
) -> bool:
    if selected == "all":
        return True
    if selected == "email":
        return item.item_type in {"imported_email", "email_thread"} or (
            item.channel == "email"
        ) or item.visibility == "imported_email"
    if selected == "platform":
        return item.item_type in {
            "platform_message",
            "client_visible_note",
            "outside_counsel_visible_update",
        } and item.visibility != "imported_email"
    if selected == "notes":
        return item.item_type in {"internal_note", "client_visible_note"} or (
            item.channel == "note"
        )
    if selected == "attachments":
        return item.item_type == "attachment"
    if selected == "internal":
        return item.visibility in {"internal", "firm_only"}
    return True


def list_matter_communication_timeline(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    selected_filter: CommunicationTimelineFilter = "all",
) -> CommunicationTimelineResponse:
    """Read-only unified matter communications timeline.

    ADP-05 deliberately composes existing records only: communications,
    manually imported email artifacts, internal matter notes, and matter
    attachment references. It does not poll mailboxes, accept provider
    webhooks, copy payloads, or expose storage keys/full email bodies.
    """
    matter = _load_matter(session, context=context, matter_id=matter_id)
    communications = list(
        session.scalars(
            select(Communication)
            .where(Communication.matter_id == matter.id)
            .order_by(
                Communication.occurred_at.desc(),
                Communication.created_at.desc(),
                Communication.id.desc(),
            )
            .limit(_TIMELINE_LIMIT)
        )
    )
    notes = list(
        session.scalars(
            select(MatterNote)
            .where(MatterNote.matter_id == matter.id)
            .order_by(MatterNote.created_at.desc(), MatterNote.id.desc())
            .limit(_TIMELINE_LIMIT)
        )
    )
    attachments = list(
        session.scalars(
            select(MatterAttachment)
            .options(
                load_only(
                    MatterAttachment.id,
                    MatterAttachment.original_filename,
                    MatterAttachment.content_type,
                    MatterAttachment.size_bytes,
                    MatterAttachment.document_type,
                    MatterAttachment.uploaded_by_membership_id,
                    MatterAttachment.submitted_by_portal_user_id,
                    MatterAttachment.created_at,
                )
            )
            .where(MatterAttachment.matter_id == matter.id)
            .order_by(MatterAttachment.created_at.desc(), MatterAttachment.id.desc())
            .limit(_TIMELINE_LIMIT)
        )
    )

    thread_counts: dict[str, int] = {}
    for row in communications:
        thread_key = _communication_thread_key(row)
        if thread_key:
            thread_counts[thread_key] = thread_counts.get(thread_key, 0) + 1

    email_attachment_ids: set[str] = set()
    email_attachment_sources: dict[str, Communication] = {}
    for row in communications:
        metadata = row.metadata_json or {}
        if not isinstance(metadata, dict) or not _is_imported_email(row):
            continue
        ids = list(metadata.get("attachment_ids") or [])
        body_attachment_id = metadata.get("body_attachment_id")
        if body_attachment_id:
            ids.append(body_attachment_id)
        for attachment_id in ids:
            if isinstance(attachment_id, str):
                email_attachment_ids.add(attachment_id)
                email_attachment_sources[attachment_id] = row

    portal_ids = {
        attachment.submitted_by_portal_user_id
        for attachment in attachments
        if attachment.submitted_by_portal_user_id
    }
    portal_roles_by_id: dict[str, str] = {}
    if portal_ids:
        portal_roles_by_id = {
            user.id: user.role
            for user in session.scalars(
                select(PortalUser).where(
                    PortalUser.company_id == context.company.id,
                    PortalUser.id.in_(portal_ids),
                )
            )
        }

    items: list[CommunicationTimelineItem] = []
    for row in communications:
        thread_key = _communication_thread_key(row)
        is_manual = _is_manual_communication(row)
        metadata: dict[str, str | int | bool | None] = {
            "thread_message_count": thread_counts.get(thread_key, 0)
            if thread_key
            else 0,
            "has_attachments": bool(
                isinstance(row.metadata_json, dict)
                and row.metadata_json.get("attachment_ids")
            ),
            "body_is_preview": _is_imported_email(row),
            "editable": is_manual,
            "deletable": is_manual,
        }
        if is_manual:
            metadata["recipient_name"] = row.recipient_name
            metadata["subject"] = row.subject
        items.append(
            CommunicationTimelineItem(
                id=f"communication:{row.id}",
                item_type=_communication_item_type(row),
                visibility=_communication_visibility(row),
                occurred_at=row.occurred_at,
                title=_communication_title(row),
                preview=_timeline_preview(_plain_body(row)),
                actor_label=_communication_actor(row),
                direction=_as_value(row.direction),
                channel=_as_value(row.channel),
                status=_as_value(row.status),
                thread_key=thread_key,
                source_type="communication",
                source_id=row.id,
                communication_id=row.id,
                metadata=metadata,
            )
        )

    for note in notes:
        items.append(
            CommunicationTimelineItem(
                id=f"note:{note.id}",
                item_type="internal_note",
                visibility="internal",
                occurred_at=note.created_at,
                title="Internal note",
                preview=_timeline_preview(note.body),
                actor_label="Firm user",
                source_type="matter_note",
                source_id=note.id,
                note_id=note.id,
                metadata={"internal_only": True},
            )
        )

    for attachment in attachments:
        email_source = email_attachment_sources.get(attachment.id)
        source_label = "attachment"
        metadata = {
            "size_bytes": attachment.size_bytes,
            "is_email_body_attachment": (
                attachment.original_filename == "email-body.txt"
                and attachment.id in email_attachment_ids
            ),
            "from_imported_email": attachment.id in email_attachment_ids,
        }
        if email_source is not None:
            source_label = "imported_email_attachment"
            metadata["communication_id"] = email_source.id
        items.append(
            CommunicationTimelineItem(
                id=f"attachment:{attachment.id}",
                item_type="attachment",
                visibility=_attachment_visibility(
                    attachment,
                    email_attachment_ids=email_attachment_ids,
                    portal_roles_by_id=portal_roles_by_id,
                ),
                occurred_at=attachment.created_at,
                title=f"Attachment: {attachment.original_filename}",
                preview=_attachment_preview(
                    attachment,
                    email_attachment_ids=email_attachment_ids,
                ),
                actor_label="Attachment reference",
                thread_key=_communication_thread_key(email_source)
                if email_source is not None
                else None,
                source_type=source_label,
                source_id=attachment.id,
                communication_id=email_source.id if email_source is not None else None,
                attachment_id=attachment.id,
                attachment=_timeline_attachment_reference(attachment),
                metadata=metadata,
            )
        )

    filtered = [
        item for item in items if _timeline_filter_matches(item, selected_filter)
    ]
    # BUG-042: descending chronological order (newest first).
    filtered.sort(key=lambda item: (item.occurred_at, item.id), reverse=True)
    return CommunicationTimelineResponse(
        matter_id=matter.id,
        filter=selected_filter,
        generated_at=datetime.now(UTC),
        items=filtered[:_TIMELINE_LIMIT],
    )


def create_matter_communication(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    payload: CommunicationCreateRequest,
) -> CommunicationRecord:
    matter = _load_matter(session, context=context, matter_id=matter_id)
    matter = require_operational_matter(
        session,
        matter=matter,
        operation="log a communication",
    )
    client_id = _named_client_id(session, context=context, client_id=payload.client_id)
    occurred = payload.occurred_at or datetime.now(UTC)
    row = Communication(
        company_id=context.company.id,
        matter_id=matter.id,
        client_id=client_id,
        direction=payload.direction,
        channel=payload.channel,
        subject=payload.subject,
        body=payload.body,
        recipient_name=payload.recipient_name,
        recipient_email=str(payload.recipient_email)
        if payload.recipient_email else None,
        recipient_phone=payload.recipient_phone,
        # Slice 1 is manual logging — terminal status is LOGGED. Slice
        # 2's send path will start at QUEUED instead.
        status=CommunicationStatus.LOGGED,
        occurred_at=occurred,
        created_by_membership_id=context.membership.id,
    )
    session.add(row)
    session.commit()
    session.refresh(row)
    return _communication_record(row)


def _load_communication_for_matter(
    session: Session,
    *,
    context: SessionContext,
    matter: Matter,
    communication_id: str,
) -> Communication:
    row = session.scalar(
        select(Communication).where(
            Communication.id == communication_id,
            Communication.matter_id == matter.id,
            Communication.company_id == context.company.id,
        )
    )
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Communication not found.",
        )
    return row


def update_matter_communication(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    communication_id: str,
    payload: CommunicationUpdateRequest,
) -> CommunicationRecord:
    """BUG-042: edit a manually logged communication with operational fence & audit."""
    matter = _load_matter(session, context=context, matter_id=matter_id)
    matter = require_operational_matter(
        session,
        matter=matter,
        operation="edit a communication",
    )
    row = _load_communication_for_matter(
        session,
        context=context,
        matter=matter,
        communication_id=communication_id,
    )
    if not _is_manual_communication(row):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only manually logged communications can be edited.",
        )
    changed: list[str] = []
    fields = payload.model_fields_set
    if "direction" in fields and payload.direction is not None:
        row.direction = payload.direction
        changed.append("direction")
    if "channel" in fields and payload.channel is not None:
        row.channel = payload.channel
        changed.append("channel")
    if "subject" in fields:
        row.subject = payload.subject
        changed.append("subject")
    if "body" in fields and payload.body is not None:
        row.body = payload.body
        changed.append("body")
    if "recipient_name" in fields:
        row.recipient_name = payload.recipient_name
        changed.append("recipient_name")
    if "recipient_email" in fields:
        row.recipient_email = (
            str(payload.recipient_email) if payload.recipient_email else None
        )
        changed.append("recipient_email")
    if "recipient_phone" in fields:
        row.recipient_phone = payload.recipient_phone
        changed.append("recipient_phone")
    if "occurred_at" in fields and payload.occurred_at is not None:
        row.occurred_at = payload.occurred_at
        changed.append("occurred_at")
    if "client_id" in fields:
        row.client_id = _named_client_id(
            session, context=context, client_id=payload.client_id
        )
        changed.append("client_id")
    record_from_context(
        session,
        context,
        action="communication.updated",
        target_type="communication",
        target_id=row.id,
        matter_id=matter.id,
        metadata={
            "changed_fields": sorted(changed),
            "channel": _as_value(row.channel),
            "direction": _as_value(row.direction),
        },
    )
    session.commit()
    session.refresh(row)
    return _communication_record(row)


def delete_matter_communication(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    communication_id: str,
) -> None:
    """BUG-042: delete a manually logged communication (never sent receipts/imports)."""
    matter = _load_matter(session, context=context, matter_id=matter_id)
    matter = require_operational_matter(
        session,
        matter=matter,
        operation="delete a communication",
    )
    row = _load_communication_for_matter(
        session,
        context=context,
        matter=matter,
        communication_id=communication_id,
    )
    if not _is_manual_communication(row):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="System-sent email delivery receipts and imported emails cannot be deleted.",
        )
    record_from_context(
        session,
        context,
        action="communication.deleted",
        target_type="communication",
        target_id=row.id,
        matter_id=matter.id,
        metadata={
            "channel": _as_value(row.channel),
            "direction": _as_value(row.direction),
            "status": _as_value(row.status),
        },
    )
    session.delete(row)
    session.commit()


def _normalised_provider(provider: str) -> str:
    return provider.strip().lower()


def _external_message_id(provider: str, provider_message_id: str) -> str:
    return f"{_normalised_provider(provider)}:{provider_message_id.strip()}"


def _message_hash(provider_message_id: str) -> str:
    return hashlib.sha256(provider_message_id.encode("utf-8")).hexdigest()[
        :_MAX_AUDIT_HASH_LEN
    ]


def _email_domain(address: str) -> str | None:
    if "@" not in address:
        return None
    domain = address.rsplit("@", 1)[1].strip().lower()
    return domain or None


def _preview_from_payload(payload: InboundEmailImportRequest) -> str:
    if payload.body_preview and payload.body_preview.strip():
        return payload.body_preview.strip()
    if payload.body_text and payload.body_text.strip():
        return "[Email body stored as matter attachment; preview not provided]"
    return "[No email body preview provided]"


def _decode_attachment_content(attachment: InboundEmailAttachmentImport) -> BytesIO:
    encoded = attachment.content_base64.strip()
    max_bytes = get_settings().max_attachment_size_bytes
    max_encoded_chars = ((max_bytes + 2) // 3) * 4 + 4
    if len(encoded) > max_encoded_chars:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"Attachments must be {max_bytes} bytes or smaller.",
        )
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Attachment {attachment.filename!r} is not valid base64.",
        ) from exc
    if len(raw) > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"Attachments must be {max_bytes} bytes or smaller.",
        )
    return BytesIO(raw)


def _persist_inbound_attachment(
    session: Session,
    *,
    company_id: str,
    matter_id: str,
    actor_id: str,
    staged_size_bytes: int,
    filename: str,
    content_type: str | None,
    stream: BytesIO,
) -> MatterAttachment:
    """Stage bytes, leaving the attachment transient for outer atomic admission."""
    from caseops_api.services.file_security import verify_upload
    from caseops_api.services.virus_scan import reject_if_infected

    verify_upload(filename=filename, content_type=content_type, stream=stream)
    attachment = MatterAttachment(
        id=str(uuid4()),
        matter_id=matter_id,
        uploaded_by_membership_id=actor_id,
        original_filename=sanitize_filename(filename),
        storage_key="pending",
        content_type=content_type,
        size_bytes=0,
        sha256_hex="0" * 64,
        document_type=_EMAIL_BODY_ATTACHMENT_TYPE,
        lifecycle_stage=_EMAIL_BODY_LIFECYCLE_STAGE,
    )

    def preflight_quota(size_bytes: int) -> None:
        try:
            assert_storage_quota_allows_upload(
                session,
                company_id=company_id,
                matter_id=matter_id,
                incoming_size_bytes=staged_size_bytes + size_bytes,
            )
        finally:
            session.rollback()

    stored = persist_matter_attachment(
        company_id=company_id,
        matter_id=matter_id,
        attachment_id=attachment.id,
        filename=filename,
        stream=stream,
        before_store=preflight_quota,
        validate_temp_file=lambda path: reject_if_infected(
            path,
            filename=filename,
        ),
    )

    attachment.storage_key = stored.storage_key
    attachment.size_bytes = stored.size_bytes
    attachment.sha256_hex = stored.sha256_hex
    return attachment


def _admit_inbound_import(
    session: Session,
    *,
    company_id: str,
    actor_id: str,
    token_issued_at: float | None,
    matter_id: str,
) -> tuple[SessionContext, Matter]:
    from caseops_api.services.identity import get_session_context

    with session.no_autoflush:
        lock_matter_private_authority(session, company_id=company_id)
        actors = lock_company_memberships_for_assignment(
            session,
            company_id=company_id,
            membership_ids={actor_id},
            # Parent-first log writers must finish their actor FK checks.
            # Non-key authority updates/revocation still conflict with this fence.
            no_key_update=True,
        )
        if actor_id not in actors:
            raise HTTPException(status_code=403, detail="The current session is no longer active.")
        context = get_session_context(session, actor_id, token_issued_at=token_issued_at)
        require_locked_membership_capability(session, actors[actor_id], "communications:write")
        matter = _load_matter(session, context=context, matter_id=matter_id)
        matter = require_operational_matter(session, matter=matter, operation="import an email")
    return context, matter


def _existing_import_response(
    *,
    matter_id: str,
    row: Communication,
) -> InboundEmailImportResponse:
    metadata = row.metadata_json or {}
    attachment_ids = list(metadata.get("attachment_ids") or [])
    body_attachment_id = metadata.get("body_attachment_id")
    if body_attachment_id and body_attachment_id not in attachment_ids:
        attachment_ids = [body_attachment_id, *attachment_ids]
    return InboundEmailImportResponse(
        matter_id=matter_id,
        communication=_communication_record(row),
        duplicate=True,
        body_attachment_id=body_attachment_id,
        attachment_ids=attachment_ids,
        processing_job_ids=list(metadata.get("processing_job_ids") or []),
    )


def _require_read_only_import_session(session: Session) -> None:
    """Do not release a caller's pending, flushed or Core-written transaction."""
    require_read_only_upload_session(
        session,
        detail="Email import requires a read-only session before its upload boundary.",
    )


def import_inbound_email(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    payload: InboundEmailImportRequest,
) -> InboundEmailImportResponse:
    """Import one explicitly selected inbound email into a matter.

    No mailbox sweep, no autonomous polling, and no provider webhook
    acceptance happens here. A signed-in fee-earner selects the matter,
    the standard matter access rules run, then we persist a preview in
    Communications and the full body/attachments through MatterAttachment.
    """
    _require_read_only_import_session(session)
    company_id, actor_id, token_issued_at = (
        context.company.id,
        context.membership.id,
        context.token_issued_at,
    )
    context, matter = _admit_inbound_import(
        session,
        company_id=company_id,
        actor_id=actor_id,
        token_issued_at=token_issued_at,
        matter_id=matter_id,
    )
    provider = _normalised_provider(payload.provider)
    provider_message_id = payload.provider_message_id.strip()
    external_id = _external_message_id(provider, provider_message_id)

    existing = session.scalar(
        select(Communication).where(
            Communication.company_id == context.company.id,
            Communication.matter_id == matter.id,
            Communication.external_message_id == external_id,
        )
    )
    if existing is not None:
        return _existing_import_response(matter_id=matter.id, row=existing)

    lifecycle_version = matter.lifecycle_version
    session.rollback()

    received_at = payload.received_at or datetime.now(UTC)
    body_preview = _preview_from_payload(payload)
    sender_email = str(payload.sender_email).strip().lower()
    stored_keys: list[str] = []
    imported_attachments: list[MatterAttachment] = []
    processing_job_ids: list[str] = []
    body_attachment_id: str | None = None
    commit_attempted = False

    def discard_staged() -> None:
        for storage_key in stored_keys:
            try:
                delete_stored_document(storage_key)
            except Exception:
                logger.exception("inbound_email.staged_cleanup_failed")

    try:
        if payload.body_text and payload.body_text.strip():
            body_stream = BytesIO(payload.body_text.encode("utf-8"))
            body_attachment = _persist_inbound_attachment(
                session,
                company_id=company_id,
                matter_id=matter_id,
                actor_id=actor_id,
                staged_size_bytes=0,
                filename="email-body.txt",
                content_type="text/plain",
                stream=body_stream,
            )
            imported_attachments.append(body_attachment)
            stored_keys.append(body_attachment.storage_key)
            body_attachment_id = body_attachment.id

        for attachment_payload in payload.attachments:
            attachment = _persist_inbound_attachment(
                session,
                company_id=company_id,
                matter_id=matter_id,
                actor_id=actor_id,
                staged_size_bytes=sum(item.size_bytes for item in imported_attachments),
                filename=attachment_payload.filename,
                content_type=attachment_payload.content_type,
                stream=_decode_attachment_content(attachment_payload),
            )
            imported_attachments.append(attachment)
            stored_keys.append(attachment.storage_key)

        context, matter = _admit_inbound_import(
            session,
            company_id=company_id,
            actor_id=actor_id,
            token_issued_at=token_issued_at,
            matter_id=matter_id,
        )
        if matter.lifecycle_version != lifecycle_version:
            raise HTTPException(
                status_code=409, detail="Matter lifecycle changed during email import."
            )
        existing = session.scalar(
            select(Communication).where(
                Communication.company_id == company_id,
                Communication.matter_id == matter_id,
                Communication.external_message_id == external_id,
            )
        )
        if existing is not None:
            result = _existing_import_response(matter_id=matter_id, row=existing)
            session.rollback()
            discard_staged()
            return result
        if imported_attachments:
            assert_storage_quota_allows_upload(
                session,
                company_id=company_id,
                matter_id=matter_id,
                incoming_size_bytes=sum(item.size_bytes for item in imported_attachments),
            )
        row = Communication(
            company_id=company_id,
            matter_id=matter_id,
            direction=CommunicationDirection.INBOUND,
            channel=CommunicationChannel.EMAIL,
            subject=payload.subject.strip() if payload.subject else None,
            body=body_preview,
            recipient_name=payload.sender_name.strip() if payload.sender_name else None,
            recipient_email=sender_email,
            status=CommunicationStatus.LOGGED,
            occurred_at=received_at,
            external_message_id=external_id,
            created_by_membership_id=actor_id,
        )
        session.add(row)
        session.add_all(imported_attachments)
        session.flush()
        for attachment in imported_attachments:
            job = enqueue_processing_job(
                session,
                company_id=company_id,
                requested_by_membership_id=actor_id,
                target_type=DocumentProcessingTargetType.MATTER_ATTACHMENT,
                attachment_id=attachment.id,
                action=DocumentProcessingAction.INITIAL_INDEX,
            )
            processing_job_ids.append(job.id)
            session.add(
                MatterActivity(
                    matter_id=matter_id,
                    actor_membership_id=actor_id,
                    event_type="inbound_email_attachment_added",
                    title="Inbound email artifact imported",
                    detail=f"{attachment.original_filename} queued for document processing.",
                )
            )

        attachment_ids = [attachment.id for attachment in imported_attachments]
        row.metadata_json = {
            "source": "manual_inbound_email_import",
            "provider": provider,
            "provider_message_id": provider_message_id,
            "sender_email": sender_email,
            "sender_name": payload.sender_name.strip() if payload.sender_name else None,
            "to_recipients": [str(email).lower() for email in payload.to_recipients],
            "cc_recipients": [str(email).lower() for email in payload.cc_recipients],
            "bcc_recipient_count": len(payload.bcc_recipients),
            "received_at": received_at.isoformat(),
            "body_preview_chars": len(body_preview),
            "body_attachment_id": body_attachment_id,
            "attachment_ids": attachment_ids,
            "processing_job_ids": processing_job_ids,
            "match_basis": "explicit_matter_selection",
            "automation_mode": "manual_only",
        }
        session.add(row)
        record_from_context(
            session,
            context,
            action="inbound_email.imported",
            target_type="communication",
            target_id=row.id,
            matter_id=matter.id,
            metadata={
                "provider": provider,
                "provider_message_id_hash": _message_hash(provider_message_id),
                "sender_domain": _email_domain(sender_email),
                "attachment_count": len(payload.attachments),
                "has_body_attachment": body_attachment_id is not None,
                "match_basis": "explicit_matter_selection",
                "automation_mode": "manual_only",
            },
        )
        commit_attempted = True
        session.commit()
    except IntegrityError:
        session.rollback()
        discard_staged()
        context, matter = _admit_inbound_import(
            session,
            company_id=company_id,
            actor_id=actor_id,
            token_issued_at=token_issued_at,
            matter_id=matter_id,
        )
        existing_after_race = session.scalar(
            select(Communication).where(
                Communication.company_id == context.company.id,
                Communication.matter_id == matter.id,
                Communication.external_message_id == external_id,
            )
        )
        if existing_after_race is not None:
            return _existing_import_response(matter_id=matter.id, row=existing_after_race)
        raise
    except StorageQuotaExceeded as exc:
        session.rollback()
        discard_staged()
        record_storage_quota_blocked_upload(
            session,
            context=context,
            matter_id=matter_id,
            error=exc,
        )
        raise exc.to_http_exception() from exc
    except Exception:
        session.rollback()
        # A commit acknowledgement failure does not prove the rows rolled back.
        if not commit_attempted:
            discard_staged()
        raise

    session.refresh(row)
    return InboundEmailImportResponse(
        matter_id=matter.id,
        communication=_communication_record(row),
        duplicate=False,
        body_attachment_id=body_attachment_id,
        attachment_ids=[attachment.id for attachment in imported_attachments],
        processing_job_ids=processing_job_ids,
    )


def list_matter_email_templates(
    session: Session, *, context: SessionContext, matter_id: str,
) -> EmailTemplateListResponse:
    _load_matter(session, context=context, matter_id=matter_id)
    return list_email_templates(session, context=context)


def _render_matter_email(
    session: Session, *, context: SessionContext, matter: Matter,
    payload: MatterEmailPreviewRequest,
    lock_template: bool = False,
) -> tuple[EmailRenderResponse, EmailTemplate | None]:
    template = None
    if payload.template_id is not None:
        statement = select(EmailTemplate).where(
            EmailTemplate.id == payload.template_id,
            EmailTemplate.company_id == context.company.id,
            EmailTemplate.is_active.is_(True),
        ).execution_options(populate_existing=True)
        if lock_template:
            statement = statement.with_for_update(read=True, of=EmailTemplate)
        template = session.scalar(statement)
        if template is None:
            raise HTTPException(status_code=404, detail="Email template not found or archived.")
    # Explicit message edits never mutate the reusable template.
    message = EmailTemplate(
        subject_template=(
            payload.subject if payload.subject is not None else template.subject_template
        ),
        body_template=payload.body if payload.body is not None else template.body_template,
        variables_json=[
            {**v, "required": False}
            if payload.subject is not None or payload.body is not None else v
            for v in (template.variables_json or [])
        ] if template else [],
    )
    known = {
        "client_name": matter.client_name or "",
        "hearing_date": matter.next_hearing_on.isoformat() if matter.next_hearing_on else "",
        "matter_title": matter.title,
        "matter_code": matter.matter_code,
    }
    # Keep the existing preview digest for messages which do not use these fields.
    requested = template_placeholders(message.subject_template, message.body_template)
    if "case_number" in requested:
        known["case_number"] = matter.case_number or ""
    if "court_name" in requested:
        known["court_name"] = matter.court_name or ""
    if "advocate_name" in requested:
        name = None
        if matter.responsible_lawyer_membership_id is not None:
            name = session.scalar(
                select(User.full_name)
                .join(CompanyMembership, CompanyMembership.user_id == User.id)
                .where(
                    CompanyMembership.id == matter.responsible_lawyer_membership_id,
                    CompanyMembership.company_id == matter.company_id,
                    CompanyMembership.is_active.is_(True),
                    User.is_active.is_(True),
                )
            )
        known["advocate_name"] = name or ""
    rendered = render_template(template=message, variables={**payload.variables, **known})
    rendered.resolved_variables = known
    return rendered, template


def _resolve_compose_email_attachments(
    session: Session,
    *,
    matter: Matter,
    attachment_ids: list[str],
    read_bytes: bool = False,
) -> tuple[
    list[dict[str, object]],
    list[ComposeEmailAttachmentSummary],
    list[dict[str, str]],
]:
    """Verify tenant/matter ownership, non-removed status, ClamAV & SHA-256."""
    if not attachment_ids:
        return [], [], []
    ordered_ids = list(dict.fromkeys(attachment_ids))
    if len(ordered_ids) > _MAX_COMPOSE_EMAIL_ATTACHMENTS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"At most {_MAX_COMPOSE_EMAIL_ATTACHMENTS} files may be attached "
                "to a single email."
            ),
        )
    rows = list(
        session.scalars(
            select(MatterAttachment).where(
                MatterAttachment.matter_id == matter.id,
                MatterAttachment.id.in_(ordered_ids),
                MatterAttachment.removed_at.is_(None),
            )
        )
    )
    by_id = {row.id: row for row in rows}
    missing = [att_id for att_id in ordered_ids if att_id not in by_id]
    if missing:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="One or more selected attachments were not found on this matter.",
        )
    ordered_rows = [by_id[att_id] for att_id in ordered_ids]
    total_bytes = sum(int(row.size_bytes or 0) for row in ordered_rows)
    if total_bytes > _MAX_COMPOSE_EMAIL_TOTAL_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="Combined email attachments must be 20 MB or smaller.",
        )

    from caseops_api.services.virus_scan import reject_if_infected

    digests: list[dict[str, object]] = []
    summaries: list[ComposeEmailAttachmentSummary] = []
    sendgrid_items: list[dict[str, str]] = []
    verified_total_bytes = 0
    for row in ordered_rows:
        path = resolve_storage_path(row.storage_key)
        if not path.exists():
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Attached file {row.original_filename!r} is no longer available.",
            )
        reject_if_infected(path, filename=row.original_filename)
        raw = path.read_bytes()
        verified_total_bytes += len(raw)
        if verified_total_bytes > _MAX_COMPOSE_EMAIL_TOTAL_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Combined email attachments must be 20 MB or smaller.",
            )
        actual_sha = hashlib.sha256(raw).hexdigest()
        if row.sha256_hex and actual_sha != row.sha256_hex:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Attached file {row.original_filename!r} changed in storage. "
                    "Preview the email again before sending."
                ),
            )
        mime_type = (row.content_type or "application/octet-stream").split(";", 1)[0].strip()
        digests.append(
            {
                "id": row.id,
                "filename": row.original_filename,
                "content_type": mime_type,
                "size_bytes": len(raw),
                "sha256_hex": actual_sha,
            }
        )
        summaries.append(
            ComposeEmailAttachmentSummary(
                attachment_id=row.id,
                filename=row.original_filename,
                content_type=mime_type,
                size_bytes=len(raw),
                sha256_hex=actual_sha,
            )
        )
        if read_bytes:
            sendgrid_items.append(
                {
                    "content": base64.b64encode(raw).decode("ascii"),
                    "filename": row.original_filename,
                    "type": mime_type,
                    "disposition": "attachment",
                }
            )
    return digests, summaries, sendgrid_items


def upload_compose_email_attachment(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    filename: str,
    content_type: str | None,
    raw_bytes: bytes,
) -> ComposeEmailAttachmentSummary:
    """BUG-043: upload, validate, ClamAV-scan, and store a Compose & Send file."""
    _require_read_only_import_session(session)
    max_bytes = min(get_settings().max_attachment_size_bytes, _MAX_COMPOSE_EMAIL_TOTAL_BYTES)
    if len(raw_bytes) == 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Attached file cannot be empty.",
        )
    if len(raw_bytes) > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"Attachments must be {max_bytes} bytes or smaller.",
        )
    company_id, actor_id, token_issued_at = (
        context.company.id,
        context.membership.id,
        context.token_issued_at,
    )
    context, matter = _admit_inbound_import(
        session,
        company_id=company_id,
        actor_id=actor_id,
        token_issued_at=token_issued_at,
        matter_id=matter_id,
    )
    lifecycle_version = matter.lifecycle_version
    session.rollback()

    staged_key: str | None = None
    commit_attempted = False
    try:
        attachment = _persist_inbound_attachment(
            session,
            company_id=company_id,
            matter_id=matter_id,
            actor_id=actor_id,
            staged_size_bytes=0,
            filename=filename,
            content_type=content_type,
            stream=BytesIO(raw_bytes),
        )
        staged_key = attachment.storage_key
        context, matter = _admit_inbound_import(
            session,
            company_id=company_id,
            actor_id=actor_id,
            token_issued_at=token_issued_at,
            matter_id=matter_id,
        )
        if matter.lifecycle_version != lifecycle_version:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Matter lifecycle changed while attaching the file.",
            )
        assert_storage_quota_allows_upload(
            session,
            company_id=company_id,
            matter_id=matter_id,
            incoming_size_bytes=attachment.size_bytes,
        )
        session.add(attachment)
        session.flush()
        record_from_context(
            session,
            context,
            action="communication.email_attachment_uploaded",
            target_type="matter_attachment",
            target_id=attachment.id,
            matter_id=matter.id,
            metadata={
                "size_bytes": attachment.size_bytes,
                "content_type": attachment.content_type,
            },
        )
        commit_attempted = True
        session.commit()
    except StorageQuotaExceeded as exc:
        session.rollback()
        if staged_key:
            try:
                delete_stored_document(staged_key)
            except Exception:
                logger.exception("compose_email_attachment.staged_cleanup_failed")
        record_storage_quota_blocked_upload(
            session,
            context=context,
            matter_id=matter_id,
            error=exc,
        )
        raise exc.to_http_exception() from exc
    except Exception:
        session.rollback()
        if staged_key and not commit_attempted:
            try:
                delete_stored_document(staged_key)
            except Exception:
                logger.exception("compose_email_attachment.staged_cleanup_failed")
        raise

    return ComposeEmailAttachmentSummary(
        attachment_id=attachment.id,
        filename=attachment.original_filename,
        content_type=attachment.content_type,
        size_bytes=attachment.size_bytes,
        sha256_hex=attachment.sha256_hex,
    )


def preview_matter_email(
    session: Session, *, context: SessionContext, matter_id: str,
    payload: MatterEmailPreviewRequest | MatterComposeEmailPreviewRequest,
) -> MatterComposeEmailPreviewResponse:
    matter = _load_matter(session, context=context, matter_id=matter_id)
    matter = require_operational_matter(
        session, matter=matter, operation="preview an email", lock_for_write=False,
    )
    # No approval is issued for a client the send would refuse.
    _named_client_id(session, context=context, client_id=payload.client_id)
    rendered, template = _render_matter_email(
        session, context=context, matter=matter, payload=payload,
    )
    attachment_ids = list(getattr(payload, "attachment_ids", None) or [])
    attachment_digests, attachment_summaries, _ = _resolve_compose_email_attachments(
        session,
        matter=matter,
        attachment_ids=attachment_ids,
        read_bytes=False,
    )
    result = MatterComposeEmailPreviewResponse(
        **rendered.model_dump(),
        attachments=attachment_summaries,
    )
    if not rendered.missing_variables and not rendered.invalid_placeholders:
        result.preview_token, result.preview_expires_at = issue_preview_token(
            context=context,
            matter=matter,
            template=template,
            payload=payload,
            rendered=rendered,
            attachments=attachment_digests,
        )
    return result


def _send_via_sendgrid_with_attachments(
    *,
    to_email: str,
    recipient_name: str | None,
    subject: str,
    body_text: str,
    attachments: list[dict[str, str]],
    custom_args: dict[str, str] | None = None,
    body_html: str | None = None,
) -> tuple[bool, str | None, str | None]:
    """SendGrid v3 dispatch for matter compose emails carrying explicit attachments (BUG-074)."""
    settings = get_settings()
    if not (settings.sendgrid_api_key and settings.sendgrid_sender_email):
        return False, None, "sendgrid_not_configured"

    to_block: dict[str, str] = {"email": to_email}
    if recipient_name:
        to_block["name"] = recipient_name
    content: list[dict[str, str]] = [{"type": "text/plain", "value": body_text}]
    if body_html:
        content.append({"type": "text/html", "value": body_html})
    payload: dict[str, object] = {
        "personalizations": [
            {
                "to": [to_block],
                **({"custom_args": custom_args} if custom_args else {}),
            }
        ],
        "from": {
            "email": settings.sendgrid_sender_email,
            "name": settings.sendgrid_sender_name,
        },
        "subject": subject,
        "content": content,
        "attachments": attachments,
        "tracking_settings": {
            "click_tracking": {"enable": False, "enable_text": False}
        },
    }
    response = httpx.post(
        "https://api.sendgrid.com/v3/mail/send",
        headers={
            "Authorization": f"Bearer {settings.sendgrid_api_key}",
            "Content-Type": "application/json",
        },
        json=payload,
        timeout=20,
    )
    if response.status_code in (200, 202):
        return True, response.headers.get("X-Message-Id"), None
    return False, None, f"sendgrid_http_{response.status_code}: {response.text[:240]}"


def send_matter_email(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    payload: EmailSendRequest | MatterComposeEmailSendRequest,
) -> CommunicationRecord:
    """Render the current matter facts and explicit message before dispatch.

    The same tenant, operational-state, suppression and transport boundaries
    apply to manual messages and template-based messages. Preview is never
    trusted as delivery authority; unresolved tokens fail before transport.
    """
    matter = _load_matter(session, context=context, matter_id=matter_id)
    matter = require_operational_matter(
        session,
        matter=matter,
        operation="send an email",
        lock_for_write=False,
    )
    # Resolved again here, before the transport: the preview's approval does
    # not prove the client is still this caller's to name.
    client_id = _named_client_id(session, context=context, client_id=payload.client_id)

    rendered, template = _render_matter_email(
        session, context=context, matter=matter, payload=payload, lock_template=False,
    )
    attachment_ids = list(getattr(payload, "attachment_ids", None) or [])
    attachment_digests, attachment_summaries, sendgrid_attachments = (
        _resolve_compose_email_attachments(
            session,
            matter=matter,
            attachment_ids=attachment_ids,
            read_bytes=bool(attachment_ids),
        )
    )
    require_preview_token(
        payload.preview_token,
        context=context,
        matter=matter,
        template=template,
        payload=payload,
        rendered=rendered,
        attachments=attachment_digests,
    )
    if rendered.missing_variables or rendered.invalid_placeholders:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Email not sent. Missing values or unsupported placeholders: "
                + ", ".join(rendered.missing_variables + rendered.invalid_placeholders)
                + ". Update the matter or edit the message, then preview again."
            ),
        )

    if paid_providers_blocked_for_request():
        raise HTTPException(
            status_code=409,
            detail="Email delivery is disabled during automated verification. No email was sent.",
        )

    settings = get_settings()
    if not (settings.sendgrid_api_key and settings.sendgrid_sender_email):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Email sending is not configured for this workspace. "
                "Ask your workspace admin to set up SendGrid."
            ),
        )

    # BUG-038 (2026-05-09) — pre-flight tenant-scoped suppression
    # check. If the recipient hard-bounced, was dropped, reported
    # spam, or unsubscribed for this tenant via a prior SendGrid
    # event, refuse the send and surface an actionable 422 rather
    # than burn a SendGrid request that will fail/spam-flag again.
    # Auth-flow mailers (account setup, password reset, portal) do
    # NOT call this function and so are not affected — they remain
    # critical for tenant access.
    from caseops_api.services.email_suppression import is_suppressed

    suppression = is_suppressed(
        session,
        company_id=context.company.id,
        recipient_email=str(payload.recipient_email),
    )
    if suppression is not None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                f"This address is on the workspace suppression list "
                f"(reason: {suppression.reason}, recorded "
                f"{suppression.last_event_at.isoformat()}). Reach the "
                "recipient through another channel, or have a workspace "
                "admin review and remove the suppression entry."
            ),
        )

    company_id = context.company.id
    company_name = context.company.name
    actor_membership_id = context.membership.id
    resolved_matter_id = matter.id
    template_id = template.id if template else None
    template_name = template.name if template else None
    composition_mode = "template" if template else "manual"
    recipient_email = str(payload.recipient_email)
    recipient_name = payload.recipient_name
    rendered_subject = rendered.subject
    rendered_body = rendered.body

    from caseops_api.services.email_branding import render_plain_text_as_branded_html

    rendered_html = render_plain_text_as_branded_html(
        subject=rendered_subject,
        body_text=rendered_body,
        badge="Matter Correspondence",
        heading=rendered_subject,
        tone="brand",
        company_name=company_name,
    )

    # Release the read-only preflight transaction so neither a DB connection nor
    # any Matter/EmailTemplate row lock is held across external SendGrid HTTP.
    guard = getattr(session, "require_read_only_transaction", None)
    if callable(guard):
        guard()
    if session.new or session.dirty or session.deleted:
        raise RuntimeError(
            "Cannot release the database session before outbound email delivery "
            "while ORM writes are pending."
        )
    if session.in_transaction():
        session.rollback()

    try:
        from caseops_api.services.email_branding import call_with_supported_kwargs

        if sendgrid_attachments:
            success, message_id, error = call_with_supported_kwargs(
                _send_via_sendgrid_with_attachments,
                to_email=recipient_email,
                recipient_name=recipient_name,
                subject=rendered_subject,
                body_text=rendered_body,
                body_html=rendered_html,
                attachments=sendgrid_attachments,
            )
        else:
            success, message_id, error = call_with_supported_kwargs(
                _send_via_sendgrid,
                to_email=recipient_email,
                recipient_name=recipient_name,
                subject=rendered_subject,
                body_text=rendered_body,
                body_html=rendered_html,
            )
    except httpx.HTTPError as exc:
        success, message_id, error = False, None, f"sendgrid_network_error: {type(exc).__name__}"

    # Phase 2: re-load/lock the matter in a short write transaction and always
    # persist the delivery receipt so an already-dispatched email is never lost
    # even if the matter was disposed concurrently during transport.
    current_matter = session.scalar(
        select(Matter)
        .where(Matter.id == resolved_matter_id, Matter.company_id == company_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    disposed_during_dispatch = current_matter is None or not matter_is_operational(current_matter)
    metadata: dict[str, object] = {
        "template_id": template_id,
        "template_name": template_name,
        "composition_mode": composition_mode,
        "send_error": error,
    }
    if attachment_summaries:
        metadata["attachment_ids"] = [item.attachment_id for item in attachment_summaries]
        metadata["attachments"] = [
            {
                "attachment_id": item.attachment_id,
                "filename": item.filename,
                "content_type": item.content_type,
                "size_bytes": item.size_bytes,
            }
            for item in attachment_summaries
        ]
    if disposed_during_dispatch:
        metadata["disposed_during_dispatch"] = True

    now = datetime.now(UTC)
    row = Communication(
        company_id=company_id,
        matter_id=resolved_matter_id,
        client_id=client_id,
        direction=CommunicationDirection.OUTBOUND,
        channel=CommunicationChannel.EMAIL,
        subject=rendered_subject,
        body=rendered_body,
        recipient_name=recipient_name,
        recipient_email=recipient_email,
        status=CommunicationStatus.SENT if success else CommunicationStatus.FAILED,
        occurred_at=now,
        external_message_id=message_id,
        metadata_json=metadata,
        created_by_membership_id=actor_membership_id,
    )
    session.add(row)
    session.commit()
    session.refresh(row)
    if not success:
        # Surface the failure but the row is still persisted so the
        # operator can see it on the Communications tab. The 502 has
        # an actionable detail.
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=(
                f"SendGrid refused the message: {error}. The communication "
                "was logged with status=failed; you can re-send from a "
                "fresh Compose dialog."
            ),
        )
    return _communication_record(row)


# SendGrid event names we promote to a CommunicationStatus.
_SENDGRID_EVENT_TO_STATUS: dict[str, str] = {
    "delivered": CommunicationStatus.DELIVERED,
    "open": CommunicationStatus.OPENED,
    "bounce": CommunicationStatus.BOUNCED,
    "dropped": CommunicationStatus.BOUNCED,
    "spamreport": CommunicationStatus.BOUNCED,
}

# Status promotion order — never demote (e.g. an "open" event
# arriving after "delivered" should keep the row at OPENED;
# a stray "delivered" arriving after "opened" should not regress).
_STATUS_RANK: dict[str, int] = {
    CommunicationStatus.LOGGED: 0,
    CommunicationStatus.QUEUED: 1,
    CommunicationStatus.FAILED: 2,
    CommunicationStatus.SENT: 3,
    CommunicationStatus.DELIVERED: 4,
    CommunicationStatus.OPENED: 5,
    CommunicationStatus.BOUNCED: 6,
}


def apply_sendgrid_communication_event(
    session: Session, *, event: dict,
) -> bool:
    """Update a ``Communication`` row from a SendGrid event payload.

    Match key is ``sg_message_id`` from the event ↔
    ``Communication.external_message_id`` we stored at send time.
    Returns True when a row was updated; False when there was no
    matching row (event for a different sender / hearing-reminder
    channel — silently ignored).

    Idempotent: replaying the same event is safe; status only moves
    forward in the rank table above. Bounce / dropped / spam_report
    / unsubscribe / group_unsubscribe events also write a tenant-
    scoped ``EmailSuppression`` row so future ``send_matter_email``
    calls to the same address are blocked. Auth-flow mailers
    (account setup, password reset, portal) bypass that suppression
    by design.
    """
    from caseops_api.services.email_suppression import (
        reason_for_event,
        record_suppression,
    )

    sg_message_id = (event.get("sg_message_id") or "").strip()
    event_name = (event.get("event") or "").strip().lower()
    if not sg_message_id or not event_name:
        return False

    target_status = _SENDGRID_EVENT_TO_STATUS.get(event_name)
    suppression_reason = reason_for_event(event_name)
    if target_status is None and suppression_reason is None:
        # Events we neither track on the row (delivered/open/bounce/
        # dropped/spamreport) nor map to suppression
        # (unsubscribe/group_unsubscribe) — drop. Includes
        # processed / click / deferred.
        return False

    # SendGrid mangles message IDs in the X-Message-Id header
    # ("ABCDEF.filterdrecv-12345") and in the webhook's
    # sg_message_id ("ABCDEF.filterdrecv-12345.0"). Match the prefix
    # before the second dot.
    base_id = sg_message_id.split(".")[0]
    row = session.scalar(
        select(Communication).where(
            Communication.external_message_id.like(f"{base_id}%"),
        )
    )
    if row is None:
        return False

    timestamp_iso = event.get("timestamp")
    when = (
        datetime.fromtimestamp(int(timestamp_iso), tz=UTC)
        if isinstance(timestamp_iso, (int, float))
        else datetime.now(UTC)
    )

    if target_status is not None and _STATUS_RANK.get(
        target_status, -1
    ) > _STATUS_RANK.get(row.status, -1):
        row.status = target_status

    if event_name == "delivered" and row.delivered_at is None:
        row.delivered_at = when
    if event_name == "open" and row.opened_at is None:
        row.opened_at = when

    # BUG-038 (2026-05-09) — record tenant-scoped suppression for the
    # exact address SendGrid reported. Prefer event["email"] (the
    # canonical recipient SendGrid sees) over row.recipient_email.
    if suppression_reason is not None:
        event_email = (event.get("email") or "").strip().lower()
        target_email = event_email or (row.recipient_email or "")
        if target_email:
            detail = event.get("reason") or event.get("response")
            record_suppression(
                session,
                company_id=row.company_id,
                recipient_email=target_email,
                reason=suppression_reason,
                detail=str(detail) if detail else None,
                source_message_id=sg_message_id,
            )

    session.flush()
    return True


__all__ = [
    "apply_sendgrid_communication_event",
    "create_matter_communication",
    "delete_matter_communication",
    "import_inbound_email",
    "list_matter_communication_timeline",
    "list_matter_communications",
    "list_matter_email_templates",
    "preview_matter_email",
    "send_matter_email",
    "update_matter_communication",
    "upload_compose_email_attachment",
]
