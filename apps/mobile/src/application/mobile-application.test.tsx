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
  for (const tab of ["Matters", "Calendar", "Work", "Workspace", "Today"]) {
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
    /Legal Research/i,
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
  assert.match(firstMount.textContent(), /Legal Research/i);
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
  assert.match(secondMount.textContent(), /Legal Research/i);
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
      sessionKey="sess-tablet-1"
      apiOrigin="https://api.caseops.ai"
      recordPolicy={LOCAL_NATIVE_LINK_POLICY}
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

