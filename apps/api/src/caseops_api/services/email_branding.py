"""Unified branded HTML email renderer for CaseOps alerts and transactional mail.

Pure stdlib leaf module (zero DB, FastAPI, or workflow dependencies) implementing
CaseOps's Judicial Indigo & Warm Paper visual system with inline table-based CSS
hardened for Gmail (web/iOS/Android), Apple Mail, and Outlook, strict HTML
escaping on every dynamic field, URL scheme validation, and privilege-safe
presentations for private workspace notifications.
"""

from __future__ import annotations

import html
import inspect
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any, Literal
from urllib.parse import urlparse


def call_with_supported_kwargs(fn: Callable[..., Any], /, **kwargs: Any) -> Any:
    """Invoke ``fn(**kwargs)``, omitting optional kwargs unsupported by narrow test stubs."""
    try:
        sig = inspect.signature(fn)
    except (TypeError, ValueError):
        return fn(**kwargs)
    params = sig.parameters
    if any(p.kind is inspect.Parameter.VAR_KEYWORD for p in params.values()):
        return fn(**kwargs)
    filtered = {k: v for k, v in kwargs.items() if k in params}
    return fn(**filtered)

EmailTone = Literal["brand", "urgent", "warning", "success", "neutral"]

_TONE_STYLES: dict[EmailTone, tuple[str, str, str]] = {
    # (background, text, border) — all >= WCAG AA contrast
    "brand": ("#EEF0FB", "#2E3B8E", "#D3D9F4"),
    "urgent": ("#FEF3F2", "#B42318", "#FECDCA"),
    "warning": ("#FEF7EC", "#9F5C0C", "#FDE2B8"),
    "success": ("#ECFDF3", "#2F7D4F", "#ABEFC6"),
    "neutral": ("#F4F3EF", "#374151", "#E3E0DA"),
}


@dataclass(frozen=True, slots=True)
class EmailDigestItem:
    """Single scannable row rendered inside digest HTML emails."""

    title: str
    subtitle: str | None = None
    badge: str | None = None
    meta: str | None = None
    action_url: str | None = None
    action_label: str = "Open"


@dataclass(frozen=True, slots=True)
class PrivateAlertPresentation:
    """System-owned, privilege-safe copy for private workspace email alerts.

    Never interpolates private matter titles, client names, or user text so
    privileged legal details cannot leak over unencrypted external email.
    """

    badge: str
    heading: str
    summary: str
    cta_label: str
    tone: EmailTone = "brand"


def safe_http_url(raw: str | None) -> str | None:
    """Allow only absolute http(s) URLs without control characters."""
    if not raw or not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    if not cleaned or len(cleaned) > 2048:
        return None
    if any(ord(ch) < 0x21 or ord(ch) == 0x7F for ch in cleaned):
        return None
    parsed = urlparse(cleaned)
    if parsed.scheme not in {"https", "http"} or not parsed.netloc:
        return None
    return cleaned


def is_mobile_app_deep_link(url: str | None) -> bool:
    """Return True when ``url`` targets an ``/app`` route intercepted by CaseOps Mobile."""
    safe = safe_http_url(url)
    if not safe:
        return False
    path = urlparse(safe).path or "/"
    return path == "/app" or path.startswith("/app/")


def _esc(value: str | None) -> str:
    return html.escape(str(value or ""), quote=True)


def _format_paragraph_html(text: str) -> str:
    escaped = _esc(text.strip())
    return escaped.replace("\r\n", "\n").replace("\r", "\n").replace("\n", "<br>")


def safe_private_alert_presentation(
    *,
    event_type: str | None,
    source_type: str | None,
) -> PrivateAlertPresentation:
    """Return safe, non-privileged visual presentation for a durable workspace alert."""
    ev = (event_type or "").strip().lower()
    src = (source_type or "").strip().lower()

    if ev in {"hearing_cancelled"}:
        return PrivateAlertPresentation(
            badge="Hearing Cancelled",
            heading="A scheduled hearing was cancelled",
            summary="Open CaseOps to review the updated hearing schedule and next steps.",
            cta_label="Open Hearings",
            tone="warning",
        )
    if ev in {"hearing_rescheduled", "case_tracking.hearing_updated"}:
        return PrivateAlertPresentation(
            badge="Hearing Updated",
            heading="A hearing date has been updated",
            summary="Open CaseOps to review the rescheduled hearing details and calendar.",
            cta_label="Open Hearings",
            tone="warning",
        )
    if ev == "hearing_upcoming" or src == "hearing_reminder":
        return PrivateAlertPresentation(
            badge="Hearing Reminder",
            heading="You have an upcoming hearing reminder",
            summary="Open CaseOps to review courtroom details, papers, and preparation notes.",
            cta_label="Open Hearings",
            tone="brand",
        )
    if ev in {"deadline_overdue", "notice_reply_overdue", "oc_task_overdue"}:
        return PrivateAlertPresentation(
            badge="Overdue Deadline",
            heading="An urgent deadline is overdue",
            summary="Immediate attention is needed. Open CaseOps to review and update status.",
            cta_label="Review Deadline",
            tone="urgent",
        )
    if ev in {"deadline_due", "ip_deadline_reminder", "oc_task_due_soon"} or src in {
        "matter_deadline",
        "ip_deadline",
    }:
        return PrivateAlertPresentation(
            badge="Deadline Reminder",
            heading="A matter deadline is coming due",
            summary="Open CaseOps to review the due date, checklist, and filing readiness.",
            cta_label="Review Deadline",
            tone="warning",
        )
    if ev in {"notice_reply_due"} or src == "company_notice":
        return PrivateAlertPresentation(
            badge="Legal Notice Alert",
            heading="A legal notice reply deadline requires attention",
            summary="Open CaseOps to review the notice timeline and reply status.",
            cta_label="Review Notice",
            tone="warning",
        )
    if ev == "stay_status_changed":
        return PrivateAlertPresentation(
            badge="Stay Order Alert",
            heading="A stay order status has changed",
            summary="Open CaseOps to review the updated stay order details on the matter.",
            cta_label="Open Matter",
            tone="urgent",
        )
    if ev in {"new_order_uploaded", "case_tracking.new_order", "case_tracking.new_judgment"}:
        return PrivateAlertPresentation(
            badge="Court Order Alert",
            heading="A new court order or judgment is available",
            summary="Open CaseOps to inspect the new order and review required follow-up actions.",
            cta_label="Open Documents",
            tone="urgent",
        )
    if ev == "draft_submitted_for_review":
        return PrivateAlertPresentation(
            badge="Draft Review",
            heading="A draft is ready for your review",
            summary="Open CaseOps to inspect the draft, citations, and approval checklist.",
            cta_label="Review Draft",
            tone="brand",
        )
    if ev == "draft_approved":
        return PrivateAlertPresentation(
            badge="Draft Approved",
            heading="Your draft has been approved",
            summary="Open CaseOps to view the approval and proceed with filing or export.",
            cta_label="Open Draft",
            tone="success",
        )
    if ev == "draft_changes_requested":
        return PrivateAlertPresentation(
            badge="Changes Requested",
            heading="Revisions were requested on a draft",
            summary="Open CaseOps to review reviewer feedback and update the draft.",
            cta_label="Open Draft",
            tone="warning",
        )
    if ev == "conflict_review_required" or src == "conflict_check":
        return PrivateAlertPresentation(
            badge="Conflict Check",
            heading="A conflict review requires your decision",
            summary="Open CaseOps to review potential conflicts before proceeding on the matter.",
            cta_label="Review Conflict",
            tone="urgent",
        )
    if ev == "oc_task_submitted" or src == "outside_counsel_task":
        return PrivateAlertPresentation(
            badge="Outside Counsel",
            heading="Outside counsel submitted work product",
            summary="Open CaseOps to review the outside counsel submission and respond.",
            cta_label="Review Submission",
            tone="brand",
        )
    if ev == "oc_invoice_submitted" or src == "outside_counsel_invoice":
        return PrivateAlertPresentation(
            badge="Outside Counsel Invoice",
            heading="An outside counsel invoice was submitted",
            summary="Open CaseOps to review line items and approve or request revisions.",
            cta_label="Review Invoice",
            tone="brand",
        )
    if ev == "portal_report_published" or src == "portal_ip_report":
        return PrivateAlertPresentation(
            badge="Client Portal Update",
            heading="A new IP portfolio report is ready",
            summary="Open the CaseOps Client Portal to view the published report.",
            cta_label="Open Client Portal",
            tone="brand",
        )
    if src == "ip_foreign_associate_instruction":
        return PrivateAlertPresentation(
            badge="Foreign Associate",
            heading="A foreign associate instruction needs attention",
            summary="Open CaseOps to review acknowledgement status and filing deadlines.",
            cta_label="Open Foreign Associates",
            tone="warning",
        )
    if src in {"ip_renewal", "ip_renewal_instruction"} or ev.startswith("renewal_"):
        return PrivateAlertPresentation(
            badge="IP Renewal Alert",
            heading="An IP renewal deadline requires attention",
            summary="Open CaseOps to review renewal dates and client instructions.",
            cta_label="Open IP Renewals",
            tone="warning",
        )
    if src == "ip_watch_hit" or ev == "ip_watch_hit_created":
        return PrivateAlertPresentation(
            badge="IP Watch Alert",
            heading="A new trademark journal watch hit was detected",
            summary="Open CaseOps to evaluate similarity and opposition deadlines.",
            cta_label="Open IP Watch",
            tone="urgent",
        )
    if ev == "self_service_test" or src == "self_service_test":
        return PrivateAlertPresentation(
            badge="Test Alert",
            heading="Your CaseOps email alerts are working",
            summary="This test confirms email delivery and direct action links for your workspace.",
            cta_label="Open Notification Settings",
            tone="success",
        )
    return PrivateAlertPresentation(
        badge="Workspace Alert",
        heading="You have a new notification in CaseOps",
        summary="Open CaseOps to review this notification securely.",
        cta_label="Open in CaseOps",
        tone="brand",
    )


def render_branded_email_html(
    *,
    subject: str,
    heading: str,
    paragraphs: Sequence[str],
    badge: str = "CaseOps Alert",
    tone: EmailTone = "brand",
    preheader: str | None = None,
    details: Sequence[tuple[str, str]] | None = None,
    code_box: str | None = None,
    code_caption: str | None = None,
    items: Sequence[EmailDigestItem] | None = None,
    action_url: str | None = None,
    action_label: str = "Open in CaseOps",
    secondary_action_url: str | None = None,
    secondary_action_label: str | None = None,
    security_note: str | None = None,
    company_name: str | None = None,
    preferences_url: str | None = None,
    show_mobile_hint: bool | None = None,
) -> str:
    """Render a responsive, inline-styled, XSS-safe CaseOps HTML email."""
    badge_bg, badge_fg, badge_border = _TONE_STYLES.get(tone, _TONE_STYLES["brand"])
    safe_primary = safe_http_url(action_url)
    safe_secondary = safe_http_url(secondary_action_url)
    safe_prefs = safe_http_url(preferences_url)
    if show_mobile_hint is None:
        show_mobile_hint = is_mobile_app_deep_link(safe_primary)

    preheader_text = _esc(
        (preheader or (paragraphs[0] if paragraphs else heading) or subject).strip()[:160]
    )
    firm_line = _esc(company_name.strip()) if company_name and company_name.strip() else "CaseOps"

    paragraphs_html = "".join(
        f'<p style="margin:0 0 14px 0;font-size:15px;line-height:24px;color:#2D3348;">'
        f"{_format_paragraph_html(p)}</p>"
        for p in paragraphs
        if p and p.strip()
    )

    code_html = ""
    if code_box and code_box.strip():
        caption_html = (
            f'<div style="margin-top:8px;font-size:13px;line-height:18px;color:#5A6072;">'
            f"{_esc(code_caption)}</div>"
            if code_caption
            else ""
        )
        code_html = (
            '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" '
            'style="margin:16px 0 18px 0;"><tr><td align="center" '
            'style="background-color:#F4F6FC;border:1px dashed #2E3B8E;border-radius:8px;'
            'padding:18px 16px;">'
            '<div style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,'
            'monospace;font-size:28px;line-height:34px;font-weight:700;letter-spacing:6px;'
            f'color:#1A2036;">{_esc(code_box.strip())}</div>'
            f"{caption_html}"
            "</td></tr></table>"
        )

    details_html = ""
    clean_details = [(k.strip(), v.strip()) for k, v in (details or []) if k and v and v.strip()]
    if clean_details:
        rows_html = []
        for idx, (label, value) in enumerate(clean_details):
            border_top = "border-top:1px solid #E3E0DA;" if idx > 0 else ""
            rows_html.append(
                "<tr>"
                f'<td style="padding:10px 14px;{border_top}font-size:13px;line-height:19px;'
                f'color:#5A6072;width:36%;vertical-align:top;font-weight:600;">{_esc(label)}</td>'
                f'<td style="padding:10px 14px;{border_top}font-size:14px;line-height:20px;'
                'color:#1A2036;vertical-align:top;font-weight:600;'
                f'font-variant-numeric:tabular-nums;">{_format_paragraph_html(value)}</td>'
                "</tr>"
            )
        details_html = (
            '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" '
            'style="margin:16px 0 18px 0;background-color:#F9F8F5;border:1px solid #E3E0DA;'
            'border-radius:8px;border-collapse:separate;">'
            f'{"".join(rows_html)}'
            "</table>"
        )

    items_html = ""
    if items:
        item_rows = []
        for idx, item in enumerate(items):
            border_top = "border-top:1px solid #E3E0DA;" if idx > 0 else ""
            item_badge = (
                '<div style="display:inline-block;margin-bottom:4px;padding:2px 8px;'
                "border-radius:999px;background-color:#EEF0FB;color:#2E3B8E;"
                'font-size:12px;line-height:16px;font-weight:600;">'
                f"{_esc(item.badge)}</div>"
                if item.badge
                else ""
            )
            item_sub = (
                '<div style="margin-top:3px;font-size:13px;line-height:19px;color:#5A6072;">'
                f"{_esc(item.subtitle)}</div>"
                if item.subtitle
                else ""
            )
            item_meta = (
                '<div style="margin-top:3px;font-size:12px;line-height:17px;color:#5A6072;'
                f'font-variant-numeric:tabular-nums;">{_esc(item.meta)}</div>'
                if item.meta
                else ""
            )
            safe_item_url = safe_http_url(item.action_url)
            item_link = (
                '<td align="right" style="padding:12px 14px 12px 8px;'
                f'{border_top}vertical-align:middle;white-space:nowrap;">'
                f'<a href="{_esc(safe_item_url)}" target="_blank" rel="noopener noreferrer" '
                'style="display:inline-block;padding:7px 12px;border-radius:6px;'
                "border:1px solid #2E3B8E;color:#2E3B8E;font-size:13px;line-height:16px;"
                f'font-weight:600;text-decoration:none;">{_esc(item.action_label)} &rarr;</a></td>'
                if safe_item_url
                else ""
            )
            item_rows.append(
                "<tr>"
                f'<td style="padding:12px 14px;{border_top}vertical-align:top;">'
                f"{item_badge}"
                '<div style="font-size:14px;line-height:20px;font-weight:600;color:#1A2036;">'
                f"{_esc(item.title)}</div>"
                f"{item_sub}{item_meta}</td>"
                f"{item_link}"
                "</tr>"
            )
        items_html = (
            '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" '
            'style="margin:16px 0 18px 0;background-color:#F9F8F5;border:1px solid #E3E0DA;'
            'border-radius:8px;border-collapse:separate;">'
            f'{"".join(item_rows)}'
            "</table>"
        )

    cta_html = ""
    if safe_primary:
        secondary_html = ""
        if safe_secondary and secondary_action_label:
            secondary_html = (
                '<div style="margin-top:10px;font-size:14px;line-height:20px;">'
                f'<a href="{_esc(safe_secondary)}" target="_blank" rel="noopener noreferrer" '
                'style="color:#2E3B8E;font-weight:600;text-decoration:underline;">'
                f"{_esc(secondary_action_label)} &rarr;</a></div>"
            )
        mobile_hint_html = (
            '<p style="margin:10px 0 0 0;font-size:13px;line-height:19px;color:#5A6072;">'
            "On mobile, this opens directly in the CaseOps app if installed, or in your browser."
            "</p>"
            if show_mobile_hint
            else ""
        )
        cta_html = (
            '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" '
            'style="margin:20px 0 6px 0;"><tr><td>'
            '<table role="presentation" cellspacing="0" cellpadding="0"><tr>'
            '<td align="center" bgcolor="#2E3B8E" style="border-radius:8px;">'
            f'<a href="{_esc(safe_primary)}" target="_blank" rel="noopener noreferrer" '
            'style="display:inline-block;padding:13px 24px;font-size:15px;line-height:20px;'
            "font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:8px;"
            f'background-color:#2E3B8E;">{_esc(action_label)} &rarr;</a>'
            "</td></tr></table>"
            f"{secondary_html}"
            f"{mobile_hint_html}"
            '<p style="margin:14px 0 0 0;font-size:12px;line-height:18px;color:#5A6072;'
            'word-break:break-all;">'
            "Button not working? Open this link directly: "
            f'<a href="{_esc(safe_primary)}" target="_blank" rel="noopener noreferrer" '
            f'style="color:#2E3B8E;text-decoration:underline;">{_esc(safe_primary)}</a>'
            "</p>"
            "</td></tr></table>"
        )

    security_html = ""
    if security_note and security_note.strip():
        security_html = (
            '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" '
            'style="margin:18px 0 0 0;"><tr><td style="background-color:#F9F8F5;'
            'border-left:3px solid #2E3B8E;padding:11px 14px;border-radius:0 6px 6px 0;'
            'font-size:13px;line-height:19px;color:#4B5263;">'
            f"{_esc(security_note.strip())}</td></tr></table>"
        )

    prefs_html = (
        ' &nbsp;&middot;&nbsp; '
        f'<a href="{_esc(safe_prefs)}" target="_blank" rel="noopener noreferrer" '
        'style="color:#2E3B8E;text-decoration:underline;">Manage notification preferences</a>'
        if safe_prefs
        else ""
    )

    return (
        "<!DOCTYPE html>"
        '<html lang="en">'
        "<head>"
        '<meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1.0">'
        '<meta name="color-scheme" content="light dark">'
        '<meta name="supported-color-schemes" content="light dark">'
        f"<title>{_esc(subject)}</title>"
        "</head>"
        '<body style="margin:0;padding:0;background-color:#F9F8F5;'
        "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,"
        'sans-serif;color:#1A2036;-webkit-font-smoothing:antialiased;">'
        '<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">'
        f"{preheader_text}"
        "</div>"
        '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" '
        'bgcolor="#F9F8F5" style="background-color:#F9F8F5;padding:24px 12px;">'
        '<tr><td align="center">'
        '<table role="presentation" width="600" cellspacing="0" cellpadding="0" '
        'style="width:100%;max-width:600px;background-color:#FFFFFF;'
        'border:1px solid #E3E0DA;border-radius:10px;overflow:hidden;">'
        # Header bar
        '<tr><td bgcolor="#1A2036" style="background-color:#1A2036;padding:18px 24px;">'
        '<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>'
        '<td style="font-size:18px;line-height:22px;font-weight:700;letter-spacing:0.02em;'
        'color:#FFFFFF;">CaseOps</td>'
        '<td align="right" style="font-size:12px;line-height:16px;font-weight:600;'
        'letter-spacing:0.06em;color:#CBD2E8;text-transform:uppercase;">'
        "Legal Practice Workspace</td>"
        "</tr></table>"
        "</td></tr>"
        # Card body
        '<tr><td style="padding:26px 24px 24px 24px;">'
        '<div style="display:inline-block;margin:0 0 14px 0;padding:4px 11px;'
        f"border-radius:999px;background-color:{badge_bg};color:{badge_fg};"
        f"border:1px solid {badge_border};font-size:12px;line-height:16px;"
        'font-weight:600;letter-spacing:0.02em;">'
        f"{_esc(badge)}</div>"
        '<h1 style="margin:0 0 14px 0;font-size:20px;line-height:28px;font-weight:700;'
        f'color:#1A2036;">{_esc(heading)}</h1>'
        f"{paragraphs_html}"
        f"{code_html}"
        f"{details_html}"
        f"{items_html}"
        f"{cta_html}"
        f"{security_html}"
        "</td></tr>"
        # Footer
        '<tr><td style="padding:16px 24px 20px 24px;border-top:1px solid #E3E0DA;'
        'background-color:#FAF9F6;font-size:12px;line-height:18px;color:#5A6072;">'
        f"Sent by {firm_line} via CaseOps{prefs_html}"
        "</td></tr>"
        "</table>"
        "</td></tr></table>"
        "</body></html>"
    )


def render_plain_text_as_branded_html(
    *,
    subject: str,
    body_text: str,
    badge: str = "CaseOps Notification",
    heading: str | None = None,
    tone: EmailTone = "brand",
    action_url: str | None = None,
    action_label: str = "Open in CaseOps",
    secondary_action_url: str | None = None,
    secondary_action_label: str | None = None,
    company_name: str | None = None,
    preferences_url: str | None = None,
    security_note: str | None = None,
) -> str:
    """Wrap a plain-text notification body into the unified branded HTML template.

    Strips redundant trailing raw ``Open directly in CaseOps: <url>`` lines when
    ``action_url`` is rendered as a primary CTA button so the email stays clean
    and scannable.
    """
    cleaned_lines: list[str] = []
    safe_primary = safe_http_url(action_url)
    for raw_line in (body_text or "").replace("\r\n", "\n").split("\n"):
        stripped = raw_line.strip()
        if (
            safe_primary
            and stripped.startswith("Open directly in CaseOps:")
            and safe_primary in stripped
        ):
            continue
        cleaned_lines.append(raw_line)
    blocks = [block.strip() for block in "\n".join(cleaned_lines).split("\n\n") if block.strip()]
    if not blocks:
        blocks = ["Open CaseOps to review this update."]
    return render_branded_email_html(
        subject=subject,
        heading=heading or subject,
        paragraphs=blocks,
        badge=badge,
        tone=tone,
        action_url=safe_primary,
        action_label=action_label,
        secondary_action_url=secondary_action_url,
        secondary_action_label=secondary_action_label,
        company_name=company_name,
        preferences_url=preferences_url,
        security_note=security_note,
    )


__all__ = [
    "EmailDigestItem",
    "EmailTone",
    "PrivateAlertPresentation",
    "is_mobile_app_deep_link",
    "render_branded_email_html",
    "render_plain_text_as_branded_html",
    "safe_http_url",
    "safe_private_alert_presentation",
]
