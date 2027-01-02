"""SendGrid wire transport; authorization and dispatch admission belong to callers."""

from __future__ import annotations

from caseops_api.core.settings import get_settings


def _send_via_sendgrid(
    *,
    to_email: str,
    recipient_name: str | None,
    subject: str,
    body_text: str,
    body_html: str | None = None,
    custom_args: dict[str, str] | None = None,
    reply_to: str | None = None,
    disable_click_tracking: bool = True,
) -> tuple[bool, str | None, str | None]:
    """Direct SendGrid Web API call. Mirrors the helper in
    services.hearing_reminders so we don't pull in the full SDK
    for one POST.

    Returns ``(success, provider_message_id, error)``. On 200/202
    the X-Message-Id header lets the webhook handler tie a delivery
    event back to the originating row. Click tracking is disabled by
    default so iOS Universal Links, Android App Links, and single-use
    auth links are never rewritten through SendGrid redirect domains.
    """
    import httpx

    settings = get_settings()
    to_block: dict = {"email": to_email}
    if recipient_name:
        to_block["name"] = recipient_name
    content: list[dict[str, str]] = [{"type": "text/plain", "value": body_text}]
    if body_html:
        content.append({"type": "text/html", "value": body_html})
    payload: dict = {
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
    }
    if reply_to:
        payload["reply_to"] = {"email": reply_to}
    if disable_click_tracking:
        payload["tracking_settings"] = {
            "click_tracking": {"enable": False, "enable_text": False}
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
        msg_id = response.headers.get("X-Message-Id") or response.headers.get(
            "x-message-id"
        )
        return True, msg_id, None
    return (
        False,
        None,
        f"sendgrid {response.status_code}: {response.text[:200]}",
    )


def _send_via_sendgrid_with_attachments(
    *,
    to_email: str,
    recipient_name: str | None,
    subject: str,
    body_text: str,
    body_html: str | None = None,
    custom_args: dict[str, str] | None = None,
    attachments: list[dict[str, str]] | None = None,
    reply_to: str | None = None,
    disable_click_tracking: bool = True,
) -> tuple[bool, str | None, str | None]:
    """SendGrid Web API v3 dispatch with optional HTML body and base64 attachments."""
    import httpx

    settings = get_settings()
    to_block: dict = {"email": to_email}
    if recipient_name:
        to_block["name"] = recipient_name
    content: list[dict[str, str]] = [{"type": "text/plain", "value": body_text}]
    if body_html:
        content.append({"type": "text/html", "value": body_html})
    payload: dict = {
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
    }
    if reply_to:
        payload["reply_to"] = {"email": reply_to}
    if disable_click_tracking:
        payload["tracking_settings"] = {
            "click_tracking": {"enable": False, "enable_text": False}
        }
    if attachments:
        payload["attachments"] = attachments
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
        msg_id = response.headers.get("X-Message-Id") or response.headers.get(
            "x-message-id"
        )
        return True, msg_id, None
    return (
        False,
        None,
        f"sendgrid {response.status_code}: {response.text[:200]}",
    )
