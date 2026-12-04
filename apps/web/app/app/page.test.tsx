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

vi.mock("@/lib/use-session", () => ({
  useSession: () => ({
    status: "authenticated",
    token: null,
    context: {
      user: { full_name: "QA Owner" },
      company: { slug: "caseops-qa" },
      membership: { role: "owner" },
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
    fetchMatterDashboardSummaryMock.mockResolvedValue(EMPTY_SUMMARY);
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
    fetchMatterDashboardSummaryMock.mockResolvedValue(EMPTY_SUMMARY);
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
    fetchMatterDashboardSummaryMock.mockResolvedValue({ ...EMPTY_SUMMARY, hearings_next_7_days_count: 2 });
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
    expect(await screen.findByText("Your open matters and what is coming up.")).toBeInTheDocument();
    expect(replaceMock).not.toHaveBeenCalled();
  });
});
