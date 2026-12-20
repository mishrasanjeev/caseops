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
import { AssistantScreen } from "./AssistantScreen.tsx";
import {
  AdminGovernanceScreen,
  BriefAnalyzerScreen,
  ProductGuideScreen,
} from "./BriefGuideAdminScreens.tsx";
import {
  ContractsHubScreen,
  IpSuiteScreen,
  NotificationPrefsScreen,
  OutsideCounselHubScreen,
} from "./ContractsIpScreen.tsx";
import { CounselScreen } from "./CounselScreen.tsx";
import { CaseTrackingScreen, CauseListScreen } from "./CourtOpsScreen.tsx";
import { GlobalSearchScreen } from "./GlobalSearchScreen.tsx";
import { ClientsScreen, IntakeScreen, NoticesScreen } from "./PracticeOpsScreen.tsx";
import { ResearchScreen } from "./ResearchScreen.tsx";
import {
  SourceRecordDetailScreen,
  SourceRecordsScreen,
} from "./SourceRecordsScreen.tsx";
import {
  LitigationAnalyticsScreen,
  PointInTimeStatutesScreen,
} from "./StatutesAnalyticsScreens.tsx";
import { KnowledgeScreen, VaultsScreen } from "./VaultsKnowledgeScreens.tsx";
import {
  AgenticWorkflowsScreen,
  SharedSpacesScreen,
} from "./WorkflowsSpacesScreens.tsx";
import { WorkspaceHubScreen } from "./WorkspaceHubScreen.tsx";
import { WorkspaceReportScreen } from "./WorkspaceReportScreen.tsx";

function wrap(el: React.ReactElement) {
  return <ToastProvider>{el}</ToastProvider>;
}

test("WorkspaceHubScreen, GlobalSearchScreen, AssistantScreen, and ResearchScreen render and interact cleanly", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  const nav: string[] = [];

  const hubTree = renderTree(
    wrap(
      <WorkspaceHubScreen
        companyName="Chambers of A. Sharma"
        userName="Asha Sharma"
        role="owner"
        capabilities={[...FULL_CAPABILITIES]}
        onNavigate={(d) => { nav.push(d); }}
      />,
    ),
  );
  assert.match(hubTree.textContent(), /Workspace|Chambers|Vaults|Research/i);
  for (const btn of hubTree.findAll((n: any) => typeof n.props?.onPress === "function").slice(0, 6)) {
    await hubTree.press(btn);
  }
  assert.ok(nav.length > 0);
  hubTree.unmount();

  const searchTree = renderTree(
    wrap(
      <GlobalSearchScreen
        parity={api.parity}
        canCreateMatter
        onOpenMatter={() => {}}
        onOpenClient={() => {}}
        onOpenContract={() => {}}
        onOpenNotice={() => {}}
        onOpenAuthority={() => {}}
        onQuickAction={() => {}}
      />,
    ),
  );
  const sInput = searchTree.findAllByType("TextInput")[0];
  if (sInput) await searchTree.changeText(sInput, "acme");
  await searchTree.flush(6);
  searchTree.unmount();

  const asstTree = renderTree(
    wrap(
      <AssistantScreen
        repo={api.aiResearch}
        companyId={TEST_COMPANY_ID}
        companyName="Chambers of A. Sharma"
        capabilities={[...FULL_CAPABILITIES]}
        initialScope={{ scope_type: "matter", scope_id: TEST_MATTER_ID, label: "MAT-2026-001" }}
      />,
    ),
  );
  await asstTree.flush(8);
  assert.match(asstTree.textContent(), /Assistant|Injunction|Ask|MAT-2026-001/i);
  const convBtn = asstTree.findPressableByLabel(/Injunction Strategy/i);
  if (convBtn) {
    await asstTree.press(convBtn);
    await asstTree.flush(6);
  }
  const promptInput = asstTree.findAllByType("TextInput")[0];
  if (promptInput) await asstTree.changeText(promptInput, "Explain Order 39 CPC");
  const sendBtn = asstTree.findPressableByLabel(/Send|Ask/i);
  if (sendBtn) await asstTree.press(sendBtn);
  await asstTree.flush(6);
  asstTree.unmount();

  for (const tab of ["search", "answers", "statutes", "courts"] as const) {
    const resTree = renderTree(
      wrap(
        <ResearchScreen
          repo={api.aiResearch}
          capabilities={[...FULL_CAPABILITIES]}
          initialTab={tab}
          initialAuthorityId={tab === "search" ? "auth-1" : undefined}
        />,
      ),
    );
    await resTree.flush(8);
    const qInput = resTree.findAllByType("TextInput")[0];
    if (qInput) await resTree.changeText(qInput, "injunction");
    const goBtn = resTree.findPressableByLabel(/Search|Ask|Find/i);
    if (goBtn) await resTree.press(goBtn);
    await resTree.flush(6);
    resTree.unmount();
  }
});

test("StatutesAnalyticsScreens, VaultsKnowledgeScreens, WorkflowsSpacesScreens, and BriefGuideAdminScreens render full tabs and actions", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  const pitTree = renderTree(wrap(<PointInTimeStatutesScreen repo={api.legalIntel} />));
  await pitTree.flush(8);
  for (const label of [/Circulars|Redline|Chain|Compare/i]) {
    const btn = pitTree.findPressableByLabel(label);
    if (btn) await pitTree.press(btn);
  }
  pitTree.unmount();

  const anaTree = renderTree(wrap(<LitigationAnalyticsScreen repo={api.legalIntel} />));
  await anaTree.flush(8);
  for (const tab of ["Judges", "Counsel", "Motions", "Tribunals"]) {
    const btn = anaTree.findPressableByLabel(new RegExp(tab, "i"));
    if (btn) {
      await anaTree.press(btn);
      await anaTree.flush(5);
    }
  }
  anaTree.unmount();

  const vTree = renderTree(
    wrap(
      <VaultsScreen
        repo={api.legalIntel}
        repository={api.repository}
        capabilities={[...FULL_CAPABILITIES]}
      />,
    ),
  );
  await vTree.flush(8);
  assert.match(vTree.textContent(), /M&A Diligence Room|Vault/i);
  const openVault = vTree.findPressableByLabel(/M&A Diligence Room/i);
  if (openVault) {
    await vTree.press(openVault);
    await vTree.flush(6);
  }
  for (const tab of ["Matrix", "Ask", "Documents"]) {
    const btn = vTree.findPressableByLabel(new RegExp(tab, "i"));
    if (btn) await vTree.press(btn);
  }
  vTree.unmount();

  const kTree = renderTree(
    wrap(
      <KnowledgeScreen
        repo={api.legalIntel}
        repository={api.repository}
        capabilities={[...FULL_CAPABILITIES]}
      />,
    ),
  );
  await kTree.flush(8);
  for (const tab of ["Clauses", "Precedents", "Market", "Word Redline"]) {
    const btn = kTree.findPressableByLabel(new RegExp(tab, "i"));
    if (btn) {
      await kTree.press(btn);
      await kTree.flush(5);
    }
  }
  kTree.unmount();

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
  for (const tab of ["Runs", "Catalog", "Audio", "Transcripts"]) {
    const btn = wfTree.findPressableByLabel(new RegExp(tab, "i"));
    if (btn) {
      await wfTree.press(btn);
      await wfTree.flush(5);
    }
  }
  wfTree.unmount();

  const spTree = renderTree(
    wrap(
      <SharedSpacesScreen
        repo={api.workflowsAdmin}
        repository={api.repository}
        parity={api.parity}
        legalIntel={api.legalIntel}
        capabilities={[...FULL_CAPABILITIES]}
      />,
    ),
  );
  await spTree.flush(8);
  assert.match(spTree.textContent(), /Acme Acquisition Room|Shared/i);
  const gcTab = spTree.findPressableByLabel(/GC Panel/i);
  if (gcTab) {
    await spTree.press(gcTab);
    await spTree.flush(5);
  }
  const openSpace = spTree.findPressableByLabel(/Acme Acquisition Room/i);
  if (openSpace) {
    await spTree.press(openSpace);
    await spTree.flush(5);
  }
  spTree.unmount();

  const briefTree = renderTree(
    wrap(
      <BriefAnalyzerScreen
        repo={api.workflowsAdmin}
        repository={api.repository}
        parity={api.parity}
        onOpenAuthority={() => {}}
      />,
    ),
  );
  await briefTree.flush(5);
  const briefInputs = briefTree.findAllByType("TextInput");
  if (briefInputs.length >= 2) {
    await briefTree.changeText(briefInputs[0], "Opposing Brief");
    await briefTree.changeText(briefInputs[briefInputs.length - 1], "Relies on (2014) 9 SCC 129 and IPC s. 420.");
  }
  const analyzeBtn = briefTree.findPressableByLabel(/Analyze|Audit/i);
  if (analyzeBtn) {
    await briefTree.press(analyzeBtn);
    await briefTree.flush(6);
  }
  briefTree.unmount();

  const guideTree = renderTree(wrap(<ProductGuideScreen repo={api.workflowsAdmin} onNavigate={() => {}} />));
  await guideTree.flush(6);
  assert.match(guideTree.textContent(), /Matters Workspace|Guide/i);
  const gInput = guideTree.findAllByType("TextInput")[0];
  if (gInput) await guideTree.changeText(gInput, "matter");
  const gGo = guideTree.findPressableByLabel(/Search/i);
  if (gGo) await guideTree.press(gGo);
  await guideTree.flush(5);
  guideTree.unmount();

  const adminTree = renderTree(wrap(<AdminGovernanceScreen repo={api.workflowsAdmin} capabilities={[...FULL_CAPABILITIES]} />));
  await adminTree.flush(8);
  for (const tab of ["Directory", "Teams", "Walls", "Holds", "Reviews", "Storage", "AI Policy"]) {
    const btn = adminTree.findPressableByLabel(new RegExp(tab, "i"));
    if (btn) {
      await adminTree.press(btn);
      await adminTree.flush(5);
    }
  }
  adminTree.unmount();
});

test("ContractsIpScreen, CourtOpsScreen, PracticeOpsScreen, CounselScreen, SourceRecordsScreen, and WorkspaceReportScreen render cleanly", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  const guard = { current: null as any };

  const ctTree = renderTree(wrap(<ContractsHubScreen repo={api.contractsIp} capabilities={[...FULL_CAPABILITIES]} initialContractId="ct-1" />));
  await ctTree.flush(8);
  for (const label of [/Obligations|New Contract|Create|Add/i]) {
    const btn = ctTree.findPressableByLabel(label);
    if (btn) await ctTree.press(btn);
  }
  ctTree.unmount();

  const ipTree = renderTree(wrap(<IpSuiteScreen repo={api.contractsIp} capabilities={[...FULL_CAPABILITIES]} onOpenIpDocket={() => {}} />));
  await ipTree.flush(8);
  for (const tab of ["Portfolio", "Deadlines", "Trademarks", "Patents", "New Docket"]) {
    const btn = ipTree.findPressableByLabel(new RegExp(tab, "i"));
    if (btn) {
      await ipTree.press(btn);
      await ipTree.flush(4);
    }
  }
  ipTree.unmount();

  const ocTree = renderTree(wrap(<OutsideCounselHubScreen repo={api.contractsIp} capabilities={[...FULL_CAPABILITIES]} />));
  await ocTree.flush(8);
  for (const tab of ["Panel", "Assignments", "Invoices", "Add Counsel"]) {
    const btn = ocTree.findPressableByLabel(new RegExp(tab, "i"));
    if (btn) {
      await ocTree.press(btn);
      await ocTree.flush(4);
    }
  }
  ocTree.unmount();

  const npTree = renderTree(wrap(<NotificationPrefsScreen repo={api.contractsIp} />));
  await npTree.flush(8);
  for (const sw of npTree.findAllByType("Switch")) {
    sw.props.onValueChange?.(!sw.props.value);
  }
  const savePref = npTree.findPressableByLabel(/Save/i);
  if (savePref) await npTree.press(savePref);
  npTree.unmount();

  const clTree = renderTree(wrap(<CauseListScreen parity={api.parity} initialDate="2026-12-19" onOpenMatter={() => {}} />));
  await clTree.flush(8);
  clTree.unmount();

  const trkTree = renderTree(wrap(<CaseTrackingScreen parity={api.parity} onOpenMatter={() => {}} />));
  await trkTree.flush(8);
  trkTree.unmount();

  const cliTree = renderTree(wrap(<ClientsScreen parity={api.parity} capabilities={[...FULL_CAPABILITIES]} initialClientId="cl-1" onOpenMatter={() => {}} />));
  await cliTree.flush(8);
  cliTree.unmount();

  const ntcTree = renderTree(wrap(<NoticesScreen parity={api.parity} capabilities={[...FULL_CAPABILITIES]} initialNoticeId="nt-1" onOpenMatter={() => {}} />));
  await ntcTree.flush(8);
  ntcTree.unmount();

  const intTree = renderTree(wrap(<IntakeScreen parity={api.parity} capabilities={[...FULL_CAPABILITIES]} onOpenMatter={() => {}} />));
  await intTree.flush(8);
  intTree.unmount();

  const cslTree = renderTree(
    wrap(<CounselScreen request={api.request} companyId={TEST_COMPANY_ID} matterId={TEST_MATTER_ID} guard={guard} />),
  );
  await cslTree.flush(6);
  cslTree.unmount();

  const srTree = renderTree(
    wrap(
      <SourceRecordsScreen
        repository={api.sourceRecords}
        kind="contract"
        onKindChange={() => {}}
        active
        openSource={() => {}}
      />,
    ),
  );
  await srTree.flush(6);
  srTree.unmount();

  const srdTree = renderTree(
    wrap(
      <SourceRecordDetailScreen
        repository={api.sourceRecords}
        source={{ kind: "contract", id: "ct-1" }}
      />,
    ),
  );
  await srdTree.flush(6);
  srdTree.unmount();

  const repTree = renderTree(
    wrap(
      <WorkspaceReportScreen
        subject={{ kind: "note", matter_id: TEST_MATTER_ID, item_id: "note-1" }}
        repository={api.conduct}
        guard={guard}
        onClose={() => {}}
      />,
    ),
  );
  await repTree.flush(6);
  const rInput = repTree.findAllByType("TextInput")[0];
  if (rInput) await repTree.changeText(rInput, "Inappropriate content report");
  repTree.unmount();
});

test("Wave 5 Track B: IpSuiteScreen native docket detail + FlatList, ResearchScreen authorityStack + FlatList, and WorkspaceHubScreen pinned row + filter", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  const invokeBack = (ref: { current: (() => boolean) | null }) => ref.current?.();

  // 1. IpSuiteScreen: FlatList portfolio, tap row -> ip-docket-detail, backHandler & ip-docket-back, initialDocketId
  const ipBack = { current: null as (() => boolean) | null };
  const ipTree = renderTree(
    wrap(
      <IpSuiteScreen
        repo={api.contractsIp}
        capabilities={[...FULL_CAPABILITIES]}
        backHandler={ipBack}
      />,
    ),
  );
  await ipTree.flush(8);
  const ipLists = ipTree.findAllByType("FlatList");
  assert.equal(ipLists.length, 1);
  assert.equal(ipLists[0].props.initialNumToRender, 12);
  assert.equal(ipLists[0].props.windowSize, 7);
  assert.equal(ipBack.current, null);

  await ipTree.press("ip-portfolio-row-ip-1");
  await ipTree.flush(8);
  assert.ok(ipTree.queryByTestId("ip-docket-detail"));
  assert.ok(ipTree.queryByTestId("ip-docket-back"));
  const detailText = ipTree.textContent();
  assert.match(detailText, /CASEOPS WORDMARK/);
  assert.match(detailText, /TM-100234/);
  assert.match(detailText, /Class 9, Class 42/);
  assert.match(detailText, /Orchestrum LLP/);
  assert.match(detailText, /Asha Sharma/);
  assert.match(detailText, /Upcoming renewals/);
  assert.match(detailText, /Upcoming deadlines & escalations/);

  // Back handler pops selectedDocketId when !initialDocketId
  assert.equal(invokeBack(ipBack), true);
  await ipTree.flush(4);
  assert.equal(ipTree.queryByTestId("ip-docket-detail"), null);
  assert.equal(ipBack.current, null);

  // Explicit ip-docket-back button returns to portfolio list
  await ipTree.press("ip-portfolio-row-ip-1");
  await ipTree.flush(6);
  await ipTree.press("ip-docket-back");
  await ipTree.flush(4);
  assert.equal(ipTree.queryByTestId("ip-docket-detail"), null);
  ipTree.unmount();

  // Arriving via initialDocketId opens detail directly and leaves backHandler null
  const ipInitBack = { current: null as (() => boolean) | null };
  const ipInitTree = renderTree(
    wrap(
      <IpSuiteScreen
        repo={api.contractsIp}
        capabilities={[...FULL_CAPABILITIES]}
        initialDocketId="ip-1"
        backHandler={ipInitBack}
      />,
    ),
  );
  await ipInitTree.flush(8);
  assert.ok(ipInitTree.queryByTestId("ip-docket-detail"));
  assert.equal(ipInitBack.current, null);
  ipInitTree.unmount();

  // 2. ResearchScreen: FlatList search results + authorityStack push/pop + step-by-step backHandler
  const resBack = { current: null as (() => boolean) | null };
  const resTree = renderTree(
    wrap(
      <ResearchScreen
        repo={api.aiResearch}
        capabilities={[...FULL_CAPABILITIES, "ai:generate"]}
        initialTab="search"
        backHandler={resBack}
      />,
    ),
  );
  await resTree.flush(8);
  const resList = resTree.findByTestId("research-results-list");
  assert.equal(resList.type, "FlatList");
  assert.equal(resList.props.initialNumToRender, 12);
  assert.equal(resList.props.windowSize, 7);

  await resTree.changeText("research-search-input", "Order 39 injunction");
  await resTree.press("research-search-submit");
  await resTree.flush(8);
  await resTree.press("authority-result-auth-1");
  await resTree.flush(8);
  assert.ok(resTree.queryByTestId("research-authority-detail"));
  assert.match(resTree.textContent(resTree.findByTestId("research-authority-back")), /Back to results/);

  // Push citing authority auth-2 onto authorityStack
  await resTree.press("citing-authority-auth-2");
  await resTree.flush(8);
  assert.match(
    resTree.textContent(resTree.findByTestId("research-authority-back")),
    /Back to previous authority/,
  );
  assert.ok(resTree.queryByTestId("research-authority-depth"));

  // First back pops auth-2 -> auth-1
  assert.equal(invokeBack(resBack), true);
  await resTree.flush(8);
  assert.match(resTree.textContent(resTree.findByTestId("research-authority-back")), /Back to results/);

  // Second back pops auth-1 -> search results
  assert.equal(invokeBack(resBack), true);
  await resTree.flush(6);
  assert.equal(resTree.queryByTestId("research-authority-detail"), null);
  assert.ok(resTree.queryByTestId("research-results-list"));
  assert.equal(resBack.current, null);
  resTree.unmount();

  // With initialAuthorityId: depth 1 does NOT intercept back, depth 2 DOES pop back to depth 1
  const resInitBack = { current: null as (() => boolean) | null };
  const resInitTree = renderTree(
    wrap(
      <ResearchScreen
        repo={api.aiResearch}
        capabilities={[...FULL_CAPABILITIES]}
        initialAuthorityId="auth-1"
        backHandler={resInitBack}
      />,
    ),
  );
  await resInitTree.flush(8);
  assert.equal(resInitBack.current, null);
  await resInitTree.press("citing-authority-auth-2");
  await resInitTree.flush(8);
  assert.equal(invokeBack(resInitBack), true);
  await resInitTree.flush(8);
  assert.equal(resInitBack.current, null);
  resInitTree.unmount();

  // 3. WorkspaceHubScreen: no source-records tile, Pinned Quick Row capability gating, and instant module filter
  const nav: string[] = [];
  const hubTree = renderTree(
    wrap(
      <WorkspaceHubScreen
        companyName="Chambers of A. Sharma"
        userName="Asha Sharma"
        role="owner"
        capabilities={["ai:generate", "authorities:search", "clients:view", "workspace:admin"]}
        onNavigate={(d) => nav.push(d)}
      />,
    ),
  );
  assert.equal(hubTree.queryByTestId("workspace-tile-source-records"), null);
  assert.ok(hubTree.queryByTestId("workspace-pinned-row"));
  assert.ok(hubTree.queryByTestId("workspace-pinned-cause-list"));
  assert.ok(hubTree.queryByTestId("workspace-pinned-assistant"));
  assert.ok(hubTree.queryByTestId("workspace-pinned-research"));
  assert.ok(hubTree.queryByTestId("workspace-pinned-notices"));
  await hubTree.press("workspace-pinned-cause-list");
  assert.deepEqual(nav, ["cause-list"]);

  // Instant module filter narrows tiles & shows empty state on no match
  await hubTree.changeText("workspace-hub-filter", "contracts");
  assert.equal(hubTree.queryByTestId("workspace-pinned-row"), null);
  assert.ok(hubTree.queryByTestId("workspace-tile-contracts"));
  assert.equal(hubTree.queryByTestId("workspace-tile-account"), null);

  await hubTree.changeText("workspace-hub-filter", "zzz-nonexistent-module");
  assert.match(hubTree.textContent(), /No matching modules/);

  await hubTree.press("workspace-hub-filter-clear");
  assert.ok(hubTree.queryByTestId("workspace-pinned-row"));
  assert.ok(hubTree.queryByTestId("workspace-tile-account"));
  hubTree.unmount();

  // Capability-gated pinned row hides ai/research when capabilities omit them
  const restrictedHub = renderTree(
    wrap(
      <WorkspaceHubScreen
        companyName="Chambers of A. Sharma"
        userName="Asha Sharma"
        role="viewer"
        capabilities={["matters:read"]}
        onNavigate={() => {}}
      />,
    ),
  );
  assert.ok(restrictedHub.queryByTestId("workspace-pinned-cause-list"));
  assert.ok(restrictedHub.queryByTestId("workspace-pinned-notices"));
  assert.equal(restrictedHub.queryByTestId("workspace-pinned-assistant"), null);
  assert.equal(restrictedHub.queryByTestId("workspace-pinned-research"), null);
  restrictedHub.unmount();
  rnMockControls.reset();
});

test("AssistantScreen renders navigable matter and authority citations as Pressable buttons and keeps non-navigable citations read-only", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  const openedMatters: string[] = [];
  const openedAuthorities: string[] = [];

  const tree = renderTree(
    wrap(
      <AssistantScreen
        repo={api.aiResearch}
        companyId={TEST_COMPANY_ID}
        companyName="Chambers of A. Sharma"
        capabilities={[...FULL_CAPABILITIES, "ai:generate"]}
        initialSessionId="s-1"
        openMatter={(id) => openedMatters.push(id)}
        openAuthority={(id) => openedAuthorities.push(id)}
      />,
    ),
  );
  await tree.flush(10);

  // Citation 0 links to TEST_MATTER_ID via matter_id
  const matterCit = tree.findByTestId("assistant-citation-0");
  assert.equal(matterCit.props.accessibilityRole, "button");
  assert.match(String(matterCit.props.accessibilityLabel), /Open cited matter: Order\.pdf/);
  await tree.press(matterCit);
  assert.deepEqual(openedMatters, [TEST_MATTER_ID]);

  // Citation 1 links to auth-1 via authority_id
  const authCit = tree.findByTestId("assistant-citation-1");
  assert.equal(authCit.props.accessibilityRole, "button");
  assert.match(
    String(authCit.props.accessibilityLabel),
    /Open cited authority: Dalpat Kumar v\. Prahlad Singh/,
  );
  await tree.press(authCit);
  assert.deepEqual(openedAuthorities, ["auth-1"]);

  // Citation 2 is a non-navigable note -> rendered read-only, not a Pressable button
  assert.equal(tree.queryByTestId("assistant-citation-2"), null);
  assert.match(tree.textContent(), /Internal bench memo/);
  tree.unmount();

  // Also prove source_url and record_id + source_type citation resolution paths
  const customRepo: typeof api.aiResearch = {
    ...api.aiResearch,
    listAssistantTurns: async () => ({
      items: [
        {
          id: "t-custom",
          sequence: 1,
          role: "assistant",
          status: "completed",
          render_status: "visible",
          content: "Grounded summary.",
          citations: [
            {
              id: "c-url-m",
              label: "Matter via URL",
              excerpt: null,
              source_type: "matter_document",
              source_url: "/app/matters/matter-url-1?tab=files",
            },
            {
              id: "c-url-a",
              label: "Authority via URL",
              excerpt: null,
              source_type: "authority_document",
              source_url: "/app/research/authorities/auth-url-9",
            },
            {
              id: "c-rec-m",
              label: "Matter via record_id",
              excerpt: null,
              source_type: "matter",
              record_id: "matter-rec-2",
            },
            {
              id: "c-rec-a",
              label: "Authority via source_id",
              excerpt: null,
              source_type: "authority_document",
              source_id: "auth-src-3",
            },
          ],
          suggested_searches: [],
          proposed_actions: [],
          created_at: "2026-12-20T00:00:00Z",
        },
      ],
      next_cursor: null,
      has_more: false,
    }),
  };
  const customMatters: string[] = [];
  const customAuths: string[] = [];
  const tree2 = renderTree(
    wrap(
      <AssistantScreen
        repo={customRepo}
        companyId={TEST_COMPANY_ID}
        companyName="Chambers of A. Sharma"
        capabilities={[...FULL_CAPABILITIES, "ai:generate"]}
        initialSessionId="s-1"
        openMatter={(id) => customMatters.push(id)}
        openAuthority={(id) => customAuths.push(id)}
      />,
    ),
  );
  await tree2.flush(10);
  await tree2.press("assistant-citation-0");
  await tree2.press("assistant-citation-1");
  await tree2.press("assistant-citation-2");
  await tree2.press("assistant-citation-3");
  assert.deepEqual(customMatters, ["matter-url-1", "matter-rec-2"]);
  assert.deepEqual(customAuths, ["auth-url-9", "auth-src-3"]);
  tree2.unmount();
  rnMockControls.reset();
});


