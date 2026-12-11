import { apiRequest, fetchBlobWithTimeout } from "./client";
import { API_BASE_URL } from "./config";
import type { components } from "./openapi-types";
import { apiGetRequest, type EndpointRequestOptions } from "./endpoints-shared";

// --- LW-S5: employee directory + secure setup/reset links ---

export type EmployeeEmploymentStatus = "invited" | "active" | "inactive" | "offboarding";

export type EmployeeRole = "owner" | "admin" | "partner" | "member" | "paralegal" | "viewer";

export type AssignableEmployeeRole = Exclude<EmployeeRole, "owner">;

export type CompanyUserRecord = {
  membership_id: string;
  role: EmployeeRole;
  membership_active: boolean;
  user_id: string;
  email: string;
  full_name: string;
  user_active: boolean;
  created_at: string;
};

export type CompanyUsersResponse = {
  company_id: string;
  company_slug: string;
  users: CompanyUserRecord[];
};

/**
 * List the current tenant's memberships for ordinary authenticated workflows.
 *
 * This is intentionally distinct from the employee-administration directory:
 * `/current/employees` requires `company:manage_users`, while person pickers
 * are also used by partners and other non-manager roles.
 */
export async function listCompanyUsers(options?: EndpointRequestOptions): Promise<CompanyUsersResponse> {
  return apiGetRequest<CompanyUsersResponse>("/api/companies/current/users", options);
}

export type EmployeeRecord = {
  company_id: string;
  membership_id: string;
  user_id: string;
  email: string;
  full_name: string;
  role: EmployeeRole;
  custom_role_id: string | null;
  custom_role_name: string | null;
  membership_active: boolean;
  user_active: boolean;
  mobile: string | null;
  designation: string | null;
  department: string | null;
  employee_code: string | null;
  manager_membership_id: string | null;
  manager_name: string | null;
  joined_on: string | null;
  employment_status: EmployeeEmploymentStatus;
  last_login_at: string | null;
  setup_sent_at: string | null;
  setup_completed_at: string | null;
  password_reset_sent_at: string | null;
  force_password_change: boolean;
  created_at: string;
  updated_at: string;
};

export type EmployeeTokenDelivery = {
  delivered: boolean;
  delivery_error: string | null;
  expires_at: string;
  debug_token: string | null;
};

export type EmployeeCreateResult = {
  employee: EmployeeRecord;
  setup: EmployeeTokenDelivery;
};

export type EmployeeImportRowStatus = "valid" | "invalid" | "created" | "failed";

export type EmployeeImportJobStatus =
  | "previewed"
  | "committing"
  | "committed"
  | "cancelled"
  | "failed";

export type EmployeeImportRowPreview = {
  id: string;
  row_number: number;
  raw: Record<string, unknown>;
  normalized: Record<string, unknown>;
  errors: string[];
  status: EmployeeImportRowStatus;
  created_membership_id: string | null;
};

export type EmployeeImportJob = {
  id: string;
  company_id: string;
  filename: string;
  content_type: string | null;
  status: EmployeeImportJobStatus;
  total_rows: number;
  valid_rows: number;
  invalid_rows: number;
  created_count: number;
  failed_count: number;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  expires_at: string;
  committed_at: string | null;
  cancelled_at: string | null;
  rows: EmployeeImportRowPreview[];
};

export type EmployeeImportCommitResult = {
  job: EmployeeImportJob;
  created_employees: EmployeeCreateResult[];
};

export type EmployeeOffboardingObject = {
  object_type: string;
  id: string;
  label: string;
  relation: string;
  supported: boolean;
  matter_id: string | null;
};

export type EmployeeOffboardingPreview = {
  employee: EmployeeRecord;
  reassign_to: EmployeeRecord | null;
  supported_objects: EmployeeOffboardingObject[];
  unsupported_objects: EmployeeOffboardingObject[];
  supported_counts: Record<string, number>;
  unsupported_counts: Record<string, number>;
  blockers: string[];
  can_commit: boolean;
};

export type EmployeeOffboardingCommitResult = {
  employee: EmployeeRecord;
  reassigned_to: EmployeeRecord;
  preview: EmployeeOffboardingPreview;
  deactivated: boolean;
  sessions_revoked: boolean;
};

export type EmployeeAuditEvent = {
  id: string;
  action: string;
  actor_membership_id: string | null;
  actor_label: string | null;
  target_type: string;
  target_id: string | null;
  result: string;
  metadata: Record<string, unknown>;
  created_at: string;
};

export type EmployeeAuditResult = {
  employee: EmployeeRecord;
  events: EmployeeAuditEvent[];
};

export type EmployeeListResult = {
  employees: EmployeeRecord[];
};

export type CapabilityRecord = {
  capability: string;
  group: string;
  label: string;
  owner_only: boolean;
  // True when the capability can be granted via a custom role.
  // False covers both owner-only and the non-delegable administrative
  // capabilities. The admin/roles UI uses this to disable selection
  // before submit so the backend never has to reject the payload.
  // Optional in the wire shape — older API responses omit it. Treat
  // missing as `true` (delegable) to preserve existing behaviour.
  custom_role_delegable?: boolean;
  // Human-readable explanation for why a capability is undelegable.
  // `null` (or absent) when the capability can be assigned via a
  // custom role.
  protected_reason?: string | null;
  // What the capability lets a member do, where the label alone is
  // ambiguous (for example documents:delete).
  description?: string | null;
};

export type CapabilityCatalogResult = {
  capabilities: CapabilityRecord[];
};

export type CustomRoleRecord = {
  id: string;
  company_id: string;
  name: string;
  slug: string;
  description: string | null;
  base_role: AssignableEmployeeRole | null;
  permissions: string[];
  is_system: boolean;
  is_active: boolean;
  assigned_count: number;
  created_by_membership_id: string | null;
  updated_by_membership_id: string | null;
  created_at: string;
  updated_at: string;
};

export type CustomRoleListResult = {
  roles: CustomRoleRecord[];
};

export type EmployeeListParams = {
  q?: string;
  role?: EmployeeRole | "";
  status?: EmployeeEmploymentStatus | "";
  department?: string;
};

export async function listEmployees(params?: EmployeeListParams, options?: EndpointRequestOptions): Promise<EmployeeListResult> {
  const qs = new URLSearchParams();
  if (params?.q) qs.set("q", params.q);
  if (params?.role) qs.set("role", params.role);
  if (params?.status) qs.set("status", params.status);
  if (params?.department) qs.set("department", params.department);
  return apiGetRequest<EmployeeListResult>(
    `/api/companies/current/employees${qs.toString() ? `?${qs.toString()}` : ""}`, options,
  );
}

export async function createEmployee(input: {
  fullName: string;
  email: string;
  role: AssignableEmployeeRole;
  mobile?: string | null;
  designation?: string | null;
  department?: string | null;
  employeeCode?: string | null;
  managerMembershipId?: string | null;
  joinedOn?: string | null;
}): Promise<EmployeeCreateResult> {
  return apiRequest<EmployeeCreateResult>("/api/companies/current/employees", {
    method: "POST",
    body: {
      full_name: input.fullName,
      email: input.email,
      role: input.role,
      mobile: input.mobile ?? null,
      designation: input.designation ?? null,
      department: input.department ?? null,
      employee_code: input.employeeCode ?? null,
      manager_membership_id: input.managerMembershipId ?? null,
      joined_on: input.joinedOn ?? null,
    },
  });
}

export async function updateEmployee(input: {
  membershipId: string;
  fullName?: string;
  role?: AssignableEmployeeRole;
  mobile?: string | null;
  designation?: string | null;
  department?: string | null;
  employeeCode?: string | null;
  managerMembershipId?: string | null;
  joinedOn?: string | null;
  employmentStatus?: EmployeeEmploymentStatus;
}): Promise<EmployeeRecord> {
  return apiRequest<EmployeeRecord>(
    `/api/companies/current/employees/${input.membershipId}`,
    {
      method: "PATCH",
      body: {
        full_name: input.fullName,
        role: input.role,
        mobile: input.mobile,
        designation: input.designation,
        department: input.department,
        employee_code: input.employeeCode,
        manager_membership_id: input.managerMembershipId,
        joined_on: input.joinedOn,
        employment_status: input.employmentStatus,
      },
    },
  );
}

export async function resendEmployeeSetup(membershipId: string): Promise<EmployeeTokenDelivery> {
  return apiRequest<EmployeeTokenDelivery>(
    `/api/companies/current/employees/${membershipId}/resend-setup`,
    { method: "POST" },
  );
}

export async function resetEmployeePassword(membershipId: string): Promise<EmployeeTokenDelivery> {
  return apiRequest<EmployeeTokenDelivery>(
    `/api/companies/current/employees/${membershipId}/reset-password`,
    { method: "POST" },
  );
}

export async function listEmployeeAudit(
  membershipId: string,
  options?: EndpointRequestOptions,
): Promise<EmployeeAuditResult> {
  return apiGetRequest<EmployeeAuditResult>(
    `/api/companies/current/employees/${membershipId}/audit`, options,
  );
}

// BUG-048 (Hari 2026-05-11): admin matter-access fan-out per
// employee. Read happens via this endpoint; the per-matter
// grant/revoke calls below reuse the existing matter-scoped
// endpoints so audit + RBAC + validation are unchanged.
export type EmployeeMatterAccessRow = {
  matter_id: string;
  matter_code: string;
  matter_title: string;
  restricted_access: boolean;
  has_grant: boolean;
  grant_id: string | null;
  is_assignee: boolean;
  is_walled: boolean;
};

export type EmployeeMatterAccessResult = {
  membership_id: string;
  matters: EmployeeMatterAccessRow[];
};

export async function listEmployeeMatterAccess(
  membershipId: string,
  options?: EndpointRequestOptions,
): Promise<EmployeeMatterAccessResult> {
  return apiGetRequest<EmployeeMatterAccessResult>(
    `/api/companies/current/employees/${membershipId}/matter-access`, options,
  );
}

export async function previewEmployeeOffboarding(input: {
  membershipId: string;
  reassignToMembershipId?: string | null;
  notes?: string | null;
}): Promise<EmployeeOffboardingPreview> {
  return apiRequest<EmployeeOffboardingPreview>(
    `/api/companies/current/employees/${input.membershipId}/offboarding/preview`,
    {
      method: "POST",
      body: {
        reassign_to_membership_id: input.reassignToMembershipId ?? null,
        notes: input.notes ?? null,
      },
    },
  );
}

export async function commitEmployeeOffboarding(input: {
  membershipId: string;
  reassignToMembershipId: string;
  notes?: string | null;
}): Promise<EmployeeOffboardingCommitResult> {
  return apiRequest<EmployeeOffboardingCommitResult>(
    `/api/companies/current/employees/${input.membershipId}/offboarding/commit`,
    {
      method: "POST",
      body: {
        reassign_to_membership_id: input.reassignToMembershipId,
        deactivate: true,
        revoke_sessions: true,
        notes: input.notes ?? null,
      },
    },
  );
}

export async function downloadEmployeeImportTemplate(
  format: "csv" | "xlsx",
): Promise<Blob> {
  const response = await fetchBlobWithTimeout(
    `${API_BASE_URL}/api/companies/current/employees/import-template?format=${format}`,
    {
      method: "GET",
      credentials: "include",
      headers: { Accept: format === "csv" ? "text/csv" : "application/octet-stream" },
    },
  );
  if (!response.ok) {
    throw new Error(`Template download failed (${response.status}).`);
  }
  return response.blob;
}

export async function previewEmployeeImport(file: File): Promise<EmployeeImportJob> {
  const body = new FormData();
  body.append("file", file);
  return apiRequest<EmployeeImportJob>(
    "/api/companies/current/employees/imports/preview",
    { method: "POST", body },
  );
}

export async function commitEmployeeImport(
  jobId: string,
): Promise<EmployeeImportCommitResult> {
  return apiRequest<EmployeeImportCommitResult>(
    `/api/companies/current/employees/imports/${jobId}/commit`,
    { method: "POST" },
  );
}

export async function cancelEmployeeImport(jobId: string): Promise<EmployeeImportJob> {
  return apiRequest<EmployeeImportJob>(
    `/api/companies/current/employees/imports/${jobId}/cancel`,
    { method: "POST" },
  );
}

export async function listCapabilityCatalog(options?: EndpointRequestOptions): Promise<CapabilityCatalogResult> {
  return apiGetRequest<CapabilityCatalogResult>("/api/companies/current/capabilities", options);
}

export async function listCustomRoles(params?: {
  includeInactive?: boolean;
}, options?: EndpointRequestOptions): Promise<CustomRoleListResult> {
  const qs = new URLSearchParams();
  if (params?.includeInactive) qs.set("include_inactive", "true");
  return apiGetRequest<CustomRoleListResult>(
    `/api/companies/current/roles${qs.toString() ? `?${qs.toString()}` : ""}`, options,
  );
}

export async function createCustomRole(input: {
  name: string;
  description?: string | null;
  baseRole?: AssignableEmployeeRole | null;
  permissions: string[];
}): Promise<CustomRoleRecord> {
  return apiRequest<CustomRoleRecord>("/api/companies/current/roles", {
    method: "POST",
    body: {
      name: input.name,
      description: input.description ?? null,
      base_role: input.baseRole ?? null,
      permissions: input.permissions,
    },
  });
}

export async function updateCustomRole(input: {
  roleId: string;
  name?: string;
  description?: string | null;
  baseRole?: AssignableEmployeeRole | null;
  permissions?: string[];
  isActive?: boolean;
}): Promise<CustomRoleRecord> {
  return apiRequest<CustomRoleRecord>(`/api/companies/current/roles/${input.roleId}`, {
    method: "PATCH",
    body: {
      name: input.name,
      description: input.description,
      base_role: input.baseRole,
      permissions: input.permissions,
      is_active: input.isActive,
    },
  });
}

export async function deleteCustomRole(roleId: string): Promise<CustomRoleRecord> {
  return apiRequest<CustomRoleRecord>(`/api/companies/current/roles/${roleId}`, {
    method: "DELETE",
  });
}

export async function assignEmployeeCustomRole(input: {
  membershipId: string;
  customRoleId: string | null;
}): Promise<EmployeeRecord> {
  return apiRequest<EmployeeRecord>(
    `/api/companies/current/employees/${input.membershipId}/role`,
    {
      method: "POST",
      body: { custom_role_id: input.customRoleId },
    },
  );
}

// --- Sprint 8c BG-026: teams + team scoping ---

export type TeamKind = "team" | "department" | "practice_area";

export type TeamMember = {
  id: string;
  team_id: string;
  membership_id: string;
  member_name: string;
  member_email: string;
  is_lead: boolean;
  created_at: string;
};

export type Team = {
  id: string;
  company_id: string;
  name: string;
  slug: string;
  description: string | null;
  kind: TeamKind;
  is_active: boolean;
  member_count: number;
  members: TeamMember[];
  created_at: string;
  updated_at: string;
};

export type TeamListResult = {
  teams: Team[];
  team_scoping_enabled: boolean;
};

export async function listTeams(options?: { signal?: AbortSignal }): Promise<TeamListResult> {
  return apiRequest("/api/teams/", { signal: options?.signal });
}

export async function createTeam(input: {
  name: string;
  slug: string;
  description?: string | null;
  kind?: TeamKind;
}): Promise<Team> {
  return apiRequest("/api/teams/", {
    method: "POST",
    body: {
      name: input.name,
      slug: input.slug,
      description: input.description ?? null,
      kind: input.kind ?? "team",
    },
  });
}

export async function updateTeam(input: {
  teamId: string;
  name?: string;
  description?: string | null;
  kind?: TeamKind;
  is_active?: boolean;
}): Promise<Team> {
  return apiRequest(`/api/teams/${input.teamId}`, {
    method: "PATCH",
    body: {
      name: input.name,
      description: input.description,
      kind: input.kind,
      is_active: input.is_active,
    },
  });
}

/** What deleting a team changes, and whether the server will allow it. */
export type TeamDeletionImpact = components["schemas"]["TeamDeletionImpact"];

export async function getTeamDeletionImpact(
  teamId: string,
  options?: { signal?: AbortSignal },
): Promise<TeamDeletionImpact> {
  return apiRequest(`/api/teams/${teamId}/deletion-impact`, { signal: options?.signal });
}

export async function deleteTeam(teamId: string): Promise<void> {
  await apiRequest(`/api/teams/${teamId}`, { method: "DELETE" });
}

export async function addTeamMember(input: {
  teamId: string;
  membershipId: string;
  isLead?: boolean;
}): Promise<Team> {
  return apiRequest(`/api/teams/${input.teamId}/members`, {
    method: "POST",
    body: { membership_id: input.membershipId, is_lead: input.isLead ?? false },
  });
}

export async function updateTeamMemberLead(input: {
  teamId: string;
  teamMembershipId: string;
  isLead: boolean;
}): Promise<Team> {
  return apiRequest(`/api/teams/${input.teamId}/members/${input.teamMembershipId}/lead`, {
    method: "PATCH",
    body: { is_lead: input.isLead },
  });
}

export async function removeTeamMember(input: {
  teamId: string;
  membershipId: string;
  expectedTeamMembershipId?: string;
}): Promise<Team> {
  const query = input.expectedTeamMembershipId
    ? `?${new URLSearchParams({ expected_team_membership_id: input.expectedTeamMembershipId })}`
    : "";
  return apiRequest(
    `/api/teams/${input.teamId}/members/${input.membershipId}${query}`,
    { method: "DELETE" },
  );
}

export async function setTeamScoping(enabled: boolean): Promise<{ enabled: boolean }> {
  return apiRequest("/api/teams/scoping", {
    method: "PUT",
    body: { enabled },
  });
}

// --- Sprint 8b BG-025: GC intake queue ---

export type IntakeStatus =
  | "new"
  | "triaging"
  | "in_progress"
  | "completed"
  | "rejected";

export type IntakePriority = "low" | "medium" | "high" | "urgent";

export type IntakeCategory =
  | "contract_review"
  | "policy_question"
  | "litigation_support"
  | "compliance"
  | "employment"
  | "ip_trademark"
  | "m_and_a"
  | "regulatory"
  | "other";

export type IntakeRequest = {
  id: string;
  company_id: string;
  submitted_by_membership_id: string | null;
  submitted_by_name: string | null;
  assigned_to_membership_id: string | null;
  assigned_to_name: string | null;
  linked_matter_id: string | null;
  linked_matter_code: string | null;
  /** The server's answer to "would Promote succeed now" (status and link). */
  promotable: boolean;
  title: string;
  category: string;
  priority: IntakePriority;
  status: IntakeStatus;
  requester_name: string;
  requester_email: string | null;
  business_unit: string | null;
  description: string;
  desired_by: string | null;
  triage_notes: string | null;
  created_at: string;
  updated_at: string;
};

export async function listIntakeRequests(params?: {
  status?: IntakeStatus | null;
  assignedToMe?: boolean;
}, options?: EndpointRequestOptions): Promise<{ requests: IntakeRequest[] }> {
  const qs = new URLSearchParams();
  if (params?.status) qs.set("status", params.status);
  if (params?.assignedToMe) qs.set("assigned_to_me", "true");
  const path = qs.toString()
    ? `/api/intake/requests?${qs.toString()}`
    : "/api/intake/requests";
  return apiGetRequest(path, options);
}

export async function createIntakeRequest(input: {
  title: string;
  category: IntakeCategory;
  priority: IntakePriority;
  requesterName: string;
  requesterEmail?: string | null;
  businessUnit?: string | null;
  description: string;
  desiredBy?: string | null;
}): Promise<IntakeRequest> {
  return apiRequest("/api/intake/requests", {
    method: "POST",
    body: {
      title: input.title,
      category: input.category,
      priority: input.priority,
      requester_name: input.requesterName,
      requester_email: input.requesterEmail ?? null,
      business_unit: input.businessUnit ?? null,
      description: input.description,
      desired_by: input.desiredBy ?? null,
    },
  });
}

export async function updateIntakeRequest(input: {
  requestId: string;
  status?: IntakeStatus;
  priority?: IntakePriority;
  assignedToMembershipId?: string | null;
  triageNotes?: string | null;
}): Promise<IntakeRequest> {
  return apiRequest(`/api/intake/requests/${input.requestId}`, {
    method: "PATCH",
    body: {
      status: input.status,
      priority: input.priority,
      assigned_to_membership_id: input.assignedToMembershipId,
      triage_notes: input.triageNotes,
    },
  });
}

export async function promoteIntakeRequest(input: {
  requestId: string;
  matterCode: string;
  matterTitle?: string | null;
  practiceArea?: string | null;
  forumLevel?: "lower_court" | "high_court" | "supreme_court" | "tribunal";
}): Promise<IntakeRequest> {
  return apiRequest(`/api/intake/requests/${input.requestId}/promote`, {
    method: "POST",
    body: {
      matter_code: input.matterCode,
      matter_title: input.matterTitle ?? null,
      practice_area: input.practiceArea ?? null,
      forum_level: input.forumLevel ?? "high_court",
    },
  });
}
