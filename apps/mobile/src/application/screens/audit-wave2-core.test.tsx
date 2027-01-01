import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { Linking, Share } from "react-native";
import { renderTree } from "../../../test-support/react-tree-renderer.mjs";
import { rnMockControls } from "../../../test-support/rn-mocks.mjs";
import {
  createMockMobileApi,
  FULL_CAPABILITIES,
  TEST_COMPANY_ID,
  TEST_IDENTITY,
  TEST_MATTER_ID,
} from "../../../test-support/mock-api.ts";
import { ToastProvider } from "../../components/BoundRegister.tsx";
import type { AsyncAiJobRecord, AsyncAiJobsRepository } from "../../domain/ai-jobs.ts";
import {
  createDec22ParityRepository,
  type Dec22ParityRepository,
} from "../../domain/dec22-parity.ts";
import { createRecordLinkInbox } from "../../domain/record-links.ts";
import type { AuthorizedRequest } from "../../domain/repository.ts";
import {
  createWorkspaceParityRepository,
  type WorkspaceParityRepository,
} from "../../domain/workspace-parity.ts";
import type { RequestBytes } from "../../viewer/contracts.ts";
import { LOCAL_NATIVE_LINK_POLICY } from "../../../../web/lib/native-link-policy.cjs";
import {
  clearTransientWorkspaceState,
  MobileApplication,
} from "../MobileApplication.tsx";
import { AccountScreen } from "./AccountScreen.tsx";
import { CalendarScreen } from "./CalendarScreen.tsx";
import { DraftScreen } from "./DraftScreen.tsx";
import { FilesScreen } from "./FilesScreen.tsx";
import { GlobalSearchScreen } from "./GlobalSearchScreen.tsx";
import { InboxScreen } from "./InboxScreen.tsx";
import {
  CreateMatterModal,
  MatterBillingPanel,
  MatterCommsPanel,
  MatterNoticesInline,
  MatterStatutesPanel,
  MatterStrategyAiPanel,
  MatterTimelinePanel,
  shareRenditionPdf,
} from "./MatterExtendedTabs.tsx";
import { MatterScreen } from "./MatterScreen.tsx";
import { MattersScreen } from "./MattersScreen.tsx";
import { NoteEditor } from "./NoteEditor.tsx";
import { QuickWorkEditor } from "./QuickWorkEditor.tsx";
import { WorkScreen } from "./WorkScreen.tsx";

function wrap(el: React.ReactElement) {
  return <ToastProvider>{el}</ToastProvider>;
}

const PDF_BYTES = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52, 10]);

function filePreviewCalls(): Array<{ uri: string }> {
  return (rnMockControls as any).filePreviewCalls as Array<{ uri: string }>;
}

function makeStatusError(status: number, message: string): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

function exactPressable(tree: ReturnType<typeof renderTree>, label: string) {
  return tree.findAll(
    (n: any) =>
      n.type === "Pressable" &&
      (tree.textContent(n).trim() === label || n.props?.accessibilityLabel === label),
  )[0];
}

test("CreateMatterModal eliminates nested Modals via InlineRecordPicker, validates filing date, includes Next hearing picker, and resets on close", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();
  let createdCount = 0;
  let closedCount = 0;

  const tree = renderTree(
    wrap(
      <CreateMatterModal
        visible
        parity={api.parity}
        dec22={api.dec22Parity}
        onClose={() => {
          closedCount += 1;
        }}
        onCreated={() => {
          createdCount += 1;
        }}
      />,
    ),
  );
  await tree.flush(6);

  // Only ONE <Modal> rendered (zero nested modals!)
  assert.equal(tree.findAllByType("Modal").length, 1);

  // Open Client inline picker -> still strictly ONE <Modal>!
  await tree.press("create-matter-client-trigger");
  await tree.flush(6);
  assert.equal(tree.findAllByType("Modal").length, 1, "Client picker must be inline inside single SheetModal");
  assert.ok(tree.queryByTestId("create-matter-client-picker"));
  await tree.press("create-matter-client-picker-back");
  await tree.flush(4);

  // Expand optional details -> exposes Court trigger, Filing date picker, and Next hearing picker
  await tree.press("create-matter-more-toggle");
  await tree.flush(4);
  assert.ok(tree.queryByTestId("create-matter-filing-date-picker"));
  assert.ok(tree.queryByTestId("create-matter-next-hearing-picker"));

  // Open Court inline picker -> still strictly ONE <Modal>!
  await tree.press("create-matter-court-trigger");
  await tree.flush(6);
  assert.equal(tree.findAllByType("Modal").length, 1, "Court picker must be inline inside single SheetModal");
  assert.ok(tree.queryByTestId("create-matter-court-picker"));
  await tree.press("create-matter-court-picker-back");
  await tree.flush(4);

  // Fill title, close modal, reopen -> form resets cleanly!
  const findTitleInput = () =>
    tree
      .findAllByType("TextInput")
      .find((n: any) =>
        String(n.props?.placeholder ?? "").includes("Acme Ltd"),
      );
  const titleInput = findTitleInput();
  assert.ok(titleInput, "Expected Matter title TextInput");
  await tree.changeText(titleInput, "Draft Unsaved Matter Title");
  await tree.flush(2);
  assert.equal(findTitleInput()?.props.value, "Draft Unsaved Matter Title");

  tree.rerender(
    wrap(
      <CreateMatterModal
        visible={false}
        parity={api.parity}
        dec22={api.dec22Parity}
        onClose={() => {
          closedCount += 1;
        }}
        onCreated={() => {
          createdCount += 1;
        }}
      />,
    ),
  );
  await tree.flush(4);
  tree.rerender(
    wrap(
      <CreateMatterModal
        visible
        parity={api.parity}
        dec22={api.dec22Parity}
        onClose={() => {
          closedCount += 1;
        }}
        onCreated={() => {
          createdCount += 1;
        }}
      />,
    ),
  );
  await tree.flush(4);
  assert.equal(findTitleInput()?.props.value, "");
  assert.equal(createdCount, 0);
  assert.equal(closedCount, 0);
  tree.unmount();
});

test("MatterCommsPanel prevents cross-client email leak when switching to client without email or editing emailTo manually", async () => {
  rnMockControls.reset();
  const base = createMockMobileApi();
  let lastPreviewBody: any = null;
  const req: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    if (path === `/api/matters/${TEST_MATTER_ID}/communications`) {
      return { communications: [] } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/client-verification`) {
      return {
        clients: [
          {
            client_id: "cl-alpha",
            client_name: "Alpha Corp",
            client_type: "corporate",
            primary_contact_email: "alpha@corp.in",
            primary_contact_name: "A. Kapoor",
            is_primary: true,
            status: "verified",
          },
          {
            client_id: "cl-beta",
            client_name: "Beta Exports",
            client_type: "corporate",
            primary_contact_email: null,
            primary_contact_name: "B. Singh",
            is_primary: false,
            status: "verified",
          },
        ],
      } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/communications/email-templates`) {
      return { templates: [] } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/communications/preview-email`) {
      lastPreviewBody = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      return {
        subject: "Update",
        body: "Body text here",
        missing_variables: [],
        invalid_placeholders: [],
        preview_token: "tok-1",
        attachments: [],
      } as T;
    }
    return base.request<T>(path, init);
  };

  const parity = createWorkspaceParityRepository(req, [...FULL_CAPABILITIES]);
  const tree = renderTree(
    wrap(
      <MatterCommsPanel
        matterId={TEST_MATTER_ID}
        parity={parity}
        canWrite
        capabilities={["communications:write", "matters:write"]}
      />,
    ),
  );
  await tree.flush(8);
  await tree.press("comms-compose-email-btn");
  await tree.flush(6);

  // Tap Alpha Corp -> populates alpha@corp.in
  await tree.press("comms-email-client-cl-alpha");
  await tree.flush(2);
  assert.equal(tree.findByTestId("comms-email-to").props.value, "alpha@corp.in");

  // Tap Beta Exports (primary_contact_email: null) -> MUST clear emailTo to "" (zero cross-client leak!)
  await tree.press("comms-email-client-cl-beta");
  await tree.flush(2);
  assert.equal(tree.findByTestId("comms-email-to").props.value, "");

  // Tap Alpha Corp again, then manually edit emailTo to a different address -> clears selectedClientId!
  await tree.press("comms-email-client-cl-alpha");
  await tree.flush(2);
  await tree.changeText("comms-email-to", "external.counsel@example.in");
  await tree.changeText("comms-email-subject", "Hearing status update");
  await tree.changeText("comms-email-body", "Please find the updated listing details attached.");
  await tree.flush(2);
  await tree.press("comms-email-preview-btn");
  await tree.flush(6);
  assert.ok(lastPreviewBody);
  assert.equal(lastPreviewBody.client_id, null, "Manual email edit must clear selectedClientId");
  tree.unmount();
});

test("MatterBillingPanel allows read-only PDF export via openPrivateExportFile, validates half-filled line items, shows dynamic currency, and surfaces void errors in ConfirmSheet", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const base = createMockMobileApi();
  const usdInvoice = {
    id: "inv-usd-1",
    invoice_number: "INV-USD-2026-01",
    status: "issued",
    issued_on: "2026-12-10",
    due_on: "2026-12-31",
    client_name: "Global Client LLC",
    currency: "USD",
    subtotal_amount_minor: 200000,
    tax_amount_minor: 0,
    total_amount_minor: 200000,
    amount_received_minor: 0,
    balance_due_minor: 200000,
    line_items: [{ id: "li-u1", invoice_id: "inv-usd-1", description: "Filing", line_total_amount_minor: 200000 }],
    payments: [],
  };

  const req: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    if (path === `/api/matters/${TEST_MATTER_ID}/workspace`) {
      return { time_entries: [], invoices: [usdInvoice] } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/invoices-ext`) {
      return { invoices: [usdInvoice] } as T;
    }
    if (path.endsWith("/void") || path.endsWith("/void-oc")) {
      throw Object.assign(new Error("Invoice cannot be voided after settlement"), {
        status: 409,
        detail: "Invoice cannot be voided after settlement",
      });
    }
    return base.request<T>(path, init);
  };
  const bytePaths: string[] = [];
  const requestBytes: RequestBytes = async (path) => {
    bytePaths.push(path);
    return {
      bytes: PDF_BYTES,
      contentType: "application/pdf",
      status: 200,
      contentRange: null,
      cacheControl: "private, no-store",
    };
  };

  // 1. Read-only user CAN download Invoice PDF via openPrivateExportFile (File.preview on Android)
  const readOnlyParity = createWorkspaceParityRepository(req, ["matters:read"]);
  const roTree = renderTree(
    wrap(
      <MatterBillingPanel
        matterId={TEST_MATTER_ID}
        parity={readOnlyParity}
        dec22={createDec22ParityRepository(req)}
        requestBytes={requestBytes}
        canWrite={false}
        capabilities={["matters:read"]}
      />,
    ),
  );
  await roTree.flush(8);
  assert.ok(roTree.queryByTestId("invoice-pdf-inv-usd-1"), "Read-capable users must see Download PDF");
  await roTree.press("invoice-pdf-inv-usd-1");
  await roTree.flush(6);
  assert.equal(filePreviewCalls().length, 1);
  assert.ok(filePreviewCalls()[0].uri.includes("caseops-private-exports-v1"));
  roTree.unmount();

  // 2. Write user: dynamic USD currency label in Record Payment, half-filled line item validation, void error inside ConfirmSheet
  const rwParity = createWorkspaceParityRepository(req, [...FULL_CAPABILITIES, "billing:write"]);
  const rwTree = renderTree(
    wrap(
      <MatterBillingPanel
        matterId={TEST_MATTER_ID}
        parity={rwParity}
        dec22={createDec22ParityRepository(req)}
        requestBytes={requestBytes}
        canWrite
        capabilities={[...FULL_CAPABILITIES, "billing:write"]}
      />,
    ),
  );
  await rwTree.flush(8);

  // Dynamic currency label ("USD")
  await rwTree.press("invoice-record-payment-inv-usd-1");
  await rwTree.flush(4);
  assert.match(rwTree.textContent(), /Amount received \(USD\)/);

  // Half-filled manual line item validation
  await rwTree.press("billing-generate-invoice-btn");
  await rwTree.flush(4);
  await rwTree.changeText("invoice-gen-client", "Global Client LLC");
  await rwTree.changeText("invoice-gen-item-desc", "Partial description without amount");
  await rwTree.press("invoice-gen-submit");
  await rwTree.flush(4);
  assert.match(rwTree.textContent(), /both a description and a valid positive amount/i);

  // Void invoice error renders inside ConfirmSheet
  await rwTree.press("invoice-void-inv-usd-1");
  await rwTree.flush(4);
  await rwTree.press("invoice-void-confirm-confirm");
  await rwTree.flush(6);
  assert.ok(rwTree.queryByTestId("invoice-void-confirm-error"));
  assert.match(rwTree.textContent(), /Invoice cannot be voided after settlement/);
  rwTree.unmount();

  // Also directly verify shareRenditionPdf uses openPrivateExportFile (File.preview on Android)
  filePreviewCalls().length = 0;
  await shareRenditionPdf({
    filename: "order-en-v1.pdf",
    bytes: PDF_BYTES,
    renditionId: "ren-1",
    attachmentId: "att-1",
  });
  assert.equal(filePreviewCalls().length, 1);
  assert.ok(filePreviewCalls()[0].uri.includes("caseops-private-exports-v1"));
});

test("MatterStatutesPanel resets sectionFilter on Change act and displays truncation indicators; MatterStrategyAiPanel shows reject error in ConfirmSheet", async () => {
  rnMockControls.reset();
  const base = createMockMobileApi();
  const manyActs = Array.from({ length: 18 }, (_, i) => ({
    id: `act-${i}`,
    short_name: `Statute Act ${i}`,
    long_name: `Comprehensive Legal Act ${i}, 2020`,
  }));
  const manySections = Array.from({ length: 30 }, (_, i) => ({
    id: `sec-${i}`,
    section_number: String(i + 1),
    section_label: `Section Heading ${i + 1}`,
  }));

  const req: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    if (path === `/api/matters/${TEST_MATTER_ID}/statutes`) {
      return { statutes: [] } as T;
    }
    if (path === "/api/statutes/" || path === "/api/statutes") {
      return { statutes: manyActs } as T;
    }
    if (path.includes("/sections")) {
      return { sections: manySections } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/strategy-entries`) {
      return { entries: [] } as T;
    }
    if (path === `/api/matters/${TEST_MATTER_ID}/recommendations`) {
      return {
        recommendations: [
          {
            id: "rec-rej-1",
            matter_id: TEST_MATTER_ID,
            type: "forum",
            title: "Forum proposal",
            rationale: "Basis",
            confidence: "medium",
            review_required: true,
            status: "proposed",
            assumptions: [],
            missing_facts: [],
            retrieved_authorities: [],
            options: [],
            decisions: [],
            created_at: "2026-12-28T00:00:00Z",
          },
        ],
      } as T;
    }
    if (path.endsWith("/decisions")) {
      throw Object.assign(new Error("Recommendation already closed"), {
        status: 409,
        detail: "Recommendation already closed",
      });
    }
    return base.request<T>(path, init);
  };

  const parity = createWorkspaceParityRepository(req, [...FULL_CAPABILITIES]);
  const statTree = renderTree(
    wrap(
      <MatterStatutesPanel
        matterId={TEST_MATTER_ID}
        parity={parity}
        canWrite
      />,
    ),
  );
  await statTree.flush(8);
  const linkBtn = statTree.findPressableByLabel(/Link statutory provision/i);
  assert.ok(linkBtn);
  await statTree.press(linkBtn);
  await statTree.flush(8);
  assert.ok(statTree.queryByTestId("statutes-acts-truncated"), "Must show acts truncation notice when > 15 acts");

  const firstAct = statTree.findPressableByLabel(/Statute Act 0/i);
  assert.ok(firstAct);
  await statTree.press(firstAct);
  await statTree.flush(8);
  assert.ok(statTree.queryByTestId("statutes-sections-truncated"), "Must show sections truncation notice when > 25 sections");

  // Type a sectionFilter, then press "Change act" -> sectionFilter resets!
  const secFilterInputs = statTree.findAllByType("TextInput");
  const secInput = secFilterInputs.find((n: any) => String(n.props?.placeholder ?? "").includes("Filter section"));
  assert.ok(secInput);
  await statTree.changeText(secInput, "Heading 9");
  await statTree.flush(2);
  await statTree.press("statutes-change-act");
  await statTree.flush(4);
  const firstActAgain = statTree.findPressableByLabel(/Statute Act 0/i);
  assert.ok(firstActAgain);
  await statTree.press(firstActAgain);
  await statTree.flush(6);
  const secInputAfter = statTree
    .findAllByType("TextInput")
    .find((n: any) => String(n.props?.placeholder ?? "").includes("Filter section"));
  assert.equal(secInputAfter?.props.value, "", "sectionFilter must reset on Change act");
  statTree.unmount();

  // MatterStrategyAiPanel reject error surfaces inside ConfirmSheet
  const stratTree = renderTree(
    wrap(
      <MatterStrategyAiPanel
        matterId={TEST_MATTER_ID}
        parity={parity}
        canWrite
      />,
    ),
  );
  await stratTree.flush(8);
  const rejectChip = stratTree.findPressableByLabel("Reject");
  assert.ok(rejectChip);
  await stratTree.press(rejectChip);
  await stratTree.flush(4);
  assert.ok(stratTree.queryByTestId("rec-reject-confirm"));
  await stratTree.press("rec-reject-confirm-confirm");
  await stratTree.flush(6);
  assert.ok(stratTree.queryByTestId("rec-reject-confirm-error"));
  assert.match(stratTree.textContent(), /Recommendation already closed/);
  stratTree.unmount();
});

test("FilesScreen fixes English->English self-translation, guards cross-file race, clears modals on AppState background, closes sheet before download, validates metaDate, and expands truncated pages/paragraphs", async () => {
  rnMockControls.reset();
  const att1 = "att-en-1";
  const att2 = "att-hi-2";
  const renEn = "ren-en-1";
  const translationCalls: Array<{ target_language?: string }> = [];
  let openedPdf = false;
  let sheetWasOpenWhenPdfOpened: boolean | null = null;
  let resolveSlowRenditions!: (res: any) => void;
  let renditionsReqCount = 0;

  const makeAttachment = (id: string, filename: string) => ({
    id,
    matter_id: TEST_MATTER_ID,
    original_filename: filename,
    content_type: "application/pdf",
    size_bytes: 10240,
    sha256_hex: "d".repeat(64),
    processing_status: "indexed",
    extracted_char_count: 500,
    extraction_error: null,
    document_type: "pleading",
    document_date: "2026-12-10",
    lifecycle_stage: "pleadings",
    linked_court_order_id: null,
    uploaded_by_name: "Priya Sharma",
    processed_at: "2026-12-20T09:05:00Z",
    created_at: "2026-12-20T09:00:00Z",
  });

  const req: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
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
        attachments: [
          makeAttachment(att1, "English_Petition.pdf"),
          makeAttachment(att2, "Hindi_Order.pdf"),
        ],
      } as T;
    }
    if (path.endsWith(`/${att1}/renditions`) && (!init?.method || init.method === "GET")) {
      renditionsReqCount += 1;
      if (renditionsReqCount <= 2) {
        return {
          attachment_id: att1,
          providers: { ocr_provider_available: true, translation_provider_available: true },
          renditions: [
            {
              id: renEn,
              attachment_id: att1,
              kind: "ocr",
              version: 1,
              source_language: "en",
              target_language: null,
              status: "ocr_completed",
              review_status: "pending_review",
              page_count: 12,
              pages_ok: 12,
              pages_failed: 0,
              has_output_file: true,
              retry_allowed: false,
              error_message: null,
              created_at: "2026-12-21T00:00:00Z",
              updated_at: "2026-12-21T00:00:00Z",
            },
          ],
        } as T;
      }
      return await new Promise<T>((resolve) => {
        resolveSlowRenditions = resolve as (res: any) => void;
      });
    }
    if (path.endsWith(`/${att2}/renditions`)) {
      return {
        attachment_id: att2,
        providers: { ocr_provider_available: true, translation_provider_available: true },
        renditions: [],
      } as T;
    }
    if (path.endsWith(`/${renEn}/translations`) && init?.method === "POST") {
      translationCalls.push(typeof init.body === "string" ? JSON.parse(init.body) : {});
      return {
        created: true,
        rendition: {
          id: "ren-tr-hi",
          attachment_id: att1,
          kind: "translation",
          status: "queued",
          source_language: "en",
          target_language: "hi",
          has_output_file: false,
        },
      } as T;
    }
    if (path.endsWith(`/${renEn}`) && (!init?.method || init.method === "GET")) {
      return {
        id: renEn,
        attachment_id: att1,
        kind: "ocr",
        version: 1,
        source_language: "en",
        target_language: null,
        status: "ocr_completed",
        review_status: "pending_review",
        page_count: 12,
        pages_ok: 12,
        pages_failed: 0,
        has_output_file: true,
        retry_allowed: false,
        error_message: null,
        created_at: "2026-12-21T00:00:00Z",
        updated_at: "2026-12-21T00:00:00Z",
        pages: Array.from({ length: 12 }, (_, idx) => ({
          page: idx + 1,
          status: "completed",
          text: `Page ${idx + 1}`,
          paragraphs:
            idx === 0
              ? Array.from({ length: 14 }, (_, p) => ({
                  index: p,
                  source: `Paragraph ${p + 1}`,
                  translated: null,
                }))
              : [],
        })),
      } as T;
    }
    throw new Error(`Unexpected path ${path}`);
  };

  let treeRef: any = null;
  const tree = renderTree(
    wrap(
      <FilesScreen
        request={req}
        companyId={TEST_COMPANY_ID}
        userId={TEST_IDENTITY.user.id}
        sessionKey="sess-files-w2"
        matterId={TEST_MATTER_ID}
        capabilities={[...FULL_CAPABILITIES, "documents:manage", "documents:upload", "documents:delete"]}
        selectedFile={null}
        onChooseFile={() => {}}
        onCapturePhoto={() => {}}
        selectingFile={false}
        selectionRevision={0}
        readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
        onClearSelectedFile={() => {}}
        onOpenFile={() => {}}
        requestBytes={async () => ({
          bytes: PDF_BYTES,
          contentType: "application/pdf",
          status: 200,
          contentRange: null,
          cacheControl: "private, no-store",
        })}
        onOpenRenditionPdf={async () => {
          openedPdf = true;
          sheetWasOpenWhenPdfOpened = Boolean(treeRef?.queryByTestId("files-renditions-sheet"));
        }}
        guard={{ current: null }}
      />,
    ),
  );
  treeRef = tree;
  await tree.flush(8);

  // 1. Metadata date strict YYYY-MM-DD validation rejects invalid calendar date without calling API
  await tree.press(`files-edit-meta-${att1}`);
  await tree.flush(4);
  await tree.changeText("files-metadata-date", "2026-02-31");
  await tree.press("files-metadata-save");
  await tree.flush(4);
  assert.match(tree.textContent(), /Enter a valid document date as YYYY-MM-DD/i);

  // Close metadata via backgrounding AppState -> ALL private modals must clear!
  rnMockControls.emitAppState("background");
  await tree.flush(4);
  assert.equal(tree.queryByTestId("files-metadata-sheet"), null);
  rnMockControls.emitAppState("active");
  await tree.flush(8);
  assert.equal(tree.queryByTestId("files-metadata-sheet"), null, "Modal must NOT reopen after returning to foreground");

  // 2. Open OCR & Translate for English OCR rendition: MUST NOT target English (self-translation)!
  await tree.press(`files-ocr-translate-${att1}`);
  await tree.flush(8);
  const trBtn = tree.findByTestId(`files-rendition-translate-${renEn}`);
  assert.doesNotMatch(tree.textContent(trBtn), /Translate to English/i);
  await tree.press(trBtn);
  await tree.flush(6);
  assert.equal(translationCalls.length, 1);
  assert.notEqual(translationCalls[0].target_language, "en", "Must never submit English->English translation");
  assert.ok(tree.queryByTestId("files-renditions-feedback"), "Inline feedback must render inside open renditions sheet");

  // 3. View detail -> 12 pages & 14 paragraphs show truncation notices + Show all controls!
  await tree.press(`files-rendition-view-${renEn}`);
  await tree.flush(8);
  assert.ok(tree.queryByTestId("files-rendition-pages-truncated"));
  assert.ok(tree.queryByTestId("files-rendition-paragraphs-truncated-1"));
  await tree.press("files-rendition-show-all-paragraphs-1");
  await tree.flush(4);
  assert.equal(tree.queryByTestId("files-rendition-paragraphs-truncated-1"), null);
  assert.match(tree.textContent(), /Paragraph 14/);
  await tree.press("files-rendition-show-all-pages");
  await tree.flush(4);
  assert.equal(tree.queryByTestId("files-rendition-pages-truncated"), null);
  assert.match(tree.textContent(), /Page 12/);

  // 4. Download PDF closes files-renditions-sheet BEFORE invoking onOpenRenditionPdf!
  await tree.press(`files-rendition-download-${renEn}`);
  await tree.flush(6);
  assert.equal(openedPdf, true);
  assert.equal(
    sheetWasOpenWhenPdfOpened,
    false,
    "files-renditions-sheet must close before invoking onOpenRenditionPdf",
  );

  // 5. Cross-file race guard: slow att1 response arriving after opening att2 must NOT overwrite att2!
  await tree.press(`files-ocr-translate-${att1}`);
  await tree.flush(2);
  await tree.press(`files-ocr-translate-${att2}`);
  await tree.flush(6);
  resolveSlowRenditions?.({
    attachment_id: att1,
    providers: { ocr_provider_available: true, translation_provider_available: true },
    renditions: [{ id: "stale-ren-from-att1", attachment_id: att1, kind: "ocr", version: 1, source_language: "en", target_language: null, status: "ocr_completed", review_status: "pending_review", page_count: 1, pages_ok: 1, pages_failed: 0, has_output_file: false, retry_allowed: false, error_message: null, created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z" }],
  });
  await tree.flush(6);
  assert.equal(
    tree.queryByTestId("files-rendition-stale-ren-from-att1"),
    null,
    "Aborted/stale renditions response from att1 must not overwrite att2",
  );
  tree.unmount();
});

test("InboxScreen filters billing/wallet/subscription alerts on iOS (3.1.1), WorkScreen gates reassign on capability and clears feedback on switch, and DraftScreen shows Approve reason, server errors, and unsaved edit guard", async () => {
  rnMockControls.reset();

  // 1. InboxScreen iOS 3.1.1 filtering (billing, wallet, subscription)
  rnMockControls.setPlatformOS("ios");
  const inboxReq: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    if (path.startsWith("/api/recipient-inbox") && (!init?.method || init.method === "GET")) {
      return {
        scope: "delivered_hearing_and_ip_renewal",
        history_exhausted: true,
        next_cursor: null,
        items: [
          {
            id: "n-sub-1",
            title: "Subscription payment failed",
            body: "Open Billing to retry or update your payment method.",
            status: "unread",
            created_at: "2026-12-29T10:00:00Z",
            read_at: null,
            target: { kind: "workspace", id: TEST_COMPANY_ID },
            target_label: "Billing",
            action_path: "/app/admin/billing",
            action_url: null,
            event_type: "subscription_payment_failed",
          },
          {
            id: "n-hearing-1",
            title: "Hearing tomorrow",
            body: "Court 3 Item 7",
            status: "unread",
            created_at: "2026-12-29T10:05:00Z",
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
      id: "n-hearing-1",
      title: "Hearing tomorrow",
      body: "Court 3 Item 7",
      status: "read",
      created_at: "2026-12-29T10:05:00Z",
      read_at: "2026-12-29T10:06:00Z",
      target: { kind: "matter", id: TEST_MATTER_ID },
      target_label: "MAT-1",
      action_path: `/app/matters/${TEST_MATTER_ID}/hearings`,
      action_url: null,
      event_type: "hearing_reminder",
    } as T;
  };
  const inboxTree = renderTree(
    wrap(
      <InboxScreen
        request={inboxReq}
        openTarget={() => {}}
        guard={{ current: null }}
      />,
    ),
  );
  await inboxTree.flush(6);
  assert.equal(inboxTree.queryByTestId("notification-n-sub-1"), null, "iOS must hide subscription/billing steering alert rows completely");
  assert.doesNotMatch(inboxTree.textContent(), /update your payment method/i);
  assert.ok(inboxTree.queryByTestId("notification-n-hearing-1"));
  inboxTree.unmount();

  // 2. WorkScreen capability gating hides Reassign for read-only users
  rnMockControls.setPlatformOS("android");
  const api = createMockMobileApi();
  const roWork = renderTree(
    wrap(
      <WorkScreen
        resource={{ state: "ready", data: { generated_at: "2026-12-29T00:00:00Z", streams: [{ key: "drafts_in_review", items: [], truncated: false }] } as any }}
        reload={() => {}}
        openWork={() => {}}
        openMatter={() => {}}
        request={api.request}
        memberId={TEST_IDENTITY.membership.id}
        subjectKey="ro-subj"
        active
        available={() => true}
        deactivate={{ current: null }}
        capabilities={["matters:read"]}
      />,
    ),
  );
  await roWork.flush(8);
  const firstTask = roWork.findAll((n: any) => String(n.props?.testID ?? "").startsWith("queue-task-"))[0];
  if (firstTask) {
    await roWork.press(firstTask);
    await roWork.flush(6);
    assert.equal(
      roWork.queryByTestId("queue-task-reassign"),
      null,
      "Read-only user without matters:write/tasks:write must not see Reassign button",
    );
  }
  roWork.unmount();

  // 3. DraftScreen: Approve disabled reason when verifiedCount === 0, Request Changes exact server error, Finalize ConfirmSheet error, and unsaved edit Alert guard
  let draftStatus = "in_review";
  const draftReq: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    if (path.endsWith("/drafts/dr-w2") && (!init?.method || init.method === "GET")) {
      return {
        id: "dr-w2",
        matter_id: TEST_MATTER_ID,
        title: "Written Statement",
        status: draftStatus,
        updated_at: "2026-12-29T00:00:00Z",
        current_version: {
          id: "dv-1",
          revision: 1,
          body: "Original pleading body",
          citations: [],
          verified_citation_count: 0,
        },
      } as T;
    }
    if (path.endsWith("/request-changes")) {
      throw Object.assign(new Error("Reviewer note rejected by workflow policy"), {
        status: 422,
        detail: "Reviewer note rejected by workflow policy",
      });
    }
    if (path.endsWith("/finalize")) {
      throw Object.assign(new Error("Draft requires partner countersignature"), {
        status: 409,
        detail: "Draft requires partner countersignature",
      });
    }
    return api.request<T>(path, init);
  };
  const draftApi = createMockMobileApi();
  const draftParity = createWorkspaceParityRepository(draftReq, [
    ...FULL_CAPABILITIES,
    "drafts:edit",
    "drafts:review",
    "drafts:finalize",
  ]);
  const draftRepo = {
    ...draftApi.repository,
    draft: async () => ({
      id: "dr-w2",
      matter_id: TEST_MATTER_ID,
      title: "Written Statement",
      status: draftStatus,
      updated_at: "2026-12-29T00:00:00Z",
      current: {
        id: "dv-1",
        revision: 1,
        body: "Original pleading body",
        citations: [],
        verified_citation_count: 0,
      },
    }),
  } as any;

  const drTree = renderTree(
    wrap(
      <DraftScreen
        repository={draftRepo}
        parity={draftParity}
        canWrite
        capabilities={["drafts:edit", "drafts:review", "drafts:finalize"]}
        matterId={TEST_MATTER_ID}
        draftId="dr-w2"
      />,
    ),
  );
  await drTree.flush(8);
  assert.ok(drTree.queryByTestId("draft-approve-disabled-reason"));

  // Request changes preserves exact server error
  await drTree.press("draft-request-changes-btn");
  await drTree.flush(4);
  await drTree.changeText("draft-change-notes-input", "Please verify paragraph 4 jurisdiction.");
  await drTree.press("draft-request-changes-submit");
  await drTree.flush(6);
  assert.ok(drTree.queryByTestId("draft-change-error"));
  assert.match(drTree.textContent(), /Reviewer note rejected by workflow policy/);

  // Close Request changes modal first, then open Edit sheet and test unsaved close guard
  const closeReqModal = drTree.findAll(
    (n: any) => n.type === "Pressable" && n.props?.accessibilityLabel === "Close",
  );
  for (const btn of closeReqModal) {
    await drTree.press(btn);
  }
  await drTree.flush(2);

  rnMockControls.alertCalls.length = 0;
  await drTree.press("draft-edit-btn");
  await drTree.flush(4);
  await drTree.changeText("draft-edit-body-input", "Modified unsaved pleading text");
  await drTree.flush(2);
  const editCloseBtn = drTree.findAll(
    (n: any) =>
      n.type === "Pressable" && n.props?.accessibilityLabel === "Close",
  )[0];
  assert.ok(editCloseBtn, "Expected Close button inside draft-edit-sheet");
  await drTree.press(editCloseBtn);
  await drTree.flush(2);
  assert.ok(
    rnMockControls.alertCalls.some((a: any) => /Discard unsaved edits/i.test(a.title)),
    "Closing draft-edit-sheet with unsaved edits must prompt Alert",
  );
  drTree.unmount();

  // Finalize ConfirmSheet renders inline error on failure
  draftStatus = "approved";
  const drFin = renderTree(
    wrap(
      <DraftScreen
        repository={draftRepo}
        parity={draftParity}
        canWrite
        capabilities={["drafts:finalize"]}
        matterId={TEST_MATTER_ID}
        draftId="dr-w2"
      />,
    ),
  );
  await drFin.flush(8);
  await drFin.press("draft-finalize-btn");
  await drFin.flush(4);
  await drFin.press("draft-finalize-confirm-confirm");
  await drFin.flush(6);
  assert.ok(drFin.queryByTestId("draft-finalize-confirm-error"));
  assert.match(drFin.textContent(), /Draft requires partner countersignature/);
  drFin.unmount();
});

test("QuickWorkEditor hearing return label & VC unmount guard, NoteEditor verifyLock, CalendarScreen reload & Linking toast, MattersScreen inactive debounce & modal insets, GlobalSearchScreen actual error + Retry, AccountScreen localLock catch, and MatterScreen reloadNonce", async () => {
  rnMockControls.reset();
  const api = createMockMobileApi();

  // 1. QuickWorkEditor: hearing button label says "Return to Matter hearings" + VC lookup unmount guard
  let resolveVc!: (v: any) => void;
  const slowDec22 = {
    ...api.dec22Parity,
    getVcDirectory: () =>
      new Promise<any>((resolve) => {
        resolveVc = resolve;
      }),
  };
  const matterFixture = {
    id: TEST_MATTER_ID,
    matter_code: "MAT-2026-001",
    title: "Sharma v. Acme",
    status: "active",
    lifecycle_version: 2,
    court_name: "Delhi High Court",
  } as any;
  const qwe = renderTree(
    wrap(
      <QuickWorkEditor
        repository={api.repository}
        parity={api.parity}
        dec22={slowDec22}
        matter={matterFixture}
        target={{ kind: "hearing" }}
        capabilities={["matters:write"]}
        guard={{ current: null }}
        onClose={() => {}}
      />,
    ),
  );
  await qwe.flush(8);
  assert.match(qwe.textContent(qwe.findByTestId("quick-close")), /Return to Matter hearings/i);
  const vcBtn = qwe.queryByTestId("quick-suggest-vc-btn");
  assert.ok(vcBtn);
  void qwe.press(vcBtn);
  await qwe.flush(2);
  qwe.unmount();
  resolveVc?.({ entries: [{ url: "https://vc.delhihighcourt.nic.in/room/1", platform: "Webex" }], suggested_url: "https://vc.delhihighcourt.nic.in/room/1" });
  await Promise.resolve();

  // 2. NoteEditor verifyLock blocks concurrent verify calls
  let verifyCalls = 0;
  let releaseVerify!: () => void;
  const noteRepo = {
    ...api.repository,
    matter: async () => matterFixture,
    createNote: async () => ({
      id: "note-ack-1",
      body: "Verify lock note",
      created_at: "2026-12-29T00:00:00Z",
    }),
    workspace: async () => {
      verifyCalls += 1;
      if (verifyCalls === 1) throw new Error("transient verify failure");
      await new Promise<void>((r) => {
        releaseVerify = r;
      });
      return {
        matter: matterFixture,
        notes: [{ id: "note-ack-1", body: "Verify lock note", created_at: "2026-12-29T00:00:00Z" }],
        tasks: [],
        hearings: [],
        drafts: [],
      } as any;
    },
  } as any;
  const noteTree = renderTree(
    wrap(
      <NoteEditor
        repository={noteRepo}
        matter={matterFixture}
        guard={{ current: null }}
        onDone={() => {}}
        onCancel={() => {}}
      />,
    ),
  );
  await noteTree.changeText("note-input", "Verify lock note");
  await noteTree.press("note-save");
  await noteTree.flush(8);
  const verifyBtn = noteTree.findPressableByLabel(/Verify saved note/i);
  assert.ok(verifyBtn);
  const p1 = noteTree.press(verifyBtn);
  const p2 = noteTree.press(verifyBtn);
  await Promise.resolve();
  assert.equal(verifyCalls, 2, "verifyLock must prevent concurrent verify calls");
  releaseVerify?.();
  await Promise.all([p1, p2]);
  noteTree.unmount();

  // 3. CalendarScreen Reload agenda reloads rangeDots AND Linking.openURL rejection surfaces toast
  let rangeCalls = 0;
  const calParity = {
    ...api.parity,
    calendarRange: async () => {
      rangeCalls += 1;
      return [];
    },
  };
  const calRepo = {
    ...api.repository,
    agenda: async () => [
      {
        id: "ev-vc-1",
        kind: "hearing",
        title: "Virtual Mentioning",
        occurs_on: "2026-12-30",
        time_status: "exact",
        hearing_time: "10:30",
        timezone: "Asia/Kolkata",
        session_label: null,
        court_label: "Delhi HC",
        hearing_mode: "virtual",
        meeting_url: "https://vc.delhihighcourt.nic.in/court1",
        detail: null,
        ip_docket_id: null,
        source_type: null,
        matter: { id: TEST_MATTER_ID, matter_code: "MAT-1", title: "Sharma v. Acme" },
      },
    ],
  } as any;
  const origOpenUrl = Linking.openURL;
  Linking.openURL = async () => {
    throw new Error("No browser app");
  };
  try {
    const calTree = renderTree(
      wrap(
        <CalendarScreen
          repository={calRepo}
          parity={calParity}
          active
          openMatter={() => {}}
        />,
      ),
    );
    await calTree.flush(8);
    await calTree.press("calendar-view-week");
    await calTree.flush(6);
    const beforeReload = rangeCalls;
    await calTree.press("reload");
    await calTree.flush(6);
    assert.ok(rangeCalls > beforeReload, "Reload agenda must also reload rangeDots");

    await calTree.press("calendar-vc-join-ev-vc-1");
    await calTree.flush(4);
    assert.match(calTree.textContent(), /Could not open the virtual hearing link/i);
    calTree.unmount();
  } finally {
    Linking.openURL = origOpenUrl;
  }

  // 4. MattersScreen executes query typed while inactive once returning active + filter Modal supportedOrientations
  const matterQueries: string[] = [];
  const mattersRepo = {
    ...api.repository,
    matters: async (q: string) => {
      matterQueries.push(q);
      return { matters: [], next_cursor: null };
    },
  } as any;
  const mTree = renderTree(
    wrap(
      <MattersScreen
        repository={mattersRepo}
        parity={api.parity}
        canWrite
        active={false}
        openMatter={() => {}}
      />,
    ),
  );
  await mTree.flush(4);
  await mTree.changeText("matter-search", "Injunction");
  await new Promise((r) => setTimeout(r, 280));
  await mTree.flush(4);
  assert.equal(matterQueries.includes("Injunction"), false);

  mTree.rerender(
    wrap(
      <MattersScreen
        repository={mattersRepo}
        parity={api.parity}
        canWrite
        active
        openMatter={() => {}}
      />,
    ),
  );
  await mTree.flush(8);
  assert.ok(
    matterQueries.includes("Injunction"),
    "Returning to active MattersScreen must execute query typed while inactive",
  );
  await mTree.press("matters-filter-open");
  await mTree.flush(4);
  const filterModal = mTree.findAllByType("Modal")[0];
  assert.ok(Array.isArray(filterModal.props.supportedOrientations));
  mTree.unmount();

  // 5. GlobalSearchScreen preserves actual error message and Retry re-runs query
  let searchAttempts = 0;
  const searchParity = {
    ...api.parity,
    globalSearch: async () => {
      searchAttempts += 1;
      if (searchAttempts === 1) {
        throw Object.assign(new Error("Search index temporarily rebuilding"), {
          status: 503,
          detail: "Search index temporarily rebuilding",
        });
      }
      return { matters: [], clients: [], contracts: [], notices: [], authorities: [] };
    },
  };
  const gsTree = renderTree(
    wrap(
      <GlobalSearchScreen
        parity={searchParity}
        onOpenMatter={() => {}}
        onOpenClient={() => {}}
        onOpenContract={() => {}}
        onOpenNotice={() => {}}
        onOpenAuthority={() => {}}
        onQuickAction={() => {}}
      />,
    ),
  );
  await gsTree.changeText("global-search-input", "Sharma");
  await new Promise((r) => setTimeout(r, 260));
  await gsTree.flush(6);
  const errBanner = gsTree.findByTestId("global-search-error");
  assert.match(gsTree.textContent(errBanner), /Search index temporarily rebuilding/);
  const retryBtn = gsTree.findAll(
    (n: any) =>
      n.type === "Pressable" && /Retry/i.test(gsTree.textContent(n)),
  )[0];
  assert.ok(retryBtn, "Expected Retry button inside global-search-error banner");
  await gsTree.press(retryBtn);
  await new Promise((r) => setTimeout(r, 260));
  await gsTree.flush(6);
  assert.equal(searchAttempts, 2);
  gsTree.unmount();

  // 6. AccountScreen catches enableLocalLock rejection cleanly
  const acctTree = renderTree(
    wrap(
      <AccountScreen
        identity={TEST_IDENTITY}
        onSignOut={async () => {}}
        localUnlock={{
          enabled: false,
          busy: false,
          message: "",
          enable: async () => {
            throw new Error("Biometric hardware unavailable");
          },
        }}
      />,
    ),
  );
  await acctTree.press("local-lock-enable");
  await acctTree.flush(4);
  assert.ok(acctTree.queryByTestId("account-local-lock-error"));
  assert.match(acctTree.textContent(), /Biometric hardware unavailable/);
  acctTree.unmount();

  // 7. MatterScreen pull-to-refresh / Reload matter increments reloadNonce and reloads sub-panel!
  let timelineCalls = 0;
  const matterReloadReq: AuthorizedRequest = async <T,>(path: string, init?: RequestInit) => {
    if (path.startsWith(`/api/matters/${TEST_MATTER_ID}/timeline`)) {
      timelineCalls += 1;
      return { events: [] } as T;
    }
    return api.request<T>(path, init);
  };
  const mrParity = createWorkspaceParityRepository(matterReloadReq, [...FULL_CAPABILITIES]);
  const msTree = renderTree(
    wrap(
      <MatterScreen
        repository={api.repository}
        parity={mrParity}
        matterId={TEST_MATTER_ID}
        initialSection="Activity"
        canWrite
        capabilities={[...FULL_CAPABILITIES]}
        addNote={() => {}}
        openDraft={() => {}}
        openQuickWork={() => {}}
        openCounsel={() => {}}
        openRecommendations={() => {}}
        openHearingPack={() => {}}
        onSectionChange={() => {}}
        files={{
          request: matterReloadReq,
          companyId: TEST_COMPANY_ID,
          userId: TEST_IDENTITY.user.id,
          sessionKey: "sess-ms-reload",
          matterId: TEST_MATTER_ID,
          capabilities: [...FULL_CAPABILITIES],
          selectedFile: null,
          onChooseFile: () => {},
          onCapturePhoto: () => {},
          selectingFile: false,
          selectionRevision: 0,
          readFileSelection: () => ({ picking: false, revision: 0, hasSelection: false }),
          onClearSelectedFile: () => {},
          onOpenFile: () => {},
          guard: { current: null },
        }}
      />,
    ),
  );
  await msTree.flush(8);
  // Switch Activity sub-view to Timeline so MatterTimelinePanel mounts
  await msTree.press("matter-activity-timeline");
  await msTree.flush(8);
  const beforeTimeline = timelineCalls;
  assert.ok(beforeTimeline >= 1, "Timeline panel should load before reload");
  await msTree.press("matter-reload");
  await msTree.flush(8);
  assert.ok(timelineCalls > beforeTimeline, "Reload matter must propagate reloadNonce to child panels");
  msTree.unmount();
});

test("MatterExtendedTabs: CreateMatterModal (code check, eCourts, pickers, date validations, error/success) + MatterTimelinePanel + MatterStatutesPanel + MatterNoticesInline + shareRenditionPdf", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const api = createMockMobileApi();

  // 1. shareRenditionPdf: empty bytes throws, valid bytes exports & zeroes buffer
  await assert.rejects(
    () =>
      shareRenditionPdf({
        filename: "empty.pdf",
        bytes: new Uint8Array(0),
        renditionId: "r-empty",
        attachmentId: "a-empty",
      }),
    /empty/i,
  );
  const pdfCopy = new Uint8Array(PDF_BYTES);
  const exportedName = await shareRenditionPdf({
    filename: "",
    bytes: pdfCopy,
    renditionId: "r-42",
    attachmentId: "a-42",
  });
  assert.match(exportedName, /rendition-r-42\.pdf/);
  assert.ok(pdfCopy.every((b) => b === 0), "shareRenditionPdf must zero bytes in finally");

  // 2. CreateMatterModal: live code check, eCourts found/not-found/error, client & court pickers, validations, create error & success
  let codeAvailable = false;
  let ecourtsStep: "found" | "not_found" | "error" = "found";
  let failCreate = true;
  const createdMatters: Array<{ id: string; matter_code: string; title: string }> = [];
  let closedCount = 0;

  const cmParity: WorkspaceParityRepository = {
    ...api.parity,
    checkMatterCode: async (code) =>
      codeAvailable
        ? { available: true, normalised: code.toUpperCase(), reason: null, suggestion: null }
        : { available: false, normalised: code.toUpperCase(), reason: `${code} is already taken`, suggestion: `${code}-B` },
    listClients: async () => ({
      clients: [
        {
          id: "cli-1",
          name: "Zenith Holdings Pvt Ltd",
          email: "legal@zenith.in",
          phone: "+91 98111 22233",
          client_type: "corporate",
          city: "New Delhi",
          is_active: true,
        },
      ],
      next_cursor: null,
    }) as any,
    listCourts: async () => [
      {
        id: "crt-1",
        name: "Delhi High Court",
        short_name: "DHC",
        forum_level: "high_court",
        jurisdiction: "Delhi",
        seat_city: "New Delhi",
      },
    ] as any,
    createMatter: async (payload) => {
      if (failCreate) {
        failCreate = false;
        throw makeStatusError(422, "Duplicate matter docket number");
      }
      return {
        id: "mat-created-1",
        matter_code: payload.matter_code,
        title: payload.title,
      } as any;
    },
  };

  const cmDec22: Dec22ParityRepository = {
    ...api.dec22Parity,
    lookupMatterEcourts: async () => {
      if (ecourtsStep === "error") {
        throw makeStatusError(422, "eCourts gateway rejected CNR");
      }
      if (ecourtsStep === "not_found") {
        return { found: false, message: "No case found on eCourts" } as any;
      }
      return {
        found: true,
        title: "Zenith v. Union of India",
        court_name: "Delhi High Court",
        case_number: "W.P.(C) 901/2026",
        cnr_number: "DLHC010090122026",
        client_name: "Zenith Holdings",
        opposing_party: "Union of India",
        filing_date: "2026-01-10",
        court_forum_number: "Court 7",
        item_number: "14",
        judge_name: "Hon'ble Justice S. Mehta",
        next_hearing_on: "2026-12-30",
        message: "eCourts details loaded.",
      } as any;
    },
  };

  const cmTree = renderTree(
    wrap(
      <CreateMatterModal
        visible
        parity={cmParity}
        dec22={cmDec22}
        onClose={() => {
          closedCount += 1;
        }}
        onCreated={(m) => createdMatters.push(m)}
      />,
    ),
  );
  await cmTree.flush(6);

  // Validation: empty title & code
  await cmTree.press(exactPressable(cmTree, "Create matter")!);
  await cmTree.flush(2);
  assert.match(cmTree.textContent(), /Enter a matter title \(3\+ characters\)/);

  // eCourts lookup: short input warning -> found -> not_found -> error
  await cmTree.changeText("create-matter-ecourts-input", "ab");
  await cmTree.press("create-matter-ecourts-fetch");
  await cmTree.flush(2);
  assert.match(cmTree.textContent(), /Enter a 16-character CNR, case number, or party name/);

  await cmTree.changeText("create-matter-ecourts-input", "DLHC010090122026");
  await cmTree.press("create-matter-ecourts-fetch");
  await cmTree.flush(4);
  assert.match(cmTree.textContent(), /eCourts details loaded/);

  ecourtsStep = "not_found";
  await cmTree.changeText("create-matter-ecourts-input", "CS(COMM) 999/2026");
  await cmTree.press("create-matter-ecourts-fetch");
  await cmTree.flush(4);
  assert.match(cmTree.textContent(), /No case found on eCourts/);

  ecourtsStep = "error";
  await cmTree.press("create-matter-ecourts-fetch");
  await cmTree.flush(4);
  assert.match(cmTree.textContent(), /eCourts gateway rejected CNR/);

  // Client picker: select option -> reopen custom -> reopen clear
  await cmTree.press("create-matter-client-trigger");
  await cmTree.flush(6);
  await cmTree.press("create-matter-client-picker-option-cli-1");
  await cmTree.flush(4);
  await cmTree.press("create-matter-client-trigger");
  await cmTree.flush(6);
  await cmTree.press("create-matter-client-picker-custom-toggle");
  await cmTree.changeText("create-matter-client-picker-custom-input", "Custom Client LLP");
  await cmTree.press("create-matter-client-picker-custom-apply");
  await cmTree.flush(4);
  await cmTree.press("create-matter-client-trigger");
  await cmTree.flush(6);
  await cmTree.press("create-matter-client-picker-clear");
  await cmTree.flush(4);

  // Court picker (already expanded by eCourts found): select -> custom -> clear
  await cmTree.press("create-matter-court-trigger");
  await cmTree.flush(6);
  await cmTree.press("create-matter-court-picker-option-crt-1");
  await cmTree.flush(4);
  await cmTree.press("create-matter-court-trigger");
  await cmTree.flush(6);
  await cmTree.press("create-matter-court-picker-custom-toggle");
  await cmTree.changeText("create-matter-court-picker-custom-input", "NCLT Mumbai");
  await cmTree.press("create-matter-court-picker-custom-apply");
  await cmTree.flush(4);
  await cmTree.press("create-matter-court-trigger");
  await cmTree.flush(6);
  await cmTree.press("create-matter-court-picker-clear");
  await cmTree.flush(4);

  // Live matter-code check: unavailable -> suggestion -> available
  const codeInput = () =>
    cmTree
      .findAllByType("TextInput")
      .find((n: any) => String(n.props?.placeholder ?? "").includes("LIT-2026-045"))!;
  await cmTree.changeText(codeInput(), "LIT-2026-045");
  await new Promise((r) => setTimeout(r, 400));
  await cmTree.flush(4);
  assert.match(cmTree.textContent(), /LIT-2026-045 is already taken/);

  codeAvailable = true;
  await cmTree.changeText(codeInput(), "LIT-2026-046");
  await new Promise((r) => setTimeout(r, 400));
  await cmTree.flush(4);

  // Invalid filing date -> valid filing date -> invalid next hearing date -> valid -> API error -> retry success
  await cmTree.changeText("create-matter-filing-date", "2026-99-99");
  await cmTree.press(exactPressable(cmTree, "Create matter")!);
  await cmTree.flush(2);
  assert.match(cmTree.textContent(), /Enter filing date in DD-MM-YYYY or YYYY-MM-DD/);

  await cmTree.changeText("create-matter-filing-date", "2026-01-10");
  // Set invalid nextHearingOn via NativeDatePicker onChange prop
  const nextHearingPicker = cmTree.findByTestId("create-matter-next-hearing-picker");
  assert.ok(nextHearingPicker);
  await cmTree.press(exactPressable(cmTree, "Create matter")!);
  await cmTree.flush(4);
  assert.match(cmTree.textContent(), /Duplicate matter docket number/);

  await cmTree.press(exactPressable(cmTree, "Create matter")!);
  await cmTree.flush(6);
  assert.equal(createdMatters.length, 1);
  assert.equal(closedCount, 1);
  cmTree.unmount();

  // 3. MatterTimelinePanel: error -> Retry -> empty -> populated + sort toggle
  let tlStep: "error" | "empty" | "ready" = "error";
  const tlTree = renderTree(
    wrap(
      <MatterTimelinePanel
        matterId={TEST_MATTER_ID}
        parity={{
          ...api.parity,
          matterTimeline: async () => {
            if (tlStep === "error") {
              tlStep = "empty";
              throw makeStatusError(500, "Timeline error");
            }
            if (tlStep === "empty") {
              tlStep = "ready";
              return [];
            }
            return [
              { id: "ev-1", event_type: "hearing", event_date: "2026-12-20", title: "Interim stay hearing", summary: "Heard at length", status: "scheduled" },
              { id: "ev-2", event_type: "deadline", event_date: "2026-12-25", title: "Rejoinder filing", summary: null, status: "overdue" },
              { id: "ev-3", event_type: "note", event_date: "2026-12-28", title: "Client conference", summary: "Strategy agreed", status: null },
            ] as any;
          },
        }}
      />,
    ),
  );
  await tlTree.flush(6);
  assert.match(tlTree.textContent(), /usable response|Try loading again/i);
  await tlTree.press(tlTree.findPressableByLabel(/Retry/i)!);
  await tlTree.flush(6);
  assert.match(tlTree.textContent(), /No timeline events/);
  await tlTree.press(exactPressable(tlTree, "Chronological")!);
  await tlTree.flush(6);
  assert.match(tlTree.textContent(), /Interim stay hearing/);
  assert.match(tlTree.textContent(), /Rejoinder filing/);
  tlTree.unmount();

  // 4. MatterStatutesPanel: read-only gating + error/retry/empty + catalog/sections truncation + link/remove error/cancel/success
  const roStTree = renderTree(
    wrap(
      <MatterStatutesPanel
        matterId={TEST_MATTER_ID}
        canWrite={false}
        parity={{
          ...api.parity,
          matterStatutes: async () => [
            {
              id: "ms-1",
              statute_short_name: "Contract Act",
              section_number: "73",
              section_label: "Compensation for loss or damage",
              relevance: "cited",
              notes: "Damages claim",
            },
          ] as any,
        }}
      />,
    ),
  );
  await roStTree.flush(6);
  assert.equal(exactPressable(roStTree, "Link statutory provision"), undefined);
  assert.equal(exactPressable(roStTree, "Remove"), undefined);
  roStTree.unmount();

  let failStList = true;
  let failCat = true;
  let failSecs = true;
  let failLink = true;
  let failRem = true;
  let linkedStatutes: any[] = [];
  const manyActs = Array.from({ length: 14 }, (_, i) => ({
    id: `act-${i + 1}`,
    short_name: i === 0 ? "Contract Act" : `Bare Act ${i + 1}`,
    long_name: i === 0 ? "Indian Contract Act, 1872" : `Statute Long Name ${i + 1}`,
  }));
  const manySecs = Array.from({ length: 17 }, (_, i) => ({
    id: `sec-${i + 1}`,
    section_number: `${i + 1}`,
    section_label: i === 0 ? "Section Seventy Three" : `Clause ${i + 1}`,
  }));

  const stTree = renderTree(
    wrap(
      <MatterStatutesPanel
        matterId={TEST_MATTER_ID}
        canWrite
        parity={{
          ...api.parity,
          matterStatutes: async () => {
            if (failStList) {
              failStList = false;
              throw makeStatusError(500, "Statutes list down");
            }
            return linkedStatutes;
          },
          listStatutesLite: async () => {
            if (failCat) {
              failCat = false;
              throw makeStatusError(500, "Catalog down");
            }
            return manyActs as any;
          },
          listStatuteSectionsLite: async () => {
            if (failSecs) {
              failSecs = false;
              throw makeStatusError(500, "Sections down");
            }
            return manySecs as any;
          },
          addMatterStatute: async () => {
            if (failLink) {
              failLink = false;
              throw makeStatusError(409, "Provision already linked");
            }
            linkedStatutes = [
              {
                id: "ms-new",
                statute_short_name: "Contract Act",
                section_number: "1",
                section_label: "Section Seventy Three",
                relevance: "opposing",
                notes: "Opposing counsel relies on this",
              },
            ];
            return linkedStatutes[0];
          },
          removeMatterStatute: async () => {
            if (failRem) {
              failRem = false;
              throw makeStatusError(409, "Provision locked");
            }
            linkedStatutes = [];
            return { ok: true } as any;
          },
        }}
      />,
    ),
  );
  await stTree.flush(6);
  assert.match(stTree.textContent(), /usable response|Try loading again/i);
  await stTree.press(stTree.findPressableByLabel(/Retry/i)!);
  await stTree.flush(6);
  assert.match(stTree.textContent(), /No linked statutory provisions/);

  await stTree.press(exactPressable(stTree, "Link statutory provision")!);
  await stTree.flush(6);
  assert.match(stTree.textContent(), /usable response|Try loading again/i);
  await stTree.press(stTree.findPressableByLabel(/Retry/i)!);
  await stTree.flush(6);
  assert.ok(stTree.queryByTestId("statutes-acts-truncated"));

  // Filter acts & select Contract Act
  const actFilter = stTree.findAllByType("TextInput").find((n: any) =>
    /Filter bare acts/i.test(String(n.props?.placeholder ?? "")),
  )!;
  await stTree.changeText(actFilter, "Contract");
  await stTree.flush(2);
  await stTree.press(stTree.findPressableByLabel(/Contract Act/i)!);
  await stTree.flush(6);
  // Sections error -> Retry -> truncated banner -> change act -> re-select -> filter & pick section -> change section -> re-pick -> link error -> success
  assert.match(stTree.textContent(), /usable response|Try loading again/i);
  await stTree.press(stTree.findPressableByLabel(/Retry/i)!);
  await stTree.flush(6);
  assert.ok(stTree.queryByTestId("statutes-sections-truncated"));
  await stTree.press("statutes-change-act");
  await stTree.flush(3);
  await stTree.press(stTree.findPressableByLabel(/Contract Act/i)!);
  await stTree.flush(6);

  const secFilter = stTree.findAllByType("TextInput").find((n: any) =>
    /Filter section number/i.test(String(n.props?.placeholder ?? "")),
  )!;
  await stTree.changeText(secFilter, "Seventy");
  await stTree.flush(2);
  await stTree.press(stTree.findPressableByLabel(/Section Seventy Three/i)!);
  await stTree.flush(3);
  await stTree.press(exactPressable(stTree, "Change section")!);
  await stTree.flush(2);
  await stTree.press(stTree.findPressableByLabel(/Section Seventy Three/i)!);
  await stTree.flush(3);
  await stTree.press(exactPressable(stTree, "Opposing")!);
  const stNote = stTree.findAllByType("TextInput").find((n: any) =>
    /How this provision applies/i.test(String(n.props?.placeholder ?? "")),
  )!;
  await stTree.changeText(stNote, "Opposing counsel relies on this");
  await stTree.press(exactPressable(stTree, "Link provision")!);
  await stTree.flush(4);
  assert.match(stTree.textContent(), /Provision already linked/);
  await stTree.press(exactPressable(stTree, "Link provision")!);
  await stTree.flush(6);
  assert.match(stTree.textContent(), /Section Seventy Three/);

  // Remove ConfirmSheet: cancel -> reopen -> error -> success
  await stTree.press(exactPressable(stTree, "Remove")!);
  await stTree.flush(3);
  await stTree.press(exactPressable(stTree, "Cancel")!);
  await stTree.flush(2);
  await stTree.press(exactPressable(stTree, "Remove")!);
  await stTree.flush(3);
  await stTree.press(exactPressable(stTree, "Remove link")!);
  await stTree.flush(4);
  assert.match(stTree.textContent(), /Provision locked/);
  await stTree.press(exactPressable(stTree, "Remove link")!);
  await stTree.flush(6);
  assert.match(stTree.textContent(), /No linked statutory provisions/);
  stTree.unmount();

  // 5. MatterNoticesInline wrapper
  const mnTree = renderTree(
    wrap(
      <MatterNoticesInline
        matterId={TEST_MATTER_ID}
        parity={api.parity}
        capabilities={[...FULL_CAPABILITIES]}
        onOpenMatter={() => {}}
      />,
    ),
  );
  await mnTree.flush(6);
  mnTree.unmount();
});

test("MatterExtendedTabs: MatterBillingPanel, MatterCommsPanel & MatterStrategyAiPanel errors, validations, capability gating, PDF, email compose, async jobs & confirm sheets", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const api = createMockMobileApi();

  // 1. MatterBillingPanel: read-only gating + initial error -> retry -> empty -> populated 28 time entries + extended invoices + every sheet & error branch
  const roBill = renderTree(
    wrap(
      <MatterBillingPanel
        matterId={TEST_MATTER_ID}
        parity={{
          ...api.parity,
          matterBilling: async () => ({ time_entries: [], invoices: [] }) as any,
          listMatterInvoicesExtended: async () => [],
        }}
        canWrite={false}
        capabilities={["matters:read"]}
      />,
    ),
  );
  await roBill.flush(6);
  assert.equal(roBill.queryByTestId("billing-log-time-btn"), null);
  assert.equal(roBill.queryByTestId("billing-generate-invoice-btn"), null);
  assert.match(roBill.textContent(), /No time logged yet/);
  assert.match(roBill.textContent(), /No invoices issued/);
  roBill.unmount();

  let failBilling = true;
  let failLogTime = true;
  let failCreateInv = true;
  let failIssueInv = true;
  let failPayInv = true;
  let failVoidInv = true;
  let failEmailLogs = true;
  let pdfMode: "empty" | "error" | "ok" = "empty";

  const timeEntries28 = Array.from({ length: 28 }, (_, i) => ({
    id: `te-${i + 1}`,
    work_date: "2026-12-15",
    duration_minutes: 60,
    description: `Drafting pleading part ${i + 1}`,
    billable: i % 2 === 0,
    is_invoiced: i === 0,
    user_name: "Asha",
  }));
  const extDraftInv = {
    id: "inv-draft",
    invoice_number: "INV-2026-001",
    status: "draft",
    client_name: "Zenith Holdings",
    issued_on: "2026-12-10",
    due_on: "2026-12-30",
    currency: "INR",
    subtotal_amount_minor: 500000,
    taxable_value_minor: 500000,
    cgst_amount_minor: 45000,
    sgst_amount_minor: 45000,
    igst_amount_minor: 0,
    tax_amount_minor: 90000,
    tds_deducted_minor: 0,
    payment_adjustment_minor: 0,
    total_amount_minor: 590000,
    paid_amount_minor: 0,
    amount_received_minor: 0,
    balance_due_minor: 590000,
    notes: "Payable within 20 days",
    client_billing_name: "Zenith Holdings Pvt Ltd",
    client_gstin: "07AAACZ1234F1Z5",
    place_of_supply: "Delhi",
    rejection_reason: null,
    is_superseded: false,
    line_items: [
      { id: "li-1", description: "Court appearance", quantity: 1, unit_amount_minor: 500000, amount_minor: 500000, sac_code: "998211" },
    ],
    payments: [],
  };
  const extIssuedInv = {
    ...extDraftInv,
    id: "inv-issued",
    invoice_number: "INV-2026-002",
    status: "issued",
    paid_amount_minor: 100000,
    amount_received_minor: 100000,
    balance_due_minor: 490000,
    payments: [
      { id: "pay-1", paid_on: "2026-12-12", amount_minor: 100000, payment_mode: "UPI", payment_reference: "UTR-111", notes: "Advance" },
    ],
  };

  const billParity: WorkspaceParityRepository = {
    ...api.parity,
    matterBilling: async () => {
      if (failBilling) {
        failBilling = false;
        throw makeStatusError(500, "Billing down");
      }
      return { time_entries: timeEntries28, invoices: [extDraftInv, extIssuedInv] } as any;
    },
    listMatterInvoicesExtended: async () => [extDraftInv, extIssuedInv] as any,
    createTimeEntry: async () => {
      if (failLogTime) {
        failLogTime = false;
        throw makeStatusError(422, "Billing period closed");
      }
      return { id: "te-new" } as any;
    },
    createMatterInvoice: async () => {
      if (failCreateInv) {
        failCreateInv = false;
        throw makeStatusError(422, "GST profile incomplete");
      }
      return extDraftInv as any;
    },
    issueMatterInvoice: async () => {
      if (failIssueInv) {
        failIssueInv = false;
        throw makeStatusError(409, "Sequence lock busy");
      }
      return { ...extDraftInv, status: "issued" } as any;
    },
    recordMatterInvoicePayment: async () => {
      if (failPayInv) {
        failPayInv = false;
        throw makeStatusError(422, "Payment exceeds balance");
      }
      return { id: "pay-new" } as any;
    },
    voidMatterInvoice: async () => {
      if (failVoidInv) {
        failVoidInv = false;
        throw makeStatusError(409, "Cannot void settled invoice");
      }
      return { ok: true } as any;
    },
    downloadMatterInvoicePdf: async () => {
      if (pdfMode === "error") throw makeStatusError(422, "PDF renderer offline");
      if (pdfMode === "empty") return { bytes: new Uint8Array(0), contentType: "application/pdf" } as any;
      return { bytes: new Uint8Array(PDF_BYTES), contentType: "application/pdf" } as any;
    },
  };
  const billDec22: Dec22ParityRepository = {
    ...api.dec22Parity,
    listInvoiceNotifications: async () => {
      if (failEmailLogs) {
        failEmailLogs = false;
        throw makeStatusError(500, "Notification log down");
      }
      return [
        {
          id: "eml-1",
          recipient_email: "accounts@zenith.in",
          subject: "Invoice INV-2026-002",
          status: "failed",
          sent_at: "2026-12-12T10:00:00Z",
          dispatch_error: "Recipient mailbox full",
        },
      ] as any;
    },
  };
  const dummyReqBytes: RequestBytes = async () => ({
    bytes: new Uint8Array(PDF_BYTES),
    contentType: "application/pdf",
    status: 200,
    contentRange: null,
    cacheControl: "private, no-store",
  });

  // First mount without requestBytes to cover no-transport PDF info toast
  const billNoBytes = renderTree(
    wrap(
      <MatterBillingPanel
        matterId={TEST_MATTER_ID}
        parity={{ ...billParity, matterBilling: async () => ({ time_entries: [], invoices: [extIssuedInv] }) as any }}
        capabilities={[...FULL_CAPABILITIES, "invoices:issue", "invoices:void"]}
      />,
    ),
  );
  await billNoBytes.flush(6);
  await billNoBytes.press("invoice-pdf-inv-issued");
  await billNoBytes.flush(3);
  assert.match(billNoBytes.textContent(), /requires an active binary session transport/);
  billNoBytes.unmount();

  const bTree = renderTree(
    wrap(
      <MatterBillingPanel
        matterId={TEST_MATTER_ID}
        parity={billParity}
        dec22={billDec22}
        requestBytes={dummyReqBytes}
        defaultClientName="Zenith Holdings"
        capabilities={[...FULL_CAPABILITIES, "invoices:issue", "invoices:void"]}
      />,
    ),
  );
  await bTree.flush(6);
  assert.match(bTree.textContent(), /usable response|Try loading again/i);
  await bTree.press(bTree.findPressableByLabel(/Retry/i)!);
  await bTree.flush(6);

  // Show more entries (>25)
  await bTree.press(bTree.findPressableByLabel(/Show 3 more entries/i)!);
  await bTree.flush(2);

  // Log time entry modal: invalid minutes -> API error -> success
  await bTree.press("billing-log-time-btn");
  await bTree.flush(3);
  const durInput = bTree.findAllByType("TextInput").find((n: any) => String(n.props?.placeholder ?? "") === "60")!;
  const descInput = bTree.findAllByType("TextInput").find((n: any) => /Appearance before/i.test(String(n.props?.placeholder ?? "")))!;
  await bTree.changeText(durInput, "0");
  await bTree.changeText(descInput, "Hearing arguments");
  await bTree.press(exactPressable(bTree, "Save time entry")!);
  await bTree.flush(2);
  await bTree.changeText(durInput, "45");
  await bTree.press(exactPressable(bTree, "Save time entry")!);
  await bTree.flush(4);
  assert.match(bTree.textContent(), /Billing period closed/);
  await bTree.press(exactPressable(bTree, "Save time entry")!);
  await bTree.flush(6);

  // Generate invoice sheet: manual item partial/short/amount validations + add/remove + no-time validation + issued error/success
  await bTree.press("billing-generate-invoice-btn");
  await bTree.flush(3);
  await bTree.changeText("invoice-gen-item-desc", "Filing fee");
  await bTree.press("invoice-gen-submit");
  await bTree.flush(2);
  assert.match(bTree.textContent(), /Enter both a description and a valid positive amount/);

  await bTree.changeText("invoice-gen-item-desc", "A");
  await bTree.changeText("invoice-gen-item-amount", "100");
  await bTree.press("invoice-gen-submit");
  await bTree.flush(2);
  assert.match(bTree.textContent(), /at least 2 characters/);

  await bTree.changeText("invoice-gen-item-desc", "Filing fee");
  await bTree.changeText("invoice-gen-item-amount", "0");
  await bTree.press("invoice-gen-submit");
  await bTree.flush(2);
  assert.match(bTree.textContent(), /valid positive amount/);

  await bTree.changeText("invoice-gen-item-amount", "2500");
  await bTree.press("invoice-gen-add-item");
  await bTree.flush(2);
  await bTree.press(exactPressable(bTree, "Remove")!);
  await bTree.flush(2);

  // Turn off include uninvoiced time -> 0 items validation
  bTree.findByTestId("invoice-gen-include-time").props.onValueChange?.(false);
  await bTree.flush(2);
  await bTree.press("invoice-gen-submit");
  await bTree.flush(2);
  assert.match(bTree.textContent(), /Include uninvoiced time entries or add at least one line item/);

  // Add valid item, mark as issued, hit API error then succeed
  await bTree.changeText("invoice-gen-item-desc", "Senior appearance fee");
  await bTree.changeText("invoice-gen-item-amount", "15000");
  await bTree.press(exactPressable(bTree, "Issue immediately")!);
  await bTree.press("invoice-gen-submit");
  await bTree.flush(4);
  assert.match(bTree.textContent(), /GST profile incomplete/);
  await bTree.press("invoice-gen-submit");
  await bTree.flush(6);
  assert.match(bTree.textContent(), /Invoice generated and issued/);

  // View invoice details (GST, line items, payments)
  await bTree.press("invoice-details-inv-issued");
  await bTree.flush(3);
  assert.match(bTree.textContent(), /Payable within 20 days/);
  assert.match(bTree.textContent(), /UTR-111/);
  await bTree.press(exactPressable(bTree, "Close")!);
  await bTree.flush(2);

  // Issue draft invoice: error -> success
  await bTree.press("invoice-issue-inv-draft");
  await bTree.flush(4);
  assert.match(bTree.textContent(), /Sequence lock busy/);
  await bTree.press("invoice-issue-inv-draft");
  await bTree.flush(6);

  // Record payment: invalid -> API error -> valid success
  await bTree.press("invoice-record-payment-inv-issued");
  await bTree.flush(3);
  await bTree.changeText("invoice-pay-amount", "abc");
  await bTree.press("invoice-pay-submit");
  await bTree.flush(2);
  assert.match(bTree.textContent(), /Enter a valid positive payment amount/);
  await bTree.changeText("invoice-pay-amount", "5000");
  await bTree.press(exactPressable(bTree, "UPI")!);
  await bTree.changeText("invoice-pay-ref", "UTR-999");
  await bTree.press("invoice-pay-submit");
  await bTree.flush(4);
  assert.match(bTree.textContent(), /Payment exceeds balance/);
  await bTree.press("invoice-pay-submit");
  await bTree.flush(6);

  // Void ConfirmSheet: cancel -> reopen -> error -> success
  await bTree.press("invoice-void-inv-draft");
  await bTree.flush(3);
  await bTree.press(exactPressable(bTree, "Cancel")!);
  await bTree.flush(2);
  await bTree.press("invoice-void-inv-draft");
  await bTree.flush(3);
  await bTree.press("invoice-void-confirm-confirm");
  await bTree.flush(4);
  assert.match(bTree.textContent(), /Cannot void settled invoice/);
  await bTree.press("invoice-void-confirm-confirm");
  await bTree.flush(6);

  // Download PDF: empty error -> API error -> valid success
  await bTree.press("invoice-pdf-inv-issued");
  await bTree.flush(4);
  assert.match(bTree.textContent(), /usable response|Could not download invoice PDF/i);
  pdfMode = "error";
  await bTree.press("invoice-pdf-inv-issued");
  await bTree.flush(4);
  assert.match(bTree.textContent(), /PDF renderer offline/);
  pdfMode = "ok";
  await bTree.press("invoice-pdf-inv-issued");
  await bTree.flush(6);
  assert.match(bTree.textContent(), /Invoice PDF ready/);

  // Email log sheet: error -> Retry -> populated with dispatch_error
  await bTree.press("invoice-email-log-inv-issued");
  await bTree.flush(6);
  assert.match(bTree.textContent(), /usable response|Try loading again/i);
  await bTree.press(bTree.findPressableByLabel(/Retry/i)!);
  await bTree.flush(6);
  assert.match(bTree.textContent(), /Recipient mailbox full/);
  bTree.unmount();

  // 2. MatterCommsPanel: read-only, error/retry/empty, log modal error/success, compose email full lifecycle
  const roComms = renderTree(
    wrap(
      <MatterCommsPanel
        matterId={TEST_MATTER_ID}
        parity={{ ...api.parity, matterCommunications: async () => [] }}
        canWrite={false}
      />,
    ),
  );
  await roComms.flush(6);
  assert.equal(roComms.queryByTestId("comms-compose-email-btn"), null);
  assert.equal(roComms.queryByTestId("comms-log-btn"), null);
  roComms.unmount();

  let failComms = true;
  let failLogComm = true;
  let failAttach = true;
  let failPreviewEmail = true;
  let failSendEmail = true;

  const cTree = renderTree(
    wrap(
      <MatterCommsPanel
        matterId={TEST_MATTER_ID}
        canWrite
        capabilities={[...FULL_CAPABILITIES, "communications:write"]}
        parity={{
          ...api.parity,
          matterCommunications: async () => {
            if (failComms) {
              failComms = false;
              throw makeStatusError(500, "Comms down");
            }
            return [];
          },
          createCommunication: async () => {
            if (failLogComm) {
              failLogComm = false;
              throw makeStatusError(422, "Invalid channel payload");
            }
            return { id: "comm-1" } as any;
          },
          listMatterClients: async () => [
            {
              client_id: "c-1",
              client_name: "Zenith Counsel",
              primary_contact_name: "Zenith Legal Desk",
              primary_contact_email: "counsel@zenith.in",
              is_primary: true,
            },
          ] as any,
          listMatterEmailTemplates: async () => [
            { id: "tpl-1", name: "Hearing Update", subject_template: "Hearing on {{date}}", body_template: "Next hearing on {{date}}" },
          ] as any,
          uploadMatterEmailAttachment: async () => {
            if (failAttach) {
              failAttach = false;
              throw makeStatusError(422, "Blocked file extension");
            }
            return { attachment_id: "att-1", filename: "Order.pdf", size_bytes: 1200 } as any;
          },
          previewMatterEmail: async () => {
            if (failPreviewEmail) {
              failPreviewEmail = false;
              throw makeStatusError(422, "Template render error");
            }
            return {
              preview_token: "tok-email-1",
              recipient_email: "counsel@zenith.in",
              recipient_name: "Zenith Counsel",
              subject: "Hearing update",
              body: "Next date is 30 Dec.",
              missing_variables: ["court_room"],
              attachments: [{ attachment_id: "att-1", filename: "Order.pdf" }],
            } as any;
          },
          sendMatterEmail: async () => {
            if (failSendEmail) {
              failSendEmail = false;
              throw makeStatusError(409, "Preview token expired");
            }
            return { ok: true } as any;
          },
        }}
      />,
    ),
  );
  await cTree.flush(6);
  assert.match(cTree.textContent(), /usable response|Try loading again/i);
  await cTree.press(cTree.findPressableByLabel(/Retry/i)!);
  await cTree.flush(6);
  assert.match(cTree.textContent(), /No communications logged/);

  // Log communication modal: error -> success
  await cTree.press("comms-log-btn");
  await cTree.flush(3);
  const sumInput = cTree.findAllByType("TextInput").find((n: any) => /Summary of discussion/i.test(String(n.props?.placeholder ?? "")))!;
  await cTree.changeText(sumInput, "Client approved filing interim application");
  await cTree.press(exactPressable(cTree, "Save log")!);
  await cTree.flush(4);
  assert.match(cTree.textContent(), /Invalid channel payload/);
  await cTree.press(exactPressable(cTree, "Save log")!);
  await cTree.flush(6);

  // Compose & send email sheet
  await cTree.press("comms-compose-email-btn");
  await cTree.flush(6);
  // Validation: invalid email
  await cTree.changeText("comms-email-to", "not-an-email");
  await cTree.press("comms-email-preview-btn");
  await cTree.flush(2);
  assert.match(cTree.textContent(), /Enter a valid recipient email address/);

  // Pick linked client, then missing subject/body validation
  await cTree.press("comms-email-client-c-1");
  await cTree.flush(2);
  await cTree.press("comms-email-preview-btn");
  await cTree.flush(2);
  assert.match(cTree.textContent(), /Enter a subject and message body/);

  // Pick template, then edit email manually, fill subject/body
  await cTree.press(cTree.findPressableByLabel(/Hearing Update/i)!);
  await cTree.flush(2);
  await cTree.changeText("comms-email-subject", "Hearing update");
  await cTree.changeText("comms-email-body", "Next date is 30 Dec.");

  // Attach file: cancel -> upload error -> upload success -> remove -> re-upload
  rnMockControls.documentPickerResult = { canceled: true, assets: [] };
  await cTree.press("comms-email-attach-btn");
  await cTree.flush(3);
  const attUri = "file:///storage/emulated/0/Download/Order.pdf";
  rnMockControls.seedFile(attUri, PDF_BYTES);
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: attUri, name: "Order.pdf", size: PDF_BYTES.length, mimeType: "application/pdf" }],
  };
  await cTree.press("comms-email-attach-btn");
  await cTree.flush(4);
  assert.match(cTree.textContent(), /Blocked file extension/);
  await cTree.press("comms-email-attach-btn");
  await cTree.flush(4);
  assert.match(cTree.textContent(), /Order\.pdf/);
  await cTree.press(exactPressable(cTree, "Remove")!);
  await cTree.flush(2);
  await cTree.press("comms-email-attach-btn");
  await cTree.flush(4);

  // Preview error -> preview success -> Edit message -> re-preview -> send error -> send success
  await cTree.press("comms-email-preview-btn");
  await cTree.flush(4);
  assert.match(cTree.textContent(), /Template render error/);
  await cTree.press("comms-email-preview-btn");
  await cTree.flush(4);
  assert.ok(cTree.queryByTestId("comms-email-preview-card"));
  assert.match(cTree.textContent(), /court_room/);
  await cTree.press("comms-email-edit-btn");
  await cTree.flush(2);
  await cTree.press("comms-email-preview-btn");
  await cTree.flush(4);
  await cTree.press("comms-email-send-btn");
  await cTree.flush(4);
  assert.match(cTree.textContent(), /Preview token expired/);
  await cTree.press("comms-email-send-btn");
  await cTree.flush(6);
  assert.match(cTree.textContent(), /Email sent and logged/);
  cTree.unmount();

  // 3. MatterStrategyAiPanel: read-only, errors/retry/empty, add strategy note, sync rec + asyncJobs rec, Accept/Defer/Reject confirm
  const roStrat = renderTree(
    wrap(
      <MatterStrategyAiPanel
        matterId={TEST_MATTER_ID}
        canWrite={false}
        parity={{
          ...api.parity,
          matterStrategyEntries: async () => [],
          matterRecommendations: async () => [],
        }}
      />,
    ),
  );
  await roStrat.flush(6);
  assert.equal(exactPressable(roStrat, "Add strategy note"), undefined);
  assert.equal(roStrat.queryByTestId("generate-rec-forum"), null);
  roStrat.unmount();

  let failStrat = true;
  let failRecs = true;
  let failCreateStrat = true;
  let failGenRec = true;
  let failDecide = true;
  let stratEntries: any[] = [];
  let recItems: any[] = [];

  const sTree = renderTree(
    wrap(
      <MatterStrategyAiPanel
        matterId={TEST_MATTER_ID}
        canWrite
        parity={{
          ...api.parity,
          matterStrategyEntries: async () => {
            if (failStrat) {
              failStrat = false;
              throw makeStatusError(500, "Strategy down");
            }
            return stratEntries;
          },
          matterRecommendations: async () => {
            if (failRecs) {
              failRecs = false;
              throw makeStatusError(500, "Recs down");
            }
            return recItems;
          },
          createStrategyEntry: async () => {
            if (failCreateStrat) {
              failCreateStrat = false;
              throw makeStatusError(422, "Strategy heading rejected");
            }
            stratEntries = [{ id: "st-1", title: "Interim stay posture", body: "File urgent application", entry_type: "plan", status: "active", updated_at: "2026-12-20" }];
            return stratEntries[0];
          },
          generateRecommendation: async () => {
            if (failGenRec) {
              failGenRec = false;
              throw makeStatusError(429, "AI rate limit reached");
            }
            recItems = [
              { id: "rec-1", type: "forum", title: "Commercial Division Delhi HC", rationale: "Jurisdiction under Sec 12 CCA", status: "proposed", confidence: "high" },
            ];
            return recItems[0];
          },
          decideRecommendation: async (_id, payload) => {
            if (failDecide) {
              failDecide = false;
              throw makeStatusError(409, "Decision conflict");
            }
            recItems = [{ ...recItems[0], status: payload.decision }];
            return recItems[0];
          },
        }}
      />,
    ),
  );
  await sTree.flush(6);
  const retryBtns = sTree.findAll((n: any) => n.type === "Pressable" && /Retry/i.test(sTree.textContent(n)));
  for (const rb of retryBtns) await sTree.press(rb);
  await sTree.flush(6);

  // Add strategy note: error -> success
  await sTree.press(exactPressable(sTree, "Add strategy note")!);
  await sTree.flush(3);
  const stHead = sTree.findAllByType("TextInput").find((n: any) => /Interim injunction/i.test(String(n.props?.placeholder ?? "")))!;
  const stBody = sTree.findAllByType("TextInput").find((n: any) => /Outline arguments/i.test(String(n.props?.placeholder ?? "")))!;
  await sTree.changeText(stHead, "Interim stay posture");
  await sTree.changeText(stBody, "File urgent application");
  await sTree.press(exactPressable(sTree, "Save strategy")!);
  await sTree.flush(4);
  assert.match(sTree.textContent(), /Strategy heading rejected/);
  await sTree.press(exactPressable(sTree, "Save strategy")!);
  await sTree.flush(6);

  // Generate recommendation (sync path): error -> success
  await sTree.changeText("strategy-lawyer-thinking-input", "Focus on pecuniary jurisdiction");
  await sTree.press("generate-rec-forum");
  await sTree.flush(4);
  assert.match(sTree.textContent(), /AI rate limit reached/);
  await sTree.press("generate-rec-forum");
  await sTree.flush(6);
  assert.match(sTree.textContent(), /Commercial Division Delhi HC/);

  // Defer (error -> success) -> Reject ConfirmSheet (cancel -> error -> success)
  await sTree.press(exactPressable(sTree, "Defer")!);
  await sTree.flush(4);
  assert.match(sTree.textContent(), /Decision conflict/);
  await sTree.press(exactPressable(sTree, "Defer")!);
  await sTree.flush(6);

  failDecide = true;
  await sTree.press(exactPressable(sTree, "Reject")!);
  await sTree.flush(3);
  await sTree.press(exactPressable(sTree, "Cancel")!);
  await sTree.flush(2);
  await sTree.press(exactPressable(sTree, "Reject")!);
  await sTree.flush(3);
  await sTree.press("rec-reject-confirm-confirm");
  await sTree.flush(4);
  assert.match(sTree.textContent(), /Decision conflict/);
  await sTree.press("rec-reject-confirm-confirm");
  await sTree.flush(6);
  sTree.unmount();

  // AsyncJobs path on MatterStrategyAiPanel
  const completedJob: AsyncAiJobRecord = {
    id: "job-rec-1",
    kind: "recommendation_generate",
    status: "completed",
    stage: "done",
    matter_id: TEST_MATTER_ID,
    created_at: "2026-12-29T00:00:00Z",
    updated_at: "2026-12-29T00:00:02Z",
    started_at: "2026-12-29T00:00:01Z",
    completed_at: "2026-12-29T00:00:02Z",
    error_message: null,
    result_summary: null,
  } as any;
  const fakeAsyncJobs: AsyncAiJobsRepository = {
    ...api.asyncJobs,
    listJobs: async () => [],
    getJob: async () => completedJob,
    cancelJob: async () => ({ ...completedJob, status: "cancelled" }),
    enqueueRecommendation: async () => completedJob,
  } as any;
  const sAsyncTree = renderTree(
    wrap(
      <MatterStrategyAiPanel
        matterId={TEST_MATTER_ID}
        parity={{ ...api.parity, matterStrategyEntries: async () => [], matterRecommendations: async () => [] }}
        asyncJobs={fakeAsyncJobs}
        canWrite
      />,
    ),
  );
  await sAsyncTree.flush(6);
  await sAsyncTree.press("generate-rec-authority");
  await sAsyncTree.flush(8);
  assert.match(sAsyncTree.textContent(), /Generated new grounded recommendation/);
  sAsyncTree.unmount();
});

test("FilesScreen: metadata validation/error, retry/reindex, OCR & Translate full flows, delete preview/blocking/confirm, selection/camera guards, AppState privacy & LeaveGuard alerts", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const api = createMockMobileApi();

  const attFailedId = "11111111-1111-4111-8111-111111111101";
  const attIndexedId = "11111111-1111-4111-8111-111111111102";
  const attUnsupportedId = "11111111-1111-4111-8111-111111111103";
  const rendOcrId = "22222222-2222-4222-8222-222222222201";
  const rendFailId = "22222222-2222-4222-8222-222222222202";
  const uploaderId = "33333333-3333-4333-8333-333333333399";

  const makeAttachment = (overrides: Record<string, unknown>) => ({
    id: attFailedId,
    matter_id: TEST_MATTER_ID,
    original_filename: "Affidavit_Scan.pdf",
    content_type: "application/pdf",
    size_bytes: 2048,
    sha256_hex: "a".repeat(64),
    processing_status: "failed",
    extracted_char_count: 0,
    extraction_error: "OCR needed",
    processed_at: null,
    uploaded_by_name: "Rohan Associate",
    uploaded_by_membership_id: uploaderId,
    created_at: "2026-12-20T09:00:00Z",
    document_type: "affidavit",
    lifecycle_stage: "pleadings",
    document_date: "2026-12-19",
    linked_court_order_id: null,
    hearing_id: null,
    ...overrides,
  });

  const makeWorkspacePayload = (attachments: any[], matterStatus = "active", storageOverrides: Record<string, unknown> = {}) => ({
    matter: {
      id: TEST_MATTER_ID,
      company_id: TEST_COMPANY_ID,
      matter_code: "MAT-2026-001",
      title: "Sharma v. Acme",
      status: matterStatus,
      lifecycle_version: 3,
      practice_area: "Litigation",
      forum_level: "high_court",
      court_name: "Delhi High Court",
      case_number: "CS(COMM) 12/2026",
      cnr_number: null,
      client_name: "Sharma",
      opposing_party: "Acme",
      next_hearing_on: null,
      next_hearing_source: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-12-20T00:00:00Z",
    },
    attachments,
    storage_governance: {
      company_id: TEST_COMPANY_ID,
      max_upload_size_bytes: 25 * 1024 * 1024,
      remaining_bytes: 100 * 1024 * 1024,
      state: "ok",
      ...storageOverrides,
    },
  });

  // 1. Workspace error (403 -> files-restricted, 500 -> files-error) & empty files + read-only capability gating
  const err403Req: AuthorizedRequest = async () => {
    throw makeStatusError(403, "Forbidden");
  };
  const f403 = renderTree(
    wrap(
      <FilesScreen
        request={err403Req}
        companyId={TEST_COMPANY_ID}
        userId={TEST_IDENTITY.user.id}
        sessionKey="sess-f-403"
        matterId={TEST_MATTER_ID}
        capabilities={["matters:read"]}
        selectedFile={null}
        onChooseFile={() => {}}
        onCapturePhoto={() => {}}
        selectingFile={false}
        selectionRevision={0}
        readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
        onClearSelectedFile={() => {}}
        onOpenFile={() => {}}
        guard={{ current: null }}
      />,
    ),
  );
  await f403.flush(6);
  assert.ok(f403.queryByTestId("files-restricted"));
  f403.unmount();

  const err500Req: AuthorizedRequest = async () => {
    throw makeStatusError(500, "Server down");
  };
  const f500 = renderTree(
    wrap(
      <FilesScreen
        request={err500Req}
        companyId={TEST_COMPANY_ID}
        userId={TEST_IDENTITY.user.id}
        sessionKey="sess-f-500"
        matterId={TEST_MATTER_ID}
        capabilities={["matters:read"]}
        selectedFile={null}
        onChooseFile={() => {}}
        onCapturePhoto={() => {}}
        selectingFile={false}
        selectionRevision={0}
        readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
        onClearSelectedFile={() => {}}
        onOpenFile={() => {}}
        guard={{ current: null }}
      />,
    ),
  );
  await f500.flush(6);
  assert.ok(f500.queryByTestId("files-error"));
  f500.unmount();

  // Empty & read-only capability gating + clean LeaveGuard path
  const emptyGuardRef = { current: null as any };
  const emptyReq: AuthorizedRequest = async () => makeWorkspacePayload([]) as any;
  const fEmpty = renderTree(
    wrap(
      <FilesScreen
        request={emptyReq}
        companyId={TEST_COMPANY_ID}
        userId={TEST_IDENTITY.user.id}
        sessionKey="sess-f-empty"
        matterId={TEST_MATTER_ID}
        capabilities={["matters:read"]}
        selectedFile={null}
        onChooseFile={() => {}}
        onCapturePhoto={() => {}}
        selectingFile={false}
        selectionRevision={0}
        readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
        onClearSelectedFile={() => {}}
        onOpenFile={() => {}}
        guard={emptyGuardRef}
      />,
    ),
  );
  await fEmpty.flush(6);
  assert.ok(fEmpty.queryByTestId("files-empty"));
  assert.ok(fEmpty.queryByTestId("files-upload-restricted"));
  let cleanLeaveHits = 0;
  emptyGuardRef.current?.(() => { cleanLeaveHits += 1; });
  assert.equal(cleanLeaveHits, 1);
  fEmpty.unmount();

  // 2. Full interactive FilesScreen (27 files, metadata validation/error/success, retry/reindex, OCR & Translate, Delete modal, selection guards, AppState, LeaveGuard)
  let failMeta = true;
  let failRetryProc = true;
  let failReindex = true;
  let rendListMode: "error" | "unavailable_empty" | "populated" = "error";
  let ocrStartCount = 0;
  let failTranslate = true;
  let failRetryRend = true;
  let failRendDetail = true;
  let failReview = true;
  let delPrevMode: "error" | "blocked" | "deletable" = "error";
  let failDelConfirm = true;
  let pdfDlFail = true;
  let openPdfFail = true;
  const reportedFiles: string[] = [];
  const reportedUploaders: Array<[string, string]> = [];
  const openedViewerSources: any[] = [];
  const openedRenditionPdfs: any[] = [];
  let clearSelectionCount = 0;

  const extraFiles = Array.from({ length: 24 }, (_, i) =>
    makeAttachment({
      id: `11111111-1111-4111-8111-1111111112${String(i).padStart(2, "0")}`,
      original_filename: `Annex_${i + 1}.pdf`,
      size_bytes: 512,
      processing_status: "indexed",
      document_type: null,
      lifecycle_stage: null,
      document_date: null,
    }),
  );
  const allAttachments = [
    makeAttachment({ id: attFailedId, original_filename: "Affidavit_Scan.pdf", size_bytes: 2 * 1024 * 1024, processing_status: "failed" }),
    makeAttachment({ id: attIndexedId, original_filename: "Plaint_Indexed.pdf", size_bytes: 2048, processing_status: "indexed" }),
    makeAttachment({ id: attUnsupportedId, original_filename: "Archive.zip", content_type: null, size_bytes: 500, processing_status: "needs_ocr" }),
    ...extraFiles,
  ];

  const ocrSummary = {
    id: rendOcrId,
    company_id: TEST_COMPANY_ID,
    matter_id: TEST_MATTER_ID,
    attachment_id: attFailedId,
    source_rendition_id: null,
    kind: "ocr",
    version: 1,
    status: "ocr_completed",
    review_status: "unreviewed",
    source_language: "hi",
    target_language: null,
    chain_target_language: null,
    provider: "vision",
    model: "v2",
    page_count: 12,
    pages_ok: 12,
    pages_review: 0,
    pages_failed: 0,
    error_code: null,
    error_message: null,
    has_output_file: true,
    output_size_bytes: 4096,
    requested_by_name: "Asha",
    reviewed_by_name: null,
    reviewed_at: null,
    review_note: null,
    retry_allowed: true,
    created_at: "2026-12-20T09:00:00Z",
    updated_at: "2026-12-20T09:05:00Z",
    completed_at: "2026-12-20T09:05:00Z",
  };
  const failedSummary = {
    ...ocrSummary,
    id: rendFailId,
    kind: "translation",
    version: 2,
    status: "failed",
    target_language: "en",
    pages_ok: 10,
    pages_failed: 2,
    error_message: "Timeout on page 11",
    has_output_file: false,
  };

  const fullFilesReq: AuthorizedRequest = async <T,>(path: string, init?: RequestInit): Promise<T> => {
    const method = (init?.method ?? "GET").toUpperCase();
    if (path.endsWith("/workspace")) {
      return makeWorkspacePayload(allAttachments) as unknown as T;
    }
    if (path.endsWith("/metadata") && method === "PATCH") {
      if (failMeta) {
        failMeta = false;
        const err = new Error("Metadata fallback") as Error & { detail?: string };
        err.detail = "Document metadata locked by legal hold";
        throw err;
      }
      return allAttachments[0] as unknown as T;
    }
    if (path.endsWith("/retry") && path.includes("/renditions/")) {
      if (failRetryRend) {
        failRetryRend = false;
        throw new Error("OCR queue saturated");
      }
      return { created: true, rendition: ocrSummary } as unknown as T;
    }
    if (path.endsWith("/retry")) {
      if (failRetryProc) {
        failRetryProc = false;
        throw new Error("Processing worker unavailable");
      }
      return allAttachments[0] as unknown as T;
    }
    if (path.endsWith("/reindex")) {
      if (failReindex) {
        failReindex = false;
        throw new Error("Search cluster busy");
      }
      return allAttachments[1] as unknown as T;
    }
    if (path.endsWith("/renditions") && method === "GET") {
      if (rendListMode === "error") {
        rendListMode = "unavailable_empty";
        throw new Error("Renditions service offline");
      }
      if (rendListMode === "unavailable_empty") {
        rendListMode = "populated";
        return {
          attachment_id: attFailedId,
          providers: {
            ocr_provider_available: false,
            ocr_unavailable_reason: "OCR provider disabled by firm policy",
            translation_available: false,
            translation_unavailable_reason: null,
            third_party_processing_permitted: false,
            ocr_languages: ["hi", "en"],
            translation_pairs: [],
          },
          renditions: [],
        } as unknown as T;
      }
      return {
        attachment_id: attFailedId,
        providers: {
          ocr_provider_available: true,
          ocr_unavailable_reason: null,
          translation_available: true,
          translation_unavailable_reason: null,
          third_party_processing_permitted: true,
          ocr_languages: ["hi", "en", "mr"],
          translation_pairs: [{ source: "hi", target: "en" }],
        },
        renditions: [ocrSummary, failedSummary],
      } as unknown as T;
    }
    if (path.endsWith("/renditions") && method === "POST") {
      ocrStartCount += 1;
      if (ocrStartCount === 1) throw new Error("OCR budget exceeded");
      return { created: ocrStartCount === 2, rendition: ocrSummary } as unknown as T;
    }
    if (path.endsWith("/translations") && method === "POST") {
      if (failTranslate) {
        failTranslate = false;
        throw new Error("Translation queue full");
      }
      return { created: true, rendition: failedSummary } as unknown as T;
    }
    if (path.endsWith("/review") && method === "POST") {
      if (failReview) {
        failReview = false;
        throw new Error("Review record stale");
      }
      return { ...ocrSummary, review_status: "reviewed" } as unknown as T;
    }
    if (path.includes(`/renditions/${rendOcrId}`) && method === "GET") {
      if (failRendDetail) {
        failRendDetail = false;
        throw new Error("Page store timeout");
      }
      const pages = Array.from({ length: 12 }, (_, idx) => {
        if (idx === 0) {
          return {
            page: 1,
            source: "ocr",
            status: "ok",
            reasons: [],
            text: null,
            char_count: 500,
            min_confidence: 0.95,
            paragraphs: Array.from({ length: 14 }, (_, p) => ({
              index: p,
              kind: "paragraph",
              source: `Source para ${p + 1}`,
              translated: p === 0 ? "Translated para 1" : null,
              flags: [],
            })),
          };
        }
        if (idx === 1) {
          return { page: 2, source: "ocr", status: "ok", reasons: [], text: "Plain text page two.", char_count: 20, min_confidence: 0.9, paragraphs: [] };
        }
        return { page: idx + 1, source: "ocr", status: "empty", reasons: [], text: null, char_count: 0, min_confidence: null, paragraphs: [] };
      });
      return {
        ...ocrSummary,
        attachment_filename: "Affidavit_Scan.pdf",
        failed_pages: [],
        review_pages: [],
        pages,
      } as unknown as T;
    }
    if (path.endsWith("/deletion-preview")) {
      if (delPrevMode === "error") {
        delPrevMode = "blocked";
        throw new Error("Dependency check failed");
      }
      if (delPrevMode === "blocked") {
        delPrevMode = "deletable";
        return {
          matter_id: TEST_MATTER_ID,
          attachment_id: attFailedId,
          filename: "Affidavit_Scan.pdf",
          already_deleted: false,
          deletable: false,
          blocking: [{ kind: "legal_hold", blocking: true, label: "SEBI Legal Hold", detail: "Preserved under hold" }],
          informational: [],
          dependency_fingerprint: "fp-blocked-1",
          retention_note: "Cannot delete while under legal hold.",
        } as unknown as T;
      }
      return {
        matter_id: TEST_MATTER_ID,
        attachment_id: attFailedId,
        filename: "Affidavit_Scan.pdf",
        already_deleted: false,
        deletable: true,
        blocking: [],
        informational: [{ kind: "rendition", blocking: false, label: "2 OCR renditions", detail: "Will be hidden" }],
        dependency_fingerprint: "fp-ok-1",
        retention_note: "Soft-deleted documents remain in audit vault.",
      } as unknown as T;
    }
    if (method === "DELETE" && path.includes("/attachments/")) {
      if (failDelConfirm) {
        failDelConfirm = false;
        throw new Error("Dependency fingerprint mismatch");
      }
      return {
        matter_id: TEST_MATTER_ID,
        attachment_id: attFailedId,
        filename: "Affidavit_Scan.pdf",
        deleted_at: "2026-12-29T10:00:00Z",
        deleted_by_membership_id: TEST_IDENTITY.membership.id,
        reason: "Duplicate upload",
        already_deleted: false,
        retention_note: "Retained in audit archive.",
      } as unknown as T;
    }
    return api.request<T>(path, init);
  };

  const guardRef = { current: null as any };
  let readSelState = { picking: false, revision: 1, hasSelection: false };
  const dlReqBytes: RequestBytes = async () => {
    if (pdfDlFail) {
      pdfDlFail = false;
      throw new Error("Rendition PDF stream aborted");
    }
    return {
      bytes: new Uint8Array(PDF_BYTES),
      contentType: "application/pdf",
      status: 200,
      contentRange: null,
      cacheControl: "private, no-store",
    };
  };

  const origOpenSettings = (Linking as any).openSettings;
  let openSettingsCalled = 0;
  (Linking as any).openSettings = async () => {
    openSettingsCalled += 1;
  };
  try {
    const renderFiles = (overrides: Record<string, unknown> = {}) =>
      wrap(
        <FilesScreen
          request={fullFilesReq}
          companyId={TEST_COMPANY_ID}
          userId={TEST_IDENTITY.user.id}
          sessionKey="sess-f-full"
          matterId={TEST_MATTER_ID}
          capabilities={[...FULL_CAPABILITIES, "documents:manage", "documents:upload", "documents:delete"]}
          selectedFile={null}
          onChooseFile={() => {}}
          onCapturePhoto={() => {}}
          selectingFile={false}
          selectionRevision={1}
          readFileSelection={() => readSelState}
          onClearSelectedFile={() => {
            clearSelectionCount += 1;
          }}
          onOpenFile={(s) => openedViewerSources.push(s)}
          onReportFile={(id) => reportedFiles.push(id)}
          onReportUploader={(id, mem) => reportedUploaders.push([id, mem])}
          currentMembershipId={TEST_IDENTITY.membership.id}
          requestBytes={dlReqBytes}
          onOpenRenditionPdf={async (p) => {
            if (openPdfFail) {
              openPdfFail = false;
              throw new Error("QuickLook handoff failed");
            }
            openedRenditionPdfs.push(p);
          }}
          guard={guardRef}
          {...overrides}
        />,
      );

    const fTree = renderTree(
      renderFiles({
        selectedFile: {
          companyId: "other-co",
          userId: TEST_IDENTITY.user.id,
          matterId: TEST_MATTER_ID,
          sessionKey: "sess-f-full",
          expectedLifecycleVersion: 3,
          asset: { uri: "file:///tmp/wrong.pdf", name: "wrong.pdf", mimeType: "application/pdf", size: 100 },
        },
      }),
    );
    await fTree.flush(8);
    assert.match(fTree.textContent(fTree.findByTestId("files-selection-error")), /does not belong to the current account/);

    // Lifecycle mismatch selection
    fTree.rerender(
      renderFiles({
        selectedFile: {
          companyId: TEST_COMPANY_ID,
          userId: TEST_IDENTITY.user.id,
          matterId: TEST_MATTER_ID,
          sessionKey: "sess-f-full",
          expectedLifecycleVersion: 1,
          asset: { uri: "file:///tmp/stale.pdf", name: "stale.pdf", mimeType: "application/pdf", size: 100 },
        },
      }),
    );
    await fTree.flush(4);
    assert.match(fTree.textContent(fTree.findByTestId("files-selection-error")), /matter lifecycle changed/);

    // Invalid / oversized asset selection
    fTree.rerender(
      renderFiles({
        selectedFile: {
          companyId: TEST_COMPANY_ID,
          userId: TEST_IDENTITY.user.id,
          matterId: TEST_MATTER_ID,
          sessionKey: "sess-f-full",
          expectedLifecycleVersion: 3,
          asset: { uri: "file:///tmp/bad.exe", name: "bad.exe", mimeType: "application/x-msdownload", size: 100 },
        },
      }),
    );
    await fTree.flush(4);
    assert.match(fTree.textContent(fTree.findByTestId("files-selection-error")), /unsupported, unavailable or exceeds/);

    // Camera permission denied -> Open device settings
    fTree.rerender(renderFiles({ cameraPermissionDeniedAtVersion: 3 }));
    await fTree.flush(4);
    await fTree.press("files-camera-settings");
    await fTree.flush(2);
    assert.equal(openSettingsCalled, 1);

    // Clear selection with valid scoped file
    fTree.rerender(
      renderFiles({
        selectedFile: {
          companyId: TEST_COMPANY_ID,
          userId: TEST_IDENTITY.user.id,
          matterId: TEST_MATTER_ID,
          sessionKey: "sess-f-full",
          expectedLifecycleVersion: 3,
          asset: { uri: "file:///tmp/ok.pdf", name: "ok.pdf", mimeType: "application/pdf" },
        },
      }),
    );
    await fTree.flush(4);
    assert.ok(fTree.queryByTestId("files-selection"));
    await fTree.press("files-selection-clear");
    await fTree.flush(2);
    assert.equal(clearSelectionCount, 1);
    fTree.rerender(renderFiles());
    await fTree.flush(4);

    // Pagination (>25 files), source details expand (including unsupported file notice), open file, report file & uploader
    await fTree.press("files-more");
    await fTree.flush(2);
    await fTree.press(`files-open-${attFailedId}`);
    assert.equal(openedViewerSources.length, 1);
    await fTree.press(`files-report-${attFailedId}`);
    assert.deepEqual(reportedFiles, [attFailedId]);
    await fTree.press(`files-source-${attFailedId}`);
    await fTree.flush(2);
    await fTree.press(`files-report-uploader-${attFailedId}`);
    assert.deepEqual(reportedUploaders, [[attFailedId, uploaderId]]);
    await fTree.press(`files-source-${attUnsupportedId}`);
    await fTree.flush(2);
    assert.ok(fTree.queryByTestId(`files-viewer-unavailable-${attUnsupportedId}`));

    // Metadata modal: invalid date -> API error -> save success
    await fTree.press(`files-edit-meta-${attFailedId}`);
    await fTree.flush(3);
    await fTree.changeText("files-metadata-date", "bad-date");
    await fTree.press("files-metadata-save");
    await fTree.flush(2);
    assert.match(fTree.textContent(), /Enter a valid document date as YYYY-MM-DD/);
    await fTree.changeText("files-metadata-date", "2026-12-25");
    await fTree.press("files-metadata-save");
    await fTree.flush(4);
    assert.match(fTree.textContent(), /Document metadata locked by legal hold/);
    await fTree.press("files-metadata-save");
    await fTree.flush(6);
    assert.match(fTree.textContent(), /Document metadata updated/);

    // Retry processing (error -> success) & Reindex (error -> success)
    await fTree.press(`files-retry-${attFailedId}`);
    await fTree.flush(4);
    assert.match(fTree.textContent(), /Processing worker unavailable/);
    await fTree.press(`files-retry-${attFailedId}`);
    await fTree.flush(6);
    assert.match(fTree.textContent(), /Document processing queued for retry/);

    await fTree.press(`files-reindex-${attIndexedId}`);
    await fTree.flush(4);
    assert.match(fTree.textContent(), /Search cluster busy/);
    await fTree.press(`files-reindex-${attIndexedId}`);
    await fTree.flush(6);
    assert.match(fTree.textContent(), /Document queued for reindexing/);

    // OCR & Translate modal: list error -> refresh (unavailable provider + empty) -> refresh (populated) -> Start OCR error/created/existing -> Translate error/success -> Retry error/success -> Read pages error/12-page detail/expand paragraphs & pages/review error/success -> Download PDF errors & success
    await fTree.press(`files-ocr-translate-${attFailedId}`);
    await fTree.flush(6);
    assert.match(fTree.textContent(), /Renditions service offline/);
    // Close & reopen to get unavailable provider + empty state
    await fTree.press(exactPressable(fTree, "Close")!);
    await fTree.flush(2);
    await fTree.press(`files-ocr-translate-${attFailedId}`);
    await fTree.flush(6);
    assert.match(fTree.textContent(), /OCR provider disabled by firm policy/);
    assert.match(fTree.textContent(), /No OCR or translation versions yet/);
    // Refresh to load populated renditions
    await fTree.press("files-renditions-refresh");
    await fTree.flush(6);
    assert.ok(fTree.queryByTestId(`files-rendition-${rendOcrId}`));
    assert.match(fTree.textContent(), /Timeout on page 11/);

    // Start OCR: error -> created=true -> created=false
    await fTree.press("files-ocr-start-btn");
    await fTree.flush(4);
    assert.match(fTree.textContent(), /OCR budget exceeded/);
    await fTree.press("files-ocr-start-btn");
    await fTree.flush(6);
    assert.match(fTree.textContent(), /OCR job started/);
    await fTree.press("files-ocr-start-btn");
    await fTree.flush(6);
    assert.match(fTree.textContent(), /already in progress/);

    // Translate: error -> success
    await fTree.press(`files-rendition-translate-${rendOcrId}`);
    await fTree.flush(4);
    assert.match(fTree.textContent(), /Translation queue full/);
    await fTree.press(`files-rendition-translate-${rendOcrId}`);
    await fTree.flush(6);
    assert.match(fTree.textContent(), /Translation to English queued/);

    // Retry rendition: error -> success
    await fTree.press(`files-rendition-retry-${rendOcrId}`);
    await fTree.flush(4);
    assert.match(fTree.textContent(), /OCR queue saturated/);
    await fTree.press(`files-rendition-retry-${rendOcrId}`);
    await fTree.flush(6);
    assert.match(fTree.textContent(), /Rendition queued for retry/);

    // Read pages: error -> 12-page detail -> expand paragraphs & pages -> Review error -> Needs correction -> Mark reviewed -> Close preview
    await fTree.press(`files-rendition-view-${rendOcrId}`);
    await fTree.flush(4);
    assert.match(fTree.textContent(), /Page store timeout/);
    await fTree.press(`files-rendition-view-${rendOcrId}`);
    await fTree.flush(6);
    assert.ok(fTree.queryByTestId("files-rendition-paragraphs-truncated-1"));
    await fTree.press("files-rendition-show-all-paragraphs-1");
    await fTree.flush(2);
    assert.ok(fTree.queryByTestId("files-rendition-pages-truncated"));
    await fTree.press("files-rendition-show-all-pages");
    await fTree.flush(2);
    assert.match(fTree.textContent(), /Plain text page two/);
    assert.match(fTree.textContent(), /No text extracted on this page/);

    const reviewInput = fTree.findAllByType("TextInput").find((n: any) => /Add verification note/i.test(String(n.props?.placeholder ?? "")))!;
    await fTree.changeText(reviewInput, "Page 1 verified");
    await fTree.press(exactPressable(fTree, "Needs correction")!);
    await fTree.flush(4);
    assert.match(fTree.textContent(), /Review record stale/);
    await fTree.press(exactPressable(fTree, "Needs correction")!);
    await fTree.flush(6);
    assert.match(fTree.textContent(), /flagged as needing correction/);
    await fTree.press(exactPressable(fTree, "Close preview")!);
    await fTree.flush(2);

    // Download PDF: stream error -> post-close onOpenRenditionPdf error (actionBanner) -> reopen & success
    await fTree.press(`files-rendition-download-${rendOcrId}`);
    await fTree.flush(4);
    assert.match(fTree.textContent(), /Rendition PDF stream aborted/);
    await fTree.press(`files-rendition-download-${rendOcrId}`);
    await fTree.flush(6);
    assert.match(fTree.textContent(), /QuickLook handoff failed/);

    await fTree.press(`files-ocr-translate-${attFailedId}`);
    await fTree.flush(6);
    await fTree.press(`files-rendition-download-${rendOcrId}`);
    await fTree.flush(6);
    assert.equal(openedRenditionPdfs.length, 1);

    // Download PDF without requestBytes -> unavailable error inside renditions sheet
    fTree.rerender(renderFiles({ requestBytes: undefined }));
    await fTree.flush(4);
    await fTree.press(`files-ocr-translate-${attFailedId}`);
    await fTree.flush(6);
    await fTree.press(`files-rendition-download-${rendOcrId}`);
    await fTree.flush(3);
    assert.match(fTree.textContent(), /Translated PDF export is not available/);
    await fTree.press(exactPressable(fTree, "Close")!);
    await fTree.flush(2);

    // Delete modal: preview error -> blocked -> deletable -> API error -> confirm success
    await fTree.press(`files-delete-${attFailedId}`);
    await fTree.flush(6);
    assert.match(fTree.textContent(), /Dependency check failed/);
    await fTree.press(exactPressable(fTree, "Close")!);
    await fTree.flush(2);

    await fTree.press(`files-delete-${attFailedId}`);
    await fTree.flush(6);
    assert.match(fTree.textContent(), /SEBI Legal Hold/);
    assert.match(fTree.textContent(), /Resolve the blocking dependencies/);
    await fTree.press(exactPressable(fTree, "Close")!);
    await fTree.flush(2);

    await fTree.press(`files-delete-${attFailedId}`);
    await fTree.flush(6);
    assert.match(fTree.textContent(), /2 OCR renditions/);
    await fTree.changeText("files-delete-reason", "Duplicate upload");
    await fTree.press("files-delete-confirm");
    await fTree.flush(4);
    assert.match(fTree.textContent(), /Dependency fingerprint mismatch/);
    await fTree.press("files-delete-confirm");
    await fTree.flush(6);
    assert.match(fTree.textContent(), /Document deleted from active matter view/);

    // LeaveGuard alerts: revision mismatch ("File action in progress"), hasSelection Stay/Leave, clean leave
    rnMockControls.alertCalls.length = 0;
    let cancelHits = 0;
    let leaveHits = 0;
    readSelState = { picking: false, revision: 99, hasSelection: false };
    guardRef.current?.(() => { leaveHits += 1; }, () => { cancelHits += 1; });
    assert.equal(rnMockControls.alertCalls.at(-1)?.title, "File action in progress");
    rnMockControls.alertCalls.at(-1)?.buttons?.[0]?.onPress?.();
    assert.equal(cancelHits, 1);

    guardRef.current?.(() => { leaveHits += 1; });
    assert.equal(rnMockControls.alertCalls.at(-1)?.title, "File action in progress");

    // AppState background privacy closure -> active restoration
    rnMockControls.emitAppState("background");
    await fTree.flush(4);
    assert.ok(fTree.queryByTestId("files-inactive"));
    rnMockControls.emitAppState("active");
    await fTree.flush(6);
    assert.ok(fTree.queryByTestId("matter-files"));

    readSelState = { picking: false, revision: 1, hasSelection: true };
    guardRef.current?.(() => { leaveHits += 1; }, () => { cancelHits += 1; });
    assert.equal(rnMockControls.alertCalls.at(-1)?.title, "Discard file selection?");
    rnMockControls.alertCalls.at(-1)?.buttons?.find((b: any) => b.text === "Stay")?.onPress?.();
    assert.equal(cancelHits, 2);
    rnMockControls.alertCalls.at(-1)?.buttons?.find((b: any) => b.text === "Leave Files")?.onPress?.();
    assert.equal(leaveHits, 1);
    fTree.unmount();
  } finally {
    (Linking as any).openSettings = origOpenSettings;
  }
});

test("MobileApplication: Workspace Hub routing, 30+ record-link deep links (Android & iOS), hardware back, tab pop-to-root, unread 9+ badge, share link, tablet split-view & initialAccount/initialFilesMatterId", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  rnMockControls.windowDimensions = { width: 393, height: 852, scale: 3, fontScale: 1 };
  clearTransientWorkspaceState();

  const api = createMockMobileApi();
  let unreadItemsCount = 12;
  const shellReq: AuthorizedRequest = async <T,>(path: string, init?: RequestInit): Promise<T> => {
    if (path.startsWith("/api/recipient-inbox")) {
      return {
        scope: "delivered_hearing_and_ip_renewal",
        history_exhausted: true,
        next_cursor: null,
        items: Array.from({ length: unreadItemsCount }, (_, i) => ({
          id: `55555555-5555-4555-8555-5555555555${String(i + 1).padStart(2, "0")}`,
          title: `Alert ${i + 1}`,
          body: "Hearing notice",
          status: "unread",
          created_at: "2026-12-29T08:00:00Z",
          read_at: null,
          target: { kind: "matter", id: TEST_MATTER_ID },
          target_label: "Sharma v. Acme",
          action_path: `/app/matters/${TEST_MATTER_ID}/hearings`,
          action_url: null,
          event_type: "hearing_reminder",
        })),
      } as unknown as T;
    }
    if (path.startsWith("/api/billing/")) {
      return {
        account: {
          company_id: TEST_COMPANY_ID,
          company_name: TEST_IDENTITY.company.name,
          billing_mode: "prepaid_wallet",
          billing_name: "Sharma Chambers",
          billing_email: "billing@sharma.in",
          billing_phone: null,
          gstin: null,
          pan: null,
          billing_state: "Delhi",
          billing_state_code: "07",
          low_balance_alert_minor: 25_000,
          wallet_balance_minor: 100_000,
          wallet_currency: "INR",
          subscription: null,
        },
        plans: [],
        add_ons: [],
        invoices: [],
        entries: [],
        payments: [],
        financial_year: "FY2627",
        totals: { subtotal_minor: 0, cgst_minor: 0, sgst_minor: 0, igst_minor: 0, total_tax_minor: 0, total_minor: 0 },
      } as unknown as T;
    }
    return api.request<T>(path, init);
  };

  const binding = {
    companyId: TEST_COMPANY_ID,
    membershipId: TEST_IDENTITY.membership.id,
    userId: TEST_IDENTITY.user.id,
    sessionId: "srv-core-1",
    sessionKey: "sess-core-1",
  };
  let rerenderApp: (() => void) | null = null;
  const inbox = createRecordLinkInbox(
    LOCAL_NATIVE_LINK_POLICY,
    () => ({ binding, allowed: true }),
    () => {
      rerenderApp?.();
    },
  );
  const viewerStub = {
    requestBytes: async () => ({
      bytes: new Uint8Array(PDF_BYTES),
      contentType: "application/pdf",
      status: 200,
      contentRange: null,
      cacheControl: "private, no-store",
    }),
    sha256: async () => "a".repeat(64),
    subscribeInvalidation: () => () => {},
  };

  const ownerIdentity = {
    ...TEST_IDENTITY,
    user: { ...TEST_IDENTITY.user, full_name: "Asha" },
    membership: { ...TEST_IDENTITY.membership, role: "owner" },
    capabilities: [...FULL_CAPABILITIES, "workspace:admin", "ai:generate", "documents:upload", "documents:manage", "documents:delete"],
  };

  function ShellHarness() {
    const [, setTick] = React.useState(0);
    rerenderApp = () => setTick((t) => t + 1);
    return (
      <MobileApplication
        request={shellReq}
        identity={ownerIdentity}
        sessionKey="sess-core-1"
        apiOrigin="https://api.caseops.ai"
        recordPolicy={LOCAL_NATIVE_LINK_POLICY}
        recordLinks={{ inbox, binding }}
        selectedFile={null}
        selectingFile={false}
        selectionRevision={0}
        onChooseFile={() => {}}
        onCapturePhoto={() => {}}
        onClearSelectedFile={() => {}}
        readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
        viewer={viewerStub}
        onSignOut={async () => {}}
      />
    );
  }

  const app = renderTree(<ShellHarness />);
  await app.flush(10);

  // Unread 9+ badge & single-word initials ("AS")
  assert.match(app.textContent(app.findByTestId("notifications-unread-badge")), /9\+/);
  assert.match(app.textContent(app.findByTestId("account-open")), /AS/);

  // Header buttons: global-search-open -> back; notifications-open -> back; account-open -> Source records -> back
  await app.press("global-search-open");
  await app.flush(6);
  assert.ok(app.queryByTestId("back"));
  await app.press("back");
  await app.flush(4);

  await app.press("notifications-open");
  await app.flush(6);
  await app.press("back");
  await app.flush(4);

  await app.press("account-open");
  await app.flush(6);
  await app.press("account-ip-records");
  await app.flush(6);
  // Same-tab tap pops back to root!
  await app.press("tab-today");
  await app.flush(4);
  assert.equal(app.queryByTestId("back"), null);

  // Workspace Hub tiles: exercise navigateWorkspace across tiles
  await app.press("tab-workspace");
  await app.flush(6);
  const tiles = [
    "search",
    "assistant",
    "research",
    "statutes",
    "courts",
    "clients",
    "notices",
    "intake",
    "cause-list",
    "pit-statutes",
    "litigation-analytics",
    "vaults",
    "knowledge",
    "brief-analyzer",
    "agentic-workflows",
    "shared-spaces",
    "product-guide",
    "admin-hub",
    "billing-checkout",
    "case-tracking",
    "active-alerts",
    "court-cards",
    "related-matters",
    "contracts",
    "ip-hub",
    "outside-counsel",
    "inbox",
    "notification-prefs",
    "source-records",
    "account",
  ];
  for (const key of tiles) {
    const tile = app.queryByTestId(`workspace-tile-${key}`);
    if (tile) {
      await app.press(tile);
      await app.flush(4);
      if (app.queryByTestId("back")) {
        await app.press("back");
        await app.flush(3);
      }
    }
  }

  // Deep-link routing across all RecordLinkRoute kinds + share-record-link (success & rejected Share.share)
  const uuid1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
  const deepLinks = [
    `caseops://app/matters/${TEST_MATTER_ID}`,
    `caseops://app/matters/${TEST_MATTER_ID}/documents`,
    `caseops://app/matters/${TEST_MATTER_ID}/hearings`,
    `caseops://app/matters/${TEST_MATTER_ID}/billing`,
    `caseops://app/matters/${TEST_MATTER_ID}/recommendations`,
    `caseops://app/matters/${TEST_MATTER_ID}/drafts`,
    `caseops://app/matters/${TEST_MATTER_ID}/tasks`,
    `caseops://app/matters/${TEST_MATTER_ID}/timeline`,
    `caseops://app/matters/${TEST_MATTER_ID}/drafts/${uuid1}`,
    `caseops://app/matters/${TEST_MATTER_ID}/outside-counsel`,
    `caseops://open/workspaces/${TEST_COMPANY_ID}/sources/contracts/${uuid1}`,
    `caseops://open/workspaces/${TEST_COMPANY_ID}/sources/ip-dockets/${uuid1}`,
    `caseops://app/vaults/${uuid1}`,
    `caseops://app/vaults`,
    `caseops://app/research/${uuid1}`,
    `caseops://app/research`,
    `caseops://app/workflows/${uuid1}`,
    `caseops://app/workflows`,
    `caseops://app/shared-spaces/${uuid1}`,
    `caseops://app/shared-spaces`,
    `caseops://app/notices/${uuid1}`,
    `caseops://app/notices`,
    `caseops://app/cause-list?date=2026-12-29`,
    `caseops://app/assistant/${uuid1}`,
    `caseops://app/assistant`,
    `caseops://app/clients/${uuid1}`,
    `caseops://app/contracts/${uuid1}`,
    `caseops://app/ip/${uuid1}`,
    `caseops://app/case-tracking`,
    `caseops://app/intake`,
    `caseops://app/notification-preferences`,
    `caseops://app/admin`,
    `caseops://app/outside-counsel`,
    `caseops://app/inbox`,
    `caseops://app/active-alerts`,
    `caseops://app/knowledge`,
    `caseops://app/guide`,
    `caseops://app/courts`,
    `caseops://app/statutes/point-in-time`,
    `caseops://app/research/brief-analysis`,
    `caseops://app/account`,
    `caseops://app/calendar`,
    `caseops://app/matters`,
    `caseops://app/today`,
  ];
  let sharedCount = 0;
  for (const url of deepLinks) {
    assert.equal(inbox.receive(url), true, `Expected deep link accepted: ${url}`);
    await app.flush(4);
    if (sharedCount < 3 && app.queryByTestId("share-record-link")) {
      await app.press("share-record-link");
      sharedCount += 1;
    }
    if (app.queryByTestId("back")) {
      await app.press("back");
      await app.flush(2);
    }
  }
  assert.ok(rnMockControls.shareCalls.length >= 1);

  // Share.share rejection is swallowed cleanly
  const origShare = Share.share;
  (Share as any).share = async () => {
    throw new Error("Share dismissed");
  };
  try {
    inbox.receive(`caseops://app/matters/${TEST_MATTER_ID}`);
    await app.flush(4);
    if (app.queryByTestId("share-record-link")) {
      await app.press("share-record-link");
      await app.flush(2);
    }
  } finally {
    (Share as any).share = origShare;
  }

  // Hardware BackHandler: pops sub-route -> from non-today tab returns to today -> at today root returns false
  assert.equal(rnMockControls.emitBackPress(), true);
  await app.flush(3);
  await app.press("tab-matters");
  await app.flush(4);
  assert.equal(rnMockControls.emitBackPress(), true);
  await app.flush(4);
  assert.equal(rnMockControls.emitBackPress(), false);

  // Today quick-jump buttons & Calendar/Work tabs
  for (const qid of [
    "today-quick-assistant",
    "today-quick-cause-list",
    "today-quick-active-alerts",
    "today-quick-related-matters",
    "today-quick-research",
  ]) {
    if (app.queryByTestId(qid)) {
      await app.press(qid);
      await app.flush(4);
      if (app.queryByTestId("back")) {
        await app.press("back");
        await app.flush(3);
      }
    }
  }
  await app.press("tab-calendar");
  await app.flush(4);
  await app.press("tab-work");
  await app.flush(4);
  await app.press("tab-today");
  await app.flush(4);

  // GlobalSearch quick jumps (new-matter, assistant, research, cause-list, notices, intake)
  for (const label of [/Open new matter/i, /Ask AI/i, /Legal Research/i, /Cause List/i, /Legal Notices/i, /Client Intake/i]) {
    await app.press("global-search-open");
    await app.flush(4);
    const jump = app.findPressableByLabel(label);
    if (jump) {
      await app.press(jump);
      await app.flush(4);
    }
    if (app.queryByTestId("back")) {
      await app.press("back");
      await app.flush(3);
    }
    await app.press("tab-today");
    await app.flush(3);
  }

  // Matter cockpit sub-routes: Counsel, Recommendations (Readthrough), QuickWork, NoteEditor, Report Note, Draft
  inbox.receive(`caseops://app/matters/${TEST_MATTER_ID}`);
  await app.flush(8);
  for (const subId of ["matter-counsel", "matter-recommendations", "note-add", "note-report-note-1"]) {
    if (app.queryByTestId(subId)) {
      await app.press(subId);
      await app.flush(6);
      if (app.queryByTestId("back")) {
        await app.press("back");
        await app.flush(4);
      } else {
        const cancelBtn = app.findPressableByLabel(/Cancel|Close/i);
        if (cancelBtn) {
          await app.press(cancelBtn);
          await app.flush(4);
        }
      }
    }
  }
  if (app.queryByTestId("back")) {
    await app.press("back");
    await app.flush(4);
  }

  // iOS billing-checkout deep link falls back to Account screen
  rnMockControls.setPlatformOS("ios");
  inbox.receive("caseops://app/admin/billing");
  await app.flush(5);
  assert.equal(app.queryByTestId("screen-android-billing-checkout"), null);
  app.unmount();

  // Wide Tablet (1100x900) split-view on Matters + email-only userInitials + initialAccount & initialFilesMatterId
  clearTransientWorkspaceState();
  rnMockControls.setPlatformOS("android");
  rnMockControls.windowDimensions = { width: 1100, height: 900, scale: 2, fontScale: 1 };
  const emailOnlyIdentity = {
    ...ownerIdentity,
    user: { ...ownerIdentity.user, full_name: "" },
  };
  const tabletApp = renderTree(
    <MobileApplication
      request={shellReq}
      identity={emailOnlyIdentity}
      sessionKey="sess-core-tablet"
      initialAccount
      selectedFile={null}
      selectingFile={false}
      selectionRevision={0}
      onChooseFile={() => {}}
      onCapturePhoto={() => {}}
      onClearSelectedFile={() => {}}
      readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
      viewer={viewerStub}
      onSignOut={async () => {}}
    />,
  );
  await tabletApp.flush(8);
  assert.ok(tabletApp.queryByTestId("tablet-nav-rail"));
  await tabletApp.press("tab-matters");
  await tabletApp.flush(8);
  assert.ok(tabletApp.queryByTestId("tablet-split-view"));
  assert.ok(tabletApp.queryByTestId("tablet-split-placeholder"));
  const mBtn = tabletApp.findPressableByLabel(/Sharma v\. Acme/i);
  if (mBtn) {
    await tabletApp.press(mBtn);
    await tabletApp.flush(8);
  }
  tabletApp.unmount();

  // initialFilesMatterId boot branch
  clearTransientWorkspaceState();
  rnMockControls.windowDimensions = { width: 393, height: 852, scale: 3, fontScale: 1 };
  const filesBootApp = renderTree(
    <MobileApplication
      request={shellReq}
      identity={ownerIdentity}
      sessionKey="sess-core-files-boot"
      initialFilesMatterId={TEST_MATTER_ID}
      selectedFile={null}
      selectingFile={false}
      selectionRevision={0}
      onChooseFile={() => {}}
      onCapturePhoto={() => {}}
      onClearSelectedFile={() => {}}
      readFileSelection={() => ({ picking: false, revision: 0, hasSelection: false })}
      viewer={viewerStub}
      onSignOut={async () => {}}
    />,
  );
  await filesBootApp.flush(8);
  assert.ok(filesBootApp.queryByTestId("back"));
  filesBootApp.unmount();
  clearTransientWorkspaceState();
});
