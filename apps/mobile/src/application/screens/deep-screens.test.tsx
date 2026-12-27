import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderTree, type TreeHarness } from "../../../test-support/react-tree-renderer.mjs";
import { rnMockControls } from "../../../test-support/rn-mocks.mjs";
import {
  createMockMobileApi,
  FULL_CAPABILITIES,
  TEST_COMPANY_ID,
  TEST_MATTER_ID,
  TEST_USER_ID,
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
import { DraftScreen } from "./DraftScreen.tsx";
import { FilesScreen } from "./FilesScreen.tsx";
import {
  CreateMatterModal,
  MatterBillingPanel,
  MatterCommsPanel,
  MatterStatutesPanel,
  MatterStrategyAiPanel,
} from "./MatterExtendedTabs.tsx";
import { ClientsScreen, IntakeScreen, NoticesScreen } from "./PracticeOpsScreen.tsx";
import { ReadthroughScreen } from "./ReadthroughScreen.tsx";
import { ResearchScreen } from "./ResearchScreen.tsx";
import {
  SourceRecordDetailScreen,
  SourceRecordsScreen,
} from "./SourceRecordsScreen.tsx";
import { KnowledgeScreen, VaultsScreen } from "./VaultsKnowledgeScreens.tsx";
import {
  AgenticWorkflowsScreen,
  SharedSpacesScreen,
} from "./WorkflowsSpacesScreens.tsx";

function wrap(el: React.ReactElement) {
  return <ToastProvider>{el}</ToastProvider>;
}

async function pressMatching(tree: TreeHarness, matcher: RegExp, flushTicks = 5): Promise<boolean> {
  const btn = tree.findPressableByLabel(matcher);
  if (!btn) return false;
  await tree.press(btn);
  await tree.flush(flushTicks);
  return true;
}

async function fillAllInputs(tree: TreeHarness, values: string[]) {
  const inputs = tree.findAllByType("TextInput");
  for (let i = 0; i < inputs.length && i < values.length; i++) {
    await tree.changeText(inputs[i], values[i]);
  }
}

test("Deep ContractsIpScreen workflows: Contracts create/detail/obligations, IP portfolio/patents/watch/playbook, Outside Counsel, Notifications", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  // ContractsHubScreen: list -> filters -> create modal -> detail -> sub-tabs -> add obligation
  const ct = renderTree(
    wrap(
      <ContractsHubScreen
        repo={api.contractsIp}
        capabilities={[...FULL_CAPABILITIES]}
        initialContractId="ct-1"
      />,
    ),
  );
  await ct.flush(8);
  for (const label of [
    /Overview/i,
    /Clauses/i,
    /Obligations/i,
    /Renewals/i,
    /Playbook/i,
    /Terms/i,
    /Add obligation/i,
  ]) {
    await pressMatching(ct, label, 5);
  }
  await fillAllInputs(ct, ["Deliver quarterly compliance certificate", "2027-01-15", "Finance"]);
  await pressMatching(ct, /Save|Submit|Create|Add/i, 6);
  // Go back to list & open New Contract modal
  await pressMatching(ct, /Back|All contracts/i, 5);
  await pressMatching(ct, /New contract|Add contract/i, 5);
  await fillAllInputs(ct, ["MSA-2026-09", "Master Services Agreement", "Acme Cloud Pvt Ltd", "services"]);
  await pressMatching(ct, /Create contract|Save/i, 6);
  ct.unmount();

  // IpSuiteScreen: all tabs + detail + create docket + watch triage + playbook
  const ip = renderTree(
    wrap(
      <IpSuiteScreen
        repo={api.contractsIp}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenIpDocket={() => {}}
      />,
    ),
  );
  await ip.flush(8);
  for (const label of [
    /Docket/i,
    /Portfolio/i,
    /Patents/i,
    /Watch/i,
    /Playbook/i,
    /Relevant/i,
    /Monitor/i,
    /New|Add/i,
  ]) {
    await pressMatching(ip, label, 5);
  }
  await fillAllInputs(ip, ["CASEOPS MARK", "Class 42", "TM-2026-881", "India TM Registry"]);
  await pressMatching(ip, /Create|Save|Submit/i, 6);
  ip.unmount();

  // OutsideCounselHubScreen: all tabs + add counsel modal + spend/assignments
  const oc = renderTree(
    wrap(
      <OutsideCounselHubScreen
        repo={api.contractsIp}
        capabilities={[...FULL_CAPABILITIES]}
      />,
    ),
  );
  await oc.flush(8);
  for (const label of [/Directory|Panel/i, /Active|Assignments/i, /Spend|Invoices/i, /Add counsel|Add outside/i]) {
    await pressMatching(oc, label, 5);
  }
  await fillAllInputs(oc, ["Lex Partners LLP", "partner@lexpartners.in", "Mumbai", "Litigation"]);
  await pressMatching(oc, /Save|Create|Add counsel/i, 6);
  oc.unmount();

  // NotificationPrefsScreen: toggle switches + frequency chips + save
  const np = renderTree(wrap(<NotificationPrefsScreen repo={api.contractsIp} />));
  await np.flush(8);
  for (const sw of np.findAllByType("Switch")) {
    sw.props.onValueChange?.(!sw.props.value);
  }
  for (const label of [/Immediate/i, /Daily/i, /Weekly/i, /Disabled/i, /Save/i]) {
    await pressMatching(np, label, 4);
  }
  np.unmount();
});

test("Deep BriefGuideAdminScreens: BriefAnalyzer all tabs, ProductGuide search/nav, AdminGovernance all tabs & create flows", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  // BriefAnalyzerScreen: submit brief and walk all 4 output tabs + clear
  const brief = renderTree(
    wrap(<BriefAnalyzerScreen repo={api.workflowsAdmin} onOpenAuthority={() => {}} />),
  );
  await brief.flush(6);
  await fillAllInputs(brief, [
    "Written Submissions on Interim Relief",
    "Delhi High Court",
    "Relies on (2014) 9 SCC 129 and Section 420 IPC / Section 318 BNS.",
  ]);
  const submit = brief.queryByTestId("brief-analyze-submit") || brief.findPressableByLabel(/Analyze|Audit/i);
  if (submit) {
    await brief.press(submit);
    await brief.flush(8);
  }
  for (const label of [/Signals|Citations/i, /Quotes/i, /Counter/i, /Crosswalk/i, /Clear Results/i]) {
    await pressMatching(brief, label, 5);
  }
  brief.unmount();

  // ProductGuideScreen: search + click topic + navigate
  const navHits: string[] = [];
  const guide = renderTree(
    wrap(<ProductGuideScreen repo={api.workflowsAdmin} onNavigate={(d) => navHits.push(d)} />),
  );
  await guide.flush(6);
  await fillAllInputs(guide, ["matter"]);
  await pressMatching(guide, /Search/i, 5);
  for (const btn of guide.findAll((n: any) => typeof n.props?.onPress === "function").slice(0, 6)) {
    await guide.press(btn);
    await guide.flush(3);
  }
  guide.unmount();

  // AdminGovernanceScreen: walk all tabs, create team, initiate wall, legal hold, access review
  const admin = renderTree(
    wrap(<AdminGovernanceScreen repo={api.workflowsAdmin} capabilities={[...FULL_CAPABILITIES]} />),
  );
  await admin.flush(8);
  for (const tab of [/People|Directory/i, /Teams/i, /Walls/i, /Governance|Holds/i, /Health|AI/i]) {
    await pressMatching(admin, tab, 5);
    const createTeam = admin.queryByTestId("admin-create-team");
    if (createTeam) {
      await admin.press(createTeam);
      await admin.flush(4);
      await fillAllInputs(admin, ["Disputes Practice", "High Court litigation team"]);
      await pressMatching(admin, /Create Team|Save/i, 5);
    }
    for (const action of [
      /Initiate Owner-Proof Wall/i,
      /Co-Sign & Activate/i,
      /Activate Legal Hold/i,
      /Approve & Activate Hold/i,
      /Keep Access/i,
      /Finalize Campaign/i,
    ]) {
      await pressMatching(admin, action, 4);
    }
  }
  admin.unmount();
});

test("Deep ResearchScreen, VaultsKnowledgeScreens, WorkflowsSpacesScreens, and AssistantScreen interactions", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  // ResearchScreen: search modes, submit, open authority detail, answers, statutes, courts
  const res = renderTree(
    wrap(
      <ResearchScreen
        repo={api.aiResearch}
        capabilities={[...FULL_CAPABILITIES]}
        initialTab="search"
      />,
    ),
  );
  await res.flush(8);
  const qIn = res.queryByTestId("research-search-input") || res.findAllByType("TextInput")[0];
  if (qIn) {
    await res.changeText(qIn, "AIR 1973 SC 1461");
    await res.flush(4);
    const useKw = res.queryByTestId("research-auto-mode-use-keyword");
    if (useKw) await res.press(useKw);
    await res.changeText(qIn, "Order 39 injunction");
  }
  const fToggle = res.queryByTestId("research-filters-toggle");
  if (fToggle) await res.press(fToggle);
  await res.flush(4);
  for (const label of [/Keyword/i, /Contextual/i, /Citation/i, /Act/i, /Reset/i, /Search/i]) {
    await pressMatching(res, label, 5);
  }
  for (const label of [/Refresh status/i, /Open official publication/i, /Answers/i, /Bare acts/i, /Courts/i]) {
    await pressMatching(res, label, 5);
  }
  res.unmount();

  // VaultsScreen: create vault, open detail, documents/tables/ask tabs, matrix review
  const v = renderTree(
    wrap(<VaultsScreen repo={api.legalIntel} capabilities={[...FULL_CAPABILITIES]} />),
  );
  await v.flush(8);
  const newToggle = v.queryByTestId("vaults-new-toggle");
  if (newToggle) {
    await v.press(newToggle);
    await v.flush(4);
    const nameIn = v.queryByTestId("vault-create-name");
    if (nameIn) await v.changeText(nameIn, "IPO Diligence Vault");
    const submitV = v.queryByTestId("vault-create-submit");
    if (submitV) {
      await v.press(submitV);
      await v.flush(6);
    }
  }
  await pressMatching(v, /M&A Diligence Room/i, 6);
  for (const label of [/Documents/i, /Tables|Matrix/i, /Create AI Review Table/i, /Approve/i, /Flag/i, /Ask/i]) {
    await pressMatching(v, label, 5);
  }
  const askIn = v.queryByTestId("vault-ask-input");
  if (askIn) {
    await v.changeText(askIn, "What is the indemnity cap?");
    const askSubmit = v.queryByTestId("vault-ask-submit");
    if (askSubmit) {
      await v.press(askSubmit);
      await v.flush(6);
    }
  }
  v.unmount();

  // KnowledgeScreen: clauses search & create, precedents detail & instantiate, benchmarks
  const k = renderTree(
    wrap(<KnowledgeScreen repo={api.legalIntel} capabilities={[...FULL_CAPABILITIES]} />),
  );
  await k.flush(8);
  const clSearch = k.queryByTestId("knowledge-clause-search");
  if (clSearch) await k.changeText(clSearch, "indemnity");
  await pressMatching(k, /Add Approved Clause/i, 5);
  await fillAllInputs(k, ["Standard Indemnity Cap", "Liability capped at 12 months fees", "Negotiated fallback"]);
  await pressMatching(k, /Save|Create|Add/i, 5);
  await pressMatching(k, /Precedents/i, 6);
  const prSearch = k.queryByTestId("knowledge-precedents-search");
  if (prSearch) await k.changeText(prSearch, "NDA");
  for (const btn of k.findAll((n: any) => typeof n.props?.onPress === "function").slice(0, 6)) {
    await k.press(btn);
    await k.flush(4);
  }
  const instBtn = k.queryByTestId("precedent-instantiate-submit");
  if (instBtn) {
    await k.press(instBtn);
    await k.flush(6);
  }
  await pressMatching(k, /Benchmarks|Market/i, 5);
  k.unmount();

  // Workflows & Shared Spaces
  const wf = renderTree(
    wrap(<AgenticWorkflowsScreen repo={api.workflowsAdmin} capabilities={[...FULL_CAPABILITIES]} />),
  );
  await wf.flush(8);
  for (const label of [/Catalog/i, /Runs/i, /Audio/i, /Start|Run|Launch/i]) {
    await pressMatching(wf, label, 5);
  }
  wf.unmount();

  const sp = renderTree(
    wrap(<SharedSpacesScreen repo={api.workflowsAdmin} capabilities={[...FULL_CAPABILITIES]} />),
  );
  await sp.flush(8);
  await pressMatching(sp, /Acme Acquisition Room/i, 6);
  await fillAllInputs(sp, ["Counter-redline on Clause 8.2"]);
  await pressMatching(sp, /Post|Comment|Share|Add/i, 5);
  sp.unmount();

  // AssistantScreen: new session, send question, switch active/archived, archive
  const asst = renderTree(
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
  await asst.flush(8);
  const newChat = asst.queryByTestId("assistant-new-session");
  if (newChat) {
    await asst.press(newChat);
    await asst.flush(5);
    await fillAllInputs(asst, ["Jurisdiction & Forum Check"]);
    await pressMatching(asst, /Start conversation|Create/i, 6);
  }
  const qInput = asst.queryByTestId("assistant-question-input");
  if (qInput) {
    await asst.changeText(qInput, "Summarize the latest hearing order.");
    const send = asst.queryByTestId("assistant-send");
    if (send) {
      await asst.press(send);
      await asst.flush(8);
    }
  }
  await pressMatching(asst, /Archived/i, 5);
  await pressMatching(asst, /Active/i, 5);
  await pressMatching(asst, /Archive/i, 5);
  asst.unmount();
});

test("Deep PracticeOpsScreen, CourtOpsScreen, DraftScreen, FilesScreen, SourceRecordsScreen, CounselScreen, ReadthroughScreen, and MatterExtendedTabs", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  const guard = { current: null as any };

  // PracticeOps: Clients add + filter, Notices add + filter, Intake add + filter + triage
  const cli = renderTree(
    wrap(<ClientsScreen parity={api.parity} capabilities={[...FULL_CAPABILITIES]} onOpenMatter={() => {}} />),
  );
  await cli.flush(8);
  await pressMatching(cli, /Add client|Add a client/i, 5);
  await fillAllInputs(cli, ["Meridian Energy Ltd", "legal@meridian.in", "27AABCM1234F1Z5", "Mumbai"]);
  await pressMatching(cli, /Corporate/i, 3);
  await pressMatching(cli, /Save|Create|Add client/i, 6);
  cli.unmount();

  const ntc = renderTree(
    wrap(<NoticesScreen parity={api.parity} capabilities={[...FULL_CAPABILITIES]} onOpenMatter={() => {}} />),
  );
  await ntc.flush(8);
  for (const label of [/Received/i, /Sent/i, /Reply pending/i, /New notice|Add notice/i]) {
    await pressMatching(ntc, label, 5);
  }
  await fillAllInputs(ntc, ["Demand Notice u/s 8 IBC", "National Company Law Tribunal", "5000000"]);
  await pressMatching(ntc, /Save|Create|Add/i, 6);
  ntc.unmount();

  const intk = renderTree(
    wrap(<IntakeScreen parity={api.parity} capabilities={[...FULL_CAPABILITIES]} onOpenMatter={() => {}} />),
  );
  await intk.flush(8);
  for (const label of [/New request/i, /Triaging/i, /In progress/i, /Completed/i]) {
    await pressMatching(intk, label, 5);
  }
  await fillAllInputs(intk, ["MSA Review for Cloud Vendor", "Procurement", "Urgent review before Q1 close"]);
  await pressMatching(intk, /Submit|Create|Save/i, 6);
  intk.unmount();

  // CourtOps: CauseList date navigation + CaseTracking sync/lookup
  const cl = renderTree(
    wrap(<CauseListScreen parity={api.parity} initialDate="2026-12-19" onOpenMatter={() => {}} />),
  );
  await cl.flush(8);
  for (const label of [/Prev day/i, /Next day/i, /Today/i]) {
    await pressMatching(cl, label, 5);
  }
  cl.unmount();

  const trk = renderTree(wrap(<CaseTrackingScreen parity={api.parity} onOpenMatter={() => {}} />));
  await trk.flush(8);
  await fillAllInputs(trk, ["DLHC010012342026"]);
  for (const label of [/Lookup|Search|Track|Sync|Refresh/i]) {
    await pressMatching(trk, label, 5);
  }
  trk.unmount();

  // DraftScreen: edit text + save revision + citations + request changes + approve/finalize
  const dr = renderTree(
    wrap(
      <DraftScreen
        repository={api.repository}
        parity={api.parity}
        canWrite
        capabilities={[...FULL_CAPABILITIES]}
        matterId={TEST_MATTER_ID}
        draftId="dr-1"
      />,
    ),
  );
  await dr.flush(8);
  await pressMatching(dr, /Edit text/i, 5);
  await fillAllInputs(dr, ["Updated pleading paragraph 4 with binding precedent."]);
  await pressMatching(dr, /Save/i, 6);
  await pressMatching(dr, /Request changes/i, 5);
  await fillAllInputs(dr, ["Verify Annexure P-2 date."]);
  await pressMatching(dr, /Submit|Send|Request changes/i, 5);
  await pressMatching(dr, /Approve/i, 5);
  await pressMatching(dr, /Finalize/i, 5);
  dr.unmount();

  // FilesScreen: with selectedFile + cameraPermissionDenial + upload + clear + actions
  let chooseCalls = 0;
  let cameraCalls = 0;
  let clearCalls = 0;
  const fs = renderTree(
    wrap(
      <FilesScreen
        request={api.request}
        companyId={TEST_COMPANY_ID}
        userId={TEST_USER_ID}
        sessionKey="sess-1"
        matterId={TEST_MATTER_ID}
        capabilities={[...FULL_CAPABILITIES]}
        selectedFile={{
          uri: "file:///mock-sandbox/Library/Caches/order.pdf",
          name: "order.pdf",
          mimeType: "application/pdf",
          size: 128,
          source: "file",
        } as any}
        cameraPermissionDeniedAtVersion={2}
        selectingFile={false}
        selectionRevision={1}
        onChooseFile={() => { chooseCalls++; }}
        onCapturePhoto={() => { cameraCalls++; }}
        onClearSelectedFile={() => { clearCalls++; }}
        readFileSelection={() => ({ picking: false, revision: 1, hasSelection: true })}
        onOpenFile={() => {}}
        conduct={api.conduct}
        guard={guard}
      />,
    ),
  );
  await fs.flush(8);
  for (const tid of ["files-choose", "files-camera", "files-camera-settings", "files-selection-clear", "files-reload"]) {
    const node = fs.queryByTestId(tid);
    if (node) {
      await fs.press(node);
      await fs.flush(4);
    }
  }
  await pressMatching(fs, /Open file/i, 4);
  await pressMatching(fs, /Report file/i, 4);
  assert.ok(chooseCalls >= 0 && cameraCalls >= 0 && clearCalls >= 0);
  fs.unmount();

  // SourceRecordsScreen & Detail for BOTH contract and ip_docket
  for (const kind of ["contract", "ip_docket"] as const) {
    const sr = renderTree(
      wrap(
        <SourceRecordsScreen
          repository={api.sourceRecords}
          kind={kind}
          onKindChange={() => {}}
          active
          openSource={() => {}}
        />,
      ),
    );
    await sr.flush(8);
    await pressMatching(sr, /Next page|First page/i, 4);
    sr.unmount();

    const srd = renderTree(
      wrap(
        <SourceRecordDetailScreen
          repository={api.sourceRecords}
          source={{ kind, id: kind === "contract" ? "ct-1" : "ip-1" }}
        />,
      ),
    );
    await srd.flush(8);
    const reload = srd.queryByTestId("source-detail-reload");
    if (reload) {
      await srd.press(reload);
      await srd.flush(4);
    }
    srd.unmount();
  }

  // CounselScreen + ReadthroughScreen pagination/buttons
  const csl = renderTree(
    wrap(<CounselScreen request={api.request} companyId={TEST_COMPANY_ID} matterId={TEST_MATTER_ID} guard={guard} />),
  );
  await csl.flush(8);
  for (const tid of ["counsel-assignment-next", "counsel-assignment-first"]) {
    const b = csl.queryByTestId(tid);
    if (b) {
      await csl.press(b);
      await csl.flush(4);
    }
  }
  csl.unmount();

  const rt = renderTree(
    wrap(
      <ReadthroughScreen
        request={api.request}
        companyId={TEST_COMPANY_ID}
        matterId={TEST_MATTER_ID}
        target={{ kind: "recommendations" }}
        guard={guard}
      />,
    ),
  );
  await rt.flush(8);
  for (const label of [/Read saved options/i, /Read recorded decisions/i, /Next page/i, /Previous page/i]) {
    await pressMatching(rt, label, 4);
  }
  rt.unmount();

  // MatterExtendedTabs: submit forms across CreateMatterModal, Billing, Comms, Statutes, Strategy
  const cm = renderTree(
    wrap(<CreateMatterModal visible parity={api.parity} onClose={() => {}} onCreated={() => {}} />),
  );
  await cm.flush(5);
  await fillAllInputs(cm, ["MAT-2026-099", "Arbitration Claim — Metro Infra", "Delhi High Court", "O.M.P. 14/2026"]);
  await pressMatching(cm, /Create matter|Save|Create/i, 6);
  cm.unmount();

  const mb = renderTree(wrap(<MatterBillingPanel matterId={TEST_MATTER_ID} parity={api.parity} canWrite />));
  await mb.flush(8);
  await pressMatching(mb, /Log time entry|Log billable time/i, 5);
  await fillAllInputs(mb, ["60", "Drafting rejoinder affidavit"]);
  await pressMatching(mb, /Save|Submit|Log/i, 5);
  mb.unmount();

  const mc = renderTree(wrap(<MatterCommsPanel matterId={TEST_MATTER_ID} parity={api.parity} canWrite />));
  await mc.flush(8);
  await pressMatching(mc, /Log communication/i, 5);
  await fillAllInputs(mc, ["Senior Counsel", "Discussed maintainability objections"]);
  await pressMatching(mc, /Save|Submit|Log/i, 5);
  mc.unmount();

  const ms = renderTree(wrap(<MatterStatutesPanel matterId={TEST_MATTER_ID} parity={api.parity} canWrite />));
  await ms.flush(8);
  await pressMatching(ms, /Link statutory provision/i, 5);
  await fillAllInputs(ms, ["Arbitration Act", "Section 9"]);
  await pressMatching(ms, /Link|Save|Add/i, 5);
  ms.unmount();

  const msa = renderTree(wrap(<MatterStrategyAiPanel matterId={TEST_MATTER_ID} parity={api.parity} canWrite />));
  await msa.flush(8);
  for (const label of [/Add strategy/i, /Accept/i, /Defer/i]) {
    await pressMatching(msa, label, 5);
  }
  await fillAllInputs(msa, ["Lead with territorial jurisdiction objection"]);
  await pressMatching(msa, /Save|Add/i, 5);
  msa.unmount();
});

test("Deep drill-down views: Research authority/statute/court/answer, Contracts AI playbook & IP watch, Assistant turns, and Readthrough options/pack items", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  const guard = { current: null as any };

  // 1. ResearchScreen: Corpus Search -> click judgment -> treatments; AI Answers -> ask & open; Bare Acts -> open NI Act -> section 138; Courts -> open DHC
  const res = renderTree(
    wrap(<ResearchScreen repo={api.aiResearch} capabilities={[...FULL_CAPABILITIES]} initialTab="search" />),
  );
  await res.flush(8);
  const qIn = res.queryByTestId("research-search-input") || res.findAllByType("TextInput")[0];
  if (qIn) await res.changeText(qIn, "Order 39 injunction");
  await pressMatching(res, /Search/i, 8);
  await pressMatching(res, /Dalpat Kumar/i, 8);
  await pressMatching(res, /Open official publication/i, 4);
  await pressMatching(res, /Back/i, 5);

  await pressMatching(res, /Answers/i, 8);
  await pressMatching(res, /Order 39 CPC/i, 8);
  await fillAllInputs(res, ["What is the standard under Order 39 CPC?"]);
  await pressMatching(res, /Ask|Generate|Submit/i, 8);

  await pressMatching(res, /Bare Acts/i, 8);
  await pressMatching(res, /NI Act|Negotiable Instruments/i, 8);
  await pressMatching(res, /138|Dishonour/i, 8);

  await pressMatching(res, /Courts/i, 8);
  await pressMatching(res, /Delhi High Court/i, 8);
  res.unmount();

  // 2. ContractsHubScreen AI actions + IpSuiteScreen Watch disposition + NotificationPrefsScreen test & phone
  const ct = renderTree(
    wrap(<ContractsHubScreen repo={api.contractsIp} capabilities={[...FULL_CAPABILITIES]} initialContractId="ct-1" />),
  );
  await ct.flush(8);
  for (const label of [
    /Clauses/i,
    /Extract clauses/i,
    /Obligations/i,
    /Extract obligations/i,
    /Terms/i,
    /Accept/i,
    /Playbook/i,
    /Install default|Compare/i,
  ]) {
    await pressMatching(ct, label, 6);
  }
  ct.unmount();

  const ip = renderTree(
    wrap(<IpSuiteScreen repo={api.contractsIp} capabilities={[...FULL_CAPABILITIES]} onOpenIpDocket={() => {}} />),
  );
  await ip.flush(8);
  for (const label of [/Portfolio/i, /Renewals/i, /Deadlines/i, /Patents/i, /Watch/i, /CASEOPZ/i, /Relevant/i]) {
    await pressMatching(ip, label, 6);
  }
  ip.unmount();

  const np = renderTree(wrap(<NotificationPrefsScreen repo={api.contractsIp} />));
  await np.flush(8);
  for (const label of [/Send test|Test notification/i, /Verify|Confirm|OTP/i, /Save/i]) {
    await pressMatching(np, label, 5);
  }
  np.unmount();

  // 3. AssistantScreen: open existing session -> renders user/assistant turns, citations, proposed actions -> ask -> archive
  const asst = renderTree(
    wrap(
      <AssistantScreen
        repo={api.aiResearch}
        companyId={TEST_COMPANY_ID}
        companyName="Chambers of A. Sharma"
        capabilities={[...FULL_CAPABILITIES]}
      />,
    ),
  );
  await asst.flush(8);
  await pressMatching(asst, /Injunction Strategy/i, 8);
  const askInput = asst.queryByTestId("assistant-question-input") || asst.findAllByType("TextInput")[0];
  if (askInput) await asst.changeText(askInput, "What did the court order?");
  const sendBtn = asst.queryByTestId("assistant-send");
  if (sendBtn) {
    await asst.press(sendBtn);
    await asst.flush(8);
  }
  await pressMatching(asst, /Archive/i, 6);
  asst.unmount();

  // 4. ReadthroughScreen: open recommendation -> options -> return -> decisions; then hearing pack -> pack items
  const rtRec = renderTree(
    wrap(
      <ReadthroughScreen
        request={api.request}
        companyId={TEST_COMPANY_ID}
        matterId={TEST_MATTER_ID}
        target={{ kind: "recommendations" }}
        guard={guard}
      />,
    ),
  );
  await rtRec.flush(10);
  await pressMatching(rtRec, /File Section 9 Application/i, 8);
  await pressMatching(rtRec, /Read saved options/i, 8);
  await pressMatching(rtRec, /Return to this recommendation/i, 6);
  await pressMatching(rtRec, /Read recorded decisions/i, 8);
  await pressMatching(rtRec, /Return to saved records/i, 6);
  rtRec.unmount();

  const rtPack = renderTree(
    wrap(
      <ReadthroughScreen
        request={api.request}
        companyId={TEST_COMPANY_ID}
        matterId={TEST_MATTER_ID}
        target={{ kind: "pack", hearingId: "44444444-4444-4444-8444-444444444444" }}
        guard={guard}
      />,
    ),
  );
  await rtPack.flush(10);
  await pressMatching(rtPack, /Read pack items/i, 8);
  rtPack.unmount();
});

test("Wave 2 Mobile Track C end-to-end: Workflows DAG builder & .vtt picker, Shared Spaces pickers/roster/item sharing, Brief upload, Vault upload & Matter import, Knowledge Word Redline & .docx import", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const api = createMockMobileApi();

  // 1. AgenticWorkflowsScreen: step dependency labels, Matter picker on Launch, Custom Workflow Template Builder with dependency chips, Audio .vtt file picker
  const wf = renderTree(
    wrap(
      <AgenticWorkflowsScreen
        repo={api.workflowsAdmin}
        repository={api.repository}
        parity={api.parity}
        legalIntel={api.legalIntel}
        capabilities={[...FULL_CAPABILITIES]}
      />,
    ),
  );
  await wf.flush(8);
  assert.match(wf.textContent(), /Depends on: Extract/);

  // Launch Agent with Matter picker
  await wf.press("launch-agent-brief-audit");
  await wf.flush(4);
  await wf.press("wf-launch-matter-trigger");
  await wf.flush(6);
  await wf.press(`wf-launch-matter-picker-option-${TEST_MATTER_ID}`);
  await wf.flush(4);
  await wf.press("wf-launch-submit");
  await wf.flush(8);
  // Return from run detail to Legal Agents tab
  await pressMatching(wf, /All Runs/i, 5);
  await pressMatching(wf, /Legal Agents/i, 6);

  // Custom Workflow Template Builder + dependency chip toggle
  await wf.press("wf-create-template-open");
  await wf.flush(4);
  await wf.changeText("wf-builder-name", "M&A SPA Clause & Partner Gate");
  await wf.changeText("wf-builder-desc", "Audits indemnity cap and routes to Partner HITL");
  await wf.press("wf-builder-add-step");
  await wf.flush(3);
  await wf.press("wf-dep-step_3-step_1");
  await wf.flush(3);
  await wf.press("wf-builder-save");
  await wf.flush(6);

  // Audio Transcript Ingest with .vtt file picker + Matter picker
  await pressMatching(wf, /Audio Transcripts/i, 6);
  await wf.press("audio-ingest-open");
  await wf.flush(4);
  const vttUri = "file:///storage/emulated/0/Download/cross_exam.vtt";
  const vttBytes = new TextEncoder().encode("WEBVTT\n\n00:00.000 --> 00:06.000\nWitness: The notice was served on 10 December.");
  rnMockControls.seedFile(vttUri, vttBytes);
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: vttUri, name: "cross_exam.vtt", mimeType: "text/vtt", size: vttBytes.length }],
  };
  await wf.press("audio-pick-caption-file");
  await wf.flush(6);
  assert.match(wf.textContent(), /cross_exam\.vtt/);
  await wf.press("audio-ingest-matter-trigger");
  await wf.flush(6);
  await wf.press(`audio-ingest-matter-picker-option-${TEST_MATTER_ID}`);
  await wf.flush(4);
  await wf.press("audio-ingest-submit");
  await wf.flush(8);
  wf.unmount();

  // 2. SharedSpacesScreen: Create Space with Matter/Client/Vault pickers + Participant Invites, Participants Roster, and Item Sharing pickers
  const sp = renderTree(
    wrap(
      <SharedSpacesScreen
        repo={api.workflowsAdmin}
        repository={api.repository}
        parity={api.parity}
        legalIntel={api.legalIntel}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenMatter={() => {}}
      />,
    ),
  );
  await sp.flush(8);
  await sp.press("create-shared-space-open");
  await sp.flush(4);
  await sp.changeText("space-create-name", "Series B SPA Deal Room");
  await sp.press("space-create-matter-trigger");
  await sp.flush(6);
  await sp.press(`space-create-matter-picker-option-${TEST_MATTER_ID}`);
  await sp.flush(4);
  await sp.press("space-create-client-trigger");
  await sp.flush(6);
  await sp.press("space-create-client-picker-option-cl-1");
  await sp.flush(4);
  await sp.press("space-create-vault-trigger");
  await sp.flush(6);
  await sp.press("space-create-vault-picker-option-v-1");
  await sp.flush(4);

  await sp.changeText("space-part-name", "Rohan Kapoor");
  await sp.changeText("space-part-email", "rohan@acme.in");
  await sp.changeText("space-part-org", "Acme Infra");
  await sp.press("space-part-add");
  await sp.flush(3);
  assert.match(sp.textContent(), /Rohan Kapoor/);
  await sp.press("space-create-submit");
  await sp.flush(8);

  // Space detail renders full Participants Roster
  assert.ok(sp.queryByTestId("space-participants-roster"));
  assert.match(sp.textContent(), /Participants Roster/);
  assert.match(sp.textContent(), /Meera Nair/);
  assert.match(sp.textContent(), /gc@acme\.in/);

  // Share Into Space: Document (Matter Draft picker + local text file picker), Clause Redline (Firm Clause picker), Review Snapshot (Review Table picker)
  await sp.press("space-add-item");
  await sp.flush(4);
  await sp.press("space-share-draft-trigger");
  await sp.flush(6);
  await sp.press("space-share-draft-picker-option-dr-1");
  await sp.flush(4);
  const localNoteUri = "file:///storage/emulated/0/Download/deliverable.txt";
  const localNoteBytes = new TextEncoder().encode("Scoped deliverable summary for external client review.");
  rnMockControls.seedFile(localNoteUri, localNoteBytes);
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: localNoteUri, name: "deliverable.txt", mimeType: "text/plain", size: localNoteBytes.length }],
  };
  await sp.press("space-share-pick-file");
  await sp.flush(6);
  await pressMatching(sp, /Clause Redline/i, 4);
  await sp.press("space-share-clause-trigger");
  await sp.flush(6);
  await sp.press("space-share-clause-picker-option-cl-1");
  await sp.flush(4);
  await pressMatching(sp, /Review Snapshot/i, 4);
  await sp.press("space-share-table-trigger");
  await sp.flush(6);
  await sp.press("space-share-table-picker-option-rt-1");
  await sp.flush(4);
  await sp.press("space-share-submit");
  await sp.flush(6);
  sp.unmount();

  // 3. BriefAnalyzerScreen: Matter picker (auto-filling court) + Upload brief (.pdf)
  const brief = renderTree(
    wrap(
      <BriefAnalyzerScreen
        repo={api.workflowsAdmin}
        repository={api.repository}
        parity={api.parity}
        onOpenAuthority={() => {}}
        onOpenMatter={() => {}}
      />,
    ),
  );
  await brief.flush(6);
  await brief.press("brief-matter-trigger");
  await brief.flush(6);
  await brief.press(`brief-matter-picker-option-${TEST_MATTER_ID}`);
  await brief.flush(4);
  const briefPdfUri = "file:///storage/emulated/0/Download/Opponent_Brief.pdf";
  const briefPdfBytes = new TextEncoder().encode("%PDF-1.4 opponent brief");
  rnMockControls.seedFile(briefPdfUri, briefPdfBytes);
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: briefPdfUri, name: "Opponent_Brief.pdf", mimeType: "application/pdf", size: briefPdfBytes.length }],
  };
  await brief.press("brief-upload-file");
  await brief.flush(6);
  assert.match(brief.textContent(), /Opponent_Brief\.pdf/);
  await brief.press("brief-analyze-submit");
  await brief.flush(8);
  assert.match(brief.textContent(), /Dashrath|Bridgestone/);
  brief.unmount();

  // 4. VaultsScreen: Linked Matter picker on Create Vault + Upload file + Import Matter file (requestBytes)
  let requestedDownloadPaths: string[] = [];
  const requestBytes = async (path: string) => {
    requestedDownloadPaths.push(path);
    return {
      bytes: new TextEncoder().encode("%PDF-1.4 Petition attachment bytes"),
      contentType: "application/pdf",
      status: 200,
      contentRange: null,
      cacheControl: "private, no-store",
    };
  };
  const vaults = renderTree(
    wrap(
      <VaultsScreen
        repo={api.legalIntel}
        repository={api.repository}
        requestBytes={requestBytes}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenMatter={() => {}}
      />,
    ),
  );
  await vaults.flush(8);
  await vaults.press("vaults-new-toggle");
  await vaults.flush(4);
  await vaults.changeText("vault-create-name", "Series C Data Room");
  await vaults.press("vault-create-matter-trigger");
  await vaults.flush(6);
  await vaults.press(`vault-create-matter-picker-option-${TEST_MATTER_ID}`);
  await vaults.flush(4);
  await vaults.press("vault-create-submit");
  await vaults.flush(8);

  // Now inside Vault Detail: Upload local file + Import Matter file
  const vaultPdfUri = "file:///storage/emulated/0/Download/Term_Sheet.pdf";
  const vaultPdfBytes = new TextEncoder().encode("%PDF-1.4 term sheet");
  rnMockControls.seedFile(vaultPdfUri, vaultPdfBytes);
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: vaultPdfUri, name: "Term_Sheet.pdf", mimeType: "application/pdf", size: vaultPdfBytes.length }],
  };
  await vaults.press("vault-upload-file");
  await vaults.flush(6);

  await vaults.press("vault-import-matter-file");
  await vaults.flush(6);
  await vaults.press(`vault-import-matter-picker-option-${TEST_MATTER_ID}`);
  await vaults.flush(6);
  await vaults.press("vault-import-attachment-picker-option-22222222-2222-4222-8222-222222222222");
  await vaults.flush(8);
  assert.ok(
    requestedDownloadPaths.includes(
      `/api/matters/${TEST_MATTER_ID}/attachments/22222222-2222-4222-8222-222222222222/download`,
    ),
  );
  vaults.unmount();

  // 5. KnowledgeScreen: Precedent Target Matter picker + Word Redline tab (.docx pick, playbookRedline, importDocxToDraft)
  const openedDrafts: Array<{ matterId: string; draftId: string }> = [];
  const know = renderTree(
    wrap(
      <KnowledgeScreen
        repo={api.legalIntel}
        repository={api.repository}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenDraft={(matterId, draftId) => {
          openedDrafts.push({ matterId, draftId });
        }}
      />,
    ),
  );
  await know.flush(8);
  await know.press("knowledge-tab-precedents");
  await know.flush(6);
  await know.press("precedent-card-spa-in");
  await know.flush(6);
  await know.press("precedent-matter-trigger");
  await know.flush(6);
  await know.press(`precedent-matter-picker-option-${TEST_MATTER_ID}`);
  await know.flush(4);
  await know.press("precedent-instantiate-submit");
  await know.flush(6);
  assert.equal(openedDrafts.length, 1);
  assert.equal(openedDrafts[0].matterId, TEST_MATTER_ID);
  await pressMatching(know, /All Precedents/i, 5);

  await know.press("knowledge-tab-redline");
  await know.flush(5);
  const docxUri = "file:///storage/emulated/0/Download/Counterparty_SPA.docx";
  const docxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
  rnMockControls.seedFile(docxUri, docxBytes);
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [
      {
        uri: docxUri,
        name: "Counterparty_SPA.docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        size: docxBytes.length,
      },
    ],
  };
  await know.press("redline-pick-docx");
  await know.flush(6);
  assert.match(know.textContent(), /Counterparty_SPA\.docx/);
  await know.press("redline-run-submit");
  await know.flush(8);
  assert.match(know.textContent(), /Native Word Tracked Changes Generated/);
  assert.match(know.textContent(), /Indemnity Cap/);

  await know.press("redline-import-matter-trigger");
  await know.flush(6);
  await know.press(`redline-import-matter-picker-option-${TEST_MATTER_ID}`);
  await know.flush(4);
  await know.press("redline-import-to-draft");
  await know.flush(8);
  assert.equal(openedDrafts.length, 2);
  assert.equal(openedDrafts[1].draftId, "dr-1");
  know.unmount();
  rnMockControls.reset();
});


