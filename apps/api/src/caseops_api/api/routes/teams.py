"""Team CRUD + membership + delegated Team Leader + team-based matter access."""
from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query, status

from caseops_api.api.dependencies import (
    DbSession,
    get_current_context,
    require_capability,
    require_role,
)
from caseops_api.db.models import MembershipRole
from caseops_api.schemas.teams import (
    MatterSharedTeamsResponse,
    TeamAssignableMattersResponse,
    TeamAssignedMatterRecord,
    TeamBulkAssignMattersRequest,
    TeamBulkAssignMattersResponse,
    TeamCreateRequest,
    TeamDeletionImpact,
    TeamDetailResponse,
    TeamEligibleMembersResponse,
    TeamLeaderAssignRequest,
    TeamListResponse,
    TeamMatterAccessUpdateRequest,
    TeamMembershipCreateRequest,
    TeamMembershipLeadUpdateRequest,
    TeamReassignMattersRequest,
    TeamReassignMattersResponse,
    TeamRecord,
    TeamScopingResponse,
    TeamScopingUpdateRequest,
    TeamUpdateRequest,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.teams import (
    add_team_member,
    assign_team_leader,
    bulk_assign_team_matters,
    create_team,
    delete_team,
    get_team_deletion_impact,
    get_team_detail,
    list_matter_shared_teams,
    list_team_assignable_matters,
    list_team_eligible_members,
    list_teams,
    reassign_team_matters,
    remove_team_matter_access,
    remove_team_member,
    set_team_scoping,
    update_team,
    update_team_matter_access,
    update_team_member_lead,
)

router = APIRouter()
CurrentContext = Annotated[SessionContext, Depends(get_current_context)]
TeamManager = Annotated[
    SessionContext, Depends(require_capability("teams:manage"))
]
# Member add/remove also supports delegated Team Leaders of their own active team;
# the locked service strictly enforces teams:manage OR active is_lead on that team.
TeamMemberActor = Annotated[
    SessionContext,
    Depends(
        require_role(
            MembershipRole.OWNER,
            MembershipRole.ADMIN,
            MembershipRole.PARTNER,
            MembershipRole.MEMBER,
            MembershipRole.PARALEGAL,
            MembershipRole.VIEWER,
        )
    ),
]


@router.get(
    "/",
    response_model=TeamListResponse,
    summary="List teams for the current company",
)
def get_teams(
    context: CurrentContext, session: DbSession
) -> TeamListResponse:
    return list_teams(session, context=context)


@router.post(
    "/",
    response_model=TeamRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Create a team",
)
def post_team(
    payload: TeamCreateRequest,
    context: TeamManager,
    session: DbSession,
) -> TeamRecord:
    result = create_team(session, context=context, payload=payload)
    session.commit()
    return result


@router.put(
    "/scoping",
    response_model=TeamScopingResponse,
    summary="Turn team-scoped matter visibility on or off",
)
def put_team_scoping(
    payload: TeamScopingUpdateRequest,
    context: TeamManager,
    session: DbSession,
) -> TeamScopingResponse:
    enabled = set_team_scoping(session, context=context, enabled=payload.enabled)
    session.commit()
    return TeamScopingResponse(enabled=enabled)


@router.get(
    "/matters/{matter_id}/grants",
    response_model=MatterSharedTeamsResponse,
    summary="List teams granted access to a matter",
)
def get_matter_shared_teams_endpoint(
    matter_id: str,
    context: CurrentContext,
    session: DbSession,
) -> MatterSharedTeamsResponse:
    return list_matter_shared_teams(session, context=context, matter_id=matter_id)


@router.get(
    "/{team_id}/detail",
    response_model=TeamDetailResponse,
    summary="Get team overview, leader, members, assigned matters, permissions, and activity",
)
def get_team_detail_endpoint(
    team_id: str,
    context: CurrentContext,
    session: DbSession,
) -> TeamDetailResponse:
    return get_team_detail(session, context=context, team_id=team_id)


@router.patch(
    "/{team_id}",
    response_model=TeamRecord,
    summary="Update a team",
)
def patch_team(
    team_id: str,
    payload: TeamUpdateRequest,
    context: TeamManager,
    session: DbSession,
) -> TeamRecord:
    result = update_team(
        session, context=context, team_id=team_id, payload=payload
    )
    session.commit()
    return result


@router.put(
    "/{team_id}/leader",
    response_model=TeamRecord,
    summary="Atomically appoint, replace, or clear the primary Team Leader",
)
def put_team_leader(
    team_id: str,
    payload: TeamLeaderAssignRequest,
    context: TeamManager,
    session: DbSession,
) -> TeamRecord:
    result = assign_team_leader(
        session,
        context=context,
        team_id=team_id,
        membership_id=payload.membership_id,
    )
    session.commit()
    return result


@router.get(
    "/{team_id}/deletion-impact",
    response_model=TeamDeletionImpact,
    summary="What deleting a team changes, and whether the delete is allowed",
    responses={404: {"description": "Team not found."}},
)
def get_team_deletion_impact_endpoint(
    team_id: str,
    context: TeamManager,
    session: DbSession,
) -> TeamDeletionImpact:
    return get_team_deletion_impact(session, context=context, team_id=team_id)


@router.post(
    "/{team_id}/reassign-matters",
    response_model=TeamReassignMattersResponse,
    summary="Reassign a team's matters to another team or firm-wide before deletion",
)
def post_team_reassign_matters(
    team_id: str,
    payload: TeamReassignMattersRequest,
    context: TeamManager,
    session: DbSession,
) -> TeamReassignMattersResponse:
    result = reassign_team_matters(
        session,
        context=context,
        team_id=team_id,
        target_team_id=payload.target_team_id,
    )
    session.commit()
    return result


@router.delete(
    "/{team_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a team",
    responses={
        409: {
            "description": (
                "The team still scopes matters (with team scoping on) or is "
                "excluded by a live ethical wall, or its access changed."
            )
        }
    },
)
def delete_team_endpoint(
    team_id: str,
    context: TeamManager,
    session: DbSession,
) -> None:
    delete_team(session, context=context, team_id=team_id)
    session.commit()


@router.get(
    "/{team_id}/eligible-members",
    response_model=TeamEligibleMembersResponse,
    summary="Search active workspace employees eligible to join a team",
)
def get_team_eligible_members_endpoint(
    team_id: str,
    context: CurrentContext,
    session: DbSession,
    q: str | None = Query(default=None, max_length=120),
) -> TeamEligibleMembersResponse:
    return list_team_eligible_members(
        session,
        context=context,
        team_id=team_id,
        q=q,
    )


@router.post(
    "/{team_id}/members",
    response_model=TeamRecord,
    summary="Add a member to a team",
)
def post_team_member(
    team_id: str,
    payload: TeamMembershipCreateRequest,
    context: TeamMemberActor,
    session: DbSession,
) -> TeamRecord:
    result = add_team_member(
        session,
        context=context,
        team_id=team_id,
        membership_id=payload.membership_id,
        is_lead=payload.is_lead,
    )
    session.commit()
    return result


@router.delete(
    "/{team_id}/members/{membership_id}",
    response_model=TeamRecord,
    summary="Remove a member from a team",
    responses={409: {"description": "The team membership or access changed."}},
)
def delete_team_member(
    team_id: str,
    membership_id: str,
    context: TeamMemberActor,
    session: DbSession,
    expected_team_membership_id: Annotated[
        str | None,
        Query(min_length=1, max_length=36, description="Remove only this team membership row."),
    ] = None,
) -> TeamRecord:
    result = remove_team_member(
        session,
        context=context,
        team_id=team_id,
        membership_id=membership_id,
        expected_team_membership_id=expected_team_membership_id,
    )
    session.commit()
    return result


@router.patch(
    "/{team_id}/members/{team_membership_id}/lead",
    response_model=TeamRecord,
    summary="Update the lead flag of an existing team membership",
    responses={
        404: {"description": "Team not found."},
        409: {"description": "The team membership changed or is no longer active."},
    },
)
def patch_team_member_lead(
    team_id: str,
    team_membership_id: str,
    payload: TeamMembershipLeadUpdateRequest,
    context: TeamManager,
    session: DbSession,
) -> TeamRecord:
    result = update_team_member_lead(
        session,
        context=context,
        team_id=team_id,
        team_membership_id=team_membership_id,
        is_lead=payload.is_lead,
    )
    session.commit()
    return result


@router.get(
    "/{team_id}/assignable-matters",
    response_model=TeamAssignableMattersResponse,
    summary="Search workspace matters that can be assigned to a team",
)
def get_team_assignable_matters_endpoint(
    team_id: str,
    context: TeamManager,
    session: DbSession,
    q: str | None = Query(default=None, max_length=120),
) -> TeamAssignableMattersResponse:
    return list_team_assignable_matters(
        session,
        context=context,
        team_id=team_id,
        q=q,
    )


@router.post(
    "/{team_id}/matters/bulk",
    response_model=TeamBulkAssignMattersResponse,
    summary="Bulk assign matters to a team with a specified access level",
)
def post_team_matters_bulk(
    team_id: str,
    payload: TeamBulkAssignMattersRequest,
    context: TeamManager,
    session: DbSession,
) -> TeamBulkAssignMattersResponse:
    result = bulk_assign_team_matters(
        session,
        context=context,
        team_id=team_id,
        payload=payload,
    )
    session.commit()
    return result


@router.patch(
    "/{team_id}/matters/{matter_id}",
    response_model=TeamAssignedMatterRecord,
    summary="Update a team's access level on a specific matter",
)
def patch_team_matter_access(
    team_id: str,
    matter_id: str,
    payload: TeamMatterAccessUpdateRequest,
    context: TeamManager,
    session: DbSession,
) -> TeamAssignedMatterRecord:
    result = update_team_matter_access(
        session,
        context=context,
        team_id=team_id,
        matter_id=matter_id,
        payload=payload,
    )
    session.commit()
    return result


@router.delete(
    "/{team_id}/matters/{matter_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Remove a team's access grant from a specific matter",
)
def delete_team_matter_access(
    team_id: str,
    matter_id: str,
    context: TeamManager,
    session: DbSession,
) -> None:
    remove_team_matter_access(
        session,
        context=context,
        team_id=team_id,
        matter_id=matter_id,
    )
    session.commit()

