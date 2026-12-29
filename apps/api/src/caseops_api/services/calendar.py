"""Phase B / J08 / M08 + Calendar Enhancement — unified calendar event aggregator.

One read across hearings, tasks, deadlines, IP renewals, IP client instructions,
and standalone notices to produce a single typed list the UI can grid-render.
Tenant-scoped and permission-fenced on every join via ``Matter.company_id``,
``visible_matters_filter``, ``IpDocketRecord.company_id``, and
``visible_ip_dockets_filter``.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import ColumnElement, and_, exists, func, or_, select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    CalendarEventSync,
    CompanyMembership,
    CompanyNotice,
    CompanyNoticeMatterLink,
    ForumCatalogEntry,
    HearingReminder,
    HearingReminderStatus,
    IpClientInstruction,
    IpDeadline,
    IpDocketRecord,
    IpRenewalTerm,
    Matter,
    MatterComplianceItem,
    MatterCourtOrder,
    MatterDeadline,
    MatterDeadlineStatus,
    MatterHearing,
    MatterHearingStatus,
    MatterProceedingSignal,
    MatterTask,
    MatterTaskStatus,
    User,
    UserCalendarConnection,
)
from caseops_api.schemas.calendar import (
    CalendarDaySummary,
    CalendarEventDisplayType,
    CalendarEventKind,
    CalendarEventRecord,
    CalendarQuickViewLiteral,
)
from caseops_api.services.matter_access import (
    visible_ip_dockets_filter,
    visible_matters_filter,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import tenant_today

_COMPLETED_HEARING_STATUSES = {MatterHearingStatus.COMPLETED.value}
_CANCELLED_HEARING_STATUSES = {MatterHearingStatus.CANCELLED.value}
_COMPLETED_TASK_STATUSES = {MatterTaskStatus.COMPLETED.value}
_CANCELLED_TASK_STATUSES = {MatterTaskStatus.CANCELLED.value}
_COMPLETED_DEADLINE_STATUSES = {MatterDeadlineStatus.DONE.value}
_CANCELLED_DEADLINE_STATUSES = {MatterDeadlineStatus.CANCELLED.value}
_COMPLETED_RENEWAL_STATUSES = {"completed"}
_CANCELLED_RENEWAL_STATUSES = {"cancelled"}
_COMPLETED_INSTRUCTION_STATUSES = {"accepted"}
_CANCELLED_INSTRUCTION_STATUSES = {"rejected", "superseded"}
_CLOSED_MATTER_STATUSES = ("closed", "disposed")
_CLOSED_DOCKET_STATUSES = ("archived", "abandoned", "transferred", "retired", "closed")


def aggregate_calendar_events(
    session: Session,
    *,
    context: SessionContext,
    range_from: date,
    range_to: date,
    kinds: Iterable[CalendarEventKind] | None = None,
    display_types: Iterable[CalendarEventDisplayType] | None = None,
    matter_id: str | None = None,
    client_q: str | None = None,
    court_q: str | None = None,
    assignee_membership_id: str | None = None,
    status_filter: str | None = None,
    priority: str | None = None,
    quick_view: CalendarQuickViewLiteral | None = None,
    include_completed: bool = False,
) -> list[CalendarEventRecord]:
    """Merge hearings, tasks, deadlines, IP renewals, client instructions, and
    standalone notice reply dates into one date-sorted, permission-scoped feed.
    """
    if range_from > range_to:
        return []

    today = _company_today(context)
    normalized_status = (status_filter or "").strip().lower() or None
    effective_include_completed = (
        include_completed
        or quick_view == "completed"
        or normalized_status in {"completed", "done", "all", "cancelled"}
    )
    effective_include_cancelled = normalized_status in {"cancelled", "all"}

    selected_kinds = set(kinds) if kinds else {"hearing", "task", "deadline"}
    events: list[CalendarEventRecord] = []

    if "hearing" in selected_kinds:
        if effective_include_completed or effective_include_cancelled:
            events.extend(
                _collect_hearings(
                    session,
                    context,
                    range_from,
                    range_to,
                    today=today,
                    include_completed=effective_include_completed,
                    include_cancelled=effective_include_cancelled,
                )
            )
        else:
            events.extend(_collect_hearings(session, context, range_from, range_to))
    if "task" in selected_kinds:
        if effective_include_completed or effective_include_cancelled:
            events.extend(
                _collect_tasks(
                    session,
                    context,
                    range_from,
                    range_to,
                    today=today,
                    include_completed=effective_include_completed,
                    include_cancelled=effective_include_cancelled,
                )
            )
        else:
            events.extend(_collect_tasks(session, context, range_from, range_to))
    has_company = getattr(context, "company", None) is not None
    if "deadline" in selected_kinds:
        if effective_include_completed or effective_include_cancelled:
            events.extend(
                _collect_deadlines(
                    session,
                    context,
                    range_from,
                    range_to,
                    today=today,
                    include_completed=effective_include_completed,
                    include_cancelled=effective_include_cancelled,
                )
            )
        else:
            events.extend(_collect_deadlines(session, context, range_from, range_to))
        if has_company:
            events.extend(
                _collect_unprojected_ip_renewals(
                    session,
                    context,
                    range_from,
                    range_to,
                    today=today,
                    include_completed=effective_include_completed,
                    include_cancelled=effective_include_cancelled,
                )
            )
            events.extend(
                _collect_ip_client_instructions(
                    session,
                    context,
                    range_from,
                    range_to,
                    today=today,
                    include_completed=effective_include_completed,
                    include_cancelled=effective_include_cancelled,
                )
            )
            events.extend(
                _collect_company_notices(
                    session,
                    context,
                    range_from,
                    range_to,
                    today=today,
                    include_completed=effective_include_completed,
                    include_cancelled=effective_include_cancelled,
                )
            )

    events = _deduplicate_events(events)
    if has_company:
        _hydrate_event_metadata(session, context=context, events=events)
    events = _apply_filters(
        events,
        today=today,
        display_types=set(display_types) if display_types else None,
        matter_id=matter_id,
        client_q=client_q,
        court_q=court_q,
        assignee_membership_id=assignee_membership_id,
        status_filter=normalized_status,
        priority=(priority or "").strip().lower() or None,
        quick_view=quick_view,
    )

    _kind_order = {"hearing": 0, "task": 1, "deadline": 2}
    events.sort(
        key=lambda e: (
            e.occurs_on,
            _kind_order.get(e.kind, 99),
            e.forum_display_order is None if e.kind == "hearing" else False,
            (e.forum_display_order or 0) if e.kind == "hearing" else 0,
            e.hearing_time is None if e.kind == "hearing" else False,
            e.hearing_time.isoformat() if e.kind == "hearing" and e.hearing_time else "",
            e.matter_title.casefold() if e.kind == "hearing" else e.title,
            e.matter_id if e.kind == "hearing" else "",
            e.id if e.kind == "hearing" else "",
        )
    )
    return events


def _company_today(context: SessionContext) -> date:
    company = getattr(context, "company", None)
    tz_name = getattr(company, "timezone", None) or "Asia/Kolkata"
    return tenant_today(tz_name)


def _open_matter_clause(session: Session, context: SessionContext) -> ColumnElement[bool]:
    return and_(
        Matter.id.is_not(None),
        Matter.company_id == context.company.id,
        Matter.is_active.is_(True),
        Matter.status.notin_(_CLOSED_MATTER_STATUSES),
        visible_matters_filter(session, context=context),
    )


def _open_ip_docket_clause(session: Session, context: SessionContext) -> ColumnElement[bool]:
    return and_(
        IpDocketRecord.id.is_not(None),
        IpDocketRecord.company_id == context.company.id,
        IpDocketRecord.is_active.is_(True),
        IpDocketRecord.status.notin_(_CLOSED_DOCKET_STATUSES),
        visible_ip_dockets_filter(session, context=context),
    )


def _open_target_scope(
    session: Session,
    context: SessionContext,
    model_cls: type[MatterHearing] | type[MatterTask] | type[MatterDeadline],
) -> ColumnElement[bool]:
    """Allow either an open visible Matter OR an active visible IP docket."""
    return and_(
        model_cls.company_id == context.company.id,
        or_(
            and_(model_cls.matter_id.is_not(None), _open_matter_clause(session, context)),
            and_(
                model_cls.matter_id.is_(None),
                model_cls.ip_docket_id.is_not(None),
                _open_ip_docket_clause(session, context),
            ),
        ),
    )


def _duplicate_generated_task_exists_clause(
    *,
    include_completed: bool = False,
) -> ColumnElement[bool]:
    """True when a task was auto-generated from a court-order signal or compliance
    item that ALREADY projects a corresponding MatterDeadline on the same due date.
    Suppressing the redundant task projection prevents duplicate calendar rows while
    keeping both source rows intact.
    """
    dl_status_ok = (
        MatterDeadline.status != MatterDeadlineStatus.CANCELLED
        if include_completed
        else MatterDeadline.status.notin_(
            (MatterDeadlineStatus.DONE, MatterDeadlineStatus.CANCELLED)
        )
    )
    signal_dup = exists(
        select(MatterProceedingSignal.id)
        .join(
            MatterDeadline,
            and_(
                MatterDeadline.id == MatterProceedingSignal.generated_deadline_id,
                MatterDeadline.company_id == MatterTask.company_id,
                MatterDeadline.matter_id == MatterTask.matter_id,
                MatterDeadline.due_on == MatterTask.due_on,
                dl_status_ok,
            ),
        )
        .where(
            MatterProceedingSignal.company_id == MatterTask.company_id,
            MatterProceedingSignal.generated_task_id == MatterTask.id,
        )
    )
    compliance_dup = exists(
        select(MatterComplianceItem.id)
        .join(
            MatterDeadline,
            and_(
                MatterDeadline.id == MatterComplianceItem.generated_deadline_id,
                MatterDeadline.company_id == MatterTask.company_id,
                MatterDeadline.matter_id == MatterTask.matter_id,
                MatterDeadline.due_on == MatterTask.due_on,
                dl_status_ok,
            ),
        )
        .where(
            MatterComplianceItem.company_id == MatterTask.company_id,
            MatterComplianceItem.generated_task_id == MatterTask.id,
        )
    )
    return or_(signal_dup, compliance_dup)


def _hearing_conditions(
    session: Session,
    context: SessionContext,
    range_from: date,
    range_to: date,
    *,
    include_completed: bool = False,
    include_cancelled: bool = False,
) -> list[ColumnElement[bool]]:
    statuses = [MatterHearingStatus.SCHEDULED, MatterHearingStatus.ADJOURNED]
    if include_completed:
        statuses.append(MatterHearingStatus.COMPLETED)
    if include_cancelled:
        statuses.append(MatterHearingStatus.CANCELLED)
    return [
        _open_target_scope(session, context, MatterHearing),
        MatterHearing.hearing_on >= range_from,
        MatterHearing.hearing_on <= range_to,
        MatterHearing.status.in_(tuple(statuses)),
    ]


def _task_conditions(
    session: Session,
    context: SessionContext,
    range_from: date,
    range_to: date,
    *,
    include_completed: bool = False,
    include_cancelled: bool = False,
) -> list[ColumnElement[bool]]:
    excluded: list[str] = []
    if not include_completed:
        excluded.append(MatterTaskStatus.COMPLETED)
    if not include_cancelled:
        excluded.append(MatterTaskStatus.CANCELLED)
    conditions: list[ColumnElement[bool]] = [
        _open_target_scope(session, context, MatterTask),
        MatterTask.due_on.is_not(None),
        MatterTask.due_on >= range_from,
        MatterTask.due_on <= range_to,
        ~_duplicate_generated_task_exists_clause(include_completed=include_completed),
    ]
    if excluded:
        conditions.append(MatterTask.status.notin_(tuple(excluded)))
    return conditions


def _deadline_conditions(
    session: Session,
    context: SessionContext,
    range_from: date,
    range_to: date,
    *,
    include_completed: bool = False,
    include_cancelled: bool = False,
) -> list[ColumnElement[bool]]:
    excluded: list[str] = []
    if not include_completed:
        excluded.append(MatterDeadlineStatus.DONE)
    if not include_cancelled:
        excluded.append(MatterDeadlineStatus.CANCELLED)
    conditions: list[ColumnElement[bool]] = [
        _open_target_scope(session, context, MatterDeadline),
        MatterDeadline.due_on >= range_from,
        MatterDeadline.due_on <= range_to,
    ]
    if excluded:
        conditions.append(MatterDeadline.status.notin_(tuple(excluded)))
    return conditions


def _auto_hearing_dedupe_key(
    *,
    matter_id: str,
    occurs_on: date,
    title: str,
    detail: str | None,
    status: str | None,
    hearing_time: object | None,
    source: str | None = None,
) -> tuple[str, date, str, str, str] | None:
    del source
    if title == "Next hearing" and hearing_time is None:
        return (
            matter_id,
            occurs_on,
            (detail or "").strip().casefold(),
            (status or "").strip().casefold(),
            title,
        )
    return None


def summarize_calendar_days(
    session: Session,
    *,
    context: SessionContext,
    range_from: date,
    range_to: date,
) -> list[CalendarDaySummary]:
    """Per-day open-item counts by display type for a bounded range.

    Uses a constant number of SQL queries independent of row count and stays
    in exact parity with :func:`aggregate_calendar_events` (default open scope).
    """
    if range_from > range_to:
        return []
    counts: dict[date, dict[str, int]] = defaultdict(lambda: defaultdict(int))

    # 1. Hearings (deduplicating identical auto-synced "Next hearing" rows)
    hearing_rows = session.execute(
        select(
            MatterHearing.hearing_on,
            MatterHearing.matter_id,
            MatterHearing.ip_docket_id,
            MatterHearing.purpose,
            MatterHearing.forum_name,
            MatterHearing.judge_name,
            MatterHearing.status,
            MatterHearing.hearing_time,
            MatterHearing.source,
        )
        .outerjoin(Matter, Matter.id == MatterHearing.matter_id)
        .outerjoin(IpDocketRecord, IpDocketRecord.id == MatterHearing.ip_docket_id)
        .where(*_hearing_conditions(session, context, range_from, range_to))
    ).all()
    seen_auto_hearings: set[tuple[str, date, str, str, str]] = set()
    for (
        occurs_on,
        m_id,
        docket_id,
        purpose,
        forum_name,
        judge_name,
        h_status,
        h_time,
        h_source,
    ) in hearing_rows:
        display_title = (purpose or "Hearing").strip() or "Hearing"
        detail_parts = [forum_name]
        if judge_name:
            detail_parts.append(judge_name)
        detail_str = " · ".join(p for p in detail_parts if p) or None
        key = _auto_hearing_dedupe_key(
            matter_id=m_id or f"ip-docket:{docket_id}",
            occurs_on=occurs_on,
            title=display_title,
            detail=detail_str,
            status=h_status,
            hearing_time=h_time,
            source=h_source,
        )
        if key is not None:
            if key in seen_auto_hearings:
                continue
            seen_auto_hearings.add(key)
        counts[occurs_on]["hearing"] += 1

    # 2. Tasks
    task_rows = session.execute(
        select(MatterTask.due_on, func.count())
        .outerjoin(Matter, Matter.id == MatterTask.matter_id)
        .outerjoin(IpDocketRecord, IpDocketRecord.id == MatterTask.ip_docket_id)
        .where(*_task_conditions(session, context, range_from, range_to))
        .group_by(MatterTask.due_on)
    ).all()
    for occurs_on, count in task_rows:
        counts[occurs_on]["task_date"] += count

    # 3. Deadlines (checking linked IpDeadline.deadline_kind so renewals count as renewal)
    deadline_rows = session.execute(
        select(
            MatterDeadline.due_on,
            MatterDeadline.kind,
            IpDeadline.deadline_kind,
            func.count(),
        )
        .outerjoin(Matter, Matter.id == MatterDeadline.matter_id)
        .outerjoin(IpDocketRecord, IpDocketRecord.id == MatterDeadline.ip_docket_id)
        .outerjoin(
            IpDeadline,
            and_(
                IpDeadline.company_id == MatterDeadline.company_id,
                or_(
                    IpDeadline.matter_deadline_id == MatterDeadline.id,
                    and_(
                        IpDeadline.id == MatterDeadline.source_ref_id,
                        MatterDeadline.source_ref_type.in_(
                            ("ip_deadline", "ip_deadline_internal_target")
                        ),
                    ),
                ),
            ),
        )
        .where(*_deadline_conditions(session, context, range_from, range_to))
        .group_by(MatterDeadline.due_on, MatterDeadline.kind, IpDeadline.deadline_kind)
    ).all()
    for occurs_on, kind, ip_deadline_kind, count in deadline_rows:
        counts[occurs_on][_resolve_deadline_display_type(kind, ip_deadline_kind)] += count

    # 4. Direct unprojected IP renewal terms
    renewal_rows = session.execute(
        select(IpDeadline.result_on, func.count())
        .join(
            IpRenewalTerm,
            and_(
                IpRenewalTerm.company_id == IpDeadline.company_id,
                IpRenewalTerm.renewal_deadline_id == IpDeadline.id,
            ),
        )
        .join(
            IpDocketRecord,
            and_(
                IpDocketRecord.id == IpRenewalTerm.docket_id,
                IpDocketRecord.company_id == IpRenewalTerm.company_id,
            ),
        )
        .outerjoin(Matter, Matter.id == IpDocketRecord.matter_id)
        .where(
            *_unprojected_ip_renewal_conditions(
                session, context, range_from, range_to
            )
        )
        .group_by(IpDeadline.result_on)
    ).all()
    for occurs_on, count in renewal_rows:
        if occurs_on is not None:
            counts[occurs_on]["renewal"] += count

    # 5. Direct IP client instruction deadlines
    tz_name = context.company.timezone or "Asia/Kolkata"
    instr_rows = session.execute(
        select(IpClientInstruction.instruction_deadline_at)
        .join(
            IpDocketRecord,
            and_(
                IpDocketRecord.id == IpClientInstruction.docket_id,
                IpDocketRecord.company_id == IpClientInstruction.company_id,
            ),
        )
        .outerjoin(Matter, Matter.id == IpDocketRecord.matter_id)
        .where(
            *_ip_client_instruction_conditions(
                session, context, range_from, range_to
            )
        )
    ).all()
    for (deadline_at,) in instr_rows:
        if deadline_at is None:
            continue
        occurs_on = _local_date(deadline_at, tz_name)
        if range_from <= occurs_on <= range_to:
            counts[occurs_on]["client_instruction"] += 1

    # 6. Standalone CompanyNotice reply due dates (not already projected to MatterDeadline)
    notice_rows = session.execute(
        select(CompanyNotice.reply_due_on, func.count())
        .where(
            *_company_notice_conditions(
                session, context, range_from, range_to
            )
        )
        .group_by(CompanyNotice.reply_due_on)
    ).all()
    for occurs_on, count in notice_rows:
        if occurs_on is not None:
            counts[occurs_on]["filing_deadline"] += count

    return [
        CalendarDaySummary(
            occurs_on=occurs_on,
            total=sum(by_type.values()),
            by_display_type=dict(by_type),
        )
        for occurs_on, by_type in sorted(counts.items())
    ]


def _target_identity(
    matter: Matter | None,
    docket: IpDocketRecord | None,
) -> tuple[str, str, str, str | None, str | None, str | None]:
    if matter is not None:
        return (
            matter.id,
            matter.title,
            matter.matter_code,
            matter.case_number,
            matter.client_name,
            docket.id if docket is not None else None,
        )
    assert docket is not None
    return (
        docket.matter_id or f"ip-docket:{docket.id}",
        docket.title,
        docket.primary_identifier or f"IP-{docket.id[:8].upper()}",
        docket.primary_identifier,
        None,
        docket.id,
    )


def _collect_hearings(
    session: Session,
    context: SessionContext,
    range_from: date,
    range_to: date,
    *,
    today: date | None = None,
    include_completed: bool = False,
    include_cancelled: bool = False,
) -> list[CalendarEventRecord]:
    today = today or _company_today(context)
    rows = session.execute(
        select(MatterHearing, Matter, ForumCatalogEntry, IpDocketRecord)
        .outerjoin(Matter, Matter.id == MatterHearing.matter_id)
        .outerjoin(ForumCatalogEntry, ForumCatalogEntry.id == Matter.forum_catalog_entry_id)
        .outerjoin(IpDocketRecord, IpDocketRecord.id == MatterHearing.ip_docket_id)
        .where(
            *_hearing_conditions(
                session,
                context,
                range_from,
                range_to,
                include_completed=include_completed,
                include_cancelled=include_cancelled,
            )
        )
    ).all()
    out: list[CalendarEventRecord] = []
    for hearing, matter, forum, docket in rows:
        display_title = (hearing.purpose or "Hearing").strip() or "Hearing"
        detail_parts = [hearing.forum_name]
        if hearing.judge_name:
            detail_parts.append(hearing.judge_name)
        court_label, court_identity = (
            _hearing_court_identity(hearing, matter, forum)
            if matter is not None
            else (hearing.forum_name, hearing.forum_name)
        )
        (
            target_matter_id,
            target_matter_title,
            target_matter_code,
            case_number,
            client_name,
            ip_docket_id,
        ) = _target_identity(matter, docket)
        is_completed = hearing.status in _COMPLETED_HEARING_STATUSES
        is_cancelled = hearing.status in _CANCELLED_HEARING_STATUSES
        owner_id = (
            (matter.responsible_lawyer_membership_id or matter.assignee_membership_id)
            if matter is not None
            else (docket.created_by_membership_id if docket is not None else None)
        )
        assignee_id = hearing.responsible_membership_id or (
            matter.assignee_membership_id if matter is not None else None
        )
        out.append(
            CalendarEventRecord(
                id=f"hearing:{hearing.id}",
                kind="hearing",
                display_type="hearing",
                occurs_on=hearing.hearing_on,
                title=display_title[:400],
                matter_id=target_matter_id,
                matter_title=target_matter_title,
                matter_code=target_matter_code,
                status=hearing.status,
                ip_docket_id=ip_docket_id,
                detail=" · ".join(p for p in detail_parts if p) or None,
                court_label=court_label,
                court_identity=court_identity,
                forum_display_order=forum.display_order if forum else None,
                hearing_time=hearing.hearing_time,
                time_status=hearing.time_status,  # type: ignore[arg-type]
                session_label=hearing.session_label,
                timezone=hearing.timezone,
                case_number=case_number,
                client_name=client_name,
                owner_membership_id=owner_id,
                assignee_membership_id=assignee_id,
                priority="high",
                source_type=hearing.source or "matter_hearing",
                source_id=hearing.id,
                source_label=_source_label_for_hearing(hearing),
                is_overdue=(not is_completed and not is_cancelled and hearing.hearing_on < today),
                is_completed=is_completed,
                hearing_mode=getattr(hearing, "hearing_mode", None),
                meeting_url=getattr(hearing, "meeting_url", None),
                location_text=getattr(hearing, "location_text", None),
                can_edit=matter is not None and not hearing.cancelled_by_matter_disposal,
            )
        )
    return out


def _source_label_for_hearing(hearing: MatterHearing) -> str:
    source = (hearing.source or "manual").strip().lower()
    mapping = {
        "manual": "Scheduled hearing",
        "court_sync": "Court sync",
        "proceeding_intelligence": "Court order extraction",
        "calendar_candidate": "External calendar candidate",
        "cause_list": "Cause list",
    }
    return mapping.get(source, source.replace("_", " ").capitalize())


def _hearing_court_identity(
    hearing: MatterHearing,
    matter: Matter,
    forum: ForumCatalogEntry | None,
) -> tuple[str | None, str | None]:
    # Stored lineage is authoritative; never derive a bench/region from a name.
    name = matter.court_name or (forum.name if forum else None) or hearing.forum_name
    kind = forum.forum_type if forum else matter.forum_level
    district = matter.forum_district or (forum.district if forum else None)
    city = matter.forum_city or (forum.city if forum else None)

    def unique_parts(values: Iterable[str | None]) -> str | None:
        parts: list[str] = []
        seen: set[str] = set()
        for value in values:
            clean = (value or "").strip()
            if clean and clean.casefold() not in seen:
                seen.add(clean.casefold())
                parts.append(clean)
        return ", ".join(parts) or None

    primary = unique_parts([district if kind == "district_court" else None, name])
    prefix = {"supreme_court": "SC", "high_court": "HC", "district_court": "DC"}.get(kind)
    label = f"{prefix} - {primary}" if prefix and primary else primary
    identity = unique_parts(
        [district if kind == "district_court" else None, name, city, matter.court_forum_number]
    )
    return label, identity


def _collect_tasks(
    session: Session,
    context: SessionContext,
    range_from: date,
    range_to: date,
    *,
    today: date | None = None,
    include_completed: bool = False,
    include_cancelled: bool = False,
) -> list[CalendarEventRecord]:
    today = today or _company_today(context)
    rows = session.execute(
        select(MatterTask, Matter, IpDocketRecord)
        .outerjoin(Matter, Matter.id == MatterTask.matter_id)
        .outerjoin(IpDocketRecord, IpDocketRecord.id == MatterTask.ip_docket_id)
        .where(
            *_task_conditions(
                session,
                context,
                range_from,
                range_to,
                include_completed=include_completed,
                include_cancelled=include_cancelled,
            )
        )
    ).all()
    out: list[CalendarEventRecord] = []
    for task, matter, docket in rows:
        assert task.due_on is not None
        (
            target_matter_id,
            target_matter_title,
            target_matter_code,
            case_number,
            client_name,
            ip_docket_id,
        ) = _target_identity(matter, docket)
        is_completed = task.status in _COMPLETED_TASK_STATUSES
        is_cancelled = task.status in _CANCELLED_TASK_STATUSES
        out.append(
            CalendarEventRecord(
                id=f"task:{task.id}",
                kind="task",
                display_type="task_date",
                occurs_on=task.due_on,
                title=task.title[:400],
                matter_id=target_matter_id,
                matter_title=target_matter_title,
                matter_code=target_matter_code,
                status=task.status,
                ip_docket_id=ip_docket_id,
                detail=task.priority or None,
                court_label=matter.court_name if matter is not None else None,
                case_number=case_number,
                client_name=client_name,
                owner_membership_id=task.created_by_membership_id
                or (matter.responsible_lawyer_membership_id if matter is not None else None),
                assignee_membership_id=task.owner_membership_id,
                priority=(task.priority or "medium").lower(),
                source_type="matter_task",
                source_id=task.id,
                source_label="Matter task" if matter is not None else "IP docket task",
                is_overdue=(not is_completed and not is_cancelled and task.due_on < today),
                is_completed=is_completed,
                can_edit=matter is not None and not task.cancelled_by_matter_disposal,
            )
        )
    return out


def _collect_deadlines(
    session: Session,
    context: SessionContext,
    range_from: date,
    range_to: date,
    *,
    today: date | None = None,
    include_completed: bool = False,
    include_cancelled: bool = False,
) -> list[CalendarEventRecord]:
    today = today or _company_today(context)
    rows = session.execute(
        select(
            MatterDeadline,
            Matter,
            IpDeadline.docket_id,
            IpDeadline.deadline_kind,
            IpDeadline.is_critical,
            IpDocketRecord,
            MatterComplianceItem.source_snippet,
            MatterComplianceItem.source_page,
            MatterComplianceItem.attachment_id,
            MatterProceedingSignal.source_snippet,
            MatterCourtOrder.order_attachment_id,
        )
        .outerjoin(Matter, Matter.id == MatterDeadline.matter_id)
        .outerjoin(IpDocketRecord, IpDocketRecord.id == MatterDeadline.ip_docket_id)
        .outerjoin(
            IpDeadline,
            and_(
                IpDeadline.company_id == MatterDeadline.company_id,
                or_(
                    IpDeadline.matter_deadline_id == MatterDeadline.id,
                    and_(
                        IpDeadline.id == MatterDeadline.source_ref_id,
                        MatterDeadline.source_ref_type.in_(
                            ("ip_deadline", "ip_deadline_internal_target")
                        ),
                    ),
                ),
            ),
        )
        .outerjoin(
            MatterComplianceItem,
            and_(
                MatterComplianceItem.company_id == MatterDeadline.company_id,
                MatterComplianceItem.generated_deadline_id == MatterDeadline.id,
            ),
        )
        .outerjoin(
            MatterProceedingSignal,
            and_(
                MatterProceedingSignal.company_id == MatterDeadline.company_id,
                or_(
                    MatterProceedingSignal.generated_deadline_id == MatterDeadline.id,
                    and_(
                        MatterDeadline.source_ref_type == "matter_proceeding_signal",
                        MatterDeadline.source_ref_id == MatterProceedingSignal.id,
                    ),
                ),
            ),
        )
        .outerjoin(
            MatterCourtOrder,
            MatterCourtOrder.id == MatterProceedingSignal.court_order_id,
        )
        .where(
            *_deadline_conditions(
                session,
                context,
                range_from,
                range_to,
                include_completed=include_completed,
                include_cancelled=include_cancelled,
            )
        )
    ).all()
    out: list[CalendarEventRecord] = []
    seen_deadline_ids: set[str] = set()
    for (
        deadline,
        matter,
        ip_docket_id,
        ip_deadline_kind,
        ip_is_critical,
        direct_docket,
        compliance_snippet,
        compliance_page,
        compliance_attachment_id,
        signal_snippet,
        order_attachment_id,
    ) in rows:
        if deadline.id in seen_deadline_ids:
            continue
        seen_deadline_ids.add(deadline.id)
        (
            target_matter_id,
            target_matter_title,
            target_matter_code,
            case_number,
            client_name,
            direct_docket_id,
        ) = _target_identity(matter, direct_docket)
        resolved_docket_id = ip_docket_id or direct_docket_id
        detail_parts = [p for p in (deadline.source, deadline.kind) if p]
        display_type = _resolve_deadline_display_type(deadline.kind, ip_deadline_kind)
        is_completed = deadline.status in _COMPLETED_DEADLINE_STATUSES
        is_cancelled = deadline.status in _CANCELLED_DEADLINE_STATUSES
        priority = "urgent" if ip_is_critical else (
            "high" if display_type in {"filing_deadline", "renewal"} else "medium"
        )
        excerpt = compliance_snippet or signal_snippet
        source_doc_id = compliance_attachment_id or order_attachment_id
        if not source_doc_id and deadline.source_ref_type == "matter_attachment":
            source_doc_id = deadline.source_ref_id
        is_ip_governed = (
            deadline.source == "ip_deadline"
            or deadline.source_ref_type in {"ip_deadline", "ip_deadline_internal_target"}
        )
        out.append(
            CalendarEventRecord(
                id=f"deadline:{deadline.id}",
                kind="deadline",
                display_type=display_type,  # type: ignore[arg-type]
                occurs_on=deadline.due_on,
                title=deadline.title[:400],
                matter_id=target_matter_id,
                matter_title=target_matter_title,
                matter_code=target_matter_code,
                status=deadline.status,
                ip_docket_id=resolved_docket_id,
                detail=" · ".join(detail_parts) or None,
                court_label=matter.court_name if matter is not None else None,
                case_number=case_number,
                client_name=client_name,
                owner_membership_id=deadline.created_by_membership_id
                or (matter.responsible_lawyer_membership_id if matter is not None else None),
                assignee_membership_id=deadline.assignee_membership_id,
                priority=priority,
                source_type=deadline.source_ref_type or deadline.source or "matter_deadline",
                source_id=deadline.source_ref_id or deadline.id,
                source_label=_source_label_for_deadline(deadline),
                source_document_id=source_doc_id,
                source_page=compliance_page,
                source_excerpt=excerpt[:400] if excerpt else None,
                is_overdue=(not is_completed and not is_cancelled and deadline.due_on < today),
                is_completed=is_completed,
                can_edit=(
                    matter is not None
                    and not is_ip_governed
                    and not deadline.cancelled_by_matter_disposal
                ),
            )
        )
    return out


def _source_label_for_deadline(deadline: MatterDeadline) -> str:
    src = (deadline.source or "").strip().lower()
    mapping = {
        "ip_deadline": "IP docket legal deadline",
        "proceeding": "Court order direction",
        "compliance_extraction": "Order compliance obligation",
        "email_invitation": "Reviewed email invitation",
        "notice": "Legal notice reply deadline",
        "manual": "Matter deadline",
        "draft": "Draft filing deadline",
        "contract": "Contract milestone",
    }
    return mapping.get(src, src.replace("_", " ").capitalize() or "Matter deadline")


def _unprojected_ip_renewal_conditions(
    session: Session,
    context: SessionContext,
    range_from: date,
    range_to: date,
    *,
    include_completed: bool = False,
    include_cancelled: bool = False,
) -> list[ColumnElement[bool]]:
    excluded: list[str] = []
    if not include_completed:
        excluded.append("completed")
    if not include_cancelled:
        excluded.append("cancelled")
    conditions: list[ColumnElement[bool]] = [
        IpRenewalTerm.company_id == context.company.id,
        IpDeadline.matter_deadline_id.is_(None),
        IpDeadline.result_on.is_not(None),
        IpDeadline.result_on >= range_from,
        IpDeadline.result_on <= range_to,
        _open_ip_docket_clause(session, context),
        or_(
            IpDocketRecord.matter_id.is_(None),
            _open_matter_clause(session, context),
        ),
    ]
    if excluded:
        conditions.append(IpRenewalTerm.state.notin_(tuple(excluded)))
    return conditions


def _collect_unprojected_ip_renewals(
    session: Session,
    context: SessionContext,
    range_from: date,
    range_to: date,
    *,
    today: date,
    include_completed: bool = False,
    include_cancelled: bool = False,
) -> list[CalendarEventRecord]:
    rows = session.execute(
        select(IpRenewalTerm, IpDeadline, IpDocketRecord, Matter)
        .join(
            IpDeadline,
            and_(
                IpDeadline.id == IpRenewalTerm.renewal_deadline_id,
                IpDeadline.company_id == IpRenewalTerm.company_id,
            ),
        )
        .join(
            IpDocketRecord,
            and_(
                IpDocketRecord.id == IpRenewalTerm.docket_id,
                IpDocketRecord.company_id == IpRenewalTerm.company_id,
            ),
        )
        .outerjoin(Matter, Matter.id == IpDocketRecord.matter_id)
        .where(
            *_unprojected_ip_renewal_conditions(
                session,
                context,
                range_from,
                range_to,
                include_completed=include_completed,
                include_cancelled=include_cancelled,
            )
        )
    ).all()
    out: list[CalendarEventRecord] = []
    for term, ip_deadline, docket, matter in rows:
        if ip_deadline.result_on is None:
            continue
        (
            target_matter_id,
            target_matter_title,
            target_matter_code,
            case_number,
            client_name,
            ip_docket_id,
        ) = _target_identity(matter, docket)
        is_completed = term.state in _COMPLETED_RENEWAL_STATUSES
        is_cancelled = term.state in _CANCELLED_RENEWAL_STATUSES
        out.append(
            CalendarEventRecord(
                id=f"renewal:{term.id}",
                kind="deadline",
                display_type="renewal",
                occurs_on=ip_deadline.result_on,
                title=f"IP renewal term #{term.term_sequence}: {ip_deadline.title}"[:400],
                matter_id=target_matter_id,
                matter_title=target_matter_title,
                matter_code=target_matter_code,
                status=term.state,
                ip_docket_id=ip_docket_id or docket.id,
                detail=f"Renewal · {docket.primary_identifier or docket.title}",
                case_number=case_number,
                client_name=client_name,
                owner_membership_id=term.created_by_membership_id,
                assignee_membership_id=term.updated_by_membership_id,
                priority="urgent" if ip_deadline.is_critical else "high",
                source_type="ip_renewal_term",
                source_id=term.id,
                source_label=f"IP renewal term #{term.term_sequence}",
                is_overdue=(
                    not is_completed
                    and not is_cancelled
                    and ip_deadline.result_on < today
                ),
                is_completed=is_completed,
                can_edit=False,
            )
        )
    return out


def _local_date(dt: datetime, tz_name: str) -> date:
    try:
        zone = ZoneInfo(tz_name)
    except ZoneInfoNotFoundError:
        zone = ZoneInfo("Asia/Kolkata")
    aware = dt if dt.tzinfo is not None else dt.replace(tzinfo=ZoneInfo("UTC"))
    return aware.astimezone(zone).date()


def _ip_client_instruction_conditions(
    session: Session,
    context: SessionContext,
    range_from: date,
    range_to: date,
    *,
    include_completed: bool = False,
    include_cancelled: bool = False,
) -> list[ColumnElement[bool]]:
    # Expand UTC bounds by +/-1 day to safely capture tenant-timezone edges, then filter exact date.
    start_utc = datetime.combine(
        range_from - timedelta(days=1), datetime.min.time(), tzinfo=ZoneInfo("UTC")
    )
    end_utc = datetime.combine(
        range_to + timedelta(days=2), datetime.min.time(), tzinfo=ZoneInfo("UTC")
    )
    excluded: list[str] = []
    if not include_completed:
        excluded.append("accepted")
    if not include_cancelled:
        excluded.extend(["rejected", "superseded"])
    conditions: list[ColumnElement[bool]] = [
        IpClientInstruction.company_id == context.company.id,
        IpClientInstruction.instruction_deadline_at.is_not(None),
        IpClientInstruction.instruction_deadline_at >= start_utc,
        IpClientInstruction.instruction_deadline_at < end_utc,
        _open_ip_docket_clause(session, context),
        or_(
            IpDocketRecord.matter_id.is_(None),
            _open_matter_clause(session, context),
        ),
    ]
    if excluded:
        conditions.append(IpClientInstruction.status.notin_(tuple(excluded)))
    return conditions


def _collect_ip_client_instructions(
    session: Session,
    context: SessionContext,
    range_from: date,
    range_to: date,
    *,
    today: date,
    include_completed: bool = False,
    include_cancelled: bool = False,
) -> list[CalendarEventRecord]:
    tz_name = context.company.timezone or "Asia/Kolkata"
    rows = session.execute(
        select(IpClientInstruction, IpDocketRecord, Matter)
        .join(
            IpDocketRecord,
            and_(
                IpDocketRecord.id == IpClientInstruction.docket_id,
                IpDocketRecord.company_id == IpClientInstruction.company_id,
            ),
        )
        .outerjoin(Matter, Matter.id == IpDocketRecord.matter_id)
        .where(
            *_ip_client_instruction_conditions(
                session,
                context,
                range_from,
                range_to,
                include_completed=include_completed,
                include_cancelled=include_cancelled,
            )
        )
    ).all()
    out: list[CalendarEventRecord] = []
    for instr, docket, matter in rows:
        if instr.instruction_deadline_at is None:
            continue
        occurs_on = _local_date(instr.instruction_deadline_at, tz_name)
        if not (range_from <= occurs_on <= range_to):
            continue
        (
            target_matter_id,
            target_matter_title,
            target_matter_code,
            case_number,
            client_name,
            ip_docket_id,
        ) = _target_identity(matter, docket)
        is_completed = instr.status in _COMPLETED_INSTRUCTION_STATUSES
        is_cancelled = instr.status in _CANCELLED_INSTRUCTION_STATUSES
        kind_label = instr.instruction_kind.replace("_", " ")
        decision_label = instr.decision.replace("_", " ")
        out.append(
            CalendarEventRecord(
                id=f"client_instruction:{instr.id}",
                kind="deadline",
                display_type="client_instruction",
                occurs_on=occurs_on,
                title=f"Client instruction ({kind_label}): {decision_label}"[:400],
                matter_id=target_matter_id,
                matter_title=target_matter_title,
                matter_code=target_matter_code,
                status=instr.status,
                ip_docket_id=ip_docket_id or docket.id,
                detail=f"{instr.authority_name} · {instr.source_channel}",
                case_number=case_number,
                client_name=client_name or instr.authority_name,
                owner_membership_id=instr.created_by_membership_id,
                assignee_membership_id=instr.acknowledged_by_membership_id
                or instr.created_by_membership_id,
                priority="high",
                source_type="ip_client_instruction",
                source_id=instr.id,
                source_label=f"Client instruction ({instr.source_channel})",
                is_overdue=(not is_completed and not is_cancelled and occurs_on < today),
                is_completed=is_completed,
                can_edit=False,
            )
        )
    return out


def _company_notice_conditions(
    session: Session,
    context: SessionContext,
    range_from: date,
    range_to: date,
    *,
    include_completed: bool = False,
    include_cancelled: bool = False,
) -> list[ColumnElement[bool]]:
    # Notice must either have NO linked matters (company-wide notice) OR link to at
    # least one open visible matter. Never leak notices linked exclusively to walled matters.
    any_matter_link = exists(
        select(CompanyNoticeMatterLink.id).where(
            CompanyNoticeMatterLink.company_id == CompanyNotice.company_id,
            CompanyNoticeMatterLink.notice_id == CompanyNotice.id,
        )
    )
    visible_matter_link = exists(
        select(CompanyNoticeMatterLink.id)
        .join(Matter, Matter.id == CompanyNoticeMatterLink.matter_id)
        .where(
            CompanyNoticeMatterLink.company_id == CompanyNotice.company_id,
            CompanyNoticeMatterLink.notice_id == CompanyNotice.id,
            _open_matter_clause(session, context),
        )
    )
    already_projected = exists(
        select(MatterDeadline.id).where(
            MatterDeadline.company_id == CompanyNotice.company_id,
            MatterDeadline.source_ref_type == "company_notice",
            MatterDeadline.source_ref_id == CompanyNotice.id,
        )
    )
    conditions: list[ColumnElement[bool]] = [
        CompanyNotice.company_id == context.company.id,
        CompanyNotice.reply_required.is_(True),
        CompanyNotice.reply_due_on.is_not(None),
        CompanyNotice.reply_due_on >= range_from,
        CompanyNotice.reply_due_on <= range_to,
        or_(~any_matter_link, visible_matter_link),
        ~already_projected,
    ]
    if not include_completed:
        conditions.append(CompanyNotice.reply_sent.is_(False))
        conditions.append(
            func.lower(CompanyNotice.status).notin_(
                ("closed", "completed", "resolved", "cancelled")
            )
        )
    elif not include_cancelled:
        conditions.append(func.lower(CompanyNotice.status) != "cancelled")
    return conditions


def _collect_company_notices(
    session: Session,
    context: SessionContext,
    range_from: date,
    range_to: date,
    *,
    today: date,
    include_completed: bool = False,
    include_cancelled: bool = False,
) -> list[CalendarEventRecord]:
    notices = list(
        session.scalars(
            select(CompanyNotice).where(
                *_company_notice_conditions(
                    session,
                    context,
                    range_from,
                    range_to,
                    include_completed=include_completed,
                    include_cancelled=include_cancelled,
                )
            )
        )
    )
    if not notices:
        return []

    notice_ids = [n.id for n in notices]
    link_rows = session.execute(
        select(CompanyNoticeMatterLink.notice_id, Matter)
        .join(Matter, Matter.id == CompanyNoticeMatterLink.matter_id)
        .where(
            CompanyNoticeMatterLink.company_id == context.company.id,
            CompanyNoticeMatterLink.notice_id.in_(notice_ids),
            _open_matter_clause(session, context),
        )
    ).all()
    matter_by_notice: dict[str, Matter] = {}
    for nid, matter in link_rows:
        matter_by_notice.setdefault(nid, matter)

    out: list[CalendarEventRecord] = []
    for notice in notices:
        if notice.reply_due_on is None:
            continue
        matter = matter_by_notice.get(notice.id)
        is_completed = bool(
            notice.reply_sent
            or (notice.status or "").strip().lower() in {"closed", "completed", "resolved"}
        )
        is_cancelled = (notice.status or "").strip().lower() == "cancelled"
        out.append(
            CalendarEventRecord(
                id=f"notice:{notice.id}",
                kind="deadline",
                display_type="filing_deadline",
                occurs_on=notice.reply_due_on,
                title=f"Notice reply due: {notice.subject}"[:400],
                matter_id=matter.id if matter is not None else f"notice:{notice.id}",
                matter_title=matter.title if matter is not None else notice.subject,
                matter_code=matter.matter_code if matter is not None else "NOTICE",
                status="completed" if is_completed else (notice.status or "open").lower(),
                detail=notice.authority or notice.received_from or notice.notice_type,
                court_label=notice.authority or (matter.court_name if matter is not None else None),
                case_number=matter.case_number if matter is not None else None,
                client_name=matter.client_name if matter is not None else notice.received_from,
                owner_membership_id=notice.created_by_membership_id,
                assignee_membership_id=notice.owner_membership_id,
                priority="high",
                source_type="company_notice",
                source_id=notice.id,
                source_label="Notice register",
                source_excerpt=(notice.summary or notice.remarks or "")[:400] or None,
                is_overdue=(not is_completed and not is_cancelled and notice.reply_due_on < today),
                is_completed=is_completed,
                can_edit=False,
            )
        )
    return out


def _deduplicate_events(events: list[CalendarEventRecord]) -> list[CalendarEventRecord]:
    out: list[CalendarEventRecord] = []
    seen_ids: set[str] = set()
    seen_auto_hearings: set[tuple[str, date, str, str, str]] = set()
    for event in events:
        if event.id in seen_ids:
            continue
        if event.kind == "hearing":
            key = _auto_hearing_dedupe_key(
                matter_id=event.matter_id,
                occurs_on=event.occurs_on,
                title=event.title,
                detail=event.detail,
                status=event.status,
                hearing_time=event.hearing_time,
                source=event.source_type,
            )
            if key is not None:
                if key in seen_auto_hearings:
                    continue
                seen_auto_hearings.add(key)
        seen_ids.add(event.id)
        out.append(event)
    return out


def _hydrate_event_metadata(
    session: Session,
    *,
    context: SessionContext,
    events: list[CalendarEventRecord],
) -> None:
    """Batch-resolve owner/assignee display names, reminder counts, and sync status
    in O(1) queries so there is zero N+1 query growth."""
    if not events:
        return
    membership_ids: set[str] = set()
    hearing_ids: set[str] = set()
    source_ids: set[str] = set()
    for event in events:
        if event.owner_membership_id:
            membership_ids.add(event.owner_membership_id)
        if event.assignee_membership_id:
            membership_ids.add(event.assignee_membership_id)
        if event.kind == "hearing" and event.source_id:
            hearing_ids.add(event.source_id)
        if event.source_id:
            source_ids.add(event.source_id)

    names_by_membership: dict[str, str] = {}
    if membership_ids:
        member_rows = session.execute(
            select(CompanyMembership.id, User.full_name, User.email)
            .join(User, User.id == CompanyMembership.user_id)
            .where(
                CompanyMembership.company_id == context.company.id,
                CompanyMembership.id.in_(membership_ids),
            )
        ).all()
        for mid, full_name, email in member_rows:
            names_by_membership[mid] = (full_name or email or "").strip() or "Team member"

    reminder_counts_by_hearing: dict[str, int] = {}
    if hearing_ids:
        rem_rows = session.execute(
            select(HearingReminder.hearing_id, func.count())
            .where(
                HearingReminder.company_id == context.company.id,
                HearingReminder.hearing_id.in_(hearing_ids),
                HearingReminder.status.in_(
                    (HearingReminderStatus.QUEUED, HearingReminderStatus.SENT)
                ),
            )
            .group_by(HearingReminder.hearing_id)
        ).all()
        for hid, cnt in rem_rows:
            reminder_counts_by_hearing[hid] = int(cnt)

    sync_status_by_source: dict[str, str] = {}
    if source_ids:
        sync_rows = session.execute(
            select(CalendarEventSync.source_id, CalendarEventSync.sync_status)
            .join(
                UserCalendarConnection,
                UserCalendarConnection.id == CalendarEventSync.calendar_connection_id,
            )
            .where(
                CalendarEventSync.company_id == context.company.id,
                UserCalendarConnection.membership_id == context.membership.id,
                CalendarEventSync.source_id.in_(source_ids),
            )
        ).all()
        for sid, s_status in sync_rows:
            sync_status_by_source[sid] = s_status

    for event in events:
        if event.owner_membership_id:
            event.owner_name = names_by_membership.get(event.owner_membership_id)
        if event.assignee_membership_id:
            event.assignee_name = names_by_membership.get(event.assignee_membership_id)
        if event.kind == "hearing" and event.source_id:
            cnt = reminder_counts_by_hearing.get(event.source_id, 0)
            event.reminder_summary = (
                f"{cnt} reminder{'s' if cnt != 1 else ''} scheduled"
                if cnt > 0
                else "Workspace default reminders"
            )
        elif event.display_type in {"filing_deadline", "renewal", "client_instruction"}:
            event.reminder_summary = "Deadline reminder policy active"
        if event.source_id and event.source_id in sync_status_by_source:
            event.external_sync_status = sync_status_by_source[event.source_id]


def _apply_filters(
    events: list[CalendarEventRecord],
    *,
    today: date,
    display_types: set[CalendarEventDisplayType] | None,
    matter_id: str | None,
    client_q: str | None,
    court_q: str | None,
    assignee_membership_id: str | None,
    status_filter: str | None,
    priority: str | None,
    quick_view: CalendarQuickViewLiteral | None,
) -> list[CalendarEventRecord]:
    out = events
    if display_types:
        out = [e for e in out if e.display_type in display_types]
    if matter_id:
        out = [e for e in out if e.matter_id == matter_id]
    if client_q:
        needle = client_q.strip().casefold()
        out = [
            e
            for e in out
            if needle in (e.client_name or "").casefold()
            or needle in e.matter_title.casefold()
            or needle in e.matter_code.casefold()
        ]
    if court_q:
        needle = court_q.strip().casefold()
        out = [
            e
            for e in out
            if needle in (e.court_label or "").casefold()
            or needle in (e.court_identity or "").casefold()
            or needle in (e.detail or "").casefold()
        ]
    if assignee_membership_id:
        if assignee_membership_id == "__unassigned__":
            out = [e for e in out if not e.assignee_membership_id]
        else:
            out = [e for e in out if e.assignee_membership_id == assignee_membership_id]
    if priority:
        out = [e for e in out if (e.priority or "").casefold() == priority]
    if status_filter and status_filter != "all":
        if status_filter == "completed":
            out = [e for e in out if e.is_completed]
        elif status_filter == "overdue":
            out = [e for e in out if e.is_overdue]
        elif status_filter == "open":
            out = [
                e
                for e in out
                if not e.is_completed and (e.status or "").casefold() != "cancelled"
            ]
        else:
            out = [e for e in out if (e.status or "").casefold() == status_filter]
    if quick_view == "today":
        out = [e for e in out if e.occurs_on == today and not e.is_completed]
    elif quick_view == "upcoming_7":
        end_7 = today + timedelta(days=7)
        out = [e for e in out if today <= e.occurs_on <= end_7 and not e.is_completed]
    elif quick_view == "upcoming_30":
        end_30 = today + timedelta(days=30)
        out = [e for e in out if today <= e.occurs_on <= end_30 and not e.is_completed]
    elif quick_view == "overdue":
        out = [e for e in out if e.is_overdue]
    elif quick_view == "completed":
        out = [e for e in out if e.is_completed]
    return out


def _resolve_deadline_display_type(kind: str, ip_deadline_kind: str | None) -> str:
    if ip_deadline_kind and ip_deadline_kind.strip().lower() in {"renewal", "renewal_due"}:
        return "renewal"
    return _deadline_display_type(kind)


def _deadline_display_type(kind: str) -> str:
    """Map legacy deadline kinds to stable user-facing calendar semantics."""

    normalized = kind.strip().lower()
    if normalized == "internal_target":
        return "internal_target"
    if normalized in {"renewal", "renewal_due"}:
        return "renewal"
    if normalized in {"client_instruction", "client_instruction_date"}:
        return "client_instruction"
    if normalized == "reminder":
        return "reminder"
    if normalized in {
        "legal_deadline",
        "filing",
        "filing_deadline",
        "filing_due",
        "reply_due",
    }:
        return "filing_deadline"
    return "deadline"


def render_events_as_ical(
    events: list[CalendarEventRecord],
    *,
    calendar_name: str = "CaseOps",
) -> str:
    """Serialise ``CalendarEventRecord`` rows as an RFC 5545 VCALENDAR
    stream for authenticated browser download/import.
    """
    lines: list[str] = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//CaseOps//Calendar//EN",
        f"X-WR-CALNAME:{_ical_escape(calendar_name)}",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
    ]
    for event in events:
        start = event.occurs_on.strftime("%Y%m%d")
        end = (event.occurs_on + timedelta(days=1)).strftime("%Y%m%d")
        description_parts = [
            f"Matter: {event.matter_code} · {event.matter_title}",
        ]
        if event.detail:
            description_parts.append(event.detail)
        if event.status:
            description_parts.append(f"Status: {event.status}")
        description = "\\n".join(_ical_escape(p) for p in description_parts)
        lines.extend(
            [
                "BEGIN:VEVENT",
                f"UID:{event.id}@caseops.ai",
                f"SUMMARY:{_ical_escape(f'[{event.kind.upper()}] {event.title}')}",
                f"DTSTART;VALUE=DATE:{start}",
                f"DTEND;VALUE=DATE:{end}",
                f"DESCRIPTION:{description}",
                f"CATEGORIES:{event.kind.upper()}",
                "END:VEVENT",
            ]
        )
    lines.append("END:VCALENDAR")
    return "\r\n".join(lines) + "\r\n"


def _ical_escape(text: str) -> str:
    """Escape the four characters RFC 5545 mandates inside a TEXT
    property value: backslash, comma, semicolon, newline."""
    return (
        text.replace("\\", "\\\\")
        .replace(",", "\\,")
        .replace(";", "\\;")
        .replace("\n", "\\n")
        .replace("\r", "")
    )


__all__ = ["aggregate_calendar_events", "render_events_as_ical", "summarize_calendar_days"]
