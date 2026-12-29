"""Extended matter workflow services: hearings, validated orders, and tasks (BUG-6)."""

from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Literal

from fastapi import HTTPException, status
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, joinedload

from caseops_api.db.models import (
    Company,
    CompanyMembership,
    Matter,
    MatterActivity,
    MatterAttachment,
    MatterComplianceItem,
    MatterCourtOrder,
    MatterHearing,
    MatterHearingStatus,
    MatterNextHearingSource,
    MatterProceedingConfidence,
    MatterProceedingReviewStatus,
    MatterProceedingSignal,
    MatterProceedingSignalType,
    MatterStatus,
    MatterStayStatus,
    MatterTask,
    MatterTaskStatus,
    MembershipRole,
    TrackedCaseBookmark,
    User,
    utcnow,
)
from caseops_api.schemas.matters import (
    MatterCourtOrderKindLiteral,
    MatterCourtOrderRecord,
    MatterHearingRecord,
    MatterStayStatusLiteral,
    MatterTaskListResponse,
    MatterTaskPriorityLiteral,
    MatterTaskRecord,
    MatterTaskStatusLiteral,
)
from caseops_api.services.audit import record_audit, record_from_context
from caseops_api.services.court_vc_links import validate_vc_meeting_url
from caseops_api.services.field_validation import validate_meaningful_text
from caseops_api.services.hearing_reminders import (
    cancel_reminders_for_hearing,
    schedule_reminders_for_hearing,
)
from caseops_api.services.matter_access import assert_access, can_access
from caseops_api.services.matter_document_removal import matter_document_was_removed
from caseops_api.services.matter_operational_guard import require_operational_matter
from caseops_api.services.next_hearing import apply_next_hearing_update, clear_next_hearing
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import company_today, record_today

HearingStatusLiteral = Literal["scheduled", "completed", "adjourned", "cancelled"]


def _utc_datetime(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


class HearingDetailsUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    hearing_on: date | None = None
    forum_name: str | None = Field(default=None, max_length=255)
    judge_name: str | None = Field(default=None, max_length=255)
    purpose: str | None = Field(default=None, max_length=255)
    status: HearingStatusLiteral | None = None
    outcome_summary: str | None = Field(default=None, max_length=4000)
    outcome_note: str | None = Field(default=None, max_length=4000)
    hearing_mode: Literal["physical", "virtual", "hybrid", "unknown"] | None = None
    location_text: str | None = Field(default=None, max_length=500)
    meeting_url: str | None = Field(default=None, max_length=2048)
    court_number: str | None = Field(default=None, max_length=120)
    item_number: str | None = Field(default=None, max_length=80)
    cause_list_notes: str | None = Field(default=None, max_length=4000)

    @field_validator("meeting_url", mode="after")
    @classmethod
    def _validate_meeting_url(cls, value: str | None) -> str | None:
        return validate_vc_meeting_url(value)

    @field_validator("forum_name", mode="after")
    @classmethod
    def _validate_forum(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_meaningful_text(
            value,
            field_label="Forum / bench",
            required=True,
            min_length=2,
            max_length=255,
        )

    @field_validator("purpose", mode="after")
    @classmethod
    def _validate_purpose(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_meaningful_text(
            value,
            field_label="Purpose / stage",
            required=True,
            min_length=2,
            max_length=255,
        )

    @field_validator("judge_name", mode="after")
    @classmethod
    def _validate_judge(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        return validate_meaningful_text(
            value,
            field_label="Judge name",
            required=False,
            min_length=2,
            max_length=255,
        )

    @field_validator("outcome_summary", "outcome_note", mode="after")
    @classmethod
    def _validate_outcome(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        return validate_meaningful_text(
            value,
            field_label="Outcome summary",
            required=False,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )


class HearingCompleteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    outcome_summary: str | None = Field(default=None, max_length=4000)
    outcome_note: str | None = Field(default=None, max_length=4000)

    @field_validator("outcome_summary", "outcome_note", mode="after")
    @classmethod
    def _validate_outcome(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        return validate_meaningful_text(
            value,
            field_label="Outcome summary",
            required=False,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )


class ValidatedCourtOrderCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    order_date: date
    title: str = Field(min_length=2, max_length=255)
    summary: str = Field(min_length=2, max_length=4000)
    order_text: str | None = Field(default=None, max_length=20000)
    source: str = Field(default="manual_remarks", max_length=120)
    source_reference: str | None = Field(default=None, max_length=500)
    order_kind: MatterCourtOrderKindLiteral | None = None
    is_interim_order: bool = False
    stay_status: MatterStayStatusLiteral | None = None
    stay_effective_until: date | None = None
    bench_name: str | None = Field(default=None, max_length=255)
    judge_names: list[str] | None = None
    order_attachment_id: str | None = Field(default=None, max_length=36)

    @field_validator("title", mode="after")
    @classmethod
    def _validate_title(cls, value: str) -> str:
        validated = validate_meaningful_text(
            value,
            field_label="Title",
            required=True,
            min_length=2,
            max_length=255,
        )
        assert validated is not None
        return validated

    @field_validator("summary", mode="after")
    @classmethod
    def _validate_summary(cls, value: str) -> str:
        validated = validate_meaningful_text(
            value,
            field_label="Summary",
            required=True,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )
        assert validated is not None
        return validated

    @field_validator("order_text", mode="after")
    @classmethod
    def _validate_order_text(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        return validate_meaningful_text(
            value,
            field_label="Order text",
            required=False,
            min_length=2,
            max_length=20000,
            allow_multiline=True,
        )

    @field_validator("bench_name", mode="after")
    @classmethod
    def _validate_bench(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        return validate_meaningful_text(
            value,
            field_label="Bench",
            required=False,
            min_length=2,
            max_length=255,
        )

    @field_validator("judge_names", mode="after")
    @classmethod
    def _validate_judges(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        cleaned: list[str] = []
        for raw in value:
            stripped = raw.strip()
            if not stripped:
                continue
            validated = validate_meaningful_text(
                stripped,
                field_label="Judge name",
                required=True,
                min_length=2,
                max_length=255,
            )
            assert validated is not None
            cleaned.append(validated)
        return cleaned or None


class ValidatedCourtOrderCreateResponse(BaseModel):
    order: MatterCourtOrderRecord
    proceeding_signals_count: int = 0
    compliance_items_count: int = 0


class TaskManageUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, max_length=255)
    description: str | None = Field(default=None, max_length=4000)
    due_on: date | None = None
    priority: MatterTaskPriorityLiteral | None = None
    status: MatterTaskStatusLiteral | None = None
    owner_membership_id: str | None = Field(default=None, max_length=36)
    assigned_to_membership_id: str | None = Field(default=None, max_length=36)

    @field_validator("title", mode="after")
    @classmethod
    def _validate_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_meaningful_text(
            value,
            field_label="Task title",
            required=True,
            min_length=2,
            max_length=255,
        )

    @field_validator("description", mode="after")
    @classmethod
    def _validate_description(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        return validate_meaningful_text(
            value,
            field_label="Description",
            required=False,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )


class TaskDeleteResponse(BaseModel):
    deleted: bool = True
    task_id: str


def _load_accessible_matter(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
) -> Matter:
    matter = session.scalar(
        select(Matter).where(
            Matter.id == matter_id,
            Matter.company_id == context.company.id,
        )
    )
    if matter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Matter not found.",
        )
    assert_access(session, context=context, matter=matter)
    return matter


def _hearing_record(hearing: MatterHearing) -> MatterHearingRecord:
    return MatterHearingRecord(
        immutable_lifecycle_history=bool(
            hearing.cancelled_by_matter_disposal
            or hearing.neutralized_by_ip_lifecycle_event_id is not None
            or hearing.neutralized_by_ip_lifecycle_version is not None
            or hearing.neutralized_at is not None
        ),
        id=hearing.id,
        matter_id=hearing.matter_id or "",
        hearing_on=hearing.hearing_on,
        time_status=hearing.time_status,  # type: ignore[arg-type]
        hearing_time=hearing.hearing_time,
        session_label=hearing.session_label,
        timezone=hearing.timezone,
        reminder_policy=hearing.reminder_policy_json,
        hearing_mode=hearing.hearing_mode,
        location_text=hearing.location_text,
        meeting_url=hearing.meeting_url,
        forum_name=hearing.forum_name,
        court_number=hearing.court_number,
        item_number=hearing.item_number,
        judge_name=hearing.judge_name,
        purpose=hearing.purpose,
        status=hearing.status,  # type: ignore[arg-type]
        outcome_note=hearing.outcome_note,
        cause_list_notes=hearing.cause_list_notes,
        cancelled_by_matter_disposal=hearing.cancelled_by_matter_disposal,
        created_at=_utc_datetime(hearing.created_at),
    )


def _court_order_record(order: MatterCourtOrder) -> MatterCourtOrderRecord:
    return MatterCourtOrderRecord(
        id=order.id,
        matter_id=order.matter_id,
        sync_run_id=order.sync_run_id,
        order_date=order.order_date,
        title=order.title,
        summary=order.summary,
        order_text=order.order_text,
        source=order.source,
        source_reference=order.source_reference,
        bench_name=order.bench_name,
        judge_names=order.judge_names_json,
        order_attachment_id=order.order_attachment_id,
        order_attachment_removed=matter_document_was_removed(order, order.order_attachment_id),
        order_kind=order.order_kind,  # type: ignore[arg-type]
        is_interim_order=bool(order.is_interim_order),
        stay_status=order.stay_status,  # type: ignore[arg-type]
        stay_effective_until=order.stay_effective_until,
        synced_at=_utc_datetime(order.synced_at),
        created_at=_utc_datetime(order.created_at),
    )


def _task_record(
    task: MatterTask,
    *,
    source_type: Literal["user", "proceeding_intelligence"] = "user",
    source_ref_id: str | None = None,
    source_label: str | None = None,
) -> MatterTaskRecord:
    return MatterTaskRecord(
        immutable_lifecycle_history=bool(
            task.cancelled_by_matter_disposal
            or task.neutralized_by_ip_lifecycle_event_id is not None
            or task.neutralized_by_ip_lifecycle_version is not None
            or task.neutralized_at is not None
        ),
        id=task.id,
        matter_id=task.matter_id or "",
        created_by_membership_id=task.created_by_membership_id,
        created_by_name=(
            task.created_by_membership.user.full_name
            if task.created_by_membership and task.created_by_membership.user
            else None
        ),
        owner_membership_id=task.owner_membership_id,
        owner_name=(
            task.owner_membership.user.full_name
            if task.owner_membership and task.owner_membership.user
            else None
        ),
        title=task.title,
        description=task.description,
        due_on=task.due_on,
        status=task.status,  # type: ignore[arg-type]
        priority=task.priority,  # type: ignore[arg-type]
        source_type=source_type,
        source_ref_id=source_ref_id,
        source_label=source_label,
        completed_at=_utc_datetime(task.completed_at) if task.completed_at else None,
        cancelled_by_matter_disposal=task.cancelled_by_matter_disposal,
        created_at=_utc_datetime(task.created_at),
        updated_at=_utc_datetime(task.updated_at),
    )


def _sync_matter_next_hearing_from_hearings(
    session: Session,
    *,
    matter: Matter,
    actor_membership_id: str | None,
    context: SessionContext | None,
    reason: str,
) -> None:
    today = company_today(context.company) if context is not None else record_today(matter)
    earliest = session.scalar(
        select(MatterHearing)
        .where(
            MatterHearing.matter_id == matter.id,
            MatterHearing.status.in_(
                (MatterHearingStatus.SCHEDULED, MatterHearingStatus.ADJOURNED)
            ),
            MatterHearing.hearing_on >= today,
        )
        .order_by(MatterHearing.hearing_on.asc(), MatterHearing.created_at.asc())
        .limit(1)
    )
    if earliest is not None:
        apply_next_hearing_update(
            session,
            matter=matter,
            new_date=earliest.hearing_on,
            source=MatterNextHearingSource.MANUAL,
            actor_membership_id=actor_membership_id,
            context=context,
            source_ref_type="matter_hearing",
            source_ref_id=earliest.id,
            reason=reason,
            manual_lock=matter.next_hearing_manual_lock,
            force=True,
            existing_hearing=earliest,
        )
        return
    clear_next_hearing(
        session,
        matter=matter,
        source=MatterNextHearingSource.MANUAL,
        actor_membership_id=actor_membership_id,
        context=context,
        reason=reason,
        manual_lock=matter.next_hearing_manual_lock,
    )


def update_hearing_details(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    hearing_id: str,
    payload: HearingDetailsUpdateRequest,
) -> MatterHearingRecord:
    matter = _load_accessible_matter(session, context=context, matter_id=matter_id)
    matter = require_operational_matter(
        session,
        matter=matter,
        operation="edit a hearing",
    )
    hearing = session.scalar(
        select(MatterHearing)
        .where(
            MatterHearing.id == hearing_id,
            MatterHearing.matter_id == matter.id,
            MatterHearing.company_id == context.company.id,
        )
        .with_for_update(of=MatterHearing)
        .execution_options(populate_existing=True)
    )
    if hearing is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Hearing not found.",
        )
    if hearing.cancelled_by_matter_disposal or hearing.neutralized_at is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Lifecycle-neutralized hearing history cannot be edited.",
        )
    if hearing.status in (MatterHearingStatus.COMPLETED, MatterHearingStatus.CANCELLED) or (
        hearing.hearing_on is not None and hearing.hearing_on < company_today(context.company)
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Completed hearings are closed records and cannot be edited.",
        )

    fields_set = payload.model_fields_set
    before = {
        "hearing_on": hearing.hearing_on.isoformat(),
        "forum_name": hearing.forum_name,
        "judge_name": hearing.judge_name,
        "purpose": hearing.purpose,
        "status": hearing.status,
        "outcome_note": hearing.outcome_note,
    }
    date_changed = False
    status_changed = False

    if "hearing_on" in fields_set and payload.hearing_on is not None:
        if hearing.hearing_on != payload.hearing_on:
            hearing.hearing_on = payload.hearing_on
            date_changed = True
    if "forum_name" in fields_set and payload.forum_name is not None:
        hearing.forum_name = payload.forum_name
    if "judge_name" in fields_set:
        hearing.judge_name = payload.judge_name
    if "purpose" in fields_set and payload.purpose is not None:
        hearing.purpose = payload.purpose
    if "status" in fields_set and payload.status is not None:
        if hearing.status != payload.status:
            hearing.status = payload.status
            status_changed = True
    if "outcome_summary" in fields_set:
        hearing.outcome_note = payload.outcome_summary
    elif "outcome_note" in fields_set:
        hearing.outcome_note = payload.outcome_note
    if "hearing_mode" in fields_set:
        hearing.hearing_mode = payload.hearing_mode
    if "location_text" in fields_set:
        hearing.location_text = payload.location_text.strip() if payload.location_text else None
    if "meeting_url" in fields_set:
        if hearing.hearing_mode == "physical" and payload.meeting_url is not None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Physical hearings cannot include a video-conferencing link.",
            )
        hearing.meeting_url = payload.meeting_url
        if payload.meeting_url is not None and hearing.hearing_mode in {None, "unknown"}:
            hearing.hearing_mode = "virtual"
    elif hearing.hearing_mode == "physical" and hearing.meeting_url is not None:
        hearing.meeting_url = None
    if "court_number" in fields_set:
        hearing.court_number = payload.court_number.strip() if payload.court_number else None
    if "item_number" in fields_set:
        hearing.item_number = payload.item_number.strip() if payload.item_number else None
    if "cause_list_notes" in fields_set:
        hearing.cause_list_notes = (
            payload.cause_list_notes.strip() if payload.cause_list_notes else None
        )

    session.add(hearing)
    session.flush()

    if date_changed or (
        status_changed
        and hearing.status in (MatterHearingStatus.CANCELLED, MatterHearingStatus.COMPLETED)
    ):
        cancel_reminders_for_hearing(session, hearing_id=hearing.id)
        if hearing.status in (MatterHearingStatus.SCHEDULED, MatterHearingStatus.ADJOURNED):
            schedule_reminders_for_hearing(session, hearing=hearing)

    if date_changed or status_changed:
        _sync_matter_next_hearing_from_hearings(
            session,
            matter=matter,
            actor_membership_id=context.membership.id,
            context=context,
            reason="hearing_details_updated",
        )

    session.add(
        MatterActivity(
            matter_id=matter.id,
            actor_membership_id=context.membership.id,
            event_type="hearing_updated",
            title="Hearing details updated",
            detail=f"{hearing.purpose} ({hearing.hearing_on.isoformat()})",
        )
    )
    record_from_context(
        session,
        context,
        action="matter_hearing.details_updated",
        target_type="matter_hearing",
        target_id=hearing.id,
        matter_id=matter.id,
        metadata={
            "before": before,
            "after": {
                "hearing_on": hearing.hearing_on.isoformat(),
                "forum_name": hearing.forum_name,
                "judge_name": hearing.judge_name,
                "purpose": hearing.purpose,
                "status": hearing.status,
                "outcome_note": hearing.outcome_note,
            },
        },
    )
    if date_changed or (
        status_changed
        and hearing.status in (MatterHearingStatus.CANCELLED, MatterHearingStatus.ADJOURNED)
    ):
        from caseops_api.services.alert_dispatcher import (
            emit_workspace_alert,
            resolve_matter_alert_recipients,
        )

        event_type = (
            "hearing_cancelled"
            if hearing.status == MatterHearingStatus.CANCELLED
            else "hearing_rescheduled"
        )
        recipients = resolve_matter_alert_recipients(
            session,
            company_id=context.company.id,
            matter=matter,
            exclude_membership_id=context.membership.id,
        )
        if recipients:
            status_label = (
                "cancelled"
                if hearing.status == MatterHearingStatus.CANCELLED
                else f"rescheduled to {hearing.hearing_on.isoformat()}"
            )
            emit_workspace_alert(
                session,
                context=context,
                recipient_memberships=recipients,
                tier="super_critical",
                event_type=event_type,
                source_type="matter_hearing",
                source_id=f"{hearing.id}:{hearing.hearing_on.isoformat()}:{hearing.status}",
                matter=matter,
                title=f"Hearing {status_label}: {matter.matter_code}"[:200],
                body=(
                    f"{matter.matter_code} ({matter.title}): {hearing.purpose} "
                    f"was {status_label}."
                )[:480],
                action_path=f"/app/matters/{matter.id}/hearings",
                category="hearings",
            )

    session.commit()
    session.refresh(hearing)
    return _hearing_record(hearing)


def complete_hearing(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    hearing_id: str,
    payload: HearingCompleteRequest,
) -> MatterHearingRecord:
    matter = _load_accessible_matter(session, context=context, matter_id=matter_id)
    matter = require_operational_matter(
        session,
        matter=matter,
        operation="complete a hearing",
    )
    hearing = session.scalar(
        select(MatterHearing)
        .where(
            MatterHearing.id == hearing_id,
            MatterHearing.matter_id == matter.id,
            MatterHearing.company_id == context.company.id,
        )
        .with_for_update(of=MatterHearing)
        .execution_options(populate_existing=True)
    )
    if hearing is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Hearing not found.",
        )
    if hearing.status == MatterHearingStatus.CANCELLED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cancelled hearings cannot be marked completed.",
        )

    previous_status = hearing.status
    hearing.status = MatterHearingStatus.COMPLETED
    outcome = (
        payload.outcome_summary
        if payload.outcome_summary is not None
        else payload.outcome_note
    )
    if outcome is not None:
        hearing.outcome_note = outcome

    session.add(hearing)
    session.flush()
    cancel_reminders_for_hearing(session, hearing_id=hearing.id)
    _sync_matter_next_hearing_from_hearings(
        session,
        matter=matter,
        actor_membership_id=context.membership.id,
        context=context,
        reason="hearing_completed",
    )
    session.add(
        MatterActivity(
            matter_id=matter.id,
            actor_membership_id=context.membership.id,
            event_type="hearing_completed",
            title="Hearing marked completed",
            detail=f"{hearing.purpose} ({hearing.hearing_on.isoformat()})",
        )
    )
    record_from_context(
        session,
        context,
        action="matter_hearing.completed",
        target_type="matter_hearing",
        target_id=hearing.id,
        matter_id=matter.id,
        metadata={
            "previous_status": previous_status,
            "hearing_on": hearing.hearing_on.isoformat(),
            "outcome_note": hearing.outcome_note,
        },
    )
    session.commit()
    session.refresh(hearing)
    return _hearing_record(hearing)


def create_validated_court_order_and_extract(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    payload: ValidatedCourtOrderCreateRequest,
) -> ValidatedCourtOrderCreateResponse:
    from caseops_api.services.compliance_extraction import run_compliance_extraction_for_order
    from caseops_api.services.compliance_participants import lock_compliance_participants

    lock_compliance_participants(
        session,
        company_id=context.company.id,
        matter_id=matter_id,
        actor_membership_id=context.membership.id,
        context=context,
        required_capability="matters:edit",
        include_order_notifications=payload.order_attachment_id is not None,
    )
    matter = _load_accessible_matter(session, context=context, matter_id=matter_id)
    matter = require_operational_matter(
        session,
        matter=matter,
        operation="add a court order",
        lock_for_write=False,
    )

    attachment: MatterAttachment | None = None
    if payload.order_attachment_id:
        attachment = session.scalar(
            select(MatterAttachment).where(
                MatterAttachment.id == payload.order_attachment_id,
                MatterAttachment.matter_id == matter.id,
                MatterAttachment.removed_at.is_(None),
            )
        )
        if attachment is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Linked order attachment not found on this matter.",
            )

    effective_order_text = payload.order_text
    if not effective_order_text and attachment is not None and attachment.extracted_text:
        effective_order_text = attachment.extracted_text.strip()
    if not effective_order_text:
        summary_text = payload.summary.strip()
        if len(summary_text) >= 24:
            effective_order_text = summary_text
        else:
            combined = f"{payload.title.strip()}. {summary_text}".strip()
            effective_order_text = combined if len(combined) >= 24 else summary_text

    source_reference = payload.source_reference.strip() if payload.source_reference else None
    if source_reference is None and payload.source == "case_tracking":
        bookmark = session.scalar(
            select(TrackedCaseBookmark)
            .where(
                TrackedCaseBookmark.company_id == context.company.id,
                TrackedCaseBookmark.matter_id == matter.id,
                TrackedCaseBookmark.is_archived.is_(False),
            )
            .order_by(TrackedCaseBookmark.created_at.desc())
            .limit(1)
        )
        if bookmark is not None:
            source_reference = (
                f"/app/case-tracking?matterId={matter.id}&trackedCaseId={bookmark.tracked_case_id}"
            )

    is_interim = bool(payload.is_interim_order) or payload.order_kind == "interim_order"
    stay_status = payload.stay_status or MatterStayStatus.NONE

    order = MatterCourtOrder(
        matter_id=matter.id,
        sync_run_id=None,
        order_date=payload.order_date,
        title=payload.title,
        summary=payload.summary,
        order_text=effective_order_text,
        source=(payload.source.strip() or ("manual_upload" if attachment else "manual_remarks")),
        source_reference=source_reference,
        bench_name=payload.bench_name,
        judge_names_json=payload.judge_names,
        order_attachment_id=attachment.id if attachment is not None else None,
        order_kind=payload.order_kind,
        is_interim_order=is_interim,
        stay_status=stay_status,
        stay_effective_until=payload.stay_effective_until,
    )
    session.add(order)
    session.flush()

    if is_interim:
        matter.has_interim_order = True
    if stay_status and stay_status != MatterStayStatus.NONE:
        matter.has_stay = True
    session.add(matter)

    session.add(
        MatterActivity(
            matter_id=matter.id,
            actor_membership_id=context.membership.id,
            event_type="court_order_added",
            title="Court order added",
            detail=order.title,
        )
    )
    record_from_context(
        session,
        context,
        action="matter_court_order.created",
        target_type="matter_court_order",
        target_id=order.id,
        matter_id=matter.id,
        metadata={
            "source": order.source,
            "order_kind": order.order_kind,
            "is_interim_order": order.is_interim_order,
            "stay_status": order.stay_status,
            "has_attachment": order.order_attachment_id is not None,
        },
    )

    if attachment is not None:
        from caseops_api.services.notification_rules import (
            create_new_order_uploaded_notifications,
        )

        create_new_order_uploaded_notifications(
            session,
            context=context,
            matter=matter,
            attachment_id=attachment.id,
            linked_court_order_id=order.id,
        )

    _run, compliance_items = run_compliance_extraction_for_order(
        session,
        matter=matter,
        order=order,
        trigger="manual_order_create",
        actor_membership_id=context.membership.id,
        context=context,
        required_capability="matters:edit",
    )

    existing_signals = list(
        session.scalars(
            select(MatterProceedingSignal).where(
                MatterProceedingSignal.matter_id == matter.id,
                MatterProceedingSignal.court_order_id == order.id,
            )
        )
    )
    if not existing_signals:
        signal_kind = (
            MatterProceedingSignalType.ORDER_KIND
            if order.order_kind
            else MatterProceedingSignalType.COMPLIANCE_DIRECTION
        )
        signal_text = (
            f"Order recorded: {order.title}"
            if not order.order_kind
            else f"Order kind signal: {order.order_kind}"
        )
        fallback_signal = MatterProceedingSignal(
            company_id=matter.company_id,
            matter_id=matter.id,
            court_order_id=order.id,
            sync_run_id=None,
            signal_type=signal_kind,
            signal_text=signal_text[:500],
            action_required=order.summary[:500],
            due_on=order.stay_effective_until,
            hearing_on=None,
            order_kind=order.order_kind,
            confidence_label=MatterProceedingConfidence.MEDIUM,
            source_snippet=order.summary[:700],
            review_status=MatterProceedingReviewStatus.REVIEW_REQUIRED,
            extraction_method="deterministic",
            parser_version="caseops-proceeding-deterministic-v1",
            source_hash="manual-order",
            dedupe_key=f"manual-order-{order.id}"[:40],
        )
        session.add(fallback_signal)
        session.flush()
        existing_signals = [fallback_signal]

    if stay_status and stay_status != MatterStayStatus.NONE:
        from caseops_api.services.alert_dispatcher import (
            emit_workspace_alert,
            resolve_matter_alert_recipients,
        )

        stay_recipients = resolve_matter_alert_recipients(
            session,
            company_id=context.company.id,
            matter=matter,
            exclude_membership_id=context.membership.id,
        )
        if stay_recipients:
            emit_workspace_alert(
                session,
                context=context,
                recipient_memberships=stay_recipients,
                tier="super_critical",
                event_type="stay_status_changed",
                source_type="matter_stay",
                source_id=f"stay:{order.id}:{stay_status}",
                matter=matter,
                title=f"Stay status ({stay_status}): {matter.matter_code}"[:200],
                body=(
                    f"{matter.matter_code} ({matter.title}): '{order.title}' "
                    f"recorded stay status {stay_status}."
                )[:480],
                action_path=f"/app/matters/{matter.id}",
                category="court_orders",
            )

    session.commit()
    session.refresh(order)
    return ValidatedCourtOrderCreateResponse(
        order=_court_order_record(order),
        proceeding_signals_count=len(existing_signals),
        compliance_items_count=len(compliance_items),
    )


def reconcile_overdue_task_assignments(
    session: Session,
    *,
    company: Company,
    matter_id: str,
    today: date | None = None,
) -> list[str]:
    """Reassign incomplete overdue/due-today tasks to an active Admin/Owner (AISH-04)."""

    effective_today = today or company_today(company)
    matter = session.scalar(
        select(Matter).where(
            Matter.id == matter_id,
            Matter.company_id == company.id,
        )
    )
    if matter is None or matter.status == MatterStatus.DISPOSED or not matter.is_active:
        return []

    candidates = list(
        session.scalars(
            select(MatterTask)
            .where(
                MatterTask.company_id == company.id,
                MatterTask.matter_id == matter_id,
                MatterTask.due_on.is_not(None),
                MatterTask.due_on <= effective_today,
                MatterTask.status.notin_(
                    (MatterTaskStatus.COMPLETED, MatterTaskStatus.CANCELLED)
                ),
                MatterTask.cancelled_by_matter_disposal.is_(False),
                MatterTask.neutralized_at.is_(None),
            )
            .order_by(MatterTask.due_on.asc(), MatterTask.id.asc())
        )
    )
    if not candidates:
        return []

    admin_memberships = list(
        session.scalars(
            select(CompanyMembership)
            .join(User, User.id == CompanyMembership.user_id)
            .options(joinedload(CompanyMembership.user))
            .where(
                CompanyMembership.company_id == company.id,
                CompanyMembership.is_active.is_(True),
                User.is_active.is_(True),
                CompanyMembership.role.in_((MembershipRole.ADMIN, MembershipRole.OWNER)),
            )
            .order_by(CompanyMembership.created_at.asc(), CompanyMembership.id.asc())
        )
    )
    eligible_admins = [
        member
        for member in admin_memberships
        if member.user is not None
        and can_access(
            session,
            context=SessionContext(
                company=company,
                membership=member,
                user=member.user,
            ),
            matter=matter,
        )
    ]
    if not eligible_admins:
        return []

    eligible_by_id = {member.id: member for member in eligible_admins}
    earliest_admin = next(
        (member for member in eligible_admins if member.role == MembershipRole.ADMIN),
        None,
    )
    earliest_owner = next(
        (member for member in eligible_admins if member.role == MembershipRole.OWNER),
        None,
    )
    fallback_target = earliest_admin or earliest_owner
    if fallback_target is None:
        return []

    reassigned_ids: list[str] = []
    for task in candidates:
        if task.owner_membership_id in eligible_by_id:
            continue
        target = (
            eligible_by_id[task.created_by_membership_id]
            if task.created_by_membership_id in eligible_by_id
            else fallback_target
        )
        previous_owner_id = task.owner_membership_id
        task.owner_membership_id = target.id
        task.updated_at = utcnow()
        session.add(task)
        record_audit(
            session,
            company_id=company.id,
            actor_membership_id=None,
            action="matter_task.auto_reassigned_on_due_date",
            target_type="matter_task",
            target_id=task.id,
            matter_id=matter_id,
            metadata={
                "before_owner_membership_id": previous_owner_id,
                "after_owner_membership_id": target.id,
                "target_role": str(target.role),
                "due_on": task.due_on.isoformat() if task.due_on else None,
                "reconciled_on": effective_today.isoformat(),
            },
        )
        session.add(
            MatterActivity(
                matter_id=matter.id,
                actor_membership_id=None,
                event_type="task_auto_reassigned",
                title="Overdue task reassigned to Admin",
                detail=(
                    f"{task.title} was automatically reassigned to "
                    f"{target.user.full_name} because it reached its due date."
                ),
            )
        )
        from caseops_api.services.task_notifications import queue_task_assignment_notification

        queue_task_assignment_notification(
            session,
            matter=matter,
            task=task,
            assignee_membership_id=target.id,
            event_type="task_reassigned",
            actor_membership_id=None,
            context=None,
        )
        reassigned_ids.append(task.id)

    if reassigned_ids:
        session.flush()
    return reassigned_ids


def reconcile_all_overdue_tasks(
    session: Session,
    *,
    limit: int = 200,
) -> int:
    """Bounded batch reconciliation of overdue incomplete tasks across active companies."""

    budget = max(1, limit)
    total_reassigned = 0
    companies = list(
        session.scalars(
            select(Company)
            .where(Company.is_active.is_(True))
            .order_by(Company.id.asc())
        )
    )
    for company in companies:
        if total_reassigned >= budget:
            break
        effective_today = company_today(company)
        remaining = budget - total_reassigned
        matter_ids = list(
            session.scalars(
                select(MatterTask.matter_id)
                .join(Matter, Matter.id == MatterTask.matter_id)
                .outerjoin(
                    CompanyMembership,
                    CompanyMembership.id == MatterTask.owner_membership_id,
                )
                .outerjoin(User, User.id == CompanyMembership.user_id)
                .where(
                    MatterTask.company_id == company.id,
                    Matter.company_id == company.id,
                    Matter.status != MatterStatus.DISPOSED,
                    Matter.is_active.is_(True),
                    MatterTask.due_on.is_not(None),
                    MatterTask.due_on <= effective_today,
                    MatterTask.status.notin_(
                        (MatterTaskStatus.COMPLETED, MatterTaskStatus.CANCELLED)
                    ),
                    MatterTask.cancelled_by_matter_disposal.is_(False),
                    MatterTask.neutralized_at.is_(None),
                    or_(
                        MatterTask.owner_membership_id.is_(None),
                        CompanyMembership.is_active.is_(False),
                        User.is_active.is_(False),
                        CompanyMembership.role.notin_(
                            (MembershipRole.ADMIN, MembershipRole.OWNER)
                        ),
                    ),
                )
                .distinct()
                .order_by(MatterTask.matter_id.asc())
                .limit(remaining)
            )
        )
        company_reassigned = 0
        for matter_id in matter_ids:
            if total_reassigned >= budget:
                break
            if not matter_id:
                continue
            reassigned = reconcile_overdue_task_assignments(
                session,
                company=company,
                matter_id=matter_id,
                today=effective_today,
            )
            company_reassigned += len(reassigned)
            total_reassigned += len(reassigned)
        if company_reassigned:
            session.commit()
    return total_reassigned


def list_managed_matter_tasks(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    include_completed: bool = True,
) -> MatterTaskListResponse:
    matter = _load_accessible_matter(session, context=context, matter_id=matter_id)
    reassigned = reconcile_overdue_task_assignments(
        session,
        company=context.company,
        matter_id=matter.id,
        today=company_today(context.company),
    )
    if reassigned:
        session.commit()

    stmt = (
        select(MatterTask)
        .options(
            joinedload(MatterTask.created_by_membership).joinedload(CompanyMembership.user),
            joinedload(MatterTask.owner_membership).joinedload(CompanyMembership.user),
        )
        .where(
            MatterTask.company_id == context.company.id,
            MatterTask.matter_id == matter.id,
        )
        .order_by(
            MatterTask.due_on.is_(None),
            MatterTask.due_on.asc(),
            MatterTask.created_at.asc(),
            MatterTask.id.asc(),
        )
    )
    if not include_completed:
        stmt = stmt.where(
            MatterTask.status.notin_((MatterTaskStatus.COMPLETED, MatterTaskStatus.CANCELLED))
        )
    tasks = list(session.scalars(stmt))
    if not tasks:
        return MatterTaskListResponse(matter_id=matter.id, tasks=[])

    signals_by_task = {
        signal.generated_task_id: signal
        for signal in session.scalars(
            select(MatterProceedingSignal).where(
                MatterProceedingSignal.matter_id == matter.id,
                MatterProceedingSignal.generated_task_id.in_([task.id for task in tasks]),
            )
        )
        if signal.generated_task_id
    }
    records: list[MatterTaskRecord] = []
    for task in tasks:
        signal = signals_by_task.get(task.id)
        if signal is None:
            records.append(_task_record(task))
        else:
            records.append(
                _task_record(
                    task,
                    source_type="proceeding_intelligence",
                    source_ref_id=signal.id,
                    source_label=signal.signal_type,
                )
            )
    return MatterTaskListResponse(matter_id=matter.id, tasks=records)


def manage_matter_task(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    task_id: str,
    payload: TaskManageUpdateRequest,
) -> MatterTaskRecord:
    matter = _load_accessible_matter(session, context=context, matter_id=matter_id)
    matter = require_operational_matter(
        session,
        matter=matter,
        operation="update a task",
    )
    task = session.scalar(
        select(MatterTask)
        .options(
            joinedload(MatterTask.created_by_membership).joinedload(CompanyMembership.user),
            joinedload(MatterTask.owner_membership).joinedload(CompanyMembership.user),
        )
        .where(
            MatterTask.id == task_id,
            MatterTask.matter_id == matter.id,
            MatterTask.company_id == context.company.id,
        )
        .with_for_update(of=MatterTask)
        .execution_options(populate_existing=True)
    )
    if task is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Matter task not found.",
        )
    if task.cancelled_by_matter_disposal or task.neutralized_at is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Lifecycle-neutralized task history cannot be edited.",
        )

    fields_set = payload.model_fields_set
    before = {
        "title": task.title,
        "description": task.description,
        "due_on": task.due_on.isoformat() if task.due_on else None,
        "priority": task.priority,
        "status": task.status,
        "owner_membership_id": task.owner_membership_id,
    }

    owner_requested = (
        "owner_membership_id" in fields_set or "assigned_to_membership_id" in fields_set
    )
    requested_owner_id = (
        payload.assigned_to_membership_id
        if "assigned_to_membership_id" in fields_set
        else payload.owner_membership_id
    )
    effective_due_on = payload.due_on if "due_on" in fields_set else task.due_on
    effective_status = (
        payload.status
        if "status" in fields_set and payload.status is not None
        else task.status
    )
    today = company_today(context.company)
    if (
        "due_on" in fields_set
        and payload.due_on is not None
        and payload.due_on != task.due_on
        and payload.due_on < today
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Task due date cannot be in the past. Choose today or a future date.",
        )

    if owner_requested and requested_owner_id != task.owner_membership_id:
        if (
            requested_owner_id is not None
            and task.created_by_membership_id is not None
            and requested_owner_id != task.created_by_membership_id
            and effective_due_on is not None
            and effective_due_on <= today
            and effective_status not in (MatterTaskStatus.COMPLETED, MatterTaskStatus.CANCELLED)
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    "Cannot reassign a task on or after its due date; "
                    "update the due date to a future date first."
                ),
            )
        if requested_owner_id is not None:
            assignee = session.scalar(
                select(CompanyMembership)
                .join(User, User.id == CompanyMembership.user_id)
                .options(joinedload(CompanyMembership.user))
                .where(
                    CompanyMembership.id == requested_owner_id,
                    CompanyMembership.company_id == context.company.id,
                    CompanyMembership.is_active.is_(True),
                    User.is_active.is_(True),
                )
            )
            if assignee is None or assignee.user is None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Selected assignee is not an active member of this firm.",
                )
            assignee_ctx = SessionContext(
                company=context.company,
                membership=assignee,
                user=assignee.user,
            )
            if not can_access(session, context=assignee_ctx, matter=matter):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Selected assignee does not have access to this matter.",
                )
        task.owner_membership_id = requested_owner_id

    if "title" in fields_set and payload.title is not None:
        task.title = payload.title
    if "description" in fields_set:
        task.description = payload.description
    if "due_on" in fields_set:
        task.due_on = payload.due_on
    if "priority" in fields_set and payload.priority is not None:
        task.priority = payload.priority
    if "status" in fields_set and payload.status is not None:
        task.status = payload.status
        if payload.status in (MatterTaskStatus.COMPLETED, MatterTaskStatus.CANCELLED):
            task.completed_at = task.completed_at or utcnow()
        else:
            task.completed_at = None

    task.updated_at = utcnow()
    session.add(task)
    record_from_context(
        session,
        context,
        action="matter_task.updated",
        target_type="matter_task",
        target_id=task.id,
        matter_id=matter.id,
        metadata={
            "before": before,
            "after": {
                "title": task.title,
                "description": task.description,
                "due_on": task.due_on.isoformat() if task.due_on else None,
                "priority": task.priority,
                "status": task.status,
                "owner_membership_id": task.owner_membership_id,
            },
        },
    )
    previous_owner_id = before.get("owner_membership_id")
    if task.owner_membership_id and task.owner_membership_id != previous_owner_id:
        from caseops_api.services.task_notifications import queue_task_assignment_notification

        queue_task_assignment_notification(
            session,
            matter=matter,
            task=task,
            assignee_membership_id=task.owner_membership_id,
            event_type="task_reassigned" if previous_owner_id else "task_assigned",
            actor_membership_id=context.membership.id,
            context=context,
        )
    session.commit()

    refreshed = session.scalar(
        select(MatterTask)
        .options(
            joinedload(MatterTask.created_by_membership).joinedload(CompanyMembership.user),
            joinedload(MatterTask.owner_membership).joinedload(CompanyMembership.user),
        )
        .where(MatterTask.id == task.id)
    )
    assert refreshed is not None
    signal = session.scalar(
        select(MatterProceedingSignal)
        .where(
            MatterProceedingSignal.matter_id == matter.id,
            MatterProceedingSignal.generated_task_id == refreshed.id,
        )
        .limit(1)
    )
    if signal is not None:
        return _task_record(
            refreshed,
            source_type="proceeding_intelligence",
            source_ref_id=signal.id,
            source_label=signal.signal_type,
        )
    return _task_record(refreshed)


def delete_matter_task(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    task_id: str,
) -> TaskDeleteResponse:
    matter = _load_accessible_matter(session, context=context, matter_id=matter_id)
    matter = require_operational_matter(
        session,
        matter=matter,
        operation="delete a task",
    )
    task = session.scalar(
        select(MatterTask)
        .where(
            MatterTask.id == task_id,
            MatterTask.matter_id == matter.id,
            MatterTask.company_id == context.company.id,
        )
        .with_for_update(of=MatterTask)
        .execution_options(populate_existing=True)
    )
    if task is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Matter task not found.",
        )
    if task.cancelled_by_matter_disposal or task.neutralized_at is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Lifecycle-neutralized task history cannot be deleted.",
        )

    from caseops_api.db.ip_specialist_models import IpSpecialistObligationLink

    linked_ip_obligation = session.scalar(
        select(IpSpecialistObligationLink.obligation_id)
        .where(
            IpSpecialistObligationLink.task_id == task.id,
            IpSpecialistObligationLink.company_id == context.company.id,
        )
        .limit(1)
    )
    if linked_ip_obligation is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "This task is linked to an IP specialist obligation and cannot be deleted directly."
            ),
        )

    for signal in session.scalars(
        select(MatterProceedingSignal).where(
            MatterProceedingSignal.matter_id == matter.id,
            MatterProceedingSignal.generated_task_id == task.id,
        )
    ):
        signal.generated_task_id = None
        session.add(signal)

    for compliance_item in session.scalars(
        select(MatterComplianceItem).where(
            MatterComplianceItem.matter_id == matter.id,
            MatterComplianceItem.generated_task_id == task.id,
        )
    ):
        compliance_item.generated_task_id = None
        session.add(compliance_item)

    snapshot = {
        "id": task.id,
        "title": task.title,
        "due_on": task.due_on.isoformat() if task.due_on else None,
        "status": task.status,
        "priority": task.priority,
        "owner_membership_id": task.owner_membership_id,
    }
    session.delete(task)
    record_from_context(
        session,
        context,
        action="matter_task.deleted",
        target_type="matter_task",
        target_id=task_id,
        matter_id=matter.id,
        metadata={"deleted": snapshot},
    )
    session.commit()
    return TaskDeleteResponse(deleted=True, task_id=task_id)
