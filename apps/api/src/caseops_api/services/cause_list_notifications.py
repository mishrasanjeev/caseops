"""Diff-based instant multi-channel customer notifications for official cause lists.

Compares newly ingested ``OfficialCauseListEntry`` rows against prior official
cause-list snapshots for the same ``(company_id, matter_id, listing_date)`` and
emits instant, deduplicated notifications only on real changes:

- ``cause_list_listed`` — matter newly listed on the court cause list
- ``cause_list_supplementary_added`` — matter added to a supplementary/urgent/revised list
- ``cause_list_item_changed`` — serial/item number shifted (old -> new)
- ``cause_list_courtroom_changed`` — courtroom number shifted (old -> new)
- ``cause_list_bench_changed`` — judge/bench shifted (old -> new)

Unchanged re-ingestions emit zero duplicate alerts. Every workspace recipient is
rechecked through CaseOps's canonical ``enqueue_notification_delivery_intent``
ACL + ethical-wall + lifecycle fences across:
1. In-App (``in_app``) — immediate receipt
2. Email (``email``) — SendGrid durable intent
3. WhatsApp & SMS (``whatsapp`` / ``sms``) — gated by 5-step ``phone_admission()``
   (kill switch, tenant preference, verified E.164 phone, un-withdrawn consent,
   template-only short variables so no privileged matter prose leaves the firm)
4. Optional Client Portal grants (``MatterPortalGrant`` verified non-revoked)
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from datetime import UTC, datetime

from sqlalchemy import desc, or_, select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    CompanyMembership,
    Matter,
    MatterAccessGrant,
    MatterPortalGrant,
    NotificationDeliveryChannel,
    OfficialCauseListEntry,
    OfficialCauseListSnapshot,
    PortalUser,
    TenantNotificationPreference,
)
from caseops_api.services.notification_delivery import (
    enqueue_notification_delivery_intent,
    process_notification_delivery_intent_by_id,
)
from caseops_api.services.phone_notifications import phone_admission
from caseops_api.services.session_context import SessionContext

SUPPLEMENTARY_LIST_TYPES = frozenset({"supplementary", "urgent", "revised"})


@dataclass(frozen=True, slots=True)
class CauseListChangeEvent:
    change_kind: str
    matter: Matter
    entry: OfficialCauseListEntry
    snapshot: OfficialCauseListSnapshot
    title: str
    body: str
    change_fingerprint: str
    previous_item_number: str | None = None
    previous_court_number: str | None = None
    previous_judge_name: str | None = None


@dataclass(slots=True)
class CauseListNotificationSummary:
    changes_detected: int = 0
    change_kinds: dict[str, int] = field(default_factory=dict)
    intents_enqueued: int = 0
    intents_dispatched: int = 0
    channel_counts: dict[str, int] = field(default_factory=dict)
    portal_intents_enqueued: int = 0
    queued_intent_ids: list[str] = field(default_factory=list)


def _clean_cmp(value: str | None) -> str:
    return " ".join((value or "").strip().lower().split())


def _fingerprint(*parts: object) -> str:
    raw = "|".join(str(p or "").strip().lower() for p in parts)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def diff_cause_list_entries(
    session: Session,
    *,
    company_id: str,
    snapshot: OfficialCauseListSnapshot,
    entries: list[OfficialCauseListEntry],
) -> list[CauseListChangeEvent]:
    """Return meaningful diff events between ``entries`` and prior snapshots."""
    matched_entries = [
        e for e in entries if e.match_status == "matched" and e.matter_id is not None
    ]
    if not matched_entries and not (snapshot.version_number > 1 and entries):
        return []

    matter_ids = list({e.matter_id for e in matched_entries if e.matter_id})
    matters_by_id = (
        {
            m.id: m
            for m in session.scalars(
                select(Matter).where(
                    Matter.company_id == company_id,
                    Matter.id.in_(matter_ids),
                    Matter.is_active.is_(True),
                )
            ).all()
        }
        if matter_ids
        else {}
    )

    # Load most recent prior matched entry per matter on the same listing_date.
    prior_rows = (
        list(
            session.scalars(
                select(OfficialCauseListEntry)
                .where(
                    OfficialCauseListEntry.company_id == company_id,
                    OfficialCauseListEntry.matter_id.in_(list(matters_by_id)),
                    OfficialCauseListEntry.listing_date == snapshot.listing_date,
                    OfficialCauseListEntry.snapshot_id != snapshot.id,
                    OfficialCauseListEntry.match_status == "matched",
                )
                .order_by(desc(OfficialCauseListEntry.created_at), desc(OfficialCauseListEntry.id))
            ).all()
        )
        if matters_by_id
        else []
    )
    prior_by_matter: dict[str, OfficialCauseListEntry] = {}
    for row in prior_rows:
        if row.matter_id and row.matter_id not in prior_by_matter:
            prior_by_matter[row.matter_id] = row

    events: list[CauseListChangeEvent] = []
    for entry in matched_entries:
        if not entry.matter_id or entry.matter_id not in matters_by_id:
            continue
        matter = matters_by_id[entry.matter_id]
        prior = prior_by_matter.get(matter.id)
        date_str = snapshot.listing_date.isoformat()

        if prior is None:
            is_supp = snapshot.list_type in SUPPLEMENTARY_LIST_TYPES
            change_kind = (
                "cause_list_supplementary_added" if is_supp else "cause_list_listed"
            )
            detail_parts = []
            if entry.item_number:
                detail_parts.append(f"Item {entry.item_number}")
            if entry.court_number:
                detail_parts.append(f"Court {entry.court_number}")
            if entry.judge_name:
                detail_parts.append(entry.judge_name)
            detail = " · ".join(detail_parts) or "Listed on official court cause list"
            label = "Supplementary cause list" if is_supp else "Listed on cause list"
            title = f"{label} ({date_str}): {matter.matter_code}"
            body = (
                f"{snapshot.court_name} ({snapshot.list_type} v{snapshot.version_number}): "
                f"{detail}"
            )
            fp = _fingerprint(
                matter.id,
                date_str,
                change_kind,
                snapshot.list_type,
                entry.item_number,
                entry.court_number,
                entry.judge_name,
            )
            events.append(
                CauseListChangeEvent(
                    change_kind=change_kind,
                    matter=matter,
                    entry=entry,
                    snapshot=snapshot,
                    title=title[:200],
                    body=body[:480],
                    change_fingerprint=fp,
                )
            )
            continue

        # Compare key operational courtroom fields against prior snapshot.
        diffs: list[tuple[str, str]] = []
        if _clean_cmp(entry.court_number) != _clean_cmp(prior.court_number) and entry.court_number:
            diffs.append(
                (
                    "cause_list_courtroom_changed",
                    f"Court changed from {prior.court_number or 'TBD'} to {entry.court_number}",
                )
            )
        if _clean_cmp(entry.item_number) != _clean_cmp(prior.item_number) and entry.item_number:
            diffs.append(
                (
                    "cause_list_item_changed",
                    f"Item changed from {prior.item_number or 'TBD'} to {entry.item_number}",
                )
            )
        if _clean_cmp(entry.judge_name) != _clean_cmp(prior.judge_name) and entry.judge_name:
            diffs.append(
                (
                    "cause_list_bench_changed",
                    f"Bench changed from {prior.judge_name or 'TBD'} to {entry.judge_name}",
                )
            )

        if not diffs:
            # Identical operational listing -> emit zero duplicate notifications.
            continue

        primary_kind = diffs[0][0]
        change_text = "; ".join(msg for _, msg in diffs)
        title = f"Cause list update ({date_str}): {matter.matter_code}"
        body = (
            f"{snapshot.court_name} ({snapshot.list_type} v{snapshot.version_number}): "
            f"{change_text}"
        )
        fp = _fingerprint(
            matter.id,
            date_str,
            primary_kind,
            entry.item_number,
            entry.court_number,
            entry.judge_name,
        )
        events.append(
            CauseListChangeEvent(
                change_kind=primary_kind,
                matter=matter,
                entry=entry,
                snapshot=snapshot,
                title=title[:200],
                body=body[:480],
                change_fingerprint=fp,
                previous_item_number=prior.item_number,
                previous_court_number=prior.court_number,
                previous_judge_name=prior.judge_name,
            )
        )

    # Detect matters removed in a newer version of the same court/date/list_type snapshot.
    if snapshot.version_number > 1 and entries:
        prev_snap = session.scalar(
            select(OfficialCauseListSnapshot)
            .where(
                OfficialCauseListSnapshot.company_id == company_id,
                OfficialCauseListSnapshot.normalized_court_name == snapshot.normalized_court_name,
                OfficialCauseListSnapshot.listing_date == snapshot.listing_date,
                OfficialCauseListSnapshot.list_type == snapshot.list_type,
                OfficialCauseListSnapshot.version_number < snapshot.version_number,
            )
            .order_by(desc(OfficialCauseListSnapshot.version_number))
            .limit(1)
        )
        if prev_snap is not None:
            current_matter_ids = {e.matter_id for e in matched_entries if e.matter_id}
            prev_matched = list(
                session.scalars(
                    select(OfficialCauseListEntry).where(
                        OfficialCauseListEntry.company_id == company_id,
                        OfficialCauseListEntry.snapshot_id == prev_snap.id,
                        OfficialCauseListEntry.match_status == "matched",
                        OfficialCauseListEntry.matter_id.is_not(None),
                    )
                ).all()
            )
            missing_ids = [
                e.matter_id
                for e in prev_matched
                if e.matter_id and e.matter_id not in current_matter_ids
            ]
            if missing_ids:
                missing_matters = {
                    m.id: m
                    for m in session.scalars(
                        select(Matter).where(
                            Matter.company_id == company_id,
                            Matter.id.in_(missing_ids),
                            Matter.is_active.is_(True),
                        )
                    ).all()
                }
                date_str = snapshot.listing_date.isoformat()
                for prev_entry in prev_matched:
                    if not prev_entry.matter_id or prev_entry.matter_id in current_matter_ids:
                        continue
                    matter = missing_matters.get(prev_entry.matter_id)
                    if matter is None:
                        continue
                    prev_parts = []
                    if prev_entry.item_number:
                        prev_parts.append(f"Item {prev_entry.item_number}")
                    if prev_entry.court_number:
                        prev_parts.append(f"Court {prev_entry.court_number}")
                    prev_desc = " · ".join(prev_parts) or "previously listed"
                    title = f"Removed from cause list ({date_str}): {matter.matter_code}"
                    body = (
                        f"{snapshot.court_name} ({snapshot.list_type} v{snapshot.version_number}): "
                        f"No longer listed (was {prev_desc})."
                    )
                    fp = _fingerprint(
                        matter.id,
                        date_str,
                        "cause_list_deleted",
                        snapshot.normalized_court_name,
                        snapshot.list_type,
                        prev_entry.item_number,
                    )
                    events.append(
                        CauseListChangeEvent(
                            change_kind="cause_list_deleted",
                            matter=matter,
                            entry=prev_entry,
                            snapshot=snapshot,
                            title=title[:200],
                            body=body[:480],
                            change_fingerprint=fp,
                            previous_item_number=prev_entry.item_number,
                            previous_court_number=prev_entry.court_number,
                            previous_judge_name=prev_entry.judge_name,
                        )
                    )
    return events


def _matter_recipient_memberships(
    session: Session, *, company_id: str, matter: Matter, fallback_membership_id: str
) -> list[CompanyMembership]:
    target_ids: list[str] = []
    for direct_id in (
        matter.responsible_lawyer_membership_id,
        matter.assignee_membership_id,
    ):
        if direct_id and direct_id not in target_ids:
            target_ids.append(direct_id)
    now_utc = datetime.now(UTC)
    granted = list(
        session.scalars(
            select(MatterAccessGrant.membership_id).where(
                MatterAccessGrant.company_id == company_id,
                MatterAccessGrant.matter_id == matter.id,
                MatterAccessGrant.membership_id.is_not(None),
                MatterAccessGrant.revoked_at.is_(None),
                or_(
                    MatterAccessGrant.expires_at.is_(None),
                    MatterAccessGrant.expires_at > now_utc,
                ),
            )
        ).all()
    )
    for mid in granted:
        if mid and mid not in target_ids:
            target_ids.append(mid)
    if not target_ids and fallback_membership_id:
        target_ids.append(fallback_membership_id)
    if not target_ids:
        return []
    return list(
        session.scalars(
            select(CompanyMembership).where(
                CompanyMembership.company_id == company_id,
                CompanyMembership.id.in_(target_ids),
                CompanyMembership.is_active.is_(True),
            )
        ).all()
    )


def _enabled_tenant_channels(session: Session, *, company_id: str) -> set[str]:
    pref = session.scalar(
        select(TenantNotificationPreference.channels_json).where(
            TenantNotificationPreference.company_id == company_id
        )
    )
    # In-app and email default enabled unless explicitly toggled False by workspace admin;
    # phone channels (sms, whatsapp) are strictly opt-in (must be True + verified + consented).
    enabled = {NotificationDeliveryChannel.IN_APP.value, NotificationDeliveryChannel.EMAIL.value}
    if isinstance(pref, dict):
        if pref.get("in_app") is False:
            enabled.discard(NotificationDeliveryChannel.IN_APP.value)
        if pref.get("email") is False:
            enabled.discard(NotificationDeliveryChannel.EMAIL.value)
        if pref.get("whatsapp") is True:
            enabled.add(NotificationDeliveryChannel.WHATSAPP.value)
        if pref.get("sms") is True:
            enabled.add(NotificationDeliveryChannel.SMS.value)
    return enabled


def enqueue_instant_cause_list_notifications(
    session: Session,
    *,
    context: SessionContext,
    snapshot: OfficialCauseListSnapshot,
    entries: list[OfficialCauseListEntry],
    notify_portal_clients: bool = False,
) -> CauseListNotificationSummary:
    """Diff ``entries`` and enqueue durable multi-channel intents within caller transaction."""
    summary = CauseListNotificationSummary()
    events = diff_cause_list_entries(
        session,
        company_id=context.company.id,
        snapshot=snapshot,
        entries=entries,
    )
    if not events:
        return summary

    summary.changes_detected = len(events)
    channels = _enabled_tenant_channels(session, company_id=context.company.id)
    now_utc = datetime.now(UTC)

    for event in events:
        summary.change_kinds[event.change_kind] = (
            summary.change_kinds.get(event.change_kind, 0) + 1
        )
        source_id = (
            f"{event.matter.id}:{event.snapshot.listing_date.isoformat()}:"
            f"{event.change_fingerprint[:24]}"
        )
        recipients = _matter_recipient_memberships(
            session,
            company_id=context.company.id,
            matter=event.matter,
            fallback_membership_id=context.membership.id,
        )
        listing_date_iso = event.snapshot.listing_date.isoformat()
        is_critical_change = event.change_kind != "cause_list_listed"
        internal_action_path = f"/app/cause-list?date={listing_date_iso}"
        portal_action_path = f"/portal/matters/{event.matter.id}"
        for membership in recipients:
            candidate_channels: list[str] = []
            if NotificationDeliveryChannel.IN_APP.value in channels:
                candidate_channels.append(NotificationDeliveryChannel.IN_APP.value)
            if NotificationDeliveryChannel.EMAIL.value in channels:
                candidate_channels.append(NotificationDeliveryChannel.EMAIL.value)
            if is_critical_change:
                for phone_ch in (
                    NotificationDeliveryChannel.WHATSAPP.value,
                    NotificationDeliveryChannel.SMS.value,
                ):
                    if phone_ch in channels:
                        admission = phone_admission(
                            session,
                            company_id=context.company.id,
                            membership_id=membership.id,
                            channel=phone_ch,
                        )
                        if admission.allowed:
                            candidate_channels.append(phone_ch)

            for channel in candidate_channels:
                intent = enqueue_notification_delivery_intent(
                    session,
                    context=context,
                    recipient_membership=membership,
                    channel=channel,
                    event_type=event.change_kind,
                    source_type="official_cause_list",
                    source_id=source_id,
                    matter=event.matter,
                    title=event.title,
                    body=event.body,
                    scheduled_for=now_utc,
                    critical=is_critical_change,
                    confidentiality_mode="minimal",
                    action_path=internal_action_path,
                )
                if intent is not None:
                    summary.intents_enqueued += 1
                    summary.channel_counts[channel] = summary.channel_counts.get(channel, 0) + 1
                    if intent.id not in summary.queued_intent_ids:
                        summary.queued_intent_ids.append(intent.id)

        if notify_portal_clients and NotificationDeliveryChannel.EMAIL.value in channels:
            grants = list(
                session.scalars(
                    select(MatterPortalGrant).where(
                        MatterPortalGrant.company_id == context.company.id,
                        MatterPortalGrant.matter_id == event.matter.id,
                        MatterPortalGrant.revoked_at.is_(None),
                        or_(
                            MatterPortalGrant.expires_at.is_(None),
                            MatterPortalGrant.expires_at > now_utc,
                        ),
                    )
                ).all()
            )
            portal_ids = list({g.portal_user_id for g in grants if g.portal_user_id})
            if portal_ids:
                portal_users = list(
                    session.scalars(
                        select(PortalUser).where(
                            PortalUser.company_id == context.company.id,
                            PortalUser.id.in_(portal_ids),
                            PortalUser.is_active.is_(True),
                        )
                    ).all()
                )
                for puser in portal_users:
                    portal_intent = enqueue_notification_delivery_intent(
                        session,
                        context=context,
                        recipient_portal_user=puser,
                        channel=NotificationDeliveryChannel.EMAIL.value,
                        event_type=event.change_kind,
                        source_type="official_cause_list",
                        source_id=source_id,
                        matter=event.matter,
                        title=event.title,
                        body=event.body,
                        scheduled_for=now_utc,
                        critical=False,
                        confidentiality_mode="minimal",
                        action_path=portal_action_path,
                    )
                    if portal_intent is not None:
                        summary.intents_enqueued += 1
                        summary.portal_intents_enqueued += 1
                        summary.channel_counts["portal_email"] = (
                            summary.channel_counts.get("portal_email", 0) + 1
                        )
                        if portal_intent.id not in summary.queued_intent_ids:
                            summary.queued_intent_ids.append(portal_intent.id)

    return summary


def _admin_and_lawyer_memberships(
    session: Session, *, company_id: str, fallback_membership_id: str
) -> list[CompanyMembership]:
    memberships = list(
        session.scalars(
            select(CompanyMembership).where(
                CompanyMembership.company_id == company_id,
                CompanyMembership.is_active.is_(True),
            )
        ).all()
    )
    preferred = [
        m
        for m in memberships
        if (m.role or "").strip().lower() in {"owner", "admin", "partner", "senior_associate"}
    ]
    if preferred:
        return preferred[:20]
    if fallback_membership_id:
        fallback = [m for m in memberships if m.id == fallback_membership_id]
        if fallback:
            return fallback
    return memberships[:10]


def enqueue_watchlist_hit_notifications(
    session: Session,
    *,
    context: SessionContext,
    snapshot: OfficialCauseListSnapshot,
    entries: list[OfficialCauseListEntry],
) -> CauseListNotificationSummary:
    """Enqueue deduplicated email/in-app alerts for Advocate/Firm Watchlist hits."""
    summary = CauseListNotificationSummary()
    watchlist_entries = [
        e
        for e in entries
        if e.match_status == "needs_review"
        and e.matter_id is None
        and (e.match_reason or "").startswith("Watchlist match (")
    ]
    if not watchlist_entries:
        return summary

    channels = _enabled_tenant_channels(session, company_id=context.company.id)
    recipients = _admin_and_lawyer_memberships(
        session,
        company_id=context.company.id,
        fallback_membership_id=context.membership.id,
    )
    if not recipients:
        return summary

    now_utc = datetime.now(UTC)
    date_str = snapshot.listing_date.isoformat()
    for entry in watchlist_entries[:25]:
        summary.changes_detected += 1
        summary.change_kinds["cause_list_watchlist_hit"] = (
            summary.change_kinds.get("cause_list_watchlist_hit", 0) + 1
        )
        case_ref = entry.case_number or entry.cnr_number or "Unlinked listing"
        fp = _fingerprint(
            "watchlist",
            context.company.id,
            snapshot.normalized_court_name,
            date_str,
            case_ref,
            entry.item_number,
            entry.court_number,
        )
        source_id = f"watchlist:{date_str}:{fp[:24]}"
        parts = []
        if entry.item_number:
            parts.append(f"Item {entry.item_number}")
        if entry.court_number:
            parts.append(f"Court {entry.court_number}")
        if entry.case_title:
            parts.append(entry.case_title[:140])
        detail = " · ".join(parts) or "Review and link to a Matter"
        title = f"Watchlist listing ({date_str}): {case_ref}"[:200]
        body = (
            f"{snapshot.court_name} ({snapshot.list_type} v{snapshot.version_number}): "
            f"{detail} — {entry.match_reason}"
        )[:480]

        watchlist_action_path = f"/app/cause-list?date={date_str}"
        for membership in recipients:
            candidate_channels: list[str] = []
            if NotificationDeliveryChannel.IN_APP.value in channels:
                candidate_channels.append(NotificationDeliveryChannel.IN_APP.value)
            if NotificationDeliveryChannel.EMAIL.value in channels:
                candidate_channels.append(NotificationDeliveryChannel.EMAIL.value)
            for channel in candidate_channels:
                intent = enqueue_notification_delivery_intent(
                    session,
                    context=context,
                    recipient_membership=membership,
                    channel=channel,
                    event_type="cause_list_watchlist_hit",
                    source_type="official_cause_list",
                    source_id=source_id,
                    matter=None,
                    title=title,
                    body=body,
                    scheduled_for=now_utc,
                    critical=False,
                    confidentiality_mode="minimal",
                    action_path=watchlist_action_path,
                )
                if intent is not None:
                    summary.intents_enqueued += 1
                    summary.channel_counts[channel] = summary.channel_counts.get(channel, 0) + 1
                    if intent.id not in summary.queued_intent_ids:
                        summary.queued_intent_ids.append(intent.id)
    return summary


def enqueue_display_board_alert(
    session: Session,
    *,
    context: SessionContext,
    matter: Matter,
    listing_date_iso: str,
    court_name: str,
    court_number: str,
    listed_item: str,
    running_item: str,
    items_away: int,
) -> CauseListNotificationSummary:
    """Emit deduplicated approaching (<=5 items away) / on-board-now courtroom alerts."""
    summary = CauseListNotificationSummary()
    if items_away < 0 or items_away > 5:
        return summary

    event_kind = "display_board_on_board" if items_away == 0 else "display_board_approaching"
    fp = _fingerprint(
        "display_board",
        matter.id,
        listing_date_iso,
        court_number,
        listed_item,
        event_kind,
    )
    source_id = f"dboard:{matter.id}:{listing_date_iso}:{fp[:20]}"[:120]

    from caseops_api.db.models import NotificationDeliveryIntent

    already_emitted = session.scalar(
        select(NotificationDeliveryIntent.id)
        .where(
            NotificationDeliveryIntent.company_id == context.company.id,
            NotificationDeliveryIntent.source_type == "display_board_alert",
            NotificationDeliveryIntent.source_id == source_id,
        )
        .limit(1)
    )
    if already_emitted is not None:
        return summary

    summary.changes_detected = 1
    summary.change_kinds[event_kind] = 1

    if items_away == 0:
        title = f"On board now ({listing_date_iso}): {matter.matter_code}"[:200]
        body = (
            f"{court_name}: Court {court_number} · Item {listed_item} is ON BOARD NOW "
            f"(running Item {running_item})."
        )[:480]
    else:
        item_word = "item" if items_away == 1 else "items"
        title = (
            f"Approaching ({items_away} {item_word} away) ({listing_date_iso}): "
            f"{matter.matter_code}"
        )[:200]
        body = (
            f"{court_name}: Court {court_number} · Your Item {listed_item} is "
            f"{items_away} {item_word} away (currently running Item {running_item})."
        )[:480]

    channels = _enabled_tenant_channels(session, company_id=context.company.id)
    recipients = _matter_recipient_memberships(
        session,
        company_id=context.company.id,
        matter=matter,
        fallback_membership_id=context.membership.id,
    )
    now_utc = datetime.now(UTC)
    display_board_action_path = f"/app/cause-list?date={listing_date_iso}"
    for membership in recipients:
        candidate_channels: list[str] = []
        if NotificationDeliveryChannel.IN_APP.value in channels:
            candidate_channels.append(NotificationDeliveryChannel.IN_APP.value)
        if NotificationDeliveryChannel.EMAIL.value in channels:
            candidate_channels.append(NotificationDeliveryChannel.EMAIL.value)
        for phone_ch in (
            NotificationDeliveryChannel.WHATSAPP.value,
            NotificationDeliveryChannel.SMS.value,
        ):
            if phone_ch in channels:
                admission = phone_admission(
                    session,
                    company_id=context.company.id,
                    membership_id=membership.id,
                    channel=phone_ch,
                )
                if admission.allowed:
                    candidate_channels.append(phone_ch)
        for channel in candidate_channels:
            intent = enqueue_notification_delivery_intent(
                session,
                context=context,
                recipient_membership=membership,
                channel=channel,
                event_type=event_kind,
                source_type="display_board_alert",
                source_id=source_id,
                matter=matter,
                title=title,
                body=body,
                scheduled_for=now_utc,
                critical=True,
                confidentiality_mode="minimal",
                action_path=display_board_action_path,
            )
            if intent is not None:
                summary.intents_enqueued += 1
                summary.channel_counts[channel] = summary.channel_counts.get(channel, 0) + 1
                if intent.id not in summary.queued_intent_ids:
                    summary.queued_intent_ids.append(intent.id)
    return summary


def dispatch_queued_cause_list_intents(
    *,
    company_id: str,
    summary: CauseListNotificationSummary,
    session: Session | None = None,
) -> CauseListNotificationSummary:
    """Immediately process newly committed cause-list intents for sub-minute delivery."""
    from caseops_api.db.models import NotificationDeliveryStatus
    from caseops_api.services.notification_delivery import (
        process_notification_delivery_intent,
    )

    for intent_id in list(summary.queued_intent_ids):
        try:
            if session is not None:
                result = process_notification_delivery_intent(
                    session,
                    intent_id=intent_id,
                    company_id=company_id,
                )
                session.commit()
            else:
                result = process_notification_delivery_intent_by_id(
                    intent_id,
                    company_id=company_id,
                )
            if result.delivered or result.status == NotificationDeliveryStatus.SENT:
                summary.intents_dispatched += 1
        except Exception:
            if session is not None:
                session.rollback()
            # Durable intent remains persisted for the 5-minute reminder recovery sweep.
            continue
    return summary
