"""Canonical action-link resolver for in-app, email, SMS, and WhatsApp alerts.

Every alert maps to a single validated relative path (``/app/...`` or
``/portal/...``) joined onto ``settings.public_app_url`` so that:

- Devices with the CaseOps Android or iOS app open the exact native screen via
  verified App Links / Universal Links.
- Devices without the app (desktop browsers or mobile browsers) open the exact
  CaseOps Web page directly, preserving ``?next=...`` across sign-in.

Paths contain only static route prefixes, opaque UUIDs, or ISO dates — never
privileged matter prose or client secrets.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from urllib.parse import quote

from caseops_api.core.settings import get_settings

_UUID_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    re.IGNORECASE,
)
_ISO_DATE_RE = re.compile(r"\b(\d{4}-\d{2}-\d{2})\b")
_SAFE_PATH_RE = re.compile(r"^/(?:app|portal)(?:(?:/|\?)[A-Za-z0-9._~:@!$&'()*+,;=?%/-]*)?$")
_MAX_ACTION_PATH_LENGTH = 256


def _valid_uuid(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    cleaned = value.strip()
    return cleaned if _UUID_RE.fullmatch(cleaned) else None


def sanitize_action_path(raw: object) -> str | None:
    """Validate and return a safe relative ``/app/...`` or ``/portal/...`` path."""

    if not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    if not cleaned or len(cleaned) > _MAX_ACTION_PATH_LENGTH:
        return None
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in cleaned):
        return None
    if "//" in cleaned or ".." in cleaned or "\\" in cleaned or "#" in cleaned:
        return None
    if not _SAFE_PATH_RE.fullmatch(cleaned):
        return None
    return cleaned


def _extract_iso_date(
    *, source_id: str | None = None, metadata: Mapping[str, object] | None = None
) -> str | None:
    if metadata:
        for key in ("listing_date", "date", "hearing_on"):
            val = metadata.get(key)
            if isinstance(val, str):
                match = _ISO_DATE_RE.search(val)
                if match:
                    return match.group(1)
    if source_id:
        match = _ISO_DATE_RE.search(source_id)
        if match:
            return match.group(1)
    return None


def resolve_notification_action_path(
    *,
    source_type: str | None,
    event_type: str | None = None,
    matter_id: str | None = None,
    ip_docket_id: str | None = None,
    source_id: str | None = None,
    metadata: Mapping[str, object] | None = None,
    portal_recipient: bool = False,
) -> str | None:
    """Return the canonical relative route for an alert, or ``None`` if unmapped."""

    meta = metadata or {}
    explicit = sanitize_action_path(meta.get("action_path"))
    if explicit is not None:
        if portal_recipient and not explicit.startswith("/portal"):
            pass
        elif not portal_recipient and explicit.startswith("/portal"):
            pass
        else:
            return explicit

    m_id = _valid_uuid(matter_id)
    d_id = _valid_uuid(ip_docket_id)
    src_type = (source_type or "").strip().lower()
    ev_type = (event_type or "").strip().lower()
    src_uuid = _valid_uuid(source_id)
    if src_uuid is None and isinstance(source_id, str) and ":" in source_id:
        src_uuid = _valid_uuid(source_id.split(":", 1)[0])

    if portal_recipient:
        if src_type == "portal_publication":
            target_docket = d_id or _valid_uuid(meta.get("docket_id"))
            return f"/portal/ip/{target_docket}" if target_docket else "/portal"
        if src_type in {"outside_counsel_task", "matter_invoice"} and (
            ev_type.startswith("oc_") or src_type == "outside_counsel_task"
        ):
            return f"/portal/oc/matters/{m_id}" if m_id else "/portal"
        if m_id:
            return f"/portal/matters/{m_id}"
        return "/portal"

    if src_type in {"hearing_reminder", "matter_hearing"} or ev_type in {
        "hearing_upcoming",
        "hearing_rescheduled",
        "hearing_cancelled",
        "hearing_adjourned",
    }:
        if d_id:
            return f"/app/ip?docket={d_id}"
        if m_id:
            return f"/app/matters/{m_id}/hearings"
        return "/app/hearings"

    if src_type in {"official_cause_list", "display_board_alert", "cause_list_digest"}:
        iso_date = _extract_iso_date(source_id=source_id, metadata=meta)
        court = str(meta.get("court_name") or "").strip()[:80]
        if iso_date and court:
            return sanitize_action_path(
                f"/app/cause-list?date={iso_date}&court={quote(court, safe='')}"
            ) or f"/app/cause-list?date={iso_date}"
        if iso_date:
            return f"/app/cause-list?date={iso_date}"
        if m_id:
            return f"/app/matters/{m_id}/hearings"
        return "/app/cause-list"

    if src_type == "matter_task" or ev_type.startswith("task_"):
        task_id = _valid_uuid(meta.get("task_id")) or src_uuid
        if m_id and task_id:
            return f"/app/matters/{m_id}/tasks?task={task_id}"
        if m_id:
            return f"/app/matters/{m_id}/tasks"
        return "/app/today"

    if src_type == "matter_deadline" or ev_type.startswith("deadline_"):
        deadline_id = _valid_uuid(meta.get("deadline_id")) or src_uuid
        if m_id and deadline_id:
            return f"/app/matters/{m_id}/tasks?deadline={deadline_id}"
        if m_id:
            return f"/app/matters/{m_id}/tasks"
        return "/app/today"

    if src_type in {"matter_attachment", "document_processing"} or ev_type in {
        "new_order_uploaded",
        "document_processing_failed",
    }:
        return f"/app/matters/{m_id}/documents" if m_id else "/app/documents"

    if src_type == "matter_draft" or ev_type.startswith("draft_"):
        draft_id = _valid_uuid(meta.get("draft_id")) or src_uuid
        if m_id and draft_id:
            return f"/app/matters/{m_id}/drafts/{draft_id}"
        if m_id:
            return f"/app/matters/{m_id}/drafts"
        return "/app/drafting"

    if src_type in {"tracked_case_update", "tracked_case_provider_operation"} or ev_type.startswith(
        "case_tracking."
    ):
        if ev_type in {"case_tracking.new_order", "case_tracking.new_judgment"} and m_id:
            return f"/app/matters/{m_id}/documents"
        if ev_type == "case_tracking.hearing_updated" and m_id:
            return f"/app/matters/{m_id}/hearings"
        return f"/app/matters/{m_id}" if m_id else "/app/case-tracking"

    if src_type == "matter_stay" or ev_type == "stay_status_changed":
        return f"/app/matters/{m_id}" if m_id else "/app/matters"

    if src_type == "matter_invoice":
        if ev_type.startswith("oc_") and m_id:
            return f"/app/matters/{m_id}/outside-counsel"
        return f"/app/matters/{m_id}/billing" if m_id else "/app/admin/matter-billing"

    if src_type == "outside_counsel_task":
        return f"/app/matters/{m_id}/outside-counsel" if m_id else "/app/outside-counsel"

    if src_type == "company_notice" or ev_type.startswith("notice_"):
        if m_id:
            return f"/app/matters/{m_id}/notices"
        notice_id = _valid_uuid(meta.get("notice_id")) or src_uuid
        return f"/app/notices?find={notice_id}" if notice_id else "/app/notices"

    if src_type in {"contract", "contract_obligation"} or ev_type.startswith("contract_"):
        contract_id = _valid_uuid(meta.get("contract_id")) or src_uuid
        return f"/app/contracts/{contract_id}" if contract_id else "/app/contracts"

    if src_type in {"client_conflict_check", "client_kyc"} or ev_type.startswith("conflict_"):
        if m_id:
            return f"/app/matters/{m_id}"
        client_id = _valid_uuid(meta.get("client_id")) or src_uuid
        return f"/app/clients/{client_id}" if client_id else "/app/clients"

    if src_type == "matter_intake" or ev_type.startswith("intake_"):
        return "/app/intake"

    if src_type in {
        "ip_portfolio_renewal_occurrence",
        "ip_trademark_particular_version",
        "ip_renewal_term",
    }:
        return f"/app/ip?docket={d_id}" if d_id else "/app/ip/renewals"

    if src_type in {"ip_deadline", "ip_rule_version"}:
        if d_id:
            return f"/app/ip?docket={d_id}"
        if m_id:
            return f"/app/matters/{m_id}"
        return "/app/ip/docket"

    if src_type == "ip_watch_hit":
        return f"/app/ip?docket={d_id}" if d_id else "/app/ip/watch"

    if src_type == "ip_foreign_associate_instruction":
        return f"/app/ip/foreign-associates?docket={d_id}" if d_id else "/app/ip/foreign-associates"

    if src_type in {"billing_wallet", "saas_billing"} or ev_type.startswith(
        ("wallet_", "billing_", "subscription_")
    ):
        invoice_id = _valid_uuid(meta.get("invoice_id"))
        if invoice_id:
            return f"/app/admin/billing?pay_invoice={invoice_id}"
        billing_action = str(meta.get("billing_action") or "").strip().lower()
        if billing_action == "topup":
            return "/app/admin/billing?action=topup"
        if billing_action == "mandate":
            return "/app/admin/billing?section=mandate"
        if billing_action == "invoices":
            return "/app/admin/billing?section=invoices"
        return "/app/admin/billing"

    if (
        src_type in {"team_membership", "team_matter_bulk", "team_matter_grant"}
        or ev_type.startswith("team.")
    ):
        return f"/app/matters/{m_id}" if m_id else "/app/admin/teams"

    if src_type in {"matter_compliance_item", "matter_compliance_extraction_run"}:
        return f"/app/matters/{m_id}/tasks" if m_id else "/app/today"

    if src_type == "data_operation_approval":
        return "/app/admin/data-governance"

    if src_type == "legal_hold":
        return "/app/admin/data-governance/holds"

    if src_type == "matter_import":
        return "/app/matters/imports"

    if src_type == "legal_update_alert":
        return "/app/statutes"

    if src_type in {"self_service_test", "self_service_phone_test"}:
        return "/app/notification-preferences"

    if m_id:
        return f"/app/matters/{m_id}"
    if d_id:
        return f"/app/ip?docket={d_id}"
    return None


def build_public_action_url(action_path: str | None) -> str | None:
    """Build the full public HTTPS link for an alert action path."""

    safe = sanitize_action_path(action_path)
    if safe is None:
        return None
    base = str(get_settings().public_app_url).rstrip("/")
    return f"{base}{safe}"


def whatsapp_button_url_suffix(action_path: str | None) -> str | None:
    """Return the path suffix (without leading ``/``) for dynamic WhatsApp URL buttons."""

    safe = sanitize_action_path(action_path)
    if safe is None:
        return None
    return safe.lstrip("/")
