"""Bounded recurrence orchestration over the existing notification delivery owner."""

from calendar import monthrange
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from time import monotonic
from types import SimpleNamespace
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import and_, case, func, literal, or_, select

from caseops_api.db.models import (
    Company,
    CompanyMembership,
    InAppNotification,
    IpDeadline,
    IpDocketRecord,
    IpIdentifier,
    IpPortfolioRenewalOccurrence,
    IpPortfolioRenewalSeries,
    IpRenewalTerm,
    IpTrademarkParticularVersion,
    IpWorkspaceConfiguration,
    Matter,
    NotificationDeliveryIntent,
    TenantNotificationPreference,
    TrademarkApplication,
    UserNotificationPreference,
)
from caseops_api.services.assignment_memberships import (
    lock_company_memberships_for_assignment,
    require_locked_membership_capability,
)
from caseops_api.services.display_dates import format_display_date
from caseops_api.services.ip_coverage_read import _TERMINAL_DOCKET_STATUSES
from caseops_api.services.ip_docket_access import _docket_or_404
from caseops_api.services.ip_domain_policy import TRADEMARK_RECORD_TYPES
from caseops_api.services.ip_portfolio_dates import (
    current_dates,
    date_expression,
    imported_proof_expression,
)
from caseops_api.services.ip_renewal_tracker_policy import INVALID_POLICY, validated_policy
from caseops_api.services.ip_renewal_tracker_source import source_stop_reason_expression
from caseops_api.services.matter_access import visible_ip_dockets_filter
from caseops_api.services.session_context import SessionContext

SOURCE = "ip_portfolio_renewal_occurrence"
SCHEDULE = "ip_portfolio_renewal_series"
EVENT = "renewal_source_date_occurrence"
RECONCILE_TENANT_CHUNK_SIZE = 25


@dataclass(slots=True)
class _ReconcileBatch:
    company: Company
    policy_version: int
    policy_settings: dict | None
    policy_error: HTTPException | None
    memberships: dict[str, CompanyMembership]
    authorized_membership_ids: set[str]
    dockets: dict[str, IpDocketRecord]
    raced_docket_ids: set[str]
    series_by_docket: dict[str, IpPortfolioRenewalSeries]
    accessible_docket_ids_by_membership: dict[str, set[str]]
    versions_by_docket: dict[str, IpTrademarkParticularVersion]
    dates_by_docket: dict[str, dict]
    stop_reasons_by_docket: dict[str, str | None]
    tenant_pref: TenantNotificationPreference | None
    user_prefs_by_membership: dict[str, UserNotificationPreference]
    primary_app_numbers_by_docket: dict[str, str | None]


def _now():
    return datetime.now(UTC)


def _aware(value):
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value


def month_start(due):
    year, month = (due.year - 1, 12) if due.month == 1 else (due.year, due.month - 1)
    return date(year, month, min(due.day, monthrange(year, month)[1]))


def local_stamp(day, *, timezone, delivery_time):
    local = datetime.combine(day, time.fromisoformat(delivery_time), tzinfo=ZoneInfo(timezone))
    # fold=0 selects the first ambiguous instant. A gap moves forward by its size.
    return local.astimezone(UTC)


def policy(session, *, company):
    config = session.scalar(
        select(IpWorkspaceConfiguration).where(IpWorkspaceConfiguration.company_id == company.id)
    )
    return validated_policy(config, company=company)


def _current(session, *, docket):
    return session.scalar(
        select(IpTrademarkParticularVersion).where(
            IpTrademarkParticularVersion.company_id == docket.company_id,
            IpTrademarkParticularVersion.docket_id == docket.id,
            IpTrademarkParticularVersion.version == docket.current_version,
        )
    )


def _stop_reason(session, *, docket, due):
    if (
        not docket.is_active
        or docket.archived_by_matter_disposal
        or docket.status in _TERMINAL_DOCKET_STATUSES
    ):
        return "source_docket_terminal"
    return session.scalar(
        select(source_stop_reason_expression(literal(due.isoformat())))
        .select_from(IpDocketRecord)
        .where(IpDocketRecord.id == docket.id, IpDocketRecord.company_id == docket.company_id)
    )


def _closed(session, *, docket, due):
    return _stop_reason(session, docket=docket, due=due) is not None


def _cancel(session, *, series, reason, now):
    from caseops_api.services.notification_delivery import cancel_pending_notification_intents

    intent_ids = (
        list(
            session.scalars(
                select(NotificationDeliveryIntent.id)
                .join(
                    IpPortfolioRenewalOccurrence,
                    and_(
                        IpPortfolioRenewalOccurrence.company_id
                        == NotificationDeliveryIntent.company_id,
                        IpPortfolioRenewalOccurrence.delivery_key
                        == NotificationDeliveryIntent.idempotency_key,
                    ),
                )
                .where(
                    IpPortfolioRenewalOccurrence.company_id == series.company_id,
                    IpPortfolioRenewalOccurrence.docket_id == series.docket_id,
                    IpPortfolioRenewalOccurrence.source_version == series.source_version,
                    IpPortfolioRenewalOccurrence.generation == series.generation,
                    NotificationDeliveryIntent.status.in_(("queued", "retry_scheduled")),
                )
            )
        )
        if series.id
        else []
    )
    cancel_pending_notification_intents(
        session,
        company_id=series.company_id,
        schedule_source_type=SCHEDULE,
        schedule_source_id=series.id,
        cancellation_reason=reason,
        intent_ids=intent_ids,
    )
    # Legacy first occurrences remain owned by their original source fence.
    cancel_pending_notification_intents(
        session,
        company_id=series.company_id,
        schedule_source_type="ip_portfolio_renewal",
        schedule_source_id=series.docket_id,
        cancellation_reason=reason,
        intent_ids=intent_ids,
    )
    series.next_reminder_at = None
    series.cancelled_at, series.cancellation_reason = now, reason


def _delivered_today(session, *, series, local_on):
    if not series.last_delivery_key:
        return False
    zone = ZoneInfo(series.timezone)
    start = datetime.combine(local_on, time(), zone).astimezone(UTC)
    end = datetime.combine(local_on + timedelta(days=1), time(), zone).astimezone(UTC)
    return (
        session.scalar(
            select(NotificationDeliveryIntent.id)
            .join(
                InAppNotification,
                and_(
                    InAppNotification.id == NotificationDeliveryIntent.in_app_notification_id,
                    InAppNotification.company_id == NotificationDeliveryIntent.company_id,
                    InAppNotification.recipient_membership_id
                    == NotificationDeliveryIntent.recipient_membership_id,
                ),
            )
            .where(
                NotificationDeliveryIntent.company_id == series.company_id,
                NotificationDeliveryIntent.idempotency_key == series.last_delivery_key,
                NotificationDeliveryIntent.ip_docket_id == series.docket_id,
                NotificationDeliveryIntent.recipient_membership_id
                == series.recipient_membership_id,
                NotificationDeliveryIntent.metadata_json["source_due_on"].as_string()
                == series.due_on.isoformat(),
                NotificationDeliveryIntent.delivered_at >= start,
                NotificationDeliveryIntent.delivered_at < end,
                NotificationDeliveryIntent.status == "delivered",
            )
            .limit(1)
        )
        is not None
    )


def record_delivery_receipt(session, *, intent):
    """Called only after the canonical in-app owner persisted an actual receipt."""
    if (
        intent.channel != "in_app"
        or intent.status != "delivered"
        or not intent.in_app_notification_id
        or intent.event_type not in {EVENT, "renewal_source_date_1month"}
    ):
        return
    series = session.scalar(
        select(IpPortfolioRenewalSeries).where(
            IpPortfolioRenewalSeries.company_id == intent.company_id,
            IpPortfolioRenewalSeries.docket_id == intent.ip_docket_id,
            IpPortfolioRenewalSeries.recipient_membership_id == intent.recipient_membership_id,
        )
    )
    if series is not None:
        series.last_delivery_key = intent.idempotency_key


def synchronize_series(session, *, context, docket_id, legacy_intent=None, now=None, _batch=None):
    """Caller owns Company/docket locks and commits this with canonical particulars."""
    now = now or _now()
    if _batch is not None and docket_id in _batch.dockets:
        docket = _batch.dockets[docket_id]
        version = _batch.versions_by_docket.get(docket.id)
        if version is None:
            version = _current(session, docket=docket)
        facts = _batch.dates_by_docket.get(docket.id)
        if facts is None:
            facts = current_dates(session, version=version, docket_id=docket.id)
        series = _batch.series_by_docket.get(docket.id)
        if _batch.policy_error is not None:
            raise _batch.policy_error
        settings = _batch.policy_settings
        due = facts["source_renewal_due_on"]
        today = now.astimezone(ZoneInfo(settings["timezone"])).date()
        if due:
            if docket.id in _batch.stop_reasons_by_docket:
                stopped = _batch.stop_reasons_by_docket[docket.id]
            else:
                stopped = _stop_reason(session, docket=docket, due=due)
        else:
            stopped = None
    else:
        docket = session.get(IpDocketRecord, docket_id)
        version = _current(session, docket=docket)
        facts = current_dates(session, version=version, docket_id=docket.id)
        series = session.scalar(
            select(IpPortfolioRenewalSeries)
            .where(
                IpPortfolioRenewalSeries.company_id == context.company.id,
                IpPortfolioRenewalSeries.docket_id == docket.id,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        due = facts["source_renewal_due_on"]
        settings = policy(session, company=context.company)
        today = now.astimezone(ZoneInfo(settings["timezone"])).date()
        stopped = _stop_reason(session, docket=docket, due=due) if due else None
    if due is None or stopped or due < today:
        if series:
            _cancel(
                session,
                series=series,
                reason="missing_date" if due is None else stopped or "source_overdue",
                now=now,
            )
            series.source_version = version.version
            series.policy_error = series.reconcile_after = None
            for key, value in settings.items():
                setattr(series, key, value)
        return series
    changed = (
        series is None
        or series.policy_error is not None
        or series.cancellation_reason == "recipient_or_source_not_authorized"
        or (
            series.source_version,
            series.due_on,
            series.timezone,
            series.cadence_days,
            series.delivery_time,
            series.policy_version,
        )
        != (
            version.version,
            due,
            settings["timezone"],
            settings["cadence_days"],
            settings["delivery_time"],
            settings["policy_version"],
        )
    )
    if not changed:
        if legacy_intent is not None:
            _attach_legacy(session, series=series, intent=legacy_intent)
        return series
    previous_due = series.due_on if series else None
    if series:
        _cancel(session, series=series, reason="source_or_policy_superseded", now=now)
        series.generation += 1
    else:
        series = IpPortfolioRenewalSeries(
            company_id=context.company.id,
            docket_id=docket.id,
            recipient_membership_id=context.membership.id,
            generation=1,
        )
        session.add(series)
    series.source_version, series.due_on, series.start_on = version.version, due, month_start(due)
    for key, value in settings.items():
        setattr(series, key, value)
    series.cancelled_at = series.cancellation_reason = None
    series.policy_error = series.reconcile_after = None
    first_day = max(series.start_on, today)
    session.flush()
    if previous_due == due and _delivered_today(session, series=series, local_on=today):
        first_day = today + timedelta(days=series.cadence_days)
    series.next_reminder_at = (
        max(
            local_stamp(first_day, timezone=series.timezone, delivery_time=series.delivery_time),
            now,
        )
        if first_day <= due
        else None
    )
    if legacy_intent is None:
        legacy_intent = session.scalar(
            select(NotificationDeliveryIntent)
            .where(
                NotificationDeliveryIntent.company_id == series.company_id,
                NotificationDeliveryIntent.ip_docket_id == docket.id,
                NotificationDeliveryIntent.recipient_membership_id
                == series.recipient_membership_id,
                NotificationDeliveryIntent.source_type == "ip_trademark_particular_version",
                NotificationDeliveryIntent.source_id == version.id,
                NotificationDeliveryIntent.event_type == "renewal_source_date_1month",
                NotificationDeliveryIntent.channel == "in_app",
            )
            .order_by(
                NotificationDeliveryIntent.created_at.desc(), NotificationDeliveryIntent.id.desc()
            )
            .limit(1)
        )
    if legacy_intent is not None:
        _attach_legacy(session, series=series, intent=legacy_intent)
    if _batch is not None:
        _batch.series_by_docket[docket.id] = series
    session.flush()
    return series


def _attach_legacy(session, *, series, intent):
    if intent.status in {"cancelled", "blocked"}:
        return
    if intent.status == "delivered" and intent.in_app_notification_id:
        series.last_delivery_key = intent.idempotency_key
    if series.delivery_time != "09:00":
        from caseops_api.services.notification_delivery import cancel_pending_notification_intents

        cancel_pending_notification_intents(
            session,
            company_id=series.company_id,
            schedule_source_type="ip_portfolio_renewal",
            schedule_source_id=series.docket_id,
            cancellation_reason="renewal_delivery_time_changed",
        )
        return
    occurrence_day = _aware(intent.scheduled_for).astimezone(ZoneInfo(series.timezone)).date()
    existing = session.scalar(
        select(IpPortfolioRenewalOccurrence.id).where(
            IpPortfolioRenewalOccurrence.series_id == series.id,
            IpPortfolioRenewalOccurrence.generation == series.generation,
            IpPortfolioRenewalOccurrence.local_on == occurrence_day,
        )
    )
    if existing is None:
        session.add(
            IpPortfolioRenewalOccurrence(
                company_id=series.company_id,
                docket_id=series.docket_id,
                series_id=series.id,
                generation=series.generation,
                source_version=series.source_version,
                recipient_membership_id=series.recipient_membership_id,
                due_on=series.due_on,
                local_on=occurrence_day,
                scheduled_for=intent.scheduled_for,
                delivery_key=intent.idempotency_key,
            )
        )


def _preferences_allow(session, *, series, now):
    rows = [
        session.scalar(
            select(TenantNotificationPreference).where(
                TenantNotificationPreference.company_id == series.company_id
            )
        ),
        session.scalar(
            select(UserNotificationPreference).where(
                UserNotificationPreference.company_id == series.company_id,
                UserNotificationPreference.membership_id == series.recipient_membership_id,
            )
        ),
    ]
    for row in rows:
        if row is None:
            continue
        if (row.channels_json or {}).get("in_app") is False or (
            row.event_categories_json or {}
        ).get("compliance_deadlines") is False:
            return False
        if row.digest_frequency == "disabled" or "compliance_deadlines" in (
            getattr(row, "opt_out_categories_json", None) or []
        ):
            return False
    return True


def quiet_hours_retry_at(session, *, intent, now, _batch=None):
    if _batch is not None:
        rows = [
            _batch.tenant_pref,
            _batch.user_prefs_by_membership.get(intent.recipient_membership_id),
        ]
    else:
        rows = [
            session.scalar(
                select(TenantNotificationPreference).where(
                    TenantNotificationPreference.company_id == intent.company_id
                )
            ),
            session.scalar(
                select(UserNotificationPreference).where(
                    UserNotificationPreference.company_id == intent.company_id,
                    UserNotificationPreference.membership_id == intent.recipient_membership_id,
                )
            ),
        ]
    candidate = now
    for _ in range(4):
        ends = []
        for row in rows:
            quiet = (row.quiet_hours_json or {}) if row else {}
            if not quiet.get("enabled"):
                continue
            try:
                zone = ZoneInfo(quiet.get("timezone") or "Asia/Kolkata")
                start, end = time.fromisoformat(quiet["start"]), time.fromisoformat(quiet["end"])
                local = candidate.astimezone(zone)
                clock = local.time().replace(tzinfo=None)
                inside = start <= clock < end if start < end else clock >= start or clock < end
                if inside:
                    end_day = local.date() + timedelta(days=int(end <= clock))
                    ends.append(datetime.combine(end_day, end, zone).astimezone(UTC))
            except (KeyError, TypeError, ValueError):
                # Malformed retained policy never authorizes a notification.
                ends.append(now + timedelta(days=1))
        if not ends:
            return candidate if candidate > now else None
        candidate = max(ends)
    return max(candidate, now + timedelta(days=1))


def _effective_delivery_on(session, *, series, now, _batch=None):
    quiet_until = quiet_hours_retry_at(session, intent=series, now=now, _batch=_batch)
    return (quiet_until or now).astimezone(ZoneInfo(series.timezone)).date()


def occurrence_is_current(session, *, intent, now=None):
    now = now or _now()
    pair = session.execute(
        select(IpPortfolioRenewalOccurrence, IpPortfolioRenewalSeries)
        .join(
            IpPortfolioRenewalSeries,
            IpPortfolioRenewalSeries.id == IpPortfolioRenewalOccurrence.series_id,
        )
        .where(
            IpPortfolioRenewalOccurrence.company_id == intent.company_id,
            IpPortfolioRenewalOccurrence.id == intent.source_id,
        )
    ).one_or_none()
    if pair is None:
        return False
    occurrence, series = pair
    docket = session.get(IpDocketRecord, series.docket_id)
    version = _current(session, docket=docket) if docket is not None else None
    company = session.get(Company, intent.company_id)
    if version is None or company is None or _closed(session, docket=docket, due=series.due_on):
        return False
    try:
        settings = policy(session, company=company)
    except HTTPException:
        return False
    facts = current_dates(session, version=version, docket_id=docket.id)
    today = now.astimezone(ZoneInfo(series.timezone)).date()
    return bool(
        intent.channel == "in_app"
        and intent.source_type == SOURCE
        and intent.event_type == EVENT
        and intent.schedule_source_type == SCHEDULE
        and intent.schedule_source_id == series.id
        and intent.ip_docket_id == docket.id
        and intent.recipient_membership_id
        == series.recipient_membership_id
        == occurrence.recipient_membership_id
        and occurrence.delivery_key == intent.idempotency_key
        and occurrence.generation == series.generation
        and series.cancelled_at is None
        and occurrence.source_version == series.source_version == version.version
        and facts["source_renewal_due_on"] == occurrence.due_on == series.due_on
        and series.start_on <= today <= series.due_on
        and (
            occurrence.local_on == today
            or (
                series.start_on <= occurrence.local_on < today
                and intent.status == "retry_scheduled"
                and intent.suppression_reason == "renewal_quiet_hours"
                and intent.next_attempt_at is not None
                and now
                < local_stamp(
                    occurrence.local_on + timedelta(days=series.cadence_days),
                    timezone=series.timezone,
                    delivery_time=series.delivery_time,
                )
            )
        )
        and not _delivered_today(
            session,
            series=series,
            local_on=_effective_delivery_on(session, series=series, now=now),
        )
        and all(getattr(series, key) == value for key, value in settings.items())
        and _preferences_allow(session, series=series, now=now)
    )


def legacy_occurrence_is_current(session, *, intent, now):
    """Additional recurrence/preferences fence; never replaces import provenance."""
    company = session.get(Company, intent.company_id)
    if company is None:
        return False
    try:
        settings = policy(session, company=company)
    except HTTPException:
        return False
    try:
        due = date.fromisoformat((intent.metadata_json or {})["source_due_on"])
    except (KeyError, TypeError, ValueError):
        return False
    today = now.astimezone(ZoneInfo(settings["timezone"])).date()
    docket = session.get(IpDocketRecord, intent.ip_docket_id)
    if (
        docket is None
        or due < today
        or today < month_start(due)
        or _closed(session, docket=docket, due=due)
    ):
        return False
    if not _preferences_allow(
        session,
        series=SimpleNamespace(
            company_id=intent.company_id,
            recipient_membership_id=intent.recipient_membership_id,
            timezone=settings["timezone"],
        ),
        now=now,
    ):
        return False
    occurrence = session.scalar(
        select(IpPortfolioRenewalOccurrence).where(
            IpPortfolioRenewalOccurrence.company_id == intent.company_id,
            IpPortfolioRenewalOccurrence.delivery_key == intent.idempotency_key,
        )
    )
    if occurrence is None:
        return settings["delivery_time"] == "09:00"
    series = session.get(IpPortfolioRenewalSeries, occurrence.series_id)
    return bool(
        series
        and not series.cancelled_at
        and series.generation == occurrence.generation
        and series.source_version == occurrence.source_version == docket.current_version
        and occurrence.local_on <= today
        and occurrence.due_on == series.due_on == due
        and all(getattr(series, key) == value for key, value in settings.items())
    )


def _format_bounded_classes(class_numbers: list[int], *, max_chars: int = 55) -> str:
    if not class_numbers:
        return ""
    tokens = [str(n) for n in class_numbers]
    joined = ", ".join(tokens)
    if len(joined) <= max_chars:
        return joined
    included: list[str] = []
    for idx, token in enumerate(tokens):
        remaining_count = len(tokens) - (idx + 1)
        suffix = f" (+{remaining_count} more)" if remaining_count > 0 else ""
        candidate = ", ".join([*included, token]) + suffix
        if len(candidate) > max_chars and included:
            rest = len(tokens) - len(included)
            return f"{', '.join(included)} (+{rest} more)"
        included.append(token)
    return ", ".join(included)


def occurrence_body(session, *, occurrence, version, docket, now, timezone, _batch=None):
    data = (version.representation_json if version is not None else None) or {}
    mark_raw = data.get("word_mark") or data.get("text")
    mark = mark_raw.strip() if isinstance(mark_raw, str) else ""
    label = (mark or docket.title or "IP record").strip()[:120]
    classes = _format_bounded_classes(
        source_class_numbers(version.classes_json if version is not None else None),
        max_chars=55,
    )
    if _batch is not None and docket.id in _batch.primary_app_numbers_by_docket:
        number = _batch.primary_app_numbers_by_docket[docket.id]
    else:
        number = session.scalar(
            select(IpIdentifier.raw_value)
            .where(
                IpIdentifier.company_id == docket.company_id,
                IpIdentifier.docket_id == docket.id,
                IpIdentifier.identifier_kind == "application",
                IpIdentifier.is_primary.is_(True),
                IpIdentifier.effective_until.is_(None),
                IpIdentifier.superseded_by_identifier_id.is_(None),
            )
            .order_by(IpIdentifier.created_at.desc(), IpIdentifier.id.desc())
            .limit(1)
        )
    remaining = (occurrence.due_on - now.astimezone(ZoneInfo(timezone)).date()).days
    if remaining < 0:
        overdue_days = abs(remaining)
        urgency = f"Renewal overdue by {overdue_days} {'day' if overdue_days == 1 else 'days'}"
    elif remaining == 0:
        urgency = "Renewal due today"
    elif remaining == 1:
        urgency = "Renewal due in 1 day"
    else:
        urgency = f"Renewal due in {remaining} days"
    return (
        f"{label}; application {str(number or 'not recorded')[:65]}; "
        f"classes {classes or 'not recorded'}. "
        f"{urgency}. Source date {format_display_date(occurrence.due_on)} "
        "(not a verified legal deadline). "
        f"/app/ip?docket={docket.id}"
    )


def source_class_numbers(rows):
    parsed: set[int] = set()
    for row in rows or []:
        raw = row.get("class_number") if isinstance(row, dict) else row
        if type(raw) is int and 1 <= raw <= 45:
            parsed.add(raw)
        elif isinstance(raw, str) and raw.strip().isdigit():
            value = int(raw.strip())
            if 1 <= value <= 45:
                parsed.add(value)
    return sorted(parsed)


def advance_series(session, *, context, docket_id, now=None, _batch=None):
    from caseops_api.services.notification_delivery import enqueue_notification_delivery_intent

    now = now or _now()
    if _batch is not None and docket_id in _batch.dockets:
        docket = _batch.dockets[docket_id]
        series = synchronize_series(
            session, context=context, docket_id=docket.id, now=now, _batch=_batch
        )
    else:
        docket = _docket_or_404(
            session,
            context=context,
            docket_id=docket_id,
            for_update=True,
            required_capability="ip:read",
        )
        series = synchronize_series(session, context=context, docket_id=docket.id, now=now)
    if series is None or series.next_reminder_at is None or _aware(series.next_reminder_at) > now:
        return False
    today = now.astimezone(ZoneInfo(series.timezone)).date()
    # Missed pending occurrences are cancelled, not replayed as a historical burst.
    old_keys = select(IpPortfolioRenewalOccurrence.delivery_key).where(
        IpPortfolioRenewalOccurrence.company_id == series.company_id,
        IpPortfolioRenewalOccurrence.series_id == series.id,
        IpPortfolioRenewalOccurrence.docket_id == series.docket_id,
        IpPortfolioRenewalOccurrence.source_version == series.source_version,
        IpPortfolioRenewalOccurrence.generation == series.generation,
        IpPortfolioRenewalOccurrence.local_on < today,
    )
    from sqlalchemy import update

    session.execute(
        update(NotificationDeliveryIntent)
        .where(
            NotificationDeliveryIntent.company_id == series.company_id,
            NotificationDeliveryIntent.idempotency_key.in_(old_keys),
            NotificationDeliveryIntent.status.in_(("queued", "retry_scheduled")),
        )
        .values(
            status="cancelled",
            suppression_reason="missed_occurrence_superseded",
            next_attempt_at=None,
        )
    )
    occurrence = session.scalar(
        select(IpPortfolioRenewalOccurrence).where(
            IpPortfolioRenewalOccurrence.series_id == series.id,
            IpPortfolioRenewalOccurrence.generation == series.generation,
            IpPortfolioRenewalOccurrence.local_on == today,
        )
    )
    # An overnight quiet slot delivers tomorrow, not again on today's receipt day.
    delivery_on = _effective_delivery_on(session, series=series, now=now, _batch=_batch)
    if occurrence is None and not _delivered_today(session, series=series, local_on=delivery_on):
        occurrence = IpPortfolioRenewalOccurrence(
            company_id=series.company_id,
            docket_id=series.docket_id,
            series_id=series.id,
            generation=series.generation,
            source_version=series.source_version,
            recipient_membership_id=series.recipient_membership_id,
            due_on=series.due_on,
            local_on=today,
            scheduled_for=now,
        )
        session.add(occurrence)
        session.flush()
        recipient = (
            _batch.memberships.get(series.recipient_membership_id)
            if _batch is not None
            else None
        ) or session.get(CompanyMembership, series.recipient_membership_id)
        version = (
            _batch.versions_by_docket.get(docket.id) if _batch is not None else None
        ) or _current(session, docket=docket)
        intent = enqueue_notification_delivery_intent(
            session,
            context=context,
            recipient_membership=recipient,
            channel="in_app",
            event_type=EVENT,
            source_type=SOURCE,
            source_id=occurrence.id,
            ip_docket=docket,
            title="Trademark renewal due soon",
            body=occurrence_body(
                session,
                occurrence=occurrence,
                version=version,
                docket=docket,
                now=now,
                timezone=series.timezone,
                _batch=_batch,
            ),
            scheduled_for=now,
            schedule_source_type=SCHEDULE,
            schedule_source_id=series.id,
        )
        if intent is not None:
            occurrence.delivery_key = intent.idempotency_key
            intent.metadata_json = {
                "source_due_on": series.due_on.isoformat(),
                "occurrence_on": today.isoformat(),
                "source_version": series.source_version,
            }
    next_day = today + timedelta(days=series.cadence_days)
    series.next_reminder_at = (
        local_stamp(next_day, timezone=series.timezone, delivery_time=series.delivery_time)
        if next_day <= series.due_on
        else None
    )
    session.flush()
    return True


def _batch_stop_reasons(session, *, company_id, dockets, due_by_docket):
    """Set-based equivalent of `_stop_reason` for one tenant chunk."""
    reasons: dict[str, str | None] = {}
    operational_ids: list[str] = []
    for docket_id, due in due_by_docket.items():
        docket = dockets.get(docket_id)
        if docket is None or due is None:
            continue
        if (
            not docket.is_active
            or docket.archived_by_matter_disposal
            or docket.status in _TERMINAL_DOCKET_STATUSES
        ):
            reasons[docket_id] = "source_docket_terminal"
        else:
            operational_ids.append(docket_id)
    if not operational_ids:
        return reasons

    app_rows = session.execute(
        select(TrademarkApplication.docket_id, TrademarkApplication.is_active).where(
            TrademarkApplication.company_id == company_id,
            TrademarkApplication.docket_id.in_(operational_ids),
        )
    ).all()
    has_any_app: set[str] = set()
    has_active_app: set[str] = set()
    for docket_id, is_active in app_rows:
        has_any_app.add(docket_id)
        if is_active:
            has_active_app.add(docket_id)

    term_check_ids: list[str] = []
    for docket_id in operational_ids:
        if docket_id in has_any_app and docket_id not in has_active_app:
            reasons[docket_id] = "source_applications_terminal"
        else:
            term_check_ids.append(docket_id)

    if not term_check_ids:
        return reasons

    due_dates = sorted({due_by_docket[docket_id] for docket_id in term_check_ids})
    term_rows = session.execute(
        select(
            IpRenewalTerm.docket_id,
            IpRenewalTerm.term_sequence,
            IpRenewalTerm.state,
            IpDeadline.state,
            IpDeadline.result_on,
        )
        .join(IpDeadline, IpDeadline.id == IpRenewalTerm.renewal_deadline_id)
        .where(
            IpRenewalTerm.company_id == company_id,
            IpRenewalTerm.docket_id.in_(term_check_ids),
            IpDeadline.company_id == company_id,
            IpDeadline.result_on.in_(due_dates),
        )
    ).all()
    matching_by_docket: dict[str, list[tuple[int, str, str]]] = defaultdict(list)
    for docket_id, term_seq, term_state, deadline_state, result_on in term_rows:
        if result_on == due_by_docket.get(docket_id):
            matching_by_docket[docket_id].append((term_seq, term_state, deadline_state))

    for docket_id in term_check_ids:
        rows = matching_by_docket.get(docket_id)
        if not rows:
            reasons[docket_id] = None
            continue
        latest_sequence = max(row[0] for row in rows)
        closed_current = False
        active_current = False
        for term_seq, term_state, deadline_state in rows:
            if term_seq != latest_sequence:
                continue
            if term_state in ("completed", "cancelled") or deadline_state in (
                "completed",
                "cancelled",
            ):
                closed_current = True
            else:
                active_current = True
        if closed_current and active_current:
            reasons[docket_id] = "ambiguous_source_renewal_terms"
        elif closed_current:
            reasons[docket_id] = "source_renewal_completed_or_cancelled"
        else:
            reasons[docket_id] = None
    return reasons


def _load_reconcile_batch(session, *, company_id, items):
    """Acquire locks in canonical order and preload tenant/chunk state once."""
    from caseops_api.services import private_retrieval

    private_retrieval.lock_private_authority_writer(session, company_id=company_id)
    company = session.get(Company, company_id)
    docket_ids = sorted({docket_id for docket_id, _creator_id in items})

    initial_series = {
        row.docket_id: row
        for row in session.scalars(
            select(IpPortfolioRenewalSeries).where(
                IpPortfolioRenewalSeries.company_id == company_id,
                IpPortfolioRenewalSeries.docket_id.in_(docket_ids),
            )
        ).all()
    }
    actor_ids = {
        (initial_series[docket_id].recipient_membership_id if docket_id in initial_series else cid)
        for docket_id, cid in items
    }
    memberships = lock_company_memberships_for_assignment(
        session,
        company_id=company_id,
        membership_ids=actor_ids,
    )
    authorized_membership_ids: set[str] = set()
    for membership_id, membership in memberships.items():
        if not membership.is_active or not membership.user.is_active:
            continue
        try:
            require_locked_membership_capability(session, membership, "ip:read")
        except HTTPException:
            continue
        authorized_membership_ids.add(membership_id)

    discovered_matters = dict(
        session.execute(
            select(IpDocketRecord.id, IpDocketRecord.matter_id).where(
                IpDocketRecord.company_id == company_id,
                IpDocketRecord.id.in_(docket_ids),
            )
        ).all()
    )
    linked_matter_ids = sorted(
        {matter_id for matter_id in discovered_matters.values() if matter_id is not None}
    )
    locked_matter_ids: set[str] = set()
    if linked_matter_ids:
        locked_matter_ids = {
            row.id
            for row in session.scalars(
                select(Matter)
                .where(Matter.company_id == company_id, Matter.id.in_(linked_matter_ids))
                .order_by(Matter.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            ).all()
        }

    locked_dockets = {
        row.id: row
        for row in session.scalars(
            select(IpDocketRecord)
            .where(
                IpDocketRecord.company_id == company_id,
                IpDocketRecord.id.in_(docket_ids),
            )
            .order_by(IpDocketRecord.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        ).all()
    }
    raced_docket_ids: set[str] = set()
    for docket_id, docket in locked_dockets.items():
        discovered_matter = discovered_matters.get(docket_id)
        if docket.matter_id != discovered_matter:
            raced_docket_ids.add(docket_id)
        elif discovered_matter is not None and discovered_matter not in locked_matter_ids:
            raced_docket_ids.add(docket_id)

    series_by_docket = {
        row.docket_id: row
        for row in session.scalars(
            select(IpPortfolioRenewalSeries)
            .where(
                IpPortfolioRenewalSeries.company_id == company_id,
                IpPortfolioRenewalSeries.docket_id.in_(docket_ids),
            )
            .order_by(IpPortfolioRenewalSeries.docket_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        ).all()
    }

    config = session.scalar(
        select(IpWorkspaceConfiguration).where(IpWorkspaceConfiguration.company_id == company_id)
    )
    policy_version = config.version if config is not None else 0
    policy_settings = None
    policy_error = None
    try:
        policy_settings = validated_policy(config, company=company)
    except HTTPException as error:
        policy_error = error

    version_rows = session.execute(
        select(IpTrademarkParticularVersion, imported_proof_expression(company_id=company_id))
        .join(
            IpDocketRecord,
            and_(
                IpDocketRecord.id == IpTrademarkParticularVersion.docket_id,
                IpDocketRecord.company_id == IpTrademarkParticularVersion.company_id,
                IpDocketRecord.current_version == IpTrademarkParticularVersion.version,
            ),
        )
        .where(
            IpDocketRecord.company_id == company_id,
            IpDocketRecord.id.in_(docket_ids),
        )
    ).all()
    versions_by_docket = {version.docket_id: version for version, _proven in version_rows}
    dates_by_docket = {
        version.docket_id: current_dates(
            session, version=version, docket_id=version.docket_id, imported_proven=proven
        )
        for version, proven in version_rows
    }

    accessible_docket_ids_by_membership: dict[str, set[str]] = {}
    dockets_by_member: dict[str, list[str]] = defaultdict(list)
    for docket_id, creator_id in items:
        series = series_by_docket.get(docket_id)
        actor_id = series.recipient_membership_id if series is not None else creator_id
        docket = locked_dockets.get(docket_id)
        if (
            actor_id in authorized_membership_ids
            and docket is not None
            and docket_id not in raced_docket_ids
            and docket.is_active
            and not docket.archived_by_matter_disposal
        ):
            dockets_by_member[actor_id].append(docket_id)

    for membership_id, member_docket_ids in dockets_by_member.items():
        membership = memberships[membership_id]
        member_context = SessionContext(
            company=company, membership=membership, user=membership.user
        )
        accessible_docket_ids_by_membership[membership_id] = set(
            session.scalars(
                select(IpDocketRecord.id).where(
                    IpDocketRecord.id.in_(member_docket_ids),
                    IpDocketRecord.company_id == company_id,
                    visible_ip_dockets_filter(session, context=member_context),
                )
            ).all()
        )

    stop_reasons_by_docket: dict[str, str | None] = {}
    tenant_pref = None
    user_prefs_by_membership: dict[str, UserNotificationPreference] = {}
    primary_app_numbers_by_docket: dict[str, str | None] = {}
    if policy_error is None:
        due_by_docket = {
            docket_id: facts["source_renewal_due_on"]
            for docket_id, facts in dates_by_docket.items()
            if facts["source_renewal_due_on"] is not None
        }
        stop_reasons_by_docket = _batch_stop_reasons(
            session,
            company_id=company_id,
            dockets=locked_dockets,
            due_by_docket=due_by_docket,
        )
        tenant_pref = session.scalar(
            select(TenantNotificationPreference).where(
                TenantNotificationPreference.company_id == company_id
            )
        )
        if memberships:
            user_prefs_by_membership = {
                pref.membership_id: pref
                for pref in session.scalars(
                    select(UserNotificationPreference).where(
                        UserNotificationPreference.company_id == company_id,
                        UserNotificationPreference.membership_id.in_(sorted(memberships)),
                    )
                ).all()
            }
        primary_app_numbers_by_docket = {docket_id: None for docket_id in docket_ids}
        for docket_id, raw_value in session.execute(
            select(IpIdentifier.docket_id, IpIdentifier.raw_value)
            .where(
                IpIdentifier.company_id == company_id,
                IpIdentifier.docket_id.in_(docket_ids),
                IpIdentifier.identifier_kind == "application",
                IpIdentifier.is_primary.is_(True),
                IpIdentifier.effective_until.is_(None),
                IpIdentifier.superseded_by_identifier_id.is_(None),
            )
            .order_by(IpIdentifier.docket_id, IpIdentifier.id)
        ).all():
            if primary_app_numbers_by_docket.get(docket_id) is None:
                primary_app_numbers_by_docket[docket_id] = raw_value

    return _ReconcileBatch(
        company=company,
        policy_version=policy_version,
        policy_settings=policy_settings,
        policy_error=policy_error,
        memberships=memberships,
        authorized_membership_ids=authorized_membership_ids,
        dockets=locked_dockets,
        raced_docket_ids=raced_docket_ids,
        series_by_docket=series_by_docket,
        accessible_docket_ids_by_membership=accessible_docket_ids_by_membership,
        versions_by_docket=versions_by_docket,
        dates_by_docket=dates_by_docket,
        stop_reasons_by_docket=stop_reasons_by_docket,
        tenant_pref=tenant_pref,
        user_prefs_by_membership=user_prefs_by_membership,
        primary_app_numbers_by_docket=primary_app_numbers_by_docket,
    )


def _record_blocked_reconcile(
    session,
    *,
    company_id,
    docket_id,
    creator_id,
    context,
    docket,
    series,
    policy_version,
    invalid_policy,
    now,
    version=None,
    dates=None,
):
    if series is None and docket is not None and not invalid_policy:
        try:
            series = synchronize_series(
                session, context=context, docket_id=docket_id, now=now
            )
        except HTTPException as policy_error:
            if (
                not isinstance(policy_error.detail, dict)
                or policy_error.detail.get("code") != INVALID_POLICY
            ):
                raise
            invalid_policy = True
    if series is None and docket is not None and invalid_policy:
        current_version = version if version is not None else _current(session, docket=docket)
        current_facts = (
            dates
            if dates is not None
            else current_dates(session, version=current_version, docket_id=docket_id)
        )
        due = current_facts["source_renewal_due_on"]
        if due is not None:
            series = IpPortfolioRenewalSeries(
                company_id=company_id,
                docket_id=docket_id,
                source_version=docket.current_version,
                generation=1,
                due_on=due,
                start_on=month_start(due),
                recipient_membership_id=creator_id,
                policy_version=policy_version,
                policy_error=INVALID_POLICY,
                reconcile_after=now + timedelta(minutes=15),
            )
            session.add(series)
    if series is not None:
        _cancel(
            session,
            series=series,
            reason="renewal_policy_invalid"
            if invalid_policy
            else "recipient_or_source_not_authorized",
            now=now,
        )
        series.source_version = docket.current_version
        series.policy_version = policy_version
        series.policy_error = INVALID_POLICY if invalid_policy else None
        series.reconcile_after = now + timedelta(minutes=15)
    if docket is not None:
        from caseops_api.services.audit import record_from_context

        record_from_context(
            session,
            context,
            action="ip_renewal_tracker.reconcile_blocked",
            target_type="ip_renewal_tracker",
            target_id=f"{docket_id}:v{docket.current_version}:p{policy_version}",
            ip_docket_id=docket_id,
            result="failed" if invalid_policy else "denied",
            metadata={
                "reason": INVALID_POLICY
                if invalid_policy
                else "recipient_or_source_not_authorized",
                "source_version": docket.current_version,
                "policy_version": policy_version,
                "retry_after": (now + timedelta(minutes=15)).isoformat(),
            },
        )
    return invalid_policy


def _reconcile_single_fallback(session, *, company_id, docket_id, creator_id, now, counts):
    from caseops_api.services import private_retrieval

    try:
        private_retrieval.lock_private_authority_writer(session, company_id=company_id)
        series = session.scalar(
            select(IpPortfolioRenewalSeries).where(
                IpPortfolioRenewalSeries.company_id == company_id,
                IpPortfolioRenewalSeries.docket_id == docket_id,
            )
        )
        membership = session.get(
            CompanyMembership, series.recipient_membership_id if series else creator_id
        )
        context = SessionContext(
            company=session.get(Company, company_id),
            membership=membership,
            user=membership.user,
        )
        counts["advanced"] += int(
            advance_series(session, context=context, docket_id=docket_id, now=now)
        )
        session.commit()
    except HTTPException as error:
        session.rollback()
        private_retrieval.lock_private_authority_writer(session, company_id=company_id)
        docket = session.scalar(
            select(IpDocketRecord)
            .where(IpDocketRecord.company_id == company_id, IpDocketRecord.id == docket_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        series = session.scalar(
            select(IpPortfolioRenewalSeries)
            .where(
                IpPortfolioRenewalSeries.company_id == company_id,
                IpPortfolioRenewalSeries.docket_id == docket_id,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        invalid_policy = (
            isinstance(error.detail, dict) and error.detail.get("code") == INVALID_POLICY
        )
        policy_version = (
            session.scalar(
                select(IpWorkspaceConfiguration.version).where(
                    IpWorkspaceConfiguration.company_id == company_id
                )
            )
            or 0
        )
        invalid_policy = _record_blocked_reconcile(
            session,
            company_id=company_id,
            docket_id=docket_id,
            creator_id=creator_id,
            context=context,
            docket=docket,
            series=series,
            policy_version=policy_version,
            invalid_policy=invalid_policy,
            now=now,
        )
        session.commit()
        counts["blocked"] += 1
        counts["invalid_policy"] += int(invalid_policy)
    except Exception:
        session.rollback()
        raise


def reconcile_renewal_series(session, *, limit=100, now=None, max_seconds=30):
    """One bounded page; groups by tenant into bounded lock/commit chunks."""
    now = now or _now()
    if not 1 <= limit <= 1000:
        raise ValueError("limit must be between 1 and 1000")
    if not 1 <= max_seconds <= 60:
        raise ValueError("max_seconds must be between 1 and 60")
    deadline = monotonic() + max_seconds
    if session.new or session.dirty or session.deleted:
        raise RuntimeError("Renewal reconciliation requires a clean, worker-owned session.")
    due_threshold = (now.date() - timedelta(days=1)).isoformat()
    raw_json = IpTrademarkParticularVersion.representation_json
    has_raw_due = or_(
        and_(
            raw_json["portfolio_dates"]["renewal_due_date"]["origin"].as_string() == "manual",
            raw_json["portfolio_dates"]["renewal_due_date"]["value"].as_string().is_not(None),
        ),
        raw_json["portfolio_import"]["renewal_due_date"].as_string().is_not(None),
    )
    due_window_match = (
        case(
            (IpPortfolioRenewalSeries.id.is_not(None), literal(1)),
            (
                has_raw_due,
                case(
                    (date_expression("renewal_due_date") >= due_threshold, literal(1)),
                    else_=literal(0),
                ),
            ),
            else_=literal(0),
        )
        == 1
    )
    candidate = (
        select(
            IpDocketRecord.company_id,
            IpDocketRecord.id,
            IpTrademarkParticularVersion.created_by_membership_id,
        )
        .join(
            IpTrademarkParticularVersion,
            and_(
                IpTrademarkParticularVersion.company_id == IpDocketRecord.company_id,
                IpTrademarkParticularVersion.docket_id == IpDocketRecord.id,
                IpTrademarkParticularVersion.version == IpDocketRecord.current_version,
            ),
        )
        .join(
            CompanyMembership,
            and_(
                CompanyMembership.id == IpTrademarkParticularVersion.created_by_membership_id,
                CompanyMembership.company_id == IpDocketRecord.company_id,
            ),
        )
        .join(Company, and_(Company.id == IpDocketRecord.company_id, Company.is_active.is_(True)))
        .outerjoin(
            IpPortfolioRenewalSeries,
            and_(
                IpPortfolioRenewalSeries.company_id == IpDocketRecord.company_id,
                IpPortfolioRenewalSeries.docket_id == IpDocketRecord.id,
            ),
        )
        .outerjoin(
            IpWorkspaceConfiguration,
            IpWorkspaceConfiguration.company_id == IpDocketRecord.company_id,
        )
        .where(
            IpDocketRecord.record_type.in_(TRADEMARK_RECORD_TYPES),
            or_(
                IpPortfolioRenewalSeries.id.is_not(None),
                and_(
                    IpDocketRecord.is_active.is_(True),
                    IpDocketRecord.archived_by_matter_disposal.is_(False),
                    IpDocketRecord.status.not_in(_TERMINAL_DOCKET_STATUSES),
                ),
            ),
            or_(
                IpPortfolioRenewalSeries.reconcile_after.is_(None),
                IpPortfolioRenewalSeries.reconcile_after <= now,
                IpPortfolioRenewalSeries.source_version != IpDocketRecord.current_version,
                IpPortfolioRenewalSeries.policy_version
                != func.coalesce(IpWorkspaceConfiguration.version, 0),
            ),
            due_window_match,
            or_(
                IpPortfolioRenewalSeries.id.is_(None),
                IpPortfolioRenewalSeries.next_reminder_at <= now,
                IpPortfolioRenewalSeries.reconcile_after <= now,
                IpPortfolioRenewalSeries.source_version != IpDocketRecord.current_version,
                IpPortfolioRenewalSeries.policy_version
                != func.coalesce(IpWorkspaceConfiguration.version, 0),
                IpPortfolioRenewalSeries.timezone
                != func.coalesce(IpWorkspaceConfiguration.timezone, Company.timezone),
            ),
        )
        .order_by(IpPortfolioRenewalSeries.next_reminder_at, IpDocketRecord.id)
        .limit(limit)
    )
    selected = list(session.execute(candidate))
    session.rollback()
    counts = {"examined": len(selected), "advanced": 0, "blocked": 0, "invalid_policy": 0}
    grouped: dict[str, list[tuple[str, str]]] = defaultdict(list)
    for company_id, docket_id, creator_id in selected:
        grouped[company_id].append((docket_id, creator_id))

    for company_id, company_items in grouped.items():
        if monotonic() >= deadline:
            break
        for offset in range(0, len(company_items), RECONCILE_TENANT_CHUNK_SIZE):
            if monotonic() >= deadline:
                break
            chunk = company_items[offset : offset + RECONCILE_TENANT_CHUNK_SIZE]
            fallback_items: list[tuple[str, str]] = []
            try:
                batch = _load_reconcile_batch(session, company_id=company_id, items=chunk)
                for docket_id, creator_id in chunk:
                    if monotonic() >= deadline:
                        break
                    series = batch.series_by_docket.get(docket_id)
                    actor_id = (
                        series.recipient_membership_id if series is not None else creator_id
                    )
                    docket = batch.dockets.get(docket_id)
                    accessible = batch.accessible_docket_ids_by_membership.get(actor_id, set())
                    if (
                        docket is None
                        or docket_id in batch.raced_docket_ids
                        or not docket.is_active
                        or docket.archived_by_matter_disposal
                        or actor_id not in batch.authorized_membership_ids
                        or docket_id not in accessible
                    ):
                        fallback_items.append((docket_id, creator_id))
                        continue
                    membership = batch.memberships[actor_id]
                    context = SessionContext(
                        company=batch.company,
                        membership=membership,
                        user=membership.user,
                    )
                    if (
                        batch.policy_error is not None
                        and isinstance(batch.policy_error.detail, dict)
                        and batch.policy_error.detail.get("code") == INVALID_POLICY
                    ):
                        _record_blocked_reconcile(
                            session,
                            company_id=company_id,
                            docket_id=docket_id,
                            creator_id=creator_id,
                            context=context,
                            docket=docket,
                            series=series,
                            policy_version=batch.policy_version,
                            invalid_policy=True,
                            now=now,
                            version=batch.versions_by_docket.get(docket_id),
                            dates=batch.dates_by_docket.get(docket_id),
                        )
                        counts["blocked"] += 1
                        counts["invalid_policy"] += 1
                        continue
                    try:
                        with session.begin_nested():
                            advanced = advance_series(
                                session,
                                context=context,
                                docket_id=docket_id,
                                now=now,
                                _batch=batch,
                            )
                        counts["advanced"] += int(advanced)
                    except HTTPException:
                        fallback_items.append((docket_id, creator_id))
                session.commit()
            except Exception:
                session.rollback()
                raise
            for docket_id, creator_id in fallback_items:
                if monotonic() >= deadline:
                    break
                _reconcile_single_fallback(
                    session,
                    company_id=company_id,
                    docket_id=docket_id,
                    creator_id=creator_id,
                    now=now,
                    counts=counts,
                )
    return counts
