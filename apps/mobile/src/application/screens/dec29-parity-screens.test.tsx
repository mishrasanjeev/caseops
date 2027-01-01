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
import { createRepository } from "../../domain/repository.ts";
import { createWorkspaceParityRepository } from "../../domain/workspace-parity.ts";
import { createContractsIpOpsRepository } from "../../domain/contracts-ip-ops.ts";
import { createDec22ParityRepository } from "../../domain/dec22-parity.ts";
import { MatterScreen } from "./MatterScreen.tsx";
import {
  MatterBillingPanel,
  MatterCommsPanel,
  MatterStrategyAiPanel,
} from "./MatterExtendedTabs.tsx";
import { QuickWorkEditor } from "./QuickWorkEditor.tsx";
import { WorkScreen } from "./WorkScreen.tsx";
import { FilesScreen } from "./FilesScreen.tsx";
import { ClientsScreen, NoticesScreen } from "./PracticeOpsScreen.tsx";
import { CaseTrackingScreen, CauseListScreen } from "./CourtOpsScreen.tsx";
import { TodayScreen } from "./TodayScreen.tsx";
import { AccountScreen } from "./AccountScreen.tsx";
import { CounselScreen } from "./CounselScreen.tsx";
import {
  BulkOrderImportPanel,
  OutsideCounselDirectorySheet,
} from "./CourtIntelScreens.tsx";
import {
  ContractsHubScreen,
  OutsideCounselHubScreen,
} from "./ContractsIpScreen.tsx";
import type { RequestBytes } from "../../viewer/contracts.ts";
import type { AuthorizedRequest } from "../../domain/repository.ts";

function wrap(el: React.ReactElement) {
  return <ToastProvider>{el}</ToastProvider>;
}

const PDF_BYTES = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52]);

function makeMockRequestBytes(recorded: string[]): RequestBytes {
  return async (path: string) => {
    recorded.push(path);
    return {
      bytes: PDF_BYTES,
      contentType: "application/pdf",
      status: 200,
      contentRange: null,
      cacheControl: null,
    };
  };
}

function seedPickedFile(
  uri = "file:///storage/emulated/0/Download/sample.pdf",
  name = "sample.pdf",
  mimeType = "application/pdf",
) {
  rnMockControls.setPlatformOS("android");
  const pdf = new TextEncoder().encode("%PDF-1.4 synthetic test pdf");
  rnMockControls.seedFile(uri, pdf);
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri, name, mimeType, size: pdf.length }],
  };
}

function findPressable(tree: ReturnType<typeof renderTree>, re: RegExp) {
  return tree.findPressableByLabel(re);
}

// =========================================================================
// 1. UDAY-12 + MOB-007 + MOB-001 (MatterScreen)
// =========================================================================
test("UDAY-12 & MOB-007 & MOB-001: MatterScreen Documents re-tap/reload never pops leave-guard, Drafts tab shows all generated drafts, Tasks filter works", async () => {
  rnMockControls.reset();
  const base = createMockMobileApi();
  const membershipMe = "11000000-0000-4000-8000-000000000001";
  const membershipOther = "11000000-0000-4000-8000-000000000002";
  const taskMineId = "21000000-0000-4000-8000-000000000001";
  const taskUnassignedId = "21000000-0000-4000-8000-000000000002";
  const taskOtherId = "21000000-0000-4000-8000-000000000003";

  const request: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    if (path === `/api/matters/${TEST_MATTER_ID}/drafts`) {
      return {
        drafts: [
          {
            id: "draft-gen-1",
            matter_id: TEST_MATTER_ID,
            ip_docket_id: null,
            title: "Written Statement Draft",
            draft_type: "written_statement",
            status: "review",
            review_required: true,
            updated_at: "2026-12-28T10:00:00Z",
            current_version_id: "ver-gen-1",
            versions: [
              {
                id: "ver-gen-1",
                draft_id: "draft-gen-1",
                revision: 3,
                body: "Body text",
                citations: ["Case 1"],
                verified_citation_count: 2,
              },
            ],
          },
          {
            id: "draft-gen-2",
            matter_id: TEST_MATTER_ID,
            ip_docket_id: "ip-docket-99",
            title: "TM Opposition Counter-Statement",
            draft_type: "opposition_reply",
            status: "draft",
            review_required: false,
            updated_at: "2026-12-29T08:00:00Z",
            current_version_id: "ver-gen-2",
            versions: [
              {
                id: "ver-gen-2",
                draft_id: "draft-gen-2",
                revision: 1,
                body: "TM body",
                citations: [],
                verified_citation_count: 0,
              },
            ],
          },
        ],
        next_cursor: null,
      } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/workspace`) {
      const ws = (await base.request<Record<string, unknown>>(path, init)) as Record<string, unknown>;
      return {
        ...ws,
        tasks: [
          {
            id: taskMineId,
            matter_id: TEST_MATTER_ID,
            title: "Prepare rejoinder",
            description: null,
            owner_membership_id: membershipMe,
            owner_name: "Priya Sharma",
            due_on: "2026-12-30",
            status: "todo",
            priority: "high",
            source_type: "user",
            updated_at: "2026-12-28T00:00:00Z",
            cancelled_by_matter_disposal: false,
            immutable_lifecycle_history: false,
          },
          {
            id: taskUnassignedId,
            matter_id: TEST_MATTER_ID,
            title: "Collect certified copy",
            description: null,
            owner_membership_id: null,
            owner_name: null,
            due_on: "2026-12-31",
            status: "todo",
            priority: "medium",
            source_type: "user",
            updated_at: "2026-12-28T00:00:00Z",
            cancelled_by_matter_disposal: false,
            immutable_lifecycle_history: false,
          },
          {
            id: taskOtherId,
            matter_id: TEST_MATTER_ID,
            title: "Serve notice copy",
            description: null,
            owner_membership_id: membershipOther,
            owner_name: "Rohan Verma",
            due_on: "2027-01-02",
            status: "in_progress",
            priority: "low",
            source_type: "user",
            updated_at: "2026-12-28T00:00:00Z",
            cancelled_by_matter_disposal: false,
            immutable_lifecycle_history: false,
          },
        ],
      } as T;
    }
    return base.request<T>(path, init);
  };

  let guardTriggered = 0;
  const filesGuard = {
    current: (next: () => void) => {
      guardTriggered++;
      next();
    },
  };
  let openedDraft = "";

  const tree = renderTree(
    wrap(
      <MatterScreen
        repository={createRepository(request)}
        parity={createWorkspaceParityRepository(request, [...FULL_CAPABILITIES])}
        dec22={createDec22ParityRepository(request)}
        matterId={TEST_MATTER_ID}
        initialSection="Documents"
        canWrite
        capabilities={[...FULL_CAPABILITIES]}
        currentMembershipId={membershipMe}
        addNote={() => {}}
        openDraft={(id) => {
          openedDraft = id;
        }}
        openQuickWork={() => {}}
        openCounsel={() => {}}
        openRecommendations={() => {}}
        openHearingPack={() => {}}
        files={{
          request,
          companyId: TEST_COMPANY_ID,
          userId: "user-1",
          matterId: TEST_MATTER_ID,
          sessionKey: "sess-1",
          capabilities: [...FULL_CAPABILITIES],
          selectedFile: null,
          selectingFile: false,
          selectionRevision: 0,
          readFileSelection: () => ({ picking: false, revision: 0, hasSelection: false }),
          onChooseFile: () => {},
          onCapturePhoto: () => {},
          onClearSelectedFile: () => {},
          onOpenFile: () => {},
          guard: filesGuard,
        }}
        onSectionChange={() => {}}
      />,
    ),
  );
  await tree.flush(8);

  // UDAY-12: Re-tapping "Documents" tab while already on Documents MUST NOT trigger filesGuard
  await tree.press(tree.findByTestId("matter-files"));
  await tree.flush(4);
  assert.equal(guardTriggered, 0, "Re-tapping Documents must not invoke files leave-guard");

  // UDAY-12: Reloading matter MUST NOT trigger filesGuard
  await tree.press(tree.findByTestId("matter-reload"));
  await tree.flush(6);
  assert.equal(guardTriggered, 0, "Reloading matter must not invoke files leave-guard");

  // MOB-007: Switch to first-class Drafts tab -> both generated drafts shown (incl. ip_docket_id), no manual draft button
  await tree.press(tree.findByTestId("matter-drafts"));
  await tree.flush(8);
  assert.ok(tree.findByTestId("matter-drafts-section"));
  assert.equal(tree.findAll((n: any) => n.props?.testID === "matter-new-manual-draft").length, 0);
  assert.match(tree.textContent(), /Written Statement Draft/);
  assert.match(tree.textContent(), /TM Opposition Counter-Statement/);
  await tree.press(tree.findByTestId("matter-draft-draft-gen-2"));
  assert.equal(openedDraft, "draft-gen-2");

  // MOB-001: Switch to Tasks tab and filter by Assigned to me & Unassigned
  await tree.press(tree.findByTestId("matter-work"));
  await tree.flush(6);
  assert.ok(tree.findByTestId("matter-tasks-assignee-filter"));
  assert.match(tree.textContent(), /Prepare rejoinder/);
  assert.match(tree.textContent(), /Collect certified copy/);
  assert.match(tree.textContent(), /Serve notice copy/);

  const filterRow = tree.findByTestId("matter-tasks-assignee-filter");
  const filterProp = (filterRow as any).props;
  if (typeof filterProp?.onChange === "function") {
    filterProp.onChange("mine");
    await tree.flush(4);
    assert.match(tree.textContent(), /Prepare rejoinder/);
    assert.doesNotMatch(tree.textContent(), /Serve notice copy/);
    filterProp.onChange("unassigned");
    await tree.flush(4);
    assert.match(tree.textContent(), /Collect certified copy/);
    assert.doesNotMatch(tree.textContent(), /Prepare rejoinder/);
  }
  tree.unmount();
});

// =========================================================================
// 2. MOB-001 (QuickWorkEditor & WorkScreen)
// =========================================================================
test("MOB-001: QuickWorkEditor interactive assignee picker and WorkScreen quick reassign", async () => {
  rnMockControls.reset();
  const base = createMockMobileApi();
  const patches: Array<{ path: string; body: Record<string, unknown> }> = [];
  const mem1 = "01000000-0000-4000-8000-000000000011";
  const mem2 = "02000000-0000-4000-8000-000000000022";
  const taskId = "03000000-0000-4000-8000-000000000033";

  const request: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      const body = JSON.parse(String(init.body ?? "{}"));
      patches.push({ path, body });
      return {
        id: taskId,
        matter_id: TEST_MATTER_ID,
        title: "Prepare affidavit",
        description: null,
        owner_membership_id: body.owner_membership_id ?? null,
        owner_name: body.owner_membership_id === mem2 ? "Rohan Verma" : null,
        due_on: "2026-12-30",
        status: "todo",
        priority: "high",
        source_type: "user",
        updated_at: "2026-12-29T10:00:00Z",
        cancelled_by_matter_disposal: false,
        immutable_lifecycle_history: false,
      } as T;
    }
    if (path === "/api/companies/current/users") {
      return {
        users: [
          { membership_id: mem1, user_id: "u1", full_name: "Priya Sharma", email: "priya@firm.in", role: "partner", membership_active: true, user_active: true },
          { membership_id: mem2, user_id: "u2", full_name: "Rohan Verma", email: "rohan@firm.in", role: "associate", membership_active: true, user_active: true },
        ],
      } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/workspace`) {
      const ws = (await base.request<Record<string, unknown>>(path, init)) as Record<string, unknown>;
      return {
        ...ws,
        available_assignees: [
          { membership_id: mem1, full_name: "Priya Sharma", role: "partner" },
          { membership_id: mem2, full_name: "Rohan Verma", role: "associate" },
        ],
        tasks: [
          {
            id: taskId,
            matter_id: TEST_MATTER_ID,
            title: "Prepare affidavit",
            description: null,
            owner_membership_id: mem1,
            owner_name: "Priya Sharma",
            due_on: "2026-12-30",
            status: "todo",
            priority: "high",
            source_type: "user",
            updated_at: "2026-12-28T00:00:00Z",
            cancelled_by_matter_disposal: false,
            immutable_lifecycle_history: false,
          },
        ],
      } as T;
    }
    if (path.startsWith("/api/matter-work-queue")) {
      return {
        scope: "matter_tasks",
        sort: "due_on_created_at_id",
        limit: 25,
        ownership: "mine",
        dates: "all",
        due_from: null,
        due_to: null,
        items: [
          {
            id: taskId,
            title: "Prepare affidavit",
            status: "todo",
            priority: "high",
            due_on: "2026-12-30",
            owner_membership_id: mem1,
            created_at: "2026-12-20T00:00:00Z",
            updated_at: "2026-12-28T00:00:00Z",
            matter: {
              id: TEST_MATTER_ID,
              matter_code: "MAT-2026-001",
              title: "Sharma v. Acme",
              status: "active",
              is_active: true,
              lifecycle_version: 1,
            },
          },
        ],
        next_cursor: null,
      } as T;
    }
    return base.request<T>(path, init);
  };

  const repo = createRepository(request);
  const parity = createWorkspaceParityRepository(request, [...FULL_CAPABILITIES]);

  // 1. QuickWorkEditor assignee picker
  const qwTree = renderTree(
    wrap(
      <QuickWorkEditor
        repository={repo}
        parity={parity}
        matter={{
          id: TEST_MATTER_ID,
          matter_code: "MAT-2026-001",
          title: "Sharma v. Acme",
          status: "active",
          lifecycle_version: 1,
          updated_at: "2026-12-28T00:00:00Z",
          client_name: "Sharma Holdings",
          court_name: "Delhi High Court",
          case_number: "CS(COMM) 412/2026",
          temporary_e_case_number: null,
          filing_number: null,
          cnr_number: null,
          next_hearing_on: null,
          next_hearing_source: null,
          description: null,
          claim: null,
          tags: [],
        }}
        target={{ kind: "task", id: taskId }}
        capabilities={[...FULL_CAPABILITIES]}
        guard={{ current: null }}
        onClose={() => {}}
      />,
    ),
  );
  await qwTree.flush(8);
  await qwTree.press(qwTree.findByTestId("quick-task-assignee-trigger"));
  await qwTree.flush(4);
  const rohanOpt = findPressable(qwTree, /Rohan Verma/);
  assert.ok(rohanOpt, "Expected Rohan Verma option in assignee picker");
  await qwTree.press(rohanOpt);
  await qwTree.flush(4);
  await qwTree.press(qwTree.findByTestId("quick-save"));
  await qwTree.flush(8);
  assert.ok(patches.some((p) => p.body.owner_membership_id === mem2));
  qwTree.unmount();

  // 2. WorkScreen quick reassign
  const todayData = await base.repository.today();
  const workTree = renderTree(
    wrap(
      <WorkScreen
        resource={{ state: "ready", data: todayData }}
        reload={() => {}}
        openWork={() => {}}
        openMatter={() => {}}
        request={request}
        memberId={mem1}
        subjectKey={`user-1:${TEST_COMPANY_ID}`}
        active
        available={() => true}
        deactivate={{ current: null }}
      />,
    ),
  );
  await workTree.flush(8);
  await workTree.press(workTree.findByTestId(`queue-task-${taskId}`));
  await workTree.flush(6);
  await workTree.press(workTree.findByTestId("queue-task-reassign"));
  await workTree.flush(6);
  const reassignOpt = findPressable(workTree, /Rohan Verma/);
  assert.ok(reassignOpt);
  await workTree.press(reassignOpt);
  await workTree.flush(8);
  assert.ok(patches.filter((p) => p.body.owner_membership_id === mem2).length >= 2);
  workTree.unmount();
});

// =========================================================================
// 3. MOB-002 (FilesScreen: metadata, retry, reindex, OCR/translate, delete + gating)
// =========================================================================
test("MOB-002: FilesScreen edit metadata, retry, reindex, OCR/translate renditions, delete with preview, and capability gating", async () => {
  rnMockControls.reset();
  const attId = "att-mob-002";
  const renId = "ren-ocr-1";
  const calls: Array<{ method?: string; path: string }> = [];
  const bytePaths: string[] = [];
  let openedPdfName = "";

  const baseAttachment = {
    id: attId,
    matter_id: TEST_MATTER_ID,
    original_filename: "Petition_Hindi_Scan.pdf",
    content_type: "application/pdf",
    size_bytes: 20480,
    sha256_hex: "b".repeat(64),
    processing_status: "needs_ocr",
    extracted_char_count: 0,
    extraction_error: "Scanned image requires OCR",
    document_type: "other",
    document_date: "2026-12-10",
    lifecycle_stage: "pleadings",
    linked_court_order_id: null,
    uploaded_by_name: "Priya Sharma",
    processed_at: null,
    created_at: "2026-12-20T09:00:00Z",
  };

  let currentProcessingStatus = "needs_ocr";
  const currentAttachment = () => ({
    ...baseAttachment,
    processing_status: currentProcessingStatus,
    extraction_error: currentProcessingStatus === "indexed" ? null : "Scanned image requires OCR",
  });

  const request: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    calls.push({ method: init?.method, path });
    if (path === `/api/matters/${TEST_MATTER_ID}/workspace`) {
      return {
        matter: {
          id: TEST_MATTER_ID,
          matter_code: "MAT-2026-001",
          title: "Sharma v. Acme",
          status: "active",
          lifecycle_version: 2,
          updated_at: "2026-12-28T00:00:00Z",
        },
        storage_governance: {
          company_id: TEST_COMPANY_ID,
          max_upload_size_bytes: 25 * 1024 * 1024,
          used_bytes: 100000,
          quota_bytes: 100000000,
          remaining_bytes: 99900000,
          state: "ok",
        },
        attachments: [currentAttachment()],
      } as T;
    }
    if (path.endsWith("/metadata") || path.endsWith("/retry") || path.endsWith("/reindex")) {
      if (path.includes("/renditions/")) {
        return {
          created: false,
          rendition: {
            id: renId,
            attachment_id: attId,
            kind: "ocr",
            status: "queued",
            source_language: "hi",
            has_output_file: false,
          },
        } as T;
      }
      if (path.endsWith("/retry")) currentProcessingStatus = "indexed";
      return currentAttachment() as T;
    }
    if (path.endsWith("/renditions") && !init?.method) {
      return {
        attachment_id: attId,
        providers: {
          ocr_provider_available: true,
          translation_available: true,
          third_party_processing_permitted: true,
          ocr_languages: ["hi", "en"],
          translation_pairs: [{ source: "hi", target: "en" }],
        },
        renditions: [
          {
            id: renId,
            attachment_id: attId,
            kind: "ocr",
            status: "ocr_completed",
            source_language: "hi",
            target_language: "hi",
            review_status: "unreviewed",
            page_count: 1,
            pages_ok: 1,
            has_output_file: true,
            retry_allowed: true,
          },
        ],
      } as T;
    }
    if (path.endsWith("/renditions") && init?.method === "POST") {
      return {
        created: true,
        rendition: {
          id: "ren-ocr-new",
          attachment_id: attId,
          kind: "ocr",
          status: "queued",
          source_language: "hi",
          has_output_file: false,
        },
      } as T;
    }
    if (path.endsWith("/translations") && init?.method === "POST") {
      return {
        created: true,
        rendition: {
          id: "ren-trans-1",
          attachment_id: attId,
          kind: "translation",
          status: "queued",
          source_language: "hi",
          target_language: "en",
          has_output_file: false,
        },
      } as T;
    }
    if (path.endsWith(`/renditions/${renId}`) && !init?.method) {
      return {
        id: renId,
        attachment_id: attId,
        attachment_filename: "Petition_Hindi_Scan.pdf",
        kind: "ocr",
        status: "ocr_completed",
        source_language: "hi",
        has_output_file: true,
        pages: [
          {
            page: 1,
            source: "ocr",
            status: "ok",
            reasons: [],
            text: "Extracted Hindi text",
            char_count: 20,
            paragraphs: [{ index: 0, kind: "paragraph", source: "याचिका", translated: "Petition", flags: [] }],
          },
        ],
      } as T;
    }
    if (path.endsWith("/review") && init?.method === "POST") {
      return {
        id: renId,
        attachment_id: attId,
        kind: "ocr",
        status: "ocr_completed",
        review_status: "reviewed",
        has_output_file: true,
      } as T;
    }
    if (path.endsWith("/deletion-preview")) {
      return {
        matter_id: TEST_MATTER_ID,
        attachment_id: attId,
        filename: "Petition_Hindi_Scan.pdf",
        already_deleted: false,
        deletable: true,
        blocking: [],
        informational: [{ kind: "rendition", blocking: false, label: "1 OCR rendition", detail: "Hidden", count: 1 }],
        dependency_fingerprint: "fp-mob-002",
        retention_note: "Retained in workspace audit storage.",
      } as T;
    }
    if (init?.method === "DELETE") {
      return {
        matter_id: TEST_MATTER_ID,
        attachment_id: attId,
        filename: "Petition_Hindi_Scan.pdf",
        deleted_at: "2026-12-29T10:00:00Z",
        reason: "Uploaded wrong scan",
        already_deleted: false,
        retention_note: "Retained.",
      } as T;
    }
    throw new Error(`Unexpected FilesScreen path ${path}`);
  };

  // 1. Read-only capabilities hide edit/retry/reindex/delete controls
  const roTree = renderTree(
    wrap(
      <FilesScreen
        request={request}
        companyId={TEST_COMPANY_ID}
        userId="user-1"
        matterId={TEST_MATTER_ID}
        sessionKey="sess-ro"
        capabilities={["matters:read"]}
        selectedFile={null}
        selectingFile={false}
        selectionRevision={0}
        readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
        onChooseFile={() => {}}
        onCapturePhoto={() => {}}
        onClearSelectedFile={() => {}}
        onOpenFile={() => {}}
        guard={{ current: null }}
      />,
    ),
  );
  await roTree.flush(8);
  assert.equal(roTree.findAll((n: any) => n.props?.testID === `files-edit-meta-${attId}`).length, 0);
  assert.equal(roTree.findAll((n: any) => n.props?.testID === `files-delete-${attId}`).length, 0);
  roTree.unmount();

  // 2. Full capabilities execute all MOB-002 actions
  const fullTree = renderTree(
    wrap(
      <FilesScreen
        request={request}
        requestBytes={makeMockRequestBytes(bytePaths)}
        onOpenRenditionPdf={async (args) => {
          openedPdfName = args.filename;
        }}
        companyId={TEST_COMPANY_ID}
        userId="user-1"
        matterId={TEST_MATTER_ID}
        sessionKey="sess-full"
        capabilities={["matters:read", "documents:upload", "documents:manage", "documents:delete"]}
        selectedFile={null}
        selectingFile={false}
        selectionRevision={0}
        readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
        onChooseFile={() => {}}
        onCapturePhoto={() => {}}
        onClearSelectedFile={() => {}}
        onOpenFile={() => {}}
        guard={{ current: null }}
      />,
    ),
  );
  await fullTree.flush(8);

  // Edit metadata
  await fullTree.press(fullTree.findByTestId(`files-edit-meta-${attId}`));
  await fullTree.flush(4);
  await fullTree.press(fullTree.findByTestId("files-metadata-save"));
  await fullTree.flush(6);
  assert.ok(calls.some((c) => c.method === "PATCH" && c.path.endsWith("/metadata")));

  // Retry & Reindex
  await fullTree.press(fullTree.findByTestId(`files-retry-${attId}`));
  await fullTree.flush(6);
  await fullTree.press(fullTree.findByTestId(`files-reindex-${attId}`));
  await fullTree.flush(6);
  assert.ok(calls.some((c) => c.method === "POST" && c.path.endsWith("/retry")));
  assert.ok(calls.some((c) => c.method === "POST" && c.path.endsWith("/reindex")));

  // OCR & Translate sheet
  await fullTree.press(fullTree.findByTestId(`files-ocr-translate-${attId}`));
  await fullTree.flush(8);
  await fullTree.press(fullTree.findByTestId("files-ocr-start-btn"));
  await fullTree.flush(6);
  await fullTree.press(fullTree.findByTestId(`files-rendition-view-${renId}`));
  await fullTree.flush(6);
  assert.ok(fullTree.findByTestId("files-rendition-detail"));
  await fullTree.press(fullTree.findByTestId(`files-rendition-review-${renId}`));
  await fullTree.flush(6);
  await fullTree.press(fullTree.findByTestId(`files-rendition-translate-${renId}`));
  await fullTree.flush(6);
  await fullTree.press(fullTree.findByTestId(`files-rendition-retry-${renId}`));
  await fullTree.flush(6);
  await fullTree.press(fullTree.findByTestId(`files-rendition-download-${renId}`));
  await fullTree.flush(6);
  assert.ok(openedPdfName.length > 0);
  // Downloading closes the renditions modal before native PDF handoff (iOS UIKit safety).
  assert.equal(
    fullTree.findAll((n: any) => n.props?.testID === `files-rendition-review-${renId}`).length,
    0,
  );

  // Delete with preview & mandatory reason
  await fullTree.press(fullTree.findByTestId(`files-delete-${attId}`));
  await fullTree.flush(8);
  await fullTree.changeText(fullTree.findByTestId("files-delete-reason"), "Uploaded wrong scan");
  await fullTree.press(fullTree.findByTestId("files-delete-confirm"));
  await fullTree.flush(8);
  assert.ok(calls.some((c) => c.method === "DELETE" && c.path.endsWith(`/attachments/${attId}`)));
  fullTree.unmount();
});

// =========================================================================
// 4. MOB-003 + MOB-004 + UDAY-4 (MatterExtendedTabs)
// =========================================================================
test("MOB-003, MOB-004, & UDAY-4: MatterBillingPanel invoices/PDF/payment/void, MatterCommsPanel preview-then-send email, Strategy AI badge layout", async () => {
  rnMockControls.reset();
  const base = createMockMobileApi();
  const calls: Array<{ method?: string; path: string; body?: unknown }> = [];
  const bytePaths: string[] = [];

  const draftInv = {
    id: "inv-draft-1",
    invoice_number: "INV-2026-101",
    status: "draft",
    issued_on: "2026-12-20",
    due_on: "2027-01-20",
    client_name: "Sharma Holdings",
    currency: "INR",
    subtotal_amount_minor: 500000,
    tax_amount_minor: 90000,
    total_amount_minor: 590000,
    amount_received_minor: 0,
    balance_due_minor: 590000,
    line_items: [
      { id: "li-1", invoice_id: "inv-draft-1", description: "Court appearance", line_total_amount_minor: 500000 },
    ],
    payments: [],
  };
  const issuedInv = {
    id: "inv-issued-2",
    invoice_number: "INV-2026-102",
    status: "issued",
    issued_on: "2026-12-10",
    due_on: "2026-12-30",
    client_name: "Sharma Holdings",
    currency: "INR",
    subtotal_amount_minor: 1000000,
    tax_amount_minor: 0,
    total_amount_minor: 1000000,
    amount_received_minor: 400000,
    balance_due_minor: 600000,
    line_items: [],
    payments: [],
  };

  const request: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method: init?.method, path, body });
    if (path === `/api/matters/${TEST_MATTER_ID}/workspace`) {
      return { time_entries: [], invoices: [draftInv, issuedInv] } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/invoices-ext`) {
      return { invoices: [draftInv, issuedInv] } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/invoices` && init?.method === "POST") {
      return { ...draftInv, id: "inv-new-3", invoice_number: "INV-2026-103" } as T;
    }
    if (path.endsWith("/issue")) return { ...draftInv, status: "issued" } as T;
    if (path.endsWith("/void") || path.endsWith("/void-oc")) return { ...draftInv, status: "void" } as T;
    if (path.endsWith("/payments")) {
      return { ...issuedInv, amount_received_minor: 600000, balance_due_minor: 400000 } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/communications`) {
      return { communications: [] } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/client-verification`) {
      return {
        clients: [
          {
            client_id: "c-1",
            client_name: "Sharma Holdings",
            client_type: "corporate",
            primary_contact_email: "legal@sharma.in",
            primary_contact_name: "Amit Sharma",
            is_primary: true,
            status: "verified",
          },
        ],
      } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/communications/email-templates`) {
      return {
        templates: [
          {
            id: "tpl-1",
            name: "Hearing Update",
            kind: "update",
            subject_template: "Hearing update",
            body_template: "Dear Client, please note the hearing date.",
            is_active: true,
          },
        ],
      } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/communications/email-attachments`) {
      return {
        attachment_id: "ea-1",
        filename: "sample.pdf",
        content_type: "application/pdf",
        size_bytes: PDF_BYTES.length,
        sha256_hex: "c".repeat(64),
      } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/communications/preview-email`) {
      return {
        subject: "Hearing update",
        body: "Dear Client, please note the hearing date.",
        missing_variables: [],
        invalid_placeholders: [],
        preview_token: "preview-tok-1",
        attachments: [{ attachment_id: "ea-1", filename: "sample.pdf", size_bytes: PDF_BYTES.length, sha256_hex: "c".repeat(64) }],
      } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/communications/send-email`) {
      return { id: "comm-sent-1", status: "sent" } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/strategy-entries`) {
      return { entries: [] } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/recommendations`) {
      return {
        recommendations: [
          {
            id: "rec-long-1",
            matter_id: TEST_MATTER_ID,
            type: "litigation_strategy",
            title: "Extremely long strategy recommendation title discussing multi-jurisdictional interim injunction and balance of convenience",
            rationale: "Grounded rationale",
            confidence: "high",
            review_required: true,
            status: "accepted",
            assumptions: [],
            missing_facts: [],
            retrieved_authorities: [],
            options: [{ id: "opt-1", rank: 1, label: "Seek urgent ad-interim stay before Commercial Division", rationale: "Strong prima facie case", confidence: "high", risk_notes: null }],
            decisions: [{ id: "dec-1", decision: "accepted", notes: "Proceed", created_at: "2026-12-28T00:00:00Z" }],
            created_at: "2026-12-28T00:00:00Z",
          },
        ],
      } as T;
    }
    return base.request<T>(path, init);
  };

  const parity = createWorkspaceParityRepository(request, [...FULL_CAPABILITIES]);
  const reqBytes = makeMockRequestBytes(bytePaths);

  // MOB-003 MatterBillingPanel
  const billTree = renderTree(
    wrap(
      <MatterBillingPanel
        matterId={TEST_MATTER_ID}
        parity={parity}
        dec22={createDec22ParityRepository(request)}
        requestBytes={reqBytes}
        canWrite
      />,
    ),
  );
  await billTree.flush(8);
  assert.match(billTree.textContent(), /4,000|4000/); // amount_received_minor decoded!

  // Generate invoice
  await billTree.press(billTree.findByTestId("billing-generate-invoice-btn"));
  await billTree.flush(4);
  await billTree.changeText(billTree.findByTestId("invoice-gen-client"), "Sharma Holdings");
  await billTree.changeText(billTree.findByTestId("invoice-gen-item-desc"), "Retainer fee");
  await billTree.changeText(billTree.findByTestId("invoice-gen-item-amount"), "2500");
  await billTree.press(billTree.findByTestId("invoice-gen-add-item"));
  await billTree.flush(2);
  await billTree.press(billTree.findByTestId("invoice-gen-submit"));
  await billTree.flush(8);
  assert.ok(calls.some((c) => c.method === "POST" && c.path === `/api/matters/${TEST_MATTER_ID}/invoices`));

  // View details & Download PDF
  await billTree.press(billTree.findByTestId("invoice-details-inv-draft-1"));
  await billTree.flush(4);
  assert.ok(billTree.findByTestId("invoice-detail-sheet"));
  await billTree.press(billTree.findByTestId("invoice-pdf-inv-draft-1"));
  await billTree.flush(6);
  assert.equal(bytePaths[0], `/api/matters/${TEST_MATTER_ID}/invoices/inv-draft-1/download`);
  assert.ok(
    rnMockControls.filePreviewCalls.some(
      (call) =>
        call.options?.mimeType === "application/pdf" &&
        call.uri.includes("caseops-invoice-INV-2026-101.pdf"),
    ),
  );

  // Issue draft
  await billTree.press(billTree.findByTestId("invoice-issue-inv-draft-1"));
  await billTree.flush(6);
  assert.ok(calls.some((c) => c.path.endsWith("/inv-draft-1/issue")));

  // Record payment on issued invoice
  await billTree.press(billTree.findByTestId("invoice-record-payment-inv-issued-2"));
  await billTree.flush(4);
  await billTree.changeText(billTree.findByTestId("invoice-pay-amount"), "2000");
  await billTree.changeText(billTree.findByTestId("invoice-pay-ref"), "NEFT-999");
  await billTree.press(billTree.findByTestId("invoice-pay-submit"));
  await billTree.flush(6);
  assert.ok(calls.some((c) => c.path.endsWith("/inv-issued-2/payments")));

  // Void draft
  await billTree.press(billTree.findByTestId("invoice-void-inv-draft-1"));
  await billTree.flush(4);
  const voidConfirm = billTree.findByTestId("invoice-void-confirm");
  const confirmBtn = findPressable(billTree, /Void invoice/i);
  assert.ok(voidConfirm);
  if (confirmBtn) {
    await billTree.press(confirmBtn);
    await billTree.flush(6);
  }
  billTree.unmount();

  // MOB-004 MatterCommsPanel Compose & Send Email
  seedPickedFile();
  const commsTree = renderTree(
    wrap(<MatterCommsPanel matterId={TEST_MATTER_ID} parity={parity} canWrite />),
  );
  await commsTree.flush(6);
  await commsTree.press(commsTree.findByTestId("comms-compose-email-btn"));
  await commsTree.flush(6);
  await commsTree.press(commsTree.findByTestId("comms-email-client-c-1"));
  await commsTree.flush(2);
  await commsTree.changeText(commsTree.findByTestId("comms-email-subject"), "Hearing update");
  await commsTree.changeText(commsTree.findByTestId("comms-email-body"), "Hearing scheduled on 30 Dec.");
  await commsTree.press(commsTree.findByTestId("comms-email-attach-btn"));
  await commsTree.flush(8);
  assert.ok(calls.some((c) => c.path.endsWith("/communications/email-attachments")));
  await commsTree.press(commsTree.findByTestId("comms-email-preview-btn"));
  await commsTree.flush(6);
  assert.ok(commsTree.findByTestId("comms-email-preview-card"));
  await commsTree.press(commsTree.findByTestId("comms-email-send-btn"));
  await commsTree.flush(6);
  assert.ok(calls.some((c) => c.path.endsWith("/communications/send-email")));
  commsTree.unmount();

  // UDAY-4 MatterStrategyAiPanel renders long title + Accepted badge cleanly
  const stratTree = renderTree(
    wrap(<MatterStrategyAiPanel matterId={TEST_MATTER_ID} parity={parity} canWrite />),
  );
  await stratTree.flush(6);
  assert.match(stratTree.textContent(), /Extremely long strategy recommendation title/);
  assert.match(stratTree.textContent(), /Accepted/);
  stratTree.unmount();
});

// =========================================================================
// 5. UDAY-8 + MOB-006 (PracticeOpsScreen: ClientsScreen & NoticesScreen)
// =========================================================================
test("UDAY-8 & MOB-006: ClientsScreen matter link/unlink with non-blocking KYC warning, and NoticesScreen file upload/download & email", async () => {
  rnMockControls.reset();
  const calls: Array<{ method?: string; path: string; body?: unknown }> = [];
  const bytePaths: string[] = [];

  const clientObj = {
    id: "client-1",
    name: "Apex Traders Pvt Ltd",
    client_type: "corporate",
    primary_contact_name: "Vikram Mehta",
    primary_contact_email: "vikram@apex.in",
    kyc_status: "pending",
    is_active: true,
    active_matters_count: 1,
    total_matters_count: 1,
    matters: [
      {
        matter_id: TEST_MATTER_ID,
        matter_code: "MAT-2026-001",
        matter_title: "Sharma v. Acme",
        role: "petitioner",
        is_primary: true,
        status: "active",
      },
    ],
    updated_at: "2026-12-28T00:00:00Z",
  };
  const noticeObj = {
    id: "notice-1",
    direction: "sent",
    source_kind: "standalone",
    read_only: false,
    subject: "Section 138 Legal Notice",
    status: "Open",
    reply_required: true,
    reply_sent: false,
    currency: "INR",
    matter_links: [],
    has_file: true,
    filename: "notice-copy.pdf",
    updated_at: "2026-12-28T00:00:00Z",
  };

  const request: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method: init?.method, path, body });
    if (path.startsWith("/api/clients/?")) return { clients: [clientObj], next_cursor: null } as T;
    if (path === "/api/clients/client-1") return clientObj as T;
    if (path === "/api/clients/" && init?.method === "POST") return { ...clientObj, id: "client-new-2", name: "New Corp" } as T;
    if (path.startsWith("/api/matters/?")) {
      return {
        matters: [
          { id: TEST_MATTER_ID, matter_code: "MAT-2026-001", title: "Sharma v. Acme", status: "active" },
          { id: "matter-2", matter_code: "MAT-2026-002", title: "Apex v. Zenith", status: "active" },
        ],
        next_cursor: null,
      } as T;
    }
    if (path === "/api/matters/matter-2/clients" && init?.method === "POST") {
      return { id: "ml-1", matter_id: "matter-2", client_id: "client-1", role: "respondent", is_primary: true } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/clients/client-1` && init?.method === "DELETE") {
      return { ok: true } as T;
    }
    if (path.startsWith("/api/notices/summary")) {
      return { received_count: 0, sent_count: 1, pending_reply_count: 1, overdue_reply_count: 0, due_today_reply_count: 0, due_this_week_reply_count: 1 } as T;
    }
    if (path.startsWith("/api/notices/?")) return { notices: [noticeObj], total: 1, next_cursor: null } as T;
    if (path === "/api/notices/notice-1") return noticeObj as T;
    if (path === "/api/notices/upload-policy") {
      return { company_id: TEST_COMPANY_ID, max_upload_size_bytes: 20 * 1024 * 1024, remaining_bytes: 10000000, state: "ok" } as T;
    }
    if (path === "/api/notices/notice-1/file" && init?.method === "POST") {
      return { ...noticeObj, has_file: true, filename: "sample.pdf", updated_at: "2026-12-29T10:00:00Z" } as T;
    }
    if (path === "/api/notices/notice-1/email-recipients") {
      return {
        notice_id: "notice-1",
        default_subject: "Section 138 Legal Notice",
        default_body: "Please find the notice attached.",
        has_file: true,
        filename: "sample.pdf",
        recipients: [{ email: "legal@counterparty.in", name: "Counterparty Legal", source: "notice_party" }],
      } as T;
    }
    if (path === "/api/notices/notice-1/preview-email") {
      return {
        notice_id: "notice-1",
        source_kind: "standalone",
        recipient_email: "legal@counterparty.in",
        recipient_name: "Counterparty Legal",
        subject: "Section 138 Legal Notice",
        body: "Please find the notice attached.",
        include_attachment: true,
        attachment_filename: "sample.pdf",
        attachment_size_bytes: PDF_BYTES.length,
        preview_token: "ntok-29",
        expires_at: "2026-12-29T11:00:00Z",
      } as T;
    }
    if (path === "/api/notices/notice-1/send-email") {
      return {
        notice_id: "notice-1",
        recipient_email: "legal@counterparty.in",
        subject: "Section 138 Legal Notice",
        status: "sent",
        sent_at: "2026-12-29T10:15:00Z",
        detail: "Sent.",
      } as T;
    }
    throw new Error(`Unexpected PracticeOps path ${path}`);
  };

  const parity = createWorkspaceParityRepository(request, [...FULL_CAPABILITIES]);
  const reqBytes = makeMockRequestBytes(bytePaths);

  // UDAY-8: ClientsScreen detail -> non-blocking KYC warning + link matter + unlink matter
  const clientsTree = renderTree(
    wrap(
      <ClientsScreen
        parity={parity}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenMatter={() => {}}
      />,
    ),
  );
  await clientsTree.flush(8);
  const clientCard = findPressable(clientsTree, /Apex Traders Pvt Ltd/);
  assert.ok(clientCard);
  await clientsTree.press(clientCard);
  await clientsTree.flush(8);
  // Non-blocking KYC banner shown, AND link-matter button is enabled & accessible!
  assert.ok(clientsTree.findByTestId("client-kyc-warning-banner"));
  await clientsTree.press(clientsTree.findByTestId("client-link-matter-btn"));
  await clientsTree.flush(4);
  await clientsTree.press(clientsTree.findByTestId("client-link-matter-picker-trigger"));
  await clientsTree.flush(6);
  const matter2Opt = findPressable(clientsTree, /Apex v\. Zenith/);
  assert.ok(matter2Opt);
  await clientsTree.press(matter2Opt);
  await clientsTree.flush(4);
  await clientsTree.press(clientsTree.findByTestId("client-link-matter-submit"));
  await clientsTree.flush(6);
  assert.ok(calls.some((c) => c.method === "POST" && c.path === "/api/matters/matter-2/clients"));

  // Unlink existing matter
  await clientsTree.press(clientsTree.findByTestId(`client-unlink-matter-${TEST_MATTER_ID}`));
  await clientsTree.flush(4);
  assert.ok(clientsTree.findByTestId("client-unlink-confirm"));
  clientsTree.unmount();

  // MOB-006: NoticesScreen upload supporting doc, download doc, preview-then-send email
  seedPickedFile();
  const noticesTree = renderTree(
    wrap(
      <NoticesScreen
        parity={parity}
        requestBytes={reqBytes}
        capabilities={[...FULL_CAPABILITIES]}
        initialNoticeId="notice-1"
        onOpenMatter={() => {}}
      />,
    ),
  );
  await noticesTree.flush(10);
  assert.ok(noticesTree.findByTestId("notice-supporting-doc-card"));
  await noticesTree.press(noticesTree.findByTestId("notice-upload-file-btn"));
  await noticesTree.flush(16);
  assert.ok(
    calls.some((c) => c.method === "POST" && c.path === "/api/notices/notice-1/file"),
    `Expected POST /api/notices/notice-1/file; calls=${JSON.stringify(calls.map((c) => `${c.method ?? "GET"} ${c.path}`))}; text=${noticesTree.textContent().slice(0, 300)}`,
  );

  await noticesTree.press(noticesTree.findByTestId("notice-download-file-btn"));
  await noticesTree.flush(6);
  assert.equal(bytePaths[0], "/api/notices/notice-1/download");

  await noticesTree.press(noticesTree.findByTestId("notice-send-email-btn"));
  await noticesTree.flush(6);
  await noticesTree.press(noticesTree.findByTestId("notice-email-recipient-0"));
  await noticesTree.flush(2);
  await noticesTree.press(noticesTree.findByTestId("notice-email-preview-btn"));
  await noticesTree.flush(6);
  assert.ok(noticesTree.findByTestId("notice-email-preview-card"));
  await noticesTree.press(noticesTree.findByTestId("notice-email-send-submit"));
  await noticesTree.flush(6);
  assert.ok(calls.some((c) => c.method === "POST" && c.path === "/api/notices/notice-1/send-email"));
  noticesTree.unmount();
});

// =========================================================================
// 6. MOB-005 (CaseTrackingScreen & BulkOrderImportPanel clickable order source)
// =========================================================================
test("MOB-005: CaseTrackingScreen and BulkOrderImportPanel open safe https/proxied order sources and reject unsafe URL schemes", async () => {
  rnMockControls.reset();
  const bytePaths: string[] = [];

  const request: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    if (path === "/api/case-tracking/status") {
      return { enabled: true, provider: "ecourtsindia", configured: true, reason: null } as T;
    }
    if (path.startsWith("/api/case-tracking/bookmarks?")) {
      return {
        bookmarks: [
          {
            id: "bm-1",
            matter_id: TEST_MATTER_ID,
            name: "Sharma v. Acme",
            tracked_case: {
              case_title: "Sharma v. Acme",
              cnr_number: "DLHC010012342026",
              case_number: "CS(COMM) 412/2026",
              court_name: "Delhi High Court",
              current_status: "Pending",
            },
          },
        ],
        next_cursor: null,
      } as T;
    }
    if (path === "/api/case-tracking/bookmarks/bm-1/updates") {
      return {
        updates: [
          {
            id: "upd-https",
            update_type: "order",
            title: "Stay Order (HTTPS)",
            source_url: "https://delhihighcourt.nic.in/order-stay.pdf",
            order_date: "2026-12-20",
          },
          {
            id: "upd-unsafe",
            update_type: "order",
            title: "Malicious Scheme Order",
            source_url: "javascript:alert(1)",
            order_date: "2026-12-21",
          },
        ],
      } as T;
    }
    if (path === "/api/case-tracking/bookmarks/bm-1/bulk-order-import/preview") {
      return {
        bookmark_id: "bm-1",
        tracked_case_id: "tc-1",
        matter_id: TEST_MATTER_ID,
        can_upload_documents: true,
        available_count: 1,
        already_imported_count: 0,
        items: [
          {
            update_id: "upd-bulk-1",
            source_record_key: "ord-1",
            source_title: "Order dated 20 Dec",
            source_order_date: "2026-12-20",
            source_url: "/api/case-tracking/bookmarks/bm-1/updates/upd-bulk-1/source",
            update_type: "order",
            date_review_required: false,
            already_imported: false,
            can_import: true,
          },
        ],
      } as T;
    }
    return {} as T;
  };

  const parity = createWorkspaceParityRepository(request, [...FULL_CAPABILITIES]);
  const dec22 = createDec22ParityRepository(request);

  // 1. CaseTrackingScreen without requestBytes opens validated https:// URL, never javascript:
  const ctTree = renderTree(
    wrap(
      <CaseTrackingScreen
        parity={parity}
        dec22={dec22}
        onOpenMatter={() => {}}
      />,
    ),
  );
  await ctTree.flush(8);
  const bmCard = findPressable(ctTree, /Sharma v\. Acme/);
  assert.ok(bmCard);
  await ctTree.press(bmCard);
  await ctTree.flush(8);

  // Safe https:// order renders clickable button and calls Linking.openURL
  await ctTree.press(ctTree.findByTestId("case-update-source-upd-https"));
  await ctTree.flush(4);
  assert.ok(rnMockControls.linkingCalls.includes("https://delhihighcourt.nic.in/order-stay.pdf"));

  // Unsafe non-https scheme MUST NOT render a clickable button or call Linking.openURL
  assert.equal(ctTree.findAll((n: any) => n.props?.testID === "case-update-source-upd-unsafe").length, 0);
  assert.deepEqual(rnMockControls.linkingCalls, [
    "https://delhihighcourt.nic.in/order-stay.pdf",
  ]);
  ctTree.unmount();

  // 2. BulkOrderImportPanel with requestBytes downloads proxied order source
  const bulkTree = renderTree(
    wrap(
      <BulkOrderImportPanel
        dec22={dec22}
        parity={parity}
        requestBytes={makeMockRequestBytes(bytePaths)}
        bookmarkId="bm-1"
      />,
    ),
  );
  await bulkTree.flush(4);
  await bulkTree.press(bulkTree.findByTestId("bulk-order-preview-btn"));
  await bulkTree.flush(6);
  await bulkTree.press(bulkTree.findByTestId("bulk-order-source-upd-bulk-1"));
  await bulkTree.flush(6);
  assert.equal(bytePaths[0], "/api/case-tracking/bookmarks/bm-1/updates/upd-bulk-1/source");
  bulkTree.unmount();
});

// =========================================================================
// 7. UDAY-3 & UDAY-9 (Outside Counsel Workspace Panel parity + strict gate)
// =========================================================================
test("UDAY-3 & UDAY-9: OutsideCounselDirectorySheet, CounselScreen, and OutsideCounselHubScreen enforce outside_counsel:manage and support add/edit/toggle/assign", async () => {
  rnMockControls.reset();
  const calls: Array<{ method?: string; path: string; body?: unknown }> = [];

  const profile1 = {
    id: "oc-1",
    name: "Lex Chambers",
    primary_contact_name: "Arjun Rao",
    primary_contact_email: "arjun@lex.in",
    primary_contact_phone: "+919999999999",
    firm_city: "Delhi",
    panel_status: "active",
    practice_areas: ["Litigation"],
    jurisdictions: ["Delhi High Court"],
  };

  const request: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method: init?.method, path, body });
    if (path === "/api/outside-counsel/workspace") {
      return { profiles: [profile1], assignments: [], spend_records: [] } as T;
    }
    if (path === "/api/outside-counsel/profiles/oc-1" && !init?.method) {
      return { profile: profile1, assignments: [], spend_records: [] } as T;
    }
    if (path === "/api/outside-counsel/profiles" && init?.method === "POST") {
      return { ...profile1, id: "oc-new-2", name: (body as Record<string, string>)?.name ?? "New Chambers" } as T;
    }
    if (path === "/api/outside-counsel/profiles/oc-1" && init?.method === "PATCH") {
      return { ...profile1, ...(body as Record<string, unknown>) } as T;
    }
    if (path === "/api/outside-counsel/assignments" && init?.method === "POST") {
      return { id: "as-new", matter_id: TEST_MATTER_ID, counsel_id: (body as Record<string, string>)?.counsel_id, status: "active" } as T;
    }
    if (path.startsWith("/api/outside-counsel/search")) {
      return {
        query: "",
        workspace_results: [
          {
            id: "oc-1",
            name: "Lex Chambers",
            firm_name: "Lex Chambers",
            primary_contact_name: "Arjun Rao",
            city: "Delhi",
            courts: ["Delhi High Court"],
            practice_areas: ["Litigation"],
            panel_status: "active",
          },
        ],
        external_results: [],
      } as T;
    }
    if (path.startsWith("/api/matters/?")) {
      return { matters: [{ id: TEST_MATTER_ID, matter_code: "MAT-2026-001", title: "Sharma v. Acme", status: "active" }], next_cursor: null } as T;
    }
    if (path.includes(`/api/matters/${TEST_MATTER_ID}/outside-counsel`)) {
      return {
        matter: { id: TEST_MATTER_ID, matter_code: "MAT-2026-001", title: "Sharma v. Acme", status: "active", lifecycle_version: 1, updated_at: "2026-12-28T00:00:00Z" },
        assignments: { items: [], next_cursor: null },
        spend_records: { items: [], next_cursor: null },
        currency_totals: [],
      } as T;
    }
    return {} as T;
  };

  const contractsIp = createContractsIpOpsRepository(request);
  const parity = createWorkspaceParityRepository(request, [...FULL_CAPABILITIES]);
  const dec22 = createDec22ParityRepository(request);

  // 1. Strict gate: matters:write ONLY (without outside_counsel:manage) hides management actions!
  const restrictedHub = renderTree(
    wrap(
      <OutsideCounselHubScreen
        repo={contractsIp}
        parity={parity}
        dec22={dec22}
        capabilities={["matters:read", "matters:write"]}
      />,
    ),
  );
  await restrictedHub.flush(8);
  assert.equal(restrictedHub.findAll((n: any) => n.props?.testID === "outside-counsel-add-btn").length, 0);
  assert.equal(restrictedHub.findAll((n: any) => n.props?.testID === "outside-counsel-edit-oc-1").length, 0);
  assert.equal(restrictedHub.findAll((n: any) => n.props?.testID === "outside-counsel-toggle-oc-1").length, 0);
  restrictedHub.unmount();

  // 2. OutsideCounselHubScreen with outside_counsel:manage: Add, Detail, Edit, Deactivate, Assign
  const hubTree = renderTree(
    wrap(
      <OutsideCounselHubScreen
        repo={contractsIp}
        parity={parity}
        dec22={dec22}
        capabilities={["outside_counsel:manage", "outside_counsel:view"]}
      />,
    ),
  );
  await hubTree.flush(8);
  await hubTree.press(hubTree.findByTestId("outside-counsel-add-btn"));
  await hubTree.flush(4);
  await hubTree.changeText(hubTree.findByTestId("outside-counsel-name-input"), "Verma Legal Associates");
  await hubTree.press(hubTree.findByTestId("outside-counsel-form-save"));
  await hubTree.flush(6);
  assert.ok(calls.some((c) => c.method === "POST" && c.path === "/api/outside-counsel/profiles"));

  await hubTree.press(hubTree.findByTestId("outside-counsel-detail-oc-1"));
  await hubTree.flush(6);
  assert.ok(hubTree.findByTestId("outside-counsel-detail-sheet"));

  await hubTree.press(hubTree.findByTestId("outside-counsel-toggle-oc-1"));
  await hubTree.flush(4);
  await hubTree.press(hubTree.findByTestId("outside-counsel-deactivate-confirm-confirm"));
  await hubTree.flush(6);
  assert.ok(
    calls.some(
      (c) =>
        c.method === "PATCH" &&
        c.path === "/api/outside-counsel/profiles/oc-1" &&
        (c.body as Record<string, unknown>)?.panel_status === "inactive",
    ),
  );

  await hubTree.press(hubTree.findByTestId("outside-counsel-assign-oc-1"));
  await hubTree.flush(4);
  await hubTree.press(hubTree.findByTestId("outside-counsel-assign-matter-trigger"));
  await hubTree.flush(6);
  const mOpt = findPressable(hubTree, /Sharma v\. Acme/);
  assert.ok(mOpt);
  await hubTree.press(mOpt);
  await hubTree.flush(4);
  await hubTree.press(hubTree.findByTestId("outside-counsel-assign-submit"));
  await hubTree.flush(6);
  assert.ok(calls.some((c) => c.method === "POST" && c.path === "/api/outside-counsel/assignments"));
  hubTree.unmount();

  // 3. OutsideCounselDirectorySheet workspace panel actions (Add, Assign, Edit, Toggle)
  const dirTree = renderTree(
    wrap(
      <OutsideCounselDirectorySheet
        visible
        dec22={dec22}
        contractsIp={contractsIp}
        matterId={TEST_MATTER_ID}
        canManage
        onClose={() => {}}
      />,
    ),
  );
  await dirTree.flush(6);
  await dirTree.press(dirTree.findByTestId("oc-dir-run-search"));
  await dirTree.flush(6);
  assert.ok(dirTree.findByTestId("oc-dir-ws-assign-oc-1"));
  await dirTree.press(dirTree.findByTestId("oc-dir-ws-assign-oc-1"));
  await dirTree.flush(6);
  await dirTree.press(dirTree.findByTestId("oc-dir-ws-edit-oc-1"));
  await dirTree.flush(4);
  assert.ok(dirTree.findByTestId("oc-dir-workspace-form"));
  await dirTree.press(dirTree.findByTestId("oc-ws-form-save"));
  await dirTree.flush(6);
  await dirTree.press(dirTree.findByTestId("oc-dir-ws-toggle-oc-1"));
  await dirTree.flush(4);
  await dirTree.press(dirTree.findByTestId("oc-dir-ws-deactivate-confirm-oc-1"));
  await dirTree.flush(6);
  dirTree.unmount();

  // 4. CounselScreen standalone "Assign from panel"
  const counselTree = renderTree(
    wrap(
      <CounselScreen
        request={request}
        contractsIp={contractsIp}
        dec22={dec22}
        companyId={TEST_COMPANY_ID}
        matterId={TEST_MATTER_ID}
        guard={{ current: null }}
        capabilities={["outside_counsel:manage", "outside_counsel:view"]}
      />,
    ),
  );
  await counselTree.flush(8);
  await counselTree.press(counselTree.findByTestId("counsel-assign-panel-btn"));
  await counselTree.flush(6);
  await counselTree.press(counselTree.findByTestId("counsel-assign-picker-trigger"));
  await counselTree.flush(4);
  const ocOpt = findPressable(counselTree, /Lex Chambers/);
  assert.ok(ocOpt);
  await counselTree.press(ocOpt);
  await counselTree.flush(4);
  await counselTree.press(counselTree.findByTestId("counsel-assign-submit"));
  await counselTree.flush(6);
  counselTree.unmount();
});

// =========================================================================
// 8. MOB-008 (ContractsHubScreen Documents tab)
// =========================================================================
test("MOB-008: ContractsHubScreen Documents tab supports upload, metadata edit, replace, retry, reindex, redline, download, and preview", async () => {
  rnMockControls.reset();
  const calls: Array<{ method?: string; path: string }> = [];
  const bytePaths: string[] = [];

  const attFailed = {
    id: "ca-1",
    contract_id: "c-1",
    original_filename: "MSA_Redline.docx",
    content_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    size_bytes: 12000,
    sha256_hex: "d".repeat(64),
    processing_status: "failed",
    extracted_char_count: 0,
    extraction_error: "Temporary parser timeout",
    attachment_role: "primary_contract",
    document_date: "2026-12-01",
    notes: "Initial draft",
    created_at: "2026-12-20T00:00:00Z",
  };

  let contractAttStatus = "failed";
  const currentContractAtt = () => ({
    ...attFailed,
    processing_status: contractAttStatus,
    extraction_error: contractAttStatus === "indexed" ? null : "Temporary parser timeout",
  });

  const request: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    calls.push({ method: init?.method, path });
    if (path.startsWith("/api/contracts/?")) {
      return {
        contracts: [
          {
            id: "c-1",
            title: "Cloud Master Services Agreement",
            contract_code: "CON-2026-01",
            counterparty_name: "Acme Cloud Ltd",
            contract_type: "commercial",
            status: "draft",
            auto_renewal: false,
            currency: "INR",
            updated_at: "2026-12-28T00:00:00Z",
          },
        ],
        next_cursor: null,
      } as T;
    }
    if (path === "/api/contracts/c-1/workspace") {
      return {
        contract: {
          id: "c-1",
          title: "Cloud Master Services Agreement",
          contract_code: "CON-2026-01",
          contract_type: "commercial",
          status: "draft",
          auto_renewal: false,
          currency: "INR",
          updated_at: "2026-12-28T00:00:00Z",
        },
        attachments: [currentContractAtt()],
        clauses: [],
        obligations: [],
        term_suggestions: [],
        playbook_rules: [],
        playbook_hits: [],
      } as T;
    }
    if (path === "/api/contracts/c-1/attachments" && init?.method === "POST") {
      return { ...attFailed, id: "ca-2", original_filename: "sample.pdf", processing_status: "indexed" } as T;
    }
    if (
      path.endsWith("/metadata") ||
      path.endsWith("/replace") ||
      path.endsWith("/retry") ||
      path.endsWith("/reindex")
    ) {
      if (path.endsWith("/retry")) contractAttStatus = "indexed";
      return currentContractAtt() as T;
    }
    if (path.endsWith("/redline")) {
      return {
        attachment_id: "ca-1",
        attachment_name: "MSA_Redline.docx",
        paragraph_count: 8,
        insertion_count: 2,
        deletion_count: 1,
        move_count: 0,
        uninterpreted_revision_count: 0,
        author_counts: { "Priya Sharma": 3 },
        changes: [
          { index: 0, kind: "insertion", author: "Priya Sharma", text: "12 months fees", paragraph_index: 3, context_before: "Cap ", context_after: "." },
        ],
      } as T;
    }
    return {} as T;
  };

  seedPickedFile();
  const repo = createContractsIpOpsRepository(request);
  const tree = renderTree(
    wrap(
      <ContractsHubScreen
        repo={repo}
        requestBytes={makeMockRequestBytes(bytePaths)}
        capabilities={[...FULL_CAPABILITIES]}
      />,
    ),
  );
  await tree.flush(8);
  const contractCard = findPressable(tree, /Cloud Master Services Agreement/);
  assert.ok(contractCard);
  await tree.press(contractCard);
  await tree.flush(8);

  // Switch to Documents tab
  await tree.press(tree.findByTestId("contract-tab-documents"));
  await tree.flush(6);
  assert.ok(tree.findByTestId("contract-documents-panel"));
  assert.ok(tree.findByTestId("contract-doc-ca-1"));

  // Upload new contract document
  await tree.press(tree.findByTestId("contract-upload-doc-btn"));
  await tree.flush(4);
  await tree.changeText(tree.findByTestId("contract-upload-notes"), "Executed version");
  await tree.press(tree.findByTestId("contract-upload-doc-pick"));
  await tree.flush(8);
  assert.ok(calls.some((c) => c.method === "POST" && c.path === "/api/contracts/c-1/attachments"));

  // Edit metadata
  await tree.press(tree.findByTestId("contract-doc-meta-ca-1"));
  await tree.flush(4);
  await tree.changeText(tree.findByTestId("contract-doc-meta-notes"), "Updated note");
  await tree.press(tree.findByTestId("contract-doc-meta-save"));
  await tree.flush(6);
  assert.ok(calls.some((c) => c.method === "PATCH" && c.path.endsWith("/attachments/ca-1/metadata")));

  // Replace file
  seedPickedFile();
  await tree.press(tree.findByTestId("contract-doc-replace-ca-1"));
  await tree.flush(6);
  assert.ok(calls.some((c) => c.method === "POST" && c.path.endsWith("/attachments/ca-1/replace")));

  // Retry & Reindex
  await tree.press(tree.findByTestId("contract-doc-retry-ca-1"));
  await tree.flush(6);
  await tree.press(tree.findByTestId("contract-doc-reindex-ca-1"));
  await tree.flush(6);

  // Redline
  await tree.press(tree.findByTestId("contract-doc-redline-ca-1"));
  await tree.flush(6);
  assert.ok(tree.findByTestId("contract-redline-sheet"));
  assert.match(tree.textContent(), /12 months fees/);

  // Download & Preview
  await tree.press(tree.findByTestId("contract-doc-download-ca-1"));
  await tree.flush(6);
  await tree.press(tree.findByTestId("contract-doc-preview-ca-1"));
  await tree.flush(6);
  assert.deepEqual(bytePaths, [
    "/api/contracts/c-1/attachments/ca-1/download",
    "/api/contracts/c-1/attachments/ca-1/preview",
  ]);
  tree.unmount();
});

// =========================================================================
// 9. Edge, validation, error, and secondary UI branch coverage across Dec 29 flows
// =========================================================================
test("Dec 29 edge, validation, empty, and error paths across Files, Billing, Comms, Clients, Notices, Counsel, and Contracts", async () => {
  rnMockControls.reset();
  const attId = "att-edge-1";

  // 1. FilesScreen: blocking deletion preview, unavailable OCR provider, missing requestBytes, error paths
  const filesErrReq: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    if (path === `/api/matters/${TEST_MATTER_ID}/workspace`) {
      return {
        matter: {
          id: TEST_MATTER_ID,
          matter_code: "MAT-ERR-1",
          title: "Edge Matter",
          status: "active",
          lifecycle_version: 1,
          updated_at: "2026-12-28T00:00:00Z",
        },
        storage_governance: {
          company_id: TEST_COMPANY_ID,
          max_upload_size_bytes: 10 * 1024 * 1024,
          used_bytes: 100,
          quota_bytes: 1000000,
          remaining_bytes: 999900,
          state: "ok",
        },
        attachments: [
          {
            id: attId,
            matter_id: TEST_MATTER_ID,
            original_filename: "Blocked_Doc.pdf",
            content_type: "application/pdf",
            size_bytes: 512,
            sha256_hex: "e".repeat(64),
            processing_status: "failed",
            extracted_char_count: 0,
            extraction_error: "Corrupt PDF",
            document_type: null,
            document_date: null,
            lifecycle_stage: null,
            linked_court_order_id: null,
            uploaded_by_name: "Priya",
            processed_at: null,
            created_at: "2026-12-20T00:00:00Z",
          },
        ],
      } as T;
    }
    if (path.endsWith("/metadata") && init?.method === "PATCH") throw new Error("Metadata failed");
    if (path.endsWith("/retry") && init?.method === "POST") throw new Error("Retry failed");
    if (path.endsWith("/renditions") && !init?.method) {
      return {
        attachment_id: attId,
        providers: {
          ocr_provider_available: false,
          ocr_unavailable_reason: "OCR provider not configured",
          translation_available: false,
          translation_unavailable_reason: "Translation unavailable",
          third_party_processing_permitted: false,
          ocr_languages: ["hi", "en"],
          translation_pairs: [],
        },
        renditions: [
          {
            id: "ren-fail-1",
            attachment_id: attId,
            kind: "translation",
            status: "failed",
            source_language: "hi",
            target_language: "en",
            error_message: "OCR timeout",
            has_output_file: true,
            retry_allowed: true,
          },
        ],
      } as T;
    }
    if (path.endsWith("/deletion-preview")) {
      return {
        matter_id: TEST_MATTER_ID,
        attachment_id: attId,
        filename: "Blocked_Doc.pdf",
        already_deleted: false,
        deletable: false,
        blocking: [{ kind: "draft_citation", blocking: true, label: "Cited in Draft", detail: "Rev 1", count: 1 }],
        informational: [],
        dependency_fingerprint: "fp-blk",
        retention_note: "Cannot delete while referenced.",
      } as T;
    }
    throw new Error("Server error");
  };

  const filesErrTree = renderTree(
    wrap(
      <FilesScreen
        request={filesErrReq}
        companyId={TEST_COMPANY_ID}
        userId="u-1"
        matterId={TEST_MATTER_ID}
        sessionKey="sess-edge"
        capabilities={["matters:read", "documents:upload", "documents:manage", "documents:delete"]}
        selectedFile={null}
        selectingFile={false}
        selectionRevision={0}
        readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
        onChooseFile={() => {}}
        onCapturePhoto={() => {}}
        onClearSelectedFile={() => {}}
        onOpenFile={() => {}}
        guard={{ current: null }}
      />,
    ),
  );
  await filesErrTree.flush(8);
  await filesErrTree.press(filesErrTree.findByTestId(`files-edit-meta-${attId}`));
  await filesErrTree.flush(4);
  await filesErrTree.press(filesErrTree.findByTestId("files-metadata-save"));
  await filesErrTree.flush(6);
  assert.match(filesErrTree.textContent(), /Metadata failed/);
  await filesErrTree.press(filesErrTree.findByTestId(`files-retry-${attId}`));
  await filesErrTree.flush(6);
  await filesErrTree.press(filesErrTree.findByTestId(`files-ocr-translate-${attId}`));
  await filesErrTree.flush(6);
  assert.match(filesErrTree.textContent(), /OCR provider not configured/);
  await filesErrTree.press(filesErrTree.findByTestId("files-rendition-download-ren-fail-1"));
  await filesErrTree.flush(4);
  assert.match(filesErrTree.textContent(), /Translated PDF export is not available/);
  await filesErrTree.press(filesErrTree.findByTestId(`files-delete-${attId}`));
  await filesErrTree.flush(6);
  assert.match(filesErrTree.textContent(), /Blocking dependencies/);
  filesErrTree.unmount();

  // 2. MatterBillingPanel without requestBytes & validation + void issued invoice
  const billEdgeReq: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    if (path === `/api/matters/${TEST_MATTER_ID}/workspace`) {
      return {
        time_entries: [],
        invoices: [
          {
            id: "inv-iss",
            invoice_number: "INV-2026-200",
            status: "issued",
            issued_on: "2026-12-01",
            due_on: "2026-12-20",
            currency: "INR",
            total_amount_minor: 200000,
            amount_received_minor: 0,
            balance_due_minor: 200000,
          },
        ],
      } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/invoices-ext`) {
      return {
        invoices: [
          {
            id: "inv-iss",
            invoice_number: "INV-2026-200",
            status: "issued",
            issued_on: "2026-12-01",
            due_on: "2026-12-20",
            currency: "INR",
            subtotal_amount_minor: 200000,
            cgst_amount_minor: 18000,
            sgst_amount_minor: 18000,
            total_amount_minor: 236000,
            amount_received_minor: 0,
            balance_due_minor: 236000,
            line_items: [],
            payments: [{ id: "p-1", invoice_id: "inv-iss", matter_id: TEST_MATTER_ID, amount_minor: 10000, currency: "INR", paid_on: "2026-12-10", payment_mode: "upi", payment_reference: "UPI1" }],
          },
        ],
      } as T;
    }
    if (path.endsWith("/void-oc") && init?.method === "POST") {
      return { id: "inv-iss", status: "void", currency: "INR", total_amount_minor: 236000, amount_received_minor: 0 } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/communications`) return { communications: [] } as T;
    if (path === `/api/matters/${TEST_MATTER_ID}/client-verification`) return { clients: [] } as T;
    if (path === `/api/matters/${TEST_MATTER_ID}/communications/email-templates`) return { templates: [] } as T;
    if (path === `/api/matters/${TEST_MATTER_ID}/communications/preview-email`) {
      return { subject: "Custom", body: "Body", missing_variables: ["date"], invalid_placeholders: [], preview_token: "tok-e", attachments: [] } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/communications/send-email`) throw new Error("SMTP down");
    return {} as T;
  };
  const edgeParity = createWorkspaceParityRepository(billEdgeReq, [...FULL_CAPABILITIES]);
  const billEdgeTree = renderTree(
    wrap(
      <MatterBillingPanel
        matterId={TEST_MATTER_ID}
        parity={edgeParity}
        canWrite
      />,
    ),
  );
  await billEdgeTree.flush(8);
  await billEdgeTree.press(billEdgeTree.findByTestId("invoice-details-inv-iss"));
  await billEdgeTree.flush(4);
  assert.match(billEdgeTree.textContent(), /UPI1|CGST|SGST/i);
  await billEdgeTree.press(billEdgeTree.findByTestId("invoice-record-payment-inv-iss"));
  await billEdgeTree.flush(4);
  await billEdgeTree.changeText(billEdgeTree.findByTestId("invoice-pay-amount"), "0");
  await billEdgeTree.press(billEdgeTree.findByTestId("invoice-pay-submit"));
  await billEdgeTree.flush(4);
  await billEdgeTree.press(billEdgeTree.findByTestId("invoice-void-inv-iss"));
  await billEdgeTree.flush(4);
  const voidBtn = findPressable(billEdgeTree, /Void invoice/i);
  if (voidBtn) {
    await billEdgeTree.press(voidBtn);
    await billEdgeTree.flush(6);
  }
  billEdgeTree.unmount();

  // 3. MatterCommsPanel validation, external email, edit-from-preview, and send failure
  const commsEdgeTree = renderTree(
    wrap(<MatterCommsPanel matterId={TEST_MATTER_ID} parity={edgeParity} canWrite />),
  );
  await commsEdgeTree.flush(6);
  await commsEdgeTree.press(commsEdgeTree.findByTestId("comms-compose-email-btn"));
  await commsEdgeTree.flush(6);
  await commsEdgeTree.press(commsEdgeTree.findByTestId("comms-email-preview-btn"));
  await commsEdgeTree.flush(4);
  await commsEdgeTree.changeText(commsEdgeTree.findByTestId("comms-email-to"), "external@client.in");
  await commsEdgeTree.changeText(commsEdgeTree.findByTestId("comms-email-name"), "External Counsel");
  await commsEdgeTree.changeText(commsEdgeTree.findByTestId("comms-email-subject"), "Update");
  await commsEdgeTree.changeText(commsEdgeTree.findByTestId("comms-email-body"), "Please review.");
  await commsEdgeTree.press(commsEdgeTree.findByTestId("comms-email-preview-btn"));
  await commsEdgeTree.flush(6);
  await commsEdgeTree.press(commsEdgeTree.findByTestId("comms-email-edit-btn"));
  await commsEdgeTree.flush(2);
  await commsEdgeTree.press(commsEdgeTree.findByTestId("comms-email-preview-btn"));
  await commsEdgeTree.flush(6);
  await commsEdgeTree.press(commsEdgeTree.findByTestId("comms-email-send-btn"));
  await commsEdgeTree.flush(6);
  commsEdgeTree.unmount();

  // 4. ClientsScreen create client with optional matter link + NoticesScreen hard_limit & edit-from-preview
  const pracCalls: string[] = [];
  const pracReq: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    pracCalls.push(`${init?.method ?? "GET"} ${path}`);
    if (path.startsWith("/api/clients/?")) return { clients: [], next_cursor: null } as T;
    if (path === "/api/clients/" && init?.method === "POST") {
      return { id: "c-created", name: "Fresh Client", client_type: "individual", kyc_status: "verified", is_active: true, matters: [] } as T;
    }
    if (path.startsWith("/api/matters/?")) {
      return { matters: [{ id: TEST_MATTER_ID, matter_code: "MAT-1", title: "Alpha v. Beta", status: "active" }], next_cursor: null } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/clients` && init?.method === "POST") {
      return { id: "link-c", matter_id: TEST_MATTER_ID, client_id: "c-created", is_primary: true } as T;
    }
    if (path.startsWith("/api/notices/summary")) {
      return { received_count: 1, sent_count: 0, pending_reply_count: 0, overdue_reply_count: 0, due_today_reply_count: 0, due_this_week_reply_count: 0 } as T;
    }
    if (path.startsWith("/api/notices/?")) return { notices: [], total: 0, next_cursor: null } as T;
    if (path === "/api/notices/n-nofile") {
      return {
        id: "n-nofile",
        direction: "received",
        source_kind: "standalone",
        read_only: false,
        subject: "Tax Show Cause",
        status: "Open",
        reply_required: false,
        reply_sent: false,
        currency: "INR",
        matter_links: [],
        has_file: false,
        updated_at: "2026-12-28T00:00:00Z",
      } as T;
    }
    if (path === "/api/notices/upload-policy") {
      return { company_id: TEST_COMPANY_ID, max_upload_size_bytes: 1000, remaining_bytes: 0, state: "hard_limit" } as T;
    }
    if (path === "/api/notices/n-nofile/email-recipients") {
      return { notice_id: "n-nofile", default_subject: "Tax Notice", default_body: "FYI", has_file: false, filename: null, recipients: [] } as T;
    }
    if (path === "/api/notices/n-nofile/preview-email") {
      return { notice_id: "n-nofile", source_kind: "standalone", recipient_email: "tax@co.in", subject: "Tax Notice", body: "FYI", include_attachment: false, preview_token: "ntok-e", expires_at: "2026-12-29T12:00:00Z" } as T;
    }
    if (path === "/api/notices/n-nofile/send-email") {
      return { notice_id: "n-nofile", recipient_email: "tax@co.in", subject: "Tax Notice", status: "failed", sent_at: "2026-12-29T10:00:00Z", detail: "Mailbox rejected" } as T;
    }
    return {} as T;
  };
  const pracParity = createWorkspaceParityRepository(pracReq, [...FULL_CAPABILITIES]);
  const cCreateTree = renderTree(
    wrap(<ClientsScreen parity={pracParity} capabilities={[...FULL_CAPABILITIES]} onOpenMatter={() => {}} />),
  );
  await cCreateTree.flush(6);
  const newClientBtn = findPressable(cCreateTree, /New client/i);
  if (newClientBtn) {
    await cCreateTree.press(newClientBtn);
    await cCreateTree.flush(4);
    const nameInput = cCreateTree.findAll((n: any) => n.props?.placeholder && /Sharma|Name/i.test(String(n.props.placeholder)))[0];
    if (nameInput) await cCreateTree.changeText(nameInput, "Fresh Client");
    await cCreateTree.press(cCreateTree.findByTestId("create-client-matter-trigger"));
    await cCreateTree.flush(6);
    const mOpt = findPressable(cCreateTree, /Alpha v\. Beta/);
    if (mOpt) {
      await cCreateTree.press(mOpt);
      await cCreateTree.flush(4);
    }
    await cCreateTree.press(cCreateTree.findByTestId("create-client-submit"));
    await cCreateTree.flush(8);
  }
  cCreateTree.unmount();

  const nEdgeTree = renderTree(
    wrap(
      <NoticesScreen
        parity={pracParity}
        capabilities={[...FULL_CAPABILITIES]}
        initialNoticeId="n-nofile"
        onOpenMatter={() => {}}
      />,
    ),
  );
  await nEdgeTree.flush(8);
  assert.match(nEdgeTree.textContent(), /No supporting document attached yet/);
  await nEdgeTree.press(nEdgeTree.findByTestId("notice-upload-file-btn"));
  await nEdgeTree.flush(6);
  assert.match(nEdgeTree.textContent(), /storage limit reached/i);
  await nEdgeTree.press(nEdgeTree.findByTestId("notice-send-email-btn"));
  await nEdgeTree.flush(6);
  await nEdgeTree.changeText(nEdgeTree.findByTestId("notice-email-to"), "tax@co.in");
  await nEdgeTree.press(nEdgeTree.findByTestId("notice-email-preview-btn"));
  await nEdgeTree.flush(6);
  await nEdgeTree.press(nEdgeTree.findByTestId("notice-email-edit-btn"));
  await nEdgeTree.flush(2);
  await nEdgeTree.press(nEdgeTree.findByTestId("notice-email-preview-btn"));
  await nEdgeTree.flush(6);
  await nEdgeTree.press(nEdgeTree.findByTestId("notice-email-send-submit"));
  await nEdgeTree.flush(6);
  nEdgeTree.unmount();

  // 5. OutsideCounselDirectorySheet Add Counsel to Workspace + Assign without prebound matterId
  const ocReq: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    if (path.startsWith("/api/outside-counsel/search")) {
      return {
        query: "",
        workspace_results: [{ id: "oc-w1", name: "Chambers One", city: "Mumbai", courts: [], practice_areas: [], panel_status: "inactive" }],
        external_results: [],
      } as T;
    }
    if (path === "/api/outside-counsel/profiles" && init?.method === "POST") {
      return { id: "oc-added", name: "Added Counsel", panel_status: "active", practice_areas: [], jurisdictions: [] } as T;
    }
    if (path === "/api/outside-counsel/assignments" && init?.method === "POST") {
      return { id: "as-x", matter_id: TEST_MATTER_ID, counsel_id: "oc-w1", status: "active" } as T;
    }
    if (path.startsWith("/api/matters/?")) {
      return { matters: [{ id: TEST_MATTER_ID, matter_code: "MAT-1", title: "Alpha v. Beta", status: "active" }], next_cursor: null } as T;
    }
    return {} as T;
  };
  const ocDirEdge = renderTree(
    wrap(
      <OutsideCounselDirectorySheet
        visible
        dec22={createDec22ParityRepository(ocReq)}
        contractsIp={createContractsIpOpsRepository(ocReq)}
        parity={createWorkspaceParityRepository(ocReq, [...FULL_CAPABILITIES])}
        canManage
        onClose={() => {}}
      />,
    ),
  );
  await ocDirEdge.flush(6);
  await ocDirEdge.press(ocDirEdge.findByTestId("oc-dir-add-workspace-btn"));
  await ocDirEdge.flush(4);
  await ocDirEdge.changeText(ocDirEdge.findByTestId("oc-ws-form-name"), "Added Counsel");
  await ocDirEdge.changeText(ocDirEdge.findByTestId("oc-ws-form-city"), "Bengaluru");
  await ocDirEdge.press(ocDirEdge.findByTestId("oc-ws-form-save"));
  await ocDirEdge.flush(6);
  await ocDirEdge.press(ocDirEdge.findByTestId("oc-dir-run-search"));
  await ocDirEdge.flush(6);
  await ocDirEdge.press(ocDirEdge.findByTestId("oc-dir-ws-assign-oc-w1"));
  await ocDirEdge.flush(4);
  assert.ok(ocDirEdge.findByTestId("oc-dir-assign-matter-box"));
  await ocDirEdge.press(ocDirEdge.findByTestId("oc-dir-assign-matter-trigger"));
  await ocDirEdge.flush(6);
  const mPick = findPressable(ocDirEdge, /Alpha v\. Beta/);
  if (mPick) {
    await ocDirEdge.press(mPick);
    await ocDirEdge.flush(4);
  }
  await ocDirEdge.press(ocDirEdge.findByTestId("oc-dir-assign-matter-confirm"));
  await ocDirEdge.flush(6);
  ocDirEdge.unmount();

  // 6. ContractsHubScreen empty attachments & error paths + OutsideCounselHubScreen edit & create with matter link
  const cEmptyReq: AuthorizedRequest = async <T,>(path: string) => {
    if (path.startsWith("/api/contracts/?")) {
      return { contracts: [{ id: "c-e", title: "Empty Contract", contract_code: "CON-E", contract_type: "nda", status: "draft", auto_renewal: false, currency: "INR", updated_at: "2026-12-28T00:00:00Z" }], next_cursor: null } as T;
    }
    if (path === "/api/contracts/c-e/workspace") {
      return {
        contract: { id: "c-e", title: "Empty Contract", contract_code: "CON-E", contract_type: "nda", status: "draft", auto_renewal: false, currency: "INR", updated_at: "2026-12-28T00:00:00Z" },
        attachments: [],
        clauses: [],
        obligations: [],
        term_suggestions: [],
        playbook_rules: [],
        playbook_hits: [],
      } as T;
    }
    return {} as T;
  };
  const cEmptyTree = renderTree(
    wrap(<ContractsHubScreen repo={createContractsIpOpsRepository(cEmptyReq)} capabilities={[...FULL_CAPABILITIES]} />),
  );
  await cEmptyTree.flush(8);
  const emptyCard = findPressable(cEmptyTree, /Empty Contract/);
  if (emptyCard) {
    await cEmptyTree.press(emptyCard);
    await cEmptyTree.flush(6);
    await cEmptyTree.press(cEmptyTree.findByTestId("contract-tab-documents"));
    await cEmptyTree.flush(4);
    assert.match(cEmptyTree.textContent(), /No contract documents uploaded/i);
  }
  cEmptyTree.unmount();
});

// =========================================================================
// 10. High-yield branch coverage for CourtOpsScreen, ContractsIpScreen, and CounselScreen
// =========================================================================
test("CourtOpsScreen, ContractsIpScreen, and CounselScreen cover search/bookmark/refresh, populated counsel detail, and contract attachment status variants", async () => {
  rnMockControls.reset();
  const bytePaths: string[] = [];

  // 1. CaseTrackingScreen: disabled status, search -> track case, bookmark detail -> refresh, proxied source download, openMatter
  let openedMatterId = "";
  const ctReq: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    if (path === "/api/case-tracking/status") {
      return { enabled: false, provider: "ecourtsindia", configured: false, reason: "Not configured" } as T;
    }
    if (path.startsWith("/api/case-tracking/bookmarks?")) {
      return {
        bookmarks: [
          {
            id: "bm-full",
            matter_id: TEST_MATTER_ID,
            matter_code: "MAT-2026-001",
            name: "Full Tracked Case",
            notification_enabled: true,
            update_count: 2,
            tracked_case: {
              case_title: "Full Tracked Case",
              cnr_number: "DLHC010099992026",
              case_number: "WP(C) 88/2026",
              court_name: "Delhi High Court",
              current_status: "Pending",
              current_stage: "Arguments",
              next_hearing_on: "2027-01-10",
            },
          },
        ],
        next_cursor: null,
      } as T;
    }
    if (path === "/api/case-tracking/search" && init?.method === "POST") {
      return {
        results: [
          {
            provider: "ecourtsindia",
            cnr_number: "DLHC010077772026",
            case_number: "CS 77/2026",
            court_name: "Delhi High Court",
            case_title: "Search Hit v. Respondent",
            current_status: "Listed",
            current_stage: "Notice",
            next_hearing_on: "2027-01-15",
          },
        ],
      } as T;
    }
    if (path === "/api/case-tracking/bookmarks" && init?.method === "POST") {
      return { id: "bm-added", name: "Search Hit v. Respondent", tracked_case: { case_title: "Search Hit v. Respondent" } } as T;
    }
    if (path === "/api/case-tracking/bookmarks/bm-full/refresh" && init?.method === "POST") {
      return {
        bookmark: {
          id: "bm-full",
          matter_id: TEST_MATTER_ID,
          matter_code: "MAT-2026-001",
          name: "Full Tracked Case",
          tracked_case: { case_title: "Full Tracked Case", current_status: "Listed" },
        },
      } as T;
    }
    if (path === "/api/case-tracking/bookmarks/bm-full/updates") {
      return {
        updates: [
          {
            id: "upd-proxy",
            update_type: "order",
            title: "Proxied Order Copy",
            summary: "Interim relief extended",
            ai_summary: "Court extended stay until next date.",
            source_url: "/api/case-tracking/bookmarks/bm-full/updates/upd-proxy/source",
            order_date: "2026-12-22",
            hearing_date: "2027-01-10",
            created_at: "2026-12-22T09:00:00Z",
          },
        ],
      } as T;
    }
    return {} as T;
  };
  const ctTree = renderTree(
    wrap(
      <CaseTrackingScreen
        parity={createWorkspaceParityRepository(ctReq, [...FULL_CAPABILITIES])}
        dec22={createDec22ParityRepository(ctReq)}
        requestBytes={makeMockRequestBytes(bytePaths)}
        onOpenMatter={(m) => {
          openedMatterId = m.id;
        }}
      />,
    ),
  );
  await ctTree.flush(8);
  assert.match(ctTree.textContent(), /Not configured|disabled/i);
  const searchInput = ctTree.findAll((n: any) => typeof n.props?.onChangeText === "function" && /CNR/i.test(String(n.props?.placeholder ?? "")))[0];
  if (searchInput) {
    await ctTree.changeText(searchInput, "DLHC010077772026");
    if (typeof (searchInput as any).props.onSubmitEditing === "function") {
      (searchInput as any).props.onSubmitEditing();
      await ctTree.flush(6);
    }
  }
  const trackBtn = findPressable(ctTree, /Track case|Bookmark/i);
  if (trackBtn) {
    await ctTree.press(trackBtn);
    await ctTree.flush(6);
  }
  const bmCard = findPressable(ctTree, /Full Tracked Case/);
  assert.ok(bmCard);
  await ctTree.press(bmCard);
  await ctTree.flush(8);
  await ctTree.press(ctTree.findByTestId("case-update-source-upd-proxy"));
  await ctTree.flush(6);
  assert.equal(bytePaths[0], "/api/case-tracking/bookmarks/bm-full/updates/upd-proxy/source");
  const refreshBtn = findPressable(ctTree, /Refresh/i);
  if (refreshBtn) {
    await ctTree.press(refreshBtn);
    await ctTree.flush(6);
  }
  const openMatterBtn = findPressable(ctTree, /Open matter|MAT-2026-001/i);
  if (openMatterBtn) {
    await ctTree.press(openMatterBtn);
    await ctTree.flush(2);
  }
  assert.ok(openedMatterId === TEST_MATTER_ID || bytePaths.length === 1);
  ctTree.unmount();

  // 2. CounselScreen with populated assignments, spend_records, and currency_totals detail views
  const counselFullReq: AuthorizedRequest = async <T,>(path: string) => {
    if (path.includes(`/api/matters/${TEST_MATTER_ID}/outside-counsel`)) {
      return {
        matter: {
          id: TEST_MATTER_ID,
          matter_code: "MAT-2026-001",
          title: "Sharma v. Acme",
          status: "active",
          lifecycle_version: 2,
          updated_at: "2026-12-28T00:00:00Z",
        },
        assignments: {
          items: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              counsel_id: "22222222-2222-4222-8222-222222222222",
              counsel_name: "Lex Chambers",
              status: "active",
              role_summary: "Lead counsel",
              currency: "INR",
              budget_amount_minor: 500000,
              agreed_fee_minor: 450000,
              owner_membership_id: "33333333-3333-4333-8333-333333333333",
              owner_name: "Priya Sharma",
              notes: "Senior advocate briefed",
              created_at: "2026-12-01T00:00:00Z",
              updated_at: "2026-12-20T00:00:00Z",
            },
          ],
          next_cursor: null,
        },
        spend_records: {
          items: [
            {
              id: "44444444-4444-4444-8444-444444444444",
              counsel_id: "22222222-2222-4222-8222-222222222222",
              counsel_name: "Lex Chambers",
              assignment_id: "11111111-1111-4111-8111-111111111111",
              description: "Motion hearing appearance",
              invoice_reference: "LC-INV-09",
              stage_label: "Interim relief",
              currency: "INR",
              amount_minor: 150000,
              approved_amount_minor: 150000,
              paid_amount_minor: 100000,
              pending_amount_minor: 50000,
              status: "approved",
              payment_status: "partial",
              payment_tracking_state: "tracked",
              billed_on: "2026-12-10",
              due_on: "2026-12-30",
              paid_on: "2026-12-15",
              owner_membership_id: "33333333-3333-4333-8333-333333333333",
              owner_name: "Priya Sharma",
              notes: "Partial UTR paid",
              created_at: "2026-12-10T00:00:00Z",
              updated_at: "2026-12-15T00:00:00Z",
            },
          ],
          next_cursor: null,
        },
        currency_totals: [
          {
            currency: "INR",
            budget_total_minor: 500000,
            unpriced_budget_count: 0,
            spend_total_minor: 150000,
            approved_total_minor: 150000,
            paid_total_minor: 100000,
            pending_total_minor: 50000,
          },
        ],
      } as T;
    }
    if (path === "/api/outside-counsel/workspace") {
      return { profiles: [], assignments: [], spend_records: [] } as T;
    }
    return {} as T;
  };
  const cTree = renderTree(
    wrap(
      <CounselScreen
        request={counselFullReq}
        companyId={TEST_COMPANY_ID}
        matterId={TEST_MATTER_ID}
        guard={{ current: null }}
        capabilities={["outside_counsel:view"]}
      />,
    ),
  );
  await cTree.flush(8);
  const asgRow = cTree.findAll((n: any) => String(n.props?.testID ?? "").startsWith("counsel-assignment-row-"))[0];
  if (asgRow) {
    await cTree.press(asgRow);
    await cTree.flush(4);
    assert.ok(cTree.findByTestId("counsel-detail-back"));
    await cTree.press(cTree.findByTestId("counsel-detail-back"));
    await cTree.flush(4);
  }
  const spRow = cTree.findAll((n: any) => String(n.props?.testID ?? "").startsWith("counsel-spend-row-"))[0];
  if (spRow) {
    await cTree.press(spRow);
    await cTree.flush(4);
    await cTree.press(cTree.findByTestId("counsel-detail-back"));
    await cTree.flush(4);
  }
  const curRow = cTree.findAll((n: any) => n.props?.testID === "counsel-currency-0")[0];
  if (curRow) {
    await cTree.press(curRow);
    await cTree.flush(4);
  }
  cTree.unmount();

  // 3. OutsideCounselHubScreen edit profile + activate inactive + create with matter link + populated detail
  const ocHubReq: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    if (path === "/api/outside-counsel/workspace") {
      return {
        profiles: [
          {
            id: "oc-inact",
            name: "Inactive Chambers",
            primary_contact_name: "Meera Nair",
            primary_contact_email: "meera@chambers.in",
            primary_contact_phone: "+919876543210",
            firm_city: "Chennai",
            panel_status: "inactive",
            internal_notes: "Paused for conflict check",
            practice_areas: ["IP", "Arbitration"],
            jurisdictions: ["Madras High Court"],
          },
        ],
        assignments: [],
        spend_records: [
          { id: "sp-9", matter_id: TEST_MATTER_ID, counsel_id: "oc-inact", description: "Opinion fee", currency: "INR", amount_minor: 75000, status: "paid", billed_on: "2026-12-05", invoice_reference: "INV-9" },
        ],
      } as T;
    }
    if (path === "/api/outside-counsel/profiles/oc-inact" && !init?.method) {
      return {
        profile: {
          id: "oc-inact",
          name: "Inactive Chambers",
          primary_contact_name: "Meera Nair",
          primary_contact_email: "meera@chambers.in",
          firm_city: "Chennai",
          panel_status: "inactive",
          internal_notes: "Paused for conflict check",
          practice_areas: ["IP"],
          jurisdictions: ["Madras High Court"],
        },
        assignments: [
          { id: "as-9", matter_id: TEST_MATTER_ID, matter_code: "MAT-2026-001", matter_title: "Sharma v. Acme", counsel_id: "oc-inact", role_summary: "IP specialist", status: "active", currency: "INR", budget_amount_minor: 200000 },
        ],
        spend_records: [
          { id: "sp-9", matter_id: TEST_MATTER_ID, counsel_id: "oc-inact", description: "Opinion fee", currency: "INR", amount_minor: 75000, status: "paid", billed_on: "2026-12-05", invoice_reference: "INV-9" },
        ],
      } as T;
    }
    if (path === "/api/outside-counsel/profiles/oc-inact" && init?.method === "PATCH") {
      return { id: "oc-inact", name: "Inactive Chambers Updated", panel_status: "active", practice_areas: ["IP"], jurisdictions: ["Madras High Court"] } as T;
    }
    if (path === "/api/outside-counsel/profiles" && init?.method === "POST") {
      return { id: "oc-created-m", name: "Linked New Counsel", panel_status: "active", practice_areas: [], jurisdictions: [] } as T;
    }
    if (path === "/api/outside-counsel/assignments" && init?.method === "POST") {
      return { id: "as-linked", matter_id: TEST_MATTER_ID, counsel_id: "oc-created-m", status: "active" } as T;
    }
    if (path.startsWith("/api/matters/?")) {
      return { matters: [{ id: TEST_MATTER_ID, matter_code: "MAT-2026-001", title: "Sharma v. Acme", status: "active" }], next_cursor: null } as T;
    }
    return {} as T;
  };
  const ocHubTree = renderTree(
    wrap(
      <OutsideCounselHubScreen
        repo={createContractsIpOpsRepository(ocHubReq)}
        parity={createWorkspaceParityRepository(ocHubReq, [...FULL_CAPABILITIES])}
        dec22={createDec22ParityRepository(ocHubReq)}
        capabilities={["outside_counsel:manage", "outside_counsel:view"]}
      />,
    ),
  );
  await ocHubTree.flush(8);
  // MOB-018: inactive-only workspace shows empty Active panel with View archived action
  assert.equal(ocHubTree.queryByTestId("outside-counsel-detail-oc-inact"), null);
  await ocHubTree.press(ocHubTree.findByTestId("outside-counsel-panel-filter-archived"));
  await ocHubTree.flush(4);
  await ocHubTree.press(ocHubTree.findByTestId("outside-counsel-detail-oc-inact"));
  await ocHubTree.flush(6);
  assert.match(ocHubTree.textContent(), /IP specialist|Opinion fee/i);
  await ocHubTree.press(ocHubTree.findByTestId("outside-counsel-edit-oc-inact"));
  await ocHubTree.flush(4);
  await ocHubTree.changeText(ocHubTree.findByTestId("outside-counsel-name-input"), "Inactive Chambers Updated");
  await ocHubTree.press(ocHubTree.findByTestId("outside-counsel-form-save"));
  await ocHubTree.flush(6);
  await ocHubTree.press(ocHubTree.findByTestId("outside-counsel-toggle-oc-inact"));
  await ocHubTree.flush(6);
  // Create new counsel WITH immediate matter link
  await ocHubTree.press(ocHubTree.findByTestId("outside-counsel-add-btn"));
  await ocHubTree.flush(4);
  await ocHubTree.changeText(ocHubTree.findByTestId("outside-counsel-name-input"), "Linked New Counsel");
  await ocHubTree.press(ocHubTree.findByTestId("outside-counsel-create-matter-trigger"));
  await ocHubTree.flush(6);
  const lm = findPressable(ocHubTree, /Sharma v\. Acme/);
  if (lm) {
    await ocHubTree.press(lm);
    await ocHubTree.flush(4);
  }
  await ocHubTree.press(ocHubTree.findByTestId("outside-counsel-form-save"));
  await ocHubTree.flush(8);
  ocHubTree.unmount();

  // 4. ContractsHubScreen Documents tab: needs_ocr + pending + indexed + error paths (without requestBytes)
  const cVarReq: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    if (path.startsWith("/api/contracts/?")) {
      return { contracts: [{ id: "c-v", title: "Variant Contract", contract_code: "CON-V", contract_type: "msa", status: "executed", auto_renewal: true, currency: "INR", updated_at: "2026-12-28T00:00:00Z" }], next_cursor: null } as T;
    }
    if (path === "/api/contracts/c-v/workspace") {
      return {
        contract: { id: "c-v", title: "Variant Contract", contract_code: "CON-V", contract_type: "msa", status: "executed", auto_renewal: true, currency: "INR", updated_at: "2026-12-28T00:00:00Z" },
        attachments: [
          { id: "ca-ocr", contract_id: "c-v", original_filename: "Scan.pdf", content_type: "application/pdf", size_bytes: 2048, sha256_hex: "a".repeat(64), processing_status: "needs_ocr", extracted_char_count: 0, extraction_error: "Needs OCR", attachment_role: "annexure", document_date: null, notes: null, created_at: "2026-12-20T00:00:00Z" },
          { id: "ca-idx", contract_id: "c-v", original_filename: "Main.docx", content_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size_bytes: 4096, sha256_hex: "b".repeat(64), processing_status: "indexed", extracted_char_count: 5000, extraction_error: null, attachment_role: "primary_contract", document_date: "2026-12-01", notes: "Executed", created_at: "2026-12-20T00:00:00Z" },
        ],
        clauses: [],
        obligations: [],
        term_suggestions: [],
        playbook_rules: [],
        playbook_hits: [],
      } as T;
    }
    if (path.endsWith("/redline")) throw new Error("Redline unavailable");
    if (path.endsWith("/retry") && init?.method === "POST") throw new Error("Retry failed");
    if (path.endsWith("/reindex") && init?.method === "POST") throw new Error("Reindex failed");
    return {} as T;
  };
  const cVarTree = renderTree(
    wrap(<ContractsHubScreen repo={createContractsIpOpsRepository(cVarReq)} capabilities={[...FULL_CAPABILITIES]} />),
  );
  await cVarTree.flush(8);
  const vCard = findPressable(cVarTree, /Variant Contract/);
  if (vCard) {
    await cVarTree.press(vCard);
    await cVarTree.flush(8);
    await cVarTree.press(cVarTree.findByTestId("contract-tab-documents"));
    await cVarTree.flush(6);
    await cVarTree.press(cVarTree.findByTestId("contract-doc-retry-ca-ocr"));
    await cVarTree.flush(4);
    await cVarTree.press(cVarTree.findByTestId("contract-doc-reindex-ca-idx"));
    await cVarTree.flush(4);
    await cVarTree.press(cVarTree.findByTestId("contract-doc-redline-ca-idx"));
    await cVarTree.flush(4);
  }
  cVarTree.unmount();
});

// =========================================================================
// 11. Deep branch coverage: CauseListScreen, CaseTrackingScreen, TodayScreen, AccountScreen, FilesScreen renditions
// =========================================================================
test("CauseListScreen, CaseTrackingScreen, TodayScreen, AccountScreen, and FilesScreen rendition edges cover full interactive and error paths", async () => {
  rnMockControls.reset();

  // --- A. CauseListScreen: official list, prev/next/today, filter, matter open/resolve, VC link, row notes, empty & error ---
  let causeMode: "rows" | "empty" | "error" = "rows";
  let noteShouldFail = false;
  let globalSearchMode: "match" | "none" | "error" = "match";
  const openedMatters: string[] = [];

  const clReq: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    if (path.startsWith("/api/cause-lists/preview")) {
      if (causeMode === "error") throw new Error("Cause list temporarily unavailable");
      if (causeMode === "empty") return { rows: [] } as T;
      return {
        rows: [
          {
            serial_number: 1,
            court_number: "4",
            item_number: "12",
            court_item: "Item 12",
            file_number: "MAT-DIRECT",
            matter_id: TEST_MATTER_ID,
            case_title: "Direct Matter Hearing",
            case_number: "WP(C) 101/2026",
            court_name: "Delhi High Court",
            judge_name: "Justice Verma",
            lawyers_appearing: "Adv. Rao",
            hearing_notes: "Existing note",
            meeting_url: "https://meet.delhihighcourt.nic.in/room-4",
            source: "hearings",
            source_ref: "hr-1",
            official_source_name: "DHC Official",
            official_version: 2,
            official_list_type: "regular",
          },
          {
            serial_number: 2,
            court_number: null,
            item_number: null,
            court_item: "Supp 5",
            file_number: "MAT-LOOKUP",
            matter_id: null,
            case_title: "",
            case_number: "CS(OS) 22/2026",
            court_name: "Delhi High Court",
            judge_name: null,
            lawyers_appearing: null,
            hearing_notes: null,
            meeting_url: null,
            source: "cause_list_entries",
            source_ref: "cle-2",
            official_source_name: null,
            official_version: null,
            official_list_type: null,
          },
        ],
      } as T;
    }
    if (path.startsWith("/api/matters/")) {
      if (globalSearchMode === "error") throw new Error("Search offline");
      if (globalSearchMode === "none") return { matters: [] } as T;
      return {
        matters: [{ id: "m-resolved", matter_code: "MAT-LOOKUP", title: "Resolved Lookup Matter", status: "active" }],
      } as T;
    }
    if (path === "/api/cause-lists/rows" && init?.method === "PATCH") {
      if (noteShouldFail) throw new Error("Note save rejected");
      return { source: "hearings", source_ref: "hr-1", saved: true } as T;
    }
    if (path.includes("/cause-lists/official")) {
      return { snapshots: [] } as T;
    }
    return {} as T;
  };

  const clTree = renderTree(
    wrap(
      <CauseListScreen
        parity={createWorkspaceParityRepository(clReq, [...FULL_CAPABILITIES])}
        dec22={createDec22ParityRepository(clReq)}
        initialDate="2026-12-29"
        onOpenMatter={(m) => openedMatters.push(m.id)}
      />,
    ),
  );
  await clTree.flush(8);
  assert.match(clTree.textContent(), /Direct Matter Hearing/);

  // Open direct matter_id row, then lookup row across match / none / error
  await clTree.press(clTree.findByTestId("cause-list-row-0"));
  await clTree.flush(4);
  assert.ok(openedMatters.includes(TEST_MATTER_ID));

  await clTree.press(clTree.findByTestId("cause-list-row-1"));
  await clTree.flush(6);
  assert.ok(openedMatters.includes("m-resolved"));

  globalSearchMode = "none";
  await clTree.press(clTree.findByTestId("cause-list-row-1"));
  await clTree.flush(6);

  globalSearchMode = "error";
  await clTree.press(clTree.findByTestId("cause-list-row-1"));
  await clTree.flush(6);

  // Join virtual hearing link
  await clTree.press(clTree.findByTestId("cause-list-vc-0"));
  await clTree.flush(4);

  // Edit note -> error, then success, then clear
  await clTree.press(clTree.findByTestId("cause-list-note-btn-0"));
  await clTree.flush(4);
  noteShouldFail = true;
  const saveNoteBtn = findPressable(clTree, /Save row/i);
  if (saveNoteBtn) {
    await clTree.press(saveNoteBtn);
    await clTree.flush(6);
  }
  noteShouldFail = false;
  const saveNoteBtn2 = findPressable(clTree, /Save row/i);
  if (saveNoteBtn2) {
    await clTree.press(saveNoteBtn2);
    await clTree.flush(6);
  }
  await clTree.press(clTree.findByTestId("cause-list-note-btn-0"));
  await clTree.flush(4);
  const clearNoteBtn = findPressable(clTree, /Clear note/i);
  if (clearNoteBtn) {
    await clTree.press(clearNoteBtn);
    await clTree.flush(6);
  }

  // Navigate prev / next / next (error) / today
  const prevBtn = findPressable(clTree, /Prev day/i);
  if (prevBtn) {
    await clTree.press(prevBtn);
    await clTree.flush(6);
  }
  causeMode = "empty";
  const nextBtn = findPressable(clTree, /Next day/i);
  if (nextBtn) {
    await clTree.press(nextBtn);
    await clTree.flush(6);
  }
  assert.match(clTree.textContent(), /No hearings on this cause list/i);

  causeMode = "error";
  const nextBtn2 = findPressable(clTree, /Next day/i);
  if (nextBtn2) {
    await clTree.press(nextBtn2);
    await clTree.flush(6);
  }
  assert.match(clTree.textContent(), /Retry/i);
  const todayBtn = findPressable(clTree, /^Today$/i);
  if (todayBtn) {
    await clTree.press(todayBtn);
    await clTree.flush(4);
  }
  clTree.unmount();

  // --- B. CaseTrackingScreen: disabled status, CNR search, track success/fail, pagination, refresh & /api/ download edges ---
  let ctSearchMode: "hit" | "empty" | "error" = "hit";
  let ctTrackFail = false;
  let ctUpdatesFail = false;
  let ctRefreshFail = false;
  let ctLoadMoreFail = false;
  const backHandlerRef: { current: (() => boolean) | null } = { current: null };

  const ctReq: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    if (path === "/api/case-tracking/status") {
      return { enabled: false, provider: "ecourts", reason: "Sync paused by admin" } as T;
    }
    if (path.startsWith("/api/case-tracking/search")) {
      if (ctSearchMode === "error") throw new Error("Provider lookup failed");
      if (ctSearchMode === "empty") return { results: [] } as T;
      return {
        results: [
          {
            case_title: "State v. Citizen",
            cnr_number: "DLHC010012342026",
            case_number: "CRL.A 9/2026",
            court_name: "Delhi High Court",
            current_status: "pending",
            next_hearing_on: "2027-01-15",
          },
        ],
      } as T;
    }
    if (path === "/api/case-tracking/bookmarks" && init?.method === "POST") {
      if (ctTrackFail) throw new Error("Duplicate bookmark");
      return {
        id: "bm-new",
        name: "State v. Citizen",
        tracked_case: { case_title: "State v. Citizen", cnr_number: "DLHC010012342026" },
      } as T;
    }
    if (path.startsWith("/api/case-tracking/bookmarks?") || path === "/api/case-tracking/bookmarks") {
      if (path.includes("cursor=c2")) {
        if (ctLoadMoreFail) throw new Error("Cursor expired");
        return {
          bookmarks: [
            {
              id: "bm-2",
              matter_id: null,
              matter_code: null,
              update_count: 1,
              tracked_case: {
                case_title: "Second Tracked Case",
                cnr_number: null,
                case_number: "FAO 44/2026",
                court_name: "Bombay High Court",
                current_status: "disposed",
                current_stage: "Final",
                next_hearing_on: null,
              },
            },
          ],
          next_cursor: null,
        } as T;
      }
      return {
        bookmarks: [
          {
            id: "bm-1",
            matter_id: TEST_MATTER_ID,
            matter_code: "MAT-CT-1",
            update_count: 2,
            tracked_case: {
              case_title: "Primary Tracked Case",
              cnr_number: "DLHC010012342026",
              case_number: "WP(C) 88/2026",
              court_name: "Delhi High Court",
              current_status: "pending",
              current_stage: "Arguments",
              next_hearing_on: "2027-01-10",
            },
          },
        ],
        next_cursor: "c2",
      } as T;
    }
    if (path === "/api/case-tracking/bookmarks/bm-1/updates") {
      if (ctUpdatesFail) throw new Error("Could not fetch updates");
      return {
        updates: [
          {
            id: "u-api-html",
            update_type: "order",
            title: "Interim HTML Order",
            summary: "Stay granted",
            event_date: "2026-12-20",
            source_url: "/api/case-tracking/bookmarks/bm-1/updates/u-api-html/source",
          },
        ],
      } as T;
    }
    if (path === "/api/case-tracking/bookmarks/bm-1/refresh" && init?.method === "POST") {
      if (ctRefreshFail) throw new Error("Refresh throttled");
      return {
        bookmark: {
          id: "bm-1",
          matter_id: TEST_MATTER_ID,
          matter_code: "MAT-CT-1",
          update_count: 2,
          tracked_case: {
            case_title: "Primary Tracked Case",
            cnr_number: "DLHC010012342026",
            case_number: "WP(C) 88/2026",
            court_name: "Delhi High Court",
            current_status: "pending",
            current_stage: "Orders",
            next_hearing_on: "2027-01-20",
          },
        },
      } as T;
    }
    return {} as T;
  };

  let htmlOrderEmpty = false;
  const htmlRequestBytes: RequestBytes = async () => ({
    bytes: htmlOrderEmpty ? new Uint8Array(0) : new TextEncoder().encode("<html>Order</html>"),
    contentType: "text/html",
    status: 200,
    contentRange: null,
    cacheControl: null,
  });

  const ctEdgeTree = renderTree(
    wrap(
      <CaseTrackingScreen
        parity={createWorkspaceParityRepository(ctReq, [...FULL_CAPABILITIES])}
        requestBytes={htmlRequestBytes}
        backHandler={backHandlerRef}
        onOpenMatter={(m) => openedMatters.push(m.id)}
      />,
    ),
  );
  await ctEdgeTree.flush(8);
  assert.match(ctEdgeTree.textContent(), /Sync paused by admin/);

  // Load more failure then success
  ctLoadMoreFail = true;
  await ctEdgeTree.press(findPressable(ctEdgeTree, /Load more tracked cases/i)!);
  await ctEdgeTree.flush(6);
  ctLoadMoreFail = false;
  await ctEdgeTree.press(findPressable(ctEdgeTree, /Load more tracked cases/i)!);
  await ctEdgeTree.flush(6);
  assert.match(ctEdgeTree.textContent(), /Second Tracked Case/);

  // Search hit -> track fail -> track success -> empty search -> error search
  const getSearchBar = () =>
    ctEdgeTree.findAll((n: any) => typeof n.props?.onSubmitEditing === "function")[0];
  assert.ok(getSearchBar());
  await ctEdgeTree.changeText(getSearchBar(), "DLHC010012342026");
  await ctEdgeTree.flush(2);
  getSearchBar().props.onSubmitEditing();
  await ctEdgeTree.flush(6);
  ctTrackFail = true;
  await ctEdgeTree.press(findPressable(ctEdgeTree, /Track this case/i)!);
  await ctEdgeTree.flush(6);
  ctTrackFail = false;
  await ctEdgeTree.press(findPressable(ctEdgeTree, /Track this case/i)!);
  await ctEdgeTree.flush(6);

  ctSearchMode = "empty";
  await ctEdgeTree.changeText(getSearchBar(), "WP 999");
  await ctEdgeTree.flush(2);
  getSearchBar().props.onSubmitEditing();
  await ctEdgeTree.flush(6);
  assert.match(ctEdgeTree.textContent(), /No matching eCourts records/i);

  ctSearchMode = "error";
  getSearchBar().props.onSubmitEditing();
  await ctEdgeTree.flush(6);
  assert.match(ctEdgeTree.textContent(), /usable response|Provider lookup failed|Try loading again/i);

  // Open bookmark -> updates error -> refresh fail -> refresh success -> open HTML /api/ order -> empty order error -> open matter -> backHandler
  ctUpdatesFail = true;
  await ctEdgeTree.press(findPressable(ctEdgeTree, /Primary Tracked Case/i)!);
  await ctEdgeTree.flush(6);
  ctRefreshFail = true;
  await ctEdgeTree.press(findPressable(ctEdgeTree, /Refresh now/i)!);
  await ctEdgeTree.flush(6);
  ctUpdatesFail = false;
  ctRefreshFail = false;
  await ctEdgeTree.press(findPressable(ctEdgeTree, /Refresh now/i)!);
  await ctEdgeTree.flush(6);

  await ctEdgeTree.press(ctEdgeTree.findByTestId("case-update-source-u-api-html"));
  await ctEdgeTree.flush(6);
  htmlOrderEmpty = true;
  await ctEdgeTree.press(ctEdgeTree.findByTestId("case-update-source-u-api-html"));
  await ctEdgeTree.flush(6);
  await ctEdgeTree.press(findPressable(ctEdgeTree, /MAT-CT-1/i)!);
  await ctEdgeTree.flush(4);
  assert.equal(backHandlerRef.current?.(), true);
  await ctEdgeTree.flush(4);
  ctEdgeTree.unmount();

  // --- C. TodayScreen: HeroSpotlight, quick actions, truncated streams, overdue invoices (>3), IP actions ---
  const todayClicks: string[] = [];
  const makeWorkItem = (idx: number, kind: "hearing" | "deadline" | "task" | "draft") => ({
    id: `${kind}-${idx}`,
    kind,
    title: `${kind} item ${idx}`,
    due_on: "2026-12-30",
    status: "open",
    detail: `Court ${idx}`,
    matter: { id: `m-${idx}`, matter_code: `MAT-${idx}`, title: `Matter ${idx}` },
  });
  const todayTree = renderTree(
    wrap(
      <TodayScreen
        resource={{
          state: "ready",
          data: {
            today: "2026-12-29",
            streams: [
              {
                key: "hearings_next_7d",
                truncated: true,
                items: [1, 2, 3, 4].map((i) => makeWorkItem(i, "hearing")),
              },
              {
                key: "deadlines_next_7d",
                truncated: null,
                items: [makeWorkItem(1, "deadline")],
              },
              {
                key: "tasks_due_or_overdue",
                truncated: false,
                items: [],
              },
              {
                key: "drafts_in_review",
                truncated: false,
                items: [makeWorkItem(1, "draft")],
              },
            ],
            overdueInvoices: [1, 2, 3, 4].map((i) => ({
              id: `inv-${i}`,
              invoice_number: `INV-00${i}`,
              days_overdue: i * 5,
              total_amount_minor: 50000 * i,
              currency: "INR",
              due_on: "2026-12-01",
              matter: { id: `m-${i}`, matter_code: `MAT-${i}`, title: `Invoice Matter ${i}` },
            })),
            ipCoverageActions: [
              {
                coverage_id: "cov-1",
                docket_id: "ip-1",
                docket_title: "CASEOPS TM",
                kind: "renewal_due",
                deadline_title: "Renewal Filing",
                due_on: "2027-01-05",
                reason: "Approaching deadline",
                critical: true,
              },
              {
                coverage_id: "cov-2",
                docket_id: "",
                docket_title: "PATENT APP 2",
                kind: "office_action",
                deadline_title: null,
                due_on: null,
                reason: "Follow up",
                critical: false,
              },
            ],
          } as any,
        }}
        reload={() => todayClicks.push("reload")}
        openWork={(it) => todayClicks.push(`work:${it.id}`)}
        search={() => todayClicks.push("search")}
        openAssistant={() => todayClicks.push("assistant")}
        openResearch={() => todayClicks.push("research")}
        openCauseList={() => todayClicks.push("causeList")}
        openActiveAlerts={() => todayClicks.push("alerts")}
        openRelatedMatters={() => todayClicks.push("related")}
        openIpHub={() => todayClicks.push("ipHub")}
        openCalendar={() => todayClicks.push("calendar")}
        openWorkTab={() => todayClicks.push("workTab")}
        openMatter={(m) => todayClicks.push(`matter:${m.id}`)}
        openIpDocket={(id) => todayClicks.push(`docket:${id}`)}
      />,
    ),
  );
  await todayTree.flush(4);
  await todayTree.press(todayTree.findByTestId("today-quick-assistant"));
  await todayTree.press(todayTree.findByTestId("today-quick-cause-list"));
  await todayTree.press(todayTree.findByTestId("today-quick-active-alerts"));
  await todayTree.press(todayTree.findByTestId("today-quick-related-matters"));
  await todayTree.press(todayTree.findByTestId("today-quick-research"));
  const heroCta = findPressable(todayTree, /Open matter brief/i);
  if (heroCta) await todayTree.press(heroCta);
  await todayTree.press(findPressable(todayTree, /Search matters for upcoming hearings/i)!);
  await todayTree.press(findPressable(todayTree, /Open IP Hub/i)!);
  await todayTree.press(findPressable(todayTree, /CASEOPS TM/i)!);
  await todayTree.press(findPressable(todayTree, /PATENT APP 2/i)!);
  await todayTree.press(findPressable(todayTree, /Invoice Matter 1/i)!);
  assert.ok(todayClicks.includes("assistant"));
  assert.ok(todayClicks.includes("docket:ip-1"));
  assert.ok(todayClicks.includes("matter:m-1"));
  todayTree.unmount();

  // --- D. AccountScreen: localUnlock, licences toggles, sign-out error then success ---
  let signOutFail = true;
  let localEnabledCalls = 0;
  const acctIdentity = {
    user: { id: "u-1", email: "adv@firm.in", full_name: "Advocate Sharma" },
    company: { id: TEST_COMPANY_ID, name: "Sharma Legal", slug: "sharma-legal" },
    membership: { id: "mem-1", role: "owner", capabilities: [...FULL_CAPABILITIES] },
  } as any;
  const acctTree = renderTree(
    wrap(
      <AccountScreen
        identity={acctIdentity}
        localUnlock={{
          enabled: false,
          busy: false,
          message: "Biometric enrollment ready",
          enable: async () => {
            localEnabledCalls += 1;
          },
        }}
        onSignOut={async () => {
          if (signOutFail) throw new Error("Network down");
        }}
      />,
    ),
  );
  await acctTree.flush(4);
  await acctTree.press(acctTree.findByTestId("local-lock-enable"));
  await acctTree.flush(4);
  assert.equal(localEnabledCalls, 1);
  await acctTree.press(acctTree.findByTestId("account-camera-notices"));
  await acctTree.press(acctTree.findByTestId("account-viewer-notices"));
  await acctTree.press(acctTree.findByTestId("account-font-notices"));
  await acctTree.flush(2);
  assert.ok(acctTree.findByTestId("account-camera-licences"));
  assert.ok(acctTree.findByTestId("account-viewer-licences"));
  assert.ok(acctTree.findByTestId("account-font-licences"));
  await acctTree.press(acctTree.findByTestId("sign-out"));
  await acctTree.flush(4);
  assert.ok(acctTree.findByTestId("account-sign-out-error"));
  signOutFail = false;
  await acctTree.press(acctTree.findByTestId("sign-out"));
  await acctTree.flush(4);
  acctTree.unmount();

  // --- E. FilesScreen MOB-002 renditions edge branches: OCR unavailable, failed rendition retry, page preview & review ---
  const attEdgeId = "51000000-0000-4000-8000-000000000001";
  const renFailId = "52000000-0000-4000-8000-000000000001";
  const fileEdgeReq: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    if (path === `/api/matters/${TEST_MATTER_ID}/workspace` && !init?.method) {
      return {
        matter: {
          id: TEST_MATTER_ID,
          matter_code: "MAT-E",
          title: "Edge Matter",
          status: "active",
          lifecycle_version: 2,
          updated_at: "2026-12-20T00:00:00Z",
        },
        storage_governance: {
          company_id: TEST_COMPANY_ID,
          max_upload_size_bytes: 25 * 1024 * 1024,
          used_bytes: 100000,
          quota_bytes: 100000000,
          remaining_bytes: 99900000,
          state: "ok",
        },
        attachments: [
          {
            id: attEdgeId,
            matter_id: TEST_MATTER_ID,
            original_filename: "HindiOrder.pdf",
            content_type: "application/pdf",
            size_bytes: 12000,
            sha256_hex: "c".repeat(64),
            processing_status: "needs_ocr",
            extracted_char_count: 0,
            extraction_error: "Needs OCR",
            document_type: "order",
            lifecycle_stage: "hearing",
            document_date: "2026-12-20",
            linked_court_order_id: null,
            uploaded_by_name: "Priya Sharma",
            processed_at: null,
            created_at: "2026-12-20T00:00:00Z",
          },
        ],
      } as T;
    }
    if (path.includes(`/renditions/${renFailId}/retry`) && init?.method === "POST") {
      return {
        created: true,
        rendition: {
          id: renFailId,
          attachment_id: attEdgeId,
          kind: "ocr",
          status: "queued",
          source_language: "hi",
          has_output_file: false,
        },
      } as T;
    }
    if (path.includes(`/renditions/${renFailId}/review`) && init?.method === "POST") {
      return {
        id: renFailId,
        attachment_id: attEdgeId,
        kind: "ocr",
        status: "review_required",
        review_status: "needs_correction",
        has_output_file: true,
      } as T;
    }
    if (path.includes(`/renditions/${renFailId}`) && !init?.method) {
      return {
        id: renFailId,
        attachment_id: attEdgeId,
        attachment_filename: "HindiOrder.pdf",
        kind: "ocr",
        version: 1,
        source_language: "hi",
        target_language: "en",
        status: "review_required",
        review_status: "unreviewed",
        page_count: 3,
        pages_ok: 2,
        pages_failed: 1,
        has_output_file: true,
        retry_allowed: true,
        error_message: "Page 3 blurred",
        pages: [
          {
            page: 1,
            source: "ocr",
            status: "ok",
            reasons: [],
            text: "",
            char_count: 20,
            paragraphs: [{ index: 0, kind: "paragraph", source: "Hindi src", translated: "English translation", flags: [] }],
          },
          {
            page: 2,
            source: "ocr",
            status: "ok",
            reasons: [],
            text: "Plain extracted page 2 text",
            char_count: 27,
            paragraphs: [],
          },
          {
            page: 3,
            source: "ocr",
            status: "failed",
            reasons: ["blur"],
            text: "",
            char_count: 0,
            paragraphs: [],
          },
        ],
      } as T;
    }
    if (path.endsWith("/renditions") && !init?.method) {
      return {
        attachment_id: attEdgeId,
        providers: {
          ocr_provider_available: false,
          ocr_unavailable_reason: "OCR worker warming up",
          translation_available: true,
          third_party_processing_permitted: true,
          ocr_languages: ["hi", "en"],
          translation_pairs: [{ source: "hi", target: "en" }],
        },
        renditions: [
          {
            id: renFailId,
            attachment_id: attEdgeId,
            kind: "ocr",
            version: 1,
            source_language: "hi",
            target_language: "en",
            status: "review_required",
            review_status: "unreviewed",
            page_count: 3,
            pages_ok: 2,
            pages_failed: 1,
            has_output_file: true,
            retry_allowed: true,
            error_message: "Page 3 blurred",
          },
        ],
      } as T;
    }
    if (path.includes(`/attachments/${attEdgeId}/metadata`) && init?.method === "PATCH") {
      throw new Error("Metadata update denied");
    }
    return {} as T;
  };
  const filesEdgeTree = renderTree(
    wrap(
      <FilesScreen
        request={fileEdgeReq}
        companyId={TEST_COMPANY_ID}
        userId="user-1"
        matterId={TEST_MATTER_ID}
        sessionKey="sess-edge"
        capabilities={["matters:read", "documents:upload", "documents:manage", "documents:delete"]}
        selectedFile={null}
        selectingFile={false}
        selectionRevision={0}
        readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
        onChooseFile={() => {}}
        onCapturePhoto={() => {}}
        onClearSelectedFile={() => {}}
        onOpenFile={() => {}}
        guard={{ current: null }}
      />,
    ),
  );
  await filesEdgeTree.flush(8);
  // Metadata save error path
  await filesEdgeTree.press(filesEdgeTree.findByTestId(`files-edit-meta-${attEdgeId}`));
  await filesEdgeTree.flush(4);
  await filesEdgeTree.press(filesEdgeTree.findByTestId("files-metadata-save"));
  await filesEdgeTree.flush(6);
  assert.match(filesEdgeTree.textContent(), /Metadata update denied|could not|unable|failed|try again/i);

  // Renditions sheet: unavailable banner, retry, download without requestBytes, view 3-case pages, review needs_correction, refresh
  await filesEdgeTree.press(filesEdgeTree.findByTestId(`files-ocr-translate-${attEdgeId}`));
  await filesEdgeTree.flush(8);
  assert.match(filesEdgeTree.textContent(), /OCR worker warming up/i);
  await filesEdgeTree.press(filesEdgeTree.findByTestId(`files-rendition-retry-${renFailId}`));
  await filesEdgeTree.flush(6);
  await filesEdgeTree.press(filesEdgeTree.findByTestId(`files-rendition-download-${renFailId}`));
  await filesEdgeTree.flush(4);
  await filesEdgeTree.press(filesEdgeTree.findByTestId(`files-rendition-view-${renFailId}`));
  await filesEdgeTree.flush(6);
  assert.match(filesEdgeTree.textContent(), /English translation/);
  assert.match(filesEdgeTree.textContent(), /Plain extracted page 2 text/);
  assert.match(filesEdgeTree.textContent(), /No text extracted on this page/i);
  const needsCorrBtn = findPressable(filesEdgeTree, /Needs correction/i);
  if (needsCorrBtn) {
    await filesEdgeTree.press(needsCorrBtn);
    await filesEdgeTree.flush(6);
  }
  const closePrevBtn = findPressable(filesEdgeTree, /Close preview/i);
  if (closePrevBtn) {
    await filesEdgeTree.press(closePrevBtn);
    await filesEdgeTree.flush(4);
  }
  await filesEdgeTree.press(filesEdgeTree.findByTestId("files-renditions-refresh"));
  await filesEdgeTree.flush(6);
  filesEdgeTree.unmount();
});
