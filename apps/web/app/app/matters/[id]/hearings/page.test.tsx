import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  analyzeAffidavitIntelligenceMock,
  completeMatterHearingMock,
  createValidatedCourtOrderAndExtractMock,
  fetchMockHearingReadinessMock,
  completeMockHearingMock,
  fetchCalendarSyncStatusMock,
  fetchMatterComplianceMock,
  fetchNextHearingHistoryMock,
  fetchHearingCoachMock,
  fetchMockHearingsMock,
  fetchProceedingIntelligenceMock,
  generateHearingCoachMock,
  decideNextHearingSuggestionMock,
  listMatterRemindersMock,
  retryMatterAttachmentMock,
  startMockHearingMock,
  submitMockHearingResponseMock,
  syncHearingToOutlookMock,
  updateMatterComplianceItemMock,
  updateMatterHearingDetailsMock,
  updateMatterHearingMock,
  workspaceData,
  useCapabilityMock,
} = vi.hoisted(() => ({
  analyzeAffidavitIntelligenceMock: vi.fn(),
  completeMatterHearingMock: vi.fn(),
  createValidatedCourtOrderAndExtractMock: vi.fn(),
  fetchMockHearingReadinessMock: vi.fn(),
  completeMockHearingMock: vi.fn(),
  fetchCalendarSyncStatusMock: vi.fn(),
  fetchMatterComplianceMock: vi.fn(),
  fetchNextHearingHistoryMock: vi.fn(),
  fetchHearingCoachMock: vi.fn(),
  fetchMockHearingsMock: vi.fn(),
  fetchProceedingIntelligenceMock: vi.fn(),
  generateHearingCoachMock: vi.fn(),
  decideNextHearingSuggestionMock: vi.fn(),
  listMatterRemindersMock: vi.fn(),
  retryMatterAttachmentMock: vi.fn(),
  startMockHearingMock: vi.fn(),
  submitMockHearingResponseMock: vi.fn(),
  syncHearingToOutlookMock: vi.fn(),
  updateMatterComplianceItemMock: vi.fn(),
  updateMatterHearingDetailsMock: vi.fn(),
  updateMatterHearingMock: vi.fn(),
  workspaceData: {
    current: {
      matter: { id: "m1", matter_code: "X", title: "T", status: "active" },
      hearings: [],
      attachments: [{ id: "att1" }, { id: "att-1" }],
      invoices: [],
      time_entries: [],
      activity: [],
      tasks: [],
      notes: [],
      court_orders: [],
      cause_list_entries: [],
    } as unknown,
  },
  useCapabilityMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  analyzeAffidavitIntelligence: analyzeAffidavitIntelligenceMock,
  fetchMockHearingReadiness: fetchMockHearingReadinessMock,
  completeMockHearing: completeMockHearingMock,
  createMatterHearing: vi.fn(),
  fetchNotificationPreferences: vi.fn().mockResolvedValue({ tenant: { channels: {} } }),
  createMatterCourtOrder: vi.fn().mockResolvedValue({ id: "order-new" }),
  uploadMatterAttachment: vi.fn().mockResolvedValue({ id: "att-new" }),
  decideNextHearingSuggestion: decideNextHearingSuggestionMock,
  fetchCalendarSyncStatus: fetchCalendarSyncStatusMock,
  fetchHearingCoach: fetchHearingCoachMock,
  fetchMatterCompliance: fetchMatterComplianceMock,
  fetchMockHearings: fetchMockHearingsMock,
  fetchNextHearingHistory: fetchNextHearingHistoryMock,
  fetchProceedingIntelligence: fetchProceedingIntelligenceMock,
  generateHearingCoach: generateHearingCoachMock,
  listMatterReminders: listMatterRemindersMock,
  pullMatterCourtSync: vi.fn(),
  retryMatterAttachment: retryMatterAttachmentMock,
  startMockHearing: startMockHearingMock,
  submitMockHearingResponse: submitMockHearingResponseMock,
  syncHearingToOutlook: syncHearingToOutlookMock,
  updateMatterComplianceItem: updateMatterComplianceItemMock,
  updateMatterHearing: updateMatterHearingMock,
}));

vi.mock("@/lib/api/matter-workflows", () => ({
  completeMatterHearing: completeMatterHearingMock,
  createValidatedCourtOrderAndExtract: createValidatedCourtOrderAndExtractMock,
  updateMatterHearingDetails: updateMatterHearingDetailsMock,
}));

vi.mock("@/lib/use-matter-workspace", () => ({
  useMatterWorkspace: () => ({ data: workspaceData.current }),
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (cap: string) => useCapabilityMock(cap),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "m1" }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import MatterHearingsPage from "@/app/app/matters/[id]/hearings/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

type ReadinessAction =
  | "start_session"
  | "run_affidavit_intelligence"
  | "wait_for_processing"
  | "mark_affidavit"
  | "upload_affidavit"
  | "none";

function readiness(nextAction: ReadinessAction, overrides: Record<string, unknown> = {}) {
  const ready = nextAction === "start_session";
  return {
    matter_id: "m1",
    ready,
    checks: [
      { key: "matter_operational", label: "Matter is open", status: "met", detail: "Open matter." },
      {
        key: "affidavit_document",
        label: "Affidavit uploaded and marked",
        status: nextAction === "upload_affidavit" || nextAction === "mark_affidavit" ? "missing" : "met",
        detail: "1 marked affidavit.",
      },
      { key: "affidavit_text", label: "Affidavit text readable", status: "met", detail: "Searchable text is available." },
      {
        key: "affidavit_run",
        label: "Affidavit intelligence run completed",
        status: ready ? "met" : "missing",
        detail: ready ? "Latest analysis completed." : "No completed affidavit intelligence run yet.",
      },
      {
        key: "question_bank",
        label: "Source-backed questions available",
        status: ready ? "met" : "missing",
        detail: ready ? "3 questions." : "No source-backed questions yet.",
      },
    ],
    next_action: nextAction,
    next_action_attachment_id: nextAction === "run_affidavit_intelligence" ? "att-aff" : null,
    next_action_detail:
      nextAction === "run_affidavit_intelligence"
        ? "Run affidavit intelligence on chief-affidavit.pdf to build the question bank, then start the session."
        : nextAction === "start_session"
          ? "3 source-backed questions ready from the latest affidavit intelligence run."
          : "Upload the affidavit to this matter's documents and mark it as an affidavit; mock hearing questions are built from its text.",
    affidavit_document_types: ["affidavit", "chief_affidavit", "counter_affidavit"],
    affidavit_sources: [
      {
        attachment_id: "att-aff",
        filename: "chief-affidavit.pdf",
        document_type: "chief_affidavit",
        processing_status: "indexed",
        has_usable_text: true,
        latest_run_status: ready ? "completed" : null,
        latest_run_question_count: ready ? 3 : 0,
      },
    ],
    latest_completed_run_id: ready ? "run1" : null,
    available_question_count: ready ? 3 : 0,
    available_question_categories: ready ? ["document_support"] : [],
    ...overrides,
  };
}

function mockHearingSession(overrides: Record<string, unknown> = {}) {
  return {
    id: "mh1",
    matter_id: "m1",
    source_affidavit_run_id: "run1",
    mode: "client_preparation",
    participant_label: null,
    status: "active",
    review_status: "review_required",
    current_question_id: "mq1",
    disclaimer:
      "Mock hearings are source-backed hearing-preparation decision support, not legal advice.",
    scorecard: {
      total_questions: 1,
      answered_questions: 0,
      responses_recorded: 0,
      answered_question_count: 0,
      unsupported_assertion_count: 0,
      missing_document_reference_count: 0,
      contradiction_count: 0,
      review_required_count: 0,
      average_response_seconds: null,
    },
    created_by_membership_id: "mem1",
    started_at: "2026-05-11T10:00:00Z",
    completed_at: null,
    updated_at: "2026-05-11T10:00:00Z",
    questions: [
      {
        id: "mq1",
        session_id: "mh1",
        matter_id: "m1",
        source_affidavit_run_id: "run1",
        source_affidavit_question_id: "aq1",
        source_affidavit_statement_id: "as1",
        source_attachment_id: "att1",
        turn_index: 0,
        category: "document_support",
        question_text: "Which invoice supports the payment statement?",
        reason: "The affidavit payment statement requires document support.",
        source_quote: "I state that respondent paid Rs. 10,000 under Invoice A.",
        source_chunk_id: "chunk1",
        source_chunk_index: 0,
        page_reference: "page 2",
        difficulty_label: "low",
        status: "pending",
        responses: [],
        created_at: "2026-05-11T10:00:00Z",
        updated_at: "2026-05-11T10:00:00Z",
      },
    ],
    ...overrides,
  };
}

function hearingCoachReport(overrides: Record<string, unknown> = {}) {
  return {
    matter_id: "m1",
    mock_hearing_session_id: "mh1",
    generated_at: "2026-05-12T10:00:00Z",
    status: "supported",
    disclaimer:
      "Hearing coach is a transcript-first training aid for hearing preparation, not legal advice.",
    consent_acknowledged: true,
    metrics: {
      total_responses: 1,
      answered_question_count: 1,
      source_reference_used_count: 1,
      unsupported_assertion_count: 1,
      contradiction_count: 0,
      missing_exhibit_reference_count: 0,
      evasiveness_marker_count: 0,
      overlong_response_count: 0,
      average_clarity_score: 70,
      average_completeness_score: 65,
      review_required_count: 1,
    },
    feedback_items: [
      {
        response_id: "mr1",
        question_id: "mq1",
        mock_hearing_session_id: "mh1",
        source_affidavit_question_id: "aq1",
        source_affidavit_statement_id: "as1",
        source_attachment_id: "att1",
        source_chunk_id: "chunk1",
        source_chunk_index: 0,
        page_reference: "page 2",
        question_text: "Which invoice supports the payment statement?",
        transcript_excerpt: "Invoice A supports it, with a new Pune warehouse detail.",
        source_quote: "I state that respondent paid Rs. 10,000 under Invoice A.",
        answered_question: true,
        source_reference_used: true,
        unsupported_assertion_count: 1,
        contradiction_count: 0,
        clarity_score: 70,
        completeness_score: 65,
        evasiveness_marker: false,
        overlong_response_marker: false,
        missing_exhibit_reference: false,
        review_required: true,
        feedback: ["The answer addresses the question in typed form."],
        improvement_checklist: ["Remove new facts unless a linked record supports them."],
      },
    ],
    limitation_notes: [
      "Uses typed mock-hearing responses and source-backed affidavit question banks only.",
    ],
    ...overrides,
  };
}

describe("MatterHearingsPage", () => {
  beforeEach(() => {
    analyzeAffidavitIntelligenceMock.mockReset();
    fetchMockHearingReadinessMock.mockReset();
    fetchMockHearingReadinessMock.mockResolvedValue(readiness("start_session"));
    completeMockHearingMock.mockReset();
    decideNextHearingSuggestionMock.mockReset();
    fetchCalendarSyncStatusMock.mockReset();
    fetchMatterComplianceMock.mockReset();
    fetchNextHearingHistoryMock.mockReset();
    fetchHearingCoachMock.mockReset();
    fetchMockHearingsMock.mockReset();
    fetchProceedingIntelligenceMock.mockReset();
    generateHearingCoachMock.mockReset();
    listMatterRemindersMock.mockReset();
    retryMatterAttachmentMock.mockReset();
    startMockHearingMock.mockReset();
    submitMockHearingResponseMock.mockReset();
    syncHearingToOutlookMock.mockReset();
    updateMatterComplianceItemMock.mockReset();
    updateMatterHearingMock.mockReset();
    updateMatterHearingDetailsMock.mockReset();
    completeMatterHearingMock.mockReset();
    createValidatedCourtOrderAndExtractMock.mockReset();
    decideNextHearingSuggestionMock.mockResolvedValue({
      history: [],
      suggestions: [],
    });
    updateMatterComplianceItemMock.mockResolvedValue({});
    updateMatterHearingMock.mockResolvedValue({});
    updateMatterHearingDetailsMock.mockResolvedValue({ id: "h-1", status: "scheduled" });
    completeMatterHearingMock.mockResolvedValue({ id: "h-1", status: "completed" });
    createValidatedCourtOrderAndExtractMock.mockResolvedValue({
      order: { id: "order-new" },
      proceeding_signals_count: 1,
      compliance_items_count: 0,
    });
    retryMatterAttachmentMock.mockResolvedValue({ id: "att-order" });
    fetchMatterComplianceMock.mockResolvedValue({ runs: [], items: [] });
    fetchNextHearingHistoryMock.mockResolvedValue({ history: [], suggestions: [] });
    listMatterRemindersMock.mockResolvedValue({ matter_id: "m1", reminders: [] });
    fetchMockHearingsMock.mockResolvedValue({
      matter_id: "m1",
      generated_at: "2026-05-11T00:00:00Z",
      disclaimer:
        "Mock hearings are source-backed hearing-preparation decision support, not legal advice.",
      sessions: [],
      latest_session: null,
    });
    fetchHearingCoachMock.mockResolvedValue({
      matter_id: "m1",
      generated_at: "2026-05-12T00:00:00Z",
      status: "no_mock_hearing_responses",
      disclaimer:
        "Hearing coach is a transcript-first training aid for hearing preparation, not legal advice.",
      consent_required: true,
      latest_session_id: null,
      response_count: 0,
      limitation_notes: [
        "Uses typed mock-hearing responses and source-backed affidavit question banks only.",
      ],
    });
    fetchProceedingIntelligenceMock.mockResolvedValue({
      matter_id: "m1",
      generated_at: "2026-05-11T00:00:00Z",
      disclaimer:
        "Proceeding intelligence is source-backed decision support for legal teams. It is not legal advice; counsel must review extracted directions before external use or client-facing communication.",
      orders: [],
      pending_compliance_items: [],
    });
    fetchCalendarSyncStatusMock.mockResolvedValue({
      provider_available: true,
      durable_automation: "blocked_pending_provider_approval",
      connections: [],
      syncs: [],
    });
    useCapabilityMock.mockReset();
    useCapabilityMock.mockImplementation(() => false);
    workspaceData.current = {
      matter: { id: "m1", matter_code: "X", title: "T", status: "active" },
      hearings: [],
      attachments: [{ id: "att1" }, { id: "att-1" }],
      invoices: [],
      time_entries: [],
      activity: [],
      tasks: [],
      notes: [],
      court_orders: [],
      cause_list_entries: [],
    } as unknown;
  });

  it("announces structured hearing loaders without simultaneous empty states", async () => {
    fetchNextHearingHistoryMock.mockReturnValue(new Promise(() => undefined));
    fetchMatterComplianceMock.mockReturnValue(new Promise(() => undefined));

    render(withClient(<MatterHearingsPage />));

    const provenance = await screen.findByTestId("next-hearing-provenance-loading");
    expect(provenance).toHaveAttribute("role", "status");
    expect(provenance).toHaveAttribute("aria-live", "polite");
    expect(provenance).toHaveAttribute("aria-busy", "true");
    expect(
      within(provenance).getByText("Loading hearing suggestions and source history."),
    ).toHaveClass("sr-only");
    expect(provenance.querySelectorAll(".animate-pulse")).toHaveLength(6);
    expect(screen.queryByText("No pending suggestions.")).not.toBeInTheDocument();
    expect(screen.queryByText("No history recorded yet.")).not.toBeInTheDocument();

    const compliance = screen.getByTestId("matter-compliance-loading");
    expect(compliance).toHaveAttribute("role", "status");
    expect(compliance).toHaveAttribute("aria-live", "polite");
    expect(compliance).toHaveAttribute("aria-busy", "true");
    expect(within(compliance).getByText("Loading compliance items.")).toHaveClass(
      "sr-only",
    );
    expect(screen.queryByText("No compliance items")).not.toBeInTheDocument();
  });

  it("shows retryable hearing query errors without rendering success empties", async () => {
    fetchNextHearingHistoryMock.mockRejectedValue(new Error("Hearing history unavailable"));
    fetchMatterComplianceMock.mockRejectedValue(new Error("Compliance unavailable"));

    render(withClient(<MatterHearingsPage />));

    await screen.findByText("Could not load hearing suggestions and history");
    const provenance = screen.getByTestId("next-hearing-provenance");
    expect(
      within(provenance).getByText("Could not load hearing suggestions and history"),
    ).toBeVisible();
    expect(
      within(provenance).getByRole("button", { name: "Try again" }),
    ).toBeVisible();

    const compliance = screen.getByTestId("matter-compliance-panel");
    expect(within(compliance).getByText("Could not load compliance review")).toBeVisible();
    expect(
      within(compliance).getByRole("button", { name: "Try again" }),
    ).toBeVisible();

    expect(screen.queryByText("No pending suggestions.")).not.toBeInTheDocument();
    expect(screen.queryByText("No history recorded yet.")).not.toBeInTheDocument();
    expect(screen.queryByText("No compliance items")).not.toBeInTheDocument();
  });

  it("renders Outlook sync action and per-hearing status for calendar sync users", async () => {
    useCapabilityMock.mockImplementation((cap: string) => cap === "calendar:sync");
    workspaceData.current = {
      ...(workspaceData.current as { matter: unknown }),
      hearings: [
        {
          id: "h-sync",
          hearing_on: "2028-06-10",
          purpose: "Arguments",
          status: "scheduled",
        },
      ],
      court_orders: [],
      cause_list_entries: [],
    } as unknown;
    fetchCalendarSyncStatusMock.mockResolvedValue({
      provider_available: true,
      durable_automation: "blocked_pending_provider_approval",
      // BUG-044 (Hari 2026-05-11): the page now suppresses the Sync
      // button when connections is empty (it's pre-empting a 409).
      // For the connected path we need at least one connection.
      connections: [
        {
          id: "conn-1",
          company_id: "c1",
          membership_id: "mem-1",
          provider: "outlook",
          provider_account_id: "acct-1",
          display_email: "owner@firm.in",
          status: "connected",
          last_synced_at: "2026-05-07T10:00:00Z",
          created_at: "2026-05-07T09:00:00Z",
          updated_at: "2026-05-07T10:00:00Z",
        },
      ],
      syncs: [
        {
          id: "sync-1",
          company_id: "c1",
          calendar_connection_id: "conn-1",
          source_type: "matter_hearing",
          source_id: "h-sync",
          provider_event_id: "remote-1",
          sync_status: "synced",
          last_error: null,
          last_synced_at: "2026-05-07T10:00:00Z",
          created_at: "2026-05-07T09:00:00Z",
          updated_at: "2026-05-07T10:00:00Z",
        },
      ],
    });

    render(withClient(<MatterHearingsPage />));

    expect(await screen.findByTestId("hearing-outlook-sync-h-sync")).toBeInTheDocument();
    expect(await screen.findByText(/^Outlook: Synced · last synced /)).toBeInTheDocument();
  });

  // UX rework Phase 1. Production showed "delete_pending · Oct 09, 01:21 AM ·
  // Google Calendar sync failed." under a "Sync to Outlook" button: sync
  // records were keyed by hearing alone and any connection counted as Outlook.
  describe("calendar sync status is shown under its own calendar", () => {
    const connection = (id: string, provider: string, status = "connected") => ({
      id,
      company_id: "c1",
      membership_id: "mem-1",
      provider,
      provider_account_id: `acct-${id}`,
      display_email: "owner@firm.in",
      status,
      last_synced_at: "2026-05-07T10:00:00Z",
      created_at: "2026-05-07T09:00:00Z",
      updated_at: "2026-05-07T10:00:00Z",
    });
    const syncRecord = (
      id: string,
      connectionId: string,
      status: string,
      overrides: Record<string, unknown> = {},
    ) => ({
      id,
      company_id: "c1",
      calendar_connection_id: connectionId,
      source_type: "matter_hearing",
      source_id: "h-cal",
      provider_event_id: `remote-${id}`,
      sync_status: status,
      last_error: null,
      last_synced_at: null,
      created_at: "2026-05-07T09:00:00Z",
      updated_at: "2026-05-07T10:00:00Z",
      ...overrides,
    });
    const showHearing = () => {
      useCapabilityMock.mockImplementation((cap: string) => cap === "calendar:sync");
      workspaceData.current = {
        ...(workspaceData.current as { matter: unknown }),
        hearings: [
          { id: "h-cal", hearing_on: "2028-06-10", purpose: "Arguments", status: "scheduled" },
        ],
        court_orders: [],
        cause_list_entries: [],
      } as unknown;
    };

    it("keeps a Google Calendar record away from the Outlook button and never prints its stored status", async () => {
      showHearing();
      fetchCalendarSyncStatusMock.mockResolvedValue({
        provider_available: true,
        durable_automation: "blocked_pending_provider_approval",
        connections: [connection("conn-g", "google_calendar")],
        syncs: [
          syncRecord("sync-g", "conn-g", "delete_pending", {
            last_error: "Google Calendar sync failed.",
          }),
        ],
      });

      render(withClient(<MatterHearingsPage />));

      const google = await screen.findByTestId("hearing-calendar-sync-google_calendar-h-cal");
      expect(google).toHaveTextContent(
        "Google Calendar: Waiting to be removed from the calendar · Google Calendar sync failed.",
      );
      expect(within(google).getByRole("link", { name: "Open Calendar" })).toHaveAttribute(
        "href",
        "/app/calendar",
      );
      // No Outlook connection: the Outlook action is Connect, not Sync.
      expect(screen.getByTestId("hearing-outlook-connect-h-cal")).toBeInTheDocument();
      expect(screen.queryByTestId("hearing-outlook-sync-h-cal")).not.toBeInTheDocument();
      expect(screen.queryByText(/delete_pending/)).not.toBeInTheDocument();
    });

    it("shows each calendar's own record when both are connected", async () => {
      showHearing();
      fetchCalendarSyncStatusMock.mockResolvedValue({
        provider_available: true,
        durable_automation: "blocked_pending_provider_approval",
        // One record per connection and hearing: two colleagues' Outlook
        // accounts, and a Google Calendar.
        connections: [
          connection("conn-o1", "outlook"),
          connection("conn-o2", "outlook"),
          connection("conn-g", "google_calendar"),
        ],
        syncs: [
          syncRecord("sync-g", "conn-g", "failed", {
            last_error: "Google Calendar sync failed.",
            updated_at: "2026-05-08T10:00:00Z",
          }),
          syncRecord("sync-o-old", "conn-o1", "failed", {
            last_error: "Outlook sync failed.",
            updated_at: "2026-05-06T10:00:00Z",
          }),
          syncRecord("sync-o-new", "conn-o2", "synced", { updated_at: "2026-05-07T12:00:00Z" }),
        ],
      });

      render(withClient(<MatterHearingsPage />));

      expect(await screen.findByTestId("hearing-outlook-sync-h-cal")).toBeInTheDocument();
      const outlook = screen.getByText(/^Outlook:/);
      // The newest Outlook record, whatever order the list arrives in.
      expect(outlook).toHaveTextContent("Outlook: Synced");
      expect(outlook).not.toHaveTextContent(/Google|failed/i);
      expect(screen.getByTestId("hearing-calendar-sync-google_calendar-h-cal")).toHaveTextContent(
        "Google Calendar: Sync failed · Google Calendar sync failed.",
      );
    });

    it("offers Connect, not Sync, when the only Outlook account is disconnected, and keeps its record visible", async () => {
      showHearing();
      fetchCalendarSyncStatusMock.mockResolvedValue({
        provider_available: true,
        durable_automation: "blocked_pending_provider_approval",
        // Disconnecting keeps the connection as revoked and moves its
        // records to delete_pending; a manual sync would be refused.
        connections: [connection("conn-o", "outlook", "revoked")],
        syncs: [syncRecord("sync-o", "conn-o", "delete_pending")],
      });

      render(withClient(<MatterHearingsPage />));

      // The record arrives with the sync status; wait for it before judging the action.
      const outlook = await screen.findByTestId("hearing-calendar-sync-outlook-h-cal");
      expect(outlook).toHaveTextContent("Outlook: Waiting to be removed from the calendar");
      expect(screen.getByTestId("hearing-outlook-connect-h-cal")).toBeInTheDocument();
      expect(screen.queryByTestId("hearing-outlook-sync-h-cal")).not.toBeInTheDocument();
      // Nothing failed, so there is nothing to repair.
      expect(within(outlook).queryByRole("link", { name: "Open Calendar" })).not.toBeInTheDocument();
      expect(screen.queryByText(/delete_pending/)).not.toBeInTheDocument();
    });

    it("says in words why a new hearing date was held for review", async () => {
      showHearing();
      fetchCalendarSyncStatusMock.mockResolvedValue({
        provider_available: true,
        durable_automation: "blocked_pending_provider_approval",
        connections: [],
        syncs: [],
      });
      fetchNextHearingHistoryMock.mockResolvedValue({
        history: [],
        suggestions: [
          {
            id: "sug-1",
            company_id: "company-1",
            matter_id: "m1",
            suggested_date: "2026-07-01",
            existing_date: "2026-06-15",
            source: "cause_list",
            source_ref_type: "cause_list",
            source_ref_id: "entry-1",
            confidence_label: "medium",
            reason: "future_date_conflict",
            status: "pending",
            decided_by_membership_id: null,
            decided_at: null,
            created_at: "2026-06-01T10:00:00Z",
          },
        ],
      });

      render(withClient(<MatterHearingsPage />));

      expect(
        await screen.findByText("Cause list - a different upcoming date is already set"),
      ).toBeInTheDocument();
      expect(screen.queryByText(/future_date_conflict/)).not.toBeInTheDocument();
    });
  });

  it("BUG-044 (Hari 2026-05-11): renders Connect Outlook link, NOT Sync, when there is no Outlook connection", async () => {
    useCapabilityMock.mockImplementation((cap: string) => cap === "calendar:sync");
    workspaceData.current = {
      ...(workspaceData.current as { matter: unknown }),
      hearings: [
        {
          id: "h-noconn",
          hearing_on: "2028-06-10",
          purpose: "Arguments",
          status: "scheduled",
        },
      ],
      court_orders: [],
      cause_list_entries: [],
    } as unknown;
    // No connections + no syncs — the broken state Hari hit.
    fetchCalendarSyncStatusMock.mockResolvedValue({
      provider_available: true,
      durable_automation: "blocked_pending_provider_approval",
      connections: [],
      syncs: [],
    });

    render(withClient(<MatterHearingsPage />));

    const connect = await screen.findByTestId("hearing-outlook-connect-h-noconn");
    expect(connect).toBeInTheDocument();
    expect(connect.getAttribute("href")).toBe("/app/calendar");
    expect(screen.queryByTestId("hearing-outlook-sync-h-noconn")).toBeNull();
  });

  it("renders the Scheduled hearings card and the Schedule hearing trigger", () => {
    render(withClient(<MatterHearingsPage />));
    expect(screen.getByTestId("matter-case-tracking-panel")).toHaveTextContent(
      "Track this court case",
    );
    expect(screen.getByRole("link", { name: /Track case/i })).toHaveAttribute(
      "href",
      "/app/case-tracking?matterId=m1",
    );
    expect(screen.getByText(/Upcoming hearings/i)).toBeInTheDocument();
    expect(screen.getByTestId("schedule-hearing-open")).toBeInTheDocument();
  });

  it("splits completed and upcoming hearings and sorts orders", () => {
    workspaceData.current = {
      ...(workspaceData.current as { matter: unknown }),
      hearings: [
        {
          id: "h-upcoming",
          hearing_on: "2028-06-10",
          purpose: "Arguments",
          status: "scheduled",
        },
        {
          id: "h-completed",
          hearing_on: "2026-05-01",
          purpose: "Interim hearing",
          status: "completed",
          outcome_note: "Stay continued.",
        },
      ],
      court_orders: [
        {
          id: "o-new",
          title: "New stay order",
          order_date: "2026-06-01",
          order_kind: "interim_order",
          is_interim_order: true,
          stay_status: "granted",
          summary: "Stay granted.",
        },
        {
          id: "o-old",
          title: "Old daily order",
          order_date: "2026-05-01",
          order_kind: "daily_order",
          stay_status: "none",
          summary: "Directions issued.",
        },
      ],
      cause_list_entries: [],
    } as unknown;

    render(withClient(<MatterHearingsPage />));

    expect(screen.getByText(/Upcoming hearings/i)).toBeInTheDocument();
    expect(screen.getByText(/Completed hearings/i)).toBeInTheDocument();
    expect(screen.getByText("Arguments")).toBeInTheDocument();
    expect(screen.getByText("Interim hearing")).toBeInTheDocument();
    expect(screen.getByText("Interim order")).toBeInTheDocument();
    expect(screen.getByText("Stay granted")).toBeInTheDocument();
    expect(screen.getAllByText(/New stay order|Old daily order/)[0]).toHaveTextContent(
      "New stay order",
    );

    fireEvent.click(screen.getByRole("button", { name: "Oldest" }));

    expect(screen.getAllByText(/New stay order|Old daily order/)[0]).toHaveTextContent(
      "Old daily order",
    );
  });

  // Aishwarya 2026-12-03 (US-075): an order whose source document was deleted
  // keeps its record and says so instead of linking to a document that is gone.
  it("shows a court order's deleted source document as removed, not as a link", () => {
    workspaceData.current = {
      ...(workspaceData.current as { matter: unknown }),
      hearings: [],
      court_orders: [
        {
          id: "o-live",
          title: "Order with its document",
          order_date: "2026-06-01",
          summary: "Directions.",
          order_attachment_id: "att-live",
          order_attachment_removed: false,
        },
        {
          id: "o-removed",
          title: "Order whose document was deleted",
          order_date: "2026-05-01",
          summary: "Directions.",
          order_attachment_id: "att-deleted",
          order_attachment_removed: true,
        },
      ],
      cause_list_entries: [],
    } as unknown;
    render(withClient(<MatterHearingsPage />));
    expect(screen.getByTestId("matter-court-order-view-o-live")).toBeInTheDocument();
    expect(screen.queryByTestId("matter-court-order-view-o-removed")).toBeNull();
    expect(screen.getByTestId("matter-court-order-document-removed-o-removed")).toHaveTextContent(
      "Source document removed. This order record is unchanged.",
    );
  });

  it("keeps cancelled hearings out of upcoming and cancels active hearings through the update endpoint", async () => {
    useCapabilityMock.mockImplementation((cap: string) => cap === "matters:write");
    workspaceData.current = {
      ...(workspaceData.current as { matter: unknown }),
      hearings: [
        {
          id: "h-active",
          hearing_on: "2028-06-10",
          purpose: "Active arguments",
          status: "scheduled",
        },
        {
          id: "h-cancelled",
          hearing_on: "2028-06-12",
          purpose: "Cancelled mention",
          status: "cancelled",
          outcome_note: "Court removed the listing.",
        },
      ],
      court_orders: [],
      cause_list_entries: [],
    } as unknown;

    render(withClient(<MatterHearingsPage />));

    expect(screen.getByText("Upcoming hearings")).toBeInTheDocument();
    const cancelledRow = screen.getByTestId("cancelled-hearing-h-cancelled");
    expect(cancelledRow).toHaveTextContent("Cancelled mention");
    expect(cancelledRow).toHaveTextContent("Court removed the listing.");
    expect(screen.queryByTestId("hearing-cancel-h-cancelled")).toBeNull();

    await userEvent.click(screen.getByTestId("hearing-cancel-h-active"));
    // Aishwarya 2026-12-03 sweep: cancelling a hearing asks first.
    await screen.findByTestId("hearing-cancel-dialog");
    expect(updateMatterHearingMock).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Cancel hearing" }));

    await waitFor(() => expect(updateMatterHearingMock).toHaveBeenCalledWith({
      matterId: "m1",
      hearingId: "h-active",
      status: "cancelled",
    }));
  });

  it("renders cause-list bench as clickable judge links when resolved", () => {
    workspaceData.current = {
      ...(workspaceData.current as { matter: unknown }),
      matter: {
        id: "m1",
        matter_code: "X",
        title: "T",
        status: "active",
      },
      hearings: [],
      attachments: [{ id: "att1" }, { id: "att-1" }],
      invoices: [],
      time_entries: [],
      activity: [],
      tasks: [],
      notes: [],
      court_orders: [],
      cause_list_entries: [
        {
          id: "cle1",
          listing_date: "2026-05-01",
          bench_name: "Justice Aalia Banerjee & Justice Brijesh Karandikar",
          item_number: "12",
          stage: "for arguments",
          resolved_bench: [
            {
              judge_id: "j-aalia",
              matched_alias: "Justice Aalia Banerjee",
              confidence: "exact",
            },
            {
              judge_id: "j-brijesh",
              matched_alias: "Justice Brijesh Karandikar",
              confidence: "initial_surname",
            },
          ],
        },
      ],
    } as unknown;

    render(withClient(<MatterHearingsPage />));

    expect(screen.getByTestId("cause-list-bench-resolved")).toBeInTheDocument();
    const aaliaLink = screen.getByRole("link", {
      name: /Justice Aalia Banerjee/i,
    });
    expect(aaliaLink).toHaveAttribute("href", "/app/courts/judges/j-aalia");
    const brijeshLink = screen.getByRole("link", {
      name: /Justice Brijesh Karandikar/i,
    });
    expect(brijeshLink).toHaveAttribute(
      "href",
      "/app/courts/judges/j-brijesh",
    );
  });

  it("falls back to free-text bench_name when resolved_bench is null", () => {
    workspaceData.current = {
      ...(workspaceData.current as { matter: unknown }),
      matter: {
        id: "m1",
        matter_code: "X",
        title: "T",
        status: "active",
      },
      hearings: [],
      attachments: [{ id: "att1" }, { id: "att-1" }],
      invoices: [],
      time_entries: [],
      activity: [],
      tasks: [],
      notes: [],
      court_orders: [],
      cause_list_entries: [
        {
          id: "cle2",
          listing_date: "2026-05-02",
          bench_name: "Some unresolvable bench string",
          item_number: "13",
          stage: "for arguments",
          resolved_bench: null,
        },
      ],
    } as unknown;
    render(withClient(<MatterHearingsPage />));
    expect(
      screen.getByText(/Some unresolvable bench string/i),
    ).toBeInTheDocument();
    // No clickable judge link when resolved_bench is null.
    expect(screen.queryByTestId("cause-list-bench-resolved")).toBeNull();
  });

  // BUG-032 (Hari 2026-05-09): Orders-on-file card now exposes an
  // explicit Add-order affordance (the previous symptom: no path to
  // create an order from this page; the documents-page Linked-order
  // selector was therefore empty for any matter without a court
  // sync). The dialog shows up in the card header AND in the empty
  // state.
  it("BUG-032: renders Add-order affordance on Orders-on-file (header + empty state)", () => {
    workspaceData.current = {
      ...(workspaceData.current as { matter: unknown }),
      matter: {
        id: "m1",
        matter_code: "X",
        title: "T",
        status: "active",
      },
      hearings: [],
      attachments: [{ id: "att1" }, { id: "att-1" }],
      invoices: [],
      time_entries: [],
      activity: [],
      tasks: [],
      notes: [],
      court_orders: [],
      cause_list_entries: [],
    } as unknown;

    render(withClient(<MatterHearingsPage />));
    // Header + empty-state both mount the dialog trigger; the
    // dialog uses a single testid so we expect at least 2 trigger
    // buttons on screen.
    const triggers = screen.getAllByTestId("add-court-order-open");
    expect(triggers.length).toBeGreaterThanOrEqual(2);
  });

  it("renders proceeding intelligence directions with due date and source link", async () => {
    fetchProceedingIntelligenceMock.mockResolvedValue({
      matter_id: "m1",
      generated_at: "2026-05-11T00:00:00Z",
      disclaimer:
        "Proceeding intelligence is source-backed decision support for legal teams. It is not legal advice; counsel must review extracted directions before external use or client-facing communication.",
      orders: [
        {
          court_order_id: "o1",
          sync_run_id: "sync-1",
          title: "Daily order sheet",
          order_date: "2026-05-06",
          source: "manual-test",
          source_reference: "fixture:order",
          order_attachment_id: "att-1",
          extraction_status: "supported",
          missing_data: [],
          signals: [
            {
              id: "sig-1",
              matter_id: "m1",
              court_order_id: "o1",
              sync_run_id: "sync-1",
              signal_type: "reply_affidavit_deadline",
              signal_text: "Reply or affidavit deadline due 2026-05-20",
              action_required: "Respondent shall file reply affidavit by 20.05.2026.",
              due_on: "2026-05-20",
              hearing_on: null,
              order_kind: null,
              confidence_label: "high",
              source_snippet: "Respondent shall file reply affidavit by 20.05.2026.",
              review_status: "review_required",
              generated_task_id: "task-1",
              generated_deadline_id: "deadline-1",
              extraction_method: "deterministic",
              parser_version: "caseops-proceeding-deterministic-v1",
              created_at: "2026-05-11T00:00:00Z",
              updated_at: "2026-05-11T00:00:00Z",
            },
          ],
        },
      ],
      pending_compliance_items: [
        {
          id: "sig-1",
          matter_id: "m1",
          court_order_id: "o1",
          sync_run_id: "sync-1",
          signal_type: "reply_affidavit_deadline",
          signal_text: "Reply or affidavit deadline due 2026-05-20",
          action_required: "Respondent shall file reply affidavit by 20.05.2026.",
          due_on: "2026-05-20",
          hearing_on: null,
          order_kind: null,
          confidence_label: "high",
          source_snippet: "Respondent shall file reply affidavit by 20.05.2026.",
          review_status: "review_required",
          generated_task_id: "task-1",
          generated_deadline_id: "deadline-1",
          extraction_method: "deterministic",
          parser_version: "caseops-proceeding-deterministic-v1",
          created_at: "2026-05-11T00:00:00Z",
          updated_at: "2026-05-11T00:00:00Z",
        },
      ],
    });

    render(withClient(<MatterHearingsPage />));

    expect(await screen.findByText("Proceeding intelligence")).toBeInTheDocument();
    expect(await screen.findByText("Reply / affidavit deadline")).toBeInTheDocument();
    expect(screen.getByText(/Respondent shall file reply affidavit/i)).toBeInTheDocument();
    expect(await screen.findByText(/Due 20-05-2026/)).toBeInTheDocument();
    expect(screen.getByText(/Human review/i)).toBeInTheDocument();
    expect(screen.getAllByText(/not legal advice/i).length).toBeGreaterThan(0);
    expect(screen.getByText("Linked task/deadline")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View source" })).toHaveAttribute(
      "href",
      "/app/matters/m1/documents/att-1/view",
    );
  });

  it("renders proceeding insufficient-source state without duplicate actions", async () => {
    fetchProceedingIntelligenceMock.mockResolvedValue({
      matter_id: "m1",
      generated_at: "2026-05-11T00:00:00Z",
      disclaimer:
        "Proceeding intelligence is source-backed decision support for legal teams. It is not legal advice.",
      orders: [
        {
          court_order_id: "o1",
          sync_run_id: null,
          title: "Summary-only order",
          order_date: "2026-05-06",
          source: "manual-test",
          source_reference: null,
          order_attachment_id: null,
          extraction_status: "insufficient_source_text",
          missing_data: ["raw_order_text"],
          signals: [],
        },
      ],
      pending_compliance_items: [],
    });
    const view = render(withClient(<MatterHearingsPage />));

    expect(await screen.findByText("Insufficient source text")).toBeInTheDocument();
    expect(screen.getByText(/Summaries are not used/i)).toBeInTheDocument();

    view.rerender(withClient(<MatterHearingsPage />));

    expect(screen.queryAllByRole("link", { name: "View source" })).toHaveLength(0);
  });

  it("starts a mock hearing session and renders source-backed questions", async () => {
    useCapabilityMock.mockImplementation((cap: string) => cap === "hearing_packs:generate");
    const session = mockHearingSession();
    startMockHearingMock.mockResolvedValue(session);

    render(withClient(<MatterHearingsPage />));

    expect(await screen.findByTestId("mock-hearing-section")).toBeInTheDocument();
    expect(await screen.findByText("No mock hearing sessions")).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("mock-hearing-start"));

    expect(await screen.findByText("Which invoice supports the payment statement?")).toBeInTheDocument();
    expect(screen.getByText("I state that respondent paid Rs. 10,000 under Invoice A.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View source" })).toHaveAttribute(
      "href",
      "/app/matters/m1/documents/att1/view",
    );
  });

  // Aishwarya 2026-12-03 (US-075): a question whose source document was
  // deleted keeps its quote and says the source was removed; no link to it.
  it("shows a deleted source document as removed instead of a View source link", async () => {
    useCapabilityMock.mockImplementation((cap: string) => cap === "hearing_packs:generate");
    const previous = workspaceData.current;
    workspaceData.current = { ...(previous as object), attachments: [{ id: "att-other" }] };
    try {
      startMockHearingMock.mockResolvedValue(mockHearingSession());
      render(withClient(<MatterHearingsPage />));
      await userEvent.click(await screen.findByTestId("mock-hearing-start"));
      expect(await screen.findByText("Which invoice supports the payment statement?")).toBeInTheDocument();
      expect(screen.getByText("I state that respondent paid Rs. 10,000 under Invoice A.")).toBeInTheDocument();
      expect(screen.getByTestId("source-document-removed")).toHaveTextContent("Source document removed");
      expect(screen.queryByRole("link", { name: "View source" })).toBeNull();
    } finally {
      workspaceData.current = previous;
    }
  });

  it("submitting a mock hearing response renders observable feedback and scorecard", async () => {
    useCapabilityMock.mockImplementation((cap: string) => cap === "hearing_packs:generate");
    const answeredSession = mockHearingSession({
      current_question_id: null,
      scorecard: {
        total_questions: 1,
        answered_questions: 1,
        responses_recorded: 1,
        answered_question_count: 1,
        unsupported_assertion_count: 1,
        missing_document_reference_count: 0,
        contradiction_count: 0,
        review_required_count: 1,
        average_response_seconds: null,
      },
      questions: [
        {
          ...mockHearingSession().questions[0],
          status: "answered",
          responses: [
            {
              id: "mr1",
              session_id: "mh1",
              question_id: "mq1",
              matter_id: "m1",
              response_text: "Invoice A supports it, with a new Pune warehouse detail.",
              response_word_count: 9,
              elapsed_seconds: null,
              answered_question: true,
              consistency_with_affidavit: true,
              unsupported_assertion_added: true,
              missing_document_reference: false,
              contradiction_with_source: false,
              response_completeness: "medium",
              confidence_label: "medium",
              feedback_text: "Response adds facts not visible in the source quote.",
              source_quote: "I state that respondent paid Rs. 10,000 under Invoice A.",
              review_required: true,
              review_status: "review_required",
              created_at: "2026-05-11T10:02:00Z",
              updated_at: "2026-05-11T10:02:00Z",
            },
          ],
        },
      ],
    });
    fetchMockHearingsMock.mockResolvedValue({
      matter_id: "m1",
      generated_at: "2026-05-11T10:00:00Z",
      disclaimer:
        "Mock hearings are source-backed hearing-preparation decision support, not legal advice.",
      sessions: [mockHearingSession()],
      latest_session: mockHearingSession(),
    });
    submitMockHearingResponseMock.mockResolvedValue(answeredSession);

    render(withClient(<MatterHearingsPage />));

    expect(await screen.findByText("Which invoice supports the payment statement?")).toBeInTheDocument();
    await userEvent.type(
      screen.getByTestId("mock-hearing-response-input"),
      "Invoice A supports it, with a new Pune warehouse detail.",
    );
    await userEvent.click(screen.getByTestId("mock-hearing-submit-response"));

    expect(await screen.findByTestId("mock-hearing-feedback")).toHaveTextContent(
      "Response adds facts not visible in the source quote.",
    );
    expect(screen.getByTestId("mock-hearing-scorecard")).toHaveTextContent("New assertions");
    expect(screen.getByTestId("mock-hearing-scorecard")).toHaveTextContent("1");
  });

  it("Nov 27 row 7: Start session waits for affidavit intelligence and the checklist runs it", async () => {
    useCapabilityMock.mockImplementation((cap: string) => cap === "hearing_packs:generate");
    fetchMockHearingReadinessMock
      .mockResolvedValueOnce(readiness("run_affidavit_intelligence"))
      .mockResolvedValue(readiness("start_session"));
    analyzeAffidavitIntelligenceMock.mockResolvedValue({});
    startMockHearingMock.mockResolvedValue(mockHearingSession());

    render(withClient(<MatterHearingsPage />));

    const start = await screen.findByTestId("mock-hearing-start");
    const panel = await screen.findByTestId("mock-hearing-readiness");
    // The impossible action is disabled before any click, and says why.
    expect(start).toBeDisabled();
    expect(start).toHaveAttribute("aria-describedby", "mock-hearing-readiness-detail");
    expect(panel).toHaveTextContent("Before you can start a session");
    expect(within(panel).getByTestId("mock-hearing-check-affidavit_run")).toHaveAttribute(
      "data-status",
      "missing",
    );
    await userEvent.click(start);
    expect(startMockHearingMock).not.toHaveBeenCalled();

    await userEvent.click(within(panel).getByTestId("mock-hearing-run-affidavit"));
    expect(analyzeAffidavitIntelligenceMock).toHaveBeenCalledWith({
      matterId: "m1",
      attachmentId: "att-aff",
    });
    await vi.waitFor(() => expect(screen.getByTestId("mock-hearing-start")).not.toBeDisabled());
    expect(screen.queryByTestId("mock-hearing-readiness")).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId("mock-hearing-start"));
    expect(startMockHearingMock).toHaveBeenCalledWith({ matterId: "m1" });
  });

  it("Nov 27 row 7 review: an affidavit analysed before its text was readable is re-run in place", async () => {
    useCapabilityMock.mockImplementation((cap: string) => cap === "hearing_packs:generate");
    const staleSource = {
      attachment_id: "att-aff",
      filename: "scanned-affidavit.pdf",
      document_type: "chief_affidavit",
      processing_status: "indexed",
      has_usable_text: true,
      latest_run_status: "insufficient_source_text",
      latest_run_question_count: 0,
    };
    fetchMockHearingReadinessMock
      .mockResolvedValueOnce(
        readiness("run_affidavit_intelligence", {
          next_action_detail:
            "scanned-affidavit.pdf was analysed before its text could be read. The text is readable now: re-run affidavit intelligence on it to build the question bank, then start the session.",
          affidavit_sources: [staleSource],
        }),
      )
      .mockResolvedValue(readiness("start_session"));
    analyzeAffidavitIntelligenceMock.mockResolvedValue({});
    startMockHearingMock.mockResolvedValue(mockHearingSession());

    render(withClient(<MatterHearingsPage />));

    const panel = await screen.findByTestId("mock-hearing-readiness");
    expect(screen.getByTestId("mock-hearing-start")).toBeDisabled();
    // The way forward is the re-run on this page, not another upload.
    expect(within(panel).queryByTestId("mock-hearing-upload-affidavit")).not.toBeInTheDocument();
    const rerun = within(panel).getByTestId("mock-hearing-run-affidavit");
    expect(rerun).toHaveTextContent("Re-run affidavit intelligence");
    await userEvent.click(rerun);
    expect(analyzeAffidavitIntelligenceMock).toHaveBeenCalledWith({
      matterId: "m1",
      attachmentId: "att-aff",
    });
    await vi.waitFor(() => expect(screen.getByTestId("mock-hearing-start")).not.toBeDisabled());
    await userEvent.click(screen.getByTestId("mock-hearing-start"));
    expect(startMockHearingMock).toHaveBeenCalledWith({ matterId: "m1" });
  });

  it("Nov 27 row 7: missing affidavit links to documents with the upload preselected", async () => {
    useCapabilityMock.mockImplementation((cap: string) => cap === "hearing_packs:generate");
    fetchMockHearingReadinessMock.mockResolvedValue(readiness("upload_affidavit"));

    render(withClient(<MatterHearingsPage />));

    const upload = await screen.findByTestId("mock-hearing-upload-affidavit");
    expect(upload).toHaveAttribute("href", "/app/matters/m1/documents?affidavit=upload");
    expect(screen.getByTestId("mock-hearing-start")).toBeDisabled();
  });

  it("keeps mock hearing copy within legal-safety boundaries", async () => {
    render(withClient(<MatterHearingsPage />));

    const section = await screen.findByTestId("mock-hearing-section");
    expect(section).toHaveTextContent("not legal advice");
    expect(section.textContent).not.toMatch(
      /guaranteed|will win|emotional|psychological|mental state|biometric|voice stress|voice/i,
    );
  });

  it("renders hearing coach consent gate and source-linked report", async () => {
    useCapabilityMock.mockImplementation((cap: string) => cap === "hearing_packs:generate");
    const answeredSession = mockHearingSession({
      current_question_id: null,
      questions: [
        {
          ...mockHearingSession().questions[0],
          status: "answered",
          responses: [
            {
              id: "mr1",
              session_id: "mh1",
              question_id: "mq1",
              matter_id: "m1",
              response_text: "Invoice A supports it, with a new Pune warehouse detail.",
              response_word_count: 9,
              elapsed_seconds: null,
              answered_question: true,
              consistency_with_affidavit: true,
              unsupported_assertion_added: true,
              missing_document_reference: false,
              contradiction_with_source: false,
              response_completeness: "medium",
              confidence_label: "medium",
              feedback_text: "Response adds facts not visible in the source quote.",
              source_quote: "I state that respondent paid Rs. 10,000 under Invoice A.",
              review_required: true,
              review_status: "review_required",
              created_at: "2026-05-11T10:02:00Z",
              updated_at: "2026-05-11T10:02:00Z",
            },
          ],
        },
      ],
    });
    fetchMockHearingsMock.mockResolvedValue({
      matter_id: "m1",
      generated_at: "2026-05-11T10:00:00Z",
      disclaimer:
        "Mock hearings are source-backed hearing-preparation decision support, not legal advice.",
      sessions: [answeredSession],
      latest_session: answeredSession,
    });
    fetchHearingCoachMock.mockResolvedValue({
      matter_id: "m1",
      generated_at: "2026-05-12T00:00:00Z",
      status: "consent_required",
      disclaimer:
        "Hearing coach is a transcript-first training aid for hearing preparation, not legal advice.",
      consent_required: true,
      latest_session_id: "mh1",
      response_count: 1,
      limitation_notes: [
        "Uses typed mock-hearing responses and source-backed affidavit question banks only.",
      ],
    });
    generateHearingCoachMock.mockResolvedValue(hearingCoachReport());

    render(withClient(<MatterHearingsPage />));

    const section = await screen.findByTestId("hearing-coach-section");
    expect(section).toHaveTextContent("Transcript-first training aid");
    const button = await screen.findByTestId("hearing-coach-generate");
    expect(button).toBeDisabled();
    await userEvent.click(await screen.findByTestId("hearing-coach-consent"));
    expect(button).not.toBeDisabled();
    await userEvent.click(button);

    expect(generateHearingCoachMock).toHaveBeenCalledWith({
      matterId: "m1",
      sessionId: "mh1",
      acknowledged: true,
    });
    const report = await screen.findByTestId("hearing-coach-report");
    expect(report).toHaveTextContent("Clarity");
    expect(report).toHaveTextContent("Source refs");
    expect(report).toHaveTextContent("Invoice A supports it");
    expect(report).toHaveTextContent("Remove new facts");
    expect(within(report).getByRole("link", { name: "View source" })).toHaveAttribute(
      "href",
      "/app/matters/m1/documents/att1/view",
    );
  });

  it("renders hearing coach empty and error states", async () => {
    const view = render(withClient(<MatterHearingsPage />));

    expect(await screen.findByText("No typed responses yet")).toBeInTheDocument();
    view.unmount();

    fetchHearingCoachMock.mockRejectedValue(new Error("status failed"));
    render(withClient(<MatterHearingsPage />));

    expect(
      await screen.findByText("Hearing coach status could not be loaded."),
    ).toBeInTheDocument();
  });

  it("keeps hearing coach copy within transcript-first legal-safety boundaries", async () => {
    render(withClient(<MatterHearingsPage />));

    const section = await screen.findByTestId("hearing-coach-section");
    expect(section).toHaveTextContent("not legal advice");
    expect(section.textContent).not.toMatch(
      /guaranteed|will win|will lose|win probability|loss probability|judge reputation|judge likes|judge dislikes|favorable judge|emotional|psychological|mental|biometric|stress|sentiment|personality|lie detection|voice|audio/i,
    );
  });

  it("renders review-required compliance items and hides rejected items", async () => {
    fetchMatterComplianceMock.mockResolvedValue({
      runs: [],
      items: [
        {
          id: "item-1",
          company_id: "company-1",
          matter_id: "m1",
          court_order_id: "order-1",
          attachment_id: null,
          extraction_run_id: "run-1",
          description: "File compliance affidavit",
          responsible_party: "Petitioner",
          due_on: "2026-06-20",
          timeline_text: "within two weeks from order date",
          filing_requirement: "Affidavit",
          court_direction: "File compliance affidavit",
          next_action: "Prepare affidavit",
          source_snippet: "Petitioner shall file compliance affidavit.",
          source_page: 2,
          source_paragraph: "5",
          confidence_label: "medium",
          status: "draft",
          review_status: "review_required",
          generated_task_id: null,
          generated_deadline_id: null,
          dedupe_key: "order-1:item-1",
          rejection_reason: null,
          waived_reason: null,
          completed_at: null,
          reviewed_by_membership_id: null,
          reviewed_at: null,
          created_at: "2026-06-06T10:00:00Z",
          updated_at: "2026-06-06T10:00:00Z",
        },
        {
          id: "item-2",
          company_id: "company-1",
          matter_id: "m1",
          court_order_id: "order-1",
          attachment_id: null,
          extraction_run_id: "run-1",
          description: "Rejected direction",
          responsible_party: null,
          due_on: null,
          timeline_text: null,
          filing_requirement: null,
          court_direction: null,
          next_action: null,
          source_snippet: "Rejected item source.",
          source_page: null,
          source_paragraph: null,
          confidence_label: "low",
          status: "rejected",
          review_status: "rejected",
          generated_task_id: null,
          generated_deadline_id: null,
          dedupe_key: "order-1:item-2",
          rejection_reason: "Not a direction",
          waived_reason: null,
          completed_at: null,
          reviewed_by_membership_id: "member-1",
          reviewed_at: "2026-06-06T11:00:00Z",
          created_at: "2026-06-06T10:00:00Z",
          updated_at: "2026-06-06T11:00:00Z",
        },
      ],
    });

    render(withClient(<MatterHearingsPage />));

    const panel = await screen.findByTestId("matter-compliance-panel");
    expect(await within(panel).findByText("File compliance affidavit")).toBeInTheDocument();
    expect(within(panel).queryByText("Rejected direction")).not.toBeInTheDocument();

    await userEvent.click(within(panel).getByRole("button", { name: "Confirm" }));
    expect(updateMatterComplianceItemMock).toHaveBeenCalledWith({
      matterId: "m1",
      itemId: "item-1",
      action: "confirm",
    });
  });

  it("BUG-051: shows uploaded order extraction status and queues document processing", async () => {
    useCapabilityMock.mockImplementation((cap: string) => cap === "documents:manage");
    fetchMatterComplianceMock.mockResolvedValue({
      runs: [
        {
          id: "upload",
          company_id: "company-1",
          matter_id: "m1",
          court_order_id: null,
          attachment_id: "att-order",
          source_type: "manual_upload",
          trigger: "attachment_processed",
          status: "skipped",
          skip_reason: "text_extraction_pending",
          model_run_id: null,
          parser_version: "compliance-v1",
          started_at: "2026-06-08T10:00:00Z",
          completed_at: "2026-06-08T10:00:01Z",
          error_message_redacted: null,
          metadata: {},
          created_at: "2026-06-08T10:00:00Z",
        },
      ],
      items: [],
    });

    render(withClient(<MatterHearingsPage />));

    const run = await screen.findByTestId("matter-compliance-run-upload");
    // In a lawyer's words, never the stored code.
    expect(run).toHaveTextContent("No readable text has been found in this document yet");
    expect(run).not.toHaveTextContent("text_extraction_pending");

    await userEvent.click(
      screen.getByTestId("matter-compliance-process-att-order"),
    );

    expect(retryMatterAttachmentMock).toHaveBeenCalledWith({
      matterId: "m1",
      attachmentId: "att-order",
    });
  });

  it("requires explicit accept or reject for next-hearing conflict suggestions", async () => {
    fetchNextHearingHistoryMock.mockResolvedValue({
      history: [
        {
          id: "history-1",
          company_id: "company-1",
          matter_id: "m1",
          old_date: "2026-06-01",
          new_date: "2026-06-15",
          source: "manual",
          source_ref_type: null,
          source_ref_id: null,
          changed_by_membership_id: "member-1",
          change_reason: "Lead lawyer update",
          manual_lock: true,
          created_at: "2026-06-06T10:00:00Z",
        },
      ],
      suggestions: [
        {
          id: "suggestion-1",
          company_id: "company-1",
          matter_id: "m1",
          suggested_date: "2026-06-22",
          existing_date: "2026-06-15",
          source: "case_tracking",
          source_ref_type: "tracked_case_update",
          source_ref_id: "update-1",
          confidence_label: "high",
          reason: "Provider date conflicts with manual lock",
          status: "pending",
          decided_by_membership_id: null,
          decided_at: null,
          created_at: "2026-06-06T10:00:00Z",
        },
        {
          id: "suggestion-2",
          company_id: "company-1",
          matter_id: "m1",
          suggested_date: "2026-06-30",
          existing_date: "2026-06-15",
          source: "court_sync",
          source_ref_type: "cause_list",
          source_ref_id: "entry-1",
          confidence_label: "medium",
          reason: "Already rejected",
          status: "rejected",
          decided_by_membership_id: "member-1",
          decided_at: "2026-06-06T11:00:00Z",
          created_at: "2026-06-06T10:00:00Z",
        },
      ],
    });

    render(withClient(<MatterHearingsPage />));

    const panel = await screen.findByTestId("next-hearing-provenance");
    expect(
      await within(panel).findByText(/Provider date conflicts with manual lock/i),
    ).toBeInTheDocument();
    expect(within(panel).queryByText(/Already rejected/i)).not.toBeInTheDocument();
    expect(within(panel).getAllByText(/manual lock/i).length).toBeGreaterThan(0);

    await userEvent.click(within(panel).getByRole("button", { name: "Accept" }));
    expect(decideNextHearingSuggestionMock).toHaveBeenCalledWith({
      matterId: "m1",
      suggestionId: "suggestion-1",
      action: "accept",
    });
  });

  it("removes operational hearing and tracking actions for a disposed matter", async () => {
    useCapabilityMock.mockReturnValue(true);
    workspaceData.current = {
      matter: {
        id: "m1",
        matter_code: "X",
        title: "Disposed matter",
        status: "disposed",
        court_name: "Delhi High Court",
        updated_at: "2026-07-15T10:00:00Z",
      },
      hearings: [],
      attachments: [{ id: "att1" }, { id: "att-1" }],
      invoices: [],
      time_entries: [],
      activity: [],
      tasks: [],
      notes: [],
      court_orders: [],
      cause_list_entries: [],
    } as unknown;

    render(withClient(<MatterHearingsPage />));

    expect(screen.queryByTestId("schedule-hearing-open")).not.toBeInTheDocument();
    expect(screen.queryByTestId("matter-case-tracking-panel")).not.toBeInTheDocument();
    const syncButton = await screen.findByTestId("matter-court-sync-run");
    expect(syncButton).toBeDisabled();
    expect(syncButton).toHaveAttribute(
      "title",
      "Disposed matters cannot run court sync. Reopen to Intake first.",
    );
  });

  it("does not poll reminders when none are queued or pending", async () => {
    vi.useFakeTimers();
    try {
      listMatterRemindersMock.mockResolvedValue({
        matter_id: "m1",
        reminders: [
          {
            id: "rem-1",
            hearing_id: "h1",
            recipient_email: "counsel@firm.example",
            channel: "email",
            status: "delivered",
            scheduled_for: "2026-06-10T09:00:00Z",
            sent_at: "2026-06-10T09:00:05Z",
            delivered_at: "2026-06-10T09:00:10Z",
            last_error: null,
            attempts: 1,
          },
        ],
      });

      render(withClient(<MatterHearingsPage />));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(listMatterRemindersMock).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(95_000);
      });
      expect(listMatterRemindersMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("polls reminders every 30s while a queued reminder exists and stops once terminal", async () => {
    vi.useFakeTimers();
    try {
      listMatterRemindersMock
        .mockResolvedValueOnce({
          matter_id: "m1",
          reminders: [
            {
              id: "rem-queued",
              hearing_id: "h1",
              recipient_email: "counsel@firm.example",
              channel: "email",
              status: "queued",
              scheduled_for: "2026-06-10T09:00:00Z",
              sent_at: null,
              delivered_at: null,
              last_error: null,
              attempts: 0,
            },
          ],
        })
        .mockResolvedValue({
          matter_id: "m1",
          reminders: [
            {
              id: "rem-queued",
              hearing_id: "h1",
              recipient_email: "counsel@firm.example",
              channel: "email",
              status: "sent",
              scheduled_for: "2026-06-10T09:00:00Z",
              sent_at: "2026-06-10T09:00:05Z",
              delivered_at: null,
              last_error: null,
              attempts: 1,
            },
          ],
        });

      render(withClient(<MatterHearingsPage />));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(listMatterRemindersMock).toHaveBeenCalledTimes(1);

      // Still queued → polls after 30s.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_100);
      });
      expect(listMatterRemindersMock).toHaveBeenCalledTimes(2);

      // Now terminal ("sent") → no further polling.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(90_000);
      });
      expect(listMatterRemindersMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("BUG-024/025/032: renders Edit/Mark completed buttons, collapses duplicate reminder timestamps with channels, and moves past scheduled hearings to Completed", async () => {
    useCapabilityMock.mockImplementation((cap: string) => cap === "matters:write");
    workspaceData.current = {
      ...(workspaceData.current as object),
      hearings: [
        {
          id: "h-future",
          hearing_on: "2028-11-15",
          forum_name: "Delhi High Court",
          judge_name: "Justice A. Rao",
          purpose: "Final arguments",
          status: "scheduled",
        },
        {
          id: "h-past-scheduled",
          hearing_on: "2024-03-10",
          forum_name: "Delhi High Court",
          purpose: "Past unclosed listing",
          status: "scheduled",
        },
      ],
      court_orders: [],
      cause_list_entries: [],
    };
    listMatterRemindersMock.mockResolvedValue({
      matter_id: "m1",
      reminders: [
        {
          id: "rem-email",
          hearing_id: "h-future",
          recipient_email: "counsel@firm.example",
          channel: "email",
          status: "queued",
          scheduled_for: "2028-11-14T12:30:00Z",
          sent_at: null,
          delivered_at: null,
          last_error: null,
          attempts: 0,
        },
        {
          id: "rem-inapp",
          hearing_id: "h-future",
          recipient_email: null,
          channel: "in_app",
          status: "queued",
          scheduled_for: "2028-11-14T12:30:00Z",
          sent_at: null,
          delivered_at: null,
          last_error: null,
          attempts: 0,
        },
      ],
    });

    const user = userEvent.setup();
    render(withClient(<MatterHearingsPage />));

    expect(screen.getByTestId("upcoming-hearing-h-future")).toBeInTheDocument();
    expect(screen.getByTestId("completed-hearing-h-past-scheduled")).toBeInTheDocument();
    // AISH-05 (BUG-005): past-dated hearings in Completed hearings must be read-only (no Edit button).
    expect(screen.queryByTestId("hearing-edit-h-past-scheduled")).not.toBeInTheDocument();

    // BUG-032: 2 same-timestamp channels collapse to 1 pill with both channels labeled
    const pills = await screen.findAllByTestId("hearing-reminder-pill");
    expect(pills).toHaveLength(1);
    expect(pills[0]).toHaveTextContent(/Email & In-app/);

    // BUG-025: Edit modal
    await user.click(screen.getByTestId("hearing-edit-h-future"));
    expect(await screen.findByTestId("edit-hearing-dialog")).toBeInTheDocument();
    await user.clear(screen.getByTestId("edit-hearing-purpose"));
    await user.type(screen.getByTestId("edit-hearing-purpose"), "Amended final arguments");
    await user.click(screen.getByTestId("edit-hearing-submit"));
    await waitFor(() =>
      expect(updateMatterHearingDetailsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          matterId: "m1",
          hearingId: "h-future",
          purpose: "Amended final arguments",
        }),
      ),
    );

    // BUG-025: Mark completed
    await user.click(screen.getByTestId("hearing-complete-h-future"));
    await waitFor(() =>
      expect(completeMatterHearingMock).toHaveBeenCalledWith({
        matterId: "m1",
        hearingId: "h-future",
      }),
    );
  });

  it("BUG-033/036/037/105/109: validates manual order creation, hides edited compliance Confirm/Reject buttons, uses non-timeline source links, and submits elapsedSeconds", async () => {
    useCapabilityMock.mockImplementation((cap: string) => cap === "hearing_packs:generate");
    workspaceData.current = {
      ...(workspaceData.current as object),
      hearings: [],
      court_orders: [
        {
          id: "o-manual",
          title: "Manual Stay Order",
          order_date: "2026-08-12",
          summary: "Interim stay continued till next listing date.",
          order_attachment_id: null,
        },
      ],
      cause_list_entries: [],
    };
    fetchMatterComplianceMock.mockResolvedValue({
      runs: [],
      items: [
        {
          id: "comp-edited",
          company_id: "c1",
          matter_id: "m1",
          court_order_id: "o-manual",
          attachment_id: null,
          extraction_run_id: "run-1",
          description: "Edited compliance direction",
          responsible_party: "Counsel",
          due_on: "2026-09-01",
          source_snippet: "File compliance affidavit.",
          confidence_label: "high",
          status: "pending",
          review_status: "edited",
          dedupe_key: "k1",
          created_at: "2026-08-12T10:00:00Z",
          updated_at: "2026-08-12T10:00:00Z",
        },
      ],
    });
    fetchProceedingIntelligenceMock.mockResolvedValue({
      matter_id: "m1",
      generated_at: "2026-08-12T10:00:00Z",
      disclaimer: "Proceeding intelligence is source-backed, not legal advice.",
      orders: [
        {
          court_order_id: "o-manual",
          sync_run_id: null,
          title: "Manual Stay Order",
          order_date: "2026-08-12",
          source: "manual_remarks",
          source_reference: null,
          order_attachment_id: null,
          extraction_status: "supported",
          missing_data: [],
          signals: [
            {
              id: "sig-manual",
              matter_id: "m1",
              court_order_id: "o-manual",
              sync_run_id: null,
              signal_type: "order_kind",
              signal_text: "Stay granted",
              action_required: "Comply with stay order",
              due_on: null,
              hearing_on: null,
              order_kind: "stay_order",
              confidence_label: "high",
              source_snippet: "Interim stay continued till next listing date.",
              review_status: "review_required",
              generated_task_id: null,
              generated_deadline_id: null,
              extraction_method: "deterministic",
              parser_version: "v1",
              created_at: "2026-08-12T10:00:00Z",
              updated_at: "2026-08-12T10:00:00Z",
            },
          ],
        },
      ],
      pending_compliance_items: [],
    });
    fetchMockHearingsMock.mockResolvedValue({
      matter_id: "m1",
      generated_at: "2026-08-12T10:00:00Z",
      disclaimer: "Mock hearings are decision support, not legal advice.",
      sessions: [mockHearingSession()],
      latest_session: mockHearingSession(),
    });
    submitMockHearingResponseMock.mockResolvedValue(mockHearingSession());

    const user = userEvent.setup();
    render(withClient(<MatterHearingsPage />));

    // BUG-109: edited compliance item hides Confirm/Reject/Waive and shows Complete
    const compliancePanel = await screen.findByTestId("matter-compliance-panel");
    expect(await within(compliancePanel).findByText("Edited compliance direction")).toBeInTheDocument();
    expect(within(compliancePanel).queryByRole("button", { name: "Confirm" })).not.toBeInTheDocument();
    expect(within(compliancePanel).queryByRole("button", { name: "Reject" })).not.toBeInTheDocument();
    expect(within(compliancePanel).getByRole("button", { name: "Complete" })).toBeInTheDocument();

    // BUG-036 & BUG-037: hidden-scroll table + source link points to order anchor, NOT /timeline
    const tableWrap = await screen.findByTestId("proceeding-signals-table");
    expect(tableWrap).toHaveClass("max-h-[24rem]", "overflow-y-auto", "overscroll-contain", "scrollbar-none");
    const signalRow = screen.getByTestId("proceeding-signal-sig-manual");
    const sourceLink = within(signalRow).getByRole("link", { name: "View source" });
    expect(sourceLink).toHaveAttribute("href", "#matter-court-order-o-manual");
    expect(sourceLink.getAttribute("href")).not.toContain("/timeline");

    // BUG-033: invalid numeric-only court order title is rejected inline
    await user.click(screen.getAllByTestId("add-court-order-open")[0]);
    await user.type(screen.getByTestId("add-court-order-date"), "2026-08-15");
    await user.type(screen.getByTestId("add-court-order-title"), "123456");
    await user.type(screen.getByTestId("add-court-order-summary"), "Interim stay granted.");
    await user.click(screen.getByTestId("add-court-order-submit"));
    expect(await screen.findByTestId("add-court-order-error")).toHaveTextContent(/must contain letters/i);
    expect(createValidatedCourtOrderAndExtractMock).not.toHaveBeenCalled();

    // Close order modal and verify BUG-105 elapsedSeconds on mock hearing response
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.type(
      await screen.findByTestId("mock-hearing-response-input"),
      "Invoice A confirms payment.",
    );
    await user.click(screen.getByTestId("mock-hearing-submit-response"));
    await waitFor(() =>
      expect(submitMockHearingResponseMock).toHaveBeenCalledWith(
        expect.objectContaining({
          matterId: "m1",
          sessionId: "mh1",
          questionId: "mq1",
          elapsedSeconds: expect.any(Number),
        }),
      ),
    );
  });

  it("AISH-05 (BUG-005): omits Edit button on completed and past-dated hearings while keeping upcoming hearings editable", () => {
    useCapabilityMock.mockImplementation((cap: string) => cap === "matters:write");
    workspaceData.current = {
      ...(workspaceData.current as object),
      hearings: [
        {
          id: "h-upcoming-edit",
          hearing_on: "2028-09-10",
          forum_name: "Delhi High Court",
          purpose: "Admission arguments",
          status: "scheduled",
        },
        {
          id: "h-completed-status",
          hearing_on: "2028-09-15",
          forum_name: "Delhi High Court",
          purpose: "Completed interim motion",
          status: "completed",
          outcome_note: "Interim relief granted and recorded.",
        },
        {
          id: "h-completed-past",
          hearing_on: "2024-02-01",
          forum_name: "Delhi High Court",
          purpose: "Past hearing listing",
          status: "scheduled",
          outcome_note: "Matter adjourned.",
        },
      ],
      court_orders: [],
      cause_list_entries: [],
    };

    render(withClient(<MatterHearingsPage />));

    const upcoming = screen.getByTestId("upcoming-hearing-h-upcoming-edit");
    expect(within(upcoming).getByTestId("hearing-edit-h-upcoming-edit")).toBeInTheDocument();

    const completedStatus = screen.getByTestId("completed-hearing-h-completed-status");
    expect(completedStatus).toHaveTextContent("Interim relief granted and recorded.");
    expect(within(completedStatus).queryByTestId("hearing-edit-h-completed-status")).toBeNull();
    expect(within(completedStatus).queryByRole("button", { name: /Edit/i })).toBeNull();

    const completedPast = screen.getByTestId("completed-hearing-h-completed-past");
    expect(completedPast).toHaveTextContent("Matter adjourned.");
    expect(within(completedPast).queryByTestId("hearing-edit-h-completed-past")).toBeNull();
    expect(within(completedPast).queryByRole("button", { name: /Edit/i })).toBeNull();
  });
});
