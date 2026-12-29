import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  fetchCaseTrackingStatusMock,
  searchTrackedCasesMock,
  resolveMatterCaseMock,
  searchMatterCasesMock,
  linkMatterCaseMock,
  createCaseTrackingBookmarkMock,
  fetchCaseTrackingSupportMatrixMock,
  listCaseTrackingBookmarksMock,
  updateCaseTrackingBookmarkMock,
  refreshCaseTrackingBookmarkMock,
  listCaseTrackingUpdatesMock,
  parseAssistedOfficialCaptureMock,
  applyAssistedOfficialCaptureMock,
} = vi.hoisted(() => ({
  fetchCaseTrackingStatusMock: vi.fn(),
  searchTrackedCasesMock: vi.fn(),
  resolveMatterCaseMock: vi.fn(),
  searchMatterCasesMock: vi.fn(),
  linkMatterCaseMock: vi.fn(),
  createCaseTrackingBookmarkMock: vi.fn(),
  fetchCaseTrackingSupportMatrixMock: vi.fn(),
  listCaseTrackingBookmarksMock: vi.fn(),
  updateCaseTrackingBookmarkMock: vi.fn(),
  refreshCaseTrackingBookmarkMock: vi.fn(),
  listCaseTrackingUpdatesMock: vi.fn(),
  parseAssistedOfficialCaptureMock: vi.fn(),
  applyAssistedOfficialCaptureMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchCaseTrackingStatus: fetchCaseTrackingStatusMock,
  fetchCaseTrackingSupportMatrix: fetchCaseTrackingSupportMatrixMock,
  searchTrackedCases: searchTrackedCasesMock,
  createCaseTrackingBookmark: createCaseTrackingBookmarkMock,
  listCaseTrackingBookmarks: listCaseTrackingBookmarksMock,
  updateCaseTrackingBookmark: updateCaseTrackingBookmarkMock,
  refreshCaseTrackingBookmark: refreshCaseTrackingBookmarkMock,
  listCaseTrackingUpdates: listCaseTrackingUpdatesMock,
}));

vi.mock("@/lib/api/case-tracking-matter-resolution", () => ({
  resolveMatterCase: resolveMatterCaseMock,
  searchMatterCases: searchMatterCasesMock,
  linkMatterCase: linkMatterCaseMock,
}));

vi.mock("@/lib/api/assisted-official-capture", () => ({
  parseAssistedOfficialCapture: parseAssistedOfficialCaptureMock,
  applyAssistedOfficialCapture: applyAssistedOfficialCaptureMock,
}));

const navigationState = vi.hoisted(() => ({ search: "matterId=matter-1" }));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(navigationState.search),
}));

import CaseTrackingPage from "@/app/app/case-tracking/page";
import { ApiError } from "@/lib/api/config";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const bookmark = {
  id: "bm-1",
  company_id: "company-1",
  tracked_case_id: "tc-1",
  created_by_membership_id: "membership-1",
  matter_id: "matter-1",
  name: null,
  notification_enabled: true,
  is_archived: false,
  created_at: "2026-05-26T00:00:00Z",
  updated_at: "2026-05-26T00:00:00Z",
  archived_at: null,
  update_count: 1,
  tracked_case: {
    id: "tc-1",
    provider: "ecourtsindia",
    cnr_number: "DLHC010012342026",
    case_number: "WP(C) 1/2026",
    court_code: "DLHC",
    court_name: "Delhi High Court",
    case_title: "Example Petitioner v Example Respondent",
    party_names: ["Example Petitioner", "Example Respondent"],
    current_status: "Pending",
    current_stage: "Arguments",
    next_hearing_on: "2026-06-15",
    last_provider_checked_at: "2026-05-26T00:00:00Z",
    last_provider_attempted_at: "2026-05-26T00:00:00Z",
    last_provider_successful_at: "2026-05-26T00:00:00Z",
    next_provider_refresh_at: "2026-05-27T10:30:00Z",
    freshness_status: "fresh" as const,
    response_class: "no_change",
    last_operation_id: "operation-1",
    provider_health: "healthy" as const,
    manual_refresh_allowed: true,
    manual_refresh_disabled_reason: null,
    refresh_cost_minor: 10,
    refresh_currency: "INR",
    last_error: null,
    metadata: {},
  },
};

describe("CaseTrackingPage", () => {
  it.each(["month", "week", "day", "summary"])(
    "cancels stale Matter and %s Calendar reads and invalidates every hearing surface after refresh",
    async (calendarView) => {
      const client = new QueryClient({
        defaultOptions: {
          queries: { retry: false, staleTime: 30_000, refetchOnWindowFocus: false },
          mutations: { retry: false },
        },
      });
      const matterSurfaces = [
        ["matters", "list", {}], ["matters", "dashboard-overview"],
        ["matters", "hearings-aggregate"], ["matters", "portfolio"],
        ["matters", "matter-1", "workspace"],
      ];
      const calendarSurfaces = [
        ["calendar", "month", "2026-11-01", "2026-11-30"],
        ["calendar", "week", "2026-11-09", "2026-11-15"],
        ["calendar", "day", "2026-11-11", "2026-11-11"],
        ["calendar", "summary", "2026-01-01", "2026-12-31"],
      ];
      const unrelatedSurfaces = [
        ["calendar", "connections"], ["calendar", "sync-status"],
        ["calendar", "email-invitation-candidates"], ["mailbox", "gmail", "status"],
      ];
      const originalMatter = { next_hearing_on: null };
      const originalCalendar = { events: [], days: [] };
      for (const key of matterSurfaces) client.setQueryData(key, originalMatter);
      for (const key of calendarSurfaces) client.setQueryData(key, originalCalendar);
      for (const key of unrelatedSurfaces) client.setQueryData(key, { retained: true });
      const calendarKey = calendarSurfaces.find(key => key[1] === calendarView)!;
      let finishOldMatter!: (value: { next_hearing_on: string }) => void;
      let finishOldCalendar!: (value: { events: string[]; days: string[] }) => void;
      // Ignore abort signals deliberately: late transport completion must not overwrite the cache.
      const oldMatterRead = client.fetchQuery({
        queryKey: matterSurfaces[0], staleTime: 0,
        queryFn: () => new Promise<{ next_hearing_on: string }>(resolve => { finishOldMatter = resolve; }),
      }).catch(() => undefined);
      const oldCalendarRead = client.fetchQuery({
        queryKey: calendarKey, staleTime: 0,
        queryFn: () => new Promise<{ events: string[]; days: string[] }>(resolve => { finishOldCalendar = resolve; }),
      }).catch(() => undefined);
      listCaseTrackingBookmarksMock.mockResolvedValue({ bookmarks: [bookmark] });
      listCaseTrackingUpdatesMock.mockResolvedValue({ updates: [] });
      refreshCaseTrackingBookmarkMock.mockResolvedValue({ bookmark, created_updates: [] });
      const page = render(<QueryClientProvider client={client}><CaseTrackingPage /></QueryClientProvider>);
      try {
        expect(client.getQueryState(matterSurfaces[0])?.fetchStatus).toBe("fetching");
        expect(client.getQueryState(calendarKey)?.fetchStatus).toBe("fetching");
        await userEvent.click(await screen.findByRole("button", { name: /^Refresh$/ }));
        await waitFor(() => expect(client.getMutationCache().getAll().at(-1)?.state.status).toBe("success"));
        for (const key of [...matterSurfaces, ...calendarSurfaces]) {
          expect.soft(client.getQueryState(key)?.isInvalidated, JSON.stringify(key)).toBe(true);
        }
        for (const key of unrelatedSurfaces) {
          expect.soft(client.getQueryState(key)?.isInvalidated, JSON.stringify(key)).toBe(false);
        }
        finishOldMatter({ next_hearing_on: "2026-01-01" });
        finishOldCalendar({ events: ["stale hearing"], days: ["stale count"] });
        await Promise.all([oldMatterRead, oldCalendarRead]);
        expect.soft(client.getQueryData(matterSurfaces[0])).toEqual(originalMatter);
        expect.soft(client.getQueryData(calendarKey)).toEqual(originalCalendar);
        expect.soft(client.getQueryState(calendarKey)?.isInvalidated).toBe(true);
        const fetchCurrentCalendar = vi.fn().mockResolvedValue({ events: ["updated hearing"], days: ["updated count"] });
        await client.fetchQuery({ queryKey: calendarKey, queryFn: fetchCurrentCalendar });
        expect.soft(fetchCurrentCalendar).toHaveBeenCalledOnce();
        expect.soft(client.getQueryData(calendarKey)).toEqual({ events: ["updated hearing"], days: ["updated count"] });
        expect(screen.queryByText(/Could not refresh/i)).not.toBeInTheDocument();
      } finally {
        finishOldMatter({ next_hearing_on: "2026-01-01" });
        finishOldCalendar({ events: ["stale hearing"], days: ["stale count"] });
        await Promise.all([oldMatterRead, oldCalendarRead]);
        page.unmount();
        client.clear();
      }
    },
  );

  it("preserves unrelated in-flight Calendar connection reads after refresh", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const key = ["calendar", "connections"];
    client.setQueryData(key, { connections: [] });
    let finishConnections!: (value: { connections: string[] }) => void;
    const connectionsRead = client.fetchQuery({
      queryKey: key,
      queryFn: () => new Promise<{ connections: string[] }>(resolve => { finishConnections = resolve; }),
    });
    listCaseTrackingBookmarksMock.mockResolvedValue({ bookmarks: [bookmark] });
    const page = render(<QueryClientProvider client={client}><CaseTrackingPage /></QueryClientProvider>);
    try {
      await userEvent.click(await screen.findByRole("button", { name: /^Refresh$/ }));
      await waitFor(() => expect(client.getMutationCache().getAll().at(-1)?.state.status).toBe("success"));
      expect(client.getQueryState(key)?.fetchStatus).toBe("fetching");
      expect(client.getQueryState(key)?.isInvalidated).toBe(false);
      finishConnections({ connections: ["retained connection"] });
      await connectionsRead;
      expect(client.getQueryData(key)).toEqual({ connections: ["retained connection"] });
    } finally {
      finishConnections({ connections: ["retained connection"] });
      await connectionsRead;
      page.unmount();
      client.clear();
    }
  });

  it("distinguishes scheduled QA exclusion from live human availability", async () => {
    fetchCaseTrackingStatusMock.mockResolvedValue({
      enabled: true, configured: true, provider: "ecourtsindia", reason: null,
      scheduled_sync_eligible: false, scheduled_sync_disabled_reason: "configured_test_tenant",
      scheduled_sync_local_time: "18:00", scheduled_sync_timezone: "Asia/Kolkata",
    });
    render(withClient(<CaseTrackingPage />));
    expect(await screen.findByRole("region", { name: "Scheduled hearing updates" })).toHaveTextContent("18:00 (Asia/Kolkata)");
    expect(screen.getByText(/Scheduled paid updates are excluded/)).toHaveTextContent("Human-initiated search and refresh remain available");
    await userEvent.type(screen.getByRole("textbox", { name: "CNR number" }), "DLHC010012342026");
    expect(screen.getByRole("button", { name: /^Search$/ })).toBeEnabled();
    expect(searchTrackedCasesMock).not.toHaveBeenCalled();
    expect(refreshCaseTrackingBookmarkMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId("case-tracking-disabled")).not.toBeInTheDocument();
  });

  it("shows normal scheduled eligibility without claiming a provider refresh succeeded", async () => {
    fetchCaseTrackingStatusMock.mockResolvedValue({
      enabled: true, configured: true, provider: "ecourtsindia", reason: null,
      scheduled_sync_eligible: true, scheduled_sync_disabled_reason: null,
      scheduled_sync_local_time: "18:00", scheduled_sync_timezone: "Asia/Kolkata",
      scheduled_sync_window_end_local_time: "20:00",
    });
    render(withClient(<CaseTrackingPage />));
    const policy = await screen.findByRole("region", { name: "Scheduled hearing updates" });
    expect(policy).toHaveTextContent("Eligible for scheduled updates from uniquely matched court records.");
    expect(policy).toHaveTextContent("18:00-20:00 (Asia/Kolkata)");
    expect(screen.queryByText(/Scheduled paid updates are excluded/)).not.toBeInTheDocument();
    // Rule R3: provider caveat sits below the primary tracked-cases workspace.
    const bookmarksCard = screen.getByTestId("case-tracking-bookmarks");
    expect(
      bookmarksCard.compareDocumentPosition(policy) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  beforeEach(() => {
    fetchCaseTrackingStatusMock.mockReset();
    searchTrackedCasesMock.mockReset();
    resolveMatterCaseMock.mockReset();
    searchMatterCasesMock.mockReset();
    linkMatterCaseMock.mockReset();
    createCaseTrackingBookmarkMock.mockReset();
    fetchCaseTrackingSupportMatrixMock.mockReset();
    listCaseTrackingBookmarksMock.mockReset();
    updateCaseTrackingBookmarkMock.mockReset();
    refreshCaseTrackingBookmarkMock.mockReset();
    listCaseTrackingUpdatesMock.mockReset();
    fetchCaseTrackingStatusMock.mockResolvedValue({
      enabled: true,
      provider: "ecourtsindia",
      configured: true,
      reason: null,
    });
    listCaseTrackingBookmarksMock.mockResolvedValue({ bookmarks: [] });
    fetchCaseTrackingSupportMatrixMock.mockResolvedValue({
      rows: [
        {
          id: "support-1",
          provider: "ecourtsindia",
          court: "Delhi High Court",
          bench_jurisdiction: "Delhi",
          lookup_method: "provider_api",
          rate_limit: "60/min",
          freshness_sla: "Daily",
          legal_tos_status: "approved",
          failure_code_mapping: {},
          enabled: true,
          status_notes: "Supported",
        },
      ],
    });
    listCaseTrackingUpdatesMock.mockResolvedValue({ updates: [] });
    createCaseTrackingBookmarkMock.mockResolvedValue(bookmark);
    linkMatterCaseMock.mockResolvedValue(bookmark);
    refreshCaseTrackingBookmarkMock.mockResolvedValue({
      bookmark,
      created_updates: [],
      delivery_status: "in_app_only",
    });
    updateCaseTrackingBookmarkMock.mockResolvedValue(bookmark);
  });

  it("shows disabled state and never searches when provider is unconfigured", async () => {
    const user = userEvent.setup();
    fetchCaseTrackingStatusMock.mockResolvedValue({
      enabled: false,
      provider: "disabled",
      configured: false,
      reason: "Case tracking is disabled.",
    });
    render(withClient(<CaseTrackingPage />));

    expect(await screen.findByTestId("case-tracking-disabled")).toBeInTheDocument();
    expect(screen.queryByTestId("case-tracking-support-matrix")).not.toBeInTheDocument();
    expect(screen.queryByText(/refresh cost/i)).not.toBeInTheDocument();
    expect(screen.getByText(/No provider calls made/i)).toBeInTheDocument();
    await user.type(screen.getByTestId("case-tracking-query"), "Example Petitioner");
    await user.type(screen.getByTestId("case-tracking-cnr"), "DLHC010012342026");
    expect(screen.getByTestId("case-tracking-query")).toHaveValue("Example Petitioner");
    expect(screen.getByTestId("case-tracking-cnr")).toHaveValue("DLHC010012342026");
    await user.click(screen.getByTestId("case-tracking-search-submit"));
    expect(searchTrackedCasesMock).not.toHaveBeenCalled();
  });

  it("resolves the saved Matter only after an explicit click and shows one verified candidate", async () => {
    resolveMatterCaseMock.mockResolvedValue({
      provider: "ecourtsindia",
      status: "matched",
      results: [{
        provider: "ecourtsindia",
        cnr_number: "DLHC010012342026",
        case_number: "WP(C) 1/2026",
        court_code: "DLHC",
        court_name: "Delhi High Court",
        case_title: "Example Petitioner v Example Respondent",
        party_names: ["Example Petitioner", "Example Respondent"],
        current_status: "Pending",
        current_stage: "Arguments",
        next_hearing_on: "2026-10-05",
        source_url: null,
        provenance_label: "Provider-normalized case status",
        link_token: "signed-selection-1",
        existing_matters: [],
        linked_to_matter: false,
      }],
    });
    render(withClient(<CaseTrackingPage />));
    const find = await screen.findByTestId("matter-case-resolve-submit");
    expect(resolveMatterCaseMock).not.toHaveBeenCalled();
    await userEvent.click(find);
    expect(resolveMatterCaseMock).toHaveBeenCalledWith("matter-1", expect.anything());
    expect(await screen.findByText("One case matches the Matter identifiers.")).toBeInTheDocument();
    expect(screen.getAllByTestId("matter-case-candidate")).toHaveLength(1);
    expect(screen.queryByRole("link", { name: /eCourts/i })).not.toBeInTheDocument();
    expect(linkMatterCaseMock).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId("matter-case-link-submit"));
    expect(linkMatterCaseMock).toHaveBeenCalledWith(
      { matterId: "matter-1", linkToken: "signed-selection-1" },
      expect.anything(),
    );
    expect(await screen.findByTestId("matter-case-linked")).toHaveTextContent("Linked to this Matter.");
    expect(screen.getByRole("link", { name: "View Matter" })).toHaveAttribute("href", "/app/matters/matter-1");
  });

  it("keeps failed selection visible and offers a retry", async () => {
    resolveMatterCaseMock.mockResolvedValue({
      provider: "ecourtsindia", status: "matched",
      results: [{ provider: "ecourtsindia", cnr_number: "DLHC010012342026", case_number: "WP(C) 1/2026",
        court_code: "DLHC", court_name: "Delhi High Court", case_title: "Example case",
        party_names: [], current_status: "Pending", current_stage: null, next_hearing_on: null,
        source_url: null, link_token: "signed-selection-2", existing_matters: [], linked_to_matter: false }],
    });
    linkMatterCaseMock.mockRejectedValue(new ApiError(409, "Matter identity changed. Find the case again.", null));
    render(withClient(<CaseTrackingPage />));
    await userEvent.click(await screen.findByTestId("matter-case-resolve-submit"));
    await userEvent.click(await screen.findByTestId("matter-case-link-submit"));
    expect(await screen.findByTestId("matter-case-link-error")).toHaveTextContent("Matter identity changed");
    expect(screen.queryByTestId("matter-case-linked")).not.toBeInTheDocument();
    expect(screen.getByTestId("matter-case-link-submit")).toBeEnabled();
  });

  it.each([
    ["no_match", "No matching eCourts case found."],
    ["insufficient_identifiers", "Insufficient case identifiers."],
  ])("shows %s without inventing a destination", async (status, message) => {
    resolveMatterCaseMock.mockResolvedValue({ provider: "ecourtsindia", status, results: [] });
    render(withClient(<CaseTrackingPage />));
    await userEvent.click(await screen.findByTestId("matter-case-resolve-submit"));
    expect(await screen.findByText(new RegExp(message))).toBeInTheDocument();
    expect(screen.queryByTestId("matter-case-candidate")).not.toBeInTheDocument();
  });

  it.each([
    [
      { reason: "unreadable_case_number", case_number: "WP(C) 6d661b/2026" },
      "could not read the case number “WP(C) 6d661b/2026”",
    ],
    [
      { reason: "case_type_required", case_number: "6209/2019" },
      "Add the case type to the case number “6209/2019”",
    ],
    [
      { reason: "invalid_cnr", cnr_number: "DLHC0103" },
      "The recorded CNR “DLHC0103” is not a valid 16-character CNR",
    ],
    [{ reason: "missing_identifiers" }, "Insufficient case identifiers."],
  ])("names the identity gap %j with the recorded value", async (gap, message) => {
    resolveMatterCaseMock.mockResolvedValue({
      provider: "ecourtsindia", status: "insufficient_identifiers", results: [], ...gap,
    });
    render(withClient(<CaseTrackingPage />));
    await userEvent.click(await screen.findByTestId("matter-case-resolve-submit"));
    const status = await screen.findByTestId("matter-case-identity-gap");
    expect(status).toHaveTextContent(message);
    expect(status).toHaveAttribute("data-reason", gap.reason);
    expect(screen.queryByTestId("matter-case-candidate")).not.toBeInTheDocument();
  });

  it("searches with Matter context, links signed result, and shows bookmark updates", async () => {
    const user = userEvent.setup();
    searchMatterCasesMock.mockResolvedValue({
      provider: "ecourtsindia",
      results: [
        {
          provider: "ecourtsindia",
          cnr_number: "DLHC010012342026",
          case_number: "WP(C) 1/2026",
          court_code: "DLHC",
          court_name: "Delhi High Court",
          case_title: "Example Petitioner v Example Respondent",
          party_names: ["Example Petitioner", "Example Respondent"],
          current_status: "Pending",
          current_stage: "Arguments",
          next_hearing_on: "2026-06-15",
          source_url: null,
          provenance_label: "Provider-normalized case status",
          link_token: "manual-search-selection",
          existing_matters: [],
          linked_to_matter: false,
        },
      ],
    });
    listCaseTrackingBookmarksMock.mockResolvedValue({ bookmarks: [bookmark] });
    listCaseTrackingUpdatesMock.mockResolvedValue({
      updates: [
        {
          id: "upd-1",
          company_id: "company-1",
          tracked_case_id: "tc-1",
          update_type: "new_order",
          source_record_key: "order:1",
          title: "Order dated 26 May 2026",
          summary: "Source-backed case update summary for lawyer review.",
          ai_summary: { review_framing: "Source-backed case update summary for lawyer review." },
          source_url: "/api/case-tracking/bookmarks/bm-1/updates/upd-1/source",
          order_date: "2026-05-26",
          hearing_date: null,
          provider_metadata: {},
          created_at: "2026-05-26T00:00:00Z",
        },
      ],
    });

    render(withClient(<CaseTrackingPage />));

    await user.type(await screen.findByTestId("case-tracking-query"), "Example Petitioner");
    await user.type(screen.getByTestId("case-tracking-cnr"), "DLHC010012342026");
    await user.click(screen.getByTestId("case-tracking-search-submit"));
    expect(searchMatterCasesMock.mock.calls[0][0]).toEqual({
      matterId: "matter-1",
      input: {
        query: "Example Petitioner",
        cnr_number: "DLHC010012342026",
        case_number: null,
        court_code: null,
      },
    });
    expect(
      await screen.findAllByText("Example Petitioner v Example Respondent"),
    ).not.toHaveLength(0);

    await user.click(screen.getByTestId("matter-search-link-submit"));
    expect(linkMatterCaseMock).toHaveBeenCalledWith(
      { matterId: "matter-1", linkToken: "manual-search-selection" },
      expect.anything(),
    );
    expect(createCaseTrackingBookmarkMock).not.toHaveBeenCalled();
    expect(await screen.findByTestId("matter-search-linked")).toBeInTheDocument();
    await user.click(screen.getAllByText("Example Petitioner v Example Respondent")[1]);
    expect(screen.getByTestId("case-tracking-bookmark-bm-1")).toBeInTheDocument();
    expect(await screen.findByText("Order dated 26 May 2026")).toBeInTheDocument();
    expect(screen.getByTestId("case-tracking-update-upd-1")).toBeInTheDocument();
    expect(screen.getAllByText(/lawyer review/i).length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: /Source/i })).toHaveAttribute(
      "href",
      "http://localhost:8000/api/case-tracking/bookmarks/bm-1/updates/upd-1/source",
    );
    const statusLine = screen.getByTestId("case-tracking-status-line");
    expect(statusLine).toHaveTextContent(/1 update/);
    expect(statusLine).toHaveTextContent(/Up to date/);
    expect(statusLine).toHaveTextContent(/Checked /);
    expect(statusLine).not.toHaveTextContent(/ecourtsindia|Refresh cost|Last good|Attempted/i);

    await user.click(screen.getByRole("button", { name: /Refresh/i }));
    await waitFor(() => expect(refreshCaseTrackingBookmarkMock).toHaveBeenCalledTimes(1));
    expect(refreshCaseTrackingBookmarkMock.mock.calls[0][0]).toBe("bm-1");
    const disableButton = screen.getByRole("button", { name: "Disable notifications" });
    await waitFor(() => expect(disableButton).toBeEnabled());
    await user.click(disableButton);
    await waitFor(() => expect(updateCaseTrackingBookmarkMock).toHaveBeenCalledTimes(1));
    expect(updateCaseTrackingBookmarkMock.mock.calls[0][1]).toEqual({
      notification_enabled: false,
    });
  });

  it("does not offer a Matter link for a search result without server verification", async () => {
    searchMatterCasesMock.mockResolvedValue({
      provider: "ecourtsindia",
      results: [{ provider: "ecourtsindia", cnr_number: "DLHC010099992026",
        case_number: "WP(C) 99/2026", court_code: "DLHC", court_name: "Delhi High Court",
        case_title: "Different case", party_names: [], current_status: null,
        current_stage: null, next_hearing_on: null, source_url: null,
        provenance_label: "Provider-normalized case status", link_token: null,
        existing_matters: [], linked_to_matter: false }],
    });
    render(withClient(<CaseTrackingPage />));
    await userEvent.type(await screen.findByTestId("case-tracking-query"), "Different case");
    await userEvent.click(screen.getByTestId("case-tracking-search-submit"));
    expect(await screen.findByText("Does not match this Matter")).toBeInTheDocument();
    expect(screen.queryByTestId("matter-search-link-submit")).not.toBeInTheDocument();
    expect(createCaseTrackingBookmarkMock).not.toHaveBeenCalled();
  });

  it("disables manual refresh when provider health is red and preserves fallback guidance", async () => {
    listCaseTrackingBookmarksMock.mockResolvedValue({
      bookmarks: [
        {
          ...bookmark,
          tracked_case: {
            ...bookmark.tracked_case,
            freshness_status: "stale",
            provider_health: "unhealthy",
            manual_refresh_allowed: false,
            manual_refresh_disabled_reason: "Case tracking provider health is red.",
            last_error: "Provider authentication failed.",
          },
        },
      ],
    });

    render(withClient(<CaseTrackingPage />));

    const refresh = await screen.findByRole("button", { name: /Refresh/i });
    expect(refresh).toBeDisabled();
    expect(screen.getByTestId("case-tracking-status-line")).toHaveTextContent(/Needs update/);
    expect(screen.getByText(/Provider authentication failed/i)).toBeInTheDocument();
    expect(screen.getByText(/manual docketing/i)).toBeInTheDocument();
  });

  it("shows a failed refresh and reloads the bookmark instead of keeping stale data", async () => {
    const user = userEvent.setup();
    const recoveryReason =
      "The provider is temporarily unavailable. Automatic recovery is scheduled for 2026-09-15T04:24:25+00:00.";
    listCaseTrackingBookmarksMock
      .mockResolvedValueOnce({ bookmarks: [bookmark] })
      .mockResolvedValue({
        bookmarks: [
          {
            ...bookmark,
            tracked_case: {
              ...bookmark.tracked_case,
              freshness_status: "stale",
              provider_health: "degraded",
              response_class: "provider_error",
              manual_refresh_allowed: false,
              manual_refresh_disabled_reason: recoveryReason,
              last_error: "Case tracking provider refresh failed.",
            },
          },
        ],
      });
    refreshCaseTrackingBookmarkMock.mockRejectedValue(
      new ApiError(502, "Case tracking provider refresh failed.", null, null),
    );
    render(withClient(<CaseTrackingPage />));

    await user.click(await screen.findByRole("button", { name: /^Refresh$/ }));

    expect(await screen.findByTestId("case-tracking-refresh-error")).toHaveTextContent(
      "Case tracking provider refresh failed.",
    );
    await waitFor(() => expect(listCaseTrackingBookmarksMock).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Refresh$/ })).toBeDisabled(),
    );
    expect(screen.getByTestId("case-tracking-status-line")).toHaveTextContent(/Needs update/);
    expect(screen.queryByText("provider_error")).not.toBeInTheDocument();
  });

  it("BUG-032: a case the Matter already tracks is shown as linked, never as unmatched", async () => {
    searchMatterCasesMock.mockResolvedValue({
      provider: "ecourtsindia",
      results: [{ provider: "ecourtsindia", cnr_number: "DLHC010317282019",
        case_number: "6209/2019", court_code: "DLHC01", court_name: "High Court of Delhi",
        case_title: "Satish Kumar Mehani v Punjab National Bank & ORS.",
        party_names: ["Satish Kumar Mehani", "Punjab National Bank & ORS."],
        current_status: "Pending", current_stage: null, next_hearing_on: null,
        source_url: null, provenance_label: "Provider-normalized case status",
        link_token: "signed-selection", linked_to_matter: true,
        existing_matters: [{ matter_id: "matter-1", matter_code: "M-1", title: "This matter", status: "active" }] }],
    });
    render(withClient(<CaseTrackingPage />));
    await userEvent.type(await screen.findByTestId("case-tracking-query"), "Mehani");
    await userEvent.click(screen.getByTestId("case-tracking-search-submit"));
    expect(await screen.findByTestId("matter-search-linked")).toHaveTextContent("Linked to this Matter");
    expect(screen.queryByTestId("matter-search-unmatched")).not.toBeInTheDocument();
    expect(screen.queryByTestId("matter-search-link-submit")).not.toBeInTheDocument();
    // The scoped Matter is represented by the linked state, not listed again.
    expect(screen.queryByTestId("existing-matter-open-matter-1")).not.toBeInTheDocument();
  });

  it("BUG-032: lists other visible Matters that record the same case with an open link", async () => {
    searchMatterCasesMock.mockResolvedValue({
      provider: "ecourtsindia",
      results: [{ provider: "ecourtsindia", cnr_number: "DLHC010317282019",
        case_number: "6209/2019", court_code: "DLHC01", court_name: "High Court of Delhi",
        case_title: "Satish Kumar Mehani v Punjab National Bank & ORS.", party_names: [],
        current_status: "Pending", current_stage: null, next_hearing_on: null,
        source_url: null, provenance_label: "Provider-normalized case status",
        link_token: "signed-selection", linked_to_matter: false,
        existing_matters: [{ matter_id: "matter-2", matter_code: "WP-6209", title: "Mehani appeal", status: "active" }] }],
    });
    render(withClient(<CaseTrackingPage />));
    await userEvent.type(await screen.findByTestId("case-tracking-query"), "Mehani");
    await userEvent.click(screen.getByTestId("case-tracking-search-submit"));
    const open = await screen.findByTestId("existing-matter-open-matter-2");
    expect(open).toHaveAttribute("href", "/app/matters/matter-2");
    expect(screen.getByRole("list", { name: "Existing matters for this case" })).toHaveTextContent(
      "WP-6209 - Mehani appeal",
    );
    expect(screen.getByTestId("matter-search-link-submit")).toBeInTheDocument();
    expect(screen.queryByTestId("matter-search-unmatched")).not.toBeInTheDocument();
  });

  it("BUG-032: renders a search result that predates existing-matter context", async () => {
    // Older responses and dated browser mocks omit the optional fields; the
    // row must still render instead of crashing the workspace.
    searchMatterCasesMock.mockResolvedValue({
      provider: "ecourtsindia",
      results: [{ provider: "ecourtsindia", cnr_number: "DLHC010099992026",
        case_number: "WP(C) 99/2026", court_code: "DLHC", court_name: "Delhi High Court",
        case_title: "Older payload", party_names: [], current_status: null,
        current_stage: null, next_hearing_on: null, source_url: null,
        provenance_label: "Provider-normalized case status", link_token: null }],
    });
    render(withClient(<CaseTrackingPage />));
    await userEvent.type(await screen.findByTestId("case-tracking-query"), "Older");
    await userEvent.click(screen.getByTestId("case-tracking-search-submit"));
    expect(await screen.findByText("Older payload")).toBeInTheDocument();
    expect(screen.getByTestId("matter-search-unmatched")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Existing matters for this case" })).not.toBeInTheDocument();
  });

  it("BUG-042: shows an explicit empty-results message instead of nothing", async () => {
    const user = userEvent.setup();
    searchMatterCasesMock.mockResolvedValue({ provider: "ecourtsindia", results: [] });
    render(withClient(<CaseTrackingPage />));

    await user.type(await screen.findByTestId("case-tracking-query"), "No Such Party");
    await user.click(screen.getByTestId("case-tracking-search-submit"));

    expect(await screen.findByTestId("case-tracking-search-empty")).toHaveTextContent(
      /No cases matched your search/i,
    );
  });

  it("BUG-042: renders the backend error detail verbatim when search fails", async () => {
    const user = userEvent.setup();
    searchMatterCasesMock.mockRejectedValue(
      new ApiError(502, "eCourtsIndia provider returned an error.", null, null),
    );
    render(withClient(<CaseTrackingPage />));

    await user.type(await screen.findByTestId("case-tracking-query"), "Example Petitioner");
    await user.click(screen.getByTestId("case-tracking-search-submit"));

    expect(await screen.findByTestId("case-tracking-search-error")).toHaveTextContent(
      "eCourtsIndia provider returned an error.",
    );
  });

  // Nov 27 workbook (Aishwarya, nova-legal) rows 6 and 10: Bookmarks needed a
  // Matter Code search instead of scrolling, and the delete icon had no
  // tooltip or accessible name.
  describe("CaseTrackingPage bookmarks search and delete", () => {
    const target = { ...bookmark, id: "bm-target", matter_code: "MTR-2026-200", tracked_case: { ...bookmark.tracked_case, id: "tc-target", case_title: "Saraswati Exports v Union of India" } };
    const row = (index: number) => ({
      ...bookmark,
      id: `bm-${index}`,
      matter_id: null,
      matter_code: null,
      tracked_case: { ...bookmark.tracked_case, id: `tc-${index}`, case_title: `Routine Petitioner ${index} v State` },
    });
    const pageOne = Array.from({ length: 50 }, (_, index) => row(index));
    const pageTwo = Array.from({ length: 50 }, (_, index) => row(index + 50));
    const pageThree = [...Array.from({ length: 19 }, (_, index) => row(index + 100)), target];

    beforeEach(() => {
      navigationState.search = "";
      window.history.replaceState(null, "", "/app/case-tracking");
      listCaseTrackingBookmarksMock.mockImplementation(
        async (params?: { q?: string; cursor?: string | null }) => {
          if (params?.q === "MTR-2026-200") {
            return { bookmarks: [target], next_cursor: null, total_count: 1 };
          }
          if (params?.q) return { bookmarks: [], next_cursor: null, total_count: 0 };
          if (params?.cursor === "c1") return { bookmarks: pageTwo, next_cursor: "c2", total_count: null };
          if (params?.cursor === "c2") return { bookmarks: pageThree, next_cursor: null, total_count: null };
          return { bookmarks: pageOne, next_cursor: "c1", total_count: 120 };
        },
      );
    });

    afterEach(() => {
      navigationState.search = "matterId=matter-1";
    });

    it("finds a Matter Code on a page the browser never loaded through a server search", async () => {
      const user = userEvent.setup();
      render(withClient(<CaseTrackingPage />));

      expect(await screen.findByTestId("case-tracking-bookmark-count", undefined, { timeout: 5_000 })).toHaveTextContent(
        "Showing 50 of 120 bookmarks.",
      );
      expect(screen.queryByText("Saraswati Exports v Union of India")).not.toBeInTheDocument();

      await user.type(screen.getByRole("searchbox", { name: "Search bookmarks" }), "MTR-2026-200");

      expect(await screen.findByText("Saraswati Exports v Union of India", undefined, { timeout: 5_000 })).toBeInTheDocument();
      expect(screen.getByTestId("case-tracking-bookmark-count")).toHaveTextContent(
        '1 bookmark matches "MTR-2026-200". Showing 1.',
      );
      expect(screen.getByTestId("case-tracking-bookmark-matter-code")).toHaveTextContent("MTR-2026-200");
      expect(screen.queryByText("Routine Petitioner 0 v State")).not.toBeInTheDocument();
      expect(listCaseTrackingBookmarksMock).toHaveBeenCalledWith({
        q: "MTR-2026-200",
        limit: 50,
        cursor: null,
        include_total: true,
      });
      // Debounced: no request per keystroke.
      const queries = listCaseTrackingBookmarksMock.mock.calls.map(([params]) => params?.q);
      expect(queries.filter((q) => q && q !== "MTR-2026-200")).toEqual([]);
      expect(new URL(window.location.href).searchParams.get("bookmarkSearch")).toBe("MTR-2026-200");
    });

    it("shows the Matter Code once when a Matter-linked bookmark is named after it", async () => {
      // Creating a Matter names its auto-linked bookmark after the Matter Code.
      const named = { ...target, name: "MTR-2026-200" };
      listCaseTrackingBookmarksMock.mockImplementation(async () => ({
        bookmarks: [named], next_cursor: null, total_count: 1,
      }));
      render(withClient(<CaseTrackingPage />));

      const row = await screen.findByTestId("case-tracking-bookmark-bm-target", undefined, { timeout: 5_000 });
      expect(within(row).getAllByText("MTR-2026-200")).toHaveLength(1);
      // Truncated on a phone, so the full code stays available as the title.
      expect(within(row).getByText("MTR-2026-200")).toHaveAttribute("title", "MTR-2026-200");
      expect(within(row).queryByTestId("case-tracking-bookmark-matter-code")).not.toBeInTheDocument();
      expect(within(row).getByText("DLHC010012342026")).toBeInTheDocument();
    });

    it("pages to the end with Load more and keeps the server total", async () => {
      const user = userEvent.setup();
      render(withClient(<CaseTrackingPage />));
      await screen.findByText("Showing 50 of 120 bookmarks.", undefined, { timeout: 5_000 });

      await user.click(screen.getByTestId("case-tracking-bookmark-load-more"));
      expect(await screen.findByText("Showing 100 of 120 bookmarks.", undefined, { timeout: 5_000 })).toBeInTheDocument();
      await user.click(screen.getByTestId("case-tracking-bookmark-load-more"));
      expect(await screen.findByText("Showing 120 of 120 bookmarks.", undefined, { timeout: 5_000 })).toBeInTheDocument();
      expect(screen.getByText("Saraswati Exports v Union of India")).toBeInTheDocument();
      expect(screen.queryByTestId("case-tracking-bookmark-load-more")).not.toBeInTheDocument();
      expect(listCaseTrackingBookmarksMock).toHaveBeenCalledWith(
        expect.objectContaining({ cursor: "c2", include_total: false }),
      );
    });

    it("says no bookmark matches and clears back to the full list", async () => {
      const user = userEvent.setup();
      render(withClient(<CaseTrackingPage />));
      await screen.findByText("Showing 50 of 120 bookmarks.", undefined, { timeout: 5_000 });

      await user.type(screen.getByRole("searchbox", { name: "Search bookmarks" }), "MTR-2099-999");
      expect(await screen.findByTestId("case-tracking-bookmark-search-empty", undefined, { timeout: 5_000 })).toHaveTextContent(
        'No bookmarks match "MTR-2099-999".',
      );
      await user.click(within(screen.getByTestId("case-tracking-bookmark-search-empty")).getByRole("button", { name: "Clear search" }));
      expect(await screen.findByText("Showing 50 of 120 bookmarks.", undefined, { timeout: 5_000 })).toBeInTheDocument();
      expect(screen.getByRole("searchbox", { name: "Search bookmarks" })).toHaveValue("");
      await waitFor(() =>
        expect(new URL(window.location.href).searchParams.has("bookmarkSearch")).toBe(false),
        { timeout: 5_000 },
      );
    });

    it("reopens the search kept in the address after reload or Back", async () => {
      navigationState.search = "bookmarkSearch=MTR-2026-200";
      render(withClient(<CaseTrackingPage />));
      expect(await screen.findByText("Saraswati Exports v Union of India", undefined, { timeout: 5_000 })).toBeInTheDocument();
      expect(screen.getByRole("searchbox", { name: "Search bookmarks" })).toHaveValue("MTR-2026-200");
      expect(listCaseTrackingBookmarksMock).toHaveBeenCalledTimes(1);
      expect(listCaseTrackingBookmarksMock).toHaveBeenCalledWith(
        expect.objectContaining({ q: "MTR-2026-200", cursor: null }),
      );
    });

    it("names the delete icon, shows its tooltip on hover and focus, and still deletes", async () => {
      const user = userEvent.setup();
      listCaseTrackingBookmarksMock.mockResolvedValue({ bookmarks: [target], next_cursor: null, total_count: 1 });
      render(withClient(<CaseTrackingPage />));

      const remove = await screen.findByRole("button", { name: "Delete bookmark" }, { timeout: 5_000 });
      expect(remove).not.toHaveAttribute("title");
      await user.hover(remove);
      expect(await screen.findByRole("tooltip", {}, { timeout: 5_000 })).toHaveTextContent("Delete bookmark");
      expect(screen.getByRole("button", { name: "Disable notifications" })).toBeInTheDocument();

      await user.click(remove);
      // Aishwarya 2026-12-03 sweep: deleting a bookmark asks first.
      const dialog = await screen.findByTestId("case-tracking-bookmark-delete-dialog", {}, { timeout: 5_000 });
      expect(updateCaseTrackingBookmarkMock).not.toHaveBeenCalled();
      await user.click(within(dialog).getByRole("button", { name: "Delete bookmark" }));
      await waitFor(() =>
        expect(updateCaseTrackingBookmarkMock).toHaveBeenCalledWith("bm-target", { is_archived: true }),
        { timeout: 5_000 },
      );
    });

    it("shows the delete tooltip on keyboard focus", async () => {
      const user = userEvent.setup();
      listCaseTrackingBookmarksMock.mockResolvedValue({ bookmarks: [target], next_cursor: null, total_count: 1 });
      render(withClient(<CaseTrackingPage />));
      const remove = await screen.findByRole("button", { name: "Delete bookmark" }, { timeout: 5_000 });
      const notifications = screen.getByRole("button", { name: "Disable notifications" });
      notifications.focus();
      await user.tab();
      expect(remove).toHaveFocus();
      expect(await screen.findByRole("tooltip", { name: "Delete bookmark" }, { timeout: 5_000 })).toBeInTheDocument();
    });

    it("omits the Court support matrix card and never queries support matrix (BUG-076)", async () => {
      render(withClient(<CaseTrackingPage />));
      await screen.findByTestId("case-tracking-search");
      expect(screen.queryByTestId("case-tracking-support-matrix")).not.toBeInTheDocument();
      expect(screen.queryByText(/Court support matrix/i)).not.toBeInTheDocument();
      expect(fetchCaseTrackingSupportMatrixMock).not.toHaveBeenCalled();
    });

    it("parses and applies a human-solved eCourts capture via AssistedOfficialCaptureCard", async () => {
      const user = userEvent.setup();
      parseAssistedOfficialCaptureMock.mockResolvedValue({
        portal_kind: "ecourts_district_portal",
        domain_scope: "ecourts",
        official_url: "https://services.ecourts.gov.in/ecourtindia_v6/",
        attribution: "eCourts Services, e-Committee Supreme Court of India / NIC (ecourts.gov.in)",
        input_kind: "text",
        original_filename: null,
        byte_size: 180,
        capture_sha256: "a".repeat(64),
        parser_version: "assisted-official-capture-v1",
        parse_status: "parsed",
        extracted_fields: {
          cnr_number: "DLND010045672026",
          case_number: "CS(COMM) 456/2026",
          court_name: "District Court Saket, New Delhi",
          judge_name: "Additional District Judge-04",
          case_status: "Pending",
          case_stage: "Arguments",
          next_hearing_on: "2027-01-18",
        },
        orders: [
          { order_number: "1", order_date: "2026-12-20", summary: "Interim order extended" },
        ],
        review_items: [],
        candidate_matters: [
          {
            matter_id: "matter-1",
            matter_code: "MTR-2026-1",
            title: "Example Commercial Suit",
            cnr_number: "DLND010045672026",
            case_number: "CS(COMM) 456/2026",
            court_name: "District Court Saket, New Delhi",
            match_reason: "exact_cnr_match",
          },
        ],
        candidate_ip_dockets: [],
        parsed_at: "2026-12-24T12:00:00Z",
      });
      applyAssistedOfficialCaptureMock.mockResolvedValue({
        applied: true,
        portal_kind: "ecourts_district_portal",
        official_url: "https://services.ecourts.gov.in/ecourtindia_v6/",
        capture_sha256: "a".repeat(64),
        target_kind: "matter",
        matter_id: "matter-1",
        tracked_case_id: "tc-assisted-1",
        bookmark_id: "bm-assisted-1",
        tracked_update_id: "upd-assisted-1",
        next_hearing_outcome: "applied",
        ip_docket_id: null,
        ip_docket_event_id: null,
        updated_fields: ["cnr_number", "next_hearing_on"],
        applied_at: "2026-12-24T12:01:00Z",
      });

      render(withClient(<CaseTrackingPage />));
      expect(await screen.findByTestId("assisted-official-capture-card")).toBeInTheDocument();
      const openPortal = screen.getByTestId("assisted-capture-open-portal");
      expect(openPortal).toHaveAttribute("href", "https://services.ecourts.gov.in/ecourtindia_v6/");

      await user.type(
        screen.getByTestId("assisted-capture-text-input"),
        "CNR Number: DLND010045672026\nNext Hearing Date: 18-01-2027",
      );
      await user.click(screen.getByTestId("assisted-capture-parse-submit"));

      await waitFor(() => expect(parseAssistedOfficialCaptureMock).toHaveBeenCalledTimes(1));
      expect(await screen.findByTestId("assisted-capture-preview")).toBeInTheDocument();
      expect(screen.getByText("DLND010045672026")).toBeInTheDocument();
      expect(screen.getByText(/Interim order extended/)).toBeInTheDocument();

      await user.click(screen.getByTestId("assisted-capture-apply-submit"));
      await waitFor(() => expect(applyAssistedOfficialCaptureMock).toHaveBeenCalledTimes(1));
      expect(applyAssistedOfficialCaptureMock).toHaveBeenCalledWith(
        expect.objectContaining({
          portal_kind: "ecourts_district_portal",
          capture_sha256: "a".repeat(64),
          matter_id: "matter-1",
          cnr_number: "DLND010045672026",
          next_hearing_on: "2027-01-18",
        }),
      );
      expect(await screen.findByTestId("assisted-capture-applied-status")).toHaveTextContent(
        /Applied to Matter/,
      );
    });

    it("U-6: enables Search with court code alone and shows non-blocking hint for non-16-char CNR paired with another field", async () => {
      const user = userEvent.setup();
      navigationState.search = "cnr=CC_JAGRITI_2018";
      fetchCaseTrackingStatusMock.mockResolvedValue({
        enabled: true,
        configured: true,
        provider: "ecourtsindia",
      });
      listCaseTrackingBookmarksMock.mockResolvedValue({
        bookmarks: [],
        total_count: 0,
        next_cursor: null,
      });
      searchTrackedCasesMock.mockResolvedValue({ results: [] });

      render(withClient(<CaseTrackingPage />));
      const cnrInput = await screen.findByTestId("case-tracking-cnr");
      expect(cnrInput).toHaveValue("CC_JAGRITI_2018");

      // Clear CNR and enter court code alone -> Search must be enabled
      await user.clear(cnrInput);
      const searchBtn = screen.getByTestId("case-tracking-search-submit");
      expect(searchBtn).toBeDisabled();
      await user.type(screen.getByTestId("case-tracking-court-code"), "UPKN01");
      expect(searchBtn).toBeEnabled();
      await user.click(searchBtn);
      await waitFor(() =>
        expect(searchTrackedCasesMock).toHaveBeenCalledWith({
          query: null,
          cnr_number: null,
          case_number: null,
          court_code: "UPKN01",
        }),
      );

      // Re-enter non-16-char CNR alongside court code -> calm non-blocking hint, search stays enabled
      await user.type(cnrInput, "CC_JAGRITI_2018");
      expect(screen.getByTestId("case-tracking-cnr-hint")).toBeInTheDocument();
      expect(searchBtn).toBeEnabled();
    });
  });
});


