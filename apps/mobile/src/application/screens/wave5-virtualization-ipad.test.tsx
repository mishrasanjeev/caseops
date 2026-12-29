import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import {
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { renderTree } from "../../../test-support/react-tree-renderer.mjs";
import { getPackageMock, rnMockControls } from "../../../test-support/rn-mocks.mjs";
import {
  createMockMobileApi,
  FULL_CAPABILITIES,
  TEST_MATTER_ID,
} from "../../../test-support/mock-api.ts";
import {
  ScreenKeyboardScroll,
  SheetModal,
  ToastProvider,
  useDebouncedValue,
} from "../../components/BoundRegister.tsx";
import { radii } from "../../components/theme.ts";
import type { LegalIntelVaultsRepository } from "../../domain/legal-intel-vaults.ts";
import { AdminGovernanceScreen } from "./BriefGuideAdminScreens.tsx";
import { MattersScreen } from "./MattersScreen.tsx";
import { VaultsScreen } from "./VaultsKnowledgeScreens.tsx";
import {
  AgenticWorkflowsScreen,
  SharedSpacesScreen,
} from "./WorkflowsSpacesScreens.tsx";

const ADMIN_CAPABILITIES = [
  ...FULL_CAPABILITIES,
  "company:manage_users",
  "teams:manage",
  "matter_access:manage",
  "legal_holds:manage",
  "workspace:admin",
];

function wrap(el: React.ReactElement) {
  return <ToastProvider>{el}</ToastProvider>;
}

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

test("useDebouncedValue updates immediately when delayMs <= 0 and debounces rapid updates cleanly", async () => {
  rnMockControls.reset();

  function Probe({ value, delayMs }: { value: string; delayMs?: number }) {
    const debounced = useDebouncedValue(value, delayMs);
    return <Text testID="debounced-out">{debounced}</Text>;
  }

  // Immediate mode when delayMs <= 0
  const immediate = renderTree(<Probe value="alpha" delayMs={0} />);
  assert.equal(immediate.textContent(immediate.findByTestId("debounced-out")), "alpha");
  immediate.rerender(<Probe value="beta" delayMs={0} />);
  assert.equal(immediate.textContent(immediate.findByTestId("debounced-out")), "beta");
  immediate.unmount();

  // Timed debounce mode
  const timed = renderTree(<Probe value="initial" delayMs={40} />);
  assert.equal(timed.textContent(timed.findByTestId("debounced-out")), "initial");

  timed.rerender(<Probe value="intermediate" delayMs={40} />);
  await sleep(15);
  assert.equal(
    timed.textContent(timed.findByTestId("debounced-out")),
    "initial",
    "Value should not emit before debounce delay elapses",
  );

  timed.rerender(<Probe value="final" delayMs={40} />);
  await sleep(15);
  assert.equal(
    timed.textContent(timed.findByTestId("debounced-out")),
    "initial",
    "Rapid second change must reset the debounce timer",
  );

  await sleep(45);
  await timed.flush(2);
  assert.equal(timed.textContent(timed.findByTestId("debounced-out")), "final");
  timed.unmount();
});

test("ScreenKeyboardScroll wraps KeyboardAvoidingView and ScrollView with platform behavior and forwarded props", () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("ios");

  const iosTree = renderTree(
    <ScreenKeyboardScroll
      testID="kb-scroll"
      style={{ backgroundColor: "#FFFFFF" }}
      contentContainerStyle={{ paddingBottom: 99 }}
      refreshControl={<RefreshControl refreshing={false} onRefresh={() => {}} />}
    >
      <Text>Form body</Text>
    </ScreenKeyboardScroll>,
  );

  const kavIos = iosTree.findAllByType("KeyboardAvoidingView")[0];
  assert.ok(kavIos);
  assert.equal(kavIos.props.behavior, "padding");
  assert.deepEqual(kavIos.props.style, { flex: 1 });

  const scrollIos = iosTree.findByTestId("kb-scroll");
  assert.equal(scrollIos.type, "ScrollView");
  assert.equal(scrollIos.props.keyboardShouldPersistTaps, "handled");
  assert.deepEqual(scrollIos.props.style, { backgroundColor: "#FFFFFF" });
  const flatContent = StyleSheet.flatten(scrollIos.props.contentContainerStyle);
  assert.equal(flatContent.paddingBottom, 99);
  assert.ok(scrollIos.props.refreshControl);
  assert.match(iosTree.textContent(), /Form body/);
  iosTree.unmount();

  rnMockControls.setPlatformOS("android");
  const androidTree = renderTree(
    <ScreenKeyboardScroll testID="kb-scroll-android">
      <Text>Android form</Text>
    </ScreenKeyboardScroll>,
  );
  const kavAndroid = androidTree.findAllByType("KeyboardAvoidingView")[0];
  assert.equal(kavAndroid.props.behavior, undefined);
  androidTree.unmount();
});

test("SheetModal adapts from phone bottom sheet (<768) to centered tablet dialog (>=768)", async () => {
  rnMockControls.reset();

  // Phone layout (393px)
  rnMockControls.windowDimensions = { width: 393, height: 852, scale: 3, fontScale: 1 };
  let closedCount = 0;
  const phoneTree = renderTree(
    <SheetModal
      visible
      testID="responsive-sheet"
      title="Matter Details"
      onClose={() => {
        closedCount += 1;
      }}
    >
      <Text>Phone content</Text>
    </SheetModal>,
  );
  const phoneKav = phoneTree.findAllByType("KeyboardAvoidingView")[0];
  assert.equal(phoneKav.props.style.justifyContent, "flex-end");
  const phoneSheet = phoneTree.findByTestId("responsive-sheet");
  assert.equal(phoneSheet.props.style.borderTopLeftRadius, radii.sheet);
  assert.equal(phoneSheet.props.style.maxHeight, "90%");
  assert.equal(phoneSheet.props.style.maxWidth, 720);
  phoneTree.unmount();

  // iPad / tablet layout (768px & 1024px)
  for (const tabletWidth of [768, 1024]) {
    rnMockControls.windowDimensions = { width: tabletWidth, height: 1024, scale: 2, fontScale: 1 };
    const tabletTree = renderTree(
      <SheetModal
        visible
        testID="responsive-sheet"
        title="Matter Details"
        onClose={() => {
          closedCount += 1;
        }}
      >
        <Text>Tablet content</Text>
      </SheetModal>,
    );
    const tabletKav = tabletTree.findAllByType("KeyboardAvoidingView")[0];
    assert.equal(tabletKav.props.style.justifyContent, "center");
    assert.equal(tabletKav.props.style.alignItems, "center");
    assert.equal(tabletKav.props.style.padding, 24);

    const tabletSheet = tabletTree.findByTestId("responsive-sheet");
    assert.equal(tabletSheet.props.style.maxWidth, 560);
    assert.equal(tabletSheet.props.style.width, "100%");
    assert.equal(tabletSheet.props.style.maxHeight, "86%");
    assert.equal(tabletSheet.props.style.borderRadius, radii.xl);

    const dismiss = tabletTree.findPressableByLabel(/Dismiss sheet/i);
    assert.ok(dismiss);
    await tabletTree.press(dismiss);
    tabletTree.unmount();
  }
  assert.equal(closedCount, 2);
});

test("MattersScreen virtualizes via FlatList, highlights selectedMatterId, and debounces live search", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  const tree = renderTree(
    wrap(
      <MattersScreen
        repository={api.repository}
        parity={api.parity}
        canWrite
        active
        selectedMatterId={TEST_MATTER_ID}
        openMatter={() => {}}
      />,
    ),
  );
  await tree.flush(8);

  const list = tree.findByTestId("matters-list");
  assert.equal(list.type, "FlatList");
  assert.equal(list.props.initialNumToRender, 12);
  assert.equal(list.props.windowSize, 7);
  assert.equal(list.props.keyboardShouldPersistTaps, "handled");

  // Active row highlight in iPad split view
  assert.ok(tree.queryByTestId(`matter-row-selected-${TEST_MATTER_ID}`));
  assert.match(tree.textContent(), /Sharma v\. Acme/);

  const callsBefore = api.calls.filter((c) => c.path.startsWith("/api/matters")).length;
  await tree.changeText("matter-search", "Acme");
  // Should not have queried immediately before 250ms debounce
  const callsImmediate = api.calls.filter((c) => c.path.startsWith("/api/matters")).length;
  assert.equal(callsImmediate, callsBefore);

  await sleep(280);
  await tree.flush(6);
  const searchCalls = api.calls.filter(
    (c) => c.path.startsWith("/api/matters") && c.path.includes("q=Acme"),
  );
  assert.ok(searchCalls.length >= 1, "Expected debounced matter search request");
  tree.unmount();
});

test("VaultsScreen virtualizes vaults & documents with FlatList, shows page/citation badges, filters matrix risks, and supports splitMode", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  // Augment reviewTableMatrix to return high, medium, and low risk cells
  const baseMatrix = await api.legalIntel.reviewTableMatrix("v-1", "rt-1");
  const multiRiskRepo: LegalIntelVaultsRepository = {
    ...api.legalIntel,
    async reviewTableMatrix() {
      return {
        ...baseMatrix,
        cells: [
          {
            ...baseMatrix.cells[0],
            id: "cell-high",
            extracted_value: "Uncapped indemnity exposure",
            risk_level: "high",
          },
          {
            ...baseMatrix.cells[0],
            id: "cell-medium",
            extracted_value: "20% liability cap",
            risk_level: "medium",
          },
          {
            ...baseMatrix.cells[0],
            id: "cell-low",
            extracted_value: "Standard confidentiality clause",
            risk_level: "low",
          },
        ],
        summary_stats: {
          ...baseMatrix.summary_stats,
          total_cells: 3,
          populated_cells: 3,
          high_risk_cells: 1,
        },
      };
    },
  };

  // 1. Vaults list FlatList + debounced search
  const tree = renderTree(
    wrap(
      <VaultsScreen
        repo={multiRiskRepo}
        repository={api.repository}
        capabilities={[...FULL_CAPABILITIES]}
      />,
    ),
  );
  await tree.flush(8);

  const vaultsList = tree.findByTestId("vaults-list");
  assert.equal(vaultsList.type, "FlatList");
  assert.equal(vaultsList.props.initialNumToRender, 12);
  assert.equal(vaultsList.props.windowSize, 7);
  assert.equal(vaultsList.props.keyboardShouldPersistTaps, "handled");
  assert.match(tree.textContent(), /M&A Diligence Room/);

  // Open vault detail -> Documents FlatList + page count badge
  await tree.press("vault-card-v-1");
  await tree.flush(8);
  const docsList = tree.findByTestId("vault-documents-list");
  assert.equal(docsList.type, "FlatList");
  assert.equal(docsList.props.initialNumToRender, 12);
  assert.equal(docsList.props.windowSize, 7);
  assert.equal(docsList.props.keyboardShouldPersistTaps, "handled");
  const pagesBadge = tree.findByTestId("vault-doc-pages-vd-1");
  assert.match(tree.textContent(pagesBadge), /18 pages/);

  // Open Review Tables -> Matrix -> Risk Filter Chips
  await tree.press("vault-tab-tables");
  await tree.flush(6);
  await tree.press("vault-table-rt-1");
  await tree.flush(8);

  const riskFilter = tree.findByTestId("vault-risk-filter");
  assert.ok(riskFilter);
  const matrixList = tree.findByTestId("vault-matrix-list");
  assert.equal(matrixList.type, "FlatList");

  // All risks visible initially
  assert.ok(tree.queryByTestId("vault-cell-cell-high"));
  assert.ok(tree.queryByTestId("vault-cell-cell-medium"));
  assert.ok(tree.queryByTestId("vault-cell-cell-low"));

  // Filter High
  await tree.press("vault-risk-filter-high");
  assert.ok(tree.queryByTestId("vault-cell-cell-high"));
  assert.equal(tree.queryByTestId("vault-cell-cell-medium"), null);
  assert.equal(tree.queryByTestId("vault-cell-cell-low"), null);

  // Filter Medium
  await tree.press("vault-risk-filter-medium");
  assert.equal(tree.queryByTestId("vault-cell-cell-high"), null);
  assert.ok(tree.queryByTestId("vault-cell-cell-medium"));
  assert.equal(tree.queryByTestId("vault-cell-cell-low"), null);

  // Filter Low
  await tree.press("vault-risk-filter-low");
  assert.equal(tree.queryByTestId("vault-cell-cell-high"), null);
  assert.equal(tree.queryByTestId("vault-cell-cell-medium"), null);
  assert.ok(tree.queryByTestId("vault-cell-cell-low"));

  // Filter All restores all 3
  await tree.press("vault-risk-filter-all");
  assert.ok(tree.queryByTestId("vault-cell-cell-high"));
  assert.ok(tree.queryByTestId("vault-cell-cell-medium"));
  assert.ok(tree.queryByTestId("vault-cell-cell-low"));
  tree.unmount();

  // 2. iPad splitMode + initialVaultId renders both list and detail panes simultaneously
  const splitTree = renderTree(
    wrap(
      <VaultsScreen
        repo={multiRiskRepo}
        repository={api.repository}
        capabilities={[...FULL_CAPABILITIES]}
        initialVaultId="v-1"
        splitMode
      />,
    ),
  );
  await splitTree.flush(8);
  assert.ok(splitTree.queryByTestId("vaults-split-view"));
  assert.ok(splitTree.queryByTestId("vaults-list"));
  assert.ok(splitTree.queryByTestId("vault-documents-list"));
  splitTree.unmount();
});

test("AgenticWorkflowsScreen virtualizes runs and audio lists with FlatList + debounce, and supports initialWorkflowId / initialSpaceId", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  const wfTree = renderTree(
    wrap(
      <AgenticWorkflowsScreen
        repo={api.workflowsAdmin}
        repository={api.repository}
        capabilities={[...FULL_CAPABILITIES]}
      />,
    ),
  );
  await wfTree.flush(8);

  // Runs tab -> FlatList + debounced filter
  const runsTab = wfTree.findPressableByLabel(/Runs & Approvals/i);
  assert.ok(runsTab);
  await wfTree.press(runsTab);
  await wfTree.flush(8);

  const runsList = wfTree.findByTestId("wf-runs-list");
  assert.equal(runsList.type, "FlatList");
  assert.equal(runsList.props.initialNumToRender, 12);
  assert.equal(runsList.props.windowSize, 7);
  assert.ok(wfTree.queryByTestId("wf-run-run-1"));

  await wfTree.changeText("wf-runs-search", "no-such-workflow");
  // Still visible before 250ms debounce settles
  assert.ok(wfTree.queryByTestId("wf-run-run-1"));
  await sleep(280);
  await wfTree.flush(4);
  assert.equal(wfTree.queryByTestId("wf-run-run-1"), null);

  // Audio tab -> FlatList + debounced filter
  const audioTab = wfTree.findPressableByLabel(/Audio Transcripts/i);
  assert.ok(audioTab);
  await wfTree.press(audioTab);
  await wfTree.flush(8);

  const audioList = wfTree.findByTestId("wf-audio-list");
  assert.equal(audioList.type, "FlatList");
  assert.equal(audioList.props.initialNumToRender, 12);
  assert.equal(audioList.props.windowSize, 7);
  assert.ok(wfTree.queryByTestId("wf-transcript-tr-1"));
  wfTree.unmount();

  // initialWorkflowId opens run detail directly inside ScreenKeyboardScroll
  const deepWf = renderTree(
    wrap(
      <AgenticWorkflowsScreen
        repo={api.workflowsAdmin}
        repository={api.repository}
        capabilities={[...FULL_CAPABILITIES]}
        initialWorkflowId="run-1"
      />,
    ),
  );
  await deepWf.flush(8);
  assert.match(deepWf.textContent(), /Opposition Brief Audit/);
  assert.ok(deepWf.findAllByType("KeyboardAvoidingView").length >= 1);
  deepWf.unmount();

  // SharedSpacesScreen initialSpaceId opens space detail directly inside ScreenKeyboardScroll
  const deepSpace = renderTree(
    wrap(
      <SharedSpacesScreen
        repo={api.workflowsAdmin}
        repository={api.repository}
        parity={api.parity}
        legalIntel={api.legalIntel}
        capabilities={[...FULL_CAPABILITIES]}
        initialSpaceId="sp-1"
      />,
    ),
  );
  await deepSpace.flush(8);
  assert.match(deepSpace.textContent(), /Acme Acquisition Room/);
  assert.ok(deepSpace.queryByTestId("space-participants-roster"));
  assert.ok(deepSpace.findAllByType("KeyboardAvoidingView").length >= 1);
  deepSpace.unmount();
});

test("AdminGovernanceScreen virtualizes people, teams, walls, and audit lists with FlatList and 250ms debounced search", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  const adminTree = renderTree(
    wrap(
      <AdminGovernanceScreen
        repo={api.workflowsAdmin}
        capabilities={ADMIN_CAPABILITIES}
      />,
    ),
  );
  await adminTree.flush(8);

  // People directory FlatList + debounced search
  const empList = adminTree.findByTestId("admin-employees-list");
  assert.equal(empList.type, "FlatList");
  assert.equal(empList.props.initialNumToRender, 12);
  assert.equal(empList.props.windowSize, 7);

  const empCallsBefore = api.calls.filter((c) => c.path.includes("/employees")).length;
  await adminTree.changeText("admin-people-search", "Asha");
  const empCallsImmediate = api.calls.filter((c) => c.path.includes("/employees")).length;
  assert.equal(empCallsImmediate, empCallsBefore);
  await sleep(280);
  await adminTree.flush(6);
  const empSearchCalls = api.calls.filter(
    (c) => c.path.includes("/employees") && c.path.includes("q=Asha"),
  );
  assert.ok(empSearchCalls.length >= 1, "Expected debounced employee directory search");

  // Teams tab FlatList
  const teamsTab = adminTree.findPressableByLabel(/Teams/i);
  assert.ok(teamsTab);
  await adminTree.press(teamsTab);
  await adminTree.flush(8);
  const teamsList = adminTree.findByTestId("admin-teams-list");
  assert.equal(teamsList.type, "FlatList");
  assert.equal(teamsList.props.initialNumToRender, 12);
  assert.equal(teamsList.props.windowSize, 7);

  // Ethical Walls tab FlatList + debounced search
  const wallsTab = adminTree.findPressableByLabel(/Ethical Walls/i);
  assert.ok(wallsTab);
  await adminTree.press(wallsTab);
  await adminTree.flush(8);
  const wallsList = adminTree.findByTestId("admin-walls-list");
  assert.equal(wallsList.type, "FlatList");
  assert.equal(wallsList.props.initialNumToRender, 12);
  assert.equal(wallsList.props.windowSize, 7);

  // Holds & Reviews tab FlatList (access review audit list)
  const govTab = adminTree.findPressableByLabel(/Holds & Reviews/i);
  assert.ok(govTab);
  await adminTree.press(govTab);
  await adminTree.flush(8);
  const reviewsList = adminTree.findByTestId("admin-reviews-list");
  assert.equal(reviewsList.type, "FlatList");
  assert.equal(reviewsList.props.initialNumToRender, 12);
  assert.equal(reviewsList.props.windowSize, 7);

  adminTree.unmount();
});

test("rn-mocks Share and SectionList support recording share calls and rendering section headers/items/empty", async () => {
  rnMockControls.reset();
  const controlsWithShare = rnMockControls as typeof rnMockControls & {
    shareCalls: Array<{
      content: { message?: string; title?: string };
      options?: { dialogTitle?: string };
    }>;
  };
  const rn = getPackageMock("react-native") as {
    Share: {
      share: (
        content: { message: string; title?: string },
        options?: { dialogTitle?: string },
      ) => Promise<{ action: string }>;
    };
  };

  const res = await rn.Share.share(
    { message: "https://caseops.ai/native/open/workspaces/test", title: "Matter" },
    { dialogTitle: "Share Matter" },
  );
  assert.equal(res.action, "sharedAction");
  assert.equal(controlsWithShare.shareCalls.length, 1);
  assert.equal(
    controlsWithShare.shareCalls[0].content.message,
    "https://caseops.ai/native/open/workspaces/test",
  );

  const populated = renderTree(
    <SectionList
      testID="mock-section-list"
      sections={[
        { title: "High Priority", data: [{ id: "1", name: "File Affidavit" }] },
      ]}
      keyExtractor={(item) => item.id}
      ListHeaderComponent={<Text>Header</Text>}
      ListFooterComponent={<Text>Footer</Text>}
      renderSectionHeader={({ section }) => <Text>{section.title}</Text>}
      renderItem={({ item }) => (
        <View testID={`sec-item-${item.id}`}>
          <Text>{item.name}</Text>
        </View>
      )}
    />,
  );
  assert.match(populated.textContent(), /Header.*High Priority.*File Affidavit.*Footer/);
  assert.ok(populated.queryByTestId("sec-item-1"));
  populated.unmount();

  const empty = renderTree(
    <SectionList
      sections={[]}
      renderItem={() => null}
      ListEmptyComponent={<Text>No sections</Text>}
    />,
  );
  assert.match(empty.textContent(), /No sections/);
  empty.unmount();

  rnMockControls.reset();
  assert.equal(controlsWithShare.shareCalls.length, 0);
});
