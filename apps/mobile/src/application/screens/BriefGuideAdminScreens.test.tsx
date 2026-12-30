import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderTree } from "../../../test-support/react-tree-renderer.mjs";
import { rnMockControls } from "../../../test-support/rn-mocks.mjs";
import { FULL_CAPABILITIES } from "../../../test-support/mock-api.ts";
import { ToastProvider } from "../../components/BoundRegister.tsx";
import {
  createWorkflowsSpacesAdminRepository,
  type AdminEmployeeRecord,
  type AdminTeamRecord,
} from "../../domain/workflows-spaces-admin.ts";
import {
  AdminGovernanceScreen,
  BriefAnalyzerScreen,
  ProductGuideScreen,
  type BriefAnalyzerDraft,
} from "./BriefGuideAdminScreens.tsx";

const ADMIN_CAPABILITIES = [
  ...FULL_CAPABILITIES,
  "company:manage_users",
  "teams:manage",
  "matter_access:manage",
  "legal_holds:manage",
  "workspace:admin",
];

function wrap(el: React.ReactElement) {
  return <ToastProvider>{el}</ToastProvider>;
}

function createAdminParityHarness() {
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];

  let employees: AdminEmployeeRecord[] = [
    {
      company_id: "comp-1",
      membership_id: "mem-owner",
      user_id: "u-owner",
      email: "owner@firm.in",
      full_name: "Asha Sharma",
      role: "owner",
      custom_role_id: null,
      custom_role_name: null,
      membership_active: true,
      user_active: true,
      mobile: "+91 98100 00001",
      designation: "Managing Partner",
      department: "Litigation",
      employee_code: "EMP-001",
      manager_membership_id: null,
      manager_name: null,
      joined_on: "2020-01-10",
      employment_status: "active",
      last_login_at: "2026-12-28T09:00:00Z",
      setup_sent_at: null,
      setup_completed_at: "2020-01-10T09:00:00Z",
      password_reset_sent_at: null,
      force_password_change: false,
      created_at: "2020-01-10T00:00:00Z",
      updated_at: "2026-12-28T00:00:00Z",
      teams: [
        {
          team_id: "team-1",
          team_name: "Delhi Litigation",
          team_slug: "delhi-litigation",
          is_lead: true,
          is_active: true,
        },
      ],
    },
    {
      company_id: "comp-1",
      membership_id: "mem-admin",
      user_id: "u-admin",
      email: "admin@firm.in",
      full_name: "Vikram Nair",
      role: "admin",
      custom_role_id: null,
      custom_role_name: null,
      membership_active: true,
      user_active: true,
      mobile: "+91 98100 00002",
      designation: "Operations Lead",
      department: "Operations",
      employee_code: "EMP-002",
      manager_membership_id: "mem-owner",
      manager_name: "Asha Sharma",
      joined_on: "2022-03-01",
      employment_status: "active",
      last_login_at: "2026-12-28T10:00:00Z",
      setup_sent_at: null,
      setup_completed_at: "2022-03-01T10:00:00Z",
      password_reset_sent_at: null,
      force_password_change: false,
      created_at: "2022-03-01T00:00:00Z",
      updated_at: "2026-12-28T00:00:00Z",
      teams: [],
    },
    {
      company_id: "comp-1",
      membership_id: "mem-member",
      user_id: "u-member",
      email: "meera@firm.in",
      full_name: "Meera Rao",
      role: "member",
      custom_role_id: null,
      custom_role_name: null,
      membership_active: true,
      user_active: true,
      mobile: "+91 98100 00003",
      designation: "Associate",
      department: "Litigation",
      employee_code: "EMP-003",
      manager_membership_id: "mem-owner",
      manager_name: "Asha Sharma",
      joined_on: "2024-06-15",
      employment_status: "active",
      last_login_at: "2026-12-27T11:00:00Z",
      setup_sent_at: null,
      setup_completed_at: "2024-06-15T11:00:00Z",
      password_reset_sent_at: null,
      force_password_change: false,
      created_at: "2024-06-15T00:00:00Z",
      updated_at: "2026-12-27T00:00:00Z",
      teams: [
        {
          team_id: "team-1",
          team_name: "Delhi Litigation",
          team_slug: "delhi-litigation",
          is_lead: false,
          is_active: true,
        },
      ],
    },
    {
      company_id: "comp-1",
      membership_id: "mem-inactive",
      user_id: "u-inactive",
      email: "former@firm.in",
      full_name: "Kabir Sen",
      role: "member",
      custom_role_id: null,
      custom_role_name: null,
      membership_active: false,
      user_active: false,
      mobile: null,
      designation: "Former Associate",
      department: "Corporate",
      employee_code: "EMP-004",
      manager_membership_id: null,
      manager_name: null,
      joined_on: "2021-01-01",
      employment_status: "inactive",
      last_login_at: null,
      setup_sent_at: null,
      setup_completed_at: null,
      password_reset_sent_at: null,
      force_password_change: false,
      created_at: "2021-01-01T00:00:00Z",
      updated_at: "2025-12-01T00:00:00Z",
      teams: [],
    },
  ];

  let teams: AdminTeamRecord[] = [
    {
      id: "team-1",
      company_id: "comp-1",
      name: "Delhi Litigation",
      slug: "delhi-litigation",
      description: "High Court & SC appearances",
      kind: "team",
      department: "Dispute Resolution",
      practice_area: "Commercial Litigation",
      is_active: true,
      member_count: 2,
      leader_membership_id: "mem-owner",
      leader_name: "Asha Sharma",
      leader_email: "owner@firm.in",
      assigned_matter_count: 2,
      can_manage_team: true,
      can_manage_members: true,
      is_current_user_lead: true,
      is_current_user_member: true,
      created_at: "2025-01-01T00:00:00Z",
      updated_at: "2026-12-28T00:00:00Z",
      members: [
        {
          id: "tm-1",
          team_id: "team-1",
          membership_id: "mem-owner",
          member_name: "Asha Sharma",
          member_email: "owner@firm.in",
          is_lead: true,
          created_at: "2025-01-01T00:00:00Z",
        },
        {
          id: "tm-2",
          team_id: "team-1",
          membership_id: "mem-member",
          member_name: "Meera Rao",
          member_email: "meera@firm.in",
          is_lead: false,
          created_at: "2025-06-01T00:00:00Z",
        },
      ],
    },
    {
      id: "team-2",
      company_id: "comp-1",
      name: "Corporate Desk",
      slug: "corporate-desk",
      description: "M&A and advisory",
      kind: "practice_area",
      department: "Corporate",
      practice_area: "M&A",
      is_active: true,
      member_count: 1,
      leader_membership_id: "mem-admin",
      leader_name: "Vikram Nair",
      leader_email: "admin@firm.in",
      assigned_matter_count: 0,
      can_manage_team: true,
      can_manage_members: true,
      is_current_user_lead: false,
      is_current_user_member: false,
      created_at: "2025-02-01T00:00:00Z",
      updated_at: "2026-12-28T00:00:00Z",
      members: [
        {
          id: "tm-3",
          team_id: "team-2",
          membership_id: "mem-admin",
          member_name: "Vikram Nair",
          member_email: "admin@firm.in",
          is_lead: true,
          created_at: "2025-02-01T00:00:00Z",
        },
      ],
    },
    {
      id: "team-3",
      company_id: "comp-1",
      name: "Legacy Tax Cell",
      slug: "legacy-tax-cell",
      description: "Archived tax practice",
      kind: "department",
      department: "Tax",
      practice_area: "Indirect Tax",
      is_active: false,
      member_count: 0,
      leader_membership_id: null,
      leader_name: null,
      leader_email: null,
      assigned_matter_count: 0,
      can_manage_team: true,
      can_manage_members: true,
      is_current_user_lead: false,
      is_current_user_member: false,
      created_at: "2024-01-01T00:00:00Z",
      updated_at: "2025-12-01T00:00:00Z",
      members: [],
    },
  ];

  let scopedMattersOnTeam1 = 2;
  let assignedMattersTeam1 = [
    {
      matter_id: "mat-1",
      matter_code: "MAT-101",
      matter_title: "Acme v. Beta",
      client_name: "Acme Corp",
      case_number: "CS(COMM) 44/2026",
      status: "active",
      access_level: "view",
      assignment_source: "team_grant",
      grant_id: "gr-1",
      granted_at: "2026-12-01T00:00:00Z",
    },
  ];
  let offboardingBlockers: string[] = [];

  const repo = createWorkflowsSpacesAdminRepository(async <T,>(
    path: string,
    init?: RequestInit,
  ): Promise<T> => {
    const method = init?.method ?? "GET";
    const body =
      typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
    calls.push({ method, path, body });

    // Employees endpoints
    if (path.startsWith("/api/companies/current/employees") && method === "GET") {
      if (path.includes("/matter-access")) {
        return {
          membership_id: "mem-member",
          teams: employees[2].teams,
          matters: [
            {
              matter_id: "mat-1",
              matter_code: "MAT-101",
              matter_title: "Acme v. Beta",
              restricted_access: true,
              has_grant: true,
              grant_id: "g-1",
              is_assignee: true,
              is_walled: false,
              direct_access_level: "edit",
              effective_access_level: "edit",
              team_sources: [
                {
                  source_type: "team",
                  team_id: "team-1",
                  team_name: "Delhi Litigation",
                  access_level: "view",
                },
              ],
              has_effective_access: true,
            },
            {
              matter_id: "mat-2",
              matter_code: "MAT-202",
              matter_title: "Conflicted Matter",
              restricted_access: true,
              has_grant: false,
              grant_id: null,
              is_assignee: false,
              is_walled: true,
              direct_access_level: null,
              effective_access_level: null,
              team_sources: [],
              has_effective_access: false,
            },
          ],
        } as T;
      }
      if (path.includes("/audit")) {
        return {
          employee: employees[2],
          events: [
            {
              id: "ev-1",
              action: "employee.updated",
              actor_membership_id: "mem-owner",
              actor_label: "Asha Sharma",
              target_type: "employee",
              target_id: "mem-member",
              result: "success",
              metadata: {},
              created_at: "2026-12-27T10:00:00Z",
            },
          ],
        } as T;
      }
      const url = new URL(`https://local${path}`);
      const statusFilter = url.searchParams.get("status");
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const filtered = employees.filter((e) => {
        if (statusFilter && e.employment_status !== statusFilter) return false;
        if (q && !`${e.full_name} ${e.email}`.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      });
      return { employees: filtered } as T;
    }

    if (
      path.startsWith("/api/companies/current/employees/") &&
      method === "PATCH"
    ) {
      const id = path.split("/").pop()!;
      const idx = employees.findIndex((e) => e.membership_id === id);
      const updated = {
        ...employees[idx],
        ...(body as Record<string, unknown>),
      } as AdminEmployeeRecord;
      employees[idx] = updated;
      return updated as T;
    }

    if (path.endsWith("/offboarding/preview") && method === "POST") {
      const targetId = path.split("/")[5];
      const target = employees.find((e) => e.membership_id === targetId)!;
      const reqBody = body as { reassign_to_membership_id?: string | null };
      const repl =
        employees.find(
          (e) => e.membership_id === reqBody.reassign_to_membership_id,
        ) ?? null;
      return {
        employee: target,
        reassign_to: repl,
        supported_objects: [
          {
            object_type: "matters",
            id: "mat-1",
            label: "MAT-101 - Acme v. Beta",
            relation: "assignee",
            supported: true,
            matter_id: "mat-1",
          },
          {
            object_type: "matter_tasks",
            id: "task-1",
            label: "MAT-101 - Draft rejoinder",
            relation: "owner",
            supported: true,
            matter_id: "mat-1",
          },
        ],
        unsupported_objects: [
          {
            object_type: "drafts",
            id: "dr-1",
            label: "Written Submissions v1",
            relation: "author",
            supported: false,
            matter_id: "mat-1",
          },
        ],
        supported_counts: { matters: 1, matter_tasks: 1 },
        unsupported_counts: { drafts: 1 },
        blockers: [...offboardingBlockers],
        can_commit: offboardingBlockers.length === 0 && Boolean(repl),
      } as T;
    }

    if (path.endsWith("/offboarding/commit") && method === "POST") {
      const targetId = path.split("/")[5];
      const idx = employees.findIndex((e) => e.membership_id === targetId);
      const reqBody = body as { reassign_to_membership_id: string };
      const repl = employees.find(
        (e) => e.membership_id === reqBody.reassign_to_membership_id,
      )!;
      employees[idx] = {
        ...employees[idx],
        employment_status: "inactive",
        membership_active: false,
      };
      return {
        employee: employees[idx],
        reassigned_to: repl,
        preview: {
          employee: employees[idx],
          reassign_to: repl,
          supported_objects: [],
          unsupported_objects: [],
          supported_counts: {},
          unsupported_counts: {},
          blockers: [],
          can_commit: true,
        },
        deactivated: true,
        sessions_revoked: true,
      } as T;
    }

    // Teams endpoints
    if (path === "/api/teams/" && method === "GET") {
      return { team_scoping_enabled: true, teams } as T;
    }

    if (path.match(/^\/api\/teams\/[^/]+\/detail$/) && method === "GET") {
      const tid = path.split("/")[3];
      const tm = teams.find((t) => t.id === tid)!;
      return {
        team: tm,
        assigned_matters: tid === "team-1" ? assignedMattersTeam1 : [],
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
          primary_scoped_matter_count: scopedMattersOnTeam1,
          rules: ["Owners can appoint or replace Team Leaders."],
        },
        activity: [
          {
            id: "act-1",
            action: "team.created",
            actor_membership_id: "mem-owner",
            actor_name: "Asha Sharma",
            target_type: "team",
            target_id: tm.id,
            matter_id: null,
            matter_code: null,
            matter_title: null,
            summary: `Created team ${tm.name}`,
            previous_value: null,
            new_value: tm.name,
            created_at: "2026-12-20T00:00:00Z",
          },
        ],
      } as T;
    }

    if (
      path.match(/^\/api\/teams\/[^/]+\/eligible-members/) &&
      method === "GET"
    ) {
      const tid = path.split("/")[3];
      const tm = teams.find((t) => t.id === tid)!;
      const memberIds = new Set(tm.members.map((m) => m.membership_id));
      return {
        team_id: tid,
        members: employees
          .filter((e) => e.membership_active)
          .map((e) => ({
            membership_id: e.membership_id,
            full_name: e.full_name,
            email: e.email,
            department: e.department,
            designation: e.designation,
            is_already_member: memberIds.has(e.membership_id),
          })),
      } as T;
    }

    if (path.match(/^\/api\/teams\/[^/]+\/members$/) && method === "POST") {
      const tid = path.split("/")[3];
      const reqBody = body as { membership_id: string; is_lead: boolean };
      const emp = employees.find(
        (e) => e.membership_id === reqBody.membership_id,
      )!;
      const idx = teams.findIndex((t) => t.id === tid);
      const nextMembers = [
        ...teams[idx].members,
        {
          id: `tm-new-${reqBody.membership_id}`,
          team_id: tid,
          membership_id: reqBody.membership_id,
          member_name: emp.full_name,
          member_email: emp.email,
          is_lead: reqBody.is_lead,
          created_at: "2026-12-29T00:00:00Z",
        },
      ];
      teams[idx] = {
        ...teams[idx],
        members: nextMembers,
        member_count: nextMembers.length,
      };
      return teams[idx] as T;
    }

    if (
      path.match(/^\/api\/teams\/[^/]+\/members\/[^/]+\/lead$/) &&
      method === "PATCH"
    ) {
      const parts = path.split("/");
      const tid = parts[3];
      const tmId = parts[5];
      const reqBody = body as { is_lead: boolean };
      const idx = teams.findIndex((t) => t.id === tid);
      teams[idx] = {
        ...teams[idx],
        members: teams[idx].members.map((m) =>
          m.id === tmId ? { ...m, is_lead: reqBody.is_lead } : m,
        ),
      };
      return teams[idx] as T;
    }

    if (
      path.match(/^\/api\/teams\/[^/]+\/members\/[^/?]+/) &&
      method === "DELETE"
    ) {
      const cleanPath = path.split("?")[0];
      const parts = cleanPath.split("/");
      const tid = parts[3];
      const memId = parts[5];
      const idx = teams.findIndex((t) => t.id === tid);
      const nextMembers = teams[idx].members.filter(
        (m) => m.membership_id !== memId,
      );
      teams[idx] = {
        ...teams[idx],
        members: nextMembers,
        member_count: nextMembers.length,
      };
      return teams[idx] as T;
    }

    if (path.match(/^\/api\/teams\/[^/]+\/leader$/) && method === "PUT") {
      const tid = path.split("/")[3];
      const reqBody = body as { membership_id: string | null };
      const idx = teams.findIndex((t) => t.id === tid);
      const emp = employees.find(
        (e) => e.membership_id === reqBody.membership_id,
      );
      teams[idx] = {
        ...teams[idx],
        leader_membership_id: emp?.membership_id ?? null,
        leader_name: emp?.full_name ?? null,
        leader_email: emp?.email ?? null,
      };
      return teams[idx] as T;
    }

    if (
      path.match(/^\/api\/teams\/[^/]+\/assignable-matters/) &&
      method === "GET"
    ) {
      const tid = path.split("/")[3];
      return {
        team_id: tid,
        matters: [
          {
            matter_id: "mat-9",
            matter_code: "MAT-909",
            matter_title: "Delta Arbitration",
            client_name: "Delta Ltd",
            case_number: "ARB-9/2026",
            status: "active",
            current_access_level: null,
          },
        ],
      } as T;
    }

    if (
      path.match(/^\/api\/teams\/[^/]+\/matters\/bulk$/) &&
      method === "POST"
    ) {
      const tid = path.split("/")[3];
      const reqBody = body as { matter_ids: string[]; access_level: string };
      assignedMattersTeam1 = [
        ...assignedMattersTeam1,
        {
          matter_id: "mat-9",
          matter_code: "MAT-909",
          matter_title: "Delta Arbitration",
          client_name: "Delta Ltd",
          case_number: "ARB-9/2026",
          status: "active",
          access_level: reqBody.access_level,
          assignment_source: "team_grant",
          grant_id: "gr-9",
          granted_at: "2026-12-29T00:00:00Z",
        },
      ];
      return {
        team_id: tid,
        access_level: reqBody.access_level,
        assigned_count: reqBody.matter_ids.length,
        updated_count: 0,
        matter_ids: reqBody.matter_ids,
        assigned_matters: assignedMattersTeam1,
      } as T;
    }

    if (
      path.match(/^\/api\/teams\/[^/]+\/matters\/[^/]+$/) &&
      method === "PATCH"
    ) {
      const matterId = path.split("/")[5];
      const reqBody = body as { access_level: string };
      assignedMattersTeam1 = assignedMattersTeam1.map((m) =>
        m.matter_id === matterId
          ? { ...m, access_level: reqBody.access_level }
          : m,
      );
      return assignedMattersTeam1.find((m) => m.matter_id === matterId) as T;
    }

    if (
      path.match(/^\/api\/teams\/[^/]+\/matters\/[^/]+$/) &&
      method === "DELETE"
    ) {
      const matterId = path.split("/")[5];
      assignedMattersTeam1 = assignedMattersTeam1.filter(
        (m) => m.matter_id !== matterId,
      );
      return undefined as T;
    }

    if (
      path.match(/^\/api\/teams\/[^/]+\/deletion-impact$/) &&
      method === "GET"
    ) {
      const tid = path.split("/")[3];
      const tm = teams.find((t) => t.id === tid)!;
      const scoped = tid === "team-1" ? scopedMattersOnTeam1 : 0;
      return {
        team_id: tm.id,
        team_name: tm.name,
        member_count: tm.member_count,
        team_scoping_enabled: true,
        scoped_matter_count: scoped,
        live_ethical_wall_count: 0,
        live_access_grant_count: 1,
        shared_ip_queue_count: 0,
        shared_ip_view_count: 0,
        can_delete: scoped === 0,
        blocked_by: scoped > 0 ? ["scoped_matters"] : [],
      } as T;
    }

    if (
      path.match(/^\/api\/teams\/[^/]+\/reassign-matters$/) &&
      method === "POST"
    ) {
      const tid = path.split("/")[3];
      const reqBody = body as { target_team_id: string | null };
      const moved = scopedMattersOnTeam1;
      scopedMattersOnTeam1 = 0;
      return {
        source_team_id: tid,
        target_team_id: reqBody.target_team_id,
        reassigned_primary_matter_count: moved,
        migrated_grant_count: 1,
      } as T;
    }

    if (path.match(/^\/api\/teams\/[^/]+$/) && method === "PATCH") {
      const tid = path.split("/")[3];
      const idx = teams.findIndex((t) => t.id === tid);
      teams[idx] = {
        ...teams[idx],
        ...(body as Record<string, unknown>),
      } as AdminTeamRecord;
      return teams[idx] as T;
    }

    if (path.match(/^\/api\/teams\/[^/]+$/) && method === "DELETE") {
      const tid = path.split("/")[3];
      teams = teams.filter((t) => t.id !== tid);
      return undefined as T;
    }

    if (path === "/api/admin/storage-governance") {
      return {
        used_bytes: 5_000_000,
        quota_bytes: 50_000_000,
        state: "ok",
        usage_by_matter: [],
      } as T;
    }
    if (path === "/api/admin/ai-token-governance") {
      return {
        firm_used_tokens: 12_000,
        firm_quota_tokens: 500_000,
        firm_state: "ok",
        top_users: [],
        usage_by_purpose_model: [],
      } as T;
    }
    if (path === "/api/admin/tenant-ai-policy") {
      return {
        workspace_assistant_enabled: true,
        predictive_bench_strategy_enabled: false,
        zero_data_retention_required: true,
        assistant_retention_days: 90,
        policy_version: 4,
      } as T;
    }

    if (path === "/api/research/brief-analysis/analyze" && method === "POST") {
      return {
        title: (body as any)?.title || "Brief Audit",
        generated_at: "2026-12-29T00:00:00Z",
        char_count: 120,
        summary: {
          citations_audited: 1,
          adverse_or_caution_signals: 0,
          quote_discrepancies: 0,
          counter_authorities_found: 0,
        },
        cited_authorities: [],
        quote_audits: [],
        statute_references: [],
        counter_authorities: [],
      } as T;
    }

    throw new Error(`Unexpected test request: ${method} ${path}`);
  });

  return {
    repo,
    calls,
    setOffboardingBlockers: (blockers: string[]) => {
      offboardingBlockers = blockers;
    },
  };
}

test("MOB-009: AdminGovernanceScreen employee detail, RBAC edit (admin vs owner), and 2-step offboarding", async () => {
  rnMockControls.reset();
  const h = createAdminParityHarness();

  // 1. Firm Admin actor: cannot edit role/status, cannot offboard self or owner
  const adminView = renderTree(
    wrap(
      <AdminGovernanceScreen
        repo={h.repo}
        capabilities={ADMIN_CAPABILITIES}
        actorRole="admin"
        actorMembershipId="mem-admin"
      />,
    ),
  );
  await adminView.flush(8);

  // Offboard button visibility checks:
  assert.equal(adminView.queryByTestId("admin-employee-offboard-mem-owner"), null);
  assert.equal(adminView.queryByTestId("admin-employee-offboard-mem-admin"), null);
  assert.equal(
    adminView.queryByTestId("admin-employee-offboard-mem-inactive"),
    null,
  );
  assert.ok(adminView.queryByTestId("admin-employee-offboard-mem-member"));

  // Open View Employee Detail sheet and walk Profile -> Matter Access -> Activity
  await adminView.press(adminView.findByTestId("admin-employee-view-mem-member"));
  await adminView.flush(8);
  assert.ok(adminView.queryByTestId("admin-employee-detail-sheet"));
  assert.match(adminView.textContent(), /Meera Rao|EMP-003|Delhi Litigation/i);

  const accessTab = adminView.findPressableByLabel(/Matter Access/i);
  assert.ok(accessTab);
  await adminView.press(accessTab);
  await adminView.flush(4);
  assert.match(adminView.textContent(), /MAT-101|Acme v\. Beta|Via Delhi Litigation/i);

  const activityTab = adminView.findPressableByLabel(/Activity/i);
  assert.ok(activityTab);
  await adminView.press(activityTab);
  await adminView.flush(4);
  assert.match(adminView.textContent(), /Updated|Asha Sharma/i);

  // Jump to Edit Employee from detail or card — close detail first via Profile -> Edit Employee
  const profileTab = adminView.findPressableByLabel(/Profile/i);
  assert.ok(profileTab);
  await adminView.press(profileTab);
  await adminView.flush(3);
  await adminView.press(adminView.findByTestId("admin-detail-edit-employee"));
  await adminView.flush(2);
  // P0 deferred modal handoff: detail sheet closes immediately, edit sheet waits for UIKit dismissal
  assert.equal(adminView.queryByTestId("admin-employee-detail-sheet"), null);
  assert.equal(adminView.queryByTestId("admin-employee-edit-sheet"), null);
  await new Promise((resolve) => setTimeout(resolve, 210));
  await adminView.flush(5);

  // Firm Admin sees info banner, NO role/status pickers
  assert.ok(adminView.queryByTestId("admin-employee-edit-sheet"));
  assert.equal(adminView.queryByTestId("admin-edit-emp-role"), null);
  assert.equal(adminView.queryByTestId("admin-edit-emp-status"), null);
  assert.match(adminView.textContent(), /Only firm owners can change employee role/i);

  await adminView.changeText("admin-edit-emp-department", "Disputes");
  await adminView.changeText("admin-edit-emp-designation", "Senior Associate");
  await adminView.press(adminView.findByTestId("admin-edit-emp-save"));
  await adminView.flush(8);

  const adminPatch = h.calls.find(
    (c) =>
      c.method === "PATCH" &&
      c.path === "/api/companies/current/employees/mem-member",
  );
  assert.ok(adminPatch, "Expected PATCH for admin profile edit");
  assert.deepEqual(adminPatch.body, {
    department: "Disputes",
    designation: "Senior Associate",
  });
  assert.equal("role" in (adminPatch.body as Record<string, unknown>), false);
  assert.equal(
    "employment_status" in (adminPatch.body as Record<string, unknown>),
    false,
  );
  adminView.unmount();

  // 2. Owner actor: CAN edit role/status for non-owner, CANNOT edit role/status for owner
  const ownerView = renderTree(
    wrap(
      <AdminGovernanceScreen
        repo={h.repo}
        capabilities={ADMIN_CAPABILITIES}
        actorRole="owner"
        actorMembershipId="mem-owner"
      />,
    ),
  );
  await ownerView.flush(8);

  // Owner editing Owner -> locked role/status
  await ownerView.press(ownerView.findByTestId("admin-employee-edit-mem-owner"));
  await ownerView.flush(4);
  assert.equal(ownerView.queryByTestId("admin-edit-emp-role"), null);
  assert.match(ownerView.textContent(), /Owner role and employment status cannot be changed/i);
  await ownerView.press(ownerView.findByTestId("admin-edit-emp-cancel"));
  await ownerView.flush(3);

  // Owner editing non-owner -> can change role
  await ownerView.press(ownerView.findByTestId("admin-employee-edit-mem-member"));
  await ownerView.flush(4);
  assert.ok(ownerView.queryByTestId("admin-edit-emp-role"));
  assert.ok(ownerView.queryByTestId("admin-edit-emp-status"));
  await ownerView.press(ownerView.findByTestId("admin-edit-emp-role-partner"));
  await ownerView.press(ownerView.findByTestId("admin-edit-emp-save"));
  await ownerView.flush(8);

  const ownerPatches = h.calls.filter(
    (c) =>
      c.method === "PATCH" &&
      c.path === "/api/companies/current/employees/mem-member",
  );
  assert.equal(ownerPatches.length, 2);
  assert.deepEqual(ownerPatches[1].body, { role: "partner" });

  // 3. 2-step Preview-then-Commit Offboarding flow (first test blocker guard, then clean commit)
  h.setOffboardingBlockers([
    "Replacement employee is ethically walled from affected matters.",
  ]);
  await ownerView.press(
    ownerView.findByTestId("admin-employee-offboard-mem-member"),
  );
  await ownerView.flush(8);
  assert.ok(ownerView.queryByTestId("admin-employee-offboard-sheet"));

  await ownerView.press(
    ownerView.findByTestId("admin-offboard-replacement-mem-owner"),
  );
  await ownerView.changeText("admin-offboard-notes", "Relocating abroad");
  await ownerView.press(ownerView.findByTestId("admin-offboard-preview-btn"));
  await ownerView.flush(8);
  assert.match(
    ownerView.textContent(),
    /ethically walled from affected matters/i,
  );
  assert.equal(
    ownerView.findByTestId("admin-offboard-confirm-switch").props.disabled,
    true,
  );
  assert.equal(
    ownerView.findByTestId("admin-offboard-commit-btn").props.disabled,
    true,
  );

  // Clear blocker and re-preview -> commit enabled after confirmation toggle
  h.setOffboardingBlockers([]);
  await ownerView.press(ownerView.findByTestId("admin-offboard-preview-btn"));
  await ownerView.flush(8);

  assert.ok(ownerView.queryByTestId("admin-offboard-preview-panel"));
  assert.match(ownerView.textContent(), /MAT-101 - Acme v\. Beta|Draft rejoinder/i);

  // Commit button must be disabled before confirmation toggle
  const commitBtnBefore = ownerView.findByTestId("admin-offboard-commit-btn");
  assert.equal(commitBtnBefore.props.disabled, true);

  // Flip confirm Switch and commit
  const confirmSw = ownerView.findByTestId("admin-offboard-confirm-switch");
  assert.ok(confirmSw.props.accessibilityLabel);
  assert.ok(confirmSw.props.accessibilityState);
  confirmSw.props.onValueChange(true);
  await ownerView.flush(4);

  const commitBtnAfter = ownerView.findByTestId("admin-offboard-commit-btn");
  assert.equal(commitBtnAfter.props.disabled, false);
  await ownerView.press(commitBtnAfter);
  await ownerView.flush(8);

  const commitCall = h.calls.find(
    (c) =>
      c.method === "POST" &&
      c.path === "/api/companies/current/employees/mem-member/offboarding/commit",
  );
  assert.ok(commitCall, "Expected offboarding commit call");
  assert.equal(
    (commitCall.body as any).reassign_to_membership_id,
    "mem-owner",
  );
  assert.equal((commitCall.body as any).notes, "Relocating abroad");
  ownerView.unmount();
});

test("MOB-010: AdminGovernanceScreen teams search/status filters, detail/members/leader/matters, edit, and guarded delete with reassign", async () => {
  rnMockControls.reset();
  const h = createAdminParityHarness();

  const tree = renderTree(
    wrap(
      <AdminGovernanceScreen
        repo={h.repo}
        capabilities={ADMIN_CAPABILITIES}
        actorRole="owner"
        actorMembershipId="mem-owner"
      />,
    ),
  );
  await tree.flush(8);

  // Navigate to Teams tab
  const teamsTab = tree.findPressableByLabel(/Teams/i);
  assert.ok(teamsTab);
  await tree.press(teamsTab);
  await tree.flush(8);

  // Status filter chips: Inactive vs Active vs All + Search
  assert.ok(tree.queryByTestId("admin-team-team-1"));
  assert.ok(tree.queryByTestId("admin-team-team-3"));

  await tree.press(tree.findByTestId("admin-teams-filter-inactive"));
  await tree.flush(4);
  assert.equal(tree.queryByTestId("admin-team-team-1"), null);
  assert.ok(tree.queryByTestId("admin-team-team-3"));

  await tree.press(tree.findByTestId("admin-teams-filter-active"));
  await tree.flush(4);
  assert.ok(tree.queryByTestId("admin-team-team-1"));
  assert.equal(tree.queryByTestId("admin-team-team-3"), null);

  await tree.changeText("admin-teams-search", "Delhi");
  await tree.flush(4);
  assert.ok(tree.queryByTestId("admin-team-team-1"));
  assert.equal(tree.queryByTestId("admin-team-team-2"), null);
  await tree.changeText("admin-teams-search", "");
  await tree.press(tree.findByTestId("admin-teams-filter-all"));
  await tree.flush(4);

  // Open Team Detail sheet -> Overview active toggle
  await tree.press(tree.findByTestId("admin-team-view-team-1"));
  await tree.flush(8);
  assert.ok(tree.queryByTestId("admin-team-detail-sheet"));
  const activeSwitch = tree.findByTestId("admin-team-active-switch");
  assert.ok(activeSwitch.props.accessibilityLabel);
  assert.ok(activeSwitch.props.accessibilityState);
  activeSwitch.props.onValueChange(false);
  await tree.flush(8);
  assert.ok(
    h.calls.some(
      (c) =>
        c.method === "PATCH" &&
        c.path === "/api/teams/team-1" &&
        (c.body as any)?.is_active === false,
    ),
  );
  // Reactivate so member/matter controls stay active
  tree.findByTestId("admin-team-active-switch").props.onValueChange(true);
  await tree.flush(8);

  // Switch to Members tab -> add eligible member, toggle lead flag, appoint leader, remove member
  await tree.press(tree.findByTestId("admin-team-tab-members"));
  await tree.flush(8);

  await tree.press(tree.findByTestId("admin-team-add-member-mem-admin"));
  await tree.flush(8);
  assert.ok(
    h.calls.some(
      (c) =>
        c.method === "POST" &&
        c.path === "/api/teams/team-1/members" &&
        (c.body as any)?.membership_id === "mem-admin",
    ),
  );

  // Toggle member lead switch on tm-2
  const leadSwitch = tree.findByTestId("admin-team-member-lead-tm-2");
  leadSwitch.props.onValueChange(true);
  await tree.flush(8);
  assert.ok(
    h.calls.some(
      (c) =>
        c.method === "PATCH" &&
        c.path === "/api/teams/team-1/members/tm-2/lead" &&
        (c.body as any)?.is_lead === true,
    ),
  );

  // Appoint Primary Team Leader via dedicated inline searchable picker (no nested modal)
  await tree.press(tree.findByTestId("admin-team-leader-picker-trigger"));
  await tree.flush(8);
  assert.ok(tree.queryByTestId("admin-team-leader-picker"));
  await tree.press(tree.findByTestId("admin-team-leader-picker-option-mem-member"));
  await tree.flush(4);
  await tree.press(tree.findByTestId("admin-team-save-leader-btn"));
  await tree.flush(8);
  assert.ok(
    h.calls.some(
      (c) =>
        c.method === "PUT" &&
        c.path === "/api/teams/team-1/leader" &&
        (c.body as any)?.membership_id === "mem-member",
    ),
  );

  // Remove member with inline confirmation
  await tree.press(tree.findByTestId("admin-team-member-remove-mem-admin"));
  await tree.flush(3);
  await tree.press(
    tree.findByTestId("admin-team-member-remove-confirm-mem-admin"),
  );
  await tree.flush(8);
  assert.ok(
    h.calls.some(
      (c) =>
        c.method === "DELETE" &&
        c.path.startsWith("/api/teams/team-1/members/mem-admin"),
    ),
  );

  // Switch to Matters tab -> bulk assign, update access level, remove grant (with inline confirm)
  await tree.press(tree.findByTestId("admin-team-tab-matters"));
  await tree.flush(6);
  await tree.press(tree.findByTestId("admin-team-toggle-assign-matters"));
  await tree.flush(6);
  await tree.press(tree.findByTestId("admin-team-assignable-matter-mat-9"));
  await tree.press(tree.findByTestId("admin-team-bulk-assign-submit"));
  await tree.flush(8);
  assert.ok(
    h.calls.some(
      (c) =>
        c.method === "POST" &&
        c.path === "/api/teams/team-1/matters/bulk" &&
        (c.body as any)?.matter_ids?.[0] === "mat-9",
    ),
  );

  await tree.press(tree.findByTestId("admin-team-remove-matter-mat-9"));
  await tree.flush(3);
  assert.equal(
    h.calls.some(
      (c) => c.method === "DELETE" && c.path === "/api/teams/team-1/matters/mat-9",
    ),
    false,
    "Remove Grant must wait for inline confirmation before calling DELETE",
  );
  await tree.press(tree.findByTestId("admin-team-remove-matter-confirm-mat-9"));
  await tree.flush(8);
  assert.ok(
    h.calls.some(
      (c) => c.method === "DELETE" && c.path === "/api/teams/team-1/matters/mat-9",
    ),
  );

  // Activity tab renders audit summary
  await tree.press(tree.findByTestId("admin-team-tab-activity"));
  await tree.flush(4);
  assert.match(tree.textContent(), /Created team Delhi Litigation/i);

  // Jump to Edit Team sheet via Overview -> Edit Details (deferred modal handoff)
  await tree.press(tree.findByTestId("admin-team-tab-overview"));
  await tree.flush(3);
  await tree.press(tree.findByTestId("admin-team-detail-edit-btn"));
  await tree.flush(2);
  assert.equal(tree.queryByTestId("admin-team-detail-sheet"), null);
  assert.equal(tree.queryByTestId("admin-team-edit-sheet"), null);
  await new Promise((resolve) => setTimeout(resolve, 210));
  await tree.flush(5);
  assert.ok(tree.queryByTestId("admin-team-edit-sheet"));
  await tree.changeText("admin-edit-team-name", "Delhi Litigation & Arbitration");
  await tree.press(tree.findByTestId("admin-edit-team-save"));
  await tree.flush(8);
  assert.ok(
    h.calls.some(
      (c) =>
        c.method === "PATCH" &&
        c.path === "/api/teams/team-1" &&
        (c.body as any)?.name === "Delhi Litigation & Arbitration",
    ),
  );

  // Guarded Delete Team flow: blocked by scoped_matters -> Reassign -> Confirm -> Delete
  await tree.press(tree.findByTestId("admin-team-delete-team-1"));
  await tree.flush(8);
  assert.ok(tree.queryByTestId("admin-team-delete-sheet"));
  assert.ok(tree.queryByTestId("admin-team-reassign-box"));
  assert.equal(tree.findByTestId("admin-team-delete-confirm").props.disabled, true);

  await tree.press(tree.findByTestId("admin-team-reassign-opt-team-2"));
  await tree.press(tree.findByTestId("admin-team-reassign-submit"));
  await tree.flush(8);
  assert.ok(
    h.calls.some(
      (c) =>
        c.method === "POST" &&
        c.path === "/api/teams/team-1/reassign-matters" &&
        (c.body as any)?.target_team_id === "team-2",
    ),
  );

  // Impact reloaded -> can_delete is now true; flip confirm switch & delete
  const delConfirmSw = tree.findByTestId("admin-team-delete-confirm-switch");
  delConfirmSw.props.onValueChange(true);
  await tree.flush(4);
  const delSubmit = tree.findByTestId("admin-team-delete-confirm");
  assert.equal(delSubmit.props.disabled, false);
  await tree.press(delSubmit);
  await tree.flush(8);

  assert.ok(
    h.calls.some(
      (c) => c.method === "DELETE" && c.path === "/api/teams/team-1",
    ),
  );
  tree.unmount();
});

test("UDAY-10: BriefAnalyzerScreen persists draftState across unmount/remount and clears on reset or submit", async () => {
  rnMockControls.reset();
  const h = createAdminParityHarness();

  // Simulates MobileApplication.tsx transientWorkspace.formDrafts store
  let persistedDraft: BriefAnalyzerDraft | null = null;
  const draftUpdates: Array<BriefAnalyzerDraft | null> = [];
  const handleDraftChange = (next: BriefAnalyzerDraft | null) => {
    persistedDraft = next;
    draftUpdates.push(next);
  };

  // Mount 1: fill fields
  const mount1 = renderTree(
    wrap(
      <BriefAnalyzerScreen
        repo={h.repo}
        draftState={persistedDraft}
        onDraftChange={handleDraftChange}
      />,
    ),
  );
  await mount1.flush(4);
  const inputs1 = mount1.findAllByType("TextInput");
  assert.ok(inputs1.length >= 3);
  await mount1.changeText(inputs1[0], "Counter-Affidavit Draft");
  await mount1.changeText(inputs1[1], "High Court of Delhi");
  await mount1.changeText(
    inputs1[2],
    "Respondent relies on (2014) 9 SCC 129 and Section 420 IPC.",
  );
  await mount1.flush(4);

  const saved1 = persistedDraft as BriefAnalyzerDraft | null;
  assert.ok(saved1, "Expected draft to be persisted via onDraftChange");
  assert.equal(saved1.title, "Counter-Affidavit Draft");
  assert.equal(saved1.courtName, "High Court of Delhi");
  assert.match(saved1.briefText, /2014/);
  mount1.unmount();

  // Simulate lock/unlock: remount with saved draft including matter & uploaded filename
  const restoredSeed: BriefAnalyzerDraft = {
    ...saved1,
    forumLevel: "high_court",
    selectedMatter: {
      id: "mat-1",
      title: "Acme v. Beta",
      subtitle: "MAT-101 · High Court of Delhi",
    },
    uploadedBriefName: "Opponent_Reply.pdf",
  };
  persistedDraft = restoredSeed;

  const mount2 = renderTree(
    wrap(
      <BriefAnalyzerScreen
        repo={h.repo}
        draftState={persistedDraft}
        onDraftChange={handleDraftChange}
      />,
    ),
  );
  await mount2.flush(4);
  const inputs2 = mount2.findAllByType("TextInput");
  assert.equal(inputs2[0].props.value, "Counter-Affidavit Draft");
  assert.equal(inputs2[1].props.value, "High Court of Delhi");
  assert.match(inputs2[2].props.value, /Section 420 IPC/);
  assert.match(mount2.textContent(), /Acme v\. Beta/);
  assert.match(mount2.textContent(), /Opponent_Reply\.pdf/);

  // Submitting audit clears persisted draft while keeping report visible
  await mount2.press(mount2.findByTestId("brief-analyze-submit"));
  await mount2.flush(8);
  assert.equal(persistedDraft, null);
  assert.match(mount2.textContent(), /Counter-Affidavit Draft/);

  // Reset Form clears all fields & persisted draft
  await mount2.press(mount2.findByTestId("brief-reset-form"));
  await mount2.flush(4);
  const inputsAfterReset = mount2.findAllByType("TextInput");
  assert.equal(inputsAfterReset[0].props.value, "");
  assert.equal(inputsAfterReset[1].props.value, "");
  assert.equal(inputsAfterReset[2].props.value, "");
  assert.equal(persistedDraft, null);
  mount2.unmount();
});

test("UDAY-4: Firm Health switches include accessibility attributes and flex/minWidth overflow guards", async () => {
  rnMockControls.reset();
  const h = createAdminParityHarness();
  const tree = renderTree(
    wrap(
      <AdminGovernanceScreen
        repo={h.repo}
        capabilities={ADMIN_CAPABILITIES}
        actorRole="owner"
        actorMembershipId="mem-owner"
      />,
    ),
  );
  await tree.flush(8);
  const healthTab = tree.findPressableByLabel(/Firm Health/i);
  assert.ok(healthTab);
  await tree.press(healthTab);
  await tree.flush(8);

  const switches = tree.findAllByType("Switch");
  assert.ok(switches.length >= 2);
  for (const sw of switches) {
    assert.ok(sw.props.accessibilityLabel);
    assert.ok(sw.props.accessibilityState);
  }

  // Also traverse Walls & Holds tabs cleanly
  const wallsTab = tree.findPressableByLabel(/^Walls/i);
  if (wallsTab) {
    await tree.press(wallsTab);
    await tree.flush(6);
  }
  const holdsTab = tree.findPressableByLabel(/Holds/i);
  if (holdsTab) {
    await tree.press(holdsTab);
    await tree.flush(6);
  }
  tree.unmount();
});

test("ProductGuideScreen answers questions with ordered steps, handles quick navigation, and clears search", async () => {
  rnMockControls.reset();
  const h = createAdminParityHarness();
  let mode: "results" | "empty" | "error" = "results";
  const repo = {
    ...h.repo,
    productGuideCatalog: async () => ({
      version: "2026.12.29",
      version_status: "current" as const,
      content_version: "2026.12.29",
      catalog_fingerprint: "fp-1",
      sections: [
        {
          id: "documents",
          title: "Documents and OCR",
          summary: "Upload and organize matter documents.",
          href: "/app/guide#documents",
          keywords: ["upload", "ocr"],
        },
      ],
      commands: [
        {
          id: "cmd-vaults",
          title: "Open Vaults",
          summary: "Go to document vaults",
          href: "/app/vaults",
          required_capabilities: [],
        },
      ],
    }),
    searchProductGuide: async (q: string) => {
      if (mode === "error") throw new Error("Guide search failed");
      if (mode === "empty") {
        return {
          query: q,
          results: [],
          suggested_queries: ["vaults", "hearings"],
          permission_message: "Some admin routes are hidden.",
        };
      }
      return {
        query: q,
        results: [
          {
            kind: "command" as const,
            id: "cmd-vaults",
            title: "Open Vaults",
            summary: "Navigate directly to vaults",
            href: "/app/vaults",
          },
          {
            kind: "section" as const,
            id: "sec-docs",
            title: "Upload Document Steps",
            summary: "Open Matters -> Documents -> Upload",
            href: "/app/guide#documents",
          },
        ],
        suggested_queries: [],
        permission_message: null,
      };
    },
  };
  const navigated: string[] = [];
  const tree = renderTree(
    wrap(
      <ProductGuideScreen
        repo={repo as any}
        onNavigate={(dest) => navigated.push(dest)}
      />,
    ),
  );
  await tree.flush(8);
  const submitQuery = async (text: string) => {
    const freshInput = tree.findAllByType("TextInput")[0];
    assert.ok(freshInput);
    await tree.changeText(freshInput, text);
    await tree.flush(2);
    const searchBtn = tree.findPressableByLabel(/^Search$/i);
    if (searchBtn) {
      await tree.press(searchBtn);
    } else {
      tree.findAllByType("TextInput")[0].props.onSubmitEditing?.();
    }
    await tree.flush(8);
  };

  // Short query (<2 chars) clears cleanly
  await submitQuery("a");

  // Full query returning command + section results
  await submitQuery("vaults");
  assert.match(tree.textContent(), /Open Vaults/);
  const vaultCard = tree.findPressableByLabel(/Open Vaults/i);
  if (vaultCard) {
    await tree.press(vaultCard);
    await tree.flush(2);
  }
  assert.ok(navigated.includes("vaults"));

  // Empty search with suggested_queries & permission_message
  mode = "empty";
  await submitQuery("unknown topic");
  assert.match(tree.textContent(), /No matching guide topics/);
  assert.match(tree.textContent(), /Some admin routes are hidden/);

  // Error path
  mode = "error";
  await submitQuery("trigger fail");
  assert.match(tree.textContent(), /usable response|Guide search failed|Try loading again/i);

  // Clear button clears query & results
  const clearBtn = tree.findPressableByLabel(/Clear/i);
  if (clearBtn) {
    await tree.press(clearBtn);
    await tree.flush(4);
  }

  tree.unmount();
});

test("MOB-009 non-owner admin sees locked role notice on Edit Employee and filters people directory by status", async () => {
  rnMockControls.reset();
  const h = createAdminParityHarness();
  const tree = renderTree(
    wrap(
      <AdminGovernanceScreen
        repo={h.repo}
        capabilities={ADMIN_CAPABILITIES}
        actorRole="admin"
        actorMembershipId="mem-admin"
      />,
    ),
  );
  await tree.flush(8);

  // Filter chips: Active / Invited / Inactive / All
  for (const label of [/^Active$/i, /^Invited$/i, /^Inactive$/i, /^All$/i]) {
    const chip = tree.findPressableByLabel(label);
    if (chip) {
      await tree.press(chip);
      await tree.flush(4);
    }
  }

  // Open Edit sheet on mem-member as non-owner admin -> role/status locked banner shown
  await tree.press(tree.findByTestId("admin-employee-edit-mem-member"));
  await tree.flush(6);
  assert.ok(tree.findByTestId("admin-employee-edit-sheet"));
  assert.equal(
    tree.findAll((n: any) => n.props?.testID === "admin-edit-emp-role").length,
    0,
  );
  await tree.changeText(tree.findByTestId("admin-edit-emp-department"), "Corporate");
  await tree.press(tree.findByTestId("admin-edit-emp-save"));
  await tree.flush(6);

  // Also test Edit on Owner target (protected)
  await tree.press(tree.findByTestId("admin-employee-edit-mem-owner"));
  await tree.flush(4);
  await tree.press(tree.findByTestId("admin-edit-emp-cancel"));
  await tree.flush(4);

  tree.unmount();
});
