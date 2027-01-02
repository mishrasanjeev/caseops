"""Automatic client email notifications for AR matter invoices and payments (BUG-002).

Follows the canonical post-commit dispatch architecture from ``services.next_hearing``:
1. Resolve associated client email addresses from ``MatterClientAssignment`` (active
   clients with ``primary_contact_email``), falling back to ``Matter.client_email``
   only when no linked client profile carries a valid email address.
2. Strictly exclude Outside Counsel (AP) invoices (``outside_counsel_id`` or
   ``submitted_by_portal_user_id`` present) so internal vendor bills never reach
   firm clients.
3. Deduplicate per ``(event_type, invoice_id, event_ref, recipient_email)`` and
   skip suppressed addresses before inserting ``Communication(status=QUEUED)`` +
   an ``AuditEvent``.
4. Render invoice / paid-receipt PDF bytes in memory (no nested commit) and
   dispatch via SendGrid ONLY in an ``after_commit`` hook (never holding DB locks
   during outbound HTTP I/O), honoring ``paid_providers_blocked_for_request()``.
"""

from __future__ import annotations

import base64
import logging
from datetime import UTC, date, datetime
from typing import Literal

from sqlalchemy import event, select
from sqlalchemy.orm import Session, selectinload

from caseops_api.core.automated_test_context import paid_providers_blocked_for_request
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    Client,
    Communication,
    CommunicationChannel,
    CommunicationDirection,
    CommunicationStatus,
    Company,
    Matter,
    MatterClientAssignment,
    MatterInvoice,
)
from caseops_api.services.audit import record_audit, record_from_context
from caseops_api.services.display_dates import format_display_date
from caseops_api.services.email_suppression import is_suppressed
from caseops_api.services.field_validation import validate_email_address
from caseops_api.services.matter_billing import format_money_minor, render_invoice_pdf_bytes
from caseops_api.services.session_context import SessionContext

logger = logging.getLogger(__name__)

InvoiceNotificationEvent = Literal[
    "invoice_issued",
    "invoice_partial_payment",
    "invoice_full_payment",
]

INVOICE_NOTIFICATION_EVENTS = frozenset(
    {
        "invoice_issued",
        "invoice_partial_payment",
        "invoice_full_payment",
    }
)

_PENDING_INVOICE_EMAILS_KEY = "caseops_pending_invoice_client_emails"
_INVOICE_EMAIL_HOOKS_ATTACHED_KEY = "caseops_invoice_client_email_hooks_attached"


def is_outside_counsel_invoice(invoice: MatterInvoice) -> bool:
    """Return True for an Outside Counsel (AP) bill rather than a client AR invoice."""
    return bool(invoice.submitted_by_portal_user_id or invoice.outside_counsel_id)


def build_invoice_client_email(
    *,
    event_type: InvoiceNotificationEvent,
    matter: Matter,
    invoice: MatterInvoice,
    company_name: str,
    payment_amount_minor: int | None = None,
    payment_date: date | None = None,
    payment_mode: str | None = None,
    payment_reference: str | None = None,
) -> tuple[str, str]:
    """Build standardized client billing email subject and plaintext body."""
    case_name = (matter.title or "").strip() or matter.matter_code
    case_number = (matter.case_number or "").strip() or matter.matter_code
    firm_name = (company_name or "").strip() or "CaseOps"
    currency = invoice.currency or "INR"
    total_label = format_money_minor(invoice.total_amount_minor, currency)
    received_total_label = format_money_minor(invoice.amount_received_minor, currency)
    balance_label = format_money_minor(invoice.balance_due_minor, currency)
    due_label = format_display_date(invoice.due_on) if invoice.due_on else "Upon receipt"
    issued_label = format_display_date(invoice.issued_on) if invoice.issued_on else "Today"

    if event_type == "invoice_issued":
        subject = f"Invoice {invoice.invoice_number} Issued – {case_name}"
        lines = [
            "Dear Client,",
            "",
            f"A new invoice ({invoice.invoice_number}) has been issued for your matter.",
            "",
            "Invoice Details:",
            f"Invoice Number: {invoice.invoice_number}",
            f"Matter: {case_name} ({matter.matter_code})",
            f"Case Number: {case_number}",
            f"Issue Date: {issued_label}",
            f"Invoice Amount: {total_label}",
            f"Due Date: {due_label}",
            f"Balance Due: {balance_label}",
        ]
        if invoice.pine_labs_payment_url:
            lines.append(f"Online Payment Link: {invoice.pine_labs_payment_url}")
        lines.extend(
            [
                "",
                "A copy of the invoice PDF is attached for your records.",
                "If you have any questions about this invoice, please reply to our billing desk.",
                "",
                "Regards,",
                firm_name,
            ]
        )
        return subject, "\n".join(lines)

    paid_minor = (
        payment_amount_minor
        if payment_amount_minor is not None
        else invoice.amount_received_minor
    )
    paid_label = format_money_minor(paid_minor, currency)
    paid_on_label = format_display_date(payment_date or invoice.issued_on)

    if event_type == "invoice_partial_payment":
        subject = f"Partial Payment Received – Invoice {invoice.invoice_number} ({case_name})"
        lines = [
            "Dear Client,",
            "",
            f"We confirm receipt of a partial payment against invoice {invoice.invoice_number}.",
            "",
            "Payment Summary:",
            f"Invoice Number: {invoice.invoice_number}",
            f"Matter: {case_name} ({matter.matter_code})",
            f"Payment Received: {paid_label}",
            f"Payment Date: {paid_on_label}",
        ]
        if payment_mode:
            lines.append(f"Payment Mode: {payment_mode}")
        if payment_reference:
            lines.append(f"Payment Reference: {payment_reference}")
        lines.extend(
            [
                f"Total Paid to Date: {received_total_label}",
                f"Remaining Balance: {balance_label}",
                f"Due Date: {due_label}",
                "",
                "Thank you for your payment. Please contact us if you need any assistance.",
                "",
                "Regards,",
                firm_name,
            ]
        )
        return subject, "\n".join(lines)

    # event_type == "invoice_full_payment"
    zero_label = format_money_minor(0, currency)
    subject = f"Payment Confirmation & Receipt – Invoice {invoice.invoice_number} ({case_name})"
    lines = [
        "Dear Client,",
        "",
        f"Thank you. Full payment has been received for invoice {invoice.invoice_number}.",
        "",
        "Payment Confirmation:",
        f"Invoice Number: {invoice.invoice_number}",
        f"Matter: {case_name} ({matter.matter_code})",
        f"Payment Received: {paid_label}",
        f"Payment Date: {paid_on_label}",
    ]
    if payment_mode:
        lines.append(f"Payment Mode: {payment_mode}")
    if payment_reference:
        lines.append(f"Payment Reference: {payment_reference}")
    lines.extend(
        [
            f"Total Paid: {received_total_label}",
            f"Outstanding Balance: {zero_label} (Paid in full)",
            "",
            "Your payment receipt PDF is attached for your records.",
            "",
            "Regards,",
            firm_name,
        ]
    )
    return subject, "\n".join(lines)


def build_invoice_client_email_html(
    *,
    event_type: InvoiceNotificationEvent,
    matter: Matter,
    invoice: MatterInvoice,
    company_name: str,
    subject: str,
    payment_amount_minor: int | None = None,
    payment_date: date | None = None,
    payment_mode: str | None = None,
    payment_reference: str | None = None,
) -> str:
    """Build branded HTML for client invoice issued / partial / full payment emails."""
    from caseops_api.services.email_branding import render_branded_email_html
    from caseops_api.services.notification_links import build_public_action_url

    case_name = (matter.title or "").strip() or matter.matter_code
    case_number = (matter.case_number or "").strip() or matter.matter_code
    firm_name = (company_name or "").strip() or "CaseOps"
    currency = invoice.currency or "INR"
    total_label = format_money_minor(invoice.total_amount_minor, currency)
    received_total_label = format_money_minor(invoice.amount_received_minor, currency)
    balance_label = format_money_minor(invoice.balance_due_minor, currency)
    due_label = format_display_date(invoice.due_on) if invoice.due_on else "Upon receipt"
    issued_label = format_display_date(invoice.issued_on) if invoice.issued_on else "Today"
    portal_url = build_public_action_url(f"/portal/matters/{matter.id}")

    if event_type == "invoice_issued":
        primary_url = invoice.pine_labs_payment_url or portal_url
        primary_label = (
            "Pay Invoice Online" if invoice.pine_labs_payment_url else "Open Client Portal"
        )
        secondary_url = portal_url if invoice.pine_labs_payment_url else None
        secondary_label = "View Matter in Client Portal" if secondary_url else None
        return render_branded_email_html(
            subject=subject,
            badge="Invoice Issued",
            tone="brand",
            heading=f"Invoice {invoice.invoice_number} is ready",
            paragraphs=[
                "Dear Client,",
                f"A new invoice ({invoice.invoice_number}) has been issued for your matter. "
                "A copy of the invoice PDF is attached for your records.",
            ],
            details=[
                ("Invoice Number", invoice.invoice_number),
                ("Matter", f"{case_name} ({matter.matter_code})"),
                ("Case Number", case_number),
                ("Issue Date", issued_label),
                ("Invoice Amount", total_label),
                ("Due Date", due_label),
                ("Balance Due", balance_label),
            ],
            action_url=primary_url,
            action_label=primary_label,
            secondary_action_url=secondary_url,
            secondary_action_label=secondary_label,
            company_name=firm_name,
            show_mobile_hint=False,
        )

    paid_minor = (
        payment_amount_minor
        if payment_amount_minor is not None
        else invoice.amount_received_minor
    )
    paid_label = format_money_minor(paid_minor, currency)
    paid_on_label = format_display_date(payment_date or invoice.issued_on)
    details: list[tuple[str, str]] = [
        ("Invoice Number", invoice.invoice_number),
        ("Matter", f"{case_name} ({matter.matter_code})"),
        ("Payment Received", paid_label),
        ("Payment Date", paid_on_label),
    ]
    if payment_mode:
        details.append(("Payment Mode", payment_mode))
    if payment_reference:
        details.append(("Payment Reference", payment_reference))

    if event_type == "invoice_partial_payment":
        details.extend(
            [
                ("Total Paid to Date", received_total_label),
                ("Remaining Balance", balance_label),
                ("Due Date", due_label),
            ]
        )
        return render_branded_email_html(
            subject=subject,
            badge="Partial Payment",
            tone="warning",
            heading=f"Partial payment received for {invoice.invoice_number}",
            paragraphs=[
                "Dear Client,",
                "We confirm receipt of a partial payment against invoice "
                f"{invoice.invoice_number}.",
            ],
            details=details,
            action_url=invoice.pine_labs_payment_url or portal_url,
            action_label="Pay Remaining Balance"
            if invoice.pine_labs_payment_url
            else "Open Client Portal",
            secondary_action_url=portal_url if invoice.pine_labs_payment_url else None,
            secondary_action_label="View Matter in Client Portal"
            if invoice.pine_labs_payment_url
            else None,
            company_name=firm_name,
            show_mobile_hint=False,
        )

    zero_label = format_money_minor(0, currency)
    details.extend(
        [
            ("Total Paid", received_total_label),
            ("Outstanding Balance", f"{zero_label} (Paid in full)"),
        ]
    )
    return render_branded_email_html(
        subject=subject,
        badge="Payment Receipt",
        tone="success",
        heading=f"Payment received in full for {invoice.invoice_number}",
        paragraphs=[
            "Dear Client,",
            f"Thank you. Full payment has been received for invoice {invoice.invoice_number}. "
            "Your payment receipt PDF is attached for your records.",
        ],
        details=details,
        action_url=portal_url,
        action_label="Open Client Portal",
        company_name=firm_name,
        show_mobile_hint=False,
    )


def _dispatch_pending_invoice_emails(session: Session) -> None:
    pending = session.info.pop(_PENDING_INVOICE_EMAILS_KEY, None)
    if not pending:
        return
    if paid_providers_blocked_for_request():
        return
    settings = get_settings()
    if not (settings.sendgrid_api_key and settings.sendgrid_sender_email):
        return

    from caseops_api.services import sendgrid_transport

    bind = session.get_bind()
    for item in pending:
        comm_id = str(item["communication_id"])
        to_email = str(item["to_email"])
        recipient_name = item["recipient_name"]
        subject = str(item["subject"])
        body_text = str(item["body_text"])
        body_html = item.get("body_html")
        matter_id = str(item["matter_id"])
        invoice_id = str(item["invoice_id"])
        event_type = str(item["event_type"])
        attachments = item.get("attachments")
        try:
            from caseops_api.services.email_branding import call_with_supported_kwargs

            ok, msg_id, err = call_with_supported_kwargs(
                sendgrid_transport._send_via_sendgrid_with_attachments,
                to_email=to_email,
                recipient_name=recipient_name,
                subject=subject,
                body_text=body_text,
                body_html=body_html if isinstance(body_html, str) else None,
                custom_args={
                    "communication_id": comm_id,
                    "matter_id": matter_id,
                    "invoice_id": invoice_id,
                    "event": event_type,
                },
                attachments=attachments,
            )
        except Exception as exc:  # noqa: BLE001
            logger.warning(
                "Automatic invoice client email dispatch failed",
                extra={"communication_id": comm_id, "invoice_id": invoice_id, "event": event_type},
                exc_info=True,
            )
            ok, msg_id, err = False, None, str(exc)[:240]

        if bind is None:
            continue
        try:
            with Session(bind) as update_session:
                comm = update_session.get(Communication, comm_id)
                if comm is not None:
                    meta = dict(comm.metadata_json or {})
                    if ok:
                        comm.status = CommunicationStatus.SENT
                        comm.external_message_id = msg_id
                        meta["dispatched_at"] = datetime.now(UTC).isoformat()
                    else:
                        comm.status = CommunicationStatus.FAILED
                        meta["dispatch_error"] = (err or "delivery_failed")[:240]
                    comm.metadata_json = meta
                    update_session.add(comm)
                    update_session.commit()
        except Exception:  # noqa: BLE001
            logger.warning(
                "Failed to persist post-commit status for invoice client email",
                extra={"communication_id": comm_id, "invoice_id": invoice_id},
                exc_info=True,
            )


def _clear_pending_invoice_emails(session: Session) -> None:
    session.info.pop(_PENDING_INVOICE_EMAILS_KEY, None)


def _ensure_invoice_email_session_hooks(session: Session) -> None:
    if session.info.get(_INVOICE_EMAIL_HOOKS_ATTACHED_KEY):
        return
    event.listen(session, "after_commit", _dispatch_pending_invoice_emails)
    event.listen(session, "after_rollback", _clear_pending_invoice_emails)
    session.info[_INVOICE_EMAIL_HOOKS_ATTACHED_KEY] = True


def _resolve_associated_client_recipients(
    session: Session,
    *,
    matter: Matter,
) -> list[tuple[str | None, str | None, str]]:
    """Return deduplicated (client_id, recipient_name, validated_email) for linked clients."""
    clients = list(
        session.scalars(
            select(Client)
            .join(MatterClientAssignment, MatterClientAssignment.client_id == Client.id)
            .where(
                MatterClientAssignment.matter_id == matter.id,
                Client.company_id == matter.company_id,
                Client.is_active.is_(True),
                Client.primary_contact_email.is_not(None),
            )
            .order_by(
                MatterClientAssignment.is_primary.desc(),
                MatterClientAssignment.created_at.asc(),
                Client.id.asc(),
            )
        ).all()
    )
    recipients: list[tuple[str | None, str | None, str]] = []
    seen_emails: set[str] = set()
    for client in clients:
        raw_email = (client.primary_contact_email or "").strip()
        if not raw_email:
            continue
        try:
            validated = validate_email_address(raw_email, required=True)
        except ValueError:
            continue
        if not validated:
            continue
        lowered = validated.lower()
        if lowered in seen_emails:
            continue
        if is_suppressed(session, company_id=matter.company_id, recipient_email=lowered):
            continue
        seen_emails.add(lowered)
        recipient_name = (client.primary_contact_name or client.name or "").strip() or None
        recipients.append((client.id, recipient_name, validated))

    if not recipients and matter.client_email:
        raw_fallback = matter.client_email.strip()
        try:
            validated = validate_email_address(raw_fallback, required=True)
        except ValueError:
            validated = None
        if validated and not is_suppressed(
            session, company_id=matter.company_id, recipient_email=validated.lower()
        ):
            recipients.append((None, (matter.client_name or "").strip() or None, validated))

    return recipients


def _existing_dedup_keys(
    session: Session,
    *,
    company_id: str,
    matter_id: str,
) -> set[str]:
    rows = session.scalars(
        select(Communication.metadata_json).where(
            Communication.company_id == company_id,
            Communication.matter_id == matter_id,
            Communication.direction == CommunicationDirection.OUTBOUND,
            Communication.channel == CommunicationChannel.EMAIL,
        )
    ).all()
    keys: set[str] = set()
    for meta in rows:
        if isinstance(meta, dict):
            key = meta.get("dedup_key")
            if isinstance(key, str) and key:
                keys.add(key)
    return keys


def _record_invoice_email_audit(
    session: Session,
    *,
    context: SessionContext | None,
    company_id: str,
    actor_membership_id: str | None,
    target_id: str,
    matter_id: str,
    metadata: dict[str, object],
) -> None:
    if context is not None:
        record_from_context(
            session,
            context,
            action="matter_invoice.client_email_queued",
            target_type="communication",
            target_id=target_id,
            matter_id=matter_id,
            metadata=metadata,
        )
        return
    record_audit(
        session,
        company_id=company_id,
        actor_type="system",
        actor_membership_id=actor_membership_id,
        action="matter_invoice.client_email_queued",
        target_type="communication",
        target_id=target_id,
        matter_id=matter_id,
        metadata=metadata,
    )


def queue_invoice_client_notifications(
    session: Session,
    *,
    matter: Matter,
    invoice: MatterInvoice,
    event_type: InvoiceNotificationEvent,
    actor_membership_id: str | None = None,
    context: SessionContext | None = None,
    payment_id: str | None = None,
    payment_amount_minor: int | None = None,
    payment_date: date | None = None,
    payment_mode: str | None = None,
    payment_reference: str | None = None,
    event_ref: str | None = None,
) -> list[Communication]:
    """Queue deduplicated automatic billing emails to all associated Matter clients.

    Must be called inside the same DB transaction as the invoice issuance or payment
    mutation; actual SendGrid HTTP dispatch runs in an ``after_commit`` hook.
    """
    if is_outside_counsel_invoice(invoice):
        return []

    recipients = _resolve_associated_client_recipients(session, matter=matter)
    if not recipients:
        return []

    company = session.get(Company, matter.company_id)
    company_name = company.name if company is not None else "CaseOps"
    subject, body_text = build_invoice_client_email(
        event_type=event_type,
        matter=matter,
        invoice=invoice,
        company_name=company_name,
        payment_amount_minor=payment_amount_minor,
        payment_date=payment_date,
        payment_mode=payment_mode,
        payment_reference=payment_reference,
    )
    body_html = build_invoice_client_email_html(
        event_type=event_type,
        matter=matter,
        invoice=invoice,
        company_name=company_name,
        subject=subject,
        payment_amount_minor=payment_amount_minor,
        payment_date=payment_date,
        payment_mode=payment_mode,
        payment_reference=payment_reference,
    )

    if event_ref:
        ref_token = event_ref
    elif payment_id:
        ref_token = f"payment:{payment_id}"
    elif event_type == "invoice_issued":
        ref_token = "issued"
    else:
        ref_token = f"received:{invoice.amount_received_minor}"
    existing_keys = _existing_dedup_keys(
        session,
        company_id=matter.company_id,
        matter_id=matter.id,
    )
    pending_recipients: list[tuple[str | None, str | None, str, str]] = []
    for client_id, recipient_name, email in recipients:
        dedup_key = f"{event_type}:{invoice.id}:{ref_token}:{email.lower()}"
        if dedup_key in existing_keys:
            continue
        existing_keys.add(dedup_key)
        pending_recipients.append((client_id, recipient_name, email, dedup_key))

    if not pending_recipients:
        return []

    attachments_payload: list[dict[str, str]] | None = None
    attachment_filename: str | None = None
    if company is not None and event_type in {"invoice_issued", "invoice_full_payment"}:
        try:
            loaded_invoice = (
                session.scalar(
                    select(MatterInvoice)
                    .options(selectinload(MatterInvoice.line_items))
                    .where(MatterInvoice.id == invoice.id)
                )
                or invoice
            )
            with session.begin_nested():
                pdf_bytes, filename, _sha = render_invoice_pdf_bytes(
                    session,
                    company=company,
                    invoice=loaded_invoice,
                    generated_by_membership_id=actor_membership_id,
                )
            attachment_filename = filename
            attachments_payload = [
                {
                    "content": base64.b64encode(pdf_bytes).decode("ascii"),
                    "filename": filename,
                    "type": "application/pdf",
                    "disposition": "attachment",
                }
            ]
        except Exception:  # noqa: BLE001
            logger.warning(
                "Could not render PDF attachment for client billing email; sending text only",
                extra={"invoice_id": invoice.id, "event": event_type},
                exc_info=True,
            )

    queued: list[Communication] = []
    for client_id, recipient_name, email, dedup_key in pending_recipients:
        comm = Communication(
            company_id=matter.company_id,
            matter_id=matter.id,
            client_id=client_id,
            direction=CommunicationDirection.OUTBOUND,
            channel=CommunicationChannel.EMAIL,
            subject=subject[:400],
            body=body_text,
            recipient_name=recipient_name,
            recipient_email=email,
            status=CommunicationStatus.QUEUED,
            created_by_membership_id=actor_membership_id,
            metadata_json={
                "event": event_type,
                "invoice_id": invoice.id,
                "invoice_number": invoice.invoice_number,
                "dedup_key": dedup_key,
                "payment_id": payment_id,
                "amount_minor": (
                    payment_amount_minor
                    if payment_amount_minor is not None
                    else invoice.total_amount_minor
                ),
                "balance_due_minor": invoice.balance_due_minor,
                "paid_on": payment_date.isoformat() if payment_date else None,
                "has_pdf_attachment": attachment_filename is not None,
                "attachment_filename": attachment_filename,
            },
        )
        session.add(comm)
        session.flush()
        _record_invoice_email_audit(
            session,
            context=context,
            company_id=matter.company_id,
            actor_membership_id=actor_membership_id,
            target_id=comm.id,
            matter_id=matter.id,
            metadata={
                "event": event_type,
                "invoice_id": invoice.id,
                "invoice_number": invoice.invoice_number,
                "client_id": client_id,
                "recipient_email": email,
                "has_pdf_attachment": attachment_filename is not None,
                "dedup_key": dedup_key,
            },
        )
        _ensure_invoice_email_session_hooks(session)
        session.info.setdefault(_PENDING_INVOICE_EMAILS_KEY, []).append(
            {
                "communication_id": comm.id,
                "to_email": email,
                "recipient_name": recipient_name,
                "subject": subject,
                "body_text": body_text,
                "body_html": body_html,
                "matter_id": matter.id,
                "invoice_id": invoice.id,
                "event_type": event_type,
                "attachments": attachments_payload,
            }
        )
        queued.append(comm)
    return queued


def list_invoice_client_notifications(
    session: Session,
    *,
    company_id: str,
    matter_id: str,
    invoice_id: str,
) -> list[dict[str, object]]:
    """Return persisted billing notification history rows for one invoice."""
    rows = list(
        session.scalars(
            select(Communication)
            .where(
                Communication.company_id == company_id,
                Communication.matter_id == matter_id,
                Communication.direction == CommunicationDirection.OUTBOUND,
                Communication.channel == CommunicationChannel.EMAIL,
            )
            .order_by(Communication.created_at.desc(), Communication.id.desc())
        ).all()
    )
    items: list[dict[str, object]] = []
    for comm in rows:
        meta = comm.metadata_json if isinstance(comm.metadata_json, dict) else {}
        if meta.get("invoice_id") != invoice_id:
            continue
        event_name = str(meta.get("event") or "")
        if event_name not in INVOICE_NOTIFICATION_EVENTS:
            continue
        items.append(
            {
                "id": comm.id,
                "invoice_id": invoice_id,
                "event_type": event_name,
                "recipient_email": comm.recipient_email or "",
                "recipient_name": comm.recipient_name,
                "subject": comm.subject,
                "status": str(comm.status),
                "has_pdf_attachment": bool(meta.get("has_pdf_attachment")),
                "attachment_filename": meta.get("attachment_filename"),
                "created_at": comm.created_at,
                "dispatched_at": meta.get("dispatched_at"),
                "dispatch_error": meta.get("dispatch_error"),
            }
        )
    return items
