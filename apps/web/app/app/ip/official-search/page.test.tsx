import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  capabilityMock,
  dismissMock,
  linkMock,
  listMock,
  liveProvidersMock,
  liveSearchMock,
  stageMock,
  syncFeedsMock,
  listAsyncAiJobsMock,
  uploadMock,
} = vi.hoisted(() => ({
  capabilityMock: vi.fn(),
  dismissMock: vi.fn(),
  linkMock: vi.fn(),
  listMock: vi.fn(),
  liveProvidersMock: vi.fn(),
  liveSearchMock: vi.fn(),
  stageMock: vi.fn(),
  syncFeedsMock: vi.fn(),
  listAsyncAiJobsMock: vi.fn(),
  uploadMock: vi.fn(),
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => capabilityMock(capability),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/api/ip-official-search", () => ({
  dismissIpOfficialSearchImport: dismissMock,
  fetchAllIndiaIpRegistryProviders: liveProvidersMock,
  linkIpOfficialSearchImport: linkMock,
  listIpOfficialSearchImports: listMock,
  liveSearchAllIndiaIpRegistry: liveSearchMock,
  stageIpOfficialSearchImport: stageMock,
  uploadIpOfficialSearchPage: uploadMock,
}));
vi.mock("@/lib/api/ai-jobs", async (load) => ({
  ...(await load<typeof import("@/lib/api/ai-jobs")>()),
  enqueueIpOfficialFeedsSyncJob: syncFeedsMock,
  listAsyncAiJobs: listAsyncAiJobsMock,
}));

import OfficialSearchPage from "@/app/app/ip/official-search/page";

const RECORD = {
  id: "import-1",
  source_kind: "ipindia_estatus" as const,
  official_url: "https://tmrsearch.ipindia.gov.in/estatus",
  search_query: { application_number: "7012345" },
  original_filename: "estatus.html",
  content_kind: "html" as const,
  byte_size: 2048,
  file_sha256: "a".repeat(64),
  parser_version: "ipindia-official-page-v1",
  parse_status: "needs_review" as const,
  fields: { application_number: "7012345", status: "Registered", mark: "<img src=x onerror=alert(1)>" },
  published_values: { filing_date: "31/02/2024" },
  review_items: [{ field: "filing_date", reason: "unrecognised_date" }],
  attribution: "Office of the Controller General of Patents, Designs and Trade Marks, Government of India (ipindia.gov.in)",
  resolution_status: "pending" as const,
  resolution_reason: null,
  linked_docket_id: null,
  linked_application_id: null,
  registry_snapshot_id: null,
  import_job_id: null,
  uploaded_by_membership_id: "member-1",
  uploaded_by_label: "Synthetic Associate",
  uploaded_at: "2026-11-23T05:00:00Z",
  resolved_at: null,
  version: 1,
  matches: [
    { docket_id: "docket-1", docket_title: "SYNTHETIC ASTRA", application_id: "application-1", application_number: "7012345" },
  ],
};

function renderPage(ui: ReactNode = <OfficialSearchPage />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  capabilityMock.mockReturnValue(true);
  listAsyncAiJobsMock.mockResolvedValue({ jobs: [] });
  listMock.mockResolvedValue({ records: [RECORD], total: 1, limit: 25, offset: 0 });
  liveProvidersMock.mockResolvedValue({
    journal_watch_schedule_ist: "Every 2 hours at :15 IST",
    tm_journal_documents: 2,
    tm_journal_entries: 120,
    patent_design_journal_documents: 1,
    patent_design_journal_notices: 45,
    providers: [],
  });
  liveSearchMock.mockResolvedValue({
    asset_type: "trademark",
    sources_consulted: ["ipindia_public_journal"],
    sources_skipped: {},
    indiacos_provider_calls: 0,
    indiacos_from_cache: false,
    epo_ops_provider_calls: 0,
    epo_ops_from_cache: false,
    total_results: 0,
    results: [],
    checked_at: "2026-12-23T12:00:00Z",
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("IPLF-052D official trade mark search page", () => {
  it("opens the official page in a new tab with what to enter and the verification note", async () => {
    const user = userEvent.setup();
    renderPage();
    const open = screen.getByRole("link", { name: /Open IP India e-status/ });
    expect(open).toHaveAttribute("href", "https://tmrsearch.ipindia.gov.in/estatus");
    expect(open).toHaveAttribute("target", "_blank");
    expect(open).toHaveAttribute("rel", "noopener noreferrer");
    expect(open).toHaveAttribute("aria-disabled", "true");
    await user.type(screen.getByLabelText("Application number"), "7012345");
    expect(open).toHaveAttribute("aria-disabled", "false");
    expect(screen.getByRole("button", { name: "Copy application number" })).toBeInTheDocument();
    expect(screen.getByText(/CaseOps never fills it in, sees it or searches IP India for you/)).toBeInTheDocument();
  });

  it("shows TMview as a pre-search aid with no upload", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("radio", { name: /Pre-search in TMview/ }));
    await user.type(screen.getByLabelText("Word mark"), "ASTRA");
    await user.type(screen.getByLabelText("Class"), "9");
    const open = screen.getByRole("link", { name: /Open TMview/ });
    expect(open.getAttribute("href")).toContain("https://www.tmdn.org/tmview/#/tmview/results?");
    expect(screen.getByText(/not the official register/)).toBeInTheDocument();
    expect(screen.getByText(/Note the date TMview shows/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Saved result page")).not.toBeInTheDocument();
  });

  it("uploads the saved page with only the search fields", async () => {
    const user = userEvent.setup();
    uploadMock.mockResolvedValue({ record: RECORD, duplicate_upload: false });
    renderPage();
    await user.type(screen.getByLabelText("Application number"), "7012345");
    const file = new File(["<html></html>"], "estatus.html", { type: "text/html" });
    await user.upload(screen.getByLabelText("Saved result page"), file);
    await user.click(screen.getByRole("button", { name: "Import page" }));
    await waitFor(() => expect(uploadMock).toHaveBeenCalledTimes(1));
    expect(uploadMock.mock.calls[0][0]).toEqual({
      metadata: { source_kind: "ipindia_estatus", application_number: "7012345" },
      file,
    });
  });

  it("shows read fields as text, review reasons, lineage, and links a match", async () => {
    const user = userEvent.setup();
    linkMock.mockResolvedValue({ record: RECORD, registry_link_id: "link-1", diff_count: 2, no_change: false });
    const { container } = renderPage();
    const item = (await screen.findByText("SYNTHETIC ASTRA")).closest("li")!.parentElement!.closest("li")!;
    expect(within(item).getByText("<img src=x onerror=alert(1)>")).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
    expect(within(item).getByText(/The date is not in a format CaseOps can read/)).toBeInTheDocument();
    expect(within(item).getByText(/As published: 31\/02\/2024/)).toBeInTheDocument();
    expect(within(item).getByText("a".repeat(64))).toBeInTheDocument();
    expect(within(item).getByText(/Office of the Controller General/)).toBeInTheDocument();
    await user.click(within(item).getByRole("button", { name: "Link as registry evidence" }));
    await waitFor(() => expect(linkMock).toHaveBeenCalledTimes(1));
    expect(linkMock.mock.calls[0][0]).toEqual({ importId: "import-1", expectedVersion: 1, applicationId: "application-1" });
  });

  it("hides linking without registry permission and offers an unmatched page as a new record", async () => {
    const user = userEvent.setup();
    capabilityMock.mockImplementation((capability: string) => capability !== "ip:registry_sync");
    listMock.mockResolvedValue({
      records: [RECORD, { ...RECORD, id: "import-2", file_sha256: "b".repeat(64), matches: [], review_items: [] }],
      total: 2,
      limit: 25,
      offset: 0,
    });
    stageMock.mockResolvedValue({ ...RECORD, resolution_status: "staged_new_record", import_job_id: "job-1" });
    renderPage();
    await screen.findByText("SYNTHETIC ASTRA");
    expect(screen.queryByRole("button", { name: "Link as registry evidence" })).not.toBeInTheDocument();
    expect(screen.getByText("An IP workspace admin links pages to records.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Offer as a new record" }));
    await waitFor(() => expect(stageMock).toHaveBeenCalledTimes(1));
    expect(stageMock.mock.calls[0][0]).toEqual({ importId: "import-2", expectedVersion: 1 });
  });

  it("links a staged record to the portfolio import preview", async () => {
    listMock.mockResolvedValue({
      records: [{ ...RECORD, resolution_status: "staged_new_record", import_job_id: "job-1", matches: [] }],
      total: 1,
      limit: 25,
      offset: 0,
    });
    renderPage();
    const link = await screen.findByRole("link", { name: "Review and confirm the staged record" });
    expect(link).toHaveAttribute("href", "/app/ip/portfolio/imports?job=job-1");
  });

  it("lets a staged page link to its newly created record", async () => {
    const user = userEvent.setup();
    linkMock.mockResolvedValue({ record: RECORD, registry_link_id: "link-1", diff_count: 0, no_change: true });
    listMock.mockResolvedValue({
      records: [{ ...RECORD, resolution_status: "staged_new_record", import_job_id: "job-1", version: 2 }],
      total: 1,
      limit: 25,
      offset: 0,
    });
    renderPage();
    await screen.findByRole("link", { name: "Review and confirm the staged record" });
    await user.click(screen.getByRole("button", { name: "Link as registry evidence" }));
    await waitFor(() => expect(linkMock).toHaveBeenCalledTimes(1));
    expect(linkMock.mock.calls[0][0]).toEqual({ importId: "import-1", expectedVersion: 2, applicationId: "application-1" });
  });

  it("reads older imports on request with the server total until the last page", async () => {
    const user = userEvent.setup();
    const older = (id: string, sha: string) => ({ ...RECORD, id, file_sha256: sha.repeat(64), matches: [], review_items: [] });
    // The page that still needs a decision is the oldest, on the third page.
    const pages = [
      [older("import-new", "c")],
      [older("import-mid", "d")],
      [{ ...RECORD, id: "import-oldest" }],
    ];
    listMock.mockImplementation(async ({ offset = 0 }: { offset?: number } = {}) => ({
      records: pages[offset],
      total: 3,
      limit: 1,
      offset,
    }));
    renderPage();
    expect(await screen.findByText("Showing 1 of 3 imported pages")).toBeInTheDocument();
    expect(screen.queryByText("SYNTHETIC ASTRA")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Load more imported pages" }));
    expect(await screen.findByText("Showing 2 of 3 imported pages")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Load more imported pages" }));
    expect(await screen.findByText("SYNTHETIC ASTRA")).toBeInTheDocument();
    expect(screen.getByText("Showing 3 of 3 imported pages")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more imported pages" })).not.toBeInTheDocument();
    expect(listMock.mock.calls.map(([options]) => options.offset)).toEqual([0, 1, 2]);
  });

  it("requires IP read access", () => {
    capabilityMock.mockReturnValue(false);
    renderPage();
    expect(screen.getByText("IP access required")).toBeInTheDocument();
    expect(listMock).not.toHaveBeenCalled();
  });

  it("renders All-India live IP registry sources and displays unified search results", async () => {
    const user = userEvent.setup();
    liveProvidersMock.mockResolvedValue({
      journal_watch_schedule_ist: "Every 2 hours at :15 IST",
      tm_journal_documents: 3,
      tm_journal_entries: 240,
      patent_design_journal_documents: 2,
      patent_design_journal_notices: 90,
      providers: [
        {
          provider_key: "ipindia_tm_journal_archive",
          display_name: "IP India Official Trade Marks Journal (Weekly PDF Feed)",
          asset_scope: ["trademark"],
          automation_mode: "public_pdf_feed",
          requires_captcha: false,
          configured: true,
          enabled: true,
          cost_note: "Free",
          coverage_summary: "3 journal PDF(s)",
          reason: null,
        },
        {
          provider_key: "ipindia_captcha_manual",
          display_name: "IP India e-Register / e-Status / Public Search",
          asset_scope: ["trademark", "patent", "design", "copyright"],
          automation_mode: "assisted_manual_import",
          requires_captcha: true,
          configured: true,
          enabled: false,
          cost_note: "Manual",
          coverage_summary: "Interactive portal",
          reason: "Portal requires interactive CAPTCHA verification.",
        },
      ],
    });
    liveSearchMock.mockResolvedValue({
      asset_type: "trademark",
      routing_mode: "direct_first",
      vendor_fallback_used: false,
      sources_consulted: ["ipindia_public_journal"],
      sources_skipped: { indiacos_api: "satisfied_by_direct_official_sources" },
      indiacos_provider_calls: 0,
      indiacos_from_cache: false,
      epo_ops_provider_calls: 0,
      epo_ops_from_cache: false,
      total_results: 1,
      results: [
        {
          source_kind: "ipindia_public_journal",
          source_label: "IP India Official Trade Marks Journal Archive",
          asset_type: "trademark",
          application_number: "5901234",
          title: "VAYU QUANTUM",
          applicant_or_proprietor: "Vayu Robotics India Pvt Ltd",
          status: "Advertised in Trade Marks Journal",
          filing_date: "2026-01-15",
          publication_date: "2026-12-14",
          classes_or_ipc: ["9", "42"],
          journal_number: "2199",
          legal_status_events: [],
          family_members: [],
          source_url: "https://search.ipindia.gov.in/IPOJournal/Journal/Trademark",
          from_cache: true,
          raw_fields: {},
        },
      ],
      checked_at: "2026-12-23T12:00:00Z",
    });

    renderPage();
    expect(await screen.findByTestId("ip-live-providers-strip")).toBeInTheDocument();
    expect(screen.getByText(/IP India Official Trade Marks Journal · Live/)).toBeInTheDocument();
    expect(screen.getByText(/CAPTCHA \(manual\)/)).toBeInTheDocument();

    await user.type(screen.getByTestId("ip-live-query-input"), "Vayu Quantum");
    await user.click(screen.getByTestId("ip-live-search-submit"));

    await waitFor(() => expect(liveSearchMock).toHaveBeenCalledTimes(1));
    expect(liveSearchMock).toHaveBeenCalledWith(
      expect.objectContaining({
        asset_type: "trademark",
        query: "Vayu Quantum",
        routing_mode: "direct_first",
        include_journal_archive: true,
      }),
    );
    expect(await screen.findByText("VAYU QUANTUM")).toBeInTheDocument();
    expect(screen.getByText("5901234")).toBeInTheDocument();
    expect(screen.getByText("Direct official (0 vendor calls)")).toBeInTheDocument();
    expect(screen.getByText(/Journal: 2199/)).toBeInTheDocument();
  });

  it("supports Geographical Indications (GI) live search against official IP India feeds", async () => {
    const user = userEvent.setup();
    liveSearchMock.mockResolvedValue({
      asset_type: "geographical_indication",
      routing_mode: "direct_first",
      vendor_fallback_used: false,
      sources_consulted: ["ipindia_gi_register", "ipindia_gi_journal"],
      sources_skipped: { indiacos_api: "indiacos_does_not_support_geographical_indication" },
      indiacos_provider_calls: 0,
      indiacos_from_cache: false,
      epo_ops_provider_calls: 0,
      epo_ops_from_cache: false,
      total_results: 1,
      results: [
        {
          source_kind: "ipindia_gi_register",
          source_label: "IP India Official Register of Geographical Indications (Part A)",
          asset_type: "geographical_indication",
          application_number: "GI-1 & 2",
          title: "Darjeeling Tea (word & logo)",
          applicant_or_proprietor: "West Bengal",
          status: "Registered Geographical Indication (Part A)",
          filing_date: null,
          publication_date: "2026-12-24",
          classes_or_ipc: ["Agricultural"],
          journal_number: "GI-REGISTER-2026-12",
          legal_status_events: [],
          family_members: [],
          source_url: "https://ipindia.gov.in/writereaddata/Portal/IPOJournalMetadata/1_1/gi.pdf",
          from_cache: true,
          raw_fields: {},
        },
      ],
      checked_at: "2026-12-24T12:00:00Z",
    });

    renderPage();
    await user.selectOptions(
      screen.getByTestId("ip-live-asset-type"),
      "geographical_indication",
    );
    await user.type(screen.getByTestId("ip-live-query-input"), "Darjeeling");
    await user.click(screen.getByTestId("ip-live-search-submit"));

    await waitFor(() => expect(liveSearchMock).toHaveBeenCalledTimes(1));
    expect(liveSearchMock).toHaveBeenCalledWith(
      expect.objectContaining({
        asset_type: "geographical_indication",
        query: "Darjeeling",
        routing_mode: "direct_first",
        include_journal_archive: true,
        include_epo_ops: false,
      }),
    );
    expect(await screen.findByText("Darjeeling Tea (word & logo)")).toBeInTheDocument();
    expect(screen.getByText("GI-1 & 2")).toBeInTheDocument();
  });

  it("lets IP registry admins trigger on-demand Sync official feeds", async () => {
    const user = userEvent.setup();
    syncFeedsMock.mockResolvedValue({
      id: "job-ip-sync-1",
      company_id: "comp-1",
      matter_id: null,
      created_by_membership_id: "mem-1",
      kind: "ip_official_feeds_sync",
      resource_id: null,
      status: "completed",
      progress_stage: "completed",
      progress_pct: 100,
      stage_label: "Completed",
      result_resource_type: "ip_official_feeds_sync",
      result_resource_id: null,
      result: {
        results: [
          {
            source_key: "ipindia-well-known-tm",
            status: "synced",
            records_stored: 345,
            unchanged: false,
            document_url: "https://ipindia.gov.in/storage/uploads/docs-operator/wk.pdf",
            content_sha256: "a".repeat(64),
            reason: null,
            external_requests: 2,
          },
        ],
        synced_at: "2026-12-24T12:00:00Z",
      },
      error_http_status: null,
      error_code: null,
      error_problem_type: null,
      error_detail: null,
      attempt_count: 1,
      deduplicated: false,
      created_at: "2026-12-24T12:00:00Z",
      started_at: "2026-12-24T12:00:00Z",
      updated_at: "2026-12-24T12:00:01Z",
      completed_at: "2026-12-24T12:00:01Z",
    });

    renderPage();
    const syncBtn = await screen.findByTestId("ip-live-sync-official-feeds");
    await user.click(syncBtn);

    await waitFor(() => expect(syncFeedsMock).toHaveBeenCalledTimes(1));
    expect(syncFeedsMock).toHaveBeenCalledWith({
      include_well_known_tm: true,
      include_gi_register: true,
      include_gi_journal: false,
      force: false,
    });
  });

  it("escalates to full 35.3L+ live registry when direct_first skips commercial API and supports global live refresh", async () => {
    const user = userEvent.setup();
    liveSearchMock
      .mockResolvedValueOnce({
        asset_type: "trademark",
        jurisdiction: "IN",
        routing_mode: "direct_first",
        live_refresh: false,
        live_refresh_pending: false,
        retry_after_seconds: null,
        vendor_fallback_used: false,
        sources_consulted: ["ipindia_public_journal", "ipindia_tmr_hearings"],
        sources_skipped: { indiacos_api: "satisfied_by_direct_official_sources" },
        indiacos_provider_calls: 0,
        indiacos_from_cache: false,
        epo_ops_provider_calls: 0,
        epo_ops_from_cache: false,
        total_results: 1,
        results: [
          {
            source_kind: "ipindia_public_journal",
            source_label: "IP India Official Trade Marks Journal Archive",
            asset_type: "trademark",
            application_number: "6011122",
            title: "MATATALAB",
            applicant_or_proprietor: "Matatalab Co",
            status: "Advertised in Trade Marks Journal",
            filing_date: "2026-01-10",
            publication_date: "2026-12-28",
            classes_or_ipc: ["9"],
            journal_number: "2293",
            legal_status_events: ["Scheduled TMR Hearing · 15-01-2027 · Mumbai"],
            family_members: [],
            source_url: "https://tmrsearch.ipindia.gov.in/TMRDynamicUtility/CauseListForHearingCase/Index",
            from_cache: false,
            raw_fields: {},
          },
        ],
        checked_at: "2027-01-02T10:00:00Z",
      })
      .mockResolvedValueOnce({
        asset_type: "trademark",
        jurisdiction: "ALL",
        routing_mode: "all_sources",
        live_refresh: true,
        live_refresh_pending: true,
        retry_after_seconds: 12,
        vendor_fallback_used: true,
        sources_consulted: ["ipindia_public_journal", "indiacos_api"],
        sources_skipped: {},
        indiacos_provider_calls: 1,
        indiacos_from_cache: false,
        epo_ops_provider_calls: 0,
        epo_ops_from_cache: false,
        total_results: 1,
        results: [
          {
            source_kind: "indiacos_api",
            source_label: "IndiaCos Live CGPDTM Status (?live=1)",
            asset_type: "trademark",
            application_number: "5551234",
            title: "TATA NEXON",
            applicant_or_proprietor: "Tata Sons Pvt Ltd",
            status: "Registered",
            filing_date: "2023-05-01",
            publication_date: "2024-01-15",
            classes_or_ipc: ["12"],
            journal_number: "2100",
            legal_status_events: ["Court case · Delhi High Court · CS(COMM) 412/2026"],
            family_members: [],
            source_url: null,
            from_cache: false,
            raw_fields: { jurisdiction: "IN" },
          },
        ],
        checked_at: "2027-01-02T10:01:00Z",
      });

    renderPage();
    await user.type(screen.getByTestId("ip-live-query-input"), "TATA");
    await user.click(screen.getByTestId("ip-live-search-submit"));

    const escalateBtn = await screen.findByTestId("ip-live-escalate-all-sources");
    expect(screen.getByText(/Scheduled TMR Hearing · 15-01-2027 · Mumbai/)).toBeInTheDocument();

    await user.selectOptions(screen.getByTestId("ip-live-jurisdiction"), "ALL");
    await user.click(screen.getByTestId("ip-live-refresh-toggle"));
    await user.click(screen.getByTestId("ip-live-litigation-toggle"));
    await user.click(escalateBtn);

    await waitFor(() => expect(liveSearchMock).toHaveBeenCalledTimes(2));
    expect(liveSearchMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        asset_type: "trademark",
        query: "TATA",
        jurisdiction: "ALL",
        routing_mode: "all_sources",
        live_refresh: true,
        include_litigation: true,
        include_live_utilities: true,
      }),
    );
    expect(await screen.findByTestId("ip-live-refresh-pending-banner")).toBeInTheDocument();
    expect(screen.getByText("TATA NEXON")).toBeInTheDocument();
    expect(screen.getByText(/CS\(COMM\) 412\/2026/)).toBeInTheDocument();
  });
});


