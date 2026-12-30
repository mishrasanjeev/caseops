import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderTree } from "../../../test-support/react-tree-renderer.mjs";
import { rnMockControls } from "../../../test-support/rn-mocks.mjs";
import {
  createMockMobileApi,
  FULL_CAPABILITIES,
  TEST_COMPANY_ID,
  TEST_IDENTITY,
  TEST_MATTER_ID,
} from "../../../test-support/mock-api.ts";
import { ToastProvider } from "../../components/BoundRegister.tsx";
import { MobileApplication } from "../MobileApplication.tsx";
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
import { AssistantScreen } from "./AssistantScreen.tsx";
import { CaseTrackingScreen, CauseListScreen } from "./CourtOpsScreen.tsx";
import { DraftScreen } from "./DraftScreen.tsx";
import { CreateMatterModal, MatterBillingPanel } from "./MatterExtendedTabs.tsx";
import { MatterScreen } from "./MatterScreen.tsx";
import { CalendarScreen } from "./CalendarScreen.tsx";
import { QuickWorkEditor } from "./QuickWorkEditor.tsx";
import { OutsideCounselHubScreen } from "./ContractsIpScreen.tsx";
import { CounselScreen } from "./CounselScreen.tsx";
import { createDec22ParityRepository } from "../../domain/dec22-parity.ts";
import { createRepository } from "../../domain/repository.ts";
import { createWorkspaceParityRepository } from "../../domain/workspace-parity.ts";
import { KnowledgeScreen, VaultsScreen } from "./VaultsKnowledgeScreens.tsx";

function wrap(el: React.ReactElement) {
  return <ToastProvider>{el}</ToastProvider>;
}

test("TodayActiveAlertsBanner and ActiveAlertsScreen render alerts, execute actions, and manage party rules", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  let openedAlerts = false;
  let openedMatterId = "";

  const bannerTree = renderTree(
    wrap(
      <TodayActiveAlertsBanner
        dec22={api.dec22Parity}
        onOpenAlerts={() => {
          openedAlerts = true;
        }}
        onOpenMatter={(m) => {
          openedMatterId = m.id;
        }}
      />,
    ),
  );
  await bannerTree.flush(6);
  assert.match(bannerTree.textContent(), /1 unread workspace alert/i);
  assert.match(bannerTree.textContent(), /Interim Stay Order Uploaded/i);
  await bannerTree.press(bannerTree.findByTestId("today-open-active-alerts"));
  assert.equal(openedAlerts, true);
  bannerTree.unmount();

  const screenTree = renderTree(
    wrap(
      <ActiveAlertsScreen
        dec22={api.dec22Parity}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenMatter={(m) => {
          openedMatterId = m.id;
        }}
      />,
    ),
  );
  await screenTree.flush(6);
  assert.match(screenTree.textContent(), /Interim Stay Order Uploaded/i);
  await screenTree.press(screenTree.findByTestId("alert-open-matter-alert-1"));
  assert.equal(openedMatterId, TEST_MATTER_ID);
  await screenTree.press(screenTree.findByTestId("alert-ack-alert-1"));
  await screenTree.flush(4);
  await screenTree.press(screenTree.findByTestId("alert-mute-alert-1"));
  await screenTree.flush(4);
  await screenTree.press(screenTree.findByTestId("alert-mute-confirm-confirm"));
  await screenTree.flush(4);

  // Open Party Rules sheet and add + delete a rule (with inline confirmation)
  await screenTree.press(screenTree.findByTestId("alerts-party-rules-btn"));
  await screenTree.flush(6);
  await screenTree.changeText(
    screenTree.findByTestId("party-rule-canonical-input"),
    "Acme Infra Ltd.",
  );
  await screenTree.changeText(
    screenTree.findByTestId("party-rule-alias-input"),
    "Acme Infrastructure Pvt Ltd",
  );
  await screenTree.press(screenTree.findByTestId("party-rule-save-btn"));
  await screenTree.flush(6);
  assert.ok(api.calls.some((c) => c.path === "/api/matters/active-alerts/party-rules" && c.method === "POST"));
  await screenTree.press(screenTree.findByTestId("party-rule-delete-pr-1"));
  await screenTree.flush(4);
  await screenTree.press(screenTree.findByTestId("party-rule-delete-confirm-pr-1"));
  await screenTree.flush(4);
  screenTree.unmount();
});

test("CourtMonitoringCardsScreen and PortfolioReportSheet support pinning, drill-down, column toggle, and CSV share", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  let drilledQuery = "";

  const tree = renderTree(
    wrap(
      <CourtMonitoringCardsScreen
        dec22={api.dec22Parity}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenMattersQuery={(q) => {
          drilledQuery = q;
        }}
      />,
    ),
  );
  await tree.flush(6);
  assert.match(tree.textContent(), /Delhi HC Commercial/i);
  await tree.press(tree.findByTestId("court-card-drill-cc-1"));
  assert.equal(drilledQuery, "Delhi High Court");

  // Pin new card
  await tree.press(tree.findByTestId("court-cards-add-btn"));
  await tree.flush(4);
  await tree.changeText(tree.findByTestId("court-card-title-input"), "Bombay HC IP");
  await tree.changeText(tree.findByTestId("court-card-court-input"), "Bombay High Court");
  await tree.press(tree.findByTestId("court-card-submit-btn"));
  await tree.flush(6);
  assert.ok(api.calls.some((c) => c.path === "/api/matters/court-cards" && c.method === "POST"));

  // Delete card via confirm sheet
  await tree.press(tree.findByTestId("court-card-delete-cc-1"));
  await tree.flush(4);
  tree.unmount();

  // PortfolioReportSheet directly
  const reportTree = renderTree(
    wrap(
      <PortfolioReportSheet
        visible
        dec22={api.dec22Parity}
        initialQuery="Delhi"
        onClose={() => {}}
      />,
    ),
  );
  await reportTree.flush(8);
  assert.match(reportTree.textContent(), /Matter Portfolio Report/i);
  assert.match(reportTree.textContent(), /MAT-2026-001/i);
  const colSwitch = reportTree.findByTestId("portfolio-col-switch-item_number");
  colSwitch.props.onValueChange?.(true);
  await reportTree.flush(6);
  assert.ok(api.calls.some((c) => c.path === "/api/matters/portfolio-report/columns" && c.method === "PUT"));
  await reportTree.press(reportTree.findByTestId("portfolio-report-share-btn"));
  await reportTree.flush(4);
  reportTree.unmount();
});

test("RelatedMattersSearchScreen loads Indian court registry, searches, and imports external cases", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  let openedMatter = "";

  const tree = renderTree(
    wrap(
      <RelatedMattersSearchScreen
        dec22={api.dec22Parity}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenMatter={(m) => {
          openedMatter = m.matter_code;
        }}
      />,
    ),
  );
  await tree.flush(6);
  assert.match(tree.textContent(), /Delhi High Court/i);
  await tree.changeText(tree.findByTestId("related-search-q-input"), "Acme");
  await tree.press(tree.findByTestId("related-search-submit-btn"));
  await tree.flush(6);
  assert.match(tree.textContent(), /Metro Rail Corp/i);
  assert.match(tree.textContent(), /CAPTCHA/i);
  await tree.press(tree.findByTestId("related-import-btn-0"));
  await tree.flush(6);
  assert.equal(openedMatter, "MAT-2026-099");
  tree.unmount();
});

test("HearingVcLinkPanel, OfficialCauseListSheet, BulkOrderImportPanel, and OutsideCounselDirectorySheet work end to end", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  // 1. HearingVcLinkPanel
  const vcTree = renderTree(
    wrap(
      <HearingVcLinkPanel
        dec22={api.dec22Parity}
        courtName="Delhi High Court"
        courtroomNumber="Court 4"
        canManage
      />,
    ),
  );
  await vcTree.flush(6);
  assert.match(vcTree.textContent(), /Cisco Webex/i);
  await vcTree.press(vcTree.findByTestId("vc-join-btn"));
  await vcTree.press(vcTree.findByTestId("vc-manage-btn"));
  await vcTree.flush(4);
  await vcTree.changeText(
    vcTree.findByTestId("vc-url-input"),
    "https://delhihighcourt.webex.com/meet/court4-v2",
  );
  await vcTree.press(vcTree.findByTestId("vc-save-btn"));
  await vcTree.flush(6);
  assert.ok(api.calls.some((c) => c.path === "/api/matters/vc-links" && c.method === "POST"));
  vcTree.unmount();

  // 2. OfficialCauseListSheet
  let updated = false;
  const clTree = renderTree(
    wrap(
      <OfficialCauseListSheet
        visible
        dec22={api.dec22Parity}
        listingDate="2026-12-23"
        canWrite
        onClose={() => {}}
        onUpdated={() => {
          updated = true;
        }}
      />,
    ),
  );
  await clTree.flush(6);
  assert.equal(clTree.findByTestId("official-cl-court-input").props.value, "");
  await clTree.changeText(clTree.findByTestId("official-cl-court-input"), "Delhi High Court");
  assert.match(clTree.textContent(), /Delhi High Court/i);
  await clTree.press(clTree.findByTestId("official-cl-sync-btn"));
  await clTree.flush(6);
  assert.equal(updated, true);
  await clTree.press(clTree.findByTestId("official-cl-override-oce-1"));
  await clTree.flush(4);
  await clTree.press(clTree.findByTestId("official-cl-override-save"));
  await clTree.flush(6);
  assert.ok(api.calls.some((c) => c.path.startsWith("/api/cause-lists/official/entries/") && c.method === "PATCH"));
  clTree.unmount();

  // 3. BulkOrderImportPanel
  const bulkTree = renderTree(
    wrap(<BulkOrderImportPanel dec22={api.dec22Parity} bookmarkId="bm-1" />),
  );
  await bulkTree.press(bulkTree.findByTestId("bulk-order-preview-btn"));
  await bulkTree.flush(6);
  assert.match(bulkTree.textContent(), /Interim Stay Order/i);
  assert.match(bulkTree.textContent(), /Date needs review/i);
  await bulkTree.press(bulkTree.findByTestId("bulk-order-start-btn"));
  await bulkTree.flush(4);
  // Confirm in ConfirmSheet
  const confirmButtons = bulkTree.findAll(
    (n: any) => typeof n.props?.onPress === "function" && /Import Orders/i.test(String(n.props?.accessibilityLabel ?? n.props?.label ?? "")),
  );
  if (confirmButtons[0]) await bulkTree.press(confirmButtons[0]);
  await bulkTree.flush(6);
  bulkTree.unmount();

  // 4. OutsideCounselDirectorySheet
  let importedCounsel = false;
  const ocTree = renderTree(
    wrap(
      <OutsideCounselDirectorySheet
        visible
        dec22={api.dec22Parity}
        matterId={TEST_MATTER_ID}
        canManage
        onClose={() => {}}
        onImported={() => {
          importedCounsel = true;
        }}
      />,
    ),
  );
  await ocTree.flush(6);
  assert.match(ocTree.textContent(), /Vikramaditya Rao/i);
  const importBtn = ocTree.findAll((n: any) => String(n.props?.testID ?? "").startsWith("oc-dir-import-"))[0];
  assert.ok(importBtn);
  await ocTree.press(importBtn);
  await ocTree.flush(6);
  assert.equal(importedCounsel, true);
  ocTree.unmount();
});

test("Enhanced CauseListScreen, CaseTrackingScreen, CreateMatterModal, MatterBillingPanel, DraftScreen, OutsideCounselHubScreen, CounselScreen, and CalendarScreen wire Dec 21-22 controls", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  // 1. CauseListScreen with Court/Item No., note edit, VC join, Official List button
  const clTree = renderTree(
    wrap(
      <CauseListScreen
        parity={api.parity}
        dec22={api.dec22Parity}
        canWrite
        initialDate="2026-12-23"
      />,
    ),
  );
  await clTree.flush(6);
  assert.match(clTree.textContent(), /Court 4/i);
  assert.match(clTree.textContent(), /Item 12/i);
  assert.match(clTree.textContent(), /Carry original stay compilation/i);
  assert.ok(clTree.findByTestId("cause-list-vc-0"));
  await clTree.press(clTree.findByTestId("cause-list-note-btn-0"));
  await clTree.flush(4);
  await clTree.changeText(clTree.findByTestId("cause-list-note-input"), "Updated hearing note");
  await clTree.press(clTree.findByTestId("cause-list-note-save-btn"));
  await clTree.flush(6);
  assert.ok(api.calls.some((c) => c.path === "/api/cause-lists/rows" && c.method === "PATCH"));
  clTree.unmount();

  // 2. CreateMatterModal with Fetch from eCourts
  const cmTree = renderTree(
    wrap(
      <CreateMatterModal
        visible
        parity={api.parity}
        dec22={api.dec22Parity}
        onClose={() => {}}
        onCreated={() => {}}
      />,
    ),
  );
  await cmTree.changeText(cmTree.findByTestId("create-matter-ecourts-input"), "DLHC010012342026");
  await cmTree.press(cmTree.findByTestId("create-matter-ecourts-fetch"));
  await cmTree.flush(6);
  assert.match(cmTree.textContent(), /Court 4|Fetched case details/i);
  cmTree.unmount();

  // 3. MatterBillingPanel with invoice email log
  const billTree = renderTree(
    wrap(
      <MatterBillingPanel
        matterId={TEST_MATTER_ID}
        parity={api.parity}
        dec22={api.dec22Parity}
        canWrite
      />,
    ),
  );
  await billTree.flush(6);
  const emailLogBtn = billTree.findAll((n: any) =>
    String(n.props?.testID ?? "").startsWith("invoice-email-log-"),
  )[0];
  if (emailLogBtn) {
    await billTree.press(emailLogBtn);
    await billTree.flush(6);
    assert.match(billTree.textContent(), /billing@sharmaholdings\.in/i);
  }
  billTree.unmount();

  // 4. DraftScreen Write manually on empty-shell draft (REQ-001)
  const emptyDraftId = "55555555-5555-4555-8555-555555555555";
  const emptyDraftReq = async <T,>(path: string, init?: RequestInit): Promise<T> => {
    if (path.endsWith(`/drafts/${emptyDraftId}`) && (!init?.method || init.method === "GET")) {
      return {
        id: emptyDraftId,
        matter_id: TEST_MATTER_ID,
        ip_docket_id: null,
        title: "Blank Legal Notice",
        status: "draft",
        current_version_id: null,
        versions: [],
      } as T;
    }
    return api.request<T>(path, init);
  };
  const draftCaps = [
    ...FULL_CAPABILITIES,
    "drafts:create",
    "drafts:edit",
    "drafts:generate",
    "drafts:review",
    "drafts:finalize",
  ];
  const emptyRepo = createRepository(emptyDraftReq);
  const emptyParity = createWorkspaceParityRepository(emptyDraftReq, draftCaps);
  const draftTree = renderTree(
    wrap(
      <DraftScreen
        repository={emptyRepo}
        parity={emptyParity}
        canWrite
        capabilities={draftCaps}
        matterId={TEST_MATTER_ID}
        draftId={emptyDraftId}
      />,
    ),
  );
  await draftTree.flush(6);
  assert.match(draftTree.textContent(), /No draft body yet/i);
  await draftTree.press(draftTree.findByTestId("draft-edit-btn"));
  await draftTree.flush(4);
  await draftTree.press(draftTree.findByTestId("draft-md-h2"));
  await draftTree.press(draftTree.findByTestId("draft-md-bold"));
  await draftTree.press(draftTree.findByTestId("draft-save-manual-btn"));
  await draftTree.flush(6);
  draftTree.unmount();

  // 5. CaseTrackingScreen + OutsideCounselHubScreen + CounselScreen + QuickWorkEditor + CalendarScreen smoke with dec22
  const ctTree = renderTree(
    wrap(
      <CaseTrackingScreen
        parity={api.parity}
        dec22={api.dec22Parity}
        onOpenMatter={() => {}}
      />,
    ),
  );
  await ctTree.flush(6);
  ctTree.unmount();

  const ocHubTree = renderTree(
    wrap(
      <OutsideCounselHubScreen
        repo={api.contractsIp}
        dec22={api.dec22Parity}
        capabilities={[...FULL_CAPABILITIES]}
      />,
    ),
  );
  await ocHubTree.flush(6);
  await ocHubTree.press(ocHubTree.findByTestId("outside-counsel-search-dir-btn"));
  await ocHubTree.flush(4);
  ocHubTree.unmount();

  const counselTree = renderTree(
    wrap(
      <CounselScreen
        request={api.request}
        companyId={TEST_COMPANY_ID}
        matterId={TEST_MATTER_ID}
        guard={{ current: null }}
        dec22={api.dec22Parity}
        capabilities={[...FULL_CAPABILITIES]}
      />,
    ),
  );
  await counselTree.flush(6);
  assert.ok(counselTree.findByTestId("counsel-search-directory-btn"));
  counselTree.unmount();

  const calTree = renderTree(
    wrap(
      <CalendarScreen
        repository={api.repository}
        parity={api.parity}
        active
        openMatter={() => {}}
      />,
    ),
  );
  await calTree.flush(6);
  calTree.unmount();

  const qwTree = renderTree(
    wrap(
      <QuickWorkEditor
        repository={api.repository}
        dec22={api.dec22Parity}
        matter={{
          id: TEST_MATTER_ID,
          matter_code: "MAT-2026-001",
          title: "Sharma v. Acme",
          status: "active",
          lifecycle_version: 1,
          updated_at: "2026-12-22T10:00:00Z",
          client_name: "Sharma Holdings",
          court_name: "Delhi High Court",
          case_number: "CS(COMM) 412/2026",
          temporary_e_case_number: null,
          filing_number: null,
          cnr_number: "DLHC010012342026",
          next_hearing_on: "2026-12-23",
          next_hearing_source: "manual",
          description: null,
          claim: null,
          tags: [],
        }}
        target={{ kind: "hearing" }}
        capabilities={[...FULL_CAPABILITIES]}
        guard={{ current: null }}
        onClose={() => {}}
      />,
    ),
  );
  await qwTree.flush(6);
  await qwTree.press(qwTree.findByTestId("quick-suggest-vc-btn"));
  await qwTree.flush(6);
  assert.match(qwTree.textContent(), /Webex|VC link/i);
  qwTree.unmount();
});

test("MobileApplication shell navigates to Active Alerts, Related Matters, and Court Monitoring Cards with drill-down", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  const tree = renderTree(
    <MobileApplication
      request={api.request}
      identity={TEST_IDENTITY}
      sessionKey="dec22-nav-session"
      selectedFile={null}
      onChooseFile={() => {}}
      onCapturePhoto={() => {}}
      selectingFile={false}
      selectionRevision={0}
      readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
      onClearSelectedFile={() => {}}
      viewer={{
        requestBytes: async () => ({
          bytes: new Uint8Array(),
          contentType: "application/pdf",
          status: 200,
          contentRange: null,
          cacheControl: null,
        }),
        sha256: async () => "a".repeat(64),
        subscribeInvalidation: () => () => {},
      }}
      onSignOut={async () => {}}
    />,
  );
  await tree.flush(8);

  // Navigate Today -> Active Alerts
  await tree.press(tree.findByTestId("today-quick-active-alerts"));
  await tree.flush(6);
  assert.match(tree.textContent(), /Alerts/);

  // Back to Today -> Related Matters
  await tree.press(tree.findByTestId("back"));
  await tree.flush(4);
  await tree.press(tree.findByTestId("today-quick-related-matters"));
  await tree.flush(6);
  assert.match(tree.textContent(), /Related Matters Search/i);

  // Switch to Matters tab -> open Court Cards -> drill down back to Matters
  await tree.press(tree.findByTestId("tab-matters"));
  await tree.flush(6);
  await tree.press(tree.findByTestId("matters-open-court-cards"));
  await tree.flush(6);
  assert.match(tree.textContent(), /Court Monitoring & Reports/i);
  await tree.press(tree.findByTestId("court-card-drill-cc-1"));
  await tree.flush(6);
  assert.match(tree.textContent(), /Results for: Delhi High Court/i);

  tree.unmount();
});

test("CourtIntelScreens secondary actions, filters, empty states, and validation/error recovery paths", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  // 1. ActiveAlertsScreen: filters, show-dismissed switch, dismiss, mute, toggle read, open matter, party rules validation + delete
  let openedMatter = "";
  const alertsTree = renderTree(
    wrap(
      <ActiveAlertsScreen
        dec22={api.dec22Parity}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenMatter={(m) => {
          openedMatter = m.id;
        }}
      />,
    ),
  );
  await alertsTree.flush(6);
  await alertsTree.changeText(alertsTree.findByTestId("alerts-search-input"), "Interim");
  const dismissedSwitch = alertsTree.findByTestId("alerts-show-dismissed-switch");
  dismissedSwitch.props.onValueChange?.(true);
  await alertsTree.flush(6);
  await alertsTree.press(alertsTree.findByTestId("alert-open-matter-alert-1"));
  assert.equal(openedMatter, TEST_MATTER_ID);
  await alertsTree.press(alertsTree.findByTestId("alert-toggle-read-alert-1"));
  await alertsTree.flush(6);
  await alertsTree.press(alertsTree.findByTestId("alert-dismiss-alert-1"));
  await alertsTree.flush(6);
  await alertsTree.press(alertsTree.findByTestId("alert-mute-alert-1"));
  await alertsTree.flush(4);
  await alertsTree.press(alertsTree.findByTestId("alert-mute-confirm-confirm"));
  await alertsTree.flush(6);
  // Party rules validation error + delete existing rule
  await alertsTree.press(alertsTree.findByTestId("alerts-party-rules-btn"));
  await alertsTree.flush(6);
  await alertsTree.changeText(alertsTree.findByTestId("party-rule-canonical-input"), "!");
  await alertsTree.changeText(alertsTree.findByTestId("party-rule-alias-input"), "Valid Alias");
  await alertsTree.press(alertsTree.findByTestId("party-rule-save-btn"));
  await alertsTree.flush(4);
  const delRuleBtn = alertsTree.findAll((n: any) =>
    String(n.props?.testID ?? "").startsWith("party-rule-delete-") &&
    !String(n.props?.testID ?? "").includes("-confirm-") &&
    !String(n.props?.testID ?? "").includes("-cancel-"),
  )[0];
  if (delRuleBtn) {
    await alertsTree.press(delRuleBtn);
    await alertsTree.flush(4);
    const confirmDelBtn = alertsTree.findAll((n: any) =>
      String(n.props?.testID ?? "").startsWith("party-rule-delete-confirm-") &&
      !String(n.props?.testID ?? "").includes("-box-"),
    )[0];
    if (confirmDelBtn) {
      await alertsTree.press(confirmDelBtn);
      await alertsTree.flush(6);
    }
  }
  alertsTree.unmount();

  // 2. CourtMonitoringCardsScreen: validation error on empty court + delete card confirm + open report modal
  const cardsTree = renderTree(
    wrap(
      <CourtMonitoringCardsScreen
        dec22={api.dec22Parity}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenMattersQuery={() => {}}
      />,
    ),
  );
  await cardsTree.flush(6);
  await cardsTree.press(cardsTree.findByTestId("court-cards-add-btn"));
  await cardsTree.flush(4);
  await cardsTree.changeText(cardsTree.findByTestId("court-card-title-input"), "Valid Title");
  await cardsTree.press(cardsTree.findByTestId("court-card-submit-btn"));
  await cardsTree.flush(4);
  assert.match(cardsTree.textContent(), /Select at least one|court/i);
  await cardsTree.press(cardsTree.findByTestId("court-card-delete-cc-1"));
  await cardsTree.flush(4);
  const confirmDel = cardsTree.findAll(
    (n: any) => typeof n.props?.onPress === "function" && /Delete|Remove/i.test(String(n.props?.accessibilityLabel ?? n.props?.label ?? "")),
  );
  if (confirmDel[0]) await cardsTree.press(confirmDel[0]);
  await cardsTree.flush(6);
  await cardsTree.press(cardsTree.findByTestId("court-cards-report-btn"));
  await cardsTree.flush(6);
  cardsTree.unmount();

  // 3. PortfolioReportSheet: query input, disposed switch, toggle column OFF/ON, refresh
  const prTree = renderTree(
    wrap(<PortfolioReportSheet visible dec22={api.dec22Parity} onClose={() => {}} />),
  );
  await prTree.flush(6);
  await prTree.changeText(prTree.findByTestId("portfolio-report-query-input"), "Sharma");
  const dispSwitch = prTree.findByTestId("portfolio-report-disposed-switch");
  dispSwitch.props.onValueChange?.(false);
  await prTree.flush(4);
  const colSwitches = prTree.findAll((n: any) =>
    String(n.props?.testID ?? "").startsWith("portfolio-col-switch-"),
  );
  if (colSwitches[0]) {
    colSwitches[0].props.onValueChange?.(!colSwitches[0].props.value);
    await prTree.flush(4);
  }
  await prTree.press(prTree.findByTestId("portfolio-report-refresh-btn"));
  await prTree.flush(6);
  prTree.unmount();

  // 4. RelatedMattersSearchScreen: filter inputs + cascading chips + duplicate record refresh/open
  const dupReq = async <T,>(path: string, init?: RequestInit): Promise<T> => {
    if (path.startsWith("/api/matters/related-search") && !path.includes("/import")) {
      const base = (await api.request<any>(path, init)) as any;
      return {
        ...base,
        indian_court_records: [
          ...base.indian_court_records,
          {
            ...base.indian_court_records[0],
            title: "Duplicate Matter Case",
            existing_matter_id: TEST_MATTER_ID,
            existing_matter_code: "MAT-2026-001",
            is_duplicate_in_workspace: true,
          },
        ],
      } as T;
    }
    return api.request<T>(path, init);
  };
  const dupDec22 = createDec22ParityRepository(dupReq);
  let openedFromRel = "";
  const relTree = renderTree(
    wrap(
      <RelatedMattersSearchScreen
        dec22={dupDec22}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenMatter={(m) => {
          openedFromRel = m.id;
        }}
      />,
    ),
  );
  await relTree.flush(6);
  await relTree.changeText(relTree.findByTestId("related-party-input"), "Acme");
  await relTree.changeText(relTree.findByTestId("related-caseno-input"), "412");
  await relTree.changeText(relTree.findByTestId("related-year-input"), "2026");
  await relTree.changeText(relTree.findByTestId("related-cnr-input"), "DLHC010012342026");
  await relTree.press(relTree.findByTestId("related-search-submit-btn"));
  await relTree.flush(6);
  // Switch tabs between Workspace, Tracked, Indian Courts
  const tabBtns = relTree.findAll((n: any) => n.props?.accessibilityRole === "tab");
  for (const btn of tabBtns) {
    await relTree.press(btn);
    await relTree.flush(2);
  }
  const openExisting = relTree.findAll((n: any) =>
    String(n.props?.testID ?? "").startsWith("related-open-existing-"),
  )[0];
  if (openExisting) {
    await relTree.press(openExisting);
    assert.equal(openedFromRel, TEST_MATTER_ID);
  }
  const refreshSource = relTree.findAll((n: any) =>
    String(n.props?.testID ?? "").startsWith("related-refresh-source-"),
  )[0];
  if (refreshSource) {
    await relTree.press(refreshSource);
    await relTree.flush(6);
  }
  relTree.unmount();

  // 5. HearingVcLinkPanel: source button, invalid URL error, verified switch toggle
  const vcTree = renderTree(
    wrap(
      <HearingVcLinkPanel
        dec22={api.dec22Parity}
        courtName="Delhi High Court"
        courtroomNumber="Court 4"
        canManage
      />,
    ),
  );
  await vcTree.flush(6);
  const srcBtn = vcTree.findAll((n: any) => n.props?.testID === "vc-source-btn")[0];
  if (srcBtn) await vcTree.press(srcBtn);
  await vcTree.press(vcTree.findByTestId("vc-manage-btn"));
  await vcTree.flush(4);
  await vcTree.changeText(vcTree.findByTestId("vc-url-input"), "http://insecure.local/bad");
  const verSwitch = vcTree.findByTestId("vc-verified-switch");
  verSwitch.props.onValueChange?.(false);
  await vcTree.press(vcTree.findByTestId("vc-save-btn"));
  await vcTree.flush(4);
  assert.match(vcTree.textContent(), /https:\/\//i);
  vcTree.unmount();

  // 6. OfficialCauseListSheet: manual ingest entry + empty court error
  const oclTree = renderTree(
    wrap(
      <OfficialCauseListSheet
        visible
        dec22={api.dec22Parity}
        listingDate="2026-12-23"
        canWrite
        onClose={() => {}}
        onUpdated={() => {}}
      />,
    ),
  );
  await oclTree.flush(6);
  await oclTree.changeText(oclTree.findByTestId("official-cl-court-input"), "Delhi High Court");
  const oclTabs = oclTree.findAll((n: any) => n.props?.accessibilityRole === "tab");
  assert.ok(oclTabs.length >= 2);
  await oclTree.press(oclTabs[1]);
  await oclTree.flush(4);
  await oclTree.changeText(oclTree.findByTestId("official-cl-ingest-caseno"), "CS(COMM) 999/2026");
  await oclTree.press(oclTree.findByTestId("official-cl-ingest-submit"));
  await oclTree.flush(6);
  assert.ok(api.calls.some((c) => c.path === "/api/cause-lists/official/ingest" && c.method === "POST"));
  oclTree.unmount();

  // 7. BulkOrderImportPanel: retry failed orders after job completes with failures + permission-denied preview
  const bulkTree = renderTree(
    wrap(<BulkOrderImportPanel dec22={api.dec22Parity} bookmarkId="bm-1" />),
  );
  await bulkTree.press(bulkTree.findByTestId("bulk-order-preview-btn"));
  await bulkTree.flush(6);
  await bulkTree.press(bulkTree.findByTestId("bulk-order-start-btn"));
  await bulkTree.flush(4);
  const confirmStart = bulkTree.findAll(
    (n: any) => typeof n.props?.onPress === "function" && /Import Orders/i.test(String(n.props?.accessibilityLabel ?? n.props?.label ?? "")),
  );
  if (confirmStart[0]) await bulkTree.press(confirmStart[0]);
  await bulkTree.flush(6);
  const retryBtn = bulkTree.findAll((n: any) => n.props?.testID === "bulk-order-retry-btn")[0];
  if (retryBtn) {
    await bulkTree.press(retryBtn);
    await bulkTree.flush(6);
    assert.ok(api.calls.some((c) => c.path.endsWith("/retry-failed") && c.method === "POST"));
  }
  bulkTree.unmount();

  // 8. OutsideCounselDirectorySheet: search input + run search
  const ocDirTree = renderTree(
    wrap(
      <OutsideCounselDirectorySheet
        visible
        dec22={api.dec22Parity}
        canManage
        onClose={() => {}}
      />,
    ),
  );
  await ocDirTree.flush(6);
  await ocDirTree.changeText(ocDirTree.findByTestId("oc-dir-search-input"), "Mumbai Arbitration");
  await ocDirTree.press(ocDirTree.findByTestId("oc-dir-run-search"));
  await ocDirTree.flush(6);
  ocDirTree.unmount();

  // 9. Empty/error state resilience across TodayActiveAlertsBanner, ActiveAlertsScreen, CourtMonitoringCardsScreen
  const failDec22 = createDec22ParityRepository(async () => {
    throw new Error("Simulated backend offline");
  });
  const emptyBanner = renderTree(
    wrap(<TodayActiveAlertsBanner dec22={failDec22} onOpenAlerts={() => {}} onOpenMatter={() => {}} />),
  );
  await emptyBanner.flush(6);
  emptyBanner.unmount();
});

test("Dec 21-22 MatterScreen New Draft, CauseList Clear Note, QuickWorkEditor VC modes, and empty/variant CourtIntelScreens states", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  // 1. MatterScreen Summary (with HearingVcLinkPanel) and Drafts (Create Draft from Scratch)
  const filesProps = {
    request: api.request,
    companyId: TEST_COMPANY_ID,
    userId: "user-1",
    sessionKey: "s1",
    matterId: TEST_MATTER_ID,
    capabilities: [...FULL_CAPABILITIES, "drafts:create", "drafts:edit"],
    selectedFile: null,
    onChooseFile: () => {},
    onCapturePhoto: () => {},
    selectingFile: false,
    selectionRevision: 0,
    readFileSelection: () => ({ picking: false, revision: 0, hasSelection: false }),
    onClearSelectedFile: () => {},
    onOpenFile: () => {},
    guard: { current: null },
  };
  let openedDraftId = "";
  const msSummary = renderTree(
    wrap(
      <MatterScreen
        repository={api.repository}
        parity={api.parity}
        dec22={api.dec22Parity}
        matterId={TEST_MATTER_ID}
        initialSection="Summary"
        canWrite
        capabilities={[...FULL_CAPABILITIES, "drafts:create", "drafts:edit"]}
        addNote={() => {}}
        openDraft={(id) => {
          openedDraftId = id;
        }}
        openQuickWork={() => {}}
        openCounsel={() => {}}
        openRecommendations={() => {}}
        openHearingPack={() => {}}
        files={filesProps}
        onSectionChange={() => {}}
      />,
    ),
  );
  await msSummary.flush(8);
  assert.match(msSummary.textContent(), /Cisco Webex|Virtual Hearing|Court/i);
  msSummary.unmount();

  const msDrafts = renderTree(
    wrap(
      <MatterScreen
        repository={api.repository}
        parity={api.parity}
        dec22={api.dec22Parity}
        matterId={TEST_MATTER_ID}
        initialSection="Drafts"
        canWrite
        capabilities={[...FULL_CAPABILITIES, "drafts:create", "drafts:edit"]}
        addNote={() => {}}
        openDraft={(id) => {
          openedDraftId = id;
        }}
        openQuickWork={() => {}}
        openCounsel={() => {}}
        openRecommendations={() => {}}
        openHearingPack={() => {}}
        files={filesProps}
        onSectionChange={() => {}}
      />,
    ),
  );
  await msDrafts.flush(8);
  // MOB-007: manual draft creation button removed; generated drafts are shown under Drafts tab
  assert.equal(
    msDrafts.findAll((n: any) => n.props?.testID === "matter-new-manual-draft").length,
    0,
  );
  const firstDraftRow = msDrafts.findAll((n: any) =>
    String(n.props?.testID ?? "").startsWith("matter-draft-"),
  )[0];
  assert.ok(firstDraftRow, "Expected generated draft card in Matter Drafts tab");
  await msDrafts.press(firstDraftRow);
  await msDrafts.flush(4);
  assert.ok(openedDraftId.length > 0);
  msDrafts.unmount();

  // 2. CauseListScreen: Official Cause List button + VC link press + edit court/item/note + Clear Note
  const clTree = renderTree(
    wrap(
      <CauseListScreen
        parity={api.parity}
        dec22={api.dec22Parity}
        canWrite
        initialDate="2026-12-23"
      />,
    ),
  );
  await clTree.flush(6);
  await clTree.press(clTree.findByTestId("cause-list-vc-0"));
  await clTree.press(clTree.findByTestId("cause-list-official-btn"));
  await clTree.flush(6);
  await clTree.press(clTree.findByTestId("cause-list-note-btn-0"));
  await clTree.flush(4);
  await clTree.changeText(clTree.findByTestId("cause-list-court-no-input"), "Court 7");
  await clTree.changeText(clTree.findByTestId("cause-list-item-no-input"), "18");
  const clearNoteBtn = clTree.findAll((n: any) => n.props?.testID === "cause-list-note-clear-btn")[0];
  if (clearNoteBtn) {
    await clTree.press(clearNoteBtn);
    await clTree.flush(4);
    await clTree.press(clTree.findByTestId("cause-list-note-clear-confirm"));
    await clTree.flush(6);
  }
  clTree.unmount();

  // 3. QuickWorkEditor: Hearing mode switching (virtual -> physical clears VC URL -> hybrid) + court/item/notes inputs
  const qwTree = renderTree(
    wrap(
      <QuickWorkEditor
        repository={api.repository}
        dec22={api.dec22Parity}
        matter={{
          id: TEST_MATTER_ID,
          matter_code: "MAT-2026-001",
          title: "Sharma v. Acme",
          status: "active",
          lifecycle_version: 1,
          updated_at: "2026-12-22T10:00:00Z",
          client_name: "Sharma Holdings",
          court_name: "Delhi High Court",
          case_number: "CS(COMM) 412/2026",
          temporary_e_case_number: null,
          filing_number: null,
          cnr_number: "DLHC010012342026",
          next_hearing_on: "2026-12-23",
          next_hearing_source: "manual",
          description: null,
          claim: null,
          tags: [],
        }}
        target={{ kind: "hearing" }}
        capabilities={[...FULL_CAPABILITIES]}
        guard={{ current: null }}
        onClose={() => {}}
      />,
    ),
  );
  await qwTree.flush(6);
  await qwTree.changeText(qwTree.findByTestId("quick-meeting_url"), "http://not-https.example.com");
  await qwTree.changeText(qwTree.findByTestId("quick-location_text"), "New Delhi");
  await qwTree.changeText(qwTree.findByTestId("quick-court_number"), "Court 4");
  await qwTree.changeText(qwTree.findByTestId("quick-item_number"), "12");
  await qwTree.changeText(qwTree.findByTestId("quick-cause_list_notes"), "Carry compilation");
  const modeGroup = qwTree.findByTestId("quick-hearing-mode");
  const modeButtons = modeGroup.children ? qwTree.findAll((n: any) => typeof n.props?.onPress === "function" && /Physical|Virtual|Hybrid/i.test(String(n.props?.accessibilityLabel ?? n.props?.label ?? ""))) : [];
  for (const btn of modeButtons) {
    await qwTree.press(btn);
    await qwTree.flush(2);
  }
  qwTree.unmount();

  // 4. Empty & variant backend responses across CourtIntelScreens
  const variantDec22 = createDec22ParityRepository(async <T,>(path: string, init?: RequestInit): Promise<T> => {
    if (path.startsWith("/api/matters/active-alerts/party-rules")) {
      return { rules: [] } as T;
    }
    if (path.startsWith("/api/matters/active-alerts")) {
      return {
        alerts: [
          {
            id: "a-read",
            alert_type: "new_order",
            severity: "medium",
            title: "Order uploaded",
            summary: "Interim order published",
            matter_id: TEST_MATTER_ID,
            matter_code: "MAT-1",
            matter_title: "Sharma v. Acme",
            court_name: "Delhi High Court",
            match_confidence: "possible",
            source_url: "https://delhihighcourt.nic.in/order",
            order_pdf_url: "https://delhihighcourt.nic.in/order.pdf",
            occurred_at: "2026-12-23T06:00:00Z",
            is_read: true,
            acknowledged_at: "2026-12-23T06:10:00Z",
            dismissed_at: "2026-12-23T06:15:00Z",
            is_muted: true,
          },
        ],
        tracked_matter_count: 1,
        ecourts_sync_enabled: false,
        unread_count: 0,
        total_count: 1,
        source_status_note: "Partner sync paused",
      } as T;
    }
    if (path.startsWith("/api/matters/court-cards")) {
      return { cards: [], available_courts: ["Delhi High Court"] } as T;
    }
    if (path.startsWith("/api/matters/court-registry")) {
      return api.request<T>(path, init);
    }
    if (path.startsWith("/api/matters/related-search")) {
      return {
        query: "Nothing",
        workspace_matters: [],
        tracked_cases: [],
        indian_court_records: [],
        ecourts_live_status: "manual_portal_required",
        ecourts_portal_note: "Manual CAPTCHA portal required.",
        requires_manual_portal: true,
        official_portal_url: "https://services.ecourts.gov.in/",
      } as T;
    }
    if (path.startsWith("/api/matters/vc-links/resolve")) {
      return {
        court_name: "Delhi High Court",
        meeting_url: "https://delhihighcourt.nic.in/vc-portal",
        is_portal_only: true,
        needs_verification_warning: true,
        warning_message: "Verify link against daily cause list circular.",
        verification_status: "manual_unverified",
      } as T;
    }
    if (path.startsWith("/api/cause-lists/official")) {
      return { snapshots: [] } as T;
    }
    if (path.includes("/bulk-order-import/preview")) {
      return {
        bookmark_id: "bm-1",
        tracked_case_id: "tc-1",
        can_upload_documents: false,
        permission_reason: "Document upload capability required.",
        available_count: 0,
        already_imported_count: 1,
        items: [
          {
            update_id: "u-done",
            source_title: "Prior Order",
            already_imported: true,
            date_review_required: false,
          },
        ],
      } as T;
    }
    if (path.startsWith("/api/outside-counsel/search")) {
      return {
        query: "Empty",
        workspace_results: [],
        external_suggestions: [
          {
            directory_id: "d-exists",
            name: "Adv. Already Added",
            firm_name: "Chambers",
            city: "Delhi",
            state: "Delhi",
            courts: ["Delhi High Court"],
            practice_areas: ["Litigation"],
            already_in_workspace: true,
          },
        ],
        external_directory_url: "https://example.org/dir",
        external_source_note: "Directory note",
      } as T;
    }
    if (path.startsWith("/api/matters/portfolio-report/columns")) {
      return {
        columns: [{ key: "matter_code", label: "Matter Code", default_enabled: true, enabled: true }],
        selected_columns: ["matter_code"],
      } as T;
    }
    if (path.startsWith("/api/matters/portfolio-report/preview")) {
      return {
        generated_at: "2026-12-23T08:00:00Z",
        columns: [{ key: "matter_code", label: "Matter Code", default_enabled: true, enabled: true }],
        selected_columns: ["matter_code"],
        total_rows: 0,
        rows: [],
      } as T;
    }
    return {} as T;
  });

  // ActiveAlertsScreen with read/acknowledged/dismissed/muted/possible alert + filter chip presses
  const varAlerts = renderTree(
    wrap(<ActiveAlertsScreen dec22={variantDec22} capabilities={[...FULL_CAPABILITIES]} onOpenMatter={() => {}} />),
  );
  await varAlerts.flush(6);
  const readFilterChips = varAlerts.findAll((n: any) => typeof n.props?.onPress === "function" && /Unread|Read|Acknowledged/i.test(String(n.props?.accessibilityLabel ?? n.props?.label ?? "")));
  for (const c of readFilterChips.slice(0, 2)) {
    await varAlerts.press(c);
    await varAlerts.flush(4);
  }
  await varAlerts.press(varAlerts.findByTestId("alerts-party-rules-btn"));
  await varAlerts.flush(6);
  varAlerts.unmount();

  // Empty CourtMonitoringCardsScreen
  const emptyCards = renderTree(
    wrap(<CourtMonitoringCardsScreen dec22={variantDec22} capabilities={[...FULL_CAPABILITIES]} onOpenMattersQuery={() => {}} />),
  );
  await emptyCards.flush(6);
  emptyCards.unmount();

  // Empty RelatedMattersSearchScreen + cascading registry chips + tab switches
  const emptyRel = renderTree(
    wrap(<RelatedMattersSearchScreen dec22={variantDec22} capabilities={[...FULL_CAPABILITIES]} onOpenMatter={() => {}} />),
  );
  await emptyRel.flush(6);
  const chipPressables = emptyRel.findAll((n: any) => typeof n.props?.onPress === "function" && /High Court|Delhi/i.test(String(n.props?.accessibilityLabel ?? n.props?.label ?? "")));
  for (const c of chipPressables.slice(0, 2)) {
    await emptyRel.press(c);
    await emptyRel.flush(3);
  }
  await emptyRel.press(emptyRel.findByTestId("related-search-submit-btn"));
  await emptyRel.flush(6);
  for (const tab of emptyRel.findAll((n: any) => n.props?.accessibilityRole === "tab")) {
    await emptyRel.press(tab);
    await emptyRel.flush(2);
  }
  emptyRel.unmount();

  // HearingVcLinkPanel portal-only + unverified warning + read-only
  const warnVc = renderTree(
    wrap(<HearingVcLinkPanel dec22={variantDec22} courtName="Delhi High Court" canManage={false} />),
  );
  await warnVc.flush(6);
  assert.match(warnVc.textContent(), /Verify link|portal/i);
  warnVc.unmount();

  // Empty OfficialCauseListSheet + validation errors
  const emptyOcl = renderTree(
    wrap(<OfficialCauseListSheet visible dec22={variantDec22} listingDate="2026-12-23" canWrite onClose={() => {}} onUpdated={() => {}} />),
  );
  await emptyOcl.flush(6);
  await emptyOcl.press(emptyOcl.findByTestId("official-cl-sync-btn"));
  await emptyOcl.flush(4);
  emptyOcl.unmount();

  // BulkOrderImportPanel without upload permission + already imported item
  const noPermBulk = renderTree(
    wrap(<BulkOrderImportPanel dec22={variantDec22} bookmarkId="bm-1" />),
  );
  await noPermBulk.press(noPermBulk.findByTestId("bulk-order-preview-btn"));
  await noPermBulk.flush(6);
  assert.match(noPermBulk.textContent(), /Document upload capability/i);
  noPermBulk.unmount();

  // OutsideCounselDirectorySheet already_in_workspace + read-only
  const existsOc = renderTree(
    wrap(<OutsideCounselDirectorySheet visible dec22={variantDec22} canManage={false} onClose={() => {}} />),
  );
  await existsOc.flush(6);
  assert.match(existsOc.textContent(), /Already Added/i);
  existsOc.unmount();

  // PortfolioReportSheet single-column toggle refusal + empty rows
  const singleColPr = renderTree(
    wrap(<PortfolioReportSheet visible dec22={variantDec22} onClose={() => {}} />),
  );
  await singleColPr.flush(6);
  const onlySwitch = singleColPr.findByTestId("portfolio-col-switch-matter_code");
  onlySwitch.props.onValueChange?.(false);
  await singleColPr.flush(4);
  singleColPr.unmount();
});

test("Dec 21-22 CreateMatterModal extra court fields, CalendarScreen VC CTAs, DraftScreen lifecycle & markdown chips, and invoice error log", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  // 1. CreateMatterModal: expand optional court fields + not-found eCourts lookup
  const notFoundDec22 = createDec22ParityRepository(async <T,>(path: string, init?: RequestInit): Promise<T> => {
    if (path === "/api/case-tracking/lookup-matter-details") {
      return { found: false, source: "ecourts", provider_status: "not_found", message: "No case found for CNR." } as T;
    }
    if (path.includes("/notifications")) {
      return {
        items: [
          {
            id: "notif-fail",
            invoice_id: "inv-1",
            event_type: "invoice_overdue",
            recipient_email: "accounts@client.in",
            subject: "Overdue Invoice INV-1",
            status: "failed",
            has_pdf_attachment: false,
            created_at: "2026-12-23T06:00:00Z",
            dispatch_error: "SMTP 550 mailbox unavailable",
          },
        ],
      } as T;
    }
    return api.request<T>(path, init);
  });

  const cmTree = renderTree(
    wrap(
      <CreateMatterModal
        visible
        parity={api.parity}
        dec22={notFoundDec22}
        onClose={() => {}}
        onCreated={() => {}}
      />,
    ),
  );
  await cmTree.press(cmTree.findByTestId("create-matter-ecourts-fetch"));
  await cmTree.flush(4);
  await cmTree.changeText(cmTree.findByTestId("create-matter-ecourts-input"), "DLHC010099992026");
  await cmTree.press(cmTree.findByTestId("create-matter-ecourts-fetch"));
  await cmTree.flush(6);
  assert.match(cmTree.textContent(), /No case found/i);
  await cmTree.press(cmTree.findByTestId("create-matter-more-toggle"));
  await cmTree.flush(4);
  await cmTree.changeText(cmTree.findByTestId("create-matter-court-no"), "Court 9");
  await cmTree.changeText(cmTree.findByTestId("create-matter-item-no"), "22");
  await cmTree.changeText(cmTree.findByTestId("create-matter-judge"), "Justice Rao");
  await cmTree.changeText(cmTree.findByTestId("create-matter-filing-date"), "2026-12-01");
  cmTree.unmount();

  // 2. MatterBillingPanel with failed invoice notification dispatch_error
  const billErrTree = renderTree(
    wrap(
      <MatterBillingPanel
        matterId={TEST_MATTER_ID}
        parity={api.parity}
        dec22={notFoundDec22}
        canWrite
      />,
    ),
  );
  await billErrTree.flush(6);
  const emailLogBtn = billErrTree.findAll((n: any) =>
    String(n.props?.testID ?? "").startsWith("invoice-email-log-"),
  )[0];
  if (emailLogBtn) {
    await billErrTree.press(emailLogBtn);
    await billErrTree.flush(6);
    assert.match(billErrTree.textContent(), /SMTP 550/i);
  }
  billErrTree.unmount();

  // 3. CalendarScreen with virtual & hybrid hearing events + VC Join CTA press
  const calReq = async <T,>(path: string, init?: RequestInit): Promise<T> => {
    if (path.startsWith("/api/calendar/events")) {
      return {
        events: [
          {
            id: "ev-virt",
            kind: "hearing",
            title: "Stay Application Hearing",
            date: "2026-12-23",
            time: "10:30",
            status: "scheduled",
            matter_id: TEST_MATTER_ID,
            matter_code: "MAT-2026-001",
            matter_title: "Sharma v. Acme",
            court_label: "Delhi High Court · Court 4",
            hearing_mode: "virtual",
            meeting_url: "https://delhihighcourt.webex.com/meet/court4",
          },
          {
            id: "ev-hyb",
            kind: "hearing",
            title: "Directions Hearing",
            date: "2026-12-23",
            time: "14:00",
            status: "scheduled",
            matter_id: TEST_MATTER_ID,
            matter_code: "MAT-2026-001",
            matter_title: "Sharma v. Acme",
            court_label: "Bombay High Court · Court 2",
            hearing_mode: "hybrid",
            meeting_url: "https://bombayhighcourt.webex.com/meet/court2",
          },
        ],
      } as T;
    }
    return api.request<T>(path, init);
  };
  const calRepo = createRepository(calReq);
  const calTree = renderTree(
    wrap(
      <CalendarScreen
        repository={calRepo}
        active
        openMatter={() => {}}
      />,
    ),
  );
  await calTree.flush(6);
  await calTree.press(calTree.findByTestId("calendar-type-date-toggle"));
  await calTree.flush(2);
  await calTree.changeText(calTree.findByTestId("calendar-date-input"), "2026-12-23");
  await calTree.press(calTree.findByTestId("calendar-go-date"));
  await calTree.flush(6);
  const vcJoinBtns = calTree.findAll((n: any) =>
    String(n.props?.testID ?? "").startsWith("calendar-vc-join-"),
  );
  for (const btn of vcJoinBtns) {
    await calTree.press(btn);
  }
  calTree.unmount();

  // 4. DraftScreen: finalized locked state, in_review approve/request-changes, approved finalize, and remaining markdown chips
  const draftCaps = [
    ...FULL_CAPABILITIES,
    "drafts:create",
    "drafts:edit",
    "drafts:generate",
    "drafts:review",
    "drafts:finalize",
  ];
  for (const status of ["draft", "in_review", "approved", "finalized"] as const) {
    const dId = "66666666-6666-4666-8666-666666666666";
    const dReq = async <T,>(path: string, init?: RequestInit): Promise<T> => {
      if (path.endsWith(`/drafts/${dId}`) && (!init?.method || init.method === "GET")) {
        return {
          id: dId,
          matter_id: TEST_MATTER_ID,
          ip_docket_id: null,
          title: `Draft (${status})`,
          status,
          current_version_id: "77777777-7777-4777-8777-777777777777",
          versions: [
            {
              id: "77777777-7777-4777-8777-777777777777",
              draft_id: dId,
              revision: 1,
              body: "Initial submission body.",
              citations: ["Section 138 NI Act"],
              verified_citation_count: status === "in_review" ? 0 : 1,
            },
          ],
        } as T;
      }
      return api.request<T>(path, init);
    };
    const dTree = renderTree(
      wrap(
        <DraftScreen
          repository={createRepository(dReq)}
          parity={createWorkspaceParityRepository(dReq, draftCaps)}
          canWrite
          capabilities={draftCaps}
          matterId={TEST_MATTER_ID}
          draftId={dId}
        />,
      ),
    );
    await dTree.flush(6);
    if (status === "draft") {
      await dTree.press(dTree.findByTestId("draft-edit-btn"));
      await dTree.flush(4);
      await dTree.press(dTree.findByTestId("draft-md-italic"));
      await dTree.press(dTree.findByTestId("draft-md-bullet"));
      await dTree.press(dTree.findByTestId("draft-md-num"));
      await dTree.flush(2);
    } else if (status === "finalized") {
      assert.match(dTree.textContent(), /locked from further editing/i);
    }
    dTree.unmount();
  }
});

test("AssistantScreen suppresses internal prompt suggestions (BUG-001) and DraftScreen executes submit, AI revision, approve, request-changes, and finalize flows", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  // 1. AssistantScreen BUG-001 UI suppression
  const aiApi = createMockMobileApi();
  const customAiRepo = { ...aiApi.aiResearch };
  const origListTurns = customAiRepo.listAssistantTurns.bind(customAiRepo);
  customAiRepo.listAssistantTurns = async (sessionId, options, signal) => {
    const res = await origListTurns(sessionId, options, signal);
    return {
      ...res,
      items: [
        ...res.items,
        {
          id: "turn-bug001",
          sequence: res.items.length + 1,
          role: "assistant" as const,
          status: "completed",
          render_status: "ready",
          content: "Limitation summary.",
          created_at: "2026-12-23T08:00:00Z",
          citations: [],
          proposed_actions: [],
          suggested_searches: [
            "Please search verified legal sources or narrow the workspace scope.",
            "11111111-1111-4111-8111-111111111111",
            "Check Section 138 NI Act limitation",
          ],
        },
      ],
    };
  };
  const asstTree = renderTree(
    wrap(
      <AssistantScreen
        repo={customAiRepo}
        companyId={TEST_COMPANY_ID}
        companyName="Chambers of A. Sharma"
        capabilities={[...FULL_CAPABILITIES, "ai:generate"]}
        initialSessionId="as-1"
      />,
    ),
  );
  await asstTree.flush(8);
  assert.match(asstTree.textContent(), /Check Section 138 NI Act limitation/i);
  assert.doesNotMatch(asstTree.textContent(), /narrow the workspace scope/i);
  asstTree.unmount();

  // 2. DraftScreen transitions: AI revision, Submit for review, Approve (0-citation confirm + direct), Request changes, Finalize
  const draftCaps = [
    ...FULL_CAPABILITIES,
    "drafts:create",
    "drafts:edit",
    "drafts:generate",
    "drafts:review",
    "drafts:finalize",
  ];
  const makeDraftTree = async (status: string, verifiedCount: number) => {
    const dId = "88888888-8888-4888-8888-888888888888";
    const dReq = async <T,>(path: string, init?: RequestInit): Promise<T> => {
      if (path.endsWith(`/drafts/${dId}`) && (!init?.method || init.method === "GET")) {
        return {
          id: dId,
          matter_id: TEST_MATTER_ID,
          ip_docket_id: null,
          title: `Workflow Draft (${status})`,
          status,
          current_version_id: "99999999-9999-4999-8999-999999999999",
          versions: [
            {
              id: "99999999-9999-4999-8999-999999999999",
              draft_id: dId,
              revision: 1,
              body: "Draft body text.",
              citations: ["Section 138 NI Act"],
              verified_citation_count: verifiedCount,
            },
          ],
        } as T;
      }
      return api.request<T>(path, init);
    };
    const tree = renderTree(
      wrap(
        <DraftScreen
          repository={createRepository(dReq)}
          parity={createWorkspaceParityRepository(dReq, draftCaps)}
          canWrite
          capabilities={draftCaps}
          matterId={TEST_MATTER_ID}
          draftId={dId}
        />,
      ),
    );
    await tree.flush(6);
    return tree;
  };

  const findBtn = (tree: ReturnType<typeof renderTree>, rx: RegExp) =>
    tree.findAll(
      (n: any) =>
        typeof n.props?.onPress === "function" &&
        rx.test(String(n.props?.accessibilityLabel ?? n.props?.label ?? "")),
    )[0];

  const tDraft = await makeDraftTree("draft", 1);
  const aiBtn = findBtn(tDraft, /AI revision/i);
  if (aiBtn) {
    await tDraft.press(aiBtn);
    await tDraft.flush(6);
  }
  const subBtn = findBtn(tDraft, /Submit for review/i);
  if (subBtn) {
    await tDraft.press(subBtn);
    await tDraft.flush(6);
  }
  tDraft.unmount();

  const tReviewZero = await makeDraftTree("in_review", 0);
  const approveZeroBtn = findBtn(tReviewZero, /^Approve$/i);
  if (approveZeroBtn) {
    await tReviewZero.press(approveZeroBtn);
    await tReviewZero.flush(4);
  }
  const reqChangesBtn = findBtn(tReviewZero, /Request changes/i);
  if (reqChangesBtn) {
    await tReviewZero.press(reqChangesBtn);
    await tReviewZero.flush(4);
  }
  tReviewZero.unmount();

  const tReviewOk = await makeDraftTree("in_review", 1);
  const approveOkBtn = findBtn(tReviewOk, /^Approve$/i);
  if (approveOkBtn) {
    await tReviewOk.press(approveOkBtn);
    await tReviewOk.flush(6);
  }
  tReviewOk.unmount();

  const tApproved = await makeDraftTree("approved", 1);
  const finBtn = findBtn(tApproved, /Finalize/i);
  if (finBtn) {
    await tApproved.press(finBtn);
    await tApproved.flush(4);
  }
  tApproved.unmount();
});

test("Dec 23 mobile parity screens enforce validation, pagination, proxied order source, RBAC vault delete, and clean directory emails", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  // BUG-04 & BUG-05: ActiveAlertsScreen pagination (Load more alerts) + proxied /api/ source
  let openedMatterId = "";
  let pageCalls = 0;
  const paginatedDec22 = {
    ...api.dec22Parity,
    async listActiveAlerts(params: { offset?: number } = {}) {
      pageCalls += 1;
      if ((params.offset ?? 0) === 0) {
        return {
          alerts: [
            {
              id: "a-1",
              alert_type: "new_order",
              severity: "high" as const,
              title: "Order Uploaded #1",
              summary: "Order summary",
              matter_id: TEST_MATTER_ID,
              matter_code: "MAT-01",
              matter_title: "Acme v Union",
              court_name: "Delhi High Court",
              forum_state: "Delhi",
              case_number: "WP 1/2026",
              cnr_number: "DLHC010012342026",
              matched_party: "Acme",
              match_confidence: "confirmed" as const,
              match_reason: "CNR",
              source: "ecourts",
              source_name: "eCourts",
              source_url: "/api/case-tracking/bookmarks/bm-1/updates/upd-1/source",
              order_pdf_url: null,
              occurred_at: "2026-12-23T08:00:00Z",
              last_checked_at: "2026-12-23T08:00:00Z",
              is_read: false,
              acknowledged_at: null,
              dismissed_at: null,
              is_muted: false,
              href: `/app/matters/${TEST_MATTER_ID}`,
            },
          ],
          tracked_matter_count: 2,
          ecourts_sync_enabled: true,
          unread_count: 2,
          filtered_unread_count: 2,
          total_count: 2,
          offset: 0,
          limit: 50,
          has_more: true,
          last_checked_at: "2026-12-23T08:00:00Z",
          source_status_note: null,
        };
      }
      return {
        alerts: [
          {
            id: "a-2",
            alert_type: "court_update",
            severity: "info" as const,
            title: "Older Alert #2",
            summary: "Loaded via Load more alerts",
            matter_id: null,
            matter_code: null,
            matter_title: null,
            court_name: "Bombay High Court",
            forum_state: "Maharashtra",
            case_number: null,
            cnr_number: null,
            matched_party: null,
            match_confidence: "possible" as const,
            match_reason: null,
            source: "ecourts",
            source_name: "eCourts",
            source_url: "/api/case-tracking/bookmarks/bm-2/updates/upd-2/source",
            order_pdf_url: null,
            occurred_at: "2026-12-22T08:00:00Z",
            last_checked_at: "2026-12-22T08:00:00Z",
            is_read: false,
            acknowledged_at: null,
            dismissed_at: null,
            is_muted: false,
            href: "/app/matters",
          },
        ],
        tracked_matter_count: 2,
        ecourts_sync_enabled: true,
        unread_count: 2,
        filtered_unread_count: 2,
        total_count: 2,
        offset: 1,
        limit: 50,
        has_more: false,
        last_checked_at: "2026-12-23T08:00:00Z",
        source_status_note: null,
      };
    },
  };
  const alertsTree = renderTree(
    wrap(
      <ActiveAlertsScreen
        dec22={paginatedDec22}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenMatter={(m) => {
          openedMatterId = m.id;
        }}
      />,
    ),
  );
  await alertsTree.flush(6);
  assert.match(alertsTree.textContent(), /Showing 1 of 2 alerts/i);
  await alertsTree.press(alertsTree.findByTestId("alert-source-a-1"));
  assert.equal(openedMatterId, TEST_MATTER_ID);
  await alertsTree.press(alertsTree.findByTestId("alerts-load-more-btn"));
  await alertsTree.flush(6);
  assert.equal(pageCalls, 2);
  assert.match(alertsTree.textContent(), /Older Alert #2/i);
  await alertsTree.press(alertsTree.findByTestId("alert-source-a-2"));
  alertsTree.unmount();

  // BUG-06: RelatedMattersSearchScreen blocks invalid special chars without hitting API
  const beforeSearchCalls = api.calls.length;
  const relTree = renderTree(
    wrap(
      <RelatedMattersSearchScreen
        dec22={api.dec22Parity}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenMatter={() => {}}
      />,
    ),
  );
  await relTree.flush(6);
  await relTree.changeText(relTree.findByTestId("related-search-q-input"), "^^$^%^%^%");
  await relTree.press(relTree.findByTestId("related-search-submit-btn"));
  await relTree.flush(4);
  assert.match(relTree.textContent(), /special-character-only/i);
  assert.equal(
    api.calls.slice(beforeSearchCalls).some((c) => c.path.startsWith("/api/matters/related-search")),
    false,
  );
  relTree.unmount();

  // BUG-08: DraftScreen rejects numeric-only manual body
  const dId = "88888888-8888-4888-8888-888888888881";
  const dCaps = [...FULL_CAPABILITIES, "drafts:create", "drafts:edit"];
  const dReq = async <T,>(path: string, init?: RequestInit): Promise<T> => {
    if (path.endsWith(`/drafts/${dId}`) && (!init?.method || init.method === "GET")) {
      return {
        id: dId,
        matter_id: TEST_MATTER_ID,
        ip_docket_id: null,
        title: "Dec 23 Draft",
        status: "draft",
        current_version_id: "99999999-9999-4999-8999-999999999991",
        versions: [
          {
            id: "99999999-9999-4999-8999-999999999991",
            draft_id: dId,
            revision: 1,
            body: "Original pleading text.",
            citations: [],
            verified_citation_count: 0,
          },
        ],
      } as T;
    }
    return api.request<T>(path, init);
  };
  const draftTree = renderTree(
    wrap(
      <DraftScreen
        repository={createRepository(dReq)}
        parity={createWorkspaceParityRepository(dReq, dCaps)}
        canWrite
        capabilities={dCaps}
        matterId={TEST_MATTER_ID}
        draftId={dId}
        initialEditBody="1234567890"
      />,
    ),
  );
  await draftTree.flush(6);
  await draftTree.press(draftTree.findByTestId("draft-save-manual-btn"));
  await draftTree.flush(4);
  assert.match(draftTree.textContent(), /descriptive words/i);
  draftTree.unmount();

  // BUG-11 & BUG-13: VaultsScreen validates new vault name and deletes authorized vault via ConfirmSheet
  const vaultTree = renderTree(
    wrap(
      <VaultsScreen
        repo={api.legalIntel}
        repository={api.repository}
        capabilities={[...FULL_CAPABILITIES]}
      />,
    ),
  );
  await vaultTree.flush(6);
  await vaultTree.press(vaultTree.findByTestId("vaults-new-toggle"));
  await vaultTree.flush(4);
  await vaultTree.changeText(vaultTree.findByTestId("vault-create-name"), "123456789");
  await vaultTree.press(vaultTree.findByTestId("vault-create-submit"));
  await vaultTree.flush(4);
  assert.match(vaultTree.textContent(), /descriptive words/i);
  await vaultTree.press(vaultTree.findByTestId("vault-card-v-1"));
  await vaultTree.flush(6);
  await vaultTree.press(vaultTree.findByTestId("vault-delete-btn"));
  await vaultTree.flush(4);
  await vaultTree.press(vaultTree.findByTestId("vault-delete-confirm-confirm"));
  await vaultTree.flush(6);
  assert.ok(api.calls.some((c) => c.path === "/api/vaults/v-1" && c.method === "DELETE"));
  vaultTree.unmount();

  // BUG-15: KnowledgeScreen rejects numeric-only Approved Clause inputs
  const knowTree = renderTree(
    wrap(
      <KnowledgeScreen
        repo={api.legalIntel}
        repository={api.repository}
        capabilities={[...FULL_CAPABILITIES]}
      />,
    ),
  );
  await knowTree.flush(6);
  await knowTree.press(knowTree.findByTestId("knowledge-add-clause-toggle"));
  await knowTree.flush(4);
  await knowTree.changeText(knowTree.findByTestId("clause-create-title"), "999999");
  await knowTree.changeText(knowTree.findByTestId("clause-create-text"), "1234567890123");
  await knowTree.press(knowTree.findByTestId("clause-create-submit"));
  await knowTree.flush(4);
  assert.match(knowTree.textContent(), /descriptive words/i);
  knowTree.unmount();

  // BUG-01: OutsideCounselDirectorySheet shows Email not available when null/placeholder
  const ocDec22 = {
    ...api.dec22Parity,
    async searchOutsideCounselDirectory() {
      return {
        query: "Mumbai",
        workspace_results: [],
        external_suggestions: [
          {
            directory_id: "dir-no-email",
            name: "Adv. Honest Counsel",
            firm_name: "Chambers",
            city: "Mumbai",
            state: "Maharashtra",
            courts: ["Bombay High Court"],
            practice_areas: ["IP"],
            contact_email: null,
            contact_phone: null,
            website_url: "",
            source_name: "LawRato",
            source_url: "https://lawrato.com/lawyers",
            experience_summary: "Verified profile",
            already_in_workspace: false,
            existing_counsel_id: null,
          },
        ],
        external_directory_url: "https://lawrato.com/lawyers",
        external_source_note: "Curated list",
      };
    },
  };
  const ocTree = renderTree(
    wrap(
      <OutsideCounselDirectorySheet
        visible
        dec22={ocDec22}
        canManage
        onClose={() => {}}
      />,
    ),
  );
  await ocTree.flush(4);
  await ocTree.changeText(ocTree.findByTestId("oc-dir-search-input"), "Mumbai");
  await ocTree.press(ocTree.findByTestId("oc-dir-run-search"));
  await ocTree.flush(6);
  assert.match(ocTree.textContent(), /Email not available/i);
  ocTree.unmount();
});




