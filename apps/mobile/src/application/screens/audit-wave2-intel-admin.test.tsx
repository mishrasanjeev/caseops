import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderTree } from "../../../test-support/react-tree-renderer.mjs";
import { rnMockControls } from "../../../test-support/rn-mocks.mjs";
import {
  createMockMobileApi,
  FULL_CAPABILITIES,
  TEST_COMPANY_ID,
  TEST_MATTER_ID,
} from "../../../test-support/mock-api.ts";
import { ToastProvider } from "../../components/BoundRegister.tsx";
import type { AiResearchRepository } from "../../domain/ai-research.ts";
import type { AsyncAiJobRecord, AsyncAiJobsRepository } from "../../domain/ai-jobs.ts";
import type { ContractsIpOpsRepository } from "../../domain/contracts-ip-ops.ts";
import type { Dec22ParityRepository } from "../../domain/dec22-parity.ts";
import type { AuthorizedRequest } from "../../domain/repository.ts";
import {
  createWorkflowsSpacesAdminRepository,
  type AdminEmployeeRecord,
  type AdminTeamRecord,
  type LegalHoldRecord,
  type WorkflowsSpacesAdminRepository,
} from "../../domain/workflows-spaces-admin.ts";
import type { WorkspaceParityRepository } from "../../domain/workspace-parity.ts";
import { MobileApiError } from "../../network/http.ts";
import type { RequestBytes } from "../../viewer/contracts.ts";
import { AssistantScreen } from "./AssistantScreen.tsx";
import {
  AdminGovernanceScreen,
  BriefAnalyzerScreen,
  ProductGuideScreen,
  mapGuideHrefToCoreTab,
  mapGuideHrefToDestination,
} from "./BriefGuideAdminScreens.tsx";
import {
  ActiveAlertsScreen,
  BulkOrderImportPanel,
  CourtMonitoringCardsScreen,
  HearingVcLinkPanel,
  OfficialCauseListSheet,
  OutsideCounselDirectorySheet,
  PortfolioReportSheet,
  RelatedMattersSearchScreen,
  TodayActiveAlertsBanner,
} from "./CourtIntelScreens.tsx";
import { CaseTrackingScreen, CauseListScreen } from "./CourtOpsScreen.tsx";
import { ResearchScreen } from "./ResearchScreen.tsx";
import {
  LitigationAnalyticsScreen,
  PointInTimeStatutesScreen,
} from "./StatutesAnalyticsScreens.tsx";

const rnControls = rnMockControls as typeof rnMockControls & {
  filePreviewCalls: Array<{ uri: string; options?: unknown }>;
};

const ADMIN_CAPABILITIES = [
  ...FULL_CAPABILITIES,
  "company:manage_users",
  "teams:manage",
  "matter_access:manage",
  "legal_holds:manage",
  "workspace:admin",
];

const mockPdfBytes: RequestBytes = async () => ({
  bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]),
  contentType: "application/pdf",
  status: 200,
  contentRange: null,
  cacheControl: null,
});

function wrap(el: React.ReactElement) {
  return <ToastProvider>{el}</ToastProvider>;
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createMfaError(purpose: string): MobileApiError {
  return new MobileApiError(
    `Recent multi-factor verification required for '${purpose}'.`,
    403,
    "mfa_step_up_required",
  );
}

// =========================================================================
// 1. CourtOpsScreen
// =========================================================================

test("CourtOpsScreen: Android order download uses openPrivateExportFile (not Share.share), bookmark switch/back discards stale updates, and pagination deduplicates", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const api = createMockMobileApi();
  const templateBookmark = {
    id: "bm-template",
    matter_id: TEST_MATTER_ID,
    matter_code: "MAT-2026-001",
    name: "Template",
    notification_enabled: true,
    update_count: 1,
    cnr_number: "DLHC010011112026",
    case_number: "CS(COMM) 101/2026",
    court_name: "Delhi High Court",
    case_title: "Template",
    current_status: "Pending",
    current_stage: "Arguments",
    next_hearing_on: "2026-12-28",
    updated_at: "2026-12-22T10:00:00Z",
  };
  const templateUpdate = {
    id: "upd-template",
    update_type: "order",
    title: "Template Order",
    summary: "Order summary",
    ai_summary: null,
    source_url: null,
    order_date: "2026-12-22",
    hearing_date: null,
    created_at: "2026-12-22T10:00:00Z",
  };

  const updateDefA = deferred<
    Awaited<ReturnType<WorkspaceParityRepository["listTrackedCaseUpdates"]>>
  >();
  const updateDefB = deferred<
    Awaited<ReturnType<WorkspaceParityRepository["listTrackedCaseUpdates"]>>
  >();
  const abortedSignals: boolean[] = [];

  const bookmarkA = {
    ...templateBookmark,
    id: "bm-a",
    name: "Alpha v. Beta",
    case_title: "Alpha v. Beta",
    cnr_number: "DLHC010011112026",
    case_number: "CS(COMM) 101/2026",
  };
  const bookmarkB = {
    ...templateBookmark,
    id: "bm-b",
    name: "Gamma v. Delta",
    case_title: "Gamma v. Delta",
    cnr_number: "DLHC010022222026",
    case_number: "CS(COMM) 202/2026",
  };
  const bookmarkC = {
    ...templateBookmark,
    id: "bm-c",
    name: "Epsilon v. Zeta",
    case_title: "Epsilon v. Zeta",
    cnr_number: "DLHC010033332026",
    case_number: "CS(COMM) 303/2026",
  };

  let refreshCount = 0;
  const refreshDef = deferred<
    Awaited<ReturnType<WorkspaceParityRepository["refreshTrackedCaseBookmark"]>>
  >();

  const parity: WorkspaceParityRepository = {
    ...api.parity,
    listCaseTrackingBookmarks: async (
      _matterId?: string,
      cursor?: string | null,
    ) => {
      if (!cursor) {
        return { bookmarks: [bookmarkA, bookmarkB], next_cursor: "page-2" };
      }
      // Page 2 intentionally repeats bm-b alongside bm-c to verify primary-ID dedup
      return { bookmarks: [bookmarkB, bookmarkC], next_cursor: null };
    },
    listTrackedCaseUpdates: async (id: string, signal?: AbortSignal) => {
      signal?.addEventListener("abort", () => abortedSignals.push(true));
      if (id === "bm-a") return updateDefA.promise;
      return updateDefB.promise;
    },
    refreshTrackedCaseBookmark: async () => {
      refreshCount += 1;
      return refreshDef.promise;
    },
  };

  const backRef = { current: null as (() => boolean) | null };
  const tree = renderTree(
    wrap(
      <CaseTrackingScreen
        parity={parity}
        requestBytes={mockPdfBytes}
        onOpenMatter={() => {}}
        backHandler={backRef}
      />,
    ),
  );
  await tree.flush(8);

  // Pagination deduplicates repeated bookmark B while appending bookmark C
  assert.ok(tree.queryByTestId("case-tracking-load-more"));
  await tree.press("case-tracking-load-more");
  await tree.flush(6);
  assert.equal(
    tree.findAllByText("Gamma v. Delta").length,
    1,
    "Duplicate bookmark ID bm-b must be deduplicated across pages",
  );
  assert.ok(tree.queryByText("Epsilon v. Zeta"));

  // Open bookmark A, then immediately navigate back and open bookmark B before A resolves
  const bmABtn = tree.findPressableByLabel(/Alpha v\. Beta/i);
  assert.ok(bmABtn);
  await tree.press(bmABtn);
  await tree.flush(2);
  assert.equal(backRef.current?.(), true);
  await tree.flush(2);
  assert.equal(
    abortedSignals.length >= 1,
    true,
    "Dismissing bookmark A must abort its in-flight update fetch",
  );

  const bmBBtn = tree.findPressableByLabel(/Gamma v\. Delta/i);
  assert.ok(bmBBtn);
  await tree.press(bmBBtn);
  await tree.flush(2);

  // Resolve stale bookmark A first — must NOT leak into bookmark B's view
  updateDefA.resolve([
    {
      ...templateUpdate,
      id: "upd-stale-a",
      title: "STALE_ALPHA_ORDER_SHOULD_NOT_APPEAR",
      summary: "Stale order from bookmark A",
      source_url: null,
    },
  ]);
  await tree.flush(4);
  assert.doesNotMatch(
    tree.textContent(),
    /STALE_ALPHA_ORDER_SHOULD_NOT_APPEAR/,
  );

  // Resolve bookmark B with proxied PDF order source
  updateDefB.resolve([
    {
      ...templateUpdate,
      id: "upd-b-1",
      title: "Gamma Stay Order",
      summary: "Court uploaded PDF order",
      source_url: "/api/case-tracking/bookmarks/bm-b/updates/upd-b-1/source",
    },
  ]);
  await tree.flush(6);
  assert.match(tree.textContent(), /Gamma Stay Order/);

  // Android order download uses openPrivateExportFile (File.preview) instead of Share.share({ url })
  const openSourceBtn = tree.findPressableByLabel(/Open order source/i);
  assert.ok(openSourceBtn);
  await tree.press(openSourceBtn);
  await tree.flush(8);
  assert.equal(
    rnControls.filePreviewCalls.length,
    1,
    "Android proxied court order must open via openPrivateExportFile (File.preview)",
  );
  assert.equal(
    rnMockControls.shareCalls.length,
    0,
    "Android proxied court order must not call Share.share({ url })",
  );
  assert.equal(
    [...rnMockControls.fsFiles.keys()].some((u) =>
      u.includes("caseops-court-orders"),
    ),
    false,
    "Legacy caseops-court-orders cache folder must not be used",
  );

  // Trigger refresh, then dismiss detail BEFORE refresh resolves -> detail must NOT reopen
  const refreshBtn = tree.findPressableByLabel(/Refresh now/i);
  assert.ok(refreshBtn);
  const refreshPress = tree.press(refreshBtn);
  await tree.flush(2);
  assert.equal(refreshCount, 1);
  assert.equal(backRef.current?.(), true);
  await tree.flush(2);
  refreshDef.resolve(bookmarkB);
  await refreshPress;
  await tree.flush(6);
  assert.ok(
    tree.queryByText("Alpha v. Beta"),
    "Dismissed bookmark detail must stay closed after late refresh resolves",
  );

  tree.unmount();
});

test("CauseListScreen: Clear Note requires inline confirmation inside sheet (zero nested Modal) and Save Note enforces busy lock", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  let saveCalls = 0;
  const saveDef = deferred<
    Awaited<ReturnType<Dec22ParityRepository["saveCauseListRowNote"]>>
  >();

  const dec22: Dec22ParityRepository = {
    ...api.dec22Parity,
    saveCauseListRowNote: async (payload) => {
      saveCalls += 1;
      if (payload.clear_hearing_notes) {
        return {
          source: payload.source,
          source_ref: payload.source_ref,
          court_number: payload.court_number ?? null,
          item_number: payload.item_number ?? null,
          hearing_notes: null,
          saved: true,
        };
      }
      return saveDef.promise;
    },
  };

  const tree = renderTree(
    wrap(
      <CauseListScreen
        parity={api.parity}
        dec22={dec22}
        canWrite
        initialDate="2026-12-23"
      />,
    ),
  );
  await tree.flush(6);

  await tree.press("cause-list-note-btn-0");
  await tree.flush(4);

  // Zero nested Modals when Clear Note confirmation appears
  await tree.press("cause-list-note-clear-btn");
  await tree.flush(3);
  assert.equal(
    saveCalls,
    0,
    "Clear Note must not fire PATCH before inline confirmation",
  );
  assert.ok(tree.queryByTestId("cause-list-note-clear-confirm-panel"));
  const visibleModals = tree
    .findAllByType("Modal")
    .filter((m: any) => Boolean(m.props?.visible));
  assert.equal(
    visibleModals.length,
    1,
    "Inline Clear Note confirm must NOT create a nested <Modal>",
  );

  // Cancel keeps note intact; Confirm clears note
  await tree.press("cause-list-note-clear-cancel");
  await tree.flush(2);
  assert.equal(tree.queryByTestId("cause-list-note-clear-confirm-panel"), null);

  await tree.press("cause-list-note-clear-btn");
  await tree.flush(2);
  await tree.press("cause-list-note-clear-confirm");
  await tree.flush(6);
  assert.equal(saveCalls, 1);

  // Reopen note sheet and test concurrent save busy lock
  await tree.press("cause-list-note-btn-0");
  await tree.flush(4);
  await tree.changeText("cause-list-note-input", "Double tap test");
  const p1 = tree.press("cause-list-note-save-btn");
  await tree.flush(1);
  const saveBtn = tree.findByTestId("cause-list-note-save-btn");
  assert.equal(saveBtn.props.disabled, true);
  saveBtn.props.onPress?.();
  await tree.flush(2);
  assert.equal(saveCalls, 2, "Busy guard must block concurrent note saves");

  saveDef.resolve({
    source: "hearings",
    source_ref: "hear-1",
    court_number: "Court 4",
    item_number: "12",
    hearing_notes: "Double tap test",
    saved: true,
  });
  await p1;
  await tree.flush(4);
  tree.unmount();
});

// =========================================================================
// 2. CourtIntelScreens
// =========================================================================

test("CourtIntelScreens: BulkOrderImportPanel uses openPrivateExportFile on Android and forces preview reload", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const api = createMockMobileApi();
  const basePreview = await api.dec22Parity.previewBulkOrderImport("bm-1");
  let previewCalls = 0;

  const dec22: Dec22ParityRepository = {
    ...api.dec22Parity,
    previewBulkOrderImport: async () => {
      previewCalls += 1;
      return {
        ...basePreview,
        available_count: 1,
        already_imported_count: 0,
        items: [
          {
            ...basePreview.items[0],
            update_id: "upd-bulk-android",
            source_title: "Android Proxied Order",
            source_url:
              "/api/case-tracking/bookmarks/bm-1/updates/upd-bulk-android/source",
            already_imported: false,
          },
        ],
      };
    },
  };

  const tree = renderTree(
    wrap(
      <BulkOrderImportPanel
        dec22={dec22}
        parity={api.parity}
        bookmarkId="bm-1"
        requestBytes={mockPdfBytes}
      />,
    ),
  );
  await tree.flush(6);
  await tree.press("bulk-order-preview-btn");
  await tree.flush(6);
  assert.equal(previewCalls, 1);

  await tree.press("bulk-order-source-upd-bulk-android");
  await tree.flush(8);
  assert.equal(rnControls.filePreviewCalls.length, 1);
  assert.equal(rnMockControls.shareCalls.length, 0);
  tree.unmount();
});

test("CourtIntelScreens: HearingVcLinkPanel preserves verified flag on Manage, renders error fallback Join/Manage, and validates sourceUrlInput with safeHttpsUrl", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  const baseEp = await api.dec22Parity.resolveVcLink({
    court_name: "Delhi High Court",
    courtroom_number: "Court 4",
  });
  let shouldFailResolve = true;
  let savedPayload: unknown = null;

  const dec22: Dec22ParityRepository = {
    ...api.dec22Parity,
    resolveVcLink: async () => {
      if (shouldFailResolve) {
        throw new MobileApiError(
          "VC registry temporarily unavailable",
          503,
          "service_unavailable",
        );
      }
      return {
        ...baseEp,
        meeting_url: "https://delhihighcourt.nic.in/vc/court4",
        verification_status: "verified",
        source_url: "https://delhihighcourt.nic.in/notices",
      };
    },
    saveVcLink: async (payload) => {
      savedPayload = payload;
      return {
        ...baseEp,
        court_name: payload.court_name,
        meeting_url: payload.meeting_url,
        verification_status: payload.verified ? "verified" : "unverified",
        source_url: payload.source_url ?? null,
      };
    },
  };

  const tree = renderTree(
    wrap(
      <HearingVcLinkPanel
        dec22={dec22}
        courtName="Delhi High Court"
        courtroomNumber="Court 4"
        hearingMeetingUrl="https://meet.example.in/fallback-room"
        canManage
      />,
    ),
  );
  await tree.flush(6);

  assert.ok(tree.queryByTestId("vc-resolve-error"));
  assert.ok(tree.queryByTestId("vc-fallback-join-btn"));
  assert.ok(tree.queryByTestId("vc-manage-btn"));

  shouldFailResolve = false;
  const retryBtn = tree.findPressableByLabel(/Retry/i);
  assert.ok(retryBtn);
  await tree.press(retryBtn);
  await tree.flush(6);

  await tree.press("vc-manage-btn");
  await tree.flush(4);
  const verifiedSwitch = tree.findAllByType("Switch")[0];
  assert.equal(
    verifiedSwitch.props.value,
    true,
    "Opening Manage on a verified VC link must NOT downgrade verifiedFlag to false",
  );

  await tree.changeText("vc-source-url-input", "javascript:alert(1)");
  await tree.press("vc-save-btn");
  await tree.flush(4);
  assert.equal(savedPayload, null);
  assert.match(tree.textContent(), /valid https:\/\/ address/i);

  await tree.changeText(
    "vc-source-url-input",
    "https://delhihighcourt.nic.in/official-list",
  );
  await tree.press("vc-save-btn");
  await tree.flush(6);
  assert.ok(savedPayload);
  assert.equal((savedPayload as any).verified, true);
  tree.unmount();
});

test("CourtIntelScreens: OfficialCauseListSheet syncs defaultCourt on reopen, resets stale override on date change, and renders inline error", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  let overrideFails = true;

  const dec22: Dec22ParityRepository = {
    ...api.dec22Parity,
    overrideOfficialCauseListEntry: async (entryId, patch) => {
      if (overrideFails) {
        throw new MobileApiError("Override rejected by server", 422, "invalid");
      }
      return api.dec22Parity.overrideOfficialCauseListEntry(entryId, patch);
    },
  };

  const tree = renderTree(
    wrap(
      <OfficialCauseListSheet
        visible={false}
        dec22={dec22}
        defaultCourt="Delhi High Court"
        listingDate="2026-12-23"
        canWrite
        onClose={() => {}}
        onUpdated={() => {}}
      />,
    ),
  );
  await tree.flush(4);

  tree.rerender(
    wrap(
      <OfficialCauseListSheet
        visible
        dec22={dec22}
        defaultCourt="Bombay High Court"
        listingDate="2026-12-23"
        canWrite
        onClose={() => {}}
        onUpdated={() => {}}
      />,
    ),
  );
  await tree.flush(6);
  assert.equal(
    tree.findByTestId("official-cl-court-input").props.value,
    "Bombay High Court",
  );

  // Press the first official cause-list entry override button
  const overrideBtn = tree.findAll((n: any) =>
    String(n.props?.testID ?? "").startsWith("official-cl-override-"),
  )[0];
  assert.ok(overrideBtn);
  await tree.press(overrideBtn);
  await tree.flush(4);
  await tree.press("official-cl-override-save");
  await tree.flush(6);
  assert.match(tree.textContent(), /Override rejected by server/i);

  overrideFails = false;
  tree.rerender(
    wrap(
      <OfficialCauseListSheet
        visible
        dec22={dec22}
        defaultCourt="Bombay High Court"
        listingDate="2026-12-24"
        canWrite
        onClose={() => {}}
        onUpdated={() => {}}
      />,
    ),
  );
  await tree.flush(6);
  assert.equal(tree.queryByTestId("official-cl-override-save"), null);
  tree.unmount();
});

test("CourtIntelScreens: OutsideCounselDirectorySheet uses InlineRecordPicker (no nested Modal), prevents create+assign duplicate retry, and confirms Deactivate inline", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  const baseDir = await api.dec22Parity.searchOutsideCounselDirectory({});
  let createCalls = 0;
  let assignCalls = 0;
  let toggleCalls = 0;
  let failFirstAssign = true;

  const firstWorkspaceId = baseDir.workspace_results[0].id;

  const dec22: Dec22ParityRepository = {
    ...api.dec22Parity,
    searchOutsideCounselDirectory: async () => baseDir,
  };

  const contractsIp: ContractsIpOpsRepository = {
    ...api.contractsIp,
    createOutsideCounsel: async (payload) => {
      createCalls += 1;
      const created = await api.contractsIp.createOutsideCounsel(payload);
      return { ...created, id: "oc-created-1" };
    },
    assignOutsideCounsel: async (payload) => {
      assignCalls += 1;
      if (failFirstAssign) {
        failFirstAssign = false;
        throw new MobileApiError(
          "Temporary assignment failure",
          500,
          "server_error",
        );
      }
      return api.contractsIp.assignOutsideCounsel(payload);
    },
    updateOutsideCounsel: async (id, patch) => {
      toggleCalls += 1;
      return api.contractsIp.updateOutsideCounsel(id, patch);
    },
  };

  const tree = renderTree(
    wrap(
      <OutsideCounselDirectorySheet
        visible
        dec22={dec22}
        contractsIp={contractsIp}
        parity={api.parity}
        canManage
        onClose={() => {}}
      />,
    ),
  );
  await tree.flush(6);

  // Deactivate requires inline confirmation (zero nested Modal)
  await tree.press(`oc-dir-ws-toggle-${firstWorkspaceId}`);
  await tree.flush(3);
  assert.equal(toggleCalls, 0);
  assert.ok(
    tree.queryByTestId(`oc-dir-ws-deactivate-confirm-box-${firstWorkspaceId}`),
  );
  assert.equal(
    tree.findAllByType("Modal").filter((m: any) => Boolean(m.props?.visible))
      .length,
    1,
    "Deactivate confirmation must be inline inside SheetModal",
  );
  await tree.press(`oc-dir-ws-deactivate-confirm-${firstWorkspaceId}`);
  await tree.flush(6);
  assert.equal(toggleCalls, 1);

  // Open Assign Matter picker -> renders InlineRecordPicker with zero nested Modal!
  await tree.press(`oc-dir-ws-assign-${firstWorkspaceId}`);
  await tree.flush(4);
  await tree.press("oc-dir-assign-matter-trigger");
  await tree.flush(6);
  assert.ok(tree.queryByTestId("oc-dir-assign-matter-picker"));
  assert.equal(
    tree.findAllByType("Modal").filter((m: any) => Boolean(m.props?.visible))
      .length,
    1,
    "Assign matter picker must use InlineRecordPicker with zero nested <Modal>",
  );
  await tree.press("oc-dir-assign-matter-picker-back");
  await tree.flush(4);

  // Create + Assign: first assign fails -> retry must NOT call createOutsideCounsel a second time!
  const treeWithMatter = renderTree(
    wrap(
      <OutsideCounselDirectorySheet
        visible
        dec22={dec22}
        contractsIp={contractsIp}
        parity={api.parity}
        matterId={TEST_MATTER_ID}
        canManage
        onClose={() => {}}
      />,
    ),
  );
  await treeWithMatter.flush(6);
  await treeWithMatter.press("oc-dir-add-workspace-btn");
  await treeWithMatter.flush(4);
  await treeWithMatter.changeText("oc-ws-form-name", "Adv. Vikram Sen");
  await treeWithMatter.press("oc-ws-form-save");
  await treeWithMatter.flush(6);
  assert.equal(createCalls, 1);
  assert.equal(assignCalls, 1);
  assert.match(
    treeWithMatter.textContent(),
    /added to your panel, but matter assignment failed/i,
  );

  await treeWithMatter.press("oc-ws-form-save");
  await treeWithMatter.flush(6);
  assert.equal(
    createCalls,
    1,
    "Retrying after failed assignment must NOT create a duplicate outside counsel profile",
  );
  assert.equal(assignCalls, 2);

  tree.unmount();
  treeWithMatter.unmount();
});

test("CourtIntelScreens: ActiveAlertsScreen pagination dedup + party rule double-tap guard, TodayActiveAlertsBanner reloadNonce, CourtMonitoringCards non-title drill, RelatedMatters per-row importing, PortfolioReport inline error", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  const baseAlertPage = await api.dec22Parity.listActiveAlerts({});
  const baseAlert = baseAlertPage.alerts[0];
  let summaryCalls = 0;
  let deleteRuleCalls = 0;
  const deleteRuleDef = deferred<void>();

  const dec22: Dec22ParityRepository = {
    ...api.dec22Parity,
    listActiveAlerts: async (params) => {
      if ((params?.limit ?? 50) <= 5) {
        summaryCalls += 1;
        return {
          ...baseAlertPage,
          alerts: [baseAlert],
          total: 1,
          unread_count: summaryCalls,
          has_more: false,
        };
      }
      const a1 = { ...baseAlert, id: "al-1", title: "Order 1" };
      const a2 = { ...baseAlert, id: "al-2", title: "Order 2" };
      if ((params?.offset ?? 0) === 0) {
        return {
          ...baseAlertPage,
          alerts: [a1],
          total: 2,
          unread_count: 2,
          has_more: true,
        };
      }
      // Repeat al-1 alongside al-2 to prove dedup
      return {
        ...baseAlertPage,
        alerts: [a1, a2],
        total: 2,
        unread_count: 2,
        has_more: false,
      };
    },
    deleteAlertPartyRule: async () => {
      deleteRuleCalls += 1;
      return deleteRuleDef.promise;
    },
    listCourtCards: async () => ({
      cards: [
        {
          id: "cc-no-court",
          title: "Arbitrary Custom Card Title",
          court_name: null,
          forum_level: "high_court",
          practice_area: "Arbitration",
          position: 0,
          pending_count: 2,
          disposed_count: 1,
          intake_count: 0,
          total_count: 3,
          created_at: "2026-12-22T00:00:00Z",
          updated_at: "2026-12-22T00:00:00Z",
        },
      ],
      available_courts: ["Delhi High Court"],
    }),
  };

  // 1. TodayActiveAlertsBanner reloadNonce triggers fresh fetch
  const banner = renderTree(
    wrap(
      <TodayActiveAlertsBanner
        dec22={dec22}
        reloadNonce={0}
        onOpenAlerts={() => {}}
        onOpenMatter={() => {}}
      />,
    ),
  );
  await banner.flush(6);
  assert.equal(summaryCalls, 1);
  banner.rerender(
    wrap(
      <TodayActiveAlertsBanner
        dec22={dec22}
        reloadNonce={1}
        onOpenAlerts={() => {}}
        onOpenMatter={() => {}}
      />,
    ),
  );
  await banner.flush(6);
  assert.equal(summaryCalls, 2);
  banner.unmount();

  // 2. ActiveAlertsScreen pagination dedup + party rule delete double-tap guard
  const alerts = renderTree(
    wrap(
      <ActiveAlertsScreen
        dec22={dec22}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenMatter={() => {}}
      />,
    ),
  );
  await alerts.flush(6);
  await alerts.press("alerts-load-more-btn");
  await alerts.flush(6);
  assert.equal(
    alerts.findAll((n: any) => n.props?.testID === "alert-card-al-1").length,
    1,
    "Pagination must deduplicate repeated alert IDs",
  );
  assert.ok(alerts.queryByTestId("alert-card-al-2"));

  await alerts.press("alerts-party-rules-btn");
  await alerts.flush(6);
  await alerts.press("party-rule-delete-pr-1");
  await alerts.flush(3);
  const pDel = alerts.press("party-rule-delete-confirm-pr-1");
  await alerts.flush(1);
  alerts.findByTestId("party-rule-delete-confirm-pr-1").props.onPress?.();
  await alerts.flush(2);
  assert.equal(deleteRuleCalls, 1);
  deleteRuleDef.resolve();
  await pDel;
  await alerts.flush(4);
  alerts.unmount();

  // 3. CourtMonitoringCardsScreen drill query prefers court_name/practice_area/forum_level over arbitrary title
  let drilled = "";
  const cards = renderTree(
    wrap(
      <CourtMonitoringCardsScreen
        dec22={dec22}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenMattersQuery={(q) => {
          drilled = q;
        }}
      />,
    ),
  );
  await cards.flush(6);
  await cards.press("court-card-drill-cc-no-court");
  await cards.flush(2);
  assert.equal(drilled, "Arbitration");
  assert.notEqual(drilled, "Arbitrary Custom Card Title");
  cards.unmount();

  // 4. RelatedMattersSearchScreen tracks per-row importing state instead of boolean
  const baseSearch = await api.dec22Parity.searchRelatedMatters({
    q: "Acme",
  });
  const baseRec = baseSearch.indian_court_records[0];
  const importDef = deferred<
    Awaited<ReturnType<Dec22ParityRepository["importExternalCase"]>>
  >();
  const relatedDec22: Dec22ParityRepository = {
    ...api.dec22Parity,
    searchRelatedMatters: async () => ({
      ...baseSearch,
      indian_court_records: [
        {
          ...baseRec,
          cnr_number: "DLHC010011112026",
          case_number: "CS 1/2026",
          title: "Acme v. One",
          already_imported_matter_id: null,
        },
        {
          ...baseRec,
          cnr_number: "DLHC010022222026",
          case_number: "CS 2/2026",
          title: "Acme v. Two",
          already_imported_matter_id: null,
        },
      ],
    }),
    importExternalCase: async () => importDef.promise,
  };
  const related = renderTree(
    wrap(
      <RelatedMattersSearchScreen
        dec22={relatedDec22}
        capabilities={[...FULL_CAPABILITIES, "matters:create"]}
        onOpenMatter={() => {}}
      />,
    ),
  );
  await related.flush(6);
  await related.changeText("related-search-q-input", "Acme");
  await related.press("related-search-submit-btn");
  await related.flush(6);
  const pImport = related.press("related-import-btn-0");
  await related.flush(2);
  assert.match(
    related.textContent(related.findByTestId("related-import-btn-0")),
    /Importing/i,
  );
  assert.match(
    related.textContent(related.findByTestId("related-import-btn-1")),
    /Add to Workspace/i,
    "Second row must not show Importing… while first row is importing",
  );
  const sampleImport = await api.dec22Parity.importExternalCase({
    cnr_number: "DLHC010011112026",
    title: "Acme v. One",
    court_name: "Delhi High Court",
  });
  importDef.resolve(sampleImport);
  await pImport;
  await related.flush(4);
  related.unmount();

  // 5. PortfolioReportSheet surfaces inline error when trying to hide last column
  const baseCols = await api.dec22Parity.getPortfolioReportColumns();
  const basePrev = await api.dec22Parity.previewPortfolioReport({});
  const reportDec22: Dec22ParityRepository = {
    ...api.dec22Parity,
    getPortfolioReportColumns: async () => ({
      ...baseCols,
      selected_columns: ["matter_code"],
    }),
    previewPortfolioReport: async () => ({
      ...basePrev,
      selected_columns: ["matter_code"],
    }),
  };
  const report = renderTree(
    wrap(
      <PortfolioReportSheet
        visible
        dec22={reportDec22}
        onClose={() => {}}
      />,
    ),
  );
  await report.flush(6);
  const matterCodeSw = report
    .findAllByType("Switch")
    .find((sw: any) =>
      String(sw.props?.accessibilityLabel ?? "").includes("Matter Code"),
    );
  assert.ok(matterCodeSw, "Matter Code column switch must render");
  matterCodeSw.props.onValueChange?.(false);
  await report.flush(4);
  assert.match(report.textContent(), /Keep at least one column enabled/i);
  report.unmount();
});

// =========================================================================
// 3. ResearchScreen
// =========================================================================

test("ResearchScreen: active answer shows RefreshControl & inline error, stops polling immediately on 403, reloads answers on terminal status, and exposes answerError to non-AI users", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  const baseSummaries = await api.aiResearch.listResearchAnswers();
  const baseSummary = baseSummaries[0];
  const baseDetail = await api.aiResearch.getResearchAnswer(baseSummary.id);
  let getAnswerCalls = 0;
  let listAnswersCalls = 0;

  const repo403: AiResearchRepository = {
    ...api.aiResearch,
    listResearchAnswers: async () => {
      listAnswersCalls += 1;
      return [
        {
          ...baseSummary,
          id: "ans-queued",
          query: "Interim injunction test?",
          status: "queued",
        },
      ];
    },
    getResearchAnswer: async (id: string) => {
      getAnswerCalls += 1;
      if (getAnswerCalls === 1) {
        return {
          ...baseDetail,
          id,
          query: "Interim injunction test?",
          status: "queued",
          answer_markdown: null,
        };
      }
      throw new MobileApiError(
        "Research answer access denied",
        403,
        "forbidden",
      );
    },
  };

  // Non-AI user (no ai:generate): opening an answer that fails shows answerError outside canUseAiAnswers
  const nonAiRepo: AiResearchRepository = {
    ...repo403,
    getResearchAnswer: async () => {
      throw new MobileApiError(
        "Workspace AI permission required",
        403,
        "forbidden",
      );
    },
  };
  const nonAiTree = renderTree(
    wrap(
      <ResearchScreen
        repo={nonAiRepo}
        capabilities={[...FULL_CAPABILITIES]}
        initialTab="answers"
      />,
    ),
  );
  await nonAiTree.flush(6);
  const openBtn = nonAiTree.findPressableByLabel(/Interim injunction test/i);
  assert.ok(openBtn);
  await nonAiTree.press(openBtn);
  await nonAiTree.flush(6);
  assert.ok(
    nonAiTree.queryByTestId("research-answer-error"),
    "Non-AI user must see answerError banner on Answers tab",
  );
  nonAiTree.unmount();

  // Polling stops immediately on 403 and renders error banner + RefreshControl inside activeAnswer detail
  const tree = renderTree(
    wrap(
      <ResearchScreen
        repo={repo403}
        capabilities={[...FULL_CAPABILITIES, "ai:generate"]}
        initialTab="answers"
      />,
    ),
  );
  await tree.flush(6);
  const item = tree.findPressableByLabel(/Interim injunction test/i);
  assert.ok(item);
  await tree.press(item);
  await tree.flush(6);
  assert.ok(tree.queryByTestId("research-answer-detail"));
  assert.ok(
    tree
      .findAllByType("ScrollView")
      .some((sv: any) => Boolean(sv.props?.refreshControl)),
    "Active answer ScrollView must include RefreshControl",
  );

  await sleep(2650);
  await tree.flush(6);
  assert.equal(getAnswerCalls, 2);
  assert.ok(tree.queryByTestId("research-answer-detail-error"));
  tree.unmount();

  // Terminal transition ("answered") calls answers.reload()
  let pollStep = 0;
  listAnswersCalls = 0;
  const terminalRepo: AiResearchRepository = {
    ...repo403,
    listResearchAnswers: async () => {
      listAnswersCalls += 1;
      return [
        {
          ...baseSummary,
          id: "ans-term",
          query: "Terminal answer test?",
          status: pollStep >= 2 ? "answered" : "running",
        },
      ];
    },
    getResearchAnswer: async (id: string) => {
      pollStep += 1;
      return {
        ...baseDetail,
        id,
        query: "Terminal answer test?",
        status: pollStep >= 2 ? "answered" : "running",
        answer_markdown: pollStep >= 2 ? "Completed legal answer." : null,
      };
    },
  };
  const termTree = renderTree(
    wrap(
      <ResearchScreen
        repo={terminalRepo}
        capabilities={[...FULL_CAPABILITIES, "ai:generate"]}
        initialTab="answers"
      />,
    ),
  );
  await termTree.flush(6);
  const initialListCalls = listAnswersCalls;
  const termCard = termTree.findPressableByLabel(/Terminal answer test/i);
  assert.ok(termCard);
  await termTree.press(termCard);
  await termTree.flush(6);
  await sleep(2650);
  await termTree.flush(6);
  assert.ok(
    listAnswersCalls > initialListCalls,
    "answers.reload() must be called when polled answer reaches terminal state",
  );
  termTree.unmount();
});

test("ResearchScreen: Clear/backspace aborts in-flight search & clears modePinned, modePinned counts in activeFilterCount, sub-view Back discards late load, and search pagination deduplicates", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  const baseSearch = await api.aiResearch.searchAuthorities({
    query: "injunction",
  });
  const baseHit = baseSearch.results[0];

  let searchCount = 0;
  const abortedSearch: boolean[] = [];
  const slowSearchDef = deferred<
    Awaited<ReturnType<AiResearchRepository["searchAuthorities"]>>
  >();
  const slowStatuteDef = deferred<
    Awaited<ReturnType<AiResearchRepository["statuteSections"]>>
  >();

  const repo: AiResearchRepository = {
    ...api.aiResearch,
    searchAuthorities: async (params, signal) => {
      searchCount += 1;
      signal?.addEventListener("abort", () => abortedSearch.push(true));
      if (params.query === "slow query") {
        return slowSearchDef.promise;
      }
      const a1 = {
        ...baseHit,
        authority_document_id: "auth-dup-1",
        title: "Alpha v. Beta",
      };
      const a2 = {
        ...baseHit,
        authority_document_id: "auth-dup-2",
        title: "Gamma v. Delta",
      };
      if ((params.offset ?? 0) === 0) {
        return {
          ...baseSearch,
          results: [a1],
          total: 2,
        };
      }
      return {
        ...baseSearch,
        results: [a1, a2],
        total: 2,
      };
    },
    statuteSections: async () => slowStatuteDef.promise,
  };

  const backRef = { current: null as (() => boolean) | null };
  const tree = renderTree(
    wrap(
      <ResearchScreen
        repo={repo}
        capabilities={[...FULL_CAPABILITIES, "ai:generate"]}
        initialTab="search"
        backHandler={backRef}
      />,
    ),
  );
  await tree.flush(6);

  await tree.press("research-filters-toggle");
  await tree.flush(3);
  const keywordChip = tree.findPressableByLabel(/\bKeyword\b/i);
  assert.ok(keywordChip);
  await tree.press(keywordChip);
  await tree.flush(3);
  assert.ok(
    tree.queryByTestId("research-filters-reset"),
    "Reset button must appear when modePinned is active",
  );

  await tree.changeText("research-search-input", "slow query");
  await tree.press("research-search-submit");
  await tree.flush(2);
  const clearBtn = tree.findPressableByLabel(/Clear/i);
  assert.ok(clearBtn);
  await tree.press(clearBtn);
  await tree.flush(4);
  assert.equal(abortedSearch.length >= 1, true);
  assert.equal(
    tree.queryByTestId("research-filters-reset"),
    null,
    "Clearing search must reset modePinned",
  );

  slowSearchDef.resolve({
    ...baseSearch,
    results: [
      {
        ...baseHit,
        authority_document_id: "late-auth",
        title: "LATE_ABORTED_RESULT",
      },
    ],
    total: 1,
  });
  await tree.flush(4);
  assert.doesNotMatch(tree.textContent(), /LATE_ABORTED_RESULT/);

  await tree.changeText("research-search-input", "injunction");
  await tree.press("research-search-submit");
  await tree.flush(6);
  assert.ok(tree.queryByTestId("authority-result-auth-dup-1"));
  await tree.press("research-load-more");
  await tree.flush(6);
  assert.equal(
    tree.findAll((n: any) => n.props?.testID === "authority-result-auth-dup-1")
      .length,
    1,
    "Appended search results must deduplicate by authority_document_id",
  );
  assert.ok(tree.queryByTestId("authority-result-auth-dup-2"));
  assert.ok(searchCount >= 3);

  // Sub-view race: open a statute, switch tab before it resolves -> late response discarded
  const statutesTab = tree.findPressableByLabel(/Bare acts/i);
  assert.ok(statutesTab);
  await tree.press(statutesTab);
  await tree.flush(6);
  const statuteRow = tree.findPressableByLabel(/Contract Act|Bharatiya|Code/i);
  if (statuteRow) {
    const pOpen = tree.press(statuteRow);
    await tree.flush(1);
    const searchTab = tree.findPressableByLabel(/Authorities/i);
    assert.ok(searchTab);
    await tree.press(searchTab);
    await tree.flush(2);
    const sampleSections = await api.aiResearch.statuteSections("stat-1");
    slowStatuteDef.resolve({
      ...sampleSections,
      sections: [
        {
          ...sampleSections.sections[0],
          id: "sec-late",
          section_label: "LATE_STATUTE_SECTION_HEADING",
        },
      ],
    });
    await pOpen;
    await tree.flush(4);
    assert.doesNotMatch(tree.textContent(), /LATE_STATUTE_SECTION_HEADING/);
  }
  tree.unmount();
});

// =========================================================================
// 4. AssistantScreen
// =========================================================================

test("AssistantScreen: failed deep link renders turnsError on sessions list, Archive is disabled while sending & shows inline error, and loadMoreSessions deduplicates", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  const baseSessionsPage = await api.aiResearch.listAssistantSessions("active");
  const baseSession = baseSessionsPage.items[0];
  const baseTurns = await api.aiResearch.listAssistantTurns(baseSession.id);

  const failingDeepLinkRepo: AiResearchRepository = {
    ...api.aiResearch,
    getAssistantSession: async () => {
      throw new MobileApiError(
        "Deep-linked assistant thread not found",
        404,
        "not_found",
      );
    },
    listAssistantTurns: async () => {
      throw new MobileApiError(
        "Deep-linked assistant thread not found",
        404,
        "not_found",
      );
    },
  };
  const deepTree = renderTree(
    wrap(
      <AssistantScreen
        repo={failingDeepLinkRepo}
        companyId={TEST_COMPANY_ID}
        companyName="Chambers of A. Sharma"
        capabilities={[...FULL_CAPABILITIES, "ai:generate"]}
        initialSessionId="sess-missing-404"
      />,
    ),
  );
  await deepTree.flush(8);
  assert.ok(
    deepTree.queryByTestId("assistant-deeplink-error"),
    "Failed deep link must display inline error on sessions list",
  );
  assert.match(deepTree.textContent(), /Access may have changed|Retry/i);
  deepTree.unmount();

  const sendDef = deferred<
    Awaited<ReturnType<AiResearchRepository["askAssistant"]>>
  >();
  let failArchive = true;
  const sess1 = { ...baseSession, id: "sess-1", title: "Session One" };
  const sess2 = { ...baseSession, id: "sess-2", title: "Session Two" };

  const repo: AiResearchRepository = {
    ...api.aiResearch,
    listAssistantSessions: async (_status, cursor) => {
      if (!cursor) {
        return { items: [sess1], next_cursor: "cursor-2", has_more: true };
      }
      return { items: [sess1, sess2], next_cursor: null, has_more: false };
    },
    listAssistantTurns: async () => ({
      ...baseTurns,
      items: [],
    }),
    askAssistant: async () => sendDef.promise,
    archiveAssistantSession: async () => {
      if (failArchive) {
        throw new MobileApiError("Archive request failed", 500, "server_error");
      }
      return { ...sess1, status: "archived" };
    },
  };

  const tree = renderTree(
    wrap(
      <AssistantScreen
        repo={repo}
        companyId={TEST_COMPANY_ID}
        companyName="Chambers of A. Sharma"
        capabilities={[...FULL_CAPABILITIES, "ai:generate"]}
      />,
    ),
  );
  await tree.flush(8);
  await tree.press("assistant-load-more-sessions");
  await tree.flush(6);
  assert.equal(
    tree.findAllByText("Session One").length,
    1,
    "loadMoreSessions must deduplicate repeated session IDs",
  );
  assert.ok(tree.queryByText("Session Two"));

  const s1Btn = tree.findPressableByLabel(/Session One/i);
  assert.ok(s1Btn);
  await tree.press(s1Btn);
  await tree.flush(6);

  const composer = tree.findAllByType("TextInput")[0];
  assert.ok(composer);
  await tree.changeText(composer, "What is limitation for breach of contract?");
  const sendBtn = tree.findPressableByLabel(/Send/i);
  assert.ok(sendBtn);
  const pSend = tree.press(sendBtn);
  await tree.flush(2);
  assert.equal(
    tree.findByTestId("assistant-archive-btn").props.disabled,
    true,
    "Archive button must be disabled while sending a message",
  );
  const sampleAsk = await api.aiResearch.askAssistant(
    sess1.id,
    1,
    "What is limitation for breach of contract?",
  );
  sendDef.resolve(sampleAsk);
  await pSend;
  await tree.flush(6);

  await tree.press("assistant-archive-btn");
  await tree.flush(3);
  await tree.press("assistant-archive-confirm-confirm");
  await tree.flush(6);
  assert.ok(tree.queryByTestId("assistant-archive-confirm"));
  assert.ok(tree.queryByTestId("assistant-archive-confirm-error"));

  failArchive = false;
  await tree.press("assistant-archive-confirm-confirm");
  await tree.flush(6);
  assert.equal(tree.queryByTestId("assistant-archive-confirm"), null);
  tree.unmount();
});

// =========================================================================
// 5. BriefGuideAdminScreens
// =========================================================================

test("BriefGuideAdminScreens: AdminGovernanceScreen completes native MFA step-up and auto-retries Legal Hold activation and Access Review decision/finalization", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  let holdMfaVerified = false;
  let reviewDecisionMfaVerified = false;
  let reviewFinalizeMfaVerified = false;

  const request: AuthorizedRequest = async <T,>(
    path: string,
    init?: RequestInit,
  ) => {
    const method = init?.method ?? "GET";
    const body =
      typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, body });

    if (path === "/api/auth/mfa/step-up" && method === "POST") {
      if (body?.purpose === "legal_hold_change") holdMfaVerified = true;
      if (body?.purpose === "record_access_change") {
        if (!reviewDecisionMfaVerified) {
          reviewDecisionMfaVerified = true;
        } else {
          reviewFinalizeMfaVerified = true;
        }
      }
      return {
        status: "verified",
        expires_at: "2026-12-30T07:30:00Z",
      } as T;
    }
    if (path.startsWith("/api/companies/current/employees")) {
      return { employees: [], total: 0 } as T;
    }
    if (path.startsWith("/api/admin/data-governance/holds") && method === "GET") {
      const hold: LegalHoldRecord = {
        id: "hold-1",
        title: "Board Preservation Notice",
        authority_reference: "NCLT-2026-88",
        status: holdMfaVerified ? "active" : "draft",
        scope: "matter",
        data_class_ids: ["documents"],
        updated_at: "2026-12-22T10:00:00Z",
        activated_at: holdMfaVerified ? "2026-12-22T10:05:00Z" : null,
        released_at: null,
      };
      return { items: [hold], holds: [hold] } as T;
    }
    if (
      path === "/api/admin/data-governance/holds/hold-1/activate" &&
      method === "POST"
    ) {
      if (!holdMfaVerified) throw createMfaError("legal_hold_change");
      return {
        id: "hold-1",
        title: "Board Preservation Notice",
        authority_reference: "NCLT-2026-88",
        status: "active",
        scope: "matter",
        data_class_ids: ["documents"],
        updated_at: "2026-12-22T10:05:00Z",
        activated_at: "2026-12-22T10:05:00Z",
        released_at: null,
      } as T;
    }
    if (path === "/api/access-reviews" && method === "GET") {
      const campWire = {
        id: "camp-1",
        title: "Q4 Privileged Access Certification",
        reason: "Quarterly privileged certification",
        trigger: "scheduled",
        status: reviewFinalizeMfaVerified ? "finalized" : "open",
        version: 1,
        created_at: "2026-12-01T00:00:00Z",
        finalized_at: reviewFinalizeMfaVerified ? "2026-12-22T10:10:00Z" : null,
        snapshot: {
          target_type: "matter",
          target_title: "MAT-101 · Acme v. Beta",
          grants: [
            {
              id: "grant-1",
              subject_type: "membership",
              subject_label: "Rohan Verma",
              reason: null,
            },
          ],
        },
        decisions: reviewDecisionMfaVerified
          ? [
              {
                grant_id: "grant-1",
                decision: "revoke",
                reason: "Matter closed for this associate",
                created_at: "2026-12-22T10:06:00Z",
              },
            ]
          : [],
      };
      return { items: [campWire], campaigns: [campWire] } as T;
    }
    if (path === "/api/access-reviews/camp-1/decisions" && method === "POST") {
      if (!reviewDecisionMfaVerified) {
        throw createMfaError("record_access_change");
      }
      return {
        id: "camp-1",
        title: "Q4 Privileged Access Certification",
        reason: "Quarterly privileged certification",
        trigger: "scheduled",
        status: "open",
        version: 2,
        created_at: "2026-12-01T00:00:00Z",
        finalized_at: null,
        target_type: "matter",
        target_title: "MAT-101 · Acme v. Beta",
        grants: [],
        decisions: [],
      } as T;
    }
    if (path === "/api/access-reviews/camp-1/finalize" && method === "POST") {
      if (!reviewFinalizeMfaVerified) {
        throw createMfaError("record_access_change");
      }
      return {
        id: "camp-1",
        title: "Q4 Privileged Access Certification",
        reason: "Quarterly privileged certification",
        trigger: "scheduled",
        status: "finalized",
        version: 3,
        created_at: "2026-12-01T00:00:00Z",
        finalized_at: "2026-12-22T10:10:00Z",
        target_type: "matter",
        target_title: "MAT-101 · Acme v. Beta",
        grants: [],
        decisions: [],
      } as T;
    }
    return {} as T;
  };

  const repo = createWorkflowsSpacesAdminRepository(request);
  const tree = renderTree(
    wrap(
      <AdminGovernanceScreen
        repo={repo}
        request={request}
        capabilities={ADMIN_CAPABILITIES}
        actorRole="owner"
        actorMembershipId="mem-owner"
      />,
    ),
  );
  await tree.flush(6);

  const govTab = tree.findPressableByLabel(/Holds & Reviews/i);
  assert.ok(govTab);
  await tree.press(govTab);
  await tree.flush(8);

  // 1. Legal Hold activation triggers MfaStepUpSheet (legal_hold_change) -> verifies -> auto-retries!
  const activateBtn = tree.findPressableByLabel(/Approve & Activate Hold/i);
  assert.ok(activateBtn);
  await tree.press(activateBtn);
  await tree.flush(4);
  await tree.press("admin-hold-activate-confirm-confirm");
  await tree.flush(8);
  assert.ok(tree.queryByTestId("admin-mfa-step-up-sheet"));
  await tree.changeText("admin-mfa-step-up-sheet-code-input", "123456");
  await tree.press("admin-mfa-step-up-sheet-submit");
  await tree.flush(10);
  assert.equal(holdMfaVerified, true);
  assert.equal(
    calls.filter(
      (c) => c.path === "/api/admin/data-governance/holds/hold-1/activate",
    ).length,
    2,
    "Legal Hold activation must automatically retry after MFA step-up succeeds",
  );

  // 2. Access Review decision: short reason (<5 chars) shows inline error on ConfirmSheet!
  const revokeBtn = tree.findPressableByLabel(/Revoke/i);
  assert.ok(revokeBtn);
  await tree.press(revokeBtn);
  await tree.flush(4);
  const noteInput = tree
    .findAllByType("TextInput")
    .find((n: any) =>
      String(n.props?.placeholder ?? "").includes("retained or revoked"),
    );
  assert.ok(noteInput, "ConfirmSheet audit justification input must render");
  await tree.changeText(noteInput, "abc");
  await tree.press("admin-review-decision-confirm-confirm");
  await tree.flush(4);
  assert.ok(
    tree.queryByTestId("admin-review-decision-confirm-error"),
    "Short review reason (< 5 chars) must render inline error inside ConfirmSheet",
  );

  // Valid reason triggers MfaStepUpSheet (record_access_change) -> verifies -> auto-retries!
  const noteInput2 = tree
    .findAllByType("TextInput")
    .find((n: any) =>
      String(n.props?.placeholder ?? "").includes("retained or revoked"),
    );
  assert.ok(noteInput2);
  await tree.changeText(noteInput2, "Matter closed for this associate");
  await tree.press("admin-review-decision-confirm-confirm");
  await tree.flush(8);
  assert.ok(tree.queryByTestId("admin-mfa-step-up-sheet"));
  await tree.changeText("admin-mfa-step-up-sheet-code-input", "654321");
  await tree.press("admin-mfa-step-up-sheet-submit");
  await tree.flush(10);
  assert.equal(reviewDecisionMfaVerified, true);
  assert.equal(
    calls.filter((c) => c.path === "/api/access-reviews/camp-1/decisions")
      .length,
    2,
  );

  // 3. Finalize Access Review triggers MfaStepUpSheet (record_access_change) -> auto-retries!
  const finalizeBtn = tree.findPressableByLabel(/Finalize Campaign/i);
  assert.ok(finalizeBtn);
  await tree.press(finalizeBtn);
  await tree.flush(4);
  await tree.press("admin-review-finalize-confirm-confirm");
  await tree.flush(8);
  assert.ok(tree.queryByTestId("admin-mfa-step-up-sheet"));
  await tree.changeText("admin-mfa-step-up-sheet-code-input", "999888");
  await tree.press("admin-mfa-step-up-sheet-submit");
  await tree.flush(10);
  assert.equal(reviewFinalizeMfaVerified, true);
  assert.equal(
    calls.filter((c) => c.path === "/api/access-reviews/camp-1/finalize")
      .length,
    2,
  );

  tree.unmount();
});

test("BriefGuideAdminScreens: runEmployeeAction delivered:false shows error (not success), EditEmployeeSheet validates YYYY-MM-DD, OffboardEmployeeSheet preserves selection across parent rerenders, and TeamDetailSheet leader picker handles >12 employees + inline errors", async () => {
  rnMockControls.reset();
  const manyEmployees: AdminEmployeeRecord[] = Array.from(
    { length: 15 },
    (_, i) => ({
      company_id: "comp-1",
      membership_id: `mem-${i + 1}`,
      user_id: `u-${i + 1}`,
      email: `lawyer${i + 1}@firm.in`,
      full_name: `Advocate ${String(i + 1).padStart(2, "0")}`,
      role: i === 0 ? "owner" : "member",
      custom_role_id: null,
      custom_role_name: null,
      employment_status: "active",
      membership_active: true,
      user_active: true,
      department: "Litigation",
      designation: "Associate",
      mobile: null,
      employee_code: `EMP-${i + 1}`,
      manager_membership_id: null,
      manager_name: null,
      joined_on: "2024-01-15",
      last_login_at: null,
      setup_sent_at: null,
      setup_completed_at: null,
      password_reset_sent_at: null,
      force_password_change: false,
      created_at: "2024-01-15T00:00:00Z",
      updated_at: "2024-01-15T00:00:00Z",
      teams: [],
    }),
  );

  const team1: AdminTeamRecord = {
    id: "team-1",
    company_id: "comp-1",
    name: "Delhi Desk",
    slug: "delhi-desk",
    kind: "team",
    department: "Litigation",
    practice_area: "Commercial",
    description: null,
    is_active: true,
    leader_membership_id: null,
    leader_name: null,
    leader_email: null,
    member_count: 0,
    assigned_matter_count: 0,
    can_manage_team: true,
    can_manage_members: true,
    is_current_user_member: false,
    is_current_user_lead: false,
    members: [],
    created_at: "2024-01-01T00:00:00Z",
    updated_at: "2024-01-01T00:00:00Z",
  };

  let patchEmployeeCalls = 0;
  let failSetLeader = true;
  let failHealthStorage = false;
  const storageDef = deferred<unknown>();

  const request: AuthorizedRequest = async <T,>(
    path: string,
    init?: RequestInit,
  ) => {
    const method = init?.method ?? "GET";
    if (
      path.startsWith("/api/companies/current/employees") &&
      method === "GET"
    ) {
      return { employees: manyEmployees, total: manyEmployees.length } as T;
    }
    if (path.endsWith("/reset-password") && method === "POST") {
      return {
        delivered: false,
        delivery_error: "SMTP relay rejected recipient",
      } as T;
    }
    if (
      path.startsWith("/api/companies/current/employees/") &&
      method === "PATCH"
    ) {
      patchEmployeeCalls += 1;
      return manyEmployees[1] as T;
    }
    if (path === "/api/teams/") {
      return { teams: [team1], team_scoping_enabled: false } as T;
    }
    if (path === "/api/teams/team-1/detail") {
      return {
        team: team1,
        permissions: { can_manage_members: true },
        assigned_matters: [],
        activity: [],
      } as T;
    }
    if (path.startsWith("/api/teams/team-1/eligible-members")) {
      return {
        team_id: "team-1",
        members: manyEmployees.map((e) => ({
          membership_id: e.membership_id,
          user_id: e.user_id,
          full_name: e.full_name,
          email: e.email,
          department: e.department,
          designation: e.designation,
          role: e.role,
          is_already_member: false,
        })),
      } as T;
    }
    if (path === "/api/teams/team-1/leader" && method === "PUT") {
      if (failSetLeader) {
        failSetLeader = false;
        throw new MobileApiError("Leader assignment conflict", 409, "conflict");
      }
      return { ok: true } as T;
    }
    if (path === "/api/admin/storage-governance") {
      if (failHealthStorage) return storageDef.promise as Promise<T>;
      return {
        used_bytes: 1000,
        quota_bytes: 10000,
        state: "healthy",
        usage_by_matter: [],
      } as T;
    }
    if (path === "/api/admin/ai-token-governance") {
      return {
        firm_used_tokens: 100,
        firm_quota_tokens: 10000,
        firm_state: "healthy",
        top_users: [],
      } as T;
    }
    if (path === "/api/admin/tenant-ai-policy") {
      return {
        policy_version: 1,
        workspace_assistant_enabled: true,
        predictive_bench_strategy_enabled: true,
        zero_data_retention_required: false,
        assistant_retention_days: 30,
      } as T;
    }
    return {} as T;
  };

  const repo = createWorkflowsSpacesAdminRepository(request);
  const backRef = { current: null as (() => boolean) | null };
  const tree = renderTree(
    wrap(
      <AdminGovernanceScreen
        repo={repo}
        capabilities={ADMIN_CAPABILITIES}
        actorRole="owner"
        actorMembershipId="mem-1"
        backHandler={backRef}
      />,
    ),
  );
  await tree.flush(8);

  // 1. runEmployeeAction delivered:false -> shows inline error inside ConfirmSheet, NOT green success!
  const resetBtn = tree.findPressableByLabel(/Password Reset/i);
  assert.ok(resetBtn);
  await tree.press(resetBtn);
  await tree.flush(4);
  await tree.press("admin-emp-action-confirm-confirm");
  await tree.flush(6);
  assert.ok(
    tree.queryByTestId("admin-emp-action-confirm-error"),
    "delivered:false must display inline error inside ConfirmSheet",
  );
  assert.match(tree.textContent(), /SMTP relay rejected recipient/i);
  assert.doesNotMatch(tree.textContent(), /Password reset link sent/i);
  assert.equal(backRef.current?.(), true);
  await tree.flush(3);
  assert.equal(tree.queryByTestId("admin-emp-action-confirm"), null);

  // 2. EditEmployeeSheet rejects invalid calendar date like 2025-02-30
  await tree.press("admin-employee-edit-mem-2");
  await tree.flush(4);
  await tree.changeText("admin-edit-emp-joined", "2025-02-30");
  await tree.press("admin-edit-emp-save");
  await tree.flush(4);
  assert.equal(patchEmployeeCalls, 0);
  assert.match(tree.textContent(), /valid Joined On date in YYYY-MM-DD/i);
  await tree.press("admin-edit-emp-cancel");
  await tree.flush(3);

  // 3. OffboardEmployeeSheet preserves replacement selection across parent re-renders
  await tree.press("admin-employee-offboard-mem-2");
  await tree.flush(8);
  await tree.press("admin-offboard-replacement-mem-5");
  await tree.flush(2);
  tree.rerender(
    wrap(
      <AdminGovernanceScreen
        repo={repo}
        capabilities={[...ADMIN_CAPABILITIES]}
        actorRole="owner"
        actorMembershipId="mem-1"
        backHandler={backRef}
      />,
    ),
  );
  await tree.flush(4);
  assert.equal(
    tree.findByTestId("admin-offboard-replacement-mem-5").props
      .accessibilityState?.selected,
    true,
    "Parent re-render must NOT reset replacementId in OffboardEmployeeSheet",
  );
  assert.ok(tree.queryByTestId("admin-offboard-emp-cancel"));
  await tree.press("admin-offboard-emp-cancel");
  await tree.flush(3);

  // 4. TeamDetailSheet inline leader picker reaches 15th employee (>12 cap) & surfaces inline mutation errors
  const teamsTab = tree.findPressableByLabel(/Teams/i);
  assert.ok(teamsTab);
  await tree.press(teamsTab);
  await tree.flush(8);
  await tree.press("admin-team-view-team-1");
  await tree.flush(8);
  await tree.press("admin-team-tab-members");
  await tree.flush(8);
  await tree.press("admin-team-leader-picker-trigger");
  await tree.flush(8);
  assert.ok(
    tree.queryByTestId("admin-team-leader-picker-option-mem-15"),
    "Inline leader picker must expose employees beyond the old 12-item cap",
  );
  await tree.press("admin-team-leader-picker-option-mem-15");
  await tree.flush(4);
  await tree.press("admin-team-save-leader-btn");
  await tree.flush(6);
  assert.ok(
    tree.queryByTestId("admin-team-detail-error"),
    "TeamDetailSheet mutation failures must render inline inside the sheet",
  );
  assert.equal(backRef.current?.(), true);
  await tree.flush(4);

  // 5. Firm Health RefreshControl reflects loading state instead of hardcoded false
  failHealthStorage = true;
  const healthTab = tree.findPressableByLabel(/Firm Health/i);
  assert.ok(healthTab);
  await tree.press(healthTab);
  await tree.flush(3);
  const healthScroll = tree
    .findAllByType("ScrollView")
    .find((sv: any) => Boolean(sv.props?.refreshControl));
  assert.ok(healthScroll, "Firm Health ScrollView must define refreshControl");
  assert.equal(
    healthScroll.props.refreshControl.props.refreshing,
    true,
    "Firm Health RefreshControl must reflect active loading state",
  );
  storageDef.resolve({
    used_bytes: 1000,
    quota_bytes: 10000,
    state: "healthy",
    usage_by_matter: [],
  });
  await tree.flush(6);
  const healthScrollReady = tree
    .findAllByType("ScrollView")
    .find((sv: any) => Boolean(sv.props?.refreshControl));
  assert.equal(healthScrollReady?.props?.refreshControl?.props?.refreshing, false);
  tree.unmount();
});

test("BriefGuideAdminScreens: ProductGuideScreen route map orders specific routes before prefixes, handles Android vs iOS billing, and wires core tabs; BriefAnalyzerScreen resets court & forum on matter switch/clear", async () => {
  rnMockControls.reset();

  assert.equal(
    mapGuideHrefToDestination("/app/statutes/point-in-time"),
    "pit-statutes",
  );
  assert.equal(mapGuideHrefToDestination("/app/statutes"), "statutes");
  assert.equal(
    mapGuideHrefToDestination("/app/courts/litigation-analytics"),
    "litigation-analytics",
  );
  assert.equal(mapGuideHrefToDestination("/app/courts"), "courts");
  assert.equal(
    mapGuideHrefToDestination("/app/litigation-search"),
    "litigant-lookup",
  );
  assert.equal(mapGuideHrefToDestination("/app/mailbox"), "inbox");
  assert.equal(mapGuideHrefToDestination("/app/guide"), "product-guide");

  rnMockControls.setPlatformOS("android");
  assert.equal(
    mapGuideHrefToDestination("/app/admin/billing"),
    "billing-checkout",
  );
  rnMockControls.setPlatformOS("ios");
  assert.equal(mapGuideHrefToDestination("/app/admin/billing"), "account");

  assert.equal(mapGuideHrefToCoreTab("/app/today"), "today");
  assert.equal(mapGuideHrefToCoreTab("/app/matters"), "matters");
  assert.equal(mapGuideHrefToCoreTab("/app/hearings"), "hearings");
  assert.equal(mapGuideHrefToCoreTab("/app/calendar"), "calendar");

  const openedTabs: string[] = [];
  const guideRepo = {
    productGuideCatalog: async () => ({
      display_version: "2.0",
      sections: [],
    }),
    searchProductGuide: async (q: string) => ({
      query: q,
      results: [
        {
          kind: "command" as const,
          id: "cmd-hearings",
          title: "Open Hearings Tab",
          summary: "Jump straight to Hearings",
          href: "/app/hearings",
        },
      ],
      suggested_queries: [],
      permission_message: null,
    }),
  };
  const guideTree = renderTree(
    wrap(
      <ProductGuideScreen
        repo={guideRepo as any}
        onNavigate={() => {}}
        onOpenTab={(t) => openedTabs.push(t)}
      />,
    ),
  );
  await guideTree.flush(6);
  const guideInput = guideTree.findAllByType("TextInput")[0];
  await guideTree.changeText(guideInput, "hearings");
  await guideTree.flush(2);
  guideTree.findAllByType("TextInput")[0].props.onSubmitEditing?.();
  await guideTree.flush(8);
  await guideTree.press("product-guide-result-cmd-hearings");
  await guideTree.flush(2);
  assert.deepEqual(openedTabs, ["hearings"]);
  guideTree.unmount();

  const api = createMockMobileApi();
  const baseMatter = (await api.repository.matters("", null)).matters[0];
  const repoWithTwoMatters = {
    ...api.repository,
    matters: async () => ({
      matters: [
        {
          ...baseMatter,
          id: "mat-a",
          matter_code: "MAT-A",
          title: "Matter Alpha",
          court_name: "Delhi High Court",
        },
        {
          ...baseMatter,
          id: "mat-b",
          matter_code: "MAT-B",
          title: "Matter Beta",
          court_name: "Bombay High Court",
        },
      ],
      next_cursor: null,
      count: 2,
    }),
  };
  const briefTree = renderTree(
    wrap(
      <BriefAnalyzerScreen
        repo={api.workflowsAdmin}
        repository={repoWithTwoMatters}
        parity={api.parity}
      />,
    ),
  );
  await briefTree.flush(6);

  await briefTree.press("brief-matter-trigger");
  await briefTree.flush(6);
  await briefTree.press("brief-matter-picker-option-mat-a");
  await briefTree.flush(6);
  assert.equal(
    briefTree.findAllByType("TextInput")[1].props.value,
    "Delhi High Court",
  );

  await briefTree.press("brief-matter-trigger");
  await briefTree.flush(6);
  await briefTree.press("brief-matter-picker-option-mat-b");
  await briefTree.flush(6);
  assert.equal(
    briefTree.findAllByType("TextInput")[1].props.value,
    "Bombay High Court",
  );

  await briefTree.press("brief-matter-clear");
  await briefTree.flush(4);
  assert.equal(briefTree.findAllByType("TextInput")[1].props.value, "");
  briefTree.unmount();
});

// =========================================================================
// 6. StatutesAnalyticsScreens
// =========================================================================

test("StatutesAnalyticsScreens: debounces queries (no per-keystroke fetch), surfaces active courtFilter on judges & counsel tabs, and assigns distinct NativeDatePicker testIDs", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  let circularFetches = 0;
  let judgeFetches = 0;

  const legalIntel = {
    ...api.legalIntel,
    listCirculars: async (
      params?: { regulatorCode?: string; query?: string; legalStatus?: string },
      signal?: AbortSignal,
    ) => {
      circularFetches += 1;
      return api.legalIntel.listCirculars(params, signal);
    },
    judgeAnalytics: async (
      params?: { judgeName?: string; courtName?: string },
      signal?: AbortSignal,
    ) => {
      judgeFetches += 1;
      return api.legalIntel.judgeAnalytics(params, signal);
    },
  };

  const pitTree = renderTree(
    wrap(<PointInTimeStatutesScreen repo={legalIntel} />),
  );
  await pitTree.flush(8);
  assert.ok(pitTree.queryByTestId("pit-as-of-date-picker"));
  assert.ok(pitTree.queryByTestId("pit-compare-to-date-picker"));

  const circularsTab = pitTree.findPressableByLabel(/Circulars/i);
  assert.ok(circularsTab);
  await pitTree.press(circularsTab);
  await pitTree.flush(6);
  const beforeTyping = circularFetches;
  const searchInput = pitTree.findAllByType("TextInput")[0];
  await pitTree.changeText(searchInput, "R");
  await pitTree.changeText(searchInput, "RB");
  await pitTree.changeText(searchInput, "RBI");
  assert.equal(
    circularFetches,
    beforeTyping,
    "Circular query must be debounced and not fetch on every keystroke",
  );
  await sleep(340);
  await pitTree.flush(6);
  assert.equal(circularFetches, beforeTyping + 1);
  pitTree.unmount();

  const anaTree = renderTree(
    wrap(<LitigationAnalyticsScreen repo={legalIntel} />),
  );
  await anaTree.flush(8);

  const motionsTab = anaTree.findPressableByLabel(/Motions/i);
  assert.ok(motionsTab);
  await anaTree.press(motionsTab);
  await anaTree.flush(6);
  await anaTree.changeText(
    anaTree.findAllByType("TextInput")[0],
    "Delhi High Court",
  );
  await sleep(340);
  await anaTree.flush(6);

  const judgesTab = anaTree.findPressableByLabel(/Judges/i);
  assert.ok(judgesTab);
  await anaTree.press(judgesTab);
  await anaTree.flush(6);
  assert.ok(
    anaTree.queryByTestId("analytics-active-court-filter"),
    "Active court filter must remain visible on Judges tab",
  );

  const judgesBefore = judgeFetches;
  const judgeInput = anaTree.findAllByType("TextInput")[0];
  await anaTree.changeText(judgeInput, "J");
  await anaTree.changeText(judgeInput, "Ju");
  await anaTree.changeText(judgeInput, "Justice");
  assert.equal(judgeFetches, judgesBefore);
  await sleep(340);
  await anaTree.flush(6);
  assert.equal(judgeFetches, judgesBefore + 1);

  await anaTree.press("analytics-tab-counsel");
  await anaTree.flush(6);
  assert.ok(
    anaTree.queryByTestId("analytics-active-court-filter"),
    "Active court filter must remain visible on Counsel tab",
  );
  await anaTree.press("analytics-clear-court-filter");
  await anaTree.flush(4);
  assert.equal(anaTree.queryByTestId("analytics-active-court-filter"), null);
  anaTree.unmount();
});

// =========================================================================
// 7. Defensive Branch Coverage: ResearchScreen, CourtIntelScreens,
//    BriefGuideAdminScreens (Errors, Confirm Cancel/Retry, Validation,
//    Capability Gating, Filters, Drill-Downs, MFA Step-Up)
// =========================================================================

function makeStatusError(status: number, message: string): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

function exactPressable(tree: ReturnType<typeof renderTree>, exact: string) {
  const target = exact.trim().toLowerCase();
  return (
    tree.findAll(
      (n: any) =>
        typeof n.props?.onPress === "function" &&
        !n.props?.disabled &&
        tree.textContent(n).trim().toLowerCase() === target,
    )[0] ?? null
  );
}

test("ResearchScreen: search auto-mode/filters/errors/pagination, authority judgment reader + Shepard citator stack, bare acts verification gate, court profile, and AI answers", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  let searchAttempt = 0;
  let failAuthDoc = true;
  let failStatutesList = true;
  let failStatuteSecs = true;
  let failCourtsList = true;
  let failCourtProfile = true;
  let failAnswersList = true;
  let failCreateAnswer = true;
  let failRefreshAnswer = true;

  const authPages = Array.from({ length: 22 }, (_, i) => ({
    page_number: i + 1,
    text: `Judgment page ${i + 1} legal reasoning text.`,
  }));

  const statuteSecs = Array.from({ length: 65 }, (_, i) => ({
    id: `sec-${i + 1}`,
    section_number: String(i + 1),
    section_label: i === 0 ? "Short title and commencement" : i === 1 ? "Quarantined provision" : `Section heading ${i + 1}`,
    legal_status: i === 1 ? "amended" : "in_force",
    verification_status: i === 1 ? "quarantined" : "verified",
  }));

  const courtJudges = Array.from({ length: 32 }, (_, i) => ({
    id: `j-${i + 1}`,
    display_name: `Hon'ble Justice Judge ${i + 1}`,
    is_active: i < 30,
    current_position: i === 0 ? "Chief Justice" : "Judge",
    mapped_authority_count: i === 0 ? 1 : i === 1 ? 3 : 0,
  }));

  const richAnswer = {
    id: "ans-rich-1",
    query: "Limitation period for Section 34 arbitration challenge?",
    status: "completed",
    created_at: "2026-12-20T09:00:00Z",
    law_checked_as_of: "2026-12-19",
    disclaimer: "Verify against primary Gazette sources.",
    facts_insufficient: true,
    message: "Partial corpus coverage for state amendments.",
    short_answer: {
      text: "Three months plus 30 days condonable outer cap.",
      unsupported: true,
    },
    key_points: [
      { text: "Section 34(3) strictly excludes Section 5 Limitation Act.", unsupported: false },
    ],
    sections: [
      {
        heading: "Statutory Limitation Scheme",
        paragraphs: [{ text: "Award receipt starts the limitation clock.", unsupported: false }],
        steps: [{ text: "Verify signed copy delivery date.", unsupported: false }],
        timeline: [
          {
            period: "3 months",
            starts: "Receipt of signed award",
            detail: { text: "Standard filing window under s.34(3).", unsupported: false },
          },
        ],
      },
    ],
    missing_facts: ["Exact date signed arbitral award was received by party"],
    assumptions: ["Domestic commercial arbitration seated in India"],
    coverage_gaps: ["2026 High Court practice directions pending indexing"],
    suggestions: ["Does Section 14 Limitation Act apply to Section 34 petitions?"],
    authorities: [
      {
        kind: "judgment",
        source_id: "auth-1",
        source_number: 1,
        title: "Union of India v. Popular Construction Co.",
        disposition: "supporting",
        citation: "(2001) 8 SCC 470",
        court: "Supreme Court of India",
        decision_date: "2001-10-05",
        repealed: true,
        adverse_count: 2,
        worst_treatment: "distinguished",
        proposition: "Section 5 Limitation Act is excluded by s.34(3) proviso.",
        relevance: null,
        passage: "The words 'but not thereafter' constitute an express exclusion.",
        paragraph: "12",
        passage_verified: true,
      },
      {
        kind: "statute",
        source_id: null,
        source_number: 2,
        title: "Arbitration and Conciliation Act, 1996 s.34",
        disposition: "contrary",
        citation: "Act 26 of 1996",
        court: null,
        decision_date: null,
        repealed: false,
        adverse_count: 0,
        worst_treatment: null,
        proposition: null,
        relevance: "Governing statutory text",
        passage: "An application for setting aside may not be made after three months.",
        paragraph: null,
        passage_verified: false,
      },
    ],
  };

  const repo: AiResearchRepository = {
    ...api.aiResearch,
    searchAuthorities: async (params) => {
      searchAttempt += 1;
      if (params.offset && params.offset > 0) {
        return {
          total: 2,
          coverage_notice: "Indexed SC/HC corpus",
          scope_summary: null,
          results: [
            {
              authority_document_id: "auth-2",
              court_name: "High Court of Delhi",
              signal_color: "green",
              signal_label: "Positive",
              title: "Delhi Metro v. DAMEPL",
              neutral_citation: "2024 INSC 292",
              case_reference: "Curative Petition 108/2022",
              decision_date: "2024-04-10",
              snippet: "Patent illegality review scope.",
              summary: null,
            },
          ],
        } as any;
      }
      if (searchAttempt === 1) {
        throw makeStatusError(500, "Search cluster error");
      }
      if (searchAttempt === 2) {
        return { total: 0, coverage_notice: null, scope_summary: null, results: [] } as any;
      }
      return {
        total: 2,
        coverage_notice: "Verified Supreme Court & High Court index",
        scope_summary: null,
        results: [
          {
            authority_document_id: "auth-1",
            court_name: "Supreme Court of India",
            signal_color: "orange",
            signal_label: "Mixed / Caution",
            title: "Kesavananda Bharati v. State of Kerala",
            neutral_citation: "AIR 1973 SC 1461",
            case_reference: "WP (C) 135/1970",
            decision_date: "1973-04-24",
            snippet: "Basic structure doctrine.",
            summary: null,
          },
        ],
      } as any;
    },
    authorityDocument: async (id) => {
      if (id === "auth-1" && failAuthDoc) {
        failAuthDoc = false;
        throw makeStatusError(500, "Judgment blob unavailable");
      }
      if (id === "auth-2") {
        return {
          id: "auth-2",
          title: "Minerva Mills Ltd. v. Union of India",
          court_name: "Supreme Court of India",
          forum_level: "supreme_court",
          neutral_citation: "AIR 1980 SC 1789",
          case_reference: "WP 356/1977",
          decision_date: "1980-07-31",
          text_quality_warning: null,
          judges: [],
          bench_name: "Constitution Bench",
          summary: null,
          sections_cited: [],
          pages: [],
          text_withheld_reason: "Full text archived externally.",
        } as any;
      }
      return {
        id: "auth-1",
        title: "Kesavananda Bharati v. State of Kerala",
        court_name: "Supreme Court of India",
        forum_level: "supreme_court",
        neutral_citation: "AIR 1973 SC 1461",
        case_reference: "WP (C) 135/1970",
        decision_date: "1973-04-24",
        text_quality_warning: "OCR line breaks normalized on legacy pages.",
        judges: ["Chief Justice Sikri", "Justice Khanna"],
        bench_name: null,
        summary: "Parliament cannot alter the basic structure of the Constitution.",
        sections_cited: ["Article 368", "Article 13"],
        pages: authPages,
        text_withheld_reason: null,
      } as any;
    },
    authorityTreatments: async (id) => {
      if (id === "auth-2") throw makeStatusError(404, "No treatment graph");
      return {
        signal_color: "orange",
        signal_label: "Mixed treatment",
        total_incoming: 2,
        is_mixed: true,
        present_colors: ["green", "red"],
        buckets: [
          {
            treatment: "followed",
            signal_color: "green",
            count: 2,
            samples: [
              {
                citing_authority_document_id: "auth-2",
                citing_title: "Minerva Mills Ltd. v. Union of India",
                citation_text: "AIR 1980 SC 1789",
                citing_court_name: "Supreme Court of India",
                citing_bench_strength: 5,
                citing_decision_date: "1980-07-31",
                paragraph_ref: "17",
                evidence_text: "Reaffirmed basic structure limitation.",
              },
            ],
          },
        ],
        proposition_treatments: [
          {
            signal_color: "green",
            signal_label: "Affirmed",
            proposition_text: "Judicial review is part of the basic structure.",
            paragraph_ref: "1426",
            citing_count: 1,
          },
        ],
        statutory_treatments: [
          {
            signal_color: "red",
            signal_label: "Struck down",
            statute_name: "Constitution (25th Amendment) Act",
            section_number: "3",
            statutory_outcome: "invalidated",
          },
        ],
      } as any;
    },
    listStatutes: async () => {
      if (failStatutesList) {
        failStatutesList = false;
        throw makeStatusError(500, "Statutes offline");
      }
      return {
        statutes: [
          {
            id: "st-1",
            short_name: "Contract Act",
            long_name: "Indian Contract Act, 1872",
            legal_status: "in_force",
            enacted_year: 1872,
            section_count: 65,
          },
        ],
      } as any;
    },
    statuteSections: async () => {
      if (failStatuteSecs) {
        failStatuteSecs = false;
        throw makeStatusError(500, "Sections offline");
      }
      return {
        short_name: "Contract Act",
        long_name: "Indian Contract Act, 1872",
        sections: statuteSecs,
      } as any;
    },
    statuteSectionDetail: async (_id, secNo) => {
      if (secNo === "2") {
        return {
          statute_short_name: "Contract Act",
          statute_long_name: "Indian Contract Act, 1872",
          section_number: "2",
          section_label: "Quarantined provision",
          legal_status: "amended",
          verification_status: "quarantined",
          is_provisional: false,
          section_text: "Should never be rendered",
          quarantine_reason: "Pending Gazette reconciliation for 2026 amendment.",
          editorial_notes: null,
          source_publisher: null,
          issuing_body: null,
          effective_from: null,
          effective_to: null,
          source_reference: null,
          section_url: "javascript:alert(1)",
        } as any;
      }
      return {
        statute_short_name: "Contract Act",
        statute_long_name: "Indian Contract Act, 1872",
        section_number: "1",
        section_label: "Short title and commencement",
        legal_status: "in_force",
        verification_status: "verified",
        is_provisional: true,
        section_text: "This Act may be called the Indian Contract Act, 1872.",
        quarantine_reason: null,
        editorial_notes: "Checked against India Code consolidated text.",
        source_publisher: "Legislative Department",
        issuing_body: "Parliament of India",
        effective_from: "1872-09-01",
        effective_to: null,
        source_reference: "Act No. 9 of 1872",
        section_url: "https://www.indiacode.gov.in/handle/123456789/2187",
      } as any;
    },
    listCourts: async (forum) => {
      if (failCourtsList) {
        failCourtsList = false;
        throw makeStatusError(500, "Courts offline");
      }
      if (forum === "tribunal") return [] as any;
      return [
        {
          id: "ct-1",
          name: "Supreme Court of India",
          forum_level: "supreme_court",
          jurisdiction: "National",
          seat_city: "New Delhi",
        },
      ] as any;
    },
    courtProfile: async () => {
      if (failCourtProfile) {
        failCourtProfile = false;
        throw makeStatusError(500, "Court profile failed");
      }
      return {
        court: {
          id: "ct-1",
          name: "Supreme Court of India",
          forum_level: "supreme_court",
          jurisdiction: "National",
          seat_city: "New Delhi",
        },
        portfolio_matter_count: 4,
        authority_document_count: 1200,
        recent_authorities: [
          {
            id: "auth-2",
            title: "Minerva Mills Ltd. v. Union of India",
            neutral_citation: "AIR 1980 SC 1789",
            decision_date: "1980-07-31",
          },
        ],
        judges: courtJudges,
      } as any;
    },
    listResearchAnswers: async () => {
      if (failAnswersList) {
        failAnswersList = false;
        throw makeStatusError(500, "Answers feed offline");
      }
      return [
        {
          id: "ans-rich-1",
          query: richAnswer.query,
          status: "completed",
          created_at: richAnswer.created_at,
        },
      ] as any;
    },
    createResearchAnswer: async () => {
      if (failCreateAnswer) {
        failCreateAnswer = false;
        throw makeStatusError(422, "Query exceeds workspace token policy");
      }
      return richAnswer as any;
    },
    getResearchAnswer: async () => {
      if (failRefreshAnswer) {
        failRefreshAnswer = false;
        throw makeStatusError(500, "Answer refresh failed");
      }
      return richAnswer as any;
    },
  };

  // 1. Read-only Answers tab (no ai:generate) -> error -> retry -> empty banner
  let roAnsFail = true;
  const roTree = renderTree(
    wrap(
      <ResearchScreen
        repo={{
          ...repo,
          listResearchAnswers: async () => {
            if (roAnsFail) {
              roAnsFail = false;
              throw makeStatusError(500, "Answers down");
            }
            return [] as any;
          },
        }}
        capabilities={[]}
        initialTab="answers"
      />,
    ),
  );
  await roTree.flush(6);
  assert.match(roTree.textContent(), /AI research synthesis requires AI access/);
  assert.match(roTree.textContent(), /usable response|Try loading again/i);
  await roTree.press(roTree.findPressableByLabel(/Retry/i)!);
  await roTree.flush(6);
  assert.match(roTree.textContent(), /No research memos yet/);
  roTree.unmount();

  // 2. Full writable ResearchScreen across all 4 tabs & nested sub-views
  const backRef = { current: null as (() => boolean) | null };
  const tree = renderTree(
    wrap(
      <ResearchScreen
        repo={repo}
        capabilities={[...FULL_CAPABILITIES, "ai:generate"]}
        backHandler={backRef}
      />,
    ),
  );
  await tree.flush(6);
  assert.match(tree.textContent(), /Search verified judgments/);

  // Auto-detected citation mode + pin as keyword + filter drawer + reset
  await tree.changeText("research-search-input", "AIR 1973 SC 1461");
  await tree.flush(3);
  assert.ok(tree.queryByTestId("research-auto-mode-hint"));
  await tree.press("research-auto-mode-use-keyword");
  await tree.flush(3);
  assert.ok(tree.queryByTestId("research-filters-reset"));

  await tree.press("research-filters-toggle");
  await tree.flush(2);
  assert.ok(tree.queryByTestId("research-filters-drawer"));
  await tree.press(exactPressable(tree, "Supreme Court")!);
  await tree.press(exactPressable(tree, "Judgments")!);
  await tree.flush(2);
  await tree.press("research-filters-reset");
  await tree.flush(2);

  // Search error -> Retry (empty) -> Submit (results + load more)
  const searchBar = tree.findByTestId("research-search-input");
  searchBar.props.onSubmitEditing?.();
  await tree.flush(6);
  assert.match(tree.textContent(), /usable response|Try loading again/i);

  await tree.press(tree.findPressableByLabel(/Retry/i)!);
  await tree.flush(6);
  assert.match(tree.textContent(), /No matching authorities/);

  await tree.changeText("research-search-input", "basic structure");
  tree.findByTestId("research-search-input").props.onSubmitEditing?.();
  await tree.flush(6);
  assert.match(tree.textContent(), /Kesavananda Bharati/);
  assert.ok(tree.queryByTestId("research-load-more"));
  await tree.press("research-load-more");
  await tree.flush(6);
  assert.match(tree.textContent(), /Delhi Metro v\. DAMEPL/);

  // Open Authority Judgment Reader -> load error -> Retry -> citator + pages pagination + stack push depth 2
  await tree.press("authority-result-auth-1");
  await tree.flush(6);
  assert.match(tree.textContent(), /usable response|Try loading again/i);
  await tree.press(tree.findPressableByLabel(/Retry/i)!);
  await tree.flush(6);
  assert.match(tree.textContent(), /OCR line breaks normalized/);
  assert.match(tree.textContent(), /Judicial review is part of the basic structure/);
  assert.match(tree.textContent(), /Constitution \(25th Amendment\) Act/);
  await tree.press(tree.findPressableByLabel(/Show 2 more pages/i)!);
  await tree.flush(3);
  assert.match(tree.textContent(), /Judgment page 22/);

  await tree.press("citing-authority-auth-2");
  await tree.flush(6);
  assert.ok(tree.queryByTestId("research-authority-depth"));
  assert.match(tree.textContent(), /Back to previous authority/);
  assert.match(tree.textContent(), /Full text archived externally/);
  assert.match(tree.textContent(), /Constitution Bench/);

  assert.equal(backRef.current?.(), true);
  await tree.flush(4);
  await tree.press("research-authority-back");
  await tree.flush(4);
  await tree.press("research-search-clear");
  await tree.flush(3);
  assert.match(tree.textContent(), /Search verified judgments/);

  // Bare Acts tab: list error -> Retry -> filter empty -> open statute error -> retry -> 65 sections pagination -> verified & quarantined section readers
  await tree.press("research-tab-statutes");
  await tree.flush(6);
  assert.match(tree.textContent(), /usable response|Try loading again/i);
  await tree.press(tree.findPressableByLabel(/Retry/i)!);
  await tree.flush(6);
  assert.match(tree.textContent(), /Indian Contract Act, 1872/);

  await tree.press("research-statute-card-st-1");
  await tree.flush(6);
  assert.match(tree.textContent(), /usable response|Try loading again/i);
  await tree.press("research-statute-card-st-1");
  await tree.flush(6);
  await tree.press(tree.findPressableByLabel(/Show 5 more sections/i)!);
  await tree.flush(3);

  // Open verified provisional section with official https URL
  await tree.press(tree.findPressableByLabel(/Short title and commencement/i)!);
  await tree.flush(6);
  assert.match(tree.textContent(), /Provisional statutory record/);
  assert.match(tree.textContent(), /Checked against India Code/);
  await tree.press(tree.findPressableByLabel(/Open official publication/i)!);
  assert.ok(
    rnMockControls.linkingCalls.some(
      (url) => url === "https://www.indiacode.gov.in/handle/123456789/2187",
    ),
  );

  assert.equal(backRef.current?.(), true);
  await tree.flush(4);

  // Open quarantined section: text withheld & javascript: URL omitted
  await tree.press(tree.findPressableByLabel(/Quarantined provision/i)!);
  await tree.flush(6);
  assert.match(tree.textContent(), /Statutory text withheld pending verification/);
  assert.match(tree.textContent(), /Pending Gazette reconciliation/);
  assert.doesNotMatch(tree.textContent(), /Should never be rendered/);
  assert.equal(tree.findPressableByLabel(/Open official publication/i), null);

  assert.equal(backRef.current?.(), true);
  await tree.flush(3);
  assert.equal(backRef.current?.(), true);
  await tree.flush(3);

  // Courts tab: error -> Retry -> Tribunals empty -> All -> profile error -> retry -> recent authority + 32 judges pagination
  await tree.press("research-tab-courts");
  await tree.flush(6);
  assert.match(tree.textContent(), /usable response|Try loading again/i);
  await tree.press(tree.findPressableByLabel(/Retry/i)!);
  await tree.flush(6);

  await tree.press(exactPressable(tree, "Tribunals")!);
  await tree.flush(6);
  assert.match(tree.textContent(), /No courts listed/);

  await tree.press(exactPressable(tree, "All")!);
  await tree.flush(6);
  await tree.press("research-court-card-ct-1");
  await tree.flush(6);
  assert.match(tree.textContent(), /usable response|Try loading again/i);
  await tree.press("research-court-card-ct-1");
  await tree.flush(6);
  assert.match(tree.textContent(), /Hon'ble Justice Judge 1/);
  await tree.press(tree.findPressableByLabel(/Show 2 more judges/i)!);
  await tree.flush(3);
  assert.match(tree.textContent(), /Hon'ble Justice Judge 32/);

  // Jump from court recent authority into judgment reader and back
  await tree.press(tree.findPressableByLabel(/Minerva Mills/i)!);
  await tree.flush(6);
  assert.ok(tree.queryByTestId("research-authority-detail"));
  assert.equal(backRef.current?.(), true);
  await tree.flush(4);
  assert.equal(backRef.current?.(), true);
  await tree.flush(4);

  // Answers tab: list error -> retry -> submit answer error -> success -> rich memo detail -> refresh error/retry -> suggestion chip
  await tree.press("research-tab-answers");
  await tree.flush(6);
  assert.match(tree.textContent(), /usable response|Try loading again/i);
  await tree.press(tree.findPressableByLabel(/Retry/i)!);
  await tree.flush(6);

  const ansInput = tree.findAllByType("TextInput")[0];
  await tree.changeText(ansInput, "What is the limitation period under Section 34?");
  await tree.press(tree.findPressableByLabel(/Generate grounded answer/i)!);
  await tree.flush(4);
  assert.match(tree.textContent(), /Query exceeds workspace token policy/);

  await tree.press(tree.findPressableByLabel(/Generate grounded answer/i)!);
  await tree.flush(6);
  assert.ok(tree.queryByTestId("research-answer-detail"));
  assert.match(tree.textContent(), /Additional facts needed/);
  assert.match(tree.textContent(), /Citation pending — verify primary source/);
  assert.match(tree.textContent(), /Procedural steps/);
  assert.match(tree.textContent(), /Limitation \/ Timeline/);
  assert.match(tree.textContent(), /Corpus coverage notes/);
  assert.match(tree.textContent(), /Verified passage/);
  assert.match(tree.textContent(), /Unverified excerpt/);

  // RefreshControl on activeAnswer -> error then retry
  const detailScroll = tree.findByTestId("research-answer-detail");
  detailScroll.props.refreshControl?.props?.onRefresh?.();
  await tree.flush(6);
  assert.ok(tree.queryByTestId("research-answer-detail-error"));
  await tree.press(tree.findPressableByLabel(/Retry/i)!);
  await tree.flush(6);

  // Clicking judgment authority inside memo opens reader; pop back and press suggestion chip
  await tree.press(tree.findPressableByLabel(/Popular Construction/i)!);
  await tree.flush(6);
  assert.ok(tree.queryByTestId("research-authority-detail"));
  assert.equal(backRef.current?.(), true);
  await tree.flush(4);

  await tree.press(tree.findPressableByLabel(/Does Section 14 Limitation Act/i)!);
  await tree.flush(4);
  assert.equal(tree.queryByTestId("research-answer-detail"), null);
  tree.unmount();
});

test("CourtIntelScreens: OutsideCounselDirectorySheet full CRUD/assign/error/read-only + TodayActiveAlertsBanner + ActiveAlertsScreen errors/pagination/mute/party-rules", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  // 1. OutsideCounselDirectorySheet with matterId (search error/retry, add validation/error/assign-retry, edit, deactivate cancel/error/success, activate, external import error/success)
  let failDirSearch = true;
  let failCreateOc = true;
  let failAssignOc = true;
  let failUpdateOc = true;
  let failImportExt = true;
  let importedCalls = 0;

  const dirData = {
    external_source_note: "Curated public advocate directory — verify credentials before engagement.",
    external_directory_url: "https://lawrato.com/advocates",
    workspace_results: [
      {
        id: "w-1",
        name: "Senior Adv. R. Venkat",
        firm_name: "Venkat Chambers",
        status: "active",
        primary_contact_name: "R. Venkat",
        email: "venkat@chambers.in",
        phone: "+91 98100 00001",
        city: "New Delhi",
        practice_areas: ["Constitutional", "Arbitration"],
        courts: ["Supreme Court of India"],
      },
      {
        id: "w-2",
        name: "Dormant Associates",
        firm_name: "Dormant LLP",
        status: "inactive",
        primary_contact_name: null,
        email: null,
        phone: null,
        city: "Mumbai",
        practice_areas: [],
        courts: [],
      },
    ],
    external_suggestions: [
      {
        directory_id: "ext-1",
        name: "Adv. Meenakshi Rao",
        firm_name: "Rao Legal",
        city: "Bengaluru",
        state: "Karnataka",
        courts: ["Karnataka High Court"],
        practice_areas: ["IP"],
        contact_email: "mrao@raolegal.in",
        contact_phone: "+91 98450 00002",
        experience_summary: "18 years in patent and commercial litigation.",
        source_name: "LawRato",
        source_url: "https://lawrato.com/advocate/mrao",
        already_in_workspace: true,
      },
    ],
  };

  const ocDec22: Dec22ParityRepository = {
    ...api.dec22Parity,
    searchOutsideCounselDirectory: async () => {
      if (failDirSearch) {
        failDirSearch = false;
        throw makeStatusError(500, "Directory unavailable");
      }
      return dirData as any;
    },
    importAndAssignOutsideCounsel: async (payload) => {
      if (failImportExt) {
        failImportExt = false;
        throw makeStatusError(409, "External counsel already queued");
      }
      return { id: "imp-1", name: payload.name, assigned_to_matter: Boolean(payload.matter_id) } as any;
    },
  };

  const ocContracts: ContractsIpOpsRepository = {
    ...api.contractsIp,
    createOutsideCounsel: async (payload) => {
      if (failCreateOc) {
        failCreateOc = false;
        throw makeStatusError(422, "Duplicate counsel profile");
      }
      return { id: "w-new", name: payload.name } as any;
    },
    updateOutsideCounsel: async (id, patch) => {
      if (failUpdateOc) {
        failUpdateOc = false;
        throw makeStatusError(409, "Counsel update conflict");
      }
      return { id, ...patch } as any;
    },
    assignOutsideCounsel: async () => {
      if (failAssignOc) {
        failAssignOc = false;
        throw makeStatusError(409, "Matter assignment busy");
      }
      return { id: "asg-1" } as any;
    },
  };

  const ocTree = renderTree(
    wrap(
      <OutsideCounselDirectorySheet
        visible
        dec22={ocDec22}
        contractsIp={ocContracts}
        parity={api.parity}
        matterId={TEST_MATTER_ID}
        canManage
        onClose={() => {}}
        onImported={() => {
          importedCalls += 1;
        }}
      />,
    ),
  );
  await ocTree.flush(6);
  assert.ok(ocTree.queryByTestId("oc-dir-error-banner"));
  await ocTree.press("oc-dir-run-search");
  await ocTree.flush(6);
  assert.match(ocTree.textContent(), /Senior Adv\. R\. Venkat/);
  assert.match(ocTree.textContent(), /Adv\. Meenakshi Rao/);

  await ocTree.press(ocTree.findPressableByLabel(/Open LawRato Directory/i)!);
  await ocTree.press(ocTree.findPressableByLabel(/Profile Source/i)!);
  assert.ok(
    rnMockControls.linkingCalls.some(
      (url) => url === "https://lawrato.com/advocates",
    ),
  );
  assert.ok(
    rnMockControls.linkingCalls.some(
      (url) => url === "https://lawrato.com/advocate/mrao",
    ),
  );

  // Add workspace counsel: blank validation -> create error -> create ok + assign fails -> retry assignment succeeds
  await ocTree.press("oc-dir-add-workspace-btn");
  await ocTree.flush(3);
  await ocTree.press("oc-ws-form-save");
  await ocTree.flush(2);
  assert.match(ocTree.textContent(), /at least 2 characters/);

  await ocTree.changeText("oc-ws-form-name", "Kapur & Partners");
  await ocTree.changeText("oc-ws-form-contact", "A. Kapur");
  await ocTree.changeText("oc-ws-form-email", "kapur@legal.in");
  await ocTree.changeText("oc-ws-form-phone", "+91 98111 22222");
  await ocTree.changeText("oc-ws-form-city", "New Delhi");
  await ocTree.press("oc-ws-form-save");
  await ocTree.flush(4);
  assert.match(ocTree.textContent(), /Duplicate counsel profile/);

  // Create succeeds, assign fails -> switches to Retry assignment mode
  await ocTree.press("oc-ws-form-save");
  await ocTree.flush(6);
  assert.match(ocTree.textContent(), /matter assignment failed: Matter assignment busy/);
  assert.match(ocTree.textContent(), /Retry assignment/);

  // Retry assignment (update fails once -> succeeds + assigns)
  await ocTree.press("oc-ws-form-save");
  await ocTree.flush(4);
  assert.match(ocTree.textContent(), /Counsel update conflict/);
  await ocTree.press("oc-ws-form-save");
  await ocTree.flush(6);
  assert.match(ocTree.textContent(), /Kapur & Partners updated & assigned to matter/);

  // Edit existing counsel & cancel
  await ocTree.press("oc-dir-ws-edit-w-1");
  await ocTree.flush(3);
  await ocTree.press("oc-ws-form-save");
  await ocTree.flush(6);
  assert.match(ocTree.textContent(), /Outside counsel updated/);

  // Deactivate active counsel: cancel -> reopen -> error -> success
  await ocTree.press("oc-dir-ws-toggle-w-1");
  await ocTree.flush(2);
  assert.ok(ocTree.queryByTestId("oc-dir-ws-deactivate-confirm-box-w-1"));
  await ocTree.press("oc-dir-ws-deactivate-cancel-w-1");
  await ocTree.flush(2);
  assert.equal(ocTree.queryByTestId("oc-dir-ws-deactivate-confirm-box-w-1"), null);

  failUpdateOc = true;
  await ocTree.press("oc-dir-ws-toggle-w-1");
  await ocTree.flush(2);
  await ocTree.press("oc-dir-ws-deactivate-confirm-w-1");
  await ocTree.flush(4);
  assert.match(ocTree.textContent(), /Counsel update conflict/);
  await ocTree.press("oc-dir-ws-deactivate-confirm-w-1");
  await ocTree.flush(6);
  assert.match(ocTree.textContent(), /Senior Adv\. R\. Venkat deactivated/);

  // Activate inactive counsel directly
  await ocTree.press("oc-dir-ws-toggle-w-2");
  await ocTree.flush(6);
  assert.match(ocTree.textContent(), /Dormant Associates activated/);

  // Import external suggestion: error -> success
  await ocTree.press("oc-dir-import-ext-1");
  await ocTree.flush(4);
  assert.match(ocTree.textContent(), /External counsel already queued/);
  await ocTree.press("oc-dir-import-ext-1");
  await ocTree.flush(6);
  assert.match(ocTree.textContent(), /Adv\. Meenakshi Rao added & assigned to matter/);
  assert.ok(importedCalls >= 4);
  ocTree.unmount();

  // OutsideCounselDirectorySheet without matterId: inline matter picker assign + read-only empty state
  failAssignOc = true;
  const noMatterOcTree = renderTree(
    wrap(
      <OutsideCounselDirectorySheet
        visible
        dec22={ocDec22}
        contractsIp={ocContracts}
        parity={api.parity}
        canManage
        onClose={() => {}}
      />,
    ),
  );
  await noMatterOcTree.flush(6);
  await noMatterOcTree.press("oc-dir-ws-assign-w-1");
  await noMatterOcTree.flush(3);
  await noMatterOcTree.press("oc-dir-assign-matter-trigger");
  await noMatterOcTree.flush(6);
  await noMatterOcTree.press(noMatterOcTree.findPressableByLabel(/MAT-2026-001/i)!);
  await noMatterOcTree.flush(4);
  await noMatterOcTree.press("oc-dir-assign-matter-confirm");
  await noMatterOcTree.flush(4);
  assert.match(noMatterOcTree.textContent(), /Matter assignment busy/);
  await noMatterOcTree.press("oc-dir-assign-matter-confirm");
  await noMatterOcTree.flush(6);
  assert.match(noMatterOcTree.textContent(), /Senior Adv\. R\. Venkat assigned to matter/);
  noMatterOcTree.unmount();

  const roDirTree = renderTree(
    wrap(
      <OutsideCounselDirectorySheet
        visible
        dec22={{
          ...ocDec22,
          searchOutsideCounselDirectory: async () => ({
            external_source_note: null,
            external_directory_url: null,
            workspace_results: [],
            external_suggestions: [],
          }) as any,
        }}
        canManage={false}
        onClose={() => {}}
      />,
    ),
  );
  await roDirTree.flush(6);
  assert.equal(roDirTree.queryByTestId("oc-dir-add-workspace-btn"), null);
  assert.match(roDirTree.textContent(), /No matching advocates on your current panel/);
  assert.match(roDirTree.textContent(), /No external directory suggestions matched/);
  roDirTree.unmount();

  // 2. TodayActiveAlertsBanner (0 unread & unread with open fallback)
  const openedMatters: string[] = [];
  const zeroBanner = renderTree(
    wrap(
      <TodayActiveAlertsBanner
        dec22={{
          ...api.dec22Parity,
          listActiveAlerts: async () => ({
            unread_count: 0,
            total_count: 0,
            tracked_matter_count: 1,
            has_more: false,
            source_status_note: null,
            alerts: [],
          }) as any,
        }}
        onOpenAlerts={() => {}}
        onOpenMatter={(m) => openedMatters.push(m.id)}
      />,
    ),
  );
  await zeroBanner.flush(6);
  assert.match(zeroBanner.textContent(), /Active alerts up to date/);
  zeroBanner.unmount();

  const unreadAlert = {
    id: "al-1",
    alert_type: "new_order",
    severity: "high",
    match_confidence: "confirmed",
    title: "Interim Stay Order Uploaded",
    summary: "Delhi HC granted stay until next hearing.",
    court_name: "Delhi High Court",
    case_number: "CS(COMM) 412/2026",
    cnr_number: "DLHC010012342026",
    matched_party: "Acme Infra",
    match_reason: "Exact CNR match",
    occurred_at: "2026-12-28T10:00:00Z",
    matter_id: TEST_MATTER_ID,
    matter_code: "MAT-2026-001",
    matter_title: "Sharma v. Acme",
    href: "/matters/unhandled",
    source_url: "/api/tracked-cases/1/order",
    is_read: false,
    acknowledged_at: null,
    dismissed_at: null,
  };
  const readDismissedAlert = {
    ...unreadAlert,
    id: "al-2",
    severity: "medium",
    match_confidence: "possible",
    title: "Possible Party Match Order",
    matter_id: null,
    matter_code: null,
    matter_title: null,
    href: null,
    source_url: "https://ecourts.gov.in/orders/2",
    is_read: true,
    acknowledged_at: "2026-12-27T10:00:00Z",
    dismissed_at: "2026-12-28T11:00:00Z",
  };
  const proxiedNoMatterAlert = {
    ...readDismissedAlert,
    id: "al-3",
    title: "Unlinked Proxied Order",
    source_url: "/api/tracked-cases/3/order",
    dismissed_at: null,
  };

  const unreadBanner = renderTree(
    wrap(
      <TodayActiveAlertsBanner
        dec22={{
          ...api.dec22Parity,
          listActiveAlerts: async () => ({
            unread_count: 1,
            total_count: 1,
            tracked_matter_count: 3,
            has_more: false,
            source_status_note: null,
            alerts: [unreadAlert],
          }) as any,
          actOnActiveAlert: async () => ({ ok: true, unread_count: 0 }) as any,
        }}
        onOpenAlerts={() => {}}
        onOpenMatter={(m) => openedMatters.push(m.id)}
        onOpenHref={() => false}
      />,
    ),
  );
  await unreadBanner.flush(6);
  assert.match(unreadBanner.textContent(), /1 unread workspace alert/);
  await unreadBanner.press(unreadBanner.findPressableByLabel(/Open MAT-2026-001/i)!);
  assert.deepEqual(openedMatters, [TEST_MATTER_ID]);
  unreadBanner.unmount();

  // 3. ActiveAlertsScreen: list error -> Retry -> pagination error/success -> actions error/success -> mute cancel/error/success -> party rules validation/create/delete cancel/error/success
  let failAlertsList = true;
  let failLoadMoreAlerts = true;
  let failAlertAct = true;
  let failMute = true;
  let failSaveRule = true;
  let failDeleteRule = true;
  let rulesList = [
    { id: "pr-1", rule_kind: "alias", canonical_party: "Acme Infra", alias_name: "Acme Ltd" },
  ];

  const alertsDec22: Dec22ParityRepository = {
    ...api.dec22Parity,
    listActiveAlerts: async (params) => {
      if (params?.offset && params.offset > 0) {
        if (failLoadMoreAlerts) {
          failLoadMoreAlerts = false;
          throw makeStatusError(429, "Rate limit loading alerts");
        }
        return {
          unread_count: 1,
          total_count: 3,
          tracked_matter_count: 2,
          has_more: false,
          source_status_note: null,
          alerts: [proxiedNoMatterAlert],
        } as any;
      }
      if (failAlertsList) {
        failAlertsList = false;
        throw makeStatusError(500, "Alerts feed offline");
      }
      return {
        unread_count: 1,
        total_count: 3,
        tracked_matter_count: 2,
        has_more: true,
        source_status_note: "Delhi HC connector synced 10m ago.",
        alerts: [unreadAlert, readDismissedAlert],
      } as any;
    },
    actOnActiveAlert: async (_id, payload) => {
      if (payload.action === "mute_party" && failMute) {
        failMute = false;
        throw makeStatusError(409, "Mute rule conflict");
      }
      if (payload.action !== "mute_party" && failAlertAct) {
        failAlertAct = false;
        throw makeStatusError(409, "Alert state stale");
      }
      return { ok: true, unread_count: 0 } as any;
    },
    listAlertPartyRules: async () => rulesList as any,
    createAlertPartyRule: async (payload) => {
      if (failSaveRule) {
        failSaveRule = false;
        throw makeStatusError(422, "Duplicate party alias");
      }
      const created = { id: "pr-2", ...payload };
      rulesList = [...rulesList, created];
      return created as any;
    },
    deleteAlertPartyRule: async (id) => {
      if (failDeleteRule) {
        failDeleteRule = false;
        throw makeStatusError(409, "Rule locked by sync");
      }
      rulesList = rulesList.filter((r) => r.id !== id);
      return { ok: true } as any;
    },
  };

  const alertsBack = { current: null as (() => boolean) | null };
  const aTree = renderTree(
    wrap(
      <ActiveAlertsScreen
        dec22={alertsDec22}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenMatter={(m) => openedMatters.push(m.id)}
        onOpenHref={() => false}
        backHandler={alertsBack}
      />,
    ),
  );
  await aTree.flush(6);
  assert.match(aTree.textContent(), /usable response|Try loading again/i);
  await aTree.press(aTree.findPressableByLabel(/Reload|Retry/i)!);
  await aTree.flush(6);
  assert.match(aTree.textContent(), /Delhi HC connector synced 10m ago/);

  // Load more: error then success
  await aTree.press("alerts-load-more-btn");
  await aTree.flush(4);
  assert.match(aTree.textContent(), /Rate limit loading alerts/);
  await aTree.press("alerts-load-more-btn");
  await aTree.flush(6);
  assert.match(aTree.textContent(), /Unlinked Proxied Order/);

  // Source actions: proxied with matter, proxied without matter, external https
  await aTree.press("alert-source-al-1");
  await aTree.flush(2);
  assert.match(aTree.textContent(), /Opened linked matter to view the authorized order document/);
  await aTree.press("alert-source-al-3");
  await aTree.flush(2);
  assert.match(aTree.textContent(), /Open this order from Case Tracking/);
  await aTree.press("alert-source-al-2");
  await aTree.flush(2);
  assert.ok(
    rnMockControls.linkingCalls.some(
      (url) => url === "https://ecourts.gov.in/orders/2",
    ),
  );

  // Toggle read error -> success; Acknowledge; Restore dismissed
  await aTree.press("alert-toggle-read-al-1");
  await aTree.flush(4);
  assert.match(aTree.textContent(), /Alert state stale/);
  await aTree.press("alert-ack-al-1");
  await aTree.flush(4);
  await aTree.press("alert-dismiss-al-2");
  await aTree.flush(4);

  // Mute party ConfirmSheet: cancel -> error -> success
  await aTree.press("alert-mute-al-1");
  await aTree.flush(3);
  await aTree.press(aTree.findPressableByLabel(/Cancel/i)!);
  await aTree.flush(2);
  await aTree.press("alert-mute-al-1");
  await aTree.flush(3);
  await aTree.press("alert-mute-confirm-confirm");
  await aTree.flush(4);
  assert.match(aTree.textContent(), /Mute rule conflict/);
  await aTree.press("alert-mute-confirm-confirm");
  await aTree.flush(6);

  // Party Rules sheet: validation -> create error -> create success -> delete cancel/error/success -> backHandler close
  await aTree.press("alerts-party-rules-btn");
  await aTree.flush(6);
  await aTree.press("party-rule-save-btn");
  await aTree.flush(2);
  await aTree.changeText("party-rule-canonical-input", "Zenith Corp");
  await aTree.press("party-rule-save-btn");
  await aTree.flush(2);
  await aTree.changeText("party-rule-alias-input", "Zenith Pvt");
  await aTree.press("party-rule-save-btn");
  await aTree.flush(4);
  assert.match(aTree.textContent(), /Duplicate party alias/);
  await aTree.press("party-rule-save-btn");
  await aTree.flush(6);

  await aTree.press("party-rule-delete-pr-1");
  await aTree.flush(2);
  await aTree.press("party-rule-delete-cancel-pr-1");
  await aTree.flush(2);
  await aTree.press("party-rule-delete-pr-1");
  await aTree.flush(2);
  await aTree.press("party-rule-delete-confirm-pr-1");
  await aTree.flush(4);
  assert.match(aTree.textContent(), /Rule locked by sync/);
  await aTree.press("party-rule-delete-confirm-pr-1");
  await aTree.flush(6);

  assert.equal(alertsBack.current?.(), true);
  await aTree.flush(3);
  aTree.unmount();
});

test("CourtIntelScreens: CourtMonitoringCards + PortfolioReportSheet + RelatedMattersSearch + HearingVcLinkPanel + OfficialCauseListSheet + BulkOrderImportPanel", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const api = createMockMobileApi();

  // 1. CourtMonitoringCardsScreen + PortfolioReportSheet
  let failCardsList = true;
  let failCreateCard = true;
  let failDeleteCard = true;
  let failReportCols = true;
  let failUpdateCols = true;
  let failPreviewRep = false;
  const drilledQueries: string[] = [];

  const cardItem = {
    id: "cc-1",
    title: "Delhi HC Commercial",
    court_name: "Delhi High Court",
    forum_level: "high_court",
    practice_area: "Commercial",
    pending_count: 5,
    disposed_count: 2,
    intake_count: 1,
    total_count: 8,
  };

  const cmDec22: Dec22ParityRepository = {
    ...api.dec22Parity,
    listCourtCards: async () => {
      if (failCardsList) {
        failCardsList = false;
        throw makeStatusError(500, "Cards offline");
      }
      return { cards: [cardItem], available_courts: ["Delhi High Court", "Bombay High Court"] } as any;
    },
    createCourtCard: async () => {
      if (failCreateCard) {
        failCreateCard = false;
        throw makeStatusError(422, "Duplicate court card");
      }
      return cardItem as any;
    },
    deleteCourtCard: async () => {
      if (failDeleteCard) {
        failDeleteCard = false;
        throw makeStatusError(409, "Card locked");
      }
      return { ok: true } as any;
    },
    getPortfolioReportColumns: async () => {
      if (failReportCols) {
        failReportCols = false;
        throw makeStatusError(422, "Report preferences unavailable");
      }
      return {
        columns: [
          { key: "matter_code", label: "Matter Code" },
          { key: "title", label: "Matter Title" },
        ],
        selected_columns: ["matter_code"],
      } as any;
    },
    updatePortfolioReportColumns: async (cols) => {
      if (failUpdateCols) {
        failUpdateCols = false;
        throw makeStatusError(422, "Column update rejected");
      }
      return {
        columns: [
          { key: "matter_code", label: "Matter Code" },
          { key: "title", label: "Matter Title" },
        ],
        selected_columns: cols,
      } as any;
    },
    previewPortfolioReport: async (payload) => {
      if (failPreviewRep) {
        failPreviewRep = false;
        throw makeStatusError(422, "Preview query failed");
      }
      return {
        columns: [
          { key: "matter_code", label: "Matter Code" },
          { key: "title", label: "Matter Title" },
        ],
        selected_columns: payload?.selected_columns ?? ["matter_code"],
        total_rows: 1,
        rows: [{ matter_code: "MAT-001", title: "Sharma v. Acme" }],
      } as any;
    },
  };

  const cmBack = { current: null as (() => boolean) | null };
  const cmTree = renderTree(
    wrap(
      <CourtMonitoringCardsScreen
        dec22={cmDec22}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenMattersQuery={(q) => drilledQueries.push(q)}
        backHandler={cmBack}
      />,
    ),
  );
  await cmTree.flush(6);
  assert.match(cmTree.textContent(), /usable response|Try loading again/i);
  await cmTree.press(cmTree.findPressableByLabel(/Reload|Retry/i)!);
  await cmTree.flush(6);

  await cmTree.press("court-card-drill-cc-1");
  assert.deepEqual(drilledQueries, ["Delhi High Court"]);

  // Create court card: title validation -> missing criteria validation -> pick court chip -> API error -> success
  await cmTree.press("court-cards-add-btn");
  await cmTree.flush(3);
  await cmTree.press("court-card-submit-btn");
  await cmTree.flush(2);
  await cmTree.changeText("court-card-title-input", "Commercial Watch");
  await cmTree.press("court-card-submit-btn");
  await cmTree.flush(2);
  assert.match(cmTree.textContent(), /Provide at least one court, forum level, or practice area/);

  await cmTree.press(exactPressable(cmTree, "Bombay High Court")!);
  await cmTree.press("court-card-submit-btn");
  await cmTree.flush(4);
  assert.match(cmTree.textContent(), /Duplicate court card/);
  await cmTree.press("court-card-submit-btn");
  await cmTree.flush(6);
  assert.match(cmTree.textContent(), /Court monitoring card pinned/);

  // Delete court card: cancel -> reopen -> error -> success
  await cmTree.press("court-card-delete-cc-1");
  await cmTree.flush(3);
  assert.equal(cmBack.current?.(), true);
  await cmTree.flush(2);
  await cmTree.press("court-card-delete-cc-1");
  await cmTree.flush(3);
  await cmTree.press("court-card-delete-confirm-confirm");
  await cmTree.flush(4);
  assert.match(cmTree.textContent(), /Card locked/);
  await cmTree.press("court-card-delete-confirm-confirm");
  await cmTree.flush(6);

  // PortfolioReportSheet: initial error -> close & reopen -> last-column guard -> toggle error -> toggle success -> refresh error -> share CSV
  await cmTree.press("court-cards-report-btn");
  await cmTree.flush(6);
  assert.match(cmTree.textContent(), /Report preferences unavailable/);
  assert.equal(cmBack.current?.(), true);
  await cmTree.flush(3);

  await cmTree.press("court-cards-report-btn");
  await cmTree.flush(6);
  cmTree.findByTestId("portfolio-col-switch-matter_code").props.onValueChange?.(false);
  await cmTree.flush(2);
  assert.match(cmTree.textContent(), /Keep at least one column enabled/);

  cmTree.findByTestId("portfolio-col-switch-title").props.onValueChange?.(true);
  await cmTree.flush(4);
  assert.match(cmTree.textContent(), /Column update rejected/);
  cmTree.findByTestId("portfolio-col-switch-title").props.onValueChange?.(true);
  await cmTree.flush(6);

  failPreviewRep = true;
  await cmTree.press("portfolio-report-refresh-btn");
  await cmTree.flush(4);
  assert.match(cmTree.textContent(), /Preview query failed/);
  await cmTree.press("portfolio-report-share-btn");
  await cmTree.flush(3);
  assert.ok(rnMockControls.shareCalls.length >= 1);
  cmTree.unmount();

  // 2. RelatedMattersSearchScreen: >12 states/courts & >10 case types filter inputs, validation, search error, all 3 buckets & import error/success
  let failRelSearch = true;
  let failImportCase = true;
  const relOpened: string[] = [];
  const states14 = Array.from({ length: 14 }, (_, i) => (i === 0 ? "Delhi" : `State ${i + 1}`));
  const courts14 = Array.from({ length: 14 }, (_, i) => ({
    court_name: i === 0 ? "Delhi High Court" : `Court ${i + 1}`,
    forum_hierarchy: "high_court",
    state: i === 0 ? "Delhi" : `State ${i + 1}`,
    benches: i === 0 ? ["Principal Seat"] : [],
    case_types: i === 0 ? Array.from({ length: 12 }, (_, j) => (j === 0 ? "CS(COMM)" : `TYPE_${j}`)) : [],
  }));

  const relTree = renderTree(
    wrap(
      <RelatedMattersSearchScreen
        dec22={{
          ...api.dec22Parity,
          getCourtRegistry: async () => ({
            hierarchies: [{ value: "high_court", label: "High Courts" }],
            states: states14,
            courts: courts14,
          }) as any,
          searchRelatedMatters: async () => {
            if (failRelSearch) {
              failRelSearch = false;
              throw makeStatusError(422, "Search service throttled");
            }
            return {
              ecourts_portal_note: "Live eCourts query requires CAPTCHA verification on portal.",
              requires_manual_portal: true,
              connector_name: "eCourts HC",
              official_portal_url: "https://services.ecourts.gov.in/",
              workspace_matters: [
                {
                  matter_id: TEST_MATTER_ID,
                  matter_code: "MAT-2026-001",
                  title: "Sharma v. Acme",
                  status: "active",
                  court_name: "Delhi High Court",
                  case_number: "CS(COMM) 412/2026",
                  match_reason: "Party match",
                },
              ],
              tracked_cases: [
                {
                  tracked_case_id: "tc-1",
                  case_title: "Tracked Acme Dispute",
                  court_name: "Delhi High Court",
                  case_number: "CS(COMM) 412/2026",
                  cnr_number: "DLHC010012342026",
                  current_status: "pending",
                  linked_matter_id: TEST_MATTER_ID,
                },
              ],
              indian_court_records: [
                {
                  title: "Duplicate Matter Record",
                  court_name: "Delhi High Court",
                  forum_level: "high_court",
                  bench_name: "Principal Seat",
                  case_type: "CS(COMM)",
                  case_number: "CS(COMM) 412/2026",
                  case_year: "2026",
                  filing_number: null,
                  cnr_number: "DLHC010012342026",
                  petitioner: "Sharma",
                  respondent: "Acme",
                  judge_name: "Justice Rao",
                  courtroom: "Court 4",
                  status: "pending",
                  filing_date: "2026-01-10",
                  next_hearing_on: "2026-12-31",
                  source: "eCourts",
                  source_url: "https://delhihighcourt.nic.in/case/412",
                  summary: "Commercial suit",
                  is_duplicate_in_workspace: true,
                  existing_matter_id: TEST_MATTER_ID,
                  existing_matter_code: "MAT-2026-001",
                },
                {
                  title: "New External Record",
                  court_name: "Delhi High Court",
                  forum_level: "high_court",
                  bench_name: null,
                  case_type: "CS(COMM)",
                  case_number: "CS(COMM) 999/2026",
                  case_year: "2026",
                  filing_number: null,
                  cnr_number: "DLHC010099992026",
                  petitioner: "Beta",
                  respondent: "Acme",
                  judge_name: null,
                  courtroom: null,
                  status: "pending",
                  filing_date: null,
                  next_hearing_on: null,
                  source: "eCourts",
                  source_url: null,
                  summary: null,
                  is_duplicate_in_workspace: false,
                  existing_matter_id: null,
                  existing_matter_code: null,
                },
              ],
            } as any;
          },
          importExternalCase: async () => {
            if (failImportCase) {
              failImportCase = false;
              throw makeStatusError(409, "External import conflict");
            }
            return {
              matter_id: "mat-imp-999",
              matter_code: "MAT-999",
              matter_title: "New External Record",
              message: "Imported matter MAT-999",
            } as any;
          },
        }}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenMatter={(m) => relOpened.push(m.id)}
      />,
    ),
  );
  await relTree.flush(6);
  // Empty search validation
  await relTree.press("related-search-submit-btn");
  await relTree.flush(2);

  // Select hierarchy, state, court, bench, case type
  await relTree.press(exactPressable(relTree, "High Courts")!);
  await relTree.press(exactPressable(relTree, "Delhi")!);
  await relTree.press(exactPressable(relTree, "Delhi High Court")!);
  await relTree.press(exactPressable(relTree, "Principal Seat")!);
  await relTree.press(exactPressable(relTree, "CS(COMM)")!);
  await relTree.changeText("related-party-input", "Acme");

  await relTree.press("related-search-submit-btn");
  await relTree.flush(4);
  assert.match(relTree.textContent(), /Search service throttled/);

  await relTree.press("related-search-submit-btn");
  await relTree.flush(6);
  assert.match(relTree.textContent(), /Duplicate Matter Record/);
  await relTree.press(relTree.findPressableByLabel(/Open Official Portal/i)!);
  await relTree.press("related-open-existing-0");
  await relTree.press("related-import-btn-1");
  await relTree.flush(4);
  assert.match(relTree.textContent(), /External import conflict/);
  await relTree.press("related-import-btn-1");
  await relTree.flush(6);
  assert.ok(relOpened.includes("mat-imp-999"));

  await relTree.press(relTree.findPressableByLabel(/Workspace/i)!);
  await relTree.flush(2);
  await relTree.press(`related-workspace-${TEST_MATTER_ID}`);
  await relTree.press(relTree.findPressableByLabel(/Tracked/i)!);
  await relTree.flush(2);
  await relTree.press(relTree.findPressableByLabel(/Open Linked Matter/i)!);
  relTree.unmount();

  // 3. HearingVcLinkPanel: resolve error + fallback join -> retry verified -> manage URL/source validation + error + success
  let failVcResolve = true;
  let failVcSave = true;
  const vcTree = renderTree(
    wrap(
      <HearingVcLinkPanel
        dec22={{
          ...api.dec22Parity,
          resolveVcLink: async () => {
            if (failVcResolve) {
              failVcResolve = false;
              throw makeStatusError(500, "VC registry offline");
            }
            return {
              platform_name: "Cisco Webex",
              verification_status: "unverified",
              needs_verification_warning: true,
              warning_message: "Confirm daily cause list before joining.",
              meeting_id: "2514 889 1200",
              access_instructions: "Mute mic upon entry.",
              meeting_url: "https://delhihighcourt.webex.com/meet/court4",
              source_url: "https://delhihighcourt.nic.in/vc-circular",
              action_label: "Join Court 4 VC",
            } as any;
          },
          saveVcLink: async () => {
            if (failVcSave) {
              failVcSave = false;
              throw makeStatusError(422, "VC endpoint rejected");
            }
            return { ok: true } as any;
          },
        }}
        courtName="Delhi High Court"
        courtroomNumber="Court 4"
        hearingMeetingUrl="https://delhihighcourt.webex.com/meet/fallback"
        canManage
      />,
    ),
  );
  await vcTree.flush(6);
  assert.ok(vcTree.queryByTestId("vc-resolve-error"));
  await vcTree.press("vc-fallback-join-btn");
  await vcTree.press(vcTree.findPressableByLabel(/Reload|Retry/i)!);
  await vcTree.flush(6);
  assert.match(vcTree.textContent(), /Confirm daily cause list/);
  await vcTree.press("vc-join-btn");
  await vcTree.press("vc-source-btn");
  await vcTree.press("vc-manage-btn");
  await vcTree.flush(3);
  await vcTree.changeText("vc-url-input", "http://insecure.invalid");
  await vcTree.press("vc-save-btn");
  await vcTree.flush(2);
  await vcTree.changeText("vc-url-input", "https://delhihighcourt.webex.com/meet/court4");
  await vcTree.changeText("vc-source-url-input", "ftp://bad-source");
  await vcTree.press("vc-save-btn");
  await vcTree.flush(2);
  assert.match(vcTree.textContent(), /Official source notice URL must be a valid https/);
  await vcTree.changeText("vc-source-url-input", "https://delhihighcourt.nic.in/vc-circular");
  await vcTree.press("vc-save-btn");
  await vcTree.flush(4);
  assert.match(vcTree.textContent(), /VC endpoint rejected/);
  await vcTree.press("vc-save-btn");
  await vcTree.flush(6);
  assert.match(vcTree.textContent(), /Courtroom VC link saved/);
  vcTree.unmount();

  // 4. OfficialCauseListSheet: sync validation/error/success, ingest validation/error/success, override cancel/error/success
  let failSyncCl = true;
  let failIngestCl = true;
  let failOverrideCl = true;
  const clTree = renderTree(
    wrap(
      <OfficialCauseListSheet
        visible
        dec22={{
          ...api.dec22Parity,
          listOfficialCauseLists: async () => [
            {
              id: "snap-1",
              version_number: 2,
              list_type: "daily",
              court_name: "Delhi High Court",
              matched_count: 1,
              needs_review_count: 1,
              status_detail: "Parsed 1 entry",
              connector_status: "synced",
              entries: [
                {
                  id: "ent-1",
                  case_number: "CS(COMM) 412/2026",
                  cnr_number: null,
                  case_title: "Sharma v. Acme",
                  court_number: "Court 4",
                  item_number: "12",
                  judge_name: "Justice Rao",
                  match_status: "matched",
                  manual_override_fields: ["item_number"],
                },
              ],
            },
          ] as any,
          syncOfficialCauseList: async () => {
            if (failSyncCl) {
              failSyncCl = false;
              throw makeStatusError(422, "Portal parser unavailable");
            }
            return { court_name: "Delhi High Court", connector_status: "synced", status_detail: "Portal checked" } as any;
          },
          ingestOfficialCauseList: async () => {
            if (failIngestCl) {
              failIngestCl = false;
              throw makeStatusError(422, "Duplicate snapshot version");
            }
            return { ok: true } as any;
          },
          overrideOfficialCauseListEntry: async () => {
            if (failOverrideCl) {
              failOverrideCl = false;
              throw makeStatusError(409, "Override version conflict");
            }
            return { ok: true } as any;
          },
        }}
        listingDate="2026-12-30"
        defaultCourt=""
        canWrite
        onClose={() => {}}
        onUpdated={() => {}}
      />,
    ),
  );
  await clTree.flush(6);
  // Sync validation -> fill court -> sync error -> sync success
  await clTree.press("official-cl-sync-btn");
  await clTree.flush(2);
  assert.match(clTree.textContent(), /Enter a court name to check official cause list/);
  await clTree.changeText("official-cl-court-input", "Delhi High Court");
  await clTree.press("official-cl-sync-btn");
  await clTree.flush(4);
  assert.match(clTree.textContent(), /Portal parser unavailable/);
  await clTree.press("official-cl-sync-btn");
  await clTree.flush(4);

  // Override entry: cancel -> reopen -> error -> success
  await clTree.press("official-cl-override-ent-1");
  await clTree.flush(2);
  assert.ok(clTree.queryByTestId("official-cl-override-box"));
  await clTree.press(exactPressable(clTree, "Cancel")!);
  await clTree.flush(2);
  await clTree.press("official-cl-override-ent-1");
  await clTree.flush(2);
  await clTree.press("official-cl-override-save");
  await clTree.flush(4);
  assert.match(clTree.textContent(), /Override version conflict/);
  await clTree.press("official-cl-override-save");
  await clTree.flush(6);

  // Ingest tab: validation -> error -> success
  await clTree.press(exactPressable(clTree, "Ingest Entry")!);
  await clTree.flush(3);
  await clTree.press("official-cl-ingest-submit");
  await clTree.flush(2);
  assert.match(clTree.textContent(), /Enter a case number or CNR/);
  await clTree.changeText("official-cl-ingest-caseno", "CS(COMM) 412/2026");
  await clTree.press("official-cl-ingest-submit");
  await clTree.flush(4);
  assert.match(clTree.textContent(), /Duplicate snapshot version/);
  await clTree.press("official-cl-ingest-submit");
  await clTree.flush(6);
  clTree.unmount();

  // 5. BulkOrderImportPanel: preview error -> retry -> source download (empty & valid & https) -> confirm cancel/error/success -> retry failed error/success
  let failBulkPrev = true;
  let failBulkStart = true;
  let failBulkRetry = true;
  let emptyOrderSource = true;

  const bulkTree = renderTree(
    wrap(
      <BulkOrderImportPanel
        dec22={{
          ...api.dec22Parity,
          previewBulkOrderImport: async () => {
            if (failBulkPrev) {
              failBulkPrev = false;
              throw makeStatusError(422, "Bookmark not linked to matter");
            }
            return {
              available_count: 1,
              already_imported_count: 1,
              can_upload_documents: true,
              permission_reason: null,
              matter_code: "MAT-2026-001",
              items: [
                {
                  update_id: "u-1",
                  source_title: "Interim Order 15 Dec",
                  source_url: "/api/tracked-cases/b1/orders/u-1",
                  already_imported: false,
                  source_order_date: "2026-12-15",
                  date_review_required: true,
                },
                {
                  update_id: "u-2",
                  source_title: "Filing Order 01 Dec",
                  source_url: "https://delhihighcourt.nic.in/order/u-2",
                  already_imported: true,
                  source_order_date: null,
                  date_review_required: false,
                },
              ],
            } as any;
          },
          startBulkOrderImport: async () => {
            if (failBulkStart) {
              failBulkStart = false;
              throw makeStatusError(409, "Import already running");
            }
            return {
              id: "job-1",
              status: "completed_with_errors",
              imported_files: 1,
              duplicate_files: 0,
              failed_files: 1,
              items: [
                { id: "ji-1", source_title: "Interim Order 15 Dec", status: "failed", error_message: "Upstream timeout" },
              ],
            } as any;
          },
          retryFailedBulkOrderImport: async () => {
            if (failBulkRetry) {
              failBulkRetry = false;
              throw makeStatusError(409, "Retry cooldown active");
            }
            return {
              id: "job-1",
              status: "completed",
              imported_files: 2,
              duplicate_files: 0,
              failed_files: 0,
              items: [],
            } as any;
          },
        }}
        parity={{
          ...api.parity,
          downloadTrackedCaseOrderSource: async () => {
            if (emptyOrderSource) {
              emptyOrderSource = false;
              return {
                bytes: new Uint8Array(0),
                contentType: "application/pdf",
                status: 200,
                contentRange: null,
                cacheControl: null,
              };
            }
            return {
              bytes: new TextEncoder().encode("%PDF-1.4 order"),
              contentType: "application/pdf",
              status: 200,
              contentRange: null,
              cacheControl: null,
            };
          },
        }}
        requestBytes={mockPdfBytes}
        bookmarkId="bm-1"
      />,
    ),
  );
  await bulkTree.flush(4);
  await bulkTree.press("bulk-order-preview-btn");
  await bulkTree.flush(4);
  assert.match(bulkTree.textContent(), /Bookmark not linked to matter/);
  await bulkTree.press("bulk-order-preview-btn");
  await bulkTree.flush(6);
  assert.match(bulkTree.textContent(), /Date needs review/);

  // Open proxied source (empty error -> valid PDF) + external https source
  await bulkTree.press("bulk-order-source-u-1");
  await bulkTree.flush(4);
  await bulkTree.press("bulk-order-source-u-1");
  await bulkTree.flush(4);
  assert.match(bulkTree.textContent(), /Order source ready/);
  await bulkTree.press("bulk-order-source-u-2");
  assert.ok(
    rnMockControls.linkingCalls.some(
      (url) => url === "https://delhihighcourt.nic.in/order/u-2",
    ),
  );

  // ConfirmSheet cancel -> confirm error -> confirm success -> retry failed error -> retry success
  await bulkTree.press("bulk-order-start-btn");
  await bulkTree.flush(2);
  await bulkTree.press(bulkTree.findPressableByLabel(/Cancel/i)!);
  await bulkTree.flush(2);
  await bulkTree.press("bulk-order-start-btn");
  await bulkTree.flush(2);
  await bulkTree.press("bulk-order-confirm-sheet-confirm");
  await bulkTree.flush(4);
  assert.match(bulkTree.textContent(), /Import already running/);
  await bulkTree.press("bulk-order-confirm-sheet-confirm");
  await bulkTree.flush(6);
  assert.match(bulkTree.textContent(), /Upstream timeout/);

  await bulkTree.press("bulk-order-retry-btn");
  await bulkTree.flush(4);
  assert.match(bulkTree.textContent(), /Retry cooldown active/);
  await bulkTree.press("bulk-order-retry-btn");
  await bulkTree.flush(6);
  assert.match(bulkTree.textContent(), /Retried failed order imports/);
  bulkTree.unmount();
});

test("BriefGuideAdminScreens: BriefAnalyzerScreen (upload/picker/draft/errors/all 4 result tabs) + ProductGuideScreen + guide route mappers", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const api = createMockMobileApi();

  // 1. Exhaustive guide route mapper checks (Android & iOS)
  assert.equal(mapGuideHrefToCoreTab("/today"), "today");
  assert.equal(mapGuideHrefToCoreTab("/matters"), "matters");
  assert.equal(mapGuideHrefToCoreTab("/hearings"), "hearings");
  assert.equal(mapGuideHrefToCoreTab("/calendar"), "calendar");
  assert.equal(mapGuideHrefToCoreTab("/unknown"), null);

  const destCases: Array<[string, string | null]> = [
    ["/assistant", "assistant"],
    ["/research/brief", "brief-analyzer"],
    ["/research", "research"],
    ["/statutes/point-in-time", "pit-statutes"],
    ["/statutes", "statutes"],
    ["/courts/litigation-analytics", "litigation-analytics"],
    ["/courts", "courts"],
    ["/litigation-search", "litigant-lookup"],
    ["/mailbox", "inbox"],
    ["/guide", "product-guide"],
    ["/vaults", "vaults"],
    ["/knowledge", "knowledge"],
    ["/workflows", "agentic-workflows"],
    ["/shared-spaces", "shared-spaces"],
    ["/clients", "clients"],
    ["/notices", "notices"],
    ["/intake", "intake"],
    ["/cause-list", "cause-list"],
    ["/case-tracking", "case-tracking"],
    ["/contracts", "contracts"],
    ["/ip", "ip-hub"],
    ["/outside-counsel", "outside-counsel"],
    ["/admin/billing", "billing-checkout"],
    ["/admin", "admin-hub"],
    ["/notification-preferences", "notification-prefs"],
    ["/account", "account"],
    ["/nonexistent", null],
  ];
  for (const [href, expected] of destCases) {
    assert.equal(mapGuideHrefToDestination(href), expected, `Android href ${href}`);
  }
  rnMockControls.setPlatformOS("ios");
  assert.equal(mapGuideHrefToDestination("/admin/billing"), "account");
  rnMockControls.setPlatformOS("android");

  // 2. BriefAnalyzerScreen: draft hydration, upload file cancel/error/success, matter picker, analyze error/success across all 4 tabs, reset form
  let failExtract = true;
  let failAnalyze = true;
  const openedMatters: string[] = [];
  const openedAuthorities: string[] = [];
  const draftSnapshots: Array<unknown> = [];

  const richReport = {
    title: "Respondent Counter-Affidavit Audit",
    summary: {
      citations_audited: 3,
      adverse_or_caution_signals: 2,
      quote_discrepancies: 1,
      counter_authorities_found: 1,
    },
    cited_authorities: [
      {
        citation_key: "k1",
        extracted_citation: "(2017) 10 SCC 1",
        canonical_citation: "(2017) 10 SCC 1",
        resolved_title: "K.S. Puttaswamy v. Union of India",
        party_title: null,
        court_name: "Supreme Court of India",
        signal_color: "green",
        signal_label: "Good law",
        is_adverse: false,
        is_caution: false,
        authority_document_id: "auth-puttaswamy",
        adverse_citing_samples: [],
      },
      {
        citation_key: "k2",
        extracted_citation: "AIR 1976 SC 1207",
        canonical_citation: null,
        resolved_title: null,
        party_title: "ADM Jabalpur",
        court_name: "Supreme Court of India",
        signal_color: "red",
        signal_label: "Overruled",
        is_adverse: true,
        is_caution: false,
        authority_document_id: "auth-adm",
        adverse_citing_samples: [
          {
            citing_authority_id: "auth-puttaswamy",
            treatment_label: "Overruled by",
            citing_title: "K.S. Puttaswamy",
            citing_citation: "(2017) 10 SCC 1",
          },
        ],
      },
      {
        citation_key: "k3",
        extracted_citation: "2020 SCC OnLine Del 1",
        canonical_citation: null,
        resolved_title: null,
        party_title: null,
        court_name: null,
        signal_color: "orange",
        signal_label: "Distinguished",
        is_adverse: false,
        is_caution: true,
        authority_document_id: null,
        adverse_citing_samples: [],
      },
    ],
    quote_audits: [
      {
        quote_index: 1,
        attributed_citation: "(2017) 10 SCC 1",
        verification_status: "exact_match",
        verification_label: "Exact match",
        quoted_text: "Privacy is a constitutionally protected right.",
        actual_corpus_passage: "Privacy is a constitutionally protected right.",
        finding_note: "Verbatim match confirmed.",
      },
      {
        quote_index: 2,
        attributed_citation: "AIR 1976 SC 1207",
        verification_status: "quote_mismatch",
        verification_label: "Quote mismatch",
        quoted_text: "Misquoted sentence",
        actual_corpus_passage: "Actual passage differs materially.",
        finding_note: "Material alteration detected.",
      },
    ],
    statute_references: [
      {
        statute_id: "ipc",
        statute_short_name: "IPC",
        section_number: "420",
        canonical_provision: "IPC Section 420",
        is_repealed_code: true,
        crosswalk_entries: [
          {
            old_act: "IPC",
            old_section: "420",
            new_act: "BNS",
            new_section: "318(4)",
            change_summary: "Renumbered under Bharatiya Nyaya Sanhita, 2023.",
          },
        ],
      },
    ],
    counter_authorities: [
      {
        authority_document_id: "auth-counter-1",
        title: "Satender Kumar Antil v. CBI",
        recommendation_label: "Strong Counter",
        court_name: "Supreme Court of India",
        citation: "(2022) 10 SCC 51",
        addresses_proposition: "Refutes mandatory custody submission.",
        verbatim_passage: "Bail is the rule and jail is the exception.",
      },
    ],
  };

  const bTree = renderTree(
    wrap(
      <BriefAnalyzerScreen
        repo={{
          ...api.workflowsAdmin,
          extractBriefFile: async () => {
            if (failExtract) {
              failExtract = false;
              throw makeStatusError(422, "Encrypted PDF cannot be extracted");
            }
            return {
              filename: "Respondent_Counter_Affidavit.pdf",
              extracted_text: "The respondent relies upon (2017) 10 SCC 1 and IPC Section 420 in support of dismissal.",
              char_count: 85,
            } as any;
          },
          analyzeBrief: async () => {
            if (failAnalyze) {
              failAnalyze = false;
              throw makeStatusError(500, "Brief analyzer unavailable");
            }
            return richReport as any;
          },
        }}
        repository={api.repository}
        parity={api.parity}
        onDraftChange={(d) => draftSnapshots.push(d)}
        onOpenMatter={(id) => openedMatters.push(id)}
        onOpenAuthority={(id) => openedAuthorities.push(id)}
      />,
    ),
  );
  await bTree.flush(6);

  // Matter picker select + Open Linked Matter + Clear
  await bTree.press("brief-matter-trigger");
  await bTree.flush(6);
  await bTree.press(bTree.findPressableByLabel(/Sharma v\. Acme/i)!);
  await bTree.flush(4);
  await bTree.press(bTree.findPressableByLabel(/Open Linked Matter/i)!);
  assert.deepEqual(openedMatters, [TEST_MATTER_ID]);
  await bTree.press("brief-matter-clear");
  await bTree.flush(3);

  // Upload brief file: canceled -> extract error -> extract success (auto-fills title from filename)
  rnMockControls.documentPickerResult = { canceled: true, assets: [] };
  await bTree.press("brief-upload-file");
  await bTree.flush(4);

  const briefUri = "file:///storage/emulated/0/Download/Respondent_Counter_Affidavit.pdf";
  const briefBytes = new TextEncoder().encode("%PDF-1.4 brief");
  rnMockControls.seedFile(briefUri, briefBytes);
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: briefUri, name: "Respondent_Counter_Affidavit.pdf", size: briefBytes.length, mimeType: "application/pdf" }],
  };
  await bTree.press("brief-upload-file");
  await bTree.flush(4);
  assert.match(bTree.textContent(), /Encrypted PDF cannot be extracted/);
  await bTree.press("brief-upload-file");
  await bTree.flush(6);
  assert.match(bTree.textContent(), /Respondent_Counter_Affidavit\.pdf/);

  // Audit brief: error -> retry success -> inspect all 4 tabs & open authority
  await bTree.press("brief-analyze-submit");
  await bTree.flush(4);
  assert.match(bTree.textContent(), /usable response|Try loading again/i);
  await bTree.press("brief-analyze-submit");
  await bTree.flush(6);
  assert.match(bTree.textContent(), /K\.S\. Puttaswamy/);
  assert.match(bTree.textContent(), /Overruled by\s*: K\.S\. Puttaswamy/);
  await bTree.press(bTree.findPressableByLabel(/K\.S\. Puttaswamy/i)!);
  assert.ok(openedAuthorities.includes("auth-puttaswamy"));

  await bTree.press(bTree.findPressableByLabel(/Quotes/i)!);
  await bTree.flush(2);
  assert.match(bTree.textContent(), /Material alteration detected/);

  await bTree.press(bTree.findPressableByLabel(/Crosswalk/i)!);
  await bTree.flush(2);
  assert.match(bTree.textContent(), /BNS 318\(4\)/);

  await bTree.press(bTree.findPressableByLabel(/Counters/i)!);
  await bTree.flush(2);
  assert.match(bTree.textContent(), /Satender Kumar Antil/);
  await bTree.press(bTree.findPressableByLabel(/Satender Kumar Antil/i)!);
  assert.ok(openedAuthorities.includes("auth-counter-1"));

  await bTree.press("brief-clear-results");
  await bTree.flush(2);
  await bTree.press("brief-reset-form");
  await bTree.flush(2);
  assert.ok(draftSnapshots.length >= 1);
  bTree.unmount();

  // 3. ProductGuideScreen: catalog error/retry, search <2 chars, search error, empty + suggestions + permission_message, command & coreTab results
  let failCatalog = true;
  let guideSearchMode: "fail" | "empty" | "results" = "fail";
  const navDests: string[] = [];
  const coreTabs: string[] = [];

  const pgTree = renderTree(
    wrap(
      <ProductGuideScreen
        repo={{
          ...api.workflowsAdmin,
          productGuideCatalog: async () => {
            if (failCatalog) {
              failCatalog = false;
              throw makeStatusError(500, "Guide catalog offline");
            }
            return {
              display_version: "2.4",
              sections: [{ id: "sec-1", title: "Daily Cause List", summary: "Track hearings and VC links." }],
            } as any;
          },
          searchProductGuide: async (q) => {
            if (guideSearchMode === "fail") {
              guideSearchMode = "empty";
              throw makeStatusError(500, "Guide search offline");
            }
            if (guideSearchMode === "empty") {
              guideSearchMode = "results";
              return {
                query: q,
                permission_message: "Admin topics hidden for your current role.",
                suggested_queries: ["hearings", "vaults"],
                results: [],
              } as any;
            }
            return {
              query: q,
              permission_message: null,
              suggested_queries: [],
              results: [
                { id: "r1", kind: "command", title: "Open Research", summary: "Search Indian case law.", href: "/research" },
                { id: "r2", kind: "guide", title: "Matters Register", summary: "Browse matters.", href: "/matters" },
              ],
            } as any;
          },
        }}
        onNavigate={(dest) => navDests.push(dest)}
        onOpenTab={(t) => coreTabs.push(t)}
      />,
    ),
  );
  await pgTree.flush(6);
  assert.match(pgTree.textContent(), /usable response|Try loading again/i);
  await pgTree.press(pgTree.findPressableByLabel(/Reload|Retry/i)!);
  await pgTree.flush(6);
  assert.match(pgTree.textContent(), /Daily Cause List/);

  const getPgSearch = () => pgTree.findAllByType("TextInput")[0];
  // Short query (<2 chars) clears cleanly without calling API
  await pgTree.changeText(getPgSearch(), "a");
  await pgTree.flush(1);
  await pgTree.press(exactPressable(pgTree, "Search")!);
  await pgTree.flush(2);

  // Valid query: error -> empty with permission_message & suggestions -> results
  await pgTree.changeText(getPgSearch(), "research");
  await pgTree.flush(1);
  await pgTree.press(exactPressable(pgTree, "Search")!);
  await pgTree.flush(4);
  assert.match(pgTree.textContent(), /usable response|Try loading again/i);

  await pgTree.press(exactPressable(pgTree, "Search")!);
  await pgTree.flush(4);
  assert.match(pgTree.textContent(), /Admin topics hidden/);
  assert.match(pgTree.textContent(), /Try: hearings, vaults/);

  await pgTree.press(exactPressable(pgTree, "Search")!);
  await pgTree.flush(4);
  await pgTree.press("product-guide-result-r1");
  await pgTree.press("product-guide-result-r2");
  assert.deepEqual(navDests, ["research"]);
  assert.deepEqual(coreTabs, ["matters"]);
  pgTree.unmount();
});

test("BriefGuideAdminScreens AdminGovernanceScreen: capability gating, People/Edit/Offboard/Detail, Teams CRUD/Detail/Delete/Scoping, Walls, Holds & Reviews MFA error/cancel/retry, Firm Health", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const api = createMockMobileApi();

  // 1. Missing capabilities show explicit warning banners on People, Walls, Governance, and Health tabs
  const noCapTree = renderTree(
    wrap(
      <AdminGovernanceScreen
        repo={api.workflowsAdmin}
        capabilities={[]}
      />,
    ),
  );
  await noCapTree.flush(6);
  assert.match(noCapTree.textContent(), /company:manage_users/);
  await noCapTree.press(exactPressable(noCapTree, "Ethical Walls")!);
  await noCapTree.flush(3);
  assert.match(noCapTree.textContent(), /matter_access:manage/);
  await noCapTree.press(exactPressable(noCapTree, "Holds & Reviews")!);
  await noCapTree.flush(3);
  assert.match(noCapTree.textContent(), /legal_holds:manage/);
  await noCapTree.press(exactPressable(noCapTree, "Firm Health")!);
  await noCapTree.flush(3);
  assert.match(noCapTree.textContent(), /workspace:admin/);
  noCapTree.unmount();

  // 2. Full AdminGovernanceScreen lifecycle across all 5 tabs & sheets
  const ownerEmp: AdminEmployeeRecord = {
    company_id: TEST_COMPANY_ID,
    membership_id: "mem-owner",
    user_id: "u-owner",
    full_name: "Asha Managing Partner",
    email: "asha@firm.in",
    role: "owner",
    custom_role_id: null,
    custom_role_name: null,
    employment_status: "active",
    membership_active: true,
    user_active: true,
    department: "Management",
    designation: "Managing Partner",
    mobile: "+91 98000 00001",
    employee_code: "EMP-001",
    manager_membership_id: null,
    manager_name: null,
    joined_on: "2020-01-01",
    last_login_at: "2026-12-29T08:00:00Z",
    setup_sent_at: null,
    setup_completed_at: "2020-01-01T00:00:00Z",
    password_reset_sent_at: null,
    force_password_change: false,
    created_at: "2020-01-01T00:00:00Z",
    updated_at: "2026-12-29T08:00:00Z",
    teams: [{ team_id: "tm-1", team_name: "Delhi Litigation", team_slug: "delhi-litigation", is_lead: true, is_active: true }],
  };
  const invitedEmp: AdminEmployeeRecord = {
    ...ownerEmp,
    membership_id: "mem-inv",
    user_id: "u-inv",
    full_name: "Rohan Associate",
    email: "rohan@firm.in",
    role: "member",
    employment_status: "invited",
    designation: "Associate",
    department: "Litigation",
    employee_code: "EMP-002",
    teams: [],
  };
  const extraActiveEmps: AdminEmployeeRecord[] = Array.from({ length: 6 }, (_, i) => ({
    ...invitedEmp,
    membership_id: `mem-col-${i + 1}`,
    user_id: `u-col-${i + 1}`,
    full_name: `Colleague ${i + 1}`,
    email: `col${i + 1}@firm.in`,
    employment_status: "active",
  }));

  const teamRec: AdminTeamRecord = {
    id: "tm-1",
    name: "Delhi Litigation",
    slug: "delhi-litigation",
    kind: "team",
    department: "Dispute Resolution",
    practice_area: "Commercial",
    description: "Delhi HC litigation desk",
    is_active: true,
    member_count: 1,
    assigned_matter_count: 1,
    leader_membership_id: "mem-owner",
    leader_name: "Asha Managing Partner",
    leader_email: "asha@firm.in",
    is_current_user_lead: true,
    can_manage_members: true,
    members: [
      {
        id: "tmem-1",
        membership_id: "mem-owner",
        member_name: "Asha Managing Partner",
        member_email: "asha@firm.in",
        is_lead: true,
      },
    ],
  } as any;

  let failEmps = true;
  let failEmpAccess = true;
  let failEmpAudit = true;
  let failEmpUpdate = true;
  let failOffboardPrev = true;
  let offboardBlocked = true;
  let failOffboardCommit = true;
  let resendDelivered = false;

  let failTeamsList = true;
  let failScoping = true;
  let failCreateTeam = true;
  let failTeamDetail = true;
  let failTeamMut = true;
  let failEditTeam = true;
  let failDelImpact = true;
  let impactCanDelete = false;
  let failReassignMatters = true;
  let failDeleteTeam = true;

  let failWallAction = true;
  let holdAttempt = 0;
  let reviewDecideAttempt = 0;
  let reviewFinalizeAttempt = 0;
  let mfaVerifyAttempts = 0;
  let failAiPolicyToggle = true;

  const holdRecord: LegalHoldRecord = {
    id: "lh-1",
    title: "SEBI Investigation Hold",
    authority_reference: "SEBI/2026/09",
    scope: "matter",
    status: "draft",
    updated_at: "2026-12-20T00:00:00Z",
  } as any;

  const reviewCampaign = {
    id: "rev-1",
    title: "Q4 Matter Access Certification",
    target_title: "Sharma v. Acme",
    status: "open",
    version: 1,
    created_at: "2026-12-15T00:00:00Z",
    grants: [
      { id: "g-1", subject_label: "Rohan Associate", subject_type: "user" },
      { id: "g-2", subject_label: "Delhi Litigation", subject_type: "team" },
    ],
    decisions: [{ grant_id: "g-2", decision: "keep" }],
  };

  let allDecided = false;

  const mfaRequest: AuthorizedRequest = async <T,>(path: string): Promise<T> => {
    if (path.includes("mfa/step-up")) {
      mfaVerifyAttempts += 1;
      if (mfaVerifyAttempts === 1) {
        throw makeStatusError(422, "Invalid 6-digit authenticator code");
      }
      return { status: "verified", expires_at: "2026-12-31T23:59:59Z" } as unknown as T;
    }
    return {} as T;
  };

  const adminRepo: WorkflowsSpacesAdminRepository = {
    ...api.workflowsAdmin,
    employees: async () => {
      if (failEmps) {
        failEmps = false;
        throw makeStatusError(500, "Directory offline");
      }
      return [ownerEmp, invitedEmp, ...extraActiveEmps];
    },
    getEmployeeMatterAccess: async () => {
      if (failEmpAccess) {
        failEmpAccess = false;
        throw makeStatusError(500, "Access fetch failed");
      }
      return {
        teams: ownerEmp.teams,
        matters: [
          {
            matter_id: TEST_MATTER_ID,
            matter_code: "MAT-2026-001",
            matter_title: "Sharma v. Acme",
            is_walled: false,
            restricted_access: true,
            effective_access_level: "manage",
            is_assignee: true,
            has_grant: true,
            direct_access_level: "manage",
            team_sources: [{ source_type: "team", team_id: "tm-1", team_name: "Delhi Litigation", access_level: "edit" }],
          },
          {
            matter_id: "mat-walled",
            matter_code: "MAT-2026-009",
            matter_title: "Conflicted Deal",
            is_walled: true,
            restricted_access: true,
            effective_access_level: null,
            is_assignee: false,
            has_grant: false,
            direct_access_level: null,
            team_sources: [],
          },
        ],
      } as any;
    },
    getEmployeeAudit: async () => {
      if (failEmpAudit) {
        failEmpAudit = false;
        throw makeStatusError(500, "Audit fetch failed");
      }
      return {
        events: [
          { id: "ev-1", action: "employee.role.updated", result: "success", actor_label: "Asha", created_at: "2026-12-20T00:00:00Z" },
        ],
      } as any;
    },
    updateEmployee: async (_id, patch) => {
      if (failEmpUpdate) {
        failEmpUpdate = false;
        throw makeStatusError(422, "Duplicate employee code");
      }
      return { ...invitedEmp, full_name: patch.full_name } as any;
    },
    resendEmployeeSetup: async () => {
      if (!resendDelivered) {
        resendDelivered = true;
        return { delivered: false, delivery_error: "SMTP relay rejected" } as any;
      }
      return { delivered: true, delivery_error: null } as any;
    },
    resetEmployeePassword: async () => ({ delivered: true, delivery_error: null }) as any,
    previewEmployeeOffboarding: async (_id, payload) => {
      if (failOffboardPrev) {
        failOffboardPrev = false;
        throw makeStatusError(422, "Replacement inactive");
      }
      if (offboardBlocked) {
        offboardBlocked = false;
        return {
          can_commit: false,
          blockers: ["Reassign active ethical wall custodian first."],
          reassign_to: { membership_id: payload?.reassign_to_membership_id ?? null, full_name: "Colleague 1" },
          supported_objects: [],
          unsupported_objects: [],
        } as any;
      }
      return {
        can_commit: true,
        blockers: [],
        reassign_to: { membership_id: payload?.reassign_to_membership_id ?? null, full_name: "Colleague 1" },
        supported_objects: [{ object_type: "matter", id: TEST_MATTER_ID, label: "MAT-2026-001", relation: "Lead" }],
        unsupported_objects: [{ object_type: "audit_log", id: "aud-1", label: "Historical log" }],
      } as any;
    },
    commitEmployeeOffboarding: async () => {
      if (failOffboardCommit) {
        failOffboardCommit = false;
        throw makeStatusError(409, "Offboarding lock busy");
      }
      return { ok: true } as any;
    },
    teams: async () => {
      if (failTeamsList) {
        failTeamsList = false;
        throw makeStatusError(500, "Teams offline");
      }
      return {
        team_scoping_enabled: false,
        teams: [
          teamRec,
          { ...teamRec, id: "tm-2", name: "Mumbai Corporate", slug: "mumbai-corp", is_active: true, members: [] },
          { ...teamRec, id: "tm-3", name: "Archived Desk", slug: "archived-desk", is_active: false, members: [] },
        ],
      } as any;
    },
    setTeamScoping: async () => {
      if (failScoping) {
        failScoping = false;
        throw makeStatusError(500, "Scoping update failed");
      }
      return { ok: true } as any;
    },
    createTeam: async () => {
      if (failCreateTeam) {
        failCreateTeam = false;
        throw makeStatusError(500, "Slug conflict");
      }
      return teamRec as any;
    },
    getTeamDetail: async () => {
      if (failTeamDetail) {
        failTeamDetail = false;
        throw makeStatusError(500, "Team detail offline");
      }
      return {
        team: teamRec,
        permissions: { viewer_role: "owner", team_scoping_enabled: true, can_manage_members: true, rules: ["Owners can appoint leaders."] },
        assigned_matters: [
          {
            matter_id: TEST_MATTER_ID,
            matter_code: "MAT-2026-001",
            matter_title: "Sharma v. Acme",
            client_name: "Acme Ltd",
            status: "active",
            access_level: "view",
            assignment_source: "direct_grant",
            grant_id: "gr-1",
          },
        ],
        activity: [
          {
            id: "ta-1",
            summary: "Leader appointed",
            actor_name: "Asha",
            matter_code: "MAT-2026-001",
            created_at: "2026-12-20T00:00:00Z",
            previous_value: "None",
            new_value: "Asha",
          },
        ],
      } as any;
    },
    listEligibleTeamMembers: async () => ({
      members: [
        { membership_id: "mem-inv", full_name: "Rohan Associate", email: "rohan@firm.in", department: "Litigation", is_already_member: false },
      ],
    }) as any,
    listTeamAssignableMatters: async () => ({
      matters: [
        { matter_id: "mat-new-2", matter_code: "MAT-2026-002", matter_title: "Delta Award", client_name: "Delta", status: "active", current_access_level: null },
      ],
    }) as any,
    updateTeam: async (_id, patch) => {
      if (failEditTeam && patch.name) {
        failEditTeam = false;
        throw makeStatusError(422, "Team slug already used");
      }
      if (failTeamMut && !patch.name) {
        failTeamMut = false;
        throw makeStatusError(500, "Toggle failed");
      }
      return teamRec as any;
    },
    setTeamLeader: async () => ({ ok: true }) as any,
    addTeamMember: async () => ({ ok: true }) as any,
    setTeamMemberLead: async () => ({ ok: true }) as any,
    removeTeamMember: async () => ({ ok: true }) as any,
    bulkAssignTeamMatters: async () => ({ assigned_count: 1, updated_count: 0, access_level: "edit" }) as any,
    updateTeamMatterAccess: async () => ({ ok: true }) as any,
    removeTeamMatterAccess: async () => ({ ok: true }) as any,
    getTeamDeletionImpact: async () => {
      if (failDelImpact) {
        failDelImpact = false;
        throw makeStatusError(500, "Impact check failed");
      }
      if (!impactCanDelete) {
        return {
          can_delete: false,
          member_count: 1,
          scoped_matter_count: 2,
          live_ethical_wall_count: 1,
          live_access_grant_count: 1,
          blocked_by: ["scoped_matters"],
        } as any;
      }
      return {
        can_delete: true,
        member_count: 1,
        scoped_matter_count: 0,
        live_ethical_wall_count: 0,
        live_access_grant_count: 0,
        blocked_by: [],
      } as any;
    },
    reassignTeamMatters: async () => {
      if (failReassignMatters) {
        failReassignMatters = false;
        throw makeStatusError(409, "Reassign lock busy");
      }
      impactCanDelete = true;
      return { reassigned_primary_matter_count: 2 } as any;
    },
    deleteTeam: async () => {
      if (failDeleteTeam) {
        failDeleteTeam = false;
        throw makeStatusError(409, "Delete blocked");
      }
      return { ok: true } as any;
    },
    ethicalWalls: async () => ({
      walls: [
        {
          id: "w-1",
          matter_code: "MAT-2026-001",
          matter_title: "Sharma v. Acme",
          enforced: false,
          excluded_full_name: "Rohan Associate",
          excluded_email: "rohan@firm.in",
          reason: "Prior firm conflict",
        },
      ],
    }) as any,
    ownerProofWalls: async () => [
      {
        id: "opw-1",
        ethical_wall_id: "w-1",
        matter_code: "MAT-2026-001",
        approval_status: "pending_cosign",
        excluded_email: "rohan@firm.in",
        primary_custodian_name: "Asha",
        secondary_custodian_name: null,
      },
    ] as any,
    initiateOwnerProofWall: async () => {
      if (failWallAction) {
        failWallAction = false;
        throw makeStatusError(500, "Wall initiate failed");
      }
      return { ok: true } as any;
    },
    cosignOwnerProofWall: async () => ({ ok: true }) as any,
    legalHolds: async () => ({ holds: [holdRecord] }) as any,
    activateLegalHold: async () => {
      holdAttempt += 1;
      if (holdAttempt <= 2) {
        throw createMfaError(holdAttempt === 1 ? "step_up" : "legal_hold_change");
      }
      return { ok: true } as any;
    },
    accessReviewCampaigns: async () => [
      {
        ...reviewCampaign,
        decisions: allDecided
          ? [
              { grant_id: "g-1", decision: "revoke" },
              { grant_id: "g-2", decision: "keep" },
            ]
          : reviewCampaign.decisions,
      },
    ] as any,
    decideAccessReview: async () => {
      reviewDecideAttempt += 1;
      if (reviewDecideAttempt === 1) {
        throw createMfaError("step_up");
      }
      allDecided = true;
      return { ok: true } as any;
    },
    finalizeAccessReview: async () => {
      reviewFinalizeAttempt += 1;
      if (reviewFinalizeAttempt === 1) {
        throw createMfaError("step_up");
      }
      return { ok: true } as any;
    },
    storageGovernance: async () => ({
      state: "ok",
      used_bytes: 2 * 1024 * 1024 * 1024,
      quota_bytes: null,
      usage_by_matter: [
        { matter_id: TEST_MATTER_ID, matter_code: "MAT-001", used_bytes: 512, attachment_count: 1 },
        { matter_id: "m2", matter_code: "MAT-002", used_bytes: 2048, attachment_count: 2 },
        { matter_id: "m3", matter_code: "MAT-003", used_bytes: 3 * 1024 * 1024, attachment_count: 3 },
      ],
    }) as any,
    aiTokenGovernance: async () => ({
      firm_state: "ok",
      firm_used_tokens: 1_500_000,
      firm_quota_tokens: null,
      top_users: [
        { actor_membership_id: "mem-owner", user_label: "Asha", used_tokens: 5500, run_count: 12 },
        { actor_membership_id: "mem-inv", user_label: "Rohan", used_tokens: 400, run_count: 2 },
      ],
    }) as any,
    tenantAiPolicy: async () => ({
      policy_version: 3,
      workspace_assistant_enabled: true,
      predictive_bench_strategy_enabled: false,
      zero_data_retention_required: true,
      assistant_retention_days: 30,
    }) as any,
    updateTenantAiPolicy: async () => {
      if (failAiPolicyToggle) {
        failAiPolicyToggle = false;
        throw makeStatusError(500, "Policy version stale");
      }
      return { ok: true } as any;
    },
  };

  const backRef = { current: null as (() => boolean) | null };
  const tree = renderTree(
    wrap(
      <AdminGovernanceScreen
        repo={adminRepo}
        request={mfaRequest}
        capabilities={ADMIN_CAPABILITIES}
        actorRole="owner"
        actorMembershipId="mem-owner"
        backHandler={backRef}
      />,
    ),
  );
  await tree.flush(6);
  assert.match(tree.textContent(), /usable response|Try loading again/i);
  await tree.press(tree.findPressableByLabel(/Reload|Retry/i)!);
  await tree.flush(6);
  assert.match(tree.textContent(), /Asha Managing Partner/);

  // EmployeeDetailSheet: Profile -> Matter Access (error) -> Activity (error) -> close -> reopen success
  await tree.press("admin-employee-view-mem-owner");
  await tree.flush(6);
  await tree.press(tree.findPressableByLabel(/Matter Access/i)!);
  await tree.flush(2);
  assert.match(tree.textContent(), /usable response|Try loading again/i);
  await tree.press(tree.findPressableByLabel(/Activity/i)!);
  await tree.flush(2);
  assert.equal(backRef.current?.(), true);
  await tree.flush(3);

  await tree.press("admin-employee-view-mem-owner");
  await tree.flush(6);
  await tree.press(tree.findPressableByLabel(/Matter Access/i)!);
  await tree.flush(2);
  assert.match(tree.textContent(), /Sharma v\. Acme/);
  assert.match(tree.textContent(), /Conflicted Deal/);
  await tree.press(tree.findPressableByLabel(/Activity/i)!);
  await tree.flush(2);
  assert.match(tree.textContent(), /Role Updated/i);
  assert.equal(backRef.current?.(), true);
  await tree.flush(3);

  // EditEmployeeSheet on owner (shows info banner) -> close -> EditEmployeeSheet on member (short name, invalid date, API error, success)
  await tree.press("admin-employee-edit-mem-owner");
  await tree.flush(3);
  assert.match(tree.textContent(), /Owner role and employment status cannot be changed here/);
  await tree.press("admin-edit-emp-cancel");
  await tree.flush(3);

  await tree.press("admin-employee-edit-mem-inv");
  await tree.flush(3);
  await tree.changeText("admin-edit-emp-name", "A");
  await tree.press("admin-edit-emp-save");
  await tree.flush(2);
  assert.match(tree.textContent(), /Employee name must be at least 2 characters/);
  await tree.changeText("admin-edit-emp-name", "Rohan Senior");
  await tree.changeText("admin-edit-emp-joined", "not-a-date");
  await tree.press("admin-edit-emp-save");
  await tree.flush(2);
  assert.match(tree.textContent(), /YYYY-MM-DD/);
  await tree.changeText("admin-edit-emp-joined", "2025-05-01");
  await tree.press("admin-edit-emp-role-partner");
  await tree.press("admin-edit-emp-status-active");
  await tree.press("admin-edit-emp-save");
  await tree.flush(4);
  assert.match(tree.textContent(), /Duplicate employee code/);
  await tree.press("admin-edit-emp-save");
  await tree.flush(6);

  // Resend Setup ConfirmSheet: delivered=false inline error -> retry success
  await tree.press(tree.findPressableByLabel(/Resend Setup/i)!);
  await tree.flush(3);
  await tree.press("admin-emp-action-confirm-confirm");
  await tree.flush(4);
  assert.match(tree.textContent(), /SMTP relay rejected/);
  await tree.press("admin-emp-action-confirm-confirm");
  await tree.flush(6);

  // OffboardEmployeeSheet: candidate search (>5 cols), preview error -> blocked -> unblocked -> confirm switch -> commit error -> commit success
  await tree.press("admin-employee-offboard-mem-inv");
  await tree.flush(6);
  assert.ok(tree.queryByTestId("admin-offboard-candidate-search"));
  await tree.changeText("admin-offboard-candidate-search", "Colleague 1");
  await tree.flush(2);
  await tree.press("admin-offboard-replacement-mem-col-1");
  await tree.changeText("admin-offboard-notes", "Handover complete");

  await tree.press("admin-offboard-preview-btn");
  await tree.flush(4);
  assert.match(tree.textContent(), /Replacement inactive/);
  await tree.press("admin-offboard-preview-btn");
  await tree.flush(4);
  assert.match(tree.textContent(), /Reassign active ethical wall custodian first/);
  await tree.press("admin-offboard-preview-btn");
  await tree.flush(4);
  tree.findByTestId("admin-offboard-confirm-switch").props.onValueChange?.(true);
  await tree.flush(2);
  await tree.press("admin-offboard-commit-btn");
  await tree.flush(4);
  assert.match(tree.textContent(), /Offboarding lock busy/);
  await tree.press("admin-offboard-commit-btn");
  await tree.flush(6);

  // Teams tab: error -> Retry -> filters -> scoping confirm cancel/error/success -> create team validation/error/success
  await tree.press(exactPressable(tree, "Teams")!);
  await tree.flush(6);
  assert.match(tree.textContent(), /usable response|Try loading again/i);
  await tree.press(tree.findPressableByLabel(/Reload|Retry/i)!);
  await tree.flush(6);

  await tree.press("admin-teams-filter-inactive");
  await tree.flush(2);
  assert.match(tree.textContent(), /Archived Desk/);
  await tree.press("admin-teams-filter-all");
  await tree.flush(2);

  // Scoping switch -> cancel -> reopen -> error -> success
  const scopingSwitch = tree.findAllByType("Switch").find((s: any) =>
    /Team-Scoped Matter Visibility/i.test(String(s.props?.accessibilityLabel ?? "")),
  )!;
  scopingSwitch.props.onValueChange?.(true);
  await tree.flush(3);
  await tree.press(tree.findPressableByLabel(/Cancel/i)!);
  await tree.flush(2);
  scopingSwitch.props.onValueChange?.(true);
  await tree.flush(3);
  await tree.press("admin-scoping-confirm-confirm");
  await tree.flush(4);
  assert.match(tree.textContent(), /usable response|Try loading again/i);
  await tree.press("admin-scoping-confirm-confirm");
  await tree.flush(6);

  // Create team validation -> auto slug -> API error -> success
  await tree.press("admin-create-team");
  await tree.flush(3);
  await tree.press("admin-create-team-submit");
  await tree.flush(2);
  assert.match(tree.textContent(), /lowercase hyphenated slug/);
  await tree.changeText("admin-create-team-name", "Bengaluru IP Desk");
  await tree.changeText("admin-create-team-department", "IP");
  await tree.press("admin-create-team-submit");
  await tree.flush(4);
  assert.match(tree.textContent(), /usable response|Try loading again/i);
  await tree.press("admin-create-team-submit");
  await tree.flush(6);

  // TeamDetailSheet: load error -> reopen -> Overview toggle error/success -> Members (leader picker, add/remove member, toggle lead) -> Matters (assign & remove grant) -> Activity
  await tree.press("admin-team-view-tm-1");
  await tree.flush(6);
  assert.ok(tree.queryByTestId("admin-team-detail-load-error"));
  assert.equal(backRef.current?.(), true);
  await tree.flush(3);

  await tree.press("admin-team-view-tm-1");
  await tree.flush(6);
  tree.findByTestId("admin-team-active-switch").props.onValueChange?.(false);
  await tree.flush(4);
  assert.ok(tree.queryByTestId("admin-team-detail-error"));
  tree.findByTestId("admin-team-active-switch").props.onValueChange?.(true);
  await tree.flush(4);

  await tree.press("admin-team-tab-members");
  await tree.flush(6);
  await tree.press("admin-team-leader-picker-trigger");
  await tree.flush(4);
  await tree.press(tree.findPressableByLabel(/Rohan Associate/i)!);
  await tree.flush(3);
  await tree.press("admin-team-save-leader-btn");
  await tree.flush(4);
  tree.findByTestId("admin-team-add-as-lead-switch").props.onValueChange?.(true);
  await tree.press("admin-team-add-member-mem-inv");
  await tree.flush(4);
  tree.findByTestId("admin-team-member-lead-tmem-1").props.onValueChange?.(false);
  await tree.flush(4);
  await tree.press("admin-team-member-remove-mem-owner");
  await tree.flush(2);
  await tree.press("admin-team-member-remove-confirm-mem-owner");
  await tree.flush(4);

  await tree.press("admin-team-tab-matters");
  await tree.flush(4);
  await tree.press("admin-team-toggle-assign-matters");
  await tree.flush(6);
  await tree.press("admin-team-assignable-matter-mat-new-2");
  await tree.press("admin-team-bulk-assign-submit");
  await tree.flush(4);
  await tree.press(`admin-team-remove-matter-${TEST_MATTER_ID}`);
  await tree.flush(2);
  await tree.press(`admin-team-remove-matter-cancel-${TEST_MATTER_ID}`);
  await tree.flush(2);
  await tree.press(`admin-team-remove-matter-${TEST_MATTER_ID}`);
  await tree.flush(2);
  await tree.press(`admin-team-remove-matter-confirm-${TEST_MATTER_ID}`);
  await tree.flush(4);

  await tree.press("admin-team-tab-activity");
  await tree.flush(3);
  assert.match(tree.textContent(), /Leader appointed/);
  assert.equal(backRef.current?.(), true);
  await tree.flush(3);

  // EditTeamSheet: validation -> API error -> success
  await tree.press("admin-team-edit-tm-1");
  await tree.flush(3);
  await tree.changeText("admin-edit-team-name", "X");
  await tree.press("admin-edit-team-save");
  await tree.flush(2);
  await tree.changeText("admin-edit-team-name", "Delhi Litigation Updated");
  await tree.press("admin-edit-team-save");
  await tree.flush(4);
  assert.match(tree.textContent(), /Team slug already used/);
  await tree.press("admin-edit-team-save");
  await tree.flush(6);

  // DeleteTeamSheet: impact error -> Check Again -> blocked + reassign error -> reassign success -> confirm delete error -> delete success
  await tree.press("admin-team-delete-tm-1");
  await tree.flush(6);
  await tree.press(tree.findPressableByLabel(/Check Again/i)!);
  await tree.flush(6);
  assert.ok(tree.queryByTestId("admin-team-reassign-box"));
  await tree.press("admin-team-reassign-opt-tm-2");
  await tree.press("admin-team-reassign-submit");
  await tree.flush(4);
  assert.match(tree.textContent(), /Reassign lock busy/);
  await tree.press("admin-team-reassign-submit");
  await tree.flush(6);
  tree.findByTestId("admin-team-delete-confirm-switch").props.onValueChange?.(true);
  await tree.flush(2);
  await tree.press("admin-team-delete-confirm");
  await tree.flush(4);
  assert.match(tree.textContent(), /Delete blocked/);
  await tree.press("admin-team-delete-confirm");
  await tree.flush(6);

  // Ethical Walls tab: Initiate error -> success + Co-Sign success
  await tree.press(exactPressable(tree, "Ethical Walls")!);
  await tree.flush(6);
  await tree.press(tree.findPressableByLabel(/Initiate Owner-Proof Wall/i)!);
  await tree.flush(3);
  await tree.press("admin-wall-action-confirm-confirm");
  await tree.flush(4);
  assert.match(tree.textContent(), /usable response|Try loading again/i);
  await tree.press("admin-wall-action-confirm-confirm");
  await tree.flush(6);

  await tree.press(tree.findPressableByLabel(/Co-Sign & Activate/i)!);
  await tree.flush(3);
  await tree.press("admin-wall-action-confirm-confirm");
  await tree.flush(6);

  // Holds & Reviews tab: MFA step-up error -> cancel -> retry success for Legal Hold, Access Review Decide & Finalize
  await tree.press(exactPressable(tree, "Holds & Reviews")!);
  await tree.flush(6);

  // Legal hold -> MFA challenge -> invalid code error -> Cancel MFA -> re-trigger -> valid recovery code succeeds
  await tree.press(tree.findPressableByLabel(/Approve & Activate Hold/i)!);
  await tree.flush(3);
  await tree.press("admin-hold-activate-confirm-confirm");
  await sleep(30);
  await tree.flush(6);
  assert.ok(tree.queryByTestId("admin-mfa-step-up-sheet"));
  await tree.changeText("admin-mfa-step-up-sheet-code-input", "111111");
  await tree.press("admin-mfa-step-up-sheet-submit");
  await tree.flush(4);
  assert.match(tree.textContent(), /Invalid 6-digit authenticator code/);
  await tree.press("admin-mfa-step-up-sheet-cancel");
  await tree.flush(3);
  assert.equal(tree.queryByTestId("admin-mfa-step-up-sheet"), null);

  await tree.press(tree.findPressableByLabel(/Approve & Activate Hold/i)!);
  await tree.flush(3);
  await tree.press("admin-hold-activate-confirm-confirm");
  await sleep(30);
  await tree.flush(6);
  await tree.press("admin-mfa-step-up-sheet-method-recovery");
  await tree.changeText("admin-mfa-step-up-sheet-code-input", "REC-998877");
  await tree.press("admin-mfa-step-up-sheet-submit");
  await tree.flush(6);
  assert.match(tree.textContent(), /SEBI Investigation Hold.*activated/);

  // Access review decision: short note validation -> MFA step-up -> succeeds -> Finalize campaign via MFA step-up
  await tree.press(exactPressable(tree, "Revoke")!);
  await tree.flush(3);
  const noteInput = tree.findAllByType("TextInput").find((n: any) =>
    /Document why access is retained/i.test(String(n.props?.placeholder ?? "")),
  )!;
  await tree.changeText(noteInput, "No");
  await tree.press("admin-review-decision-confirm-confirm");
  await tree.flush(2);
  assert.match(tree.textContent(), /at least 5 characters/);

  await tree.changeText(noteInput, "Engagement ended on matter closure");
  await tree.press("admin-review-decision-confirm-confirm");
  await sleep(30);
  await tree.flush(6);
  assert.ok(tree.queryByTestId("admin-mfa-step-up-sheet"));
  await tree.changeText("admin-mfa-step-up-sheet-code-input", "654321");
  await tree.press("admin-mfa-step-up-sheet-submit");
  await tree.flush(6);
  assert.match(tree.textContent(), /Recorded Revoke for Rohan Associate/);

  await tree.press(tree.findPressableByLabel(/Finalize Campaign/i)!);
  await tree.flush(3);
  await tree.press("admin-review-finalize-confirm-confirm");
  await sleep(30);
  await tree.flush(6);
  assert.ok(tree.queryByTestId("admin-mfa-step-up-sheet"));
  await tree.changeText("admin-mfa-step-up-sheet-code-input", "654321");
  await tree.press("admin-mfa-step-up-sheet-submit");
  await tree.flush(6);
  assert.match(tree.textContent(), /Access review campaign finalized/);

  // Firm Health tab: formatBytes/formatCompactTokens + AI policy switch error & success
  await tree.press(exactPressable(tree, "Firm Health")!);
  await tree.flush(6);
  assert.match(tree.textContent(), /2\.00 GB used of Unlimited/);
  assert.match(tree.textContent(), /1\.50M used of Unlimited/);
  assert.match(tree.textContent(), /5\.5K/);
  const policySwitches = tree.findAllByType("Switch");
  assert.ok(policySwitches.length >= 2);
  policySwitches[0].props.onValueChange?.(false);
  await tree.flush(4);
  policySwitches[1].props.onValueChange?.(true);
  await tree.flush(6);
  assert.match(tree.textContent(), /Tenant AI policy updated/);
  tree.unmount();
});

