import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  // Navigation & capabilities
  pathname: "/app",
  params: { id: "m-1" },
  searchParams: new URLSearchParams(),
  push: vi.fn(),
  replace: vi.fn(),
  capabilities: new Set<string>([
    "clients:view",
    "clients:read",
    "matters:read",
    "matters:edit",
    "matters:write",
    "documents:upload",
    "documents:manage",
    "court_sync:run",
    "calendar:sync",
    "hearing_packs:generate",
    "company:manage_users",
    "workspace:admin",
    "matter_access:manage",
    "portal:invite",
    "teams:manage",
    "audit:export",
    "legal_holds:manage",
    "notifications:manage",
  ]),
  role: "owner" as string,

  // Workspace hook
  useMatterWorkspace: vi.fn(),

  // Endpoints
  listClients: vi.fn(),
  listMatters: vi.fn(),
  listNotices: vi.fn(),
  listNoticeOwners: vi.fn(),
  getNoticeUploadPolicy: vi.fn(),
  listCompanyUsers: vi.fn(),
  listTeams: vi.fn(),
  listMatterTags: vi.fn(),
  fetchMatterNextAction: vi.fn(),
  fetchMatterIpLinks: vi.fn(),
  listConflictChecks: vi.fn(),
  fetchOutsideCounselRecommendations: vi.fn(),
  fetchBenchStrategy: vi.fn(),
  fetchResponsibleLawyerCandidates: vi.fn(),
  fetchNotificationPreferences: vi.fn(),
  fetchMatterClientVerification: vi.fn(),
  listEmployees: vi.fn(),
  createEmployee: vi.fn(),
  listJudgeAliases: vi.fn(),
  listJudgeMappingReviews: vi.fn(),
  listCuratorJudges: vi.fn(),
  listCuratorBenches: vi.fn(),
  fetchNextHearingHistory: vi.fn(),
  fetchMatterCompliance: vi.fn(),
  listMatterReminders: vi.fn(),
  fetchCalendarSyncStatus: vi.fn(),
  fetchMockHearings: vi.fn(),
  fetchMockHearingReadiness: vi.fn(),
  fetchProceedingIntelligence: vi.fn(),
  fetchHearingCoach: vi.fn(),
  fetchCalendarEvents: vi.fn(),
  fetchCalendarSummary: vi.fn(),
  listCalendarConnections: vi.fn(),
  fetchGmailMailboxStatus: vi.fn(),
  listEmailInvitationCandidates: vi.fn(),
  listCalendarDateSuggestions: vi.fn(),
  getTenantAIPolicy: vi.fn(),
  getAITokenGovernance: vi.fn(),
  listMatterEthicalWalls: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
  useParams: () => mocks.params,
  useSearchParams: () => mocks.searchParams,
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (cap: string) => mocks.capabilities.has(cap),
  useResolvedCapabilities: () => Array.from(mocks.capabilities),
  useRole: () => mocks.role,
}));

vi.mock("@/lib/use-matter-workspace", () => ({
  useMatterWorkspace: (id: string) => mocks.useMatterWorkspace(id),
}));

vi.mock("@/lib/api/auth", () => ({
  getStoredContext: () => ({
    membership: { id: "mem-1", role: "owner" },
    user: { id: "u-1", full_name: "Asha Owner", email: "asha@firm.example" },
  }),
}));

vi.mock("@/lib/api/notices", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/notices")>()),
  listNotices: (...args: unknown[]) => mocks.listNotices(...args),
  listNoticeOwners: (...args: unknown[]) => mocks.listNoticeOwners(...args),
  getNoticeUploadPolicy: (...args: unknown[]) => mocks.getNoticeUploadPolicy(...args),
}));

vi.mock("@/lib/api/matter-ethical-walls", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/matter-ethical-walls")>()),
  listMatterEthicalWalls: (...args: unknown[]) => mocks.listMatterEthicalWalls(...args),
}));

vi.mock("@/lib/api/endpoints-clients", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/endpoints-clients")>()),
  listClients: (...args: unknown[]) => mocks.listClients(...args),
}));

vi.mock("@/lib/api/endpoints-matters", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/endpoints-matters")>()),
  listMatters: (...args: unknown[]) => mocks.listMatters(...args),
}));

vi.mock("@/lib/api/endpoints", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/endpoints")>()),
  listClients: (...args: unknown[]) => mocks.listClients(...args),
  listMatters: (...args: unknown[]) => mocks.listMatters(...args),
  listCompanyUsers: (...args: unknown[]) => mocks.listCompanyUsers(...args),
  listTeams: (...args: unknown[]) => mocks.listTeams(...args),
  listMatterTags: (...args: unknown[]) => mocks.listMatterTags(...args),
  fetchMatterNextAction: (...args: unknown[]) => mocks.fetchMatterNextAction(...args),
  fetchMatterIpLinks: (...args: unknown[]) => mocks.fetchMatterIpLinks(...args),
  listConflictChecks: (...args: unknown[]) => mocks.listConflictChecks(...args),
  fetchOutsideCounselRecommendations: (...args: unknown[]) =>
    mocks.fetchOutsideCounselRecommendations(...args),
  fetchBenchStrategy: (...args: unknown[]) => mocks.fetchBenchStrategy(...args),
  fetchResponsibleLawyerCandidates: (...args: unknown[]) =>
    mocks.fetchResponsibleLawyerCandidates(...args),
  fetchNotificationPreferences: (...args: unknown[]) =>
    mocks.fetchNotificationPreferences(...args),
  fetchMatterClientVerification: (...args: unknown[]) =>
    mocks.fetchMatterClientVerification(...args),
  listEmployees: (...args: unknown[]) => mocks.listEmployees(...args),
  createEmployee: (...args: unknown[]) => mocks.createEmployee(...args),
  listJudgeAliases: (...args: unknown[]) => mocks.listJudgeAliases(...args),
  listJudgeMappingReviews: (...args: unknown[]) => mocks.listJudgeMappingReviews(...args),
  listCuratorJudges: (...args: unknown[]) => mocks.listCuratorJudges(...args),
  listCuratorBenches: (...args: unknown[]) => mocks.listCuratorBenches(...args),
  fetchNextHearingHistory: (...args: unknown[]) => mocks.fetchNextHearingHistory(...args),
  fetchMatterCompliance: (...args: unknown[]) => mocks.fetchMatterCompliance(...args),
  listMatterReminders: (...args: unknown[]) => mocks.listMatterReminders(...args),
  fetchCalendarSyncStatus: (...args: unknown[]) => mocks.fetchCalendarSyncStatus(...args),
  fetchMockHearings: (...args: unknown[]) => mocks.fetchMockHearings(...args),
  fetchMockHearingReadiness: (...args: unknown[]) => mocks.fetchMockHearingReadiness(...args),
  fetchProceedingIntelligence: (...args: unknown[]) =>
    mocks.fetchProceedingIntelligence(...args),
  fetchHearingCoach: (...args: unknown[]) => mocks.fetchHearingCoach(...args),
  fetchCalendarEvents: (...args: unknown[]) => mocks.fetchCalendarEvents(...args),
  fetchCalendarSummary: (...args: unknown[]) => mocks.fetchCalendarSummary(...args),
  listCalendarConnections: (...args: unknown[]) => mocks.listCalendarConnections(...args),
  fetchGmailMailboxStatus: (...args: unknown[]) => mocks.fetchGmailMailboxStatus(...args),
  listEmailInvitationCandidates: (...args: unknown[]) =>
    mocks.listEmailInvitationCandidates(...args),
  listCalendarDateSuggestions: (...args: unknown[]) =>
    mocks.listCalendarDateSuggestions(...args),
  getTenantAIPolicy: (...args: unknown[]) => mocks.getTenantAIPolicy(...args),
  getAITokenGovernance: (...args: unknown[]) => mocks.getAITokenGovernance(...args),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import AdminPage from "@/app/app/admin/page";
import EmployeesAdminPage from "@/app/app/admin/employees/page";
import JudgeAliasesAdminPage from "@/app/app/admin/judge-aliases/page";
import CalendarPage from "@/app/app/calendar/page";
import MatterHearingsPage from "@/app/app/matters/[id]/hearings/page";
import MatterOverviewPage from "@/app/app/matters/[id]/page";
import NoticesPage from "@/app/app/notices/page";
import { MatterTeamPicker } from "@/components/app/MatterTeamPicker";
import { WorkspaceSearch } from "@/components/app/WorkspaceSearch";
import { MatterTagsSection } from "@/components/matters/MatterTagsSection";
import { PersonPicker } from "@/components/ui/PersonPicker";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { matterWorkspaceSchema } from "@/lib/api/schemas";

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

function wrap(children: ReactNode, client = makeQueryClient()) {
  return (
    <QueryClientProvider client={client}>
      <TooltipProvider>{children}</TooltipProvider>
    </QueryClientProvider>
  );
}

const BASE_MATTER = {
  id: "m-1",
  matter_code: "MAT-001",
  title: "Acme v State",
  status: "active",
  lifecycle_version: 1,
  client_name: "Acme Corp",
  opposing_party: "State",
  court_name: "Delhi High Court",
  case_number: "CS(COMM) 42/2026",
  responsible_lawyer_membership_id: "mem-lawyer-1",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
  tags: [],
};

function baseWorkspace(extra: Record<string, unknown> = {}) {
  return {
    matter: { ...BASE_MATTER },
    hearings: [
      {
        id: "h-1",
        status: "scheduled",
        scheduled_for: "2026-12-20",
        purpose: "Arguments",
      },
    ],
    court_orders: [],
    cause_list_entries: [],
    deadlines: [],
    tasks: [],
    attachments: [],
    activity: [],
    notes: [],
    ...extra,
  };
}

describe("Wave 1 Track 4 — frontend waterfalls, mount bursts, debouncing & caching", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.params = { id: "m-1" };
    mocks.searchParams = new URLSearchParams();
    mocks.pathname = "/app";

    mocks.listClients.mockResolvedValue({ clients: [], next_cursor: null });
    mocks.listMatters.mockResolvedValue({ matters: [], next_cursor: null });
    mocks.listNotices.mockResolvedValue({ notices: [], total: 0, next_cursor: null });
    mocks.listNoticeOwners.mockResolvedValue([]);
    mocks.getNoticeUploadPolicy.mockResolvedValue({
      max_size_bytes: 25 * 1024 * 1024,
      allowed_extensions: [".pdf"],
      allowed_content_types: ["application/pdf"],
    });
    mocks.listCompanyUsers.mockResolvedValue({
      company_id: "c-1",
      company_slug: "firm",
      users: [
        {
          membership_id: "mem-lawyer-1",
          user_id: "u-lawyer-1",
          full_name: "Adv. Kavya Iyer",
          email: "kavya@firm.example",
          role: "partner",
          membership_active: true,
          user_active: true,
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
    });
    mocks.listTeams.mockResolvedValue({
      teams: [{ id: "t-1", name: "Litigation", slug: "litigation", is_active: true, member_count: 2, members: [] }],
      team_scoping_enabled: true,
    });
    mocks.listMatterTags.mockResolvedValue({
      tags: [{ id: "tag-1", name: "Urgent", slug: "urgent" }],
    });
    mocks.fetchMatterNextAction.mockResolvedValue({
      kind: "hearing",
      label: "Prepare hearing brief",
      due_at: "2026-12-20",
      severity: "soon",
      detail: "Compile documents before 20 Dec.",
      href: "/app/matters/m-1/hearings",
    });
    mocks.fetchMatterIpLinks.mockResolvedValue({ matter_id: "m-1", links: [] });
    mocks.listConflictChecks.mockResolvedValue({ checks: [] });
    mocks.fetchOutsideCounselRecommendations.mockResolvedValue({
      matter_id: "m-1",
      recommendations: [],
      mode: "evidence_only",
    });
    mocks.fetchBenchStrategy.mockResolvedValue({
      matter_id: "m-1",
      evidence_quality: "insufficient",
      total_decisions_indexed: 0,
      bench_judge_ids: [],
      top_statute_sections: [],
      top_authorities: [],
      outcomes: [],
    });
    mocks.fetchResponsibleLawyerCandidates.mockResolvedValue({
      matter_id: "m-1",
      membership_ids: ["mem-lawyer-1"],
    });
    mocks.fetchNotificationPreferences.mockResolvedValue({ tenant: { channels: {} } });
    mocks.fetchMatterClientVerification.mockResolvedValue({ matter_id: "m-1", clients: [] });
    mocks.listEmployees.mockResolvedValue({ employees: [], total: 0 });
    mocks.createEmployee.mockResolvedValue({
      employee: {
        membership_id: "mem-new",
        user_id: "u-new",
        full_name: "New Counsel",
        email: "new@firm.example",
        role: "member",
        employment_status: "invited",
      },
      setup: { delivered: true, debug_token: null, delivery_error: null },
    });
    mocks.listJudgeAliases.mockResolvedValue({
      alias_count: 1,
      judge_count: 1,
      aliases: [],
    });
    mocks.listJudgeMappingReviews.mockResolvedValue({ reviews: [] });
    mocks.listCuratorJudges.mockResolvedValue({ judges: [], total: 0, truncated: false });
    mocks.listCuratorBenches.mockResolvedValue({
      benches: [],
      total: 0,
      truncated: false,
      courts_without_benches: [],
      courts_without_benches_total: 0,
    });
    mocks.fetchNextHearingHistory.mockResolvedValue({
      matter_id: "m-1",
      current_next_hearing_on: null,
      history: [],
      suggestions: [],
    });
    mocks.fetchMatterCompliance.mockResolvedValue({
      matter_id: "m-1",
      items: [],
      latest_run: null,
    });
    mocks.listMatterReminders.mockResolvedValue({ matter_id: "m-1", reminders: [] });
    mocks.fetchCalendarSyncStatus.mockResolvedValue({
      provider_available: false,
      durable_automation: "blocked_pending_provider_approval",
      notification_delivery: "wtd_5_3_foundation_available",
      capabilities: {
        sync_mode: "manual_bounded",
        manual_sync_available: false,
        durable_automation: "blocked_pending_provider_approval",
        notification_delivery: "wtd_5_3_foundation_available",
        email_invitation_candidates: "review_queue_available",
      },
      provider_config: [],
      conflict_summary: {
        has_conflicts: false,
        candidate_count: 0,
        duplicate_provider_event_count: 0,
        changed_event_candidate_count: 0,
        changed_event_detection: "unsupported_no_provider_snapshot",
      },
      conflict_candidates: [],
      connections: [],
      syncs: [],
    });
    mocks.fetchMockHearings.mockResolvedValue({ matter_id: "m-1", sessions: [] });
    mocks.fetchMockHearingReadiness.mockResolvedValue({
      matter_id: "m-1",
      ready: true,
      items: [],
      next_action_code: null,
      next_action_label: null,
      next_action_detail: null,
      next_action_href: null,
    });
    mocks.fetchProceedingIntelligence.mockResolvedValue({
      matter_id: "m-1",
      orders: [],
      signals: [],
      sufficient_sources: false,
    });
    mocks.fetchHearingCoach.mockResolvedValue({
      matter_id: "m-1",
      status: "not_started",
      report: null,
    });
    mocks.fetchCalendarEvents.mockResolvedValue({
      range_from: "2026-12-01",
      range_to: "2026-12-31",
      events: [],
    });
    mocks.fetchCalendarSummary.mockResolvedValue({
      range_from: "2026-01-01",
      range_to: "2026-12-31",
      days: [],
    });
    mocks.listCalendarConnections.mockResolvedValue({
      provider: "outlook",
      provider_available: false,
      unavailable_reason: null,
      durable_automation: "blocked_pending_provider_approval",
      connections: [],
    });
    mocks.fetchGmailMailboxStatus.mockResolvedValue({
      configured: false,
      webhook_configured: false,
      connections: [],
    });
    mocks.listEmailInvitationCandidates.mockResolvedValue({
      candidates: [],
      total: 0,
    });
    mocks.listCalendarDateSuggestions.mockResolvedValue({
      suggestions: [],
      review_required_count: 0,
    });
    mocks.getTenantAIPolicy.mockResolvedValue({
      predictive_bench_strategy_enabled: false,
      workspace_assistant_enabled: false,
      policy_version: 1,
    });
    mocks.getAITokenGovernance.mockResolvedValue({
      firm_quota_tokens: null,
      user_quota_tokens: null,
      warning_threshold_percent: 90,
      firm_used_tokens: 0,
      firm_remaining_tokens: null,
      firm_state: "unlimited",
      top_users: [],
      usage_by_purpose_model: [],
    });
    mocks.listMatterEthicalWalls.mockResolvedValue({ walls: [], truncated: false });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("1. WorkspaceSearch avoids eager unpaged client fetches and forwards q, limit, and AbortSignal", async () => {
    mocks.listClients.mockResolvedValue({
      clients: [
        {
          id: "c-rao",
          name: "Rao Textiles Pvt Ltd",
          client_type: "corporate",
          is_active: true,
          matter_count: 1,
        },
      ],
      next_cursor: null,
    });

    const user = userEvent.setup();
    render(wrap(<WorkspaceSearch />));

    expect(mocks.listClients).not.toHaveBeenCalled();
    expect(mocks.listMatters).not.toHaveBeenCalled();

    const input = screen.getByTestId("workspace-search-input");
    await user.type(input, "r");
    expect(mocks.listClients).not.toHaveBeenCalled();
    expect(mocks.listMatters).not.toHaveBeenCalled();

    await user.type(input, "ao");
    await waitFor(() => {
      expect(mocks.listClients).toHaveBeenCalledWith({
        q: "rao",
        limit: 10,
        signal: expect.any(AbortSignal),
      });
      expect(mocks.listMatters).toHaveBeenCalledWith(
        { q: "rao", limit: 5 },
        { signal: expect.any(AbortSignal) },
      );
    });
    expect(await screen.findByText("Rao Textiles Pvt Ltd")).toBeInTheDocument();
  });

  it("2. MatterOverviewPage skips listCompanyUsers and fetchMatterNextAction when embedded in /workspace and validates schema", async () => {
    const embeddedNextAction = {
      kind: "deadline" as const,
      label: "File reply affidavit",
      due_at: "2026-12-17",
      severity: "urgent" as const,
      detail: "Reply due within 7 days.",
      href: "/app/matters/m-1/deadlines",
    };

    const parsed = matterWorkspaceSchema.parse(
      baseWorkspace({
        responsible_lawyer_name: "Adv. Meera Krishnan",
        responsible_lawyer_email: "meera@firm.example",
        next_action: embeddedNextAction,
      }),
    );
    expect(parsed.responsible_lawyer_name).toBe("Adv. Meera Krishnan");
    expect(parsed.responsible_lawyer_email).toBe("meera@firm.example");
    expect(parsed.next_action?.label).toBe("File reply affidavit");

    mocks.useMatterWorkspace.mockReturnValue({
      data: baseWorkspace({
        responsible_lawyer_name: "Adv. Meera Krishnan",
        responsible_lawyer_email: "meera@firm.example",
        next_action: embeddedNextAction,
      }),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    render(wrap(<MatterOverviewPage />));

    expect(
      await screen.findByText("Adv. Meera Krishnan — meera@firm.example"),
    ).toBeInTheDocument();
    expect(await screen.findByText("File reply affidavit")).toBeInTheDocument();
    await waitFor(() => expect(mocks.fetchMatterIpLinks).toHaveBeenCalled());
    expect(mocks.listCompanyUsers).not.toHaveBeenCalled();
    expect(mocks.fetchMatterNextAction).not.toHaveBeenCalled();
  });

  it("3. MatterOverviewPage falls back to listCompanyUsers and fetchMatterNextAction on legacy workspace payloads", async () => {
    mocks.useMatterWorkspace.mockReturnValue({
      data: baseWorkspace(),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    render(wrap(<MatterOverviewPage />));

    expect(await screen.findByText(/Adv\. Kavya Iyer/)).toBeInTheDocument();
    expect(await screen.findByText("Prepare hearing brief")).toBeInTheDocument();
    expect(mocks.listCompanyUsers).toHaveBeenCalledTimes(1);
    expect(mocks.fetchMatterNextAction).toHaveBeenCalledTimes(1);
  });

  it("4. NoticesPage keeps mount <=2 in-flight, defers upload policy until dialog open, and debounces #notice-search", async () => {
    vi.useFakeTimers();
    const firstRegister = deferred<{ notices: unknown[]; total: number; next_cursor: null }>();
    const ownersLoad = deferred<Array<{ membership_id: string; name: string }>>();
    mocks.listNotices.mockImplementationOnce(() => firstRegister.promise);
    mocks.listNoticeOwners.mockImplementationOnce(() => ownersLoad.promise);

    render(wrap(<NoticesPage />));

    // Stage 0 on mount: only primary register + owners (2 in-flight).
    // No duplicate received total, no sent total, no MatterPicker, no upload policy yet.
    expect(mocks.listNotices).toHaveBeenCalledTimes(1);
    expect(mocks.listNoticeOwners).toHaveBeenCalledTimes(1);
    expect(mocks.listMatters).not.toHaveBeenCalled();
    expect(mocks.getNoticeUploadPolicy).not.toHaveBeenCalled();

    await act(async () => {
      firstRegister.resolve({ notices: [], total: 0, next_cursor: null });
      ownersLoad.resolve([]);
      await Promise.resolve();
    });

    // Stage 1 runs sent total + MatterPicker; upload policy still deferred until dialog opens.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(mocks.listMatters).toHaveBeenCalledTimes(1);
    expect(mocks.getNoticeUploadPolicy).not.toHaveBeenCalled();

    // Debouncing rapid typing into #notice-search: input updates immediately,
    // API call coalesces after 250ms.
    const callsBeforeSearch = mocks.listNotices.mock.calls.length;
    const searchInput = screen.getByLabelText("Search") as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: "A" } });
    expect(searchInput.value).toBe("A");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    fireEvent.change(searchInput, { target: { value: "Al" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    fireEvent.change(searchInput, { target: { value: "Alpha" } });
    expect(searchInput.value).toBe("Alpha");
    expect(mocks.listNotices).toHaveBeenCalledTimes(callsBeforeSearch);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(260);
    });
    expect(mocks.listNotices).toHaveBeenCalledTimes(callsBeforeSearch + 1);
    expect(mocks.listNotices.mock.calls.at(-1)?.[0]).toMatchObject({ query: "Alpha" });

    // Opening New notice dialog fetches upload policy on demand.
    fireEvent.click(screen.getByRole("button", { name: /New notice/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(mocks.getNoticeUploadPolicy).toHaveBeenCalledTimes(1);
  });

  it("5. EmployeesAdminPage debounces search input and invalidates company-users cache on create", async () => {
    vi.useFakeTimers();
    const client = makeQueryClient();
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");

    render(wrap(<EmployeesAdminPage />, client));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(mocks.listEmployees).toHaveBeenCalledTimes(1);

    const search = screen.getByTestId("employee-search") as HTMLInputElement;
    fireEvent.change(search, { target: { value: "k" } });
    expect(search.value).toBe("k");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    fireEvent.change(search, { target: { value: "kavya" } });
    expect(search.value).toBe("kavya");
    expect(mocks.listEmployees).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(260);
    });
    expect(mocks.listEmployees).toHaveBeenCalledTimes(2);
    expect(mocks.listEmployees).toHaveBeenLastCalledWith({
      q: "kavya",
      role: "",
      status: "",
      department: "",
    });

    // Switch back to real timers for Radix dialog interaction.
    vi.useRealTimers();
    const user = userEvent.setup();
    await user.click(screen.getAllByTestId("new-employee-trigger")[0]);
    await user.type(screen.getByTestId("employee-name"), "New Counsel");
    await user.type(screen.getByTestId("employee-email"), "new@firm.example");
    await user.click(screen.getByTestId("new-employee-submit"));

    await waitFor(() => expect(mocks.createEmployee).toHaveBeenCalledTimes(1));
    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["company-users"] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["admin", "employees"] });
    });
  });

  it("6. JudgeAliasesAdminPage gates curator judge/bench catalogs until Aliases tab is active", async () => {
    const user = userEvent.setup();
    render(wrap(<JudgeAliasesAdminPage />));

    expect(await screen.findByRole("tab", { name: "Review queue" })).toBeInTheDocument();
    await waitFor(() => expect(mocks.listJudgeMappingReviews).toHaveBeenCalledTimes(1));
    expect(mocks.listJudgeAliases).toHaveBeenCalledTimes(1);
    expect(mocks.listCuratorJudges).not.toHaveBeenCalled();
    expect(mocks.listCuratorBenches).not.toHaveBeenCalled();

    await user.click(screen.getByRole("tab", { name: "Aliases" }));
    await waitFor(() => {
      expect(mocks.listCuratorJudges).toHaveBeenCalledTimes(1);
      expect(mocks.listCuratorBenches).toHaveBeenCalledTimes(1);
    });
  });

  it("7. MatterHearingsPage sequences secondary queries in pairs (peak <= 2 concurrent)", async () => {
    mocks.useMatterWorkspace.mockReturnValue({
      data: baseWorkspace(),
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    let active = 0;
    let peak = 0;
    const track = <T,>(fn: () => Promise<T>) => async () => {
      active += 1;
      peak = Math.max(peak, active);
      try {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return await fn();
      } finally {
        active -= 1;
      }
    };

    mocks.fetchNextHearingHistory.mockImplementation(
      track(async () => ({
        matter_id: "m-1",
        current_next_hearing_on: null,
        history: [],
        suggestions: [],
      })),
    );
    mocks.fetchMatterCompliance.mockImplementation(
      track(async () => ({ matter_id: "m-1", items: [], latest_run: null })),
    );
    mocks.fetchMockHearings.mockImplementation(
      track(async () => ({ matter_id: "m-1", sessions: [] })),
    );
    mocks.fetchMockHearingReadiness.mockImplementation(
      track(async () => ({
        matter_id: "m-1",
        ready: true,
        items: [],
        next_action_code: null,
        next_action_label: null,
        next_action_detail: null,
        next_action_href: null,
      })),
    );
    mocks.listMatterReminders.mockImplementation(
      track(async () => ({ matter_id: "m-1", reminders: [] })),
    );
    mocks.fetchCalendarSyncStatus.mockImplementation(
      track(async () => ({
        provider_available: false,
        connections: [],
        syncs: [],
      })),
    );
    mocks.fetchProceedingIntelligence.mockImplementation(
      track(async () => ({
        matter_id: "m-1",
        orders: [],
        signals: [],
        sufficient_sources: false,
      })),
    );
    mocks.fetchHearingCoach.mockImplementation(
      track(async () => ({ matter_id: "m-1", status: "not_started", report: null })),
    );

    render(wrap(<MatterHearingsPage />));

    await waitFor(() => expect(mocks.fetchHearingCoach).toHaveBeenCalledTimes(1));
    expect(mocks.fetchProceedingIntelligence).toHaveBeenCalledTimes(1);
    expect(peak).toBeLessThanOrEqual(2);
  });

  it("8. CalendarPage and AdminPage honor the <= 2 concurrent read budget on mount", async () => {
    let active = 0;
    let peakCalendar = 0;
    const trackCalendar = <T,>(value: T) => async () => {
      active += 1;
      peakCalendar = Math.max(peakCalendar, active);
      try {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return value;
      } finally {
        active -= 1;
      }
    };

    mocks.fetchCalendarEvents.mockImplementation(
      trackCalendar({ range_from: "2026-12-01", range_to: "2026-12-31", events: [] }),
    );
    mocks.fetchCalendarSyncStatus.mockImplementation(
      trackCalendar({
        provider_available: false,
        durable_automation: "blocked_pending_provider_approval",
        notification_delivery: "wtd_5_3_foundation_available",
        capabilities: {
          sync_mode: "manual_bounded",
          manual_sync_available: false,
          durable_automation: "blocked_pending_provider_approval",
          notification_delivery: "wtd_5_3_foundation_available",
          email_invitation_candidates: "review_queue_available",
        },
        provider_config: [],
        conflict_summary: {
          has_conflicts: false,
          candidate_count: 0,
          duplicate_provider_event_count: 0,
          changed_event_candidate_count: 0,
          changed_event_detection: "unsupported_no_provider_snapshot",
        },
        conflict_candidates: [],
        connections: [],
        syncs: [],
      }),
    );
    mocks.listCalendarConnections.mockImplementation(
      trackCalendar({
        provider: "outlook",
        provider_available: false,
        unavailable_reason: null,
        durable_automation: "blocked_pending_provider_approval",
        connections: [],
      }),
    );
    mocks.fetchGmailMailboxStatus.mockImplementation(
      trackCalendar({ configured: false, webhook_configured: false, connections: [] }),
    );
    mocks.listEmailInvitationCandidates.mockImplementation(
      trackCalendar({ candidates: [], total: 0 }),
    );
    mocks.listCalendarDateSuggestions.mockImplementation(
      trackCalendar({ suggestions: [], review_required_count: 0 }),
    );

    const calView = render(wrap(<CalendarPage />));
    await waitFor(() =>
      expect(mocks.listCalendarDateSuggestions).toHaveBeenCalledTimes(1),
    );
    expect(peakCalendar).toBeLessThanOrEqual(2);
    calView.unmount();

    // AdminPage mount concurrency check
    let adminActive = 0;
    let peakAdmin = 0;
    const trackAdmin = <T,>(value: T) => async () => {
      adminActive += 1;
      peakAdmin = Math.max(peakAdmin, adminActive);
      try {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return value;
      } finally {
        adminActive -= 1;
      }
    };

    mocks.listMatters.mockImplementation(trackAdmin({ matters: [], next_cursor: null }));
    mocks.getTenantAIPolicy.mockImplementation(
      trackAdmin({
        predictive_bench_strategy_enabled: false,
        workspace_assistant_enabled: false,
        policy_version: 1,
      }),
    );
    mocks.getAITokenGovernance.mockImplementation(
      trackAdmin({
        firm_quota_tokens: null,
        user_quota_tokens: null,
        warning_threshold_percent: 90,
        firm_used_tokens: 0,
        firm_remaining_tokens: null,
        firm_state: "unlimited",
        top_users: [],
        usage_by_purpose_model: [],
      }),
    );
    mocks.listMatterEthicalWalls.mockImplementation(
      trackAdmin({ walls: [], truncated: false }),
    );
    mocks.listCompanyUsers.mockImplementation(
      trackAdmin({ company_id: "c-1", company_slug: "firm", users: [] }),
    );

    render(wrap(<AdminPage />));
    await waitFor(() => expect(mocks.listMatterEthicalWalls).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.listCompanyUsers).toHaveBeenCalledTimes(1));
    expect(peakAdmin).toBeLessThanOrEqual(2);
  });

  it("9. Workspace reference queries (company-users, teams, matter-tags) stay cached for 5 minutes across remounts", async () => {
    const client = makeQueryClient();

    const p1 = render(
      wrap(<PersonPicker id="p-1" value="" onChange={() => {}} />, client),
    );
    await waitFor(() => expect(mocks.listCompanyUsers).toHaveBeenCalledTimes(1));
    p1.unmount();

    const p2 = render(
      wrap(<PersonPicker id="p-2" value="" onChange={() => {}} />, client),
    );
    await screen.findByRole("combobox");
    expect(mocks.listCompanyUsers).toHaveBeenCalledTimes(1);
    p2.unmount();

    const t1 = render(
      wrap(
        <MatterTeamPicker
          matterId="m-1"
          currentTeamId={null}
          expectedUpdatedAt="2026-12-01T10:00:00Z"
        />,
        client,
      ),
    );
    await waitFor(() => expect(mocks.listTeams).toHaveBeenCalledTimes(1));
    t1.unmount();

    const t2 = render(
      wrap(
        <MatterTeamPicker
          matterId="m-2"
          currentTeamId={null}
          expectedUpdatedAt="2026-12-01T10:00:00Z"
        />,
        client,
      ),
    );
    await waitFor(() => expect(screen.getByText(/^Team$/i)).toBeInTheDocument());
    expect(mocks.listTeams).toHaveBeenCalledTimes(1);
    t2.unmount();

    const m1 = render(
      wrap(<MatterTagsSection matter={{ id: "m-1", status: "active", tags: [] }} />, client),
    );
    await waitFor(() => expect(mocks.listMatterTags).toHaveBeenCalledTimes(1));
    m1.unmount();

    const m2 = render(
      wrap(<MatterTagsSection matter={{ id: "m-2", status: "active", tags: [] }} />, client),
    );
    await waitFor(() => expect(screen.getByTestId("matter-tags-section")).toBeInTheDocument());
    expect(mocks.listMatterTags).toHaveBeenCalledTimes(1);
    m2.unmount();
  });
});
