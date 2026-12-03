import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchProceedingIntelligenceMock, workspaceData } = vi.hoisted(() => ({
  fetchProceedingIntelligenceMock: vi.fn(),
  workspaceData: { current: null as unknown },
}));

vi.mock("@/lib/api/endpoints", () => ({
  analyzeAffidavitIntelligence: vi.fn(),
  fetchMockHearingReadiness: vi.fn().mockResolvedValue({
    matter_id: "m1",
    ready: false,
    checks: [],
    next_action: "upload_affidavit",
    next_action_attachment_id: null,
    next_action_detail: "Upload the affidavit.",
    affidavit_document_types: ["affidavit"],
    affidavit_sources: [],
    latest_completed_run_id: null,
    available_question_count: 0,
    available_question_categories: [],
  }),
  completeMockHearing: vi.fn(),
  createMatterHearing: vi.fn(),
  fetchNotificationPreferences: vi.fn().mockResolvedValue({ tenant: { channels: {} } }),
  createMatterCourtOrder: vi.fn(),
  uploadMatterAttachment: vi.fn(),
  decideNextHearingSuggestion: vi.fn(),
  fetchCalendarSyncStatus: vi.fn().mockResolvedValue({
    provider_available: true,
    durable_automation: "blocked_pending_provider_approval",
    connections: [],
    syncs: [],
  }),
  fetchHearingCoach: vi.fn().mockResolvedValue({
    matter_id: "m1",
    generated_at: "2026-05-12T00:00:00Z",
    status: "no_mock_hearing_responses",
    disclaimer: "Hearing coach is a transcript-first training aid, not legal advice.",
    consent_required: true,
    latest_session_id: null,
    response_count: 0,
    limitation_notes: [],
  }),
  fetchMatterCompliance: vi.fn().mockResolvedValue({ runs: [], items: [] }),
  fetchMockHearings: vi.fn().mockResolvedValue({
    matter_id: "m1",
    generated_at: "2026-05-11T00:00:00Z",
    disclaimer: "Mock hearings are hearing-preparation decision support, not legal advice.",
    sessions: [],
    latest_session: null,
  }),
  fetchNextHearingHistory: vi.fn().mockResolvedValue({ history: [], suggestions: [] }),
  fetchProceedingIntelligence: fetchProceedingIntelligenceMock,
  generateHearingCoach: vi.fn(),
  listMatterReminders: vi.fn().mockResolvedValue({ matter_id: "m1", reminders: [] }),
  pullMatterCourtSync: vi.fn(),
  retryMatterAttachment: vi.fn(),
  startMockHearing: vi.fn(),
  submitMockHearingResponse: vi.fn(),
  syncHearingToOutlook: vi.fn(),
  updateMatterComplianceItem: vi.fn(),
  updateMatterHearing: vi.fn(),
}));

vi.mock("@/lib/use-matter-workspace", () => ({
  useMatterWorkspace: () => ({ data: workspaceData.current }),
}));

vi.mock("@/lib/capabilities", () => ({ useCapability: () => false }));

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "m1" }) }));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import MatterHearingsPage from "@/app/app/matters/[id]/hearings/page";

const pad = (value: number) => String(value).padStart(2, "0");

// Cap (10) + 5: the Cause-list imports card listed ten entries and said nothing.
const ENTRIES = Array.from({ length: 15 }, (_, index) => ({
  id: `entry-${index + 1}`,
  item_number: `${index + 1}`,
  bench_name: "Court 4",
  resolved_bench: [],
  listing_date: "2026-06-01",
  stage: "listed",
}));

// Four per order + 5: directions beyond the fourth on an order were hidden.
const SIGNALS = Array.from({ length: 9 }, (_, index) => ({
  id: `sig-${index + 1}`,
  matter_id: "m1",
  court_order_id: "o1",
  sync_run_id: "sync-1",
  signal_type: "reply_affidavit_deadline",
  signal_text: `Direction ${pad(index + 1)}`,
  action_required: `Direction ${pad(index + 1)} must be complied with.`,
  due_on: "2026-05-20",
  hearing_on: null,
  order_kind: null,
  confidence_label: "high",
  source_snippet: `Direction ${pad(index + 1)} source.`,
  review_status: "review_required",
  generated_task_id: null,
  generated_deadline_id: null,
  extraction_method: "deterministic",
  parser_version: "caseops-proceeding-deterministic-v1",
  created_at: "2026-05-11T00:00:00Z",
  updated_at: "2026-05-11T00:00:00Z",
}));

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MatterHearingsPage />
    </QueryClientProvider>,
  );
}

describe("MatterHearingsPage list caps", () => {
  beforeEach(() => {
    workspaceData.current = {
      matter: { id: "m1", matter_code: "X", title: "T", status: "active" },
      hearings: [],
      attachments: [],
      invoices: [],
      time_entries: [],
      activity: [],
      tasks: [],
      notes: [],
      court_orders: [],
      cause_list_entries: ENTRIES,
    };
    fetchProceedingIntelligenceMock.mockReset().mockResolvedValue({
      matter_id: "m1",
      generated_at: "2026-05-11T00:00:00Z",
      disclaimer: "Proceeding intelligence is source-backed decision support. It is not legal advice.",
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
          signals: SIGNALS,
        },
      ],
      pending_compliance_items: [],
    });
  });

  it("states the cause-list entry count and reaches every entry", async () => {
    renderPage();

    expect(await screen.findByTestId("cause-list-entry-entry-1")).toBeInTheDocument();
    const cap = screen.getByTestId("matter-cause-list-cap");
    expect(within(cap).getByTestId("matter-cause-list-cap-count")).toHaveTextContent(
      "Showing 10 of 15 entries.",
    );
    expect(screen.queryByTestId("cause-list-entry-entry-11")).not.toBeInTheDocument();

    fireEvent.click(within(cap).getByRole("button", { name: "Show all 15" }));

    for (const entry of ENTRIES) {
      expect(screen.getByTestId(`cause-list-entry-${entry.id}`)).toBeInTheDocument();
    }
  });

  it("lists every direction extracted from an order", async () => {
    renderPage();

    expect(await screen.findByTestId("proceeding-signal-sig-1")).toBeInTheDocument();
    for (const signal of SIGNALS) {
      expect(screen.getByTestId(`proceeding-signal-${signal.id}`)).toHaveTextContent(signal.source_snippet);
    }
  });
});
