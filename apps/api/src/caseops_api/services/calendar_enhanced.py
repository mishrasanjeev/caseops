"""Calendar Enhancement service: event details, history, in-place updates,
unified legal date suggestions (orders, notices, cause lists, emails),
daily briefings, workspace availability checks, and external sync previews.
"""

from __future__ import annotations

import re
from datetime import UTC, date, datetime, time, timedelta
from typing import Literal

from fastapi import HTTPException, status
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    AuditEvent,
    CalendarConnectionStatus,
    CalendarEventSync,
    CompanyMembership,
    CompanyNotice,
    EmailCalendarCandidate,
    EmailCalendarCandidateStatus,
    HearingReminder,
    HearingReminderStatus,
    IpClientInstruction,
    IpDocketRecord,
    IpRenewalTerm,
    Matter,
    MatterAttachment,
    MatterCauseListEntry,
    MatterComplianceItem,
    MatterComplianceReviewStatus,
    MatterCourtOrder,
    MatterDeadline,
    MatterHearing,
    MatterNextHearingHistory,
    MatterNextHearingSuggestion,
    MatterNextHearingSuggestionStatus,
    MatterProceedingReviewStatus,
    MatterProceedingSignal,
    MatterTask,
    NotificationRule,
    User,
    UserCalendarConnection,
)
from caseops_api.schemas.calendar import (
    CalendarAssignableMember,
    CalendarAvailabilityResponse,
    CalendarAvailabilitySlot,
    CalendarDailyBriefingResponse,
    CalendarDateSuggestionExtractResponse,
    CalendarDateSuggestionListResponse,
    CalendarDateSuggestionRecord,
    CalendarDateSuggestionReviewRequest,
    CalendarDateSuggestionReviewResponse,
    CalendarDateSuggestionSourceLiteral,
    CalendarEventDetailResponse,
    CalendarEventExternalSyncInfo,
    CalendarEventHistoryEntry,
    CalendarEventRecord,
    CalendarEventReminderInfo,
    CalendarEventUpdateRequest,
    CalendarSyncPreviewItem,
    CalendarSyncPreviewRequest,
    CalendarSyncPreviewResponse,
    EmailInvitationCandidateExtractRequest,
    EmailInvitationCandidateReviewRequest,
)
from caseops_api.schemas.matters import (
    MatterDeadlineUpdateRequest,
    MatterHearingCreateRequest,
    MatterHearingUpdateRequest,
    MatterTaskUpdateRequest,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.calendar import aggregate_calendar_events
from caseops_api.services.deadlines import create_deadline, update_deadline
from caseops_api.services.email_calendar_candidates import (
    extract_email_invitation_candidates,
    review_email_invitation_candidate,
)
from caseops_api.services.matter_access import (
    assert_access,
    assert_ip_docket_access,
    visible_matters_filter,
)
from caseops_api.services.matter_operational_guard import require_operational_matter
from caseops_api.services.matters import (
    create_matter_hearing,
    update_matter_hearing,
    update_matter_task,
)
from caseops_api.services.next_hearing import decide_next_hearing_suggestion
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import tenant_today

_ACTION_LABELS: dict[str, str] = {
    "hearing.created": "Hearing scheduled",
    "hearing.updated": "Hearing updated",
    "hearing.adjourned": "Hearing postponed / adjourned",
    "hearing.completed": "Hearing completed",
    "hearing.cancelled": "Hearing cancelled",
    "matter_hearing.details_updated": "Hearing details updated",
    "matter_task.created": "Task created",
    "matter_task.updated": "Task updated",
    "matter_task.completed": "Task completed",
    "matter_task.cancelled": "Task cancelled",
    "matter_task.reopened": "Task reopened",
    "deadline.created": "Deadline created",
    "deadline.updated": "Deadline updated",
    "deadline.complete": "Deadline completed",
    "deadline.cancel": "Deadline cancelled",
    "deadline.reopen": "Deadline reopened",
    "deadline.miss": "Deadline marked missed",
    "calendar.event.updated": "Updated from calendar",
    "calendar.date_suggestion.confirmed": "Legal date confirmed",
    "calendar.date_suggestion.rejected": "Legal date dismissed",
    "ip_renewal_term.created": "IP renewal term created",
    "ip_client_instruction.created": "Client instruction recorded",
}

_DATE_EXTRACT_PATTERNS = (
    re.compile(r"\b(?P<d>\d{1,2})[./-](?P<m>\d{1,2})[./-](?P<y>20\d{2})\b"),
    re.compile(r"\b(?P<y>20\d{2})-(?P<m>\d{1,2})-(?P<d>\d{1,2})\b"),
    re.compile(
        r"\b(?P<d>\d{1,2})\s+"
        r"(?P<mon>jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|"
        r"jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"
        r"\s+(?P<y>20\d{2})\b",
        re.IGNORECASE,
    ),
)
_MONTH_MAP = {
    "jan": 1,
    "january": 1,
    "feb": 2,
    "february": 2,
    "mar": 3,
    "march": 3,
    "apr": 4,
    "april": 4,
    "may": 5,
    "jun": 6,
    "june": 6,
    "jul": 7,
    "july": 7,
    "aug": 8,
    "august": 8,
    "sep": 9,
    "sept": 9,
    "september": 9,
    "oct": 10,
    "october": 10,
    "nov": 11,
    "november": 11,
    "dec": 12,
    "december": 12,
}
_PAGE_MARKER_RE = re.compile(r"(?:\[\s*Page\s+(\d+)\s*\]|\bPage\s+(\d+)\b)", re.IGNORECASE)


def _parse_event_id(event_id: str) -> tuple[str, str]:
    if ":" not in event_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid calendar event identifier.",
        )
    prefix, raw_id = event_id.split(":", 1)
    if (
        prefix not in {"hearing", "task", "deadline", "renewal", "client_instruction", "notice"}
        or not raw_id
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported calendar event identifier.",
        )
    return prefix, raw_id


def _load_accessible_matter(session: Session, *, context: SessionContext, matter_id: str) -> Matter:
    matter = session.scalar(
        select(Matter).where(
            Matter.id == matter_id,
            Matter.company_id == context.company.id,
        )
    )
    if matter is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
    assert_access(session, context=context, matter=matter)
    return matter


def _load_accessible_docket(
    session: Session, *, context: SessionContext, docket_id: str
) -> IpDocketRecord:
    docket = session.scalar(
        select(IpDocketRecord).where(
            IpDocketRecord.id == docket_id,
            IpDocketRecord.company_id == context.company.id,
        )
    )
    if docket is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="IP docket not found.")
    assert_ip_docket_access(session, context=context, docket=docket)
    if docket.matter_id:
        _load_accessible_matter(session, context=context, matter_id=docket.matter_id)
    return docket


def _resolve_event_record_from_feed(
    session: Session,
    *,
    context: SessionContext,
    event_id: str,
    occurs_on: date,
) -> CalendarEventRecord | None:
    events = aggregate_calendar_events(
        session,
        context=context,
        range_from=occurs_on,
        range_to=occurs_on,
        include_completed=True,
        status_filter="all",
    )
    return next((ev for ev in events if ev.id == event_id), None)


def _membership_name_map(
    session: Session, company_id: str, membership_ids: set[str]
) -> dict[str, str]:
    if not membership_ids:
        return {}
    rows = session.execute(
        select(CompanyMembership.id, User.full_name, User.email)
        .join(User, User.id == CompanyMembership.user_id)
        .where(
            CompanyMembership.company_id == company_id,
            CompanyMembership.id.in_(membership_ids),
        )
    ).all()
    return {mid: (name or email or "Team member").strip() for mid, name, email in rows}


def _assignable_members_for_matter(
    session: Session, *, context: SessionContext, matter: Matter | None
) -> list[CalendarAssignableMember]:
    rows = session.execute(
        select(CompanyMembership, User)
        .join(User, User.id == CompanyMembership.user_id)
        .where(
            CompanyMembership.company_id == context.company.id,
            CompanyMembership.is_active.is_(True),
            User.is_active.is_(True),
        )
        .order_by(User.full_name.asc(), User.email.asc())
        .limit(100)
    ).all()
    out: list[CalendarAssignableMember] = []
    for membership, user in rows:
        if matter is not None and matter.restricted_access:
            # Keep assignment options consistent with matter-level permissions.
            if membership.role not in {"owner", "admin", "partner"} and membership.id not in {
                matter.assignee_membership_id,
                matter.responsible_lawyer_membership_id,
                context.membership.id,
            }:
                continue
        out.append(
            CalendarAssignableMember(
                membership_id=membership.id,
                full_name=(user.full_name or user.email or "Team member").strip(),
                email=user.email,
                role=membership.role,
            )
        )
    return out


def _parse_audit_metadata(raw: object) -> dict[str, object]:
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            import json

            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                return parsed
        except ValueError:
            return {}
    return {}


def _build_event_history(
    session: Session,
    *,
    context: SessionContext,
    target_types: tuple[str, ...],
    target_id: str,
    matter_id: str | None,
    include_next_hearing_history: bool = False,
) -> list[CalendarEventHistoryEntry]:
    audit_rows = list(
        session.scalars(
            select(AuditEvent)
            .where(
                AuditEvent.company_id == context.company.id,
                AuditEvent.target_type.in_(target_types),
                AuditEvent.target_id == target_id,
            )
            .order_by(AuditEvent.created_at.desc())
            .limit(50)
        )
    )
    actor_ids = {row.actor_membership_id for row in audit_rows if row.actor_membership_id}
    metadata_member_ids: set[str] = set()
    for row in audit_rows:
        meta = _parse_audit_metadata(row.metadata_json)
        for key in (
            "prior_responsible_membership_id",
            "responsible_membership_id",
            "prior_owner_membership_id",
            "owner_membership_id",
            "prior_assignee_membership_id",
            "assignee_membership_id",
        ):
            val = meta.get(key)
            if isinstance(val, str) and val:
                metadata_member_ids.add(val)

    nh_rows: list[MatterNextHearingHistory] = []
    if include_next_hearing_history and matter_id:
        nh_rows = list(
            session.scalars(
                select(MatterNextHearingHistory)
                .where(
                    MatterNextHearingHistory.company_id == context.company.id,
                    MatterNextHearingHistory.matter_id == matter_id,
                    MatterNextHearingHistory.source_ref_id == target_id,
                )
                .order_by(MatterNextHearingHistory.created_at.desc())
                .limit(20)
            )
        )
        for nh in nh_rows:
            if nh.changed_by_membership_id:
                actor_ids.add(nh.changed_by_membership_id)

    names = _membership_name_map(session, context.company.id, actor_ids | metadata_member_ids)
    entries: list[CalendarEventHistoryEntry] = []

    for row in audit_rows:
        meta = _parse_audit_metadata(row.metadata_json)
        label = _ACTION_LABELS.get(
            row.action,
            row.action.replace(".", " ").replace("_", " ").capitalize(),
        )
        summary_parts: list[str] = []
        details: dict[str, str | None] = {}

        prior_date = meta.get("prior_hearing_on") or meta.get("prior_due_on")
        new_date = meta.get("hearing_on") or meta.get("due_on")
        if prior_date and new_date and prior_date != new_date:
            summary_parts.append(f"Date moved from {prior_date} to {new_date}")
            details["prior_date"] = str(prior_date)
            details["new_date"] = str(new_date)
        elif new_date and row.action.endswith(".created"):
            summary_parts.append(f"Scheduled for {new_date}")
            details["new_date"] = str(new_date)

        prior_status = meta.get("prior_status")
        new_status = meta.get("status")
        if prior_status and new_status and prior_status != new_status:
            summary_parts.append(f"Status changed from {prior_status} to {new_status}")
            details["prior_status"] = str(prior_status)
            details["new_status"] = str(new_status)
        elif new_status and not summary_parts:
            summary_parts.append(f"Status: {new_status}")

        prior_assignee = (
            meta.get("prior_responsible_membership_id")
            or meta.get("prior_owner_membership_id")
            or meta.get("prior_assignee_membership_id")
        )
        new_assignee = (
            meta.get("responsible_membership_id")
            or meta.get("owner_membership_id")
            or meta.get("assignee_membership_id")
        )
        if prior_assignee != new_assignee and (prior_assignee or new_assignee):
            before_name = (
                names.get(str(prior_assignee), "Unassigned") if prior_assignee else "Unassigned"
            )
            after_name = (
                names.get(str(new_assignee), "Unassigned") if new_assignee else "Unassigned"
            )
            summary_parts.append(f"Assigned from {before_name} to {after_name}")
            details["prior_assignee"] = before_name
            details["new_assignee"] = after_name

        if meta.get("reason"):
            summary_parts.append(f"Reason: {meta['reason']}")
            details["reason"] = str(meta["reason"])

        entries.append(
            CalendarEventHistoryEntry(
                id=f"audit:{row.id}",
                occurred_at=row.created_at,
                action=row.action,
                action_label=label,
                actor_name=names.get(row.actor_membership_id) if row.actor_membership_id else None,
                summary=" · ".join(summary_parts) if summary_parts else label,
                details=details,
            )
        )

    for nh in nh_rows:
        old_s = nh.old_date.isoformat() if nh.old_date else "unset"
        new_s = nh.new_date.isoformat() if nh.new_date else "cleared"
        entries.append(
            CalendarEventHistoryEntry(
                id=f"next_hearing:{nh.id}",
                occurred_at=nh.created_at,
                action="next_hearing.date_changed",
                action_label="Next hearing date updated",
                actor_name=names.get(nh.changed_by_membership_id)
                if nh.changed_by_membership_id
                else None,
                summary=f"Matter next hearing changed from {old_s} to {new_s}",
                details={
                    "prior_date": old_s,
                    "new_date": new_s,
                    "reason": nh.change_reason,
                },
            )
        )

    entries.sort(key=lambda item: item.occurred_at, reverse=True)
    return entries[:50]


def _external_sync_info_for_event(
    session: Session,
    *,
    context: SessionContext,
    source_type: str | None,
    source_id: str | None,
) -> list[CalendarEventExternalSyncInfo]:
    connections = list(
        session.scalars(
            select(UserCalendarConnection).where(
                UserCalendarConnection.company_id == context.company.id,
                UserCalendarConnection.membership_id == context.membership.id,
                UserCalendarConnection.status == CalendarConnectionStatus.CONNECTED,
            )
        )
    )
    if not connections or not source_type or not source_id:
        return []
    sync_rows = list(
        session.scalars(
            select(CalendarEventSync).where(
                CalendarEventSync.company_id == context.company.id,
                CalendarEventSync.calendar_connection_id.in_([c.id for c in connections]),
                CalendarEventSync.source_type == source_type,
                CalendarEventSync.source_id == source_id,
            )
        )
    )
    sync_by_conn = {row.calendar_connection_id: row for row in sync_rows}
    out: list[CalendarEventExternalSyncInfo] = []
    for conn in connections:
        sync_row = sync_by_conn.get(conn.id)
        out.append(
            CalendarEventExternalSyncInfo(
                provider=conn.provider,  # type: ignore[arg-type]
                connection_id=conn.id,
                display_email=conn.display_email,
                sync_status=(sync_row.sync_status if sync_row else "not_synced"),  # type: ignore[arg-type]
                provider_event_id=sync_row.provider_event_id if sync_row else None,
                last_synced_at=sync_row.last_synced_at if sync_row else None,
                approved_scopes=list(conn.scopes_json or []),
            )
        )
    return out


def get_calendar_event_detail(
    session: Session,
    *,
    context: SessionContext,
    event_id: str,
) -> CalendarEventDetailResponse:
    prefix, raw_id = _parse_event_id(event_id)
    matter: Matter | None = None
    notes: str | None = None
    location_text: str | None = None
    meeting_url: str | None = None
    judge_name: str | None = None
    reminders: list[CalendarEventReminderInfo] = []
    history: list[CalendarEventHistoryEntry] = []
    sync_source_type: str | None = None
    sync_source_id: str | None = None
    occurs_on: date | None = None

    if prefix == "hearing":
        hearing = session.scalar(
            select(MatterHearing).where(
                MatterHearing.id == raw_id,
                MatterHearing.company_id == context.company.id,
            )
        )
        if hearing is None:
            raise HTTPException(status_code=404, detail="Calendar hearing not found.")
        if hearing.matter_id:
            matter = _load_accessible_matter(session, context=context, matter_id=hearing.matter_id)
        elif hearing.ip_docket_id:
            _load_accessible_docket(session, context=context, docket_id=hearing.ip_docket_id)
        occurs_on = hearing.hearing_on
        notes = hearing.outcome_note
        location_text = hearing.location_text or hearing.forum_name
        meeting_url = hearing.meeting_url
        judge_name = hearing.judge_name
        sync_source_type = "matter_hearing"
        sync_source_id = hearing.id
        rem_rows = list(
            session.scalars(
                select(HearingReminder)
                .where(
                    HearingReminder.company_id == context.company.id,
                    HearingReminder.hearing_id == hearing.id,
                )
                .order_by(HearingReminder.scheduled_for.asc())
                .limit(20)
            )
        )
        reminders = [
            CalendarEventReminderInfo(
                channel=r.channel,
                status=r.status,
                scheduled_for=r.scheduled_for,
                offset_label=f"{r.offset_hours}h before"
                if getattr(r, "offset_hours", None)
                else None,
            )
            for r in rem_rows
        ]
        history = _build_event_history(
            session,
            context=context,
            target_types=("hearing", "matter_hearing"),
            target_id=hearing.id,
            matter_id=hearing.matter_id,
            include_next_hearing_history=True,
        )
    elif prefix == "task":
        task = session.scalar(
            select(MatterTask).where(
                MatterTask.id == raw_id,
                MatterTask.company_id == context.company.id,
            )
        )
        if task is None or task.due_on is None:
            raise HTTPException(status_code=404, detail="Calendar task not found.")
        if task.matter_id:
            matter = _load_accessible_matter(session, context=context, matter_id=task.matter_id)
        elif task.ip_docket_id:
            _load_accessible_docket(session, context=context, docket_id=task.ip_docket_id)
        occurs_on = task.due_on
        notes = task.description
        sync_source_type = "matter_task"
        sync_source_id = task.id
        history = _build_event_history(
            session,
            context=context,
            target_types=("matter_task",),
            target_id=task.id,
            matter_id=task.matter_id,
        )
    elif prefix == "deadline":
        deadline = session.scalar(
            select(MatterDeadline).where(
                MatterDeadline.id == raw_id,
                MatterDeadline.company_id == context.company.id,
            )
        )
        if deadline is None:
            raise HTTPException(status_code=404, detail="Calendar deadline not found.")
        if deadline.matter_id:
            matter = _load_accessible_matter(session, context=context, matter_id=deadline.matter_id)
        elif deadline.ip_docket_id:
            _load_accessible_docket(session, context=context, docket_id=deadline.ip_docket_id)
        occurs_on = deadline.due_on
        notes = deadline.notes
        sync_source_type = "matter_deadline"
        sync_source_id = deadline.id
        history = _build_event_history(
            session,
            context=context,
            target_types=("matter_deadline",),
            target_id=deadline.id,
            matter_id=deadline.matter_id,
        )
    elif prefix == "renewal":
        term = session.scalar(
            select(IpRenewalTerm).where(
                IpRenewalTerm.id == raw_id,
                IpRenewalTerm.company_id == context.company.id,
            )
        )
        if term is None:
            raise HTTPException(status_code=404, detail="IP renewal term not found.")
        docket = _load_accessible_docket(session, context=context, docket_id=term.docket_id)
        if docket.matter_id:
            matter = _load_accessible_matter(session, context=context, matter_id=docket.matter_id)
        from caseops_api.db.models import IpDeadline

        ip_dl = session.get(IpDeadline, term.renewal_deadline_id)
        if ip_dl is None or ip_dl.result_on is None:
            raise HTTPException(status_code=404, detail="IP renewal deadline not found.")
        occurs_on = ip_dl.result_on
        notes = ip_dl.explanation
        history = _build_event_history(
            session,
            context=context,
            target_types=("ip_renewal_term", "ip_deadline"),
            target_id=term.id,
            matter_id=matter.id if matter else None,
        )
    elif prefix == "client_instruction":
        instr = session.scalar(
            select(IpClientInstruction).where(
                IpClientInstruction.id == raw_id,
                IpClientInstruction.company_id == context.company.id,
            )
        )
        if instr is None or instr.instruction_deadline_at is None:
            raise HTTPException(status_code=404, detail="Client instruction not found.")
        docket = _load_accessible_docket(session, context=context, docket_id=instr.docket_id)
        if docket.matter_id:
            matter = _load_accessible_matter(session, context=context, matter_id=docket.matter_id)
        tz_name = context.company.timezone or "Asia/Kolkata"
        occurs_on = tenant_today(tz_name, at=instr.instruction_deadline_at)
        notes = instr.acknowledgement_reason or f"Authority: {instr.authority_name}"
        history = _build_event_history(
            session,
            context=context,
            target_types=("ip_client_instruction",),
            target_id=instr.id,
            matter_id=matter.id if matter else None,
        )
    elif prefix == "notice":
        notice = session.scalar(
            select(CompanyNotice).where(
                CompanyNotice.id == raw_id,
                CompanyNotice.company_id == context.company.id,
            )
        )
        if notice is None or notice.reply_due_on is None:
            raise HTTPException(status_code=404, detail="Notice not found.")
        occurs_on = notice.reply_due_on
        notes = notice.summary or notice.remarks
        history = _build_event_history(
            session,
            context=context,
            target_types=("company_notice",),
            target_id=notice.id,
            matter_id=None,
        )

    assert occurs_on is not None
    event = _resolve_event_record_from_feed(
        session, context=context, event_id=event_id, occurs_on=occurs_on
    )
    if event is None:
        raise HTTPException(status_code=404, detail="Calendar event is not accessible.")

    matter_url = (
        f"/app/ip?docket={event.ip_docket_id}"
        if event.matter_id.startswith("ip-docket:") and event.ip_docket_id
        else (
            "/app/notices"
            if event.matter_id.startswith("notice:")
            else f"/app/matters/{event.matter_id}"
        )
    )
    if event.kind == "hearing":
        source_url = (
            f"/app/ip?docket={event.ip_docket_id}"
            if event.ip_docket_id and event.matter_id.startswith("ip-docket:")
            else f"/app/matters/{event.matter_id}/hearings"
        )
    elif event.kind == "task":
        source_url = (
            f"/app/ip?docket={event.ip_docket_id}"
            if event.ip_docket_id and event.matter_id.startswith("ip-docket:")
            else f"/app/matters/{event.matter_id}/tasks"
        )
    elif event.ip_docket_id:
        source_url = f"/app/ip?docket={event.ip_docket_id}"
    elif event.matter_id.startswith("notice:"):
        source_url = "/app/notices"
    else:
        source_url = f"/app/matters/{event.matter_id}/tasks"

    source_document_url: str | None = None
    if event.source_document_id and not event.matter_id.startswith(("ip-docket:", "notice:")):
        page_hash = f"#page={event.source_page}" if event.source_page else ""
        source_document_url = (
            f"/app/matters/{event.matter_id}/documents"
            f"?attachment={event.source_document_id}{page_hash}"
        )

    return CalendarEventDetailResponse(
        event=event,
        notes=notes,
        location_text=location_text,
        meeting_url=meeting_url,
        judge_name=judge_name,
        matter_url=matter_url,
        source_url=source_url,
        source_document_url=source_document_url,
        reminders=reminders,
        history=history,
        assignable_members=_assignable_members_for_matter(session, context=context, matter=matter),
        external_syncs=_external_sync_info_for_event(
            session,
            context=context,
            source_type=sync_source_type,
            source_id=sync_source_id,
        ),
    )


def update_calendar_event(
    session: Session,
    *,
    context: SessionContext,
    event_id: str,
    payload: CalendarEventUpdateRequest,
) -> CalendarEventDetailResponse:
    """Update the canonical original record (MatterHearing / MatterTask / MatterDeadline)
    from the Calendar side panel without creating duplicates."""
    prefix, raw_id = _parse_event_id(event_id)
    fields_set = payload.model_fields_set

    if prefix == "hearing":
        hearing = session.scalar(
            select(MatterHearing).where(
                MatterHearing.id == raw_id,
                MatterHearing.company_id == context.company.id,
            )
        )
        if hearing is None:
            raise HTTPException(status_code=404, detail="Hearing not found.")
        if not hearing.matter_id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Edit IP-docket-scoped hearings from the IP docket workspace.",
            )
        update_data: dict[str, object] = {}
        if "occurs_on" in fields_set and payload.occurs_on is not None:
            update_data["hearing_on"] = payload.occurs_on
        if "status" in fields_set and payload.status is not None:
            update_data["status"] = payload.status
        if "notes" in fields_set:
            update_data["outcome_note"] = payload.notes
        elif payload.reason:
            update_data["outcome_note"] = payload.reason
        if "time_status" in fields_set and payload.time_status is not None:
            update_data["time_status"] = payload.time_status
        if "hearing_time" in fields_set:
            update_data["hearing_time"] = payload.hearing_time
        if "session_label" in fields_set:
            update_data["session_label"] = payload.session_label
        if payload.clear_assignee:
            update_data["responsible_membership_id"] = None
        elif "assignee_membership_id" in fields_set:
            update_data["responsible_membership_id"] = payload.assignee_membership_id
        from pydantic import ValidationError

        try:
            req = MatterHearingUpdateRequest.model_validate(update_data)
        except ValidationError as exc:
            errs = exc.errors()
            first_msg = (
                errs[0].get("msg", "Invalid hearing update.")
                if errs
                else "Invalid hearing update."
            )
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=first_msg,
            ) from exc
        update_matter_hearing(
            session,
            context=context,
            matter_id=hearing.matter_id,
            hearing_id=hearing.id,
            payload=req,
        )
        return get_calendar_event_detail(session, context=context, event_id=event_id)

    if prefix == "task":
        task = session.scalar(
            select(MatterTask).where(
                MatterTask.id == raw_id,
                MatterTask.company_id == context.company.id,
            )
        )
        if task is None:
            raise HTTPException(status_code=404, detail="Task not found.")
        if not task.matter_id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Edit IP-docket-scoped tasks from the IP docket workspace.",
            )
        update_data = {}
        if "occurs_on" in fields_set and payload.occurs_on is not None:
            update_data["due_on"] = payload.occurs_on
        if "status" in fields_set and payload.status is not None:
            update_data["status"] = payload.status
        if "priority" in fields_set and payload.priority is not None:
            update_data["priority"] = payload.priority
        if "notes" in fields_set:
            update_data["description"] = payload.notes
        if payload.clear_assignee:
            update_data["owner_membership_id"] = None
        elif "assignee_membership_id" in fields_set:
            update_data["owner_membership_id"] = payload.assignee_membership_id
        from pydantic import ValidationError

        try:
            req = MatterTaskUpdateRequest.model_validate(update_data)
        except ValidationError as exc:
            errs = exc.errors()
            first_msg = (
                errs[0].get("msg", "Invalid task update.")
                if errs
                else "Invalid task update."
            )
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=first_msg,
            ) from exc
        update_matter_task(
            session,
            context=context,
            matter_id=task.matter_id,
            task_id=task.id,
            payload=req,
        )
        return get_calendar_event_detail(session, context=context, event_id=event_id)

    if prefix == "deadline":
        deadline = session.scalar(
            select(MatterDeadline).where(
                MatterDeadline.id == raw_id,
                MatterDeadline.company_id == context.company.id,
            )
        )
        if deadline is None:
            raise HTTPException(status_code=404, detail="Deadline not found.")
        if not deadline.matter_id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Edit IP-docket-scoped deadlines from the IP docket workspace.",
            )
        update_data = {}
        if "occurs_on" in fields_set and payload.occurs_on is not None:
            update_data["due_on"] = payload.occurs_on
        if "status" in fields_set and payload.status is not None:
            mapped_status = "done" if payload.status == "completed" else payload.status
            update_data["status"] = mapped_status
        if "notes" in fields_set:
            update_data["notes"] = payload.notes
        if payload.clear_assignee:
            update_data["assignee_membership_id"] = None
        elif "assignee_membership_id" in fields_set:
            update_data["assignee_membership_id"] = payload.assignee_membership_id
        from pydantic import ValidationError

        try:
            req = MatterDeadlineUpdateRequest.model_validate(update_data)
        except ValidationError as exc:
            errs = exc.errors()
            first_msg = (
                errs[0].get("msg", "Invalid deadline update.")
                if errs
                else "Invalid deadline update."
            )
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=first_msg,
            ) from exc
        update_deadline(
            session,
            context=context,
            matter_id=deadline.matter_id,
            deadline_id=deadline.id,
            payload=req,
        )
        return get_calendar_event_detail(session, context=context, event_id=event_id)

    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail=(
            "This record is governed by its source workflow; "
            "open the source record to update it."
        ),
    )


def _infer_page_number(full_text: str | None, snippet: str | None) -> int | None:
    if not full_text:
        return None
    if not snippet:
        return 1 if "\f" in full_text or _PAGE_MARKER_RE.search(full_text) else None
    needle = snippet.strip()[:60].casefold()
    pos = full_text.casefold().find(needle)
    if pos < 0:
        return None
    prefix = full_text[:pos]
    marker_matches = list(_PAGE_MARKER_RE.finditer(prefix))
    if marker_matches:
        last = marker_matches[-1]
        num = last.group(1) or last.group(2)
        if num and num.isdigit():
            return int(num)
    if "\f" in full_text:
        return prefix.count("\f") + 1
    return 1


def _extract_first_date_with_passage(text: str | None) -> tuple[date, str, int | None] | None:
    if not text or len(text.strip()) < 8:
        return None
    for pattern in _DATE_EXTRACT_PATTERNS:
        for match in pattern.finditer(text):
            groups = match.groupdict()
            try:
                year = int(groups["y"])
                day = int(groups["d"])
                if "mon" in groups and groups["mon"]:
                    month = _MONTH_MAP[groups["mon"].lower()]
                else:
                    month = int(groups["m"])
                parsed = date(year, month, day)
            except (ValueError, KeyError):
                continue
            start = max(0, match.start() - 90)
            end = min(len(text), match.end() + 140)
            passage = " ".join(text[start:end].split())
            page = _infer_page_number(text, passage)
            return parsed, passage[:320], page
    return None


def list_calendar_date_suggestions(
    session: Session,
    *,
    context: SessionContext,
    source_kind: CalendarDateSuggestionSourceLiteral | None = None,
    matter_id: str | None = None,
    status_filter: Literal["review_required", "all"] = "review_required",
    limit: int = 50,
) -> CalendarDateSuggestionListResponse:
    """Unified 'Review Required' queue across court orders, notices, cause lists, and emails."""
    if matter_id:
        _load_accessible_matter(session, context=context, matter_id=matter_id)

    visible_matter = and_(
        Matter.company_id == context.company.id,
        Matter.is_active.is_(True),
        Matter.status.notin_(("closed", "disposed")),
        visible_matters_filter(session, context=context),
    )
    today = tenant_today(context.company.timezone or "Asia/Kolkata")
    suggestions: list[CalendarDateSuggestionRecord] = []

    # 1. Orders: MatterComplianceItem (carries exact source_page + source_snippet!)
    if source_kind in (None, "order"):
        comp_stmt = (
            select(MatterComplianceItem, Matter, MatterCourtOrder)
            .join(Matter, Matter.id == MatterComplianceItem.matter_id)
            .outerjoin(MatterCourtOrder, MatterCourtOrder.id == MatterComplianceItem.court_order_id)
            .where(
                MatterComplianceItem.company_id == context.company.id,
                visible_matter,
                MatterComplianceItem.due_on.is_not(None),
                MatterComplianceItem.generated_deadline_id.is_(None),
            )
            .order_by(MatterComplianceItem.created_at.desc())
            .limit(limit)
        )
        if matter_id:
            comp_stmt = comp_stmt.where(Matter.id == matter_id)
        if status_filter == "review_required":
            comp_stmt = comp_stmt.where(
                MatterComplianceItem.review_status == MatterComplianceReviewStatus.REVIEW_REQUIRED
            )
        for item, matter, order in session.execute(comp_stmt).all():
            if item.due_on is None:
                continue
            doc_id = item.attachment_id or (order.order_attachment_id if order else None)
            page_num = item.source_page or _infer_page_number(
                order.order_text if order else None, item.source_snippet
            )
            page_hash = f"#page={page_num}" if page_num else ""
            source_url = (
                f"/app/matters/{matter.id}/documents?attachment={doc_id}{page_hash}"
                if doc_id
                else f"/app/matters/{matter.id}/hearings"
            )
            mapped_status = (
                "confirmed"
                if item.review_status in {"confirmed", "auto_promoted"}
                else ("rejected" if item.review_status == "rejected" else "review_required")
            )
            suggestions.append(
                CalendarDateSuggestionRecord(
                    id=f"compliance:{item.id}",
                    source_kind="order",
                    status=mapped_status,  # type: ignore[arg-type]
                    suggested_title=(item.filing_requirement or item.description)[:255],
                    suggested_date=item.due_on,
                    suggested_event_kind="deadline",
                    suggested_display_type="filing_deadline",
                    matter_id=matter.id,
                    matter_code=matter.matter_code,
                    matter_title=matter.title,
                    source_label=(
                        f"Court order · {order.title}" if order else "Court order compliance"
                    ),
                    source_passage=item.source_snippet[:320] if item.source_snippet else None,
                    source_page=page_num,
                    source_document_id=doc_id,
                    source_url=source_url,
                    confidence_label=item.confidence_label or "medium",
                    created_at=item.created_at,
                )
            )

        # Orders: MatterProceedingSignal without generated deadline/task yet
        sig_stmt = (
            select(MatterProceedingSignal, Matter, MatterCourtOrder)
            .join(Matter, Matter.id == MatterProceedingSignal.matter_id)
            .join(MatterCourtOrder, MatterCourtOrder.id == MatterProceedingSignal.court_order_id)
            .where(
                MatterProceedingSignal.company_id == context.company.id,
                visible_matter,
                or_(
                    MatterProceedingSignal.due_on.is_not(None),
                    MatterProceedingSignal.hearing_on.is_not(None),
                ),
                MatterProceedingSignal.generated_deadline_id.is_(None),
            )
            .order_by(MatterProceedingSignal.created_at.desc())
            .limit(limit)
        )
        if matter_id:
            sig_stmt = sig_stmt.where(Matter.id == matter_id)
        if status_filter == "review_required":
            sig_stmt = sig_stmt.where(
                MatterProceedingSignal.review_status == MatterProceedingReviewStatus.REVIEW_REQUIRED
            )
        for sig, matter, order in session.execute(sig_stmt).all():
            suggested_dt = sig.hearing_on or sig.due_on
            if suggested_dt is None:
                continue
            is_hearing = sig.hearing_on is not None
            doc_id = order.order_attachment_id
            page_num = _infer_page_number(order.order_text, sig.source_snippet)
            page_hash = f"#page={page_num}" if page_num else ""
            source_url = (
                f"/app/matters/{matter.id}/documents?attachment={doc_id}{page_hash}"
                if doc_id
                else f"/app/matters/{matter.id}/hearings"
            )
            mapped_status = (
                "confirmed"
                if sig.review_status in {"confirmed", "auto_promoted"}
                else ("rejected" if sig.review_status == "rejected" else "review_required")
            )
            suggestions.append(
                CalendarDateSuggestionRecord(
                    id=f"signal:{sig.id}",
                    source_kind="order",
                    status=mapped_status,  # type: ignore[arg-type]
                    suggested_title=(sig.action_required or sig.signal_text)[:255],
                    suggested_date=suggested_dt,
                    suggested_event_kind="hearing" if is_hearing else "deadline",
                    suggested_display_type="hearing" if is_hearing else "filing_deadline",
                    matter_id=matter.id,
                    matter_code=matter.matter_code,
                    matter_title=matter.title,
                    source_label=f"Court order · {order.title}",
                    source_passage=sig.source_snippet[:320] if sig.source_snippet else None,
                    source_page=page_num,
                    source_document_id=doc_id,
                    source_url=source_url,
                    confidence_label=sig.confidence_label or "medium",
                    created_at=sig.created_at,
                )
            )

    # 2. Cause lists & Next hearing suggestions
    if source_kind in (None, "cause_list", "order"):
        nh_stmt = (
            select(MatterNextHearingSuggestion, Matter)
            .join(Matter, Matter.id == MatterNextHearingSuggestion.matter_id)
            .where(
                MatterNextHearingSuggestion.company_id == context.company.id,
                visible_matter,
            )
            .order_by(MatterNextHearingSuggestion.created_at.desc())
            .limit(limit)
        )
        if matter_id:
            nh_stmt = nh_stmt.where(Matter.id == matter_id)
        if status_filter == "review_required":
            nh_stmt = nh_stmt.where(
                MatterNextHearingSuggestion.status == MatterNextHearingSuggestionStatus.PENDING
            )
        for sug, matter in session.execute(nh_stmt).all():
            s_kind: CalendarDateSuggestionSourceLiteral = (
                "order" if sug.source == "proceeding_intelligence" else "cause_list"
            )
            if source_kind and source_kind != s_kind:
                continue
            mapped_status = (
                "confirmed"
                if sug.status == MatterNextHearingSuggestionStatus.ACCEPTED
                else (
                    "rejected"
                    if sug.status == MatterNextHearingSuggestionStatus.REJECTED
                    else "review_required"
                )
            )
            suggestions.append(
                CalendarDateSuggestionRecord(
                    id=f"hearing_suggestion:{sug.id}",
                    source_kind=s_kind,
                    status=mapped_status,  # type: ignore[arg-type]
                    suggested_title=f"Suggested next hearing ({matter.matter_code})",
                    suggested_date=sug.suggested_date,
                    suggested_event_kind="hearing",
                    suggested_display_type="hearing",
                    matter_id=matter.id,
                    matter_code=matter.matter_code,
                    matter_title=matter.title,
                    source_label=f"Suggested from {sug.source.replace('_', ' ')}",
                    source_passage=sug.reason,
                    source_page=None,
                    source_document_id=None,
                    source_url=f"/app/matters/{matter.id}/hearings",
                    confidence_label=sug.confidence_label or "medium",
                    created_at=sug.created_at,
                )
            )

    if source_kind in (None, "cause_list"):
        cl_stmt = (
            select(MatterCauseListEntry, Matter)
            .join(Matter, Matter.id == MatterCauseListEntry.matter_id)
            .where(
                visible_matter,
                MatterCauseListEntry.listing_date >= today - timedelta(days=7),
            )
            .order_by(MatterCauseListEntry.listing_date.asc())
            .limit(limit)
        )
        if matter_id:
            cl_stmt = cl_stmt.where(Matter.id == matter_id)
        cl_rows = session.execute(cl_stmt).all()
        if cl_rows:
            matter_ids = {m.id for _, m in cl_rows}
            existing_hearings = set(
                session.execute(
                    select(MatterHearing.matter_id, MatterHearing.hearing_on).where(
                        MatterHearing.company_id == context.company.id,
                        MatterHearing.matter_id.in_(matter_ids),
                    )
                ).all()
            )
            reviewed_cl_ids = set(
                session.scalars(
                    select(AuditEvent.target_id).where(
                        AuditEvent.company_id == context.company.id,
                        AuditEvent.target_type == "cause_list_date_suggestion",
                        AuditEvent.action.in_(
                            (
                                "calendar.date_suggestion.confirmed",
                                "calendar.date_suggestion.rejected",
                            )
                        ),
                    )
                ).all()
            )
            for entry, matter in cl_rows:
                if (matter.id, entry.listing_date) in existing_hearings:
                    continue
                if entry.id in reviewed_cl_ids:
                    continue
                passage_parts = [
                    entry.forum_name,
                    f"Item {entry.item_number}" if entry.item_number else None,
                    entry.stage,
                    entry.notes,
                ]
                suggestions.append(
                    CalendarDateSuggestionRecord(
                        id=f"cause_list:{entry.id}",
                        source_kind="cause_list",
                        status="review_required",
                        suggested_title=(entry.stage or f"Cause list listing · {entry.forum_name}")[
                            :255
                        ],
                        suggested_date=entry.listing_date,
                        suggested_event_kind="hearing",
                        suggested_display_type="hearing",
                        matter_id=matter.id,
                        matter_code=matter.matter_code,
                        matter_title=matter.title,
                        source_label=f"Cause list · {entry.forum_name}",
                        source_passage=" · ".join(p for p in passage_parts if p)[:320],
                        source_page=None,
                        source_document_id=None,
                        source_url=f"/app/matters/{matter.id}/hearings",
                        confidence_label="high",
                        created_at=entry.created_at,
                    )
                )

    # 3. Notices: MatterAttachment notices (with extracted dates or unprojected reply dates)
    if source_kind in (None, "notice"):
        notice_stmt = (
            select(MatterAttachment, Matter)
            .join(Matter, Matter.id == MatterAttachment.matter_id)
            .where(
                visible_matter,
                MatterAttachment.removed_at.is_(None),
                MatterAttachment.notice_reply_deadline_id.is_(None),
                MatterAttachment.notice_reply_sent.is_(False),
                or_(
                    MatterAttachment.document_type == "notice",
                    MatterAttachment.notice_reply_due_on.is_not(None),
                ),
            )
            .order_by(MatterAttachment.created_at.desc())
            .limit(limit)
        )
        if matter_id:
            notice_stmt = notice_stmt.where(Matter.id == matter_id)
        reviewed_notice_ids = set(
            session.scalars(
                select(AuditEvent.target_id).where(
                    AuditEvent.company_id == context.company.id,
                    AuditEvent.target_type == "notice_date_suggestion",
                    AuditEvent.action.in_(
                        ("calendar.date_suggestion.confirmed", "calendar.date_suggestion.rejected")
                    ),
                )
            ).all()
        )
        for att, matter in session.execute(notice_stmt).all():
            if att.id in reviewed_notice_ids:
                continue
            suggested_dt = att.notice_reply_due_on
            passage: str | None = att.notice_summary or att.notice_subject
            page_num: int | None = None
            if suggested_dt is None:
                extracted = _extract_first_date_with_passage(att.extracted_text)
                if extracted is None:
                    continue
                suggested_dt, passage, page_num = extracted
            else:
                page_num = _infer_page_number(att.extracted_text, passage)
            page_hash = f"#page={page_num}" if page_num else ""
            suggestions.append(
                CalendarDateSuggestionRecord(
                    id=f"notice_doc:{att.id}",
                    source_kind="notice",
                    status="review_required",
                    suggested_title=(
                        f"Notice reply: {att.notice_subject or att.original_filename}"
                    )[:255],
                    suggested_date=suggested_dt,
                    suggested_event_kind="deadline",
                    suggested_display_type="filing_deadline",
                    matter_id=matter.id,
                    matter_code=matter.matter_code,
                    matter_title=matter.title,
                    source_label=f"Notice document · {att.original_filename}",
                    source_passage=(passage or "")[:320] or None,
                    source_page=page_num,
                    source_document_id=att.id,
                    source_url=f"/app/matters/{matter.id}/documents?attachment={att.id}{page_hash}",
                    confidence_label="high" if att.notice_reply_due_on else "medium",
                    created_at=att.created_at,
                )
            )

    # 4. Emails: EmailCalendarCandidate
    if source_kind in (None, "email"):
        email_stmt = (
            select(EmailCalendarCandidate, Matter)
            .join(Matter, Matter.id == EmailCalendarCandidate.matter_id)
            .where(
                EmailCalendarCandidate.company_id == context.company.id,
                visible_matter,
            )
            .order_by(EmailCalendarCandidate.detected_start_at.asc())
            .limit(limit)
        )
        if matter_id:
            email_stmt = email_stmt.where(Matter.id == matter_id)
        if status_filter == "review_required":
            email_stmt = email_stmt.where(
                EmailCalendarCandidate.status == EmailCalendarCandidateStatus.NEEDS_REVIEW
            )
        for cand, matter in session.execute(email_stmt).all():
            mapped_status = (
                "confirmed"
                if cand.status == EmailCalendarCandidateStatus.APPROVED_CREATED
                else (
                    "rejected"
                    if cand.status
                    in {
                        EmailCalendarCandidateStatus.REJECTED,
                        EmailCalendarCandidateStatus.DUPLICATE_SKIPPED,
                    }
                    else "review_required"
                )
            )
            suggestions.append(
                CalendarDateSuggestionRecord(
                    id=f"email:{cand.id}",
                    source_kind="email",
                    status=mapped_status,  # type: ignore[arg-type]
                    suggested_title=cand.detected_title[:255],
                    suggested_date=tenant_today(
                        context.company.timezone or "Asia/Kolkata", at=cand.detected_start_at
                    ),
                    suggested_event_kind="deadline",
                    suggested_display_type="deadline",
                    matter_id=matter.id,
                    matter_code=matter.matter_code,
                    matter_title=matter.title,
                    source_label="Imported email",
                    source_passage=cand.source_preview,
                    source_page=None,
                    source_document_id=None,
                    source_url=f"/app/matters/{matter.id}/communications",
                    confidence_label=cand.confidence_band or "medium",
                    created_at=cand.created_at,
                )
            )

    suggestions.sort(
        key=lambda item: (
            0 if item.status == "review_required" else 1,
            item.suggested_date,
            item.suggested_title.casefold(),
        )
    )
    bounded = suggestions[:limit]
    by_source: dict[str, int] = {"order": 0, "notice": 0, "cause_list": 0, "email": 0}
    for item in bounded:
        if item.status == "review_required":
            by_source[item.source_kind] = by_source.get(item.source_kind, 0) + 1
    return CalendarDateSuggestionListResponse(
        suggestions=bounded,
        review_required_count=sum(1 for item in bounded if item.status == "review_required"),
        by_source=by_source,
    )


def extract_calendar_date_suggestions(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str | None = None,
    limit: int = 50,
) -> CalendarDateSuggestionExtractResponse:
    """Scan imported emails and visible legal documents/orders/cause lists,
    returning every item as Review Required without silently adding events."""
    email_result = extract_email_invitation_candidates(
        session,
        context=context,
        payload=EmailInvitationCandidateExtractRequest(matter_id=matter_id, limit=limit),
    )
    listed = list_calendar_date_suggestions(
        session,
        context=context,
        matter_id=matter_id,
        status_filter="review_required",
        limit=limit,
    )
    return CalendarDateSuggestionExtractResponse(
        examined_count=email_result.examined_count + len(listed.suggestions),
        review_required_count=listed.review_required_count,
        suggestions=listed.suggestions,
    )


def review_calendar_date_suggestion(
    session: Session,
    *,
    context: SessionContext,
    suggestion_id: str,
    payload: CalendarDateSuggestionReviewRequest,
) -> CalendarDateSuggestionReviewResponse:
    """Confirm or dismiss a 'Review Required' legal date suggestion.

    Only an authorised user can confirm a date into the calendar; confirming
    writes to the canonical source table (MatterHearing / MatterDeadline / MatterTask)
    and never creates duplicate entries.
    """
    if ":" not in suggestion_id:
        raise HTTPException(status_code=400, detail="Invalid suggestion identifier.")
    prefix, raw_id = suggestion_id.split(":", 1)

    if prefix == "email":
        cand_before = session.scalar(
            select(EmailCalendarCandidate).where(
                EmailCalendarCandidate.id == raw_id,
                EmailCalendarCandidate.company_id == context.company.id,
            )
        )
        if cand_before is None:
            raise HTTPException(status_code=404, detail="Email date suggestion not found.")
        if payload.action == "confirm":
            if payload.title:
                cand_before.detected_title = payload.title.strip()[:255]
            if payload.occurs_on:
                cand_before.detected_start_at = datetime.combine(
                    payload.occurs_on, time(9, 0), tzinfo=UTC
                )
            session.add(cand_before)
            session.flush()
        reviewed = review_email_invitation_candidate(
            session,
            context=context,
            candidate_id=raw_id,
            payload=EmailInvitationCandidateReviewRequest(
                action="approve" if payload.action == "confirm" else "reject"
            ),
        )
        return CalendarDateSuggestionReviewResponse(
            suggestion=CalendarDateSuggestionRecord(
                id=suggestion_id,
                source_kind="email",
                status="confirmed" if payload.action == "confirm" else "rejected",
                suggested_title=reviewed.detected_title,
                suggested_date=reviewed.detected_start_at.date(),
                suggested_event_kind="deadline",
                suggested_display_type="deadline",
                matter_id=reviewed.matter_id,
                matter_code=reviewed.matter_code,
                matter_title=reviewed.matter_title,
                source_label="Imported email",
                source_passage=reviewed.source_preview,
                source_url=f"/app/matters/{reviewed.matter_id}/communications",
                confidence_label=reviewed.confidence_band,
                created_at=reviewed.created_at,
            ),
            created_event_id=(
                f"deadline:{reviewed.created_deadline_id}" if reviewed.created_deadline_id else None
            ),
        )

    if prefix == "hearing_suggestion":
        sug = session.scalar(
            select(MatterNextHearingSuggestion).where(
                MatterNextHearingSuggestion.id == raw_id,
                MatterNextHearingSuggestion.company_id == context.company.id,
            )
        )
        if sug is None:
            raise HTTPException(status_code=404, detail="Hearing date suggestion not found.")
        if sug.matter_id is None:
            raise HTTPException(
                status_code=404,
                detail="Hearing date suggestion has no linked matter.",
            )
        matter = _load_accessible_matter(session, context=context, matter_id=sug.matter_id)
        if (
            payload.action == "confirm"
            and payload.occurs_on is not None
            and payload.occurs_on != sug.suggested_date
        ):
            sug.suggested_date = payload.occurs_on
            session.add(sug)
            session.flush()
        decide_next_hearing_suggestion(
            session,
            context=context,
            matter_id=matter.id,
            suggestion_id=sug.id,
            action="accept" if payload.action == "confirm" else "reject",
        )
        created_id: str | None = None
        if payload.action == "confirm":
            hearing_row = session.scalar(
                select(MatterHearing)
                .where(
                    MatterHearing.company_id == context.company.id,
                    MatterHearing.matter_id == matter.id,
                    MatterHearing.hearing_on == (payload.occurs_on or sug.suggested_date),
                )
                .order_by(MatterHearing.created_at.desc())
                .limit(1)
            )
            if hearing_row is not None:
                created_id = f"hearing:{hearing_row.id}"
        return CalendarDateSuggestionReviewResponse(
            suggestion=CalendarDateSuggestionRecord(
                id=suggestion_id,
                source_kind="order" if sug.source == "proceeding_intelligence" else "cause_list",
                status="confirmed" if payload.action == "confirm" else "rejected",
                suggested_title=payload.title or f"Suggested next hearing ({matter.matter_code})",
                suggested_date=payload.occurs_on or sug.suggested_date,
                suggested_event_kind="hearing",
                suggested_display_type="hearing",
                matter_id=matter.id,
                matter_code=matter.matter_code,
                matter_title=matter.title,
                source_label=f"Suggested from {sug.source.replace('_', ' ')}",
                source_passage=sug.reason,
                source_url=f"/app/matters/{matter.id}/hearings",
                confidence_label=sug.confidence_label or "medium",
                created_at=sug.created_at,
            ),
            created_event_id=created_id,
        )

    if prefix == "compliance":
        item = session.scalar(
            select(MatterComplianceItem).where(
                MatterComplianceItem.id == raw_id,
                MatterComplianceItem.company_id == context.company.id,
            )
        )
        if item is None:
            raise HTTPException(status_code=404, detail="Compliance date suggestion not found.")
        matter = require_operational_matter(
            session,
            matter=_load_accessible_matter(session, context=context, matter_id=item.matter_id),
            operation="review a legal date suggestion",
        )
        target_date = payload.occurs_on or item.due_on
        if target_date is None:
            raise HTTPException(
                status_code=400, detail="A date is required to confirm this suggestion."
            )
        target_title = (payload.title or item.filing_requirement or item.description).strip()[:255]
        created_id = None
        if payload.action == "confirm":
            dl = create_deadline(
                session,
                context=context,
                matter_id=matter.id,
                source="hearing",
                kind="filing_deadline",
                title=target_title,
                due_on=target_date,
                notes=item.source_snippet,
                source_ref_type="matter_compliance_item",
                source_ref_id=item.id,
                commit=False,
            )
            item.generated_deadline_id = dl.id
            item.review_status = MatterComplianceReviewStatus.CONFIRMED
            item.reviewed_by_membership_id = context.membership.id
            item.reviewed_at = datetime.now(UTC)
            created_id = f"deadline:{dl.id}"
        else:
            item.review_status = MatterComplianceReviewStatus.REJECTED
            item.rejection_reason = payload.reason or "Dismissed from Calendar review queue"
            item.reviewed_by_membership_id = context.membership.id
            item.reviewed_at = datetime.now(UTC)
        session.add(item)
        record_from_context(
            session,
            context,
            action=(
                "calendar.date_suggestion.confirmed"
                if payload.action == "confirm"
                else "calendar.date_suggestion.rejected"
            ),
            target_type="matter_compliance_item",
            target_id=item.id,
            matter_id=matter.id,
            metadata={"created_event_id": created_id, "reason": payload.reason},
        )
        session.commit()
        return CalendarDateSuggestionReviewResponse(
            suggestion=CalendarDateSuggestionRecord(
                id=suggestion_id,
                source_kind="order",
                status="confirmed" if payload.action == "confirm" else "rejected",
                suggested_title=target_title,
                suggested_date=target_date,
                suggested_event_kind="deadline",
                suggested_display_type="filing_deadline",
                matter_id=matter.id,
                matter_code=matter.matter_code,
                matter_title=matter.title,
                source_label="Court order compliance",
                source_passage=item.source_snippet[:320] if item.source_snippet else None,
                source_page=item.source_page,
                source_document_id=item.attachment_id,
                source_url=f"/app/matters/{matter.id}/hearings",
                confidence_label=item.confidence_label or "medium",
                created_at=item.created_at,
            ),
            created_event_id=created_id,
        )

    if prefix == "signal":
        sig = session.scalar(
            select(MatterProceedingSignal).where(
                MatterProceedingSignal.id == raw_id,
                MatterProceedingSignal.company_id == context.company.id,
            )
        )
        if sig is None:
            raise HTTPException(status_code=404, detail="Court order signal not found.")
        matter = require_operational_matter(
            session,
            matter=_load_accessible_matter(session, context=context, matter_id=sig.matter_id),
            operation="review a court-order date suggestion",
        )
        target_date = payload.occurs_on or sig.hearing_on or sig.due_on
        if target_date is None:
            raise HTTPException(
                status_code=400, detail="A date is required to confirm this suggestion."
            )
        target_title = (payload.title or sig.action_required or sig.signal_text).strip()[:255]
        desired_kind = payload.event_kind or (
            "hearing" if sig.hearing_on is not None else "deadline"
        )
        created_id = None
        if payload.action == "confirm":
            if desired_kind == "hearing":
                hearing = create_matter_hearing(
                    session,
                    context=context,
                    matter_id=matter.id,
                    payload=MatterHearingCreateRequest(
                        hearing_on=target_date,
                        forum_name=matter.court_name or "Court",
                        purpose=target_title,
                    ),
                )
                sig.review_status = MatterProceedingReviewStatus.CONFIRMED
                created_id = f"hearing:{hearing.id}"
            else:
                dl = create_deadline(
                    session,
                    context=context,
                    matter_id=matter.id,
                    source="hearing",
                    kind="filing_deadline",
                    title=target_title,
                    due_on=target_date,
                    notes=sig.source_snippet,
                    source_ref_type="matter_proceeding_signal",
                    source_ref_id=sig.id,
                    commit=False,
                )
                sig.generated_deadline_id = dl.id
                sig.review_status = MatterProceedingReviewStatus.CONFIRMED
                created_id = f"deadline:{dl.id}"
        else:
            sig.review_status = MatterProceedingReviewStatus.DISMISSED
        session.add(sig)
        record_from_context(
            session,
            context,
            action=(
                "calendar.date_suggestion.confirmed"
                if payload.action == "confirm"
                else "calendar.date_suggestion.rejected"
            ),
            target_type="matter_proceeding_signal",
            target_id=sig.id,
            matter_id=matter.id,
            metadata={"created_event_id": created_id, "reason": payload.reason},
        )
        session.commit()
        return CalendarDateSuggestionReviewResponse(
            suggestion=CalendarDateSuggestionRecord(
                id=suggestion_id,
                source_kind="order",
                status="confirmed" if payload.action == "confirm" else "rejected",
                suggested_title=target_title,
                suggested_date=target_date,
                suggested_event_kind=desired_kind,
                suggested_display_type="hearing"
                if desired_kind == "hearing"
                else "filing_deadline",
                matter_id=matter.id,
                matter_code=matter.matter_code,
                matter_title=matter.title,
                source_label="Court order",
                source_passage=sig.source_snippet[:320] if sig.source_snippet else None,
                source_url=f"/app/matters/{matter.id}/hearings",
                confidence_label=sig.confidence_label or "medium",
                created_at=sig.created_at,
            ),
            created_event_id=created_id,
        )

    if prefix == "cause_list":
        entry = session.scalar(
            select(MatterCauseListEntry).where(MatterCauseListEntry.id == raw_id)
        )
        if entry is None:
            raise HTTPException(status_code=404, detail="Cause list entry not found.")
        matter = require_operational_matter(
            session,
            matter=_load_accessible_matter(session, context=context, matter_id=entry.matter_id),
            operation="review a cause list date suggestion",
        )
        target_date = payload.occurs_on or entry.listing_date
        target_title = (
            payload.title or entry.stage or f"Cause list listing · {entry.forum_name}"
        ).strip()[:255]
        created_id = None
        if payload.action == "confirm":
            hearing = create_matter_hearing(
                session,
                context=context,
                matter_id=matter.id,
                payload=MatterHearingCreateRequest(
                    hearing_on=target_date,
                    forum_name=entry.forum_name or matter.court_name or "Court",
                    purpose=target_title,
                ),
            )
            created_id = f"hearing:{hearing.id}"
        record_from_context(
            session,
            context,
            action=(
                "calendar.date_suggestion.confirmed"
                if payload.action == "confirm"
                else "calendar.date_suggestion.rejected"
            ),
            target_type="cause_list_date_suggestion",
            target_id=entry.id,
            matter_id=matter.id,
            metadata={"created_event_id": created_id, "reason": payload.reason},
        )
        session.commit()
        return CalendarDateSuggestionReviewResponse(
            suggestion=CalendarDateSuggestionRecord(
                id=suggestion_id,
                source_kind="cause_list",
                status="confirmed" if payload.action == "confirm" else "rejected",
                suggested_title=target_title,
                suggested_date=target_date,
                suggested_event_kind="hearing",
                suggested_display_type="hearing",
                matter_id=matter.id,
                matter_code=matter.matter_code,
                matter_title=matter.title,
                source_label=f"Cause list · {entry.forum_name}",
                source_passage=entry.notes or entry.stage,
                source_url=f"/app/matters/{matter.id}/hearings",
                confidence_label="high",
                created_at=entry.created_at,
            ),
            created_event_id=created_id,
        )

    if prefix == "notice_doc":
        att = session.scalar(
            select(MatterAttachment).where(
                MatterAttachment.id == raw_id,
                MatterAttachment.removed_at.is_(None),
            )
        )
        if att is None:
            raise HTTPException(status_code=404, detail="Notice document not found.")
        matter = require_operational_matter(
            session,
            matter=_load_accessible_matter(session, context=context, matter_id=att.matter_id),
            operation="review a notice date suggestion",
        )
        extracted = _extract_first_date_with_passage(att.extracted_text)
        fallback_date = att.notice_reply_due_on or (extracted[0] if extracted else None)
        target_date = payload.occurs_on or fallback_date
        if target_date is None:
            raise HTTPException(
                status_code=400, detail="A date is required to confirm this notice date."
            )
        target_title = (
            payload.title or f"Notice reply: {att.notice_subject or att.original_filename}"
        ).strip()[:255]
        created_id = None
        if payload.action == "confirm":
            dl = create_deadline(
                session,
                context=context,
                matter_id=matter.id,
                source="followup",
                kind="reply_due",
                title=target_title,
                due_on=target_date,
                notes=extracted[1] if extracted else att.notice_summary,
                source_ref_type="matter_attachment",
                source_ref_id=att.id,
                commit=False,
            )
            att.notice_reply_deadline_id = dl.id
            att.notice_reply_due_on = target_date
            att.notice_reply_required = True
            session.add(att)
            created_id = f"deadline:{dl.id}"
        record_from_context(
            session,
            context,
            action=(
                "calendar.date_suggestion.confirmed"
                if payload.action == "confirm"
                else "calendar.date_suggestion.rejected"
            ),
            target_type="notice_date_suggestion",
            target_id=att.id,
            matter_id=matter.id,
            metadata={"created_event_id": created_id, "reason": payload.reason},
        )
        session.commit()
        return CalendarDateSuggestionReviewResponse(
            suggestion=CalendarDateSuggestionRecord(
                id=suggestion_id,
                source_kind="notice",
                status="confirmed" if payload.action == "confirm" else "rejected",
                suggested_title=target_title,
                suggested_date=target_date,
                suggested_event_kind="deadline",
                suggested_display_type="filing_deadline",
                matter_id=matter.id,
                matter_code=matter.matter_code,
                matter_title=matter.title,
                source_label=f"Notice document · {att.original_filename}",
                source_passage=extracted[1] if extracted else att.notice_summary,
                source_page=extracted[2] if extracted else None,
                source_document_id=att.id,
                source_url=f"/app/matters/{matter.id}/documents?attachment={att.id}",
                confidence_label="high" if att.notice_reply_due_on else "medium",
                created_at=att.created_at,
            ),
            created_event_id=created_id,
        )

    raise HTTPException(status_code=400, detail="Unsupported date suggestion source.")


def get_calendar_daily_briefing(
    session: Session,
    *,
    context: SessionContext,
    briefing_date: date | None = None,
) -> CalendarDailyBriefingResponse:
    tz_name = context.company.timezone or "Asia/Kolkata"
    target_day = briefing_date or tenant_today(tz_name)

    # Pull overdue window (past 60 days) + upcoming 30 days in 2 bounded calls
    overdue_events = aggregate_calendar_events(
        session,
        context=context,
        range_from=target_day - timedelta(days=60),
        range_to=target_day - timedelta(days=1),
    )
    upcoming_events = aggregate_calendar_events(
        session,
        context=context,
        range_from=target_day,
        range_to=target_day + timedelta(days=30),
    )
    today_events = [e for e in upcoming_events if e.occurs_on == target_day]
    upcoming_7 = [e for e in upcoming_events if e.occurs_on <= target_day + timedelta(days=7)]
    suggestions = list_calendar_date_suggestions(
        session, context=context, status_filter="review_required", limit=50
    )

    active_rules = int(
        session.scalar(
            select(func.count())
            .select_from(NotificationRule)
            .where(
                NotificationRule.company_id == context.company.id,
                NotificationRule.enabled.is_(True),
            )
        )
        or 0
    )
    queued_reminders = int(
        session.scalar(
            select(func.count())
            .select_from(HearingReminder)
            .where(
                HearingReminder.company_id == context.company.id,
                HearingReminder.status == HearingReminderStatus.QUEUED,
            )
        )
        or 0
    )

    highlights: list[str] = []
    today_hearings = sum(1 for e in today_events if e.kind == "hearing")
    today_deadlines = sum(1 for e in today_events if e.kind == "deadline")
    today_tasks = sum(1 for e in today_events if e.kind == "task")
    if today_events:
        parts = []
        if today_hearings:
            parts.append(f"{today_hearings} hearing{'s' if today_hearings != 1 else ''}")
        if today_deadlines:
            parts.append(f"{today_deadlines} deadline{'s' if today_deadlines != 1 else ''}")
        if today_tasks:
            parts.append(f"{today_tasks} task{'s' if today_tasks != 1 else ''}")
        highlights.append(f"Today: {', '.join(parts)}.")
    else:
        highlights.append("No hearings, tasks, or deadlines scheduled for today.")
    if overdue_events:
        plural = "s" if len(overdue_events) != 1 else ""
        highlights.append(
            f"{len(overdue_events)} overdue item{plural} from the past 60 days need attention."
        )
    if suggestions.review_required_count:
        s_count = suggestions.review_required_count
        plural = "s" if s_count != 1 else ""
        highlights.append(f"{s_count} extracted legal date{plural} awaiting review.")
    if upcoming_7:
        plural = "s" if len(upcoming_7) != 1 else ""
        highlights.append(
            f"{len(upcoming_7)} item{plural} scheduled across the next 7 days."
        )

    return CalendarDailyBriefingResponse(
        briefing_date=target_day,
        timezone=tz_name,
        today_count=len(today_events),
        overdue_count=len(overdue_events),
        upcoming_7_days_count=len(upcoming_7),
        upcoming_30_days_count=len(upcoming_events),
        review_required_suggestions_count=suggestions.review_required_count,
        active_reminder_rules_count=active_rules,
        queued_reminders_count=queued_reminders,
        highlights=highlights,
        today_events=today_events[:20],
        overdue_events=overdue_events[:20],
    )


def get_calendar_availability(
    session: Session,
    *,
    context: SessionContext,
    target_date: date,
    duration_minutes: int = 30,
    assignee_membership_id: str | None = None,
    hours_mode: Literal["business", "full"] = "business",
) -> CalendarAvailabilityResponse:
    tz_name = context.company.timezone or "Asia/Kolkata"
    day_events = aggregate_calendar_events(
        session,
        context=context,
        range_from=target_date,
        range_to=target_date,
        assignee_membership_id=assignee_membership_id,
    )
    assignee_name: str | None = None
    if assignee_membership_id:
        names = _membership_name_map(session, context.company.id, {assignee_membership_id})
        assignee_name = names.get(assignee_membership_id)

    # Check connected external providers honestly without fabricating external free/busy data.
    connected_providers = list(
        session.scalars(
            select(UserCalendarConnection.provider).where(
                UserCalendarConnection.company_id == context.company.id,
                UserCalendarConnection.membership_id == context.membership.id,
                UserCalendarConnection.status == CalendarConnectionStatus.CONNECTED,
            )
        )
    )
    if connected_providers:
        provider_list = ", ".join(
            "Google Calendar" if p == "google_calendar" else "Outlook"
            for p in sorted(set(connected_providers))
        )
        external_note = (
            f"Availability reflects CaseOps scheduled events. Live free/busy read from "
            f"{provider_list} requires approved calendar-read availability permissions."
        )
    else:
        external_note = (
            "Availability reflects CaseOps scheduled events. Connect Google Calendar or "
            "Outlook with approved permissions to coordinate external calendars."
        )

    start_hour = 9 if hours_mode == "business" else 0
    end_hour = 19 if hours_mode == "business" else 24

    busy_intervals: list[tuple[int, int, str]] = []
    for ev in day_events:
        if ev.hearing_time is not None:
            start_min = ev.hearing_time.hour * 60 + ev.hearing_time.minute
            busy_intervals.append((start_min, start_min + 60, ev.title))

    step = max(30, min(duration_minutes, 120))
    slots: list[CalendarAvailabilitySlot] = []
    cursor_min = start_hour * 60
    end_min_limit = end_hour * 60
    while cursor_min + duration_minutes <= end_min_limit:
        slot_end = cursor_min + duration_minutes
        overlapping = [
            title
            for b_start, b_end, title in busy_intervals
            if b_start < slot_end and b_end > cursor_min
        ]
        slots.append(
            CalendarAvailabilitySlot(
                start_time=f"{cursor_min // 60:02d}:{cursor_min % 60:02d}",
                end_time=f"{slot_end // 60:02d}:{slot_end % 60:02d}",
                duration_minutes=duration_minutes,
                status="busy" if overlapping else "free",
                busy_titles=overlapping,
            )
        )
        cursor_min += step

    return CalendarAvailabilityResponse(
        date=target_date,
        timezone=tz_name,
        hours_mode=hours_mode,
        duration_minutes=duration_minutes,
        assignee_membership_id=assignee_membership_id,
        assignee_name=assignee_name,
        external_busy_checked=False,
        external_busy_note=external_note,
        busy_events=day_events,
        suggested_free_slots=slots,
    )


def preview_calendar_sync(
    session: Session,
    *,
    context: SessionContext,
    payload: CalendarSyncPreviewRequest,
) -> CalendarSyncPreviewResponse:
    """Return an explicit preview of external calendar creates, updates, or
    cancellations so the user can review and confirm before any external change."""
    connection = session.scalar(
        select(UserCalendarConnection).where(
            UserCalendarConnection.company_id == context.company.id,
            UserCalendarConnection.membership_id == context.membership.id,
            UserCalendarConnection.provider == payload.provider,
            UserCalendarConnection.status == CalendarConnectionStatus.CONNECTED,
        )
    )
    if connection is None:
        provider_label = "Google Calendar" if payload.provider == "google_calendar" else "Outlook"
        return CalendarSyncPreviewResponse(
            provider=payload.provider,
            connected=False,
            create_count=0,
            update_count=0,
            delete_count=0,
            skip_count=0,
            items=[],
            requires_confirmation=True,
            summary=f"No connected {provider_label} account was found.",
        )

    events: list[CalendarEventRecord] = []
    if payload.event_id:
        detail = get_calendar_event_detail(session, context=context, event_id=payload.event_id)
        events = [detail.event]
    else:
        today = tenant_today(context.company.timezone or "Asia/Kolkata")
        r_from = payload.range_from or today
        r_to = payload.range_to or (today + timedelta(days=30))
        if r_from > r_to:
            raise HTTPException(status_code=400, detail="`from` must be on or before `to`.")
        if (r_to - r_from) > timedelta(days=92):
            raise HTTPException(status_code=400, detail="Sync preview range is capped at 92 days.")
        events = aggregate_calendar_events(
            session, context=context, range_from=r_from, range_to=r_to
        )

    kind_to_source_type: dict[str, Literal["matter_hearing", "matter_task", "matter_deadline"]] = {
        "hearing": "matter_hearing",
        "task": "matter_task",
        "deadline": "matter_deadline",
    }
    source_ids = [ev.source_id for ev in events if ev.source_id]
    existing_syncs = {}
    if source_ids:
        rows = session.scalars(
            select(CalendarEventSync).where(
                CalendarEventSync.company_id == context.company.id,
                CalendarEventSync.calendar_connection_id == connection.id,
                CalendarEventSync.source_id.in_(source_ids),
            )
        ).all()
        for row in rows:
            existing_syncs[(row.source_type, row.source_id)] = row

    items: list[CalendarSyncPreviewItem] = []
    create_count = update_count = delete_count = skip_count = 0
    for ev in events:
        if not ev.source_id:
            continue
        source_type = kind_to_source_type.get(ev.kind, "matter_deadline")
        existing = existing_syncs.get((source_type, ev.source_id))
        if payload.operation == "delete":
            if existing is not None and existing.provider_event_id:
                action: Literal["create", "update", "delete", "skip"] = "delete"
                skip_reason = None
                delete_count += 1
            else:
                action = "skip"
                skip_reason = "not_synced_externally"
                skip_count += 1
        else:
            # Outlook bulk sync covers hearings; single-item sync supports tasks/deadlines too.
            if (
                payload.provider == "outlook"
                and not payload.event_id
                and source_type != "matter_hearing"
            ):
                action = "skip"
                skip_reason = "outlook_bulk_hearings_only"
                skip_count += 1
            elif existing is not None and existing.provider_event_id:
                action = "update"
                skip_reason = None
                update_count += 1
            else:
                action = "create"
                skip_reason = None
                create_count += 1
        items.append(
            CalendarSyncPreviewItem(
                event_id=ev.id,
                source_type=source_type,
                source_id=ev.source_id,
                title=ev.title,
                occurs_on=ev.occurs_on,
                matter_code=ev.matter_code,
                matter_title=ev.matter_title,
                action=action,
                skip_reason=skip_reason,
            )
        )

    provider_label = "Google Calendar" if payload.provider == "google_calendar" else "Outlook"
    if payload.operation == "delete":
        summary = (
            f"Confirm cancelling {delete_count} external event"
            f"{'s' if delete_count != 1 else ''} in {provider_label}."
        )
    else:
        summary = (
            f"Confirm syncing to {provider_label}: {create_count} to create, "
            f"{update_count} to update, {skip_count} skipped."
        )

    return CalendarSyncPreviewResponse(
        provider=payload.provider,
        connected=True,
        display_email=connection.display_email,
        approved_scopes=list(connection.scopes_json or []),
        create_count=create_count,
        update_count=update_count,
        delete_count=delete_count,
        skip_count=skip_count,
        items=items[:100],
        requires_confirmation=True,
        summary=summary,
    )


__all__ = [
    "extract_calendar_date_suggestions",
    "get_calendar_availability",
    "get_calendar_daily_briefing",
    "get_calendar_event_detail",
    "list_calendar_date_suggestions",
    "preview_calendar_sync",
    "review_calendar_date_suggestion",
    "update_calendar_event",
]
