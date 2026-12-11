import { apiRequest } from "@/lib/api/client";
import type {
  EmployeeMatterAccessRow,
  EmployeeRecord,
  Team,
  TeamKind,
} from "@/lib/api/endpoints";

export type TeamAccessLevel = "view" | "edit" | "manage";

export type TeamWithWorkflow = Team & {
  department?: string | null;
  practice_area?: string | null;
  leader_membership_id?: string | null;
  leader_name?: string | null;
  leader_email?: string | null;
  assigned_matter_count?: number;
  can_manage_team?: boolean;
  can_manage_members?: boolean;
  is_current_user_lead?: boolean;
  is_current_user_member?: boolean;
};

export type TeamEligibleMember = {
  membership_id: string;
  full_name: string;
  email: string;
  department: string | null;
  designation: string | null;
  is_already_member: boolean;
};

export type TeamEligibleMembersResult = {
  team_id: string;
  members: TeamEligibleMember[];
};

export type TeamAssignedMatter = {
  matter_id: string;
  matter_code: string;
  matter_title: string;
  client_name: string | null;
  case_number: string | null;
  status: string;
  access_level: TeamAccessLevel;
  assignment_source: "team_grant" | "primary_team" | "both";
  grant_id: string | null;
  granted_at: string | null;
};

export type TeamAssignableMatter = {
  matter_id: string;
  matter_code: string;
  matter_title: string;
  client_name: string | null;
  case_number: string | null;
  status: string;
  current_access_level: TeamAccessLevel | null;
};

export type TeamAssignableMattersResult = {
  team_id: string;
  matters: TeamAssignableMatter[];
};

export type TeamBulkAssignMattersResult = {
  team_id: string;
  access_level: TeamAccessLevel;
  assigned_count: number;
  updated_count: number;
  matter_ids: string[];
  assigned_matters: TeamAssignedMatter[];
};

export type TeamReassignMattersResult = {
  source_team_id: string;
  target_team_id: string | null;
  reassigned_primary_matter_count: number;
  migrated_grant_count: number;
};

export type TeamActivityItem = {
  id: string;
  action: string;
  actor_membership_id: string | null;
  actor_name: string | null;
  target_type: string;
  target_id: string | null;
  matter_id: string | null;
  matter_code: string | null;
  matter_title: string | null;
  summary: string;
  previous_value: string | null;
  new_value: string | null;
  created_at: string;
};

export type TeamPermissionSummary = {
  team_scoping_enabled: boolean;
  viewer_role: "workspace_owner" | "team_leader" | "team_member" | "viewer";
  can_edit_team: boolean;
  can_delete_team: boolean;
  can_appoint_leader: boolean;
  can_manage_members: boolean;
  can_assign_matters: boolean;
  can_toggle_scoping: boolean;
  access_level_counts: Record<TeamAccessLevel, number>;
  primary_scoped_matter_count: number;
  rules: string[];
};

export type TeamDetailResult = {
  team: TeamWithWorkflow;
  assigned_matters: TeamAssignedMatter[];
  permissions: TeamPermissionSummary;
  activity: TeamActivityItem[];
};

export type MatterSharedTeamGrant = {
  grant_id: string;
  team_id: string;
  team_name: string;
  team_slug: string;
  team_is_active: boolean;
  member_count: number;
  access_level: TeamAccessLevel;
  created_at: string;
};

export type MatterSharedTeamsResult = {
  matter_id: string;
  can_manage_grants: boolean;
  grants: MatterSharedTeamGrant[];
};

export type EmployeeTeamBadge = {
  team_id: string;
  team_name: string;
  team_slug: string;
  is_lead: boolean;
  is_active: boolean;
};

export type EmployeeRecordEnhanced = EmployeeRecord & {
  teams?: EmployeeTeamBadge[];
};

export type EmployeeMatterAccessSource = {
  source_type: "direct" | "team" | "primary_team" | "assignee";
  team_id?: string | null;
  team_name?: string | null;
  access_level: TeamAccessLevel;
};

export type EmployeeMatterAccessRowEnhanced = EmployeeMatterAccessRow & {
  direct_access_level?: TeamAccessLevel | null;
  effective_access_level?: TeamAccessLevel | null;
  team_sources?: EmployeeMatterAccessSource[];
  has_effective_access?: boolean;
};

export type EmployeeMatterAccessEnhancedResult = {
  membership_id: string;
  teams?: EmployeeTeamBadge[];
  matters: EmployeeMatterAccessRowEnhanced[];
};

export const TEAM_ACCESS_LEVEL_LABELS: Record<string, string> = {
  view: "View",
  edit: "Edit",
  manage: "Manage",
  member: "Edit",
};

export const TEAM_VIEWER_ROLE_LABELS: Record<string, string> = {
  workspace_owner: "Workspace Owner",
  team_leader: "Team Leader",
  team_member: "Team Member",
  viewer: "Viewer",
};

export async function createTeamEnhanced(input: {
  name: string;
  slug: string;
  description?: string | null;
  kind?: TeamKind;
  department?: string | null;
  practice_area?: string | null;
  leader_membership_id?: string | null;
  member_membership_ids?: string[];
}): Promise<TeamWithWorkflow> {
  return apiRequest("/api/teams/", {
    method: "POST",
    body: {
      name: input.name,
      slug: input.slug,
      description: input.description ?? null,
      kind: input.kind ?? "team",
      department: input.department ?? null,
      practice_area: input.practice_area ?? null,
      leader_membership_id: input.leader_membership_id ?? null,
      member_membership_ids: input.member_membership_ids ?? [],
    },
  });
}

export async function updateTeamDetails(input: {
  teamId: string;
  name?: string;
  slug?: string;
  description?: string | null;
  kind?: TeamKind;
  department?: string | null;
  practice_area?: string | null;
  is_active?: boolean;
}): Promise<TeamWithWorkflow> {
  const body: Record<string, unknown> = {};
  if (input.name !== undefined) body.name = input.name;
  if (input.slug !== undefined) body.slug = input.slug;
  if (input.description !== undefined) body.description = input.description;
  if (input.kind !== undefined) body.kind = input.kind;
  if (input.department !== undefined) body.department = input.department;
  if (input.practice_area !== undefined) body.practice_area = input.practice_area;
  if (input.is_active !== undefined) body.is_active = input.is_active;
  return apiRequest(`/api/teams/${input.teamId}`, {
    method: "PATCH",
    body,
  });
}

export async function assignTeamLeader(input: {
  teamId: string;
  membershipId: string | null;
}): Promise<TeamWithWorkflow> {
  return apiRequest(`/api/teams/${input.teamId}/leader`, {
    method: "PUT",
    body: { membership_id: input.membershipId },
  });
}

export async function getTeamDetail(
  teamId: string,
  options?: { signal?: AbortSignal },
): Promise<TeamDetailResult> {
  return apiRequest(`/api/teams/${teamId}/detail`, { signal: options?.signal });
}

export async function listTeamEligibleMembers(
  teamId: string,
  q?: string,
  options?: { signal?: AbortSignal },
): Promise<TeamEligibleMembersResult> {
  const params = new URLSearchParams();
  if (q && q.trim()) params.set("q", q.trim());
  const suffix = params.toString() ? `?${params.toString()}` : "";
  return apiRequest(`/api/teams/${teamId}/eligible-members${suffix}`, {
    signal: options?.signal,
  });
}

export async function listTeamAssignableMatters(
  teamId: string,
  q?: string,
  options?: { signal?: AbortSignal },
): Promise<TeamAssignableMattersResult> {
  const params = new URLSearchParams();
  if (q && q.trim()) params.set("q", q.trim());
  const suffix = params.toString() ? `?${params.toString()}` : "";
  return apiRequest(`/api/teams/${teamId}/assignable-matters${suffix}`, {
    signal: options?.signal,
  });
}

export async function bulkAssignTeamMatters(input: {
  teamId: string;
  matterIds: string[];
  accessLevel: TeamAccessLevel;
  reason?: string | null;
}): Promise<TeamBulkAssignMattersResult> {
  return apiRequest(`/api/teams/${input.teamId}/matters/bulk`, {
    method: "POST",
    body: {
      matter_ids: input.matterIds,
      access_level: input.accessLevel,
      reason: input.reason ?? null,
    },
  });
}

export async function updateTeamMatterAccess(input: {
  teamId: string;
  matterId: string;
  accessLevel: TeamAccessLevel;
  reason?: string | null;
}): Promise<TeamAssignedMatter> {
  return apiRequest(`/api/teams/${input.teamId}/matters/${input.matterId}`, {
    method: "PATCH",
    body: {
      access_level: input.accessLevel,
      reason: input.reason ?? null,
    },
  });
}

export async function removeTeamMatterAccess(input: {
  teamId: string;
  matterId: string;
}): Promise<void> {
  await apiRequest(`/api/teams/${input.teamId}/matters/${input.matterId}`, {
    method: "DELETE",
  });
}

export async function reassignTeamMatters(input: {
  teamId: string;
  targetTeamId: string | null;
}): Promise<TeamReassignMattersResult> {
  return apiRequest(`/api/teams/${input.teamId}/reassign-matters`, {
    method: "POST",
    body: { target_team_id: input.targetTeamId },
  });
}

export async function listMatterSharedTeams(
  matterId: string,
  options?: { signal?: AbortSignal },
): Promise<MatterSharedTeamsResult> {
  return apiRequest(`/api/teams/matters/${matterId}/grants`, {
    signal: options?.signal,
  });
}
