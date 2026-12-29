/** @vitest-environment jsdom */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  fetchStatusMock,
  listBookmarksMock,
  listUpdatesMock,
  searchTrackedMock,
  createBookmarkMock,
  refreshBookmarkMock,
  updateBookmarkMock,
  resolveMatterMock,
  searchMatterMock,
  linkMatterMock,
  navigationState,
} = vi.hoisted(() => ({
  fetchStatusMock: vi.fn(),
  listBookmarksMock: vi.fn(),
  listUpdatesMock: vi.fn(),
  searchTrackedMock: vi.fn(),
  createBookmarkMock: vi.fn(),
  refreshBookmarkMock: vi.fn(),
  updateBookmarkMock: vi.fn(),
  resolveMatterMock: vi.fn(),
  searchMatterMock: vi.fn(),
  linkMatterMock: vi.fn(),
  navigationState: { search: "" },
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(navigationState.search),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchCaseTrackingStatus: fetchStatusMock,
  listCaseTrackingBookmarks: listBookmarksMock,
  listCaseTrackingUpdates: listUpdatesMock,
  searchTrackedCases: searchTrackedMock,
  createCaseTrackingBookmark: createBookmarkMock,
  refreshCaseTrackingBookmark: refreshBookmarkMock,
  updateCaseTrackingBookmark: updateBookmarkMock,
}));

vi.mock("@/lib/api/case-tracking-matter-resolution", () => ({
  resolveMatterCase: resolveMatterMock,
  searchMatterCases: searchMatterMock,
  linkMatterCase: linkMatterMock,
}));

vi.mock("@/components/case-tracking/AssistedOfficialCaptureCard", () => ({
  AssistedOfficialCaptureCard: () => null,
}));

vi.mock("@/components/case-tracking/BulkOrderImportBar", () => ({
  BulkOrderImportBar: () => null,
}));

import CaseTrackingPage from "@/app/app/case-tracking/page";

function wrap(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe("CaseTrackingPage WEB-003 flexible search and bookmark lookup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    navigationState.search = "";
    fetchStatusMock.mockResolvedValue({
      enabled: true,
      configured: true,
      provider: "ecourtsindia",
      scheduled_sync_eligible: false,
      scheduled_sync_local_time: "18:00",
      scheduled_sync_window_end_local_time: "20:00",
      scheduled_sync_timezone: "Asia/Kolkata",
    });
    listUpdatesMock.mockResolvedValue({ updates: [] });
  });

  it("allows searching with court name or state alone and displays 'No matching case found' when empty", async () => {
    const user = userEvent.setup();
    listBookmarksMock.mockResolvedValue({ bookmarks: [], total_count: 0, next_cursor: null });
    searchTrackedMock.mockResolvedValue({ provider: "ecourtsindia", results: [] });

    wrap(<CaseTrackingPage />);
    const submit = await screen.findByTestId("case-tracking-search-submit");
    expect(submit).toBeDisabled();

    await user.type(screen.getByTestId("case-tracking-court-name"), "Delhi High Court");
    await user.type(screen.getByTestId("case-tracking-state"), "Delhi");
    expect(submit).toBeEnabled();
    await user.click(submit);

    await waitFor(() =>
      expect(searchTrackedMock).toHaveBeenCalledWith({
        query: null,
        cnr_number: null,
        case_number: null,
        court_code: null,
        court_name: "Delhi High Court",
        state: "Delhi",
      }),
    );
    expect(await screen.findByTestId("case-tracking-search-empty")).toHaveTextContent(
      /No matching case found/i,
    );
  });

  it("shows 'Ready to search' + enabled 'Find matching case' on never-checked incomplete bookmarks and handles empty and matched candidates", async () => {
    const user = userEvent.setup();
    const incompleteBookmark = {
      id: "bm-incomplete",
      company_id: "c1",
      tracked_case_id: "tc-1",
      created_by_membership_id: "m1",
      matter_id: null,
      matter_code: null,
      name: "Acme Infra v. State of Delhi",
      notification_enabled: true,
      is_archived: false,
      created_at: "2026-12-29T00:00:00Z",
      updated_at: "2026-12-29T00:00:00Z",
      archived_at: null,
      update_count: 0,
      tracked_case: {
        id: "tc-1",
        provider: "ecourtsindia",
        cnr_number: null,
        case_number: "WP(C) 402/2026",
        court_code: null,
        court_name: "Delhi High Court",
        case_title: "Acme Infra v. State of Delhi",
        party_names: ["Acme Infra", "State of Delhi"],
        current_status: null,
        current_stage: null,
        next_hearing_on: null,
        last_provider_checked_at: null,
        last_provider_attempted_at: null,
        last_provider_successful_at: null,
        next_provider_refresh_at: null,
        freshness_status: "never_succeeded",
        response_class: null,
        last_operation_id: null,
        provider_health: "degraded",
        manual_refresh_allowed: false,
        manual_refresh_disabled_reason:
          "Add the provider court code or CNR before refreshing this case.",
        can_search_with_available_details: true,
        refresh_cost_minor: 60,
        refresh_currency: "INR",
        last_error: null,
        metadata: {
          can_search_with_available_details: true,
          lookup_readiness: "ready_to_search",
        },
      },
    };
    listBookmarksMock.mockResolvedValue({
      bookmarks: [incompleteBookmark],
      total_count: 1,
      next_cursor: null,
    });
    searchTrackedMock
      .mockResolvedValueOnce({ provider: "ecourtsindia", results: [] })
      .mockResolvedValueOnce({
        provider: "ecourtsindia",
        results: [
          {
            provider: "ecourtsindia",
            cnr_number: "DLHC010099992026",
            case_number: "WP(C) 402/2026",
            court_code: "DLHC01",
            court_name: "Delhi High Court",
            case_title: "Acme Infra v. State of Delhi",
            party_names: ["Acme Infra", "State of Delhi"],
            current_status: "Pending",
            current_stage: "Notice",
            next_hearing_on: "2027-01-20",
            source_url: null,
            provenance_label: "Provider-normalized case status",
          },
        ],
      });
    createBookmarkMock.mockResolvedValue({ ...incompleteBookmark, id: "bm-confirmed" });

    wrap(<CaseTrackingPage />);

    expect(await screen.findByTestId("case-tracking-status-line")).toHaveTextContent(
      /Ready to search/,
    );
    const findBtn = screen.getByTestId("case-tracking-bookmark-find-bm-incomplete");
    expect(findBtn).toBeEnabled();

    // First click returns 0 matches -> shows "No matching case found" cleanly.
    await user.click(findBtn);
    expect(
      await screen.findByTestId("case-tracking-bookmark-no-match-bm-incomplete"),
    ).toHaveTextContent("No matching case found.");

    // Second click returns 1 candidate -> renders inline candidate with Track case action.
    await user.click(findBtn);
    expect(
      await screen.findByTestId("case-tracking-bookmark-candidate-bm-incomplete-0"),
    ).toHaveTextContent("DLHC010099992026");
    await user.click(screen.getByTestId("case-tracking-bookmark-confirm-bm-incomplete-0"));
    await waitFor(() => expect(createBookmarkMock).toHaveBeenCalledTimes(1));
  });
});
