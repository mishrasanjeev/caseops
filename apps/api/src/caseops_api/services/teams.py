"""Teams / departments service (Sprint 8c BG-026)."""
from __future__ import annotations

import json
from datetime import UTC, datetime
from typing import Any, Literal, NamedTuple
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    AuditEvent,
    Company,
    CompanyMembership,
    EmployeeProfile,
    EthicalWall,
    InAppNotification,
    InAppNotificationStatus,
    IpDocketQueue,
    IpDocketRecord,
    IpPortfolioSavedView,
    Matter,
    MatterAccessGrant,
    PrivateIndexGeneration,
    Team,
    TeamKind,
    TeamMembership,
    User,
)
from caseops_api.schemas.teams import (
    MatterSharedTeamGrantRecord,
    MatterSharedTeamsResponse,
    TeamAccessLevelLiteral,
    TeamActivityRecord,
    TeamAssignableMatterRecord,
    TeamAssignableMattersResponse,
    TeamAssignedMatterRecord,
    TeamBulkAssignMattersRequest,
    TeamBulkAssignMattersResponse,
    TeamCreateRequest,
    TeamDeletionBlocker,
    TeamDeletionImpact,
    TeamDetailResponse,
    TeamEligibleMemberRecord,
    TeamEligibleMembersResponse,
    TeamListResponse,
    TeamMatterAccessUpdateRequest,
    TeamMembershipRecord,
    TeamPermissionSummary,
    TeamReassignMattersResponse,
    TeamRecord,
    TeamUpdateRequest,
)
from caseops_api.services.assignment_memberships import (
    lock_company_memberships_for_assignment,
    require_locked_membership_capability,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.capabilities import membership_has_capability
from caseops_api.services.matter_access import (
    _ACCESS_LEVEL_RANK,
    _propagate_private_access_change,
    assert_access,
    normalize_matter_access_level,
    operational_ip_role_membership_ids_by_docket,
    stably_accessible_ip_docket_ids,
    visible_matters_filter,
    walled_access_manager_target_ids,
)
from caseops_api.services.record_access_policy import _active_grant_window
from caseops_api.services.session_context import SessionContext

_TERMINAL_IP_DOCKET_STATUSES = frozenset(
    {"archived", "abandoned", "transferred", "retired", "closed"}
)


class _IpRoleFenceEntry(NamedTuple):
    matter_id: str | None
    role_membership_ids: tuple[str, ...]


class _TeamMembershipSnapshot(NamedTuple):
    row_id: str
    membership_id: str


class _TeamMutationSnapshot(NamedTuple):
    name: str
    slug: str
    description: str | None
    kind: str
    department: str | None
    practice_area: str | None
    is_active: bool
    updated_at: datetime


def _team_mutation_snapshot(team: Team) -> _TeamMutationSnapshot:
    return _TeamMutationSnapshot(
        name=team.name,
        slug=team.slug,
        description=team.description,
        kind=str(team.kind),
        department=team.department,
        practice_area=team.practice_area,
        is_active=bool(team.is_active),
        updated_at=team.updated_at,
    )


def _invalidate_team_private_retrieval_cache(
    session: Session,
    *,
    company_id: str,
) -> None:
    """Clear in-process retrieval cache and advance active generation epoch."""
    from caseops_api.services.private_retrieval import (
        invalidate_private_retrieval_cache,
    )

    invalidate_private_retrieval_cache(company_id=company_id)
    generation = session.scalar(
        select(PrivateIndexGeneration)
        .where(
            PrivateIndexGeneration.company_id == company_id,
            PrivateIndexGeneration.state == "active",
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if generation is not None:
        generation.access_policy_generation += 1
        session.flush()


def _notify_team_members(
    session: Session,
    *,
    company_id: str,
    recipient_membership_ids: list[str] | set[str],
    event_type: str,
    source_type: str,
    source_id: str,
    title: str,
    body: str,
    matter_id: str | None = None,
    metadata: dict[str, object] | None = None,
    known_memberships: dict[str, CompanyMembership] | None = None,
) -> int:
    """Create one in-app notification per active recipient membership."""
    unique_ids = sorted({mid for mid in recipient_membership_ids if mid})
    if not unique_ids:
        return 0
    active_ids: list[str] = []
    unknown_ids: list[str] = []
    if known_memberships is not None:
        for mid in unique_ids:
            m = known_memberships.get(mid)
            if m is not None:
                if m.is_active and m.user is not None and m.user.is_active:
                    active_ids.append(mid)
            else:
                unknown_ids.append(mid)
    else:
        unknown_ids = unique_ids

    if unknown_ids:
        rows = session.scalars(
            select(CompanyMembership.id)
            .join(User, User.id == CompanyMembership.user_id)
            .where(
                CompanyMembership.company_id == company_id,
                CompanyMembership.id.in_(unknown_ids),
                CompanyMembership.is_active.is_(True),
                User.is_active.is_(True),
            )
            .order_by(CompanyMembership.id)
        ).all()
        active_ids.extend(rows)

    created = 0
    for mid in sorted(set(active_ids)):
        session.add(
            InAppNotification(
                company_id=company_id,
                recipient_membership_id=mid,
                event_type=event_type,
                source_type=source_type,
                source_id=source_id,
                matter_id=matter_id,
                title=title[:255],
                body=body,
                status=InAppNotificationStatus.UNREAD,
                metadata_json=dict(metadata or {}),
            )
        )
        created += 1
    return created


def _assert_active_locked_actor(
    session: Session,
    memberships: dict[str, CompanyMembership],
    *,
    context: SessionContext,
) -> CompanyMembership:
    actor = memberships.get(context.membership.id)
    if (
        actor is None
        or not actor.is_active
        or actor.user is None
        or not actor.user.is_active
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="An active company membership is required for team changes.",
        )
    require_locked_membership_capability(session, actor, "teams:manage")
    # Downstream access checks and audit creation must use the authoritative
    # instances that were refreshed while the Membership/User locks are held.
    context.membership = actor
    context.user = actor.user
    return actor


def _assert_active_locked_team_member_actor(
    session: Session,
    memberships: dict[str, CompanyMembership],
    *,
    context: SessionContext,
    team_id: str,
) -> tuple[CompanyMembership, bool]:
    """Allow either a teams:manage admin/owner OR an active Team Leader of team_id."""
    actor = memberships.get(context.membership.id)
    if (
        actor is None
        or not actor.is_active
        or actor.user is None
        or not actor.user.is_active
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="An active company membership is required for team changes.",
        )
    context.membership = actor
    context.user = actor.user
    if membership_has_capability(session, actor, "teams:manage"):
        return actor, True
    is_lead = session.scalar(
        select(TeamMembership.id)
        .join(Team, Team.id == TeamMembership.team_id)
        .where(
            Team.id == team_id,
            Team.company_id == context.company.id,
            Team.is_active.is_(True),
            TeamMembership.membership_id == actor.id,
            TeamMembership.is_lead.is_(True),
        )
        .limit(1)
    )
    if is_lead is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "Only workspace owners, admins, or the active Team Leader of "
                "this team can manage its members."
            ),
        )
    return actor, False


def _assert_unique_team_name_and_slug(
    session: Session,
    *,
    company_id: str,
    name: str | None = None,
    slug: str | None = None,
    exclude_team_id: str | None = None,
) -> None:
    if name is not None:
        stmt = select(Team.id).where(
            Team.company_id == company_id,
            func.lower(func.trim(Team.name)) == name.strip().lower(),
        )
        if exclude_team_id is not None:
            stmt = stmt.where(Team.id != exclude_team_id)
        if session.scalar(stmt.limit(1)) is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "code": "duplicate_team_name",
                    "field": "name",
                    "message": f"A team named {name.strip()!r} already exists in this workspace.",
                },
            )
    if slug is not None:
        stmt = select(Team.id).where(
            Team.company_id == company_id,
            func.lower(Team.slug) == slug.strip().lower(),
        )
        if exclude_team_id is not None:
            stmt = stmt.where(Team.id != exclude_team_id)
        if session.scalar(stmt.limit(1)) is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "code": "duplicate_team_slug",
                    "field": "slug",
                    "message": (
                        f"A team with slug {slug.strip()!r} already exists in this workspace."
                    ),
                },
            )


def _lock_team_company(session: Session, *, company_id: str) -> None:
    # Take Company before Membership/User/Team. NO KEY UPDATE serializes
    # scoping and team writers without blocking other writers' FK checks.
    active = session.scalar(
        select(Company.is_active)
        .where(Company.id == company_id)
        .with_for_update(of=Company, key_share=True)
    )
    if active is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Company not found."
        )
    if not active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Company is inactive."
        )


def _load_team(
    session: Session,
    *,
    context: SessionContext,
    team_id: str,
    for_update: bool = False,
) -> Team:
    statement = (
        select(Team)
        .where(Team.id == team_id)
        .where(Team.company_id == context.company.id)
    )
    if for_update:
        statement = statement.with_for_update(of=Team).execution_options(
            populate_existing=True
        )
    team = session.scalar(statement)
    if team is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Team not found."
        )
    return team


def _team_membership_snapshot(
    session: Session,
    *,
    team_id: str,
    for_update: bool = False,
) -> tuple[_TeamMembershipSnapshot, ...]:
    statement = (
        select(TeamMembership.id, TeamMembership.membership_id)
        .where(TeamMembership.team_id == team_id)
        .order_by(TeamMembership.membership_id, TeamMembership.id)
    )
    if for_update:
        statement = statement.with_for_update(of=TeamMembership)
    return tuple(
        _TeamMembershipSnapshot(row_id=row.id, membership_id=row.membership_id)
        for row in session.execute(statement)
    )


def _team_has_access_dependencies(
    session: Session,
    *,
    company_id: str,
    team_id: str,
) -> bool:
    # Historical and scheduled ACL rows deliberately retain the strict fence.
    dependencies = [
        session.scalar(
            select(
                select(model.id)
                .where(model.company_id == company_id, team_column == team_id)
                .exists()
            )
        )
        for model, team_column in (
            (Matter, Matter.team_id),
            (MatterAccessGrant, MatterAccessGrant.team_id),
            (EthicalWall, EthicalWall.excluded_team_id),
        )
    ]
    return any(dependencies)


def _operational_ip_role_fence_snapshot(
    session: Session,
    *,
    company_id: str,
    membership_scope: set[str] | None,
    include_empty: bool = False,
    linked_only: bool = False,
    team_id: str | None = None,
) -> dict[str, _IpRoleFenceEntry]:
    if team_id is not None and not _team_has_access_dependencies(
        session, company_id=company_id, team_id=team_id,
    ):
        return {}
    # Columns, not entities: a tenant-wide fence must not load every docket.
    statement = select(IpDocketRecord.id, IpDocketRecord.matter_id).where(
        IpDocketRecord.company_id == company_id,
        IpDocketRecord.is_active.is_(True),
        IpDocketRecord.archived_by_matter_disposal.is_(False),
        IpDocketRecord.status.notin_(_TERMINAL_IP_DOCKET_STATUSES),
    )
    if linked_only:
        statement = statement.where(IpDocketRecord.matter_id.is_not(None))
    dockets = session.execute(statement.order_by(IpDocketRecord.id)).all()
    roles_by_docket = operational_ip_role_membership_ids_by_docket(
        session,
        company_id=company_id,
        dockets={docket.id: docket.matter_id for docket in dockets},
    )
    snapshot: dict[str, _IpRoleFenceEntry] = {}
    for docket in dockets:
        role_ids = set(roles_by_docket.get(docket.id, ()))
        if membership_scope is not None:
            role_ids &= membership_scope
        if not role_ids and not include_empty:
            continue
        snapshot[docket.id] = _IpRoleFenceEntry(
            matter_id=docket.matter_id,
            role_membership_ids=tuple(sorted(role_ids)),
        )
    return snapshot


def _lock_ip_role_fence_parents(
    session: Session,
    *,
    company_id: str,
    expected: dict[str, _IpRoleFenceEntry],
    membership_scope: set[str] | None,
    include_empty: bool = False,
    linked_only: bool = False,
    team_id: str | None = None,
) -> tuple[list[Matter], list[IpDocketRecord]]:
    matter_ids = sorted(
        {
            entry.matter_id
            for entry in expected.values()
            if entry.matter_id is not None
        }
    )
    matters = (
        list(
            session.scalars(
                select(Matter)
                .where(Matter.company_id == company_id, Matter.id.in_(matter_ids))
                .order_by(Matter.id)
                .with_for_update(of=Matter)
                .execution_options(populate_existing=True)
            )
        )
        if matter_ids
        else []
    )
    if {matter.id for matter in matters} != set(matter_ids):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A linked Matter changed while team access was being updated.",
        )

    docket_ids = sorted(expected)
    dockets = (
        list(
            session.scalars(
                select(IpDocketRecord)
                .where(
                    IpDocketRecord.company_id == company_id,
                    IpDocketRecord.id.in_(docket_ids),
                )
                .order_by(IpDocketRecord.id)
                .with_for_update(of=IpDocketRecord)
                .execution_options(populate_existing=True)
            )
        )
        if docket_ids
        else []
    )
    if {docket.id for docket in dockets} != set(docket_ids):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An IP record changed while team access was being updated.",
        )
    current = _operational_ip_role_fence_snapshot(
        session,
        company_id=company_id,
        membership_scope=membership_scope,
        include_empty=include_empty,
        linked_only=linked_only,
        team_id=team_id,
    )
    if current != expected:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "ip_team_access_responsibility_changed",
                "message": "Operational IP responsibility changed; retry the team update.",
            },
        )
    return matters, dockets


def _assert_ip_role_access_survives_team_change(
    session: Session,
    *,
    context: SessionContext,
    expected: dict[str, _IpRoleFenceEntry],
    dockets: list[IpDocketRecord],
    memberships: dict[str, CompanyMembership],
) -> None:
    by_id = {docket.id: docket for docket in dockets}
    docket_ids_by_membership: dict[str, list[str]] = {}
    for docket_id, entry in sorted(expected.items()):
        for membership_id in entry.role_membership_ids:
            docket_ids_by_membership.setdefault(membership_id, []).append(docket_id)
    blocked: dict[str, list[str]] = {}
    # One set-based access check per role membership, never one per docket.
    for membership_id, docket_ids in sorted(docket_ids_by_membership.items()):
        membership = memberships.get(membership_id)
        if (
            membership is None
            or not membership.is_active
            or membership.user is None
            or not membership.user.is_active
        ):
            blocked[membership_id] = docket_ids
            continue
        member_context = SessionContext(
            company=context.company,
            membership=membership,
            user=membership.user,
        )
        accessible = stably_accessible_ip_docket_ids(
            session,
            context=member_context,
            dockets=[by_id[docket_id] for docket_id in docket_ids],
        )
        missing = [docket_id for docket_id in docket_ids if docket_id not in accessible]
        if missing:
            blocked[membership_id] = missing
    if blocked:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "ip_team_access_responsibility_handoff_required",
                "message": (
                    "Reassign every live linked-IP responsibility before this "
                    "team access change."
                ),
                "blocked_membership_ids": sorted(blocked),
                "blocked_ip_docket_ids": sorted(
                    {docket_id for docket_ids in blocked.values() for docket_id in docket_ids}
                ),
            },
        )


def _assert_fence_unchanged_before_parent_locks(
    session: Session,
    *,
    company_id: str,
    expected: dict[str, _IpRoleFenceEntry],
    membership_scope: set[str] | None,
    include_empty: bool = False,
    linked_only: bool = False,
    team_id: str | None = None,
) -> None:
    if _operational_ip_role_fence_snapshot(
        session,
        company_id=company_id,
        membership_scope=membership_scope,
        include_empty=include_empty,
        linked_only=linked_only,
        team_id=team_id,
    ) == expected:
        return
    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={
            "code": "ip_team_access_responsibility_changed",
            "message": "Operational IP responsibility changed; retry the team update.",
        },
    )


def _lock_whole_team_access_fence(
    session: Session,
    *,
    context: SessionContext,
    team_id: str,
) -> tuple[
    Team,
    dict[str, CompanyMembership],
    dict[str, _IpRoleFenceEntry],
    list[Matter],
    list[IpDocketRecord],
]:
    advisory_team = _load_team(session, context=context, team_id=team_id)
    team_snapshot = _team_mutation_snapshot(advisory_team)
    team_memberships = _team_membership_snapshot(session, team_id=team_id)
    membership_scope = {row.membership_id for row in team_memberships}
    expected = _operational_ip_role_fence_snapshot(
        session,
        company_id=context.company.id,
        membership_scope=membership_scope,
        team_id=team_id,
    )
    _lock_team_company(session, company_id=context.company.id)
    memberships = lock_company_memberships_for_assignment(
        session,
        company_id=context.company.id,
        membership_ids={*membership_scope, context.membership.id},
    )
    _assert_active_locked_actor(session, memberships, context=context)
    team = _load_team(
        session,
        context=context,
        team_id=team_id,
        for_update=True,
    )
    if _team_mutation_snapshot(team) != team_snapshot:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Team changed; retry the team update.",
        )
    if _team_membership_snapshot(
        session,
        team_id=team.id,
        for_update=True,
    ) != team_memberships:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Team membership changed; retry the team update.",
        )
    _assert_fence_unchanged_before_parent_locks(
        session,
        company_id=context.company.id,
        expected=expected,
        membership_scope=membership_scope,
        team_id=team_id,
    )
    matters, dockets = _lock_ip_role_fence_parents(
        session,
        company_id=context.company.id,
        expected=expected,
        membership_scope=membership_scope,
        team_id=team_id,
    )
    return team, memberships, expected, matters, dockets


def _lock_single_team_member_access_fence(
    session: Session,
    *,
    context: SessionContext,
    team_id: str,
    membership_id: str,
    expected_team_membership_id: str | None,
) -> tuple[
    Team,
    TeamMembership,
    dict[str, CompanyMembership],
    dict[str, _IpRoleFenceEntry],
    list[Matter],
    list[IpDocketRecord],
]:
    advisory_is_manager = membership_has_capability(
        session, context.membership, "teams:manage"
    )
    if not advisory_is_manager:
        advisory_lead = session.scalar(
            select(TeamMembership.id)
            .join(Team, Team.id == TeamMembership.team_id)
            .where(
                Team.id == team_id,
                Team.company_id == context.company.id,
                Team.is_active.is_(True),
                TeamMembership.membership_id == context.membership.id,
                TeamMembership.is_lead.is_(True),
            )
            .limit(1)
        )
        if advisory_lead is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    "Only workspace owners, admins, or the active Team Leader "
                    "of this team can manage its members."
                ),
            )
    advisory_team = _load_team(session, context=context, team_id=team_id)
    team_snapshot = _team_mutation_snapshot(advisory_team)
    advisory_row = session.execute(
        select(TeamMembership.id, TeamMembership.membership_id).where(
            TeamMembership.team_id == advisory_team.id,
            TeamMembership.membership_id == membership_id,
        )
    ).one_or_none()
    if (
        advisory_row is not None
        and expected_team_membership_id is not None
        and advisory_row.id != expected_team_membership_id
    ):
        advisory_row = None
    if advisory_row is None and expected_team_membership_id is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Member is not on this team.",
        )
    membership_scope = {membership_id}
    expected = (
        _operational_ip_role_fence_snapshot(
            session,
            company_id=context.company.id,
            membership_scope=membership_scope,
            team_id=team_id,
        )
        if advisory_row is not None
        else {}
    )
    _lock_team_company(session, company_id=context.company.id)
    memberships = lock_company_memberships_for_assignment(
        session,
        company_id=context.company.id,
        membership_ids={membership_id, context.membership.id},
    )
    actor, is_manager = _assert_active_locked_team_member_actor(
        session,
        memberships,
        context=context,
        team_id=team_id,
    )
    team = _load_team(
        session,
        context=context,
        team_id=team_id,
        for_update=True,
    )
    if not is_manager:
        locked_lead = session.scalar(
            select(TeamMembership.id)
            .where(
                TeamMembership.team_id == team.id,
                TeamMembership.membership_id == actor.id,
                TeamMembership.is_lead.is_(True),
            )
            .with_for_update(of=TeamMembership)
        )
        if not team.is_active or locked_lead is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    "Only workspace owners, admins, or the active Team Leader "
                    "of this team can manage its members."
                ),
            )
    if advisory_row is None:
        raise _team_membership_changed()
    if _team_mutation_snapshot(team) != team_snapshot:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Team changed; retry the team update.",
        )
    row = session.scalar(
        select(TeamMembership)
        .where(
            TeamMembership.id == advisory_row.id,
            TeamMembership.team_id == team.id,
            TeamMembership.membership_id == membership_id,
        )
        .with_for_update(of=TeamMembership)
        .execution_options(populate_existing=True)
    )
    if row is None:
        if expected_team_membership_id is not None:
            raise _team_membership_changed()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Team membership changed; retry the team update.",
        )
    if not is_manager and row.is_lead:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only workspace owners or admins can remove or replace a Team Leader.",
        )
    _assert_fence_unchanged_before_parent_locks(
        session,
        company_id=context.company.id,
        expected=expected,
        membership_scope=membership_scope,
        team_id=team_id,
    )
    matters, dockets = _lock_ip_role_fence_parents(
        session,
        company_id=context.company.id,
        expected=expected,
        membership_scope=membership_scope,
        team_id=team_id,
    )
    return team, row, memberships, expected, matters, dockets


def _membership_records(
    session: Session, team_id: str
) -> list[TeamMembershipRecord]:
    rows = session.execute(
        select(
            TeamMembership.id,
            TeamMembership.team_id,
            TeamMembership.membership_id,
            TeamMembership.is_lead,
            TeamMembership.created_at,
            User.full_name,
            User.email,
        )
        .join(
            CompanyMembership,
            CompanyMembership.id == TeamMembership.membership_id,
        )
        .join(User, User.id == CompanyMembership.user_id)
        .where(TeamMembership.team_id == team_id)
        .order_by(
            TeamMembership.is_lead.desc(),
            User.full_name.asc(),
        )
    ).all()
    return [
        TeamMembershipRecord(
            id=row.id,
            team_id=row.team_id,
            membership_id=row.membership_id,
            member_name=row.full_name,
            member_email=row.email,
            is_lead=row.is_lead,
            created_at=row.created_at,
        )
        for row in rows
    ]


def _assigned_matter_counts_by_team(
    session: Session,
    *,
    company_id: str,
    team_ids: list[str],
) -> dict[str, int]:
    if not team_ids:
        return {}
    now = datetime.now(UTC)
    matters_by_team: dict[str, set[str]] = {tid: set() for tid in team_ids}
    primary_rows = session.execute(
        select(Matter.team_id, Matter.id).where(
            Matter.company_id == company_id,
            Matter.team_id.in_(team_ids),
        )
    ).all()
    for row in primary_rows:
        if row.team_id is not None:
            matters_by_team.setdefault(row.team_id, set()).add(row.id)
    grant_rows = session.execute(
        select(MatterAccessGrant.team_id, MatterAccessGrant.matter_id).where(
            MatterAccessGrant.company_id == company_id,
            MatterAccessGrant.team_id.in_(team_ids),
            MatterAccessGrant.matter_id.is_not(None),
            _active_grant_window(now),
        )
    ).all()
    for row in grant_rows:
        if row.team_id is not None and row.matter_id is not None:
            matters_by_team.setdefault(row.team_id, set()).add(row.matter_id)
    return {tid: len(mids) for tid, mids in matters_by_team.items()}


def _team_record(
    session: Session,
    team: Team,
    *,
    context: SessionContext | None = None,
    can_manage_team: bool | None = None,
    assigned_matter_count: int | None = None,
) -> TeamRecord:
    members = _membership_records(session, team.id)
    lead = next((m for m in members if m.is_lead), None)
    if can_manage_team is None and context is not None:
        can_manage_team = membership_has_capability(
            session, context.membership, "teams:manage"
        )
    actor_is_manager = bool(can_manage_team)
    actor_membership_id = context.membership.id if context is not None else None
    is_current_user_member = (
        any(m.membership_id == actor_membership_id for m in members)
        if actor_membership_id
        else False
    )
    is_current_user_lead = (
        any(m.membership_id == actor_membership_id and m.is_lead for m in members)
        if actor_membership_id
        else False
    )
    if assigned_matter_count is None:
        assigned_matter_count = _assigned_matter_counts_by_team(
            session,
            company_id=team.company_id,
            team_ids=[team.id],
        ).get(team.id, 0)
    return TeamRecord(
        id=team.id,
        company_id=team.company_id,
        name=team.name,
        slug=team.slug,
        description=team.description,
        kind=team.kind,  # type: ignore[arg-type]
        department=team.department,
        practice_area=team.practice_area,
        is_active=team.is_active,
        member_count=len(members),
        members=members,
        leader_membership_id=lead.membership_id if lead else None,
        leader_name=lead.member_name if lead else None,
        leader_email=lead.member_email if lead else None,
        assigned_matter_count=assigned_matter_count,
        can_manage_team=actor_is_manager,
        can_manage_members=actor_is_manager or (bool(team.is_active) and is_current_user_lead),
        is_current_user_lead=is_current_user_lead,
        is_current_user_member=is_current_user_member,
        created_at=team.created_at,
        updated_at=team.updated_at,
    )


def list_teams(
    session: Session, *, context: SessionContext
) -> TeamListResponse:
    rows = list(
        session.scalars(
            select(Team)
            .where(Team.company_id == context.company.id)
            .order_by(Team.is_active.desc(), Team.name.asc())
        )
    )
    scoping = session.scalar(
        select(Company.team_scoping_enabled).where(
            Company.id == context.company.id
        )
    )
    can_manage_team = membership_has_capability(
        session, context.membership, "teams:manage"
    )
    counts = _assigned_matter_counts_by_team(
        session,
        company_id=context.company.id,
        team_ids=[t.id for t in rows],
    )
    return TeamListResponse(
        teams=[
            _team_record(
                session,
                t,
                context=context,
                can_manage_team=can_manage_team,
                assigned_matter_count=counts.get(t.id, 0),
            )
            for t in rows
        ],
        team_scoping_enabled=bool(scoping),
    )


def create_team(
    session: Session,
    *,
    context: SessionContext,
    payload: TeamCreateRequest,
    commit: bool = False,
) -> TeamRecord:
    initial_ids: set[str] = set(payload.member_membership_ids)
    if payload.leader_membership_id:
        initial_ids.add(payload.leader_membership_id)
    _lock_team_company(session, company_id=context.company.id)
    memberships = lock_company_memberships_for_assignment(
        session,
        company_id=context.company.id,
        membership_ids={context.membership.id, *initial_ids},
    )
    _assert_active_locked_actor(session, memberships, context=context)
    _assert_unique_team_name_and_slug(
        session,
        company_id=context.company.id,
        name=payload.name,
        slug=payload.slug,
    )
    for mid in sorted(initial_ids):
        m = memberships.get(mid)
        if m is None or not m.is_active or m.user is None or not m.user.is_active:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    "One or more selected members do not belong to this workspace "
                    "or are inactive."
                ),
            )

    team = Team(
        company_id=context.company.id,
        name=payload.name.strip(),
        slug=payload.slug.strip(),
        description=(payload.description or "").strip() or None,
        kind=TeamKind(payload.kind),
        department=(payload.department or "").strip() or None,
        practice_area=(payload.practice_area or "").strip() or None,
    )
    session.add(team)
    session.flush()
    record_from_context(
        session,
        context,
        action="team.created",
        target_type="team",
        target_id=team.id,
        metadata={
            "name": team.name,
            "slug": team.slug,
            "kind": team.kind,
            "department": team.department,
            "practice_area": team.practice_area,
            "leader_membership_id": payload.leader_membership_id,
            "initial_member_count": len(initial_ids),
        },
    )
    for mid in sorted(initial_ids):
        is_lead = mid == payload.leader_membership_id
        row = TeamMembership(
            team_id=team.id,
            membership_id=mid,
            is_lead=is_lead,
        )
        session.add(row)
        session.flush()
        record_from_context(
            session,
            context,
            action="team_membership.added",
            target_type="team_membership",
            target_id=row.id,
            metadata={"team_id": team.id, "membership_id": mid, "is_lead": is_lead},
        )
        _notify_team_members(
            session,
            company_id=context.company.id,
            recipient_membership_ids=[mid],
            event_type="team.leader_appointed" if is_lead else "team.member_added",
            source_type="team_membership",
            source_id=f"{row.id}:created",
            title=(
                f"Appointed as Team Leader of {team.name}"
                if is_lead
                else f"Added to team {team.name}"
            ),
            body=(
                f"You have been appointed as the Team Leader of {team.name}."
                if is_lead
                else f"You have been added as a member of {team.name}."
            ),
            metadata={"team_id": team.id, "team_name": team.name, "is_lead": is_lead},
            known_memberships=memberships,
        )
    if initial_ids:
        _invalidate_team_private_retrieval_cache(session, company_id=context.company.id)
    session.flush()
    result = _team_record(
        session,
        team,
        context=context,
        can_manage_team=True,
        assigned_matter_count=0,
    )
    if commit:
        session.commit()
    return result


def update_team(
    session: Session,
    *,
    context: SessionContext,
    team_id: str,
    payload: TeamUpdateRequest,
    commit: bool = False,
) -> TeamRecord:
    advisory_team = _load_team(session, context=context, team_id=team_id)
    team_snapshot = _team_mutation_snapshot(advisory_team)
    deactivating = payload.is_active is False and advisory_team.is_active
    if deactivating:
        team, memberships, role_fence, _matters, dockets = (
            _lock_whole_team_access_fence(
                session,
                context=context,
                team_id=team_id,
            )
        )
    else:
        _lock_team_company(session, company_id=context.company.id)
        memberships = lock_company_memberships_for_assignment(
            session,
            company_id=context.company.id,
            membership_ids={context.membership.id},
        )
        _assert_active_locked_actor(session, memberships, context=context)
        team = _load_team(
            session,
            context=context,
            team_id=team_id,
            for_update=True,
        )
        if _team_mutation_snapshot(team) != team_snapshot:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Team changed; retry the team update.",
            )
    if payload.name is not None or payload.slug is not None:
        _assert_unique_team_name_and_slug(
            session,
            company_id=context.company.id,
            name=payload.name,
            slug=payload.slug,
            exclude_team_id=team.id,
        )

    changes: dict[str, object] = {}
    before_fields: dict[str, object] = {}
    after_fields: dict[str, object] = {}
    active_changed = False
    if payload.name is not None and payload.name.strip() != team.name:
        before_fields["name"] = team.name
        team.name = payload.name.strip()
        after_fields["name"] = team.name
        changes["name"] = team.name
    if payload.slug is not None and payload.slug.strip() != team.slug:
        before_fields["slug"] = team.slug
        team.slug = payload.slug.strip()
        after_fields["slug"] = team.slug
        changes["slug"] = team.slug
    if "description" in payload.model_fields_set:
        new_desc = (payload.description or "").strip() or None
        if new_desc != team.description:
            before_fields["description"] = team.description
            team.description = new_desc
            after_fields["description"] = team.description
            changes["description_updated"] = True
    if payload.kind is not None and TeamKind(payload.kind) != team.kind:
        before_fields["kind"] = str(team.kind)
        team.kind = TeamKind(payload.kind)
        after_fields["kind"] = str(team.kind)
        changes["kind"] = team.kind
    if "department" in payload.model_fields_set:
        new_dept = (payload.department or "").strip() or None
        if new_dept != team.department:
            before_fields["department"] = team.department
            team.department = new_dept
            after_fields["department"] = team.department
            changes["department"] = team.department
    if "practice_area" in payload.model_fields_set:
        new_pa = (payload.practice_area or "").strip() or None
        if new_pa != team.practice_area:
            before_fields["practice_area"] = team.practice_area
            team.practice_area = new_pa
            after_fields["practice_area"] = team.practice_area
            changes["practice_area"] = team.practice_area
    if payload.is_active is not None and payload.is_active != team.is_active:
        before_fields["is_active"] = team.is_active
        team.is_active = payload.is_active
        after_fields["is_active"] = team.is_active
        changes["is_active"] = team.is_active
        active_changed = True
    if changes:
        session.flush()
        if deactivating:
            _assert_ip_role_access_survives_team_change(
                session,
                context=context,
                expected=role_fence,
                dockets=dockets,
                memberships=memberships,
            )
        if active_changed:
            _invalidate_team_private_retrieval_cache(
                session, company_id=context.company.id
            )
        changes["before"] = before_fields
        changes["after"] = after_fields
        record_from_context(
            session,
            context,
            action="team.updated",
            target_type="team",
            target_id=team.id,
            metadata=changes,
        )
        session.flush()
    result = _team_record(session, team, context=context, can_manage_team=True)
    if commit:
        session.commit()
    return result


def _team_deletion_impact(
    session: Session, *, company_id: str, team: Team
) -> TeamDeletionImpact:
    """One statement; the delete dialog and the DELETE guard both read it.

    A team delete must never widen who can see a record: with team scoping on,
    matters on the team would become firm-wide, and a live (or scheduled)
    ethical wall that excludes the team would be cascade-deleted. Live team
    grants are removed (access narrows) and are reported, not blocked.
    """

    now = datetime.now(UTC)

    def count(model: Any, *conditions: Any) -> Any:
        return (
            select(func.count())
            .select_from(model)
            .where(*conditions)
            .scalar_subquery()
        )

    row = session.execute(
        select(
            count(TeamMembership, TeamMembership.team_id == team.id).label("members"),
            select(Company.team_scoping_enabled)
            .where(Company.id == company_id)
            .scalar_subquery()
            .label("scoping"),
            count(Matter, Matter.company_id == company_id, Matter.team_id == team.id).label(
                "matters"
            ),
            count(
                EthicalWall,
                EthicalWall.company_id == company_id,
                EthicalWall.excluded_team_id == team.id,
                EthicalWall.revoked_at.is_(None),
                or_(EthicalWall.expires_at.is_(None), EthicalWall.expires_at > now),
            ).label("walls"),
            count(
                MatterAccessGrant,
                MatterAccessGrant.company_id == company_id,
                MatterAccessGrant.team_id == team.id,
                MatterAccessGrant.revoked_at.is_(None),
                or_(MatterAccessGrant.expires_at.is_(None), MatterAccessGrant.expires_at > now),
            ).label("grants"),
            count(
                IpDocketQueue,
                IpDocketQueue.company_id == company_id,
                IpDocketQueue.team_id == team.id,
            ).label("queues"),
            count(
                IpPortfolioSavedView,
                IpPortfolioSavedView.company_id == company_id,
                IpPortfolioSavedView.team_id == team.id,
            ).label("views"),
        )
    ).one()
    scoping = bool(row.scoping)
    blocked_by: list[TeamDeletionBlocker] = []
    if scoping and row.matters:
        blocked_by.append("scoped_matters")
    if row.walls:
        blocked_by.append("ethical_walls")
    return TeamDeletionImpact(
        team_id=team.id,
        team_name=team.name,
        member_count=int(row.members),
        team_scoping_enabled=scoping,
        scoped_matter_count=int(row.matters),
        live_ethical_wall_count=int(row.walls),
        live_access_grant_count=int(row.grants),
        shared_ip_queue_count=int(row.queues),
        shared_ip_view_count=int(row.views),
        can_delete=not blocked_by,
        blocked_by=blocked_by,
    )


def _plural(count: int, noun: str) -> str:
    return f"{count} {noun}{'' if count == 1 else 's'}"


def _refuse_widening_delete(impact: TeamDeletionImpact) -> None:
    if impact.can_delete:
        return
    scoped = impact.scoped_matter_count if "scoped_matters" in impact.blocked_by else 0
    walls = impact.live_ethical_wall_count
    reasons: list[str] = []
    steps: list[str] = []
    if scoped:
        reasons.append(
            f"open {_plural(scoped, 'matter')} that only its members can see to the "
            "rest of the firm"
        )
        steps.append("move those matters to another team or firm-wide")
    if walls:
        verb = "excludes" if walls == 1 else "exclude"
        reasons.append(f"lift {_plural(walls, 'ethical wall')} that {verb} this team")
        steps.append("revoke those walls")
    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={
            "code": "team_delete_would_widen_access",
            "message": (
                f"Deleting {impact.team_name} would {' and '.join(reasons)}. "
                f"First {' and '.join(steps)}, then delete the team."
            ),
            "scoped_matter_count": scoped,
            "ethical_wall_count": walls,
        },
    )


def get_team_deletion_impact(
    session: Session, *, context: SessionContext, team_id: str
) -> TeamDeletionImpact:
    team = _load_team(session, context=context, team_id=team_id)
    return _team_deletion_impact(session, company_id=context.company.id, team=team)


def delete_team(
    session: Session,
    *,
    context: SessionContext,
    team_id: str,
    commit: bool = False,
) -> None:
    team, memberships, role_fence, matters, dockets = _lock_whole_team_access_fence(
        session,
        context=context,
        team_id=team_id,
    )
    # Company and Team are locked: scoping cannot flip, and a matter, wall or
    # grant cannot newly reference this team (their FK checks wait on the lock).
    impact = _team_deletion_impact(session, company_id=context.company.id, team=team)
    _refuse_widening_delete(impact)
    team_slug = team.slug
    session.delete(team)
    session.flush()
    for matter in matters:
        session.expire(matter, ["team_id"])
    _assert_ip_role_access_survives_team_change(
        session,
        context=context,
        expected=role_fence,
        dockets=dockets,
        memberships=memberships,
    )
    _invalidate_team_private_retrieval_cache(
        session, company_id=context.company.id
    )
    record_from_context(
        session,
        context,
        action="team.deleted",
        target_type="team",
        target_id=team_id,
        # What the delete changed, as the confirmation stated it.
        metadata={
            "name": impact.team_name,
            "slug": team_slug,
            "member_count": impact.member_count,
            "team_scoping_enabled": impact.team_scoping_enabled,
            "matters_left_without_team": impact.scoped_matter_count,
            "access_grants_removed": impact.live_access_grant_count,
            "shared_ip_queues_deleted": impact.shared_ip_queue_count,
            "shared_ip_views_deleted": impact.shared_ip_view_count,
        },
    )
    session.flush()
    if commit:
        session.commit()


def _set_team_member_lead(
    session: Session,
    *,
    context: SessionContext,
    row: TeamMembership,
    is_lead: bool,
    team_name: str | None = None,
    known_memberships: dict[str, CompanyMembership] | None = None,
) -> bool:
    if row.is_lead == is_lead:
        return False
    previous_is_lead = row.is_lead
    row.is_lead = is_lead
    record_from_context(
        session,
        context,
        action="team_membership.updated",
        target_type="team_membership",
        target_id=row.id,
        metadata={
            "team_id": row.team_id,
            "membership_id": row.membership_id,
            "before": {"is_lead": previous_is_lead},
            "after": {"is_lead": is_lead},
        },
    )
    label = team_name or "your team"
    _notify_team_members(
        session,
        company_id=context.company.id,
        recipient_membership_ids=[row.membership_id],
        event_type="team.leader_appointed" if is_lead else "team.leader_removed",
        source_type="team_membership",
        source_id=f"{row.id}:lead:{uuid4().hex[:12]}",
        title=(
            f"Appointed as Team Leader of {label}"
            if is_lead
            else f"Team Leader role updated on {label}"
        ),
        body=(
            f"You have been appointed as a Team Leader of {label}."
            if is_lead
            else f"Your Team Leader role on {label} has been removed; you remain a team member."
        ),
        metadata={"team_id": row.team_id, "team_name": label, "is_lead": is_lead},
        known_memberships=known_memberships,
    )
    return True


def add_team_member(
    session: Session,
    *,
    context: SessionContext,
    team_id: str,
    membership_id: str,
    is_lead: bool = False,
    commit: bool = False,
) -> TeamRecord:
    _lock_team_company(session, company_id=context.company.id)
    memberships = lock_company_memberships_for_assignment(
        session,
        company_id=context.company.id,
        membership_ids={context.membership.id, membership_id},
    )
    locked_actor = memberships.get(context.membership.id)
    if (
        locked_actor is not None
        and locked_actor.is_active
        and locked_actor.user is not None
        and locked_actor.user.is_active
        and membership_has_capability(session, locked_actor, "teams:manage")
    ):
        actor = _assert_active_locked_actor(session, memberships, context=context)
        is_manager = True
    else:
        actor, is_manager = _assert_active_locked_team_member_actor(
            session,
            memberships,
            context=context,
            team_id=team_id,
        )
    if not is_manager and is_lead:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Team Leaders cannot appoint or modify Team Leader status.",
        )
    membership = memberships.get(membership_id)
    if (
        membership is None
        or not membership.is_active
        or membership.user is None
        or not membership.user.is_active
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Membership does not belong to this company or is inactive.",
        )
    team = _load_team(
        session,
        context=context,
        team_id=team_id,
        for_update=True,
    )
    if not is_manager:
        locked_lead = session.scalar(
            select(TeamMembership.id)
            .where(
                TeamMembership.team_id == team.id,
                TeamMembership.membership_id == actor.id,
                TeamMembership.is_lead.is_(True),
            )
            .with_for_update(of=TeamMembership)
        )
        if not team.is_active or locked_lead is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    "Only workspace owners, admins, or the active Team Leader "
                    "of this team can manage its members."
                ),
            )

    row = session.scalar(
        select(TeamMembership)
        .where(TeamMembership.team_id == team.id)
        .where(TeamMembership.membership_id == membership_id)
        .with_for_update(of=TeamMembership)
        .execution_options(populate_existing=True)
    )
    if row is not None:
        if not is_manager:
            if row.is_lead != is_lead:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Team Leaders cannot appoint or modify Team Leader status.",
                )
            result = _team_record(session, team, context=context, can_manage_team=False)
            if commit:
                session.commit()
            return result
        # Preserve legacy add/upsert callers. The checkbox uses update only.
        _set_team_member_lead(
            session,
            context=context,
            row=row,
            is_lead=is_lead,
            team_name=team.name,
            known_memberships=memberships,
        )
        result = _team_record(session, team, context=context, can_manage_team=True)
        if commit:
            session.commit()
        return result

    row = TeamMembership(
        team_id=team.id,
        membership_id=membership_id,
        is_lead=is_lead,
    )
    session.add(row)
    session.flush()
    _invalidate_team_private_retrieval_cache(
        session, company_id=context.company.id
    )
    record_from_context(
        session,
        context,
        action="team_membership.added",
        target_type="team_membership",
        target_id=row.id,
        metadata={"team_id": team.id, "membership_id": membership_id, "is_lead": is_lead},
    )
    _notify_team_members(
        session,
        company_id=context.company.id,
        recipient_membership_ids=[membership_id],
        event_type="team.leader_appointed" if is_lead else "team.member_added",
        source_type="team_membership",
        source_id=f"{row.id}:added",
        title=(
            f"Appointed as Team Leader of {team.name}"
            if is_lead
            else f"Added to team {team.name}"
        ),
        body=(
            f"You have been added as Team Leader of {team.name} "
            "and inherit its active matter access."
            if is_lead
            else f"You have been added to {team.name} "
            "and automatically inherit its active matter access."
        ),
        metadata={"team_id": team.id, "team_name": team.name, "is_lead": is_lead},
        known_memberships=memberships,
    )
    session.flush()
    result = _team_record(session, team, context=context, can_manage_team=is_manager)
    if commit:
        session.commit()
    return result


def update_team_member_lead(
    session: Session,
    *,
    context: SessionContext,
    team_id: str,
    team_membership_id: str,
    is_lead: bool,
    commit: bool = False,
) -> TeamRecord:
    company_id = context.company.id
    _lock_team_company(session, company_id=company_id)
    # Discover the participant without locking a child before Membership/User.
    identity = (
        TeamMembership.id == team_membership_id,
        TeamMembership.team_id == team_id,
    )
    membership_id = session.scalar(
        select(TeamMembership.membership_id)
        .join(Team, Team.id == TeamMembership.team_id)
        .where(*identity, Team.company_id == company_id)
    )
    memberships = lock_company_memberships_for_assignment(
        session,
        company_id=company_id,
        membership_ids={context.membership.id, membership_id},
    )
    _assert_active_locked_actor(session, memberships, context=context)
    team = _load_team(session, context=context, team_id=team_id, for_update=True)
    membership = memberships.get(membership_id) if membership_id is not None else None
    if (
        not team.is_active
        or membership is None
        or not membership.is_active
        or membership.user is None
        or not membership.user.is_active
    ):
        raise _team_membership_changed()
    row = session.scalar(
        select(TeamMembership)
        .where(*identity, TeamMembership.membership_id == membership_id)
        .with_for_update(of=TeamMembership)
        .execution_options(populate_existing=True)
    )
    if row is None:
        raise _team_membership_changed()
    _set_team_member_lead(
        session,
        context=context,
        row=row,
        is_lead=is_lead,
        team_name=team.name,
        known_memberships=memberships,
    )
    result = _team_record(session, team, context=context, can_manage_team=True)
    if commit:
        session.commit()
    return result


def assign_team_leader(
    session: Session,
    *,
    context: SessionContext,
    team_id: str,
    membership_id: str | None,
    commit: bool = False,
) -> TeamRecord:
    """Atomically appoint, replace, or clear the primary Team Leader.

    Demotes any existing Team Leader(s) on this team in the same transaction so
    delegated team-management rights transfer cleanly and atomically.
    """
    company_id = context.company.id
    _lock_team_company(session, company_id=company_id)
    existing_lead_ids = set(
        session.scalars(
            select(TeamMembership.membership_id)
            .join(Team, Team.id == TeamMembership.team_id)
            .where(
                Team.id == team_id,
                Team.company_id == company_id,
                TeamMembership.is_lead.is_(True),
            )
        ).all()
    )
    to_lock: set[str | None] = {context.membership.id, *existing_lead_ids}
    if membership_id is not None:
        to_lock.add(membership_id)
    memberships = lock_company_memberships_for_assignment(
        session,
        company_id=company_id,
        membership_ids=to_lock,
    )
    _assert_active_locked_actor(session, memberships, context=context)
    team = _load_team(session, context=context, team_id=team_id, for_update=True)
    if not team.is_active:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot change the Team Leader of an inactive team.",
        )
    target_membership: CompanyMembership | None = None
    if membership_id is not None:
        target_membership = memberships.get(membership_id)
        if (
            target_membership is None
            or not target_membership.is_active
            or target_membership.user is None
            or not target_membership.user.is_active
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Selected Team Leader does not belong to this workspace or is inactive.",
            )

    rows = list(
        session.scalars(
            select(TeamMembership)
            .where(TeamMembership.team_id == team.id)
            .order_by(TeamMembership.membership_id, TeamMembership.id)
            .with_for_update(of=TeamMembership)
            .execution_options(populate_existing=True)
        )
    )
    previous_leaders: list[dict[str, str]] = []
    demoted_ids: list[str] = []
    existing_target_row: TeamMembership | None = None
    for row in rows:
        if row.membership_id == membership_id:
            existing_target_row = row
        if row.is_lead:
            prev_m = memberships.get(row.membership_id)
            previous_leaders.append(
                {
                    "membership_id": row.membership_id,
                    "name": (
                        prev_m.user.full_name
                        if prev_m is not None and prev_m.user is not None
                        else row.membership_id
                    ),
                }
            )
            if row.membership_id != membership_id:
                _set_team_member_lead(
                    session,
                    context=context,
                    row=row,
                    is_lead=False,
                    team_name=team.name,
                    known_memberships=memberships,
                )
                demoted_ids.append(row.membership_id)

    added_new_member = False
    promoted_new_leader = False
    if membership_id is not None:
        if existing_target_row is not None:
            promoted_new_leader = _set_team_member_lead(
                session,
                context=context,
                row=existing_target_row,
                is_lead=True,
                team_name=team.name,
                known_memberships=memberships,
            )
        else:
            new_row = TeamMembership(
                team_id=team.id,
                membership_id=membership_id,
                is_lead=True,
            )
            session.add(new_row)
            session.flush()
            added_new_member = True
            promoted_new_leader = True
            record_from_context(
                session,
                context,
                action="team_membership.added",
                target_type="team_membership",
                target_id=new_row.id,
                metadata={
                    "team_id": team.id,
                    "membership_id": membership_id,
                    "is_lead": True,
                },
            )
            _notify_team_members(
                session,
                company_id=company_id,
                recipient_membership_ids=[membership_id],
                event_type="team.leader_appointed",
                source_type="team_membership",
                source_id=f"{new_row.id}:leader_appointed",
                title=f"Appointed as Team Leader of {team.name}",
                body=f"You have been appointed as the primary Team Leader of {team.name}.",
                metadata={"team_id": team.id, "team_name": team.name, "is_lead": True},
                known_memberships=memberships,
            )

    if demoted_ids or promoted_new_leader:
        after_leader = (
            {
                "membership_id": membership_id,
                "name": (
                    target_membership.user.full_name
                    if target_membership and target_membership.user
                    else membership_id
                ),
            }
            if membership_id is not None
            else None
        )
        record_from_context(
            session,
            context,
            action="team.leader_changed",
            target_type="team",
            target_id=team.id,
            metadata={
                "team_id": team.id,
                "team_name": team.name,
                "before": previous_leaders,
                "after": after_leader,
            },
        )
    if added_new_member:
        _invalidate_team_private_retrieval_cache(session, company_id=company_id)
    session.flush()
    result = _team_record(session, team, context=context, can_manage_team=True)
    if commit:
        session.commit()
    return result


def _team_membership_changed() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={
            "code": "team_membership_changed",
            "message": "This team membership changed. Review the current team before editing.",
        },
    )


def remove_team_member(
    session: Session,
    *,
    context: SessionContext,
    team_id: str,
    membership_id: str,
    expected_team_membership_id: str | None = None,
    commit: bool = False,
) -> TeamRecord:
    team, row, memberships, role_fence, _matters, dockets = (
        _lock_single_team_member_access_fence(
            session,
            context=context,
            team_id=team_id,
            membership_id=membership_id,
            expected_team_membership_id=expected_team_membership_id,
        )
    )
    row_id = row.id
    session.delete(row)
    session.flush()
    _assert_ip_role_access_survives_team_change(
        session,
        context=context,
        expected=role_fence,
        dockets=dockets,
        memberships=memberships,
    )
    _invalidate_team_private_retrieval_cache(
        session, company_id=context.company.id
    )
    record_from_context(
        session,
        context,
        action="team_membership.removed",
        target_type="team_membership",
        target_id=row_id,
        metadata={"team_id": team.id, "membership_id": membership_id},
    )
    _notify_team_members(
        session,
        company_id=context.company.id,
        recipient_membership_ids=[membership_id],
        event_type="team.member_removed",
        source_type="team_membership",
        source_id=f"{row_id}:removed",
        title=f"Removed from team {team.name}",
        body=(
            f"You have been removed from {team.name}. Access inherited solely from "
            "this team has been withdrawn; your direct and other-team access remains."
        ),
        metadata={"team_id": team.id, "team_name": team.name},
        known_memberships=memberships,
    )
    session.flush()
    is_manager = membership_has_capability(session, context.membership, "teams:manage")
    result = _team_record(session, team, context=context, can_manage_team=is_manager)
    if commit:
        session.commit()
    return result


def list_team_eligible_members(
    session: Session,
    *,
    context: SessionContext,
    team_id: str,
    q: str | None = None,
) -> TeamEligibleMembersResponse:
    """Active workspace employees searchable by Owner/Admin or this team's active Leader."""
    is_manager = membership_has_capability(session, context.membership, "teams:manage")
    if not is_manager:
        is_lead = session.scalar(
            select(TeamMembership.id)
            .join(Team, Team.id == TeamMembership.team_id)
            .where(
                Team.id == team_id,
                Team.company_id == context.company.id,
                Team.is_active.is_(True),
                TeamMembership.membership_id == context.membership.id,
                TeamMembership.is_lead.is_(True),
            )
            .limit(1)
        )
        if is_lead is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    "Only workspace owners, admins, or the active Team Leader "
                    "of this team can search eligible members."
                ),
            )
    team = _load_team(session, context=context, team_id=team_id)
    existing_member_ids = set(
        session.scalars(
            select(TeamMembership.membership_id).where(
                TeamMembership.team_id == team.id
            )
        ).all()
    )
    rows = session.execute(
        select(
            CompanyMembership.id.label("membership_id"),
            User.full_name,
            User.email,
            EmployeeProfile.department,
            EmployeeProfile.designation,
        )
        .join(User, User.id == CompanyMembership.user_id)
        .outerjoin(
            EmployeeProfile,
            EmployeeProfile.membership_id == CompanyMembership.id,
        )
        .where(
            CompanyMembership.company_id == context.company.id,
            CompanyMembership.is_active.is_(True),
            User.is_active.is_(True),
        )
        .order_by(User.full_name.asc(), User.email.asc())
    ).all()
    needle = (q or "").strip().lower()
    members: list[TeamEligibleMemberRecord] = []
    for row in rows:
        if needle:
            haystack = " ".join(
                part
                for part in (row.full_name, row.email, row.department, row.designation)
                if part
            ).lower()
            if needle not in haystack:
                continue
        members.append(
            TeamEligibleMemberRecord(
                membership_id=row.membership_id,
                full_name=row.full_name,
                email=row.email,
                department=row.department,
                designation=row.designation,
                is_already_member=row.membership_id in existing_member_ids,
            )
        )
    return TeamEligibleMembersResponse(team_id=team.id, members=members)


def _team_assigned_matters(
    session: Session,
    *,
    context: SessionContext,
    team: Team,
    enforce_visibility: bool,
) -> list[TeamAssignedMatterRecord]:
    now = datetime.now(UTC)
    visibility = (
        (visible_matters_filter(session, context=context),)
        if enforce_visibility
        else ()
    )
    primary_matters = list(
        session.scalars(
            select(Matter)
            .where(
                Matter.company_id == context.company.id,
                Matter.team_id == team.id,
                *visibility,
            )
            .order_by(Matter.matter_code.asc(), Matter.id.asc())
        )
    )
    grant_rows = session.execute(
        select(MatterAccessGrant, Matter)
        .join(Matter, Matter.id == MatterAccessGrant.matter_id)
        .where(
            MatterAccessGrant.company_id == context.company.id,
            MatterAccessGrant.team_id == team.id,
            MatterAccessGrant.matter_id.is_not(None),
            _active_grant_window(now),
            *visibility,
        )
        .order_by(Matter.matter_code.asc(), Matter.id.asc())
    ).all()

    by_matter: dict[str, TeamAssignedMatterRecord] = {}
    for matter in primary_matters:
        by_matter[matter.id] = TeamAssignedMatterRecord(
            matter_id=matter.id,
            matter_code=matter.matter_code,
            matter_title=matter.title,
            client_name=matter.client_name,
            case_number=matter.case_number,
            status=str(matter.status),
            access_level="edit",
            assignment_source="primary_team",
            grant_id=None,
            granted_at=None,
        )
    for grant, matter in grant_rows:
        level = normalize_matter_access_level(grant.access_level)
        if matter.id in by_matter:
            by_matter[matter.id] = TeamAssignedMatterRecord(
                matter_id=matter.id,
                matter_code=matter.matter_code,
                matter_title=matter.title,
                client_name=matter.client_name,
                case_number=matter.case_number,
                status=str(matter.status),
                access_level=level,
                assignment_source="both",
                grant_id=grant.id,
                granted_at=grant.created_at,
            )
        else:
            by_matter[matter.id] = TeamAssignedMatterRecord(
                matter_id=matter.id,
                matter_code=matter.matter_code,
                matter_title=matter.title,
                client_name=matter.client_name,
                case_number=matter.case_number,
                status=str(matter.status),
                access_level=level,
                assignment_source="team_grant",
                grant_id=grant.id,
                granted_at=grant.created_at,
            )
    return sorted(
        by_matter.values(),
        key=lambda row: (row.matter_code.lower(), row.matter_title.lower()),
    )


def list_team_assignable_matters(
    session: Session,
    *,
    context: SessionContext,
    team_id: str,
    q: str | None = None,
) -> TeamAssignableMattersResponse:
    """Search workspace matters by code, title, client, or case number for bulk assign."""
    team = _load_team(session, context=context, team_id=team_id)
    now = datetime.now(UTC)
    stmt = (
        select(Matter)
        .where(
            Matter.company_id == context.company.id,
            visible_matters_filter(session, context=context),
        )
        .order_by(Matter.matter_code.asc(), Matter.title.asc())
    )
    needle = (q or "").strip()
    if needle:
        pattern = f"%{needle}%"
        stmt = stmt.where(
            or_(
                Matter.matter_code.ilike(pattern),
                Matter.title.ilike(pattern),
                Matter.client_name.ilike(pattern),
                Matter.case_number.ilike(pattern),
            )
        )
    matters = list(session.scalars(stmt.limit(200)))
    matter_ids = [m.id for m in matters]
    grant_levels: dict[str, TeamAccessLevelLiteral] = {}
    if matter_ids:
        rows = session.execute(
            select(MatterAccessGrant.matter_id, MatterAccessGrant.access_level).where(
                MatterAccessGrant.company_id == context.company.id,
                MatterAccessGrant.team_id == team.id,
                MatterAccessGrant.matter_id.in_(matter_ids),
                _active_grant_window(now),
            )
        ).all()
        for row in rows:
            if row.matter_id is not None:
                grant_levels[row.matter_id] = normalize_matter_access_level(
                    row.access_level
                )
    return TeamAssignableMattersResponse(
        team_id=team.id,
        matters=[
            TeamAssignableMatterRecord(
                matter_id=m.id,
                matter_code=m.matter_code,
                matter_title=m.title,
                client_name=m.client_name,
                case_number=m.case_number,
                status=str(m.status),
                current_access_level=(
                    grant_levels[m.id]
                    if m.id in grant_levels
                    else ("edit" if m.team_id == team.id else None)
                ),
            )
            for m in matters
        ],
    )


def bulk_assign_team_matters(
    session: Session,
    *,
    context: SessionContext,
    team_id: str,
    payload: TeamBulkAssignMattersRequest,
    commit: bool = False,
) -> TeamBulkAssignMattersResponse:
    """Assign/update multiple matters to a team atomically in sorted matter_id lock order."""
    sorted_matter_ids = sorted(
        {mid.strip() for mid in payload.matter_ids if mid and mid.strip()}
    )
    if not sorted_matter_ids:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Select at least one matter to assign.",
        )

    _lock_team_company(session, company_id=context.company.id)
    memberships = lock_company_memberships_for_assignment(
        session,
        company_id=context.company.id,
        membership_ids={context.membership.id},
    )
    _assert_active_locked_actor(session, memberships, context=context)
    team = _load_team(session, context=context, team_id=team_id, for_update=True)
    if not team.is_active:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot assign matters to an inactive team.",
        )

    # Lock target matters in deterministic ascending Matter.id order to prevent deadlocks.
    matters = list(
        session.scalars(
            select(Matter)
            .where(
                Matter.company_id == context.company.id,
                Matter.id.in_(sorted_matter_ids),
            )
            .order_by(Matter.id.asc())
            .with_for_update(of=Matter)
            .execution_options(populate_existing=True)
        )
    )
    if len(matters) != len(sorted_matter_ids):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="One or more selected matters were not found in this workspace.",
        )
    walled_ids = walled_access_manager_target_ids(
        session,
        context=context,
        target_column=EthicalWall.matter_id,
        target_ids=set(sorted_matter_ids),
    )
    if walled_ids:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Matter not found.",
        )

    existing_grants = {
        grant.matter_id: grant
        for grant in session.scalars(
            select(MatterAccessGrant)
            .where(
                MatterAccessGrant.company_id == context.company.id,
                MatterAccessGrant.team_id == team.id,
                MatterAccessGrant.matter_id.in_(sorted_matter_ids),
                MatterAccessGrant.revoked_at.is_(None),
            )
            .order_by(MatterAccessGrant.matter_id.asc())
            .with_for_update(of=MatterAccessGrant)
            .execution_options(populate_existing=True)
        )
        if grant.matter_id is not None
    }

    assigned_count = 0
    updated_count = 0
    change_records: list[dict[str, object]] = []
    reason = (payload.reason or "").strip() or None
    for matter in matters:
        existing = existing_grants.get(matter.id)
        if existing is not None:
            previous_level = normalize_matter_access_level(existing.access_level)
            if existing.access_level != payload.access_level:
                existing.access_level = payload.access_level
                existing.record_version += 1
                if reason is not None:
                    existing.reason = reason
                matter.access_policy_version += 1
                session.add(existing)
                session.add(matter)
                session.flush()
                _propagate_private_access_change(
                    session,
                    context=context,
                    target_type="matter",
                    target_id=matter.id,
                    target_version=matter.access_policy_version,
                    reason_code="team_matter_access_updated",
                    operation_id=str(uuid4()),
                )
                updated_count += 1
                change_records.append(
                    {
                        "matter_id": matter.id,
                        "matter_code": matter.matter_code,
                        "before": previous_level,
                        "after": payload.access_level,
                    }
                )
        else:
            grant = MatterAccessGrant(
                company_id=context.company.id,
                matter_id=matter.id,
                team_id=team.id,
                access_level=payload.access_level,
                reason=reason,
                granted_by_membership_id=context.membership.id,
            )
            session.add(grant)
            matter.access_policy_version += 1
            session.add(matter)
            session.flush()
            _propagate_private_access_change(
                session,
                context=context,
                target_type="matter",
                target_id=matter.id,
                target_version=matter.access_policy_version,
                reason_code="team_matter_access_granted",
                operation_id=str(uuid4()),
            )
            assigned_count += 1
            change_records.append(
                {
                    "matter_id": matter.id,
                    "matter_code": matter.matter_code,
                    "before": None,
                    "after": payload.access_level,
                }
            )

    if assigned_count or updated_count:
        _invalidate_team_private_retrieval_cache(
            session, company_id=context.company.id
        )
        matter_codes = [m.matter_code for m in matters]
        record_from_context(
            session,
            context,
            action="team.matters_assigned",
            target_type="team",
            target_id=team.id,
            matter_id=matters[0].id if len(matters) == 1 else None,
            metadata={
                "team_id": team.id,
                "team_name": team.name,
                "access_level": payload.access_level,
                "assigned_count": assigned_count,
                "updated_count": updated_count,
                "matter_ids": sorted_matter_ids,
                "matter_codes": matter_codes,
                "changes": change_records,
            },
        )
        member_ids = list(
            session.scalars(
                select(TeamMembership.membership_id).where(
                    TeamMembership.team_id == team.id
                )
            ).all()
        )
        total_changed = assigned_count + updated_count
        level_label = payload.access_level.capitalize()
        preview_codes = ", ".join(matter_codes[:5])
        if len(matter_codes) > 5:
            preview_codes += f" and {len(matter_codes) - 5} more"
        title = (
            f"{matters[0].matter_code} assigned to {team.name}"
            if total_changed == 1 and len(matters) == 1
            else f"{total_changed} matters assigned to {team.name}"
        )
        # Single summary notification per active team member (never N spam notifications).
        _notify_team_members(
            session,
            company_id=context.company.id,
            recipient_membership_ids=member_ids,
            event_type="team.matters_assigned",
            source_type="team_matter_bulk",
            source_id=f"{team.id}:{uuid4().hex[:12]}",
            title=title,
            body=(
                f"{team.name} now has {level_label} access to {preview_codes}."
            ),
            matter_id=matters[0].id if len(matters) == 1 else None,
            metadata={
                "team_id": team.id,
                "team_name": team.name,
                "access_level": payload.access_level,
                "matter_count": total_changed,
                "matter_ids": sorted_matter_ids,
            },
        )
        session.flush()

    assigned_matters = _team_assigned_matters(
        session, context=context, team=team, enforce_visibility=False
    )
    result = TeamBulkAssignMattersResponse(
        team_id=team.id,
        access_level=payload.access_level,
        assigned_count=assigned_count,
        updated_count=updated_count,
        matter_ids=sorted_matter_ids,
        assigned_matters=assigned_matters,
    )
    if commit:
        session.commit()
    return result


def update_team_matter_access(
    session: Session,
    *,
    context: SessionContext,
    team_id: str,
    matter_id: str,
    payload: TeamMatterAccessUpdateRequest,
    commit: bool = False,
) -> TeamAssignedMatterRecord:
    """Update a team's access level (view/edit/manage) on a specific matter."""
    _lock_team_company(session, company_id=context.company.id)
    memberships = lock_company_memberships_for_assignment(
        session,
        company_id=context.company.id,
        membership_ids={context.membership.id},
    )
    _assert_active_locked_actor(session, memberships, context=context)
    team = _load_team(session, context=context, team_id=team_id, for_update=True)
    matter = session.scalar(
        select(Matter)
        .where(Matter.id == matter_id, Matter.company_id == context.company.id)
        .with_for_update(of=Matter)
        .execution_options(populate_existing=True)
    )
    if matter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found."
        )
    if walled_access_manager_target_ids(
        session,
        context=context,
        target_column=EthicalWall.matter_id,
        target_ids={matter.id},
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found."
        )

    grant = session.scalar(
        select(MatterAccessGrant)
        .where(
            MatterAccessGrant.company_id == context.company.id,
            MatterAccessGrant.team_id == team.id,
            MatterAccessGrant.matter_id == matter.id,
            MatterAccessGrant.revoked_at.is_(None),
        )
        .with_for_update(of=MatterAccessGrant)
        .execution_options(populate_existing=True)
    )
    previous_level: str | None = None
    if grant is None:
        if matter.team_id != team.id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="This matter is not assigned to the team.",
            )
        previous_level = "edit"
        grant = MatterAccessGrant(
            company_id=context.company.id,
            matter_id=matter.id,
            team_id=team.id,
            access_level=payload.access_level,
            reason=(payload.reason or "").strip() or None,
            granted_by_membership_id=context.membership.id,
        )
        session.add(grant)
    else:
        previous_level = normalize_matter_access_level(grant.access_level)
        if grant.access_level != payload.access_level:
            grant.access_level = payload.access_level
            grant.record_version += 1
        if payload.reason is not None:
            grant.reason = payload.reason.strip() or None
        session.add(grant)

    matter.access_policy_version += 1
    session.add(matter)
    session.flush()
    _propagate_private_access_change(
        session,
        context=context,
        target_type="matter",
        target_id=matter.id,
        target_version=matter.access_policy_version,
        reason_code="team_matter_access_updated",
        operation_id=str(uuid4()),
    )
    _invalidate_team_private_retrieval_cache(session, company_id=context.company.id)
    record_from_context(
        session,
        context,
        action="team.matter_access_updated",
        target_type="team",
        target_id=team.id,
        matter_id=matter.id,
        metadata={
            "team_id": team.id,
            "team_name": team.name,
            "matter_id": matter.id,
            "matter_code": matter.matter_code,
            "before": {"access_level": previous_level},
            "after": {"access_level": payload.access_level},
        },
    )
    member_ids = list(
        session.scalars(
            select(TeamMembership.membership_id).where(
                TeamMembership.team_id == team.id
            )
        ).all()
    )
    _notify_team_members(
        session,
        company_id=context.company.id,
        recipient_membership_ids=member_ids,
        event_type="team.matter_access_updated",
        source_type="team_matter_grant",
        source_id=f"{grant.id}:{uuid4().hex[:12]}",
        title=f"Access updated for {matter.matter_code} ({team.name})",
        body=(
            f"{team.name}'s access on {matter.matter_code} changed from "
            f"{(previous_level or 'none').capitalize()} to {payload.access_level.capitalize()}."
        ),
        matter_id=matter.id,
        metadata={
            "team_id": team.id,
            "matter_id": matter.id,
            "before": previous_level,
            "after": payload.access_level,
        },
    )
    session.flush()
    result = TeamAssignedMatterRecord(
        matter_id=matter.id,
        matter_code=matter.matter_code,
        matter_title=matter.title,
        client_name=matter.client_name,
        case_number=matter.case_number,
        status=str(matter.status),
        access_level=normalize_matter_access_level(grant.access_level),
        assignment_source="both" if matter.team_id == team.id else "team_grant",
        grant_id=grant.id,
        granted_at=grant.created_at,
    )
    if commit:
        session.commit()
    return result


def remove_team_matter_access(
    session: Session,
    *,
    context: SessionContext,
    team_id: str,
    matter_id: str,
    commit: bool = False,
) -> None:
    """Revoke a team's access grant on a specific matter while respecting IP role fences."""
    team, memberships, role_fence, locked_matters, dockets = (
        _lock_whole_team_access_fence(
            session,
            context=context,
            team_id=team_id,
        )
    )
    locked_by_id = {m.id: m for m in locked_matters}
    matter = locked_by_id.get(matter_id)
    if matter is None:
        matter = session.scalar(
            select(Matter)
            .where(Matter.id == matter_id, Matter.company_id == context.company.id)
            .with_for_update(of=Matter)
            .execution_options(populate_existing=True)
        )
    if matter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found."
        )
    if walled_access_manager_target_ids(
        session,
        context=context,
        target_column=EthicalWall.matter_id,
        target_ids={matter.id},
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found."
        )
    grant = session.scalar(
        select(MatterAccessGrant)
        .where(
            MatterAccessGrant.company_id == context.company.id,
            MatterAccessGrant.team_id == team.id,
            MatterAccessGrant.matter_id == matter.id,
            MatterAccessGrant.revoked_at.is_(None),
        )
        .with_for_update(of=MatterAccessGrant)
        .execution_options(populate_existing=True)
    )
    if grant is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No team access grant exists for this matter.",
        )
    previous_level = normalize_matter_access_level(grant.access_level)
    grant_id = grant.id
    session.delete(grant)
    matter.access_policy_version += 1
    session.add(matter)
    session.flush()
    _assert_ip_role_access_survives_team_change(
        session,
        context=context,
        expected=role_fence,
        dockets=dockets,
        memberships=memberships,
    )
    _propagate_private_access_change(
        session,
        context=context,
        target_type="matter",
        target_id=matter.id,
        target_version=matter.access_policy_version,
        reason_code="team_matter_access_removed",
        operation_id=str(uuid4()),
    )
    _invalidate_team_private_retrieval_cache(session, company_id=context.company.id)
    record_from_context(
        session,
        context,
        action="team.matter_access_removed",
        target_type="team",
        target_id=team.id,
        matter_id=matter.id,
        metadata={
            "team_id": team.id,
            "team_name": team.name,
            "matter_id": matter.id,
            "matter_code": matter.matter_code,
            "before": {"access_level": previous_level},
            "after": None,
        },
    )
    member_ids = list(
        session.scalars(
            select(TeamMembership.membership_id).where(
                TeamMembership.team_id == team.id
            )
        ).all()
    )
    _notify_team_members(
        session,
        company_id=context.company.id,
        recipient_membership_ids=member_ids,
        event_type="team.matter_removed",
        source_type="team_matter_grant",
        source_id=f"{grant_id}:removed",
        title=f"Matter {matter.matter_code} removed from {team.name}",
        body=(
            f"{team.name}'s access to {matter.matter_code} has been removed. "
            "Any direct or other-team access you hold remains unchanged."
        ),
        matter_id=matter.id,
        metadata={"team_id": team.id, "matter_id": matter.id},
        known_memberships=memberships,
    )
    session.flush()
    if commit:
        session.commit()


def reassign_team_matters(
    session: Session,
    *,
    context: SessionContext,
    team_id: str,
    target_team_id: str | None,
    commit: bool = False,
) -> TeamReassignMattersResponse:
    """Reassign a team's primary scoped matters (and optional grants) before deletion."""
    if target_team_id == team_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Target team must be different from the team being reassigned.",
        )
    team, memberships, role_fence, _locked_matters, dockets = (
        _lock_whole_team_access_fence(
            session,
            context=context,
            team_id=team_id,
        )
    )
    target_team: Team | None = None
    if target_team_id is not None:
        target_team = _load_team(
            session, context=context, team_id=target_team_id, for_update=True
        )
        if not target_team.is_active:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot reassign matters to an inactive team.",
            )

    primary_matters = list(
        session.scalars(
            select(Matter)
            .where(
                Matter.company_id == context.company.id,
                Matter.team_id == team.id,
            )
            .order_by(Matter.id.asc())
            .with_for_update(of=Matter)
            .execution_options(populate_existing=True)
        )
    )
    reassigned_primary = 0
    touched_matters: dict[str, Matter] = {}
    for matter in primary_matters:
        matter.team_id = target_team.id if target_team else None
        matter.access_policy_version += 1
        session.add(matter)
        touched_matters[matter.id] = matter
        reassigned_primary += 1
    if reassigned_primary:
        session.flush()

    migrated_grants = 0
    if target_team is not None:
        source_grants = list(
            session.scalars(
                select(MatterAccessGrant)
                .where(
                    MatterAccessGrant.company_id == context.company.id,
                    MatterAccessGrant.team_id == team.id,
                    MatterAccessGrant.matter_id.is_not(None),
                    MatterAccessGrant.revoked_at.is_(None),
                )
                .order_by(MatterAccessGrant.matter_id.asc())
                .with_for_update(of=MatterAccessGrant)
                .execution_options(populate_existing=True)
            )
        )
        grant_matter_ids = sorted(
            {g.matter_id for g in source_grants if g.matter_id is not None}
        )
        if grant_matter_ids:
            missing_matter_ids = [
                mid for mid in grant_matter_ids if mid not in touched_matters
            ]
            grant_matters: dict[str, Matter] = {
                mid: touched_matters[mid]
                for mid in grant_matter_ids
                if mid in touched_matters
            }
            if missing_matter_ids:
                for m in session.scalars(
                    select(Matter)
                    .where(
                        Matter.company_id == context.company.id,
                        Matter.id.in_(missing_matter_ids),
                    )
                    .order_by(Matter.id.asc())
                    .with_for_update(of=Matter)
                    .execution_options(populate_existing=True)
                ):
                    grant_matters[m.id] = m
            existing_target_grants = {
                g.matter_id: g
                for g in session.scalars(
                    select(MatterAccessGrant)
                    .where(
                        MatterAccessGrant.company_id == context.company.id,
                        MatterAccessGrant.team_id == target_team.id,
                        MatterAccessGrant.matter_id.in_(grant_matter_ids),
                        MatterAccessGrant.revoked_at.is_(None),
                    )
                    .with_for_update(of=MatterAccessGrant)
                    .execution_options(populate_existing=True)
                )
                if g.matter_id is not None
            }
            for src_grant in source_grants:
                mid = src_grant.matter_id
                if mid is None or mid not in grant_matters:
                    continue
                src_level = normalize_matter_access_level(src_grant.access_level)
                existing_tgt = existing_target_grants.get(mid)
                if existing_tgt is not None:
                    tgt_level = normalize_matter_access_level(existing_tgt.access_level)
                    if _ACCESS_LEVEL_RANK[src_level] > _ACCESS_LEVEL_RANK[tgt_level]:
                        existing_tgt.access_level = src_level
                        existing_tgt.record_version += 1
                        session.add(existing_tgt)
                    session.delete(src_grant)
                else:
                    src_grant.team_id = target_team.id
                    src_grant.record_version += 1
                    session.add(src_grant)
                m = grant_matters[mid]
                m.access_policy_version += 1
                session.add(m)
                touched_matters[mid] = m
                migrated_grants += 1

    session.flush()
    _assert_ip_role_access_survives_team_change(
        session,
        context=context,
        expected=role_fence,
        dockets=dockets,
        memberships=memberships,
    )
    for mid in sorted(touched_matters):
        m = touched_matters[mid]
        _propagate_private_access_change(
            session,
            context=context,
            target_type="matter",
            target_id=m.id,
            target_version=m.access_policy_version,
            reason_code="team_matters_reassigned",
            operation_id=str(uuid4()),
        )
    if touched_matters:
        _invalidate_team_private_retrieval_cache(
            session, company_id=context.company.id
        )
    record_from_context(
        session,
        context,
        action="team.matters_reassigned",
        target_type="team",
        target_id=team.id,
        metadata={
            "source_team_id": team.id,
            "source_team_name": team.name,
            "target_team_id": target_team.id if target_team else None,
            "target_team_name": target_team.name if target_team else "Firm-wide",
            "reassigned_primary_matter_count": reassigned_primary,
            "migrated_grant_count": migrated_grants,
        },
    )
    session.flush()
    result = TeamReassignMattersResponse(
        source_team_id=team.id,
        target_team_id=target_team.id if target_team else None,
        reassigned_primary_matter_count=reassigned_primary,
        migrated_grant_count=migrated_grants,
    )
    if commit:
        session.commit()
    return result


_TEAM_ACTIVITY_ACTIONS = (
    "team.created",
    "team.updated",
    "team.deleted",
    "team.leader_changed",
    "team.matters_assigned",
    "team.matter_access_updated",
    "team.matter_access_removed",
    "team.matters_reassigned",
    "team_membership.added",
    "team_membership.updated",
    "team_membership.removed",
)


def _format_activity_entry(
    event: AuditEvent,
    *,
    meta: dict[str, Any],
    member_names: dict[str, str],
    matter_lookup: dict[str, tuple[str, str]],
) -> TeamActivityRecord:
    action = event.action
    matter_id = event.matter_id or (
        str(meta["matter_id"]) if meta.get("matter_id") else None
    )
    matter_code = (
        matter_lookup[matter_id][0]
        if matter_id and matter_id in matter_lookup
        else (str(meta["matter_code"]) if meta.get("matter_code") else None)
    )
    matter_title = (
        matter_lookup[matter_id][1]
        if matter_id and matter_id in matter_lookup
        else None
    )
    previous_value: str | None = None
    new_value: str | None = None
    summary = action.replace(".", " ").replace("_", " ").capitalize()

    if action == "team.created":
        summary = f"Created team {meta.get('name') or ''}".strip()
        new_value = str(meta.get("name") or "") or None
    elif action == "team.updated":
        before = meta.get("before") if isinstance(meta.get("before"), dict) else {}
        after = meta.get("after") if isinstance(meta.get("after"), dict) else {}
        changed_keys = [k for k in after.keys()]
        summary = (
            f"Updated team ({', '.join(changed_keys)})"
            if changed_keys
            else "Updated team details"
        )
        previous_value = (
            ", ".join(f"{k}: {v}" for k, v in before.items()) if before else None
        )
        new_value = (
            ", ".join(f"{k}: {v}" for k, v in after.items()) if after else None
        )
    elif action == "team.leader_changed":
        before_list = meta.get("before") if isinstance(meta.get("before"), list) else []
        after_obj = meta.get("after") if isinstance(meta.get("after"), dict) else None
        prev_names = [
            str(item.get("name") or item.get("membership_id"))
            for item in before_list
            if isinstance(item, dict)
        ]
        previous_value = ", ".join(prev_names) if prev_names else "None"
        new_value = (
            str(after_obj.get("name") or after_obj.get("membership_id"))
            if after_obj
            else "None"
        )
        summary = f"Changed Team Leader to {new_value}"
    elif action == "team_membership.added":
        mid = str(meta.get("membership_id") or "")
        person = member_names.get(mid, mid or "member")
        role_text = "Team Leader" if meta.get("is_lead") else "Member"
        summary = f"Added {person} as {role_text}"
        new_value = f"{person} ({role_text})"
    elif action == "team_membership.updated":
        mid = str(meta.get("membership_id") or "")
        person = member_names.get(mid, mid or "member")
        before = meta.get("before") if isinstance(meta.get("before"), dict) else {}
        after = meta.get("after") if isinstance(meta.get("after"), dict) else {}
        prev_lead = bool(before.get("is_lead"))
        next_lead = bool(after.get("is_lead"))
        previous_value = "Team Leader" if prev_lead else "Member"
        new_value = "Team Leader" if next_lead else "Member"
        summary = f"Updated {person} from {previous_value} to {new_value}"
    elif action == "team_membership.removed":
        mid = str(meta.get("membership_id") or "")
        person = member_names.get(mid, mid or "member")
        summary = f"Removed {person} from team"
        previous_value = person
        new_value = "Removed"
    elif action == "team.matters_assigned":
        codes = meta.get("matter_codes") if isinstance(meta.get("matter_codes"), list) else []
        level = str(meta.get("access_level") or "view").capitalize()
        count = len(codes) or int(meta.get("assigned_count") or 0) + int(
            meta.get("updated_count") or 0
        )
        summary = f"Assigned {count} matter{'s' if count != 1 else ''} ({level})"
        new_value = f"{level}: {', '.join(str(c) for c in codes[:5])}" if codes else level
    elif action == "team.matter_access_updated":
        before = meta.get("before") if isinstance(meta.get("before"), dict) else {}
        after = meta.get("after") if isinstance(meta.get("after"), dict) else {}
        prev_l = str(before.get("access_level") or "none").capitalize()
        next_l = str(after.get("access_level") or "view").capitalize()
        previous_value = prev_l
        new_value = next_l
        summary = f"Changed access on {matter_code or 'matter'} from {prev_l} to {next_l}"
    elif action == "team.matter_access_removed":
        before = meta.get("before") if isinstance(meta.get("before"), dict) else {}
        prev_l = str(before.get("access_level") or "view").capitalize()
        previous_value = prev_l
        new_value = "Revoked"
        summary = f"Removed team access to {matter_code or 'matter'}"
    elif action == "team.matters_reassigned":
        target_name = str(meta.get("target_team_name") or "Firm-wide")
        count = int(meta.get("reassigned_primary_matter_count") or 0) + int(
            meta.get("migrated_grant_count") or 0
        )
        previous_value = str(meta.get("source_team_name") or "") or None
        new_value = target_name
        plural = "s" if count != 1 else ""
        summary = f"Reassigned {count} matter assignment{plural} to {target_name}"
    elif action == "team.deleted":
        summary = f"Deleted team {meta.get('name') or ''}".strip()

    actor_name = (
        member_names.get(event.actor_membership_id)
        if event.actor_membership_id
        else None
    ) or event.actor_label
    return TeamActivityRecord(
        id=event.id,
        action=action,
        actor_membership_id=event.actor_membership_id,
        actor_name=actor_name,
        target_type=event.target_type,
        target_id=event.target_id,
        matter_id=matter_id,
        matter_code=matter_code,
        matter_title=matter_title,
        summary=summary,
        previous_value=previous_value,
        new_value=new_value,
        created_at=event.created_at,
    )


def _team_activity_history(
    session: Session,
    *,
    company_id: str,
    team_id: str,
    limit: int = 100,
) -> list[TeamActivityRecord]:
    candidates = list(
        session.scalars(
            select(AuditEvent)
            .where(
                AuditEvent.company_id == company_id,
                AuditEvent.action.in_(_TEAM_ACTIVITY_ACTIONS),
                or_(
                    and_(
                        AuditEvent.target_type == "team",
                        AuditEvent.target_id == team_id,
                    ),
                    AuditEvent.metadata_json.contains(team_id),
                ),
            )
            .order_by(AuditEvent.created_at.desc(), AuditEvent.id.desc())
            .limit(limit * 2)
        )
    )
    matched: list[tuple[AuditEvent, dict[str, Any]]] = []
    membership_ids: set[str] = set()
    matter_ids: set[str] = set()
    for event in candidates:
        meta: dict[str, Any] = {}
        if event.metadata_json:
            try:
                parsed = json.loads(event.metadata_json)
                if isinstance(parsed, dict):
                    meta = parsed
            except (ValueError, TypeError):
                meta = {}
        belongs = (
            (event.target_type == "team" and event.target_id == team_id)
            or meta.get("team_id") == team_id
            or meta.get("source_team_id") == team_id
        )
        if not belongs:
            continue
        matched.append((event, meta))
        if event.actor_membership_id:
            membership_ids.add(event.actor_membership_id)
        if isinstance(meta.get("membership_id"), str):
            membership_ids.add(meta["membership_id"])
        if event.matter_id:
            matter_ids.add(event.matter_id)
        if isinstance(meta.get("matter_id"), str):
            matter_ids.add(meta["matter_id"])
        if len(matched) >= limit:
            break

    member_names: dict[str, str] = {}
    if membership_ids:
        rows = session.execute(
            select(CompanyMembership.id, User.full_name)
            .join(User, User.id == CompanyMembership.user_id)
            .where(
                CompanyMembership.company_id == company_id,
                CompanyMembership.id.in_(membership_ids),
            )
        ).all()
        member_names = {row.id: row.full_name for row in rows}

    matter_lookup: dict[str, tuple[str, str]] = {}
    if matter_ids:
        m_rows = session.execute(
            select(Matter.id, Matter.matter_code, Matter.title).where(
                Matter.company_id == company_id,
                Matter.id.in_(matter_ids),
            )
        ).all()
        matter_lookup = {row.id: (row.matter_code, row.title) for row in m_rows}

    return [
        _format_activity_entry(
            event,
            meta=meta,
            member_names=member_names,
            matter_lookup=matter_lookup,
        )
        for event, meta in matched
    ]


def get_team_detail(
    session: Session,
    *,
    context: SessionContext,
    team_id: str,
) -> TeamDetailResponse:
    """Detailed Team view: Overview, Leader, Members, Assigned Matters, Permissions, Activity."""
    team = _load_team(session, context=context, team_id=team_id)
    can_manage_team = membership_has_capability(
        session, context.membership, "teams:manage"
    )
    record = _team_record(
        session, team, context=context, can_manage_team=can_manage_team
    )
    if not can_manage_team and not record.is_current_user_member:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have access to view this team's details.",
        )

    assigned_matters = _team_assigned_matters(
        session,
        context=context,
        team=team,
        enforce_visibility=not can_manage_team,
    )
    scoping = bool(
        session.scalar(
            select(Company.team_scoping_enabled).where(
                Company.id == context.company.id
            )
        )
    )
    level_counts: dict[TeamAccessLevelLiteral, int] = {
        "view": 0,
        "edit": 0,
        "manage": 0,
    }
    primary_count = 0
    for item in assigned_matters:
        level_counts[item.access_level] = level_counts.get(item.access_level, 0) + 1
        if item.assignment_source in {"primary_team", "both"}:
            primary_count += 1

    viewer_role: Literal["workspace_owner", "team_leader", "team_member", "viewer"]
    if can_manage_team:
        viewer_role = "workspace_owner"
    elif record.is_current_user_lead:
        viewer_role = "team_leader"
    elif record.is_current_user_member:
        viewer_role = "team_member"
    else:
        viewer_role = "viewer"

    permissions = TeamPermissionSummary(
        team_scoping_enabled=scoping,
        viewer_role=viewer_role,
        can_edit_team=can_manage_team,
        can_delete_team=can_manage_team,
        can_appoint_leader=can_manage_team,
        can_manage_members=record.can_manage_members,
        can_assign_matters=can_manage_team,
        can_toggle_scoping=can_manage_team,
        access_level_counts=level_counts,
        primary_scoped_matter_count=primary_count,
        rules=[
            (
                "View: members can read the matter, documents, hearings, search results, "
                "and Ask Workspace; edits are blocked."
            ),
            (
                "Edit: members can view and update permitted matter records within "
                "their CaseOps role."
            ),
            (
                "Manage: members can coordinate operational matter work; sensitive powers "
                "(delete, billing approvals, ethical walls, workspace settings) remain "
                "separately gated."
            ),
            (
                "Team Leaders can add and remove active workspace employees in their own "
                "team only, and cannot appoint leaders, delete teams, or assign matters."
            ),
            (
                "Removing a member revokes only access inherited from this team; direct "
                "grants and other-team access remain intact."
            ),
        ],
    )
    activity = (
        _team_activity_history(
            session, company_id=context.company.id, team_id=team.id
        )
        if can_manage_team or record.is_current_user_lead
        else []
    )
    return TeamDetailResponse(
        team=record,
        assigned_matters=assigned_matters,
        permissions=permissions,
        activity=activity,
    )


def list_matter_shared_teams(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
) -> MatterSharedTeamsResponse:
    """List teams granted access to a matter (for Matter Access / Shared Teams UI)."""
    matter = session.scalar(
        select(Matter).where(
            Matter.id == matter_id,
            Matter.company_id == context.company.id,
        )
    )
    if matter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found."
        )
    assert_access(session, context=context, matter=matter)
    now = datetime.now(UTC)
    rows = session.execute(
        select(MatterAccessGrant, Team)
        .join(Team, Team.id == MatterAccessGrant.team_id)
        .where(
            MatterAccessGrant.company_id == context.company.id,
            MatterAccessGrant.matter_id == matter.id,
            MatterAccessGrant.team_id.is_not(None),
            _active_grant_window(now),
        )
        .order_by(Team.name.asc())
    ).all()
    team_ids = [team.id for _grant, team in rows]
    member_counts: dict[str, int] = {}
    if team_ids:
        count_rows = session.execute(
            select(TeamMembership.team_id, func.count(TeamMembership.id))
            .where(TeamMembership.team_id.in_(team_ids))
            .group_by(TeamMembership.team_id)
        ).all()
        member_counts = {row[0]: int(row[1]) for row in count_rows}
    can_manage = membership_has_capability(
        session, context.membership, "teams:manage"
    )
    return MatterSharedTeamsResponse(
        matter_id=matter.id,
        can_manage_grants=can_manage,
        grants=[
            MatterSharedTeamGrantRecord(
                grant_id=grant.id,
                team_id=team.id,
                team_name=team.name,
                team_slug=team.slug,
                team_is_active=bool(team.is_active),
                member_count=member_counts.get(team.id, 0),
                access_level=normalize_matter_access_level(grant.access_level),
                created_at=grant.created_at,
            )
            for grant, team in rows
        ],
    )


def set_team_scoping(
    session: Session,
    *,
    context: SessionContext,
    enabled: bool,
    commit: bool = False,
) -> bool:
    discovered_enabled = session.scalar(
        select(Company.team_scoping_enabled).where(Company.id == context.company.id)
    )
    if discovered_enabled is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Company not found."
        )
    role_fence: dict[str, _IpRoleFenceEntry] = {}
    role_membership_ids: set[str] = set()
    dockets: list[IpDocketRecord] = []
    if enabled and not discovered_enabled:
        role_fence = _operational_ip_role_fence_snapshot(
            session,
            company_id=context.company.id,
            membership_scope=None,
            include_empty=True,
            linked_only=True,
        )
        role_membership_ids = {
            membership_id
            for entry in role_fence.values()
            for membership_id in entry.role_membership_ids
        }
    # Serialize the mutation before locking memberships and parent records.
    # The advisory snapshot intentionally precedes this lock so a role
    # committed while the request waited is reported as a stale fence.
    _lock_team_company(session, company_id=context.company.id)
    memberships = lock_company_memberships_for_assignment(
        session,
        company_id=context.company.id,
        membership_ids={*role_membership_ids, context.membership.id},
    )
    _assert_active_locked_actor(session, memberships, context=context)
    company = session.scalar(
        select(Company)
        .where(Company.id == context.company.id)
        .execution_options(populate_existing=True)
    )
    if company is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Company not found."
        )
    if bool(company.team_scoping_enabled) != bool(discovered_enabled):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Team scoping changed; retry the update.",
        )
    if bool(company.team_scoping_enabled) == enabled:
        if commit:
            session.commit()
        return enabled
    if enabled:
        _assert_fence_unchanged_before_parent_locks(
            session,
            company_id=context.company.id,
            expected=role_fence,
            membership_scope=None,
            include_empty=True,
            linked_only=True,
        )
        _matters, dockets = _lock_ip_role_fence_parents(
            session,
            company_id=context.company.id,
            expected=role_fence,
            membership_scope=None,
            include_empty=True,
            linked_only=True,
        )
    company.team_scoping_enabled = enabled
    session.flush()
    if enabled:
        _assert_ip_role_access_survives_team_change(
            session,
            context=context,
            expected=role_fence,
            dockets=dockets,
            memberships=memberships,
        )
    _invalidate_team_private_retrieval_cache(
        session, company_id=context.company.id
    )
    record_from_context(
        session,
        context,
        action="team_scoping.toggled",
        target_type="company",
        target_id=company.id,
        metadata={"enabled": enabled},
    )
    session.flush()
    if commit:
        session.commit()
    return enabled


__all__ = [
    "add_team_member",
    "assign_team_leader",
    "bulk_assign_team_matters",
    "create_team",
    "delete_team",
    "get_team_deletion_impact",
    "get_team_detail",
    "list_matter_shared_teams",
    "list_team_assignable_matters",
    "list_team_eligible_members",
    "list_teams",
    "reassign_team_matters",
    "remove_team_matter_access",
    "remove_team_member",
    "set_team_scoping",
    "update_team",
    "update_team_matter_access",
    "update_team_member_lead",
]
