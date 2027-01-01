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
import {
  PHONE_CONSENT_TEXT_VERSION,
  type ContractsIpOpsRepository,
  type PhoneContactStatus,
} from "../../domain/contracts-ip-ops.ts";
import type { AsyncAiJobRecord, AsyncAiJobsRepository } from "../../domain/ai-jobs.ts";
import type { LegalIntelVaultsRepository } from "../../domain/legal-intel-vaults.ts";
import type { WorkspaceParityRepository } from "../../domain/workspace-parity.ts";
import type { WorkflowsSpacesAdminRepository } from "../../domain/workflows-spaces-admin.ts";
import type { RequestBytes } from "../../viewer/contracts.ts";
import {
  ContractsHubScreen,
  IpSuiteScreen,
  NotificationPrefsScreen,
  OutsideCounselHubScreen,
} from "./ContractsIpScreen.tsx";
import { CounselScreen } from "./CounselScreen.tsx";
import { ClientsScreen, IntakeScreen, NoticesScreen } from "./PracticeOpsScreen.tsx";
import { KnowledgeScreen, VaultsScreen } from "./VaultsKnowledgeScreens.tsx";
import {
  AgenticWorkflowsScreen,
  SharedSpacesScreen,
} from "./WorkflowsSpacesScreens.tsx";

function wrap(el: React.ReactElement) {
  return <ToastProvider>{el}</ToastProvider>;
}

function apiError(status: number, message: string): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

function findPressableByExactText(tree: ReturnType<typeof renderTree>, exact: string) {
  const target = exact.trim().toLowerCase();
  return (
    tree.findAll(
      (n: any) =>
        typeof n.props?.onPress === "function" &&
        !n.props?.disabled &&
        tree.textContent(n).trim().toLowerCase() === target,
    )[0] ?? null
  );
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function basePhoneStatus(
  overrides: Partial<PhoneContactStatus> = {},
): PhoneContactStatus {
  return {
    phone_masked: "+91 ••••• •5678",
    verified: false,
    verified_at: null,
    verification_pending: false,
    verification_channel: null,
    verification_expires_at: null,
    verification_mode: null,
    verification_inbound_code: null,
    verification_whatsapp_url: null,
    verification_whatsapp_display_number: null,
    consent_text_version: PHONE_CONSENT_TEXT_VERSION,
    max_contacts: 3,
    contacts: [],
    channels: {
      sms: {
        channel: "sms",
        opted_in: false,
        consent_at: null,
        opted_out_at: null,
        opt_out_source: null,
        tenant_enabled: true,
        provider_ready: true,
        deliverable: false,
        blocked_reason: "phone_not_verified",
      },
      whatsapp: {
        channel: "whatsapp",
        opted_in: false,
        consent_at: null,
        opted_out_at: null,
        opt_out_source: null,
        tenant_enabled: true,
        provider_ready: true,
        deliverable: false,
        blocked_reason: "phone_not_verified",
      },
    },
    ...overrides,
  };
}

test("PracticeOps NoticesScreen: cross-notice email reset, abort/epoch discard, manual emailTo clears client_id, non-sent keeps modal open, Android export, distinct date pickers, pagination dedup", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const api = createMockMobileApi();

  const notice1 = {
    id: "n-1",
    subject: "Demand Notice — Alpha",
    direction: "sent" as const,
    type: "Legal Notice",
    status: "sent",
    has_file: true,
    filename: "alpha-notice.pdf",
    from_party: "Chambers",
    to_party: "Alpha Corp",
    issuing_authority: null,
    reference_number: "REF-001",
    received_on: null,
    sent_on: "2026-12-01",
    reply_required: true,
    reply_due_on: "2026-12-20",
    reply_sent: false,
    reply_sent_on: null,
    summary: "Payment demand notice",
    matter_links: [],
    email_deliveries: [],
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-05T10:00:00Z",
  };
  const notice2 = {
    ...notice1,
    id: "n-2",
    subject: "Reply Notice — Beta",
    to_party: "Beta Holdings",
    filename: "beta-notice.pdf",
  };
  const notice3 = {
    ...notice1,
    id: "n-3",
    subject: "Follow-up Notice — Gamma",
    to_party: "Gamma Ltd",
  };

  let notice1AbortSignal: AbortSignal | undefined;
  let recipientsCallCount = 0;
  const deferredNotice1Recipients = createDeferred<any>();
  const previewPayloads: Array<Record<string, unknown>> = [];
  const sendPayloads: Array<Record<string, unknown>> = [];

  const parity: WorkspaceParityRepository = {
    ...api.parity,
    listNotices: async (params) => {
      if (params?.cursor === "cur-2") {
        // Deliberately duplicate n-2 to prove dedup
        return { notices: [notice2, notice3], total: 3, next_cursor: null } as any;
      }
      return { notices: [notice1, notice2], total: 3, next_cursor: "cur-2" } as any;
    },
    getNotice: async (id) => (id === "n-2" ? notice2 : notice1) as any,
    getNoticeEmailRecipients: async (noticeId, signal) => {
      recipientsCallCount += 1;
      if (noticeId === "n-1") {
        if (recipientsCallCount === 1) {
          return {
            notice_id: "n-1",
            matter_id: TEST_MATTER_ID,
            default_subject: "Alpha Secret Subject",
            default_body: "Alpha confidential body",
            recipients: [
              {
                email: "alpha@clienta.in",
                name: "Alpha GC",
                source: "client",
                client_id: "client-a",
              },
            ],
          } as any;
        }
        notice1AbortSignal = signal;
        return deferredNotice1Recipients.promise;
      }
      return {
        notice_id: "n-2",
        matter_id: null,
        default_subject: "Beta Default Subject",
        default_body: "Beta clean body",
        recipients: [
          {
            email: "beta@clientb.in",
            name: "Beta GC",
            source: "client",
            client_id: "client-b",
          },
        ],
      } as any;
    },
    previewNoticeEmail: async (_noticeId, payload) => {
      previewPayloads.push(payload as unknown as Record<string, unknown>);
      return {
        preview_token: "tok-1",
        recipient_email: payload.recipient_email,
        recipient_name: payload.recipient_name ?? null,
        subject: payload.subject ?? "Sub",
        body: payload.body ?? "Body",
        include_attachment: Boolean(payload.include_attachment),
        attachment_filename: null,
        matter_id: payload.matter_id ?? null,
      } as any;
    },
    sendNoticeEmail: async (_noticeId, payload) => {
      sendPayloads.push(payload as unknown as Record<string, unknown>);
      return {
        id: "delivery-1",
        recipient_email: payload.recipient_email,
        status: "blocked",
        detail: "SMTP policy blocked recipient",
      } as any;
    },
  };

  const requestBytes: RequestBytes = async () => ({
    bytes: new TextEncoder().encode("%PDF-1.4 notice"),
    contentType: "application/pdf",
    status: 200,
    contentRange: null,
    cacheControl: null,
  });

  const backHandler: { current: (() => boolean) | null } = { current: null };
  const tree = renderTree(
    wrap(
      <NoticesScreen
        parity={parity}
        requestBytes={requestBytes}
        onOpenMatter={() => {}}
        backHandler={backHandler}
        capabilities={[...FULL_CAPABILITIES, "notices:write", "notices:manage"]}
      />,
    ),
  );
  await tree.flush(8);

  // Pagination dedup check
  await tree.press("notices-load-more");
  await tree.flush(4);
  assert.equal(tree.findAllByText("Reply Notice — Beta").length, 1);
  assert.ok(tree.queryByText("Follow-up Notice — Gamma"));

  // Create Notice sheet: distinct NativeDatePicker testIDs
  const newNoticeBtn = tree.findPressableByLabel(/New notice/i);
  assert.ok(newNoticeBtn);
  await tree.press(newNoticeBtn);
  await tree.flush(4);
  assert.ok(tree.queryByTestId("notice-event-date-picker"));
  assert.ok(tree.queryByTestId("notice-reply-due-date-picker"));
  const closeCreateBtn = tree.findPressableByLabel(/Close/i);
  if (closeCreateBtn) await tree.press(closeCreateBtn);
  await tree.flush(3);

  // Open notice-1
  const openN1 = tree.findPressableByLabel(/Demand Notice — Alpha/i);
  assert.ok(openN1);
  await tree.press(openN1);
  await tree.flush(6);

  // Android download uses openPrivateExportFile (File.preview, NOT Share.share)
  await tree.press("notice-download-file-btn");
  await tree.flush(4);
  assert.equal(rnMockControls.shareCalls.length, 0);
  assert.equal((rnMockControls as any).filePreviewCalls.length, 1);

  // Open Send Notice Email on notice-1
  await tree.press("notice-send-email-btn");
  await tree.flush(6);
  assert.equal(tree.findByTestId("notice-email-to").props.value, "alpha@clienta.in");

  // Manually editing emailTo must clear emailClientId
  await tree.changeText("notice-email-to", "external.counsel@other.in");
  await tree.press("notice-email-preview-btn");
  await tree.flush(4);
  assert.equal(previewPayloads.length, 1);
  assert.equal(previewPayloads[0]?.client_id, null);

  // Non-"sent" status must keep modal open with inline error and preserve draft
  await tree.press("notice-email-send-submit");
  await tree.flush(4);
  assert.equal(sendPayloads.length, 1);
  assert.equal(tree.findAllByType("Modal").length, 1);
  assert.match(tree.textContent(), /SMTP policy blocked recipient/);

  // Clicking Edit preserves manually entered recipient
  await tree.press("notice-email-edit-btn");
  await tree.flush(3);
  assert.equal(
    tree.findByTestId("notice-email-to").props.value,
    "external.counsel@other.in",
  );

  // Close modal, re-open on notice-1 to fire a deferred recipients call, then switch away before it resolves
  const closeEmailBtn = tree.findPressableByLabel(/Close/i);
  assert.ok(closeEmailBtn);
  await tree.press(closeEmailBtn);
  const deferredOpenPromise = tree
    .findByTestId("notice-send-email-btn")
    .props.onPress();
  await tree.flush(2);
  assert.ok(notice1AbortSignal);
  assert.equal(notice1AbortSignal?.aborted, false);

  // Close email modal and navigate back to list -> switch to notice-2
  const closeAgain = tree.findPressableByLabel(/Close/i);
  if (closeAgain) await tree.press(closeAgain);
  assert.ok(backHandler.current);
  backHandler.current?.();
  await tree.flush(6);
  assert.equal(notice1AbortSignal?.aborted, true);

  // Resolve stale notice-1 recipients response AFTER switching away
  deferredNotice1Recipients.resolve({
    notice_id: "n-1",
    matter_id: TEST_MATTER_ID,
    default_subject: "STALE ALPHA LEAK",
    default_body: "STALE ALPHA BODY",
    recipients: [
      {
        email: "leak@clienta.in",
        name: "Stale Alpha",
        source: "client",
        client_id: "client-a",
      },
    ],
  });
  await deferredOpenPromise;
  await tree.flush(4);

  // Open notice-2 and open Send Notice Email: must have clean Beta state, zero Alpha leak
  const openN2 = tree.findPressableByLabel(/Reply Notice — Beta/i);
  assert.ok(openN2);
  await tree.press(openN2);
  await tree.flush(6);
  await tree.press("notice-send-email-btn");
  await tree.flush(6);
  assert.equal(tree.findByTestId("notice-email-to").props.value, "beta@clientb.in");
  assert.doesNotMatch(
    tree.textContent(),
    /STALE ALPHA|alpha@clienta\.in|external\.counsel@other\.in/,
  );

  tree.unmount();
});

test("PracticeOps ClientsScreen & IntakeScreen: zero nested Modals, inline ConfirmSheet error, canSubmit gate, double-submit ref guards, pagination dedup", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  const client1 = {
    id: "cl-1",
    name: "Acme Infra Ltd.",
    client_type: "corporate",
    is_active: true,
    primary_contact_name: "Meera Nair",
    primary_contact_email: "gc@acme.in",
    primary_contact_phone: "+91 98111 22222",
    city: "Mumbai",
    state: "MH",
    gstin: null,
    pan: null,
    notes: null,
    updated_at: "2026-12-20T10:00:00Z",
    created_at: "2026-12-01T10:00:00Z",
  };
  const client2 = { ...client1, id: "cl-2", name: "Beta Logistics Pvt Ltd" };

  let createClientCalls = 0;
  const deferredCreateClient = createDeferred<typeof client1>();
  const clientsParity: WorkspaceParityRepository = {
    ...api.parity,
    listClients: async (_q, cursor) => {
      if (cursor === "c-next") {
        return { clients: [client1, client2], next_cursor: null } as any;
      }
      return { clients: [client1], next_cursor: "c-next" } as any;
    },
    getClient: async () =>
      ({
        ...client1,
        matters: [
          {
            matter_id: TEST_MATTER_ID,
            matter_code: "MAT-2026-001",
            matter_title: "Sharma v. Acme Infra Ltd.",
            status: "active",
            role: "Plaintiff",
            is_primary: true,
          },
        ],
        notices: [],
      }) as any,
    createClient: async () => {
      createClientCalls += 1;
      return deferredCreateClient.promise as any;
    },
    unassignClientFromMatter: async () => {
      throw apiError(409, "Cannot unlink active billing matter");
    },
  };

  const cTree = renderTree(
    wrap(
      <ClientsScreen
        parity={clientsParity}
        onOpenMatter={() => {}}
        capabilities={[...FULL_CAPABILITIES, "clients:write"]}
      />,
    ),
  );
  await cTree.flush(8);

  // Pagination deduplication on clients-load-more
  await cTree.press("clients-load-more");
  await cTree.flush(4);
  assert.equal(cTree.findAllByText("Acme Infra Ltd.").length, 1);
  assert.ok(cTree.queryByText("Beta Logistics Pvt Ltd"));

  // Create Client modal -> inline matter picker keeps Modal count === 1
  const addClientBtn = cTree.findPressableByLabel(/Add client/i);
  assert.ok(addClientBtn);
  await cTree.press(addClientBtn);
  await cTree.flush(4);
  assert.equal(cTree.findAllByType("Modal").length, 1);
  await cTree.press("create-client-matter-trigger");
  await cTree.flush(4);
  assert.ok(cTree.queryByTestId("create-client-matter-picker"));
  assert.equal(cTree.findAllByType("Modal").length, 1);
  const backPicker = cTree.findPressableByLabel(/Back/i);
  assert.ok(backPicker);
  await cTree.press(backPicker);
  await cTree.flush(3);

  // Double-submit while saving does NOT fire a second create or flash validation error
  const nameInputs = cTree.findAllByType("TextInput");
  const clientNameInput = nameInputs.find((n: any) =>
    /Full legal name or company name/i.test(String(n.props?.placeholder ?? "")),
  );
  assert.ok(clientNameInput);
  await cTree.changeText(clientNameInput, "Gamma Corp");
  const saveClientBtn = cTree.findPressableByLabel(/Save client/i);
  assert.ok(saveClientBtn);
  const p1 = saveClientBtn.props.onPress();
  const p2 = saveClientBtn.props.onPress();
  deferredCreateClient.resolve({ ...client1, id: "cl-3", name: "Gamma Corp" });
  await Promise.all([p1, p2]);
  await cTree.flush(6);
  assert.equal(createClientCalls, 1);

  // createClient automatically opens the detail view; verify Link Matter inline picker keeps Modal count === 1
  if (!cTree.queryByTestId("client-link-matter-btn")) {
    const openCl1 = cTree.findPressableByLabel(/Acme Infra Ltd\./i);
    assert.ok(openCl1);
    await cTree.press(openCl1);
    await cTree.flush(6);
  }
  await cTree.press("client-link-matter-btn");
  await cTree.flush(4);
  await cTree.press("client-link-matter-picker-trigger");
  await cTree.flush(4);
  assert.ok(cTree.queryByTestId("client-link-matter-picker"));
  assert.equal(cTree.findAllByType("Modal").length, 1);
  const closeLinkSheet = cTree.findPressableByLabel(/Close/i);
  if (closeLinkSheet) await cTree.press(closeLinkSheet);
  await cTree.flush(3);

  // Unlink matter failure surfaces inline inside client-unlink-confirm
  await cTree.press(`client-unlink-matter-${TEST_MATTER_ID}`);
  await cTree.flush(4);
  await cTree.press("client-unlink-confirm-confirm");
  await cTree.flush(4);
  assert.ok(cTree.queryByTestId("client-unlink-confirm"));
  assert.ok(cTree.queryByTestId("client-unlink-confirm-error"));
  assert.match(cTree.textContent(), /Cannot unlink active billing matter/);
  cTree.unmount();

  // IntakeScreen: empty state gated by canSubmit + ref double-submit guards
  const emptyParity: WorkspaceParityRepository = {
    ...api.parity,
    listIntake: async () => [],
  };
  const readOnlyIntake = renderTree(
    wrap(
      <IntakeScreen
        parity={emptyParity}
        onOpenMatter={() => {}}
        capabilities={["matters:read"]}
      />,
    ),
  );
  await readOnlyIntake.flush(6);
  assert.equal(readOnlyIntake.queryByTestId("intake-empty-new-request"), null);
  readOnlyIntake.unmount();

  const writableIntake = renderTree(
    wrap(
      <IntakeScreen
        parity={emptyParity}
        onOpenMatter={() => {}}
        capabilities={["intake:submit"]}
      />,
    ),
  );
  await writableIntake.flush(6);
  assert.ok(writableIntake.queryByTestId("intake-empty-new-request"));
  writableIntake.unmount();

  // Triage double-submit guard + reject confirm inline error
  let triageCalls = 0;
  const deferredTriage = createDeferred<any>();
  const sampleIntake = {
    id: "in-1",
    title: "Urgent NDA Review",
    category: "commercial",
    priority: "high" as const,
    status: "new" as const,
    requester_name: "Rohan",
    requester_email: "rohan@acme.in",
    business_unit: "Sales",
    description: "Counterparty draft attached for urgent review",
    desired_by: null,
    triage_notes: null,
    assigned_to_name: null,
    linked_matter_id: null,
    linked_matter_code: null,
    promotable: true,
    created_at: "2026-12-20T10:00:00Z",
  };
  const triageParity: WorkspaceParityRepository = {
    ...api.parity,
    listIntake: async () => [sampleIntake],
    updateIntake: async (_id, payload) => {
      triageCalls += 1;
      if (payload.status === "rejected") {
        throw apiError(409, "Triage conflict on reject");
      }
      return deferredTriage.promise;
    },
  };
  const iTree = renderTree(
    wrap(
      <IntakeScreen
        parity={triageParity}
        onOpenMatter={() => {}}
        capabilities={[...FULL_CAPABILITIES, "intake:triage", "intake:submit"]}
      />,
    ),
  );
  await iTree.flush(6);
  const openIntake = iTree.findPressableByLabel(/Urgent NDA Review/i);
  assert.ok(openIntake);
  await iTree.press(openIntake);
  await iTree.flush(4);

  const triageBtn = findPressableByExactText(iTree, "Triaging");
  assert.ok(triageBtn);
  const t1 = triageBtn.props.onPress();
  const t2 = triageBtn.props.onPress();
  deferredTriage.resolve({ ...sampleIntake, status: "triaging" });
  await Promise.all([t1, t2]);
  await iTree.flush(4);
  assert.equal(triageCalls, 1);

  // Reject failure keeps intake-reject-confirm open with inline error
  const rejectBtn = findPressableByExactText(iTree, "Rejected");
  assert.ok(rejectBtn);
  await iTree.press(rejectBtn);
  await iTree.flush(4);
  await iTree.press("intake-reject-confirm-confirm");
  await iTree.flush(4);
  assert.ok(iTree.queryByTestId("intake-reject-confirm"));
  assert.ok(iTree.queryByTestId("intake-reject-confirm-error"));
  assert.match(iTree.textContent(), /Triage conflict on reject/);
  iTree.unmount();
});

test("WorkflowsSpacesScreens: SharedSpaces cross-space leak reset + single Modal across all 8 pickers; AgenticWorkflows single Modal, poll retention, filtered template count, formatted step_id, HITL inline error", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  const spaceA = {
    id: "sp-a",
    name: "Alpha M&A Room",
    description: "Confidential Alpha room",
    status: "active",
    matter_id: TEST_MATTER_ID,
    matter_title: "Alpha Acquisition",
    matter_code: "MAT-ALPHA",
    client_id: "cl-1",
    client_name: "Alpha Corp",
    vault_id: "vault-1",
    vault_name: "Alpha Vault",
    allow_client_uploads: true,
    allow_shared_ai_qa: true,
    require_portal_mfa: false,
    participants: [],
    items: [],
    shared_item_count: 0,
    comment_count: 0,
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
  };
  const spaceB = {
    ...spaceA,
    id: "sp-b",
    name: "Beta Clean Room",
    matter_id: null,
    matter_title: null,
    matter_code: null,
    vault_id: null,
    vault_name: null,
  };

  const spacesRepo: WorkflowsSpacesAdminRepository = {
    ...api.workflowsAdmin,
    sharedSpaces: async () => ({ spaces: [spaceA, spaceB], total: 2 }) as any,
    sharedSpaceDetail: async (id) => (id === "sp-a" ? spaceA : spaceB) as any,
  };

  const sTree = renderTree(
    wrap(
      <SharedSpacesScreen
        repo={spacesRepo}
        repository={api.repository}
        parity={api.parity}
        legalIntel={api.legalIntel}
        capabilities={[...FULL_CAPABILITIES]}
      />,
    ),
  );
  await sTree.flush(8);

  // Create Space modal: all 3 pickers render inline inside 1 Modal
  await sTree.press("create-shared-space-open");
  await sTree.flush(4);
  for (const [trigger, picker] of [
    ["space-create-matter-trigger", "space-create-matter-picker"],
    ["space-create-client-trigger", "space-create-client-picker"],
    ["space-create-vault-trigger", "space-create-vault-picker"],
  ] as const) {
    await sTree.press(trigger);
    await sTree.flush(4);
    assert.ok(sTree.queryByTestId(picker), `expected ${picker} inline`);
    assert.equal(sTree.findAllByType("Modal").length, 1);
    const backBtn = sTree.findPressableByLabel(/Back/i);
    assert.ok(backBtn);
    await sTree.press(backBtn);
    await sTree.flush(3);
  }
  const closeCreate = sTree.findPressableByLabel(/Cancel/i);
  if (closeCreate) await sTree.press(closeCreate);
  await sTree.flush(3);

  // Open Space A -> open Share modal -> populate title & content -> test all 5 inline pickers
  await sTree.press("shared-space-sp-a");
  await sTree.flush(6);
  await sTree.press("space-add-item");
  await sTree.flush(4);
  await sTree.changeText("space-share-title", "TOP SECRET ALPHA TERM SHEET");
  await sTree.changeText("space-share-content", "Confidential Alpha valuation 500Cr");

  await sTree.press("space-share-matter-trigger");
  await sTree.flush(4);
  assert.ok(sTree.queryByTestId("space-share-matter-picker"));
  assert.equal(sTree.findAllByType("Modal").length, 1);
  await sTree.press(sTree.findPressableByLabel(/Back/i)!);
  await sTree.flush(3);

  await sTree.press("space-share-draft-trigger");
  await sTree.flush(4);
  assert.ok(sTree.queryByTestId("space-share-draft-picker"));
  assert.equal(sTree.findAllByType("Modal").length, 1);
  await sTree.press(sTree.findPressableByLabel(/Back/i)!);
  await sTree.flush(3);

  const snapshotChip = sTree.findPressableByLabel(/Review Snapshot/i);
  assert.ok(snapshotChip);
  await sTree.press(snapshotChip);
  await sTree.flush(3);
  await sTree.press("space-share-vault-trigger");
  await sTree.flush(4);
  assert.ok(sTree.queryByTestId("space-share-vault-picker"));
  assert.equal(sTree.findAllByType("Modal").length, 1);
  await sTree.press(sTree.findPressableByLabel(/Back/i)!);
  await sTree.flush(3);

  await sTree.press("space-share-table-trigger");
  await sTree.flush(4);
  assert.ok(sTree.queryByTestId("space-share-table-picker"));
  assert.equal(sTree.findAllByType("Modal").length, 1);
  await sTree.press(sTree.findPressableByLabel(/Back/i)!);
  await sTree.flush(3);

  const redlineChip = sTree.findPressableByLabel(/Clause Redline/i);
  assert.ok(redlineChip);
  await sTree.press(redlineChip);
  await sTree.flush(3);
  await sTree.press("space-share-clause-trigger");
  await sTree.flush(4);
  assert.ok(sTree.queryByTestId("space-share-clause-picker"));
  assert.equal(sTree.findAllByType("Modal").length, 1);
  await sTree.press(sTree.findPressableByLabel(/Back/i)!);
  await sTree.flush(3);

  // Close Share modal, switch to Space B, open Share modal -> ZERO Space A state may survive!
  await sTree.press(sTree.findPressableByLabel(/Cancel/i)!);
  await sTree.flush(3);
  await sTree.press(sTree.findPressableByLabel(/All Spaces/i)!);
  await sTree.flush(6);
  await sTree.press("shared-space-sp-b");
  await sTree.flush(6);
  await sTree.press("space-add-item");
  await sTree.flush(4);
  assert.equal(sTree.findByTestId("space-share-title").props.value, "");
  assert.equal(sTree.findByTestId("space-share-content").props.value, "");
  assert.doesNotMatch(sTree.textContent(), /TOP SECRET ALPHA|Alpha Acquisition|Alpha Vault/);
  sTree.unmount();

  // AgenticWorkflowsScreen checks
  let runsFetchCount = 0;
  const deferredPollRuns = createDeferred<any[]>();
  const sampleRun = {
    id: "run-hitl-1",
    workflow_key: "litigation_brief_prep",
    workflow_name: "Litigation Brief Prep",
    status: "awaiting_approval",
    durable_dispatch_mode: "cloud_tasks",
    current_step_id: "partner_review_gate",
    matter_id: TEST_MATTER_ID,
    approval_note: null,
    final_output_markdown: null,
    started_at: "2026-12-20T08:00:00Z",
    created_at: "2026-12-20T08:00:00Z",
    updated_at: "2026-12-20T08:05:00Z",
    step_results: [],
  };
  const wfRepo: WorkflowsSpacesAdminRepository = {
    ...api.workflowsAdmin,
    workflowTemplates: async () => [
      {
        id: "tpl-lit",
        name: "Litigation Checklist",
        category: "litigation",
        description: "Litigation flow",
        steps: [
          {
            step_id: "step_1",
            title: "Read Pleadings",
            node_type: "extract",
            description: "",
            depends_on: [],
          },
        ],
        created_at: "2026-12-01T00:00:00Z",
      },
      {
        id: "tpl-con",
        name: "Contract Checklist",
        category: "contracts",
        description: "Contracts flow",
        steps: [
          {
            step_id: "step_1",
            title: "Extract Indemnity",
            node_type: "extract",
            description: "",
            depends_on: [],
          },
        ],
        created_at: "2026-12-01T00:00:00Z",
      },
    ] as any,
    workflowRuns: async () => {
      runsFetchCount += 1;
      if (runsFetchCount === 1) return [sampleRun as any];
      return deferredPollRuns.promise;
    },
    workflowRunDetail: async () => sampleRun as any,
    decideWorkflowRun: async () => {
      throw apiError(409, "Approval gate version conflict");
    },
  };

  const wTree = renderTree(
    wrap(
      <AgenticWorkflowsScreen
        repo={wfRepo}
        repository={api.repository}
        capabilities={[...FULL_CAPABILITIES, "workflows:approve"]}
      />,
    ),
  );
  await wTree.flush(8);

  // Filtered Custom Templates count
  const litFilter = findPressableByExactText(wTree, "Litigation");
  assert.ok(litFilter);
  await wTree.press(litFilter);
  await wTree.flush(4);
  assert.ok(wTree.queryByTestId("wf-template-tpl-lit"));
  assert.equal(wTree.queryByTestId("wf-template-tpl-con"), null);
  assert.match(wTree.textContent(), /Custom Workflow Templates 1/);

  // Builder formats step_id cleanly (no raw "step_1")
  await wTree.press("wf-create-template-open");
  await wTree.flush(4);
  assert.doesNotMatch(wTree.textContent(), /step_1/);
  await wTree.press(wTree.findPressableByLabel(/Cancel/i)!);
  await wTree.flush(3);

  // Launch agent inline picker keeps Modal count === 1
  await wTree.press("launch-template-tpl-lit");
  await wTree.flush(4);
  await wTree.press("wf-launch-matter-trigger");
  await wTree.flush(4);
  assert.ok(wTree.queryByTestId("wf-launch-matter-picker"));
  assert.equal(wTree.findAllByType("Modal").length, 1);
  await wTree.press(wTree.findPressableByLabel(/Back/i)!);
  await wTree.press(wTree.findPressableByLabel(/Cancel/i)!);
  await wTree.flush(3);

  // Audio ingest inline picker keeps Modal count === 1
  await wTree.press(wTree.findPressableByLabel(/Audio Transcripts/i)!);
  await wTree.flush(6);
  await wTree.press("audio-ingest-open");
  await wTree.flush(4);
  await wTree.press("audio-ingest-matter-trigger");
  await wTree.flush(4);
  assert.ok(wTree.queryByTestId("audio-ingest-matter-picker"));
  assert.equal(wTree.findAllByType("Modal").length, 1);
  await wTree.press(wTree.findPressableByLabel(/Back/i)!);
  await wTree.press(wTree.findPressableByLabel(/Cancel/i)!);
  await wTree.flush(3);

  // Runs tab: run stays rendered during reload + step_id formatted + HITL inline error
  await wTree.press(wTree.findPressableByLabel(/Runs & Approvals/i)!);
  await wTree.flush(6);
  assert.ok(wTree.queryByTestId("wf-run-run-hitl-1"));

  // Trigger RefreshControl reload while deferred -> run card stays rendered (no Skeleton flash!)
  const runsList = wTree.findByTestId("wf-runs-list");
  runsList.props.refreshControl.props.onRefresh();
  await wTree.flush(3);
  assert.ok(wTree.queryByTestId("wf-run-run-hitl-1"));

  // Open run detail -> current_step_id formatted cleanly without snake_case
  await wTree.press("wf-run-run-hitl-1");
  await wTree.flush(6);
  assert.doesNotMatch(wTree.textContent(), /partner_review_gate/);
  assert.match(wTree.textContent(), /Partner review gate/i);

  // HITL approval failure surfaces inline inside wf-hitl-confirm
  await wTree.press("wf-hitl-approve");
  await wTree.flush(4);
  const confirmHitl = wTree.findByTestId("wf-hitl-confirm");
  assert.ok(confirmHitl);
  const confirmBtn = wTree.findAll(
    (n: any) =>
      typeof n.props?.onPress === "function" &&
      /Approve & Resume/i.test(wTree.textContent(n)),
  );
  await wTree.press(confirmBtn[confirmBtn.length - 1]);
  await wTree.flush(4);
  assert.match(wTree.textContent(), /Approval gate version conflict/);

  deferredPollRuns.resolve([sampleRun]);
  wTree.unmount();
});

test("VaultsKnowledgeScreens: iPad split-view cross-vault reset, single-Modal 2-step import, inline delete error, Knowledge .docx clear & replace reset", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  const vault1 = {
    id: "vault-1",
    vault_code: "VLT-001",
    name: "Alpha Diligence Vault",
    practice_type: "corporate_ma",
    description: "Alpha deal docs",
    status: "active",
    document_count: 1,
    linked_matter_id: TEST_MATTER_ID,
    linked_matter_code: "MAT-2026-001",
    linked_matter_title: "Sharma v. Acme Infra Ltd.",
    can_delete: true,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  };
  const vault2 = {
    ...vault1,
    id: "vault-2",
    vault_code: "VLT-002",
    name: "Beta Litigation Vault",
    description: "Beta filings",
  };

  const vRepo: LegalIntelVaultsRepository = {
    ...api.legalIntel,
    listVaults: async () => [vault1, vault2] as any,
    vaultDetail: async (id) => ({
      vault: id === "vault-1" ? (vault1 as any) : (vault2 as any),
      documents: [],
      review_tables: [],
    }),
    askVault: async () => ({
      vault_id: "vault-1",
      question: "What is the indemnity cap?",
      answer: "Confidential Vault 1 Indemnity Cap is INR 50 Crore",
      searched_document_count: 1,
      total_chars_scanned: 4200,
      citations: [
        {
          citation_tag: "C1",
          document_id: "doc-1",
          filename: "alpha-spa.pdf",
          folder_path: "/",
          page_number: 4,
          section_heading: "Clause 9",
          verbatim_quote: "Cap shall not exceed INR 50 Crore",
          relevance_score: 0.94,
        },
      ],
    }),
    deleteVault: async () => {
      throw apiError(409, "Vault has active external lock");
    },
  };

  const requestBytes: RequestBytes = async () => ({
    bytes: new TextEncoder().encode("%PDF-1.4 matter doc"),
    contentType: "application/pdf",
    status: 200,
    contentRange: null,
    cacheControl: null,
  });

  const vTree = renderTree(
    wrap(
      <VaultsScreen
        repo={vRepo}
        repository={api.repository}
        requestBytes={requestBytes}
        capabilities={[...FULL_CAPABILITIES]}
        splitMode
      />,
    ),
  );
  await vTree.flush(8);

  // Select Vault 1 -> Ask Vault -> confirm answer appears
  await vTree.press("vault-card-vault-1");
  await vTree.flush(6);
  await vTree.press("vault-tab-ask");
  await vTree.flush(4);
  await vTree.changeText("vault-ask-input", "What is the indemnity cap?");
  await vTree.press("vault-ask-submit");
  await vTree.flush(6);
  assert.match(vTree.textContent(), /Confidential Vault 1 Indemnity Cap/);

  // Switch to Vault 2 in splitMode -> Vault 1 answer & question MUST be cleared!
  await vTree.press("vault-card-vault-2");
  await vTree.flush(6);
  await vTree.press("vault-tab-ask");
  await vTree.flush(4);
  assert.doesNotMatch(vTree.textContent(), /Confidential Vault 1 Indemnity Cap/);
  assert.equal(vTree.findByTestId("vault-ask-input").props.value, "");

  // Delete vault failure shows inline error inside vault-delete-confirm
  await vTree.press("vault-delete-btn");
  await vTree.flush(4);
  await vTree.press("vault-delete-confirm-confirm");
  await vTree.flush(4);
  assert.ok(vTree.queryByTestId("vault-delete-confirm"));
  assert.match(vTree.textContent(), /Vault has active external lock/);
  await vTree.press(vTree.findPressableByLabel(/Cancel/i)!);
  await vTree.flush(3);

  // Single-Modal 2-step Matter -> Attachment import
  await vTree.press("vault-tab-documents");
  await vTree.flush(4);
  await vTree.press("vault-import-matter-file");
  await vTree.flush(6);
  assert.ok(vTree.queryByTestId("vault-import-sheet"));
  assert.ok(vTree.queryByTestId("vault-import-matter-picker"));
  assert.equal(vTree.findAllByType("Modal").length, 1);

  const matterOpt = vTree.findPressableByLabel(/Sharma v\. Acme Infra Ltd\./i);
  assert.ok(matterOpt);
  await vTree.press(matterOpt);
  await vTree.flush(6);
  // Step 2 attachment picker renders inline in the SAME single Modal
  assert.ok(vTree.queryByTestId("vault-import-attachment-picker"));
  assert.equal(vTree.findAllByType("Modal").length, 1);
  vTree.unmount();

  // KnowledgeScreen: Clear and Replace .docx clears redlineResult & importDraftTitle
  const kRepo: LegalIntelVaultsRepository = {
    ...api.legalIntel,
    playbookRedline: async () => ({
      filename: "alpha-spa.docx",
      party_stance: "buyer",
      contract_type_key: "spa",
      overall_risk_score: 72,
      deviation_count: 1,
      missing_protection_count: 0,
      compliant_count: 2,
      redlined_docx_base64: "UEsDBAoAAAAAA",
      ooxml_inspection: {
        insertion_count: 1,
        deletion_count: 1,
        comment_count: 1,
      },
      findings: [
        {
          finding_id: "f-1",
          rule_name: "Indemnity Cap",
          clause_category: "indemnity",
          party_stance: "buyer",
          severity: "high",
          status: "deviation",
          section_heading: "Clause 9",
          original_excerpt: "Uncapped indemnity",
          proposed_rewrite: "Capped at 12 months fees",
          negotiation_rationale: "Market cap",
          word_diff: [],
        },
      ],
    }),
  };

  rnMockControls.setPlatformOS("android");
  const alphaDocxUri = "file:///storage/emulated/0/Download/alpha-spa.docx";
  const betaDocxUri = "file:///storage/emulated/0/Download/beta-nda.docx";
  const alphaDocxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x01]);
  const betaDocxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x02]);
  rnMockControls.seedFile(alphaDocxUri, alphaDocxBytes);
  rnMockControls.seedFile(betaDocxUri, betaDocxBytes);
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [
      {
        uri: alphaDocxUri,
        name: "alpha-spa.docx",
        size: alphaDocxBytes.length,
        mimeType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      },
    ],
  };

  const kTree = renderTree(
    wrap(
      <KnowledgeScreen
        repo={kRepo}
        repository={api.repository}
        capabilities={[...FULL_CAPABILITIES]}
      />,
    ),
  );
  await kTree.flush(8);
  await kTree.press("knowledge-tab-redline");
  await kTree.flush(4);

  await kTree.press("redline-pick-docx");
  await kTree.flush(6);
  assert.equal(kTree.findByTestId("redline-import-title").props.value, "alpha-spa");

  await kTree.press("redline-run-submit");
  await kTree.flush(6);
  assert.match(kTree.textContent(), /Native Word Tracked Changes Generated/);

  // Replace with beta-nda.docx -> clears redlineResult & replaces importDraftTitle
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [
      {
        uri: betaDocxUri,
        name: "beta-nda.docx",
        size: betaDocxBytes.length,
        mimeType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      },
    ],
  };
  await kTree.press("redline-pick-docx");
  await kTree.flush(4);
  assert.equal(kTree.findByTestId("redline-import-title").props.value, "beta-nda");
  assert.doesNotMatch(kTree.textContent(), /Native Word Tracked Changes Generated/);

  // Run again, then press Clear -> clears redlineResult, importDraftTitle, and disables import
  await kTree.press("redline-run-submit");
  await kTree.flush(6);
  assert.match(kTree.textContent(), /Native Word Tracked Changes Generated/);
  await kTree.press("redline-clear-docx");
  await kTree.flush(4);
  assert.equal(kTree.findByTestId("redline-import-title").props.value, "");
  assert.doesNotMatch(kTree.textContent(), /Native Word Tracked Changes Generated/);
  assert.equal(kTree.findByTestId("redline-import-to-draft").props.disabled, true);
  kTree.unmount();
});

test("ContractsHubScreen: Android export, 4s poll keeps modals mounted, effective AI job kind, playbook expected_position enrichment, distinct date pickers, reject inline error", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const api = createMockMobileApi();

  let wsCalls = 0;
  const deferredWsReload = createDeferred<any>();
  const baseWs = await api.contractsIp.contractWorkspace("con-1");
  const pendingWs = {
    ...baseWs,
    attachments: [
      {
        id: "att-1",
        original_filename: "Master-MSA.pdf",
        content_type: "application/pdf",
        attachment_role: "primary_contract" as const,
        document_date: "2026-12-01",
        notes: "Signed copy",
        uploaded_by_name: "Asha Sharma",
        processing_status: "pending",
        latest_job_status: "running",
        extraction_error: null,
        created_at: "2026-12-01T00:00:00Z",
      },
    ],
    playbook_rules: [
      {
        id: "rule-cap-1",
        rule_name: "Liability Cap",
        clause_type: "liability",
        severity: "high",
        expected_position: "Liability capped at 12 months fees",
      },
    ],
    playbook_hits: [],
    term_suggestions: [
      {
        id: "ts-1",
        status: "suggested",
        source_attachment_name: "Master-MSA.pdf",
        suggested_effective_on: "2026-01-01",
        suggested_expires_on: "2027-01-01",
        suggested_renewal_on: "2026-12-01",
        suggested_duration_months: 12,
        updated_at: "2026-12-05T00:00:00Z",
      },
    ],
  };

  const repo: ContractsIpOpsRepository = {
    ...api.contractsIp,
    contractWorkspace: async () => {
      wsCalls += 1;
      if (wsCalls === 1) return pendingWs as any;
      return deferredWsReload.promise;
    },
    downloadContractAttachment: async () => ({
      bytes: new TextEncoder().encode("%PDF-1.4 contract"),
      contentType: "application/pdf",
      status: 200,
      contentRange: null,
      cacheControl: null,
    }),
    compareContractPlaybook: async () => ({
      provider: "gemini",
      model: "gemini-2.5-pro",
      findings: [
        {
          rule_id: "rule-cap-1",
          rule_name: "Liability Cap",
          clause_type: "liability",
          severity: "high",
          status: "deviated",
          detail: "Contract currently states uncapped liability",
          expected_position: null,
        },
      ],
    }),
    decideContractTerm: async () => {
      throw apiError(409, "Optimistic lock mismatch on contract");
    },
  };

  // Auto-resumed playbook compare async job to test effectiveContractAiKind
  const resumedJob: AsyncAiJobRecord = {
    id: "job-pb-1",
    kind: "contract_playbook_compare",
    status: "running",
    matter_id: TEST_MATTER_ID,
    resource_id: "con-1",
    progress_stage: "running",
    progress_pct: 40,
    stage_label: "Comparing clauses against playbook",
    attempt_count: 1,
    deduplicated: false,
    result_resource_type: null,
    result_resource_id: null,
    result: null,
    error_http_status: null,
    error_code: null,
    error_problem_type: null,
    error_detail: null,
    created_at: "2026-12-20T09:00:00Z",
    started_at: "2026-12-20T09:00:01Z",
    updated_at: "2026-12-20T09:00:05Z",
    completed_at: null,
  } as any;
  const asyncJobs: AsyncAiJobsRepository = {
    ...api.asyncJobs,
    listJobs: async () => ({ jobs: [resumedJob], total: 1 }) as any,
    getJob: async () => resumedJob,
  } as any;

  const requestBytes: RequestBytes = async () => ({
    bytes: new TextEncoder().encode("%PDF-1.4 contract"),
    contentType: "application/pdf",
    status: 200,
    contentRange: null,
    cacheControl: null,
  });

  const tree = renderTree(
    wrap(
      <ContractsHubScreen
        repo={repo}
        asyncJobs={asyncJobs}
        requestBytes={requestBytes}
        capabilities={[
          ...FULL_CAPABILITIES,
          "contracts:edit",
          "documents:upload",
          "documents:manage",
          "ai:generate",
        ]}
        initialContractId="con-1"
      />,
    ),
  );
  await tree.flush(8);

  // Effective AI job kind derived from resumed contract_playbook_compare job
  assert.match(tree.textContent(), /Playbook comparison/i);

  // Documents tab -> Android download uses openPrivateExportFile (NOT Share.share)
  await tree.press("contract-tab-documents");
  await tree.flush(4);
  const dlBtn = tree.findPressableByLabel(/Download/i);
  assert.ok(dlBtn);
  await tree.press(dlBtn);
  await tree.flush(4);
  assert.equal(rnMockControls.shareCalls.length, 0);
  assert.equal((rnMockControls as any).filePreviewCalls.length, 1);

  // Open Upload modal -> distinct NativeDatePicker testID + stays mounted while workspace reloads!
  await tree.press("contract-upload-doc-btn");
  await tree.flush(4);
  assert.ok(tree.queryByTestId("contract-upload-doc-date-picker"));
  await tree.changeText("contract-upload-notes", "Do not drop during poll");

  // Trigger a refresh via RefreshControl while modal is open
  const scroll = tree.findAllByType("ScrollView")[0];
  scroll.props.refreshControl.props.onRefresh();
  await tree.flush(4);
  // Modal MUST stay mounted and keep user input!
  assert.ok(tree.queryByTestId("contract-upload-doc-sheet"));
  assert.equal(
    tree.findByTestId("contract-upload-notes").props.value,
    "Do not drop during poll",
  );
  deferredWsReload.resolve(pendingWs);
  await tree.flush(4);

  const closeUpload = tree.findPressableByLabel(/Close/i);
  if (closeUpload) await tree.press(closeUpload);
  await tree.flush(3);

  // Terms tab -> Reject failure surfaces inline error inside contract-term-reject-confirm
  await tree.press(tree.findPressableByLabel(/Terms/i)!);
  await tree.flush(4);
  const rejectBtn = findPressableByExactText(tree, "Reject");
  assert.ok(rejectBtn);
  await tree.press(rejectBtn);
  await tree.flush(4);
  await tree.press(tree.findPressableByLabel(/Reject suggestion/i)!);
  await tree.flush(4);
  assert.ok(tree.queryByTestId("contract-term-reject-confirm"));
  assert.match(tree.textContent(), /Optimistic lock mismatch on contract/);
  await tree.press(tree.findPressableByLabel(/Cancel/i)!);
  await tree.flush(3);
  tree.unmount();

  // Sync playbook compare enriches freshFindings with expected_position from playbook_rules
  wsCalls = 0;
  const syncTree = renderTree(
    wrap(
      <ContractsHubScreen
        repo={repo}
        capabilities={[...FULL_CAPABILITIES, "contracts:edit", "ai:generate"]}
        initialContractId="con-1"
      />,
    ),
  );
  await syncTree.flush(8);
  await syncTree.press(syncTree.findPressableByLabel(/Playbook/i)!);
  await syncTree.flush(4);
  await syncTree.press("contract-compare-playbook-btn");
  await syncTree.flush(6);
  assert.match(
    syncTree.textContent(),
    /Expected: Liability capped at 12 months fees/,
  );
  syncTree.unmount();
});

test("IpSuiteScreen: multi-application same-docket FlatList keys & right application detail + human-readable escalation fallback + pagination dedup", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  const rowApp1 = {
    docket_id: "dk-shared",
    application_id: "app-1",
    mark_name: "ACME WORD",
    application_number: "111111",
    application_numbers: ["111111"],
    nice_classes: [9],
    jurisdiction: "IN",
    office: "Mumbai",
    filing_phase: "registered",
    docket_status: "active",
    registry_sync_state: "synced",
    proprietor_name: "Acme Ltd",
    proprietors: ["Acme Ltd"],
    client_name: "Acme Ltd",
    responsible_lawyer: "Asha Sharma",
    application_date: "2024-01-10",
    renewal_due_date: "2034-01-10",
    record_complete: true,
    incomplete_reasons: [],
    open_deadline_count: 1,
    unconfirmed_deadline_count: 0,
    overdue_deadline_count: 0,
  };
  const rowApp2 = {
    ...rowApp1,
    application_id: "app-2",
    mark_name: "ACME LOGO",
    application_number: "222222",
    application_numbers: ["222222"],
    nice_classes: [42],
  };

  const repo: ContractsIpOpsRepository = {
    ...api.contractsIp,
    ipPortfolio: async (_q, cursor) => {
      if (cursor === "p-2") {
        // Deliberately repeat rowApp2 to prove deduplication
        return { rows: [rowApp2 as any], total: 2, next_cursor: null, counts: null };
      }
      return {
        rows: [rowApp1 as any, rowApp2 as any],
        total: 2,
        next_cursor: "p-2",
        counts: {
          total: 2,
          overdue_records: 0,
          unconfirmed_deadline_records: 0,
          incomplete_records: 0,
        },
      };
    },
    ipRenewals: async () => ({
      counts: { total: 1, due: 1, action_required: 1, overdue: 0 },
      items: [
        {
          id: "ren-1",
          docket_id: "dk-shared",
          title: "ACME Shared Renewal",
          primary_identifier: "TM-SHARED",
          state: "due",
          calendar_phase: "upcoming",
          renewal_due_on: "2027-01-10",
          grace_deadline_on: null,
          days_until_renewal: 11,
          days_until_grace_end: null,
          action_required: true,
          action_required_code: "file_tm_r",
          state_reconciliation_required: false,
        },
      ],
    }),
    ipDailyDocket: async () => ({
      generated_at: "2026-12-30T06:00:00Z",
      counts_are_complete: true,
      stale_sources: [],
      queues: [],
      escalations: [
        {
          coverage_id: "cov-uuid-999999",
          docket_id: "dk-shared",
          reason: "deadline_overdue",
          critical: true,
          escalate_to_membership_id: null,
        },
        {
          coverage_id: "cov-uuid-orphan",
          docket_id: "550e8400-e29b-41d4-a716-446655440000",
          reason: "unacknowledged_deadline",
          critical: false,
          escalate_to_membership_id: null,
        },
      ],
    }),
  };

  const tree = renderTree(
    wrap(<IpSuiteScreen repo={repo} capabilities={[...FULL_CAPABILITIES]} />),
  );
  await tree.flush(8);

  // Both applications sharing dk-shared render cleanly with distinct testIDs/keys
  assert.ok(tree.queryByTestId("ip-portfolio-row-app-1"));
  assert.ok(tree.queryByTestId("ip-portfolio-row-app-2"));

  // Load more deduplicates repeated rowApp2
  await tree.press("ip-portfolio-load-more");
  await tree.flush(4);
  assert.equal(tree.findAllByTestId("ip-portfolio-row-app-2").length, 1);

  // Selecting rowApp2 opens ACME LOGO (#222222), NOT ACME WORD (#111111), while still matching dk-shared renewals/escalations
  await tree.press("ip-portfolio-row-app-2");
  await tree.flush(6);
  const detailText = tree.textContent();
  assert.match(detailText, /ACME LOGO/);
  assert.match(detailText, /222222/);
  assert.doesNotMatch(detailText, /ACME WORD/);
  assert.match(detailText, /ACME Shared Renewal/);
  assert.doesNotMatch(detailText, /cov-uuid-999999/);

  // Back to list -> Deadlines tab shows human-readable label ("Linked docket"), never raw UUID prefix
  await tree.press("ip-docket-back");
  await tree.flush(4);
  const deadlinesTab = findPressableByExactText(tree, "Deadlines");
  assert.ok(deadlinesTab);
  await tree.press(deadlinesTab);
  await tree.flush(6);
  const docketText = tree.textContent();
  assert.match(docketText, /Linked docket/);
  assert.doesNotMatch(docketText, /550e8400/);
  tree.unmount();
});

test("OutsideCounselHubScreen: zero nested Modals, create+assign retry does not duplicate counsel, Deactivate requires ConfirmSheet with inline error", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  let createCalls = 0;
  let updateCalls = 0;
  let assignCalls = 0;
  let failDeactivate = true;

  const existingProfile = {
    id: "oc-1",
    name: "Desai Chambers",
    panel_status: "active",
    primary_contact_name: "K. Desai",
    primary_contact_email: "desai@chambers.in",
    primary_contact_phone: "+91 98200 11111",
    firm_city: "Mumbai",
    practice_areas: ["Arbitration"],
    jurisdictions: ["Bombay High Court"],
    internal_notes: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  };

  const repo: ContractsIpOpsRepository = {
    ...api.contractsIp,
    outsideCounselWorkspace: async () => ({
      profiles: [existingProfile as any],
      assignments: [],
      spend_records: [],
    }),
    createOutsideCounsel: async (payload) => {
      createCalls += 1;
      return {
        ...existingProfile,
        id: "oc-created-1",
        name: payload.name,
      } as any;
    },
    updateOutsideCounsel: async (id, payload) => {
      updateCalls += 1;
      if (payload.panel_status === "inactive" && failDeactivate) {
        throw apiError(409, "Counsel has open court appearance");
      }
      return { ...existingProfile, id, ...payload } as any;
    },
    assignOutsideCounsel: async () => {
      assignCalls += 1;
      if (assignCalls === 1) {
        throw apiError(409, "Temporary assignment failure");
      }
      return { id: "asg-1" } as any;
    },
  };

  const tree = renderTree(
    wrap(
      <OutsideCounselHubScreen
        repo={repo}
        parity={api.parity}
        capabilities={["outside_counsel:manage"]}
      />,
    ),
  );
  await tree.flush(8);

  // Create + Assign flow: inline matter picker keeps Modal count === 1
  await tree.press("outside-counsel-add-btn");
  await tree.flush(4);
  await tree.changeText("outside-counsel-name-input", "Mehta Advocates");
  await tree.press("outside-counsel-create-matter-trigger");
  await tree.flush(6);
  assert.ok(tree.queryByTestId("outside-counsel-create-matter-picker"));
  assert.equal(tree.findAllByType("Modal").length, 1);

  const matterItem = tree.findPressableByLabel(/MAT-2026-001/i);
  assert.ok(matterItem);
  await tree.press(matterItem);
  await tree.flush(4);

  // First Save: create succeeds, assign fails -> modal stays open in edit/retry mode
  await tree.press("outside-counsel-form-save");
  await tree.flush(6);
  assert.equal(createCalls, 1);
  assert.equal(assignCalls, 1);
  assert.match(tree.textContent(), /Temporary assignment failure/);

  // Retry Save: must NOT call createOutsideCounsel again!
  await tree.press("outside-counsel-form-save");
  await tree.flush(6);
  assert.equal(createCalls, 1);
  assert.equal(updateCalls, 1);
  assert.equal(assignCalls, 2);

  // Assign existing counsel modal: inline matter picker keeps Modal count === 1
  await tree.press("outside-counsel-assign-oc-1");
  await tree.flush(4);
  await tree.press("outside-counsel-assign-matter-trigger");
  await tree.flush(6);
  assert.ok(tree.queryByTestId("outside-counsel-assign-matter-picker"));
  assert.equal(tree.findAllByType("Modal").length, 1);
  await tree.press(tree.findPressableByLabel(/Back/i)!);
  await tree.press(tree.findPressableByLabel(/Close/i)!);
  await tree.flush(3);

  // Deactivate opens ConfirmSheet instead of immediately calling PATCH
  const updatesBeforeDeactivate = updateCalls;
  await tree.press("outside-counsel-toggle-oc-1");
  await tree.flush(4);
  assert.equal(updateCalls, updatesBeforeDeactivate);
  assert.ok(tree.queryByTestId("outside-counsel-deactivate-confirm"));

  // Confirm failure renders inline error inside ConfirmSheet
  const confirmDeact = tree.findAll(
    (n: any) =>
      typeof n.props?.onPress === "function" &&
      /^Deactivate$/i.test(tree.textContent(n)),
  );
  await tree.press(confirmDeact[confirmDeact.length - 1]);
  await tree.flush(4);
  assert.ok(tree.queryByTestId("outside-counsel-deactivate-confirm"));
  assert.match(tree.textContent(), /Counsel has open court appearance/);

  // Retry confirm succeeds and closes ConfirmSheet
  failDeactivate = false;
  const confirmDeact2 = tree.findAll(
    (n: any) =>
      typeof n.props?.onPress === "function" &&
      /^Deactivate$/i.test(tree.textContent(n)),
  );
  await tree.press(confirmDeact2[confirmDeact2.length - 1]);
  await tree.flush(4);
  assert.equal(updateCalls, updatesBeforeDeactivate + 2);
  tree.unmount();
});

test("NotificationPrefsScreen: inbound WhatsApp verification UI vs outbound OTP, PHONE_CONSENT_TEXT_VERSION, non-unmounting reload, no-op digest chip", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  let prefUpdates = 0;
  let prefsGets = 0;
  const deferredPrefsReload = createDeferred<any>();
  const consentPayloads: Array<Record<string, unknown>> = [];
  let phoneContactResponse: PhoneContactStatus = basePhoneStatus();

  const basePrefs = {
    digest_frequency: "daily" as const,
    channels: { in_app: true, email: true },
    provider_configured: { in_app: true, email: true },
    event_categories: { hearing_reminders: true },
  };

  const repo: ContractsIpOpsRepository = {
    ...api.contractsIp,
    getNotificationPreferences: async () => {
      prefsGets += 1;
      if (prefsGets === 1) return basePrefs as any;
      return deferredPrefsReload.promise;
    },
    updateNotificationPreferences: async () => {
      prefUpdates += 1;
      return basePrefs as any;
    },
    getPhoneContact: async () => phoneContactResponse,
    startPhoneVerification: async (_num, channel) => {
      if (channel === "whatsapp") {
        phoneContactResponse = basePhoneStatus({
          verification_pending: true,
          verification_mode: "inbound_whatsapp",
          verification_inbound_code: "AB12CD",
          verification_whatsapp_url:
            "https://wa.me/919999999999?text=VERIFY%20AB12CD",
          verification_whatsapp_display_number: "+91 99999 99999",
        });
        return phoneContactResponse;
      }
      phoneContactResponse = basePhoneStatus({
        verification_pending: true,
        verification_mode: "outbound_code",
      });
      return phoneContactResponse;
    },
    setPhoneConsent: async (payload) => {
      consentPayloads.push(payload as unknown as Record<string, unknown>);
      return basePhoneStatus({
        verified: true,
        channels: {
          ...phoneContactResponse.channels,
          [payload.channel]: {
            ...phoneContactResponse.channels[payload.channel],
            opted_in: payload.optedIn,
            deliverable: payload.optedIn,
            blocked_reason: null,
          },
        },
      });
    },
  };

  const tree = renderTree(wrap(<NotificationPrefsScreen repo={repo} />));
  await tree.flush(8);

  // Clicking already-selected "Daily" chip must be a no-op
  const dailyChip = findPressableByExactText(tree, "Daily");
  assert.ok(dailyChip);
  await tree.press(dailyChip);
  await tree.flush(4);
  assert.equal(prefUpdates, 0);

  // Toggling a preference keeps the screen mounted while prefs reloads (no SkeletonRows unmount!)
  const weeklyChip = findPressableByExactText(tree, "Weekly");
  assert.ok(weeklyChip);
  await tree.press(weeklyChip);
  await tree.flush(4);
  assert.equal(prefUpdates, 1);
  assert.ok(tree.queryByTestId("phone-verify-number-input"));

  // Start WhatsApp verification -> inbound_whatsapp instructions card, NO OTP box, NO "Verification code sent." toast
  await tree.changeText("phone-verify-number-input", "+91 98123 45678");
  const waChip = findPressableByExactText(tree, "WhatsApp");
  assert.ok(waChip);
  await tree.press(waChip);
  await tree.press("phone-verify-send-btn");
  await tree.flush(6);

  assert.ok(tree.queryByTestId("phone-verify-inbound-whatsapp-card"));
  assert.equal(tree.queryByTestId("phone-verify-otp-input"), null);
  assert.match(tree.textContent(), /VERIFY AB12CD/);
  assert.match(tree.textContent(), /\+91 99999 99999/);
  assert.doesNotMatch(tree.textContent(), /Verification code sent\./);

  // 1-tap Open WhatsApp opens verified https://wa.me/... URL
  await tree.press("phone-verify-open-whatsapp");
  await tree.flush(3);
  assert.deepEqual(rnMockControls.linkingCalls, [
    "https://wa.me/919999999999?text=VERIFY%20AB12CD",
  ]);

  // Check verification status -> verified -> opt-in sends PHONE_CONSENT_TEXT_VERSION ("2026-11-22")
  phoneContactResponse = basePhoneStatus({ verified: true });
  await tree.press("phone-verify-check-status");
  await tree.flush(6);
  assert.equal(tree.queryByTestId("phone-verify-inbound-whatsapp-card"), null);

  await tree.press("phone-consent-check-whatsapp");
  await tree.press("phone-consent-optin-whatsapp");
  await tree.flush(4);
  assert.equal(consentPayloads.length, 1);
  assert.equal(
    consentPayloads[0]?.consentTextVersion,
    PHONE_CONSENT_TEXT_VERSION,
  );
  assert.equal(PHONE_CONSENT_TEXT_VERSION, "2026-11-22");

  // Outbound SMS verification still shows 6-digit OTP box
  phoneContactResponse = basePhoneStatus();
  prefsGets = 0;
  const smsTree = renderTree(wrap(<NotificationPrefsScreen repo={repo} />));
  await smsTree.flush(8);
  await smsTree.changeText("phone-verify-number-input", "+91 98123 45678");
  await smsTree.press("phone-verify-send-btn");
  await smsTree.flush(6);
  assert.ok(smsTree.queryByTestId("phone-verify-otp-input"));
  assert.equal(smsTree.queryByTestId("phone-verify-inbound-whatsapp-card"), null);

  deferredPrefsReload.resolve(basePrefs);
  tree.unmount();
  smsTree.unmount();
});

test("CounselScreen: zero nested Modals on counsel-assign-picker and outside-counsel closed status renders as Closed (not Disposed)", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  const customRequest = async <T,>(path: string, init?: any): Promise<T> => {
    if (path.includes("/outside-counsel") && path.includes("/matters/")) {
      const base = await api.request<any>(path, init);
      return {
        ...base,
        matter_status: "active",
        assignments: (base.assignments ?? []).map((a: any, idx: number) =>
          idx === 0 ? { ...a, status: "closed" } : a,
        ),
        spend_records: (base.spend_records ?? []).map((s: any) => ({
          ...s,
          payment_status: "partially_approved",
        })),
      } as T;
    }
    return api.request<T>(path, init);
  };

  const tree = renderTree(
    wrap(
      <CounselScreen
        request={customRequest}
        companyId={TEST_COMPANY_ID}
        matterId={TEST_MATTER_ID}
        guard={{ current: null }}
        contractsIp={api.contractsIp}
        capabilities={["outside_counsel:manage", "matters:write"]}
      />,
    ),
  );
  await tree.flush(8);

  // Outside-counsel "closed" status must render as "Closed", never litigation "Disposed"
  const listText = tree.textContent();
  assert.match(listText, /Closed/);
  assert.doesNotMatch(listText, /Disposed/);

  // Open Assign sheet -> open inline counsel picker -> Modal count stays 1!
  const assignBtn = findPressableByExactText(tree, "Assign from panel");
  assert.ok(assignBtn);
  await tree.press(assignBtn);
  await tree.flush(4);
  assert.equal(tree.findAllByType("Modal").length, 1);

  await tree.press("counsel-assign-picker-trigger");
  await tree.flush(6);
  assert.ok(tree.queryByTestId("counsel-assign-picker"));
  assert.equal(tree.findAllByType("Modal").length, 1);
  tree.unmount();
});

test("PracticeOps ClientsScreen: capability gating, list/detail/loadMore errors, create validation/failure/link-warning, KYC banner, link/unlink errors & cancel", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  let failList = true;
  let failDetail = true;
  let failLoadMore = true;
  let failCreate = true;
  let failAssign = true;
  let failUnlink = true;
  const openedMatters: string[] = [];

  const pendingClient = {
    id: "cl-pending",
    name: "Delta Shipping Ltd.",
    client_type: "corporate" as const,
    is_active: false,
    kyc_status: "pending",
    active_matters_count: 1,
    total_matters_count: 2,
    primary_contact_name: "Arjun Rao",
    primary_contact_email: "arjun@delta.in",
    primary_contact_phone: "+91 98000 12345",
    city: "Chennai",
    state: "TN",
    country: "India",
    gstin: "33ABCDE1234F1Z5",
    pan: "ABCDE1234F",
    internal_notes: "Awaiting board resolution",
    updated_at: "2026-12-20T10:00:00Z",
    created_at: "2026-12-01T10:00:00Z",
  };

  // 1. Read-only user: error -> retry -> empty state without Add client button
  let roFails = true;
  const roParity: WorkspaceParityRepository = {
    ...api.parity,
    listClients: async () => {
      if (roFails) {
        roFails = false;
        throw apiError(503, "Clients directory temporarily down");
      }
      return { clients: [], next_cursor: null } as any;
    },
  };
  const roTree = renderTree(
    wrap(
      <ClientsScreen
        parity={roParity}
        onOpenMatter={() => {}}
        capabilities={["clients:read"]}
      />,
    ),
  );
  await roTree.flush(6);
  assert.match(roTree.textContent(), /usable response|Try loading again/i);
  await roTree.press(roTree.findPressableByLabel(/Retry/i)!);
  await roTree.flush(6);
  assert.match(roTree.textContent(), /No clients found/);
  assert.equal(roTree.findPressableByLabel(/Add client/i), null);
  roTree.unmount();

  // 2. Full writable flow with error branches, search, link-warning, detail link/unlink
  let detailMatters: any[] = [
    {
      matter_id: TEST_MATTER_ID,
      matter_code: "MAT-2026-001",
      matter_title: "Sharma v. Acme Infra Ltd.",
      status: "active",
      role: "Respondent",
      is_primary: true,
    },
  ];
  const rwParity: WorkspaceParityRepository = {
    ...api.parity,
    listClients: async (_q, cursor) => {
      if (cursor) {
        if (failLoadMore) {
          failLoadMore = false;
          throw apiError(429, "Failed to load next client page");
        }
        return { clients: [], next_cursor: null } as any;
      }
      if (failList) {
        failList = false;
        throw apiError(500, "Client list error");
      }
      return { clients: [pendingClient], next_cursor: "cl-cur-2" } as any;
    },
    getClient: async () => {
      if (failDetail) {
        failDetail = false;
        throw apiError(404, "Client profile unavailable");
      }
      return { ...pendingClient, matters: detailMatters, notices: [] } as any;
    },
    createClient: async (payload) => {
      if (failCreate) {
        failCreate = false;
        throw apiError(422, "Duplicate PAN registered");
      }
      return { ...pendingClient, id: "cl-new-1", name: payload.name } as any;
    },
    assignClientToMatter: async () => {
      if (failAssign) {
        failAssign = false;
        throw apiError(409, "Matter link rejected");
      }
      return { ok: true } as any;
    },
    unassignClientFromMatter: async () => {
      if (failUnlink) {
        failUnlink = false;
        throw apiError(409, "Active billing lock");
      }
      detailMatters = [];
      return { ok: true } as any;
    },
    listMattersLite: async () => ({
      matters: [
        {
          id: "mat-unlinked-2",
          matter_code: "MAT-2026-002",
          title: "Delta Arbitral Award",
          client_name: "Delta Shipping Ltd.",
          status: "active",
        },
      ],
      next_cursor: null,
    }) as any,
  };

  const backRef = { current: null as (() => boolean) | null };
  const tree = renderTree(
    wrap(
      <ClientsScreen
        parity={rwParity}
        onOpenMatter={(m) => openedMatters.push(m.id)}
        capabilities={[...FULL_CAPABILITIES, "clients:write"]}
        backHandler={backRef}
      />,
    ),
  );
  await tree.flush(6);
  assert.match(tree.textContent(), /usable response|Try loading again/i);
  await tree.press(tree.findPressableByLabel(/Retry/i)!);
  await tree.flush(6);

  // Load-more error toast
  await tree.press("clients-load-more");
  await tree.flush(4);
  assert.match(tree.textContent(), /Failed to load next client page/);

  // Search submit & clear
  const searchInput = tree.findAllByType("TextInput")[0];
  await tree.changeText(searchInput, "Delta");
  searchInput.props.onSubmitEditing?.();
  await tree.flush(4);
  const clearSearch = tree.findPressableByLabel(/Clear/i);
  if (clearSearch) await tree.press(clearSearch);
  await tree.flush(4);

  // Create Client: validation error -> API error -> create with matter link warning
  await tree.press(tree.findPressableByLabel(/Add client/i)!);
  await tree.flush(4);
  await tree.press("create-client-submit");
  await tree.flush(3);
  assert.match(tree.textContent(), /at least 2 characters/i);

  const nameInput = tree
    .findAllByType("TextInput")
    .find((n: any) => /Full legal name/i.test(String(n.props?.placeholder ?? "")))!;
  await tree.changeText(nameInput, "Epsilon Marine");
  const indChip = findPressableByExactText(tree, "Individual");
  if (indChip) await tree.press(indChip);

  // Pick matter in create modal, toggle primary switch, then clear and re-pick
  await tree.press("create-client-matter-trigger");
  await tree.flush(4);
  await tree.press(tree.findPressableByLabel(/Delta Arbitral Award/i)!);
  await tree.flush(4);
  const primarySw = tree.findByTestId("create-client-matter-primary");
  primarySw.props.onValueChange?.(false);
  await tree.flush(2);

  // First createClient fails -> stays open with inline error
  await tree.press("create-client-submit");
  await tree.flush(4);
  assert.match(tree.textContent(), /Duplicate PAN registered/);

  // Retry createClient succeeds, assignClientToMatter fails -> saves with warning toast & opens detail
  await tree.press("create-client-submit");
  await tree.flush(6);
  assert.match(tree.textContent(), /Not available to this account|Access may have changed/i);

  // Retry detail load -> KYC warning banner, internal_notes, linked matter press
  await tree.press(tree.findPressableByLabel(/Retry/i)!);
  await tree.flush(6);
  assert.ok(tree.queryByTestId("client-kyc-warning-banner"));
  assert.match(tree.textContent(), /Awaiting board resolution/);
  await tree.press(`client-linked-matter-${TEST_MATTER_ID}`);
  assert.deepEqual(openedMatters, [TEST_MATTER_ID]);

  // Link matter modal: pick matter, error -> retry success
  failAssign = true;
  await tree.press("client-link-matter-btn");
  await tree.flush(4);
  await tree.press("client-link-matter-picker-trigger");
  await tree.flush(4);
  await tree.press(tree.findPressableByLabel(/Delta Arbitral Award/i)!);
  await tree.flush(4);
  await tree.changeText("client-link-role-input", "Claimant");
  tree.findByTestId("client-link-primary-switch").props.onValueChange?.(true);
  await tree.press("client-link-matter-submit");
  await tree.flush(4);
  assert.match(tree.textContent(), /Matter link rejected/);
  await tree.press("client-link-matter-submit");
  await tree.flush(6);
  assert.match(tree.textContent(), /Client linked to matter\./);

  // Unlink ConfirmSheet: cancel clears target, reopen -> error -> retry success -> empty matters
  await tree.press(`client-unlink-matter-${TEST_MATTER_ID}`);
  await tree.flush(4);
  await tree.press(tree.findPressableByLabel(/Cancel/i)!);
  await tree.flush(3);
  assert.equal(tree.queryByTestId("client-unlink-confirm"), null);

  await tree.press(`client-unlink-matter-${TEST_MATTER_ID}`);
  await tree.flush(4);
  await tree.press("client-unlink-confirm-confirm");
  await tree.flush(4);
  assert.match(tree.textContent(), /Active billing lock/);
  await tree.press("client-unlink-confirm-confirm");
  await tree.flush(6);
  assert.match(tree.textContent(), /No linked matters/);

  // Hardware back returns to list
  assert.equal(backRef.current?.(), true);
  await tree.flush(4);
  assert.ok(tree.queryByTestId("screen-clients"));
  tree.unmount();
});

test("PracticeOps NoticesScreen & IntakeScreen: errors, capability gating, embedded mode, file upload/download/email/reply, intake create/triage/promote/code-check", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const api = createMockMobileApi();

  // 1. Read-only NoticesScreen: list error -> retry -> empty without New notice
  let failRoNotices = true;
  const roNoticeParity: WorkspaceParityRepository = {
    ...api.parity,
    listNotices: async () => {
      if (failRoNotices) {
        failRoNotices = false;
        throw apiError(500, "Notices feed unavailable");
      }
      return { notices: [], total: 0, next_cursor: null } as any;
    },
  };
  const roNoticeTree = renderTree(
    wrap(
      <NoticesScreen
        parity={roNoticeParity}
        onOpenMatter={() => {}}
        capabilities={["notices:read"]}
      />,
    ),
  );
  await roNoticeTree.flush(6);
  assert.match(roNoticeTree.textContent(), /usable response|Try loading again/i);
  await roNoticeTree.press(roNoticeTree.findPressableByLabel(/Retry/i)!);
  await roNoticeTree.flush(6);
  assert.match(roNoticeTree.textContent(), /No notices recorded/);
  assert.equal(roNoticeTree.findPressableByLabel(/New notice/i), null);
  roNoticeTree.unmount();

  // 2. Embedded NoticesScreen with create validation/error, reply/upload/download/email error & success paths
  const receivedNotice = {
    id: "n-rec-1",
    subject: "Show Cause Notice — GST",
    direction: "received" as const,
    type: "Show Cause Notice",
    status: "open",
    has_file: true,
    filename: "scn.pdf",
    read_only: false,
    authority: "GST Commissionerate",
    received_from: "Dept of Revenue",
    received_on: "2026-12-01",
    sent_on: null,
    reply_required: true,
    reply_due_on: "2026-12-25",
    reply_sent: false,
    reply_sent_on: null,
    amount_minor: 500000,
    currency: "INR",
    owner_name: "Priya Sharma",
    department: "Tax",
    summary: "Demand notice summary",
    response: "Drafting reply",
    last_emailed_to: "tax@acme.in",
    last_email_status: "sent",
    last_emailed_at: "2026-12-10T09:00:00Z",
    matter_links: [
      {
        matter_id: TEST_MATTER_ID,
        matter_code: "MAT-2026-001",
        matter_title: "Sharma v. Acme",
      },
    ],
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-10T10:00:00Z",
  };

  let failCreateNotice = true;
  let failGetNotice = true;
  let failUpdateNotice = true;
  let uploadPolicyMode: "hard_limit" | "throw" | "ok" = "hard_limit";
  let failUploadFile = true;
  let emptyDownload = true;
  let recipientsMode: "fail" | "empty" | "ok" = "fail";
  let failPreviewEmail = true;
  let sendEmailMode: "throw" | "sent" = "throw";
  const openedMatters: string[] = [];

  const embParity: WorkspaceParityRepository = {
    ...api.parity,
    noticeSummary: async () => ({
      received_count: 1,
      sent_count: 0,
      pending_reply_count: 1,
    }) as any,
    listNotices: async (params) => {
      if (params?.cursor) throw apiError(429, "Notice pagination error");
      return { notices: [receivedNotice], total: 2, next_cursor: "nc-2" } as any;
    },
    getNotice: async () => {
      if (failGetNotice) {
        failGetNotice = false;
        throw apiError(500, "Notice detail load error");
      }
      return receivedNotice as any;
    },
    createNotice: async () => {
      if (failCreateNotice) {
        failCreateNotice = false;
        throw apiError(422, "Duplicate notice reference");
      }
      return receivedNotice as any;
    },
    updateNotice: async () => {
      if (failUpdateNotice) {
        failUpdateNotice = false;
        throw apiError(409, "Notice version conflict");
      }
      return { ...receivedNotice, reply_sent: true, status: "Responded" } as any;
    },
    getNoticeUploadPolicy: async () => {
      if (uploadPolicyMode === "hard_limit") {
        return { state: "hard_limit", max_upload_size_bytes: 1024 } as any;
      }
      if (uploadPolicyMode === "throw") {
        throw new Error("policy unavailable");
      }
      return { state: "ok", max_upload_size_bytes: 5 * 1024 * 1024 } as any;
    },
    uploadNoticeFile: async () => {
      if (failUploadFile) {
        failUploadFile = false;
        throw apiError(422, "Upload rejected by server");
      }
      return { ok: true } as any;
    },
    downloadNoticeFile: async () => ({
      bytes: emptyDownload ? new Uint8Array(0) : new TextEncoder().encode("%PDF-1.4 ok"),
      contentType: "application/pdf",
      status: 200,
      contentRange: null,
      cacheControl: null,
    }),
    getNoticeEmailRecipients: async () => {
      if (recipientsMode === "fail") {
        recipientsMode = "empty";
        throw apiError(422, "Recipients lookup failed");
      }
      if (recipientsMode === "empty") {
        recipientsMode = "ok";
        return {
          notice_id: "n-rec-1",
          default_subject: "SCN Subject",
          default_body: "SCN Body",
          has_file: true,
          recipients: [],
        } as any;
      }
      return {
        notice_id: "n-rec-1",
        default_subject: "SCN Subject",
        default_body: "SCN Body",
        has_file: true,
        recipients: [
          {
            email: "gc@acme.in",
            name: "Acme GC",
            client_id: "cl-1",
            matter_id: TEST_MATTER_ID,
          },
        ],
      } as any;
    },
    previewNoticeEmail: async (_id, payload) => {
      if (failPreviewEmail) {
        failPreviewEmail = false;
        throw apiError(422, "Template variable unresolved");
      }
      return {
        preview_token: "tok-ok",
        recipient_email: payload.recipient_email,
        recipient_name: payload.recipient_name ?? null,
        subject: payload.subject ?? "Sub",
        body: payload.body ?? "Body",
        include_attachment: Boolean(payload.include_attachment),
        attachment_filename: "scn.pdf",
        matter_id: payload.matter_id ?? null,
      } as any;
    },
    sendNoticeEmail: async (_id, payload) => {
      if (sendEmailMode === "throw") {
        sendEmailMode = "sent";
        throw apiError(502, "SMTP gateway timeout");
      }
      return {
        id: "del-ok",
        recipient_email: payload.recipient_email,
        status: "sent",
        detail: null,
      } as any;
    },
  };

  const nTree = renderTree(
    wrap(
      <NoticesScreen
        parity={embParity}
        matterId={TEST_MATTER_ID}
        embedded
        onOpenMatter={(m) => openedMatters.push(m.id)}
        capabilities={[...FULL_CAPABILITIES, "documents:manage", "documents:upload", "communications:write"]}
      />,
    ),
  );
  await nTree.flush(6);
  assert.match(nTree.textContent(), /Matter Notices/);

  // Filter chips + pagination error toast
  await nTree.press(nTree.findPressableByLabel(/Reply pending/i)!);
  await nTree.flush(4);
  await nTree.press("notices-load-more");
  await nTree.flush(4);
  assert.match(nTree.textContent(), /Notice pagination error/);

  // Create notice validation -> failure -> success (sent direction)
  await nTree.press(nTree.findPressableByLabel(/Add notice/i)!);
  await nTree.flush(4);
  await nTree.press(nTree.findPressableByLabel(/Save notice/i)!);
  await nTree.flush(3);
  assert.match(nTree.textContent(), /Enter a notice subject/i);
  const subjInput = nTree
    .findAllByType("TextInput")
    .find((n: any) => /138 NI Act/i.test(String(n.props?.placeholder ?? "")))!;
  await nTree.changeText(subjInput, "Statutory Notice u/s 80 CPC");
  const sentDirChip = findPressableByExactText(nTree, "Sent");
  if (sentDirChip) await nTree.press(sentDirChip);
  await nTree.press(nTree.findPressableByLabel(/Save notice/i)!);
  await nTree.flush(4);
  assert.match(nTree.textContent(), /Duplicate notice reference/);
  await nTree.press(nTree.findPressableByLabel(/Save notice/i)!);
  await nTree.flush(6);

  // Open detail -> error -> retry -> reply sent error/success, linked matter press
  await nTree.press(nTree.findPressableByLabel(/Show Cause Notice — GST/i)!);
  await nTree.flush(6);
  assert.match(nTree.textContent(), /usable response|Try loading again/i);
  await nTree.press(nTree.findPressableByLabel(/Retry/i)!);
  await nTree.flush(6);
  assert.match(nTree.textContent(), /Drafting reply/);
  assert.match(nTree.textContent(), /tax@acme\.in/);
  await nTree.press(nTree.findPressableByLabel(/Sharma v\. Acme/i)!);
  assert.deepEqual(openedMatters, [TEST_MATTER_ID]);

  // Download without requestBytes shows info toast
  await nTree.press("notice-download-file-btn");
  await nTree.flush(3);
  assert.match(nTree.textContent(), /active binary session transport/i);

  // Mark reply sent: error then success
  await nTree.press(nTree.findPressableByLabel(/Mark reply sent/i)!);
  await nTree.flush(4);
  assert.match(nTree.textContent(), /Notice version conflict/);
  await nTree.press(nTree.findPressableByLabel(/Mark reply sent/i)!);
  await nTree.flush(4);
  assert.match(nTree.textContent(), /Notice marked Responded/);

  // Upload file: hard_limit -> policy throw + canceled picker -> upload error -> upload success
  await nTree.press("notice-upload-file-btn");
  await nTree.flush(4);
  assert.match(nTree.textContent(), /Workspace storage limit reached/);

  uploadPolicyMode = "throw";
  rnMockControls.documentPickerResult = { canceled: true, assets: [] };
  await nTree.press("notice-upload-file-btn");
  await nTree.flush(4);

  uploadPolicyMode = "ok";
  const pdfUri = "file:///storage/emulated/0/Download/reply.pdf";
  const pdfBytes = new TextEncoder().encode("%PDF-1.4 reply");
  rnMockControls.seedFile(pdfUri, pdfBytes);
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: pdfUri, name: "reply.pdf", size: pdfBytes.length, mimeType: "application/pdf" }],
  };
  await nTree.press("notice-upload-file-btn");
  await nTree.flush(4);
  assert.match(nTree.textContent(), /Upload rejected by server/);
  await nTree.press("notice-upload-file-btn");
  await nTree.flush(4);
  assert.match(nTree.textContent(), /Uploaded reply\.pdf to notice/);

  // Send email: recipients error -> reopen with empty recipients -> invalid email -> preview error -> send error -> send success
  await nTree.press("notice-send-email-btn");
  await nTree.flush(6);
  assert.match(nTree.textContent(), /Recipients lookup failed/);
  await nTree.press(nTree.findPressableByLabel(/Close/i)!);
  await nTree.flush(3);

  await nTree.press("notice-send-email-btn");
  await nTree.flush(6);
  await nTree.changeText("notice-email-to", "invalid-email");
  await nTree.press("notice-email-preview-btn");
  await nTree.flush(3);
  assert.match(nTree.textContent(), /Enter a valid recipient email address/);
  await nTree.press(nTree.findPressableByLabel(/Close/i)!);
  await nTree.flush(3);

  await nTree.press("notice-send-email-btn");
  await nTree.flush(6);
  await nTree.press("notice-email-recipient-0");
  await nTree.changeText("notice-email-subject", "Updated SCN Subject");
  await nTree.changeText("notice-email-body", "Updated SCN Body");
  nTree.findByTestId("notice-email-include-file").props.onValueChange?.(true);
  await nTree.press("notice-email-preview-btn");
  await nTree.flush(4);
  assert.match(nTree.textContent(), /Template variable unresolved/);
  await nTree.press("notice-email-preview-btn");
  await nTree.flush(4);
  assert.ok(nTree.queryByTestId("notice-email-preview-card"));
  await nTree.press("notice-email-send-submit");
  await nTree.flush(4);
  assert.match(nTree.textContent(), /usable response|Try loading again/i);
  await nTree.press("notice-email-send-submit");
  await nTree.flush(6);
  assert.match(nTree.textContent(), /Notice email sent to gc@acme\.in/);

  // Embedded back button returns to list
  await nTree.press(nTree.findPressableByLabel(/All matter notices/i)!);
  await nTree.flush(4);
  nTree.unmount();

  // Download empty bytes error branch (with requestBytes provided)
  const emptyDlTree = renderTree(
    wrap(
      <NoticesScreen
        parity={embParity}
        initialNoticeId="n-rec-1"
        requestBytes={async () => ({
          bytes: new Uint8Array(0),
          contentType: "application/pdf",
          status: 200,
          contentRange: null,
          cacheControl: null,
        })}
        onOpenMatter={() => {}}
        capabilities={[...FULL_CAPABILITIES]}
      />,
    ),
  );
  await emptyDlTree.flush(6);
  await emptyDlTree.press("notice-download-file-btn");
  await emptyDlTree.flush(4);
  assert.match(emptyDlTree.textContent(), /usable response|Try loading again/i);
  emptyDlTree.unmount();

  // 3. IntakeScreen: error/retry, create validation/error/success, triage reject cancel & success, promote code check & error/success
  let failIntakeList = true;
  let failCreateIntake = true;
  let failPromote = true;
  let codeAvailable = false;
  const intakeItem = {
    id: "in-urg-1",
    title: "Emergency Stay Petition",
    category: "litigation",
    priority: "urgent" as const,
    status: "new" as const,
    requester_name: "Kavita Joshi",
    requester_email: "kavita@acme.in",
    business_unit: "Operations",
    description: "Urgent tribunal stay required within 48 hours",
    desired_by: "2026-12-31",
    triage_notes: "Assigned to Delhi desk",
    assigned_to_name: "Asha Sharma",
    linked_matter_id: null as string | null,
    linked_matter_code: null as string | null,
    promotable: true,
    created_at: "2026-12-20T10:00:00Z",
  };
  const intakeOpened: string[] = [];
  const intakeParity: WorkspaceParityRepository = {
    ...api.parity,
    listIntake: async () => {
      if (failIntakeList) {
        failIntakeList = false;
        throw apiError(500, "Intake queue offline");
      }
      return [intakeItem] as any;
    },
    createIntake: async () => {
      if (failCreateIntake) {
        failCreateIntake = false;
        throw apiError(422, "Intake policy blocked request");
      }
      return intakeItem as any;
    },
    updateIntake: async (_id, payload) => ({ ...intakeItem, status: payload.status }) as any,
    checkMatterCode: async (code) =>
      codeAvailable
        ? { available: true, normalised: code.toUpperCase(), reason: null, suggestion: null }
        : { available: false, normalised: code.toUpperCase(), reason: "Code already exists", suggestion: "LIT-2026-099" },
    promoteIntake: async (_id, payload) => {
      if (failPromote) {
        failPromote = false;
        throw apiError(409, "Matter code collision");
      }
      return {
        ...intakeItem,
        linked_matter_id: "mat-prom-1",
        linked_matter_code: payload.matter_code,
        promotable: false,
      } as any;
    },
  };

  const intakeBack = { current: null as (() => boolean) | null };
  const iTree = renderTree(
    wrap(
      <IntakeScreen
        parity={intakeParity}
        onOpenMatter={(m) => intakeOpened.push(m.id)}
        capabilities={[...FULL_CAPABILITIES, "intake:submit", "intake:triage", "intake:promote"]}
        backHandler={intakeBack}
      />,
    ),
  );
  await iTree.flush(6);
  assert.match(iTree.textContent(), /usable response|Try loading again/i);
  await iTree.press(iTree.findPressableByLabel(/Retry/i)!);
  await iTree.flush(6);

  // Create intake: validation -> API failure -> success
  await iTree.press(iTree.findPressableByLabel(/New request/i)!);
  await iTree.flush(4);
  await iTree.press(iTree.findPressableByLabel(/Submit intake/i)!);
  await iTree.flush(3);
  assert.match(iTree.textContent(), /Enter a title \(3\+ chars\)/i);

  const iInputs = iTree.findAllByType("TextInput");
  await iTree.changeText(
    iInputs.find((n: any) => /Brief summary/i.test(String(n.props?.placeholder ?? "")))!,
    "Vendor Dispute Review",
  );
  await iTree.changeText(
    iInputs.find((n: any) => /Name of requester/i.test(String(n.props?.placeholder ?? "")))!,
    "Vikram",
  );
  await iTree.changeText(
    iInputs.find((n: any) => /Provide background/i.test(String(n.props?.placeholder ?? "")))!,
    "Counterparty terminated supply contract without notice",
  );
  await iTree.press(iTree.findPressableByLabel(/Submit intake/i)!);
  await iTree.flush(4);
  assert.match(iTree.textContent(), /Intake policy blocked request/);
  await iTree.press(iTree.findPressableByLabel(/Submit intake/i)!);
  await iTree.flush(6);
  assert.match(iTree.textContent(), /Intake request submitted/);

  // Open detail -> reject cancel -> promote code check unavailable -> available -> promote error -> success -> open linked matter
  await iTree.press(iTree.findPressableByLabel(/Emergency Stay Petition/i)!);
  await iTree.flush(4);
  assert.match(iTree.textContent(), /Assigned to Delhi desk/);

  await iTree.press(findPressableByExactText(iTree, "Rejected")!);
  await iTree.flush(3);
  await iTree.press(iTree.findPressableByLabel(/Cancel/i)!);
  await iTree.flush(3);
  assert.equal(iTree.queryByTestId("intake-reject-confirm"), null);

  await iTree.press(iTree.findPressableByLabel(/Promote to matter/i)!);
  await iTree.flush(4);
  await iTree.press(iTree.findPressableByLabel(/Create linked matter/i)!);
  await iTree.flush(3);
  assert.match(iTree.textContent(), /Enter a valid matter code/);

  const codeInput = iTree
    .findAllByType("TextInput")
    .find((n: any) => /LIT-2026-042/i.test(String(n.props?.placeholder ?? "")))!;
  await iTree.changeText(codeInput, "LIT-2026-001");
  await new Promise((r) => setTimeout(r, 380));
  await iTree.flush(4);
  assert.match(iTree.textContent(), /Code already exists/);

  codeAvailable = true;
  await iTree.changeText(codeInput, "LIT-2026-099");
  await new Promise((r) => setTimeout(r, 380));
  await iTree.flush(4);
  assert.match(iTree.textContent(), /Matter code is available/);

  await iTree.press(iTree.findPressableByLabel(/Create linked matter/i)!);
  await iTree.flush(4);
  assert.match(iTree.textContent(), /Matter code collision/);
  await iTree.press(iTree.findPressableByLabel(/Create linked matter/i)!);
  await iTree.flush(6);
  assert.match(iTree.textContent(), /Promoted to linked matter/);

  await iTree.press(iTree.findPressableByLabel(/Open linked matter/i)!);
  assert.deepEqual(intakeOpened, ["mat-prom-1"]);
  assert.equal(intakeBack.current?.(), true);
  iTree.unmount();
});

test("WorkflowsSpacesScreens AgenticWorkflowsScreen: read-only gating, template builder validation/CRUD/error, agent launch error/success, HITL reject/approve, audio search/caption/ingest/detail", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const api = createMockMobileApi();

  const detailedRun = {
    id: "run-full-1",
    workflow_key: "litigation_brief_prep",
    workflow_name: "Litigation Brief Prep",
    status: "awaiting_approval",
    durable_dispatch_mode: "cloud_tasks",
    current_step_id: "partner_review_gate",
    matter_id: TEST_MATTER_ID,
    approval_note: "Checked precedent citations",
    final_output_markdown: "## Brief Ready\nAll grounds verified.",
    started_at: "2026-12-20T08:00:00Z",
    created_at: "2026-12-20T08:00:00Z",
    updated_at: "2026-12-20T08:05:00Z",
    step_results: [
      {
        step_id: "step_1",
        title: "Read Pleadings",
        node_type: "extract",
        status: "completed",
        executed_at: "2026-12-20T08:01:00Z",
        summary: "Extracted 12 claims",
      },
    ],
  };

  const sampleTranscript = {
    id: "tr-1",
    title: "Delhi HC Interim Hearing",
    recording_kind: "court_hearing" as const,
    language_code: "en-IN" as const,
    matter_id: TEST_MATTER_ID,
    full_transcript_text: "[00:01] Counsel: The contract was never terminated.",
    summary_markdown: "Court directed status quo.",
    created_at: "2026-12-21T10:00:00Z",
    segments: [
      {
        segment_index: 0,
        timestamp_label: "00:01",
        speaker: "Counsel",
        text: "The contract was never terminated.",
      },
    ],
    contradictions: [
      {
        contradiction_id: "c-1",
        timestamp_label: "00:01",
        speaker: "Counsel",
        severity: "high",
        oral_statement: "Never terminated",
        pleading_excerpt: "Termination letter dated 12 Nov",
        explanation: "Direct conflict with written statement para 4.",
      },
    ],
  };

  let failTemplateCreate = true;
  let failStartRun = true;
  let audioSearchMode: "fail" | "empty" | "hits" = "fail";
  let failIngest = true;
  const openedMatters: string[] = [];

  const wfRepo: WorkflowsSpacesAdminRepository = {
    ...api.workflowsAdmin,
    workflowTemplates: async () => [],
    workflowRuns: async () => [detailedRun as any],
    workflowRunDetail: async () => detailedRun as any,
    createWorkflowTemplate: async (payload) => {
      if (failTemplateCreate) {
        failTemplateCreate = false;
        throw apiError(422, "Template name already exists");
      }
      return { id: "tpl-created-1", ...payload, created_at: "2026-12-22T00:00:00Z" } as any;
    },
    startWorkflowRun: async () => {
      if (failStartRun) {
        failStartRun = false;
        throw apiError(503, "Workflow dispatcher unavailable");
      }
      return detailedRun as any;
    },
    decideWorkflowRun: async (_id, approved) => ({
      ...detailedRun,
      status: approved ? "completed" : "rejected",
    }) as any,
    audioTranscripts: async () => [sampleTranscript as any],
    searchAudioTranscripts: async (q) => {
      if (audioSearchMode === "fail") {
        audioSearchMode = "empty";
        throw apiError(500, "Audio index offline");
      }
      if (audioSearchMode === "empty") {
        audioSearchMode = "hits";
        return { query: q, total_hits: 0, hits: [] } as any;
      }
      return {
        query: q,
        total_hits: 1,
        hits: [
          {
            transcript_id: "tr-1",
            segment_index: 0,
            title: "Delhi HC Interim Hearing",
            language_code: "en-IN",
            timestamp_label: "00:01",
            speaker: "Counsel",
            matched_text: "The contract was never terminated.",
          },
        ],
      } as any;
    },
    ingestAudioTranscript: async () => {
      if (failIngest) {
        failIngest = false;
        throw apiError(422, "Unsupported transcript format");
      }
      return { ...sampleTranscript, id: "tr-2", segments: [] } as any;
    },
  };

  // 1. Read-only user cannot create templates or approve HITL
  const roTree = renderTree(
    wrap(
      <AgenticWorkflowsScreen
        repo={wfRepo}
        repository={api.repository}
        capabilities={[]}
        initialWorkflowId="run-full-1"
      />,
    ),
  );
  await roTree.flush(8);
  assert.equal(roTree.queryByTestId("wf-hitl-approve"), null);
  assert.equal(roTree.queryByTestId("wf-hitl-reject"), null);
  roTree.unmount();

  // 2. Full writable workflow lifecycle
  const backRef = { current: null as (() => boolean) | null };
  const tree = renderTree(
    wrap(
      <AgenticWorkflowsScreen
        repo={wfRepo}
        repository={api.repository}
        capabilities={[...FULL_CAPABILITIES, "workflows:approve"]}
        onOpenMatter={(id) => openedMatters.push(id)}
        backHandler={backRef}
      />,
    ),
  );
  await tree.flush(8);

  // Builder: validation -> add step -> toggle dep -> remove step -> API error -> success
  await tree.press("wf-create-template-open");
  await tree.flush(4);
  await tree.press("wf-builder-save");
  await tree.flush(3);
  assert.match(tree.textContent(), /name|description|character/i);

  await tree.changeText("wf-builder-name", "M&A Redline Audit");
  await tree.changeText("wf-builder-desc", "Audits indemnity caps and requires partner approval.");
  await tree.press("wf-builder-add-step");
  await tree.flush(3);
  const depChip = tree.queryByTestId("wf-dep-step_3-step_2");
  if (depChip) await tree.press(depChip);
  const removeBtns = tree.findAll(
    (n: any) => typeof n.props?.onPress === "function" && tree.textContent(n).trim() === "Remove",
  );
  if (removeBtns.length > 0) await tree.press(removeBtns[removeBtns.length - 1]);
  await tree.flush(3);

  await tree.press("wf-builder-save");
  await tree.flush(4);
  assert.match(tree.textContent(), /Template name already exists/);
  await tree.press("wf-builder-save");
  await tree.flush(6);
  assert.match(tree.textContent(), /Saved workflow "M&A Redline Audit"/);

  // Launch built-in agent: error then success -> lands on run detail
  const launchBtn = tree.findAll((n: any) =>
    String(n.props?.testID ?? "").startsWith("launch-agent-"),
  )[0];
  assert.ok(launchBtn);
  await tree.press(launchBtn);
  await tree.flush(4);
  await tree.press("wf-launch-submit");
  await tree.flush(4);
  assert.match(tree.textContent(), /usable response|Try loading again/i);
  await tree.press("wf-launch-submit");
  await tree.flush(8);

  // Run detail: step_results, approval_note, final_output_markdown, Open Matter, HITL Reject cancel & confirm
  assert.match(tree.textContent(), /Extracted 12 claims/);
  assert.match(tree.textContent(), /Checked precedent citations/);
  assert.match(tree.textContent(), /Brief Ready/);
  await tree.press(tree.findPressableByLabel(/Open Matter/i)!);
  assert.deepEqual(openedMatters, [TEST_MATTER_ID]);

  await tree.press("wf-hitl-reject");
  await tree.flush(4);
  await tree.press(tree.findPressableByLabel(/Cancel/i)!);
  await tree.flush(3);
  await tree.press("wf-hitl-reject");
  await tree.flush(4);
  const rejectConfirmBtns = tree.findAll(
    (n: any) => typeof n.props?.onPress === "function" && /Reject & Halt/i.test(tree.textContent(n)),
  );
  await tree.press(rejectConfirmBtns[rejectConfirmBtns.length - 1]);
  await tree.flush(6);
  assert.match(tree.textContent(), /Workflow run rejected and halted/);

  // Approve HITL success path
  await tree.press("wf-hitl-approve");
  await tree.flush(4);
  const approveBtns = tree.findAll(
    (n: any) => typeof n.props?.onPress === "function" && /Approve & Resume/i.test(tree.textContent(n)),
  );
  await tree.press(approveBtns[approveBtns.length - 1]);
  await tree.flush(6);
  assert.match(tree.textContent(), /Partner approval recorded/);

  // Back to runs list & search non-matching query
  assert.equal(backRef.current?.(), true);
  await tree.flush(4);
  await tree.changeText("wf-runs-search", "zzz-nonexistent");
  await new Promise((r) => setTimeout(r, 270));
  await tree.flush(4);
  assert.match(tree.textContent(), /No matching workflow runs/);

  // Audio tab: search error -> empty hits -> hits -> open transcript detail -> ingest caption file & error/success
  await tree.press(tree.findPressableByLabel(/Audio Transcripts/i)!);
  await tree.flush(6);

  await tree.changeText("wf-audio-search", "terminated");
  const audioSearchInput = tree.findByTestId("wf-audio-search");
  audioSearchInput.props.onSubmitEditing?.();
  await tree.flush(4);
  assert.match(tree.textContent(), /usable response|Try loading again/i);

  audioSearchInput.props.onSubmitEditing?.();
  await tree.flush(4);
  assert.match(tree.textContent(), /No matching quotes/);

  audioSearchInput.props.onSubmitEditing?.();
  await tree.flush(4);
  assert.match(tree.textContent(), /Timestamp Hits for "terminated"/);

  // Open transcript detail & back via backHandler
  await tree.press("wf-transcript-tr-1");
  await tree.flush(4);
  assert.match(tree.textContent(), /Direct conflict with written statement para 4/);
  assert.match(tree.textContent(), /Court directed status quo/);
  assert.equal(backRef.current?.(), true);
  await tree.flush(4);

  // Ingest modal: validation -> pick .vtt file -> API failure -> success (opens empty-segments transcript detail)
  await tree.press("audio-ingest-open");
  await tree.flush(4);
  await tree.press("audio-ingest-submit");
  await tree.flush(3);
  assert.match(tree.textContent(), /Enter a title and transcript/i);

  const vttUri = "file:///storage/emulated/0/Download/hearing_day1.vtt";
  const vttBytes = new TextEncoder().encode("WEBVTT\n\n00:00.000 --> 00:05.000\nJudge: Matter adjourned.");
  rnMockControls.seedFile(vttUri, vttBytes);
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: vttUri, name: "hearing_day1.vtt", size: vttBytes.length, mimeType: "text/vtt" }],
  };
  await tree.press("audio-pick-caption-file");
  await tree.flush(6);
  assert.match(tree.textContent(), /Loaded hearing_day1\.vtt/);

  await tree.press("audio-ingest-submit");
  await tree.flush(4);
  assert.match(tree.textContent(), /usable response|Try loading again/i);
  await tree.press("audio-ingest-submit");
  await tree.flush(6);
  assert.match(tree.textContent(), /Transcript diarized & audited/);
  tree.unmount();
});

test("WorkflowsSpacesScreens SharedSpacesScreen: create validation/participants/errors, share item validation/pickers/local file, comment counter-redline, Ask AI disabled/error/citations, GC Panel", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const api = createMockMobileApi();

  const spaceWithItems = {
    id: "sp-rich",
    name: "Series B SPA Room",
    description: "Negotiation room",
    status: "active",
    matter_id: TEST_MATTER_ID,
    matter_title: "Series B Deal",
    matter_code: "MAT-SB",
    client_id: "cl-1",
    client_name: "Acme Corp",
    vault_id: "vault-1",
    vault_name: "Series B Vault",
    allow_client_uploads: true,
    allow_shared_ai_qa: true,
    require_portal_mfa: true,
    participants: [
      {
        full_name: "Meera Nair",
        email: "gc@acme.in",
        organization: "Acme Corp",
        side: "client" as const,
      },
    ],
    items: [
      {
        item_id: "it-1",
        item_type: "clause_redline" as const,
        title: "Clause 12 Liability Cap",
        clause_ref: "Section 12.2",
        status: "pending_review",
        content_text: "Liability capped at 100% of fees.",
        shared_by_name: "Priya Sharma",
        shared_by_side: "firm" as const,
        turnaround_due_on: "2026-12-30",
        comments: [
          {
            comment_id: "cm-1",
            author_name: "Meera Nair",
            author_side: "client" as const,
            stance: "counter_redline" as const,
            body: "Request lower cap.",
            proposed_redline_text: "Liability capped at 50% of fees.",
            created_at: "2026-12-21T10:00:00Z",
          },
        ],
      },
    ],
    shared_item_count: 1,
    comment_count: 1,
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-20T10:00:00Z",
  };
  const spaceNoAi = {
    ...spaceWithItems,
    id: "sp-no-ai",
    name: "Air-Gapped Room",
    allow_shared_ai_qa: false,
    items: [],
  };

  let failCreateSpace = true;
  let failAddItem = true;
  let failComment = true;
  let failAsk = true;
  const openedMatters: string[] = [];

  const spacesRepo: WorkflowsSpacesAdminRepository = {
    ...api.workflowsAdmin,
    sharedSpaces: async () => ({ spaces: [spaceWithItems, spaceNoAi], total: 2 }) as any,
    sharedSpaceDetail: async (id) =>
      (id === "sp-no-ai" ? spaceNoAi : spaceWithItems) as any,
    createSharedSpace: async (payload) => {
      if (failCreateSpace) {
        failCreateSpace = false;
        throw apiError(409, "Space slug already taken");
      }
      return { ...spaceWithItems, id: "sp-created", name: payload.name } as any;
    },
    addSharedSpaceItem: async () => {
      if (failAddItem) {
        failAddItem = false;
        throw apiError(403, "Shared item rejected by policy");
      }
      return spaceWithItems.items[0] as any;
    },
    addSharedSpaceComment: async () => {
      if (failComment) {
        failComment = false;
        throw apiError(0, "Network offline");
      }
      return spaceWithItems.items[0].comments[0] as any;
    },
    askSharedSpace: async () => {
      if (failAsk) {
        failAsk = false;
        throw apiError(503, "Space AI engine busy");
      }
      return {
        answer: "Parties proposed a 50% fee cap in Clause 12.",
        excluded_internal_notes: true,
        shared_items_evaluated: 1,
        citations: [
          {
            item_id: "it-1",
            citation_label: "[1]",
            title: "Clause 12 Liability Cap",
            excerpt: "Liability capped at 50% of fees.",
          },
        ],
      } as any;
    },
    gcPanelDashboard: async () => ({
      active_shared_spaces_count: 2,
      outside_counsel_firms_count: 3,
      on_track_sla_pct: 78,
      overdue_deliverables_count: 1,
      avg_redline_turnaround_hours: 14.5,
      spend_summary: {
        total_billed_minor: 1500000,
        total_budget_minor: 5000000,
        total_approved_minor: 1200000,
        utilization_pct: 30.0,
      },
      pending_deliverables: [
        {
          space_id: "sp-rich",
          space_name: "Series B SPA Room",
          item_id: "it-1",
          item_type: "clause_redline",
          title: "Clause 12 Liability Cap",
          status: "pending_review",
          is_overdue: true,
          turnaround_due_on: "2026-12-20",
        },
      ],
      firms: [
        {
          counsel_id: "oc-1",
          firm_name: "Khaitan Chambers",
          panel_status: "active",
          firm_city: "Mumbai",
          active_assignments: 2,
          billed_minor: 500000,
          budget_minor: 2000000,
        },
      ],
    }) as any,
  };

  // 1. Read-only capabilities hide create button & empty spaces state
  const roTree = renderTree(
    wrap(
      <SharedSpacesScreen
        repo={{ ...spacesRepo, sharedSpaces: async () => ({ spaces: [], total: 0 }) as any }}
        capabilities={[]}
      />,
    ),
  );
  await roTree.flush(6);
  assert.equal(roTree.queryByTestId("create-shared-space-open"), null);
  assert.match(roTree.textContent(), /No shared client spaces/);
  roTree.unmount();

  // 2. Full writable SharedSpacesScreen
  const backRef = { current: null as (() => boolean) | null };
  const tree = renderTree(
    wrap(
      <SharedSpacesScreen
        repo={spacesRepo}
        repository={api.repository}
        parity={api.parity}
        legalIntel={api.legalIntel}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenMatter={(id) => openedMatters.push(id)}
        backHandler={backRef}
      />,
    ),
  );
  await tree.flush(8);

  // Create Space modal: name validation, participant validation/duplicate/remove, switches, API error -> success
  await tree.press("create-shared-space-open");
  await tree.flush(4);
  await tree.press("space-create-submit");
  await tree.flush(3);
  assert.match(tree.textContent(), /Space name must be at least 2 characters/);

  // Invalid participant email -> error
  await tree.changeText("space-part-name", "Meera");
  await tree.changeText("space-part-email", "not-an-email");
  await tree.press("space-part-add");
  await tree.flush(2);
  assert.match(tree.textContent(), /valid email address/);

  // Valid participant -> duplicate check -> remove
  await tree.changeText("space-part-email", "meera@acme.in");
  await tree.changeText("space-part-org", "Acme");
  await tree.press("space-part-add");
  await tree.flush(2);
  await tree.changeText("space-part-name", "Meera 2");
  await tree.changeText("space-part-email", "meera@acme.in");
  await tree.press("space-part-add");
  await tree.flush(2);
  assert.match(tree.textContent(), /already in the invite list/);
  await tree.press("space-part-remove-meera@acme.in");
  await tree.flush(2);

  // Toggle Switches
  for (const sw of tree.findAllByType("Switch")) {
    sw.props.onValueChange?.(!sw.props.value);
  }
  await tree.changeText("space-create-name", "Series C Room");
  await tree.press("space-create-submit");
  await tree.flush(4);
  assert.match(tree.textContent(), /usable response|Try loading again/i);
  await tree.press("space-create-submit");
  await tree.flush(6);
  assert.match(tree.textContent(), /Portal MFA/);
  await tree.press(tree.findPressableByLabel(/Open Matter/i)!);
  assert.deepEqual(openedMatters, [TEST_MATTER_ID]);

  // Share Item modal: blank title -> review snapshot missing content -> empty local file -> valid local file -> API error -> success
  await tree.press("space-add-item");
  await tree.flush(4);
  await tree.press("space-share-submit");
  await tree.flush(3);
  assert.match(tree.textContent(), /Enter a title for the shared item/);

  await tree.changeText("space-share-title", "Diligence Snapshot");
  await tree.press(tree.findPressableByLabel(/Review Snapshot/i)!);
  await tree.flush(2);
  await tree.press("space-share-submit");
  await tree.flush(3);
  assert.match(tree.textContent(), /Select a Vault Review Table or enter snapshot content/);

  await tree.press(findPressableByExactText(tree, "Document")!);
  await tree.flush(2);
  // Empty local text file error
  const emptyTxtUri = "file:///storage/emulated/0/Download/empty.txt";
  rnMockControls.seedFile(emptyTxtUri, new TextEncoder().encode("   "));
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: emptyTxtUri, name: "empty.txt", size: 3, mimeType: "text/plain" }],
  };
  await tree.press("space-share-pick-file");
  await tree.flush(4);
  assert.match(tree.textContent(), /no readable text/);

  // Valid local text file
  const goodTxtUri = "file:///storage/emulated/0/Download/term_sheet.txt";
  const goodTxtBytes = new TextEncoder().encode("Indemnity cap is 12 months fees.");
  rnMockControls.seedFile(goodTxtUri, goodTxtBytes);
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: goodTxtUri, name: "term_sheet.txt", size: goodTxtBytes.length, mimeType: "text/plain" }],
  };
  await tree.press("space-share-pick-file");
  await tree.flush(4);
  assert.match(tree.textContent(), /Loaded term_sheet\.txt/);

  await tree.press("space-share-submit");
  await tree.flush(4);
  assert.match(tree.textContent(), /Access may have changed/i);
  await tree.press("space-share-submit");
  await tree.flush(6);
  assert.match(tree.textContent(), /Shared into client space/);

  // Comment & Counter-Redline modal: validation -> error -> success
  await tree.press(tree.findPressableByLabel(/Respond \/ Redline/i)!);
  await tree.flush(4);
  await tree.press(tree.findPressableByLabel(/Post Response/i)!);
  await tree.flush(3);
  assert.match(tree.textContent(), /Enter your comment or redline rationale/);

  await tree.press(findPressableByExactText(tree, "Counter-Redline")!);
  await tree.flush(2);
  const cInputs = tree.findAllByType("TextInput");
  await tree.changeText(
    cInputs.find((n: any) => /State position/i.test(String(n.props?.placeholder ?? "")))!,
    "Accept 75% cap compromise",
  );
  await tree.changeText(
    cInputs.find((n: any) => /exact proposed replacement/i.test(String(n.props?.placeholder ?? "")))!,
    "Liability capped at 75% of annual fees.",
  );
  await tree.press(tree.findPressableByLabel(/Post Response/i)!);
  await tree.flush(4);
  assert.match(tree.textContent(), /Check your connection/i);
  await tree.press(tree.findPressableByLabel(/Post Response/i)!);
  await tree.flush(6);
  assert.match(tree.textContent(), /Response posted to shared thread/);

  // Ask Space AI tab: error -> success with citations
  await tree.press(findPressableByExactText(tree, "Ask Space AI")!);
  await tree.flush(4);
  const askInput = tree
    .findAllByType("TextInput")
    .find((n: any) => /indemnity cap/i.test(String(n.props?.placeholder ?? "")))!;
  await tree.changeText(askInput, "What cap did parties propose?");
  await tree.press("space-ask-submit");
  await tree.flush(4);
  assert.match(tree.textContent(), /usable response|Try loading again/i);
  await tree.press("space-ask-submit");
  await tree.flush(6);
  assert.match(tree.textContent(), /Isolated · Internal Notes Excluded/);
  assert.match(tree.textContent(), /Parties proposed a 50% fee cap/);

  // Back to list -> check Air-Gapped space AI disabled banner
  assert.equal(backRef.current?.(), true);
  await tree.flush(6);
  await tree.press("shared-space-sp-no-ai");
  await tree.flush(6);
  await tree.press(findPressableByExactText(tree, "Ask Space AI")!);
  await tree.flush(4);
  assert.match(tree.textContent(), /Shared AI Q&A is disabled for this space/);

  // Back to list -> GC Panel tab -> drill into overdue deliverable
  assert.equal(backRef.current?.(), true);
  await tree.flush(6);
  await tree.press(findPressableByExactText(tree, "GC Panel")!);
  await tree.flush(6);
  assert.match(tree.textContent(), /Khaitan Chambers/);
  await tree.press(tree.findPressableByLabel(/Clause 12 Liability Cap/i)!);
  await tree.flush(6);
  assert.match(tree.textContent(), /Series B SPA Room/);
  tree.unmount();
});

test("ContractsIpScreen ContractsHubScreen & IpSuiteScreen: list/create/docs/redline/clauses/obligations/playbook errors & IP all 5 tabs + patent/watch review sheets", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const api = createMockMobileApi();
  const baseWs = await api.contractsIp.contractWorkspace("con-1");

  const richWs = {
    ...baseWs,
    contract: {
      ...baseWs.contract,
      total_value_minor: 2500000,
      currency: "INR",
      auto_renewal: true,
      summary: "Annual cloud hosting agreement",
    },
    attachments: [
      {
        id: "att-docx-1",
        original_filename: "Counterparty-Redline.docx",
        content_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        attachment_role: "redline" as const,
        document_date: "2026-12-05",
        notes: "V2 edits",
        uploaded_by_name: "Priya",
        processing_status: "failed",
        latest_job_status: "failed",
        extraction_error: "OCR timeout",
        created_at: "2026-12-05T00:00:00Z",
      },
      {
        id: "att-idx-2",
        original_filename: "Signed-Schedule.pdf",
        content_type: "application/pdf",
        attachment_role: "amendment" as const,
        document_date: null,
        notes: null,
        uploaded_by_name: "Priya",
        processing_status: "indexed",
        latest_job_status: "completed",
        extraction_error: null,
        created_at: "2026-12-06T00:00:00Z",
      },
    ],
    clauses: [
      {
        id: "cl-1",
        title: "Uncapped Indemnity",
        clause_type: "indemnity",
        risk_level: "high",
        clause_text: "Vendor indemnifies without monetary limit.",
      },
    ],
    obligations: [
      {
        id: "ob-1",
        title: "Deliver SOC2 Report",
        description: "Annual compliance report",
        due_on: "2027-01-15",
        priority: "high",
        status: "pending",
      },
    ],
    term_suggestions: [
      {
        id: "ts-acc-1",
        status: "suggested",
        source_attachment_name: "Signed-Schedule.pdf",
        suggested_effective_on: "2026-01-01",
        suggested_expires_on: "2027-01-01",
        suggested_renewal_on: "2026-12-01",
        suggested_duration_months: 12,
        updated_at: "2026-12-06T00:00:00Z",
      },
    ],
    playbook_rules: [],
    playbook_hits: [],
  };

  let failContractsList = true;
  let failCreateContract = true;
  let failUploadAtt = true;
  let failEditAtt = true;
  let failReplaceAtt = true;
  let redlineMode: "fail" | "empty" | "changes" = "fail";
  let failCreateObl = true;
  let failComparePb = true;

  const conRepo: ContractsIpOpsRepository = {
    ...api.contractsIp,
    listContracts: async (_q, cursor) => {
      if (cursor) throw apiError(500, "Contracts page failed");
      if (failContractsList) {
        failContractsList = false;
        throw apiError(500, "Contracts service offline");
      }
      return { contracts: [richWs.contract], next_cursor: "c-2" } as any;
    },
    createContract: async (payload) => {
      if (failCreateContract) {
        failCreateContract = false;
        throw apiError(409, "Contract code already exists");
      }
      return { ...richWs.contract, id: "con-created", ...payload } as any;
    },
    contractWorkspace: async () => richWs as any,
    uploadContractAttachment: async () => {
      if (failUploadAtt) {
        failUploadAtt = false;
        throw apiError(422, "File exceeds contract limit");
      }
      return { ok: true } as any;
    },
    updateContractAttachmentMetadata: async () => {
      if (failEditAtt) {
        failEditAtt = false;
        throw apiError(422, "Invalid attachment metadata");
      }
      return { ok: true } as any;
    },
    replaceContractAttachment: async () => {
      if (failReplaceAtt) {
        failReplaceAtt = false;
        throw apiError(422, "Replace upload failed");
      }
      return { ok: true } as any;
    },
    retryContractAttachment: async () => ({ ok: true }) as any,
    reindexContractAttachment: async () => ({ ok: true }) as any,
    getContractAttachmentRedline: async () => {
      if (redlineMode === "fail") {
        redlineMode = "empty";
        throw apiError(422, "Corrupt docx xml");
      }
      if (redlineMode === "empty") {
        redlineMode = "changes";
        return { insertion_count: 0, deletion_count: 0, move_count: 0, changes: [] } as any;
      }
      return {
        insertion_count: 1,
        deletion_count: 1,
        move_count: 1,
        changes: [
          { index: 0, paragraph_index: 2, kind: "insertion", author: "Counsel A", text: "12 months" },
          { index: 1, paragraph_index: 3, kind: "deletion", author: "Counsel B", text: "unlimited" },
          { index: 2, paragraph_index: 4, kind: "move", author: null, text: "Moved clause" },
        ],
      } as any;
    },
    downloadContractAttachment: async () => ({
      bytes: new Uint8Array(0),
      contentType: "application/pdf",
      status: 200,
      contentRange: null,
      cacheControl: null,
    }),
    extractContractClauses: async () => ({ ok: true }) as any,
    extractContractObligations: async () => ({ ok: true }) as any,
    createContractObligation: async () => {
      if (failCreateObl) {
        failCreateObl = false;
        throw apiError(422, "Obligation duplicate");
      }
      return { ok: true } as any;
    },
    updateContractObligationStatus: async () => ({ ok: true }) as any,
    decideContractTerm: async () => ({ ok: true }) as any,
    installDefaultPlaybook: async () => ({ ok: true }) as any,
    compareContractPlaybook: async () => {
      if (failComparePb) {
        failComparePb = false;
        throw apiError(503, "Playbook AI temporarily unavailable");
      }
      return {
        provider: "gemini",
        model: "gemini-2.5-pro",
        findings: [
          { rule_id: "r1", rule_name: "Governing Law", clause_type: "governing_law", severity: "low", status: "matched", detail: "Indian law", expected_position: "India" },
          { rule_id: "r2", rule_name: "Data Breach Notice", clause_type: "security", severity: "high", status: "missing", detail: "Absent", expected_position: "72h notice" },
        ],
      } as any;
    },
  };

  const cBack = { current: null as (() => boolean) | null };
  const cTree = renderTree(
    wrap(
      <ContractsHubScreen
        repo={conRepo}
        capabilities={[...FULL_CAPABILITIES, "contracts:edit", "documents:upload", "documents:manage", "ai:generate"]}
        backHandler={cBack}
      />,
    ),
  );
  await cTree.flush(6);
  assert.match(cTree.textContent(), /usable response|Try loading again/i);
  await cTree.press(cTree.findPressableByLabel(/Retry/i)!);
  await cTree.flush(6);

  // Load-more error toast
  await cTree.press("contracts-load-more");
  await cTree.flush(4);
  assert.match(cTree.textContent(), /usable response|Try loading again/i);

  // Create contract: blank validation -> API error -> success -> opens detail
  await cTree.press(cTree.findPressableByLabel(/New contract/i)!);
  await cTree.flush(4);
  await cTree.press(cTree.findPressableByLabel(/Create contract/i)!);
  await cTree.flush(3);
  assert.match(cTree.textContent(), /Enter both a contract title and contract code/);
  const cInputs = cTree.findAllByType("TextInput");
  await cTree.changeText(
    cInputs.find((n: any) => /Cloud Vendor MSA/i.test(String(n.props?.placeholder ?? "")))!,
    "Cloud SaaS MSA",
  );
  await cTree.changeText(
    cInputs.find((n: any) => /CON-2026-014/i.test(String(n.props?.placeholder ?? "")))!,
    "CON-2026-099",
  );
  await cTree.press(cTree.findPressableByLabel(/Create contract/i)!);
  await cTree.flush(4);
  assert.match(cTree.textContent(), /Contract code already exists/);
  await cTree.press(cTree.findPressableByLabel(/Create contract/i)!);
  await cTree.flush(8);

  // Documents tab: download without requestBytes, upload error/success, edit meta error/success, replace error/success, retry, reindex, redline error/empty/changes
  await cTree.press("contract-tab-documents");
  await cTree.flush(4);
  assert.match(cTree.textContent(), /OCR timeout/);

  await cTree.press("contract-doc-download-att-docx-1");
  await cTree.flush(3);
  assert.match(cTree.textContent(), /active binary session transport/i);

  const docxUri = "file:///storage/emulated/0/Download/msa.docx";
  const docxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);
  rnMockControls.seedFile(docxUri, docxBytes);
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: docxUri, name: "msa.docx", size: docxBytes.length, mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }],
  };
  await cTree.press("contract-upload-doc-btn");
  await cTree.flush(3);
  await cTree.press("contract-upload-doc-pick");
  await cTree.flush(4);
  assert.match(cTree.textContent(), /File exceeds contract limit/);
  await cTree.press("contract-upload-doc-pick");
  await cTree.flush(4);
  assert.match(cTree.textContent(), /Uploaded msa\.docx to contract/);

  await cTree.press("contract-doc-meta-att-docx-1");
  await cTree.flush(3);
  await cTree.press("contract-doc-meta-save");
  await cTree.flush(4);
  assert.match(cTree.textContent(), /Invalid attachment metadata/);
  await cTree.press("contract-doc-meta-save");
  await cTree.flush(4);
  assert.match(cTree.textContent(), /Document metadata updated/);

  await cTree.press("contract-doc-replace-att-docx-1");
  await cTree.flush(4);
  assert.match(cTree.textContent(), /Replace upload failed/);
  await cTree.press("contract-doc-replace-att-docx-1");
  await cTree.flush(4);
  assert.match(cTree.textContent(), /Replaced Counterparty-Redline\.docx/);

  await cTree.press("contract-doc-retry-att-docx-1");
  await cTree.flush(4);
  await cTree.press("contract-doc-reindex-att-idx-2");
  await cTree.flush(4);

  // Redline diff modal: error -> empty -> insertion/deletion/move
  await cTree.press("contract-doc-redline-att-docx-1");
  await cTree.flush(4);
  assert.match(cTree.textContent(), /Corrupt docx xml/);
  await cTree.press(cTree.findPressableByLabel(/Close/i)!);
  await cTree.flush(2);
  await cTree.press("contract-doc-redline-att-docx-1");
  await cTree.flush(4);
  assert.match(cTree.textContent(), /No tracked changes found/);
  await cTree.press(cTree.findPressableByLabel(/Close/i)!);
  await cTree.flush(2);
  await cTree.press("contract-doc-redline-att-docx-1");
  await cTree.flush(4);
  assert.match(cTree.textContent(), /Moved clause/);
  await cTree.press(cTree.findPressableByLabel(/Close/i)!);
  await cTree.flush(2);

  // Clauses, Obligations, Terms, Playbook tabs
  await cTree.press(cTree.findPressableByLabel(/Clauses/i)!);
  await cTree.flush(3);
  await cTree.press("contract-extract-clauses-btn");
  await cTree.flush(4);

  await cTree.press(cTree.findPressableByLabel(/Obligations/i)!);
  await cTree.flush(3);
  await cTree.press(cTree.findPressableByLabel(/Add obligation/i)!);
  await cTree.flush(3);
  const oblInput = cTree
    .findAllByType("TextInput")
    .find((n: any) => /insurance certificate/i.test(String(n.props?.placeholder ?? "")))!;
  await cTree.changeText(oblInput, "Annual Insurance Proof");
  await cTree.press(cTree.findPressableByLabel(/Save obligation/i)!);
  await cTree.flush(4);
  assert.match(cTree.textContent(), /Obligation duplicate/);
  await cTree.press(cTree.findPressableByLabel(/Save obligation/i)!);
  await cTree.flush(4);
  await cTree.press(cTree.findPressableByLabel(/Mark completed/i)!);
  await cTree.flush(4);
  await cTree.press("contract-extract-obligations-btn");
  await cTree.flush(4);

  await cTree.press(cTree.findPressableByLabel(/Terms/i)!);
  await cTree.flush(3);
  await cTree.press(findPressableByExactText(cTree, "Accept")!);
  await cTree.flush(4);

  await cTree.press(cTree.findPressableByLabel(/Playbook/i)!);
  await cTree.flush(3);
  await cTree.press(cTree.findPressableByLabel(/Install default playbook/i)!);
  await cTree.flush(4);
  await cTree.press("contract-compare-playbook-btn");
  await cTree.flush(4);
  assert.match(cTree.textContent(), /usable response|Try loading again/i);
  await cTree.press("contract-compare-playbook-btn");
  await cTree.flush(4);
  assert.match(cTree.textContent(), /Data Breach Notice/);

  assert.equal(cBack.current?.(), true);
  cTree.unmount();

  // IpSuiteScreen: all 5 tabs, error/retry, stale docket queues, patent detail sheet, watch review sheet & errors
  let failPortfolio = true;
  let failRenewals = true;
  let failDocket = true;
  let failPatents = true;
  let failWatch = true;
  let failWatchDecide = true;
  const openedIpDockets: string[] = [];

  const watchHit = {
    id: "wh-1",
    version: 1,
    candidate_mark: "AKME CLOUD",
    compared_mark: "ACME CLOUD",
    profile_name: "ACME Watch",
    applicant_name: "Rival Tech Pvt Ltd",
    application_number: "654321",
    candidate_classes: [9, 42],
    journal_number: "2180",
    published_on: "2026-12-15",
    similarity_score: 0.89,
    similarity_reasons: ["Phonetic similarity", "Class 42 overlap"],
    disposition: "new",
    disposition_reason: null,
    stale_source_alert: true,
    source_status: "available",
    source_url: "https://ipindia.gov.in/journal/2180",
    advisory_notice: null,
  };
  const patentFam = {
    id: "pat-1",
    title: "Distributed Legal Indexing Pipeline",
    lifecycle_status: "active",
    disclosure_date: "2025-05-01",
    disclosure_narrative: "Method for deterministic statutory citation verification.",
    docket_id: "dk-pat-1",
  };

  const ipRepo: ContractsIpOpsRepository = {
    ...api.contractsIp,
    ipPortfolio: async (_q, cursor) => {
      if (cursor) throw apiError(500, "Portfolio page failed");
      if (failPortfolio) {
        failPortfolio = false;
        throw apiError(500, "IP portfolio offline");
      }
      return {
        rows: [
          {
            docket_id: "dk-pat-1",
            application_id: "app-pat-1",
            mark_name: "ACME CLOUD",
            application_number: "900001",
            application_numbers: ["900001"],
            nice_classes: [42],
            jurisdiction: "IN",
            office: "Delhi",
            filing_phase: "examination",
            docket_status: "active",
            registry_sync_state: "stale",
            proprietor_name: "Acme Ltd",
            proprietors: ["Acme Ltd"],
            client_name: "Acme Ltd",
            responsible_lawyer: "Priya",
            application_date: "2025-01-01",
            renewal_due_date: "2035-01-01",
            record_complete: false,
            incomplete_reasons: ["missing_poa"],
            open_deadline_count: 2,
            unconfirmed_deadline_count: 1,
            overdue_deadline_count: 1,
          },
        ],
        total: 2,
        next_cursor: "ip-2",
        counts: { total: 2, overdue_records: 1, unconfirmed_deadline_records: 1, incomplete_records: 1 },
      } as any;
    },
    ipRenewals: async () => {
      if (failRenewals) {
        failRenewals = false;
        throw apiError(500, "Renewals unavailable");
      }
      return {
        counts: { total: 1, due: 0, action_required: 1, overdue: 1 },
        items: [
          {
            id: "ren-ov-1",
            docket_id: "dk-pat-1",
            title: "ACME CLOUD Renewal",
            primary_identifier: "TM-900001",
            state: "overdue",
            calendar_phase: "overdue",
            renewal_due_on: "2026-11-01",
            grace_deadline_on: "2027-05-01",
            action_required: true,
            action_required_code: "file_tm_r",
            state_reconciliation_required: true,
          },
        ],
      } as any;
    },
    ipDailyDocket: async () => {
      if (failDocket) {
        failDocket = false;
        throw apiError(500, "Daily docket offline");
      }
      return {
        generated_at: "2026-12-30T06:00:00Z",
        counts_are_complete: false,
        stale_sources: ["tm_registry"],
        escalations: [],
        queues: [
          {
            membership_id: "m-1",
            label: "Asha Sharma",
            active: true,
            capacity_state: "unavailable",
            assigned_count: null,
            critical_count: null,
            unacknowledged_count: 0,
          },
          {
            membership_id: "m-2",
            label: "Former Counsel",
            active: false,
            capacity_state: "available",
            assigned_count: 2,
            critical_count: 1,
            unacknowledged_count: 1,
          },
        ],
      } as any;
    },
    ipPatentFamilies: async (_q, _scope, cursor) => {
      if (cursor) throw apiError(500, "Patents pagination failed");
      if (failPatents) {
        failPatents = false;
        throw apiError(500, "Patents offline");
      }
      return { families: [patentFam], next_cursor: "pat-2" } as any;
    },
    ipWatchWorkspace: async (cursor) => {
      if (cursor) throw apiError(500, "Watch pagination failed");
      if (failWatch) {
        failWatch = false;
        throw apiError(500, "Watch feed offline");
      }
      return { profile_total: 1, hit_total: 2, hits: [watchHit], next_hits_cursor: "wh-2" } as any;
    },
    decideWatchHit: async () => {
      if (failWatchDecide) {
        failWatchDecide = false;
        throw apiError(409, "Watch hit version conflict");
      }
      return { ok: true } as any;
    },
  };

  const ipTree = renderTree(
    wrap(
      <IpSuiteScreen
        repo={ipRepo}
        capabilities={[...FULL_CAPABILITIES, "ip:watch_manage"]}
        onOpenIpDocket={(id) => openedIpDockets.push(id)}
      />,
    ),
  );
  await ipTree.flush(6);
  assert.match(ipTree.textContent(), /usable response|Try loading again/i);
  await ipTree.press(ipTree.findPressableByLabel(/Retry/i)!);
  await ipTree.flush(6);
  await ipTree.press("ip-portfolio-load-more");
  await ipTree.flush(4);
  assert.match(ipTree.textContent(), /usable response|Try loading again/i);

  // Renewals tab: error -> retry -> overdue + reconciliation badge
  await ipTree.press(findPressableByExactText(ipTree, "Renewals")!);
  await ipTree.flush(6);
  assert.match(ipTree.textContent(), /usable response|Try loading again/i);
  await ipTree.press(ipTree.findPressableByLabel(/Retry/i)!);
  await ipTree.flush(6);
  assert.match(ipTree.textContent(), /Reconciliation needed/);

  // Deadlines tab: error -> retry -> stale sources warning + Unknown (stale) counts
  await ipTree.press(findPressableByExactText(ipTree, "Deadlines")!);
  await ipTree.flush(6);
  assert.match(ipTree.textContent(), /usable response|Try loading again/i);
  await ipTree.press(ipTree.findPressableByLabel(/Retry/i)!);
  await ipTree.flush(6);
  assert.match(ipTree.textContent(), /Incomplete coverage counts/);
  assert.match(ipTree.textContent(), /Unknown \(stale\)/);

  // Patents tab: error -> retry -> load-more error -> detail sheet -> open linked docket (with incomplete banner + source snapshot)
  await ipTree.press(findPressableByExactText(ipTree, "Patents")!);
  await ipTree.flush(6);
  assert.match(ipTree.textContent(), /usable response|Try loading again/i);
  await ipTree.press(ipTree.findPressableByLabel(/Retry/i)!);
  await ipTree.flush(6);
  await ipTree.press("ip-patents-load-more");
  await ipTree.flush(4);
  assert.match(ipTree.textContent(), /usable response|Try loading again/i);

  await ipTree.press(ipTree.findPressableByLabel(/Distributed Legal Indexing Pipeline/i)!);
  await ipTree.flush(4);
  await ipTree.press(ipTree.findPressableByLabel(/Open linked IP docket/i)!);
  await ipTree.flush(6);
  assert.match(ipTree.textContent(), /Incomplete docket record/);
  await ipTree.press("ip-docket-source-record");
  assert.deepEqual(openedIpDockets, ["dk-pat-1"]);
  await ipTree.press("ip-docket-back");
  await ipTree.flush(4);

  // Watch tab: error -> retry -> load-more error -> review sheet -> inspect source -> confirm -> decide error -> success
  await ipTree.press(findPressableByExactText(ipTree, "Watch")!);
  await ipTree.flush(6);
  assert.match(ipTree.textContent(), /usable response|Try loading again/i);
  await ipTree.press(ipTree.findPressableByLabel(/Retry/i)!);
  await ipTree.flush(6);
  await ipTree.press("ip-watch-load-more");
  await ipTree.flush(4);
  assert.match(ipTree.textContent(), /usable response|Try loading again/i);

  await ipTree.press(ipTree.findPressableByLabel(/Review & record disposition/i)!);
  await ipTree.flush(4);
  await ipTree.press(ipTree.findPressableByLabel(/Inspect official source/i)!);
  await ipTree.flush(2);
  assert.ok(
    rnMockControls.linkingCalls.some(
      (url) => url === "https://ipindia.gov.in/journal/2180",
    ),
  );

  const reasonInput = ipTree
    .findAllByType("TextInput")
    .find((n: any) => /legal\/class basis/i.test(String(n.props?.placeholder ?? "")))!;
  await ipTree.changeText(reasonInput, "Confusingly similar phonetic mark in Class 42");
  const confirmCheckbox = ipTree.findAll((n: any) => n.props?.accessibilityRole === "checkbox")[0];
  await ipTree.press(confirmCheckbox);
  await ipTree.flush(2);

  await ipTree.press(findPressableByExactText(ipTree, "Record disposition")!);
  await ipTree.flush(4);
  assert.match(ipTree.textContent(), /Watch hit version conflict/);
  await ipTree.press(findPressableByExactText(ipTree, "Record disposition")!);
  await ipTree.flush(6);
  assert.match(ipTree.textContent(), /Watch hit marked Relevant/);
  ipTree.unmount();
});

test("ContractsIpScreen OutsideCounselHubScreen & NotificationPrefsScreen: errors, capability gating, Spend/Detail/Edit/Activate, NotificationPrefs switches/OTP/consent/remove phone", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  // 1. OutsideCounselHubScreen: workspace error -> retry, spend ledger, detail error/success, edit error/success, assign error/success, activate inactive profile, read-only gating
  const activeProfile = {
    id: "oc-act-1",
    name: "Desai Chambers",
    panel_status: "active",
    primary_contact_name: "K. Desai",
    primary_contact_email: "desai@chambers.in",
    primary_contact_phone: "+91 98200 11111",
    firm_city: "Mumbai",
    practice_areas: ["Arbitration"],
    jurisdictions: ["Bombay High Court"],
    internal_notes: "Preferred arbitration counsel",
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  };
  const inactiveProfile = {
    ...activeProfile,
    id: "oc-inact-2",
    name: "Inactive Legal LLP",
    panel_status: "inactive",
  };

  let failOcWs = true;
  let failOcDetail = true;
  let failOcUpdate = true;
  let failOcAssign = true;

  const ocRepo: ContractsIpOpsRepository = {
    ...api.contractsIp,
    outsideCounselWorkspace: async () => {
      if (failOcWs) {
        failOcWs = false;
        throw apiError(500, "Panel service unavailable");
      }
      return {
        profiles: [activeProfile, inactiveProfile],
        assignments: [],
        spend_records: [
          {
            id: "sp-1",
            amount_minor: 250000,
            currency: "INR",
            status: "approved",
            description: "Senior counsel appearance fee",
            invoice_reference: "INV-OC-01",
            billed_on: "2026-12-12",
          },
        ],
      } as any;
    },
    getOutsideCounselDetail: async () => {
      if (failOcDetail) {
        failOcDetail = false;
        throw apiError(404, "Counsel profile load failed");
      }
      return {
        profile: activeProfile,
        assignments: [
          {
            id: "asg-1",
            matter_id: TEST_MATTER_ID,
            matter_code: "MAT-2026-001",
            matter_title: "Sharma v. Acme",
            status: "active",
            role_summary: "Lead Arguing Counsel",
          },
        ],
      } as any;
    },
    updateOutsideCounsel: async (id, patch) => {
      if (failOcUpdate) {
        failOcUpdate = false;
        throw apiError(422, "Counsel update rejected");
      }
      return { ...activeProfile, id, ...patch } as any;
    },
    assignOutsideCounsel: async () => {
      if (failOcAssign) {
        failOcAssign = false;
        throw apiError(409, "Already assigned to matter");
      }
      return { id: "asg-2" } as any;
    },
  };

  const ocTree = renderTree(
    wrap(
      <OutsideCounselHubScreen
        repo={ocRepo}
        parity={api.parity}
        dec22={api.dec22Parity}
        capabilities={["outside_counsel:manage"]}
      />,
    ),
  );
  await ocTree.flush(6);
  assert.match(ocTree.textContent(), /usable response|Try loading again/i);
  await ocTree.press(ocTree.findPressableByLabel(/Retry/i)!);
  await ocTree.flush(6);

  // Spend Ledger tab
  await ocTree.press(ocTree.findPressableByLabel(/Spend Ledger/i)!);
  await ocTree.flush(4);
  assert.match(ocTree.textContent(), /Senior counsel appearance fee/);
  await ocTree.press(ocTree.findPressableByLabel(/Panel/i)!);
  await ocTree.flush(4);

  // Detail modal: error -> reopen success
  await ocTree.press("outside-counsel-detail-oc-act-1");
  await ocTree.flush(4);
  assert.match(ocTree.textContent(), /Counsel profile load failed/);
  await ocTree.press(ocTree.findPressableByLabel(/Close/i)!);
  await ocTree.flush(2);
  await ocTree.press("outside-counsel-detail-oc-act-1");
  await ocTree.flush(4);
  assert.match(ocTree.textContent(), /Lead Arguing Counsel/);
  await ocTree.press(ocTree.findPressableByLabel(/Close/i)!);
  await ocTree.flush(2);

  // Edit modal: error -> retry success
  await ocTree.press("outside-counsel-edit-oc-act-1");
  await ocTree.flush(4);
  await ocTree.press("outside-counsel-form-save");
  await ocTree.flush(4);
  assert.match(ocTree.textContent(), /Counsel update rejected/);
  await ocTree.press("outside-counsel-form-save");
  await ocTree.flush(4);
  assert.match(ocTree.textContent(), /Outside counsel updated/);

  // Assign existing counsel: pick matter -> error -> retry success
  await ocTree.press("outside-counsel-assign-oc-act-1");
  await ocTree.flush(4);
  await ocTree.press("outside-counsel-assign-matter-trigger");
  await ocTree.flush(4);
  await ocTree.press(ocTree.findPressableByLabel(/MAT-2026-001/i)!);
  await ocTree.flush(4);
  await ocTree.press("outside-counsel-assign-submit");
  await ocTree.flush(4);
  assert.match(ocTree.textContent(), /Already assigned to matter/);
  await ocTree.press("outside-counsel-assign-submit");
  await ocTree.flush(4);
  assert.match(ocTree.textContent(), /Desai Chambers assigned to matter/);

  // MOB-018: inactive profile must be hidden from Active panel and visible under Archived
  assert.equal(ocTree.queryByTestId("outside-counsel-toggle-oc-inact-2"), null);
  await ocTree.press("outside-counsel-panel-filter-archived");
  await ocTree.flush(4);
  // Activate inactive profile directly from Archived (no ConfirmSheet needed)
  await ocTree.press("outside-counsel-toggle-oc-inact-2");
  await ocTree.flush(4);
  assert.match(ocTree.textContent(), /Inactive Legal LLP activated/);
  ocTree.unmount();

  // Read-only OutsideCounselHubScreen
  const roOcTree = renderTree(
    wrap(
      <OutsideCounselHubScreen
        repo={{
          ...ocRepo,
          outsideCounselWorkspace: async () => ({ profiles: [], assignments: [], spend_records: [] }) as any,
        }}
        capabilities={[]}
      />,
    ),
  );
  await roOcTree.flush(6);
  assert.equal(roOcTree.queryByTestId("outside-counsel-add-btn"), null);
  assert.match(roOcTree.textContent(), /No outside counsel empanelled/);
  roOcTree.unmount();

  // 2. NotificationPrefsScreen: prefs/phone load errors, switches, test alert error/success, OTP error/success, consent opt-in/out errors, remove phone confirm cancel/error/success
  let failPrefsLoad = true;
  let failPhoneLoad = true;
  let failPrefSave = true;
  let failTestAlert = true;
  let failStartVerify = true;
  let failConfirmOtp = true;
  let failConsent = true;
  let failRemovePhone = true;
  let phoneStatusState: PhoneContactStatus = basePhoneStatus({
    channels: {
      sms: {
        channel: "sms",
        opted_in: false,
        consent_at: null,
        opted_out_at: null,
        opt_out_source: null,
        tenant_enabled: true,
        provider_ready: true,
        deliverable: false,
        blocked_reason: "phone_not_verified",
      },
      whatsapp: {
        channel: "whatsapp",
        opted_in: false,
        consent_at: null,
        opted_out_at: null,
        opt_out_source: null,
        tenant_enabled: true,
        provider_ready: true,
        deliverable: false,
        blocked_reason: "custom_unmapped_reason",
      },
    },
  });

  const npRepo: ContractsIpOpsRepository = {
    ...api.contractsIp,
    getNotificationPreferences: async () => {
      if (failPrefsLoad) {
        failPrefsLoad = false;
        throw apiError(500, "Notification settings offline");
      }
      return {
        digest_frequency: "daily" as const,
        channels: { in_app: true, email: false },
        provider_configured: { in_app: true, email: false },
        event_categories: { hearing_reminders: true, matter_updates: false },
      } as any;
    },
    updateNotificationPreferences: async () => {
      if (failPrefSave) {
        failPrefSave = false;
        throw apiError(500, "Failed to update channel");
      }
      return {
        digest_frequency: "daily" as const,
        channels: { in_app: false, email: false },
        provider_configured: { in_app: true, email: false },
        event_categories: { hearing_reminders: false, matter_updates: false },
      } as any;
    },
    sendTestNotification: async () => {
      if (failTestAlert) {
        failTestAlert = false;
        throw apiError(503, "Test alert queue full");
      }
      return { ok: true } as any;
    },
    getPhoneContact: async () => {
      if (failPhoneLoad) {
        failPhoneLoad = false;
        throw apiError(500, "Phone contact service down");
      }
      return phoneStatusState;
    },
    startPhoneVerification: async () => {
      if (failStartVerify) {
        failStartVerify = false;
        throw apiError(429, "Rate limit on verification codes");
      }
      phoneStatusState = basePhoneStatus({
        verification_pending: true,
        verification_mode: "outbound_code",
      });
      return phoneStatusState;
    },
    confirmPhoneVerification: async () => {
      if (failConfirmOtp) {
        failConfirmOtp = false;
        throw apiError(422, "Invalid 6-digit OTP code");
      }
      phoneStatusState = basePhoneStatus({
        verified: true,
        channels: {
          ...phoneStatusState.channels,
          sms: { ...phoneStatusState.channels.sms, opted_in: true, deliverable: true, blocked_reason: null },
        },
      });
      return phoneStatusState;
    },
    setPhoneConsent: async (payload) => {
      if (failConsent) {
        failConsent = false;
        throw apiError(500, "Consent update failed");
      }
      phoneStatusState = basePhoneStatus({
        verified: true,
        channels: {
          ...phoneStatusState.channels,
          [payload.channel]: {
            ...phoneStatusState.channels[payload.channel],
            opted_in: payload.optedIn,
            deliverable: payload.optedIn,
            blocked_reason: null,
          },
        },
      });
      return phoneStatusState;
    },
    removePhoneContact: async () => {
      if (failRemovePhone) {
        failRemovePhone = false;
        throw apiError(409, "Cannot remove phone during pending alert");
      }
      phoneStatusState = basePhoneStatus({ verified: false });
      return phoneStatusState;
    },
  };

  const npTree = renderTree(wrap(<NotificationPrefsScreen repo={npRepo} />));
  await npTree.flush(6);
  assert.match(npTree.textContent(), /usable response|Try loading again/i);
  await npTree.press(npTree.findPressableByLabel(/Retry/i)!);
  await npTree.flush(6);
  assert.match(npTree.textContent(), /usable response|Try loading again/i);
  await npTree.press(npTree.findPressableByLabel(/Retry/i)!);
  await npTree.flush(6);

  // Switch toggles (channel + category): error then success
  const switches = npTree.findAllByType("Switch");
  assert.ok(switches.length >= 3);
  switches[0].props.onValueChange?.(false);
  await npTree.flush(4);
  assert.match(npTree.textContent(), /usable response|Try loading again/i);
  switches[2].props.onValueChange?.(false);
  await npTree.flush(4);
  assert.match(npTree.textContent(), /Hearing Reminders alerts disabled/i);

  // Test notification: error then success
  await npTree.press(npTree.findPressableByLabel(/Send test in-app alert/i)!);
  await npTree.flush(4);
  assert.match(npTree.textContent(), /usable response|Try loading again/i);
  await npTree.press(npTree.findPressableByLabel(/Send test in-app alert/i)!);
  await npTree.flush(4);
  assert.match(npTree.textContent(), /Test notification queued/);

  // Phone verification start error -> success -> OTP error -> success
  await npTree.changeText("phone-verify-number-input", "+91 98123 45678");
  await npTree.press("phone-verify-send-btn");
  await npTree.flush(4);
  assert.match(npTree.textContent(), /Rate limit on verification codes/);
  await npTree.press("phone-verify-send-btn");
  await npTree.flush(4);

  await npTree.changeText("phone-verify-otp-input", "123456");
  await npTree.press("phone-verify-otp-submit");
  await npTree.flush(4);
  assert.match(npTree.textContent(), /Invalid 6-digit OTP code/);
  await npTree.press("phone-verify-otp-submit");
  await npTree.flush(6);
  assert.match(npTree.textContent(), /Mobile number verified/);

  // Turn off SMS: error then success
  await npTree.press(npTree.findPressableByLabel(/Turn off Sms/i)!);
  await npTree.flush(4);
  assert.match(npTree.textContent(), /usable response|Try loading again/i);
  await npTree.press(npTree.findPressableByLabel(/Turn off Sms/i)!);
  await npTree.flush(4);
  assert.match(npTree.textContent(), /Sms reminders turned off/i);

  // Change number -> Cancel editing -> Remove number ConfirmSheet: cancel -> error -> success
  await npTree.press(npTree.findPressableByLabel(/Change number/i)!);
  await npTree.flush(3);
  await npTree.press(findPressableByExactText(npTree, "Cancel")!);
  await npTree.flush(3);

  await npTree.press("phone-remove-open");
  await npTree.flush(4);
  await npTree.press(npTree.findPressableByLabel(/Cancel/i)!);
  await npTree.flush(3);
  assert.equal(npTree.queryByTestId("phone-remove-confirm"), null);

  await npTree.press("phone-remove-open");
  await npTree.flush(4);
  const removeConfirmBtns = npTree.findAll(
    (n: any) => typeof n.props?.onPress === "function" && treeTextEquals(npTree, n, "Remove number"),
  );
  await npTree.press(removeConfirmBtns[removeConfirmBtns.length - 1]);
  await npTree.flush(4);
  assert.match(npTree.textContent(), /Cannot remove phone during pending alert/);
  await npTree.press(removeConfirmBtns[removeConfirmBtns.length - 1]);
  await npTree.flush(6);
  assert.match(npTree.textContent(), /Mobile number removed/);
  npTree.unmount();

  // Disabled SMS/WhatsApp workspace shows info banner
  const disabledChannelsTree = renderTree(
    wrap(
      <NotificationPrefsScreen
        repo={{
          ...npRepo,
          getNotificationPreferences: async () => ({
            digest_frequency: "daily" as const,
            channels: { in_app: true, email: true },
            provider_configured: { in_app: true, email: true },
            event_categories: {},
          }) as any,
          getPhoneContact: async () =>
            basePhoneStatus({
              channels: {
                sms: { ...basePhoneStatus().channels.sms, tenant_enabled: false, provider_ready: false },
                whatsapp: { ...basePhoneStatus().channels.whatsapp, tenant_enabled: false, provider_ready: false },
              },
            }),
        }}
      />,
    ),
  );
  await disabledChannelsTree.flush(6);
  assert.match(disabledChannelsTree.textContent(), /SMS and WhatsApp reminders are not enabled/);
  disabledChannelsTree.unmount();
});

function treeTextEquals(tree: ReturnType<typeof renderTree>, node: any, expected: string): boolean {
  return tree.textContent(node).trim().toLowerCase() === expected.trim().toLowerCase();
}

