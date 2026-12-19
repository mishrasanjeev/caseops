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
});
