"""Hardened preview-and-send email delivery for standalone and legacy Matter notices (U-8 & U-9).

Enforces the exact CaseOps reviewed-preview contract:
- Preview returns an HMAC-signed 5-minute token bound to actor, company,
  notice identity/version, attachment digest, recipient, subject, and body.
- If the notice, attachment, recipient, or body changes before send, send is
  rejected with HTTP 409 and zero transport or database writes.
- Releases the database session before calling SendGrid.
- Records a persistent outbound Communication row on the linked Matter (when
  linked) and updates CompanyNotice email delivery fields plus audit logs.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from datetime import UTC, datetime
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from caseops_api.core.automated_test_context import paid_providers_blocked_for_request
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    Client,
    Communication,
    CommunicationChannel,
    CommunicationDirection,
    CommunicationStatus,
    CompanyNotice,
    Matter,
    MatterAttachment,
    MatterClientAssignment,
)
from caseops_api.schemas.notices import (
    NoticeEmailPreviewRequest,
    NoticeEmailPreviewResponse,
    NoticeEmailRecipientOption,
    NoticeEmailRecipientsResponse,
    NoticeEmailSendRequest,
    NoticeEmailSendResponse,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.client_access import get_client_model
from caseops_api.services.document_storage import resolve_storage_path
from caseops_api.services.email_suppression import is_suppressed
from caseops_api.services.matter_access import visible_matters_filter
from caseops_api.services.matter_operational_guard import require_operational_matter
from caseops_api.services.notices import (
    _visible_legacy_notice,
    _visible_standalone_notice,
)
from caseops_api.services.record_access_policy import visible_clients_filter
from caseops_api.services.sendgrid_transport import (
    _send_via_sendgrid,
    _send_via_sendgrid_with_attachments,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import company_today

NOTICE_PREVIEW_TTL_SECONDS = 300
_NOTICE_PREVIEW_DOMAIN = b"caseops.notice-email-preview.v1\x00"
_MAX_NOTICE_EMAIL_ATTACHMENT_BYTES = 20 * 1024 * 1024


def _now_epoch() -> int:
    return int(time.time())


def _resolve_notice_target(
    session: Session,
    *,
    context: SessionContext,
    notice_id: str,
) -> tuple[CompanyNotice | None, MatterAttachment | None, set[str]]:
    standalone, visible_ids = _visible_standalone_notice(
        session,
        context=context,
        notice_id=notice_id,
    )
    if standalone is not None:
        return standalone, None, visible_ids
    legacy = _visible_legacy_notice(
        session,
        context=context,
        notice_id=notice_id,
    )
    if legacy is not None:
        return None, legacy, {legacy.matter_id} if legacy.matter_id else set()
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail="Notice not found.",
    )


def _resolve_linked_matter(
    session: Session,
    *,
    context: SessionContext,
    standalone: CompanyNotice | None,
    legacy: MatterAttachment | None,
    visible_ids: set[str],
    requested_matter_id: str | None,
) -> Matter | None:
    candidate_ids: list[str] = []
    if legacy is not None and legacy.matter_id:
        candidate_ids = [legacy.matter_id]
    elif standalone is not None:
        candidate_ids = [
            link.matter_id
            for link in standalone.matter_links
            if link.company_id == context.company.id and link.matter_id in visible_ids
        ]
    chosen_id: str | None = None
    if requested_matter_id:
        if requested_matter_id not in candidate_ids:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Selected matter is not linked to this notice.",
            )
        chosen_id = requested_matter_id
    elif candidate_ids:
        chosen_id = candidate_ids[0]
    if not chosen_id:
        return None
    matter = session.scalar(
        select(Matter).where(
            Matter.company_id == context.company.id,
            Matter.id == chosen_id,
            visible_matters_filter(session, context=context),
        )
    )
    return matter


def _default_subject_and_body(
    *,
    company_name: str,
    standalone: CompanyNotice | None,
    legacy: MatterAttachment | None,
    matter: Matter | None,
) -> tuple[str, str]:
    if standalone is not None:
        subj = standalone.subject or "Legal Notice"
        notice_type = standalone.notice_type or "Notice"
        authority = standalone.authority or standalone.received_from
        summary = standalone.summary or standalone.remarks or ""
        due_on = standalone.reply_due_on
        has_file = bool(standalone.storage_key and standalone.original_filename)
    else:
        assert legacy is not None
        subj = legacy.notice_subject or legacy.original_filename or "Legal Notice"
        notice_type = legacy.notice_type or "Notice"
        authority = legacy.notice_authority or legacy.notice_received_from or legacy.notice_source
        summary = legacy.notice_summary or legacy.notice_remarks or ""
        due_on = legacy.notice_reply_due_on
        has_file = bool(legacy.storage_key and legacy.original_filename)

    default_subject = f"Notice: {subj}"[:400]
    lines: list[str] = [
        "Dear Sir / Madam,",
        "",
        f"Please find the following {notice_type.lower()} shared from {company_name}:",
        f"Subject: {subj}",
    ]
    if matter is not None:
        code_part = f" ({matter.matter_code})" if matter.matter_code else ""
        lines.append(f"Matter: {matter.title}{code_part}")
    if authority:
        lines.append(f"Counterparty / Authority: {authority}")
    if due_on is not None:
        from caseops_api.services.display_dates import format_display_date

        lines.append(f"Reply due on: {format_display_date(due_on)}")
    if summary:
        lines.append("")
        lines.append(summary)
    if has_file:
        lines.append("")
        lines.append("The notice document is attached to this email for your reference.")
    lines.extend(["", "Regards,", company_name])
    return default_subject, "\n".join(lines)


def _named_notice_client_id(
    session: Session,
    *,
    context: SessionContext,
    client_id: str | None,
) -> str | None:
    if client_id is None:
        return None
    cleaned = client_id.strip()
    if not cleaned:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found.")
    return get_client_model(session, context=context, client_id=cleaned).id


def _notice_snapshot(
    *,
    context: SessionContext,
    standalone: CompanyNotice | None,
    legacy: MatterAttachment | None,
    matter: Matter | None,
    client_id: str | None,
    recipient_email: str,
    recipient_name: str | None,
    subject: str,
    body: str,
    include_attachment: bool,
) -> dict[str, Any]:
    if standalone is not None:
        notice_block = {
            "source_kind": "standalone",
            "id": standalone.id,
            "updated_at": standalone.updated_at.isoformat() if standalone.updated_at else "",
            "subject": standalone.subject,
            "storage_key": standalone.storage_key,
            "sha256_hex": standalone.sha256_hex,
            "filename": standalone.original_filename,
        }
    else:
        assert legacy is not None
        notice_block = {
            "source_kind": "legacy_attachment",
            "id": legacy.id,
            "updated_at": legacy.created_at.isoformat() if legacy.created_at else "",
            "subject": legacy.notice_subject or legacy.original_filename or "",
            "storage_key": legacy.storage_key,
            "sha256_hex": getattr(legacy, "sha256_hex", None),
            "filename": legacy.original_filename,
        }
    return {
        "company_id": context.company.id,
        "membership_id": context.membership.id,
        "user_id": context.user.id,
        "notice": notice_block,
        "matter": (
            {
                "id": matter.id,
                "lifecycle_version": matter.lifecycle_version,
            }
            if matter is not None
            else None
        ),
        "client_id": client_id,
        "recipient_email": recipient_email.lower(),
        "recipient_name": recipient_name or "",
        "subject": subject,
        "body": body,
        "include_attachment": include_attachment,
    }


def _sign_notice_preview(body: str) -> str:
    return hmac.new(
        get_settings().auth_secret.encode("utf-8"),
        _NOTICE_PREVIEW_DOMAIN + body.encode("ascii"),
        hashlib.sha256,
    ).hexdigest()


def _issue_notice_preview_token(snapshot: dict[str, Any]) -> tuple[str, datetime]:
    issued = _now_epoch()
    expires = issued + NOTICE_PREVIEW_TTL_SECONDS
    raw = json.dumps(snapshot, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    fingerprint = hashlib.sha256(raw.encode("utf-8")).hexdigest()
    body = f"np1.{issued}.{expires}.{fingerprint}"
    return f"{body}.{_sign_notice_preview(body)}", datetime.fromtimestamp(expires, UTC)


def _require_notice_preview_token(token: str, snapshot: dict[str, Any]) -> None:
    try:
        prefix, issued_text, expires_text, fingerprint, signature = token.split(".")
        body = ".".join((prefix, issued_text, expires_text, fingerprint))
        issued, expires = int(issued_text), int(expires_text)
        now = _now_epoch()
        raw = json.dumps(snapshot, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
        expected = hashlib.sha256(raw.encode("utf-8")).hexdigest()
        valid = (
            prefix == "np1"
            and expires - issued == NOTICE_PREVIEW_TTL_SECONDS
            and issued <= now + 5
            and now < expires
            and hmac.compare_digest(signature, _sign_notice_preview(body))
            and hmac.compare_digest(fingerprint, expected)
        )
    except (ValueError, TypeError, UnicodeError):
        valid = False
    if not valid:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Notice email preview expired or changed. Review the current notice and "
                "recipient again before sending. No email was sent."
            ),
        )


def list_notice_email_recipients(
    session: Session,
    *,
    context: SessionContext,
    notice_id: str,
) -> NoticeEmailRecipientsResponse:
    standalone, legacy, visible_ids = _resolve_notice_target(
        session, context=context, notice_id=notice_id
    )
    matter = _resolve_linked_matter(
        session,
        context=context,
        standalone=standalone,
        legacy=legacy,
        visible_ids=visible_ids,
        requested_matter_id=None,
    )
    matter_ids: list[str] = []
    if legacy is not None and legacy.matter_id:
        matter_ids = [legacy.matter_id]
    elif standalone is not None:
        matter_ids = [
            link.matter_id
            for link in standalone.matter_links
            if link.company_id == context.company.id and link.matter_id in visible_ids
        ]

    recipients: list[NoticeEmailRecipientOption] = []
    seen_emails: set[str] = set()
    if matter_ids:
        matters = list(
            session.scalars(
                select(Matter)
                .where(
                    Matter.company_id == context.company.id,
                    Matter.id.in_(matter_ids),
                    visible_matters_filter(session, context=context),
                )
            ).all()
        )
        matter_by_id = {m.id: m for m in matters}
        assignments = list(
            session.scalars(
                select(MatterClientAssignment)
                .join(Client, Client.id == MatterClientAssignment.client_id)
                .options(selectinload(MatterClientAssignment.client))
                .where(
                    Client.company_id == context.company.id,
                    Client.is_active.is_(True),
                    visible_clients_filter(session, context=context),
                    MatterClientAssignment.matter_id.in_(list(matter_by_id.keys())),
                )
            ).all()
        )
        for assign in assignments:
            client: Client | None = assign.client
            if client is None or not client.primary_contact_email:
                continue
            email = client.primary_contact_email.strip()
            if not email or email.lower() in seen_emails:
                continue
            seen_emails.add(email.lower())
            m = matter_by_id.get(assign.matter_id)
            recipients.append(
                NoticeEmailRecipientOption(
                    email=email,
                    name=client.primary_contact_name or client.name,
                    source="linked_client",
                    matter_id=m.id if m else None,
                    matter_title=m.title if m else None,
                    client_id=client.id,
                )
            )
        for m in matters:
            if m.client_email:
                email = m.client_email.strip()
                if email and email.lower() not in seen_emails:
                    seen_emails.add(email.lower())
                    recipients.append(
                        NoticeEmailRecipientOption(
                            email=email,
                            name=m.client_name,
                            source="matter_client",
                            matter_id=m.id,
                            matter_title=m.title,
                            client_id=None,
                        )
                    )

    default_subject, default_body = _default_subject_and_body(
        company_name=context.company.name,
        standalone=standalone,
        legacy=legacy,
        matter=matter,
    )
    filename = (
        standalone.original_filename if standalone is not None else legacy.original_filename
    )
    has_file = bool(
        (standalone.storage_key if standalone is not None else legacy.storage_key) and filename
    )
    return NoticeEmailRecipientsResponse(
        notice_id=notice_id,
        default_subject=default_subject,
        default_body=default_body,
        has_file=has_file,
        filename=filename,
        recipients=recipients,
    )


def preview_notice_email(
    session: Session,
    *,
    context: SessionContext,
    notice_id: str,
    payload: NoticeEmailPreviewRequest,
) -> NoticeEmailPreviewResponse:
    standalone, legacy, visible_ids = _resolve_notice_target(
        session, context=context, notice_id=notice_id
    )
    matter = _resolve_linked_matter(
        session,
        context=context,
        standalone=standalone,
        legacy=legacy,
        visible_ids=visible_ids,
        requested_matter_id=payload.matter_id,
    )
    if matter is not None:
        require_operational_matter(
            session,
            matter=matter,
            operation="send a notice email",
            lock_for_write=False,
        )
    resolved_client_id = _named_notice_client_id(
        session, context=context, client_id=payload.client_id
    )
    default_subject, default_body = _default_subject_and_body(
        company_name=context.company.name,
        standalone=standalone,
        legacy=legacy,
        matter=matter,
    )
    subject = (payload.subject or default_subject).strip()[:400]
    body = (payload.body or default_body).strip()
    if len(subject) < 2 or len(body) < 5:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Subject and email message body are required before previewing.",
        )

    storage_key = standalone.storage_key if standalone is not None else legacy.storage_key
    filename = (
        standalone.original_filename if standalone is not None else legacy.original_filename
    )
    size_bytes = standalone.size_bytes if standalone is not None else legacy.size_bytes
    will_attach = bool(payload.include_attachment and storage_key and filename)
    if will_attach and size_bytes and size_bytes > _MAX_NOTICE_EMAIL_ATTACHMENT_BYTES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Notice attachment exceeds the 20 MB email size limit.",
        )

    snapshot = _notice_snapshot(
        context=context,
        standalone=standalone,
        legacy=legacy,
        matter=matter,
        client_id=resolved_client_id,
        recipient_email=payload.recipient_email,
        recipient_name=payload.recipient_name,
        subject=subject,
        body=body,
        include_attachment=will_attach,
    )
    token, expires_at = _issue_notice_preview_token(snapshot)
    return NoticeEmailPreviewResponse(
        notice_id=notice_id,
        source_kind="standalone" if standalone is not None else "legacy_attachment",
        recipient_email=payload.recipient_email,
        recipient_name=payload.recipient_name,
        subject=subject,
        body=body,
        include_attachment=will_attach,
        attachment_filename=filename if will_attach else None,
        attachment_size_bytes=size_bytes if will_attach else None,
        matter_id=matter.id if matter is not None else None,
        preview_token=token,
        expires_at=expires_at,
    )


def send_notice_email(
    session: Session,
    *,
    context: SessionContext,
    notice_id: str,
    payload: NoticeEmailSendRequest,
) -> NoticeEmailSendResponse:
    standalone, legacy, visible_ids = _resolve_notice_target(
        session, context=context, notice_id=notice_id
    )
    matter = _resolve_linked_matter(
        session,
        context=context,
        standalone=standalone,
        legacy=legacy,
        visible_ids=visible_ids,
        requested_matter_id=payload.matter_id,
    )
    if matter is not None:
        require_operational_matter(
            session,
            matter=matter,
            operation="send a notice email",
            lock_for_write=False,
        )
    resolved_client_id = _named_notice_client_id(
        session, context=context, client_id=payload.client_id
    )
    default_subject, default_body = _default_subject_and_body(
        company_name=context.company.name,
        standalone=standalone,
        legacy=legacy,
        matter=matter,
    )
    subject = (payload.subject or default_subject).strip()[:400]
    body = (payload.body or default_body).strip()
    storage_key = standalone.storage_key if standalone is not None else legacy.storage_key
    filename = (
        standalone.original_filename if standalone is not None else legacy.original_filename
    )
    content_type = (
        standalone.content_type if standalone is not None else legacy.content_type
    ) or "application/octet-stream"
    expected_sha256 = (
        standalone.sha256_hex
        if standalone is not None
        else getattr(legacy, "sha256_hex", None)
    )
    will_attach = bool(payload.include_attachment and storage_key and filename)
    source_kind = "standalone" if standalone is not None else "legacy_attachment"

    snapshot = _notice_snapshot(
        context=context,
        standalone=standalone,
        legacy=legacy,
        matter=matter,
        client_id=resolved_client_id,
        recipient_email=payload.recipient_email,
        recipient_name=payload.recipient_name,
        subject=subject,
        body=body,
        include_attachment=will_attach,
    )
    _require_notice_preview_token(payload.preview_token, snapshot)

    if paid_providers_blocked_for_request():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Email delivery is disabled during automated verification. No email was sent.",
        )

    settings = get_settings()
    if not (settings.sendgrid_api_key and settings.sendgrid_sender_email):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Email sending is not configured for this workspace. "
                "Ask your workspace admin to configure SendGrid."
            ),
        )

    suppression = is_suppressed(
        session,
        company_id=context.company.id,
        recipient_email=payload.recipient_email,
    )
    if suppression is not None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=(
                f"This address is on the workspace suppression list "
                f"(reason: {suppression.reason}). Reach the recipient through another channel "
                "or ask a workspace admin to review the suppression list."
            ),
        )

    company_id = context.company.id
    company_name = context.company.name
    actor_membership_id = context.membership.id
    resolved_matter_id = matter.id if matter is not None else None
    standalone_id = standalone.id if standalone is not None else None
    legacy_id = legacy.id if legacy is not None else None
    today = company_today(context.company)

    from caseops_api.services.email_branding import render_plain_text_as_branded_html

    body_html = render_plain_text_as_branded_html(
        subject=subject,
        body_text=body,
        badge="Legal Notice",
        heading=subject,
        tone="warning",
        company_name=company_name,
    )

    # Release DB transaction before reading storage and calling SendGrid.
    if session.in_transaction():
        session.rollback()

    sendgrid_attachments: list[dict[str, str]] = []
    if will_attach and storage_key and filename:
        try:
            path = resolve_storage_path(storage_key)
            with path.open("rb") as handle:
                raw_bytes = handle.read(_MAX_NOTICE_EMAIL_ATTACHMENT_BYTES + 1)
        except HTTPException:
            raise
        except Exception:  # noqa: BLE001
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=(
                    "Could not read the attached notice document from storage. "
                    "No email was sent."
                ),
            ) from None
        if len(raw_bytes) > _MAX_NOTICE_EMAIL_ATTACHMENT_BYTES:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Notice attachment exceeds the 20 MB email size limit.",
            )
        if expected_sha256:
            actual_sha = hashlib.sha256(raw_bytes).hexdigest()
            if actual_sha.lower() != expected_sha256.lower():
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        "Notice document changed on disk since upload. "
                        "Preview again before sending."
                    ),
                )
        sendgrid_attachments.append(
            {
                "content": base64.b64encode(raw_bytes).decode("ascii"),
                "filename": filename,
                "type": content_type,
                "disposition": "attachment",
            }
        )

    custom_args = {
        "company_id": company_id,
        "notice_id": notice_id,
        "source_kind": source_kind,
    }
    if resolved_matter_id:
        custom_args["matter_id"] = resolved_matter_id

    import httpx

    try:
        from caseops_api.services.email_branding import call_with_supported_kwargs

        if sendgrid_attachments:
            success, message_id, error = call_with_supported_kwargs(
                _send_via_sendgrid_with_attachments,
                to_email=payload.recipient_email,
                recipient_name=payload.recipient_name,
                subject=subject,
                body_text=body,
                body_html=body_html,
                attachments=sendgrid_attachments,
                custom_args=custom_args,
            )
        else:
            success, message_id, error = call_with_supported_kwargs(
                _send_via_sendgrid,
                to_email=payload.recipient_email,
                recipient_name=payload.recipient_name,
                subject=subject,
                body_text=body,
                body_html=body_html,
                custom_args=custom_args,
            )
    except httpx.HTTPError as exc:
        success, message_id, error = False, None, f"sendgrid_network_error: {type(exc).__name__}"

    now = datetime.now(UTC)
    comm_id: str | None = None
    if resolved_matter_id is not None:
        comm = Communication(
            company_id=company_id,
            matter_id=resolved_matter_id,
            client_id=resolved_client_id,
            direction=CommunicationDirection.OUTBOUND,
            channel=CommunicationChannel.EMAIL,
            subject=subject,
            body=body,
            recipient_name=payload.recipient_name,
            recipient_email=payload.recipient_email,
            status=CommunicationStatus.SENT if success else CommunicationStatus.FAILED,
            external_message_id=message_id,
            occurred_at=now,
            created_by_membership_id=actor_membership_id,
            metadata_json={
                "source": "notice_email",
                "notice_id": notice_id,
                "notice_source_kind": source_kind,
                "attachment_filename": filename if will_attach else None,
                "dispatch_error": error,
            },
        )
        session.add(comm)
        session.flush()
        comm_id = comm.id

    if standalone_id is not None:
        row = session.get(CompanyNotice, standalone_id)
        if row is not None:
            row.last_emailed_at = now
            row.last_emailed_to = payload.recipient_email
            row.last_email_status = "sent" if success else "failed"
            row.last_email_error = None if success else (error or "Email provider delivery failed.")
            row.last_email_communication_id = comm_id
            if success:
                if not row.mode:
                    row.mode = "Email"
                if row.direction == "sent" and row.sent_on is None:
                    row.sent_on = today
            row.updated_at = now
            session.add(row)
    elif legacy_id is not None and success:
        att = session.get(MatterAttachment, legacy_id)
        if att is not None:
            if not att.notice_mode:
                att.notice_mode = "Email"
            if att.notice_direction == "sent" and att.notice_sent_on is None:
                att.notice_sent_on = today
            session.add(att)

    record_from_context(
        session,
        context,
        action="notice.email_sent" if success else "notice.email_failed",
        target_type="company_notice" if standalone_id else "matter_attachment",
        target_id=notice_id,
        matter_id=resolved_matter_id,
        metadata={
            "source_kind": source_kind,
            "recipient_email": payload.recipient_email,
            "communication_id": comm_id,
            "has_attachment": will_attach,
            "provider_message_id": message_id,
            "error": error,
        },
    )
    session.commit()

    if not success:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Notice email could not be delivered: {error or 'Email provider error.'}",
        )

    return NoticeEmailSendResponse(
        notice_id=notice_id,
        source_kind=source_kind,
        recipient_email=payload.recipient_email,
        recipient_name=payload.recipient_name,
        subject=subject,
        status="sent",
        communication_id=comm_id,
        matter_id=resolved_matter_id,
        attachment_filename=filename if will_attach else None,
        provider_message_id=message_id,
        sent_at=now,
        detail=f"Notice emailed to {payload.recipient_email}.",
    )
