/** @vitest-environment jsdom */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  listCourtCardsMock,
  createCourtCardMock,
  deleteCourtCardMock,
  fetchAlertsMock,
  searchRelatedMock,
  toastSuccessMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  listCourtCardsMock: vi.fn(),
  createCourtCardMock: vi.fn(),
  deleteCourtCardMock: vi.fn(),
  fetchAlertsMock: vi.fn(),
  searchRelatedMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchMatterCourtCards: listCourtCardsMock,
  createMatterCourtCard: createCourtCardMock,
  deleteMatterCourtCard: deleteCourtCardMock,
  fetchWorkspaceActiveAlerts: fetchAlertsMock,
  searchRelatedMattersAcrossIndia: searchRelatedMock,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: () => true,
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastSuccessMock,
    error: toastErrorMock,
  },
}));

import { CustomCourtCardsSection } from "./CustomCourtCardsSection";
import { RelatedMattersSearchPanel } from "./RelatedMattersSearchPanel";
import { WorkspaceActiveAlertsCard } from "./WorkspaceActiveAlertsCard";

function wrap(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe("Dec 21 Provakil MoM widgets (MOM-002, MOM-003, MOM-004)", () => {
  beforeEach(() => {
    listCourtCardsMock.mockReset();
    createCourtCardMock.mockReset();
    deleteCourtCardMock.mockReset();
    fetchAlertsMock.mockReset();
    searchRelatedMock.mockReset();
    toastSuccessMock.mockReset();
    toastErrorMock.mockReset();
  });

  it("renders CustomCourtCardsSection, validates input, creates and deletes a court card (MOM-002)", async () => {
    listCourtCardsMock.mockResolvedValue({
      cards: [
        {
          id: "card-1",
          title: "Delhi High Court",
          court_name: "Delhi High Court",
          forum_level: "high_court",
          practice_area: "Arbitration",
          display_order: 0,
          pending_count: 4,
          disposed_count: 2,
          intake_count: 1,
          total_count: 7,
          created_at: "2026-12-21T00:00:00Z",
          updated_at: "2026-12-21T00:00:00Z",
        },
      ],
      available_courts: ["Delhi High Court", "Bombay High Court"],
    });
    createCourtCardMock.mockResolvedValue({
      id: "card-2",
      title: "Supreme Court Watch",
      court_name: "Supreme Court of India",
      forum_level: "supreme_court",
      practice_area: null,
      display_order: 1,
      pending_count: 1,
      disposed_count: 0,
      intake_count: 0,
      total_count: 1,
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
    });
    deleteCourtCardMock.mockResolvedValue(undefined);

    wrap(<CustomCourtCardsSection />);

    await waitFor(() => {
      expect(screen.getByTestId("court-card-pending-card-1")).toHaveTextContent("4");
    });
    expect(screen.getAllByText("Delhi High Court").length).toBeGreaterThanOrEqual(1);

    // Open Add court card dialog and trigger validation error first.
    fireEvent.click(screen.getByTestId("add-court-card-open"));
    fireEvent.change(screen.getByTestId("court-card-title"), { target: { value: "A" } });
    fireEvent.click(screen.getByTestId("court-card-submit"));
    expect(screen.getByRole("alert")).toHaveTextContent(/at least 2 characters/i);

    // Valid title without filter shows filter error.
    fireEvent.change(screen.getByTestId("court-card-title"), {
      target: { value: "Supreme Court Watch" },
    });
    fireEvent.click(screen.getByTestId("court-card-submit"));
    expect(screen.getByRole("alert")).toHaveTextContent(/at least one filter/i);

    // Valid creation.
    fireEvent.change(screen.getByTestId("court-card-court"), {
      target: { value: "Supreme Court of India" },
    });
    fireEvent.change(screen.getByTestId("court-card-forum"), {
      target: { value: "supreme_court" },
    });
    fireEvent.change(screen.getByTestId("court-card-area"), {
      target: { value: "Constitutional" },
    });
    fireEvent.click(screen.getByTestId("court-card-submit"));

    await waitFor(() => {
      expect(createCourtCardMock).toHaveBeenCalledWith({
        title: "Supreme Court Watch",
        court_name: "Supreme Court of India",
        forum_level: "supreme_court",
        practice_area: "Constitutional",
      });
    });

    // Delete existing card through the shared confirmation dialog.
    const removeBtn = screen.getByRole("button", { name: /Remove Delhi High Court/i });
    fireEvent.click(removeBtn);
    const confirmBtn = await screen.findByRole("button", { name: /^Remove court card$/i });
    fireEvent.click(confirmBtn);
    await waitFor(() => {
      expect(deleteCourtCardMock).toHaveBeenCalledWith("card-1");
    });
  });

  it("renders WorkspaceActiveAlertsCard with both active alerts and empty state (MOM-003)", async () => {
    fetchAlertsMock.mockResolvedValueOnce({
      alerts: [
        {
          id: "alert-1",
          alert_type: "ecourts_update",
          severity: "high",
          title: "Next hearing date changed",
          summary: "Hearing rescheduled to 15-01-2027",
          matter_id: "matter-1",
          matter_code: "ARB-01",
          matter_title: "Northstar v. BluePeak",
          court_name: "Delhi High Court",
          cnr_number: "DLHC010012342026",
          occurred_at: "2026-12-21T08:00:00Z",
          href: "/app/matters/matter-1",
          source: "ecourts",
        },
        {
          id: "alert-2",
          alert_type: "related_matter",
          severity: "normal",
          title: "Related workspace matter identified",
          summary: "Shared party Northstar",
          matter_id: "matter-2",
          matter_code: "ARB-02",
          matter_title: "Northstar v. Metro",
          court_name: "Bombay High Court",
          cnr_number: null,
          occurred_at: "2026-12-21T07:00:00Z",
          href: "/app/matters/matter-2",
          source: "workspace",
        },
      ],
      total: 2,
      monitored_matter_count: 2,
    });

    const first = wrap(<WorkspaceActiveAlertsCard enabled />);
    await waitFor(() => {
      expect(screen.getByText("Next hearing date changed")).toBeInTheDocument();
    });
    expect(screen.getByText("Related workspace matter identified")).toBeInTheDocument();
    first.unmount();

    fetchAlertsMock.mockResolvedValueOnce({
      alerts: [],
      total: 0,
      monitored_matter_count: 0,
    });
    wrap(<WorkspaceActiveAlertsCard enabled />);
    await waitFor(() => {
      expect(screen.getByText(/No active alerts for your workspace matters yet/i)).toBeInTheDocument();
    });
  });

  it("renders RelatedMattersSearchPanel, validates short queries, and displays 3 result groups (MOM-004)", async () => {
    searchRelatedMock.mockResolvedValue({
      query: "Northstar",
      workspace_matters: [
        {
          matter_id: "matter-1",
          matter_code: "ARB-01",
          title: "Northstar v. BluePeak",
          status: "active",
          court_name: "Delhi High Court",
          case_number: "O.M.P.(COMM) 120/2026",
          cnr_number: "DLHC010012342026",
          client_name: "Northstar Systems",
          opposing_party: "BluePeak Ltd",
          match_reason: "Direct workspace match",
        },
      ],
      tracked_cases: [
        {
          tracked_case_id: "tc-1",
          case_title: "Northstar Tracking Case",
          court_name: "Delhi High Court",
          cnr_number: "DLHC010012342026",
          case_number: "O.M.P.(COMM) 120/2026",
          current_status: "Pending",
          next_hearing_on: "2027-01-15",
          linked_matter_id: "matter-1",
        },
      ],
      indian_court_records: [
        {
          authority_id: "auth-1",
          title: "Northstar Energy v. Union of India",
          court_name: "Supreme Court of India",
          forum_level: "supreme_court",
          case_reference: "Civil Appeal 42/2025",
          neutral_citation: "2025 INSC 101",
          decision_date: "2025-02-10",
          summary: "Arbitration jurisdiction holding.",
        },
      ],
      ecourts_portal_note: "Live eCourts India search is bounded by portal availability.",
    });

    wrap(<RelatedMattersSearchPanel />);
    fireEvent.click(screen.getByTestId("related-matters-search-open"));

    // Short query rejected client-side.
    fireEvent.change(screen.getByTestId("related-matters-keyword"), { target: { value: "a" } });
    fireEvent.click(screen.getByTestId("related-matters-search-submit"));
    expect(screen.getByRole("alert")).toHaveTextContent(/at least 2 characters/i);

    // Valid search displays workspace matters, tracked cases, and Indian court records.
    fireEvent.change(screen.getByTestId("related-matters-keyword"), {
      target: { value: "Northstar" },
    });
    fireEvent.click(screen.getByTestId("related-matters-search-submit"));

    await waitFor(() => {
      expect(screen.getByTestId("related-matters-results")).toBeInTheDocument();
    });
    expect(screen.getByText("Northstar v. BluePeak")).toBeInTheDocument();
    expect(screen.getByText("Northstar Tracking Case")).toBeInTheDocument();
    expect(screen.getByText("Northstar Energy v. Union of India")).toBeInTheDocument();
  });
});
