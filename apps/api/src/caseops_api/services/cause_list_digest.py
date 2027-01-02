"""Consolidated twice-daily Firm Cause-List Board email digest (07:30 & 20:30 IST).

Builds a grouped board (Court -> Courtroom -> Item #) combining verified official
cause-list matches and active workspace hearings for either:
- ``morning`` slot (07:30 IST): today's final cause-list board
- ``evening`` slot (20:30 IST): next working day's cause-list board (skipping Sunday)

Privacy & delivery guarantees:
- Contains ONLY public court-published listing coordinates (Court, Courtroom,
  Item #, List Type, Case #, Matter Code, Cause Title) — zero privileged notes.
- Enforces SendGrid external-delivery readiness, tenant email preference,
  per-recipient suppression checks, and idempotency via ``ExternalProviderCache``
  so re-runs never double-email a recipient for the same ``(company, date, slot)``.
- Skips companies with zero listed matters on the target date (zero spam).
"""

from __future__ import annotations

import logging
import re
from datetime import UTC, date, datetime, timedelta, timezone
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuditActorType,
    AuditResult,
    Company,
    CompanyMembership,
    Matter,
    MatterHearing,
    MatterHearingStatus,
    NotificationDeliveryChannel,
)
from caseops_api.schemas.cause_lists import (
    CauseListDigestCourtGroup,
    CauseListDigestEntryRecord,
    CauseListDigestPreviewResponse,
)
from caseops_api.services.audit import record_audit
from caseops_api.services.cause_list_notifications import _enabled_tenant_channels
from caseops_api.services.email_suppression import is_suppressed
from caseops_api.services.external_provider_cache import (
    get_cached_json,
    make_cache_key,
    upsert_cached_json,
)
from caseops_api.services.matter_access import visible_matters_filter
from caseops_api.services.official_cause_lists import (
    load_latest_official_matches_for_rows,
    official_entry_effective_values,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import DEFAULT_TENANT_TIMEZONE, tenant_today

logger = logging.getLogger(__name__)

DIGEST_CACHE_PROVIDER = "causelist-digest"
DIGEST_CACHE_RESOURCE = "sent_receipt"
DIGEST_DEDUP_TTL_SECONDS = 72 * 3600
_ITEM_NUM_RE = re.compile(r"(\d+)")


def resolve_digest_slot_and_date(
    *,
    slot: Literal["auto", "morning", "evening"] = "auto",
    target_date: date | None = None,
    now: datetime | None = None,
) -> tuple[Literal["morning", "evening"], date]:
    ist = timezone(timedelta(hours=5, minutes=30))
    local_now = (now or datetime.now(UTC)).astimezone(ist)
    resolved_slot: Literal["morning", "evening"]
    if slot in ("morning", "evening"):
        resolved_slot = slot
    else:
        resolved_slot = "evening" if local_now.hour >= 14 else "morning"

    if target_date is not None:
        return resolved_slot, target_date

    today_ist = local_now.date() if now is not None else tenant_today(DEFAULT_TENANT_TIMEZONE)
    if resolved_slot == "morning":
        return resolved_slot, today_ist

    next_day = today_ist + timedelta(days=1)
    if next_day.weekday() == 6:  # Skip Sunday -> Monday board
        next_day = next_day + timedelta(days=1)
    return resolved_slot, next_day


def _item_sort_key(entry: CauseListDigestEntryRecord) -> tuple[str, int, str, str]:
    court_room = (entry.court_number or "ZZZ").strip().upper()
    m = _ITEM_NUM_RE.search(entry.item_number or "")
    item_num = int(m.group(1)) if m else 999_999
    return (court_room, item_num, entry.item_number or "", entry.matter_code)


def build_firm_causelist_digest(
    session: Session,
    *,
    context: SessionContext,
    listing_date: date | None = None,
    slot: Literal["auto", "morning", "evening"] = "auto",
    now: datetime | None = None,
) -> CauseListDigestPreviewResponse:
    """Build grouped Cause-List Board digest for a workspace on ``listing_date``."""
    resolved_slot, target_date = resolve_digest_slot_and_date(
        slot=slot, target_date=listing_date, now=now
    )
    visible_matters = list(
        session.scalars(
            select(Matter).where(
                Matter.company_id == context.company.id,
                Matter.is_active.is_(True),
                Matter.status.in_(("intake", "active", "on_hold")),
                visible_matters_filter(session, context=context),
            )
        ).all()
    )
    matters_by_id = {m.id: m for m in visible_matters}
    matter_ids = set(matters_by_id)

    official_matches = load_latest_official_matches_for_rows(
        session,
        company_id=context.company.id,
        matter_ids=matter_ids,
        date_from=target_date,
        date_to=target_date,
    )

    hearings = (
        list(
            session.scalars(
                select(MatterHearing).where(
                    MatterHearing.company_id == context.company.id,
                    MatterHearing.matter_id.in_(list(matter_ids)),
                    MatterHearing.hearing_on == target_date,
                    MatterHearing.status != MatterHearingStatus.CANCELLED.value,
                    MatterHearing.cancelled_by_matter_disposal.is_(False),
                )
            ).all()
        )
        if matter_ids
        else []
    )
    hearing_by_matter = {h.matter_id: h for h in hearings}

    grouped_map: dict[str, list[CauseListDigestEntryRecord]] = {}
    seen_matters: set[str] = set()

    # 1. Official cause-list verified matches take precedence.
    for (mid, _dt), (snap, entry) in official_matches.items():
        matter = matters_by_id.get(mid)
        if matter is None:
            continue
        seen_matters.add(mid)
        eff_item, eff_court, eff_judge, _, _ = official_entry_effective_values(entry)
        court_label = (snap.court_name or matter.court_name or "Court").strip()
        rec = CauseListDigestEntryRecord(
            matter_id=matter.id,
            matter_code=matter.matter_code,
            case_number=(entry.case_number or matter.case_number or "TBD").strip(),
            case_title=(entry.case_title or entry.case_number or matter.matter_code).strip()[:240],
            court_number=eff_court,
            item_number=eff_item,
            judge_name=eff_judge,
            list_type=snap.list_type,
            source="official_cause_list",
        )
        grouped_map.setdefault(court_label, []).append(rec)

    # 2. Scheduled workspace hearings not yet matched on an official PDF/API board.
    for mid, hearing in hearing_by_matter.items():
        if mid in seen_matters:
            continue
        matter = matters_by_id.get(mid)
        if matter is None:
            continue
        seen_matters.add(mid)
        court_label = (hearing.forum_name or matter.court_name or "Court").strip()
        rec = CauseListDigestEntryRecord(
            matter_id=matter.id,
            matter_code=matter.matter_code,
            case_number=(matter.case_number or "TBD").strip(),
            case_title=(matter.case_number or matter.matter_code).strip()[:240],
            court_number=hearing.court_number or matter.court_forum_number,
            item_number=hearing.item_number or matter.item_number,
            judge_name=hearing.judge_name or matter.judge_name,
            list_type="scheduled",
            source="hearing",
        )
        grouped_map.setdefault(court_label, []).append(rec)

    groups: list[CauseListDigestCourtGroup] = []
    for court_label in sorted(grouped_map):
        entries = sorted(grouped_map[court_label], key=_item_sort_key)
        groups.append(CauseListDigestCourtGroup(court_name=court_label, entries=entries))

    total_matters = sum(len(g.entries) for g in groups)
    slot_label = "Morning Final Board" if resolved_slot == "morning" else "Next-Day Cause List"
    date_display = target_date.strftime("%d %b %Y (%a)")
    subject = (
        f"CaseOps {slot_label} — {date_display} ({total_matters} matter"
        f"{'' if total_matters == 1 else 's'})"
    )[:200]

    lines: list[str] = [
        f"{context.company.name} — {slot_label}",
        f"Date: {date_display}",
        f"Total Listed Matters: {total_matters}",
        "",
    ]
    if not groups:
        lines.append("No matters are listed on the cause list or hearing calendar for this date.")
    else:
        for group in groups:
            lines.append(f"=== {group.court_name} ({len(group.entries)}) ===")
            for item in group.entries:
                coords = []
                if item.court_number:
                    coords.append(f"Court {item.court_number}")
                if item.item_number:
                    coords.append(f"Item {item.item_number}")
                if item.list_type and item.list_type != "daily":
                    coords.append(item.list_type.title())
                coord_str = " · ".join(coords) if coords else "Court/Item TBD"
                lines.append(
                    f"  - [{coord_str}] {item.matter_code} | {item.case_number} | {item.case_title}"
                )
            lines.append("")
    from caseops_api.services.notification_links import build_public_action_url

    board_url = (
        build_public_action_url(f"/app/cause-list?date={target_date.isoformat()}")
        or "https://caseops.ai/app/cause-list"
    )
    lines.append(f"Open live board & display tracker: {board_url}")

    return CauseListDigestPreviewResponse(
        listing_date=target_date,
        slot=resolved_slot,
        company_name=context.company.name,
        total_matters=total_matters,
        subject=subject,
        plain_text_body="\n".join(lines),
        groups=groups,
    )


def dispatch_firm_causelist_digests(
    session: Session,
    *,
    slot: Literal["auto", "morning", "evening"] = "auto",
    target_date: date | None = None,
    mode: Literal["auto", "dry_run", "live"] = "auto",
    max_companies: int = 100,
    send_fn=None,
) -> dict[str, object]:
    """Send consolidated twice-daily Firm Cause-List Board emails across active companies."""
    from caseops_api.services.sendgrid_transport import _send_via_sendgrid

    settings = get_settings()
    resolved_slot, listing_date = resolve_digest_slot_and_date(
        slot=slot, target_date=target_date
    )
    report: dict[str, object] = {
        "mode": mode,
        "slot": resolved_slot,
        "listing_date": listing_date.isoformat(),
        "companies_examined": 0,
        "companies_with_matters": 0,
        "emails_sent": 0,
        "emails_skipped_dedup": 0,
        "emails_skipped_suppressed": 0,
        "emails_failed": 0,
        "status": "ok",
    }

    email_ready = bool(
        settings.notification_external_delivery_enabled
        and settings.notification_external_delivery_provider == "sendgrid"
        and settings.sendgrid_api_key
        and settings.sendgrid_sender_email
    )
    if mode == "auto" and not email_ready and send_fn is None:
        report["status"] = "provider_disabled"
        return report

    sender = send_fn or _send_via_sendgrid
    companies = list(
        session.scalars(
            select(Company)
            .where(Company.is_active.is_(True))
            .order_by(Company.created_at.asc())
            .limit(max(1, min(max_companies, 500)))
        ).all()
    )

    for company in companies:
        report["companies_examined"] = int(report["companies_examined"]) + 1
        channels = _enabled_tenant_channels(session, company_id=company.id)
        if NotificationDeliveryChannel.EMAIL.value not in channels:
            continue

        memberships = list(
            session.scalars(
                select(CompanyMembership)
                .options(joinedload(CompanyMembership.user))
                .where(
                    CompanyMembership.company_id == company.id,
                    CompanyMembership.is_active.is_(True),
                )
                .order_by(CompanyMembership.created_at.asc())
            ).all()
        )
        active_memberships = [
            m
            for m in memberships
            if m.user is not None and m.user.is_active and (m.user.email or "").strip()
        ]
        if not active_memberships:
            continue

        actor = next(
            (
                m
                for m in active_memberships
                if (m.role or "").strip().lower() in {"owner", "admin", "partner"}
            ),
            active_memberships[0],
        )
        context = SessionContext(company=company, user=actor.user, membership=actor)
        digest = build_firm_causelist_digest(
            session,
            context=context,
            listing_date=listing_date,
            slot=resolved_slot,
        )
        if digest.total_matters == 0:
            continue
        report["companies_with_matters"] = int(report["companies_with_matters"]) + 1
        if mode == "dry_run":
            continue

        from caseops_api.db.models import UserNotificationPreference
        from caseops_api.services.alert_dispatcher import _user_channel_allowed

        user_prefs_by_member = {
            pref.membership_id: pref
            for pref in session.scalars(
                select(UserNotificationPreference).where(
                    UserNotificationPreference.company_id == company.id,
                    UserNotificationPreference.membership_id.in_(
                        [m.id for m in active_memberships]
                    ),
                )
            ).all()
        }

        import inspect

        try:
            sender_params = inspect.signature(sender).parameters
            accepts_body_html = (
                "body_html" in sender_params
                or any(p.kind == inspect.Parameter.VAR_KEYWORD for p in sender_params.values())
            )
        except (TypeError, ValueError):
            accepts_body_html = False

        for membership in active_memberships:
            user_pref = user_prefs_by_member.get(membership.id)
            if not _user_channel_allowed(
                user_pref,
                channel=NotificationDeliveryChannel.EMAIL.value,
                category="hearing_updates",
            ):
                continue

            # Build recipient-scoped digest honoring ethical walls / ACL visibility!
            recipient_ctx = SessionContext(
                company=company,
                user=membership.user,
                membership=membership,
            )
            member_digest = (
                digest
                if membership.id == actor.id
                else build_firm_causelist_digest(
                    session,
                    context=recipient_ctx,
                    listing_date=listing_date,
                    slot=resolved_slot,
                )
            )
            if member_digest.total_matters == 0:
                continue

            to_email = str(membership.user.email).strip().lower()
            if is_suppressed(session, company_id=company.id, recipient_email=to_email) is not None:
                report["emails_skipped_suppressed"] = int(report["emails_skipped_suppressed"]) + 1
                continue

            dedup_key = make_cache_key(
                company.id, listing_date.isoformat(), resolved_slot, to_email
            )
            if (
                get_cached_json(
                    session,
                    provider=DIGEST_CACHE_PROVIDER,
                    resource_kind=DIGEST_CACHE_RESOURCE,
                    cache_key=dedup_key,
                )
                is not None
            ):
                report["emails_skipped_dedup"] = int(report["emails_skipped_dedup"]) + 1
                continue

            from caseops_api.services.email_branding import (
                EmailDigestItem,
                render_branded_email_html,
            )
            from caseops_api.services.notification_delivery import (
                maybe_notify_low_wallet_balance,
            )
            from caseops_api.services.notification_links import build_public_action_url
            from caseops_api.services.saas_wallet_and_invoicing import (
                charge_wallet_for_alert,
                refund_wallet_for_failed_usage,
            )

            _, wallet_allowed, charged_minor = charge_wallet_for_alert(
                session,
                company_id=company.id,
                channel="email",
                provider_key="sendgrid",
                event_type=f"cause_list_digest_{resolved_slot}",
                actor_membership_id=membership.id,
                reference_code=dedup_key[:64],
            )
            if not wallet_allowed:
                maybe_notify_low_wallet_balance(
                    session,
                    company_id=company.id,
                    blocked_channel="email",
                )
                session.commit()
                report["emails_skipped_wallet_balance"] = (
                    int(report.get("emails_skipped_wallet_balance", 0)) + 1
                )
                continue
            session.commit()

            digest_items: list[EmailDigestItem] = []
            for group in member_digest.groups:
                for entry in group.entries:
                    coords: list[str] = []
                    if entry.court_number:
                        coords.append(f"Court {entry.court_number}")
                    if entry.item_number:
                        coords.append(f"Item {entry.item_number}")
                    if entry.list_type and entry.list_type != "daily":
                        coords.append(entry.list_type.title())
                    meta_parts = [group.court_name]
                    if entry.judge_name:
                        meta_parts.append(entry.judge_name)
                    digest_items.append(
                        EmailDigestItem(
                            badge=" · ".join(coords) if coords else "Court/Item TBD",
                            title=f"{entry.matter_code} · {entry.case_number}",
                            subtitle=entry.case_title,
                            meta=" · ".join(meta_parts),
                            action_url=build_public_action_url(
                                f"/app/matters/{entry.matter_id}/hearings"
                            ),
                            action_label="Open",
                        )
                    )
            slot_label = (
                "Morning Final Board" if resolved_slot == "morning" else "Next-Day Cause List"
            )
            board_url = build_public_action_url(
                f"/app/cause-list?date={listing_date.isoformat()}"
            )
            member_html = render_branded_email_html(
                subject=member_digest.subject,
                badge=slot_label,
                tone="brand",
                heading=f"{slot_label} — {listing_date.strftime('%d %b %Y (%a)')}",
                paragraphs=[
                    f"{member_digest.total_matters} listed matter"
                    f"{'' if member_digest.total_matters == 1 else 's'} across "
                    f"{len(member_digest.groups)} court"
                    f"{'' if len(member_digest.groups) == 1 else 's'} for {company.name}.",
                ],
                items=digest_items,
                action_url=board_url,
                action_label="Open Live Cause-List Board",
                company_name=company.name,
                preferences_url=build_public_action_url("/app/notification-preferences"),
            )

            send_kwargs: dict[str, object] = {
                "to_email": to_email,
                "recipient_name": str(membership.user.full_name or "Counsel"),
                "subject": member_digest.subject,
                "body_text": member_digest.plain_text_body,
                "custom_args": {
                    "caseops_digest_slot": resolved_slot,
                    "caseops_digest_date": listing_date.isoformat(),
                },
            }
            if accepts_body_html:
                send_kwargs["body_html"] = member_html

            try:
                ok, provider_id, _err = sender(**send_kwargs)
            except Exception:  # noqa: BLE001 - isolate provider error per recipient
                ok, provider_id = False, None

            if ok:
                upsert_cached_json(
                    session,
                    provider=DIGEST_CACHE_PROVIDER,
                    resource_kind=DIGEST_CACHE_RESOURCE,
                    cache_key=dedup_key,
                    canonical_ref=f"{company.slug}:{listing_date.isoformat()}:{resolved_slot}",
                    payload={
                        "sent_at": datetime.now(UTC).isoformat(),
                        "provider_event_id": provider_id,
                        "total_matters": member_digest.total_matters,
                    },
                    ttl_seconds=DIGEST_DEDUP_TTL_SECONDS,
                )
                record_audit(
                    session,
                    company_id=company.id,
                    actor_type=AuditActorType.SYSTEM,
                    actor_label="causelist-digest",
                    action="official_cause_list.digest_sent",
                    target_type="company",
                    target_id=company.id,
                    result=AuditResult.SUCCESS,
                    metadata={
                        "listing_date": listing_date.isoformat(),
                        "slot": resolved_slot,
                        "total_matters": member_digest.total_matters,
                    },
                )
                if charged_minor > 0:
                    maybe_notify_low_wallet_balance(session, company_id=company.id)
                session.commit()
                report["emails_sent"] = int(report["emails_sent"]) + 1
            else:
                if charged_minor > 0:
                    refund_wallet_for_failed_usage(
                        session,
                        company_id=company.id,
                        amount_minor=charged_minor,
                        narration="Email Alert Delivery Refund (not accepted)",
                        category="email_alert",
                        feature_key="alert_notifications",
                        provider_key="sendgrid",
                        actor_membership_id=membership.id,
                        reference_code=f"{dedup_key[:56]}:refund",
                        metadata={
                            "channel": "email",
                            "event_type": f"cause_list_digest_{resolved_slot}",
                        },
                    )
                    session.commit()
                report["emails_failed"] = int(report["emails_failed"]) + 1

    if int(report["emails_failed"]) > 0:
        report["status"] = "completed_with_errors"
    return report
