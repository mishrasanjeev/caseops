from __future__ import annotations

import logging
from urllib.parse import quote

import httpx

from caseops_api.core.settings import get_settings, is_non_local_env

logger = logging.getLogger(__name__)


def employee_account_url(token: str, *, purpose: str) -> str:
    settings = get_settings()
    base = str(settings.public_app_url).rstrip("/")
    route = "reset-password" if purpose == "password_reset" else "setup"
    return f"{base}/account/{route}?token={quote(token, safe='')}"


def send_employee_account_link(
    *,
    to_email: str,
    full_name: str,
    company_display_name: str,
    token: str,
    purpose: str,
    reset_code: str | None = None,
) -> tuple[bool, str | None]:
    settings = get_settings()
    if not (settings.sendgrid_api_key and settings.sendgrid_sender_email):
        return False, "sendgrid not configured"
    if not is_non_local_env(settings.env):
        return False, "non-prod"

    from caseops_api.services.email_branding import render_branded_email_html

    account_url = employee_account_url(token, purpose=purpose)
    if purpose == "password_reset":
        subject = f"Reset your {company_display_name} CaseOps password"
        intro = (
            f"{company_display_name} generated a password reset request for your CaseOps account."
        )
        expiry = "The link is single-use and expires in 60 minutes."
        badge = "Password Reset"
        heading = "Reset your CaseOps password"
        cta_label = "Reset Password"
        tone = "warning"
    else:
        subject = f"Set up your {company_display_name} CaseOps account"
        intro = f"{company_display_name} created a CaseOps employee account for you."
        expiry = "This link is single-use and expires in 24 hours."
        badge = "Account Setup"
        heading = f"Welcome to {company_display_name} on CaseOps"
        cta_label = "Set Up Your Account"
        tone = "brand"

    code_block = ""
    if purpose == "password_reset" and reset_code:
        code_block = (
            f"Your 6-digit password reset code: {reset_code}\n"
            "(Expires in 10 minutes — enter this code directly on the Forgot Password page.)\n\n"
            "Or reset with one click:\n"
        )

    body_text = (
        f"Hi {full_name},\n\n"
        f"{intro}\n\n"
        f"{code_block}{account_url}\n\n"
        f"{expiry} CaseOps will never email you a raw password.\n\n"
        "If you did not expect this message, contact your workspace admin.\n\n"
        "- CaseOps"
    )
    body_html = render_branded_email_html(
        subject=subject,
        badge=badge,
        tone=tone,  # type: ignore[arg-type]
        heading=heading,
        paragraphs=[
            f"Hi {full_name},",
            intro,
            expiry,
        ],
        code_box=reset_code if purpose == "password_reset" and reset_code else None,
        code_caption="Expires in 10 minutes — enter this code on the Forgot Password page."
        if purpose == "password_reset" and reset_code
        else None,
        action_url=account_url,
        action_label=cta_label,
        company_name=company_display_name,
        show_mobile_hint=False,
        security_note=(
            "CaseOps will never email you a raw password. If you did not expect this message, "
            "contact your workspace administrator."
        ),
    )

    try:
        response = httpx.post(
            "https://api.sendgrid.com/v3/mail/send",
            headers={
                "Authorization": f"Bearer {settings.sendgrid_api_key}",
                "Content-Type": "application/json",
            },
            json={
                "personalizations": [{"to": [{"email": to_email, "name": full_name}]}],
                "from": {
                    "email": settings.sendgrid_sender_email,
                    "name": settings.sendgrid_sender_name,
                },
                "subject": subject,
                "content": [
                    {"type": "text/plain", "value": body_text},
                    {"type": "text/html", "value": body_html},
                ],
                "tracking_settings": {
                    "click_tracking": {"enable": False, "enable_text": False}
                },
            },
            timeout=20,
        )
    except httpx.HTTPError as exc:
        logger.warning("employee_mailer.dispatch.failed", exc_info=exc)
        return False, f"network: {exc!s}"

    if response.status_code in (200, 202):
        return True, None
    return False, f"sendgrid {response.status_code}: {response.text[:200]}"


__all__ = ["employee_account_url", "send_employee_account_link"]
