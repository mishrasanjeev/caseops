"""Automatic employee email notifications when a Matter task is assigned or reassigned (BUG-07).

Follows the canonical post-commit dispatch architecture from
``services.invoice_notifications``:
1. Resolve the assigned employee's registered email address and full name directly
   from ``CompanyMembership`` -> ``User`` (never requiring manual email entry).
2. Validate the address via ``validate_email_address`` and skip suppressed addresses
   via ``is_suppressed``.
3. Insert an outbound ``Communication(status=QUEUED)`` row and an ``AuditEvent`` in
   the same database transaction as the task creation / reassignment.
4. Dispatch via ``sendgrid_transport._send_via_sendgrid`` ONLY in an ``after_commit``
   hook (never holding DB locks during outbound HTTP I/O), honoring
   ``paid_providers_blocked_for_request()``.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Literal

from sqlalchemy import event, select
from sqlalchemy.orm import Session, joinedload

from caseops_api.core.automated_test_context import paid_providers_blocked_for_request
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    Communication,
    CommunicationChannel,
    CommunicationDirection,
    CommunicationStatus,
    Company,
    CompanyMembership,
    Matter,
    MatterTask,
    MatterTaskStatus,
)
from caseops_api.services.audit import record_audit, record_from_context
from caseops_api.services.display_dates import format_display_date
from caseops_api.services.email_suppression import is_suppressed
from caseops_api.services.field_validation import validate_email_address
from caseops_api.services.session_context import SessionContext

logger = logging.getLogger(__name__)

TaskNotificationEvent = Literal["task_assigned", "task_reassigned"]

_PENDING_TASK_EMAILS_KEY = "caseops_pending_task_assignment_emails"
_TASK_EMAIL_HOOKS_ATTACHED_KEY = "caseops_task_assignment_email_hooks_attached"
_CLOSED_TASK_STATUSES = frozenset(
    {
        MatterTaskStatus.COMPLETED.value,
        MatterTaskStatus.CANCELLED.value,
    }
)


def _public_app_base_url() -> str:
    settings = get_settings()
    raw = str(getattr(settings, "public_app_url", "https://caseops.ai") or "").strip()
    if not raw:
        return "https://caseops.ai"
    return raw.rstrip("/")


def build_task_assignment_email(
    *,
    event_type: TaskNotificationEvent,
    matter: Matter,
    task: MatterTask,
    assignee_name: str,
    company_name: str,
) -> tuple[str, str, str, str]:
    """Return ``(subject, body_text, view_task_url, view_case_url)``."""
    base_url = _public_app_base_url()
    view_task_url = f"{base_url}/app/matters/{matter.id}/tasks?task={task.id}"
    view_case_url = f"{base_url}/app/matters/{matter.id}"

    case_name = (matter.title or "").strip() or matter.matter_code
    task_name = (task.title or "").strip() or "Matter task"
    due_label = format_display_date(task.due_on) if task.due_on else "Not specified"
    priority_label = (task.priority or "medium").replace("_", " ").strip().capitalize()
    firm_name = (company_name or "").strip() or "CaseOps"
    display_assignee = (assignee_name or "").strip() or "Team Member"

    subject = "New Task Assigned"
    intro = (
        f"A task has been reassigned to you on {case_name}."
        if event_type == "task_reassigned"
        else f"A new task has been created and assigned to you on {case_name}."
    )
    lines = [
        f"Hello {display_assignee},",
        "",
        intro,
        "",
        "Task Details:",
        f"Task Name: {task_name}",
        f"Case Name: {case_name} ({matter.matter_code})",
        f"Due Date: {due_label}",
        f"Priority: {priority_label}",
        f"Assignee Name: {display_assignee}",
    ]
    if task.description and task.description.strip():
        lines.append(f"Details: {task.description.strip()[:600]}")
    lines.extend(
        [
            "",
            f"View Task: {view_task_url}",
            f"View Case: {view_case_url}",
            "",
            "Regards,",
            firm_name,
        ]
    )
    return subject, "\n".join(lines), view_task_url, view_case_url


def _dispatch_pending_task_emails(session: Session) -> None:
    pending = session.info.pop(_PENDING_TASK_EMAILS_KEY, None)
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
        comm_id = str(item["communication_id"])
        to_email = str(item["to_email"])
        recipient_name = item["recipient_name"]
        subject = str(item["subject"])
        body_text = str(item["body_text"])
        matter_id = str(item["matter_id"])
        task_id = str(item["task_id"])
        event_type = str(item["event_type"])
        try:
            ok, msg_id, err = sendgrid_transport._send_via_sendgrid(
                to_email=to_email,
                recipient_name=recipient_name,
                subject=subject,
                body_text=body_text,
                custom_args={
                    "communication_id": comm_id,
                    "matter_id": matter_id,
                    "task_id": task_id,
                    "event": event_type,
                },
            )
        except Exception as exc:  # noqa: BLE001
            logger.warning(
                "Automatic task assignment email dispatch failed",
                extra={"communication_id": comm_id, "task_id": task_id, "event": event_type},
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
                "Failed to persist post-commit status for task assignment email",
                extra={"communication_id": comm_id, "task_id": task_id},
                exc_info=True,
            )


def _discard_pending_task_emails(session: Session) -> None:
    session.info.pop(_PENDING_TASK_EMAILS_KEY, None)


def _ensure_task_email_session_hooks(session: Session) -> None:
    if session.info.get(_TASK_EMAIL_HOOKS_ATTACHED_KEY):
        return
    event.listen(session, "after_commit", _dispatch_pending_task_emails)
    event.listen(session, "after_rollback", _discard_pending_task_emails)
    session.info[_TASK_EMAIL_HOOKS_ATTACHED_KEY] = True


def _record_task_email_audit(
    session: Session,
    *,
    context: SessionContext | None,
    company_id: str,
    actor_membership_id: str | None,
    target_id: str,
    matter_id: str,
    metadata: dict[str, object],
) -> None:
    if context is not None:
        record_from_context(
            session,
            context,
            action="matter_task.assignment_email_queued",
            target_type="communication",
            target_id=target_id,
            matter_id=matter_id,
            metadata=metadata,
        )
        return
    record_audit(
        session,
        company_id=company_id,
        actor_type="system",
        actor_membership_id=actor_membership_id,
        action="matter_task.assignment_email_queued",
        target_type="communication",
        target_id=target_id,
        matter_id=matter_id,
        metadata=metadata,
    )


def queue_task_assignment_notification(
    session: Session,
    *,
    matter: Matter,
    task: MatterTask,
    assignee_membership_id: str | None,
    event_type: TaskNotificationEvent = "task_assigned",
    actor_membership_id: str | None = None,
    context: SessionContext | None = None,
) -> Communication | None:
    """Queue an automatic assignment email to the assigned employee's registered email.

    Must be called inside the same DB transaction as task creation or reassignment.
    Actual outbound SendGrid delivery happens in ``after_commit``.
    """
    if not assignee_membership_id:
        return None
    if str(task.status or "").lower() in _CLOSED_TASK_STATUSES:
        return None

    membership = session.scalar(
        select(CompanyMembership)
        .options(joinedload(CompanyMembership.user))
        .where(
            CompanyMembership.id == assignee_membership_id,
            CompanyMembership.company_id == matter.company_id,
            CompanyMembership.is_active.is_(True),
        )
    )
    if membership is None or membership.user is None or not membership.user.is_active:
        return None

    raw_email = (membership.user.email or "").strip()
    if not raw_email:
        return None
    try:
        validated_email = validate_email_address(raw_email, field_label="Assignee email")
    except ValueError:
        return None
    if not validated_email:
        return None

    if is_suppressed(session, company_id=matter.company_id, recipient_email=validated_email):
        return None

    company = session.get(Company, matter.company_id)
    company_name = company.name if company is not None else "CaseOps"
    assignee_name = (membership.user.full_name or "").strip() or validated_email

    subject, body_text, view_task_url, view_case_url = build_task_assignment_email(
        event_type=event_type,
        matter=matter,
        task=task,
        assignee_name=assignee_name,
        company_name=company_name,
    )

    comm = Communication(
        company_id=matter.company_id,
        matter_id=matter.id,
        direction=CommunicationDirection.OUTBOUND,
        channel=CommunicationChannel.EMAIL,
        subject=subject[:400],
        body=body_text,
        recipient_name=assignee_name[:255],
        recipient_email=validated_email,
        status=CommunicationStatus.QUEUED,
        created_by_membership_id=actor_membership_id,
        metadata_json={
            "event": event_type,
            "task_id": task.id,
            "task_title": task.title,
            "assignee_membership_id": membership.id,
            "assignee_name": assignee_name,
            "due_on": task.due_on.isoformat() if task.due_on else None,
            "priority": str(task.priority or ""),
            "organization_name": company_name,
            "view_task_url": view_task_url,
            "view_case_url": view_case_url,
        },
    )
    session.add(comm)
    session.flush()
    _record_task_email_audit(
        session,
        context=context,
        company_id=matter.company_id,
        actor_membership_id=actor_membership_id,
        target_id=comm.id,
        matter_id=matter.id,
        metadata={
            "event": event_type,
            "task_id": task.id,
            "assignee_membership_id": membership.id,
            "recipient_email": validated_email,
            "organization_name": company_name,
        },
    )
    _ensure_task_email_session_hooks(session)
    session.info.setdefault(_PENDING_TASK_EMAILS_KEY, []).append(
        {
            "communication_id": comm.id,
            "to_email": validated_email,
            "recipient_name": assignee_name,
            "subject": subject,
            "body_text": body_text,
            "matter_id": matter.id,
            "task_id": task.id,
            "event_type": event_type,
        }
    )
    return comm
