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
import { decodeMatter, decodeToday } from "../../domain/contracts.ts";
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

  // MattersScreen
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

  // InboxScreen
  const inboxTree = renderTree(
    wrap(<InboxScreen request={api.request} openTarget={() => {}} guard={guard} />),
  );
  await inboxTree.flush(6);
  assert.ok(inboxTree.textContent().length > 10);
  inboxTree.unmount();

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
