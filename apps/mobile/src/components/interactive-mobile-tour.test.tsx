import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderTree } from "../../test-support/react-tree-renderer.mjs";
import { rnMockControls } from "../../test-support/rn-mocks.mjs";
import { createMockMobileApi, TEST_IDENTITY } from "../../test-support/mock-api.ts";
import {
  buildMobilePlatformTourSteps,
  resetMobilePlatformTourMemoryForTests,
  type MobileTourStep,
} from "../domain/platform-tour.ts";
import { InteractiveMobileTour } from "./InteractiveMobileTour.tsx";
import { MobileApplication } from "../application/MobileApplication.tsx";

test("InteractiveMobileTour renders null when hidden or empty and supports full step traversal, explore, dismiss, and finish", async () => {
  const steps = buildMobilePlatformTourSteps(["ai:generate", "authorities:search", "ip:read"]);
  const hidden = renderTree(
    <InteractiveMobileTour
      visible={false}
      steps={steps}
      stepIndex={0}
      onSelectStep={() => {}}
      onExploreStep={() => {}}
      onDismiss={() => {}}
      onFinish={() => {}}
    />,
  );
  assert.equal(hidden.queryByTestId("mobile-platform-tour"), null);
  hidden.unmount();

  const empty = renderTree(
    <InteractiveMobileTour
      visible
      steps={[]}
      stepIndex={0}
      onSelectStep={() => {}}
      onExploreStep={() => {}}
      onDismiss={() => {}}
      onFinish={() => {}}
    />,
  );
  assert.equal(empty.queryByTestId("mobile-platform-tour"), null);
  empty.unmount();

  const selected: number[] = [];
  const explored: MobileTourStep[] = [];
  let dismissed = 0;
  let finished = 0;

  const first = renderTree(
    <InteractiveMobileTour
      visible
      steps={steps}
      stepIndex={0}
      onSelectStep={(idx) => selected.push(idx)}
      onExploreStep={(step) => explored.push(step)}
      onDismiss={() => dismissed++}
      onFinish={() => finished++}
    />,
  );
  assert.match(first.textContent(), /Interactive tour · Step 1 of 6/);
  assert.equal(first.queryByTestId("mobile-tour-prev"), null);
  for (const id of ["mobile-tour-dismiss", "mobile-tour-explore", "mobile-tour-next"]) {
    const node = first.findByTestId(id);
    if (typeof node.props.style === "function") {
      node.props.style({ pressed: false });
      node.props.style({ pressed: true });
    }
  }
  await first.press("mobile-tour-next");
  await first.press("mobile-tour-explore");
  await first.press("mobile-tour-pill-contracts-ip");
  await first.press("mobile-tour-dismiss");
  assert.deepEqual(selected, [1, 4]);
  assert.equal(explored[0]?.id, "today");
  assert.equal(dismissed, 1);
  first.unmount();

  const last = renderTree(
    <InteractiveMobileTour
      visible
      steps={steps}
      stepIndex={steps.length - 1}
      onSelectStep={(idx) => selected.push(idx)}
      onExploreStep={(step) => explored.push(step)}
      onDismiss={() => dismissed++}
      onFinish={() => finished++}
    />,
  );
  assert.match(last.textContent(), /Interactive tour · Step 6 of 6/);
  for (const id of ["mobile-tour-prev", "mobile-tour-finish"]) {
    const node = last.findByTestId(id);
    if (typeof node.props.style === "function") {
      node.props.style({ pressed: false });
      node.props.style({ pressed: true });
    }
  }
  await last.press("mobile-tour-prev");
  await last.press("mobile-tour-finish");
  assert.equal(selected[selected.length - 1], steps.length - 2);
  assert.equal(finished, 1);
  last.unmount();
});

test("MobileApplication auto-opens tour on first login, persists completion across remount, and relaunches from More, Guide, and Account", async () => {
  rnMockControls.reset();
  resetMobilePlatformTourMemoryForTests();
  rnMockControls.setPlatformOS("android");
  const api = createMockMobileApi();

  const makeProps = (sessionKey: string) => ({
    request: api.request,
    identity: TEST_IDENTITY,
    sessionKey,
    selectedFile: null,
    selectingFile: false,
    selectionRevision: 0,
    onChooseFile: () => {},
    onCapturePhoto: () => {},
    onClearSelectedFile: () => {},
    readFileSelection: () => ({ picking: false, revision: 0, hasSelection: false }),
    viewer: {
      requestBytes: async () => ({
        bytes: new Uint8Array(0),
        contentType: "text/plain",
        status: 200,
        contentRange: null,
        cacheControl: "private, no-store",
      }),
      sha256: async () => "a".repeat(64),
      subscribeInvalidation: () => () => {},
    },
    onSignOut: async () => {},
  });

  const firstRun = renderTree(<MobileApplication {...makeProps("tour-sess-1")} />);
  await firstRun.flush(10);

  // First login automatically pops up the interactive tour.
  assert.ok(firstRun.queryByTestId("mobile-platform-tour"), "Tour should auto-open on first login");
  await firstRun.press("mobile-tour-next");
  await firstRun.flush(4);
  assert.match(firstRun.textContent(), /Interactive tour · Step 2 of 6/);

  // Try this screen jumps cleanly to Matters while keeping the engaged tour open.
  await firstRun.press("mobile-tour-explore");
  await firstRun.flush(6);
  assert.ok(firstRun.queryByTestId("mobile-platform-tour"));

  // Jump to last step and finish.
  await firstRun.press("mobile-tour-pill-more-help");
  await firstRun.flush(4);
  await firstRun.press("mobile-tour-explore");
  await firstRun.flush(6);
  await firstRun.press("mobile-tour-finish");
  await firstRun.flush(6);
  assert.equal(firstRun.queryByTestId("mobile-platform-tour"), null);
  firstRun.unmount();

  // Returning login must NOT auto-open again.
  const secondRun = renderTree(<MobileApplication {...makeProps("tour-sess-2")} />);
  await secondRun.flush(10);
  assert.equal(secondRun.queryByTestId("mobile-platform-tour"), null);

  // Relaunch from More tab -> Tour pill.
  await secondRun.press("tab-workspace");
  await secondRun.flush(6);
  await secondRun.press("hub-platform-tour");
  await secondRun.flush(4);
  assert.ok(secondRun.queryByTestId("mobile-platform-tour"), "Tour should relaunch from More hub");
  await secondRun.press("mobile-tour-dismiss");
  await secondRun.flush(4);
  assert.equal(secondRun.queryByTestId("mobile-platform-tour"), null);

  // Relaunch from Help (Product Guide) screen.
  await secondRun.press("workspace-tile-product-guide");
  await secondRun.flush(8);
  await secondRun.press("guide-start-tour");
  await secondRun.flush(4);
  assert.ok(secondRun.queryByTestId("mobile-platform-tour"), "Tour should relaunch from Product Guide");
  await secondRun.press("mobile-tour-dismiss");
  await secondRun.flush(4);

  // Navigate back to More -> Account and relaunch from Account screen.
  rnMockControls.emitBackPress();
  await secondRun.flush(6);
  await secondRun.press("workspace-tile-account");
  await secondRun.flush(8);
  await secondRun.press("account-start-tour");
  await secondRun.flush(4);
  assert.ok(secondRun.findByTestId("mobile-platform-tour"), "Tour should relaunch from Account");
  secondRun.unmount();
});
