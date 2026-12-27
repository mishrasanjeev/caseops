import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

vi.mock("@/lib/api/dec22-enhancements", () => ({
  createWorkspaceAlertPartyRule: vi.fn(),
  deleteWorkspaceAlertPartyRule: vi.fn(),
  fetchWorkspaceAlertPartyRules: vi.fn().mockResolvedValue([]),
  performWorkspaceAlertAction: vi.fn(),
}));

import TodayPage from "@/app/app/today/page";
import * as endpoints from "@/lib/api/endpoints";

const ACTIVE_SUMMARY = {
  company_id: "company-1",
  total_visible_count: 3,
  active_matters_count: 3,
  intake_matters_count: 0,
  hearings_next_7_days_count: 1,
  upcoming_hearings_total_count: 0,
  upcoming_hearings: [],
  upcoming_hearings_limit: 50,
  recent_matters: [],
  recent_matters_limit: 5,
};

function renderWithQuery(ui: ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("TodayPage smoke", () => {
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    window.localStorage.clear();
    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn() as unknown as typeof globalThis.fetch;
    vi.spyOn(endpoints, "fetchMatterDashboardSummary").mockResolvedValue(ACTIVE_SUMMARY);
    vi.spyOn(endpoints, "fetchWorkspaceActiveAlerts").mockResolvedValue({
      alerts: [],
      next_cursor: null,
    } as unknown as Awaited<ReturnType<typeof endpoints.fetchWorkspaceActiveAlerts>>);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("renders the header while data is loading", () => {
    vi.spyOn(endpoints, "fetchTodayView").mockReturnValue(new Promise(() => {}));
    renderWithQuery(<TodayPage />);
    expect(screen.getByRole("heading", { name: /today/i })).toBeInTheDocument();
  });

  it("links tasks and deadlines to the exact item on the Matter Tasks page", async () => {
    const matter = { id: "m-9", matter_code: "LIT-9", title: "Kapoor v. Meridian" };
    vi.spyOn(endpoints, "fetchTodayView").mockResolvedValue({
      today: "2026-11-24",
      horizon_days: 7,
      hearings_next_7d: [],
      drafts_in_review: [],
      overdue_invoices: [],
      tasks_due_or_overdue: [
        { id: "t-1", matter, title: "File rejoinder", due_on: "2026-11-20", status: "todo", priority: "high", overdue: true },
      ],
      deadlines_next_7d: [
        { id: "d-1", matter, title: "Reply due", due_on: "2026-11-26", severity: "normal", days_until: 2 },
      ],
    } as unknown as endpoints.TodayView);
    renderWithQuery(<TodayPage />);
    const task = await screen.findByRole("link", { name: "LIT-9 — File rejoinder" });
    expect(task).toHaveAttribute("href", "/app/matters/m-9/tasks?task=t-1");
    expect(screen.getByRole("link", { name: "LIT-9 — Reply due" })).toHaveAttribute(
      "href",
      "/app/matters/m-9/tasks?deadline=d-1",
    );
  });

  it("renders empty-state copy when nothing is due today", async () => {
    vi.spyOn(endpoints, "fetchTodayView").mockResolvedValue({
      today: "2026-12-20",
      horizon_days: 7,
      hearings_next_7d: [],
      deadlines_next_7d: [],
      tasks_due_or_overdue: [],
      drafts_in_review: [],
      overdue_invoices: [],
      ip_coverage_actions: [],
    } as unknown as endpoints.TodayView);
    renderWithQuery(<TodayPage />);
    await waitFor(() => {
      expect(screen.getByText("Nothing demanding attention today")).toBeVisible();
    });
  });

  const oneHearingView = (
    truncated: boolean | undefined,
  ): endpoints.TodayView =>
    ({
      today: "2026-05-16",
      horizon_days: 7,
      hearings_next_7d: [
        {
          id: "h1",
          matter: { id: "m1", title: "Matter One", matter_code: "M-1" },
          hearing_on: "2026-05-18",
          forum_name: "Court 7",
          judge_name: null,
          purpose: "Arguments",
        },
      ],
      tasks_due_or_overdue: [],
      drafts_in_review: [],
      overdue_invoices: [],
      deadlines_next_7d: [],
      ...(truncated === undefined
        ? {}
        : {
            stream_limits: { hearings_next_7d: 100 } as Record<
              endpoints.TodayStreamKey,
              number
            >,
            stream_counts: { hearings_next_7d: 100 } as Record<
              endpoints.TodayStreamKey,
              number
            >,
            stream_truncated: { hearings_next_7d: truncated } as Record<
              endpoints.TodayStreamKey,
              boolean
            >,
          }),
    }) as unknown as endpoints.TodayView;

  it("shows the truncation affordance for a capped stream", async () => {
    vi.spyOn(endpoints, "fetchTodayView").mockResolvedValue(
      oneHearingView(true),
    );
    renderWithQuery(<TodayPage />);
    const note = await screen.findByTestId("today-stream-truncated");
    expect(note).toBeInTheDocument();
    expect(note.textContent).toMatch(/Showing the first 100/);
    expect(note.textContent).not.toMatch(/total/i);
  });

  it("does not show the affordance when the stream is not truncated", async () => {
    vi.spyOn(endpoints, "fetchTodayView").mockResolvedValue(
      oneHearingView(false),
    );
    renderWithQuery(<TodayPage />);
    await screen.findByText(/Matter One/);
    expect(
      await screen.findByText("18-05-2026"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("today-stream-truncated")).toBeNull();
  });

  it("degrades gracefully when bounding metadata is absent (old API)", async () => {
    vi.spyOn(endpoints, "fetchTodayView").mockResolvedValue(
      oneHearingView(undefined),
    );
    renderWithQuery(<TodayPage />);
    await screen.findByText(/Matter One/);
    expect(screen.queryByTestId("today-stream-truncated")).toBeNull();
  });

  const ipView = (
    actions: endpoints.TodayIpCoverageAction[],
  ): endpoints.TodayView =>
    ({
      today: "2026-08-16",
      horizon_days: 7,
      hearings_next_7d: [],
      tasks_due_or_overdue: [],
      drafts_in_review: [],
      overdue_invoices: [],
      deadlines_next_7d: [],
      ip_coverage_actions: actions,
    }) as unknown as endpoints.TodayView;

  const ipAction = (
    over: Partial<endpoints.TodayIpCoverageAction> = {},
  ): endpoints.TodayIpCoverageAction => ({
    coverage_id: "cov-1",
    docket_id: "ip-1",
    docket_title: "ACME WORDMARK",
    deadline_title: "Opposition reply",
    due_on: "2026-08-21",
    days_until: 5,
    critical: true,
    kind: "acknowledge",
    responsible_label: "You",
    reason: null,
    ...over,
  });

  it("surfaces an IP deadline the user has not acknowledged", async () => {
    vi.spyOn(endpoints, "fetchTodayView").mockResolvedValue(ipView([ipAction()]));
    renderWithQuery(<TodayPage />);

    const card = await screen.findByTestId("today-ip-coverage-actions");
    expect(within(card).getByText("ACME WORDMARK")).toBeVisible();
    expect(within(card).getByText(/Opposition reply/)).toBeVisible();
    expect(within(card).getByText("Acknowledge")).toBeVisible();
    expect(within(card).getByText(/You hold this and have not acknowledged it/)).toBeVisible();
    expect(within(card).getByTestId("today-ip-action-cov-1")).toHaveAttribute(
      "href",
      "/app/ip/docket#coverage-acknowledgements",
    );
  });

  it("routes a capped IP stream to the real decision and acknowledgement surfaces", async () => {
    vi.spyOn(endpoints, "fetchTodayView").mockResolvedValue({
      ...ipView([ipAction()]),
      stream_limits: { ip_coverage_actions: 1 },
      stream_counts: { ip_coverage_actions: 2 },
      stream_truncated: { ip_coverage_actions: true },
    } as unknown as endpoints.TodayView);
    renderWithQuery(<TodayPage />);

    const card = await screen.findByTestId("today-ip-coverage-actions");
    const note = within(card).getByTestId("today-stream-truncated");
    expect(note).toHaveTextContent("Showing the first 1");
    expect(note).not.toHaveTextContent(/matter list views/i);
    expect(within(note).getByRole("link", { name: "coverage decisions" })).toHaveAttribute(
      "href",
      "/app/ip#coverage-decisions",
    );
    expect(within(note).getByRole("link", { name: "acknowledgements" })).toHaveAttribute(
      "href",
      "/app/ip/docket#coverage-acknowledgements",
    );
  });

  it("says a colleague is waiting when a transfer needs a decision", async () => {
    vi.spyOn(endpoints, "fetchTodayView").mockResolvedValue(
      ipView([
        ipAction({
          kind: "decide_transfer",
          responsible_label: "Priya Raghavan",
          reason: "Covering while I am in hearings.",
        }),
      ]),
    );
    renderWithQuery(<TodayPage />);

    const card = await screen.findByTestId("today-ip-coverage-actions");
    expect(within(card).getByText("Decision needed")).toBeVisible();
    expect(within(card).getByText(/1 colleague is waiting on your decision/)).toBeVisible();
    expect(within(card).getByText(/Priya Raghavan holds this until you accept/)).toBeVisible();
    expect(within(card).getByTestId("today-ip-action-cov-1")).toHaveAttribute(
      "href",
      "/app/ip#coverage-decisions",
    );
  });

  it("does not claim nothing is due while IP coverage is waiting", async () => {
    vi.spyOn(endpoints, "fetchTodayView").mockResolvedValue(ipView([ipAction()]));
    renderWithQuery(<TodayPage />);

    await screen.findByTestId("today-ip-coverage-actions");
    expect(screen.queryByText("Nothing demanding attention today")).toBeNull();
  });

  it("renders nothing for this stream when there is no IP work", async () => {
    vi.spyOn(endpoints, "fetchTodayView").mockResolvedValue(ipView([]));
    renderWithQuery(<TodayPage />);

    await waitFor(() => {
      expect(screen.getByText("Nothing demanding attention today")).toBeVisible();
    });
    expect(screen.queryByTestId("today-ip-coverage-actions")).toBeNull();
  });

  it("keeps a VIEWER's informational Today feed without impossible IP actions", async () => {
    const viewerView = oneHearingView(false);
    vi.spyOn(endpoints, "fetchTodayView").mockResolvedValue({
      ...viewerView,
      ip_coverage_actions: [],
    });
    renderWithQuery(<TodayPage />);

    expect(await screen.findByText(/Matter One/)).toBeVisible();
    expect(screen.queryByTestId("today-ip-coverage-actions")).toBeNull();
    expect(
      screen.queryByRole("link", { name: /Decision needed|Acknowledge/i }),
    ).toBeNull();
    expect(
      screen.queryAllByRole("link").some((link) =>
        (link.getAttribute("href") ?? "").startsWith("/app/ip"),
      ),
    ).toBe(false);
  });

  it("distinguishes overdue, due-today, and upcoming deadlines instead of labeling overdue items in -Xd", async () => {
    const matter = { id: "m-1", matter_code: "ARB-01", title: "Zenith v. Aster" };
    vi.spyOn(endpoints, "fetchTodayView").mockResolvedValue({
      today: "2026-12-20",
      horizon_days: 7,
      hearings_next_7d: [],
      drafts_in_review: [],
      overdue_invoices: [],
      tasks_due_or_overdue: [],
      deadlines_next_7d: [
        {
          id: "d-overdue",
          matter,
          title: "Limitation for Section 34 petition",
          due_on: "2026-12-17",
          severity: "critical",
          days_until: -3,
        },
        {
          id: "d-today",
          matter,
          title: "Affidavit of service",
          due_on: "2026-12-20",
          severity: "normal",
          days_until: 0,
        },
        {
          id: "d-future",
          matter,
          title: "Written submissions",
          due_on: "2026-12-24",
          severity: "normal",
          days_until: 4,
        },
      ],
    } as unknown as endpoints.TodayView);

    renderWithQuery(<TodayPage />);

    expect(
      await screen.findByRole("heading", { name: /Deadlines — due & overdue/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/3d overdue/)).toBeInTheDocument();
    expect(screen.queryByText(/in -3d/)).toBeNull();
    expect(screen.getByText(/Due today/)).toBeInTheDocument();
    expect(screen.getByText(/in 4d/)).toBeInTheDocument();
  });

  it("sorts non-empty streams before zero-count cards while preserving relative priority order", async () => {
    const matter = { id: "m-2", matter_code: "COM-2", title: "Alpha v. Beta" };
    vi.spyOn(endpoints, "fetchTodayView").mockResolvedValue({
      today: "2026-12-20",
      horizon_days: 7,
      hearings_next_7d: [],
      deadlines_next_7d: [],
      tasks_due_or_overdue: [
        { id: "t-1", matter, title: "Draft reply", due_on: "2026-12-21", status: "todo", priority: "high", overdue: false },
      ],
      drafts_in_review: [],
      ip_coverage_actions: [],
      overdue_invoices: [
        {
          id: "inv-1",
          matter,
          invoice_number: "INV-001",
          total_amount_minor: 500000,
          currency: "INR",
          due_on: "2026-12-01",
          days_overdue: 19,
          status: "issued",
        },
      ],
    } as unknown as endpoints.TodayView);

    renderWithQuery(<TodayPage />);

    const grid = await screen.findByTestId("today-streams-grid");
    const ids = Array.from(grid.children).map((el) => el.id);
    expect(ids).toEqual([
      "today-tasks",
      "today-invoices",
      "today-hearings",
      "today-deadlines",
      "today-drafts",
    ]);
    for (const id of ids) {
      expect(document.getElementById(id)).toHaveAttribute("tabindex", "-1");
    }

    const nav = screen.getByTestId("home-needs-you");
    const navLinks = within(nav).getAllByRole("link");
    expect(navLinks.map((link) => link.getAttribute("href"))).toEqual([
      "#today-hearings",
      "#today-deadlines",
      "#today-tasks",
      "#today-drafts",
      "#today-invoices",
    ]);
  });

  it("transfers keyboard focus when clicking a Today count tile and on initial URL hash", async () => {
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;
    window.history.replaceState(null, "", "/app/today#today-tasks");
    try {
      const matter = { id: "m-3", matter_code: "LIT-3", title: "Gamma v. Delta" };
      vi.spyOn(endpoints, "fetchTodayView").mockResolvedValue({
        today: "2026-12-20",
        horizon_days: 7,
        hearings_next_7d: [
          {
            id: "h-1",
            matter,
            hearing_on: "2026-12-21",
            forum_name: "Delhi High Court",
            judge_name: null,
            purpose: "Arguments",
          },
        ],
        deadlines_next_7d: [],
        tasks_due_or_overdue: [
          { id: "t-1", matter, title: "Serve notice", due_on: "2026-12-21", status: "todo", priority: "normal", overdue: false },
        ],
        drafts_in_review: [],
        ip_coverage_actions: [],
        overdue_invoices: [],
      } as unknown as endpoints.TodayView);

      renderWithQuery(<TodayPage />);

      await waitFor(() => {
        expect(document.getElementById("today-tasks")).toHaveFocus();
      });

      const hearingsTile = screen.getByTestId("home-tile-hearings");
      hearingsTile.click();
      await waitFor(() => {
        expect(document.getElementById("today-hearings")).toHaveFocus();
      });
      expect(window.location.hash).toBe("#today-hearings");
      expect(scrollSpy).toHaveBeenCalled();
    } finally {
      window.history.replaceState(null, "", "/app/today");
    }
  });
});
