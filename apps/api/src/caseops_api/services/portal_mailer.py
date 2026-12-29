"""Phase C-1 hardening (2026-04-24) — actually send the portal magic link.

C-1 shipped the invite + verify flow but only returned ``debug_token``
in non-prod. In prod the token never reached the user's inbox, so
real client invitations were a no-op. This module closes the loop.

The send path mirrors the SendGrid call in
``services.communications._send_via_sendgrid``: a single httpx POST
to the v3 API with a plain-text body. We deliberately do not create a
``Communication`` row for this — magic-link emails are not part of
the matter conversation log; they are infra-level auth artifacts and
belong in ``model_runs``-style traceability, not the comms history.

Failures are non-fatal: an invite that creates the PortalUser + grant
+ magic-link in the DB but fails to dispatch the email returns the
invite as success. The owner can either re-invite (which re-mints a
fresh token) or hand the user a debug-token in non-prod. The audit
event records the dispatch outcome explicitly.
"""
from __future__ import annotations

import base64
import logging
import re
from datetime import date
from urllib.parse import quote

import httpx

from caseops_api.core.settings import get_settings, is_non_local_env
from caseops_api.services.display_dates import format_display_date
from caseops_api.services.matter_billing import format_money_minor
from caseops_api.services.sendgrid_transport import _send_via_sendgrid

logger = logging.getLogger(__name__)


def portal_verify_url(token: str) -> str:
    settings = get_settings()
    base = str(settings.public_app_url).rstrip("/")
    return f"{base}/portal/verify?token={quote(token, safe='')}"


def _delivery_enabled() -> bool:
    return is_non_local_env(get_settings().env)


def send_portal_magic_link(
    *,
    to_email: str,
    full_name: str,
    company_display_name: str,
    token: str,
) -> tuple[bool, str | None]:
    """Send a magic-link email via SendGrid.

    Returns ``(delivered, error_message)``. ``delivered=True`` means
    SendGrid accepted the request (200/202); the actual delivery
    status surfaces later via the SendGrid event webhook for hearing
    reminders + comms — magic links don't subscribe to that today
    because we never need to retry a one-off auth email.

    In explicit local/dev/test environments this is a no-op (returns
    ``(False, "non-prod")``) so tests do not burn SendGrid credit. Every
    managed or unknown runtime name sends mail and keeps debug tokens hidden.
    """
    settings = get_settings()
    if not (settings.sendgrid_api_key and settings.sendgrid_sender_email):
        return False, "sendgrid not configured"
    if not _delivery_enabled():
        return False, "non-prod"

    verify_url = portal_verify_url(token)
    subject = (
        f"Sign in to your {company_display_name} portal on CaseOps"
    )
    body_text = (
        f"Hi {full_name},\n\n"
        f"{company_display_name} has invited you to their CaseOps "
        "workspace portal. Click the link below to sign in. The link "
        "is single-use and expires in 30 minutes.\n\n"
        f"{verify_url}\n\n"
        "If you did not expect this invitation, you can safely ignore "
        "this email — no account is created on your side until you "
        "click the link.\n\n"
        "— CaseOps"
    )

    try:
        response = httpx.post(
            "https://api.sendgrid.com/v3/mail/send",
            headers={
                "Authorization": f"Bearer {settings.sendgrid_api_key}",
                "Content-Type": "application/json",
            },
            json={
                "personalizations": [
                    {"to": [{"email": to_email, "name": full_name}]}
                ],
                "from": {
                    "email": settings.sendgrid_sender_email,
                    "name": settings.sendgrid_sender_name,
                },
                "subject": subject,
                "content": [{"type": "text/plain", "value": body_text}],
            },
            timeout=20,
        )
    except httpx.HTTPError as exc:
        logger.warning("portal_mailer.dispatch.failed", exc_info=exc)
        return False, f"network: {exc!s}"

    if response.status_code in (200, 202):
        return True, None
    return False, f"sendgrid {response.status_code}: {response.text[:200]}"


def _safe_attachment_slug(invoice_number: str) -> str:
    slug = re.sub(r"[^A-Za-z0-9._-]+", "-", (invoice_number or "").strip()).strip(".-")
    return slug or "invoice"


def _send_via_sendgrid_with_attachments(
    *,
    to_email: str,
    recipient_name: str | None,
    subject: str,
    body_text: str,
    attachments: list[dict[str, str]],
) -> tuple[bool, str | None, str | None]:
    """SendGrid v3 dispatch for issued invoice emails carrying a PDF attachment."""
    settings = get_settings()
    if not (settings.sendgrid_api_key and settings.sendgrid_sender_email):
        return False, None, "sendgrid not configured"
    to_block: dict[str, str] = {"email": to_email}
    if recipient_name:
        to_block["name"] = recipient_name
    payload: dict[str, object] = {
        "personalizations": [{"to": [to_block]}],
        "from": {
            "email": settings.sendgrid_sender_email,
            "name": settings.sendgrid_sender_name,
        },
        "subject": subject,
        "content": [{"type": "text/plain", "value": body_text}],
        "attachments": attachments,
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


def send_issued_invoice_email(
    *,
    to_email: str,
    recipient_name: str | None,
    company_display_name: str,
    matter_title: str,
    invoice_number: str,
    issued_on: date,
    total_amount_minor: int,
    currency: str,
    pdf_bytes: bytes,
    action_url: str | None = None,
) -> tuple[bool, str | None]:
    """Email an issued invoice with its PDF attached (BUG-067).

    Only called upon issuance — never for drafts. Formats the invoice date as
    DD-MM-YYYY (BUG-044) and dispatches via ``_send_via_sendgrid_with_attachments``.
    """
    settings = get_settings()
    if not (settings.sendgrid_api_key and settings.sendgrid_sender_email):
        return False, "sendgrid not configured"
    if not _delivery_enabled():
        return False, "non-prod"

    formatted_date = format_display_date(issued_on)
    formatted_total = format_money_minor(total_amount_minor, currency)
    greeting = f"Hi {recipient_name}," if recipient_name else "Hello,"
    subject = f"Invoice {invoice_number} issued — {matter_title}"
    link_line = f"Open directly in CaseOps: {action_url}\n\n" if action_url else ""
    body_text = (
        f"{greeting}\n\n"
        f"{company_display_name} has approved and issued invoice {invoice_number}.\n\n"
        f"Invoice Number: {invoice_number}\n"
        f"Matter: {matter_title}\n"
        f"Invoice Date: {formatted_date}\n"
        f"Total Amount: {formatted_total}\n\n"
        "A copy of the issued invoice PDF is attached to this email.\n\n"
        f"{link_line}"
        "— CaseOps"
    )
    attachment_filename = f"invoice-{_safe_attachment_slug(invoice_number)}.pdf"
    attachments = [
        {
            "content": base64.b64encode(pdf_bytes).decode("ascii"),
            "filename": attachment_filename,
            "type": "application/pdf",
            "disposition": "attachment",
        }
    ]
    try:
        delivered, _provider_id, error = _send_via_sendgrid_with_attachments(
            to_email=to_email,
            recipient_name=recipient_name,
            subject=subject,
            body_text=body_text,
            attachments=attachments,
        )
    except httpx.HTTPError as exc:
        logger.warning("portal_mailer.invoice_dispatch.failed", exc_info=exc)
        return False, f"network: {exc!s}"
    return delivered, error


def send_oc_portal_notification_email(
    *,
    to_email: str,
    recipient_name: str | None,
    subject: str,
    body_text: str,
    action_url: str | None = None,
) -> tuple[bool, str | None]:
    """Send a non-fatal workflow notification email to outside counsel."""
    settings = get_settings()
    if not (settings.sendgrid_api_key and settings.sendgrid_sender_email):
        return False, "sendgrid not configured"
    if not _delivery_enabled():
        return False, "non-prod"
    final_body = (
        f"{body_text.rstrip()}\n\nOpen directly in CaseOps: {action_url}"
        if action_url and action_url not in body_text
        else body_text
    )
    try:
        delivered, _provider_id, error = _send_via_sendgrid(
            to_email=to_email,
            recipient_name=recipient_name,
            subject=subject,
            body_text=final_body,
        )
    except httpx.HTTPError as exc:
        logger.warning("portal_mailer.oc_notification.failed", exc_info=exc)
        return False, f"network: {exc!s}"
    return delivered, error


__all__ = [
    "portal_verify_url",
    "send_issued_invoice_email",
    "send_oc_portal_notification_email",
    "send_portal_magic_link",
]
