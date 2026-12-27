import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  fetchWorkspaceActiveAlerts: vi.fn().mockResolvedValue({ alerts: [], next_cursor: null }),
}));

vi.mock("@/lib/api/dec22-enhancements", () => ({
  createWorkspaceAlertPartyRule: vi.fn(),
  deleteWorkspaceAlertPartyRule: vi.fn(),
  fetchWorkspaceAlertPartyRules: vi.fn().mockResolvedValue([]),
  performWorkspaceAlertAction: vi.fn(),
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

describe("DashboardPage (unified Today cockpit)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    fetchTodayViewMock.mockReset();
    fetchTodayViewMock.mockResolvedValue(EMPTY_TODAY);
    fetchMatterDashboardSummaryMock.mockReset();
    replaceMock.mockReset();
    role.current = "owner";
    companyType.current = undefined;
  });

  // R10 merges Home into Today without introducing a client redirect on /app.
  it("renders the unified Today cockpit for active workspaces and does not redirect", async () => {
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
      await screen.findByRole("heading", { level: 1, name: "Today" }),
    ).toBeInTheDocument();
    await waitFor(() => expect(fetchMatterDashboardSummaryMock).toHaveBeenCalledTimes(1));
    expect(
      await screen.findByText("61 active matters, 12 in intake, 73 in this workspace."),
    ).toBeInTheDocument();
    expect(tile("hearings")).toHaveTextContent("Hearings this week18Across your open matters");
    expect(tile("hearings")).toHaveAttribute("href", "#today-hearings");
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it("leads with the work waiting for the person, each tile jumping to its section on Today", async () => {
    const matter = { id: "m-1", matter_code: "M-1", title: "Alpha v. Beta" };
    fetchMatterDashboardSummaryMock.mockResolvedValue({
      ...EMPTY_SUMMARY,
      total_visible_count: 1,
      active_matters_count: 1,
    });
    fetchTodayViewMock.mockResolvedValue({
      ...EMPTY_TODAY,
      tasks_due_or_overdue: [
        { id: "t1", matter, title: "Task 1", due_on: "2026-12-01", status: "todo", priority: "high", overdue: true },
        { id: "t2", matter, title: "Task 2", due_on: "2026-12-08", status: "todo", priority: "normal", overdue: false },
        { id: "t3", matter, title: "Task 3", due_on: "2026-12-02", status: "todo", priority: "high", overdue: true },
      ],
      deadlines_next_7d: [
        { id: "d1", matter, title: "Reply due", due_on: "2026-12-08", severity: "normal", days_until: 3 },
      ],
      drafts_in_review: Array.from({ length: 25 }, (_, index) => ({
        id: `draft-${index}`,
        matter,
        title: `Draft ${index}`,
        draft_type: "brief",
      })),
      stream_truncated: { drafts_in_review: true },
    });

    render(withClient(<DashboardPage />));

    await waitFor(() => expect(tile("tasks")).toHaveTextContent("Tasks due or overdue32 overdue"));
    expect(fetchTodayViewMock).toHaveBeenCalledWith({ horizonDays: 7 });
    expect(tile("deadlines")).toHaveTextContent("Deadlines due or overdue1Due in the next 7 days");
    expect(tile("drafts")).toHaveTextContent("Drafts to review25+Waiting for a reviewer");
    expect(tile("hearings")).toHaveAttribute("href", "#today-hearings");
    expect(tile("deadlines")).toHaveAttribute("href", "#today-deadlines");
    expect(tile("tasks")).toHaveAttribute("href", "#today-tasks");
    expect(tile("drafts")).toHaveAttribute("href", "#today-drafts");
    expect(screen.getByText("1 active matter, 0 in intake, 1 in this workspace.")).toBeInTheDocument();
    const region = screen.getByRole("region", { name: "Needs you" });
    expect(region.querySelectorAll("a")).toHaveLength(4);
    expect(screen.queryByText(/Authorities indexed/i)).toBeNull();
    expect(screen.queryByTestId("home-tile-ip")).toBeNull();
    expect(screen.queryByTestId("home-tile-invoices")).toBeNull();
  });

  it("counts a missed deadline as overdue, and does not guess at overdue rows in a capped stream", async () => {
    const matter = { id: "m-1", matter_code: "M-1", title: "Alpha v. Beta" };
    fetchMatterDashboardSummaryMock.mockResolvedValue({ ...EMPTY_SUMMARY, total_visible_count: 1 });
    fetchTodayViewMock.mockResolvedValue({
      ...EMPTY_TODAY,
      deadlines_next_7d: [
        { id: "d1", matter, title: "Missed", due_on: "2026-12-02", severity: "critical", days_until: -3 },
        { id: "d2", matter, title: "Soon", due_on: "2026-12-07", severity: "normal", days_until: 2 },
      ],
      tasks_due_or_overdue: Array.from({ length: 25 }, (_, index) => ({
        id: `t${index}`,
        matter,
        title: `Task ${index}`,
        due_on: "2026-12-05",
        status: "todo",
        priority: "normal",
        overdue: index < 4,
      })),
      stream_truncated: { tasks_due_or_overdue: true },
    });

    render(withClient(<DashboardPage />));

    await waitFor(() => expect(tile("deadlines")).toHaveTextContent("Deadlines due or overdue21 overdue"));
    expect(tile("tasks")).toHaveTextContent("Tasks due or overdue25+Showing capped list below");
  });

  it("adds IP and invoice tiles only when there is something to act on", async () => {
    const matter = { id: "m-1", matter_code: "M-1", title: "Alpha v. Beta" };
    fetchMatterDashboardSummaryMock.mockResolvedValue({ ...EMPTY_SUMMARY, total_visible_count: 1 });
    fetchTodayViewMock.mockResolvedValue({
      ...EMPTY_TODAY,
      ip_coverage_actions: [
        { coverage_id: "c1", docket_id: "ip-1", docket_title: "TM 1", kind: "acknowledge", critical: true, responsible_label: "You" },
        { coverage_id: "c2", docket_id: "ip-2", docket_title: "TM 2", kind: "acknowledge", critical: false, responsible_label: "You" },
      ],
      overdue_invoices: [
        { id: "i1", matter, invoice_number: "INV-1", total_amount_minor: 10000, currency: "INR", due_on: "2026-11-01", days_overdue: 10, status: "issued" },
      ],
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
    expect(tile("hearings")).toHaveTextContent("Hearings this week2Across your open matters");
  });

  it("keeps first-time workspaces on /app with FirstSteps", async () => {
    fetchMatterDashboardSummaryMock.mockResolvedValue(EMPTY_SUMMARY);

    render(withClient(<DashboardPage />));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Today" }),
    ).toBeInTheDocument();
    await waitFor(() => expect(fetchMatterDashboardSummaryMock).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Your workspace is ready. It has no matters yet.")).toBeInTheDocument();
    expect(replaceMock).not.toHaveBeenCalled();
  });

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
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveTextContent("Create a matter");
    expect(links[0]).toHaveAttribute("href", "/app/matters?new=1");
    expect(screen.queryByTestId("home-needs-you")).toBeNull();
    expect(screen.queryByText("Upcoming hearings")).toBeNull();
    expect(screen.queryByText("Recently opened")).toBeNull();
    expect(screen.queryByTestId("today-finish-setup")).toBeNull();
  });

  it("shows neither the tiles nor the first steps until the count is known", async () => {
    let release: (value: typeof EMPTY_SUMMARY) => void = () => undefined;
    fetchMatterDashboardSummaryMock.mockReturnValue(new Promise((resolve) => { release = resolve; }));

    render(withClient(<DashboardPage />));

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
    expect(screen.queryByText(/No matters/)).toBeNull();
    expect(screen.queryByText("Recently opened")).toBeNull();
  });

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
      ip_coverage_actions: [
        { coverage_id: "c1", docket_id: "ip-1", docket_title: "TM 1", kind: "acknowledge", critical: true, responsible_label: "You" },
      ],
    });

    render(withClient(<DashboardPage />));

    expect(await screen.findByTestId("home-first-steps")).toBeInTheDocument();
    await waitFor(() =>
      expect(tile("ip")).toHaveTextContent("IP deadlines needing you1To decide or acknowledge"),
    );
  });

  it("AISH-02 formats upcoming hearing dates on Today in DD-MM-YYYY format", async () => {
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
      "Create your first matter",
      "Track compliance & notice deadlines",
      "Upload governing agreements",
    ]);
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveTextContent("Create a matter");
    expect(links[0]).toHaveAttribute("href", "/app/matters?new=1");
    expect(screen.queryByTestId("today-finish-setup")).toBeNull();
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
      "Create your first matter",
      "Add your next hearing date",
      "Upload key pleadings or orders",
    ]);
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveTextContent("Create a matter");
    expect(links[0]).toHaveAttribute("href", "/app/matters?new=1");
  });

  it("renders a dismissible Finish setup checklist that gates Invite team by capability and hides when dismissed or completed", async () => {
    fetchMatterDashboardSummaryMock.mockResolvedValue({
      ...EMPTY_SUMMARY,
      total_visible_count: 2,
      active_matters_count: 2,
    });

    const { unmount } = render(withClient(<DashboardPage />));
    const ownerSetup = await screen.findByTestId("today-finish-setup");
    expect(ownerSetup.querySelector('a[href="/app/imports"]')).not.toBeNull();
    expect(ownerSetup.querySelector('a[href="/app/calendar"]')).not.toBeNull();
    expect(ownerSetup.querySelector('a[href="/app/admin/employees"]')).not.toBeNull();
    expect(ownerSetup.querySelector('a[href="/app/assistant"]')).not.toBeNull();
    expect(screen.getByTestId("home-needs-you").querySelectorAll("a")).toHaveLength(4);

    // Dismissing hides Finish setup and persists across reloads.
    fireEvent.click(screen.getByRole("button", { name: "Dismiss Finish setup" }));
    expect(screen.queryByTestId("today-finish-setup")).toBeNull();
    unmount();

    // Member without company:manage_users sees no Invite team item, and completing all hides it.
    window.localStorage.clear();
    role.current = "member";
    render(withClient(<DashboardPage />));
    const memberSetup = await screen.findByTestId("today-finish-setup");
    expect(memberSetup.querySelector('a[href="/app/admin/employees"]')).toBeNull();
    for (const box of memberSetup.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
      fireEvent.click(box);
    }
    expect(screen.queryByTestId("today-finish-setup")).toBeNull();
  });
});
