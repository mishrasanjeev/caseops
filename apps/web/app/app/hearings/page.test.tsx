import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchMatterHearingFollowUpMock, fetchMatterHearingPortfolioMock, useCapabilityMock } = vi.hoisted(() => ({
  fetchMatterHearingFollowUpMock: vi.fn(),
  fetchMatterHearingPortfolioMock: vi.fn(),
  useCapabilityMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchMatterHearingFollowUp: fetchMatterHearingFollowUpMock,
  fetchMatterHearingPortfolio: fetchMatterHearingPortfolioMock,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: useCapabilityMock,
}));

import HearingsPage from "@/app/app/hearings/page";
import { formatLegalDate } from "@/lib/dates";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("HearingsPage (portfolio aggregate)", () => {
  beforeEach(() => {
    fetchMatterHearingFollowUpMock.mockReset();
    fetchMatterHearingFollowUpMock.mockResolvedValue({
      company_id: "company-1",
      overdue_matters: [],
      missing_date_matters: [],
      overdue_count: 0,
      missing_date_count: 0,
      limit: 200,
      truncated: false,
    });
    fetchMatterHearingPortfolioMock.mockReset();
    useCapabilityMock.mockReset();
    useCapabilityMock.mockReturnValue(false);
  });

  it("renders the Hearings header and aggregates matters", async () => {
    fetchMatterHearingPortfolioMock.mockResolvedValue({
      company_id: "company-1",
      matters: [
        {
          id: "m1",
          matter_code: "ACME-1",
          title: "Acme v Smith",
          status: "active",
          practice_area: "Commercial",
          forum_level: "high_court",
          next_hearing_on: "2026-05-01",
          created_at: "2026-04-01T00:00:00Z",
          updated_at: "2026-04-15T00:00:00Z",
        },
      ],
      total_count: 1,
      limit: 500,
      truncated: false,
      date: null,
    });
    render(withClient(<HearingsPage />));
    expect(
      screen.getByRole("heading", { level: 1, name: "Hearings" }),
    ).toBeInTheDocument();
    await waitFor(() => expect(fetchMatterHearingPortfolioMock).toHaveBeenCalledWith({
      date: undefined,
      upcoming: true,
      limit: 50,
      cursor: null,
      include_total: true,
    }));
  });

  it("BUG-005: removes Sync in matter text/icon and formats dates as DD-MM-YYYY inside hidden-scroll containers", async () => {
    useCapabilityMock.mockImplementation((cap: string) => cap === "calendar:sync");
    fetchMatterHearingPortfolioMock.mockResolvedValue({
      company_id: "company-1",
      matters: [
        {
          id: "m1",
          matter_code: "ACME-1",
          title: "Acme v Smith",
          status: "active",
          practice_area: "Commercial",
          forum_level: "high_court",
          next_hearing_on: "2026-05-01",
          created_at: "2026-04-01T00:00:00Z",
          updated_at: "2026-04-15T00:00:00Z",
        },
      ],
      total_count: 1,
      limit: 500,
      truncated: false,
      date: null,
      // Pin the server day so the fixed 1 May listing stays upcoming.
      today: "2026-04-20",
    });
    render(withClient(<HearingsPage />));
    expect(await screen.findByText("Acme v Smith")).toBeInTheDocument();
    expect(screen.getByText("01-05-2026")).toBeInTheDocument();
    expect(screen.queryByTestId("hearings-sync-affordance")).not.toBeInTheDocument();
    expect(screen.queryByText(/sync in matter/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/upcoming hearing/i)).not.toBeInTheDocument();
    const scrollBox = screen.getByTestId("hearings-list-scroll-next-7-30");
    expect(scrollBox).toHaveClass("max-h-[26rem]", "overflow-y-auto", "overscroll-contain", "scrollbar-none");
  });

  // 6 December 2026: below 1024 px the hearings come first and the date filter
  // opens from a button. jsdom applies no stylesheet, so this pins the classes
  // that do the hiding; the browser spec proves what is seen.
  it("keeps the cut-off notice outside the filter card, which is closed on a narrow screen", async () => {
    fetchMatterHearingPortfolioMock.mockResolvedValue({
      company_id: "company-1", matters: [], total_count: 730, limit: 50, truncated: true, next_cursor: "hearings-page-2", date: null,
    });
    render(withClient(<HearingsPage />));
    const count = await screen.findByTestId("hearings-count");
    expect(count).toHaveTextContent("730 hearings; showing first 50");
    const card = document.getElementById("hearing-filters") as HTMLElement;
    expect(card).toHaveClass("max-lg:hidden");
    expect(card).not.toContainElement(count);
    expect(count.closest(".max-lg\\:hidden, .lg\\:hidden, .hidden")).toBeNull();
  });

  it("puts the date filter behind a Filters button below 1024 px and counts a chosen date", async () => {
    const user = userEvent.setup();
    fetchMatterHearingPortfolioMock.mockResolvedValue({
      company_id: "company-1", matters: [], total_count: 0, limit: 500, truncated: false, date: null,
    });
    render(withClient(<HearingsPage />));

    const toggle = screen.getByTestId("hearing-filters-toggle");
    const card = document.getElementById("hearing-filters") as HTMLElement;
    expect(card).toContainElement(screen.getByLabelText("Exact hearing date"));
    expect(toggle.parentElement).toHaveClass("lg:hidden");
    expect(toggle).toHaveAccessibleName("Filters");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveAttribute("aria-controls", "hearing-filters");
    expect(card).toHaveClass("max-lg:hidden");

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(card).not.toHaveClass("max-lg:hidden");
    await user.type(screen.getByLabelText("Exact hearing date"), "2026-10-05");
    expect(toggle).toHaveAccessibleName("Filters (1)");
    // Choosing a date does not close the filter under the person's hands.
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    await user.click(screen.getByRole("button", { name: "Clear date" }));
    expect(toggle).toHaveAccessibleName("Filters");
  });

  it("loads only the selected exact hearing date", async () => {
    const user = userEvent.setup();
    fetchMatterHearingPortfolioMock.mockResolvedValue({
      company_id: "company-1",
      matters: [],
      total_count: 0,
      limit: 500,
      truncated: false,
      date: null,
    });
    render(withClient(<HearingsPage />));

    await user.type(screen.getByLabelText("Exact hearing date"), "2026-10-05");

    await waitFor(() =>
      expect(fetchMatterHearingPortfolioMock).toHaveBeenLastCalledWith({
        date: "2026-10-05",
        upcoming: undefined,
        limit: 50,
        cursor: null,
        include_total: true,
      }),
    );
  });

  it("puts exact-date results first and hides unrelated follow-up queues while filtered", async () => {
    const user = userEvent.setup();
    fetchMatterHearingPortfolioMock.mockResolvedValue({
      company_id: "company-1",
      matters: [
        {
          id: "m-selected",
          matter_code: "DATE-1",
          title: "Selected-date matter",
          status: "active",
          practice_area: "Civil",
          forum_level: "high_court",
          next_hearing_on: "2026-10-05",
          created_at: "2026-04-01T00:00:00Z",
          updated_at: "2026-04-15T00:00:00Z",
        },
      ],
      total_count: 1,
      limit: 500,
      truncated: false,
      date: "2026-10-05",
    });
    fetchMatterHearingFollowUpMock.mockResolvedValue({
      company_id: "company-1",
      overdue_matters: [],
      missing_date_matters: [],
      overdue_count: 4,
      missing_date_count: 12,
      limit: 200,
      truncated: false,
    });
    render(withClient(<HearingsPage />));

    await user.type(screen.getByLabelText("Exact hearing date"), "2026-10-05");

    expect(await screen.findByText("Selected-date matter")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: `${formatLegalDate("2026-10-05")} (1)` })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Past listing date (4)" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Missing hearing date (12)" })).toBeNull();
  });

  it("surfaces overdue and missing hearing follow-up queues", async () => {
    fetchMatterHearingPortfolioMock.mockResolvedValue({
      company_id: "company-1",
      matters: [],
      total_count: 0,
      limit: 500,
      truncated: false,
      date: null,
    });
    fetchMatterHearingFollowUpMock.mockResolvedValue({
      company_id: "company-1",
      overdue_matters: [
        {
          id: "m-overdue",
          matter_code: "OD-1",
          title: "Overdue matter",
          status: "active",
          practice_area: "Civil",
          forum_level: "high_court",
          next_hearing_on: "2026-05-01",
          created_at: "2026-04-01T00:00:00Z",
          updated_at: "2026-04-15T00:00:00Z",
        },
      ],
      missing_date_matters: [
        {
          id: "m-missing",
          matter_code: "MD-1",
          title: "Missing date matter",
          status: "active",
          practice_area: "Civil",
          forum_level: "high_court",
          next_hearing_on: null,
          created_at: "2026-04-01T00:00:00Z",
          updated_at: "2026-04-15T00:00:00Z",
        },
      ],
      overdue_count: 1,
      missing_date_count: 1,
      limit: 200,
      truncated: false,
    });

    render(withClient(<HearingsPage />));

    expect(await screen.findByText("Past listing date (1)")).toBeInTheDocument();
    expect(screen.getByText("Missing hearing date (1)")).toBeInTheDocument();
    expect(screen.getByText("Overdue matter")).toBeInTheDocument();
    expect(screen.getByText("Missing date matter")).toBeInTheDocument();
    expect(screen.queryByText(/Showing 1 of/)).toBeNull();
  });

  it("pages upcoming hearings with limit 50, cursor pagination, and include_total only on page 1", async () => {
    const firstPageMatter = {
      id: "m-page-1",
      matter_code: "H-1",
      title: "First page hearing",
      status: "active",
      practice_area: "Commercial",
      forum_level: "high_court",
      next_hearing_on: "2026-04-22",
      created_at: "2026-04-01T00:00:00Z",
      updated_at: "2026-04-15T00:00:00Z",
    };
    const secondPageMatter = {
      id: "m-page-2",
      matter_code: "H-2",
      title: "Second page hearing",
      status: "active",
      practice_area: "Commercial",
      forum_level: "high_court",
      next_hearing_on: "2026-06-15",
      created_at: "2026-04-01T00:00:00Z",
      updated_at: "2026-04-15T00:00:00Z",
    };
    fetchMatterHearingPortfolioMock.mockImplementation(
      async ({ cursor }: { cursor?: string | null }) =>
        cursor === "hearings-cursor-2"
          ? {
              company_id: "company-1",
              matters: [secondPageMatter],
              total_count: null,
              limit: 50,
              truncated: false,
              next_cursor: null,
              date: null,
              today: "2026-04-20",
            }
          : {
              company_id: "company-1",
              matters: [firstPageMatter],
              total_count: 2,
              limit: 50,
              truncated: true,
              next_cursor: "hearings-cursor-2",
              date: null,
              today: "2026-04-20",
            },
    );

    const user = userEvent.setup();
    render(withClient(<HearingsPage />));

    expect(await screen.findByText("First page hearing")).toBeInTheDocument();
    expect(screen.queryByText("Second page hearing")).toBeNull();
    expect(screen.getByTestId("hearings-count")).toHaveTextContent(
      "2 hearings; showing first 1",
    );
    expect(fetchMatterHearingPortfolioMock).toHaveBeenCalledWith({
      date: undefined,
      upcoming: true,
      limit: 50,
      cursor: null,
      include_total: true,
    });

    await user.click(screen.getByRole("button", { name: "Load more hearings" }));

    expect(await screen.findByText("Second page hearing")).toBeInTheDocument();
    expect(fetchMatterHearingPortfolioMock).toHaveBeenLastCalledWith({
      date: undefined,
      upcoming: true,
      limit: 50,
      cursor: "hearings-cursor-2",
      include_total: false,
    });
    expect(screen.queryByTestId("hearings-count")).toBeNull();
    expect(screen.queryByRole("button", { name: "Load more hearings" })).toBeNull();
  });

  it("B4-ADJ-15 pages a follow-up queue to its last matter", async () => {
    fetchMatterHearingPortfolioMock.mockResolvedValue({
      company_id: "company-1", matters: [], total_count: 0, limit: 50, truncated: false, next_cursor: null, date: null,
    });
    const overdue = Array.from({ length: 53 }, (_, index) => ({
      id: `m-overdue-${index}`, matter_code: `OD-${index}`, title: `Overdue matter ${index}`, status: "active",
      practice_area: "Civil", forum_level: "high_court", next_hearing_on: "2026-05-01",
      created_at: "2026-04-01T00:00:00Z", updated_at: "2026-04-15T00:00:00Z",
    }));
    fetchMatterHearingFollowUpMock.mockImplementation(
      async ({ queue, cursor, limit, include_total }: { queue: string; cursor?: string | null; limit: number; include_total?: boolean }) => {
        if (queue !== "overdue") {
          return {
            company_id: "company-1",
            overdue_matters: [],
            missing_date_matters: [],
            overdue_count: include_total === false ? null : overdue.length,
            missing_date_count: include_total === false ? null : 0,
            limit,
            offset: 0,
            truncated: false,
            next_cursor: null,
          };
        }
        const start = cursor === "overdue-page-2" ? 50 : 0;
        const slice = overdue.slice(start, start + limit);
        const hasMore = start + limit < overdue.length;
        return {
          company_id: "company-1",
          overdue_matters: slice,
          missing_date_matters: [],
          overdue_count: include_total === false ? null : overdue.length,
          missing_date_count: include_total === false ? null : 0,
          limit,
          offset: 0,
          truncated: hasMore,
          next_cursor: hasMore ? "overdue-page-2" : null,
        };
      },
    );
    const user = userEvent.setup();
    render(withClient(<HearingsPage />));
    expect(await screen.findByRole("heading", { name: "Past listing date (53)" })).toBeInTheDocument();
    expect(screen.getByText("Showing 50 of 53.")).toBeInTheDocument();
    expect(screen.queryByText("Overdue matter 52")).toBeNull();
    expect(fetchMatterHearingFollowUpMock).toHaveBeenCalledWith({
      queue: "overdue",
      limit: 50,
      cursor: null,
      include_total: true,
    });
    // No unfiltered matter-list detour: the rest loads in place.
    expect(screen.queryByRole("link", { name: "open the matter list" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Load more past-listing matters" }));
    expect(await screen.findByText("Overdue matter 52")).toBeInTheDocument();
    expect(fetchMatterHearingFollowUpMock).toHaveBeenCalledWith({
      queue: "overdue",
      limit: 50,
      cursor: "overdue-page-2",
      include_total: false,
    });
    expect(screen.queryByText(/Showing \d+ of 53/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Load more past-listing matters" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Missing hearing date (0)" })).toBeInTheDocument();
  });

  it("B4-ADJ-15 shows a retryable error when a follow-up queue cannot load", async () => {
    fetchMatterHearingPortfolioMock.mockResolvedValue({
      company_id: "company-1", matters: [], total_count: 0, limit: 500, truncated: false, date: null,
    });
    fetchMatterHearingFollowUpMock.mockRejectedValue(new Error("network"));
    render(withClient(<HearingsPage />));
    expect(await screen.findByText("Could not load the past listing date queue")).toBeInTheDocument();
    expect(screen.getByText("Could not load the missing hearing date queue")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Try again" })).toHaveLength(2);
  });

  it("Aishwarya 2026-12-03 row 2: one Past listing date section, each matter once", async () => {
    // Earlier fixtures filled only one of the two reads, so the duplicate never
    // showed. Production had past-dated matters in both: the follow-up queue
    // (6, Active only) and the portfolio bucket (7, every open status).
    const row = (id: string, title: string, status: string, next: string) => ({
      id, matter_code: id.toUpperCase(), title, status, practice_area: "Civil",
      forum_level: "high_court", next_hearing_on: next,
      created_at: "2026-04-01T00:00:00Z", updated_at: "2026-04-15T00:00:00Z",
    });
    const past = [
      row("p-active", "Past active matter", "active", "2026-11-20"),
      row("p-intake", "Past intake matter", "intake", "2026-11-28"),
      row("p-hold", "Past on-hold matter", "on_hold", "2026-12-02"),
    ];
    const upcoming = [
      row("u-today", "Listed today matter", "active", "2026-12-03"),
      row("u-later", "Listed later matter", "active", "2027-02-10"),
    ];
    fetchMatterHearingPortfolioMock.mockImplementation(async ({ upcoming: onlyUpcoming }: { upcoming?: boolean }) => {
      const matters = onlyUpcoming ? upcoming : [...past, ...upcoming];
      return {
        company_id: "company-1", matters, total_count: matters.length, limit: 500,
        truncated: false, date: null, today: "2026-12-03",
      };
    });
    fetchMatterHearingFollowUpMock.mockImplementation(async ({ queue }: { queue: string }) => ({
      company_id: "company-1",
      overdue_matters: queue === "overdue" ? past : [],
      missing_date_matters: [],
      overdue_count: past.length,
      missing_date_count: 0,
      limit: 50,
      offset: 0,
      truncated: false,
      today: "2026-12-03",
    }));

    render(withClient(<HearingsPage />));

    expect(await screen.findByRole("heading", { name: "Past listing date (3)" })).toBeInTheDocument();
    expect(await screen.findByText("Listed later matter")).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { name: /Past listing date/ })).toHaveLength(1);
    for (const title of [...past, ...upcoming].map((m) => m.title)) {
      expect(screen.getAllByText(title)).toHaveLength(1);
    }
    // "Today" is the server's tenant day, so a hearing listed today is upcoming.
    expect(screen.getByRole("heading", { name: "This week (1)" })).toBeInTheDocument();
    expect(fetchMatterHearingPortfolioMock).toHaveBeenCalledWith({
      date: undefined,
      upcoming: true,
      limit: 50,
      cursor: null,
      include_total: true,
    });
  });

  it("surfaces an error state when hearing portfolio loading fails", async () => {
    fetchMatterHearingPortfolioMock.mockRejectedValue(new Error("network"));
    render(withClient(<HearingsPage />));
    expect(
      await screen.findByText(/Could not load hearings/i),
    ).toBeInTheDocument();
  });

  it("with no hearing, says in one sentence what appears here and gives one way on; a date that finds nothing gives none", async () => {
    const user = userEvent.setup();
    fetchMatterHearingPortfolioMock.mockResolvedValue({
      company_id: "company-1", matters: [], total_count: 0, limit: 500, truncated: false, date: null,
    });
    render(withClient(<HearingsPage />));
    expect(await screen.findByText("No upcoming hearings")).toBeVisible();
    expect(screen.getByText("A matter's next hearing appears here once its date is recorded on the matter.")).toBeVisible();
    expect(screen.getByTestId("hearings-empty-open-matters")).toHaveAttribute("href", "/app/matters");

    await user.type(screen.getByLabelText("Exact hearing date"), "2026-10-05");
    expect(await screen.findByText("No hearings on this date")).toBeVisible();
    expect(screen.queryByTestId("hearings-empty-open-matters")).not.toBeInTheDocument();
  });
});
