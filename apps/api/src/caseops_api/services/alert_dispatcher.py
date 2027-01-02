"""Cost-aware multi-channel alert dispatcher and critical deadline/notice sweeper.

Channels are strictly tiered so paid per-message channels (WhatsApp/SMS) fire
only for super-critical courtroom, statutory deadline, court-order, and stay
events, while high-priority operational flows use In-App + Email and routine
updates stay In-App only. Every emitted alert carries a canonical ``action_path``
that opens the native CaseOps app when installed or CaseOps Web otherwise.
"""

from __future__ import annotations

import logging
from collections.abc import Iterable
from datetime import UTC, datetime, timedelta
from typing import Literal

from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from caseops_api.db.models import (
    Company,
    CompanyMembership,
    CompanyNotice,
    IpDocketRecord,
    Matter,
    MatterAccessGrant,
    MatterDeadline,
    NotificationDeliveryChannel,
    NotificationDeliveryIntent,
    TenantNotificationPreference,
    UserNotificationPreference,
)
from caseops_api.services.display_dates import format_display_date
from caseops_api.services.notification_delivery import (
    enqueue_notification_delivery_intent,
    process_notification_delivery_intent,
)
from caseops_api.services.notification_links import (
    resolve_notification_action_path,
    sanitize_action_path,
)
from caseops_api.services.phone_notifications import phone_admission
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import company_today

logger = logging.getLogger(__name__)

AlertTier = Literal["super_critical", "high_priority", "in_app_only"]

_OPERATIONAL_MATTER_STATUSES = ("intake", "active", "on_hold")
_CLOSED_DEADLINE_STATUSES = ("completed", "cancelled", "closed", "done", "waived")
_CLOSED_NOTICE_STATUSES = ("closed", "resolved", "replied", "archived", "cancelled")


def enabled_tenant_channels(session: Session, *, company_id: str) -> set[str]:
    pref = session.scalar(
        select(TenantNotificationPreference).where(
            TenantNotificationPreference.company_id == company_id
        )
    )
    if pref is None or not isinstance(pref.channels_json, dict):
        return {
            NotificationDeliveryChannel.IN_APP.value,
            NotificationDeliveryChannel.EMAIL.value,
        }
    return {
        str(ch).strip().lower()
        for ch, enabled in pref.channels_json.items()
        if enabled is True
    }


_CATEGORY_ALIASES: dict[str, str] = {
    "hearings": "hearing_updates",
    "hearing": "hearing_updates",
    "cause_lists": "hearing_updates",
    "cause_list": "hearing_updates",
    "deadlines": "compliance_deadlines",
    "deadline": "compliance_deadlines",
    "notices": "compliance_deadlines",
    "notice": "compliance_deadlines",
    "compliance": "compliance_deadlines",
    "ip_deadlines": "compliance_deadlines",
    "court_orders": "tracked_case_changes",
    "court_updates": "tracked_case_changes",
    "case_tracking": "tracked_case_changes",
    "stay_orders": "tracked_case_changes",
    "billing": "billing_credit_warnings",
    "wallet": "billing_credit_warnings",
    "invoices": "billing_credit_warnings",
    "connectors": "connector_failures",
    "documents": "document_processing_failures",
    "providers": "provider_operation_failures",
}


def _category_keys(category: str | None) -> tuple[str, ...]:
    if not category:
        return ()
    cleaned = category.strip().lower()
    if not cleaned:
        return ()
    canonical = _CATEGORY_ALIASES.get(cleaned, cleaned)
    return (cleaned,) if canonical == cleaned else (cleaned, canonical)


def _tenant_category_allowed(
    pref: TenantNotificationPreference | None,
    *,
    category: str | None = None,
) -> bool:
    if pref is None or not category or not isinstance(pref.event_categories_json, dict):
        return True
    for key in _category_keys(category):
        if pref.event_categories_json.get(key) is False:
            return False
    return True


def _user_channel_allowed(
    pref: UserNotificationPreference | None,
    *,
    channel: str,
    category: str | None = None,
) -> bool:
    if pref is None:
        return True
    keys = _category_keys(category)
    if keys:
        if isinstance(pref.opt_out_categories_json, list):
            opt_outs = {str(item).strip().lower() for item in pref.opt_out_categories_json}
            if any(key in opt_outs for key in keys):
                return False
        if isinstance(pref.event_categories_json, dict):
            if any(pref.event_categories_json.get(key) is False for key in keys):
                return False
    if isinstance(pref.channels_json, dict) and channel in pref.channels_json:
        return bool(pref.channels_json[channel])
    return True


def resolve_matter_alert_recipients(
    session: Session,
    *,
    company_id: str,
    matter: Matter,
    exclude_membership_id: str | None = None,
    fallback_membership_id: str | None = None,
    max_recipients: int = 15,
) -> list[CompanyMembership]:
    """Return active memberships associated with ``matter`` (owner, assignee, grants)."""

    candidate_ids: list[str] = []
    for mid in (matter.responsible_lawyer_membership_id, matter.assignee_membership_id):
        if mid and mid not in candidate_ids:
            candidate_ids.append(mid)
    grant_ids = list(
        session.scalars(
            select(MatterAccessGrant.membership_id).where(
                MatterAccessGrant.company_id == company_id,
                MatterAccessGrant.matter_id == matter.id,
            )
        ).all()
    )
    for mid in grant_ids:
        if mid and mid not in candidate_ids:
            candidate_ids.append(mid)
    if not candidate_ids and fallback_membership_id:
        candidate_ids.append(fallback_membership_id)
    if exclude_membership_id:
        candidate_ids = [mid for mid in candidate_ids if mid != exclude_membership_id]
    if not candidate_ids:
        return []
    rows = list(
        session.scalars(
            select(CompanyMembership)
            .options(selectinload(CompanyMembership.user))
            .where(
                CompanyMembership.company_id == company_id,
                CompanyMembership.id.in_(candidate_ids[: max_recipients * 2]),
                CompanyMembership.is_active.is_(True),
            )
            .order_by(CompanyMembership.created_at.asc(), CompanyMembership.id.asc())
        ).all()
    )
    return [m for m in rows if m.user is not None and m.user.is_active][:max_recipients]


def resolve_workspace_admin_recipients(
    session: Session,
    *,
    company_id: str,
    roles: tuple[str, ...] = ("owner", "admin", "partner"),
    exclude_membership_id: str | None = None,
    max_recipients: int = 15,
) -> list[CompanyMembership]:
    """Return active workspace decision-makers matching ``roles``."""

    rows = list(
        session.scalars(
            select(CompanyMembership)
            .options(selectinload(CompanyMembership.user))
            .where(
                CompanyMembership.company_id == company_id,
                CompanyMembership.is_active.is_(True),
                CompanyMembership.role.in_(roles),
            )
            .order_by(CompanyMembership.created_at.asc(), CompanyMembership.id.asc())
            .limit(max_recipients * 2)
        ).all()
    )
    filtered = [
        m
        for m in rows
        if m.user is not None
        and m.user.is_active
        and (exclude_membership_id is None or m.id != exclude_membership_id)
    ]
    return filtered[:max_recipients]


def emit_workspace_alert(
    session: Session,
    *,
    context: SessionContext,
    recipient_memberships: Iterable[CompanyMembership],
    tier: AlertTier,
    event_type: str,
    source_type: str,
    source_id: str,
    title: str,
    body: str,
    action_path: str | None = None,
    matter: Matter | None = None,
    ip_docket: IpDocketRecord | None = None,
    category: str | None = None,
    deliver_in_app_immediately: bool = True,
    scheduled_for: datetime | None = None,
) -> list[NotificationDeliveryIntent]:
    """Enqueue cost-tiered, preference-aware alerts with canonical deep links."""

    recipients: list[CompanyMembership] = []
    seen_ids: set[str] = set()
    for m in recipient_memberships:
        if (
            m is not None
            and m.id not in seen_ids
            and m.company_id == context.company.id
            and m.is_active
            and m.user is not None
            and m.user.is_active
        ):
            seen_ids.add(m.id)
            recipients.append(m)
    if not recipients:
        return []

    tenant_pref = session.scalar(
        select(TenantNotificationPreference).where(
            TenantNotificationPreference.company_id == context.company.id
        )
    )
    if not _tenant_category_allowed(tenant_pref, category=category):
        return []
    tenant_channels = enabled_tenant_channels(session, company_id=context.company.id)
    prefs_by_member = {
        pref.membership_id: pref
        for pref in session.scalars(
            select(UserNotificationPreference).where(
                UserNotificationPreference.company_id == context.company.id,
                UserNotificationPreference.membership_id.in_(list(seen_ids)),
            )
        ).all()
    }
    resolved_action = sanitize_action_path(action_path) or resolve_notification_action_path(
        source_type=source_type,
        event_type=event_type,
        matter_id=matter.id if matter is not None else None,
        ip_docket_id=ip_docket.id if ip_docket is not None else None,
        source_id=source_id,
    )
    now_utc = scheduled_for or datetime.now(UTC)
    created: list[NotificationDeliveryIntent] = []

    if matter is not None and matter in session.dirty:
        session.flush()

    for membership in recipients:
        user_pref = prefs_by_member.get(membership.id)
        channels_to_send: list[str] = []
        if NotificationDeliveryChannel.IN_APP.value in tenant_channels and _user_channel_allowed(
            user_pref, channel=NotificationDeliveryChannel.IN_APP.value, category=category
        ):
            channels_to_send.append(NotificationDeliveryChannel.IN_APP.value)

        if tier in {"super_critical", "high_priority"}:
            if NotificationDeliveryChannel.EMAIL.value in tenant_channels and _user_channel_allowed(
                user_pref, channel=NotificationDeliveryChannel.EMAIL.value, category=category
            ):
                channels_to_send.append(NotificationDeliveryChannel.EMAIL.value)

        if tier == "super_critical":
            for phone_ch in (
                NotificationDeliveryChannel.WHATSAPP.value,
                NotificationDeliveryChannel.SMS.value,
            ):
                if phone_ch in tenant_channels and _user_channel_allowed(
                    user_pref, channel=phone_ch, category=category
                ):
                    admission = phone_admission(
                        session,
                        company_id=context.company.id,
                        membership_id=membership.id,
                        channel=phone_ch,
                    )
                    if admission.allowed:
                        channels_to_send.append(phone_ch)

        for channel in channels_to_send:
            intent = enqueue_notification_delivery_intent(
                session,
                context=context,
                recipient_membership=membership,
                channel=channel,
                event_type=event_type,
                source_type=source_type,
                source_id=source_id,
                matter=matter,
                ip_docket=ip_docket,
                title=title[:200],
                body=body[:480],
                scheduled_for=now_utc,
                critical=(tier == "super_critical"),
                confidentiality_mode="minimal",
                action_path=resolved_action,
            )
            if intent is not None:
                created.append(intent)
                if (
                    deliver_in_app_immediately
                    and channel == NotificationDeliveryChannel.IN_APP.value
                    and intent.status != "delivered"
                ):
                    process_notification_delivery_intent(
                        session,
                        intent_id=intent.id,
                        company_id=context.company.id,
                        context=context,
                    )
    return created


def sweep_critical_deadlines_and_notices(
    session: Session,
    *,
    limit: int = 100,
) -> dict[str, int]:
    """Sweep due/overdue Matter deadlines and received legal notices into durable alerts."""

    report = {
        "deadlines_examined": 0,
        "deadline_intents_enqueued": 0,
        "notices_examined": 0,
        "notice_intents_enqueued": 0,
    }
    companies = list(
        session.scalars(
            select(Company)
            .where(Company.is_active.is_(True))
            .order_by(Company.created_at.asc())
            .limit(max(1, min(limit, 200)))
        ).all()
    )
    for company in companies:
        today = company_today(company)
        today_iso = today.isoformat()
        deadline_horizon = today + timedelta(days=1)
        notice_horizon = today + timedelta(days=2)

        admin_recipients = resolve_workspace_admin_recipients(
            session, company_id=company.id, max_recipients=5
        )
        if not admin_recipients:
            continue
        trigger_ctx = SessionContext(
            company=company,
            membership=admin_recipients[0],
            user=admin_recipients[0].user,
        )

        # 1. Super-critical Matter deadlines & limitation dates (due <= 24h or overdue).
        deadlines = list(
            session.scalars(
                select(MatterDeadline)
                .join(
                    Matter,
                    (Matter.id == MatterDeadline.matter_id)
                    & (Matter.company_id == company.id),
                )
                .where(
                    MatterDeadline.company_id == company.id,
                    Matter.is_active.is_(True),
                    Matter.status.in_(_OPERATIONAL_MATTER_STATUSES),
                    MatterDeadline.due_on <= deadline_horizon,
                    or_(
                        MatterDeadline.status.is_(None),
                        MatterDeadline.status.not_in(_CLOSED_DEADLINE_STATUSES),
                    ),
                )
                .order_by(MatterDeadline.due_on.asc(), MatterDeadline.id.asc())
                .limit(limit)
            ).all()
        )
        for dl in deadlines:
            report["deadlines_examined"] += 1
            matter = session.get(Matter, dl.matter_id)
            if matter is None or not matter.is_active:
                continue
            is_overdue = dl.due_on < today
            ev_type = "deadline_overdue" if is_overdue else "deadline_due"
            prefix = "OVERDUE deadline" if is_overdue else "Upcoming deadline"
            dl_title = (dl.title or "Matter deadline").strip()[:120]
            recipients = resolve_matter_alert_recipients(
                session,
                company_id=company.id,
                matter=matter,
                fallback_membership_id=admin_recipients[0].id,
            )
            if dl.assignee_membership_id and all(
                r.id != dl.assignee_membership_id for r in recipients
            ):
                assignee = session.scalar(
                    select(CompanyMembership)
                    .options(selectinload(CompanyMembership.user))
                    .where(
                        CompanyMembership.id == dl.assignee_membership_id,
                        CompanyMembership.company_id == company.id,
                        CompanyMembership.is_active.is_(True),
                    )
                )
                if assignee is not None and assignee.user is not None and assignee.user.is_active:
                    recipients.insert(0, assignee)
            intents = emit_workspace_alert(
                session,
                context=trigger_ctx,
                recipient_memberships=recipients,
                tier="super_critical",
                event_type=ev_type,
                source_type="matter_deadline",
                source_id=f"{dl.id}:{today_iso}:{ev_type}",
                matter=matter,
                title=f"{prefix}: {dl_title}",
                body=(
                    f"{matter.matter_code} — {dl_title} due {format_display_date(dl.due_on)}."
                ),
                action_path=f"/app/matters/{matter.id}/tasks?deadline={dl.id}",
                category="deadlines",
                deliver_in_app_immediately=True,
            )
            report["deadline_intents_enqueued"] += len(intents)

        # 2. High-priority received legal notices (reply due <= 48h or overdue).
        from sqlalchemy import func

        notices = list(
            session.scalars(
                select(CompanyNotice)
                .where(
                    CompanyNotice.company_id == company.id,
                    CompanyNotice.reply_sent.is_(False),
                    CompanyNotice.reply_due_on.is_not(None),
                    CompanyNotice.reply_due_on <= notice_horizon,
                    func.lower(CompanyNotice.status).not_in(_CLOSED_NOTICE_STATUSES),
                )
                .order_by(CompanyNotice.reply_due_on.asc(), CompanyNotice.id.asc())
                .limit(limit)
            ).all()
        )
        for notice in notices:
            if notice.reply_due_on is None:
                continue
            report["notices_examined"] += 1
            is_overdue = notice.reply_due_on < today
            ev_type = "notice_reply_overdue" if is_overdue else "notice_reply_due"
            prefix = "OVERDUE notice reply" if is_overdue else "Notice reply due"
            n_title = (notice.subject or "Legal notice").strip()[:120]
            recipients = list(admin_recipients)
            if notice.owner_membership_id and all(
                r.id != notice.owner_membership_id for r in recipients
            ):
                owner = session.scalar(
                    select(CompanyMembership)
                    .options(selectinload(CompanyMembership.user))
                    .where(
                        CompanyMembership.id == notice.owner_membership_id,
                        CompanyMembership.company_id == company.id,
                        CompanyMembership.is_active.is_(True),
                    )
                )
                if owner is not None and owner.user is not None and owner.user.is_active:
                    recipients.insert(0, owner)
            intents = emit_workspace_alert(
                session,
                context=trigger_ctx,
                recipient_memberships=recipients,
                tier="high_priority",
                event_type=ev_type,
                source_type="company_notice",
                source_id=f"{notice.id}:{today_iso}:{ev_type}",
                matter=None,
                title=f"{prefix}: {n_title}",
                body=f"Reply due {format_display_date(notice.reply_due_on)} for {n_title}.",
                action_path=f"/app/notices?find={notice.id}",
                category="notices",
                deliver_in_app_immediately=True,
            )
            report["notice_intents_enqueued"] += len(intents)

    session.commit()
    return report
