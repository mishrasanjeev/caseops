import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const { CONFLICTS, CANDIDATES } = vi.hoisted(() => {
  const pad = (value: number) => String(value).padStart(2, "0");

  // Cap (3) + 5: the conflict panel stated the count but listed three.
  const CONFLICTS = Array.from({ length: 8 }, (_, index) => ({
    id: `dup-provider-event:${index + 1}`,
    conflict_type: "duplicate_provider_event_id",
    severity: "review",
    provider: "outlook",
    calendar_connection_id: "conn-1",
    provider_event_id: `remote-event-${pad(index + 1)}`,
    duplicate_count: 2,
    source_ids: ["hearing-1", "hearing-2"],
    source_types: ["matter_hearing"],
    sync_ids: ["sync-1", "sync-2"],
    message: "Multiple CaseOps calendar sync records point to the same Outlook event.",
  }));

  // Cap (4) + 5: candidates 5+ and their Approve / Reject actions were unreachable.
  const CANDIDATES = Array.from({ length: 9 }, (_, index) => ({
    id: `candidate-${index + 1}`,
    company_id: "company-1",
    matter_id: "matter-1",
    matter_title: "State v Accused",
    matter_code: "CR-001",
    communication_id: `comm-${index + 1}`,
    thread_key: null,
    status: "needs_review",
    detected_title: `Invitation ${pad(index + 1)}`,
    detected_start_at: "2026-06-15T10:30:00Z",
    detected_end_at: "2026-06-15T11:30:00Z",
    detected_location: null,
    source_preview: null,
    confidence_band: "high",
    duplicate_of_candidate_id: null,
    created_deadline_id: null,
    reviewed_by_membership_id: null,
    reviewed_at: null,
    created_at: "2026-05-24T00:00:00Z",
    updated_at: "2026-05-24T00:00:00Z",
  }));
  return { CONFLICTS, CANDIDATES };
});

vi.mock("@/lib/api/endpoints", () => ({
  extractEmailInvitationCandidates: vi.fn(),
  fetchCalendarEvents: vi.fn().mockResolvedValue({ range_from: "2026-04-01", range_to: "2026-05-31", events: [] }),
  fetchCalendarSummary: vi.fn().mockResolvedValue({ days: [] }),
  fetchCalendarSyncStatus: vi.fn().mockResolvedValue({
    provider_available: true,
    durable_automation: "blocked_pending_provider_approval",
    notification_delivery: "wtd_5_3_foundation_available",
    capabilities: {
      sync_mode: "manual_bounded",
      manual_sync_available: true,
      durable_automation: "blocked_pending_provider_approval",
      notification_delivery: "wtd_5_3_foundation_available",
      email_invitation_candidates: "review_queue_available",
    },
    provider_config: [{ provider: "outlook", configured: true, missing_config_names: [] }],
    conflict_summary: {
      has_conflicts: true,
      candidate_count: CONFLICTS.length,
      duplicate_provider_event_count: CONFLICTS.length,
      changed_event_candidate_count: 0,
      changed_event_detection: "unsupported_no_provider_snapshot",
    },
    conflict_candidates: CONFLICTS,
    connections: [],
    syncs: [],
  }),
  fetchGmailMailboxStatus: vi.fn().mockResolvedValue({
    provider: "gmail",
    configured: false,
    webhook_configured: false,
    missing_config_names: [],
    missing_webhook_config_names: [],
    connections: [],
  }),
  importRecentGmailMessages: vi.fn(),
  listCalendarConnections: vi.fn().mockResolvedValue({
    provider: "outlook",
    provider_available: true,
    unavailable_reason: null,
    durable_automation: "blocked_pending_provider_approval",
    connections: [],
  }),
  listEmailInvitationCandidates: vi.fn().mockResolvedValue({
    candidates: CANDIDATES,
    pending_count: CANDIDATES.length,
    duplicate_count: 0,
  }),
  listCalendarDateSuggestions: vi.fn().mockResolvedValue({
    suggestions: [],
    review_required_count: 0,
  }),
  extractCalendarDateSuggestions: vi.fn(),
  reviewCalendarDateSuggestion: vi.fn(),
  fetchCalendarEventDetail: vi.fn(),
  updateCalendarEvent: vi.fn(),
  fetchCalendarDailyBriefing: vi.fn(),
  fetchCalendarAvailability: vi.fn(),
  previewCalendarSync: vi.fn(),
  deleteHearingFromGoogleCalendar: vi.fn(),
  syncHearingToGoogleCalendar: vi.fn(),
  syncHearingToOutlook: vi.fn(),
  syncTaskToGoogleCalendar: vi.fn(),
  syncTaskToOutlook: vi.fn(),
  syncDeadlineToGoogleCalendar: vi.fn(),
  syncDeadlineToOutlook: vi.fn(),
  reviewEmailInvitationCandidate: vi.fn(),
  revokeCalendarConnection: vi.fn(),
  revokeGmailMailboxConnection: vi.fn(),
  startGmailMailboxConnection: vi.fn(),
  startGmailWatch: vi.fn(),
  startGoogleCalendarConnection: vi.fn(),
  startOutlookCalendarConnection: vi.fn(),
  syncGoogleCalendarVisibleRange: vi.fn(),
  syncOutlookVisibleRange: vi.fn(),
}));

vi.mock("@/lib/capabilities", () => ({ useCapability: () => true }));

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));

import CalendarPage from "./page";

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CalendarPage />
    </QueryClientProvider>,
  );
}

describe("CalendarPage review lists", () => {
  it("states the conflict candidate count and reaches every candidate", async () => {
    renderPage();

    const status = await screen.findByTestId("calendar-conflict-status");
    expect(within(status).getByText(/remote-event-01/)).toBeInTheDocument();
    expect(within(status).getByTestId("calendar-conflict-candidates-cap-count")).toHaveTextContent(
      "Showing 3 of 8 candidates.",
    );
    expect(within(status).queryByText(/remote-event-04/)).not.toBeInTheDocument();

    fireEvent.click(within(status).getByRole("button", { name: "Show all 8" }));

    for (const row of CONFLICTS) {
      expect(within(status).getByText(new RegExp(row.provider_event_id))).toBeInTheDocument();
    }
  });

  it("states the invitation candidate count and reaches every review action", async () => {
    renderPage();

    expect(await screen.findByText("Invitation 01")).toBeInTheDocument();
    const panel = screen.getByTestId("calendar-email-candidates-panel");
    expect(within(panel).getByTestId("calendar-email-candidates-cap-count")).toHaveTextContent(
      "Showing 4 of 9 candidates.",
    );
    expect(within(panel).queryByText("Invitation 05")).not.toBeInTheDocument();

    fireEvent.click(within(panel).getByRole("button", { name: "Show all 9" }));

    for (const row of CANDIDATES) {
      expect(within(panel).getByText(row.detected_title)).toBeInTheDocument();
      expect(within(panel).getByTestId(`calendar-email-candidate-approve-${row.id}`)).toBeInTheDocument();
    }
  });
});
