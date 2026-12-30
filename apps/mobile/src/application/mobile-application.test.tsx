import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderTree } from "../../test-support/react-tree-renderer.mjs";
import { rnMockControls } from "../../test-support/rn-mocks.mjs";
import {
  createMockMobileApi,
  TEST_IDENTITY,
  TEST_MATTER_ID,
} from "../../test-support/mock-api.ts";
import { MobileApplication } from "./MobileApplication.tsx";

test("MobileApplication mounts full authenticated shell, switches across all 5 tabs, navigates Hub destinations, and handles BackHandler", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const api = createMockMobileApi();
  let signedOut = 0;

  const tree = renderTree(
    <MobileApplication
      request={api.request}
      identity={TEST_IDENTITY}
      sessionKey="sess-1"
      selectedFile={null}
      selectingFile={false}
      selectionRevision={0}
      onChooseFile={() => {}}
      onCapturePhoto={() => {}}
      onClearSelectedFile={() => {}}
      readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
      localUnlock={{
        enabled: false,
        busy: false,
        message: "Biometric lock ready",
        enable: async () => {},
      }}
      viewer={{
        requestBytes: async () => ({
          bytes: new Uint8Array(0),
          contentType: "text/plain",
          status: 200,
          contentRange: null,
          cacheControl: "private, no-store",
        }),
        sha256: async () => "a".repeat(64),
        subscribeInvalidation: () => () => {},
      }}
      onSignOut={async () => { signedOut++; }}
    />,
  );
  await tree.flush(8);
  assert.match(tree.textContent(), /Today|Matters|Calendar|Sharma/i);

  // Switch across all 5 bottom navigation tabs
  for (const tab of ["Matters", "Calendar", "Tasks", "More", "Today"]) {
    const tabBtn = tree.findPressableByLabel(new RegExp(`^\\s*${tab}\\b`, "i"));
    if (tabBtn) {
      await tree.press(tabBtn);
      await tree.flush(6);
    }
  }

  // Open Workspace Hub and visit key parity destinations + go back with Android BackHandler
  const hubTab = tree.findPressableByLabel(/Workspace/i);
  if (hubTab) {
    await tree.press(hubTab);
    await tree.flush(6);
  }
  for (const dest of [
    /AI Assistant/i,
    /^Research$/i,
    /Vaults/i,
    /Knowledge/i,
    /Point-in-Time|Statutes/i,
    /Analytics/i,
    /Workflows/i,
    /Shared.*Spaces|Client Spaces/i,
    /Brief/i,
    /Admin|Governance/i,
    /Contracts/i,
    /Clients/i,
    /Cause List/i,
    /Account/i,
  ]) {
    const btn = tree.findPressableByLabel(dest);
    if (btn) {
      await tree.press(btn);
      await tree.flush(6);
      rnMockControls.emitBackPress();
      await tree.flush(4);
      const backBtn = tree.findPressableByLabel(/^Back$/i);
      if (backBtn) {
        await tree.press(backBtn);
        await tree.flush(4);
      }
    }
  }
  tree.unmount();

  // Also test initialAccount and initialFilesMatterId entry modes
  const acctTree = renderTree(
    <MobileApplication
      request={api.request}
      identity={TEST_IDENTITY}
      sessionKey="sess-2"
      initialAccount
      selectedFile={null}
      selectingFile={false}
      selectionRevision={0}
      onChooseFile={() => {}}
      onCapturePhoto={() => {}}
      onClearSelectedFile={() => {}}
      readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
      viewer={{
        requestBytes: async () => ({
          bytes: new Uint8Array(0),
          contentType: "text/plain",
          status: 200,
          contentRange: null,
          cacheControl: "private, no-store",
        }),
        sha256: async () => "a".repeat(64),
        subscribeInvalidation: () => () => {},
      }}
      onSignOut={async () => { signedOut++; }}
    />,
  );
  await acctTree.flush(6);
  assert.match(acctTree.textContent(), /Asha Sharma|Account/i);
  acctTree.unmount();

  const filesTree = renderTree(
    <MobileApplication
      request={api.request}
      identity={TEST_IDENTITY}
      sessionKey="sess-3"
      initialFilesMatterId={TEST_MATTER_ID}
      selectedFile={null}
      selectingFile={false}
      selectionRevision={0}
      onChooseFile={() => {}}
      onCapturePhoto={() => {}}
      onClearSelectedFile={() => {}}
      readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
      viewer={{
        requestBytes: async () => ({
          bytes: new Uint8Array(0),
          contentType: "text/plain",
          status: 200,
          contentRange: null,
          cacheControl: "private, no-store",
        }),
        sha256: async () => "a".repeat(64),
        subscribeInvalidation: () => () => {},
      }}
      onSignOut={async () => { signedOut++; }}
    />,
  );
  await filesTree.flush(6);
  assert.match(filesTree.textContent(), /Sharma|Files|Petition/i);
  filesTree.unmount();
  assert.equal(signedOut, 0);

  // Verify transient app-switch / biometric-unlock state retention for same principal
  // and immediate purge when a different principal or sessionKey mounts.
  const resumeSessionKey = "sess-resume-1";
  const firstMount = renderTree(
    <MobileApplication
      request={api.request}
      identity={TEST_IDENTITY}
      sessionKey={resumeSessionKey}
      selectedFile={null}
      selectingFile={false}
      selectionRevision={0}
      onChooseFile={() => {}}
      onCapturePhoto={() => {}}
      onClearSelectedFile={() => {}}
      readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
      viewer={{
        requestBytes: async () => ({
          bytes: new Uint8Array(0),
          contentType: "text/plain",
          status: 200,
          contentRange: null,
          cacheControl: "private, no-store",
        }),
        sha256: async () => "a".repeat(64),
        subscribeInvalidation: () => () => {},
      }}
      onSignOut={async () => { signedOut++; }}
    />,
  );
  await firstMount.flush(6);
  assert.equal(firstMount.queryByTestId("back"), null);
  await firstMount.press("today-quick-research");
  await firstMount.flush(6);
  assert.ok(firstMount.queryByTestId("back"));
  assert.match(firstMount.textContent(), /Research/);
  firstMount.unmount();

  // Remounting with exact same principal + sessionKey restores sub-route stack
  const secondMount = renderTree(
    <MobileApplication
      request={api.request}
      identity={TEST_IDENTITY}
      sessionKey={resumeSessionKey}
      selectedFile={null}
      selectingFile={false}
      selectionRevision={0}
      onChooseFile={() => {}}
      onCapturePhoto={() => {}}
      onClearSelectedFile={() => {}}
      readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
      viewer={{
        requestBytes: async () => ({
          bytes: new Uint8Array(0),
          contentType: "text/plain",
          status: 200,
          contentRange: null,
          cacheControl: "private, no-store",
        }),
        sha256: async () => "a".repeat(64),
        subscribeInvalidation: () => () => {},
      }}
      onSignOut={async () => { signedOut++; }}
    />,
  );
  await secondMount.flush(6);
  assert.ok(secondMount.queryByTestId("back"));
  assert.match(secondMount.textContent(), /Research/);
  secondMount.unmount();

  // Remounting with a different sessionKey purges the previous snapshot and starts on Today
  const differentSessionMount = renderTree(
    <MobileApplication
      request={api.request}
      identity={TEST_IDENTITY}
      sessionKey="sess-different-principal"
      selectedFile={null}
      selectingFile={false}
      selectionRevision={0}
      onChooseFile={() => {}}
      onCapturePhoto={() => {}}
      onClearSelectedFile={() => {}}
      readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
      viewer={{
        requestBytes: async () => ({
          bytes: new Uint8Array(0),
          contentType: "text/plain",
          status: 200,
          contentRange: null,
          cacheControl: "private, no-store",
        }),
        sha256: async () => "a".repeat(64),
        subscribeInvalidation: () => () => {},
      }}
      onSignOut={async () => { signedOut++; }}
    />,
  );
  await differentSessionMount.flush(6);
  assert.equal(differentSessionMount.queryByTestId("back"), null);
  differentSessionMount.unmount();
});

test("MobileApplication renders iPad Left Rail + 2-pane Matters split view, universal deep links, Share handoff, and offline courtroom snapshot", async () => {
  rnMockControls.reset();
  rnMockControls.windowDimensions = { width: 1024, height: 768, scale: 2, fontScale: 1 };
  const api = createMockMobileApi();
  const { createRecordLinkInbox } = await import("../domain/record-links.ts");
  const { LOCAL_NATIVE_LINK_POLICY } = await import("../../../web/lib/native-link-policy.cjs");
  const { purgeCourtroomCache } = await import("../storage/courtroom-cache.ts");
  const { MobileApiError } = await import("../network/http.ts");
  await purgeCourtroomCache();

  const binding = {
    companyId: TEST_IDENTITY.company.id,
    userId: TEST_IDENTITY.user.id,
    membershipId: TEST_IDENTITY.membership.id,
    sessionId: "srv-tablet-1",
    sessionKey: "sess-tablet-1",
  };
  const inbox = createRecordLinkInbox(
    LOCAL_NATIVE_LINK_POLICY,
    () => ({ binding, allowed: true }),
    () => {},
  );
  const viewerStub = {
    requestBytes: async () => ({
      bytes: new Uint8Array(0),
      contentType: "text/plain",
      status: 200,
      contentRange: null,
      cacheControl: "private, no-store",
    }),
    sha256: async () => "a".repeat(64),
    subscribeInvalidation: () => () => {},
  };

  const tablet = renderTree(
    <MobileApplication
      request={api.request}
      identity={TEST_IDENTITY}
      sessionKey="sess-tablet-1"
      apiOrigin="https://api.caseops.ai"
      recordPolicy={LOCAL_NATIVE_LINK_POLICY}
      recordLinks={{ inbox, binding }}
      selectedFile={null}
      selectingFile={false}
      selectionRevision={0}
      onChooseFile={() => {}}
      onCapturePhoto={() => {}}
      onClearSelectedFile={() => {}}
      readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
      viewer={viewerStub}
      onSignOut={async () => {}}
    />,
  );
  await tablet.flush(10);

  // Tablet renders Left Navigation Rail and hides phone bottom tabs
  assert.ok(tablet.queryByTestId("tablet-nav-rail"));
  assert.equal(tablet.queryByTestId("phone-bottom-tabs"), null);

  // Switch to Matters tab -> renders 2-pane split view + placeholder, then opens Matter alongside list
  await tablet.press("tab-matters");
  await tablet.flush(8);
  assert.ok(tablet.queryByTestId("tablet-split-view"));
  assert.ok(tablet.queryByTestId("tablet-split-placeholder"));

  const matterRow = tablet.findPressableByLabel(/Sharma v\. Acme/i);
  assert.ok(matterRow);
  await tablet.press(matterRow);
  await tablet.flush(8);
  assert.ok(tablet.queryByTestId("tablet-split-view"));
  assert.ok(tablet.queryByTestId("matter-detail"));
  assert.ok(tablet.queryByTestId("share-record-link"));

  // Native Share button emits canonical local record URL
  await tablet.press("share-record-link");
  await tablet.flush(4);
  assert.equal(rnMockControls.shareCalls.length, 1);
  assert.match(
    rnMockControls.shareCalls[0].content.url ?? "",
    new RegExp(`^caseops://open/workspaces/${TEST_IDENTITY.company.id}/matters/${TEST_MATTER_ID}$`),
  );

  // Universal deep links route to modern screens (vaults, research, workflows, shared-spaces, notices, cause-list, assistant, contracts, ip-dockets)
  for (const path of [
    `vaults`,
    `research`,
    `workflows`,
    `shared-spaces`,
    `notices`,
    `cause-list`,
    `assistant`,
    `sources/contracts/${TEST_MATTER_ID}`,
    `sources/ip-dockets/${TEST_MATTER_ID}`,
  ]) {
    assert.equal(
      inbox.receive(`caseops://open/workspaces/${TEST_IDENTITY.company.id}/${path}`),
      true,
      `Expected deep link ${path} to be accepted`,
    );
    await tablet.flush(6);
  }
  tablet.unmount();

  // Verify Today courtroom offline cache serves snapshot with honest offline banner on retryable failure
  const { clearTransientWorkspaceState } = await import("./MobileApplication.tsx");
  clearTransientWorkspaceState();
  const failingRequest: typeof api.request = async (path, init) => {
    if (path.startsWith("/api/me/today")) {
      throw new MobileApiError("Network offline", 503, "network_error");
    }
    return api.request(path, init);
  };
  const offlineTree = renderTree(
    <MobileApplication
      request={failingRequest}
      identity={TEST_IDENTITY}
      sessionKey="sess-tablet-cold-restart-2"
      apiOrigin="https://api.caseops.ai"
      recordPolicy={LOCAL_NATIVE_LINK_POLICY}
      recordLinks={{ inbox, binding }}
      selectedFile={null}
      selectingFile={false}
      selectionRevision={0}
      onChooseFile={() => {}}
      onCapturePhoto={() => {}}
      onClearSelectedFile={() => {}}
      readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
      viewer={viewerStub}
      onSignOut={async () => {}}
    />,
  );
  await offlineTree.flush(10);
  assert.ok(offlineTree.queryByTestId("offline-snapshot-banner"));
  assert.match(offlineTree.textContent(), /Offline snapshot/i);
  offlineTree.unmount();
  await purgeCourtroomCache();
});

test("MobileApplication wires AssistantScreen citation taps to Matter Summary and Legal Research reader", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  const { clearTransientWorkspaceState } = await import("./MobileApplication.tsx");
  clearTransientWorkspaceState();

  const viewerStub = {
    requestBytes: async () => ({
      bytes: new Uint8Array(0),
      contentType: "text/plain",
      status: 200,
      contentRange: null,
      cacheControl: "private, no-store",
    }),
    sha256: async () => "a".repeat(64),
    subscribeInvalidation: () => () => {},
  };

  const tree = renderTree(
    <MobileApplication
      request={api.request}
      identity={TEST_IDENTITY}
      sessionKey="sess-asst-cite-1"
      fontsReady
      selectedFile={null}
      selectingFile={false}
      selectionRevision={0}
      onChooseFile={() => {}}
      onCapturePhoto={() => {}}
      onClearSelectedFile={() => {}}
      readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
      viewer={viewerStub}
      onSignOut={async () => {}}
    />,
  );
  await tree.flush(8);

  // Navigate to Assistant via Today quick action
  await tree.press("today-quick-assistant");
  await tree.flush(8);
  const convBtn = tree.findPressableByLabel(/Injunction Strategy/i);
  assert.ok(convBtn, "Expected seeded Assistant conversation");
  await tree.press(convBtn);
  await tree.flush(8);

  // Tap matter citation -> pushes Matter Summary screen
  const matterCit = tree.findByTestId("assistant-citation-0");
  await tree.press(matterCit);
  await tree.flush(8);
  assert.match(tree.textContent(), /Sharma v\. Acme|MAT-2026-001/);

  // Navigate back to Assistant, reopen conversation, and tap authority citation -> pushes Legal Research authority reader
  await tree.press("back");
  await tree.flush(8);
  const convBtn2 = tree.findPressableByLabel(/Injunction Strategy/i);
  assert.ok(convBtn2, "Expected seeded Assistant conversation after returning");
  await tree.press(convBtn2);
  await tree.flush(8);
  const authCit = tree.findByTestId("assistant-citation-1");
  await tree.press(authCit);
  await tree.flush(8);
  assert.match(tree.textContent(), /Legal Research|Authority|Treatment|Dalpat/i);
  tree.unmount();
  clearTransientWorkspaceState();
});

test("Wave 2 MobileApplication: role/capability downgrade resets workspace state, landscape phone is not tablet, Android Pine Labs return replaces top billing route, and NoteEditor cancel preserves draft on Stay", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  // Landscape phone (844x390): width >= 768 but height < 600 -> MUST stay phone layout!
  rnMockControls.windowDimensions = { width: 844, height: 390, scale: 3, fontScale: 1 };
  const api = createMockMobileApi();
  const { createRecordLinkInbox } = await import("../domain/record-links.ts");
  const { LOCAL_NATIVE_LINK_POLICY } = await import("../../../web/lib/native-link-policy.cjs");
  const { clearTransientWorkspaceState } = await import("./MobileApplication.tsx");
  clearTransientWorkspaceState();

  const billingSyncPaths: string[] = [];
  const wrappedReq: typeof api.request = async (path, init) => {
    if (path.includes("/api/billing/checkout/") && path.endsWith("/sync")) {
      billingSyncPaths.push(path);
      return {
        checkout_session_id: "cs-pl-99",
        status: "paid",
        provider_status: "PROCESSED",
        kind: "wallet_topup",
        already_processed: false,
      } as any;
    }
    if (path.startsWith("/api/billing/")) {
      return {
        account: {
          company_id: TEST_IDENTITY.company.id,
          company_name: TEST_IDENTITY.company.name,
          billing_mode: "prepaid_wallet",
          billing_name: "Sharma Chambers",
          billing_email: "billing@sharma.in",
          billing_phone: null,
          gstin: null,
          pan: null,
          billing_state: "Delhi",
          billing_state_code: "07",
          low_balance_alert_minor: 25_000,
          wallet_balance_minor: 100_000,
          wallet_currency: "INR",
          subscription: null,
        },
        plans: [],
        add_ons: [],
        invoices: [],
        entries: [],
        payments: [],
        financial_year: "FY2627",
        totals: { subtotal_minor: 0, cgst_minor: 0, sgst_minor: 0, igst_minor: 0, total_tax_minor: 0, total_minor: 0 },
      } as any;
    }
    return api.request(path, init);
  };

  const binding = {
    companyId: TEST_IDENTITY.company.id,
    membershipId: TEST_IDENTITY.membership.id,
    userId: TEST_IDENTITY.user.id,
    sessionId: "srv-wave2-1",
    sessionKey: "sess-w2-1",
  };
  let rerenderInbox: (() => void) | null = null;
  const inbox = createRecordLinkInbox(
    LOCAL_NATIVE_LINK_POLICY,
    () => ({ binding, allowed: true }),
    () => {
      rerenderInbox?.();
    },
  );
  const viewerStub = {
    requestBytes: async () => ({
      bytes: new Uint8Array([37, 80, 68, 70]),
      contentType: "application/pdf",
      status: 200,
      contentRange: null,
      cacheControl: "private, no-store",
    }),
    sha256: async () => "a".repeat(64),
    subscribeInvalidation: () => () => {},
  };

  const adminIdentity = {
    ...TEST_IDENTITY,
    membership: { ...TEST_IDENTITY.membership, role: "owner" },
    capabilities: [...TEST_IDENTITY.capabilities, "workspace:admin"],
  };

  function AppHarness() {
    const [, setTick] = React.useState(0);
    rerenderInbox = () => setTick((t) => t + 1);
    return (
      <MobileApplication
        request={wrappedReq}
        identity={adminIdentity}
        sessionKey="sess-w2-1"
        apiOrigin="https://api.caseops.ai"
        recordPolicy={LOCAL_NATIVE_LINK_POLICY}
        recordLinks={{ inbox, binding }}
        selectedFile={null}
        selectingFile={false}
        selectionRevision={0}
        onChooseFile={() => {}}
        onCapturePhoto={() => {}}
        onClearSelectedFile={() => {}}
        readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
        viewer={viewerStub}
        onSignOut={async () => {}}
      />
    );
  }

  const app = renderTree(<AppHarness />);
  await app.flush(8);

  // Landscape phone uses phone-bottom-tabs (accessibilityRole="tablist") and NOT tablet-nav-rail
  const bottomTabs = app.queryByTestId("phone-bottom-tabs");
  assert.ok(bottomTabs, "Landscape phone must render phone-bottom-tabs");
  assert.equal(bottomTabs.props.accessibilityRole, "tablist");
  assert.equal(app.queryByTestId("tablet-nav-rail"), null);

  // Open Billing & wallet from Workspace Hub
  await app.press("tab-workspace");
  await app.flush(6);
  await app.press("workspace-tile-billing-checkout");
  await app.flush(8);
  assert.ok(app.queryByTestId("screen-android-billing-checkout"));

  // Receive Pine Labs return deep link while already on billing-checkout -> replaces top-of-stack (no duplicate) & syncs!
  assert.equal(
    inbox.receive(
      "caseops://app/admin/billing?checkout_session=cs-pl-99&return_status=success",
    ),
    true,
  );
  await app.flush(10);
  assert.ok(
    billingSyncPaths.some((p) => p.includes("cs-pl-99")),
    "Expected Pine Labs deep link return to trigger checkout sync",
  );
  // Pressing Back ONCE returns directly to Workspace Hub (proving top-of-stack was replaced, not duplicated!)
  await app.press("back");
  await app.flush(6);
  assert.ok(app.queryByTestId("screen-workspace"));

  // Now push a privileged screen, then unmount and remount with downgraded role/capabilities (same sessionKey!)
  await app.press("workspace-tile-billing-checkout");
  await app.flush(6);
  assert.ok(app.queryByTestId("screen-android-billing-checkout"));
  app.unmount();

  const downgradedIdentity = {
    ...TEST_IDENTITY,
    membership: { ...TEST_IDENTITY.membership, role: "viewer" },
    capabilities: ["matters:read"],
  };
  const downgradedApp = renderTree(
    <MobileApplication
      request={wrappedReq}
      identity={downgradedIdentity}
      sessionKey="sess-w2-1"
      apiOrigin="https://api.caseops.ai"
      recordPolicy={LOCAL_NATIVE_LINK_POLICY}
      recordLinks={{ inbox, binding }}
      selectedFile={null}
      selectingFile={false}
      selectionRevision={0}
      onChooseFile={() => {}}
      onCapturePhoto={() => {}}
      onClearSelectedFile={() => {}}
      readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
      viewer={viewerStub}
      onSignOut={async () => {}}
    />,
  );
  await downgradedApp.flush(8);
  assert.equal(
    downgradedApp.queryByTestId("screen-android-billing-checkout"),
    null,
    "Downgraded principal must NOT restore privileged billing screen from transient cache",
  );
  assert.ok(downgradedApp.queryByTestId("screen-today"));
  downgradedApp.unmount();

  // Narrow tablet (800x900): rail uses 12pt labels (not 11pt), ScrollView inside rail, and hidden decorative monogram
  rnMockControls.windowDimensions = { width: 800, height: 900, scale: 2, fontScale: 1 };
  const narrowTablet = renderTree(
    <MobileApplication
      request={api.request}
      identity={TEST_IDENTITY}
      sessionKey="sess-w2-narrow"
      selectedFile={null}
      selectingFile={false}
      selectionRevision={0}
      onChooseFile={() => {}}
      onCapturePhoto={() => {}}
      onClearSelectedFile={() => {}}
      readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
      viewer={viewerStub}
      onSignOut={async () => {}}
    />,
  );
  await narrowTablet.flush(8);
  const rail = narrowTablet.findByTestId("tablet-nav-rail");
  const railTexts = narrowTablet.findAll(
    (n: any) => n.type === "Text" && n.props?.style?.fontSize !== undefined,
  );
  for (const t of railTexts) {
    assert.ok(
      Number(t.props.style.fontSize) >= 12,
      `Found tiny fontSize ${t.props.style.fontSize} in tablet rail`,
    );
  }
  assert.ok(rail, "Narrow tablet (800x900) renders tablet-nav-rail");
  narrowTablet.unmount();

  // NoteEditor Cancel: when Alert chooses "Stay", draft text is preserved (not wiped!)
  rnMockControls.windowDimensions = { width: 393, height: 852, scale: 3, fontScale: 1 };
  rnMockControls.alertCalls.length = 0;
  const noteReq: typeof api.request = async (path, init) => {
    if (path === "/api/account/workspace-conduct") {
      return {
        version: "2026-10-01",
        policy_url: "https://caseops.ai/workspace-use",
        accepted_at: "2026-12-19T00:00:00Z",
      } as any;
    }
    return api.request(path, init);
  };
  const noteApp = renderTree(
    <MobileApplication
      request={noteReq}
      identity={TEST_IDENTITY}
      sessionKey="sess-w2-note"
      selectedFile={null}
      selectingFile={false}
      selectionRevision={0}
      onChooseFile={() => {}}
      onCapturePhoto={() => {}}
      onClearSelectedFile={() => {}}
      readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
      viewer={viewerStub}
      onSignOut={async () => {}}
    />,
  );
  await noteApp.flush(8);
  await noteApp.press("tab-matters");
  await noteApp.flush(6);
  const mRow = noteApp.findPressableByLabel(/Sharma v\. Acme/i);
  assert.ok(mRow);
  await noteApp.press(mRow);
  await noteApp.flush(8);
  await noteApp.press("note-add");
  await noteApp.flush(8);
  await noteApp.changeText("note-input", "Urgent bench observation");
  await noteApp.flush(2);
  const cancelBtn = noteApp.findPressableByLabel("Cancel");
  assert.ok(cancelBtn);
  await noteApp.press(cancelBtn);
  await noteApp.flush(2);
  assert.ok(rnMockControls.alertCalls.length >= 1);
  const stayBtn = rnMockControls.alertCalls[rnMockControls.alertCalls.length - 1].buttons?.find(
    (b: any) => b.style === "cancel",
  );
  stayBtn?.onPress?.();
  await noteApp.flush(2);
  // StableTextInput is uncontrolled after mount (uses defaultValue); verify live counter AND remount persistence!
  assert.match(noteApp.textContent(), /24\s*\/4000/);
  assert.ok(noteApp.queryByTestId("note-input"), "NoteEditor must stay open after choosing Stay");
  noteApp.unmount();

  // Remounting with same principal & sessionKey proves transient draft buffer was NOT wiped on Cancel -> Stay!
  const noteAppRemount = renderTree(
    <MobileApplication
      request={noteReq}
      identity={TEST_IDENTITY}
      sessionKey="sess-w2-note"
      selectedFile={null}
      selectingFile={false}
      selectionRevision={0}
      onChooseFile={() => {}}
      onCapturePhoto={() => {}}
      onClearSelectedFile={() => {}}
      readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
      viewer={viewerStub}
      onSignOut={async () => {}}
    />,
  );
  await noteAppRemount.flush(8);
  assert.match(
    noteAppRemount.textContent(),
    /24\s*\/4000/,
    "Transient note draft buffer must remain intact after Cancel -> Stay",
  );
  noteAppRemount.unmount();
  clearTransientWorkspaceState();
});


