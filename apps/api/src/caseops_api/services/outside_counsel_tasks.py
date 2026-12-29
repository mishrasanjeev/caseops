"""Outside Counsel task assignment, staged deliverable uploads, and firm review workflow.

Implements Outside Counsel Enhancement §3–§8, §12, §13:
- Multi-task creation during External Portal Access invite or post-invite on a matter,
  with strict Can Upload permission guard when any task requires document upload.
- Staged multi-file draft uploads kept out of ``matter_attachments`` until counsel
  confirms Submit for Review, with magic-byte, size, quota, and ClamAV checks.
- Preview/download re-verifying active non-expired grant & counsel isolation on every call.
- Single-use pre-submission file replacement (``replace_count <= 1``) preserving full
  original-upload audit history and blocking overwrites/deletes after submission.
- Atomic Submit for Review with double-click idempotency guard, zero double-copying
  into ``MatterAttachment`` (updating existing rows in place across revisions & review
  verdicts), and non-document written-update submission support.
- Firm-side Approve, Request Changes, Reject (without silent deletion), Reassign,
  Cancel, submission filtering/search, and overdue notification dispatch.
"""

from __future__ import annotations

import logging
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import BinaryIO
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, joinedload

from caseops_api.db.models import (
    AuditActorType,
    AuditResult,
    Company,
    CompanyMembership,
    InAppNotification,
    InAppNotificationStatus,
    Matter,
    MatterActivity,
    MatterAttachment,
    MatterOutsideCounselAssignment,
    MatterPortalGrant,
    OutsideCounsel,
    OutsideCounselFileReviewStatus,
    OutsideCounselFileStage,
    OutsideCounselTask,
    OutsideCounselTaskFile,
    OutsideCounselTaskReferenceDoc,
    OutsideCounselTaskStatus,
    PortalUser,
)
from caseops_api.schemas.outside_counsel import (
    OutsideCounselOverdueCheckResponse,
    OutsideCounselSubmissionListResponse,
    OutsideCounselSubmissionRecord,
    OutsideCounselTaskCancelRequest,
    OutsideCounselTaskCreateRequest,
    OutsideCounselTaskFileRecord,
    OutsideCounselTaskListResponse,
    OutsideCounselTaskReassignRequest,
    OutsideCounselTaskRecord,
    OutsideCounselTaskReferenceDocRecord,
    OutsideCounselTaskReviewRequest,
)
from caseops_api.services.audit import record_audit, record_from_context
from caseops_api.services.capabilities import membership_has_capability
from caseops_api.services.display_dates import format_display_date
from caseops_api.services.document_storage import (
    delete_stored_document,
    persist_workspace_attachment,
    resolve_storage_path,
    sanitize_filename,
)
from caseops_api.services.field_validation import validate_meaningful_text
from caseops_api.services.file_security import verify_upload
from caseops_api.services.matter_access import assert_access
from caseops_api.services.matter_billing import linked_outside_counsel
from caseops_api.services.matter_document_removal import matter_document_was_removed
from caseops_api.services.matter_operational_guard import require_operational_matter
from caseops_api.services.matter_write_fence import (
    lock_matter_private_authority,
    require_read_only_upload_session,
)
from caseops_api.services.portal_mailer import send_oc_portal_notification_email
from caseops_api.services.portal_outside_counsel import (
    _assert_oc_grant,
    _grant_allows,
    _require_grant_permission,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.storage_governance import (
    StorageQuotaExceeded,
    assert_storage_quota_allows_upload,
)
from caseops_api.services.tenant_time import company_id_today, company_today
from caseops_api.services.virus_scan import reject_if_infected

logger = logging.getLogger(__name__)

OC_ACTIVE_TASK_STATUSES: frozenset[str] = frozenset(
    {
        OutsideCounselTaskStatus.PENDING.value,
        OutsideCounselTaskStatus.IN_PROGRESS.value,
        OutsideCounselTaskStatus.CHANGES_REQUESTED.value,
    }
)
OC_SUBMITTABLE_TASK_STATUSES: frozenset[str] = OC_ACTIVE_TASK_STATUSES
OC_FILE_RESPONSE_HEADERS: dict[str, str] = {
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
}


def _now() -> datetime:
    return datetime.now(UTC)


def _utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _counsel_status_label(task: OutsideCounselTask, *, has_staged_files: bool) -> str:
    st = str(task.status)
    if st == OutsideCounselTaskStatus.PENDING:
        return "Pending"
    if st == OutsideCounselTaskStatus.IN_PROGRESS:
        return "In Progress / Draft Submission" if has_staged_files else "In Progress"
    if st == OutsideCounselTaskStatus.SUBMITTED_FOR_REVIEW:
        return "Completed – Awaiting Firm Review"
    if st == OutsideCounselTaskStatus.CHANGES_REQUESTED:
        return "Changes Requested"
    if st == OutsideCounselTaskStatus.COMPLETED:
        return "Completed"
    if st == OutsideCounselTaskStatus.CANCELLED:
        return "Cancelled"
    if st == OutsideCounselTaskStatus.REASSIGNED:
        return "Reassigned"
    return st.replace("_", " ").title()


def _firm_status_label(task: OutsideCounselTask, *, has_staged_files: bool) -> str:
    st = str(task.status)
    if st == OutsideCounselTaskStatus.PENDING:
        return "Assigned / Pending"
    if st == OutsideCounselTaskStatus.IN_PROGRESS:
        return "Not yet submitted" if has_staged_files else "In Progress"
    if st == OutsideCounselTaskStatus.SUBMITTED_FOR_REVIEW:
        return "Submitted for Review"
    if st == OutsideCounselTaskStatus.CHANGES_REQUESTED:
        return "Changes Requested"
    if st == OutsideCounselTaskStatus.COMPLETED:
        return "Completed / Approved"
    if st == OutsideCounselTaskStatus.CANCELLED:
        return "Cancelled"
    if st == OutsideCounselTaskStatus.REASSIGNED:
        return "Reassigned"
    return st.replace("_", " ").title()


def _emit_in_app_notification(
    session: Session,
    *,
    company_id: str,
    recipient_membership_id: str | None,
    event_type: str,
    source_type: str,
    source_id: str,
    matter_id: str | None,
    title: str,
    body: str,
    metadata: dict[str, object] | None = None,
) -> bool:
    if not recipient_membership_id:
        return False
    active_member = session.scalar(
        select(CompanyMembership.id).where(
            CompanyMembership.id == recipient_membership_id,
            CompanyMembership.company_id == company_id,
            CompanyMembership.is_active.is_(True),
        )
    )
    if active_member is None:
        return False
    existing = session.scalar(
        select(InAppNotification.id).where(
            InAppNotification.recipient_membership_id == recipient_membership_id,
            InAppNotification.event_type == event_type,
            InAppNotification.source_type == source_type,
            InAppNotification.source_id == source_id,
        )
    )
    if existing is not None:
        return False
    enriched_metadata = dict(metadata) if metadata else {}
    if not enriched_metadata.get("action_path"):
        enriched_metadata["action_path"] = (
            f"/app/matters/{matter_id}/outside-counsel" if matter_id else "/app/outside-counsel"
        )
    session.add(
        InAppNotification(
            company_id=company_id,
            recipient_membership_id=recipient_membership_id,
            event_type=event_type,
            source_type=source_type,
            source_id=source_id,
            matter_id=matter_id,
            title=title[:255],
            body=body,
            status=InAppNotificationStatus.UNREAD,
            metadata_json=enriched_metadata,
        )
    )
    return True


def _serialize_task_files(
    files: list[OutsideCounselTaskFile],
    *,
    reviewer_names: dict[str, str],
    include_staged: bool,
) -> list[OutsideCounselTaskFileRecord]:
    serialized: list[OutsideCounselTaskFileRecord] = []
    for item in files:
        if not include_staged and item.stage_status in {
            OutsideCounselFileStage.STAGED,
            OutsideCounselFileStage.REPLACED,
        }:
            continue
        can_replace = (
            item.stage_status == OutsideCounselFileStage.STAGED
            and item.replace_count < 1
            and item.replaced_from_file_id is None
        )
        serialized.append(
            OutsideCounselTaskFileRecord(
                id=item.id,
                task_id=item.task_id,
                portal_user_id=item.portal_user_id,
                submission_version=item.submission_version,
                original_filename=item.original_filename,
                content_type=item.content_type,
                size_bytes=item.size_bytes,
                sha256_hex=item.sha256_hex,
                stage_status=item.stage_status,  # type: ignore[arg-type]
                replace_count=item.replace_count,
                can_replace=can_replace,
                replaced_from_file_id=item.replaced_from_file_id,
                replaced_at=item.replaced_at,
                submitted_at=item.submitted_at,
                matter_attachment_id=(
                    None
                    if matter_document_was_removed(item, item.matter_attachment_id)
                    else item.matter_attachment_id
                ),
                review_status=item.review_status,  # type: ignore[arg-type]
                review_comment=item.review_comment,
                reviewed_by_membership_id=item.reviewed_by_membership_id,
                reviewed_by_name=reviewer_names.get(item.reviewed_by_membership_id or ""),
                reviewed_at=item.reviewed_at,
                created_at=item.created_at,
                updated_at=item.updated_at,
            )
        )
    return serialized


def serialize_oc_tasks(
    session: Session,
    *,
    tasks: list[OutsideCounselTask],
    today: date,
    include_staged_files: bool,
) -> list[OutsideCounselTaskRecord]:
    if not tasks:
        return []
    task_ids = [t.id for t in tasks]
    matter_ids = list({t.matter_id for t in tasks})
    portal_user_ids = list({t.portal_user_id for t in tasks})
    counsel_ids = list({t.outside_counsel_id for t in tasks if t.outside_counsel_id})
    membership_ids: set[str] = set()
    for t in tasks:
        if t.internal_contact_membership_id:
            membership_ids.add(t.internal_contact_membership_id)
        if t.reviewed_by_membership_id:
            membership_ids.add(t.reviewed_by_membership_id)

    matters_map = {
        m.id: m for m in session.scalars(select(Matter).where(Matter.id.in_(matter_ids)))
    }
    portal_users_map = {
        u.id: u
        for u in session.scalars(select(PortalUser).where(PortalUser.id.in_(portal_user_ids)))
    }
    counsels_map = (
        {
            c.id: c
            for c in session.scalars(
                select(OutsideCounsel).where(OutsideCounsel.id.in_(counsel_ids))
            )
        }
        if counsel_ids
        else {}
    )

    ref_rows = list(
        session.scalars(
            select(OutsideCounselTaskReferenceDoc).where(
                OutsideCounselTaskReferenceDoc.task_id.in_(task_ids)
            )
        )
    )
    ref_att_ids = list({r.matter_attachment_id for r in ref_rows if r.matter_attachment_id})
    ref_atts_map = (
        {
            a.id: a
            for a in session.scalars(
                select(MatterAttachment).where(MatterAttachment.id.in_(ref_att_ids))
            )
        }
        if ref_att_ids
        else {}
    )
    refs_by_task: dict[str, list[OutsideCounselTaskReferenceDocRecord]] = defaultdict(list)
    for ref in ref_rows:
        att = ref_atts_map.get(ref.matter_attachment_id or "")
        if att is None:
            continue
        refs_by_task[ref.task_id].append(
            OutsideCounselTaskReferenceDocRecord(
                id=ref.id,
                matter_attachment_id=att.id,
                original_filename=att.original_filename,
                content_type=att.content_type,
                size_bytes=att.size_bytes,
            )
        )

    file_rows = list(
        session.scalars(
            select(OutsideCounselTaskFile)
            .where(OutsideCounselTaskFile.task_id.in_(task_ids))
            .order_by(OutsideCounselTaskFile.created_at.asc())
        )
    )
    for f in file_rows:
        if f.reviewed_by_membership_id:
            membership_ids.add(f.reviewed_by_membership_id)
    files_by_task: dict[str, list[OutsideCounselTaskFile]] = defaultdict(list)
    for f in file_rows:
        files_by_task[f.task_id].append(f)

    member_names: dict[str, str] = {}
    if membership_ids:
        members = session.scalars(
            select(CompanyMembership)
            .options(joinedload(CompanyMembership.user))
            .where(CompanyMembership.id.in_(list(membership_ids)))
        )
        for member in members:
            if member.user is not None:
                member_names[member.id] = member.user.full_name

    results: list[OutsideCounselTaskRecord] = []
    for task in tasks:
        matter = matters_map.get(task.matter_id)
        portal_user = portal_users_map.get(task.portal_user_id)
        counsel = counsels_map.get(task.outside_counsel_id or "")
        raw_files = files_by_task.get(task.id, [])
        has_staged = any(f.stage_status == OutsideCounselFileStage.STAGED for f in raw_files)
        is_overdue = (
            task.due_on is not None
            and task.due_on < today
            and str(task.status) in OC_ACTIVE_TASK_STATUSES
        )
        results.append(
            OutsideCounselTaskRecord(
                id=task.id,
                company_id=task.company_id,
                matter_id=task.matter_id,
                matter_title=matter.title if matter else None,
                matter_code=matter.matter_code if matter else None,
                assignment_id=task.assignment_id,
                outside_counsel_id=task.outside_counsel_id,
                counsel_name=(
                    counsel.name
                    if counsel is not None
                    else (portal_user.full_name if portal_user is not None else None)
                ),
                portal_user_id=task.portal_user_id,
                portal_user_name=portal_user.full_name if portal_user else None,
                portal_user_email=portal_user.email if portal_user else None,
                internal_contact_membership_id=task.internal_contact_membership_id,
                internal_contact_name=member_names.get(task.internal_contact_membership_id or ""),
                created_by_membership_id=task.created_by_membership_id,
                title=task.title,
                instructions=task.instructions,
                expected_deliverables=list(task.expected_deliverables_json or []),
                priority=task.priority,  # type: ignore[arg-type]
                assigned_on=task.assigned_on,
                due_on=task.due_on,
                requires_document=task.requires_document,
                status=task.status,  # type: ignore[arg-type]
                is_overdue=is_overdue,
                counsel_status_label=_counsel_status_label(task, has_staged_files=has_staged),
                firm_status_label=_firm_status_label(task, has_staged_files=has_staged),
                completion_note=task.completion_note,
                review_comment=task.review_comment,
                reviewed_by_membership_id=task.reviewed_by_membership_id,
                reviewed_by_name=member_names.get(task.reviewed_by_membership_id or ""),
                reviewed_at=task.reviewed_at,
                submitted_at=task.submitted_at,
                submission_version=task.submission_version,
                reassigned_from_portal_user_id=task.reassigned_from_portal_user_id,
                reference_documents=refs_by_task.get(task.id, []),
                files=_serialize_task_files(
                    raw_files,
                    reviewer_names=member_names,
                    include_staged=include_staged_files,
                ),
                created_at=task.created_at,
                updated_at=task.updated_at,
            )
        )
    return results


def _validate_reference_attachments(
    session: Session,
    *,
    matter_id: str,
    attachment_ids: list[str],
) -> list[str]:
    unique_ids = list(
        dict.fromkeys(item.strip() for item in attachment_ids if item and item.strip())
    )
    if not unique_ids:
        return []
    valid_ids = set(
        session.scalars(
            select(MatterAttachment.id).where(
                MatterAttachment.matter_id == matter_id,
                MatterAttachment.id.in_(unique_ids),
            )
        )
    )
    if len(valid_ids) != len(unique_ids):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="One or more reference documents do not belong to the selected matter.",
        )
    return unique_ids


def _validate_internal_contact(
    session: Session,
    *,
    company_id: str,
    membership_id: str | None,
) -> str | None:
    if not membership_id:
        return None
    found = session.scalar(
        select(CompanyMembership.id).where(
            CompanyMembership.id == membership_id,
            CompanyMembership.company_id == company_id,
            CompanyMembership.is_active.is_(True),
        )
    )
    if found is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Selected internal contact is not an active member of this firm.",
        )
    return found


def create_oc_tasks_for_grant(
    session: Session,
    *,
    context: SessionContext,
    portal_user: PortalUser,
    matter_id: str,
    can_upload: bool,
    tasks_input: list[dict],
) -> list[OutsideCounselTaskRecord]:
    """Create one or more tasks for an outside counsel portal grant (during invite or later)."""
    if not tasks_input:
        return []

    if any(bool(item.get("requires_document", True)) for item in tasks_input) and not can_upload:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                "Cannot assign a task that requires a document upload while 'Can upload' "
                "permission is disabled."
            ),
        )

    matter = session.scalar(
        select(Matter).where(Matter.id == matter_id, Matter.company_id == context.company.id)
    )
    if matter is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
    assert_access(session, context=context, matter=matter)
    matter = require_operational_matter(
        session, matter=matter, operation="assign outside counsel tasks"
    )

    counsel = linked_outside_counsel(
        session,
        company_id=context.company.id,
        matter_id=matter.id,
        email=portal_user.email,
    )
    assignment = (
        session.scalar(
            select(MatterOutsideCounselAssignment).where(
                MatterOutsideCounselAssignment.company_id == context.company.id,
                MatterOutsideCounselAssignment.matter_id == matter.id,
                MatterOutsideCounselAssignment.counsel_id == counsel.id,
            )
        )
        if counsel is not None
        else None
    )

    today = company_today(context.company)
    created: list[OutsideCounselTask] = []
    for raw in tasks_input:
        title = validate_meaningful_text(
            str(raw.get("title") or ""),
            field_label="Task title",
            required=True,
            min_length=2,
            max_length=255,
        )
        assert title is not None
        assigned_on = raw.get("assigned_on") or today
        due_on = raw.get("due_on")
        if due_on is not None and due_on < assigned_on:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Due date cannot be earlier than the assigned date.",
            )
        internal_contact_id = _validate_internal_contact(
            session,
            company_id=context.company.id,
            membership_id=raw.get("internal_contact_membership_id"),
        )
        if internal_contact_id is None:
            internal_contact_id = matter.responsible_lawyer_membership_id or context.membership.id
        ref_ids = _validate_reference_attachments(
            session,
            matter_id=matter.id,
            attachment_ids=list(raw.get("reference_document_ids") or []),
        )
        deliverables = [
            str(item).strip()
            for item in (raw.get("expected_deliverables") or [])
            if str(item).strip()
        ]
        instructions_raw = raw.get("instructions")
        instructions = str(instructions_raw).strip() if instructions_raw else None
        task = OutsideCounselTask(
            id=str(uuid4()),
            company_id=context.company.id,
            matter_id=matter.id,
            assignment_id=assignment.id if assignment is not None else None,
            outside_counsel_id=counsel.id if counsel is not None else None,
            portal_user_id=portal_user.id,
            internal_contact_membership_id=internal_contact_id,
            created_by_membership_id=context.membership.id,
            title=title,
            instructions=instructions,
            expected_deliverables_json=deliverables or None,
            priority=str(raw.get("priority") or "normal"),
            assigned_on=assigned_on,
            due_on=due_on,
            requires_document=bool(raw.get("requires_document", True)),
            status=OutsideCounselTaskStatus.PENDING,
            submission_version=0,
        )
        session.add(task)
        session.flush()
        for att_id in ref_ids:
            session.add(
                OutsideCounselTaskReferenceDoc(
                    company_id=context.company.id,
                    task_id=task.id,
                    matter_attachment_id=att_id,
                )
            )
        session.add(
            MatterActivity(
                matter_id=matter.id,
                actor_membership_id=context.membership.id,
                event_type="oc_task_assigned",
                title=f"Outside counsel task assigned: {task.title}",
                detail=f"Assigned to {portal_user.full_name} ({portal_user.email}).",
            )
        )
        _emit_in_app_notification(
            session,
            company_id=context.company.id,
            recipient_membership_id=internal_contact_id,
            event_type="oc_task_assigned",
            source_type="outside_counsel_task",
            source_id=task.id,
            matter_id=matter.id,
            title=f"Task assigned to outside counsel: {task.title}",
            body=(
                f"{task.title} on {matter.matter_code} ({matter.title}) was assigned to "
                f"{portal_user.full_name}."
            ),
            metadata={"task_id": task.id, "portal_user_id": portal_user.id},
        )
        record_from_context(
            session,
            context,
            action="outside_counsel.task.assigned",
            target_type="outside_counsel_task",
            target_id=task.id,
            matter_id=matter.id,
            metadata={
                "portal_user_id": portal_user.id,
                "outside_counsel_id": task.outside_counsel_id,
                "priority": task.priority,
                "requires_document": task.requires_document,
                "reference_doc_count": len(ref_ids),
            },
            commit=False,
        )
        created.append(task)
    session.commit()

    # Best-effort email notification to outside counsel after commit (no DB lock across I/O).
    task_summary = "\n".join(
        f"- {t.title} (Priority: {t.priority.capitalize()}"
        + (f", Due: {format_display_date(t.due_on)}" if t.due_on else "")
        + ")"
        for t in created
    )
    from caseops_api.services.notification_links import build_public_action_url

    send_oc_portal_notification_email(
        to_email=portal_user.email,
        recipient_name=portal_user.full_name,
        subject=f"New task(s) assigned on {matter.title}",
        body_text=(
            f"Hi {portal_user.full_name},\n\n"
            f"{context.company.name} has assigned new task(s) on {matter.matter_code} "
            f"({matter.title}):\n\n{task_summary}\n\n"
            "Sign in to your outside-counsel portal to view instructions and "
            "upload deliverables.\n\n"
            "— CaseOps"
        ),
        action_url=build_public_action_url(f"/portal/oc/matters/{matter.id}"),
    )

    return serialize_oc_tasks(
        session, tasks=created, today=today, include_staged_files=False
    )


def create_firm_oc_task(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    payload: OutsideCounselTaskCreateRequest,
) -> OutsideCounselTaskRecord:
    """Firm creates an additional OC task for an existing portal grant on a matter."""
    if not membership_has_capability(session, context.membership, "outside_counsel:manage"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Assigning outside counsel tasks requires outside_counsel:manage.",
        )
    portal_user = session.scalar(
        select(PortalUser).where(
            PortalUser.id == payload.portal_user_id,
            PortalUser.company_id == context.company.id,
            PortalUser.role == "outside_counsel",
            PortalUser.is_active.is_(True),
        )
    )
    if portal_user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Outside counsel portal account not found.",
        )
    now = _now()
    grant = session.scalar(
        select(MatterPortalGrant).where(
            MatterPortalGrant.company_id == context.company.id,
            MatterPortalGrant.portal_user_id == portal_user.id,
            MatterPortalGrant.matter_id == matter_id,
            MatterPortalGrant.role == "outside_counsel",
            MatterPortalGrant.revoked_at.is_(None),
            or_(
                MatterPortalGrant.expires_at.is_(None),
                MatterPortalGrant.expires_at > now,
            ),
        )
    )
    if grant is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="This outside counsel does not have an active portal grant on the matter.",
        )
    can_upload = _grant_allows(grant, "can_upload")
    created = create_oc_tasks_for_grant(
        session,
        context=context,
        portal_user=portal_user,
        matter_id=matter_id,
        can_upload=can_upload,
        tasks_input=[payload.model_dump()],
    )
    return created[0]


# ---------- Outside Counsel Portal side ----------


def list_portal_oc_tasks(
    session: Session,
    *,
    portal_user: PortalUser,
    matter_id: str,
) -> OutsideCounselTaskListResponse:
    matter, grant = _assert_oc_grant(session, portal_user=portal_user, matter_id=matter_id)
    tasks = list(
        session.scalars(
            select(OutsideCounselTask)
            .where(
                OutsideCounselTask.company_id == portal_user.company_id,
                OutsideCounselTask.matter_id == matter.id,
                OutsideCounselTask.portal_user_id == portal_user.id,
            )
            .order_by(OutsideCounselTask.created_at.asc())
        )
    )
    today = company_id_today(session, portal_user.company_id)
    return OutsideCounselTaskListResponse(
        tasks=serialize_oc_tasks(session, tasks=tasks, today=today, include_staged_files=True),
        permissions={
            "can_upload": _grant_allows(grant, "can_upload"),
            "can_reply": _grant_allows(grant, "can_reply"),
            "can_invoice": _grant_allows(grant, "can_invoice"),
        },
    )


def _get_portal_owned_task(
    session: Session,
    *,
    portal_user: PortalUser,
    matter_id: str,
    task_id: str,
    lock_for_update: bool = False,
) -> tuple[Matter, MatterPortalGrant, OutsideCounselTask]:
    matter, grant = _assert_oc_grant(session, portal_user=portal_user, matter_id=matter_id)
    stmt = select(OutsideCounselTask).where(
        OutsideCounselTask.id == task_id,
        OutsideCounselTask.company_id == portal_user.company_id,
        OutsideCounselTask.matter_id == matter.id,
        OutsideCounselTask.portal_user_id == portal_user.id,
    )
    if lock_for_update:
        stmt = stmt.with_for_update()
    task = session.scalar(stmt)
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")
    return matter, grant, task


def portal_start_oc_task(
    session: Session,
    *,
    portal_user: PortalUser,
    matter_id: str,
    task_id: str,
    request_ip: str | None = None,
) -> OutsideCounselTaskRecord:
    matter, _grant, task = _get_portal_owned_task(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
        task_id=task_id,
        lock_for_update=True,
    )
    require_operational_matter(session, matter=matter, operation="start an outside counsel task")
    if task.status == OutsideCounselTaskStatus.IN_PROGRESS:
        today = company_id_today(session, portal_user.company_id)
        return serialize_oc_tasks(session, tasks=[task], today=today, include_staged_files=True)[0]
    if task.status != OutsideCounselTaskStatus.PENDING:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only pending tasks can be moved to In Progress.",
        )
    task.status = OutsideCounselTaskStatus.IN_PROGRESS
    session.add(task)
    record_audit(
        session,
        company_id=portal_user.company_id,
        actor_type=AuditActorType.SYSTEM,
        actor_label=f"portal:{portal_user.email}",
        action="outside_counsel.task.started",
        target_type="outside_counsel_task",
        target_id=task.id,
        matter_id=matter.id,
        result=AuditResult.SUCCESS,
        metadata={"portal_user_id": portal_user.id},
        ip=request_ip,
        commit=False,
    )
    session.commit()
    today = company_id_today(session, portal_user.company_id)
    return serialize_oc_tasks(session, tasks=[task], today=today, include_staged_files=True)[0]


def portal_update_oc_task_status(
    session: Session,
    *,
    portal_user: PortalUser,
    matter_id: str,
    task_id: str,
    requested_status: str,
    request_ip: str | None = None,
) -> OutsideCounselTaskRecord:
    """Guardrail endpoint: counsel can ONLY start work, NEVER mark Completed directly."""
    _get_portal_owned_task(session, portal_user=portal_user, matter_id=matter_id, task_id=task_id)
    normalized = (requested_status or "").strip().lower()
    if normalized == OutsideCounselTaskStatus.COMPLETED:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "Outside counsel cannot mark a task completed directly. "
                "Upload deliverables and submit for firm review instead."
            ),
        )
    if normalized != OutsideCounselTaskStatus.IN_PROGRESS:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Outside counsel may only move a pending task to In Progress.",
        )
    return portal_start_oc_task(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
        task_id=task_id,
        request_ip=request_ip,
    )


def portal_download_reference_document(
    session: Session,
    *,
    portal_user: PortalUser,
    matter_id: str,
    task_id: str,
    attachment_id: str,
    request_ip: str | None = None,
) -> tuple[MatterAttachment, Path]:
    """Re-verify active grant + task ownership + explicit reference-doc share on every download."""
    matter, _grant, task = _get_portal_owned_task(
        session, portal_user=portal_user, matter_id=matter_id, task_id=task_id
    )
    ref = session.scalar(
        select(OutsideCounselTaskReferenceDoc).where(
            OutsideCounselTaskReferenceDoc.company_id == portal_user.company_id,
            OutsideCounselTaskReferenceDoc.task_id == task.id,
            OutsideCounselTaskReferenceDoc.matter_attachment_id == attachment_id,
        )
    )
    if ref is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Reference document not found.",
        )
    att = session.scalar(
        select(MatterAttachment).where(
            MatterAttachment.id == attachment_id,
            MatterAttachment.matter_id == matter.id,
        )
    )
    if att is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Reference document not found.",
        )
    path = resolve_storage_path(att.storage_key)
    if not path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Reference document file is no longer available.",
        )
    record_audit(
        session,
        company_id=portal_user.company_id,
        actor_type=AuditActorType.SYSTEM,
        actor_label=f"portal:{portal_user.email}",
        action="outside_counsel.reference_doc.downloaded",
        target_type="matter_attachment",
        target_id=att.id,
        matter_id=matter.id,
        result=AuditResult.SUCCESS,
        metadata={"task_id": task.id, "portal_user_id": portal_user.id},
        ip=request_ip,
        commit=True,
    )
    return att, path


def _admit_portal_task_file_write(
    session: Session,
    *,
    company_id: str,
    portal_user_id: str,
    matter_id: str,
    task_id: str,
    session_cutoff: datetime | None,
) -> tuple[PortalUser, Matter, OutsideCounselTask]:
    with session.no_autoflush:
        lock_matter_private_authority(session, company_id=company_id)
        company = session.get(Company, company_id)
        if company is None or not company.is_active:
            raise HTTPException(status_code=403, detail="The workspace is no longer active.")
        now = _now()
        grant = session.scalar(
            select(MatterPortalGrant)
            .where(
                MatterPortalGrant.company_id == company_id,
                MatterPortalGrant.portal_user_id == portal_user_id,
                MatterPortalGrant.matter_id == matter_id,
                MatterPortalGrant.role == "outside_counsel",
                MatterPortalGrant.revoked_at.is_(None),
            )
            .with_for_update(of=MatterPortalGrant, key_share=True)
            .execution_options(populate_existing=True)
        )
        if grant is None:
            raise HTTPException(status_code=404, detail="Matter not found.")
        if grant.expires_at is not None and _utc(grant.expires_at) <= now:
            raise HTTPException(status_code=404, detail="Matter not found.")
        user = session.scalar(
            select(PortalUser)
            .where(PortalUser.id == portal_user_id, PortalUser.company_id == company_id)
            .with_for_update(of=PortalUser, key_share=True)
            .execution_options(populate_existing=True)
        )
        if user is None or not user.is_active:
            raise HTTPException(status_code=401, detail="Portal user is no longer active.")
        if _utc(user.sessions_valid_after) != _utc(session_cutoff):
            raise HTTPException(
                status_code=401, detail="Portal session was revoked. Sign in again."
            )
        if user.role != "outside_counsel":
            raise HTTPException(status_code=404, detail="Matter not found.")
        _require_grant_permission(grant, "can_upload")
        matter = session.get(Matter, matter_id)
        if matter is None or matter.company_id != company_id:
            raise HTTPException(status_code=404, detail="Matter not found.")
        matter = require_operational_matter(
            session, matter=matter, operation="upload task deliverable"
        )
        task = session.scalar(
            select(OutsideCounselTask)
            .where(
                OutsideCounselTask.id == task_id,
                OutsideCounselTask.company_id == company_id,
                OutsideCounselTask.matter_id == matter_id,
                OutsideCounselTask.portal_user_id == portal_user_id,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if task is None:
            raise HTTPException(status_code=404, detail="Task not found.")
        if str(task.status) not in OC_SUBMITTABLE_TASK_STATUSES:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This task is not open for deliverable uploads.",
            )
    return user, matter, task


def portal_upload_task_file(
    session: Session,
    *,
    portal_user: PortalUser,
    matter_id: str,
    task_id: str,
    filename: str,
    content_type: str | None,
    stream: BinaryIO,
    request_ip: str | None = None,
) -> OutsideCounselTaskFileRecord:
    """Upload a draft deliverable file to a task (staged; NOT yet in Matter Documents)."""
    require_read_only_upload_session(
        session,
        detail="Task deliverable upload requires a read-only session before its I/O boundary.",
    )
    company_id = portal_user.company_id
    portal_user_id = portal_user.id
    session_cutoff = portal_user.sessions_valid_after
    portal_user, matter, task = _admit_portal_task_file_write(
        session,
        company_id=company_id,
        portal_user_id=portal_user_id,
        matter_id=matter_id,
        task_id=task_id,
        session_cutoff=session_cutoff,
    )
    verify_upload(filename=filename, content_type=content_type, stream=stream)
    lifecycle_version = matter.lifecycle_version
    file_id = str(uuid4())
    safe_name = sanitize_filename(filename)
    session.rollback()

    stored_key: str | None = None
    commit_attempted = False

    def discard_staged() -> None:
        if stored_key is not None:
            try:
                delete_stored_document(stored_key)
            except Exception:
                logger.exception("Could not clean up unstaged OC task file %s", file_id)

    def preflight_quota(size_bytes: int) -> None:
        try:
            assert_storage_quota_allows_upload(
                session,
                company_id=company_id,
                matter_id=matter_id,
                incoming_size_bytes=size_bytes,
            )
        finally:
            session.rollback()

    try:
        stored = persist_workspace_attachment(
            company_id=company_id,
            workspace_id=matter_id,
            attachment_id=file_id,
            filename=filename,
            stream=stream,
            namespace="oc_task_drafts",
            before_store=preflight_quota,
            validate_temp_file=lambda path: reject_if_infected(path, filename=filename),
        )
        stored_key = stored.storage_key
        assert_storage_quota_allows_upload(
            session,
            company_id=company_id,
            matter_id=matter_id,
            incoming_size_bytes=stored.size_bytes,
        )
        portal_user, matter, task = _admit_portal_task_file_write(
            session,
            company_id=company_id,
            portal_user_id=portal_user_id,
            matter_id=matter_id,
            task_id=task_id,
            session_cutoff=session_cutoff,
        )
        if matter.lifecycle_version != lifecycle_version:
            raise HTTPException(status_code=409, detail="Matter lifecycle changed during upload.")
        next_version = task.submission_version + 1
        task_file = OutsideCounselTaskFile(
            id=file_id,
            company_id=company_id,
            task_id=task.id,
            portal_user_id=portal_user.id,
            submission_version=next_version,
            original_filename=safe_name,
            storage_key=stored.storage_key,
            content_type=content_type,
            size_bytes=stored.size_bytes,
            sha256_hex=stored.sha256_hex,
            stage_status=OutsideCounselFileStage.STAGED,
            replace_count=0,
            review_status=OutsideCounselFileReviewStatus.PENDING_SUBMISSION,
        )
        session.add(task_file)
        if task.status == OutsideCounselTaskStatus.PENDING:
            task.status = OutsideCounselTaskStatus.IN_PROGRESS
            session.add(task)
        session.flush()
        record_audit(
            session,
            company_id=company_id,
            actor_type=AuditActorType.SYSTEM,
            actor_label=f"portal:{portal_user.email}",
            action="outside_counsel.task_file.uploaded",
            target_type="outside_counsel_task_file",
            target_id=task_file.id,
            matter_id=matter.id,
            result=AuditResult.SUCCESS,
            metadata={
                "task_id": task.id,
                "portal_user_id": portal_user.id,
                "filename": task_file.original_filename,
                "size_bytes": task_file.size_bytes,
                "submission_version": next_version,
            },
            ip=request_ip,
            commit=False,
        )
        commit_attempted = True
        session.commit()
        session.refresh(task_file)
    except StorageQuotaExceeded as exc:
        session.rollback()
        discard_staged()
        raise exc.to_http_exception() from exc
    except Exception:
        session.rollback()
        if not commit_attempted:
            discard_staged()
        raise

    return _serialize_task_files([task_file], reviewer_names={}, include_staged=True)[0]


def portal_replace_task_file(
    session: Session,
    *,
    portal_user: PortalUser,
    matter_id: str,
    task_id: str,
    file_id: str,
    filename: str,
    content_type: str | None,
    stream: BinaryIO,
    request_ip: str | None = None,
) -> OutsideCounselTaskFileRecord:
    """Replace a staged file AT MOST ONCE before final submission (§5.2)."""
    require_read_only_upload_session(
        session,
        detail="Task deliverable replacement requires a read-only session before its I/O boundary.",
    )
    company_id = portal_user.company_id
    portal_user_id = portal_user.id
    session_cutoff = portal_user.sessions_valid_after
    portal_user, matter, task = _admit_portal_task_file_write(
        session,
        company_id=company_id,
        portal_user_id=portal_user_id,
        matter_id=matter_id,
        task_id=task_id,
        session_cutoff=session_cutoff,
    )
    old_file = session.scalar(
        select(OutsideCounselTaskFile).where(
            OutsideCounselTaskFile.id == file_id,
            OutsideCounselTaskFile.company_id == company_id,
            OutsideCounselTaskFile.task_id == task.id,
        )
    )
    if old_file is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task file not found.")
    if old_file.stage_status != OutsideCounselFileStage.STAGED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Submitted or already-replaced files cannot be overwritten.",
        )
    if old_file.replace_count >= 1 or old_file.replaced_from_file_id is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Replacement can be used only once per file before submission.",
        )

    verify_upload(filename=filename, content_type=content_type, stream=stream)
    lifecycle_version = matter.lifecycle_version
    new_file_id = str(uuid4())
    safe_name = sanitize_filename(filename)
    session.rollback()

    stored_key: str | None = None
    commit_attempted = False

    def discard_staged() -> None:
        if stored_key is not None:
            try:
                delete_stored_document(stored_key)
            except Exception:
                logger.exception("Could not clean up failed replacement file %s", new_file_id)

    def preflight_quota(size_bytes: int) -> None:
        try:
            assert_storage_quota_allows_upload(
                session,
                company_id=company_id,
                matter_id=matter_id,
                incoming_size_bytes=size_bytes,
            )
        finally:
            session.rollback()

    try:
        stored = persist_workspace_attachment(
            company_id=company_id,
            workspace_id=matter_id,
            attachment_id=new_file_id,
            filename=filename,
            stream=stream,
            namespace="oc_task_drafts",
            before_store=preflight_quota,
            validate_temp_file=lambda path: reject_if_infected(path, filename=filename),
        )
        stored_key = stored.storage_key
        assert_storage_quota_allows_upload(
            session,
            company_id=company_id,
            matter_id=matter_id,
            incoming_size_bytes=stored.size_bytes,
        )
        portal_user, matter, task = _admit_portal_task_file_write(
            session,
            company_id=company_id,
            portal_user_id=portal_user_id,
            matter_id=matter_id,
            task_id=task_id,
            session_cutoff=session_cutoff,
        )
        if matter.lifecycle_version != lifecycle_version:
            raise HTTPException(status_code=409, detail="Matter lifecycle changed during replace.")
        old_locked = session.scalar(
            select(OutsideCounselTaskFile)
            .where(
                OutsideCounselTaskFile.id == file_id,
                OutsideCounselTaskFile.company_id == company_id,
                OutsideCounselTaskFile.task_id == task.id,
            )
            .with_for_update()
        )
        if old_locked is None:
            raise HTTPException(status_code=404, detail="Task file not found.")
        if old_locked.stage_status != OutsideCounselFileStage.STAGED:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Submitted or already-replaced files cannot be overwritten.",
            )
        if old_locked.replace_count >= 1 or old_locked.replaced_from_file_id is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Replacement can be used only once per file before submission.",
            )
        now = _now()
        old_locked.stage_status = OutsideCounselFileStage.REPLACED
        old_locked.replaced_at = now
        session.add(old_locked)

        new_file = OutsideCounselTaskFile(
            id=new_file_id,
            company_id=company_id,
            task_id=task.id,
            portal_user_id=portal_user.id,
            submission_version=old_locked.submission_version,
            original_filename=safe_name,
            storage_key=stored.storage_key,
            content_type=content_type,
            size_bytes=stored.size_bytes,
            sha256_hex=stored.sha256_hex,
            stage_status=OutsideCounselFileStage.STAGED,
            replace_count=1,
            replaced_from_file_id=old_locked.id,
            replaced_at=now,
            review_status=OutsideCounselFileReviewStatus.PENDING_SUBMISSION,
        )
        session.add(new_file)
        session.flush()
        record_audit(
            session,
            company_id=company_id,
            actor_type=AuditActorType.SYSTEM,
            actor_label=f"portal:{portal_user.email}",
            action="outside_counsel.task_file.replaced",
            target_type="outside_counsel_task_file",
            target_id=new_file.id,
            matter_id=matter.id,
            result=AuditResult.SUCCESS,
            metadata={
                "task_id": task.id,
                "portal_user_id": portal_user.id,
                "replaced_from_file_id": old_locked.id,
                "original_filename": old_locked.original_filename,
                "replacement_filename": new_file.original_filename,
                "replaced_at": now.isoformat(),
            },
            ip=request_ip,
            commit=False,
        )
        commit_attempted = True
        session.commit()
        session.refresh(new_file)
    except StorageQuotaExceeded as exc:
        session.rollback()
        discard_staged()
        raise exc.to_http_exception() from exc
    except Exception:
        session.rollback()
        if not commit_attempted:
            discard_staged()
        raise

    return _serialize_task_files([new_file], reviewer_names={}, include_staged=True)[0]


def portal_delete_staged_task_file(
    session: Session,
    *,
    portal_user: PortalUser,
    matter_id: str,
    task_id: str,
    file_id: str,
    request_ip: str | None = None,
) -> None:
    """Allow removing an unsubmitted draft file; strictly block deleting submitted files."""
    matter, grant, task = _get_portal_owned_task(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
        task_id=task_id,
        lock_for_update=True,
    )
    _require_grant_permission(grant, "can_upload")
    require_operational_matter(session, matter=matter, operation="delete staged deliverable")
    task_file = session.scalar(
        select(OutsideCounselTaskFile)
        .where(
            OutsideCounselTaskFile.id == file_id,
            OutsideCounselTaskFile.company_id == portal_user.company_id,
            OutsideCounselTaskFile.task_id == task.id,
        )
        .with_for_update()
    )
    if task_file is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task file not found.")
    if task_file.stage_status != OutsideCounselFileStage.STAGED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Submitted files cannot be deleted after final submission.",
        )
    storage_key = task_file.storage_key
    filename = task_file.original_filename
    session.delete(task_file)
    record_audit(
        session,
        company_id=portal_user.company_id,
        actor_type=AuditActorType.SYSTEM,
        actor_label=f"portal:{portal_user.email}",
        action="outside_counsel.task_file.draft_deleted",
        target_type="outside_counsel_task_file",
        target_id=file_id,
        matter_id=matter.id,
        result=AuditResult.SUCCESS,
        metadata={"task_id": task.id, "filename": filename},
        ip=request_ip,
        commit=False,
    )
    session.commit()
    try:
        delete_stored_document(storage_key)
    except Exception:
        logger.exception("Could not unlink deleted draft task file")


def portal_download_task_file(
    session: Session,
    *,
    portal_user: PortalUser,
    matter_id: str,
    task_id: str,
    file_id: str,
    request_ip: str | None = None,
) -> tuple[OutsideCounselTaskFile, Path]:
    """Preview/download a task file with grant + counsel-isolation recheck on every request."""
    matter, _grant, task = _get_portal_owned_task(
        session, portal_user=portal_user, matter_id=matter_id, task_id=task_id
    )
    task_file = session.scalar(
        select(OutsideCounselTaskFile).where(
            OutsideCounselTaskFile.id == file_id,
            OutsideCounselTaskFile.company_id == portal_user.company_id,
            OutsideCounselTaskFile.task_id == task.id,
        )
    )
    if task_file is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task file not found.")
    path = resolve_storage_path(task_file.storage_key)
    if not path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="File is no longer available.",
        )
    record_audit(
        session,
        company_id=portal_user.company_id,
        actor_type=AuditActorType.SYSTEM,
        actor_label=f"portal:{portal_user.email}",
        action="outside_counsel.task_file.downloaded",
        target_type="outside_counsel_task_file",
        target_id=task_file.id,
        matter_id=matter.id,
        result=AuditResult.SUCCESS,
        metadata={"task_id": task.id, "portal_user_id": portal_user.id},
        ip=request_ip,
        commit=True,
    )
    return task_file, path


def portal_submit_oc_task(
    session: Session,
    *,
    portal_user: PortalUser,
    matter_id: str,
    task_id: str,
    written_update_text: str | None = None,
    request_ip: str | None = None,
) -> OutsideCounselTaskRecord:
    """Atomically submit all staged deliverables (or written update) for firm review (§5.3, §6, §7).

    Zero double-copying: promotes staged files to ``MatterAttachment`` with
    ``document_type='outside_counsel_submission'`` and task/counsel provenance; on
    resubmission after Changes Requested, updates the existing ``MatterAttachment`` row(s)
    in place while retaining earlier versions in ``outside_counsel_task_files``.
    """
    matter, grant, task = _get_portal_owned_task(
        session,
        portal_user=portal_user,
        matter_id=matter_id,
        task_id=task_id,
        lock_for_update=True,
    )
    require_operational_matter(session, matter=matter, operation="submit an outside counsel task")

    if task.status == OutsideCounselTaskStatus.SUBMITTED_FOR_REVIEW:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This task has already been submitted for firm review.",
        )
    if str(task.status) not in OC_SUBMITTABLE_TASK_STATUSES:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This task cannot be submitted in its current status.",
        )

    staged_files = list(
        session.scalars(
            select(OutsideCounselTaskFile)
            .where(
                OutsideCounselTaskFile.company_id == portal_user.company_id,
                OutsideCounselTaskFile.task_id == task.id,
                OutsideCounselTaskFile.stage_status == OutsideCounselFileStage.STAGED,
            )
            .order_by(OutsideCounselTaskFile.created_at.asc())
            .with_for_update()
        )
    )
    cleaned_note = (written_update_text or "").strip() or None
    if task.requires_document and not staged_files:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Upload at least one deliverable file before submitting this task for review.",
        )
    if not task.requires_document and not staged_files and not cleaned_note:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Provide a written update or upload deliverables before submitting for review.",
        )
    if staged_files:
        _require_grant_permission(grant, "can_upload")

    now = _now()
    new_version = task.submission_version + 1

    # Supersede previously submitted files on this task while preserving history.
    prior_submitted = list(
        session.scalars(
            select(OutsideCounselTaskFile)
            .where(
                OutsideCounselTaskFile.company_id == portal_user.company_id,
                OutsideCounselTaskFile.task_id == task.id,
                OutsideCounselTaskFile.stage_status == OutsideCounselFileStage.SUBMITTED,
            )
            .with_for_update()
        )
    )
    for old in prior_submitted:
        old.stage_status = OutsideCounselFileStage.SUPERSEDED
        session.add(old)

    # Load any existing MatterAttachment rows already promoted for this task (for update-in-place).
    existing_attachments = list(
        session.scalars(
            select(MatterAttachment)
            .where(
                MatterAttachment.matter_id == matter.id,
                MatterAttachment.outside_counsel_task_id == task.id,
            )
            .order_by(MatterAttachment.created_at.asc())
            .with_for_update()
        )
    )
    unmatched_existing = list(existing_attachments)

    promoted_attachment_ids: list[str] = []
    for tf in staged_files:
        # Match by original filename first, then fall back to the next existing task attachment
        # so resubmitting a revised file updates ONE MatterAttachment record in place.
        target_att: MatterAttachment | None = None
        for idx, candidate in enumerate(unmatched_existing):
            if candidate.original_filename.lower() == tf.original_filename.lower():
                target_att = unmatched_existing.pop(idx)
                break
        if target_att is None and unmatched_existing:
            target_att = unmatched_existing.pop(0)

        if target_att is not None:
            target_att.original_filename = tf.original_filename
            target_att.storage_key = tf.storage_key
            target_att.content_type = tf.content_type
            target_att.size_bytes = tf.size_bytes
            target_att.sha256_hex = tf.sha256_hex
            target_att.document_type = "outside_counsel_submission"
            target_att.submitted_by_portal_user_id = portal_user.id
            target_att.outside_counsel_id = task.outside_counsel_id
            target_att.oc_review_status = OutsideCounselFileReviewStatus.SUBMITTED_FOR_REVIEW
            target_att.oc_submission_version = new_version
            target_att.oc_submitted_at = now
            session.add(target_att)
            attachment_id = target_att.id
        else:
            new_att = MatterAttachment(
                id=str(uuid4()),
                matter_id=matter.id,
                uploaded_by_membership_id=None,
                submitted_by_portal_user_id=portal_user.id,
                original_filename=tf.original_filename,
                storage_key=tf.storage_key,
                content_type=tf.content_type,
                size_bytes=tf.size_bytes,
                sha256_hex=tf.sha256_hex,
                document_type="outside_counsel_submission",
                outside_counsel_task_id=task.id,
                outside_counsel_id=task.outside_counsel_id,
                oc_review_status=OutsideCounselFileReviewStatus.SUBMITTED_FOR_REVIEW,
                oc_submission_version=new_version,
                oc_submitted_at=now,
            )
            session.add(new_att)
            session.flush()
            attachment_id = new_att.id

        tf.matter_attachment_id = attachment_id
        tf.stage_status = OutsideCounselFileStage.SUBMITTED
        tf.review_status = OutsideCounselFileReviewStatus.SUBMITTED_FOR_REVIEW
        tf.submitted_at = now
        tf.submission_version = new_version
        session.add(tf)
        promoted_attachment_ids.append(attachment_id)

    task.status = OutsideCounselTaskStatus.SUBMITTED_FOR_REVIEW
    task.submitted_at = now
    task.submission_version = new_version
    if cleaned_note:
        task.completion_note = cleaned_note
    session.add(task)

    session.add(
        MatterActivity(
            matter_id=matter.id,
            actor_membership_id=None,
            event_type="oc_task_submitted",
            title=f"Outside counsel submitted: {task.title}",
            detail=(
                f"{portal_user.full_name} submitted {len(staged_files)} deliverable(s) "
                f"(v{new_version}) for firm review."
                if staged_files
                else (
                    f"{portal_user.full_name} submitted a written update "
                    f"(v{new_version}) for firm review."
                )
            ),
        )
    )
    reviewer_recipients = {
        mid
        for mid in (
            task.internal_contact_membership_id,
            task.created_by_membership_id,
            matter.responsible_lawyer_membership_id,
        )
        if mid
    }
    submitted_title = f"Work product submitted: {task.title}"
    submitted_body = (
        f"{portal_user.full_name} submitted {task.title} (v{new_version}) "
        f"on {matter.matter_code} ({matter.title}) for firm review."
    )
    submitted_action_path = f"/app/matters/{matter.id}/outside-counsel"
    created_reviewer_ids: list[str] = []
    for recipient_id in sorted(reviewer_recipients):
        emitted = _emit_in_app_notification(
            session,
            company_id=portal_user.company_id,
            recipient_membership_id=recipient_id,
            event_type="oc_task_submitted",
            source_type="outside_counsel_task",
            source_id=f"{task.id}:v{new_version}",
            matter_id=matter.id,
            title=submitted_title,
            body=submitted_body,
            metadata={
                "task_id": task.id,
                "version": new_version,
                "file_count": len(staged_files),
                "action_path": submitted_action_path,
            },
        )
        if emitted:
            created_reviewer_ids.append(recipient_id)
    if created_reviewer_ids:
        from sqlalchemy.orm import selectinload

        from caseops_api.db.models import Company, NotificationDeliveryChannel
        from caseops_api.services.alert_dispatcher import enabled_tenant_channels
        from caseops_api.services.notification_delivery import (
            enqueue_notification_delivery_intent,
        )

        if NotificationDeliveryChannel.EMAIL.value in enabled_tenant_channels(
            session, company_id=portal_user.company_id
        ):
            company = session.get(Company, portal_user.company_id)
            members = list(
                session.scalars(
                    select(CompanyMembership)
                    .options(selectinload(CompanyMembership.user))
                    .where(
                        CompanyMembership.company_id == portal_user.company_id,
                        CompanyMembership.id.in_(created_reviewer_ids),
                        CompanyMembership.is_active.is_(True),
                    )
                ).all()
            )
            active_members = [m for m in members if m.user is not None and m.user.is_active]
            if company is not None and active_members:
                trigger_ctx = SessionContext(
                    company=company,
                    membership=active_members[0],
                    user=active_members[0].user,
                )
                for member in active_members:
                    enqueue_notification_delivery_intent(
                        session,
                        context=trigger_ctx,
                        recipient_membership=member,
                        channel=NotificationDeliveryChannel.EMAIL.value,
                        event_type="oc_task_submitted",
                        source_type="outside_counsel_task",
                        source_id=f"{task.id}:v{new_version}",
                        matter=matter,
                        title=submitted_title,
                        body=submitted_body,
                        action_path=submitted_action_path,
                        confidentiality_mode="minimal",
                    )
    record_audit(
        session,
        company_id=portal_user.company_id,
        actor_type=AuditActorType.SYSTEM,
        actor_label=f"portal:{portal_user.email}",
        action="outside_counsel.task.submitted",
        target_type="outside_counsel_task",
        target_id=task.id,
        matter_id=matter.id,
        result=AuditResult.SUCCESS,
        metadata={
            "portal_user_id": portal_user.id,
            "submission_version": new_version,
            "file_count": len(staged_files),
            "promoted_attachment_ids": promoted_attachment_ids,
            "written_update_present": bool(cleaned_note),
        },
        ip=request_ip,
        commit=False,
    )
    session.commit()
    today = company_id_today(session, portal_user.company_id)
    return serialize_oc_tasks(session, tasks=[task], today=today, include_staged_files=True)[0]


# ---------- Firm-side views, review, reassign, cancel, submissions ----------


def list_firm_matter_oc_tasks(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    counsel_id: str | None = None,
    task_status: str | None = None,
) -> OutsideCounselTaskListResponse:
    matter = session.scalar(
        select(Matter).where(Matter.id == matter_id, Matter.company_id == context.company.id)
    )
    if matter is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
    assert_access(session, context=context, matter=matter)

    stmt = (
        select(OutsideCounselTask)
        .where(
            OutsideCounselTask.company_id == context.company.id,
            OutsideCounselTask.matter_id == matter.id,
        )
        .order_by(OutsideCounselTask.created_at.desc())
    )
    if counsel_id:
        stmt = stmt.where(OutsideCounselTask.outside_counsel_id == counsel_id)
    if task_status:
        stmt = stmt.where(OutsideCounselTask.status == task_status)

    tasks = list(session.scalars(stmt))
    today = company_today(context.company)
    return OutsideCounselTaskListResponse(
        tasks=serialize_oc_tasks(session, tasks=tasks, today=today, include_staged_files=False)
    )


def list_firm_matter_oc_submissions(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    counsel_id: str | None = None,
    task_id: str | None = None,
    review_status: str | None = None,
    submitted_from: date | None = None,
    submitted_to: date | None = None,
    q: str | None = None,
) -> OutsideCounselSubmissionListResponse:
    """List, search, and filter promoted OC submissions in Matter Documents (§7)."""
    matter = session.scalar(
        select(Matter).where(Matter.id == matter_id, Matter.company_id == context.company.id)
    )
    if matter is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
    assert_access(session, context=context, matter=matter)

    stmt = (
        select(MatterAttachment)
        .where(
            MatterAttachment.matter_id == matter.id,
            MatterAttachment.outside_counsel_task_id.is_not(None),
        )
        .order_by(MatterAttachment.oc_submitted_at.desc(), MatterAttachment.created_at.desc())
    )
    if counsel_id:
        stmt = stmt.where(MatterAttachment.outside_counsel_id == counsel_id)
    if task_id:
        stmt = stmt.where(MatterAttachment.outside_counsel_task_id == task_id)
    if review_status:
        stmt = stmt.where(MatterAttachment.oc_review_status == review_status)
    attachments = list(session.scalars(stmt))

    if not attachments:
        return OutsideCounselSubmissionListResponse(submissions=[])

    att_task_ids = list(
        {a.outside_counsel_task_id for a in attachments if a.outside_counsel_task_id}
    )
    att_counsel_ids = list({a.outside_counsel_id for a in attachments if a.outside_counsel_id})
    att_portal_ids = list(
        {a.submitted_by_portal_user_id for a in attachments if a.submitted_by_portal_user_id}
    )

    tasks_map = {
        t.id: t
        for t in session.scalars(
            select(OutsideCounselTask).where(OutsideCounselTask.id.in_(att_task_ids))
        )
    }
    counsels_map = (
        {
            c.id: c
            for c in session.scalars(
                select(OutsideCounsel).where(OutsideCounsel.id.in_(att_counsel_ids))
            )
        }
        if att_counsel_ids
        else {}
    )
    portal_users_map = (
        {
            u.id: u
            for u in session.scalars(select(PortalUser).where(PortalUser.id.in_(att_portal_ids)))
        }
        if att_portal_ids
        else {}
    )
    att_ids = [a.id for a in attachments]
    version_files = list(
        session.scalars(
            select(OutsideCounselTaskFile)
            .where(
                OutsideCounselTaskFile.company_id == context.company.id,
                OutsideCounselTaskFile.matter_attachment_id.in_(att_ids),
            )
            .order_by(OutsideCounselTaskFile.submission_version.desc())
        )
    )
    versions_by_att: dict[str, list[OutsideCounselTaskFile]] = defaultdict(list)
    reviewer_ids: set[str] = set()
    for vf in version_files:
        if vf.matter_attachment_id:
            versions_by_att[vf.matter_attachment_id].append(vf)
        if vf.reviewed_by_membership_id:
            reviewer_ids.add(vf.reviewed_by_membership_id)

    reviewer_names: dict[str, str] = {}
    if reviewer_ids:
        for member in session.scalars(
            select(CompanyMembership)
            .options(joinedload(CompanyMembership.user))
            .where(CompanyMembership.id.in_(list(reviewer_ids)))
        ):
            if member.user is not None:
                reviewer_names[member.id] = member.user.full_name

    needle = (q or "").strip().lower()
    records: list[OutsideCounselSubmissionRecord] = []
    for att in attachments:
        task = tasks_map.get(att.outside_counsel_task_id or "")
        counsel = counsels_map.get(att.outside_counsel_id or "")
        portal_user = portal_users_map.get(att.submitted_by_portal_user_id or "")
        task_title = task.title if task else "Submission"
        counsel_name = (
            counsel.name
            if counsel is not None
            else (portal_user.full_name if portal_user is not None else "Outside Counsel")
        )
        submitted_ts = att.oc_submitted_at or att.created_at
        if submitted_from is not None and submitted_ts.date() < submitted_from:
            continue
        if submitted_to is not None and submitted_ts.date() > submitted_to:
            continue
        category_label = f"Outside Counsel – {task_title}"
        if needle:
            haystack = " ".join(
                part.lower()
                for part in (
                    att.original_filename,
                    task_title,
                    counsel_name,
                    category_label,
                    att.oc_review_status or "",
                )
            )
            if needle not in haystack:
                continue
        records.append(
            OutsideCounselSubmissionRecord(
                attachment_id=att.id,
                matter_id=matter.id,
                matter_title=matter.title,
                matter_code=matter.matter_code,
                original_filename=att.original_filename,
                content_type=att.content_type,
                size_bytes=att.size_bytes,
                document_type=att.document_type,
                document_category="Outside Counsel Submission",
                category_label=category_label,
                outside_counsel_task_id=att.outside_counsel_task_id,
                task_title=task_title,
                outside_counsel_id=att.outside_counsel_id,
                counsel_name=counsel_name,
                submitted_by_portal_user_id=att.submitted_by_portal_user_id,
                submitted_by_name=portal_user.full_name if portal_user else None,
                submitted_by_email=portal_user.email if portal_user else None,
                submitted_at=submitted_ts,
                review_status=att.oc_review_status,
                version=att.oc_submission_version or 1,
                file_versions=_serialize_task_files(
                    versions_by_att.get(att.id, []),
                    reviewer_names=reviewer_names,
                    include_staged=False,
                ),
            )
        )
    return OutsideCounselSubmissionListResponse(submissions=records)


def firm_download_oc_task_file(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    task_id: str,
    file_id: str,
) -> tuple[OutsideCounselTaskFile, Path]:
    """Firm-side download of a submitted/historical OC file (NEVER exposes unsubmitted drafts)."""
    matter = session.scalar(
        select(Matter).where(Matter.id == matter_id, Matter.company_id == context.company.id)
    )
    if matter is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
    assert_access(session, context=context, matter=matter)

    task_file = session.scalar(
        select(OutsideCounselTaskFile).where(
            OutsideCounselTaskFile.id == file_id,
            OutsideCounselTaskFile.company_id == context.company.id,
            OutsideCounselTaskFile.task_id == task_id,
            OutsideCounselTaskFile.stage_status.in_(
                (OutsideCounselFileStage.SUBMITTED, OutsideCounselFileStage.SUPERSEDED)
            ),
        )
    )
    if task_file is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Submission file not found."
        )
    path = resolve_storage_path(task_file.storage_key)
    if not path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="File is no longer available."
        )
    record_from_context(
        session,
        context,
        action="outside_counsel.submission_file.downloaded",
        target_type="outside_counsel_task_file",
        target_id=task_file.id,
        matter_id=matter.id,
        metadata={"task_id": task_id, "version": task_file.submission_version},
        commit=True,
    )
    return task_file, path


def firm_review_oc_task(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    task_id: str,
    payload: OutsideCounselTaskReviewRequest,
) -> OutsideCounselTaskRecord:
    """Firm review decision: approve, request_changes, or reject (preserving all records)."""
    if not membership_has_capability(session, context.membership, "outside_counsel:manage"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Reviewing outside counsel submissions requires outside_counsel:manage.",
        )
    matter = session.scalar(
        select(Matter).where(Matter.id == matter_id, Matter.company_id == context.company.id)
    )
    if matter is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
    assert_access(session, context=context, matter=matter)
    require_operational_matter(
        session, matter=matter, operation="review an outside counsel submission"
    )

    task = session.scalar(
        select(OutsideCounselTask)
        .where(
            OutsideCounselTask.id == task_id,
            OutsideCounselTask.company_id == context.company.id,
            OutsideCounselTask.matter_id == matter.id,
        )
        .with_for_update()
    )
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")
    if task.status != OutsideCounselTaskStatus.SUBMITTED_FOR_REVIEW:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only tasks currently submitted for review can be reviewed.",
        )

    comment = (payload.comment or "").strip() or None
    if payload.decision in {"request_changes", "reject"}:
        try:
            comment = validate_meaningful_text(
                comment,
                field_label="Review comments",
                required=True,
                min_length=3,
                max_length=4000,
                allow_multiline=True,
            )
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=str(exc),
            ) from exc

    now = _now()
    if payload.decision == "approve":
        new_task_status = OutsideCounselTaskStatus.COMPLETED
        default_file_status = OutsideCounselFileReviewStatus.APPROVED
        activity_title = f"Outside counsel submission approved: {task.title}"
        audit_action = "outside_counsel.task.approved"
    elif payload.decision == "request_changes":
        new_task_status = OutsideCounselTaskStatus.CHANGES_REQUESTED
        default_file_status = OutsideCounselFileReviewStatus.CHANGES_REQUESTED
        activity_title = f"Changes requested on outside counsel task: {task.title}"
        audit_action = "outside_counsel.task.changes_requested"
    else:
        # Reject preserves the task, files, and MatterAttachment record (never silently deletes!).
        new_task_status = OutsideCounselTaskStatus.CANCELLED
        default_file_status = OutsideCounselFileReviewStatus.REJECTED
        activity_title = f"Outside counsel submission rejected: {task.title}"
        audit_action = "outside_counsel.task.rejected"

    file_decisions_map = {fd.file_id: fd for fd in payload.file_decisions}
    submitted_files = list(
        session.scalars(
            select(OutsideCounselTaskFile)
            .where(
                OutsideCounselTaskFile.company_id == context.company.id,
                OutsideCounselTaskFile.task_id == task.id,
                OutsideCounselTaskFile.stage_status == OutsideCounselFileStage.SUBMITTED,
            )
            .with_for_update()
        )
    )
    attachment_statuses: dict[str, str] = {}
    for tf in submitted_files:
        override = file_decisions_map.get(tf.id)
        tf.review_status = override.review_status if override else default_file_status
        tf.review_comment = (
            override.comment.strip()
            if override and override.comment
            else comment
        )
        tf.reviewed_by_membership_id = context.membership.id
        tf.reviewed_at = now
        session.add(tf)
        if tf.matter_attachment_id:
            attachment_statuses[tf.matter_attachment_id] = str(tf.review_status)

    # Update promoted MatterAttachment rows IN PLACE — zero duplicates!
    if attachment_statuses:
        attachments = list(
            session.scalars(
                select(MatterAttachment)
                .where(
                    MatterAttachment.matter_id == matter.id,
                    MatterAttachment.id.in_(list(attachment_statuses.keys())),
                )
                .with_for_update()
            )
        )
        for att in attachments:
            att.oc_review_status = attachment_statuses[att.id]
            session.add(att)

    task.status = new_task_status
    task.review_comment = comment
    task.reviewed_by_membership_id = context.membership.id
    task.reviewed_at = now
    session.add(task)

    session.add(
        MatterActivity(
            matter_id=matter.id,
            actor_membership_id=context.membership.id,
            event_type=audit_action.replace(".", "_"),
            title=activity_title,
            detail=comment or f"Decision recorded by {context.user.full_name}.",
        )
    )
    firm_notify_ids = {
        mid
        for mid in (
            task.internal_contact_membership_id,
            task.created_by_membership_id,
            matter.responsible_lawyer_membership_id,
        )
        if mid and mid != context.membership.id
    }
    for recipient_id in sorted(firm_notify_ids):
        _emit_in_app_notification(
            session,
            company_id=context.company.id,
            recipient_membership_id=recipient_id,
            event_type=f"oc_task_{payload.decision}",
            source_type="outside_counsel_task",
            source_id=f"{task.id}:v{task.submission_version}:{payload.decision}",
            matter_id=matter.id,
            title=activity_title,
            body=comment or f"{context.user.full_name} recorded decision: {payload.decision}.",
            metadata={"task_id": task.id, "decision": payload.decision},
        )
    record_from_context(
        session,
        context,
        action=audit_action,
        target_type="outside_counsel_task",
        target_id=task.id,
        matter_id=matter.id,
        metadata={
            "decision": payload.decision,
            "submission_version": task.submission_version,
            "comment_present": bool(comment),
            "reviewed_file_count": len(submitted_files),
        },
        commit=False,
    )
    portal_user = session.get(PortalUser, task.portal_user_id)
    session.commit()

    if portal_user is not None:
        from caseops_api.services.notification_links import build_public_action_url

        decision_label = {
            "approve": "Approved",
            "request_changes": "Changes Requested",
            "reject": "Rejected",
        }[payload.decision]
        send_oc_portal_notification_email(
            to_email=portal_user.email,
            recipient_name=portal_user.full_name,
            subject=f"Task update ({decision_label}): {task.title}",
            body_text=(
                f"Hi {portal_user.full_name},\n\n"
                f"{context.company.name} has reviewed your submission for task '{task.title}' "
                f"on {matter.matter_code} ({matter.title}).\n\n"
                f"Decision: {decision_label}\n"
                + (f"Comments: {comment}\n" if comment else "")
                + "\nSign in to your outside-counsel portal to view details.\n\n— CaseOps"
            ),
            action_url=build_public_action_url(f"/portal/oc/matters/{matter.id}"),
        )

    today = company_today(context.company)
    return serialize_oc_tasks(session, tasks=[task], today=today, include_staged_files=False)[0]


def firm_reassign_oc_task(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    task_id: str,
    payload: OutsideCounselTaskReassignRequest,
) -> OutsideCounselTaskRecord:
    """Reassign a task to another active OC on the matter while preserving earlier submissions."""
    if not membership_has_capability(session, context.membership, "outside_counsel:manage"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Reassigning outside counsel tasks requires outside_counsel:manage.",
        )
    matter = session.scalar(
        select(Matter).where(Matter.id == matter_id, Matter.company_id == context.company.id)
    )
    if matter is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
    assert_access(session, context=context, matter=matter)
    require_operational_matter(session, matter=matter, operation="reassign an outside counsel task")

    task = session.scalar(
        select(OutsideCounselTask)
        .where(
            OutsideCounselTask.id == task_id,
            OutsideCounselTask.company_id == context.company.id,
            OutsideCounselTask.matter_id == matter.id,
        )
        .with_for_update()
    )
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")
    if task.status in {OutsideCounselTaskStatus.COMPLETED, OutsideCounselTaskStatus.CANCELLED}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Completed or cancelled tasks cannot be reassigned.",
        )

    new_portal_user = session.scalar(
        select(PortalUser).where(
            PortalUser.id == payload.new_portal_user_id,
            PortalUser.company_id == context.company.id,
            PortalUser.role == "outside_counsel",
            PortalUser.is_active.is_(True),
        )
    )
    if new_portal_user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Target outside counsel portal account not found.",
        )
    now = _now()
    grant = session.scalar(
        select(MatterPortalGrant).where(
            MatterPortalGrant.company_id == context.company.id,
            MatterPortalGrant.portal_user_id == new_portal_user.id,
            MatterPortalGrant.matter_id == matter.id,
            MatterPortalGrant.role == "outside_counsel",
            MatterPortalGrant.revoked_at.is_(None),
            or_(
                MatterPortalGrant.expires_at.is_(None),
                MatterPortalGrant.expires_at > now,
            ),
        )
    )
    if grant is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Target outside counsel does not have an active portal grant on this matter.",
        )
    if task.requires_document and not _grant_allows(grant, "can_upload"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Target outside counsel grant does not allow document uploads.",
        )

    old_portal_user_id = task.portal_user_id
    new_counsel = linked_outside_counsel(
        session,
        company_id=context.company.id,
        matter_id=matter.id,
        email=new_portal_user.email,
    )
    new_assignment = (
        session.scalar(
            select(MatterOutsideCounselAssignment).where(
                MatterOutsideCounselAssignment.company_id == context.company.id,
                MatterOutsideCounselAssignment.matter_id == matter.id,
                MatterOutsideCounselAssignment.counsel_id == new_counsel.id,
            )
        )
        if new_counsel is not None
        else None
    )

    task.reassigned_from_portal_user_id = old_portal_user_id
    task.portal_user_id = new_portal_user.id
    task.outside_counsel_id = new_counsel.id if new_counsel is not None else None
    task.assignment_id = new_assignment.id if new_assignment is not None else None
    if task.status != OutsideCounselTaskStatus.SUBMITTED_FOR_REVIEW:
        task.status = OutsideCounselTaskStatus.PENDING
    session.add(task)

    session.add(
        MatterActivity(
            matter_id=matter.id,
            actor_membership_id=context.membership.id,
            event_type="oc_task_reassigned",
            title=f"Outside counsel task reassigned: {task.title}",
            detail=f"Reassigned to {new_portal_user.full_name}.",
        )
    )
    record_from_context(
        session,
        context,
        action="outside_counsel.task.reassigned",
        target_type="outside_counsel_task",
        target_id=task.id,
        matter_id=matter.id,
        metadata={
            "previous_portal_user_id": old_portal_user_id,
            "new_portal_user_id": new_portal_user.id,
            "reason_present": bool(payload.reason and payload.reason.strip()),
        },
        commit=False,
    )
    session.commit()
    today = company_today(context.company)
    return serialize_oc_tasks(session, tasks=[task], today=today, include_staged_files=False)[0]


def firm_cancel_oc_task(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    task_id: str,
    payload: OutsideCounselTaskCancelRequest,
) -> OutsideCounselTaskRecord:
    if not membership_has_capability(session, context.membership, "outside_counsel:manage"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Cancelling outside counsel tasks requires outside_counsel:manage.",
        )
    matter = session.scalar(
        select(Matter).where(Matter.id == matter_id, Matter.company_id == context.company.id)
    )
    if matter is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
    assert_access(session, context=context, matter=matter)
    task = session.scalar(
        select(OutsideCounselTask)
        .where(
            OutsideCounselTask.id == task_id,
            OutsideCounselTask.company_id == context.company.id,
            OutsideCounselTask.matter_id == matter.id,
        )
        .with_for_update()
    )
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")
    if task.status == OutsideCounselTaskStatus.COMPLETED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Completed tasks cannot be cancelled.",
        )
    task.status = OutsideCounselTaskStatus.CANCELLED
    task.review_comment = payload.reason.strip()
    task.reviewed_by_membership_id = context.membership.id
    task.reviewed_at = _now()
    session.add(task)
    session.add(
        MatterActivity(
            matter_id=matter.id,
            actor_membership_id=context.membership.id,
            event_type="oc_task_cancelled",
            title=f"Outside counsel task cancelled: {task.title}",
            detail=payload.reason.strip(),
        )
    )
    record_from_context(
        session,
        context,
        action="outside_counsel.task.cancelled",
        target_type="outside_counsel_task",
        target_id=task.id,
        matter_id=matter.id,
        metadata={"reason_present": True},
        commit=False,
    )
    session.commit()
    today = company_today(context.company)
    return serialize_oc_tasks(session, tasks=[task], today=today, include_staged_files=False)[0]


def check_overdue_oc_tasks(
    session: Session,
    *,
    context: SessionContext,
) -> OutsideCounselOverdueCheckResponse:
    """Emit overdue / due-soon notifications without mutating workflow status (§4, §12)."""
    today = company_today(context.company)
    soon = today + timedelta(days=1)
    active_tasks = list(
        session.scalars(
            select(OutsideCounselTask).where(
                OutsideCounselTask.company_id == context.company.id,
                OutsideCounselTask.status.in_(tuple(OC_ACTIVE_TASK_STATUSES)),
                OutsideCounselTask.due_on.is_not(None),
                OutsideCounselTask.due_on <= soon,
            )
        )
    )
    overdue_count = 0
    notified_count = 0
    portal_emails: list[tuple[PortalUser, OutsideCounselTask, bool]] = []
    for task in active_tasks:
        assert task.due_on is not None
        is_overdue = task.due_on < today
        if is_overdue:
            overdue_count += 1
        event_kind = "oc_task_overdue" if is_overdue else "oc_task_due_soon"
        recipient_id = task.internal_contact_membership_id or task.created_by_membership_id
        created = _emit_in_app_notification(
            session,
            company_id=context.company.id,
            recipient_membership_id=recipient_id,
            event_type=event_kind,
            source_type="outside_counsel_task",
            source_id=f"{task.id}:{today.isoformat()}",
            matter_id=task.matter_id,
            title=(
                f"Outside counsel task overdue: {task.title}"
                if is_overdue
                else f"Outside counsel task due soon: {task.title}"
            ),
            body=(
                f"Task '{task.title}' had due date {format_display_date(task.due_on)} "
                f"and is still in status {task.status.replace('_', ' ')}."
            ),
            metadata={"task_id": task.id, "due_on": task.due_on.isoformat(), "overdue": is_overdue},
        )
        if created:
            notified_count += 1
            portal_user = session.get(PortalUser, task.portal_user_id)
            if portal_user is not None:
                portal_emails.append((portal_user, task, is_overdue))
    session.commit()
    if portal_emails:
        from caseops_api.services.notification_links import build_public_action_url

        for portal_user, task, is_overdue in portal_emails:
            send_oc_portal_notification_email(
                to_email=portal_user.email,
                recipient_name=portal_user.full_name,
                subject=(
                    f"Overdue task reminder: {task.title}"
                    if is_overdue
                    else f"Upcoming due date reminder: {task.title}"
                ),
                body_text=(
                    f"Hi {portal_user.full_name},\n\n"
                    f"Your assigned task '{task.title}' is "
                    f"{'overdue' if is_overdue else 'due soon'} "
                    f"(due date: {format_display_date(task.due_on)}).\n\n"
                    "Please upload and submit your deliverables on the outside-counsel portal.\n\n"
                    "— CaseOps"
                ),
                action_url=build_public_action_url(f"/portal/oc/matters/{task.matter_id}"),
            )
    return OutsideCounselOverdueCheckResponse(
        checked_count=len(active_tasks),
        overdue_count=overdue_count,
        notified_count=notified_count,
    )
