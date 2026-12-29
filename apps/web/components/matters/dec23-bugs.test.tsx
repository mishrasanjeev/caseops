/** @vitest-environment jsdom */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  searchOutsideCounselDirectory: vi.fn(),
  importAndAssignExternalCounsel: vi.fn(),
  fetchWorkspaceActiveAlerts: vi.fn(),
  performWorkspaceAlertAction: vi.fn(),
  fetchWorkspaceAlertPartyRules: vi.fn(),
  createWorkspaceAlertPartyRule: vi.fn(),
  deleteWorkspaceAlertPartyRule: vi.fn(),
  searchRelatedMattersAcrossIndia: vi.fn(),
  fetchCourtRegistry: vi.fn(),
  importExternalCaseToWorkspace: vi.fn(),
  fetchOfficialCauseLists: vi.fn(),
  syncOfficialCauseList: vi.fn(),
  ingestOfficialCauseList: vi.fn(),
  overrideOfficialCauseListEntry: vi.fn(),
  fetchBlobWithTimeout: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/lib/api/dec22-enhancements", () => ({
  searchOutsideCounselDirectory: mocks.searchOutsideCounselDirectory,
  importAndAssignExternalCounsel: mocks.importAndAssignExternalCounsel,
  performWorkspaceAlertAction: mocks.performWorkspaceAlertAction,
  fetchWorkspaceAlertPartyRules: mocks.fetchWorkspaceAlertPartyRules,
  createWorkspaceAlertPartyRule: mocks.createWorkspaceAlertPartyRule,
  deleteWorkspaceAlertPartyRule: mocks.deleteWorkspaceAlertPartyRule,
  fetchCourtRegistry: mocks.fetchCourtRegistry,
  importExternalCaseToWorkspace: mocks.importExternalCaseToWorkspace,
  fetchOfficialCauseLists: mocks.fetchOfficialCauseLists,
  syncOfficialCauseList: mocks.syncOfficialCauseList,
  ingestOfficialCauseList: mocks.ingestOfficialCauseList,
  overrideOfficialCauseListEntry: mocks.overrideOfficialCauseListEntry,
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchWorkspaceActiveAlerts: mocks.fetchWorkspaceActiveAlerts,
  searchRelatedMattersAcrossIndia: mocks.searchRelatedMattersAcrossIndia,
}));

vi.mock("@/lib/api/client", () => ({
  fetchBlobWithTimeout: mocks.fetchBlobWithTimeout,
}));

vi.mock("@/lib/api/ai-jobs", async (load) => ({
  ...(await load<typeof import("@/lib/api/ai-jobs")>()),
  listAsyncAiJobs: vi.fn().mockResolvedValue({ jobs: [] }),
  enqueueOfficialCauseListAutoSyncJob: mocks.syncOfficialCauseList,
  enqueueOfficialCauseListSyncJob: mocks.syncOfficialCauseList,
}));

vi.mock("sonner", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
  },
}));

import { OutsideCounselDirectorySearch } from "@/components/app/OutsideCounselDirectorySearch";
import { OfficialCauseListDialog } from "@/components/cause-list/OfficialCauseListDialog";
import { RelatedMattersSearchPanel } from "@/components/matters/RelatedMattersSearchPanel";
import { WorkspaceActiveAlertsCard } from "@/components/matters/WorkspaceActiveAlertsCard";

function wrap(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe("Dec 23 2026 Aishwarya Bug Suite — Web Component Regressions (BUG-01..BUG-06)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fetchCourtRegistry.mockResolvedValue({
      hierarchies: [{ value: "high_court", label: "High Courts" }],
      states: ["Delhi"],
      courts: [
        {
          court_id: "hc-delhi",
          forum_hierarchy: "high_court",
          state: "Delhi",
          court_name: "Delhi High Court",
          benches: ["Principal Bench"],
          case_types: ["W.P.(C)", "CS(COMM)"],
          connector_name: "eCourts India",
          automation_mode: "partner_api",
          requires_captcha: false,
          official_portal_url: "https://delhihighcourt.nic.in",
          vc_portal_url: null,
          cause_list_portal_url: null,
          capabilities: {},
        },
      ],
      partner_api_configured: true,
      refresh_cycle_minutes: 30,
      checked_at: "2026-12-23T06:00:00Z",
    });
    mocks.fetchOfficialCauseLists.mockResolvedValue({ snapshots: [] });
  });

  it("BUG-01: OutsideCounselDirectorySearch displays 'Email not available' and suppresses placeholder emails", async () => {
    mocks.searchOutsideCounselDirectory.mockResolvedValue({
      query: "Mumbai",
      workspace_results: [],
      external_suggestions: [
        {
          directory_id: "ind-khaitan-mumbai",
          name: "Khaitan & Co (Mumbai Commercial & IBC Desk)",
          firm_name: "Khaitan & Co",
          city: "Mumbai",
          state: "Maharashtra",
          courts: ["Bombay High Court"],
          practice_areas: ["Commercial Litigation"],
          experience_summary: "Commercial litigation and insolvency desk.",
          contact_email: null,
          contact_phone: null,
          source_name: "LawRato Reference",
          source_url: "https://lawrato.com/commercial-lawyers/mumbai",
          already_in_workspace: false,
        },
        {
          directory_id: "ind-legacy-example",
          name: "Legacy Example Row",
          firm_name: "Legacy Firm",
          city: "Mumbai",
          state: "Maharashtra",
          courts: ["Bombay High Court"],
          practice_areas: ["Arbitration"],
          experience_summary: "Safety check for stale placeholder email.",
          contact_email: "mumbai.counsel@khaitanco.example.in",
          contact_phone: null,
          source_name: "LawRato Reference",
          source_url: "https://lawrato.com/arbitration-lawyers/mumbai",
          already_in_workspace: false,
        },
      ],
      external_directory_url: "https://lawrato.com/lawyers",
      external_source_note: "Verified reference directory.",
    });

    wrap(<OutsideCounselDirectorySearch canManage />);
    fireEvent.click(screen.getByTestId("outside-counsel-directory-open"));

    expect(
      await screen.findByTestId("oc-dir-email-unavailable-ind-khaitan-mumbai"),
    ).toHaveTextContent("Email not available");
    expect(
      screen.getByTestId("oc-dir-email-unavailable-ind-legacy-example"),
    ).toHaveTextContent("Email not available");
    expect(screen.queryByText(/example\.in/i)).not.toBeInTheDocument();
  });

  it("BUG-03: OfficialCauseListDialog does not prefill 'Delhi High Court' by default", async () => {
    wrap(<OfficialCauseListDialog defaultDate="2026-12-24" />);
    fireEvent.click(screen.getByTestId("official-cause-list-open"));
    const courtInput = (await screen.findByTestId("ocl-court-input")) as HTMLInputElement;
    expect(courtInput.value).toBe("");
  });

  it("BUG-03/04/05: WorkspaceActiveAlertsCard paginates with Load more, opens proxied order sources via authenticated blob fetch, and links cause-list alerts cleanly", async () => {
    const createObjectUrlSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:caseops-order-preview");
    const revokeObjectUrlSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const openSpy = vi.spyOn(window, "open").mockReturnValue({} as Window);

    mocks.fetchWorkspaceActiveAlerts
      .mockResolvedValueOnce({
        alerts: [
          {
            id: "tc-update:upd-1",
            alert_type: "new_order",
            severity: "high",
            title: "Interim Order dated 2026-12-20",
            summary: "Order uploaded on eCourts.",
            matter_id: "m-1",
            matter_code: "MAT-01",
            matter_title: "Vanguard v. Apex",
            court_name: "Delhi High Court",
            occurred_at: "2026-12-23T08:00:00Z",
            href: "/app/matters/m-1",
            source: "ecourts",
            source_url: "/api/case-tracking/bookmarks/bm-1/updates/upd-1/source",
            is_read: false,
          },
          {
            id: "cl:2",
            alert_type: "cause_list_update",
            severity: "normal",
            title: "Listed on daily cause list",
            summary: "Court 08 · Item 14",
            matter_id: "m-2",
            matter_code: "MAT-02",
            matter_title: "Capital v. Union",
            court_name: "Bombay High Court",
            occurred_at: "2026-12-23T07:00:00Z",
            href: "/app/cause-list?date=2026-12-24&court=Bombay+High+Court",
            source: "official_cause_list",
            source_url: null,
            is_read: false,
          },
        ],
        tracked_matter_count: 2,
        ecourts_sync_enabled: true,
        unread_count: 3,
        filtered_unread_count: 3,
        total_count: 3,
        offset: 0,
        limit: 2,
        has_more: true,
      })
      .mockResolvedValueOnce({
        alerts: [
          {
            id: "alert-3",
            alert_type: "court_update",
            severity: "normal",
            title: "Older Unread Alert #3",
            summary: "Accessible via Load more alerts.",
            matter_id: "m-3",
            matter_code: "MAT-03",
            matter_title: "Zenith v. Harbour",
            court_name: "Delhi High Court",
            occurred_at: "2026-12-22T06:00:00Z",
            href: "/app/matters/m-3",
            source: "ecourts",
            source_url: null,
            is_read: false,
          },
        ],
        tracked_matter_count: 3,
        ecourts_sync_enabled: true,
        unread_count: 3,
        filtered_unread_count: 3,
        total_count: 3,
        offset: 2,
        limit: 2,
        has_more: false,
      });

    mocks.fetchBlobWithTimeout.mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ "content-disposition": 'inline; filename="order.pdf"' }),
      blob: new Blob(["%PDF-1.4"], { type: "application/pdf" }),
    });
    mocks.performWorkspaceAlertAction.mockResolvedValue({
      alert_key: "tc-update:upd-1",
      action: "mark_read",
      is_read: true,
      acknowledged_at: null,
      dismissed_at: null,
      muted_rule_id: null,
      unread_count: 2,
    });

    wrap(<WorkspaceActiveAlertsCard enabled limit={2} />);

    expect(await screen.findByTestId("active-alerts-unread-badge")).toHaveTextContent("3 unread");
    expect(screen.getByTestId("active-alerts-showing-count")).toHaveTextContent(
      "Showing 2 of 3 alerts",
    );
    expect(screen.getByTestId("alert-cause-list-link-cl:2")).toHaveAttribute(
      "href",
      "/app/cause-list?date=2026-12-24&court=Bombay+High+Court",
    );

    // Clicking Load more alerts loads page 2 with offset=2.
    fireEvent.click(screen.getByTestId("active-alerts-load-more"));
    expect(await screen.findByText("Older Unread Alert #3")).toBeInTheDocument();
    expect(mocks.fetchWorkspaceActiveAlerts).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: 2, offset: 2 }),
    );

    // Clicking proxied Source button uses authenticated blob fetch and saves the blob cleanly (no broken noopener blob popup).
    fireEvent.click(screen.getByTestId("alert-source-btn-tc-update:upd-1"));
    await waitFor(() => {
      expect(mocks.fetchBlobWithTimeout).toHaveBeenCalledWith(
        expect.stringContaining(
          "/api/case-tracking/bookmarks/bm-1/updates/upd-1/source?inline=true",
        ),
        expect.objectContaining({ credentials: "include" }),
      );
    });
    await waitFor(() => {
      expect(createObjectUrlSpy).toHaveBeenCalledWith(expect.any(Blob));
    });
    expect(openSpy).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByTestId("active-alerts-unread-badge")).toHaveTextContent("2 unread");
    });

    createObjectUrlSpy.mockRestore();
    revokeObjectUrlSpy.mockRestore();
    openSpy.mockRestore();
  });

  it("BUG-06: RelatedMattersSearchPanel rejects special characters, invalid CNR/Year, and XSS/SQLi without calling API", async () => {
    wrap(<RelatedMattersSearchPanel />);
    fireEvent.click(screen.getByTestId("related-matters-search-open"));

    // Special-character-only keyword
    fireEvent.change(screen.getByTestId("related-matters-keyword"), {
      target: { value: "^^$^%^%^%" },
    });
    fireEvent.click(screen.getByTestId("related-matters-search-submit"));
    expect(screen.getByTestId("rm-error-query")).toHaveTextContent(/special-character-only/i);
    expect(mocks.searchRelatedMattersAcrossIndia).not.toHaveBeenCalled();

    // XSS payload
    fireEvent.change(screen.getByTestId("related-matters-keyword"), {
      target: { value: "<script>alert(1)</script>" },
    });
    fireEvent.click(screen.getByTestId("related-matters-search-submit"));
    expect(screen.getByTestId("rm-error-query")).toHaveTextContent(/unsupported HTML, script/i);
    expect(mocks.searchRelatedMattersAcrossIndia).not.toHaveBeenCalled();

    // Clear query, test invalid Year ("abcd") and invalid CNR ("12345")
    fireEvent.change(screen.getByTestId("related-matters-keyword"), { target: { value: "" } });
    fireEvent.change(screen.getByTestId("rm-case-year"), { target: { value: "abcd" } });
    fireEvent.change(screen.getByTestId("rm-cnr-input"), { target: { value: "12345" } });
    fireEvent.change(screen.getByTestId("rm-case-number"), { target: { value: "@@@@" } });
    fireEvent.change(screen.getByTestId("rm-advocate-input"), { target: { value: "%%%%" } });
    fireEvent.click(screen.getByTestId("related-matters-search-submit"));

    expect(screen.getByTestId("rm-error-case-year")).toHaveTextContent(/4-digit year/i);
    expect(screen.getByTestId("rm-error-cnr")).toHaveTextContent(/16-character CNR/i);
    expect(screen.getByTestId("rm-error-case-number")).toBeInTheDocument();
    expect(screen.getByTestId("rm-error-advocate")).toBeInTheDocument();
    expect(mocks.searchRelatedMattersAcrossIndia).not.toHaveBeenCalled();
  });
});
