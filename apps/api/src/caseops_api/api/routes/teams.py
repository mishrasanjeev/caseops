"""Team CRUD + membership + team-scoping toggle (Sprint 8c BG-026)."""
from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query, status

from caseops_api.api.dependencies import (
    DbSession,
    get_current_context,
    require_capability,
)
from caseops_api.schemas.teams import (
    TeamCreateRequest,
    TeamDeletionImpact,
    TeamListResponse,
    TeamMembershipCreateRequest,
    TeamMembershipLeadUpdateRequest,
    TeamRecord,
    TeamScopingResponse,
    TeamScopingUpdateRequest,
    TeamUpdateRequest,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.teams import (
    add_team_member,
    create_team,
    delete_team,
    get_team_deletion_impact,
    list_teams,
    remove_team_member,
    set_team_scoping,
    update_team,
    update_team_member_lead,
)

router = APIRouter()
CurrentContext = Annotated[SessionContext, Depends(get_current_context)]
TeamManager = Annotated[
    SessionContext, Depends(require_capability("teams:manage"))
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


@router.post(
    "/{team_id}/members",
    response_model=TeamRecord,
    summary="Add a member to a team",
)
def post_team_member(
    team_id: str,
    payload: TeamMembershipCreateRequest,
    context: TeamManager,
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
    context: TeamManager,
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
