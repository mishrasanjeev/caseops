import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  listMattersMock,
  listDraftsMock,
  fetchDraftMock,
  listVaultsMock,
  getVaultDetailMock,
  useCapabilityMock,
  toastErrorMock,
  toastSuccessMock,
} = vi.hoisted(() => ({
  listSharedSpacesMock: vi.fn(),
  createSharedSpaceMock: vi.fn(),
  getSharedSpaceDetailMock: vi.fn(),
  addSharedSpaceItemMock: vi.fn(),
  addSharedSpaceCommentMock: vi.fn(),
  askSharedSpaceMock: vi.fn(),
  getGcPanelDashboardMock: vi.fn(),
  listMattersMock: vi.fn(),
  listDraftsMock: vi.fn(),
  fetchDraftMock: vi.fn(),
  listVaultsMock: vi.fn(),
  getVaultDetailMock: vi.fn(),
  useCapabilityMock: vi.fn(),
  toastErrorMock: vi.fn(),
  toastSuccessMock: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    error: toastErrorMock,
    success: toastSuccessMock,
  },
}));

vi.mock("@/lib/api/endpoints", () => ({
  listMatters: listMattersMock,
  listDrafts: listDraftsMock,
  fetchDraft: fetchDraftMock,
}));

vi.mock("@/lib/api/vaults-knowledge", () => ({
  listVaults: listVaultsMock,
  getVaultDetail: getVaultDetailMock,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: useCapabilityMock,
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

const SAMPLE_MATTER = {
  id: "mat-1",
  company_id: "comp-1",
  matter_code: "MAT-2026-09",
  title: "Project Helios Acquisition",
  client_name: "Helios Ventures Pvt Ltd",
  status: "active",
  is_active: true,
  updated_at: "2026-12-17T08:00:00Z",
  created_at: "2026-12-17T08:00:00Z",
};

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
  participants: [
    {
      full_name: "Asha Rao",
      email: "asha@helioscorp.in",
      organization: "Helios Ventures Pvt Ltd",
      side: "client",
    },
  ],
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
    window.history.replaceState(null, "", "/app/shared-spaces");
    vi.clearAllMocks();
    useCapabilityMock.mockReturnValue(true);
    listMattersMock.mockResolvedValue({
      matters: [SAMPLE_MATTER],
      next_cursor: null,
    });
    listDraftsMock.mockResolvedValue({
      drafts: [
        {
          id: "dr-10",
          title: "Indemnity Counter-Proposal Memo",
          status: "in_review",
          current_version_id: "ver-1",
          versions: [],
        },
      ],
    });
    fetchDraftMock.mockResolvedValue({
      id: "dr-10",
      title: "Indemnity Counter-Proposal Memo",
      status: "in_review",
      current_version_id: "ver-1",
      versions: [
        {
          id: "ver-1",
          revision: 1,
          body: "Seller agrees to split general warranty cap at INR 95 Crore.",
        },
      ],
    });
    listVaultsMock.mockResolvedValue({
      vaults: [
        {
          id: "vlt-1",
          name: "Project Helios VDR",
          vault_code: "VLT-HEL-01",
        },
      ],
    });
    getVaultDetailMock.mockResolvedValue({
      vault: { id: "vlt-1", name: "Project Helios VDR", vault_code: "VLT-HEL-01" },
      documents: [],
      review_tables: [
        {
          id: "tbl-99",
          name: "SPA Material Contracts Matrix",
          columns: [{ key: "coc", label: "Change of Control" }],
        },
      ],
    });
    listSharedSpacesMock.mockResolvedValue(SAMPLE_LIST);
    getSharedSpaceDetailMock.mockResolvedValue(SAMPLE_DETAIL);
    getGcPanelDashboardMock.mockResolvedValue(SAMPLE_GC_PANEL);
  });

  it("renders shared space items, room members roster, Space-Scoped Grounded AI Q&A, and copies zero-seat intake link", async () => {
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

    // Room members roster displays activeSpace.participants
    const roster = screen.getByTestId("room-members-panel");
    expect(roster).toHaveTextContent("Asha Rao");
    expect(roster).toHaveTextContent("asha@helioscorp.in");

    // Spoofable #share-item-side dropdown is gone
    expect(document.getElementById("share-item-side")).toBeNull();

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

  it("creates a room with MatterPicker & participants, shares Vault Review Table & Matter drafts as firm, and posts inline per-item comments", async () => {
    createSharedSpaceMock.mockResolvedValue({
      ...SAMPLE_DETAIL,
      id: "space-helios-2",
      name: "Project Orion Litigation Room",
    });
    addSharedSpaceItemMock.mockResolvedValue({
      item_id: "item-vault-2",
      item_type: "vault_review_table",
      title: "SPA Material Contracts Matrix",
      content_text: "Vault Review Table snapshot",
      vault_review_table_id: "tbl-99",
      table_rows_snapshot: [],
      shared_by_name: "Sanjay Mishra",
      shared_by_side: "firm",
      turnaround_due_on: null,
      status: "shared",
      comments: [],
      shared_at: "2026-12-17T10:00:00Z",
    });
    addSharedSpaceCommentMock.mockRejectedValueOnce(new Error("Comment lock conflict"));

    render(withClient(<SharedClientSpacesPage />));

    const matterSelect = await screen.findByLabelText("Linked Matter (optional)");
    await waitFor(() => {
      expect((matterSelect as HTMLSelectElement).options.length).toBeGreaterThan(1);
    });
    fireEvent.change(matterSelect, { target: { value: "mat-1" } });

    fireEvent.change(screen.getByTestId("space-name-input"), {
      target: { value: "Project Orion Litigation Room" },
    });
    fireEvent.change(screen.getByLabelText("Participant full name"), {
      target: { value: "Rohan Mehta" },
    });
    fireEvent.change(screen.getByLabelText("Participant email"), {
      target: { value: "rohan@orion.in" },
    });
    fireEvent.change(screen.getByLabelText("Participant organization"), {
      target: { value: "Orion Holdings" },
    });
    fireEvent.change(screen.getByLabelText("Participant side"), {
      target: { value: "outside_counsel" },
    });
    fireEvent.click(screen.getByTestId("add-space-participant-btn"));
    fireEvent.click(screen.getByTestId("create-space-submit"));

    await waitFor(() => {
      expect(createSharedSpaceMock).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Project Orion Litigation Room",
          matter_id: "mat-1",
          participants: [
            {
              full_name: "Rohan Mehta",
              email: "rohan@orion.in",
              organization: "Orion Holdings",
              side: "outside_counsel",
            },
          ],
        }),
      );
    });
    expect(window.location.search).toContain("space=space-helios-2");

    // Share Vault Review Table via real Vault & Table selectors
    await screen.findByTestId("active-shared-space-card");
    fireEvent.change(screen.getByTestId("share-item-type"), {
      target: { value: "vault_review_table" },
    });
    const vaultSelect = await screen.findByTestId("share-vault-select");
    await waitFor(() => {
      expect((vaultSelect as HTMLSelectElement).options.length).toBeGreaterThan(1);
    });
    fireEvent.change(vaultSelect, { target: { value: "vlt-1" } });

    const tableSelect = await screen.findByTestId("share-vault-table-select");
    await waitFor(() => {
      expect((tableSelect as HTMLSelectElement).options.length).toBeGreaterThan(1);
    });
    fireEvent.change(tableSelect, { target: { value: "tbl-99" } });
    expect(screen.getByTestId("share-item-title")).toHaveValue(
      "SPA Material Contracts Matrix",
    );

    fireEvent.click(screen.getByTestId("share-item-submit"));
    await waitFor(() => {
      expect(addSharedSpaceItemMock).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          item_type: "vault_review_table",
          title: "SPA Material Contracts Matrix",
          vault_review_table_id: "tbl-99",
          shared_by_side: "firm",
        }),
      );
    });

    // Load from Matter drafts when sharing deliverable
    fireEvent.change(screen.getByTestId("share-item-type"), {
      target: { value: "deliverable" },
    });
    const draftSelect = await screen.findByTestId("share-matter-draft-select");
    await waitFor(() => {
      expect((draftSelect as HTMLSelectElement).options.length).toBeGreaterThan(1);
    });
    fireEvent.change(draftSelect, { target: { value: "dr-10" } });
    await waitFor(() => {
      expect(fetchDraftMock).toHaveBeenCalledWith({
        matterId: "mat-1",
        draftId: "dr-10",
      });
      expect(screen.getByTestId("share-item-title")).toHaveValue(
        "Indemnity Counter-Proposal Memo",
      );
      expect(screen.getByTestId("share-item-content")).toHaveValue(
        "Seller agrees to split general warranty cap at INR 95 Crore.",
      );
    });

    // Inline comment form sits directly inside shared-item-item-indemnity-1 and fires toast.error on rejection
    const itemCard = screen.getByTestId("shared-item-item-indemnity-1");
    expect(
      within(itemCard).getByText("Buyer requested higher tax basket; proposing split cap."),
    ).toBeInTheDocument();
    fireEvent.change(within(itemCard).getByTestId("comment-body-input"), {
      target: { value: "Proposing 95 Cr compromise cap." },
    });
    fireEvent.click(within(itemCard).getByTestId("post-comment-submit"));

    await waitFor(() => {
      expect(addSharedSpaceCommentMock).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          item_id: "item-indemnity-1",
          body: "Proposing 95 Cr compromise cap.",
          author_side: "firm",
        }),
      );
      expect(toastErrorMock).toHaveBeenCalledWith("Comment lock conflict");
    });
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
    expect(window.location.search).toContain("tab=gc-panel");

    expect(screen.getByText("Shardul Chambers LLP")).toBeInTheDocument();
    expect(screen.getByText("100% on-track")).toBeInTheDocument();
    expect(screen.getByText(/17-12-2026/)).toBeInTheDocument();
  });

  it("hydrates ?tab=&space= URL query params on mount", async () => {
    const secondSpace = {
      ...SAMPLE_DETAIL,
      id: "space-orion-2",
      name: "Project Orion Room",
      space_slug: "project-orion",
    };
    listSharedSpacesMock.mockResolvedValue({
      spaces: [SAMPLE_DETAIL, secondSpace],
      total: 2,
    });
    getSharedSpaceDetailMock.mockImplementation(async (spaceId: string) =>
      spaceId === "space-orion-2" ? secondSpace : SAMPLE_DETAIL,
    );
    window.history.replaceState(
      null,
      "",
      "/app/shared-spaces?tab=rooms&space=space-orion-2",
    );

    render(withClient(<SharedClientSpacesPage />));

    await waitFor(() => {
      expect(getSharedSpaceDetailMock).toHaveBeenCalledWith("space-orion-2");
    });
    expect(
      within(await screen.findByTestId("active-shared-space-card")).getByText(
        "Project Orion Room",
      ),
    ).toBeInTheDocument();
  });
});
