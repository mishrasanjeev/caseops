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
