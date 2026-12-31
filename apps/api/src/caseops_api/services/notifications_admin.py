"""Notification admin queries, suppression/intent recovery, and webhook persistence."""

from __future__ import annotations

import json
import re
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
from caseops_api.schemas.phone_channels import (
    PhoneTestMessageRequest,
    PhoneTestMessageResponse,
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
from caseops_api.services.security import require_recent_step_up
from caseops_api.services.session_context import SessionContext

TEST_MESSAGE_COOLDOWN = timedelta(seconds=60)
TEST_MESSAGE_MAX_PER_HOUR = 10
_STOP_WORDS = frozenset({"stop", "stop all", "unsubscribe", "opt out", "optout", "cancel"})
_INBOUND_VERIFY_PATTERN = re.compile(
    r"^\s*(?:caseops\s+)?verify\s*[:#-]?\s*([0-9]{6})\s*$",
    re.IGNORECASE,
)
_INBOUND_RESET_PATTERN = re.compile(
    r"^\s*(?:caseops\s+)?reset\s*[:#-]?\s*([0-9]{6})\s*$",
    re.IGNORECASE,
)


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



def send_phone_test_message(
    session: Session,
    *,
    context: SessionContext,
    payload: PhoneTestMessageRequest,
) -> PhoneTestMessageResponse:
    """Send one guarded self-service SMS/WhatsApp template test to the caller.

    Exercises the exact durable ``NotificationDeliveryIntent`` ->
    ``dispatch_phone_intent`` -> provider HTTP -> spend reservation -> webhook
    receipt pipeline using the caller's own verified, opted-in phone number.
    Automated test traffic remains blocked by ``assert_paid_provider_call_allowed``.
    """

    from http import HTTPStatus

    from caseops_api.db.models import NotificationDeliveryEvent, NotificationDeliveryStatus
    from caseops_api.services.durable_workflows import redact_identifier
    from caseops_api.services.paid_provider_safety import assert_paid_provider_call_allowed
    from caseops_api.services.phone_notifications import (
        _as_utc,
        _audit_user,
        _contact,
        _contacts,
        _now,
        _problem,
        _provider_base_url,
        _verified_unit_cost,
        phone_admission,
    )
    from caseops_api.services.phone_providers import (
        phone_channel_readiness,
        phone_transport_is_injected,
        template_reference,
    )

    channel = payload.channel
    template = payload.template
    admission = phone_admission(
        session,
        company_id=context.company.id,
        membership_id=context.membership.id,
        channel=channel,
    )
    if not admission.allowed or admission.phone_number is None:
        raise _problem(
            HTTPStatus.CONFLICT,
            "phone_channel_unavailable",
            "Verify your mobile number and turn this channel on before sending a test message.",
            reason=admission.reason,
        )
    readiness = phone_channel_readiness(channel)
    if readiness.live:
        assert_paid_provider_call_allowed(
            context=context,
            provider=readiness.provider_key,
            base_url=_provider_base_url(channel),
            transport_is_mocked=phone_transport_is_injected(),
        )
        if _verified_unit_cost(session, channel) is None:
            raise _problem(
                HTTPStatus.SERVICE_UNAVAILABLE,
                "provider_cost_policy",
                "The message cost has no verified price; no test message was sent.",
            )

    # Serialize cooldown checks on the member's phone contacts, then commit the
    # durable intent before process_notification_delivery_intent acquires its
    # canonical Company -> Membership -> Intent locks.
    member_contacts = _contacts(
        session, company_id=context.company.id, membership_id=context.membership.id, lock=True
    )
    contact = next((row for row in member_contacts if row.verified_at is not None), None)
    if contact is None:
        raise _problem(
            HTTPStatus.CONFLICT,
            "phone_not_verified",
            "Verify your mobile number before sending a test message.",
        )

    now = _now()
    event_type = f"phone_test_{template}"
    recent_same_template = session.scalar(
        select(NotificationDeliveryIntent.created_at)
        .where(
            NotificationDeliveryIntent.company_id == context.company.id,
            NotificationDeliveryIntent.recipient_membership_id == context.membership.id,
            NotificationDeliveryIntent.channel == channel,
            NotificationDeliveryIntent.source_type == "self_service_phone_test",
            NotificationDeliveryIntent.event_type == event_type,
        )
        .order_by(
            NotificationDeliveryIntent.created_at.desc(),
            NotificationDeliveryIntent.id.desc(),
        )
        .limit(1)
    )
    if (
        recent_same_template is not None
        and now - (_as_utc(recent_same_template) or now) < TEST_MESSAGE_COOLDOWN
    ):
        raise _problem(
            HTTPStatus.TOO_MANY_REQUESTS,
            "phone_test_cooldown",
            "Wait a minute before sending another test for this template.",
        )
    recent_hour_rows = list(
        session.scalars(
            select(NotificationDeliveryIntent.created_at)
            .where(
                NotificationDeliveryIntent.company_id == context.company.id,
                NotificationDeliveryIntent.recipient_membership_id == context.membership.id,
                NotificationDeliveryIntent.channel == channel,
                NotificationDeliveryIntent.source_type == "self_service_phone_test",
            )
            .order_by(
                NotificationDeliveryIntent.created_at.desc(),
                NotificationDeliveryIntent.id.desc(),
            )
            .limit(TEST_MESSAGE_MAX_PER_HOUR)
        )
    )
    within_hour = sum(
        1 for ts in recent_hour_rows if now - (_as_utc(ts) or now) < timedelta(hours=1)
    )
    if within_hour >= TEST_MESSAGE_MAX_PER_HOUR:
        raise _problem(
            HTTPStatus.TOO_MANY_REQUESTS,
            "phone_test_rate_limited",
            "Hourly phone test limit reached. Try again later.",
        )

    intent = enqueue_notification_delivery_intent(
        session,
        context=context,
        recipient_membership=context.membership,
        channel=channel,
        event_type=event_type,
        source_type="self_service_phone_test",
        source_id=str(uuid4()),
        title="CaseOps phone template test",
        body="Self-service phone template delivery check.",
        critical=False,
    )
    if intent is None:
        session.rollback()
        raise _problem(
            HTTPStatus.CONFLICT,
            "phone_test_not_eligible",
            "The current recipient is not eligible to receive a phone test message.",
        )
    intent_id = intent.id
    session.commit()

    process_notification_delivery_intent(
        session,
        intent_id=intent_id,
        company_id=context.company.id,
        context=context,
        scheduled_tenant_filter=False,
    )
    intent = session.get(NotificationDeliveryIntent, intent_id)
    if intent is None:
        raise _problem(
            HTTPStatus.NOT_FOUND,
            "phone_test_intent_missing",
            "The test delivery record could not be reloaded.",
        )
    reference = template_reference(channel, template)
    provider_template_id = reference.get("provider_template_id")
    latest_event = session.scalar(
        select(NotificationDeliveryEvent)
        .where(
            NotificationDeliveryEvent.company_id == context.company.id,
            NotificationDeliveryEvent.intent_id == intent.id,
            NotificationDeliveryEvent.event_type.in_(
                ("provider_accepted", "provider_attempt_failed")
            ),
        )
        .order_by(
            NotificationDeliveryEvent.occurred_at.desc(),
            NotificationDeliveryEvent.id.desc(),
        )
        .limit(1)
    )
    event_meta = (
        dict(latest_event.metadata_json or {})
        if latest_event is not None and isinstance(latest_event.metadata_json, dict)
        else {}
    )
    error_code = str(event_meta.get("error_code") or "").strip() or None
    raw_provider = str(event_meta.get("transport_provider") or readiness.provider_key)
    provider_value = (
        raw_provider
        if raw_provider in {"msg91", "meta-whatsapp", "mock"}
        else readiness.provider_key
    )
    provider_label = "WhatsApp" if channel == "whatsapp" else "SMS"

    if intent.status in {NotificationDeliveryStatus.SENT, NotificationDeliveryStatus.DELIVERED}:
        refreshed_contact = _contact(
            session, company_id=context.company.id, membership_id=context.membership.id
        )
        if refreshed_contact is not None:
            _audit_user(
                session,
                context,
                action="notification_phone.test_sent",
                contact=refreshed_contact,
                channel=channel,
                template=template,
                provider=provider_value,
                provider_template_id=provider_template_id,
                intent_ref=redact_identifier(intent.id),
            )
            session.commit()
        template_note = f" ({provider_template_id})" if provider_template_id else ""
        return PhoneTestMessageResponse(
            intent_id=intent.id,
            channel=channel,
            template=template,
            provider=provider_value,  # type: ignore[arg-type]
            provider_template_id=provider_template_id,
            provider_message_id=intent.provider_event_id,
            delivery_status=str(intent.status),
            error_code=None,
            message=f"Accepted by {provider_label}{template_note}. Check your phone for delivery.",
        )

    if intent.status == NotificationDeliveryStatus.BLOCKED:
        reason = intent.dead_letter_reason or "phone_test_blocked"
        if reason == "insufficient_wallet_balance":
            raise _problem(
                HTTPStatus.PAYMENT_REQUIRED,
                reason,
                (
                    "Insufficient prepaid wallet balance. Load funds in Billing & Wallet "
                    "to send SMS or WhatsApp alerts."
                ),
                intent_id=intent.id,
                delivery_status=str(intent.status),
            )
        if reason == "provider_budget_exhausted":
            raise _problem(
                HTTPStatus.TOO_MANY_REQUESTS,
                reason,
                (
                    "This workspace has reached its monthly provider spend cap; "
                    "no test message was sent."
                ),
                intent_id=intent.id,
                delivery_status=str(intent.status),
            )
        raise _problem(
            HTTPStatus.CONFLICT,
            reason,
            "The test message could not be sent under current workspace and consent settings.",
            intent_id=intent.id,
            delivery_status=str(intent.status),
        )

    suffix = f" ({error_code})" if error_code else ""
    raise _problem(
        HTTPStatus.BAD_GATEWAY,
        "phone_test_send_failed",
        (
            f"{provider_label} did not accept the test message{suffix}. "
            "Verify template approval, language, and prepaid balance."
        ),
        intent_id=intent.id,
        delivery_status=str(intent.status),
        error_code=error_code,
        provider_template_id=provider_template_id,
        retryable=intent.status == NotificationDeliveryStatus.RETRY_SCHEDULED,
    )


def apply_whatsapp_webhook(session: Session, *, payload: dict) -> dict[str, int]:
    """Apply STOP-style replies, inbound verifications, and delivery statuses.

    A STOP reply to the shared CaseOps sender withdraws WhatsApp consent for
    that number in every workspace: the person asked this sender to stop.
    An inbound ``VERIFY <code>`` message verifies only the pending contact
    whose tenant/membership-scoped inbound HMAC matches both the sender number
    and the one-time code.
    """

    import hmac
    from hashlib import sha256

    from caseops_api.db.models import (
        AuditActorType,
        NotificationDeliveryEvent,
        NotificationDeliveryStatus,
        NotificationPhoneContact,
    )
    from caseops_api.schemas.phone_channels import E164_PATTERN
    from caseops_api.services.audit import record_audit
    from caseops_api.services.notification_delivery import (
        _ensure_in_app_fallback,
        _project_legacy_hearing_reminders,
        _record_delivery_event,
    )
    from caseops_api.services.phone_notifications import (
        VERIFICATION_MAX_ATTEMPTS,
        _as_utc,
        _code_hash,
        _now,
        _whatsapp_status_map,
        phone_fingerprint,
    )

    counts = {"opt_outs": 0, "statuses": 0, "verifications": 0}
    entries = payload.get("entry") if isinstance(payload, dict) else None
    for entry in entries if isinstance(entries, list) else []:
        changes = entry.get("changes") if isinstance(entry, dict) else None
        for change in changes if isinstance(changes, list) else []:
            value = change.get("value") if isinstance(change, dict) else None
            if not isinstance(value, dict):
                continue
            for message in value.get("messages") or []:
                if not isinstance(message, dict):
                    continue
                text = ""
                if isinstance(message.get("text"), dict):
                    text = str(message["text"].get("body") or "")
                elif isinstance(message.get("button"), dict):
                    text = str(message["button"].get("text") or "")
                normalized = " ".join(text.lower().split())
                sender = "+" + re.sub(r"\D", "", str(message.get("from") or ""))
                if not re.fullmatch(E164_PATTERN, sender):
                    continue
                if normalized in _STOP_WORDS:
                    contacts = session.scalars(
                        select(NotificationPhoneContact)
                        .where(
                            NotificationPhoneContact.phone_number == sender,
                            NotificationPhoneContact.whatsapp_opted_out_at.is_(None),
                        )
                        .with_for_update()
                    ).all()
                    for contact in contacts:
                        contact.whatsapp_opted_out_at = _now()
                        contact.opt_out_source = "whatsapp_stop_reply"
                        session.add(contact)
                        record_audit(
                            session,
                            company_id=contact.company_id,
                            actor_type=AuditActorType.SYSTEM,
                            actor_label="whatsapp-webhook",
                            action="notification_phone.consent_withdrawn",
                            target_type="notification_phone_contact",
                            target_id=contact.id,
                            metadata={
                                "channel": "whatsapp",
                                "source": "whatsapp_stop_reply",
                                "phone_ref": phone_fingerprint(contact.phone_number),
                            },
                        )
                        counts["opt_outs"] += 1
                    continue
                reset_match = _INBOUND_RESET_PATTERN.fullmatch(text)
                if reset_match:
                    from caseops_api.services.password_reset_challenges import (
                        verify_inbound_whatsapp_password_reset,
                    )

                    if verify_inbound_whatsapp_password_reset(
                        session,
                        sender_e164=sender,
                        code=reset_match.group(1),
                    ):
                        counts["verifications"] += 1
                    continue
                verify_match = _INBOUND_VERIFY_PATTERN.fullmatch(text)
                if not verify_match:
                    continue
                code = verify_match.group(1)
                now = _now()
                pending_contacts = session.scalars(
                    select(NotificationPhoneContact)
                    .where(
                        NotificationPhoneContact.phone_number == sender,
                        NotificationPhoneContact.verification_channel == "whatsapp",
                        NotificationPhoneContact.verification_code_hash.is_not(None),
                    )
                    .with_for_update()
                ).all()
                eligible = [
                    contact
                    for contact in pending_contacts
                    if (
                        contact.verification_code_hash
                        and contact.verification_attempts < VERIFICATION_MAX_ATTEMPTS
                        and (exp := _as_utc(contact.verification_expires_at)) is not None
                        and exp > now
                    )
                ]
                matched = [
                    contact
                    for contact in eligible
                    if hmac.compare_digest(
                        contact.verification_code_hash or "",
                        _code_hash(contact, code, mode="inbound"),
                    )
                ]
                if matched:
                    for contact in matched:
                        contact.verified_at = now
                        contact.verification_code_hash = None
                        contact.verification_expires_at = None
                        contact.verification_attempts = 0
                        session.add(contact)
                        record_audit(
                            session,
                            company_id=contact.company_id,
                            actor_type=AuditActorType.SYSTEM,
                            actor_label="whatsapp-webhook",
                            action="notification_phone.verified",
                            target_type="notification_phone_contact",
                            target_id=contact.id,
                            metadata={
                                "channel": "whatsapp",
                                "mode": "inbound_message",
                                "phone_ref": phone_fingerprint(contact.phone_number),
                            },
                        )
                        counts["verifications"] += 1
                else:
                    for contact in eligible:
                        contact.verification_attempts += 1
                        session.add(contact)
            for status_row in value.get("statuses") or []:
                if not isinstance(status_row, dict):
                    continue
                message_id = str(status_row.get("id") or "")[:200]
                state = str(status_row.get("status") or "")
                mapped = _whatsapp_status_map().get(state)
                if not message_id or mapped is None:
                    continue
                intent = session.scalar(
                    select(NotificationDeliveryIntent)
                    .where(
                        NotificationDeliveryIntent.provider_event_id == message_id,
                        NotificationDeliveryIntent.channel == "whatsapp",
                    )
                    .with_for_update()
                )
                if intent is None:
                    continue
                event_key = sha256(f"{message_id}|{state}".encode()).hexdigest()
                duplicate = session.scalar(
                    select(NotificationDeliveryEvent.id).where(
                        NotificationDeliveryEvent.company_id == intent.company_id,
                        NotificationDeliveryEvent.provider == "meta-whatsapp",
                        NotificationDeliveryEvent.idempotency_key == event_key,
                    )
                )
                if duplicate is not None:
                    continue
                errors = status_row.get("errors")
                error_code = (
                    errors[0].get("code")
                    if isinstance(errors, list) and errors and isinstance(errors[0], dict)
                    else None
                )
                clean_error_code = (
                    str(error_code)[:32]
                    if isinstance(error_code, (int, str))
                    and not isinstance(error_code, bool)
                    and str(error_code).strip()
                    else None
                )
                applies = intent.status == NotificationDeliveryStatus.SENT
                if applies:
                    now = _now()
                    intent.status = mapped
                    intent.updated_at = now
                    if mapped == NotificationDeliveryStatus.DELIVERED:
                        intent.delivered_at = now
                        intent.last_error_redacted = None
                    else:
                        intent.failed_at = now
                        intent.dead_letter_reason = "whatsapp_delivery_failed"
                        intent.last_error_redacted = (
                            f"WhatsApp delivery failed (meta_{clean_error_code})."
                            if clean_error_code
                            else "WhatsApp delivery failed."
                        )
                    session.add(intent)
                _record_delivery_event(
                    session,
                    intent=intent,
                    event_type=f"provider_status_{state}",
                    status_value=str(intent.status),
                    provider="meta-whatsapp",
                    idempotency_key=event_key,
                    applied_to_state=applies,
                    metadata={"error_code": error_code},
                )
                if applies:
                    session.flush()
                    if mapped == NotificationDeliveryStatus.BOUNCED:
                        _ensure_in_app_fallback(session, intent=intent, context=None)
                    _project_legacy_hearing_reminders(session, intent_id=intent.id)
                counts["statuses"] += 1
    session.flush()
    return counts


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
    "apply_whatsapp_webhook",
    "apply_whatsapp_webhook_events",
    "send_phone_test_message",
    "list_workspace_notifications",
    "preview_admin_notification_recovery",
    "recover_admin_notification_intent",
    "recover_email_suppression",
    "send_self_service_test_notification",
]
