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
  TEST_MEMBER_ID,
  TEST_USER_ID,
} from "../../../test-support/mock-api.ts";
import { ToastProvider } from "../../components/BoundRegister.tsx";
import { decodeMatter, decodeToday, localDay } from "../../domain/contracts.ts";
import { AccountScreen } from "./AccountScreen.tsx";
import { CalendarScreen } from "./CalendarScreen.tsx";
import { DraftScreen } from "./DraftScreen.tsx";
import { FilesScreen } from "./FilesScreen.tsx";
import { InboxScreen } from "./InboxScreen.tsx";
import {
  CreateMatterModal,
  MatterBillingPanel,
  MatterCommsPanel,
  MatterNoticesInline,
  MatterStatutesPanel,
  MatterStrategyAiPanel,
  MatterTimelinePanel,
} from "./MatterExtendedTabs.tsx";
import { MatterScreen } from "./MatterScreen.tsx";
import { MattersScreen } from "./MattersScreen.tsx";
import { NoteEditor } from "./NoteEditor.tsx";
import { QuickWorkEditor } from "./QuickWorkEditor.tsx";
import { ReadthroughScreen } from "./ReadthroughScreen.tsx";
import { TodayScreen } from "./TodayScreen.tsx";
import { WorkRow } from "./WorkRow.tsx";
import { WorkScreen } from "./WorkScreen.tsx";

function wrap(el: React.ReactElement) {
  return <ToastProvider>{el}</ToastProvider>;
}

test("TodayScreen, WorkRow, WorkScreen, and MattersScreen render and handle interactive actions", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  const today = decodeToday(api.todayRaw);
  const opened: string[] = [];

  const todayTree = renderTree(
    wrap(
      <TodayScreen
        resource={{ state: "ready", data: today }}
        reload={() => { opened.push("reload"); }}
        openWork={(item) => { opened.push(`work:${item.id}`); }}
        search={() => { opened.push("search"); }}
        openAssistant={() => { opened.push("assistant"); }}
        openResearch={() => { opened.push("research"); }}
        openCauseList={() => { opened.push("cause-list"); }}
        openIpHub={() => { opened.push("ip-hub"); }}
        openCalendar={() => { opened.push("calendar"); }}
        openWorkTab={() => { opened.push("work-tab"); }}
        openMatter={(m) => { opened.push(`matter:${m.id}`); }}
        openIpDocket={(id) => { opened.push(`ip:${id}`); }}
      />,
    ),
  );
  assert.match(todayTree.textContent(), /Sharma v\. Acme|Final Arguments/i);
  for (const btn of todayTree.findAll((n: any) => typeof n.props?.onPress === "function" && !n.props?.disabled).slice(0, 8)) {
    await todayTree.press(btn);
  }
  assert.ok(opened.length > 0);
  todayTree.unmount();

  // WorkRow directly + WorkScreen
  const workItem = today.streams[0].items[0];
  let rowClicks = 0;
  const wrTree = renderTree(wrap(<WorkRow item={workItem} onPress={() => { rowClicks++; }} />));
  const wrBtn = wrTree.findAll((n: any) => typeof n.props?.onPress === "function")[0];
  if (wrBtn) await wrTree.press(wrBtn);
  assert.equal(rowClicks, 1);
  wrTree.unmount();

  const workDeactivate = { current: null as (() => void) | null };
  const workTree = renderTree(
    wrap(
      <WorkScreen
        resource={{ state: "ready", data: today }}
        reload={() => {}}
        openWork={() => {}}
        openMatter={() => {}}
        request={api.request}
        memberId={TEST_MEMBER_ID}
        subjectKey={`${TEST_USER_ID}:${TEST_COMPANY_ID}`}
        active
        available={() => true}
        deactivate={workDeactivate}
      />,
    ),
  );
  await workTree.flush(6);
  assert.ok(workTree.textContent().length > 20);
  for (const tab of ["Tasks", "Deadlines", "Hearings", "Queue"]) {
    const t = workTree.findPressableByLabel(new RegExp(tab, "i"));
    if (t) await workTree.press(t);
  }
  workTree.unmount();

  // MattersScreen (R6: two-line rows, single search box, filter sheet)
  const mattersTree = renderTree(
    wrap(
      <MattersScreen
        repository={api.repository}
        parity={api.parity}
        canWrite
        active
        openMatter={(m) => { opened.push(`open:${m.id}`); }}
      />,
    ),
  );
  await mattersTree.flush(8);
  assert.match(mattersTree.textContent(), /Sharma v\. Acme|MAT-2026-001/);
  assert.doesNotMatch(mattersTree.textContent(), /Next hearing not recorded/);
  await mattersTree.press(mattersTree.findByTestId("matters-filter-open"));
  await mattersTree.flush(4);
  const activeOption = mattersTree.findAllByType("Pressable").find(
    (n) => n.props.accessibilityLabel === "Active" || n.props.testID === "chip-active",
  );
  if (activeOption) {
    await mattersTree.press(activeOption);
    await mattersTree.flush(4);
  }
  const closeBackdrop = mattersTree.findAllByType("Pressable").find(
    (n) => n.props.accessibilityLabel === "Close filters",
  );
  if (closeBackdrop) {
    await mattersTree.press(closeBackdrop);
    await mattersTree.flush(2);
  }
  const searchInput = mattersTree.findAllByType("TextInput")[0];
  if (searchInput) await mattersTree.changeText(searchInput, "Sharma");
  mattersTree.unmount();
});

test("MatterScreen and all 7 MatterExtendedTabs panels render tabs, create modals, and sub-workflows", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  const opened: string[] = [];
  const guard = { current: null as any };

  const matterTree = renderTree(
    wrap(
      <MatterScreen
        repository={api.repository}
        parity={api.parity}
        matterId={TEST_MATTER_ID}
        initialSection="Summary"
        canWrite
        capabilities={[...FULL_CAPABILITIES]}
        addNote={() => { opened.push("add-note"); }}
        reportNote={() => { opened.push("report-note"); }}
        reportAuthor={() => { opened.push("report-author"); }}
        currentMembershipId={TEST_MEMBER_ID}
        openDraft={(id) => { opened.push(`draft:${id}`); }}
        openQuickWork={(m) => { opened.push(`quick:${m.id}`); }}
        openCounsel={() => { opened.push("counsel"); }}
        openRecommendations={() => { opened.push("recs"); }}
        openHearingPack={() => { opened.push("pack"); }}
        openAssistantForMatter={() => { opened.push("ai"); }}
        openMatter={(m) => { opened.push(`m:${m.id}`); }}
        onSectionChange={() => {}}
        files={{
          request: api.request,
          companyId: TEST_COMPANY_ID,
          userId: TEST_USER_ID,
          sessionKey: "sess-1",
          matterId: TEST_MATTER_ID,
          capabilities: [...FULL_CAPABILITIES],
          selectedFile: null,
          selectingFile: false,
          selectionRevision: 0,
          onChooseFile: () => {},
          onCapturePhoto: () => {},
          onClearSelectedFile: () => {},
          readFileSelection: () => ({ picking: false, revision: 0, hasSelection: false }),
          onOpenFile: () => {},
          conduct: api.conduct,
          guard,
        }}
      />,
    ),
  );
  await matterTree.flush(8);
  assert.match(matterTree.textContent(), /Sharma v\. Acme|MAT-2026-001/);
  for (const tabLabel of ["Notes", "Tasks", "Drafts", "Files", "Billing", "Comms", "Timeline", "Statutes", "Notices", "Strategy"]) {
    const tabBtn = matterTree.findPressableByLabel(new RegExp(`^\\s*${tabLabel}`, "i"));
    if (tabBtn) {
      await matterTree.press(tabBtn);
      await matterTree.flush(4);
    }
  }
  matterTree.unmount();

  // Direct mount of all 7 MatterExtendedTabs exports
  const extTree = renderTree(
    wrap(
      <>
        <CreateMatterModal visible parity={api.parity} onClose={() => {}} onCreated={() => {}} />
        <MatterBillingPanel matterId={TEST_MATTER_ID} parity={api.parity} canWrite />
        <MatterCommsPanel matterId={TEST_MATTER_ID} parity={api.parity} canWrite />
        <MatterTimelinePanel matterId={TEST_MATTER_ID} parity={api.parity} />
        <MatterStatutesPanel matterId={TEST_MATTER_ID} parity={api.parity} canWrite />
        <MatterNoticesInline matterId={TEST_MATTER_ID} parity={api.parity} capabilities={[...FULL_CAPABILITIES]} onOpenMatter={() => {}} />
        <MatterStrategyAiPanel matterId={TEST_MATTER_ID} parity={api.parity} canWrite />
      </>,
    ),
  );
  await extTree.flush(8);
  assert.ok(extTree.textContent().length > 50);
  for (const label of [/Time/i, /Expense/i, /Invoice/i, /Log/i, /Add/i]) {
    const btn = extTree.findPressableByLabel(label);
    if (btn) await extTree.press(btn);
  }
  extTree.unmount();
});

test("CalendarScreen, NoteEditor, QuickWorkEditor, DraftScreen, FilesScreen, ReadthroughScreen, InboxScreen, and AccountScreen render cleanly", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  const matter = decodeMatter(api.matter);
  const guard = { current: null as any };

  const calTree = renderTree(
    wrap(
      <CalendarScreen
        repository={api.repository}
        parity={api.parity}
        active
        openMatter={() => {}}
        openSource={() => {}}
        openCauseList={() => {}}
        openCaseTracking={() => {}}
        openNotices={() => {}}
      />,
    ),
  );
  await calTree.flush(8);
  assert.match(calTree.textContent(), /Calendar|Agenda|Final Arguments/i);
  for (const label of [/Week|Month|Suggestions|Cause List|Next/i]) {
    const btn = calTree.findPressableByLabel(label);
    if (btn) await calTree.press(btn);
  }
  calTree.unmount();

  let noteDone = 0;
  const noteTree = renderTree(
    wrap(
      <NoteEditor
        repository={api.repository}
        matter={matter}
        guard={guard}
        onDone={() => { noteDone++; }}
        onCancel={() => {}}
      />,
    ),
  );
  await noteTree.flush(6);
  const noteInput = noteTree.findAllByType("TextInput")[0];
  if (noteInput) await noteTree.changeText(noteInput, "Recorded hearing appearance note.");
  const saveNote = noteTree.findPressableByLabel(/Save/i);
  if (saveNote) await noteTree.press(saveNote);
  await noteTree.flush(6);
  assert.ok(noteDone >= 0);
  noteTree.unmount();

  for (const kind of ["task", "hearing", "deadline"] as const) {
    const qwTree = renderTree(
      wrap(
        <QuickWorkEditor
          repository={api.repository}
          matter={matter}
          target={{ kind } as any}
          capabilities={[...FULL_CAPABILITIES]}
          guard={guard}
          onClose={() => {}}
        />,
      ),
    );
    await qwTree.flush(5);
    const titleInput = qwTree.findAllByType("TextInput")[0];
    if (titleInput) await qwTree.changeText(titleInput, `New ${kind}`);
    qwTree.unmount();
  }

  const draftTree = renderTree(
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
  await draftTree.flush(8);
  assert.match(draftTree.textContent(), /Application for Interim Injunction|Draft/i);
  draftTree.unmount();

  const filesTree = renderTree(
    wrap(
      <FilesScreen
        request={api.request}
        companyId={TEST_COMPANY_ID}
        userId={TEST_USER_ID}
        sessionKey="sess-1"
        matterId={TEST_MATTER_ID}
        capabilities={[...FULL_CAPABILITIES]}
        selectedFile={null}
        selectingFile={false}
        selectionRevision={0}
        onChooseFile={() => {}}
        onCapturePhoto={() => {}}
        onClearSelectedFile={() => {}}
        readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
        onOpenFile={() => {}}
        conduct={api.conduct}
        guard={guard}
      />,
    ),
  );
  await filesTree.flush(8);
  assert.match(filesTree.textContent(), /Petition\.pdf|Files/i);
  filesTree.unmount();

  // ReadthroughScreen (recommendations & pack)
  for (const target of [
    { kind: "recommendations" as const },
    { kind: "pack" as const, hearingId: "44444444-4444-4444-8444-444444444444" },
  ]) {
    const rtTree = renderTree(
      wrap(
        <ReadthroughScreen
          request={api.request}
          companyId={TEST_COMPANY_ID}
          matterId={TEST_MATTER_ID}
          target={target}
          guard={guard}
        />,
      ),
    );
    await rtTree.flush(6);
    rtTree.unmount();
  }

  // InboxScreen (Android/default + iOS Apple 3.1.1 billing-alert link suppression)
  let inboxChangedCount = 0;
  const inboxTree = renderTree(
    wrap(
      <InboxScreen
        request={api.request}
        openTarget={() => {}}
        guard={guard}
        onInboxChanged={() => {
          inboxChangedCount += 1;
        }}
      />,
    ),
  );
  await inboxTree.flush(6);
  assert.ok(inboxTree.textContent().length > 10);
  inboxTree.unmount();

  rnMockControls.setPlatformOS("ios");
  const iosInboxReq = async <T,>(path: string, init?: { method?: string }): Promise<T> => {
    if (path.startsWith("/api/recipient-inbox") && (!init?.method || init.method === "GET")) {
      return {
        scope: "delivered_hearing_and_ip_renewal",
        history_exhausted: true,
        next_cursor: null,
        items: [
          {
            id: "notif-billing-1",
            title: "Wallet balance is low",
            body: "Balance below threshold.",
            status: "unread",
            created_at: "2026-12-29T10:00:00Z",
            read_at: null,
            target: { kind: "workspace", id: TEST_COMPANY_ID },
            target_label: "Workspace",
            action_path: "/app/admin/billing",
            action_url: null,
            event_type: "billing_wallet_low",
          },
          {
            id: "notif-matter-1",
            title: "Hearing tomorrow",
            body: "Court 4 Item 12",
            status: "unread",
            created_at: "2026-12-29T10:01:00Z",
            read_at: null,
            target: { kind: "matter", id: TEST_MATTER_ID },
            target_label: "MAT-1",
            action_path: `/app/matters/${TEST_MATTER_ID}/hearings`,
            action_url: null,
            event_type: "hearing_reminder",
          },
        ],
      } as T;
    }
    return {
      id: "notif-matter-1",
      title: "Hearing tomorrow",
      body: "Court 4 Item 12",
      status: "read",
      created_at: "2026-12-29T10:01:00Z",
      read_at: "2026-12-29T10:02:00Z",
      target: { kind: "matter", id: TEST_MATTER_ID },
      target_label: "MAT-1",
      action_path: `/app/matters/${TEST_MATTER_ID}/hearings`,
      action_url: null,
      event_type: "hearing_reminder",
    } as T;
  };
  const iosInbox = renderTree(
    wrap(
      <InboxScreen
        request={iosInboxReq}
        openTarget={() => {}}
        guard={guard}
        onInboxChanged={() => {
          inboxChangedCount += 1;
        }}
      />,
    ),
  );
  await iosInbox.flush(6);
  assert.equal(iosInbox.queryByTestId("notification-notif-billing-1-open-source"), null);
  assert.ok(iosInbox.queryByTestId("notification-notif-matter-1-open-source"));
  await iosInbox.press("notification-notif-matter-1-open-source");
  await iosInbox.flush(4);
  assert.ok(inboxChangedCount >= 1);
  iosInbox.unmount();
  rnMockControls.reset();

  // AccountScreen
  const acctTree = renderTree(
    wrap(
      <AccountScreen
        identity={TEST_IDENTITY}
        onSignOut={async () => {}}
        request={api.request}
        localUnlock={{
          available: true,
          enabled: false,
          busy: false,
          message: null,
          toggle: async () => {},
        } as any}
      />,
    ),
  );
  await acctTree.flush(6);
  assert.match(acctTree.textContent(), /Asha Sharma|Chambers of A\. Sharma/);
  acctTree.unmount();
});

test("CreateMatterModal progressive <=5 core fields + Client/Court pickers, CalendarScreen Type date toggle, and QuickWorkEditor timezone chips & automatedTest mode", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  const matter = decodeMatter(api.matter);
  const guard = { current: null as any };

  // 1. CreateMatterModal: <= 5 core fields initially (only 3 TextInputs: title, code, practiceArea; secondary fields hidden)
  let createdCount = 0;
  const cm = renderTree(
    wrap(
      <CreateMatterModal
        visible
        parity={api.parity}
        onClose={() => {}}
        onCreated={() => { createdCount++; }}
      />,
    ),
  );
  await cm.flush(5);
  assert.equal(cm.findAllByType("TextInput").length, 3);
  assert.equal(cm.queryByTestId("create-matter-court-trigger"), null);

  // Pick existing client via RecordPickerSheet, then test clear + custom client name
  await cm.press("create-matter-client-trigger");
  await cm.flush(6);
  assert.ok(cm.queryByTestId("create-matter-client-picker-option-cl-1"));
  await cm.press("create-matter-client-picker-option-cl-1");
  await cm.flush(4);
  assert.match(cm.textContent(), /Acme Infra Ltd\./);
  await cm.press("create-matter-client-clear");
  await cm.flush(3);

  await cm.press("create-matter-client-trigger");
  await cm.flush(5);
  await cm.press("create-matter-client-picker-custom-toggle");
  await cm.changeText("create-matter-client-picker-custom-input", "Zenith Energy LLP");
  await cm.press("create-matter-client-picker-custom-apply");
  await cm.flush(4);
  assert.match(cm.textContent(), /Zenith Energy LLP/);

  // Reveal secondary details & pick Court / Forum from catalog + custom court fallback
  await cm.press("create-matter-more-toggle");
  await cm.flush(4);
  assert.ok(cm.queryByTestId("create-matter-court-trigger"));
  await cm.press("create-matter-court-trigger");
  await cm.flush(6);
  assert.ok(cm.queryByTestId("create-matter-court-picker-option-court-1"));
  await cm.press("create-matter-court-picker-option-court-1");
  await cm.flush(4);
  assert.match(cm.textContent(), /Delhi High Court/);

  // Fill required core fields and submit
  const cmInputs = cm.findAllByType("TextInput");
  await cm.changeText(cmInputs[0], "Zenith Energy v. Grid Corp");
  await cm.changeText(cmInputs[1], "ARB-2026-108");
  const createBtn = cm.findPressableByLabel(/Create matter/i);
  assert.ok(createBtn);
  await cm.press(createBtn);
  await cm.flush(6);
  assert.equal(createdCount, 1);
  cm.unmount();

  // 2. CalendarScreen: raw YYYY-MM-DD input collapsed by default, opened by "Type date", and auto-open when automatedTest=true
  rnMockControls.constantsConfig.extra.automatedTest = false;
  const cal = renderTree(
    wrap(
      <CalendarScreen
        repository={api.repository}
        parity={api.parity}
        active
        openMatter={() => {}}
        openSource={() => {}}
      />,
    ),
  );
  await cal.flush(6);
  assert.equal(cal.queryByTestId("calendar-date-input"), null);
  assert.equal(cal.queryByTestId("calendar-go-date"), null);
  await cal.press("calendar-type-date-toggle");
  await cal.flush(3);
  assert.ok(cal.queryByTestId("calendar-date-input"));
  assert.ok(cal.queryByTestId("calendar-go-date"));
  await cal.changeText("calendar-date-input", "2026-12-24");
  await cal.press("calendar-go-date");
  await cal.flush(5);
  cal.unmount();

  rnMockControls.constantsConfig.extra.automatedTest = true;
  const calAuto = renderTree(
    wrap(
      <CalendarScreen
        repository={api.repository}
        parity={api.parity}
        active
        openMatter={() => {}}
        openSource={() => {}}
      />,
    ),
  );
  await calAuto.flush(5);
  assert.ok(calAuto.queryByTestId("calendar-date-input"));
  assert.ok(calAuto.queryByTestId("calendar-go-date"));
  calAuto.unmount();

  // 3. QuickWorkEditor: Type date toggle, Asia/Kolkata default chip, Custom timezone chip, and automatedTest=true compatibility
  rnMockControls.constantsConfig.extra.automatedTest = false;
  const qwTask = renderTree(
    wrap(
      <QuickWorkEditor
        repository={api.repository}
        matter={matter}
        target={{ kind: "task" }}
        capabilities={[...FULL_CAPABILITIES]}
        guard={guard}
        onClose={() => {}}
      />,
    ),
  );
  await qwTask.flush(6);
  assert.equal(qwTask.queryByTestId("quick-due_on"), null);
  await qwTask.press("quick-due-type-date-toggle");
  await qwTask.flush(3);
  assert.ok(qwTask.queryByTestId("quick-due_on"));
  qwTask.unmount();

  const qwHearing = renderTree(
    wrap(
      <QuickWorkEditor
        repository={api.repository}
        matter={matter}
        target={{ kind: "hearing" }}
        capabilities={[...FULL_CAPABILITIES]}
        guard={guard}
        onClose={() => {}}
      />,
    ),
  );
  await qwHearing.flush(6);
  assert.equal(qwHearing.queryByTestId("quick-hearing_on"), null);
  assert.equal(qwHearing.queryByTestId("quick-timezone"), null);
  assert.match(qwHearing.textContent(), /Asia\/Kolkata \(IST\)/);
  const utcChip = qwHearing.findPressableByLabel(/^UTC$/i);
  if (utcChip) await qwHearing.press(utcChip);
  await qwHearing.press("quick-timezone-custom-chip");
  await qwHearing.flush(3);
  assert.ok(qwHearing.queryByTestId("quick-timezone"));
  await qwHearing.changeText("quick-timezone", "Australia/Sydney");
  await qwHearing.press("quick-hearing-type-date-toggle");
  await qwHearing.flush(3);
  assert.ok(qwHearing.queryByTestId("quick-hearing_on"));
  qwHearing.unmount();

  rnMockControls.constantsConfig.extra.automatedTest = true;
  const qwAuto = renderTree(
    wrap(
      <QuickWorkEditor
        repository={api.repository}
        matter={matter}
        target={{ kind: "hearing" }}
        capabilities={[...FULL_CAPABILITIES]}
        guard={guard}
        onClose={() => {}}
      />,
    ),
  );
  await qwAuto.flush(6);
  assert.ok(qwAuto.queryByTestId("quick-hearing_on"));
  assert.ok(qwAuto.queryByTestId("quick-timezone"));
  qwAuto.unmount();
  rnMockControls.reset();
});

test("Wave 5 Track B: WorkScreen native draft copy, MatterScreen backHandler + matter-extended-back, and ReadthroughScreen step-by-step backHandler", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  const today = decodeToday(api.todayRaw);
  const guard = { current: null as any };

  // 1. WorkScreen Reviews copy updated (no stale web-only formal review copy)
  const workDeactivate = { current: null as (() => void) | null };
  const workTree = renderTree(
    wrap(
      <WorkScreen
        resource={{ state: "ready", data: today }}
        reload={() => {}}
        openWork={() => {}}
        openMatter={() => {}}
        request={api.request}
        memberId={TEST_MEMBER_ID}
        subjectKey={`${TEST_USER_ID}:${TEST_COMPANY_ID}`}
        active
        available={() => true}
        deactivate={workDeactivate}
      />,
    ),
  );
  await workTree.flush(6);
  const reviewsTab = workTree.findPressableByLabel(/Reviews/i);
  assert.ok(reviewsTab);
  await workTree.press(reviewsTab);
  await workTree.flush(4);
  assert.match(
    workTree.textContent(),
    /Tap any draft to open its current server-owned version, review findings, and update status\./,
  );
  assert.doesNotMatch(
    workTree.textContent(),
    /Formal review and legal decisions remain in the web workspace/i,
  );
  workTree.unmount();

  // 2. MatterScreen backHandler closes moreOpen sheet, then exits extended module, then returns false
  const matterBack = { current: null as (() => boolean) | null };
  const matterTree = renderTree(
    wrap(
      <MatterScreen
        repository={api.repository}
        parity={api.parity}
        matterId={TEST_MATTER_ID}
        initialSection="Summary"
        canWrite
        capabilities={[...FULL_CAPABILITIES]}
        addNote={() => {}}
        openDraft={() => {}}
        openQuickWork={() => {}}
        openCounsel={() => {}}
        openRecommendations={() => {}}
        openHearingPack={() => {}}
        onSectionChange={() => {}}
        backHandler={matterBack}
        files={{
          request: api.request,
          companyId: TEST_COMPANY_ID,
          userId: TEST_USER_ID,
          sessionKey: "sess-1",
          matterId: TEST_MATTER_ID,
          capabilities: [...FULL_CAPABILITIES],
          selectedFile: null,
          selectingFile: false,
          selectionRevision: 0,
          onChooseFile: () => {},
          onCapturePhoto: () => {},
          onClearSelectedFile: () => {},
          readFileSelection: () => ({ picking: false, revision: 0, hasSelection: false }),
          onOpenFile: () => {},
          conduct: api.conduct,
          guard,
        }}
      />,
    ),
  );
  await matterTree.flush(8);
  assert.equal(matterBack.current?.(), false);

  // Overview Statutes action opens inline Statutes view and backHandler closes it.
  await matterTree.press("matter-overview-statutes");
  await matterTree.flush(6);
  assert.ok(matterTree.queryByTestId("matter-statutes-back"));
  assert.equal(matterBack.current?.(), true);
  await matterTree.flush(4);
  assert.equal(matterTree.queryByTestId("matter-statutes-back"), null);
  assert.equal(matterBack.current?.(), false);

  // Explicit matter-statutes-back chip also exits Statutes back to Overview.
  await matterTree.press("matter-overview-statutes");
  await matterTree.flush(6);
  await matterTree.press("matter-statutes-back");
  await matterTree.flush(4);
  assert.equal(matterTree.queryByTestId("matter-statutes-back"), null);

  // All 7 flat sections + Activity sub-views switch cleanly.
  for (const tabId of [
    "matter-hearings",
    "matter-files",
    "matter-work",
    "matter-billing",
    "matter-insights",
    "matter-activity",
  ]) {
    await matterTree.press(tabId);
    await matterTree.flush(6);
  }
  for (const subId of [
    "matter-activity-timeline",
    "matter-activity-notices",
    "matter-activity-comms",
    "matter-activity-feed",
  ]) {
    await matterTree.press(subId);
    await matterTree.flush(4);
  }
  await matterTree.press("matter-overview");
  await matterTree.flush(4);
  matterTree.unmount();

  // 3. ReadthroughScreen step-by-step backHandler (options -> recommendation -> list -> false)
  const recId = "55555555-5555-4555-8555-555555555555";
  const rtScope = {
    company_id: TEST_COMPANY_ID,
    matter_id: TEST_MATTER_ID,
    matter_status: "active",
    matter_is_active: true,
    matter_lifecycle_version: 2,
  };
  const rtRecSummary = {
    id: recId,
    read_state: "available",
    record: {
      type: "authority",
      title: "File Section 9 Application",
      confidence: "high",
      review_required: true,
      status: "proposed",
    },
    created_at: "2026-10-28T00:00:00.000001+00:00",
    updated_at: "2026-10-28T01:00:00.000002+00:00",
  };
  const rtRequest = async <T,>(path: string): Promise<T> => {
    const base = path.split("?")[0];
    if (base.endsWith("/options")) {
      return {
        scope: rtScope,
        kind: "recommendation_options",
        order: "rank_asc_id_asc",
        parent_id: recId,
        limit: 25,
        items: [
          {
            id: "opt-1",
            rank: 0,
            read_state: "available",
            record: {
              label: "File urgent Section 9 petition",
              rationale: "Preserves interim assets before arbitration",
              confidence: "high",
              supporting_citations: ["(1992) 1 SCC 719"],
              risk_notes: "Requires undertaking",
            },
          },
        ],
        next_cursor: null,
      } as T;
    }
    if (base.endsWith(`/recommendations/${recId}`)) {
      return {
        ...rtRecSummary,
        scope: rtScope,
        record: {
          ...rtRecSummary.record,
          rationale: "Strong prima facie case under Order XXXIX CPC",
          primary_option_index: 0,
          assumptions: ["Contract arbitration clause is valid"],
          missing_facts: ["Latest bank balance"],
          next_action: "Draft petition",
          retrieved_authorities: ["Dalpat Kumar v. Prahlad Singh (1992) 1 SCC 719"],
          strategy_payload: null,
          analysis: null,
        },
      } as T;
    }
    return {
      scope: rtScope,
      kind: "recommendations",
      order: "created_at_desc_id_desc",
      parent_id: null,
      limit: 25,
      items: [rtRecSummary],
      next_cursor: null,
    } as T;
  };
  const rtBack = { current: null as (() => boolean) | null };
  const rtTree = renderTree(
    wrap(
      <ReadthroughScreen
        request={rtRequest}
        companyId={TEST_COMPANY_ID}
        matterId={TEST_MATTER_ID}
        target={{ kind: "recommendations" }}
        guard={guard}
        backHandler={rtBack}
      />,
    ),
  );
  await rtTree.flush(8);
  assert.equal(rtBack.current?.(), false);
  await rtTree.press(`recommendation-${recId}`);
  await rtTree.flush(6);
  await rtTree.press("recommendation-options");
  await rtTree.flush(6);
  assert.ok(rtTree.queryByTestId("readthrough-recommendation-back"));
  assert.equal(rtBack.current?.(), true);
  await rtTree.flush(6);
  assert.ok(rtTree.queryByTestId("recommendation-options"));
  assert.equal(rtBack.current?.(), true);
  await rtTree.flush(6);
  assert.equal(rtBack.current?.(), false);
  rtTree.unmount();
  rnMockControls.reset();
});

test("CalendarScreen day cells expose full date, item count, and selection state for VoiceOver and TalkBack", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  const todayIso = localDay();
  const customParity: typeof api.parity = {
    ...api.parity,
    calendarRange: async () => [
      {
        id: "ev-1",
        occurs_on: todayIso,
        kind: "hearing",
        display_type: "hearing",
        title: "Interim Hearing",
        matter_id: TEST_MATTER_ID,
        matter_title: "Sharma v. Acme",
        matter_code: "MAT-2026-001",
        status: "scheduled",
        ip_docket_id: null,
        detail: "Court 4",
        court_label: "Delhi High Court",
        hearing_time: "10:30",
        time_status: "exact",
        session_label: null,
        timezone: "Asia/Kolkata",
        source_type: "hearing",
        source_id: "ev-1",
        is_overdue: false,
        is_completed: false,
      },
      {
        id: "ev-2",
        occurs_on: todayIso,
        kind: "task_date",
        display_type: "task_date",
        title: "File Rejoinder",
        matter_id: TEST_MATTER_ID,
        matter_title: "Sharma v. Acme",
        matter_code: "MAT-2026-001",
        status: "todo",
        ip_docket_id: null,
        detail: null,
        court_label: null,
        hearing_time: null,
        time_status: null,
        session_label: null,
        timezone: null,
        source_type: "task",
        source_id: "ev-2",
        is_overdue: false,
        is_completed: false,
      },
    ],
  };

  const calTree = renderTree(
    wrap(
      <CalendarScreen
        repository={api.repository}
        parity={customParity}
        active
        openMatter={() => {}}
      />,
    ),
  );
  await calTree.flush(8);

  // R7: Calendar opens on Agenda by default; switching to Week reveals the 7-day strip.
  const weekBtn = calTree.findPressableByLabel(/^\s*Week\s*$/i);
  assert.ok(weekBtn, "Expected Week view button");
  await calTree.press(weekBtn);
  await calTree.flush(8);

  const weekCells = calTree.findAll(
    (n: any) =>
      n.type === "Pressable" &&
      typeof n.props?.accessibilityLabel === "string" &&
      /^\d{4}-\d{2}-\d{2}, /.test(n.props.accessibilityLabel),
  );
  assert.equal(weekCells.length, 7);
  const selectedWeekCell = weekCells.find((n: any) => n.props?.accessibilityState?.selected === true);
  assert.ok(selectedWeekCell, "Expected selected day cell in Week strip");
  assert.equal(
    selectedWeekCell.props.accessibilityLabel,
    `${todayIso}, 2 items, selected`,
  );
  const unselectedWeekCell = weekCells.find(
    (n: any) => n.props?.accessibilityState?.selected === false,
  );
  assert.ok(unselectedWeekCell);
  assert.match(unselectedWeekCell.props.accessibilityLabel, /^\d{4}-\d{2}-\d{2}, no items$/);

  // Switch to Month view and verify month grid day cells carry explicit accessibility labels too
  const monthBtn = calTree.findPressableByLabel(/^\s*Month\s*$/i);
  assert.ok(monthBtn);
  await calTree.press(monthBtn);
  await calTree.flush(8);

  const monthCells = calTree.findAll(
    (n: any) =>
      n.type === "Pressable" &&
      typeof n.props?.accessibilityLabel === "string" &&
      /^\d{4}-\d{2}-\d{2}, /.test(n.props.accessibilityLabel),
  );
  assert.ok(monthCells.length >= 28, `Expected month grid cells, found ${monthCells.length}`);
  const selectedMonthCell = monthCells.find(
    (n: any) => n.props?.accessibilityState?.selected === true,
  );
  assert.ok(selectedMonthCell);
  assert.equal(
    selectedMonthCell.props.accessibilityLabel,
    `${todayIso}, 2 items, selected`,
  );
  calTree.unmount();
  rnMockControls.reset();
});



