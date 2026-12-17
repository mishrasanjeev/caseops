import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  GcPanelDashboardResponse,
  SharedClientSpaceDetailResponse,
  SharedClientSpaceListResponse,
  SharedSpaceAskResponse,
} from "@/lib/api/enterprise-spaces";

const {
  listSharedSpacesMock,
  createSharedSpaceMock,
  getSharedSpaceDetailMock,
  addSharedSpaceItemMock,
  addSharedSpaceCommentMock,
  askSharedSpaceMock,
  getGcPanelDashboardMock,
} = vi.hoisted(() => ({
  listSharedSpacesMock: vi.fn(),
  createSharedSpaceMock: vi.fn(),
  getSharedSpaceDetailMock: vi.fn(),
  addSharedSpaceItemMock: vi.fn(),
  addSharedSpaceCommentMock: vi.fn(),
  askSharedSpaceMock: vi.fn(),
  getGcPanelDashboardMock: vi.fn(),
}));

vi.mock("@/lib/api/enterprise-spaces", async (load) => ({
  ...(await load<typeof import("@/lib/api/enterprise-spaces")>()),
  listSharedSpaces: listSharedSpacesMock,
  createSharedSpace: createSharedSpaceMock,
  getSharedSpaceDetail: getSharedSpaceDetailMock,
  addSharedSpaceItem: addSharedSpaceItemMock,
  addSharedSpaceComment: addSharedSpaceCommentMock,
  askSharedSpace: askSharedSpaceMock,
  getGcPanelDashboard: getGcPanelDashboardMock,
}));

import SharedClientSpacesPage from "@/app/app/shared-spaces/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const SAMPLE_DETAIL: SharedClientSpaceDetailResponse = {
  id: "space-helios-1",
  company_id: "comp-1",
  matter_id: "mat-1",
  matter_code: "MAT-2026-09",
  matter_title: "Project Helios Acquisition",
  vault_id: null,
  vault_name: null,
  client_id: null,
  client_name: null,
  created_by_membership_id: "mem-1",
  name: "Project Helios SPA Deal Room",
  space_slug: "project-helios-spa",
  description: "Bilateral M&A schedules and indemnity redlines",
  status: "active",
  allow_client_uploads: true,
  allow_shared_ai_qa: true,
  require_portal_mfa: false,
  shared_item_count: 1,
  comment_count: 1,
  participants: [],
  created_at: "2026-12-17T08:00:00Z",
  updated_at: "2026-12-17T09:00:00Z",
  items: [
    {
      item_id: "item-indemnity-1",
      item_type: "clause_redline",
      title: "SPA Clause 14 Indemnity Cap Matrix",
      content_text:
        "Aggregate Seller indemnity liability is capped at INR 120 Crore with a 3-year tax survival period.",
      clause_ref: "Clause 14.2",
      vault_review_table_id: null,
      table_rows_snapshot: [],
      shared_by_name: "Sanjay Mishra",
      shared_by_side: "firm",
      turnaround_due_on: "2026-12-24",
      status: "awaiting_client_review",
      comments: [
        {
          comment_id: "comm-1",
          item_id: "item-indemnity-1",
          clause_ref: "Clause 14.2",
          stance: "counter_redline",
          proposed_redline_text: "Cap general warranties at INR 90 Crore",
          body: "Buyer requested higher tax basket; proposing split cap.",
          author_name: "Asha Rao",
          author_side: "client",
          created_at: "2026-12-17T09:15:00Z",
        },
      ],
      shared_at: "2026-12-17T08:30:00Z",
    },
  ],
};

const SAMPLE_LIST: SharedClientSpaceListResponse = {
  spaces: [SAMPLE_DETAIL],
  total: 1,
};

const SAMPLE_GC_PANEL: GcPanelDashboardResponse = {
  company_slug: "aster-legal",
  as_of_date: "2026-12-17",
  active_shared_spaces_count: 1,
  active_shared_matters_count: 3,
  outside_counsel_firms_count: 2,
  pending_deliverables_count: 1,
  overdue_deliverables_count: 0,
  on_track_sla_pct: 100,
  avg_redline_turnaround_hours: 6.5,
  spend_summary: {
    currency: "INR",
    total_budget_minor: 500_000_00,
    total_billed_minor: 225_000_00,
    total_approved_minor: 200_000_00,
    utilization_pct: 45.0,
  },
  firms: [
    {
      counsel_id: "oc-1",
      firm_name: "Shardul Chambers LLP",
      firm_city: "Mumbai",
      panel_status: "active",
      active_assignments: 2,
      budget_minor: 300_000_00,
      billed_minor: 150_000_00,
      approved_minor: 150_000_00,
      currency: "INR",
    },
  ],
  pending_deliverables: [
    {
      space_id: "space-helios-1",
      space_name: "Project Helios SPA Deal Room",
      matter_id: "mat-1",
      item_id: "item-indemnity-1",
      title: "SPA Clause 14 Indemnity Cap Matrix",
      item_type: "clause_redline",
      shared_by_side: "firm",
      turnaround_due_on: "2026-12-24",
      is_overdue: false,
      status: "awaiting_client_review",
    },
  ],
};

describe("SharedClientSpacesPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listSharedSpacesMock.mockResolvedValue(SAMPLE_LIST);
    getSharedSpaceDetailMock.mockResolvedValue(SAMPLE_DETAIL);
    getGcPanelDashboardMock.mockResolvedValue(SAMPLE_GC_PANEL);
  });

  it("renders shared space items, runs Space-Scoped Grounded AI Q&A, and copies zero-seat intake link", async () => {
    const qaMockResponse: SharedSpaceAskResponse = {
      space_id: "space-helios-1",
      question: "What is the indemnity cap?",
      answer:
        "Based strictly on the 1 relevant item(s) shared in 'Project Helios SPA Deal Room':\n- SPA Clause 14 Indemnity Cap Matrix (Clause 14.2): Aggregate Seller indemnity liability is capped at INR 120 Crore [Shared Item 1: SPA Clause 14 Indemnity Cap Matrix]",
      citations: [
        {
          item_id: "item-indemnity-1",
          citation_label: "[Shared Item 1: SPA Clause 14 Indemnity Cap Matrix]",
          title: "SPA Clause 14 Indemnity Cap Matrix",
          item_type: "clause_redline",
          excerpt:
            "Aggregate Seller indemnity liability is capped at INR 120 Crore",
        },
      ],
      isolated_to_space: true,
      excluded_internal_notes: true,
      shared_items_evaluated: 1,
      generated_at: "2026-12-17T09:30:00Z",
    };
    askSharedSpaceMock.mockResolvedValueOnce(qaMockResponse);

    render(withClient(<SharedClientSpacesPage />));

    await waitFor(() => {
      expect(
        screen.getByTestId("active-shared-space-card"),
      ).toBeInTheDocument();
    });

    expect(
      screen.getAllByText("SPA Clause 14 Indemnity Cap Matrix").length,
    ).toBeGreaterThan(0);
    expect(screen.getByText(/Due 24-12-2026/)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("copy-zero-seat-intake-link"));
    expect(
      screen.getByTestId("copied-intake-link-banner"),
    ).toHaveTextContent("/portal/intake?workspace=aster-legal");

    fireEvent.change(screen.getByTestId("space-ask-input"), {
      target: { value: "What is the indemnity cap?" },
    });
    fireEvent.click(screen.getByTestId("space-ask-submit"));

    await waitFor(() => {
      expect(screen.getByTestId("space-ask-answer")).toBeInTheDocument();
    });
    expect(askSharedSpaceMock).toHaveBeenCalledWith(
      "space-helios-1",
      "What is the indemnity cap?",
    );
    expect(
      screen.getAllByText(/\[Shared Item 1: SPA Clause 14 Indemnity Cap Matrix\]/).length,
    ).toBeGreaterThan(0);
  });

  it("switches to Cross-Firm GC Panel Overview and renders outside counsel spend & SLA metrics", async () => {
    render(withClient(<SharedClientSpacesPage />));

    await waitFor(() => {
      expect(screen.getByTestId("tab-gc-panel")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("tab-gc-panel"));

    await waitFor(() => {
      expect(screen.getByTestId("gc-panel-dashboard")).toBeInTheDocument();
    });

    expect(screen.getByText("Shardul Chambers LLP")).toBeInTheDocument();
    expect(screen.getByText("100% On-Track")).toBeInTheDocument();
    expect(screen.getByText(/17-12-2026/)).toBeInTheDocument();
  });
});
