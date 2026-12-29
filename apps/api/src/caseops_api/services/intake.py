"""GC intake queue service (Sprint 8b BG-025).

Tenant-scoped CRUD + promote-to-matter. Every mutation writes an
``audit_events`` row so the IAM audit trail captures who filed, who
triaged, and what the intake became.
"""
from __future__ import annotations

from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    CompanyMembership,
    Matter,
    MatterForumLevel,
    MatterIntakeRequest,
    MatterIntakeStatus,
    MatterStatus,
    User,
)
from caseops_api.schemas.intake import (
    IntakeRequestCreateRequest,
    IntakeRequestListResponse,
    IntakeRequestPromoteRequest,
    IntakeRequestRecord,
    IntakeRequestUpdateRequest,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.matter_access import visible_matters_filter
from caseops_api.services.matter_write_fence import lock_matter_private_authority
from caseops_api.services.session_context import SessionContext


def _load_request(
    session: Session, *, context: SessionContext, request_id: str
) -> MatterIntakeRequest:
    row = session.scalar(
        select(MatterIntakeRequest)
        .where(MatterIntakeRequest.id == request_id)
        .where(MatterIntakeRequest.company_id == context.company.id)
    )
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Intake request not found.",
        )
    return row


def _load_membership_names(
    session: Session,
    *,
    company_id: str,
    membership_ids: set[str],
) -> dict[str, str]:
    if not membership_ids:
        return {}
    rows = session.execute(
        select(CompanyMembership.id, User.full_name)
        .join(User, User.id == CompanyMembership.user_id)
        .where(
            CompanyMembership.company_id == company_id,
            CompanyMembership.id.in_(membership_ids),
        )
    ).all()
    return {
        str(membership_id): str(full_name)
        for membership_id, full_name in rows
        if full_name is not None
    }


def _load_visible_matter_codes(
    session: Session,
    *,
    context: SessionContext,
    matter_ids: set[str],
) -> dict[str, str]:
    if not matter_ids:
        return {}
    rows = session.execute(
        select(Matter.id, Matter.matter_code).where(
            Matter.company_id == context.company.id,
            Matter.id.in_(matter_ids),
            visible_matters_filter(session, context=context),
        )
    ).all()
    return {str(matter_id): str(code) for matter_id, code in rows}


# Promotion is refused for a linked request and for the two final statuses.
# The list publishes the same answer as `promotable`, so the queue never offers
# a Promote action this endpoint would refuse.
def intake_promotion_refusal(row: MatterIntakeRequest) -> str | None:
    if row.linked_matter_id:
        return "Intake request is already linked to a matter."
    if row.status in (MatterIntakeStatus.COMPLETED, MatterIntakeStatus.REJECTED):
        return f"Cannot promote a {MatterIntakeStatus(row.status).value} intake request."
    return None


def _serialize_records(
    session: Session,
    *,
    context: SessionContext,
    rows: list[MatterIntakeRequest],
) -> list[IntakeRequestRecord]:
    if not rows:
        return []
    membership_ids = {
        mid
        for row in rows
        for mid in (row.submitted_by_membership_id, row.assigned_to_membership_id)
        if mid
    }
    matter_ids = {row.linked_matter_id for row in rows if row.linked_matter_id}
    membership_names = _load_membership_names(
        session,
        company_id=context.company.id,
        membership_ids=membership_ids,
    )
    visible_matter_codes = _load_visible_matter_codes(
        session,
        context=context,
        matter_ids=matter_ids,
    )
    records: list[IntakeRequestRecord] = []
    for row in rows:
        can_see_linked = bool(
            row.linked_matter_id and row.linked_matter_id in visible_matter_codes
        )
        records.append(
            IntakeRequestRecord(
                id=row.id,
                company_id=row.company_id,
                submitted_by_membership_id=row.submitted_by_membership_id,
                submitted_by_name=(
                    membership_names.get(row.submitted_by_membership_id)
                    if row.submitted_by_membership_id
                    else None
                ),
                assigned_to_membership_id=row.assigned_to_membership_id,
                assigned_to_name=(
                    membership_names.get(row.assigned_to_membership_id)
                    if row.assigned_to_membership_id
                    else None
                ),
                linked_matter_id=row.linked_matter_id if can_see_linked else None,
                linked_matter_code=(
                    visible_matter_codes.get(row.linked_matter_id)
                    if can_see_linked and row.linked_matter_id
                    else None
                ),
                promotable=intake_promotion_refusal(row) is None,
                title=row.title,
                category=row.category,
                priority=row.priority,  # type: ignore[arg-type]
                status=row.status,  # type: ignore[arg-type]
                requester_name=row.requester_name,
                requester_email=row.requester_email,
                business_unit=row.business_unit,
                description=row.description,
                desired_by=row.desired_by,
                triage_notes=row.triage_notes,
                created_at=row.created_at,
                updated_at=row.updated_at,
            )
        )
    return records


def _record(
    session: Session,
    row: MatterIntakeRequest,
    *,
    context: SessionContext,
) -> IntakeRequestRecord:
    return _serialize_records(session, context=context, rows=[row])[0]


def create_intake_request(
    session: Session,
    *,
    context: SessionContext,
    payload: IntakeRequestCreateRequest,
) -> IntakeRequestRecord:
    row = MatterIntakeRequest(
        company_id=context.company.id,
        submitted_by_membership_id=context.membership.id if context.membership else None,
        title=payload.title.strip(),
        category=payload.category,
        priority=payload.priority,
        status=MatterIntakeStatus.NEW,
        requester_name=payload.requester_name.strip(),
        requester_email=payload.requester_email,
        business_unit=(payload.business_unit or "").strip() or None,
        description=payload.description.strip(),
        desired_by=payload.desired_by,
    )
    session.add(row)
    session.flush()
    record_from_context(
        session,
        context,
        action="intake.created",
        target_type="matter_intake_request",
        target_id=row.id,
        metadata={
            "title": row.title,
            "category": row.category,
            "priority": row.priority,
        },
    )
    from caseops_api.services.alert_dispatcher import (
        emit_workspace_alert,
        resolve_workspace_admin_recipients,
    )

    intake_reviewers = resolve_workspace_admin_recipients(
        session,
        company_id=context.company.id,
        roles=("owner", "admin", "partner"),
        exclude_membership_id=context.membership.id if context.membership else None,
    )
    if intake_reviewers:
        emit_workspace_alert(
            session,
            context=context,
            recipient_memberships=intake_reviewers,
            tier="in_app_only",
            event_type="intake_submitted",
            source_type="matter_intake",
            source_id=row.id,
            title=f"New matter intake: {row.title}"[:200],
            body=(
                f"{row.requester_name} submitted a {row.priority} priority intake request "
                f"({row.category})."
            )[:480],
            action_path="/app/intake",
            category="intake",
        )
    session.flush()
    return _record(session, row, context=context)


def list_intake_requests(
    session: Session,
    *,
    context: SessionContext,
    status_filter: str | None = None,
    assigned_to_me: bool = False,
) -> IntakeRequestListResponse:
    stmt = (
        select(MatterIntakeRequest)
        .where(MatterIntakeRequest.company_id == context.company.id)
        .order_by(MatterIntakeRequest.created_at.desc())
    )
    if status_filter:
        stmt = stmt.where(MatterIntakeRequest.status == status_filter)
    if assigned_to_me and context.membership is not None:
        stmt = stmt.where(
            MatterIntakeRequest.assigned_to_membership_id == context.membership.id
        )
    rows = list(session.scalars(stmt))
    return IntakeRequestListResponse(
        requests=_serialize_records(session, context=context, rows=rows)
    )


def update_intake_request(
    session: Session,
    *,
    context: SessionContext,
    request_id: str,
    payload: IntakeRequestUpdateRequest,
) -> IntakeRequestRecord:
    row = _load_request(session, context=context, request_id=request_id)
    changes: dict[str, Any] = {}
    if payload.status is not None and payload.status != row.status:
        row.status = payload.status
        changes["status"] = payload.status
    if payload.priority is not None and payload.priority != row.priority:
        row.priority = payload.priority
        changes["priority"] = payload.priority
    if payload.assigned_to_membership_id is not None:
        new_assignee = payload.assigned_to_membership_id or None
        if new_assignee != row.assigned_to_membership_id:
            if new_assignee is not None:
                # Validate the membership belongs to this company.
                ok = session.scalar(
                    select(CompanyMembership.id)
                    .where(CompanyMembership.id == new_assignee)
                    .where(CompanyMembership.company_id == context.company.id)
                )
                if ok is None:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Assignee is not a member of this company.",
                    )
            row.assigned_to_membership_id = new_assignee
            changes["assigned_to"] = new_assignee
    if payload.triage_notes is not None:
        row.triage_notes = payload.triage_notes.strip() or None
        changes["triage_notes_updated"] = True
    if changes:
        session.flush()
        record_from_context(
            session,
            context,
            action="intake.updated",
            target_type="matter_intake_request",
            target_id=row.id,
            metadata=changes,
        )
        session.flush()
    return _record(session, row, context=context)


def promote_intake_request(
    session: Session,
    *,
    context: SessionContext,
    request_id: str,
    payload: IntakeRequestPromoteRequest,
) -> IntakeRequestRecord:
    lock_matter_private_authority(session, company_id=context.company.id)
    row = _load_request(session, context=context, request_id=request_id)
    refusal = intake_promotion_refusal(row)
    if refusal is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=refusal)

    # Build the new matter. Keep it lean — the promoter can enrich from
    # the matter detail page afterwards. Matter description borrows
    # the intake description so the origin is preserved.
    matter_title = (payload.matter_title or row.title)[:255]
    client_name = row.business_unit or row.requester_name
    normalised_code = payload.matter_code.upper().strip()

    # Ram-BUG-003 (2026-04-22): the original promote dialog only asked
    # for matter_code; payload.practice_area arrived as None and the
    # Matter insert blew up on the NOT NULL constraint at flush
    # time, propagating as a generic 500 / "Could not promote
    # request" with no actionable detail. Resolve practice_area via
    # explicit payload → category map → fallback. The category enum
    # the intake form ships maps cleanly to the matter taxonomy used
    # in retrieval / recommendations, so the auto-derive is safe.
    _CATEGORY_TO_PRACTICE_AREA: dict[str, str] = {
        "contract_review": "commercial",
        "policy_question": "regulatory",
        "litigation_support": "litigation",
        "compliance": "regulatory",
        "employment": "employment",
        "ip_trademark": "ip",
        "m_and_a": "commercial",
        "regulatory": "regulatory",
        "other": "general",
    }
    resolved_practice_area = (
        (payload.practice_area or "").strip()
        or _CATEGORY_TO_PRACTICE_AREA.get((row.category or "").lower(), "general")
    )

    # Pre-flight uniqueness check — the (company_id, matter_code) unique
    # constraint would otherwise raise an IntegrityError on flush and
    # bubble up as a generic 500 / "Could not promote request" for the
    # frontend. Checking here lets us return a specific, actionable 400.
    # BUG-008 (2026-04-20): end users saw only the generic error with no
    # hint about why. Repro path: two intake requests promoted with the
    # same matter_code.
    existing_code = session.scalar(
        select(Matter.id).where(
            Matter.company_id == context.company.id,
            Matter.matter_code == normalised_code,
        )
    )
    if existing_code is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Matter code {normalised_code!r} is already in use for "
                "another matter in this workspace. Choose a different "
                "code and try again."
            ),
        )

    matter = Matter(
        company_id=context.company.id,
        matter_code=normalised_code,
        title=matter_title,
        client_name=client_name,
        practice_area=resolved_practice_area,
        forum_level=MatterForumLevel(payload.forum_level),
        status=MatterStatus.INTAKE,
        description=f"Promoted from intake request {row.id}. {row.description}"[
            :4000
        ],
    )
    session.add(matter)
    session.flush()
    from caseops_api.services.private_retrieval import (
        private_source_version,
        propagate_private_source_creation,
    )

    propagate_private_source_creation(
        session,
        company_id=context.company.id,
        actor_membership_id=context.membership.id,
        idempotency_key=f"matter-created-from-intake:{matter.id}",
        target_type="matter",
        target_id=matter.id,
        target_version=private_source_version(matter),
        reason_code="matter_created_from_intake",
    )

    row.linked_matter_id = matter.id
    row.status = MatterIntakeStatus.IN_PROGRESS
    session.flush()

    record_from_context(
        session,
        context,
        action="intake.promoted",
        target_type="matter_intake_request",
        target_id=row.id,
        matter_id=matter.id,
        metadata={
            "matter_id": matter.id,
            "matter_code": matter.matter_code,
        },
    )
    record_from_context(
        session,
        context,
        action="matter.created",
        target_type="matter",
        target_id=matter.id,
        matter_id=matter.id,
        metadata={
            "matter_code": matter.matter_code,
            "origin": "intake",
            "intake_request_id": row.id,
        },
    )
    session.flush()
    return _record(session, row, context=context)


__all__ = [
    "create_intake_request",
    "list_intake_requests",
    "promote_intake_request",
    "update_intake_request",
]
