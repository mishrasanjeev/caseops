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
import { createAiResearchRepository } from "../../domain/ai-research.ts";
import { createDec22ParityRepository } from "../../domain/dec22-parity.ts";
import {
  buildBulkMatterCreateCsv,
  buildBulkUpdateOperationCsv,
  buildCompanyLitigationCsv,
  buildMatterBulkUpdateTemplateCsv,
  buildMatterImportErrorCsv,
  buildMatterImportTemplateCsv,
  createMattersBulkLitigantRepository,
  escapeCsvCell,
  pickSpreadsheetDocument,
  validateMatterLifecycleReason,
  type CompanyLitigationSearchResponse,
  type MatterBulkUpdatePreview,
  type MatterImportJob,
} from "../../domain/matters-bulk-litigant.ts";
import {
  buildRecordShareUrl,
  parseAppActionPath,
  parseRecordLink,
} from "../../domain/record-links.ts";
import { createRepository, mutationFailureMessage } from "../../domain/repository.ts";
import { matterFixture } from "../../domain/test-fixtures.ts";
import { createWorkspaceParityRepository } from "../../domain/workspace-parity.ts";
import type { RequestBytes } from "../../viewer/contracts.ts";
import { AssistantScreen } from "./AssistantScreen.tsx";
import { mapGuideHrefToDestination } from "./BriefGuideAdminScreens.tsx";
import { BulkMatterImportScreen } from "./BulkMatterImportScreen.tsx";
import { BulkMatterUpdateScreen } from "./BulkMatterUpdateScreen.tsx";
import { LitigantLookupScreen } from "./LitigantLookupScreen.tsx";
import { MattersScreen } from "./MattersScreen.tsx";
import { WorkspaceHubScreen } from "./WorkspaceHubScreen.tsx";

function wrap(el: React.ReactElement) {
  return <ToastProvider>{el}</ToastProvider>;
}

const BULK_CAPABILITIES = [
  ...FULL_CAPABILITIES,
  "ai:generate",
  "matters:bulk_import",
  "matters:edit",
  "matters:archive",
  "matters:create",
] as const;

// ---------------------------------------------------------------------------
// 1. Bug-004 & Bug-005A: 503 allowlist, auto-reload version sync, mid-chat
//    scope narrowing, and persisted chat document attachments
// ---------------------------------------------------------------------------

test("Bug-004 & Bug-005A: mutationFailureMessage surfaces 503, AssistantScreen auto-reloads version on 503/409, manages scopes mid-chat, and uploads/removes session attachments", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");

  // 1a. mutationFailureMessage includes HTTP 503 sanitized server errors
  const err503 = Object.assign(
    new Error("The workspace assistant could not complete this question. Try again."),
    { status: 503, code: "workspace_assistant_unavailable" },
  );
  assert.equal(
    mutationFailureMessage(err503),
    "The workspace assistant could not complete this question. Try again.",
  );

  // 1b. Domain + Screen end-to-end: 503 -> version sync -> retry succeeds, Manage scope, Attach/Delete file
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  let serverVersion = 2;
  let askAttempt = 0;
  let currentScopes: Array<{ scope_type: string; scope_id: string; label?: string }> = [
    { scope_type: "tenant", scope_id: TEST_COMPANY_ID, label: "Chambers of A. Sharma (Workspace)" },
  ];
  let attachments: Array<{
    id: string;
    filename: string;
    char_count: number;
    page_count: number;
    content_sha256: string;
    created_at: string;
  }> = [];

  const repo = createAiResearchRepository(async <T,>(path: string, init?: RequestInit): Promise<T> => {
    const method = init?.method ?? "GET";
    const parsedBody =
      typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
    calls.push({ method, path, body: parsedBody });

    if (path.startsWith("/api/workspace-assistant/sessions?")) {
      return {
        items: [
          {
            id: "sess-1",
            title: "Commercial dispute prep",
            status: "active",
            version: serverVersion,
            scope_state: "current",
            scopes: currentScopes,
            attachments,
            created_at: "2026-12-30T08:00:00Z",
            updated_at: "2026-12-30T08:00:00Z",
          },
        ],
        next_cursor: null,
        has_more: false,
      } as T;
    }
    if (path === "/api/workspace-assistant/sessions/sess-1" && method === "GET") {
      return {
        id: "sess-1",
        title: "Commercial dispute prep",
        status: "active",
        version: serverVersion,
        scope_state: "current",
        scopes: currentScopes,
        attachments,
        created_at: "2026-12-30T08:00:00Z",
        updated_at: "2026-12-30T08:01:00Z",
      } as T;
    }
    if (path.startsWith("/api/workspace-assistant/sessions/sess-1/turns")) {
      return { items: [], next_cursor: null, has_more: false } as T;
    }
    if (path === "/api/workspace-assistant/sessions/sess-1/attachments" && method === "GET") {
      return { items: attachments } as T;
    }
    if (path === "/api/workspace-assistant/sessions/sess-1/attachments" && method === "POST") {
      assert.ok(init?.body instanceof FormData, "attachment upload must use FormData");
      const created = {
        id: "att-1",
        filename: "Supply_Agreement.pdf",
        char_count: 14200,
        page_count: 6,
        content_sha256: "a".repeat(64),
        created_at: "2026-12-30T08:05:00Z",
      };
      attachments = [created];
      return created as T;
    }
    if (path === "/api/workspace-assistant/sessions/sess-1/attachments/att-1" && method === "DELETE") {
      attachments = [];
      return { items: [] } as T;
    }
    if (path.startsWith("/api/workspace-assistant/scope-options?")) {
      return {
        items: [
          {
            scope_type: "matter",
            scope_id: TEST_MATTER_ID,
            label: "Sharma v. Acme Infra",
            secondary_text: "MAT-2026-001 · Delhi High Court",
          },
        ],
      } as T;
    }
    if (path === "/api/workspace-assistant/sessions/sess-1/scopes" && method === "PUT") {
      const req = parsedBody as { expected_version: number; scopes: typeof currentScopes };
      assert.equal(req.expected_version, serverVersion);
      serverVersion += 1;
      currentScopes = req.scopes;
      return {
        id: "sess-1",
        title: "Commercial dispute prep",
        status: "active",
        version: serverVersion,
        scope_state: "current",
        scopes: currentScopes,
        attachments,
        created_at: "2026-12-30T08:00:00Z",
        updated_at: "2026-12-30T08:02:00Z",
      } as T;
    }
    if (path === "/api/workspace-assistant/sessions/sess-1/ask" && method === "POST") {
      askAttempt += 1;
      const req = parsedBody as { expected_version: number; question: string };
      if (askAttempt === 1) {
        assert.equal(req.expected_version, 2);
        // Simulate server incrementing version during failed turn before returning 503
        serverVersion = 3;
        throw err503;
      }
      assert.equal(
        req.expected_version,
        3,
        "Second ask attempt must send server-resynced version 3 instead of stale version 2",
      );
      serverVersion = 4;
      return {
        session: {
          id: "sess-1",
          title: "Commercial dispute prep",
          status: "active",
          version: serverVersion,
          scope_state: "current",
          scopes: currentScopes,
          attachments,
          created_at: "2026-12-30T08:00:00Z",
          updated_at: "2026-12-30T08:03:00Z",
        },
        user_turn: {
          id: "t-u1",
          sequence: 1,
          role: "user",
          content: req.question,
          citations: [],
          suggested_searches: [],
          proposed_actions: [],
          created_at: "2026-12-30T08:03:00Z",
        },
        assistant_turn: {
          id: "t-a1",
          sequence: 2,
          role: "assistant",
          content: "The interim injunction remains in force till the next date.",
          citations: [],
          suggested_searches: [],
          proposed_actions: [],
          created_at: "2026-12-30T08:03:01Z",
        },
      } as T;
    }
    throw new Error(`Unexpected path: ${method} ${path}`);
  });

  const tree = renderTree(
    wrap(
      <AssistantScreen
        repo={repo}
        companyId={TEST_COMPANY_ID}
        companyName="Chambers of A. Sharma"
        capabilities={[...BULK_CAPABILITIES]}
        initialSessionId="sess-1"
      />,
    ),
  );
  await tree.flush(10);

  // Send a question that hits HTTP 503 -> must surface sanitized message AND auto-resync version to 3
  const input = tree.findByTestId("assistant-question-input");
  await tree.changeText(input, "What is the current stay status?");
  await tree.press(tree.findByTestId("assistant-send"));
  await tree.flush(10);

  assert.match(
    tree.textContent(),
    /The workspace assistant could not complete this question\. Try again\./,
  );
  assert.equal(
    tree.findByTestId("assistant-question-input").props.value,
    "What is the current stay status?",
  );

  // Retry immediately -> sends expected_version: 3 and succeeds without 409 loop!
  await tree.press(tree.findByTestId("assistant-send"));
  await tree.flush(10);
  assert.match(tree.textContent(), /interim injunction remains in force/i);

  // Mid-chat scope narrowing via Manage scope sheet
  await tree.press(tree.findByTestId("assistant-manage-scope-btn"));
  await tree.flush(4);
  const scopeInput = tree.findByTestId("assistant-manage-scope-search-input");
  await tree.changeText(scopeInput, "Sharma");
  await tree.press(tree.findByTestId("assistant-manage-scope-search-submit"));
  await tree.flush(6);
  await tree.press(
    tree.findByTestId(`assistant-manage-scope-option-matter-${TEST_MATTER_ID}`),
  );
  await tree.flush(4);
  await tree.press(tree.findByTestId("assistant-manage-scope-save"));
  await tree.flush(8);

  const scopePut = calls.find(
    (c) => c.method === "PUT" && c.path === "/api/workspace-assistant/sessions/sess-1/scopes",
  );
  assert.ok(scopePut, "replaceAssistantScopes PUT must be called");
  assert.match(tree.textContent(), /Sharma v\. Acme Infra/);

  // Attach file to chat session & verify removable chip + delete
  const pdfUri = "content://com.android.providers.downloads/document/supply.pdf";
  rnMockControls.seedFile(pdfUri, "%PDF-1.4\nClause 4 indemnity\n");
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [
      {
        uri: pdfUri,
        name: "Supply_Agreement.pdf",
        mimeType: "application/pdf",
        size: 27,
      },
    ],
  };
  await tree.press(tree.findByTestId("assistant-attach-file-btn"));
  await tree.flush(10);
  assert.ok(tree.queryByTestId("assistant-attachment-chip-att-1"));
  assert.match(tree.textContent(), /Supply_Agreement\.pdf · 6p/);

  await tree.press(tree.findByTestId("assistant-attachment-remove-att-1"));
  await tree.flush(8);
  assert.equal(tree.queryByTestId("assistant-attachment-chip-att-1"), null);

  tree.unmount();
});

// ---------------------------------------------------------------------------
// 2. Domain Helpers: CSV escaping, formula protection, lifecycle reason, picker
// ---------------------------------------------------------------------------

test("matters-bulk-litigant pure helpers neutralize formulas, escape RFC-4180 cells, validate lifecycle reasons, and bound spreadsheet picks", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("ios");

  assert.equal(escapeCsvCell("plain"), "plain");
  assert.equal(escapeCsvCell('Acme, "Inc"'), '"Acme, ""Inc"""');
  assert.equal(escapeCsvCell("=SUM(A1:A2)"), "'=SUM(A1:A2)");
  assert.equal(escapeCsvCell("+123"), "'+123");
  assert.equal(escapeCsvCell("-cmd"), "'-cmd");
  assert.equal(escapeCsvCell("@evil"), "'@evil");
  assert.equal(escapeCsvCell("  =HYPERLINK()"), "'  =HYPERLINK()");

  const quickCsv = buildBulkMatterCreateCsv([
    {
      title: "Acme v. Beta, Ltd.",
      matter_type: "Litigation",
      client_name: "=cmd|' /C calc'!A0",
      opposing_party_name: "Beta Corp",
      forum_level: "high_court",
      court_name: "Delhi High Court",
      case_number: "CS(COMM) 45/2026",
      next_hearing_on: "2026-09-10",
    },
    { title: "   " },
  ]);
  assert.match(quickCsv, /^Matter Title,Matter Code,Matter Type/);
  assert.match(quickCsv, /"Acme v\. Beta, Ltd\."/);
  assert.match(quickCsv, /'=cmd\|' \/C calc'!A0/);
  assert.match(quickCsv, /Delhi High Court/);
  assert.equal(quickCsv.trim().split(/\r?\n/).length, 2);

  assert.match(buildMatterImportTemplateCsv(), /^Matter Title,Matter Code/);
  assert.match(buildMatterBulkUpdateTemplateCsv(), /^Matter Title,Matter Code/);
  assert.match(
    buildMatterImportErrorCsv([
      {
        id: "r1",
        row_number: 2,
        status: "invalid",
        normalized: { matter_code: "M-1", title: "=Bad" },
        errors: ["Missing court"],
        created_matter_id: null,
      },
    ]),
    /'=Bad/,
  );
  assert.match(
    buildBulkUpdateOperationCsv({
      id: "op-1",
      filename: "upd.xlsx",
      format: "xlsx",
      status: "completed",
      total_rows: 1,
      valid_rows: 1,
      changed_rows: 1,
      invalid_rows: 0,
      applied_rows: 1,
      skipped_rows: 0,
      failed_rows: 0,
      rows: [
        {
          row_number: 2,
          matter_code: "MAT-1",
          status: "applied",
          errors: [],
          changed_fields: ["court_name"],
        },
      ],
      uploader_membership_id: null,
      uploader_name: "Asha",
      uploader_email: null,
      created_at: "2026-12-30T08:00:00Z",
    }),
    /MAT-1,applied,court_name/,
  );
  assert.match(
    buildCompanyLitigationCsv([
      {
        record_id: "rec-1",
        sources: ["live_ecourts"],
        primary_source: "live_ecourts",
        case_title: "Reliance v. Union",
        cnr_number: "DLHC010011112025",
        case_number: "WP(C) 101/2025",
        case_type: "WP(C)",
        court_name: "Delhi High Court",
        court_code: "DLHC",
        state: "Delhi",
        forum_level: "high_court",
        party_role: "filed_by",
        matched_variants: ["Reliance"],
        petitioners: ["Reliance Industries"],
        respondents: ["Union of India"],
        status_bucket: "pending",
        current_status: "Pending",
        current_stage: "Arguments",
        filing_date: "2025-02-01",
        decision_date: null,
        next_hearing_on: "2026-09-01",
        case_year: 2025,
        judge_name: "Justice Verma",
        advocates: ["Adv. Rao"],
        acts: ["Article 226"],
        outcome_label: null,
        workspace_matter_id: null,
        workspace_matter_code: null,
        tracked_case_id: null,
        authority_document_id: null,
        source_label: "Live eCourts",
        source_url: null,
      },
    ]),
    /DLHC010011112025/,
  );

  // Lifecycle reason validation
  assert.ok(validateMatterLifecycleReason("short"));
  assert.ok(validateMatterLifecycleReason("singlewordonly12345"));
  assert.equal(
    validateMatterLifecycleReason("Final settlement decree executed and satisfied"),
    null,
  );

  // pickSpreadsheetDocument: cancel, bad ext, and valid xlsx pick + iOS cleanup
  rnMockControls.documentPickerResult = { canceled: true, assets: [] };
  assert.equal(await pickSpreadsheetDocument(), null);

  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: "file:///mock-sandbox/Library/Caches/DocumentPicker/bad.pdf", name: "bad.pdf", mimeType: "application/pdf", size: 10 }],
  };
  await assert.rejects(() => pickSpreadsheetDocument(), /\.csv and \.xlsx/i);

  const xlsxUri = "file:///mock-sandbox/Library/Caches/DocumentPicker/matters.xlsx";
  rnMockControls.seedFile(xlsxUri, new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]));
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: xlsxUri, name: "matters.xlsx", mimeType: "application/octet-stream", size: 6 }],
  };
  const picked = await pickSpreadsheetDocument();
  assert.ok(picked);
  assert.equal(picked.name, "matters.xlsx");
  assert.equal(
    picked.mimeType,
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  );
  assert.equal(rnMockControls.fsFiles.has(xlsxUri), false, "iOS picker copy must be purged in finally");
});

// ---------------------------------------------------------------------------
// 3. MOB-013: BulkMatterImportScreen (Upload CSV/XLSX, Quick Multi-Row, History)
// ---------------------------------------------------------------------------

test("MOB-013 BulkMatterImportScreen handles template download, CSV preview, conflict hold, Quick Multi-Row Builder, commit, error CSV, cancel, and History", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");

  const calls: Array<{ method: string; path: string }> = [];
  const sampleJob: MatterImportJob = {
    id: "imp-1",
    company_id: TEST_COMPANY_ID,
    filename: "matters-batch.csv",
    content_type: "text/csv",
    manifest_format: "csv",
    file_size_bytes: 512,
    source_sha256: "b".repeat(64),
    status: "validated",
    total_rows: 3,
    valid_rows: 2,
    invalid_rows: 1,
    duplicate_rows: 0,
    created_count: 0,
    failed_count: 0,
    conflict_hold_count: 1,
    validation_error_count: 1,
    error_message: null,
    uploaded_by_membership_id: "mem-1",
    uploaded_by_name: "Asha Sharma",
    uploaded_by_email: "asha@firm.in",
    created_at: "2026-12-30T09:00:00Z",
    updated_at: "2026-12-30T09:00:00Z",
    expires_at: "2026-12-31T09:00:00Z",
    imported_at: null,
    cancelled_at: null,
    rows: [
      {
        id: "row-1",
        row_number: 2,
        status: "valid",
        normalized: {
          title: "Acme Recovery Suit",
          matter_code: "COM-2026-101",
          client_name: "Acme Industries",
          opposing_party_name: "Northstar Supplies",
          court_name: "Delhi High Court",
          conflict_hold: true,
          forum_candidates: [
            {
              forum_catalog_entry_id: "fc-1",
              name: "Delhi High Court",
              state: "Delhi",
              district: "New Delhi",
              city: "New Delhi",
              lineage: "High Court > Delhi",
            },
          ],
        },
        errors: [],
        created_matter_id: null,
      },
      {
        id: "row-2",
        row_number: 3,
        status: "invalid",
        normalized: {
          title: "Broken Row",
          matter_code: "COM-2026-102",
        },
        errors: ["Next Hearing Date must be YYYY-MM-DD"],
        created_matter_id: null,
      },
    ],
  };

  const requestBytes: RequestBytes = async (path) => {
    calls.push({ method: "BYTES", path });
    return {
      bytes: new TextEncoder().encode("Matter Title,Matter Code\r\nSample,M-1\r\n"),
      contentType: path.includes("xlsx")
        ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        : "text/csv",
      status: 200,
      contentRange: null,
      cacheControl: "no-store",
    };
  };

  const repo = createMattersBulkLitigantRepository(
    async <T,>(path: string, init?: RequestInit): Promise<T> => {
      const method = init?.method ?? "GET";
      calls.push({ method, path });
      if (path.startsWith("/api/matters/imports/history")) {
        return { imports: [sampleJob], total: 1 } as T;
      }
      if (path === "/api/matters/imports/preview" && method === "POST") {
        assert.ok(init?.body instanceof FormData);
        return sampleJob as T;
      }
      if (path === "/api/matters/imports/imp-1" && method === "GET") {
        return sampleJob as T;
      }
      if (path === "/api/matters/imports/imp-1/commit" && method === "POST") {
        return {
          job: {
            ...sampleJob,
            status: "completed_with_errors",
            created_count: 1,
            failed_count: 0,
            rows: [
              {
                ...sampleJob.rows[0],
                status: "created",
                created_matter_id: TEST_MATTER_ID,
              },
              sampleJob.rows[1],
            ],
          },
          created_matter_ids: [TEST_MATTER_ID],
        } as T;
      }
      if (path === "/api/matters/imports/imp-1/cancel" && method === "POST") {
        return { ...sampleJob, status: "cancelled" } as T;
      }
      throw new Error(`Unexpected path: ${method} ${path}`);
    },
    requestBytes,
  );

  // Permission-gated view when matters:bulk_import is missing
  const deniedTree = renderTree(
    wrap(<BulkMatterImportScreen repo={repo} capabilities={["matters:read"]} />),
  );
  assert.match(deniedTree.textContent(), /Permission required/i);
  deniedTree.unmount();

  let importedNotified = 0;
  const openedMatters: string[] = [];
  const tree = renderTree(
    wrap(
      <BulkMatterImportScreen
        repo={repo}
        capabilities={[...BULK_CAPABILITIES]}
        onImported={() => {
          importedNotified += 1;
        }}
        onOpenMatter={(m) => openedMatters.push(m.id)}
      />,
    ),
  );
  await tree.flush(6);

  // Download CSV & XLSX templates
  await tree.press(tree.findByTestId("bulk-import-dl-csv"));
  await tree.flush(4);
  await tree.press(tree.findByTestId("bulk-import-dl-xlsx"));
  await tree.flush(4);
  assert.ok(calls.some((c) => c.path === "/api/matters/imports/template?format=csv"));
  assert.ok(calls.some((c) => c.path === "/api/matters/imports/template?format=xlsx"));

  // Pick CSV and preview
  const csvUri = "content://downloads/matters-batch.csv";
  rnMockControls.seedFile(csvUri, "Matter Title,Matter Code\r\nAcme Recovery Suit,COM-2026-101\r\n");
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: csvUri, name: "matters-batch.csv", mimeType: "text/csv", size: 64 }],
  };
  await tree.press(tree.findByTestId("bulk-import-pick-file"));
  await tree.flush(6);
  assert.match(tree.textContent(), /matters-batch\.csv/);

  await tree.press(tree.findByTestId("bulk-import-preview-file"));
  await tree.flush(8);
  assert.ok(tree.queryByTestId("bulk-import-conflict-hold-banner"));
  assert.match(tree.textContent(), /Delhi High Court \(High Court > Delhi\)/);
  assert.match(tree.textContent(), /Next Hearing Date must be YYYY-MM-DD/);

  // Download error CSV
  await tree.press(tree.findByTestId("bulk-import-download-errors"));
  await tree.flush(4);
  assert.ok(calls.some((c) => c.path === "/api/matters/imports/imp-1/errors"));

  // Confirm commit & open created matter
  await tree.press(tree.findByTestId("bulk-import-commit-btn"));
  await tree.flush(8);
  assert.equal(importedNotified, 1);
  assert.ok(calls.some((c) => c.path === "/api/matters/imports/imp-1/commit"));

  // Quick Multi-Row Builder tab
  await tree.press(tree.findByTestId("bulk-import-tab-quick"));
  await tree.flush(4);
  await tree.changeText(tree.findByTestId("quick-row-title-0"), "Beta Supply Claim");
  await tree.changeText(tree.findByTestId("quick-row-client-0"), "Beta Ltd");
  await tree.press(tree.findByTestId("bulk-import-add-row"));
  await tree.flush(4);
  assert.ok(tree.queryByTestId("bulk-import-quick-row-2"));
  await tree.press(tree.findByTestId("bulk-import-quick-preview"));
  await tree.flush(8);

  // Cancel validated job
  await tree.press(tree.findByTestId("bulk-import-cancel-btn"));
  await tree.flush(6);
  assert.ok(calls.some((c) => c.path === "/api/matters/imports/imp-1/cancel"));

  // History tab
  await tree.press(tree.findByTestId("bulk-import-tab-history"));
  await tree.flush(8);
  await tree.press(tree.findByTestId("bulk-import-history-job-imp-1"));
  await tree.flush(6);
  assert.ok(calls.some((c) => c.path === "/api/matters/imports/imp-1"));

  tree.unmount();
});

// ---------------------------------------------------------------------------
// 4. MOB-014: MattersScreen Multi-Select + BulkMatterUpdateScreen
// ---------------------------------------------------------------------------

test("MOB-014 MattersScreen supports quick-action bar, Active/Disposed scope, multi-select Change Status, Dispose/Reopen with reason validation, and Assign Tag", async () => {
  rnMockControls.reset();
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const activeMatters = [
    matterFixture({
      id: "m-1",
      matter_code: "MAT-2026-001",
      title: "Sharma v. Acme",
      status: "active",
      updated_at: "2026-12-30T08:00:00Z",
    }),
    matterFixture({
      id: "m-2",
      matter_code: "MAT-2026-002",
      title: "Patel v. Zenith",
      status: "intake",
      updated_at: "2026-12-30T08:05:00Z",
    }),
  ];
  const disposedMatters = [
    matterFixture({
      id: "m-3",
      matter_code: "MAT-2025-099",
      title: "Old Disposed Matter",
      status: "disposed",
      updated_at: "2026-12-01T08:00:00Z",
    }),
  ];

  const request = async <T,>(path: string, init?: RequestInit): Promise<T> => {
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
    calls.push({ method, path, body });
    if (path.startsWith("/api/matters/?")) {
      const isDisposed = path.includes("status=disposed");
      return {
        matters: isDisposed ? disposedMatters : activeMatters,
        next_cursor: null,
      } as T;
    }
    if (path === "/api/matters/m-1" && method === "PATCH") {
      return { ...activeMatters[0], status: (body as { status: string }).status } as T;
    }
    if (path === "/api/matters/m-2" && method === "PATCH") {
      return { ...activeMatters[1], status: (body as { status: string }).status } as T;
    }
    if (path.endsWith("/lifecycle/status") && method === "PATCH") {
      return { ...activeMatters[0], status: (body as { to_status: string }).to_status } as T;
    }
    if (path === "/api/matter-tags/") {
      return {
        tags: [
          {
            id: "tag-1",
            company_id: TEST_COMPANY_ID,
            name: "High Priority",
            slug: "high-priority",
            color_key: "red",
            created_at: "2026-12-01T00:00:00Z",
          },
        ],
      } as T;
    }
    if (path === "/api/matters/bulk-tags" && method === "POST") {
      return { assigned_count: 2, skipped_count: 0, assignments: [] } as T;
    }
    throw new Error(`Unexpected path: ${method} ${path}`);
  };

  const repository = createRepository(request);
  const parity = createWorkspaceParityRepository(request, [...BULK_CAPABILITIES]);
  const bulkRepo = createMattersBulkLitigantRepository(request);
  const navOpened: string[] = [];

  const tree = renderTree(
    wrap(
      <MattersScreen
        repository={repository}
        parity={parity}
        bulkRepo={bulkRepo}
        canWrite
        capabilities={[...BULK_CAPABILITIES]}
        active
        openMatter={(m) => navOpened.push(`matter:${m.id}`)}
        openBulkImport={() => navOpened.push("bulk-import")}
        openBulkUpdate={() => navOpened.push("bulk-update")}
        openLitigantLookup={() => navOpened.push("litigant-lookup")}
      />,
    ),
  );
  await tree.flush(8);

  // Quick-action strip triggers
  await tree.press(tree.findByTestId("matters-open-bulk-import"));
  await tree.press(tree.findByTestId("matters-open-bulk-update"));
  await tree.press(tree.findByTestId("matters-open-litigant-lookup"));
  assert.deepEqual(navOpened, ["bulk-import", "bulk-update", "litigant-lookup"]);

  // Enter Select mode & Select all
  await tree.press(tree.findByTestId("matters-select-toggle"));
  await tree.flush(4);
  await tree.press(tree.findByTestId("matters-select-all"));
  await tree.flush(4);
  assert.ok(tree.queryByTestId("matters-bulk-action-bar"));

  // Bulk Change Status -> On hold (PATCH /api/matters/{id} with expected_updated_at)
  await tree.press(tree.findByTestId("matters-bulk-status-btn"));
  await tree.flush(4);
  await tree.press(tree.findByTestId("matters-bulk-status-option-on_hold"));
  await tree.flush(8);
  const patchM1 = calls.find((c) => c.method === "PATCH" && c.path === "/api/matters/m-1");
  assert.ok(patchM1);
  assert.deepEqual(patchM1.body, {
    expected_updated_at: "2026-12-30T08:00:00Z",
    status: "on_hold",
  });
  assert.match(tree.textContent(), /Updated 2 matters to On hold/);

  // Re-select and Assign Tag -> POST /api/matters/bulk-tags
  await tree.press(tree.findByTestId("matters-select-all"));
  await tree.flush(4);
  await tree.press(tree.findByTestId("matters-bulk-tag-btn"));
  await tree.flush(6);
  await tree.press(tree.findByTestId("matters-bulk-tag-option-tag-1"));
  await tree.flush(8);
  const tagCall = calls.find((c) => c.method === "POST" && c.path === "/api/matters/bulk-tags");
  assert.ok(tagCall);
  assert.deepEqual(tagCall.body, {
    matter_ids: ["m-1", "m-2"],
    tag_id: "tag-1",
    source: "bulk",
  });

  // Bulk Dispose: rejects short reason, then succeeds with valid reason via PATCH /lifecycle/status
  await tree.press(tree.findByTestId("matter-select-checkbox-m-1"));
  await tree.flush(4);
  await tree.press(tree.findByTestId("matters-bulk-lifecycle-btn"));
  await tree.flush(4);
  await tree.changeText(tree.findByTestId("matters-bulk-lifecycle-reason"), "short");
  await tree.press(tree.findByTestId("matters-bulk-lifecycle-confirm"));
  await tree.flush(4);
  assert.ok(tree.queryByTestId("matters-bulk-lifecycle-error"));

  await tree.changeText(
    tree.findByTestId("matters-bulk-lifecycle-reason"),
    "Final settlement decree executed by both parties",
  );
  await tree.press(tree.findByTestId("matters-bulk-lifecycle-confirm"));
  await tree.flush(8);
  const disposeCall = calls.find(
    (c) => c.method === "PATCH" && c.path === "/api/matters/m-1/lifecycle/status",
  );
  assert.ok(disposeCall);
  assert.equal((disposeCall.body as { to_status: string }).to_status, "disposed");

  // Switch to Disposed scope & verify Reopen label + endpoint
  await tree.press(tree.findByTestId("matters-scope-disposed"));
  await tree.flush(8);
  assert.match(tree.textContent(), /Old Disposed Matter/);
  await tree.press(tree.findByTestId("matter-select-checkbox-m-3"));
  await tree.flush(4);
  await tree.press(tree.findByTestId("matters-bulk-lifecycle-btn"));
  await tree.flush(4);
  assert.match(tree.textContent(), /Reopen 1 matter/);

  tree.unmount();
});

test("MOB-014 BulkMatterUpdateScreen previews diffs, flags conflict holds, handles 409 stale preview, applies updates, and exports history CSV", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");

  const calls: Array<{ method: string; path: string }> = [];
  let applyAttempt = 0;
  const previewResp: MatterBulkUpdatePreview = {
    preview_token: "tok-123",
    headers: ["Matter Code", "Court", "Claim Amount"],
    summary: {
      total_rows: 2,
      matched_rows: 2,
      changed_rows: 1,
      unchanged_rows: 1,
      invalid_rows: 0,
    },
    rows: [
      {
        row_number: 2,
        matter_id: "m-1",
        matter_code: "MAT-2026-001",
        status: "changed",
        errors: [],
        changes: {
          court_name: { old: "District Court", new: "Delhi High Court" },
          claim_amount_minor: { old: 100000, new: 250000 },
          conflict_hold: { old: false, new: true },
        },
        expected_updated_at: "2026-12-30T08:00:00Z",
      },
      {
        row_number: 3,
        matter_id: "m-2",
        matter_code: "MAT-2026-002",
        status: "unchanged",
        errors: [],
        changes: {},
        expected_updated_at: "2026-12-30T08:05:00Z",
      },
    ],
  };

  const repo = createMattersBulkLitigantRepository(
    async <T,>(path: string, init?: RequestInit): Promise<T> => {
      const method = init?.method ?? "GET";
      calls.push({ method, path });
      if (path.startsWith("/api/matters/bulk-update/history")) {
        return {
          operations: [
            {
              id: "op-1",
              filename: "updates.xlsx",
              format: "xlsx",
              status: "completed",
              total_rows: 2,
              valid_rows: 2,
              changed_rows: 1,
              invalid_rows: 0,
              applied_rows: 1,
              skipped_rows: 1,
              failed_rows: 0,
              rows: [
                {
                  row_number: 2,
                  matter_code: "MAT-2026-001",
                  status: "applied",
                  errors: [],
                  changed_fields: ["court_name"],
                },
              ],
              uploader_membership_id: "mem-1",
              uploader_name: "Asha Sharma",
              uploader_email: "asha@firm.in",
              created_at: "2026-12-30T09:00:00Z",
            },
          ],
          total: 1,
        } as T;
      }
      if (path === "/api/matters/bulk-update/preview" && method === "POST") {
        assert.ok(init?.body instanceof FormData);
        return previewResp as T;
      }
      if (path === "/api/matters/bulk-update/apply" && method === "POST") {
        applyAttempt += 1;
        assert.ok(init?.body instanceof FormData);
        if (applyAttempt === 1) {
          throw Object.assign(
            new Error("Preview expired because MAT-2026-001 was modified."),
            { status: 409 },
          );
        }
        return {
          preview_token: "tok-123",
          total_rows: 2,
          valid_rows: 2,
          applied_rows: 1,
          skipped_rows: 1,
          failed_rows: 0,
          rows: [{ ...previewResp.rows[0], status: "applied" }, previewResp.rows[1]],
          operation_id: "op-2",
        } as T;
      }
      throw new Error(`Unexpected path: ${method} ${path}`);
    },
    async (path) => {
      calls.push({ method: "BYTES", path });
      return {
        bytes: new TextEncoder().encode("Matter Title,Matter Code\r\n"),
        contentType: "text/csv",
        status: 200,
        contentRange: null,
        cacheControl: "no-store",
      };
    },
  );

  let updatedCount = 0;
  const tree = renderTree(
    wrap(
      <BulkMatterUpdateScreen
        repo={repo}
        capabilities={[...BULK_CAPABILITIES]}
        onUpdated={() => {
          updatedCount += 1;
        }}
      />,
    ),
  );
  await tree.flush(6);

  // Download template + pick file + preview
  await tree.press(tree.findByTestId("bulk-update-dl-csv"));
  await tree.flush(4);
  const csvUri = "content://downloads/updates.csv";
  rnMockControls.seedFile(csvUri, "Matter Title,Matter Code\r\nUpdated,MAT-2026-001\r\n");
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: csvUri, name: "updates.csv", mimeType: "text/csv", size: 48 }],
  };
  await tree.press(tree.findByTestId("bulk-update-pick-file"));
  await tree.flush(6);
  await tree.press(tree.findByTestId("bulk-update-preview-btn"));
  await tree.flush(8);

  // Verify conflict hold banner and formatted old -> new diff (no raw snake_case!)
  assert.ok(tree.queryByTestId("bulk-update-conflict-hold-banner"));
  const text = tree.textContent();
  assert.match(text, /Delhi High Court/);
  assert.match(text, /Claim amount/);
  assert.doesNotMatch(text, /claim_amount_minor/);

  // First Apply hits 409 stale preview -> shows actionable re-preview message
  await tree.press(tree.findByTestId("bulk-update-apply-btn"));
  await tree.flush(8);
  assert.match(tree.textContent(), /Run Preview Changes again before applying/);

  // Re-preview & Apply succeeds!
  await tree.press(tree.findByTestId("bulk-update-preview-btn"));
  await tree.flush(8);
  await tree.press(tree.findByTestId("bulk-update-apply-btn"));
  await tree.flush(8);
  assert.equal(updatedCount, 1);
  assert.ok(tree.queryByTestId("bulk-update-final-result"));

  // History tab + export result CSV
  const histTab = tree.findPressableByLabel(/Update History/i);
  assert.ok(histTab);
  await tree.press(histTab);
  await tree.flush(8);
  await tree.press(tree.findByTestId("bulk-update-history-export-op-1"));
  await tree.flush(4);
  assert.ok(rnMockControls.filePreviewCalls.length >= 1);

  tree.unmount();
});

// ---------------------------------------------------------------------------
// 5. MOB-015: LitigantLookupScreen (Search, Filters, Facets, Import, Export)
// ---------------------------------------------------------------------------

test("MOB-015 LitigantLookupScreen runs company search with aliases/filters/facets, adds case to workspace, opens judgment, exports CSV, and paginates", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");

  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const searchResponse: CompanyLitigationSearchResponse = {
    company_name: "Reliance Industries",
    searched_variants: ["Reliance Industries", "Reliance Industries Ltd", "RIL"],
    page: 1,
    page_size: 25,
    total_pages: 2,
    has_next_page: true,
    summary: {
      total_records_returned: 2,
      total_filtered_records: 27,
      live_ecourts_total_hits: 20,
      live_ecourts_has_next_page: true,
      live_ecourts_served_from_cache: false,
      live_ecourts_status: "live",
      live_ecourts_message: "Live eCourts search completed across High Courts.",
      filed_against_count: 15,
      filed_by_count: 10,
      both_roles_count: 1,
      mentioned_count: 1,
      pending_count: 18,
      disposed_count: 9,
      workspace_tracked_count: 1,
      source_counts: { live_ecourts: 20, judgments_corpus: 6, workspace_matter: 1 },
    },
    facets: {
      by_forum: [{ key: "high_court", label: "High Court", count: 14 }],
      by_status: [{ key: "pending", label: "Pending", count: 18 }],
      by_party_role: [{ key: "filed_against", label: "Filed Against", count: 15 }],
      by_state: [{ key: "Maharashtra", label: "Maharashtra", count: 11 }],
      by_court: [{ key: "Bombay High Court", label: "Bombay High Court", count: 9 }],
      by_year: [{ key: "2025", label: "2025", count: 7 }],
    },
    results: [
      {
        record_id: "rec-ext-1",
        sources: ["live_ecourts", "judgments_corpus"],
        primary_source: "live_ecourts",
        case_title: "State of Maharashtra v. Reliance Industries Ltd.",
        cnr_number: "MHHC010099992025",
        case_number: "WP 404/2025",
        case_type: "WP",
        court_name: "Bombay High Court",
        court_code: "MHHC",
        state: "Maharashtra",
        forum_level: "high_court",
        party_role: "filed_against",
        matched_variants: ["Reliance Industries Ltd"],
        petitioners: ["State of Maharashtra"],
        respondents: ["Reliance Industries Ltd."],
        status_bucket: "pending",
        current_status: "Pending for arguments",
        current_stage: "Final Hearing",
        filing_date: "2025-01-12",
        decision_date: null,
        next_hearing_on: "2026-10-05",
        case_year: 2025,
        judge_name: "Justice Kulkarni",
        advocates: ["Adv. Mehta"],
        acts: ["GST Act Section 73"],
        outcome_label: null,
        workspace_matter_id: null,
        workspace_matter_code: null,
        tracked_case_id: null,
        authority_document_id: "auth-900",
        source_label: "Live eCourts",
        source_url: null,
      },
    ],
    generated_at: "2026-12-30T10:00:00Z",
  };

  const request = async <T,>(path: string, init?: RequestInit): Promise<T> => {
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
    calls.push({ method, path, body });
    if (path === "/api/case-tracking/company-search" && method === "POST") {
      const req = body as { page?: number };
      return { ...searchResponse, page: req.page ?? 1 } as T;
    }
    if (path === "/api/case-tracking/company-search/export-csv" && method === "POST") {
      return "Case Title,Role\r\nState of Maharashtra v. Reliance Industries Ltd.,filed_against\r\n" as T;
    }
    if (path === "/api/matters/related-search/import" && method === "POST") {
      return {
        outcome: "imported",
        matter_id: TEST_MATTER_ID,
        matter_code: "LIT-2026-044",
        matter_title: "State of Maharashtra v. Reliance Industries Ltd.",
        tracked_case_id: "tc-1",
        bookmark_id: "bm-1",
        practice_area: "Tax",
        practice_area_is_caseops_classification: true,
        message: "Case added to workspace.",
      } as T;
    }
    throw new Error(`Unexpected path: ${method} ${path}`);
  };

  const repo = createMattersBulkLitigantRepository(request);
  const dec22 = createDec22ParityRepository(request);
  const opened: string[] = [];

  const tree = renderTree(
    wrap(
      <LitigantLookupScreen
        repo={repo}
        dec22={dec22}
        capabilities={[...BULK_CAPABILITIES]}
        onOpenMatter={(m) => opened.push(`matter:${m.id}`)}
        onOpenAuthority={(id) => opened.push(`authority:${id}`)}
      />,
    ),
  );

  // Validation error when company name is blank
  await tree.press(tree.findByTestId("litigant-search-submit"));
  await tree.flush(4);
  assert.match(tree.textContent(), /at least 2 characters/i);

  // Enter company + aliases + toggle advanced filters + run search
  await tree.changeText(tree.findByTestId("litigant-company-input"), "Reliance Industries");
  await tree.changeText(tree.findByTestId("litigant-aliases-input"), "RIL, Reliance Retail");
  await tree.press(tree.findByTestId("litigant-toggle-filters"));
  await tree.flush(4);
  assert.ok(tree.queryByTestId("litigant-advanced-filters"));
  assert.ok(tree.queryByTestId("litigant-toggle-ecourts"));
  assert.ok(tree.queryByTestId("litigant-toggle-corpus"));
  assert.ok(tree.queryByTestId("litigant-toggle-causelists"));
  assert.ok(tree.queryByTestId("litigant-toggle-workspace"));

  await tree.press(tree.findByTestId("litigant-search-submit"));
  await tree.flush(8);

  const firstSearch = calls.find((c) => c.path === "/api/case-tracking/company-search");
  assert.ok(firstSearch);
  assert.deepEqual((firstSearch.body as { aliases: string[] }).aliases, [
    "RIL",
    "Reliance Retail",
  ]);

  const text = tree.textContent();
  assert.match(text, /Matched: 27/);
  assert.match(text, /Filed Against: 15/);
  assert.match(text, /Bombay High Court/);
  assert.match(text, /MHHC010099992025/);
  assert.doesNotMatch(text, /filed_against|high_court|live_ecourts/);

  // Click facet chip -> triggers filtered search
  await tree.press(tree.findByTestId("litigant-facet-state-Maharashtra"));
  await tree.flush(6);
  const stateSearch = calls.filter((c) => c.path === "/api/case-tracking/company-search")[1];
  assert.equal((stateSearch.body as { state: string }).state, "Maharashtra");

  // Add to Workspace -> reuses dec22.importExternalCase -> reveals Open Matter
  await tree.press(tree.findByTestId("litigant-import-rec-ext-1"));
  await tree.flush(8);
  assert.ok(calls.some((c) => c.path === "/api/matters/related-search/import"));
  await tree.press(tree.findByTestId("litigant-open-matter-rec-ext-1"));
  await tree.press(tree.findByTestId("litigant-read-judgment-rec-ext-1"));
  assert.deepEqual(opened, [`matter:${TEST_MATTER_ID}`, "authority:auth-900"]);

  // Export CSV + Next Page pagination
  await tree.press(tree.findByTestId("litigant-export-csv"));
  await tree.flush(6);
  assert.ok(calls.some((c) => c.path === "/api/case-tracking/company-search/export-csv"));

  await tree.press(tree.findByTestId("litigant-page-next"));
  await tree.flush(6);
  const page2Call = calls.filter((c) => c.path === "/api/case-tracking/company-search").at(-1);
  assert.equal((page2Call?.body as { page: number }).page, 2);

  tree.unmount();
});

// ---------------------------------------------------------------------------
// 6. Routing, Deep Links, Guide Mapping, and WorkspaceHubScreen Wiring
// ---------------------------------------------------------------------------

test("MOB-013/014/015 deep links, share URLs, guide route mapping, and WorkspaceHubScreen tiles wire cleanly", async () => {
  rnMockControls.reset();

  assert.deepEqual(parseAppActionPath("/app/matters/imports"), {
    type: "bulk-matter-import",
  });
  assert.deepEqual(parseAppActionPath("/app/matters/bulk-update"), {
    type: "bulk-matter-update",
  });
  assert.deepEqual(parseAppActionPath("/app/litigation-search"), {
    type: "litigant-lookup",
  });
  assert.deepEqual(
    parseAppActionPath("/app/litigation-search?q=Reliance+Industries"),
    {
      type: "litigant-lookup",
      initialQuery: "Reliance Industries",
    },
  );

  const policy = {
    mode: "local" as const,
    redirectUri: "caseops://oauth/callback",
  };
  for (const route of [
    { type: "bulk-matter-import" as const },
    { type: "bulk-matter-update" as const },
    { type: "litigant-lookup" as const },
  ]) {
    const shareUrl = buildRecordShareUrl(policy, TEST_COMPANY_ID, route);
    assert.ok(shareUrl, `share URL must build for ${route.type}`);
    const parsed = parseRecordLink(shareUrl, policy);
    assert.deepEqual(parsed?.route, route);
  }

  // Guide mapping fix: /litigation-search -> litigant-lookup (not related-matters)
  assert.equal(mapGuideHrefToDestination("/app/litigation-search"), "litigant-lookup");
  assert.equal(mapGuideHrefToDestination("/app/matters/imports"), "bulk-matter-import");
  assert.equal(mapGuideHrefToDestination("/app/matters/bulk-update"), "bulk-matter-update");

  // WorkspaceHubScreen renders all 3 tiles and routes on tap
  const navigated: string[] = [];
  const hub = renderTree(
    wrap(
      <WorkspaceHubScreen
        companyName="Chambers of A. Sharma"
        userName="Asha Sharma"
        role="owner"
        capabilities={[...BULK_CAPABILITIES]}
        onNavigate={(dest) => navigated.push(dest)}
      />,
    ),
  );
  await hub.press(hub.findByTestId("workspace-tile-litigant-lookup"));
  await hub.press(hub.findByTestId("workspace-tile-bulk-matter-import"));
  await hub.press(hub.findByTestId("workspace-tile-bulk-matter-update"));
  assert.deepEqual(navigated, [
    "litigant-lookup",
    "bulk-matter-import",
    "bulk-matter-update",
  ]);
  hub.unmount();
});
