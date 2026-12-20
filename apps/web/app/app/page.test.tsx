import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  fetchMatterDashboardSummaryMock,
  fetchTodayViewMock,
  replaceMock,
} = vi.hoisted(() => ({
  fetchMatterDashboardSummaryMock: vi.fn(),
  fetchTodayViewMock: vi.fn(),
  replaceMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchMatterDashboardSummary: fetchMatterDashboardSummaryMock,
  fetchTodayView: fetchTodayViewMock,
}));

const { role, companyType } = vi.hoisted(() => ({
  role: { current: "owner" },
  companyType: { current: undefined as "law_firm" | "corporate_legal" | "solo" | undefined },
}));

vi.mock("@/lib/use-session", () => ({
  useSession: () => ({
    status: "authenticated",
    token: null,
    context: {
      user: { full_name: "QA Owner" },
      company: {
        slug: "caseops-qa",
        ...(companyType.current ? { company_type: companyType.current } : {}),
      },
      membership: { role: role.current },
    },
    signOut: vi.fn(),
  }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: replaceMock,
    refresh: vi.fn(),
  }),
}));

import DashboardPage from "@/app/app/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const EMPTY_TODAY = {
  today: "2026-12-05",
  horizon_days: 7,
  hearings_next_7d: [],
  tasks_due_or_overdue: [],
  drafts_in_review: [],
  overdue_invoices: [],
  deadlines_next_7d: [],
  ip_coverage_actions: [],
};

const EMPTY_SUMMARY = {
  company_id: "company-1",
  total_visible_count: 0,
  active_matters_count: 0,
  intake_matters_count: 0,
  hearings_next_7_days_count: 0,
  upcoming_hearings_total_count: 0,
  upcoming_hearings: [],
  upcoming_hearings_limit: 50,
  recent_matters: [],
  recent_matters_limit: 5,
};

const tile = (key: string) => screen.getByTestId(`home-tile-${key}`);

describe("DashboardPage", () => {
  beforeEach(() => {
    fetchTodayViewMock.mockReset();
    fetchTodayViewMock.mockResolvedValue(EMPTY_TODAY);
    fetchMatterDashboardSummaryMock.mockReset();
    replaceMock.mockReset();
    role.current = "owner";
    companyType.current = undefined;
  });

  // P0-1 (2026-05-15): Home (/app) is the portfolio dashboard. It must
  // NOT redirect active workspaces to /app/today — that hid the
  // dashboard behind a redirect and contradicted the 2026-05-02
  // product decision (commit db0fdc2). /app/today remains reachable
  // via its own Sidebar nav item. This test is the regression guard
  // against re-introducing the redirect a third time.
  it("renders the dashboard for active workspaces and does not redirect", async () => {
    fetchMatterDashboardSummaryMock.mockResolvedValue({
      company_id: "company-1",
      total_visible_count: 73,
      active_matters_count: 61,
      intake_matters_count: 12,
      hearings_next_7_days_count: 18,
      upcoming_hearings_total_count: 23,
      upcoming_hearings: [
        {
          id: "m1",
          matter_code: "QA-1",
          title: "Active QA matter",
          status: "active",
          practice_area: "Commercial",
          forum_level: "high_court",
          next_hearing_on: null,
          created_at: "2026-05-01T00:00:00Z",
          updated_at: "2026-05-01T00:00:00Z",
        },
      ],
      upcoming_hearings_limit: 50,
      recent_matters: [],
      recent_matters_limit: 5,
    });

    render(withClient(<DashboardPage />));

    expect(
      await screen.findByRole("heading", { name: /Good to have you back/i }),
    ).toBeInTheDocument();
    await waitFor(() => expect(fetchMatterDashboardSummaryMock).toHaveBeenCalledTimes(1));
    expect(
      await screen.findByText("61 active matters, 12 in intake, 73 in this workspace."),
    ).toBeInTheDocument();
    expect(tile("hearings")).toHaveTextContent("Hearings this week18Across your open matters");
    expect(tile("hearings")).toHaveAttribute("href", "/app/hearings");
    expect(replaceMock).not.toHaveBeenCalled();
  });

  // UX rework Phase 2 (5 Dec 2026): the landing page leads with the work
  // waiting for the person. It stays the dashboard at /app (P0-1 above); the
  // tiles read the Today feed and open Today for the detail.
  it("leads with the work waiting for the person, each tile opening Today", async () => {
    fetchMatterDashboardSummaryMock.mockResolvedValue({ ...EMPTY_SUMMARY, total_visible_count: 1, active_matters_count: 1 });
    fetchTodayViewMock.mockResolvedValue({
      ...EMPTY_TODAY,
      tasks_due_or_overdue: [{ id: "t1", overdue: true }, { id: "t2", overdue: false }, { id: "t3", overdue: true }],
      deadlines_next_7d: [{ id: "d1", days_until: 3 }],
      drafts_in_review: Array.from({ length: 25 }, (_, index) => ({ id: `draft-${index}` })),
      stream_truncated: { drafts_in_review: true },
    });

    render(withClient(<DashboardPage />));

    await waitFor(() => expect(tile("tasks")).toHaveTextContent("Tasks due or overdue32 overdue"));
    expect(fetchTodayViewMock).toHaveBeenCalledWith({ horizonDays: 7 });
    expect(tile("deadlines")).toHaveTextContent("Deadlines due or overdue1Due in the next 7 days");
    // A stream that stopped at its cap says so instead of showing the cap as a total.
    expect(tile("drafts")).toHaveTextContent("Drafts to review25+Waiting for a reviewer");
    for (const key of ["tasks", "deadlines", "drafts"]) {
      expect(tile(key)).toHaveAttribute("href", "/app/today");
    }
    expect(screen.getByText("1 active matter, 0 in intake, 1 in this workspace.")).toBeInTheDocument();
    // No system counters on the landing page, and no permanent zero for
    // work this firm does not have.
    const region = screen.getByRole("region", { name: "Needs you" });
    expect(region.querySelectorAll("a")).toHaveLength(4);
    expect(screen.queryByText(/Authorities indexed/i)).toBeNull();
    expect(screen.queryByTestId("home-tile-ip")).toBeNull();
    expect(screen.queryByTestId("home-tile-invoices")).toBeNull();
  });

  it("counts a missed deadline as overdue, and does not guess at overdue rows in a capped stream", async () => {
    fetchMatterDashboardSummaryMock.mockResolvedValue({ ...EMPTY_SUMMARY, total_visible_count: 1 });
    fetchTodayViewMock.mockResolvedValue({
      ...EMPTY_TODAY,
      // The feed carries deadlines missed in the last two weeks as well.
      deadlines_next_7d: [{ id: "d1", days_until: -3 }, { id: "d2", days_until: 2 }],
      tasks_due_or_overdue: Array.from({ length: 25 }, (_, index) => ({ id: `t${index}`, overdue: index < 4 })),
      stream_truncated: { tasks_due_or_overdue: true },
    });

    render(withClient(<DashboardPage />));

    await waitFor(() => expect(tile("deadlines")).toHaveTextContent("Deadlines due or overdue21 overdue"));
    expect(tile("tasks")).toHaveTextContent("Tasks due or overdue25+Open Today for the full list");
  });

  it("adds IP and invoice tiles only when there is something to act on", async () => {
    fetchMatterDashboardSummaryMock.mockResolvedValue({ ...EMPTY_SUMMARY, total_visible_count: 1 });
    fetchTodayViewMock.mockResolvedValue({
      ...EMPTY_TODAY,
      ip_coverage_actions: [{ coverage_id: "c1" }, { coverage_id: "c2" }],
      overdue_invoices: [{ id: "i1" }],
    });

    render(withClient(<DashboardPage />));

    await waitFor(() => expect(tile("ip")).toHaveTextContent("IP deadlines needing you2To decide or acknowledge"));
    expect(tile("invoices")).toHaveTextContent("Overdue invoices1Past their due date");
    expect(tile("tasks")).toHaveTextContent("Tasks due or overdue0Nothing due");
    expect(tile("drafts")).toHaveTextContent("Drafts to review0None waiting");
  });

  it("says so when the work feed fails, without showing a zero that is not known", async () => {
    fetchMatterDashboardSummaryMock.mockResolvedValue({
      ...EMPTY_SUMMARY,
      total_visible_count: 4,
      hearings_next_7_days_count: 2,
    });
    fetchTodayViewMock.mockRejectedValue(new Error("feed down"));

    render(withClient(<DashboardPage />));

    expect(await screen.findByText("Could not load the work waiting for you")).toBeInTheDocument();
    expect(tile("tasks")).toHaveTextContent("Tasks due or overdue—Could not load");
    expect(tile("deadlines")).toHaveTextContent("—");
    // The portfolio half of the page is independent of the feed.
    expect(tile("hearings")).toHaveTextContent("Hearings this week2Across your open matters");
  });

  it("keeps first-time workspaces on the dashboard", async () => {
    fetchMatterDashboardSummaryMock.mockResolvedValue(EMPTY_SUMMARY);

    render(withClient(<DashboardPage />));

    expect(
      await screen.findByRole("heading", { name: /Good to have you back/i }),
    ).toBeInTheDocument();
    await waitFor(() => expect(fetchMatterDashboardSummaryMock).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Your workspace is ready. It has no matters yet.")).toBeInTheDocument();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  // UX rework Phase 5 (5 Dec 2026): a workspace with no matter gets three
  // steps and one button, not a page of zeros and empty lists.
  it("shows a new workspace the three first steps and nothing else", async () => {
    fetchMatterDashboardSummaryMock.mockResolvedValue(EMPTY_SUMMARY);

    render(withClient(<DashboardPage />));

    const steps = await screen.findByTestId("home-first-steps");
    expect(screen.getByRole("heading", { level: 2, name: "Start with one matter" })).toBeInTheDocument();
    expect([...steps.querySelectorAll("ol > li p:first-of-type")].map((node) => node.textContent)).toEqual([
      "Create your first matter",
      "Add its next hearing date",
      "Upload its first document",
    ]);
    // One button on the page, and it opens New matter directly.
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveTextContent("Create a matter");
    expect(links[0]).toHaveAttribute("href", "/app/matters?new=1");
    expect(screen.queryByTestId("home-needs-you")).toBeNull();
    expect(screen.queryByText("Upcoming hearings")).toBeNull();
    expect(screen.queryByText("Recently opened")).toBeNull();
  });

  it("shows neither the tiles nor the first steps until the count is known", async () => {
    let release: (value: typeof EMPTY_SUMMARY) => void = () => undefined;
    fetchMatterDashboardSummaryMock.mockReturnValue(new Promise((resolve) => { release = resolve; }));

    render(withClient(<DashboardPage />));

    // A new workspace must not flash the work tiles and then swap to the steps.
    expect(await screen.findByTestId("home-loading")).toBeInTheDocument();
    expect(screen.queryByTestId("home-needs-you")).toBeNull();
    expect(screen.queryByTestId("home-first-steps")).toBeNull();
    expect(screen.queryByRole("link", { name: /Open matters/ })).toBeNull();

    release(EMPTY_SUMMARY);
    expect(await screen.findByTestId("home-first-steps")).toBeInTheDocument();
    expect(screen.queryByTestId("home-loading")).toBeNull();
  });

  it("when the count failed, says so and claims nothing about matters", async () => {
    fetchMatterDashboardSummaryMock.mockRejectedValue(new Error("summary down"));

    render(withClient(<DashboardPage />));

    expect(await screen.findByText("Could not load your portfolio")).toBeInTheDocument();
    expect(screen.queryByTestId("home-first-steps")).toBeNull();
    expect(screen.getByTestId("home-needs-you")).toBeInTheDocument();
    // Not known to be empty, so nothing says "no matters".
    expect(screen.queryByText(/No matters/)).toBeNull();
    expect(screen.queryByText("Recently opened")).toBeNull();
  });

  // Walls, restrictions and team scoping hide matters from everyone but the
  // owner. Seeing none is not the workspace having none.
  it.each(["admin", "member", "viewer"])(
    "does not tell a %s who can see no matter that the workspace is empty",
    async (membershipRole) => {
      role.current = membershipRole;
      fetchMatterDashboardSummaryMock.mockResolvedValue(EMPTY_SUMMARY);

      render(withClient(<DashboardPage />));

      expect(await screen.findByText("No matters assigned to you yet")).toBeInTheDocument();
      expect(screen.getByText("Ask an admin to add you to a matter.")).toBeInTheDocument();
      expect(screen.queryByTestId("home-first-steps")).toBeNull();
      expect(screen.queryByText(/It has no matters yet/)).toBeNull();
      expect(screen.queryByRole("link", { name: "Create a matter" })).toBeNull();
      expect(screen.getByTestId("home-needs-you")).toBeInTheDocument();
    },
  );

  it("still shows work that hangs off no matter, beside the first steps", async () => {
    fetchMatterDashboardSummaryMock.mockResolvedValue(EMPTY_SUMMARY);
    fetchTodayViewMock.mockResolvedValue({
      ...EMPTY_TODAY,
      ip_coverage_actions: [{ coverage_id: "c1" }],
    });

    render(withClient(<DashboardPage />));

    expect(await screen.findByTestId("home-first-steps")).toBeInTheDocument();
    await waitFor(() =>
      expect(tile("ip")).toHaveTextContent("IP deadlines needing you1To decide or acknowledge"),
    );
  });

  it("AISH-02 formats upcoming hearing dates on Home in DD-MM-YYYY format", async () => {
    fetchMatterDashboardSummaryMock.mockResolvedValue({
      ...EMPTY_SUMMARY,
      total_visible_count: 1,
      active_matters_count: 1,
      hearings_next_7_days_count: 1,
      upcoming_hearings_total_count: 1,
      upcoming_hearings: [
        {
          id: "m-date",
          matter_code: "MAT-2026-09",
          title: "Sharma v. State",
          status: "active",
          practice_area: "Litigation",
          forum_level: "high_court",
          court_name: "High Court of Delhi",
          next_hearing_on: "2026-12-20",
          created_at: "2026-05-01T00:00:00Z",
          updated_at: "2026-05-01T00:00:00Z",
        },
      ],
    });

    render(withClient(<DashboardPage />));

    expect(await screen.findByText("20-12-2026")).toBeInTheDocument();
    expect(screen.queryByText(/20 Dec 2026/i)).toBeNull();
  });

  it("adapts FirstSteps for corporate_legal empty workspaces while keeping 3 steps and 1 CTA link", async () => {
    companyType.current = "corporate_legal";
    fetchMatterDashboardSummaryMock.mockResolvedValue(EMPTY_SUMMARY);

    render(withClient(<DashboardPage />));

    const steps = await screen.findByTestId("home-first-steps");
    expect(
      screen.getByRole("heading", { level: 2, name: "Start with your legal register" }),
    ).toBeInTheDocument();
    expect([...steps.querySelectorAll("ol > li p:first-of-type")].map((node) => node.textContent)).toEqual([
      "Open your first contract or legal matter",
      "Track compliance & notice deadlines",
      "Upload governing agreements",
    ]);
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveTextContent("Create a matter");
    expect(links[0]).toHaveAttribute("href", "/app/matters?new=1");
    expect(screen.queryByTestId("home-quick-actions")).toBeNull();
  });

  it("adapts FirstSteps for solo empty workspaces while keeping 3 steps and 1 CTA link", async () => {
    companyType.current = "solo";
    fetchMatterDashboardSummaryMock.mockResolvedValue(EMPTY_SUMMARY);

    render(withClient(<DashboardPage />));

    const steps = await screen.findByTestId("home-first-steps");
    expect(
      screen.getByRole("heading", { level: 2, name: "Start your chamber register" }),
    ).toBeInTheDocument();
    expect([...steps.querySelectorAll("ol > li p:first-of-type")].map((node) => node.textContent)).toEqual([
      "Create your first brief",
      "Add your next hearing date",
      "Upload key pleadings or orders",
    ]);
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveTextContent("Create a matter");
    expect(links[0]).toHaveAttribute("href", "/app/matters?new=1");
  });

  it("renders quick actions on non-empty Home and gates Invite team by company:manage_users", async () => {
    fetchMatterDashboardSummaryMock.mockResolvedValue({
      ...EMPTY_SUMMARY,
      total_visible_count: 2,
      active_matters_count: 2,
    });

    const { unmount } = render(withClient(<DashboardPage />));
    const ownerQuickActions = await screen.findByTestId("home-quick-actions");
    expect(ownerQuickActions.querySelector('a[href="/app/assistant"]')).toHaveTextContent("Ask Workspace");
    expect(ownerQuickActions.querySelector('a[href="/app/imports"]')).toHaveTextContent("Import matters/docs");
    expect(ownerQuickActions.querySelector('a[href="/app/admin/employees"]')).toHaveTextContent("Invite team");
    expect(ownerQuickActions.querySelector('a[href="/app/calendar"]')).toHaveTextContent("Connect calendar");
    // Needs-you strip stays at 4 tiles undisturbed.
    expect(screen.getByTestId("home-needs-you").querySelectorAll("a")).toHaveLength(4);
    unmount();

    role.current = "member";
    render(withClient(<DashboardPage />));
    const memberQuickActions = await screen.findByTestId("home-quick-actions");
    expect(memberQuickActions.querySelector('a[href="/app/assistant"]')).toHaveTextContent("Ask Workspace");
    expect(memberQuickActions.querySelector('a[href="/app/imports"]')).toHaveTextContent("Import matters/docs");
    expect(memberQuickActions.querySelector('a[href="/app/admin/employees"]')).toBeNull();
    expect(memberQuickActions.querySelector('a[href="/app/calendar"]')).toHaveTextContent("Connect calendar");
  });
});
