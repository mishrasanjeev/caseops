/** @vitest-environment jsdom */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  fetchHealthMock,
  fetchCourtCardsMock,
  createCourtCardMock,
  deleteCourtCardMock,
  capabilityMock,
  toastSuccessMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  fetchHealthMock: vi.fn(),
  fetchCourtCardsMock: vi.fn(),
  createCourtCardMock: vi.fn(),
  deleteCourtCardMock: vi.fn(),
  capabilityMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchMatterPortfolioHealth: fetchHealthMock,
  fetchMatterCourtCards: fetchCourtCardsMock,
  createMatterCourtCard: createCourtCardMock,
  deleteMatterCourtCard: deleteCourtCardMock,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (cap: string) => capabilityMock(cap),
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastSuccessMock,
    error: toastErrorMock,
  },
}));

import CourtReportsPage from "@/app/app/court-reports/page";

function wrap(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe("CourtReportsPage (/app/court-reports — WEB-002)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capabilityMock.mockReturnValue(true);
    fetchHealthMock.mockResolvedValue({
      company_id: "c1",
      total_visible_count: 14,
      active_matters_count: 9,
      intake_matters_count: 2,
      hearings_next_7_days_count: 3,
      status_counts: [],
      forum_level_counts: [],
      practice_area_counts: [],
      idle_after_days: 30,
      idle_active_count: 0,
      idle_active_matters: [],
      idle_active_limit: 10,
    });
    fetchCourtCardsMock.mockResolvedValue({
      cards: [
        {
          id: "card-dhc",
          title: "Delhi High Court",
          court_name: "Delhi High Court",
          forum_level: "high_court",
          practice_area: "Commercial",
          position: 0,
          pending_count: 5,
          disposed_count: 3,
          intake_count: 1,
          total_count: 9,
          created_at: "2026-12-29T00:00:00Z",
          updated_at: "2026-12-29T00:00:00Z",
        },
      ],
      available_courts: ["Delhi High Court", "Bombay High Court", "Supreme Court of India"],
    });
    createCourtCardMock.mockResolvedValue({
      id: "card-bhc",
      title: "Bombay High Court",
      court_name: "Bombay High Court",
      forum_level: null,
      practice_area: null,
      position: 1,
      pending_count: 2,
      disposed_count: 1,
      intake_count: 0,
      total_count: 3,
      created_at: "2026-12-29T00:00:00Z",
      updated_at: "2026-12-29T00:00:00Z",
    });
    deleteCourtCardMock.mockResolvedValue(undefined);
  });

  it("renders Court monitoring hub chrome, 4-stat cards, forum_level drilldown, and quick-pick pin flow", async () => {
    wrap(<CourtReportsPage />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Court monitoring" }),
    ).toBeInTheDocument();
    const hub = screen.getByTestId("matters-hub-views");
    expect(within(hub).getByRole("link", { name: "Court monitoring" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    expect(await screen.findByTestId("court-card-pending-card-dhc")).toHaveTextContent("5");
    expect(screen.getByTestId("court-card-disposed-card-dhc")).toHaveTextContent("3");
    expect(screen.getByTestId("court-card-intake-card-dhc")).toHaveTextContent("1");
    expect(screen.getByTestId("court-card-total-card-dhc")).toHaveTextContent("9");
    expect(screen.getByTestId("court-card-drilldown-card-dhc")).toHaveAttribute(
      "href",
      "/app/matters?q=Delhi+High+Court&forum_level=high_court",
    );

    // Pin a new card using quick-pick chip
    fireEvent.click(screen.getByTestId("add-court-card-open"));
    expect(screen.getByTestId("court-card-quick-picks")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("court-card-quick-pick-Bombay High Court"));
    expect((screen.getByTestId("court-card-title") as HTMLInputElement).value).toBe(
      "Bombay High Court",
    );
    expect((screen.getByTestId("court-card-court") as HTMLInputElement).value).toBe(
      "Bombay High Court",
    );
    fireEvent.click(screen.getByTestId("court-card-submit"));

    await waitFor(() => {
      expect(createCourtCardMock).toHaveBeenCalledWith({
        title: "Bombay High Court",
        court_name: "Bombay High Court",
        forum_level: null,
        practice_area: null,
      });
    });
  });

  it("still renders CustomCourtCardsSection when workspace has 0 matters", async () => {
    fetchHealthMock.mockResolvedValue({
      company_id: "c1",
      total_visible_count: 0,
      active_matters_count: 0,
      intake_matters_count: 0,
      hearings_next_7_days_count: 0,
      status_counts: [],
      forum_level_counts: [],
      practice_area_counts: [],
      idle_after_days: 30,
      idle_active_count: 0,
      idle_active_matters: [],
      idle_active_limit: 10,
    });
    fetchCourtCardsMock.mockResolvedValue({ cards: [], available_courts: [] });

    wrap(<CourtReportsPage />);

    expect(await screen.findByTestId("custom-court-cards-section")).toBeInTheDocument();
    expect(screen.getByTestId("add-court-card-open")).toHaveTextContent(/Pin card/i);
  });
});
