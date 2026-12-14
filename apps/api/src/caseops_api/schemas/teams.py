"""Pydantic shapes for teams / departments / team-based matter access."""
from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from caseops_api.schemas.employees import (
    EmployeeMatterAccessRow,
    EmployeeRecord,
)
from caseops_api.services.field_validation import (
    validate_meaningful_text,
    validate_team_name,
    validate_team_slug,
)

TeamKindLiteral = Literal["team", "department", "practice_area"]
TeamAccessLevelLiteral = Literal["view", "edit", "manage"]


def _validate_strict_slug(value: str) -> str:
    if not isinstance(value, str):
        raise ValueError("Team slug must be a string.")
    if any(ch.isspace() for ch in value):
        raise ValueError(
            "Team slug must contain only lowercase letters, digits, and single hyphens "
            "(no spaces)."
        )
    return validate_team_slug(value)


def _clean_optional_label(value: str | None, *, field_label: str) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        return value
    cleaned = value.strip()
    if not cleaned:
        return None
    return validate_meaningful_text(
        cleaned,
        field_label=field_label,
        required=False,
        min_length=2,
        max_length=120,
    )


class TeamCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    slug: str = Field(min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=2000)
    kind: TeamKindLiteral = "team"
    department: str | None = Field(default=None, max_length=120)
    practice_area: str | None = Field(default=None, max_length=120)
    leader_membership_id: str | None = Field(default=None, max_length=36)
    member_membership_ids: list[str] = Field(default_factory=list, max_length=200)

    @field_validator("name")
    @classmethod
    def _validate_name(cls, value: str) -> str:
        return validate_team_name(value)

    @field_validator("slug")
    @classmethod
    def _validate_slug(cls, value: str) -> str:
        return _validate_strict_slug(value)

    @field_validator("description")
    @classmethod
    def _validate_description(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        return validate_meaningful_text(
            cleaned,
            field_label="Description",
            required=False,
            min_length=2,
            max_length=2000,
            allow_multiline=True,
        )

    @field_validator("department")
    @classmethod
    def _validate_department(cls, value: str | None) -> str | None:
        return _clean_optional_label(value, field_label="Department")

    @field_validator("practice_area")
    @classmethod
    def _validate_practice_area(cls, value: str | None) -> str | None:
        return _clean_optional_label(value, field_label="Practice area")

    @field_validator("leader_membership_id", mode="before")
    @classmethod
    def _clean_leader_id(cls, value: str | None) -> str | None:
        if value is None or not isinstance(value, str):
            return value
        cleaned = value.strip()
        return cleaned or None

    @field_validator("member_membership_ids", mode="before")
    @classmethod
    def _clean_member_ids(cls, value: object) -> list[str]:
        if value is None:
            return []
        if not isinstance(value, list):
            raise ValueError("member_membership_ids must be a list of membership IDs.")
        seen: set[str] = set()
        cleaned: list[str] = []
        for item in value:
            if not isinstance(item, str):
                raise ValueError("Each membership ID must be a string.")
            item_clean = item.strip()
            if item_clean and item_clean not in seen:
                seen.add(item_clean)
                cleaned.append(item_clean)
        return cleaned


class TeamUpdateRequest(BaseModel):
    name: str | None = Field(default=None, max_length=120)
    slug: str | None = Field(default=None, max_length=80)
    description: str | None = Field(default=None, max_length=2000)
    kind: TeamKindLiteral | None = None
    department: str | None = Field(default=None, max_length=120)
    practice_area: str | None = Field(default=None, max_length=120)
    is_active: bool | None = None

    @field_validator("name")
    @classmethod
    def _validate_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_team_name(value)

    @field_validator("slug")
    @classmethod
    def _validate_slug(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_strict_slug(value)

    @field_validator("description")
    @classmethod
    def _validate_description(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if not value.strip():
            return ""
        return validate_meaningful_text(
            value,
            field_label="Description",
            required=False,
            min_length=2,
            max_length=2000,
            allow_multiline=True,
        )

    @field_validator("department")
    @classmethod
    def _validate_department(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if not value.strip():
            return ""
        return _clean_optional_label(value, field_label="Department")

    @field_validator("practice_area")
    @classmethod
    def _validate_practice_area(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if not value.strip():
            return ""
        return _clean_optional_label(value, field_label="Practice area")


class TeamMembershipRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    team_id: str
    membership_id: str
    member_name: str
    member_email: str
    is_lead: bool
    created_at: datetime


class TeamRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    name: str
    slug: str
    description: str | None
    kind: TeamKindLiteral
    department: str | None = None
    practice_area: str | None = None
    is_active: bool
    member_count: int
    members: list[TeamMembershipRecord]
    leader_membership_id: str | None = None
    leader_name: str | None = None
    leader_email: str | None = None
    assigned_matter_count: int = 0
    can_manage_team: bool = False
    can_manage_members: bool = False
    is_current_user_lead: bool = False
    is_current_user_member: bool = False
    created_at: datetime
    updated_at: datetime


TeamDeletionBlocker = Literal["scoped_matters", "ethical_walls"]


class TeamDeletionImpact(BaseModel):
    """What deleting a team changes, read from the predicate the DELETE enforces."""

    team_id: str
    team_name: str
    member_count: int
    team_scoping_enabled: bool
    # Matters assigned to this team. With scoping on only the team sees them;
    # deleting the team would make them firm-wide, so the DELETE refuses.
    scoped_matter_count: int
    # Unrevoked, unexpired (including scheduled) walls that exclude this team.
    live_ethical_wall_count: int
    # Unrevoked, unexpired grants given to this team; deleting removes them.
    live_access_grant_count: int
    shared_ip_queue_count: int
    shared_ip_view_count: int
    can_delete: bool
    blocked_by: list[TeamDeletionBlocker]


class TeamListResponse(BaseModel):
    teams: list[TeamRecord]
    team_scoping_enabled: bool


class TeamMembershipCreateRequest(BaseModel):
    membership_id: str = Field(min_length=1)
    is_lead: bool = False


class TeamMembershipLeadUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    is_lead: bool = Field(strict=True)


class TeamLeaderAssignRequest(BaseModel):
    """Atomically appoint, replace, or clear the primary Team Leader."""

    model_config = ConfigDict(extra="forbid")

    membership_id: str | None = Field(default=None, min_length=1, max_length=36)


class TeamScopingUpdateRequest(BaseModel):
    enabled: bool


class TeamScopingResponse(BaseModel):
    enabled: bool


class TeamEligibleMemberRecord(BaseModel):
    membership_id: str
    full_name: str
    email: str
    department: str | None = None
    designation: str | None = None
    is_already_member: bool = False


class TeamEligibleMembersResponse(BaseModel):
    team_id: str
    members: list[TeamEligibleMemberRecord]


class TeamAssignedMatterRecord(BaseModel):
    matter_id: str
    matter_code: str
    matter_title: str
    client_name: str | None = None
    case_number: str | None = None
    status: str
    access_level: TeamAccessLevelLiteral
    assignment_source: Literal["team_grant", "primary_team", "both"]
    grant_id: str | None = None
    granted_at: datetime | None = None


class TeamAssignableMatterRecord(BaseModel):
    matter_id: str
    matter_code: str
    matter_title: str
    client_name: str | None = None
    case_number: str | None = None
    status: str
    current_access_level: TeamAccessLevelLiteral | None = None


class TeamAssignableMattersResponse(BaseModel):
    team_id: str
    matters: list[TeamAssignableMatterRecord]


class TeamBulkAssignMattersRequest(BaseModel):
    matter_ids: list[str] = Field(min_length=1, max_length=250)
    access_level: TeamAccessLevelLiteral = "view"
    reason: str | None = Field(default=None, max_length=500)

    @field_validator("reason")
    @classmethod
    def _validate_reason(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Reason", required=False, min_length=2, max_length=500
        )


class TeamMatterAccessUpdateRequest(BaseModel):
    access_level: TeamAccessLevelLiteral
    reason: str | None = Field(default=None, max_length=500)

    @field_validator("reason")
    @classmethod
    def _validate_reason(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Reason", required=False, min_length=2, max_length=500
        )


class TeamBulkAssignMattersResponse(BaseModel):
    team_id: str
    access_level: TeamAccessLevelLiteral
    assigned_count: int
    updated_count: int
    matter_ids: list[str]
    assigned_matters: list[TeamAssignedMatterRecord]


class TeamReassignMattersRequest(BaseModel):
    target_team_id: str | None = Field(default=None, min_length=1, max_length=36)


class TeamReassignMattersResponse(BaseModel):
    source_team_id: str
    target_team_id: str | None
    reassigned_primary_matter_count: int
    migrated_grant_count: int


class TeamActivityRecord(BaseModel):
    id: str
    action: str
    actor_membership_id: str | None = None
    actor_name: str | None = None
    target_type: str
    target_id: str | None = None
    matter_id: str | None = None
    matter_code: str | None = None
    matter_title: str | None = None
    summary: str
    previous_value: str | None = None
    new_value: str | None = None
    created_at: datetime


class TeamPermissionSummary(BaseModel):
    team_scoping_enabled: bool
    viewer_role: Literal["workspace_owner", "team_leader", "team_member", "viewer"]
    can_edit_team: bool
    can_delete_team: bool
    can_appoint_leader: bool
    can_manage_members: bool
    can_assign_matters: bool
    can_toggle_scoping: bool
    access_level_counts: dict[TeamAccessLevelLiteral, int]
    primary_scoped_matter_count: int
    rules: list[str]


class TeamDetailResponse(BaseModel):
    team: TeamRecord
    assigned_matters: list[TeamAssignedMatterRecord]
    permissions: TeamPermissionSummary
    activity: list[TeamActivityRecord]


class MatterSharedTeamGrantRecord(BaseModel):
    grant_id: str
    team_id: str
    team_name: str
    team_slug: str
    team_is_active: bool
    member_count: int
    access_level: TeamAccessLevelLiteral
    created_at: datetime


class MatterSharedTeamsResponse(BaseModel):
    matter_id: str
    can_manage_grants: bool
    grants: list[MatterSharedTeamGrantRecord]


class EmployeeTeamBadgeRecord(BaseModel):
    team_id: str
    team_name: str
    team_slug: str
    is_lead: bool
    is_active: bool = True


class EmployeeRecordWithTeams(EmployeeRecord):
    teams: list[EmployeeTeamBadgeRecord] = Field(default_factory=list)


class EmployeeListWithTeamsResponse(BaseModel):
    employees: list[EmployeeRecordWithTeams]


class EmployeeMatterAccessSourceRecord(BaseModel):
    source_type: Literal["direct", "team", "primary_team", "assignee"]
    team_id: str | None = None
    team_name: str | None = None
    access_level: TeamAccessLevelLiteral


class EmployeeMatterAccessRowWithTeams(EmployeeMatterAccessRow):
    direct_access_level: TeamAccessLevelLiteral | None = None
    effective_access_level: TeamAccessLevelLiteral | None = None
    team_sources: list[EmployeeMatterAccessSourceRecord] = Field(default_factory=list)
    has_effective_access: bool = False


class EmployeeMatterAccessWithTeamsResponse(BaseModel):
    membership_id: str
    teams: list[EmployeeTeamBadgeRecord] = Field(default_factory=list)
    matters: list[EmployeeMatterAccessRowWithTeams]

