"""Teams / departments service (Sprint 8c BG-026)."""
from __future__ import annotations

from datetime import UTC, datetime
from typing import Any, NamedTuple

from fastapi import HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    Company,
    CompanyMembership,
    EthicalWall,
    IpDocketQueue,
    IpDocketRecord,
    IpPortfolioSavedView,
    Matter,
    MatterAccessGrant,
    Team,
    TeamKind,
    TeamMembership,
    User,
)
from caseops_api.schemas.teams import (
    TeamCreateRequest,
    TeamDeletionBlocker,
    TeamDeletionImpact,
    TeamListResponse,
    TeamMembershipRecord,
    TeamRecord,
    TeamUpdateRequest,
)
from caseops_api.services.assignment_memberships import (
    lock_company_memberships_for_assignment,
    require_locked_membership_capability,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.matter_access import (
    operational_ip_role_membership_ids_by_docket,
    stably_accessible_ip_docket_ids,
)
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
    description: str | None
    kind: str
    is_active: bool
    updated_at: datetime


def _team_mutation_snapshot(team: Team) -> _TeamMutationSnapshot:
    return _TeamMutationSnapshot(
        name=team.name,
        description=team.description,
        kind=str(team.kind),
        is_active=bool(team.is_active),
        updated_at=team.updated_at,
    )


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
    _assert_active_locked_actor(session, memberships, context=context)
    team = _load_team(
        session,
        context=context,
        team_id=team_id,
        for_update=True,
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


def _team_record(session: Session, team: Team) -> TeamRecord:
    members = _membership_records(session, team.id)
    return TeamRecord(
        id=team.id,
        company_id=team.company_id,
        name=team.name,
        slug=team.slug,
        description=team.description,
        kind=team.kind,  # type: ignore[arg-type]
        is_active=team.is_active,
        member_count=len(members),
        members=members,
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
    return TeamListResponse(
        teams=[_team_record(session, t) for t in rows],
        team_scoping_enabled=bool(scoping),
    )


def create_team(
    session: Session,
    *,
    context: SessionContext,
    payload: TeamCreateRequest,
    commit: bool = False,
) -> TeamRecord:
    _lock_team_company(session, company_id=context.company.id)
    memberships = lock_company_memberships_for_assignment(
        session,
        company_id=context.company.id,
        membership_ids={context.membership.id},
    )
    _assert_active_locked_actor(session, memberships, context=context)
    existing = session.scalar(
        select(Team.id)
        .where(Team.company_id == context.company.id)
        .where(Team.slug == payload.slug)
    )
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"A team with slug {payload.slug!r} already exists.",
        )
    team = Team(
        company_id=context.company.id,
        name=payload.name.strip(),
        slug=payload.slug,
        description=(payload.description or "").strip() or None,
        kind=TeamKind(payload.kind),
    )
    session.add(team)
    session.flush()
    record_from_context(
        session,
        context,
        action="team.created",
        target_type="team",
        target_id=team.id,
        metadata={"name": team.name, "slug": team.slug, "kind": team.kind},
    )
    session.flush()
    result = _team_record(session, team)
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
    changes: dict[str, object] = {}
    if payload.name is not None:
        team.name = payload.name.strip()
        changes["name"] = team.name
    if payload.description is not None:
        team.description = payload.description.strip() or None
        changes["description_updated"] = True
    if payload.kind is not None:
        team.kind = TeamKind(payload.kind)
        changes["kind"] = team.kind
    if payload.is_active is not None:
        team.is_active = payload.is_active
        changes["is_active"] = team.is_active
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
        record_from_context(
            session,
            context,
            action="team.updated",
            target_type="team",
            target_id=team.id,
            metadata=changes,
        )
        session.flush()
    result = _team_record(session, team)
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
) -> None:
    if row.is_lead == is_lead:
        return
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
    _assert_active_locked_actor(session, memberships, context=context)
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

    row = session.scalar(
        select(TeamMembership)
        .where(TeamMembership.team_id == team.id)
        .where(TeamMembership.membership_id == membership_id)
        .with_for_update(of=TeamMembership)
        .execution_options(populate_existing=True)
    )
    if row is not None:
        # Preserve legacy add/upsert callers. The checkbox uses update only.
        _set_team_member_lead(session, context=context, row=row, is_lead=is_lead)
        result = _team_record(session, team)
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
    record_from_context(
        session,
        context,
        action="team_membership.added",
        target_type="team_membership",
        target_id=row.id,
        metadata={"team_id": team.id, "membership_id": membership_id, "is_lead": is_lead},
    )
    session.flush()
    result = _team_record(session, team)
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
    _set_team_member_lead(session, context=context, row=row, is_lead=is_lead)
    result = _team_record(session, team)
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
    session.delete(row)
    session.flush()
    _assert_ip_role_access_survives_team_change(
        session,
        context=context,
        expected=role_fence,
        dockets=dockets,
        memberships=memberships,
    )
    record_from_context(
        session,
        context,
        action="team_membership.removed",
        target_type="team_membership",
        target_id=row.id,
        metadata={"team_id": team.id, "membership_id": membership_id},
    )
    session.flush()
    result = _team_record(session, team)
    if commit:
        session.commit()
    return result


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
    "create_team",
    "delete_team",
    "get_team_deletion_impact",
    "list_teams",
    "remove_team_member",
    "set_team_scoping",
    "update_team",
    "update_team_member_lead",
]
