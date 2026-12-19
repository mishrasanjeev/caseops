import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  createExportMock,
  downloadExportMock,
  fetchFamiliesMock,
  fetchPortfolioMock,
  fetchTrackerMock,
  listExportsMock,
  listViewsMock,
  previewExportMock,
  retryExportMock,
  saveBlobMock,
  toastErrorMock,
  toastSuccessMock,
  useCapabilityMock,
} = vi.hoisted(() => ({
  createExportMock: vi.fn(),
  downloadExportMock: vi.fn(),
  fetchFamiliesMock: vi.fn(),
  fetchPortfolioMock: vi.fn(),
  fetchTrackerMock: vi.fn(),
  listExportsMock: vi.fn(),
  listViewsMock: vi.fn(),
  previewExportMock: vi.fn(),
  retryExportMock: vi.fn(),
  saveBlobMock: vi.fn(),
  toastErrorMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  useCapabilityMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchIpPortfolio: fetchPortfolioMock,
  fetchIpPortfolioFamilies: fetchFamiliesMock,
  fetchIpRenewalTracker: fetchTrackerMock,
  listIpPortfolioSavedViews: listViewsMock,
  listIpPortfolioExports: listExportsMock,
  createIpPortfolioExport: createExportMock,
  previewIpPortfolioExport: previewExportMock,
  retryIpPortfolioExport: retryExportMock,
  createIpPortfolioSavedView: vi.fn(),
  updateIpPortfolioSavedView: vi.fn(),
  deleteIpPortfolioSavedView: vi.fn(),
  downloadIpPortfolioExport: downloadExportMock,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => useCapabilityMock(capability),
}));

vi.mock("@/lib/download", () => ({
  saveBlob: saveBlobMock,
}));

vi.mock("sonner", () => ({ toast: { success: toastSuccessMock, error: toastErrorMock } }));

import IpPortfolioPage from "@/app/app/ip/portfolio/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const RESPONSE = {
  rows: [
    {
      application_id: "application-1",
      docket_id: "docket-1",
      current_version: 1,
      source_application_on: null,
      source_renewal_due_on: null,
      source_application_state: "missing",
      source_renewal_state: "missing",
      matter_id: "matter-1",
      asset_id: "asset-1",
      asset_kind: "trademark",
      asset_title: "Aster Device",
      asset_jurisdiction: "IN",
      docket_title: "Aster Device Mark",
      docket_status: "ready",
      primary_identifier: "TM / 2026 / 00421",
      application_numbers: ["TM / 2026 / 00421"],
      opposition_numbers: ["OPP / 88 / 2026"],
      nice_classes: [9],
      goods_services: ["Downloadable legal workflow software"],
      representation_kinds: ["device"],
      proprietors: ["Aster Products Private Limited"],
      agents: ["Rao Trademark Agents"],
      client_name: "Aster Products",
      responsible_lawyer: "Portfolio Partner",
      responsible_membership_id: "membership-1",
      team_name: "IP Team",
      team_id: "team-1",
      office: "Trade Marks Registry Mumbai",
      jurisdiction: "IN",
      filing_phase: "filed",
      is_active: true,
      lifecycle_version: 2,
      pending_identifier_allocation: false,
      record_complete: true,
      incomplete_reasons: [],
      open_deadline_count: 2,
      unconfirmed_deadline_count: 1,
      overdue_deadline_count: 0,
      registry_sync_state: "unavailable" as const,
      registry_last_success_at: null,
      provenance: ["CaseOps legal record", "Identifier: registry_fixture"],
      application_created_at: "2026-08-20T04:30:00Z",
      updated_at: "2026-08-21T04:30:00Z",
    },
  ],
  counts: {
    total: 1,
    complete_records: 1,
    incomplete_records: 0,
    unconfirmed_deadline_records: 1,
    overdue_records: 0,
    stale_sync_records: 0,
    sync_failure_records: null,
    registry_sync_state: "unavailable" as const,
  },
  filters: {},
  limit: 50,
  next_cursor: null,
};

const FAMILY_RESPONSE = {
  grouping: "mark" as const,
  families: [
    {
      grouping: "mark" as const,
      family_key: "asset-1",
      label: "Aster Device",
      member_count: 2,
      distinct_jurisdictions: ["GB", "IN"],
      distinct_filing_phases: ["filed", "pre_filing"],
      members: [
        {
          application_id: "application-1",
          docket_id: "docket-1",
          asset_id: "asset-1",
          office: "Trade Marks Registry Mumbai",
          jurisdiction: "IN",
          filing_phase: "filed",
          lifecycle_version: 2,
          primary_identifier: "TM / 2026 / 00421",
          open_deadline_count: 2,
          overdue_deadline_count: 0,
        },
        {
          application_id: "application-2",
          docket_id: "docket-2",
          asset_id: "asset-1",
          office: "UKIPO",
          jurisdiction: "GB",
          filing_phase: "pre_filing",
          lifecycle_version: 1,
          primary_identifier: "UK00004123456",
          open_deadline_count: 1,
          overdue_deadline_count: 1,
        },
      ],
    },
  ],
  ungrouped_member_count: 1,
  limit: 25,
  next_cursor: null,
};

describe("IpPortfolioPage", () => {
  beforeEach(() => {
    useCapabilityMock.mockReset();
    useCapabilityMock.mockReturnValue(true);
    fetchPortfolioMock.mockReset();
    fetchPortfolioMock.mockResolvedValue(RESPONSE);
    fetchFamiliesMock.mockReset();
    fetchFamiliesMock.mockResolvedValue(FAMILY_RESPONSE);
    fetchTrackerMock.mockReset();
    fetchTrackerMock.mockResolvedValue({ rows: [], next_cursor: null, limit: 50,
      counts: { upcoming: 0, active: 0, due_today: 0, overdue: 0, missing: 0, failed: 0 } });
    listViewsMock.mockReset();
    listViewsMock.mockResolvedValue({ views: [] });
    listExportsMock.mockReset();
    listExportsMock.mockResolvedValue({ jobs: [] });
    createExportMock.mockReset();
    createExportMock.mockResolvedValue({ id: "export-1", status: "pending" });
    downloadExportMock.mockReset();
    downloadExportMock.mockResolvedValue(new Blob(["mark\nASTER"], { type: "text/csv" }));
    saveBlobMock.mockReset();
    toastSuccessMock.mockReset();
    toastErrorMock.mockReset();
    previewExportMock.mockReset();
    previewExportMock.mockResolvedValue({
      format: "csv",
      columns: ["mark", "application_numbers"],
      row_limit: 50000,
      row_count: 1,
      truncated: false,
      omitted_restricted_count: null,
      preview_token: "export-preview-token",
    });
    retryExportMock.mockReset();
  });

  it("renders exact registry identifiers, aggregate counts and unavailable sync state", async () => {
    render(withClient(<IpPortfolioPage />));

    expect(screen.getByRole("heading", { name: "Trademark portfolio" })).toBeInTheDocument();
    await waitFor(() => expect(fetchPortfolioMock).toHaveBeenCalledTimes(1));
    expect((await screen.findAllByText("Aster Device")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("TM / 2026 / 00421").length).toBeGreaterThan(0);
    expect(screen.getAllByText("OPP / 88 / 2026").length).toBeGreaterThan(0);
    expect(screen.getByText("Registry sync unavailable")).toBeInTheDocument();
    expect(screen.getByText("Unconfirmed deadlines")).toBeInTheDocument();
  });

  it("B4-ADJ-11 leads an imported registered mark's Status with its source wording, never Draft", async () => {
    fetchPortfolioMock.mockResolvedValue({
      ...RESPONSE,
      rows: [{ ...RESPONSE.rows[0], docket_status: "draft", filing_phase: "filed",
        source_declared_status: "registered", source_status_text: "Registered" }],
    });
    render(withClient(<IpPortfolioPage />));
    // The table (desktop) and the cards (phone) both render the Status column.
    const cells = await screen.findAllByTestId("ip-portfolio-status-docket-1");
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) {
      const badge = cell.firstElementChild as HTMLElement;
      expect(badge).toHaveTextContent(/^Registered \(source, unverified\)$/);
      expect(cell).toHaveTextContent("Filing phase: Filed");
      expect(cell).toHaveTextContent("Record: particulars draft");
      expect(Array.from(cell.children).map((child) => child.textContent)).not.toContain("draft");
    }
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(previewExportMock).toHaveBeenCalledWith(expect.objectContaining({
      columns: expect.arrayContaining(["status", "record_status"]),
    })));
  });

  it("B4-ADJ-11 shows unrecognised source wording and keeps a plain phase otherwise", async () => {
    fetchPortfolioMock.mockResolvedValue({
      ...RESPONSE,
      rows: [
        { ...RESPONSE.rows[0], docket_status: "draft", filing_phase: "draft", source_declared_status: null,
          source_status_text: "Registered (Not In Use)" },
        { ...RESPONSE.rows[0], docket_id: "docket-2", application_id: "application-2", docket_status: "ready",
          filing_phase: "filed", source_declared_status: "filed", source_status_text: "Filed" },
      ],
    });
    render(withClient(<IpPortfolioPage />));
    const [unrecognised] = await screen.findAllByTestId("ip-portfolio-status-docket-1");
    expect(unrecognised.firstElementChild).toHaveTextContent(/^Registered \(Not In Use\) \(source, unverified\)$/);
    expect(unrecognised).toHaveTextContent("Filing phase: Draft");
    const [plain] = screen.getAllByTestId("ip-portfolio-status-docket-2");
    expect(plain.firstElementChild).toHaveTextContent(/^Filed$/);
    expect(plain).toHaveTextContent("Record: particulars ready");
    expect(plain).not.toHaveTextContent("unverified");
  });

  it("IP15-007 exposes application and renewal dates as default portfolio columns", async () => {
    render(withClient(<IpPortfolioPage />));
    await waitFor(() => expect(fetchPortfolioMock).toHaveBeenCalledTimes(1));

    expect(await screen.findByRole("columnheader", { name: "Application Date" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Renewal Due Date" })).toBeInTheDocument();
    expect(screen.getAllByText("Not set").length).toBeGreaterThanOrEqual(2);
  });

  it("submits exact-number search and queues a bounded background export", async () => {
    render(withClient(<IpPortfolioPage />));
    await waitFor(() => expect(fetchPortfolioMock).toHaveBeenCalledTimes(1));

    fireEvent.change(screen.getByLabelText("Search marks and registry numbers"), {
      target: { value: "OPP / 88 / 2026" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search portfolio" }));
    await waitFor(() =>
      expect(fetchPortfolioMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ query: "OPP / 88 / 2026" }),
        expect.objectContaining({ limit: 50 }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(await screen.findByRole("heading", { name: "Confirm portfolio export" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Queue export" }));
    await waitFor(() =>
      expect(createExportMock).toHaveBeenCalledWith(
        expect.objectContaining({ rowLimit: 50000, previewToken: "export-preview-token" }),
      ),
    );
  });

  it("BUG-014 filters by every typed Nice class and flags a token that is not a class", async () => {
    render(withClient(<IpPortfolioPage />));
    await waitFor(() => expect(fetchPortfolioMock).toHaveBeenCalledTimes(1));
    await userEvent.setup().click(screen.getByRole("button", { name: "More portfolio filters" }));
    const field = await screen.findByLabelText("Nice classes");
    fireEvent.change(field, { target: { value: "Class 30, 43" } });
    await waitFor(() =>
      expect(fetchPortfolioMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ nice_class: [30, 43] }),
        expect.anything(),
      ),
    );
    expect(field).toHaveValue("Class 30, 43");
    expect(field).not.toHaveAttribute("aria-invalid");
    const calls = fetchPortfolioMock.mock.calls.length;
    fireEvent.change(field, { target: { value: "Class 30, X" } });
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription(/"X" is not a Nice class number/);
    // The last valid filter stays applied; nothing is silently widened.
    expect(fetchPortfolioMock.mock.calls.length).toBe(calls);
  });

  it("renders paginated application families and switches grouping axes", async () => {
    render(withClient(<IpPortfolioPage />));
    fireEvent.click(screen.getByRole("button", { name: "Family view" }));

    await waitFor(() =>
      expect(fetchFamiliesMock).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({ grouping: "mark", limit: 25, cursor: null }),
      ),
    );
    expect(await screen.findByRole("heading", { name: "Aster Device" })).toBeVisible();
    expect(screen.getByText("UK00004123456")).toBeVisible();
    expect(screen.getByText("1 ungrouped applications")).toBeVisible();
    expect(screen.getByRole("link", { name: /UK00004123456/ })).toHaveAttribute(
      "href",
      "/app/ip?docket=docket-2",
    );

    fireEvent.click(screen.getByRole("button", { name: "Client families" }));
    await waitFor(() =>
      expect(fetchFamiliesMock).toHaveBeenLastCalledWith(
        expect.any(Object),
        expect.objectContaining({ grouping: "client" }),
      ),
    );
  });

  it("fails closed when the member lacks ip read capability", () => {
    useCapabilityMock.mockReturnValue(false);
    render(withClient(<IpPortfolioPage />));
    expect(screen.getByText("IP portfolio access required")).toBeInTheDocument();
    expect(fetchPortfolioMock).not.toHaveBeenCalled();
  });

  it("IP18 restores a tracker-compatible saved view and exports exactly its filters and columns", async () => {
    const filters = { query: "retained source", application_date_from: "2020-01-01",
      application_date_to: "2020-12-31", renewal_due_from: "2028-03-01",
      renewal_due_to: "2028-03-31", renewal_tracker_state: ["upcoming"] };
    const columns = ["mark", "application_date", "renewal_due_date"];
    listViewsMock.mockResolvedValue({ views: [{ id: "dates-view", name: "Retained source dates",
      filters, columns, editable: true, version: 1, scope: "personal" }] });
    render(withClient(<IpPortfolioPage />));
    await waitFor(() => expect(listViewsMock).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "Deadline tracker view" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Saved view" }));
    fireEvent.click(await screen.findByRole("option", { name: "Retained source dates" }));
    await waitFor(() => expect(fetchTrackerMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: filters.query, category: "upcoming", limit: 50, cursor: null,
        application_date_from: filters.application_date_from, application_date_to: filters.application_date_to,
        renewal_due_from: filters.renewal_due_from, renewal_due_to: filters.renewal_due_to }),
      expect.objectContaining({ signal: expect.any(AbortSignal) })));
    expect(screen.getByRole("region", { name: "Deadline tracker" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Search renewal tracker" })).toHaveValue(filters.query);
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(previewExportMock).toHaveBeenCalledWith({ filters, columns, rowLimit: 50000 }));
    fireEvent.click(await screen.findByRole("button", { name: "Queue export" }));
    await waitFor(() => expect(createExportMock).toHaveBeenCalledWith({ filters, columns,
      rowLimit: 50000, previewToken: "export-preview-token" }));
  });

  it("IP18 switches to the full portfolio rather than ignoring unsupported saved-view filters", async () => {
    const filters = { query: "retained source", jurisdiction: ["GB"], renewal_tracker_state: ["active", "failed"] };
    listViewsMock.mockResolvedValue({ views: [{ id: "full-view", name: "Full portfolio scope", filters,
      columns: ["mark"], editable: true, version: 1, scope: "personal" }] });
    render(withClient(<IpPortfolioPage />));
    await waitFor(() => expect(listViewsMock).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "Deadline tracker view" }));
    expect(screen.getByRole("region", { name: "Deadline tracker" })).toBeVisible();
    fireEvent.click(screen.getByRole("combobox", { name: "Saved view" }));
    fireEvent.click(await screen.findByRole("option", { name: "Full portfolio scope" }));
    await waitFor(() => expect(fetchPortfolioMock).toHaveBeenLastCalledWith(filters,
      expect.objectContaining({ limit: 50, cursor: null, include_total: true })));
    expect(screen.queryByRole("region", { name: "Deadline tracker" })).not.toBeInTheDocument();
  });

  it("Wave 4B requests include_total only on page 1 and preserves counts when page 2 returns counts=null", async () => {
    const page2Row = {
      ...RESPONSE.rows[0],
      application_id: "application-2",
      docket_id: "docket-2",
      asset_title: "Boreal Wordmark",
      docket_title: "Boreal Wordmark",
      primary_identifier: "TM / 2026 / 00999",
    };
    fetchPortfolioMock.mockImplementation(
      async (_filters: unknown, input?: { cursor?: string | null }) =>
        input?.cursor === "portfolio-page-2"
          ? {
              ...RESPONSE,
              rows: [page2Row],
              counts: null,
              next_cursor: null,
            }
          : {
              ...RESPONSE,
              counts: { ...RESPONSE.counts, total: 2 },
              next_cursor: "portfolio-page-2",
            },
    );

    const user = userEvent.setup();
    render(withClient(<IpPortfolioPage />));

    expect((await screen.findAllByText("Aster Device")).length).toBeGreaterThan(0);
    expect(fetchPortfolioMock).toHaveBeenCalledWith(
      expect.any(Object),
      { limit: 50, cursor: null, include_total: true },
    );

    await user.click(screen.getByRole("button", { name: "Load more" }));

    expect((await screen.findAllByText("Boreal Wordmark")).length).toBeGreaterThan(0);
    expect(fetchPortfolioMock).toHaveBeenLastCalledWith(
      expect.any(Object),
      { limit: 50, cursor: "portfolio-page-2", include_total: false },
    );
    // Page 1 counts bar stays visible even though page 2 returned counts: null.
    expect(screen.getByText("Registry sync unavailable")).toBeInTheDocument();
  });

  it("BUG-018 / BUG-16 auto-downloads newly queued exports once when completed without rendering Recent exports", async () => {
    const priorCompleted = {
      id: "export-prior-1",
      status: "completed" as const,
      format: "csv" as const,
      columns: ["mark"],
      row_limit: 50000,
      row_count: 5,
      size_bytes: 256,
      error: null,
      download_ready: true,
      created_at: "2026-08-20T10:00:00Z",
      started_at: "2026-08-20T10:00:00Z",
      completed_at: "2026-08-20T10:00:01Z",
    };
    const newCompleted = {
      ...priorCompleted,
      id: "export-new-1",
      row_count: 1,
    };
    listExportsMock.mockResolvedValue({ jobs: [newCompleted, priorCompleted] });
    createExportMock.mockResolvedValue({ id: "export-new-1", status: "pending" });

    render(withClient(<IpPortfolioPage />));
    await waitFor(() => expect(fetchPortfolioMock).toHaveBeenCalledTimes(1));

    // Pre-existing completed exports are neither listed nor auto-downloaded.
    expect(screen.queryByRole("heading", { name: "Recent exports" })).not.toBeInTheDocument();
    expect(listExportsMock).not.toHaveBeenCalled();
    expect(downloadExportMock).not.toHaveBeenCalled();

    // Queue a new export; when exports poll shows it completed, it auto-downloads once.
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await screen.findByRole("heading", { name: "Confirm portfolio export" });
    fireEvent.click(screen.getByRole("button", { name: "Queue export" }));

    await waitFor(() => expect(downloadExportMock).toHaveBeenCalledTimes(1));
    expect(downloadExportMock).toHaveBeenCalledWith("export-new-1");
    await waitFor(() => expect(saveBlobMock).toHaveBeenCalledWith(expect.any(Blob), "trademark-portfolio-export-new-1.csv"));
    expect(toastSuccessMock).toHaveBeenCalledWith("Portfolio export downloaded.");
    expect(screen.queryByTestId("ip-portfolio-export-pending")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Recent exports" })).not.toBeInTheDocument();
  });

  it("BUG-01 provides Lifecycle / archived tab, terminal status filters, include_inactive toggle, and read-only links", async () => {
    const closedRow = {
      ...RESPONSE.rows[0],
      application_id: "application-closed",
      docket_id: "docket-closed",
      asset_title: "Closed Legacy Mark",
      docket_title: "Closed Legacy Mark",
      docket_status: "closed",
      is_active: false,
    };
    fetchPortfolioMock.mockImplementation(async (filters: { include_inactive?: boolean; docket_status?: string[] }) => {
      if (filters.include_inactive || (filters.docket_status ?? []).includes("closed")) {
        return { ...RESPONSE, rows: [closedRow] };
      }
      return RESPONSE;
    });

    const user = userEvent.setup();
    render(withClient(<IpPortfolioPage />));
    await waitFor(() => expect(fetchPortfolioMock).toHaveBeenCalledTimes(1));

    // Switch to Lifecycle / archived view tab
    await user.click(screen.getByTestId("ip-portfolio-archived-tab"));
    await waitFor(() =>
      expect(fetchPortfolioMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          include_inactive: true,
          docket_status: ["closed", "abandoned", "retired", "transferred"],
        }),
        expect.anything(),
      ),
    );
    expect((await screen.findAllByText("Closed Legacy Mark")).length).toBeGreaterThan(0);
    const badges = screen.getAllByTestId("ip-portfolio-lifecycle-badge-docket-closed");
    expect(badges[0]).toHaveTextContent("Closed");
    const links = screen.getAllByRole("link", { name: "Closed Legacy Mark" });
    expect(links[0]).toHaveAttribute("href", "/app/ip?docket=docket-closed&include_inactive=1");

    // Narrow with archived sub-filter chips
    await user.click(screen.getByRole("button", { name: "Retired" }));
    await waitFor(() =>
      expect(fetchPortfolioMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          include_inactive: true,
          docket_status: ["retired"],
        }),
        expect.anything(),
      ),
    );

    // Return to Active portfolio and verify Include closed & archived checkbox
    await user.click(screen.getByTestId("ip-portfolio-active-tab"));
    await waitFor(() =>
      expect(fetchPortfolioMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          include_inactive: false,
          docket_status: [],
        }),
        expect.anything(),
      ),
    );
    await user.click(screen.getByRole("button", { name: "More portfolio filters" }));
    const includeArchivedCheckbox = await screen.findByRole("checkbox", {
      name: /Include closed & archived records/i,
    });
    await user.click(includeArchivedCheckbox);
    await waitFor(() =>
      expect(fetchPortfolioMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ include_inactive: true }),
        expect.anything(),
      ),
    );
  });

  it("BUG-06: clearing Trademark Portfolio search immediately resets query to null and refreshes full listing", async () => {
    const user = userEvent.setup();
    render(withClient(<IpPortfolioPage />));
    await screen.findAllByText("Aster Device");

    const searchInput = screen.getByLabelText("Search marks and registry numbers");
    await user.type(searchInput, "GREENLEAF ORGANICS");
    await user.click(screen.getByRole("button", { name: "Search portfolio" }));

    await waitFor(() =>
      expect(fetchPortfolioMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ query: "GREENLEAF ORGANICS" }),
        expect.anything(),
      ),
    );

    // Clearing the input must immediately re-fetch with query: null without requiring re-submit.
    await user.clear(searchInput);
    await waitFor(() =>
      expect(fetchPortfolioMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ query: null }),
        expect.anything(),
      ),
    );
  });
});
