from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import UTC, date, datetime

from fastapi import HTTPException, status
from sqlalchemy import event, func, select
from sqlalchemy.orm import Session

from caseops_api.core.automated_test_context import paid_providers_blocked_for_request
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuditResult,
    Client,
    Communication,
    CommunicationChannel,
    CommunicationDirection,
    CommunicationStatus,
    Company,
    Matter,
    MatterClientAssignment,
    MatterHearing,
    MatterHearingStatus,
    MatterNextHearingHistory,
    MatterNextHearingSource,
    MatterNextHearingSuggestion,
    MatterNextHearingSuggestionStatus,
    MatterStatus,
)
from caseops_api.schemas.matters import (
    MatterNextHearingHistoryRecord,
    MatterNextHearingSuggestionRecord,
)
from caseops_api.services.audit import record_audit, record_from_context
from caseops_api.services.display_dates import format_display_date
from caseops_api.services.email_suppression import is_suppressed
from caseops_api.services.field_validation import validate_email_address
from caseops_api.services.matter_access import assert_access
from caseops_api.services.matter_operational_guard import require_operational_matter
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import record_today

logger = logging.getLogger(__name__)
_PENDING_CLIENT_EMAILS_KEY = "_pending_next_hearing_client_emails"
_EMAIL_HOOKS_ATTACHED_KEY = "_next_hearing_email_hooks_attached"


@dataclass(frozen=True, slots=True)
class NextHearingApplyResult:
    applied: bool
    suggestion_id: str | None = None
    reason: str | None = None


def _history_record(row: MatterNextHearingHistory) -> MatterNextHearingHistoryRecord:
    return MatterNextHearingHistoryRecord(
        id=row.id,
        company_id=row.company_id,
        matter_id=row.matter_id,
        old_date=row.old_date,
        new_date=row.new_date,
        source=row.source,
        source_ref_type=row.source_ref_type,
        source_ref_id=row.source_ref_id,
        changed_by_membership_id=row.changed_by_membership_id,
        change_reason=row.change_reason,
        manual_lock=row.manual_lock,
        created_at=row.created_at,
    )


def _suggestion_record(row: MatterNextHearingSuggestion) -> MatterNextHearingSuggestionRecord:
    return MatterNextHearingSuggestionRecord(
        id=row.id,
        company_id=row.company_id,
        matter_id=row.matter_id,
        suggested_date=row.suggested_date,
        existing_date=row.existing_date,
        source=row.source,
        source_ref_type=row.source_ref_type,
        source_ref_id=row.source_ref_id,
        confidence_label=row.confidence_label,
        reason=row.reason,
        status=row.status,
        decided_by_membership_id=row.decided_by_membership_id,
        decided_at=row.decided_at,
        created_at=row.created_at,
    )


def list_next_hearing_history(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
) -> tuple[list[MatterNextHearingHistoryRecord], list[MatterNextHearingSuggestionRecord]]:
    matter = _load_accessible_matter(session, context=context, matter_id=matter_id)
    history = list(
        session.scalars(
            select(MatterNextHearingHistory)
            .where(MatterNextHearingHistory.matter_id == matter.id)
            .order_by(MatterNextHearingHistory.created_at.desc())
            .limit(100)
        )
    )
    suggestions = list(
        session.scalars(
            select(MatterNextHearingSuggestion)
            .where(MatterNextHearingSuggestion.matter_id == matter.id)
            .order_by(
                MatterNextHearingSuggestion.status.asc(),
                MatterNextHearingSuggestion.created_at.desc(),
            )
            .limit(100)
        )
    )
    return [_history_record(row) for row in history], [
        _suggestion_record(row) for row in suggestions
    ]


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


def _today(matter: Matter) -> date:
    # The matter's workspace calendar decides what a past listing is, not
    # the server's UTC day (a day behind in India until 05:30).
    return record_today(matter)


def _calendar_forum_name(matter: Matter) -> str:
    return (
        (matter.court_name or "").strip()
        or (matter.court_forum_number or "").strip()
        or (matter.forum_level or "").replace("_", " ").title()
        or "Court"
    )


def _ensure_hearing_row_for_next_hearing(
    session: Session,
    *,
    matter: Matter,
    hearing_on: date,
    source: str,
    source_ref_type: str | None,
    source_ref_id: str | None,
    old_date: date | None = None,
) -> MatterHearing:
    query = select(MatterHearing).where(
        MatterHearing.company_id == matter.company_id,
        MatterHearing.matter_id == matter.id,
        MatterHearing.source == source,
        MatterHearing.status == MatterHearingStatus.SCHEDULED,
    )
    if source_ref_type and source_ref_id:
        query = query.where(
            MatterHearing.source_ref_type == source_ref_type,
            MatterHearing.source_ref_id == source_ref_id,
        )
    else:
        query = query.where(
            MatterHearing.hearing_on == hearing_on,
            MatterHearing.source_ref_type.is_(None),
            MatterHearing.source_ref_id.is_(None),
        )

    hearing = session.scalar(
        query.order_by(MatterHearing.created_at.desc(), MatterHearing.id.desc()).limit(1)
    )
    if hearing is None:
        # Avoid duplicate automatic "Next hearing" rows when repeated court-sync
        # runs or cross-source updates confirm the exact same hearing date.
        hearing = session.scalar(
            select(MatterHearing)
            .where(
                MatterHearing.company_id == matter.company_id,
                MatterHearing.matter_id == matter.id,
                MatterHearing.hearing_on == hearing_on,
                MatterHearing.status == MatterHearingStatus.SCHEDULED,
                MatterHearing.purpose == "Next hearing",
                MatterHearing.hearing_time.is_(None),
            )
            .order_by(MatterHearing.created_at.desc(), MatterHearing.id.desc())
            .limit(1)
        )
    if (
        hearing is None
        and source == "case_tracking"
        and old_date is not None
        and old_date != hearing_on
    ):
        # BUG-003 (2026-12-21): When eCourts reschedules a hearing from old_date
        # to hearing_on, update an existing untimed placeholder row on old_date
        # instead of leaving a stale duplicate SCHEDULED hearing behind.
        hearing = session.scalar(
            select(MatterHearing)
            .where(
                MatterHearing.company_id == matter.company_id,
                MatterHearing.matter_id == matter.id,
                MatterHearing.hearing_on == old_date,
                MatterHearing.status == MatterHearingStatus.SCHEDULED,
                MatterHearing.purpose == "Next hearing",
                MatterHearing.hearing_time.is_(None),
            )
            .order_by(MatterHearing.created_at.desc(), MatterHearing.id.desc())
            .limit(1)
        )
    if hearing is None:
        hearing = MatterHearing(
            company_id=matter.company_id,
            matter_id=matter.id,
            hearing_on=hearing_on,
            time_status="time_not_published",
            timezone="Asia/Kolkata",
            source=source,
            source_ref_type=source_ref_type,
            source_ref_id=source_ref_id,
            forum_name=_calendar_forum_name(matter),
            court_number=matter.court_forum_number,
            item_number=matter.item_number,
            judge_name=matter.judge_name,
            purpose="Next hearing",
            status=MatterHearingStatus.SCHEDULED,
        )
    else:
        hearing.hearing_on = hearing_on
        # A manually scheduled hearing owns its entered forum label.  The
        # derived Matter forum is only authoritative for provider/automatic
        # rows; overwriting a manual row here loses the user's court identity.
        if hearing.source != "manual":
            hearing.forum_name = _calendar_forum_name(matter)
        if not hearing.court_number and matter.court_forum_number:
            hearing.court_number = matter.court_forum_number
        if not hearing.item_number and matter.item_number:
            hearing.item_number = matter.item_number
        hearing.judge_name = matter.judge_name
        hearing.status = MatterHearingStatus.SCHEDULED
        if source_ref_type and source_ref_id:
            hearing.source_ref_type = source_ref_type
            hearing.source_ref_id = source_ref_id
    session.add(hearing)
    session.flush()
    return hearing


def _legacy_hearing_filters(company_id: str):
    existing = (
        select(MatterHearing.id)
        .where(
            MatterHearing.company_id == Matter.company_id,
            MatterHearing.matter_id == Matter.id,
            MatterHearing.hearing_on == Matter.next_hearing_on,
        )
        .exists()
    )
    return (
        Matter.company_id == company_id,
        Matter.is_active.is_(True),
        Matter.status != MatterStatus.DISPOSED,
        Matter.next_hearing_on.is_not(None),
        ~existing,
    )


def count_legacy_next_hearings(session: Session, *, company_id: str) -> int:
    """Count the same eligible rows that the bounded writer can materialize."""
    return int(
        session.scalar(
            select(func.count()).select_from(Matter).where(*_legacy_hearing_filters(company_id))
        )
        or 0
    )


def backfill_legacy_next_hearings(
    session: Session,
    *,
    company_id: str,
    limit: int = 50,
) -> int:
    """Materialize one bounded page of pre-feature Matter dates without changing them."""
    if not 1 <= limit <= 50:
        raise ValueError("Legacy hearing backfill limit must be between 1 and 50.")
    matters = list(
        session.scalars(
            select(Matter)
            .where(*_legacy_hearing_filters(company_id))
            .order_by(Matter.id)
            .limit(limit)
            .with_for_update(of=Matter, skip_locked=True)
            .execution_options(populate_existing=True)
        )
    )
    for matter in matters:
        hearing_on = matter.next_hearing_on
        assert hearing_on is not None
        source = matter.next_hearing_source or MatterNextHearingSource.UNKNOWN
        hearing = _ensure_hearing_row_for_next_hearing(
            session,
            matter=matter,
            hearing_on=hearing_on,
            source=source,
            source_ref_type=matter.next_hearing_source_ref_type,
            source_ref_id=matter.next_hearing_source_ref_id,
        )
        history_exists = session.scalar(
            select(MatterNextHearingHistory.id)
            .where(
                MatterNextHearingHistory.company_id == matter.company_id,
                MatterNextHearingHistory.matter_id == matter.id,
                MatterNextHearingHistory.new_date == hearing_on,
            )
            .limit(1)
        )
        if history_exists is None:
            history = MatterNextHearingHistory(
                company_id=matter.company_id,
                matter_id=matter.id,
                old_date=None,
                new_date=hearing_on,
                source=source,
                source_ref_type=matter.next_hearing_source_ref_type,
                source_ref_id=matter.next_hearing_source_ref_id,
                change_reason=(
                    "Legacy date materialized as a scheduled hearing; "
                    "original change time unknown."
                ),
                manual_lock=matter.next_hearing_manual_lock,
            )
            session.add(history)
            session.flush()
            _audit_next_hearing(
                session,
                context=None,
                company_id=matter.company_id,
                actor_membership_id=None,
                action="matter.next_hearing.legacy_materialized",
                matter_id=matter.id,
                target_type="matter_next_hearing_history",
                target_id=history.id,
                metadata={
                    "after": hearing_on.isoformat(),
                    "materialized_hearing_id": hearing.id,
                    "source": source,
                },
            )
    return len(matters)


def _audit_next_hearing(
    session: Session,
    *,
    context: SessionContext | None,
    company_id: str,
    actor_membership_id: str | None,
    action: str,
    matter_id: str,
    target_type: str,
    target_id: str,
    result: str = AuditResult.SUCCESS,
    metadata: dict[str, object | None],
) -> None:
    if context is not None:
        record_from_context(
            session,
            context,
            action=action,
            target_type=target_type,
            target_id=target_id,
            result=result,
            matter_id=matter_id,
            metadata=metadata,
        )
        return
    record_audit(
        session,
        company_id=company_id,
        actor_membership_id=actor_membership_id,
        action=action,
        target_type=target_type,
        target_id=target_id,
        result=result,
        matter_id=matter_id,
        metadata=metadata,
    )


def _existing_pending_suggestion(
    session: Session,
    *,
    matter: Matter,
    suggested_date: date,
    source: str,
    source_ref_type: str | None,
    source_ref_id: str | None,
) -> MatterNextHearingSuggestion | None:
    return session.scalar(
        select(MatterNextHearingSuggestion).where(
            MatterNextHearingSuggestion.matter_id == matter.id,
            MatterNextHearingSuggestion.suggested_date == suggested_date,
            MatterNextHearingSuggestion.source == source,
            MatterNextHearingSuggestion.source_ref_type == source_ref_type,
            MatterNextHearingSuggestion.source_ref_id == source_ref_id,
            MatterNextHearingSuggestion.status == MatterNextHearingSuggestionStatus.PENDING,
        )
    )


def _create_suggestion(
    session: Session,
    *,
    matter: Matter,
    suggested_date: date,
    source: str,
    source_ref_type: str | None,
    source_ref_id: str | None,
    confidence_label: str,
    reason: str,
    context: SessionContext | None,
    actor_membership_id: str | None,
) -> MatterNextHearingSuggestion:
    suggestion = _existing_pending_suggestion(
        session,
        matter=matter,
        suggested_date=suggested_date,
        source=source,
        source_ref_type=source_ref_type,
        source_ref_id=source_ref_id,
    )
    if suggestion is None:
        suggestion = MatterNextHearingSuggestion(
            company_id=matter.company_id,
            matter_id=matter.id,
            suggested_date=suggested_date,
            existing_date=matter.next_hearing_on,
            source=source,
            source_ref_type=source_ref_type,
            source_ref_id=source_ref_id,
            confidence_label=confidence_label,
            reason=reason,
            status=MatterNextHearingSuggestionStatus.PENDING,
        )
        session.add(suggestion)
        session.flush()
    _audit_next_hearing(
        session,
        context=context,
        company_id=matter.company_id,
        actor_membership_id=actor_membership_id,
        action="matter.next_hearing.suggestion.created",
        target_type="matter_next_hearing_suggestion",
        target_id=suggestion.id,
        matter_id=matter.id,
        metadata={
            "suggested_date": suggested_date.isoformat(),
            "existing_date": matter.next_hearing_on.isoformat()
            if matter.next_hearing_on
            else None,
            "source": source,
            "source_ref_type": source_ref_type,
            "source_ref_id": source_ref_id,
            "reason": reason,
        },
    )
    return suggestion


def apply_next_hearing_update(
    session: Session,
    *,
    matter: Matter,
    new_date: date,
    source: str | MatterNextHearingSource,
    actor_membership_id: str | None = None,
    context: SessionContext | None = None,
    source_ref_type: str | None = None,
    source_ref_id: str | None = None,
    reason: str | None = None,
    confidence_label: str = "high",
    manual_lock: bool = False,
    force: bool = False,
    authoritative_automatic: bool = False,
    existing_hearing: MatterHearing | None = None,
) -> NextHearingApplyResult:
    source_value = str(source.value if isinstance(source, MatterNextHearingSource) else source)
    is_manual = source_value == MatterNextHearingSource.MANUAL
    if existing_hearing is not None and (
        existing_hearing.id is None
        or existing_hearing.company_id != matter.company_id
        or existing_hearing.matter_id != matter.id
        or existing_hearing.hearing_on != new_date
        or existing_hearing.status
        not in (MatterHearingStatus.SCHEDULED, MatterHearingStatus.ADJOURNED)
    ):
        raise ValueError("Existing hearing must be an open row for this matter and date.")
    same_existing_hearing = existing_hearing is None or (
        matter.next_hearing_source == source_value
        and matter.next_hearing_source_ref_type == source_ref_type
        and matter.next_hearing_source_ref_id == source_ref_id
    )
    if (
        matter.next_hearing_on == new_date
        and matter.next_hearing_manual_lock == manual_lock
        and same_existing_hearing
    ):
        if matter.status != MatterStatus.DISPOSED and existing_hearing is None:
            terminal_hearing_exists = session.scalar(
                select(MatterHearing.id)
                .where(
                    MatterHearing.company_id == matter.company_id,
                    MatterHearing.matter_id == matter.id,
                    MatterHearing.hearing_on == new_date,
                    MatterHearing.status != MatterHearingStatus.SCHEDULED,
                )
                .limit(1)
            )
            if terminal_hearing_exists is None:
                _ensure_hearing_row_for_next_hearing(
                    session,
                    matter=matter,
                    hearing_on=new_date,
                    source=source_value,
                    source_ref_type=source_ref_type,
                    source_ref_id=source_ref_id,
                )
        return NextHearingApplyResult(applied=False, reason="unchanged")

    today = _today(matter)
    if authoritative_automatic and not is_manual and not force:
        if new_date < today:
            return NextHearingApplyResult(applied=False, reason="past_date_rejected")
    cautious_reason: str | None = None
    if not is_manual and not force:
        if matter.next_hearing_manual_lock:
            cautious_reason = "manual_lock_conflict"
        elif (
            matter.next_hearing_on is not None
            and new_date < today
            and matter.status != MatterStatus.DISPOSED
        ):
            cautious_reason = "past_date_requires_review"
        elif (
            matter.next_hearing_on is not None
            and matter.next_hearing_on >= today
            and matter.next_hearing_on != new_date
            and not authoritative_automatic
        ):
            cautious_reason = "future_date_conflict"

    if cautious_reason is not None:
        suggestion = _create_suggestion(
            session,
            matter=matter,
            suggested_date=new_date,
            source=source_value,
            source_ref_type=source_ref_type,
            source_ref_id=source_ref_id,
            confidence_label=confidence_label,
            reason=cautious_reason,
            context=context,
            actor_membership_id=actor_membership_id,
        )
        return NextHearingApplyResult(
            applied=False,
            suggestion_id=suggestion.id,
            reason=cautious_reason,
        )

    old_date = matter.next_hearing_on
    matter.next_hearing_on = new_date
    matter.next_hearing_source = source_value
    matter.next_hearing_source_ref_type = source_ref_type
    matter.next_hearing_source_ref_id = source_ref_id
    matter.next_hearing_updated_by_membership_id = actor_membership_id
    matter.next_hearing_updated_at = datetime.now(UTC)
    matter.next_hearing_manual_lock = (
        manual_lock if is_manual or force else matter.next_hearing_manual_lock
    )
    session.add(matter)
    history = MatterNextHearingHistory(
        company_id=matter.company_id,
        matter_id=matter.id,
        old_date=old_date,
        new_date=new_date,
        source=source_value,
        source_ref_type=source_ref_type,
        source_ref_id=source_ref_id,
        changed_by_membership_id=actor_membership_id,
        change_reason=reason,
        manual_lock=matter.next_hearing_manual_lock,
    )
    session.add(history)
    session.flush()
    materialized_hearing = existing_hearing
    if matter.status != MatterStatus.DISPOSED:
        if materialized_hearing is None:
            materialized_hearing = _ensure_hearing_row_for_next_hearing(
                session,
                matter=matter,
                hearing_on=new_date,
                source=source_value,
                source_ref_type=source_ref_type,
                source_ref_id=source_ref_id,
                old_date=old_date,
            )
    _audit_next_hearing(
        session,
        context=context,
        company_id=matter.company_id,
        actor_membership_id=actor_membership_id,
        action="matter.next_hearing.updated",
        target_type="matter_next_hearing_history",
        target_id=history.id,
        matter_id=matter.id,
        metadata={
            "before": old_date.isoformat() if old_date else None,
            "after": new_date.isoformat(),
            "source": source_value,
            "source_ref_type": source_ref_type,
            "source_ref_id": source_ref_id,
            "manual_lock": matter.next_hearing_manual_lock,
            "materialized_hearing_id": materialized_hearing.id
            if materialized_hearing is not None
            else None,
        },
    )
    if (
        new_date >= today
        and new_date != old_date
        and matter.status != MatterStatus.DISPOSED
    ):
        _queue_client_next_hearing_notifications(
            session,
            matter=matter,
            old_date=old_date,
            new_date=new_date,
            source=source_value,
            actor_membership_id=actor_membership_id,
            context=context,
        )
    return NextHearingApplyResult(applied=True, reason="updated")


def build_client_next_hearing_email(
    *,
    matter: Matter,
    company_name: str,
    new_date: date,
) -> tuple[str, str]:
    """Build the standardized client email subject and plaintext body (BUG-110)."""
    case_name = (matter.title or "").strip() or matter.matter_code
    case_number = (matter.case_number or "").strip() or matter.matter_code
    court = (matter.court_name or "").strip() or "To be notified"
    formatted_date = format_display_date(new_date)
    firm_name = (company_name or "").strip() or "CaseOps"
    subject = f"Update on {case_name} – Next Hearing Date"
    body = (
        "Dear Client,\n\n"
        "We would like to inform you that the next hearing in your matter has been scheduled.\n\n"
        "Case Details:\n"
        f"Case Name: {case_name}\n"
        f"Case Number: {case_number}\n"
        f"Court: {court}\n"
        f"Next Hearing Date: {formatted_date}\n\n"
        "We will keep you updated on any further developments in your matter.\n"
        "If you have any questions or require clarification, please feel free to contact us.\n\n"
        "Regards,\n"
        f"{firm_name}"
    )
    return subject, body


def build_client_next_hearing_email_html(
    *,
    matter: Matter,
    company_name: str,
    new_date: date,
    subject: str,
) -> str:
    """Build branded HTML for automatic client next-hearing notifications."""
    from caseops_api.services.email_branding import render_branded_email_html
    from caseops_api.services.notification_links import build_public_action_url

    case_name = (matter.title or "").strip() or matter.matter_code
    case_number = (matter.case_number or "").strip() or matter.matter_code
    court = (matter.court_name or "").strip() or "To be notified"
    formatted_date = format_display_date(new_date)
    firm_name = (company_name or "").strip() or "CaseOps"
    portal_url = build_public_action_url(f"/portal/matters/{matter.id}")

    return render_branded_email_html(
        subject=subject,
        badge="Hearing Scheduled",
        tone="brand",
        heading=f"Next hearing scheduled for {formatted_date}",
        paragraphs=[
            "Dear Client,",
            "We would like to inform you that the next hearing in your matter has been scheduled.",
            (
                "We will keep you updated on any further developments. "
                "Please reach out if you have any questions."
            ),
        ],
        details=[
            ("Case Name", case_name),
            ("Case Number", case_number),
            ("Court", court),
            ("Next Hearing Date", formatted_date),
        ],
        action_url=portal_url,
        action_label="View Matter in Client Portal",
        company_name=firm_name,
        show_mobile_hint=False,
    )


def _dispatch_pending_client_next_hearing_emails(session: Session) -> None:
    pending = session.info.pop(_PENDING_CLIENT_EMAILS_KEY, None)
    if not pending:
        return
    if paid_providers_blocked_for_request():
        return
    settings = get_settings()
    if not (settings.sendgrid_api_key and settings.sendgrid_sender_email):
        return

    from caseops_api.services import sendgrid_transport

    bind = session.get_bind()
    for item in pending:
        comm_id = item["communication_id"]
        to_email = item["to_email"]
        recipient_name = item["recipient_name"]
        subject = item["subject"]
        body_text = item["body_text"]
        body_html = item.get("body_html")
        matter_id = item["matter_id"]
        try:
            from caseops_api.services.email_branding import call_with_supported_kwargs

            ok, msg_id, err = call_with_supported_kwargs(
                sendgrid_transport._send_via_sendgrid,
                to_email=to_email,
                recipient_name=recipient_name,
                subject=subject,
                body_text=body_text,
                body_html=body_html if isinstance(body_html, str) else None,
                custom_args={
                    "communication_id": comm_id,
                    "matter_id": matter_id,
                    "event": "next_hearing_auto_notification",
                },
            )
        except Exception as exc:  # noqa: BLE001
            logger.warning(
                "Next-hearing automatic client email dispatch failed",
                extra={"communication_id": comm_id, "matter_id": matter_id},
                exc_info=True,
            )
            ok, msg_id, err = False, None, str(exc)[:240]

        if bind is None:
            continue
        try:
            with Session(bind) as update_session:
                comm = update_session.get(Communication, comm_id)
                if comm is not None:
                    meta = dict(comm.metadata_json or {})
                    if ok:
                        comm.status = CommunicationStatus.SENT
                        comm.external_message_id = msg_id
                        meta["dispatched_at"] = datetime.now(UTC).isoformat()
                    else:
                        comm.status = CommunicationStatus.FAILED
                        meta["dispatch_error"] = (err or "delivery_failed")[:240]
                    comm.metadata_json = meta
                    update_session.add(comm)
                    update_session.commit()
        except Exception:  # noqa: BLE001
            logger.warning(
                "Failed to persist post-commit status for next-hearing client email",
                extra={"communication_id": comm_id, "matter_id": matter_id},
                exc_info=True,
            )


def _clear_pending_client_next_hearing_emails(session: Session) -> None:
    session.info.pop(_PENDING_CLIENT_EMAILS_KEY, None)


def _ensure_client_email_session_hooks(session: Session) -> None:
    if session.info.get(_EMAIL_HOOKS_ATTACHED_KEY):
        return
    event.listen(session, "after_commit", _dispatch_pending_client_next_hearing_emails)
    event.listen(session, "after_rollback", _clear_pending_client_next_hearing_emails)
    session.info[_EMAIL_HOOKS_ATTACHED_KEY] = True


def _queue_client_next_hearing_notifications(
    session: Session,
    *,
    matter: Matter,
    old_date: date | None,
    new_date: date,
    source: str,
    actor_membership_id: str | None,
    context: SessionContext | None,
) -> list[Communication]:
    clients = list(
        session.scalars(
            select(Client)
            .join(MatterClientAssignment, MatterClientAssignment.client_id == Client.id)
            .where(
                MatterClientAssignment.matter_id == matter.id,
                Client.company_id == matter.company_id,
                Client.is_active.is_(True),
                Client.primary_contact_email.is_not(None),
            )
            .order_by(
                MatterClientAssignment.is_primary.desc(),
                MatterClientAssignment.created_at.asc(),
                Client.id.asc(),
            )
        )
    )
    if not clients:
        return []

    company = session.get(Company, matter.company_id)
    company_name = company.name if company is not None else "CaseOps"
    subject, body_text = build_client_next_hearing_email(
        matter=matter,
        company_name=company_name,
        new_date=new_date,
    )
    body_html = build_client_next_hearing_email_html(
        matter=matter,
        company_name=company_name,
        new_date=new_date,
        subject=subject,
    )

    queued: list[Communication] = []
    seen_emails: set[str] = set()
    for client in clients:
        raw_email = (client.primary_contact_email or "").strip()
        if not raw_email:
            continue
        try:
            validated_email = validate_email_address(raw_email, required=True)
        except ValueError:
            continue
        if not validated_email:
            continue
        lowered = validated_email.lower()
        if lowered in seen_emails:
            continue
        if is_suppressed(session, company_id=matter.company_id, recipient_email=lowered):
            continue
        seen_emails.add(lowered)

        recipient_name = (client.primary_contact_name or client.name or "").strip() or None
        comm = Communication(
            company_id=matter.company_id,
            matter_id=matter.id,
            client_id=client.id,
            direction=CommunicationDirection.OUTBOUND,
            channel=CommunicationChannel.EMAIL,
            subject=subject[:400],
            body=body_text,
            recipient_name=recipient_name,
            recipient_email=validated_email,
            status=CommunicationStatus.QUEUED,
            created_by_membership_id=actor_membership_id,
            metadata_json={
                "event": "next_hearing_auto_notification",
                "old_date": old_date.isoformat() if old_date else None,
                "new_date": new_date.isoformat(),
                "source": source,
            },
        )
        session.add(comm)
        session.flush()
        _audit_next_hearing(
            session,
            context=context,
            company_id=matter.company_id,
            actor_membership_id=actor_membership_id,
            action="matter.next_hearing.client_email_queued",
            target_type="communication",
            target_id=comm.id,
            matter_id=matter.id,
            metadata={
                "client_id": client.id,
                "recipient_email": validated_email,
                "before": old_date.isoformat() if old_date else None,
                "after": new_date.isoformat(),
                "source": source,
            },
        )
        _ensure_client_email_session_hooks(session)
        session.info.setdefault(_PENDING_CLIENT_EMAILS_KEY, []).append(
            {
                "communication_id": comm.id,
                "to_email": validated_email,
                "recipient_name": recipient_name,
                "subject": subject,
                "body_text": body_text,
                "body_html": body_html,
                "matter_id": matter.id,
            }
        )
        queued.append(comm)
    return queued


def clear_next_hearing(
    session: Session,
    *,
    matter: Matter,
    source: str | MatterNextHearingSource,
    actor_membership_id: str | None = None,
    context: SessionContext | None = None,
    source_ref_type: str | None = None,
    source_ref_id: str | None = None,
    reason: str | None = None,
    manual_lock: bool = False,
    respect_manual_lock: bool = False,
) -> NextHearingApplyResult:
    source_value = str(source.value if isinstance(source, MatterNextHearingSource) else source)
    if matter.next_hearing_on is None:
        return NextHearingApplyResult(applied=False, reason="unchanged")
    if respect_manual_lock and matter.next_hearing_manual_lock:
        return NextHearingApplyResult(applied=False, reason="manual_lock_conflict")

    old_date = matter.next_hearing_on
    matter.next_hearing_on = None
    matter.next_hearing_source = source_value
    matter.next_hearing_source_ref_type = source_ref_type
    matter.next_hearing_source_ref_id = source_ref_id
    matter.next_hearing_updated_by_membership_id = actor_membership_id
    matter.next_hearing_updated_at = datetime.now(UTC)
    matter.next_hearing_manual_lock = manual_lock
    session.add(matter)
    if source_value == "case_tracking" and old_date is not None:
        stale_tracked_rows = list(
            session.scalars(
                select(MatterHearing).where(
                    MatterHearing.company_id == matter.company_id,
                    MatterHearing.matter_id == matter.id,
                    MatterHearing.hearing_on == old_date,
                    MatterHearing.source == "case_tracking",
                    MatterHearing.status == MatterHearingStatus.SCHEDULED,
                )
            ).all()
        )
        for row in stale_tracked_rows:
            row.status = MatterHearingStatus.CANCELLED
            session.add(row)
    history = MatterNextHearingHistory(
        company_id=matter.company_id,
        matter_id=matter.id,
        old_date=old_date,
        new_date=None,
        source=source_value,
        source_ref_type=source_ref_type,
        source_ref_id=source_ref_id,
        changed_by_membership_id=actor_membership_id,
        change_reason=reason,
        manual_lock=matter.next_hearing_manual_lock,
    )
    session.add(history)
    session.flush()
    _audit_next_hearing(
        session,
        context=context,
        company_id=matter.company_id,
        actor_membership_id=actor_membership_id,
        action="matter.next_hearing.cleared",
        target_type="matter_next_hearing_history",
        target_id=history.id,
        matter_id=matter.id,
        metadata={
            "before": old_date.isoformat() if old_date else None,
            "after": None,
            "source": source_value,
            "source_ref_type": source_ref_type,
            "source_ref_id": source_ref_id,
            "manual_lock": matter.next_hearing_manual_lock,
        },
    )
    return NextHearingApplyResult(applied=True, reason="cleared")


def accept_next_hearing_suggestion(
    session: Session,
    *,
    matter: Matter,
    suggestion: MatterNextHearingSuggestion,
    context: SessionContext,
) -> NextHearingApplyResult:
    suggestion.status = MatterNextHearingSuggestionStatus.ACCEPTED
    suggestion.decided_by_membership_id = context.membership.id
    suggestion.decided_at = datetime.now(UTC)
    session.add(suggestion)
    return apply_next_hearing_update(
        session,
        matter=matter,
        new_date=suggestion.suggested_date,
        source=suggestion.source,
        actor_membership_id=context.membership.id,
        context=context,
        source_ref_type=suggestion.source_ref_type,
        source_ref_id=suggestion.source_ref_id,
        reason="accepted_suggestion",
        confidence_label=suggestion.confidence_label,
        force=True,
    )


def reject_next_hearing_suggestion(
    session: Session,
    *,
    matter: Matter,
    suggestion: MatterNextHearingSuggestion,
    context: SessionContext,
) -> None:
    suggestion.status = MatterNextHearingSuggestionStatus.REJECTED
    suggestion.decided_by_membership_id = context.membership.id
    suggestion.decided_at = datetime.now(UTC)
    session.add(suggestion)
    _audit_next_hearing(
        session,
        context=context,
        company_id=matter.company_id,
        actor_membership_id=context.membership.id,
        action="matter.next_hearing.suggestion.rejected",
        target_type="matter_next_hearing_suggestion",
        target_id=suggestion.id,
        matter_id=matter.id,
        metadata={
            "suggested_date": suggestion.suggested_date.isoformat(),
            "source": suggestion.source,
            "source_ref_type": suggestion.source_ref_type,
            "source_ref_id": suggestion.source_ref_id,
        },
    )


def decide_next_hearing_suggestion(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    suggestion_id: str,
    action: str,
) -> None:
    matter = _load_accessible_matter(session, context=context, matter_id=matter_id)
    suggestion = session.scalar(
        select(MatterNextHearingSuggestion).where(
            MatterNextHearingSuggestion.id == suggestion_id,
            MatterNextHearingSuggestion.matter_id == matter.id,
            MatterNextHearingSuggestion.company_id == context.company.id,
        )
    )
    if suggestion is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Next hearing suggestion not found.",
        )
    if action == "accept":
        matter = require_operational_matter(
            session,
            matter=matter,
            operation="accept a next-hearing suggestion",
        )
        suggestion = session.scalar(
            select(MatterNextHearingSuggestion)
            .where(
                MatterNextHearingSuggestion.id == suggestion_id,
                MatterNextHearingSuggestion.matter_id == matter.id,
                MatterNextHearingSuggestion.company_id == context.company.id,
            )
            .with_for_update(of=MatterNextHearingSuggestion)
            .execution_options(populate_existing=True)
        )
        assert suggestion is not None
        if suggestion.status != MatterNextHearingSuggestionStatus.PENDING:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Next hearing suggestion is already decided.",
            )
        accept_next_hearing_suggestion(
            session,
            matter=matter,
            suggestion=suggestion,
            context=context,
        )
    elif action == "reject":
        if suggestion.status != MatterNextHearingSuggestionStatus.PENDING:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Next hearing suggestion is already decided.",
            )
        reject_next_hearing_suggestion(
            session,
            matter=matter,
            suggestion=suggestion,
            context=context,
        )
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported next hearing suggestion action.",
        )
    session.commit()
