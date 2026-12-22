"""Leaf helper for neutralizing operational children when a Matter is disposed.

Extracted from ``services/matters.py`` so both ``services/matters.py`` and
``services/case_tracking.py`` (P2-001 eCourts automatic status sync) can invoke
canonical disposal cleanup without introducing a circular module import.
"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    CalendarEventSync,
    CalendarEventSyncStatus,
    DocumentProcessingJob,
    DocumentProcessingJobStatus,
    DocumentProcessingTargetType,
    HearingReminder,
    HearingReminderStatus,
    Matter,
    MatterAttachment,
    MatterCourtSyncJob,
    MatterCourtSyncJobStatus,
    MatterDeadline,
    MatterDeadlineStatus,
    MatterHearing,
    MatterHearingStatus,
    MatterNextHearingSuggestion,
    MatterNextHearingSuggestionStatus,
    MatterTask,
    MatterTaskStatus,
    NotificationDeliveryIntent,
    NotificationDeliveryStatus,
    utcnow,
)
from caseops_api.services.calendar_projection_safety import (
    calendar_sync_upsert_claim_state,
    materialize_expired_calendar_sync_upsert_claim,
)
from caseops_api.services.session_context import SessionContext

_OPEN_HEARING_STATUSES = {
    MatterHearingStatus.SCHEDULED.value,
    MatterHearingStatus.ADJOURNED.value,
}


def _neutralize_disposed_matter_operations(
    session: Session,
    *,
    context: SessionContext,
    matter: Matter,
) -> dict[str, int]:
    now = utcnow()
    # Matter and IP records own independent lifecycles. A Matter disposal may
    # neutralize Matter-owned work, but must never archive a linked IP record,
    # append an IP lifecycle event, or cancel IP-owned cover/obligations.
    open_hearings = list(
        session.scalars(
            select(MatterHearing).where(
                MatterHearing.matter_id == matter.id,
                MatterHearing.status.in_(tuple(_OPEN_HEARING_STATUSES)),
            )
        )
    )
    for hearing in open_hearings:
        hearing.status = MatterHearingStatus.CANCELLED.value
        hearing.cancelled_by_matter_disposal = True

    locked_deadlines = list(
        session.scalars(
            select(MatterDeadline)
            .where(MatterDeadline.matter_id == matter.id)
            .order_by(MatterDeadline.id)
            .with_for_update(of=MatterDeadline)
            .execution_options(populate_existing=True)
        )
    )
    open_deadlines = [
        deadline
        for deadline in locked_deadlines
        if deadline.status
        not in (
            MatterDeadlineStatus.DONE.value,
            MatterDeadlineStatus.CANCELLED.value,
        )
    ]
    for deadline in open_deadlines:
        deadline.status = MatterDeadlineStatus.CANCELLED.value
        deadline.completed_at = now
        deadline.cancelled_by_matter_disposal = True

    open_tasks = list(
        session.scalars(
            select(MatterTask).where(
                MatterTask.matter_id == matter.id,
                MatterTask.status.notin_(
                    (
                        MatterTaskStatus.COMPLETED.value,
                        MatterTaskStatus.CANCELLED.value,
                    )
                ),
            )
        )
    )
    for task in open_tasks:
        task.status = MatterTaskStatus.CANCELLED.value
        task.completed_at = now
        task.cancelled_by_matter_disposal = True

    document_processing_jobs = list(
        session.scalars(
            select(DocumentProcessingJob)
            .join(
                MatterAttachment,
                MatterAttachment.id == DocumentProcessingJob.attachment_id,
            )
            .where(
                MatterAttachment.matter_id == matter.id,
                DocumentProcessingJob.target_type
                == DocumentProcessingTargetType.MATTER_ATTACHMENT.value,
                DocumentProcessingJob.status.in_(
                    (
                        DocumentProcessingJobStatus.QUEUED.value,
                        DocumentProcessingJobStatus.PROCESSING.value,
                    )
                ),
            )
        )
    )
    from caseops_api.db.document_rendition_models import (
        ACTIVE_RENDITION_STATUSES,
        MatterAttachmentRendition,
        RenditionStatus,
    )
    from caseops_api.services.document_jobs import cancel_document_processing_job_for_disposal

    # OCR/translation jobs target a rendition id, not the attachment id.
    document_processing_jobs.extend(
        session.scalars(
            select(DocumentProcessingJob)
            .join(
                MatterAttachmentRendition,
                MatterAttachmentRendition.id == DocumentProcessingJob.attachment_id,
            )
            .where(
                MatterAttachmentRendition.matter_id == matter.id,
                DocumentProcessingJob.company_id == context.company.id,
                DocumentProcessingJob.target_type.in_(
                    (
                        DocumentProcessingTargetType.MATTER_ATTACHMENT_OCR.value,
                        DocumentProcessingTargetType.MATTER_ATTACHMENT_TRANSLATION.value,
                    )
                ),
                DocumentProcessingJob.status.in_(
                    (
                        DocumentProcessingJobStatus.QUEUED.value,
                        DocumentProcessingJobStatus.PROCESSING.value,
                    )
                ),
            )
        )
    )
    for job in document_processing_jobs:
        cancel_document_processing_job_for_disposal(session, job, completed_at=now)

    open_renditions = session.scalars(
        select(MatterAttachmentRendition)
        .where(
            MatterAttachmentRendition.company_id == context.company.id,
            MatterAttachmentRendition.matter_id == matter.id,
            MatterAttachmentRendition.status.in_(tuple(ACTIVE_RENDITION_STATUSES)),
        )
        .with_for_update()
    ).all()
    for rendition in open_renditions:
        rendition.status = RenditionStatus.FAILED
        rendition.error_code = "matter_disposed"
        rendition.error_message = "Stopped because the matter was disposed."
        rendition.completed_at = now

    reminders = list(
        session.scalars(
            select(HearingReminder).where(
                HearingReminder.company_id == context.company.id,
                HearingReminder.matter_id == matter.id,
                HearingReminder.status == HearingReminderStatus.QUEUED,
            )
        )
    )
    for reminder in reminders:
        reminder.status = HearingReminderStatus.CANCELLED

    court_sync_jobs = list(
        session.scalars(
            select(MatterCourtSyncJob).where(
                MatterCourtSyncJob.company_id == context.company.id,
                MatterCourtSyncJob.matter_id == matter.id,
                MatterCourtSyncJob.status.in_(
                    (
                        MatterCourtSyncJobStatus.QUEUED,
                        MatterCourtSyncJobStatus.PROCESSING,
                    )
                ),
            )
        )
    )
    for job in court_sync_jobs:
        job.status = MatterCourtSyncJobStatus.FAILED
        job.error_message = "Cancelled because the matter was disposed."
        job.completed_at = now

    delivery_intents = list(
        session.scalars(
            select(NotificationDeliveryIntent).where(
                NotificationDeliveryIntent.company_id == context.company.id,
                NotificationDeliveryIntent.matter_id == matter.id,
                NotificationDeliveryIntent.status.in_(
                    (
                        NotificationDeliveryStatus.QUEUED,
                        NotificationDeliveryStatus.RETRY_SCHEDULED,
                    )
                ),
            )
        )
    )
    for intent in delivery_intents:
        intent.status = NotificationDeliveryStatus.BLOCKED
        intent.next_attempt_at = None
        intent.failed_at = now
        intent.last_error_redacted = "Matter disposed before delivery."
        intent.dead_letter_reason = "matter_disposed"

    suggestions = list(
        session.scalars(
            select(MatterNextHearingSuggestion).where(
                MatterNextHearingSuggestion.company_id == context.company.id,
                MatterNextHearingSuggestion.matter_id == matter.id,
                MatterNextHearingSuggestion.status == MatterNextHearingSuggestionStatus.PENDING,
            )
        )
    )
    for suggestion in suggestions:
        suggestion.status = MatterNextHearingSuggestionStatus.REJECTED
        suggestion.decided_by_membership_id = context.membership.id
        suggestion.decided_at = now

    # Include children neutralized by an earlier disposal or the upgrade-time
    # legacy-data repair, not only rows cancelled in this invocation. Otherwise
    # a migrated child can stay cancelled in CaseOps while its old provider
    # event remains synced and becomes misleading again after reopen.
    session.flush()
    disposal_hearing_ids = set(
        session.scalars(
            select(MatterHearing.id).where(
                MatterHearing.matter_id == matter.id,
                MatterHearing.cancelled_by_matter_disposal.is_(True),
            )
        )
    )
    disposal_deadline_ids = set(
        session.scalars(
            select(MatterDeadline.id).where(
                MatterDeadline.matter_id == matter.id,
                MatterDeadline.cancelled_by_matter_disposal.is_(True),
            )
        )
    )
    disposal_task_ids = set(
        session.scalars(
            select(MatterTask.id).where(
                MatterTask.matter_id == matter.id,
                MatterTask.cancelled_by_matter_disposal.is_(True),
            )
        )
    )
    calendar_source_pairs = {
        *(("matter_hearing", hearing_id) for hearing_id in disposal_hearing_ids),
        *(("matter_deadline", deadline_id) for deadline_id in disposal_deadline_ids),
        *(("matter_task", task_id) for task_id in disposal_task_ids),
    }
    calendar_syncs: list[CalendarEventSync] = []
    for source_type, source_id in calendar_source_pairs:
        calendar_syncs.extend(
            session.scalars(
                select(CalendarEventSync)
                .where(
                    CalendarEventSync.company_id == context.company.id,
                    CalendarEventSync.source_type == source_type,
                    CalendarEventSync.source_id == source_id,
                    CalendarEventSync.sync_status != CalendarEventSyncStatus.DELETED,
                )
                .with_for_update(of=CalendarEventSync)
            )
        )
    neutralized_calendar_syncs = 0
    blocked_unknown_calendar_syncs = 0
    for calendar_sync in calendar_syncs:
        upsert_claim_state = calendar_sync_upsert_claim_state(
            calendar_sync,
            now=now,
        )
        if upsert_claim_state == "live":
            blocked_unknown_calendar_syncs += 1
            continue
        if upsert_claim_state == "expired":
            materialize_expired_calendar_sync_upsert_claim(
                calendar_sync,
                now=now,
            )
            session.add(calendar_sync)
            blocked_unknown_calendar_syncs += 1
            continue
        if upsert_claim_state == "manual_reconciliation":
            blocked_unknown_calendar_syncs += 1
            continue
        if calendar_sync.provider_event_id:
            calendar_sync.sync_status = CalendarEventSyncStatus.DELETE_PENDING
            calendar_sync.next_attempt_at = now
            calendar_sync.dead_letter_reason = "matter_disposed_delete"
            calendar_sync.last_error = None
        else:
            calendar_sync.sync_status = CalendarEventSyncStatus.DELETED
            calendar_sync.next_attempt_at = None
            calendar_sync.dead_letter_reason = "matter_disposed"
            calendar_sync.last_error = None
        neutralized_calendar_syncs += 1

    return {
        "cancelled_open_hearings": len(open_hearings),
        "cancelled_open_deadlines": len(open_deadlines),
        "cancelled_open_tasks": len(open_tasks),
        "cancelled_document_processing_jobs": len(document_processing_jobs),
        "neutralized_calendar_syncs": neutralized_calendar_syncs,
        "blocked_unknown_calendar_syncs": blocked_unknown_calendar_syncs,
        "cancelled_hearing_reminders": len(reminders),
        "cancelled_court_sync_jobs": len(court_sync_jobs),
        "blocked_notification_deliveries": len(delivery_intents),
        "rejected_next_hearing_suggestions": len(suggestions),
        "archived_ip_dockets": 0,
        "neutralized_ip_coverages": 0,
        "neutralized_ip_obligations": 0,
    }


__all__ = ["_neutralize_disposed_matter_operations"]
