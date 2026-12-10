"""Notification admin queries, suppression/intent recovery, and webhook persistence."""

from __future__ import annotations

import json
from collections.abc import Callable
from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated, Any, Literal
from uuid import uuid4

from pydantic import AfterValidator, BaseModel, ConfigDict, Field
from sqlalchemy import desc, select
from sqlalchemy.orm import Session, selectinload

from caseops_api.core.errors import ConflictError, ForbiddenDomainError, NotFoundError
from caseops_api.db.models import (
    CompanyMembership,
    EmailSuppression,
    HearingReminder,
    HearingReminderDeliveryIntent,
    IpDeadline,
    IpDocketRecord,
    Matter,
    MatterHearing,
    NotificationDeliveryIntent,
)
from caseops_api.services.assignment_memberships import (
    lock_company_memberships_for_assignment,
    require_locked_membership_capability,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.communications import apply_sendgrid_communication_event
from caseops_api.services.email_suppression import recover_suppression
from caseops_api.services.hearing_reminders import apply_sendgrid_event
from caseops_api.services.matter_access import can_access, can_access_ip_docket
from caseops_api.services.matter_operational_guard import matter_is_operational
from caseops_api.services.notification_delivery import (
    apply_notification_provider_event,
    enqueue_notification_delivery_intent,
    materialize_expired_notification_dispatch_claim,
    notification_dispatch_claim_in_flight_detail,
    notification_dispatch_claim_state,
    notification_provider_reconciliation_detail,
    process_notification_delivery_intent,
)
from caseops_api.services.phone_notifications import apply_whatsapp_webhook
from caseops_api.services.security import require_recent_step_up
from caseops_api.services.session_context import SessionContext


def _aware(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


PersistedUTCTimestamp = Annotated[datetime, AfterValidator(_aware)]


class HearingReminderRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    matter_id: str | None
    ip_docket_id: str | None
    hearing_id: str
    recipient_email: str | None
    channel: str
    scheduled_for: PersistedUTCTimestamp
    status: Literal[
        "queued",
        "sent",
        "delivered",
        "failed",
        "cancelled",
    ]
    provider: str | None
    provider_message_id: str | None
    last_error: str | None
    attempts: int
    sent_at: PersistedUTCTimestamp | None
    delivered_at: PersistedUTCTimestamp | None
    created_at: PersistedUTCTimestamp
    updated_at: PersistedUTCTimestamp
    intent_ids: list[str] = Field(default_factory=list)
    delivery_status: str | None = None
    destination_version: int | None = None
    superseded_by_intent_id: str | None = None
    fallback_sent: bool = False


class NotificationIntentRecord(BaseModel):
    id: str
    channel: str
    status: str
    event_type: str
    source_type: str
    source_id: str
    scheduled_for: PersistedUTCTimestamp | None
    attempts: int
    destination_version: int
    destination: str | None
    critical: bool
    suppression_reason: str | None
    fallback_intent_id: str | None
    superseded_by_intent_id: str | None
    recovery_of_intent_id: str | None
    last_error_redacted: str | None
    created_at: PersistedUTCTimestamp
    updated_at: PersistedUTCTimestamp


class EmailSuppressionRecord(BaseModel):
    id: str
    provider: str
    category: str
    affected_address: str
    first_occurrence: PersistedUTCTimestamp
    last_occurrence: PersistedUTCTimestamp
    recovery_action: str | None
    recovered_at: PersistedUTCTimestamp | None
    fallback_sent: bool


class NotificationMetrics(BaseModel):
    due: int
    attempted: int
    delivered: int
    suppressed: int
    bounced: int
    failed: int
    fallback: int
    stale_queue: int
    critical_alerts: int


class HearingReminderListResponse(BaseModel):
    reminders: list[HearingReminderRecord]
    total_queued: int
    total_sent: int
    total_delivered: int
    total_failed: int
    intents: list[NotificationIntentRecord] = Field(default_factory=list)
    suppressions: list[EmailSuppressionRecord] = Field(default_factory=list)
    metrics: NotificationMetrics | None = None


class NotificationTestResponse(BaseModel):
    intent: NotificationIntentRecord
    message: str


class SuppressionRecoveryRequest(BaseModel):
    recovery_action: str = Field(min_length=8, max_length=500)
    replacement_membership_id: str | None = None


class NotificationRecoveryPreview(BaseModel):
    original_intent_id: str
    recoverable: bool
    requires_changed_destination: bool
    next_destination_version: int
    current_status: str
    impact: str


class NotificationRecoveryRequest(BaseModel):
    replacement_membership_id: str | None = None
    recovery_action: str = Field(min_length=8, max_length=500)


class WebhookAckResponse(BaseModel):
    accepted: int
    matched: int


def _intent_record(intent: NotificationDeliveryIntent) -> NotificationIntentRecord:
    snapshot = intent.recipient_snapshot_json or {}
    return NotificationIntentRecord(
        id=intent.id,
        channel=str(intent.channel),
        status=str(intent.status),
        event_type=intent.event_type,
        source_type=intent.source_type,
        source_id=intent.source_id,
        scheduled_for=intent.scheduled_for,
        attempts=intent.attempts,
        destination_version=intent.destination_version,
        destination=str(snapshot.get("destination") or "") or None,
        critical=bool(intent.critical),
        suppression_reason=intent.suppression_reason,
        fallback_intent_id=intent.fallback_intent_id,
        superseded_by_intent_id=intent.superseded_by_intent_id,
        recovery_of_intent_id=intent.recovery_of_intent_id,
        last_error_redacted=intent.last_error_redacted,
        created_at=intent.created_at,
        updated_at=intent.updated_at,
    )


def _recovery_snapshot_value(value: object) -> object:
    if isinstance(value, datetime):
        return _aware(value).isoformat()
    if isinstance(value, (date, time)):
        return value.isoformat()
    if isinstance(value, (dict, list, tuple)):
        return json.dumps(value, sort_keys=True, separators=(",", ":"), default=str)
    return value


def _recovery_row_tuple(row: object | None) -> tuple[tuple[str, object], ...] | None:
    """Capture the exact persisted generation used by one recovery command."""

    if row is None:
        return None
    return tuple(
        (column.name, _recovery_snapshot_value(getattr(row, column.name)))
        for column in row.__table__.columns
    )


def _recovery_target_ids(
    *,
    original: NotificationDeliveryIntent,
    hearing: MatterHearing | None,
    deadline: IpDeadline | None,
) -> tuple[set[str], set[str]]:
    """Return every direct or schedule-derived authority parent id."""

    matter_ids = {value for value in (original.matter_id,) if value is not None}
    docket_ids = {value for value in (original.ip_docket_id,) if value is not None}
    if hearing is not None:
        if hearing.matter_id is not None:
            matter_ids.add(hearing.matter_id)
        if hearing.ip_docket_id is not None:
            docket_ids.add(hearing.ip_docket_id)
    if deadline is not None:
        docket_ids.add(deadline.docket_id)
    return matter_ids, docket_ids


def _admin_notification_response(
    session: Session,
    *,
    company_id: str,
    rows: list[HearingReminder],
    totals: dict[str, int],
    intents: list[NotificationDeliveryIntent],
    limit: int,
) -> HearingReminderListResponse:
    links = (
        list(
            session.scalars(
                select(HearingReminderDeliveryIntent).where(
                    HearingReminderDeliveryIntent.hearing_reminder_id.in_([row.id for row in rows])
                )
            )
        )
        if rows
        else []
    )
    linked_intents = (
        {
            intent.id: intent
            for intent in session.scalars(
                select(NotificationDeliveryIntent).where(
                    NotificationDeliveryIntent.id.in_([link.intent_id for link in links])
                )
            )
        }
        if links
        else {}
    )
    by_reminder: dict[str, list[HearingReminderDeliveryIntent]] = {}
    for link in links:
        by_reminder.setdefault(link.hearing_reminder_id, []).append(link)
    reminder_records: list[HearingReminderRecord] = []
    for row in rows:
        row_links = by_reminder.get(row.id, [])
        primary_link = next((link for link in row_links if link.is_primary), None)
        primary = linked_intents.get(primary_link.intent_id) if primary_link else None
        reminder_records.append(
            HearingReminderRecord.model_validate(row).model_copy(
                update={
                    "intent_ids": [link.intent_id for link in row_links],
                    "delivery_status": str(primary.status) if primary else None,
                    "destination_version": primary.destination_version if primary else None,
                    "superseded_by_intent_id": primary.superseded_by_intent_id if primary else None,
                    "fallback_sent": bool(primary and primary.fallback_intent_id),
                }
            )
        )
    suppressions = list(
        session.scalars(
            select(EmailSuppression)
            .where(EmailSuppression.company_id == company_id)
            .order_by(desc(EmailSuppression.last_event_at))
            .limit(limit)
        )
    )
    all_intents = list(
        session.scalars(
            select(NotificationDeliveryIntent).where(
                NotificationDeliveryIntent.company_id == company_id
            )
        )
    )
    now = datetime.now(UTC)
    due = sum(
        1
        for intent in all_intents
        if str(intent.status) in {"queued", "retry_scheduled"}
        and (intent.scheduled_for is None or _aware(intent.scheduled_for) <= now)
    )
    failed_statuses = {"dead_letter", "blocked"}
    alert_statuses = failed_statuses | {"suppressed", "bounced"}
    return HearingReminderListResponse(
        reminders=reminder_records,
        total_queued=totals["queued"],
        total_sent=totals["sent"],
        total_delivered=totals["delivered"],
        total_failed=totals["failed"],
        intents=[_intent_record(intent) for intent in intents],
        suppressions=[
            EmailSuppressionRecord(
                id=item.id,
                provider=item.provider,
                category=str(item.reason),
                affected_address=item.recipient_email,
                first_occurrence=item.first_event_at,
                last_occurrence=item.last_event_at,
                recovery_action=item.recovery_action,
                recovered_at=item.recovered_at,
                fallback_sent=bool(item.fallback_sent),
            )
            for item in suppressions
        ],
        metrics=NotificationMetrics(
            due=due,
            attempted=sum(intent.attempts > 0 for intent in all_intents),
            delivered=sum(str(intent.status) == "delivered" for intent in all_intents),
            suppressed=sum(str(intent.status) == "suppressed" for intent in all_intents),
            bounced=sum(str(intent.status) == "bounced" for intent in all_intents),
            failed=sum(str(intent.status) in failed_statuses for intent in all_intents),
            fallback=sum(bool(intent.fallback_intent_id) for intent in all_intents),
            stale_queue=sum(
                str(intent.status) in {"queued", "retry_scheduled"}
                and _aware(intent.created_at) <= now - timedelta(minutes=15)
                for intent in all_intents
            ),
            critical_alerts=sum(
                bool(intent.critical) and str(intent.status) in alert_statuses
                for intent in all_intents
            ),
        ),
    )


def apply_sendgrid_events(session: Session, events: list[Any]) -> int:
    matched = 0
    for ev in events:
        if not isinstance(ev, dict):
            continue
        hit_reminder = apply_sendgrid_event(session, event=ev)
        hit_communication = apply_sendgrid_communication_event(
            session,
            event=ev,
        )
        hit_intent = apply_notification_provider_event(session, event=ev)
        if hit_reminder or hit_communication or hit_intent:
            matched += 1
    session.commit()
    return matched


def apply_whatsapp_webhook_events(session: Session, payload: dict[str, Any]) -> dict[str, int]:
    counts = apply_whatsapp_webhook(session, payload=payload)
    session.commit()
    return counts


def list_workspace_notifications(
    session: Session,
    *,
    company_id: str,
    status_filter: str = "all",
    limit: int = 50,
) -> HearingReminderListResponse:
    bounded_limit = max(1, min(limit, 200))
    stmt = (
        select(HearingReminder)
        .where(HearingReminder.company_id == company_id)
        .options(selectinload(HearingReminder.hearing))
        .order_by(
            desc(HearingReminder.scheduled_for),
            desc(HearingReminder.created_at),
        )
        .limit(bounded_limit)
    )
    if status_filter != "all":
        stmt = stmt.where(HearingReminder.status == status_filter)
    rows = list(session.scalars(stmt))

    all_rows = list(
        session.scalars(select(HearingReminder).where(HearingReminder.company_id == company_id))
    )
    totals = {
        "queued": 0,
        "sent": 0,
        "delivered": 0,
        "failed": 0,
    }
    for row in all_rows:
        if row.status in totals:
            totals[row.status] += 1
    intents = list(
        session.scalars(
            select(NotificationDeliveryIntent)
            .where(NotificationDeliveryIntent.company_id == company_id)
            .order_by(
                desc(NotificationDeliveryIntent.created_at),
                desc(NotificationDeliveryIntent.id),
            )
            .limit(bounded_limit)
        )
    )
    return _admin_notification_response(
        session,
        company_id=company_id,
        rows=rows,
        totals=totals,
        intents=intents,
        limit=bounded_limit,
    )


def send_self_service_test_notification(
    session: Session,
    *,
    context: SessionContext,
) -> NotificationTestResponse:
    intent = enqueue_notification_delivery_intent(
        session,
        context=context,
        recipient_membership=context.membership,
        channel="in_app",
        event_type="notification_test",
        source_type="self_service_test",
        source_id=str(uuid4()),
        title="Test notification",
        body="Your CaseOps in-app notification channel is working.",
    )
    if intent is None:
        raise ConflictError("The current notification target is not eligible.")
    process_notification_delivery_intent(
        session,
        intent_id=intent.id,
        context=context,
    )
    record_from_context(
        session,
        context,
        action="notification.test.completed",
        target_type="notification_delivery_intent",
        target_id=intent.id,
        metadata={"channel": "in_app", "external_calls": 0},
    )
    session.commit()
    session.refresh(intent)
    return NotificationTestResponse(
        intent=_intent_record(intent),
        message="In-app test delivered without contacting an external provider.",
    )


def recover_email_suppression(
    session: Session,
    *,
    context: SessionContext,
    suppression_id: str,
    payload: SuppressionRecoveryRequest,
) -> EmailSuppressionRecord:
    suppression = session.scalar(
        select(EmailSuppression).where(
            EmailSuppression.id == suppression_id,
            EmailSuppression.company_id == context.company.id,
        )
    )
    if suppression is None:
        raise NotFoundError("Suppression not found.")
    if suppression.recovered_at is not None:
        raise ConflictError("Suppression has already been recovered.")
    if suppression.reason == "bounce":
        if not payload.replacement_membership_id:
            raise ConflictError("Permanent bounce recovery requires a changed destination.")
        replacement = session.scalar(
            select(CompanyMembership).where(
                CompanyMembership.id == payload.replacement_membership_id,
                CompanyMembership.company_id == context.company.id,
                CompanyMembership.is_active.is_(True),
            )
        )
        if (
            replacement is None
            or replacement.user is None
            or replacement.user.email.strip().lower() == suppression.recipient_email
        ):
            raise ConflictError(
                "Permanent bounce recovery requires a different active destination."
            )
    recover_suppression(
        session,
        suppression=suppression,
        recovered_by_membership_id=context.membership.id,
        recovery_action=payload.recovery_action,
    )
    record_from_context(
        session,
        context,
        action="notification.suppression.recovered",
        target_type="email_suppression",
        target_id=suppression.id,
        metadata={
            "provider": suppression.provider,
            "category": suppression.reason,
            "changed_destination": bool(payload.replacement_membership_id),
        },
    )
    session.commit()
    return EmailSuppressionRecord(
        id=suppression.id,
        provider=suppression.provider,
        category=str(suppression.reason),
        affected_address=suppression.recipient_email,
        first_occurrence=suppression.first_event_at,
        last_occurrence=suppression.last_event_at,
        recovery_action=suppression.recovery_action,
        recovered_at=suppression.recovered_at,
        fallback_sent=bool(suppression.fallback_sent),
    )


def preview_admin_notification_recovery(
    session: Session,
    *,
    context: SessionContext,
    intent_id: str,
) -> NotificationRecoveryPreview:
    intent = session.scalar(
        select(NotificationDeliveryIntent).where(
            NotificationDeliveryIntent.id == intent_id,
            NotificationDeliveryIntent.company_id == context.company.id,
        )
    )
    if intent is None:
        raise NotFoundError("Intent not found.")
    recoverable = (
        str(intent.status)
        in {"blocked", "suppressed", "bounced", "dead_letter", "retry_scheduled"}
        and notification_dispatch_claim_state(intent) == "none"
    )
    return NotificationRecoveryPreview(
        original_intent_id=intent.id,
        recoverable=recoverable,
        requires_changed_destination=str(intent.status) == "bounced",
        next_destination_version=intent.destination_version + 1,
        current_status=str(intent.status),
        impact=(
            "Creates a new immutable destination/version and retains the original attempts, "
            "provider events, fallback, and failure evidence."
        ),
    )


def recover_admin_notification_intent(
    session: Session,
    *,
    context: SessionContext,
    intent_id: str,
    payload: NotificationRecoveryRequest,
    lock_memberships_fn: Callable[..., dict[str, CompanyMembership]] = (
        lock_company_memberships_for_assignment
    ),
    enqueue_intent_fn: Callable[..., NotificationDeliveryIntent | None] = (
        enqueue_notification_delivery_intent
    ),
) -> NotificationTestResponse:
    company_id = context.company.id
    actor_membership_id = context.membership.id

    # Advisory-only discovery comes first. No row lock is acquired until the
    # complete recipient and authority graph is known, so the write phase can
    # follow the one canonical Membership/User -> Matter -> docket -> schedule
    # source -> Intent order.
    advisory_original = session.scalar(
        select(NotificationDeliveryIntent).where(
            NotificationDeliveryIntent.id == intent_id,
            NotificationDeliveryIntent.company_id == company_id,
        )
    )
    if advisory_original is None:
        raise NotFoundError("Intent not found.")
    advisory_original_tuple = _recovery_row_tuple(advisory_original)
    target_id = payload.replacement_membership_id or advisory_original.recipient_membership_id
    if not target_id:
        raise ConflictError("Choose an active internal replacement destination for this recovery.")

    schedule_type = advisory_original.schedule_source_type
    schedule_id = advisory_original.schedule_source_id
    advisory_hearing = (
        session.scalar(
            select(MatterHearing).where(
                MatterHearing.id == schedule_id,
                MatterHearing.company_id == company_id,
            )
        )
        if schedule_type == "matter_hearing" and schedule_id
        else None
    )
    advisory_deadline = (
        session.scalar(
            select(IpDeadline).where(
                IpDeadline.id == schedule_id,
                IpDeadline.company_id == company_id,
            )
        )
        if schedule_type == "ip_deadline" and schedule_id
        else None
    )
    advisory_hearing_tuple = _recovery_row_tuple(advisory_hearing)
    advisory_deadline_tuple = _recovery_row_tuple(advisory_deadline)
    matter_ids, docket_ids = _recovery_target_ids(
        original=advisory_original,
        hearing=advisory_hearing,
        deadline=advisory_deadline,
    )
    advisory_dockets = (
        list(
            session.scalars(
                select(IpDocketRecord)
                .where(
                    IpDocketRecord.company_id == company_id,
                    IpDocketRecord.id.in_(sorted(docket_ids)),
                )
                .order_by(IpDocketRecord.id)
            ).all()
        )
        if docket_ids
        else []
    )
    advisory_docket_tuples = {row.id: _recovery_row_tuple(row) for row in advisory_dockets}
    matter_ids.update(row.matter_id for row in advisory_dockets if row.matter_id is not None)

    locked_memberships = lock_memberships_fn(
        session,
        company_id=company_id,
        membership_ids=(actor_membership_id, target_id),
    )
    locked_actor = locked_memberships.get(actor_membership_id)
    if locked_actor is None:
        raise ForbiddenDomainError("Active notification administrator membership is required.")
    require_locked_membership_capability(
        session,
        locked_actor,
        "notifications:manage",
    )
    context = SessionContext(
        company=context.company,
        membership=locked_actor,
        user=locked_actor.user,
    )
    require_recent_step_up(
        session,
        context=context,
        purpose="destructive_action",
    )
    replacement = locked_memberships.get(target_id)
    if (
        replacement is None
        or not replacement.is_active
        or replacement.user is None
        or not replacement.user.is_active
    ):
        raise ConflictError(
            {
                "code": "notification_recovery_destination_inactive",
                "message": "Recovery destination is not an active workspace membership.",
            }
        )

    locked_matters = (
        list(
            session.scalars(
                select(Matter)
                .where(
                    Matter.company_id == company_id,
                    Matter.id.in_(sorted(matter_ids)),
                )
                .order_by(Matter.id)
                .with_for_update(of=Matter)
                .execution_options(populate_existing=True)
            ).all()
        )
        if matter_ids
        else []
    )
    matter_by_id = {row.id: row for row in locked_matters}
    locked_dockets = (
        list(
            session.scalars(
                select(IpDocketRecord)
                .where(
                    IpDocketRecord.company_id == company_id,
                    IpDocketRecord.id.in_(sorted(docket_ids)),
                )
                .order_by(IpDocketRecord.id)
                .with_for_update(of=IpDocketRecord)
                .execution_options(populate_existing=True)
            ).all()
        )
        if docket_ids
        else []
    )
    docket_by_id = {row.id: row for row in locked_dockets}
    locked_deadline = (
        session.scalar(
            select(IpDeadline)
            .where(
                IpDeadline.id == schedule_id,
                IpDeadline.company_id == company_id,
            )
            .with_for_update(of=IpDeadline)
            .execution_options(populate_existing=True)
        )
        if schedule_type == "ip_deadline" and schedule_id
        else None
    )
    locked_hearing = (
        session.scalar(
            select(MatterHearing)
            .where(
                MatterHearing.id == schedule_id,
                MatterHearing.company_id == company_id,
            )
            .with_for_update(of=MatterHearing)
            .execution_options(populate_existing=True)
        )
        if schedule_type == "matter_hearing" and schedule_id
        else None
    )
    original = session.scalar(
        select(NotificationDeliveryIntent)
        .where(
            NotificationDeliveryIntent.id == intent_id,
            NotificationDeliveryIntent.company_id == company_id,
        )
        .with_for_update(of=NotificationDeliveryIntent)
        .execution_options(populate_existing=True)
    )
    if original is None:
        raise NotFoundError("Intent not found.")
    parent_generation_changed = any(
        _recovery_row_tuple(docket_by_id.get(docket_id)) != advisory_docket_tuples.get(docket_id)
        for docket_id in docket_ids
    )
    schedule_generation_changed = bool(
        _recovery_row_tuple(locked_hearing) != advisory_hearing_tuple
        or _recovery_row_tuple(locked_deadline) != advisory_deadline_tuple
    )
    if (
        _recovery_row_tuple(original) != advisory_original_tuple
        or parent_generation_changed
        or schedule_generation_changed
    ):
        raise ConflictError(
            {
                "code": "notification_recovery_state_changed",
                "message": (
                    "Notification recovery authority changed while the command was "
                    "being fenced. Refresh the preview and retry."
                ),
            }
        )
    claim_state = notification_dispatch_claim_state(original)
    if claim_state != "none":
        if claim_state == "expired":
            materialize_expired_notification_dispatch_claim(original)
            session.add(original)
            claim_state = notification_dispatch_claim_state(original)
        record_from_context(
            session,
            context,
            action="notification.delivery.recovery_denied",
            target_type="notification_delivery_intent",
            target_id=original.id,
            result="denied",
            metadata={
                "reason": (
                    "provider_dispatch_in_flight"
                    if claim_state == "live"
                    else "provider_outcome_unknown"
                ),
                "channel": str(original.channel),
            },
        )
        session.commit()
        raise ConflictError(
            notification_dispatch_claim_in_flight_detail()
            if claim_state == "live"
            else notification_provider_reconciliation_detail()
        )
    if str(original.status) not in {
        "blocked",
        "suppressed",
        "bounced",
        "dead_letter",
        "retry_scheduled",
    }:
        raise ConflictError(
            "Only failed, suppressed, bounced, blocked, or retrying intents are recoverable."
        )

    current_matter_ids, current_docket_ids = _recovery_target_ids(
        original=original,
        hearing=locked_hearing,
        deadline=locked_deadline,
    )
    if (
        len(current_matter_ids) > 1
        or len(current_docket_ids) > 1
        or (current_matter_ids and current_docket_ids)
    ):
        raise ConflictError(
            {
                "code": "notification_recovery_target_conflict",
                "message": "Notification and schedule authority targets do not agree.",
            }
        )
    target_matter_id = next(iter(current_matter_ids), None)
    target_docket_id = next(iter(current_docket_ids), None)
    target_matter = matter_by_id.get(target_matter_id) if target_matter_id is not None else None
    target_docket = docket_by_id.get(target_docket_id) if target_docket_id is not None else None
    schedule_invalid = bool(
        (schedule_type == "matter_hearing" and locked_hearing is None)
        or (schedule_type == "ip_deadline" and locked_deadline is None)
        or (
            locked_hearing is not None
            and str(locked_hearing.status) not in {"scheduled", "adjourned"}
        )
        or (
            locked_deadline is not None
            and str(locked_deadline.state) not in {"confirmed", "overdue"}
        )
    )
    replacement_context = SessionContext(
        company=context.company,
        membership=replacement,
        user=replacement.user,
    )
    target_permitted = not schedule_invalid
    if target_matter_id is not None:
        target_permitted = bool(
            target_permitted
            and target_matter is not None
            and matter_is_operational(target_matter)
            and can_access(
                session,
                context=replacement_context,
                matter=target_matter,
            )
        )
    if target_docket_id is not None:
        linked_matter = (
            matter_by_id.get(target_docket.matter_id)
            if target_docket is not None and target_docket.matter_id is not None
            else None
        )
        target_permitted = bool(
            target_permitted
            and target_docket is not None
            and target_docket.is_active
            and not target_docket.archived_by_matter_disposal
            and can_access_ip_docket(
                session,
                context=replacement_context,
                docket=target_docket,
            )
            and (
                target_docket.matter_id is None
                or (
                    linked_matter is not None
                    and matter_is_operational(linked_matter)
                    and can_access(
                        session,
                        context=replacement_context,
                        matter=linked_matter,
                    )
                )
            )
        )
    if not target_permitted:
        raise ConflictError(
            {
                "code": "notification_recovery_target_access_denied",
                "message": (
                    "Recovery destination no longer has access to the exact "
                    "notification authority target."
                ),
            }
        )
    original_destination = str((original.recipient_snapshot_json or {}).get("destination") or "")
    if (
        str(original.status) == "bounced"
        and replacement.user.email.strip().lower() == original_destination.strip().lower()
    ):
        raise ConflictError("Permanent bounce recovery requires a changed destination.")
    new_version = original.destination_version + 1
    recovered = enqueue_intent_fn(
        session,
        context=context,
        recipient_membership=replacement,
        channel=str(original.channel),
        event_type=original.event_type,
        source_type="notification_recovery",
        source_id=original.id,
        matter=target_matter,
        ip_docket=target_docket,
        notification_rule_id=original.notification_rule_id,
        title=original.title or "Recovered notification",
        body=original.body or "Open CaseOps to review this recovered notification.",
        destination_version=new_version,
        critical=bool(original.critical),
        escalation_membership=replacement,
        recovery_of_intent_id=original.id,
        schedule_source_type=original.schedule_source_type,
        schedule_source_id=original.schedule_source_id,
    )
    if recovered is None:
        raise ConflictError("Recovery destination is not permitted for the source record.")
    original.superseded_by_intent_id = recovered.id
    session.add(original)
    record_from_context(
        session,
        context,
        action="notification.delivery.recovered",
        target_type="notification_delivery_intent",
        target_id=recovered.id,
        matter_id=target_matter_id,
        ip_docket_id=target_docket_id,
        metadata={
            "original_intent_id": original.id,
            "destination_version": new_version,
            "changed_destination": replacement.id != original.recipient_membership_id,
            "recovery_action": payload.recovery_action,
        },
    )
    if recovered.channel == "in_app":
        process_notification_delivery_intent(
            session,
            intent_id=recovered.id,
            context=context,
        )
    session.commit()
    session.refresh(recovered)
    return NotificationTestResponse(
        intent=_intent_record(recovered),
        message="Recovery intent created; original delivery evidence remains immutable.",
    )


__all__ = [
    "EmailSuppressionRecord",
    "HearingReminderListResponse",
    "HearingReminderRecord",
    "NotificationIntentRecord",
    "NotificationMetrics",
    "NotificationRecoveryPreview",
    "NotificationRecoveryRequest",
    "NotificationTestResponse",
    "PersistedUTCTimestamp",
    "SuppressionRecoveryRequest",
    "WebhookAckResponse",
    "_aware",
    "_intent_record",
    "apply_sendgrid_events",
    "apply_whatsapp_webhook_events",
    "list_workspace_notifications",
    "preview_admin_notification_recovery",
    "recover_admin_notification_intent",
    "recover_email_suppression",
    "send_self_service_test_notification",
]
