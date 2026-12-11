import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/config";
import type {
  EmployeeRecordEnhanced,
  TeamDetailResult,
  TeamWithWorkflow,
} from "@/lib/api/teams-workflow";

const endpointMocks = vi.hoisted(() => ({
  listTeams: vi.fn(),
  createTeam: vi.fn(),
  deleteTeam: vi.fn(),
  setTeamScoping: vi.fn(),
  getTeamDeletionImpact: vi.fn(),
  listCompanyUsers: vi.fn(),
  addTeamMember: vi.fn(),
  removeTeamMember: vi.fn(),
  updateTeamMemberLead: vi.fn(),
  assignMatterTeam: vi.fn(),
  listEmployees: vi.fn(),
  listEmployeeMatterAccess: vi.fn(),
  listEmployeeAudit: vi.fn(),
  grantMatterAccess: vi.fn(),
  revokeMatterAccess: vi.fn(),
  setMatterRestrictedAccess: vi.fn(),
  createEmployee: vi.fn(),
  updateEmployee: vi.fn(),
  resendEmployeeSetup: vi.fn(),
  resetEmployeePassword: vi.fn(),
  previewEmployeeOffboarding: vi.fn(),
  commitEmployeeOffboarding: vi.fn(),
  downloadEmployeeImportTemplate: vi.fn(),
  previewEmployeeImport: vi.fn(),
  commitEmployeeImport: vi.fn(),
  cancelEmployeeImport: vi.fn(),
}));

const workflowMocks = vi.hoisted(() => ({
  createTeamEnhanced: vi.fn(),
  updateTeamDetails: vi.fn(),
  assignTeamLeader: vi.fn(),
  getTeamDetail: vi.fn(),
  listTeamEligibleMembers: vi.fn(),
  listTeamAssignableMatters: vi.fn(),
  bulkAssignTeamMatters: vi.fn(),
  updateTeamMatterAccess: vi.fn(),
  removeTeamMatterAccess: vi.fn(),
  reassignTeamMatters: vi.fn(),
  listMatterSharedTeams: vi.fn(),
}));

const capabilityMocks = vi.hoisted(() => ({
  useCapability: vi.fn(),
  useRole: vi.fn(),
}));

const toastMocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => endpointMocks);
vi.mock("@/lib/api/teams-workflow", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api/teams-workflow")>(
    "@/lib/api/teams-workflow",
  );
  return {
    ...actual,
    ...workflowMocks,
  };
});
vi.mock("@/lib/capabilities", () => ({
  useCapability: (cap: string) => capabilityMocks.useCapability(cap),
  useRole: () => capabilityMocks.useRole(),
}));
vi.mock("sonner", () => ({ toast: toastMocks }));

import EmployeesAdminPage from "@/app/app/admin/employees/page";
import TeamsAdminPage from "@/app/app/admin/teams/page";
import { MatterTeamPicker } from "@/components/app/MatterTeamPicker";

function makeClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false },
      mutations: { retry: false },
    },
  });
}

function renderWithClient(children: ReactNode, client = makeClient()) {
  const view = render(
    <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  );
  return { client, view, user: userEvent.setup() };
}

const sampleTeam: TeamWithWorkflow = {
  id: "team-research",
  company_id: "comp-1",
  name: "Research Team",
  slug: "research-team",
  description: "Legal research and advisory.",
  kind: "team",
  department: "Advisory",
  practice_area: "Commercial",
  is_active: true,
  member_count: 2,
  members: [
    {
      id: "tm-1",
      team_id: "team-research",
      membership_id: "mem-lead",
      member_name: "Priya Sharma",
      member_email: "priya@firm.example",
      is_lead: true,
      created_at: "2026-12-01T10:00:00Z",
    },
    {
      id: "tm-2",
      team_id: "team-research",
      membership_id: "mem-emp",
      member_name: "Arjun Rao",
      member_email: "arjun@firm.example",
      is_lead: false,
      created_at: "2026-12-02T10:00:00Z",
    },
  ],
  leader_membership_id: "mem-lead",
  leader_name: "Priya Sharma",
  leader_email: "priya@firm.example",
  assigned_matter_count: 1,
  can_manage_team: true,
  can_manage_members: true,
  is_current_user_lead: false,
  is_current_user_member: false,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-05T10:00:00Z",
};

const sampleDetail: TeamDetailResult = {
  team: sampleTeam,
  assigned_matters: [
    {
      matter_id: "mat-1",
      matter_code: "MAT-001",
      matter_title: "Acme v. State",
      client_name: "Acme Corp",
      case_number: "CS/101/2026",
      status: "active",
      access_level: "view",
      assignment_source: "team_grant",
      grant_id: "grant-1",
      granted_at: "2026-12-03T10:00:00Z",
    },
  ],
  permissions: {
    team_scoping_enabled: true,
    viewer_role: "workspace_owner",
    can_edit_team: true,
    can_delete_team: true,
    can_appoint_leader: true,
    can_manage_members: true,
    can_assign_matters: true,
    can_toggle_scoping: true,
    access_level_counts: { view: 1, edit: 0, manage: 0 },
    primary_scoped_matter_count: 0,
    rules: ["View: members can read the matter; edits are blocked."],
  },
  activity: [
    {
      id: "act-1",
      action: "team.matters_assigned",
      actor_membership_id: "mem-owner",
      actor_name: "Workspace Owner",
      target_type: "team",
      target_id: "team-research",
      matter_id: "mat-1",
      matter_code: "MAT-001",
      matter_title: "Acme v. State",
      summary: "Assigned 1 matter (View)",
      previous_value: null,
      new_value: "View: MAT-001",
      created_at: "2026-12-03T10:00:00Z",
    },
  ],
};

beforeEach(() => {
  for (const mock of Object.values(endpointMocks)) mock.mockReset();
  for (const mock of Object.values(workflowMocks)) mock.mockReset();
  capabilityMocks.useCapability.mockReset();
  capabilityMocks.useRole.mockReset();
  toastMocks.success.mockReset();
  toastMocks.error.mockReset();

  capabilityMocks.useCapability.mockReturnValue(true);
  capabilityMocks.useRole.mockReturnValue("owner");
  endpointMocks.listTeams.mockResolvedValue({
    team_scoping_enabled: true,
    teams: [structuredClone(sampleTeam)],
  });
  endpointMocks.listCompanyUsers.mockResolvedValue({
    company_id: "comp-1",
    company_slug: "firm",
    users: [
      {
        membership_id: "mem-lead",
        user_id: "u-lead",
        email: "priya@firm.example",
        full_name: "Priya Sharma",
        role: "member",
        membership_active: true,
        user_active: true,
        created_at: "2026-12-01T00:00:00Z",
      },
      {
        membership_id: "mem-emp",
        user_id: "u-emp",
        email: "arjun@firm.example",
        full_name: "Arjun Rao",
        role: "member",
        membership_active: true,
        user_active: true,
        created_at: "2026-12-01T00:00:00Z",
      },
      {
        membership_id: "mem-new",
        user_id: "u-new",
        email: "meera@firm.example",
        full_name: "Meera Nair",
        role: "member",
        membership_active: true,
        user_active: true,
        created_at: "2026-12-01T00:00:00Z",
      },
    ],
  });
  workflowMocks.getTeamDetail.mockResolvedValue(structuredClone(sampleDetail));
});

afterEach(() => {
  cleanup();
});

describe("BUG-098 & Team Management Enhancement UI", () => {
  it("rejects numeric-only team names and invalid slugs client-side and shows inline duplicate errors while preserving form values", async () => {
    const { user } = renderWithClient(<TeamsAdminPage />);
    await screen.findByText("Research Team");

    await user.click(screen.getByTestId("new-team-trigger"));
    const dialog = within(
      screen.getByRole("dialog", { name: "Create a team" }),
    );

    // Invalid numeric-only name + uppercase slug -> blocked client-side
    const nameInput = dialog.getByLabelText("Name");
    const slugInput = dialog.getByLabelText("Slug");
    await user.click(nameInput);
    await user.paste("12345");
    await user.click(slugInput);
    await user.paste("QA-Team");
    await user.click(dialog.getByTestId("new-team-submit"));

    expect(
      await dialog.findByText(/must contain letters/i),
    ).toBeVisible();
    expect(
      dialog.getByText(/lowercase letters, digits, and single hyphens/i),
    ).toBeVisible();
    expect(endpointMocks.createTeam).not.toHaveBeenCalled();
    expect(workflowMocks.createTeamEnhanced).not.toHaveBeenCalled();

    // Fix inputs; server rejects duplicate slug -> inline error shown & name preserved
    await user.clear(nameInput);
    await user.click(nameInput);
    await user.paste("QA Team 1");
    await user.clear(slugInput);
    await user.click(slugInput);
    await user.paste("research-team");
    endpointMocks.createTeam.mockRejectedValueOnce(
      new ApiError(
        409,
        "A team with slug 'research-team' already exists in this workspace.",
        { code: "duplicate_team_slug", field: "slug" },
      ),
    );
    await user.click(dialog.getByTestId("new-team-submit"));

    expect(
      await dialog.findByText(/already exists in this workspace/i),
    ).toBeVisible();
    expect(nameInput).toHaveValue("QA Team 1");
    expect(slugInput).toHaveValue("research-team");
  });

  it("renders the 6-tab Team Details view and supports bulk matter assignment and confirmed revocation", async () => {
    workflowMocks.listTeamAssignableMatters.mockResolvedValue({
      team_id: "team-research",
      matters: [
        {
          matter_id: "mat-2",
          matter_code: "MAT-002",
          matter_title: "Beta Contract Dispute",
          client_name: "Beta Ltd",
          case_number: "CS/202/2026",
          status: "active",
          current_access_level: null,
        },
      ],
    });
    workflowMocks.bulkAssignTeamMatters.mockResolvedValue({
      team_id: "team-research",
      access_level: "edit",
      assigned_count: 1,
      updated_count: 0,
      matter_ids: ["mat-2"],
      assigned_matters: [],
    });
    workflowMocks.removeTeamMatterAccess.mockResolvedValue(undefined);

    const { user } = renderWithClient(<TeamsAdminPage />);
    await screen.findByText("Research Team");

    // Open Bulk Assign Matters modal from the team card
    await user.click(screen.getByTestId("team-assign-matters-research-team"));
    const assignDialog = within(
      await screen.findByRole("dialog", { name: "Assign matters to Research Team" }),
    );
    await assignDialog.findByText("MAT-002");
    await user.click(assignDialog.getByTestId("assign-matter-option-mat-2"));
    await user.selectOptions(
      assignDialog.getByTestId("assign-matters-level"),
      "edit",
    );
    await user.click(assignDialog.getByTestId("assign-matters-submit"));
    await waitFor(() =>
      expect(workflowMocks.bulkAssignTeamMatters).toHaveBeenCalledWith({
        teamId: "team-research",
        matterIds: ["mat-2"],
        accessLevel: "edit",
        reason: null,
      }),
    );

    // Open 6-tab Team Details dialog
    await user.click(screen.getByTestId("team-view-research-team"));
    const details = within(await screen.findByTestId("team-details-dialog"));
    expect(await details.findByTestId("team-panel-overview")).toBeVisible();

    await user.click(details.getByTestId("team-tab-leader"));
    expect(details.getByTestId("team-panel-leader")).toBeVisible();

    await user.click(details.getByTestId("team-tab-members"));
    expect(details.getByTestId("team-panel-members")).toBeVisible();

    await user.click(details.getByTestId("team-tab-permissions"));
    expect(details.getByTestId("team-panel-permissions")).toBeVisible();
    expect(details.getByText("Workspace Owner")).toBeVisible();

    await user.click(details.getByTestId("team-tab-activity"));
    expect(details.getByTestId("team-panel-activity")).toBeVisible();
    expect(details.getByText("Assigned 1 matter (View)")).toBeVisible();

    // Assigned matters tab -> revoke uses ConfirmDialog
    await user.click(details.getByTestId("team-tab-matters"));
    await user.click(details.getByTestId("team-matter-remove-mat-1"));
    expect(workflowMocks.removeTeamMatterAccess).not.toHaveBeenCalled();
    const confirm = within(
      await screen.findByRole("alertdialog", {
        name: 'Remove "MAT-001" from Research Team?',
      }),
    );
    await user.click(confirm.getByRole("button", { name: "Remove matter access" }));
    await waitFor(() =>
      expect(workflowMocks.removeTeamMatterAccess).toHaveBeenCalledWith({
        teamId: "team-research",
        matterId: "mat-1",
      }),
    );
  });

  it("shows delegated Team Leader member controls without owner-only controls and searches eligible active employees", async () => {
    capabilityMocks.useCapability.mockReturnValue(false);
    const leaderTeam: TeamWithWorkflow = {
      ...sampleTeam,
      can_manage_team: false,
      can_manage_members: true,
      is_current_user_lead: true,
      is_current_user_member: true,
    };
    endpointMocks.listTeams.mockResolvedValue({
      team_scoping_enabled: true,
      teams: [leaderTeam],
    });
    workflowMocks.listTeamEligibleMembers.mockResolvedValue({
      team_id: "team-research",
      members: [
        {
          membership_id: "mem-new",
          full_name: "Meera Nair",
          email: "meera@firm.example",
          department: "Advisory",
          designation: "Associate",
          is_already_member: false,
        },
      ],
    });

    const { user } = renderWithClient(<TeamsAdminPage />);
    await screen.findByText("Research Team");

    // Owner-only controls must NOT be shown to a Team Leader
    expect(screen.queryByTestId("new-team-trigger")).not.toBeInTheDocument();
    expect(screen.queryByTestId("team-scoping-toggle")).not.toBeInTheDocument();
    expect(screen.queryByTestId("team-edit-research-team")).not.toBeInTheDocument();
    expect(screen.queryByTestId("team-delete-research-team")).not.toBeInTheDocument();
    expect(screen.queryByTestId("team-assign-matters-research-team")).not.toBeInTheDocument();

    // Team Leader CAN open Manage members and search eligible employees (never calling listCompanyUsers)
    await user.click(
      screen.getByRole("button", { name: "Manage members of Research Team" }),
    );
    const dlg = within(
      await screen.findByRole("dialog", { name: "Members of Research Team" }),
    );
    await waitFor(() =>
      expect(workflowMocks.listTeamEligibleMembers).toHaveBeenCalledWith(
        "team-research",
        "",
        expect.anything(),
      ),
    );
    expect(endpointMocks.listCompanyUsers).not.toHaveBeenCalled();
    expect(
      dlg.queryByRole("checkbox", { name: /Team lead/ }),
    ).not.toBeInTheDocument();

    await user.selectOptions(
      dlg.getByTestId("team-leader-member-select"),
      "mem-new",
    );
    endpointMocks.addTeamMember.mockResolvedValueOnce(leaderTeam);
    await user.click(dlg.getByRole("button", { name: "Add member" }));
    await waitFor(() =>
      expect(endpointMocks.addTeamMember).toHaveBeenCalledWith({
        teamId: "team-research",
        membershipId: "mem-new",
        isLead: false,
      }),
    );
  });

  it("BUG-097: optimistically updates MatterTeamPicker and rolls back with error toast on failure", async () => {
    endpointMocks.listTeams.mockResolvedValue({
      team_scoping_enabled: true,
      teams: [
        { ...sampleTeam, id: "team-1", name: "Litigation" },
        { ...sampleTeam, id: "team-2", name: "Corporate" },
      ],
    });
    const client = makeClient();
    client.setQueryData(["matters", "matter-99", "workspace"], {
      matter: { id: "matter-99", team_id: "team-1", updated_at: "2026-12-10T00:00:00Z" },
    });

    // Reject the mutation and verify rollback + toast.error
    endpointMocks.assignMatterTeam.mockRejectedValueOnce(
      new ApiError(409, "Matter was updated concurrently.", {}),
    );
    const { user } = renderWithClient(
      <MatterTeamPicker
        matterId="matter-99"
        currentTeamId="team-1"
        expectedUpdatedAt="2026-12-10T00:00:00Z"
      />,
      client,
    );

    const trigger = await screen.findByTestId("matter-team-picker-trigger");
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Corporate" }));

    await waitFor(() =>
      expect(toastMocks.error).toHaveBeenCalledWith(
        "Matter was updated concurrently.",
      ),
    );
    expect(
      (
        client.getQueryData(["matters", "matter-99", "workspace"]) as {
          matter: { team_id: string };
        }
      ).matter.team_id,
    ).toBe("team-1");
  });

  it("displays Teams badges in Employee Directory and team-derived matter access in Edit Employee dialog", async () => {
    const empWithTeams: EmployeeRecordEnhanced = {
      company_id: "comp-1",
      membership_id: "mem-lead",
      user_id: "u-lead",
      email: "priya@firm.example",
      full_name: "Priya Sharma",
      role: "member",
      custom_role_id: null,
      custom_role_name: null,
      membership_active: true,
      user_active: true,
      mobile: null,
      designation: "Associate",
      department: "Advisory",
      employee_code: "EMP-10",
      manager_membership_id: null,
      manager_name: null,
      joined_on: "2026-05-01",
      employment_status: "active",
      last_login_at: null,
      setup_sent_at: null,
      setup_completed_at: "2026-05-01T00:00:00Z",
      password_reset_sent_at: null,
      force_password_change: false,
      created_at: "2026-05-01T00:00:00Z",
      updated_at: "2026-05-01T00:00:00Z",
      teams: [
        {
          team_id: "team-research",
          team_name: "Research Team",
          team_slug: "research-team",
          is_lead: true,
          is_active: true,
        },
      ],
    };
    endpointMocks.listEmployees.mockResolvedValue({ employees: [empWithTeams] });
    endpointMocks.listEmployeeAudit.mockResolvedValue({
      employee: empWithTeams,
      events: [],
    });
    endpointMocks.listEmployeeMatterAccess.mockResolvedValue({
      membership_id: "mem-lead",
      teams: empWithTeams.teams,
      matters: [
        {
          matter_id: "mat-1",
          matter_code: "MAT-001",
          matter_title: "Acme v. State",
          restricted_access: true,
          has_grant: false,
          grant_id: null,
          is_assignee: false,
          is_walled: false,
          direct_access_level: null,
          effective_access_level: "view",
          has_effective_access: true,
          team_sources: [
            {
              source_type: "team",
              team_id: "team-research",
              team_name: "Research Team",
              access_level: "view",
            },
          ],
        },
      ],
    });

    const { user } = renderWithClient(<EmployeesAdminPage />);
    expect(
      await screen.findByTestId("employee-teams-priya@firm.example"),
    ).toHaveTextContent("Research Team (Leader)");

    await user.click(screen.getByTestId("employee-edit-priya@firm.example"));
    expect(
      await screen.findByTestId("employee-matter-effective-mat-1"),
    ).toHaveTextContent("Effective: View");
    expect(
      screen.getByTestId("employee-matter-team-source-mat-1-team-research"),
    ).toHaveTextContent("Via Research Team (View)");
  });
});
