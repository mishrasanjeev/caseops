import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  fetchCauseListDigestPreviewMock,
  fetchCauseListWatchlistMock,
  fetchLiveDisplayBoardsMock,
  pollLiveDisplayBoardsMock,
  updateCauseListWatchlistMock,
  toastSuccessMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  fetchCauseListDigestPreviewMock: vi.fn(),
  fetchCauseListWatchlistMock: vi.fn(),
  fetchLiveDisplayBoardsMock: vi.fn(),
  pollLiveDisplayBoardsMock: vi.fn(),
  updateCauseListWatchlistMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("@/lib/api/dec22-enhancements", () => ({
  fetchCauseListDigestPreview: fetchCauseListDigestPreviewMock,
  fetchCauseListWatchlist: fetchCauseListWatchlistMock,
  fetchLiveDisplayBoards: fetchLiveDisplayBoardsMock,
  pollLiveDisplayBoards: pollLiveDisplayBoardsMock,
  updateCauseListWatchlist: updateCauseListWatchlistMock,
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccessMock, error: toastErrorMock },
}));

import { LiveCauseListOperationsPanel } from "./LiveCauseListOperationsPanel";

function renderWithQuery(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const SAMPLE_BOARD = {
  listing_date: "2026-12-28",
  checked_at: "2026-12-28T05:30:00Z",
  from_cache: false,
  portals_checked: ["delhi_hc_board", "nclat_board"],
  portals_unavailable: {},
  courtrooms: [
    {
      portal_key: "delhi_hc_board",
      court_name: "High Court of Delhi",
      bench_name: "Principal Seat",
      court_number: "3",
      running_item_number: "11",
      running_case_number: "W.P.(C) 4099/2026",
      running_case_title: "Alpha v. State",
      session_status: "in_session",
      source_url: "https://delhihighcourt.nic.in/app/physical-display-board",
      updated_at: "2026-12-28T05:30:00Z",
    },
  ],
  matched_matters: [
    {
      matter_id: "matter-1",
      matter_code: "MTR-2026-041",
      matter_title: "Horizon Infra v. Union of India",
      court_name: "High Court of Delhi",
      court_number: "3",
      listed_item_number: "14",
      running_item_number: "11",
      items_away: 3,
      proximity_status: "approaching" as const,
      source_url: "https://delhihighcourt.nic.in/app/physical-display-board",
    },
  ],
  notifications: {
    changes_detected: 1,
    change_kinds: { display_board_approaching: 1 },
    intents_enqueued: 2,
    intents_dispatched: 2,
    channel_counts: { in_app: 1, email: 1 },
    portal_intents_enqueued: 0,
  },
};

describe("LiveCauseListOperationsPanel", () => {
  beforeEach(() => {
    fetchCauseListDigestPreviewMock.mockReset();
    fetchCauseListWatchlistMock.mockReset();
    fetchLiveDisplayBoardsMock.mockReset();
    pollLiveDisplayBoardsMock.mockReset();
    updateCauseListWatchlistMock.mockReset();
    toastSuccessMock.mockReset();
    toastErrorMock.mockReset();

    fetchLiveDisplayBoardsMock.mockResolvedValue(SAMPLE_BOARD);
    pollLiveDisplayBoardsMock.mockResolvedValue(SAMPLE_BOARD);
    fetchCauseListWatchlistMock.mockResolvedValue({
      items: [
        {
          id: "wl-1",
          watch_kind: "advocate",
          term: "Adv. Meera Nair",
          created_at: "2026-12-26T00:00:00Z",
        },
      ],
    });
    updateCauseListWatchlistMock.mockResolvedValue({
      items: [
        {
          id: "wl-1",
          watch_kind: "advocate",
          term: "Adv. Meera Nair",
          created_at: "2026-12-26T00:00:00Z",
        },
        {
          id: "wl-2",
          watch_kind: "firm",
          term: "Apex Legal LLP",
          created_at: "2026-12-26T00:01:00Z",
        },
      ],
    });
    fetchCauseListDigestPreviewMock.mockResolvedValue({
      listing_date: "2026-12-28",
      slot: "morning",
      company_name: "Aster Legal",
      total_matters: 1,
      subject: "CaseOps Morning Final Board — 28 Dec 2026 (1 matter)",
      plain_text_body: "Aster Legal — Morning Final Board\n=== High Court of Delhi (1) ===",
      groups: [],
    });
  });

  it("renders live courtroom display board matches, polls on demand, manages watchlist, and previews digest", async () => {
    const user = userEvent.setup();
    renderWithQuery(<LiveCauseListOperationsPanel listingDate="2026-12-28" />);

    expect(await screen.findByTestId("display-board-matched-matters")).toBeVisible();
    expect(screen.getByText("MTR-2026-041")).toBeVisible();
    expect(screen.getByText("3 away")).toBeVisible();
    expect(screen.getByText("Item 11")).toBeVisible();

    await user.click(screen.getByTestId("display-board-poll-btn"));
    await waitFor(() => expect(pollLiveDisplayBoardsMock).toHaveBeenCalledWith("2026-12-28"));
    expect(toastSuccessMock).toHaveBeenCalled();

    // Switch to Watchlist tab and add a law firm term.
    await user.click(screen.getByTestId("live-ops-tab-watchlist"));
    expect(await screen.findByText("Adv. Meera Nair")).toBeVisible();
    await user.selectOptions(screen.getByTestId("watchlist-kind-select"), "firm");
    await user.type(screen.getByTestId("watchlist-term-input"), "Apex Legal LLP");
    await user.click(screen.getByTestId("watchlist-add-btn"));
    await waitFor(() =>
      expect(updateCauseListWatchlistMock).toHaveBeenCalledWith([
        { watch_kind: "advocate", term: "Adv. Meera Nair" },
        { watch_kind: "firm", term: "Apex Legal LLP" },
      ]),
    );

    // Switch to Alert channels & firm digest tab and preview digest.
    await user.click(screen.getByTestId("live-ops-tab-channels"));
    expect(screen.getByTestId("causelist-phone-optin-link")).toHaveAttribute(
      "href",
      "/app/notification-preferences",
    );
    await user.click(screen.getByTestId("preview-digest-btn"));
    expect(await screen.findByTestId("digest-preview-output")).toHaveTextContent(
      "CaseOps Morning Final Board",
    );
  });
});
