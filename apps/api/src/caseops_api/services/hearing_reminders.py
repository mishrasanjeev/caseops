"""Hearing reminder scheduling + worker (MOD-TS-007 / Sprint T slice).

Dark-launched on 2026-04-22. Three moving parts:

1. :func:`schedule_reminders_for_hearing` — called from
   ``services.matters.create_matter_hearing`` (and when a hearing is
   rescheduled). Creates one ``HearingReminder`` row per
   ``settings.hearing_reminder_offsets_hours`` × eligible recipient.
   Offsets in the past are skipped — no "you have a hearing in
   -4 hours" emails.

2. :func:`cancel_reminders_for_hearing` — called when a hearing is
   cancelled. Flips pending rows to ``CANCELLED`` so the worker
   skips them.

3. :func:`run_reminder_worker` — idempotent pull-and-send loop.
   Honours ``settings.hearing_reminders_enabled`` as the flip that
   turns dark-launch into live delivery. When the flag is OFF (or
   the SendGrid key is missing), it **logs "would send"** and leaves
   rows at ``QUEUED`` so flipping the flag later starts real sends
   without a backfill.

External dispatch is owned by the durable notification intent worker:
SendGrid for email, MSG91 for SMS and the Meta Cloud API for WhatsApp
(``services.phone_notifications``), each behind its own readiness gate.
"""
from __future__ import annotations

from datetime import UTC, datetime, time, timedelta
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    Company,
    CompanyMembership,
    HearingReminder,
    HearingReminderChannel,
    HearingReminderDeliveryIntent,
    HearingReminderStatus,
    IpDocketRecord,
    MatterHearing,
    NotificationDeliveryIntent,
    User,
)
from caseops_api.services.display_dates import format_display_date
from caseops_api.services.phone_providers import phone_channel_readiness
from caseops_api.services.session_context import SessionContext


def _hearing_start_at(hearing: MatterHearing) -> datetime:
    """Return the disclosed schedule anchor; never invent a 10:00 hearing time."""
    try:
        timezone = ZoneInfo(hearing.timezone or "Asia/Kolkata")
    except ZoneInfoNotFoundError as exc:
        raise ValueError(f"Unknown hearing timezone {hearing.timezone!r}.") from exc
    if hearing.time_status == "exact" and hearing.hearing_time is not None:
        local_anchor = datetime.combine(hearing.hearing_on, hearing.hearing_time, tzinfo=timezone)
    else:
        # Session / unpublished-time reminders use a disclosed date-reminder anchor,
        # never a represented hearing time. The policy value is persisted and shown
        # as date-based scheduling evidence.
        raw_anchor = str(
            (hearing.reminder_policy_json or {}).get("date_reminder_local_time") or "18:00"
        )
        anchor_time = time.fromisoformat(raw_anchor)
        local_anchor = datetime.combine(hearing.hearing_on, anchor_time, tzinfo=timezone)
    return local_anchor.astimezone(UTC)


def _as_utc(value: datetime) -> datetime:
    """Normalise datetimes to UTC-aware. SQLite round-trips tz-naive
    values (it has no timezone support), so some comparisons blow up
    without this coercion even though prod Postgres stores + returns
    them tz-aware."""
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def _build_in_app_hearing_reminder_copy(
    session: Session,
    *,
    company_id: str,
    hearing: MatterHearing,
    matter: object | None,
    ip_docket: IpDocketRecord | None,
) -> tuple[str, str]:
    """Compose complete, non-stub in-app hearing reminder text for authorized recipients."""
    from caseops_api.db.models import IpIdentifier, IpTrademarkParticularVersion

    title = "Hearing reminder"
    parts: list[str] = []
    if ip_docket is not None:
        version = session.scalar(
            select(IpTrademarkParticularVersion).where(
                IpTrademarkParticularVersion.company_id == company_id,
                IpTrademarkParticularVersion.docket_id == ip_docket.id,
                IpTrademarkParticularVersion.version == ip_docket.current_version,
            )
        )
        rep = (version.representation_json if version is not None else None) or {}
        mark_raw = rep.get("word_mark") or rep.get("text")
        mark = mark_raw.strip() if isinstance(mark_raw, str) else ""
        label = (mark or ip_docket.title or "IP docket").strip()[:120]
        app_no = session.scalar(
            select(IpIdentifier.raw_value)
            .where(
                IpIdentifier.company_id == company_id,
                IpIdentifier.docket_id == ip_docket.id,
                IpIdentifier.identifier_kind == "application",
                IpIdentifier.is_primary.is_(True),
                IpIdentifier.effective_until.is_(None),
                IpIdentifier.superseded_by_identifier_id.is_(None),
            )
            .order_by(IpIdentifier.created_at.desc(), IpIdentifier.id.desc())
            .limit(1)
        )
        classes_list: list[str] = []
        for row in (version.classes_json if version is not None else None) or []:
            raw = row.get("class_number") if isinstance(row, dict) else row
            if type(raw) is int and 1 <= raw <= 45:
                classes_list.append(str(raw))
            elif isinstance(raw, str) and raw.strip().isdigit() and 1 <= int(raw.strip()) <= 45:
                classes_list.append(raw.strip())
        unique_classes = ", ".join(sorted(set(classes_list), key=int))
        header_bits = [label]
        if app_no:
            header_bits.append(f"Application {str(app_no)[:65]}")
        if unique_classes:
            cls_label = "Class" if len(set(classes_list)) == 1 else "Classes"
            header_bits.append(f"{cls_label} {unique_classes[:55]}")
        parts.append("; ".join(header_bits))
    elif matter is not None:
        matter_title = (getattr(matter, "title", None) or "").strip()
        matter_code = (getattr(matter, "matter_code", None) or "").strip()
        if matter_title and matter_code:
            parts.append(f"{matter_code}: {matter_title[:120]}")
        elif matter_title:
            parts.append(matter_title[:120])

    date_text = format_display_date(hearing.hearing_on)
    if hearing.time_status == "exact" and hearing.hearing_time is not None:
        tz_label = hearing.timezone or "Asia/Kolkata"
        time_label = hearing.hearing_time.strftime("%H:%M")
        when_text = f"Hearing on {date_text} at {time_label} ({tz_label})"
    elif hearing.time_status == "session" and (hearing.session_label or "").strip():
        when_text = f"Hearing on {date_text} ({(hearing.session_label or '').strip()[:40]})"
    else:
        when_text = f"Hearing on {date_text} (time not yet published)"
    parts.append(when_text)

    forum = (hearing.forum_name or "").strip()
    purpose = (hearing.purpose or "").strip()
    if forum:
        parts.append(f"Forum: {forum[:100]}")
    if purpose:
        parts.append(f"Purpose: {purpose[:120]}")

    body = ". ".join(p.rstrip(".") for p in parts if p).strip()
    if body:
        body = f"{body}."
    else:
        body = "A hearing reminder is due. Open CaseOps for the details."
    return title, body[:1000]


def _eligible_recipients(
    session: Session, *, hearing: MatterHearing,
) -> list[tuple[str | None, str | None]]:
    """Return ``(membership_id, email)`` tuples for the owners / admins
    / partners on the hearing's matter. We start with the matter's
    assignee when present and fall back to the workspace's active
    owner so a solo-practice tenant always has at least one target.
    """
    # Membership via assignee, then via owner/admin/partner in the company.
    targets: list[tuple[str | None, str | None]] = []
    seen: set[str] = set()
    matter = hearing.matter
    company_id = hearing.company_id or (matter.company_id if matter is not None else None)
    if company_id is None:
        raise ValueError("Hearing has no tenant correlation.")
    policy_ids = list((hearing.reminder_policy_json or {}).get("recipient_membership_ids") or [])
    if policy_ids:
        stmt = (
            select(CompanyMembership)
            .join(User, CompanyMembership.user_id == User.id)
            .where(
                CompanyMembership.company_id == company_id,
                CompanyMembership.id.in_(policy_ids),
                CompanyMembership.is_active.is_(True),
                User.is_active.is_(True),
            )
        )
        by_id = {membership.id: membership for membership in session.scalars(stmt)}
        return [
            (membership_id, by_id[membership_id].user.email)
            for membership_id in policy_ids
            if membership_id in by_id and by_id[membership_id].user.email
        ]
    if hearing.responsible_membership_id:
        responsible = session.get(CompanyMembership, hearing.responsible_membership_id)
        if (
            responsible is not None
            and responsible.company_id == company_id
            and responsible.is_active
            and responsible.user is not None
            and responsible.user.is_active
            and responsible.user.email
        ):
            targets.append((responsible.id, responsible.user.email))
            seen.add(responsible.id)
    if matter is not None and matter.assignee_membership and matter.assignee_membership.user:
        mid = matter.assignee_membership.id
        email = matter.assignee_membership.user.email
        if email and mid not in seen:
            targets.append((mid, email))
            seen.add(mid)
    stmt = (
        select(CompanyMembership)
        .join(User, CompanyMembership.user_id == User.id)
        .where(
            CompanyMembership.company_id == company_id,
            CompanyMembership.is_active.is_(True),
            CompanyMembership.role.in_(("owner", "admin", "partner")),
        )
    )
    for m in session.scalars(stmt):
        if m.user is None or not m.user.email:
            continue
        if m.id in seen:
            continue
        targets.append((m.id, m.user.email))
        seen.add(m.id)
    return targets


def schedule_reminders_for_hearing(
    session: Session, *, hearing: MatterHearing,
) -> list[HearingReminder]:
    """Create :class:`HearingReminder` rows for each configured
    offset × eligible recipient. Idempotent — the uniqueness
    constraint on ``(hearing_id, channel, scheduled_for)`` means a
    second call on the same hearing is a no-op (we catch IntegrityError
    and skip).
    """
    settings = get_settings()
    from caseops_api.services.hearing_channel_policy import hearing_channels

    raw_policy = hearing.reminder_policy_json
    requested_channels = list(dict.fromkeys(hearing_channels(raw_policy)))
    if not requested_channels:
        return []
    policy = {} if raw_policy is None else raw_policy
    raw_offsets = policy.get("offsets_hours") or settings.hearing_reminder_offsets_hours or []
    offsets = list(dict.fromkeys(int(offset_h) for offset_h in raw_offsets))
    if not offsets:
        return []
    hearing_at = _hearing_start_at(hearing)
    now = datetime.now(UTC)
    raw_recipients = _eligible_recipients(session, hearing=hearing)
    recipients: list[tuple[str | None, str | None]] = []
    seen_recipient_keys: set[tuple[str | None, str | None]] = set()
    for membership_id, email in raw_recipients:
        key = (membership_id, email.strip().lower() if email else None)
        if key in seen_recipient_keys:
            continue
        seen_recipient_keys.add(key)
        recipients.append((membership_id, email))
    if not recipients:
        return []

    # Repeating the scheduler while the current generation is still active is
    # a no-op. Once the caller has cancelled that generation during a legal
    # reschedule, increment the generation so a replacement offset may land at
    # the same timestamp as one of its cancelled predecessors.
    if session.scalar(
        select(HearingReminder.id)
        .where(
            HearingReminder.hearing_id == hearing.id,
            HearingReminder.status == HearingReminderStatus.QUEUED,
        )
        .limit(1)
    ) is not None:
        return []
    schedule_generation = int(
        session.scalar(
            select(func.coalesce(func.max(HearingReminder.schedule_generation), 0)).where(
                HearingReminder.hearing_id == hearing.id
            )
        )
        or 0
    ) + 1

    created: list[HearingReminder] = []
    matter = hearing.matter
    company_id = hearing.company_id or (matter.company_id if matter is not None else None)
    if company_id is None:
        raise ValueError("Hearing has no tenant correlation.")
    company = session.get(Company, company_id)
    if company is None:
        raise ValueError("Hearing tenant no longer exists.")
    ip_docket = (
        session.get(IpDocketRecord, hearing.ip_docket_id)
        if hearing.ip_docket_id is not None
        else None
    )
    if matter is None and ip_docket is None:
        raise ValueError("Hearing target no longer exists.")
    seen_scheduled: set[tuple[str | None, str, datetime]] = set()
    for offset_h in offsets:
        send_at = hearing_at - timedelta(hours=int(offset_h))
        if send_at <= now:
            # Hearing is too close; skip the "T-24h" reminder once T-24h
            # is already in the past. The sooner offsets can still fire.
            continue
        for membership_id, email in recipients:
            if HearingReminderChannel.EMAIL not in requested_channels:
                continue
            dedupe_tuple = (membership_id, HearingReminderChannel.EMAIL, send_at)
            if dedupe_tuple in seen_scheduled:
                continue
            existing_queued = session.scalar(
                select(HearingReminder.id)
                .where(
                    HearingReminder.hearing_id == hearing.id,
                    HearingReminder.scheduled_for == send_at,
                    HearingReminder.channel == HearingReminderChannel.EMAIL,
                    HearingReminder.recipient_membership_id == membership_id,
                    HearingReminder.status == HearingReminderStatus.QUEUED,
                )
                .limit(1)
            )
            if existing_queued is not None:
                continue
            seen_scheduled.add(dedupe_tuple)
            reminder = HearingReminder(
                company_id=company_id,
                matter_id=hearing.matter_id,
                ip_docket_id=hearing.ip_docket_id,
                hearing_id=hearing.id,
                recipient_membership_id=membership_id,
                recipient_email=email,
                channel=HearingReminderChannel.EMAIL,
                scheduled_for=send_at,
                schedule_generation=schedule_generation,
                status=HearingReminderStatus.QUEUED,
            )
            # Use a nested transaction (SAVEPOINT) so an
            # IntegrityError on this single reminder doesn't roll back
            # the enclosing hearing-create transaction. A full
            # ``session.rollback()`` here would nuke the hearing row
            # the caller JUST inserted — observed as "MatterHearing
            # not persistent" in test_company_profile_and_matters.
            sp = session.begin_nested()
            try:
                session.add(reminder)
                session.flush()
                created.append(reminder)
                membership = (
                    session.get(CompanyMembership, membership_id)
                    if membership_id is not None
                    else None
                )
                if membership is not None and membership.user is not None:
                    from caseops_api.services.notification_delivery import (
                        enqueue_notification_delivery_intent,
                        link_hearing_reminder_intent,
                    )

                    context = SessionContext(
                        company=company,
                        membership=membership,
                        user=membership.user,
                    )
                    escalation_id = policy.get("escalation_membership_id")
                    escalation = (
                        session.get(CompanyMembership, escalation_id)
                        if escalation_id
                        else membership
                    )
                    source_id = f"{reminder.id}:v1"
                    external = enqueue_notification_delivery_intent(
                        session,
                        context=context,
                        recipient_membership=membership,
                        channel=HearingReminderChannel.EMAIL,
                        event_type="hearing_upcoming",
                        source_type="hearing_reminder",
                        source_id=source_id,
                        matter=matter,
                        ip_docket=ip_docket,
                        title="Hearing reminder",
                        body="A hearing reminder is due. Open CaseOps for the details.",
                        scheduled_for=send_at,
                        critical=bool(policy.get("critical", True)),
                        escalation_membership=escalation,
                        schedule_source_type="matter_hearing",
                        schedule_source_id=hearing.id,
                    )
                    if external is not None:
                        link_hearing_reminder_intent(
                            session,
                            hearing_reminder_id=reminder.id,
                            intent_id=external.id,
                            is_primary=True,
                        )
                        if external.fallback_intent_id:
                            link_hearing_reminder_intent(
                                session,
                                hearing_reminder_id=reminder.id,
                                intent_id=external.fallback_intent_id,
                                is_primary=False,
                            )
                sp.commit()
            except IntegrityError:
                # Another concurrent create beat us — safe to skip.
                sp.rollback()
                continue
            except Exception:
                sp.rollback()
                raise
        for membership_id, _email in recipients:
            for channel in requested_channels:
                if channel == HearingReminderChannel.EMAIL:
                    continue
                dedupe_tuple = (membership_id, channel, send_at)
                if dedupe_tuple in seen_scheduled:
                    continue
                existing_queued = session.scalar(
                    select(HearingReminder.id)
                    .where(
                        HearingReminder.hearing_id == hearing.id,
                        HearingReminder.scheduled_for == send_at,
                        HearingReminder.channel == channel,
                        HearingReminder.recipient_membership_id == membership_id,
                        HearingReminder.status == HearingReminderStatus.QUEUED,
                    )
                    .limit(1)
                )
                if existing_queued is not None:
                    continue
                seen_scheduled.add(dedupe_tuple)
                reminder = HearingReminder(
                    company_id=company_id,
                    matter_id=hearing.matter_id,
                    ip_docket_id=hearing.ip_docket_id,
                    hearing_id=hearing.id,
                    recipient_membership_id=membership_id,
                    recipient_email=None,
                    recipient_phone=None,
                    channel=channel,
                    scheduled_for=send_at,
                    schedule_generation=schedule_generation,
                    status=HearingReminderStatus.QUEUED,
                )
                sp = session.begin_nested()
                try:
                    session.add(reminder)
                    session.flush()
                    membership = session.get(CompanyMembership, membership_id)
                    if membership is None or membership.user is None:
                        sp.rollback()
                        continue
                    from caseops_api.services.notification_delivery import (
                        enqueue_notification_delivery_intent,
                        link_hearing_reminder_intent,
                    )

                    escalation_id = policy.get("escalation_membership_id")
                    escalation = (
                        session.get(CompanyMembership, escalation_id)
                        if escalation_id
                        else membership
                    )
                    context = SessionContext(
                        company=company,
                        membership=membership,
                        user=membership.user,
                    )
                    in_app_title = "Hearing reminder"
                    in_app_body = "A hearing reminder is due. Open CaseOps for the details."
                    if channel == HearingReminderChannel.IN_APP:
                        in_app_title, in_app_body = _build_in_app_hearing_reminder_copy(
                            session,
                            company_id=company_id,
                            hearing=hearing,
                            matter=matter,
                            ip_docket=ip_docket,
                        )
                    intent = enqueue_notification_delivery_intent(
                        session,
                        context=context,
                        recipient_membership=membership,
                        channel=channel,
                        event_type="hearing_upcoming",
                        source_type="hearing_reminder",
                        source_id=f"{reminder.id}:v1",
                        matter=matter,
                        ip_docket=ip_docket,
                        title=in_app_title,
                        body=in_app_body,
                        scheduled_for=send_at,
                        critical=bool(policy.get("critical", True)),
                        escalation_membership=escalation,
                        schedule_source_type="matter_hearing",
                        schedule_source_id=hearing.id,
                    )
                    if intent is not None:
                        link_hearing_reminder_intent(
                            session,
                            hearing_reminder_id=reminder.id,
                            intent_id=intent.id,
                            is_primary=True,
                        )
                        if intent.fallback_intent_id:
                            link_hearing_reminder_intent(
                                session,
                                hearing_reminder_id=reminder.id,
                                intent_id=intent.fallback_intent_id,
                                is_primary=False,
                            )
                    sp.commit()
                    created.append(reminder)
                except IntegrityError:
                    sp.rollback()
                    continue
                except Exception:
                    sp.rollback()
                    raise
    return created


def cancel_reminders_for_hearing(
    session: Session, *, hearing_id: str,
) -> int:
    """Flip every pending reminder for ``hearing_id`` to CANCELLED.
    Called when the caller rescheduled or cancelled a hearing so the
    old reminders don't fire against a stale time.
    """
    pending = list(
        session.scalars(
            select(HearingReminder).where(
                HearingReminder.hearing_id == hearing_id,
                HearingReminder.status == HearingReminderStatus.QUEUED,
            )
        )
    )
    for r in pending:
        r.status = HearingReminderStatus.CANCELLED
    if pending:
        company_id = pending[0].company_id
        from caseops_api.services.notification_delivery import (
            cancel_pending_notification_intents,
        )

        cancel_pending_notification_intents(
            session,
            company_id=company_id,
            schedule_source_type="matter_hearing",
            schedule_source_id=hearing_id,
        )
    return len(pending)


def _sendgrid_configured() -> bool:
    settings = get_settings()
    return bool(settings.sendgrid_api_key and settings.sendgrid_sender_email)


def _render_email(
    *,
    hearing: MatterHearing,
    recipient_email: str,
    offset_hours: float,
    ip_docket: IpDocketRecord | None = None,
) -> tuple[str, str, str]:
    """Render (subject, html, plaintext). Keep the body short and
    factual — lawyers skim reminder emails. Link back to the matter
    cockpit so the reader can open the hearing page in one click."""
    from caseops_api.services.email_branding import render_branded_email_html
    from caseops_api.services.notification_links import build_public_action_url

    base_url = str(get_settings().public_app_url).rstrip("/")
    prefs_url = build_public_action_url("/app/notification-preferences")
    matter = hearing.matter
    if matter is None:
        if ip_docket is None:
            raise ValueError("IP hearing target no longer exists.")
        forum = hearing.forum_name or "the scheduled forum"
        when = format_display_date(hearing.hearing_on)
        target_label = ip_docket.title or "IP docket"
        subject = f"Hearing in ~{int(round(offset_hours))}h - {target_label} - {when}"
        target_url = f"{base_url}/app/ip?docket={ip_docket.id}"
        purpose = hearing.purpose or "Hearing"
        judge = f" (before {hearing.judge_name})" if hearing.judge_name else ""
        plaintext = (
            f"Hi,\n\n"
            f"Reminder: {purpose} on {when} at {forum}{judge}.\n\n"
            f"Docket: {target_label}\n"
            f"CaseOps: {target_url}\n\n"
            f"- CaseOps"
        )
        details: list[tuple[str, str]] = [
            ("Docket", target_label),
            ("Purpose", purpose),
            ("Date", when),
            ("Forum", forum),
        ]
        if hearing.judge_name:
            details.append(("Bench / Officer", hearing.judge_name))
        html = render_branded_email_html(
            subject=subject,
            badge="IP Hearing Reminder",
            tone="warning" if offset_hours <= 24 else "brand",
            heading=f"{purpose} on {when}",
            paragraphs=[f"Reminder: {purpose} on {when} at {forum}{judge}."],
            details=details,
            action_url=target_url,
            action_label="Open IP Docket",
            preferences_url=prefs_url,
        )
        _ = recipient_email
        return subject, html, plaintext
    forum = hearing.forum_name or matter.court_name or "the scheduled forum"
    when = format_display_date(hearing.hearing_on)
    subject = (
        f"Hearing in ~{int(round(offset_hours))}h · "
        f"{matter.matter_code} · {when}"
    )
    matter_url = f"{base_url}/app/matters/{matter.id}/hearings"
    purpose = hearing.purpose or "Hearing"
    judge = f" (before {hearing.judge_name})" if hearing.judge_name else ""
    plaintext = (
        f"Hi,\n\n"
        f"Reminder: {purpose} on {when} at {forum}{judge}.\n\n"
        f"Matter: {matter.title} ({matter.matter_code})\n"
        f"Cockpit: {matter_url}\n\n"
        f"— CaseOps"
    )
    details = [
        ("Matter", f"{matter.title} ({matter.matter_code})"),
        ("Purpose", purpose),
        ("Date", when),
        ("Forum", forum),
    ]
    if hearing.judge_name:
        details.append(("Judge / Bench", hearing.judge_name))
    html = render_branded_email_html(
        subject=subject,
        badge="Hearing Reminder",
        tone="warning" if offset_hours <= 24 else "brand",
        heading=f"{purpose} on {when}",
        paragraphs=[f"Reminder: {purpose} on {when} at {forum}{judge}."],
        details=details,
        action_url=matter_url,
        action_label="Open Hearings",
        preferences_url=prefs_url,
    )
    _ = recipient_email  # reserved for per-recipient personalisation later
    return subject, html, plaintext


def _send_via_sendgrid(
    *,
    to_email: str,
    subject: str,
    html: str,
    plaintext: str,
) -> tuple[bool, str | None, str | None]:
    """Return ``(success, provider_message_id, error)``.

    Uses the SendGrid Web API directly via httpx to avoid pulling in
    the full ``sendgrid`` Python SDK for a single endpoint.
    """
    import httpx

    settings = get_settings()
    response = httpx.post(
        "https://api.sendgrid.com/v3/mail/send",
        headers={
            "Authorization": f"Bearer {settings.sendgrid_api_key}",
            "Content-Type": "application/json",
        },
        json={
            "personalizations": [{"to": [{"email": to_email}]}],
            "from": {
                "email": settings.sendgrid_sender_email,
                "name": settings.sendgrid_sender_name,
            },
            "subject": subject,
            "content": [
                {"type": "text/plain", "value": plaintext},
                {"type": "text/html", "value": html},
            ],
            "tracking_settings": {
                "click_tracking": {"enable": False, "enable_text": False}
            },
        },
        timeout=20,
    )
    if response.status_code in (200, 202):
        # SendGrid returns the X-Message-Id header on accept; useful
        # for tying webhook deliveries back to this row.
        msg_id = response.headers.get("X-Message-Id") or response.headers.get(
            "x-message-id"
        )
        return True, msg_id, None
    return (
        False,
        None,
        f"sendgrid {response.status_code}: {response.text[:200]}",
    )


def run_reminder_worker(
    session: Session,
    *,
    now: datetime | None = None,
    limit: int = 100,
    mode: Literal["auto", "dry_run", "live"] = "auto",
) -> dict:
    """Project due legacy rows from their canonical delivery intents.

    This compatibility worker never invokes SendGrid, MSG91, Meta, or another
    external provider. Scheduling creates the linked durable intent; the
    canonical notification worker owns claim/commit/provider/finalize. Running
    the two workers in either order is therefore exactly-once at this boundary.
    """

    current_time = _as_utc(now or datetime.now(UTC))
    current_time_for_db = current_time.replace(tzinfo=None)
    due = list(
        session.scalars(
            select(HearingReminder)
            .where(
                HearingReminder.status == HearingReminderStatus.QUEUED,
                HearingReminder.scheduled_for <= current_time_for_db,
            )
            .order_by(HearingReminder.scheduled_for.asc(), HearingReminder.id.asc())
            .limit(limit)
        )
    )
    report = {
        "mode": mode,
        "effective_live": False,
        "enabled_flag": get_settings().hearing_reminders_enabled,
        "provider_configured": _sendgrid_configured(),
        "sms_provider_configured": phone_channel_readiness("sms").ready,
        "whatsapp_provider_configured": phone_channel_readiness("whatsapp").ready,
        "due_count": len(due),
        "sent": 0,
        "would_send": 0,
        "failed": 0,
        "skipped_missing_email": 0,
        "skipped_missing_phone": 0,
        "skipped_provider_disabled": 0,
        "suppressed": 0,
        "delegated_to_durable_intent": 0,
        "missing_canonical_intent": 0,
    }

    from caseops_api.services.notification_delivery import (
        cancel_linked_hearing_reminder_intent_for_inactive_recipient,
        project_linked_hearing_reminder_intent,
    )

    for candidate in due:
        link = session.scalar(
            select(HearingReminderDeliveryIntent)
            .where(
                HearingReminderDeliveryIntent.hearing_reminder_id == candidate.id,
                HearingReminderDeliveryIntent.is_primary.is_(True),
            )
            .order_by(
                HearingReminderDeliveryIntent.created_at.asc(),
                HearingReminderDeliveryIntent.id.asc(),
            )
            .limit(1)
        )
        if link is None:
            # Historical rows without migration lineage remain repairable but
            # cannot bypass canonical delivery authorization.
            if mode == "dry_run":
                report["would_send"] += 1
            else:
                reminder = session.scalar(
                    select(HearingReminder)
                    .where(HearingReminder.id == candidate.id)
                    .with_for_update(of=HearingReminder)
                    .execution_options(populate_existing=True)
                )
                if (
                    reminder is not None
                    and reminder.status == HearingReminderStatus.QUEUED
                ):
                    reminder.last_error = (
                        "Canonical notification intent linkage is missing; "
                        "external delivery was not attempted."
                    )
                    reminder.updated_at = current_time
                    session.add(reminder)
            report["missing_canonical_intent"] += 1
            continue
        if mode == "dry_run":
            intent = session.get(NotificationDeliveryIntent, link.intent_id)
            recipient = (
                session.get(CompanyMembership, intent.recipient_membership_id)
                if intent is not None and intent.recipient_membership_id is not None
                else None
            )
            recipient_user = (
                session.get(User, recipient.user_id) if recipient is not None else None
            )
            if intent is not None and (
                recipient is None
                or recipient_user is None
                or not recipient.is_active
                or not recipient_user.is_active
            ):
                # The canonical intent fence runs before provider readiness
                # or dispatch. This state-only cancellation
                # can therefore converge an already-revoked intent during a
                # dry run without any provider I/O; active intents remain
                # observational only.
                cancel_linked_hearing_reminder_intent_for_inactive_recipient(
                    session,
                    intent_id=intent.id,
                )
                project_linked_hearing_reminder_intent(
                    session,
                    intent_id=intent.id,
                )
            report["would_send"] += 1
            continue
        project_linked_hearing_reminder_intent(
            session,
            intent_id=link.intent_id,
        )
        report["delegated_to_durable_intent"] += 1

    session.commit()
    return report


def apply_sendgrid_event(
    session: Session, *, event: dict,
) -> bool:
    """Update a ``HearingReminder`` row from a single SendGrid event.

    Events we handle (SendGrid docs: https://docs.sendgrid.com/
    for-developers/tracking-events/event):

    - ``delivered`` — promote row to DELIVERED.
    - ``bounce`` / ``dropped`` / ``blocked`` / ``spamreport`` —
      promote row to FAILED AND record an ``EmailSuppression`` row so
      future sends from this tenant to this address are blocked.
    - ``unsubscribe`` / ``group_unsubscribe`` — record an
      ``EmailSuppression`` row (status not regressed; the user's
      previous send already happened, but no more should follow).
    - ``open`` / ``click`` / ``deferred`` — logged via match but no
      state change.

    Match key: ``sg_message_id`` (prefix before the first dot) against
    ``HearingReminder.provider_message_id``.

    Returns True when a row was updated. Idempotent — re-applying the
    same event is a no-op (status only moves forward, suppression upsert
    is idempotent on ``(company_id, recipient_email)``).
    """
    from caseops_api.services.email_suppression import (
        reason_for_event,
        record_suppression,
    )

    sg_message_id = event.get("sg_message_id") or event.get("smtp-id")
    if not sg_message_id:
        return False
    # SendGrid's sg_message_id is ``<msg-id>.filterdrecvN-…`` — the
    # prefix up to the first dot matches the X-Message-Id header we
    # captured at send time.
    prefix = sg_message_id.split(".", 1)[0]
    candidates = list(
        session.scalars(
            select(HearingReminder).where(
                HearingReminder.provider_message_id.like(f"{prefix}%")
            )
        )
    )
    if not candidates:
        return False
    event_type = (event.get("event") or "").lower()
    ts = event.get("timestamp")
    when = (
        datetime.fromtimestamp(int(ts), tz=UTC) if ts else datetime.now(UTC)
    )
    suppression_reason = reason_for_event(event_type)
    detail = event.get("reason") or event.get("response")
    event_email = (event.get("email") or "").strip().lower()
    updated = False
    for row in candidates:
        prior = row.status
        if event_type in ("delivered",):
            row.status = HearingReminderStatus.DELIVERED
            row.delivered_at = when
        elif event_type in ("bounce", "dropped", "blocked", "spamreport"):
            row.status = HearingReminderStatus.FAILED
            row.last_error = (
                f"sendgrid:{event_type}: {detail or ''}"
            )[:500]
        elif event_type in ("unsubscribe", "group_unsubscribe"):
            # Don't regress status (the row was already SENT or
            # DELIVERED) — but record the suppression so the worker
            # never schedules another reminder for this recipient.
            pass
        else:
            # open / click / deferred — log but don't regress status.
            continue
        row.updated_at = when
        if row.status != prior:
            updated = True
        # Tenant-scoped suppression: use the matched row's
        # company_id (the canonical scope) and prefer the event's
        # `email` over the row's recipient_email so SendGrid's
        # canonical address is what we suppress.
        if suppression_reason is not None:
            target_email = event_email or (row.recipient_email or "")
            if target_email:
                record_suppression(
                    session,
                    company_id=row.company_id,
                    recipient_email=target_email,
                    reason=suppression_reason,
                    detail=str(detail) if detail else None,
                    source_message_id=str(sg_message_id),
                )
                updated = True
    return updated


def list_reminders_for_matter(
    session: Session, *, company_id: str, matter_id: str,
) -> list[HearingReminder]:
    """Strict Ledger #5 (BUG-013 in-app visibility): tenant-scoped
    per-matter reminders, ordered by scheduled_for descending so
    the most recent / next-up rows render first. Both the admin
    notifications page and the per-matter cockpit Hearings tab
    surface the same data — this helper is what the per-matter
    endpoint calls. Caller MUST have already verified the matter
    is in the caller's tenant."""
    return list(
        session.scalars(
            select(HearingReminder)
            .where(
                HearingReminder.company_id == company_id,
                HearingReminder.matter_id == matter_id,
            )
            .order_by(HearingReminder.scheduled_for.desc())
        )
    )


__all__ = [
    "schedule_reminders_for_hearing",
    "cancel_reminders_for_hearing",
    "list_reminders_for_matter",
    "run_reminder_worker",
    "apply_sendgrid_event",
]
