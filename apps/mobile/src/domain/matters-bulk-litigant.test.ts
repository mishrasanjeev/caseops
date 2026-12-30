import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { rnMockControls } from "../../test-support/rn-mocks.mjs";
import { ContractError } from "./contracts.ts";
import type {
  CompanyLitigationRecord,
  MatterBulkUpdateHistoryRecord,
  MatterImportRowRecord,
} from "./matters-bulk-litigant.ts";
import type { RequestBytes } from "../viewer/contracts.ts";

// Register the repo's in-process RN/Expo mock loader before importing the module
// under test so V8 coverage instruments the real src/domain/matters-bulk-litigant.ts.
register(new URL("../../test-support/tsx-rn-loader.mjs", import.meta.url));

const mod = await import("./matters-bulk-litigant.ts");

const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// ---------------------------------------------------------------------------
// 1. Pure CSV, template, reason validation, and extractor helpers
// ---------------------------------------------------------------------------

test("escapeCsvCell neutralizes formula prefixes and quotes RFC-4180 special characters", () => {
  assert.equal(mod.escapeCsvCell(null), "");
  assert.equal(mod.escapeCsvCell(undefined), "");
  assert.equal(mod.escapeCsvCell(""), "");
  assert.equal(mod.escapeCsvCell("Plain text"), "Plain text");
  assert.equal(mod.escapeCsvCell(42), "42");

  // Direct formula triggers: =, +, -, @, \t, \r
  assert.equal(mod.escapeCsvCell("=SUM(A1:A2)"), "'=SUM(A1:A2)");
  assert.equal(mod.escapeCsvCell("+91 98765"), "'+91 98765");
  assert.equal(mod.escapeCsvCell("-100"), "'-100");
  assert.equal(mod.escapeCsvCell("@cmd"), "'@cmd");
  assert.equal(mod.escapeCsvCell("\tfoo"), "'\tfoo");
  assert.equal(mod.escapeCsvCell("\rbar"), "\"'\rbar\"");

  // Leading whitespace followed by formula trigger
  assert.equal(mod.escapeCsvCell("  =1+1"), "'  =1+1");
  assert.equal(mod.escapeCsvCell(" \t+2"), "' \t+2");
  assert.equal(mod.escapeCsvCell("  -3"), "'  -3");
  assert.equal(mod.escapeCsvCell("  @evil"), "'  @evil");

  // RFC-4180 quoting (commas, quotes, newlines) + combined formula/quote
  assert.equal(mod.escapeCsvCell("Acme, Ltd"), '"Acme, Ltd"');
  assert.equal(mod.escapeCsvCell('He said "hi"'), '"He said ""hi"""');
  assert.equal(mod.escapeCsvCell("line1\nline2"), '"line1\nline2"');
  assert.equal(
    mod.escapeCsvCell('=HYPERLINK("http://x","y")'),
    '"\'=HYPERLINK(""http://x"",""y"")"',
  );
});

test("buildBulkMatterCreateCsv handles blank rows, forum display mapping, defaults, and all field combinations", () => {
  const csv = mod.buildBulkMatterCreateCsv([
    // Completely blank row is skipped (also exercises every undefined branch)
    { title: "   " },
    // Minimal row with only title -> default type/practice/status
    { title: "Only Title Suit" },
    // Individual core-field presence branches (one populated at a time)
    { title: "", client_name: "Only Client" },
    { title: "", opposing_party_name: "Only Opposing" },
    { title: "", court_name: "Only Court" },
    { title: "", case_number: "CS 1/2026" },
    { title: "", matter_code: "M-ONLY-CODE" },
    // Fully populated row with mapped forum_level + formula-risk values
    {
      title: "=Acme, \"Primary\" Suit",
      matter_code: "COM-2026-01",
      matter_type: "Arbitration",
      practice_area: "Disputes",
      matter_status: "intake",
      client_name: "+Acme Corp",
      opposing_party_name: "Northstar",
      forum_level: "high_court",
      court_name: "Delhi High Court",
      case_number: "CS(COMM) 9/2026",
      next_hearing_on: "2026-09-10",
    },
    // Custom (unmapped) forum_level passes through verbatim
    {
      title: "Custom Forum Matter",
      forum_level: "Special Commercial Bench",
    },
  ]);

  const lines = csv.trimEnd().split("\r\n");
  assert.equal(lines.length, 9); // 1 header + 8 non-blank rows
  assert.equal(lines[0].split(",").length, mod.MATTER_IMPORT_TEMPLATE_HEADERS.length);
  assert.match(lines[1], /^Only Title Suit,,Litigation,Commercial,active,/);
  assert.match(lines[7], /High Court/);
  assert.match(lines[7], /"\'=Acme, ""Primary"" Suit"/);
  assert.match(lines[7], /'\+Acme Corp/);
  assert.match(lines[8], /Special Commercial Bench/);

  const importTpl = mod.buildMatterImportTemplateCsv();
  assert.equal(importTpl.trimEnd().split("\r\n").length, 2);
  assert.match(importTpl, /'\+91 98765 43210/);

  const updateTpl = mod.buildMatterBulkUpdateTemplateCsv();
  assert.equal(
    updateTpl.trimEnd().split(",").length,
    mod.MATTER_BULK_UPDATE_TEMPLATE_HEADERS.length,
  );
});

test("validateMatterLifecycleReason covers length, word count, punctuation-only, max length, and Devanagari", () => {
  assert.match(mod.validateMatterLifecycleReason("") ?? "", /at least 10 characters/);
  assert.match(mod.validateMatterLifecycleReason("short one") ?? "", /at least 10 characters/);
  assert.match(
    mod.validateMatterLifecycleReason("singleverylongword") ?? "",
    /at least two words/,
  );
  assert.match(
    mod.validateMatterLifecycleReason("----------!!!!") ?? "",
    /at least two words/,
  );
  assert.match(
    mod.validateMatterLifecycleReason("word ".repeat(405)) ?? "",
    /2,000 characters or fewer/,
  );
  assert.equal(
    mod.validateMatterLifecycleReason("Final decree passed by High Court"),
    null,
  );
  assert.equal(
    mod.validateMatterLifecycleReason("उच्च न्यायालय द्वारा अंतिम आदेश"),
    null,
  );
});

test("extractImportForumCandidates, buildMatterImportErrorCsv, buildBulkUpdateOperationCsv, and buildCompanyLitigationCsv cover full & null fields", () => {
  const mkRow = (overrides: Partial<MatterImportRowRecord>): MatterImportRowRecord => ({
    id: "r1",
    row_number: 2,
    status: "valid",
    normalized: {},
    errors: [],
    created_matter_id: null,
    ...overrides,
  });

  // Non-array forum_candidates
  assert.deepEqual(mod.extractImportForumCandidates(mkRow({ normalized: {} })), []);
  assert.deepEqual(
    mod.extractImportForumCandidates(mkRow({ normalized: { forum_candidates: "bad" } })),
    [],
  );

  // Mixed invalid/incomplete/valid entries + cap at 10
  const many = Array.from({ length: 12 }, (_, idx) => ({
    forum_catalog_entry_id: `fc-${idx}`,
    name: `Court ${idx}`,
    lineage: `High Court > State ${idx}`,
    state: idx === 0 ? "Delhi" : null,
    district: idx === 0 ? "New Delhi" : undefined,
    city: idx === 0 ? "New Delhi" : "",
  }));
  const extracted = mod.extractImportForumCandidates(
    mkRow({
      normalized: {
        forum_candidates: [
          null,
          "bad",
          [],
          { forum_catalog_entry_id: "x", name: "No Lineage" },
          { forum_catalog_entry_id: "", name: "No ID", lineage: "L" },
          { forum_catalog_entry_id: "y", name: "", lineage: "L" },
          ...many,
        ],
      },
    }),
  );
  assert.equal(extracted.length, 4); // slice(0, 10) includes 6 skipped + 4 valid
  assert.equal(extracted[0].state, "Delhi");
  assert.equal(extracted[1].state, null);

  // buildMatterImportErrorCsv filters invalid, failed, and warning/error-bearing rows
  const errCsv = mod.buildMatterImportErrorCsv([
    mkRow({ row_number: 2, status: "valid", normalized: { matter_code: "M-1", title: "Skip" } }),
    mkRow({
      row_number: 3,
      status: "invalid",
      normalized: { matter_code: "M-2", title: "=Bad Title" },
      errors: ["Bad date"],
    }),
    mkRow({
      row_number: 4,
      status: "failed",
      normalized: { matter_code: 123, title: null },
      errors: [],
    }),
    mkRow({
      row_number: 5,
      status: "valid",
      normalized: { matter_code: "M-5", title: "Warned" },
      errors: ["Soft warning"],
    }),
  ]);
  assert.ok(errCsv.startsWith("\uFEFF"));
  const errLines = errCsv.slice(1).trimEnd().split("\r\n");
  assert.equal(errLines.length, 4); // header + 3 rows
  assert.match(errLines[1], /'=Bad Title/);
  assert.match(errLines[2], /^4,failed,,,$/);
  assert.match(errLines[3], /Soft warning/);

  // buildBulkUpdateOperationCsv with non-null & null matter_code
  const op: MatterBulkUpdateHistoryRecord = {
    id: "op-1",
    filename: "upd.csv",
    format: "csv",
    status: "completed_with_errors",
    total_rows: 2,
    valid_rows: 1,
    changed_rows: 1,
    invalid_rows: 1,
    applied_rows: 1,
    skipped_rows: 0,
    failed_rows: 1,
    rows: [
      {
        row_number: 2,
        matter_code: "MAT-1",
        status: "applied",
        errors: [],
        changed_fields: ["title", "court_name"],
      },
      {
        row_number: 3,
        matter_code: null,
        status: "failed",
        errors: ["Missing matter_code"],
        changed_fields: [],
      },
    ],
    uploader_membership_id: null,
    uploader_name: null,
    uploader_email: null,
    created_at: "2026-12-30T10:00:00Z",
  };
  const opCsv = mod.buildBulkUpdateOperationCsv(op);
  assert.ok(opCsv.startsWith("\uFEFF"));
  assert.match(opCsv, /MAT-1,applied,title; court_name,/);
  assert.match(opCsv, /3,,failed,,Missing matter_code/);

  // buildCompanyLitigationCsv with full record AND minimal/null record
  const fullRec: CompanyLitigationRecord = {
    record_id: "rec-1",
    sources: ["live_ecourts"],
    primary_source: "live_ecourts",
    case_title: "Acme v. Beta",
    cnr_number: "DLHC010012342026",
    case_number: "CS 10/2026",
    case_type: "CS",
    court_name: "Delhi High Court",
    court_code: "DLHC",
    state: "Delhi",
    forum_level: "high_court",
    party_role: "filed_by",
    matched_variants: ["Acme"],
    petitioners: ["Acme Ltd"],
    respondents: ["Beta Corp"],
    status_bucket: "pending",
    current_status: "Listed for arguments",
    current_stage: "Arguments",
    filing_date: "2026-01-10",
    decision_date: "2026-06-01",
    next_hearing_on: "2026-09-01",
    case_year: 2026,
    judge_name: "Hon. Justice Rao",
    advocates: ["Adv. Sharma"],
    acts: ["Contract Act s.73"],
    outcome_label: null,
    workspace_matter_id: null,
    workspace_matter_code: null,
    tracked_case_id: null,
    authority_document_id: null,
    source_label: "Live eCourts",
    source_url: null,
  };
  const nullRec: CompanyLitigationRecord = {
    ...fullRec,
    record_id: "rec-2",
    cnr_number: null,
    case_number: null,
    state: null,
    petitioners: [],
    respondents: [],
    current_status: null,
    current_stage: null,
    filing_date: null,
    decision_date: null,
    next_hearing_on: null,
    judge_name: null,
    advocates: [],
    acts: [],
  };
  const litCsv = mod.buildCompanyLitigationCsv([fullRec, nullRec]);
  assert.match(litCsv, /Listed for arguments/);
  assert.match(litCsv, /Hon\. Justice Rao/);
  assert.match(litCsv, /filed_by,pending,high_court/);
});

// ---------------------------------------------------------------------------
// 2. Native pickSpreadsheetDocument & saveAndOpenExportFile
// ---------------------------------------------------------------------------

test("pickSpreadsheetDocument covers cancel, invalid names/extensions, size limits, Android/iOS cleanup, empty/oversized bytes, and abort", async () => {
  rnMockControls.reset();

  // Canceled and empty-assets picks return null
  rnMockControls.documentPickerResult = { canceled: true, assets: [] };
  assert.equal(await mod.pickSpreadsheetDocument(), null);
  rnMockControls.documentPickerResult = { canceled: false, assets: [] };
  assert.equal(await mod.pickSpreadsheetDocument(), null);

  // Invalid filenames (empty, >255, control chars, slash)
  for (const badName of ["", "a".repeat(252) + ".csv", "bad\x01.csv", "dir/file.csv", "dir\\file.csv"]) {
    rnMockControls.documentPickerResult = {
      canceled: false,
      assets: [{ uri: "file:///tmp/x.csv", name: badName, mimeType: "text/csv", size: 10 }],
    };
    await assert.rejects(() => mod.pickSpreadsheetDocument(), /valid filename/i);
  }

  // Unsupported extension
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: "file:///tmp/doc.pdf", name: "doc.pdf", mimeType: "application/pdf", size: 10 }],
  };
  await assert.rejects(() => mod.pickSpreadsheetDocument(), /Only \.csv and \.xlsx/);

  // Declared size exceeds custom maxBytes
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: "file:///tmp/big.csv", name: "big.csv", mimeType: "text/csv", size: 2048 }],
  };
  await assert.rejects(() => mod.pickSpreadsheetDocument({ maxBytes: 1024 }), /maximum size limit/);

  // Android happy path (.csv) — original file not deleted
  rnMockControls.setPlatformOS("android");
  const androidUri = "content://downloads/matters.csv";
  rnMockControls.seedFile(androidUri, "Matter Title\r\nRow 1\r\n");
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: androidUri, name: "matters.csv", mimeType: "text/csv", size: 20 }],
  };
  const pickedAndroid = await mod.pickSpreadsheetDocument();
  assert.ok(pickedAndroid);
  assert.equal(pickedAndroid.name, "matters.csv");
  assert.equal(pickedAndroid.mimeType, "text/csv");
  assert.ok(rnMockControls.fsFiles.has(androidUri));

  // iOS happy path (.xlsx) — deletes cached copy in finally
  rnMockControls.setPlatformOS("ios");
  const iosUri = "file:///mock-sandbox/Library/Caches/DocumentPicker/update.xlsx";
  rnMockControls.seedFile(iosUri, new Uint8Array([0x50, 0x4b, 0x03, 0x04]));
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: iosUri, name: "update.xlsx", mimeType: XLSX_MIME, size: 4 }],
  };
  const pickedIos = await mod.pickSpreadsheetDocument();
  assert.ok(pickedIos);
  assert.equal(pickedIos.mimeType, XLSX_MIME);
  assert.equal(rnMockControls.fsFiles.has(iosUri), false);

  // iOS cleanup failure in finally is swallowed cleanly
  rnMockControls.seedFile(iosUri, new Uint8Array([1, 2, 3]));
  rnMockControls.fsFailDeleteUris.add(iosUri);
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: iosUri, name: "update.xlsx" }],
  };
  const pickedIosFailDel = await mod.pickSpreadsheetDocument();
  assert.ok(pickedIosFailDel);
  rnMockControls.fsFailDeleteUris.delete(iosUri);

  // Empty file bytes
  const emptyUri = "file:///mock-sandbox/Library/Caches/DocumentPicker/empty.csv";
  rnMockControls.seedFile(emptyUri, new Uint8Array(0));
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: emptyUri, name: "empty.csv" }],
  };
  await assert.rejects(() => mod.pickSpreadsheetDocument(), /empty/);

  // Actual bytes exceed limit when asset.size omitted
  const overUri = "file:///mock-sandbox/Library/Caches/DocumentPicker/over.csv";
  rnMockControls.seedFile(overUri, new Uint8Array(200));
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: overUri, name: "over.csv" }],
  };
  await assert.rejects(
    () => mod.pickSpreadsheetDocument({ maxBytes: 100 }),
    /maximum size limit/,
  );

  // Aborted signal after bytes read
  const abortUri = "file:///mock-sandbox/Library/Caches/DocumentPicker/abort.csv";
  rnMockControls.seedFile(abortUri, "Matter Title\r\nTest\r\n");
  const ac = new AbortController();
  ac.abort();
  rnMockControls.documentPickerResult = {
    canceled: false,
    assets: [{ uri: abortUri, name: "abort.csv" }],
  };
  await assert.rejects(
    () => mod.pickSpreadsheetDocument({ signal: ac.signal }),
    /cancelled/,
  );
});

test("saveAndOpenExportFile previews when supported, falls back to Share for CSV, and rethrows for non-CSV", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");

  // Happy preview path
  const ok = await mod.saveAndOpenExportFile({
    bytes: new TextEncoder().encode("a,b\r\n1,2\r\n"),
    filename: "report.csv",
    mimeType: "text/csv",
  });
  assert.equal(ok.method, "preview");

  // Android preview failure triggers Share fallback for text/csv mime
  rnMockControls.filePreviewFail = true;
  const fallbackByMime = await mod.saveAndOpenExportFile({
    bytes: new TextEncoder().encode("a,b\r\n1,2\r\n"),
    filename: "report.txt",
    mimeType: "text/csv; charset=utf-8",
  });
  assert.equal(fallbackByMime.method, "share");
  assert.equal(rnMockControls.shareCalls.length, 1);

  // Share fallback triggered by .csv extension even with octet-stream mime
  const fallbackByExt = await mod.saveAndOpenExportFile({
    bytes: new TextEncoder().encode("a,b\r\n3,4\r\n"),
    filename: "EXPORT.CSV",
    mimeType: "application/octet-stream",
  });
  assert.equal(fallbackByExt.method, "share");
  assert.equal(rnMockControls.shareCalls.length, 2);

  // Non-CSV (.xlsx) rethrows preview error
  await assert.rejects(
    () =>
      mod.saveAndOpenExportFile({
        bytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04]),
        filename: "template.xlsx",
        mimeType: XLSX_MIME,
      }),
    /No installed app could open this file/,
  );
});

// ---------------------------------------------------------------------------
// 3. MOB-013 Repository: templates, history, preview, commit, cancel, errors
// ---------------------------------------------------------------------------

test("MOB-013 repository handles templates, import history, preview/commit/cancel, error CSV, and all decoder branches", async () => {
  rnMockControls.reset();
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];

  // -- 3a. downloadMatterImportTemplate without requestBytes --
  const repoNoBytes = mod.createMattersBulkLitigantRepository(async () => ({}) as never);
  const localCsv = await repoNoBytes.downloadMatterImportTemplate("csv");
  assert.equal(localCsv.filename, "caseops-matter-import-template.csv");
  assert.equal(localCsv.mimeType, "text/csv");
  assert.ok(localCsv.bytes.byteLength > 0);
  await assert.rejects(
    () => repoNoBytes.downloadMatterImportTemplate("xlsx"),
    /requires an active binary download transport/,
  );

  // -- 3b. downloadMatterImportTemplate & downloadMatterImportErrors with requestBytes modes --
  let bytesMode: "ok" | "ok-no-ct" | "empty" | "throw" = "ok";
  const requestBytes: RequestBytes = async (path) => {
    calls.push({ method: "BYTES", path });
    if (bytesMode === "throw") throw new Error("network down");
    if (bytesMode === "empty") {
      return {
        bytes: new Uint8Array(0),
        contentType: "",
        status: 200,
        contentRange: null,
        cacheControl: null,
      };
    }
    return {
      bytes: new TextEncoder().encode("h1,h2\r\n"),
      contentType: bytesMode === "ok-no-ct" ? "" : path.includes("xlsx") ? XLSX_MIME : "text/csv",
      status: 200,
      contentRange: null,
      cacheControl: null,
    };
  };

  let nextResponse: unknown = {};
  const repo = mod.createMattersBulkLitigantRepository(
    async <T,>(path: string, init?: RequestInit): Promise<T> => {
      calls.push({ method: init?.method ?? "GET", path, body: init?.body });
      if (init?.body instanceof FormData) {
        const part = init.body.get("file") as unknown as {
          name?: string;
          type?: string;
          bytes?: () => Promise<Uint8Array>;
        };
        if (part && typeof part.bytes === "function") {
          const buf = await part.bytes();
          assert.ok(buf.byteLength > 0);
        }
      }
      return nextResponse as T;
    },
    requestBytes,
  );

  // Template with requestBytes: ok, ok-no-ct (fallback mime), empty, throw
  assert.equal((await repo.downloadMatterImportTemplate("csv")).mimeType, "text/csv");
  assert.equal((await repo.downloadMatterImportTemplate("xlsx")).mimeType, XLSX_MIME);
  bytesMode = "ok-no-ct";
  assert.equal((await repo.downloadMatterImportTemplate("xlsx")).mimeType, XLSX_MIME);
  assert.equal((await repo.downloadMatterImportTemplate("csv")).mimeType, "text/csv");
  bytesMode = "empty";
  assert.equal((await repo.downloadMatterImportTemplate("csv")).mimeType, "text/csv");
  await assert.rejects(() => repo.downloadMatterImportTemplate("xlsx"), /binary download transport/);
  bytesMode = "throw";
  assert.equal((await repo.downloadMatterImportTemplate("csv")).mimeType, "text/csv");
  await assert.rejects(() => repo.downloadMatterImportTemplate("xlsx"), /network down/);

  // downloadMatterImportErrors: ok, ok-no-ct, empty (with/without fallback), throw (with/without fallback), no requestBytes
  const sampleErrRows: MatterImportRowRecord[] = [
    {
      id: "e1",
      row_number: 2,
      status: "invalid",
      normalized: { title: "Bad" },
      errors: ["Invalid date"],
      created_matter_id: null,
    },
  ];
  bytesMode = "ok";
  assert.equal((await repo.downloadMatterImportErrors("imp-1")).mimeType, "text/csv");
  bytesMode = "ok-no-ct";
  assert.equal((await repo.downloadMatterImportErrors("imp-1")).mimeType, "text/csv");
  bytesMode = "empty";
  assert.ok((await repo.downloadMatterImportErrors("imp-1", sampleErrRows)).bytes.byteLength > 0);
  await assert.rejects(() => repo.downloadMatterImportErrors("imp-1"), /binary download transport/);
  bytesMode = "throw";
  assert.ok((await repo.downloadMatterImportErrors("imp-1", sampleErrRows)).bytes.byteLength > 0);
  await assert.rejects(() => repo.downloadMatterImportErrors("imp-1"), /network down/);
  assert.ok((await repoNoBytes.downloadMatterImportErrors("imp-1", sampleErrRows)).bytes.byteLength > 0);
  await assert.rejects(() => repoNoBytes.downloadMatterImportErrors("imp-1"), /binary download transport/);

  // -- 3c. getMatterImportHistory: query params & all job/row decoder statuses --
  const allStatuses = [
    "validated",
    "importing",
    "completed",
    "completed_with_errors",
    "cancelled",
    "failed",
    "expired",
    "unknown_status",
  ];
  const allFormats = ["csv", "json", "xlsx", "weird"];
  const allRowStatuses = ["valid", "invalid", "duplicate", "created", "failed", "mystery"];

  // Full payload covering every status/format/row-status branch
  nextResponse = {
    total: 99,
    imports: allStatuses.map((st, idx) => ({
      id: `job-${idx}`,
      company_id: "co-1",
      filename: `batch-${idx}.xlsx`,
      content_type: XLSX_MIME,
      manifest_format: allFormats[idx % allFormats.length],
      file_size_bytes: 512,
      source_sha256: "abc",
      status: st,
      total_rows: 6,
      valid_rows: 2,
      invalid_rows: 1,
      duplicate_rows: 1,
      created_count: 1,
      failed_count: 1,
      conflict_hold_count: 1,
      validation_error_count: 1,
      error_message: idx === 5 ? "boom" : null,
      uploaded_by_membership_id: "mem-1",
      uploaded_by_name: "Priya",
      uploaded_by_email: "priya@example.com",
      created_at: "2026-12-30T10:00:00Z",
      updated_at: "2026-12-30T10:01:00Z",
      expires_at: "2026-12-31T10:00:00Z",
      imported_at: "2026-12-30T10:02:00Z",
      cancelled_at: null,
      rows: allRowStatuses.map((rst, rIdx) => ({
        id: rIdx <= 1 ? undefined : `row-${rIdx}`,
        row_number: rIdx === 1 ? "bad" : rIdx + 2,
        status: rst,
        normalized: rIdx === 0 ? null : { title: `Row ${rIdx}` },
        errors: rIdx === 1 ? ["err1", "", 123] : null,
        created_matter_id: rIdx === 3 ? "mat-3" : null,
      })),
    })),
  };
  const histFull = await repo.getMatterImportHistory({
    q: "  acme  ",
    status: "completed",
    limit: 500, // clamped to 100
  });
  assert.equal(histFull.total, 99);
  assert.equal(histFull.imports.length, 8);
  assert.equal(histFull.imports[7].status, "validated"); // unknown fallback
  assert.equal(histFull.imports[3].manifest_format, "csv"); // unknown format fallback
  assert.equal(histFull.imports[0].rows[0].id, "row-2");
  assert.equal(histFull.imports[0].rows[1].id, "row-0"); // missing row_number fallback
  assert.deepEqual(histFull.imports[0].rows[1].errors, ["err1"]);
  assert.equal(histFull.imports[0].rows[5].status, "invalid");
  assert.ok(calls.at(-1)?.path.includes("q=acme"));
  assert.ok(calls.at(-1)?.path.includes("status=completed"));
  assert.ok(calls.at(-1)?.path.includes("limit=100"));

  // Minimal history payload (missing total, missing optional fields, status === "all", limit < 1)
  nextResponse = {
    imports: [{ id: "job-min" }],
  };
  const histMin = await repo.getMatterImportHistory({ status: "all", limit: 0 });
  assert.equal(histMin.total, 1);
  assert.equal(histMin.imports[0].filename, "matters.csv");
  assert.equal(histMin.imports[0].total_rows, 0);
  assert.equal(calls.at(-1)?.path, "/api/matters/imports/history?limit=1");

  // Default history call with no params & invalid non-object response throws ContractError
  nextResponse = { imports: "not-an-array" };
  const histEmpty = await repo.getMatterImportHistory();
  assert.equal(histEmpty.imports.length, 0);
  assert.equal(calls.at(-1)?.path, "/api/matters/imports/history?limit=50");

  nextResponse = null;
  await assert.rejects(() => repo.getMatterImportHistory(), ContractError);
  nextResponse = [];
  await assert.rejects(() => repo.getMatterImportHistory(), ContractError);

  // -- 3d. previewMatterImport, previewMatterImportCsvText, resolveSpreadsheetBytes & resolveSpreadsheetMime --
  nextResponse = { id: "imp-preview" };

  // Empty bytes / missing uri / uri pointing to empty file
  await assert.rejects(
    () => repo.previewMatterImport({ name: "x.csv", bytes: new Uint8Array(0) }),
    /empty/,
  );
  await assert.rejects(
    () => repo.previewMatterImport({ name: "x.csv", uri: "   " }),
    /Select a CSV or XLSX/,
  );
  const emptyUri = "file:///mock-sandbox/empty-preview.csv";
  rnMockControls.seedFile(emptyUri, new Uint8Array(0));
  await assert.rejects(
    () => repo.previewMatterImport({ name: "x.csv", uri: emptyUri }),
    /empty/,
  );

  // Valid bytes + URI + resolveSpreadsheetMime variants (xlsx, csv, mime-based, fallback octet-stream)
  const seededUri = "file:///mock-sandbox/valid-preview.dat";
  rnMockControls.seedFile(seededUri, "Matter Title\r\nAlpha\r\n");
  await repo.previewMatterImport({ name: "upload.dat", uri: seededUri, mimeType: "text/csv; charset=utf-8" });
  await repo.previewMatterImport({ name: "upload.dat", uri: seededUri, mimeType: XLSX_MIME });
  await repo.previewMatterImport({ name: "upload.dat", uri: seededUri, mimeType: "text/plain" });
  await repo.previewMatterImport({ name: "upload.xlsx", uri: seededUri });
  await repo.previewMatterImportCsvText("Matter Title\r\nQuick\r\n");
  await repo.previewMatterImportCsvText("Matter Title\r\nQuick\r\n", "custom.csv");

  // getMatterImportJob, commitMatterImport, cancelMatterImport + reqStr failure
  const jobRes = await repo.getMatterImportJob("imp/1");
  assert.equal(jobRes.id, "imp-preview");
  assert.equal(calls.at(-1)?.path, "/api/matters/imports/imp%2F1");

  nextResponse = { job: { id: "imp-1", status: "completed" }, created_matter_ids: ["m1", " ", 5] };
  const commitRes = await repo.commitMatterImport("imp-1");
  assert.deepEqual(commitRes.created_matter_ids, ["m1"]);

  nextResponse = { id: "imp-1", status: "cancelled" };
  const cancelRes = await repo.cancelMatterImport("imp-1");
  assert.equal(cancelRes.status, "cancelled");

  nextResponse = { id: "   " };
  await assert.rejects(() => repo.getMatterImportJob("bad"), ContractError);
});

// ---------------------------------------------------------------------------
// 4. MOB-014 Repository: bulk update templates, preview, apply, history, tags, lifecycle
// ---------------------------------------------------------------------------

test("MOB-014 repository handles bulk-update templates, preview/apply/history, tags, and lifecycle transitions", async () => {
  rnMockControls.reset();
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  let bytesMode: "ok" | "ok-no-ct" | "empty" | "throw" = "ok";

  const requestBytes: RequestBytes = async (path) => {
    calls.push({ method: "BYTES", path });
    if (bytesMode === "throw") throw new Error("download failed");
    if (bytesMode === "empty") {
      return { bytes: new Uint8Array(0), contentType: "", status: 200, contentRange: null, cacheControl: null };
    }
    return {
      bytes: new TextEncoder().encode("Matter Title,Matter Code\r\n"),
      contentType: bytesMode === "ok-no-ct" ? "" : path.includes("xlsx") ? XLSX_MIME : "text/csv",
      status: 200,
      contentRange: null,
      cacheControl: null,
    };
  };

  let nextResponse: unknown = {};
  const repo = mod.createMattersBulkLitigantRepository(
    async <T,>(path: string, init?: RequestInit): Promise<T> => {
      calls.push({ method: init?.method ?? "GET", path, body: init?.body });
      if (init?.body instanceof FormData) {
        const part = init.body.get("file") as unknown as { bytes?: () => Promise<Uint8Array> };
        if (part && typeof part.bytes === "function") await part.bytes();
      }
      return nextResponse as T;
    },
    requestBytes,
  );
  const repoNoBytes = mod.createMattersBulkLitigantRepository(async () => ({}) as never);

  // Templates with & without requestBytes
  assert.equal((await repo.downloadMatterBulkUpdateTemplate("csv")).mimeType, "text/csv");
  assert.equal((await repo.downloadMatterBulkUpdateTemplate("xlsx")).mimeType, XLSX_MIME);
  bytesMode = "ok-no-ct";
  assert.equal((await repo.downloadMatterBulkUpdateTemplate("xlsx")).mimeType, XLSX_MIME);
  bytesMode = "empty";
  assert.equal((await repo.downloadMatterBulkUpdateTemplate("csv")).mimeType, "text/csv");
  await assert.rejects(() => repo.downloadMatterBulkUpdateTemplate("xlsx"), /binary download transport/);
  bytesMode = "throw";
  assert.equal((await repo.downloadMatterBulkUpdateTemplate("csv")).mimeType, "text/csv");
  await assert.rejects(() => repo.downloadMatterBulkUpdateTemplate("xlsx"), /download failed/);
  assert.equal((await repoNoBytes.downloadMatterBulkUpdateTemplate("csv")).mimeType, "text/csv");
  await assert.rejects(() => repoNoBytes.downloadMatterBulkUpdateTemplate("xlsx"), /binary download transport/);

  // previewMatterBulkUpdate: full payload covering all row statuses & prototype-pollution guard
  const sampleBytes = new TextEncoder().encode("Matter Code,Matter Title\r\nMAT-1,New\r\n");
  const pollutedChanges = JSON.parse(
    '{"__proto__":{"old":"a","new":"b"},"constructor":{"old":"a","new":"b"},"prototype":{"old":"a","new":"b"},"ignored":"not-obj","title":{"old":"Old","new":"New"},"notes":{}}',
  );
  nextResponse = {
    preview_token: "tok-1",
    headers: ["Matter Code", "Matter Title"],
    summary: {
      total_rows: 7,
      matched_rows: 6,
      changed_rows: 2,
      unchanged_rows: 2,
      invalid_rows: 1,
    },
    rows: ["valid", "invalid", "unchanged", "changed", "applied", "failed", "weird"].map(
      (st, idx) => ({
        row_number: idx === 0 ? "bad" : idx + 2,
        matter_id: idx === 0 ? null : `m-${idx}`,
        matter_code: idx === 0 ? null : `MAT-${idx}`,
        status: st,
        errors: idx === 1 ? ["Err"] : [],
        changes: idx === 3 ? pollutedChanges : null,
        expected_updated_at: idx === 3 ? "2026-12-30T10:00:00Z" : null,
      }),
    ),
  };
  const prev = await repo.previewMatterBulkUpdate({ name: "upd.csv", bytes: sampleBytes });
  assert.equal(prev.preview_token, "tok-1");
  assert.equal(prev.summary.changed_rows, 2);
  assert.equal(prev.rows[0].row_number, 0);
  assert.equal(prev.rows[6].status, "invalid");
  assert.deepEqual(prev.rows[3].changes.title, { old: "Old", new: "New" });
  assert.deepEqual(prev.rows[3].changes.notes, { old: null, new: null });
  assert.equal(Object.hasOwn(prev.rows[3].changes, "constructor"), false);
  assert.equal(Object.hasOwn(prev.rows[3].changes, "prototype"), false);
  assert.equal(Object.hasOwn(prev.rows[3].changes, "ignored"), false);

  // Minimal preview payload (omitted summary & rows)
  nextResponse = { preview_token: "tok-min" };
  const prevMin = await repo.previewMatterBulkUpdate({ name: "upd.xlsx", bytes: sampleBytes });
  assert.equal(prevMin.summary.total_rows, 0);
  assert.equal(prevMin.rows.length, 0);

  // applyMatterBulkUpdate: blank token -> ContractError; full & minimal responses
  await assert.rejects(
    () => repo.applyMatterBulkUpdate({ name: "upd.csv", bytes: sampleBytes }, "   "),
    ContractError,
  );
  nextResponse = {
    preview_token: "tok-1",
    total_rows: 2,
    valid_rows: 2,
    applied_rows: 1,
    skipped_rows: 1,
    failed_rows: 0,
    rows: [{ row_number: 2, status: "applied" }],
    operation_id: "op-1",
  };
  const applied = await repo.applyMatterBulkUpdate({ name: "upd.csv", bytes: sampleBytes }, "tok-1");
  assert.equal(applied.operation_id, "op-1");
  assert.equal(applied.applied_rows, 1);

  nextResponse = { operation_id: "op-min" };
  const appliedMin = await repo.applyMatterBulkUpdate({ name: "upd.csv", bytes: sampleBytes }, "tok-fallback");
  assert.equal(appliedMin.preview_token, "tok-fallback");
  assert.equal(appliedMin.total_rows, 0);

  // getMatterBulkUpdateHistory: full (all statuses/formats/row-statuses) & minimal
  nextResponse = {
    total: 4,
    operations: ["completed", "completed_with_errors", "stale", "other"].map((st, idx) => ({
      id: `op-${idx}`,
      filename: idx === 0 ? undefined : `file-${idx}.csv`,
      format: idx % 2 === 0 ? "csv" : "xlsx",
      status: st,
      total_rows: 5,
      valid_rows: 4,
      changed_rows: 3,
      invalid_rows: 1,
      applied_rows: 2,
      skipped_rows: 1,
      failed_rows: 1,
      rows: ["invalid", "unchanged", "applied", "failed", "redacted", "other"].map((rst, rIdx) => ({
        row_number: rIdx === 0 ? undefined : rIdx + 2,
        matter_code: rIdx === 0 ? null : `M-${rIdx}`,
        status: rst,
        errors: rIdx === 0 ? ["e"] : [],
        changed_fields: rIdx === 2 ? ["title"] : [],
      })),
      uploader_membership_id: "mem-1",
      uploader_name: "Asha",
      uploader_email: "asha@example.com",
      created_at: "2026-12-30T09:00:00Z",
    })),
  };
  const updHist = await repo.getMatterBulkUpdateHistory(999);
  assert.equal(updHist.total, 4);
  assert.equal(updHist.operations[0].filename, "matters-update.xlsx");
  assert.equal(updHist.operations[3].status, "completed");
  assert.equal(updHist.operations[0].rows[0].row_number, 0);
  assert.equal(updHist.operations[0].rows[5].status, "unchanged");
  assert.equal(calls.at(-1)?.path, "/api/matters/bulk-update/history?limit=100");

  nextResponse = { operations: [{ id: "op-min" }] };
  const updHistMin = await repo.getMatterBulkUpdateHistory();
  assert.equal(updHistMin.total, 1);
  assert.equal(updHistMin.operations[0].format, "xlsx");
  assert.equal(updHistMin.operations[0].total_rows, 0);
  assert.equal(calls.at(-1)?.path, "/api/matters/bulk-update/history?limit=50");

  // listMatterTags: full + minimal
  nextResponse = {
    tags: [
      {
        id: "t-1",
        company_id: "co-1",
        name: "Urgent",
        slug: "urgent",
        color_key: "red",
        created_at: "2026-12-30T08:00:00Z",
      },
      { id: "t-2", name: "Minimal" },
    ],
  };
  const tags = await repo.listMatterTags();
  assert.equal(tags.length, 2);
  assert.equal(tags[0].color_key, "red");
  assert.equal(tags[1].company_id, "");
  assert.equal(tags[1].slug, "");
  assert.equal(tags[1].color_key, null);

  // bulkAssignMatterTag: empty throws ContractError, full & minimal succeed
  await assert.rejects(() => repo.bulkAssignMatterTag([], "t-1"), ContractError);
  nextResponse = { assigned_count: 3, skipped_count: 1 };
  assert.deepEqual(await repo.bulkAssignMatterTag(["m-1", "m-2"], "t-1"), {
    assigned_count: 3,
    skipped_count: 1,
  });
  nextResponse = {};
  assert.deepEqual(await repo.bulkAssignMatterTag(["m-1"], "t-1"), {
    assigned_count: 0,
    skipped_count: 0,
  });

  // transitionMatterLifecycleStatus: rejects invalid reason before HTTP, normalizes valid reason
  const callsBefore = calls.length;
  await assert.rejects(
    () =>
      repo.transitionMatterLifecycleStatus("m-1", {
        to_status: "disposed",
        expected_from_status: "active",
        expected_updated_at: "2026-12-30T08:00:00Z",
        reason: "short",
      }),
    /at least 10 characters/,
  );
  assert.equal(calls.length, callsBefore);

  nextResponse = { id: "m-1", status: "disposed" };
  const transitioned = await repo.transitionMatterLifecycleStatus("m/1", {
    to_status: "disposed",
    expected_from_status: "active",
    expected_updated_at: "2026-12-30T08:00:00Z",
    reason: "  Settled   out   of court  ",
  });
  assert.equal(transitioned.status, "disposed");
  assert.equal(calls.at(-1)?.path, "/api/matters/m%2F1/lifecycle/status");
  assert.equal(JSON.parse(String(calls.at(-1)?.body)).reason, "Settled out of court");
});

// ---------------------------------------------------------------------------
// 5. MOB-015 Repository: searchCompanyLitigation & exportCompanyLitigationCsv
// ---------------------------------------------------------------------------

test("MOB-015 repository handles litigation search normalization, all decoder enums/fallbacks, and CSV export modes", async () => {
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  let mode: "return" | "throw" = "return";
  let nextResponse: unknown = {};

  const repo = mod.createMattersBulkLitigantRepository(async <T,>(path: string, init?: RequestInit): Promise<T> => {
    calls.push({ method: init?.method ?? "GET", path, body: init?.body });
    if (mode === "throw") throw new Error("server export failed");
    return nextResponse as T;
  });

  // Short company name fails validation
  await assert.rejects(
    () => repo.searchCompanyLitigation({ company_name: " A " }),
    ContractError,
  );

  // Full request payload (all filters, aliases trimmed/filtered/capped at 5, booleans false)
  // and full response covering every source_kind, forum_level, party_role, status_bucket, live_ecourts_status, facet fallback
  const liveStatuses = [
    "live",
    "cached",
    "disabled",
    "unconfigured",
    "blocked_by_policy",
    "unavailable",
    "skipped",
    "mystery",
  ];
  for (const liveSt of liveStatuses) {
    nextResponse = {
      company_name: "Acme Holdings",
      searched_variants: ["Acme Holdings", "Acme"],
      page: 2,
      page_size: 10,
      total_pages: 4,
      has_next_page: true,
      summary: {
        total_records_returned: 5,
        total_filtered_records: 5,
        live_ecourts_total_hits: 3,
        live_ecourts_has_next_page: true,
        live_ecourts_served_from_cache: true,
        live_ecourts_status: liveSt,
        live_ecourts_message: "Cached snapshot",
        filed_against_count: 2,
        filed_by_count: 1,
        both_roles_count: 1,
        mentioned_count: 1,
        pending_count: 3,
        disposed_count: 2,
        workspace_tracked_count: 1,
        source_counts: JSON.parse(
          '{"__proto__":1,"constructor":2,"prototype":3,"live_ecourts":3,"bad":"NaN"}',
        ),
      },
      facets: {
        by_forum: [
          { key: "high_court", label: "High Court", count: 3 },
          { key: "tribunal", count: 2 },
          {},
        ],
        by_status: [],
        by_party_role: [],
        by_state: [],
        by_court: [],
        by_year: [],
      },
      results: [
        {
          record_id: "r-1",
          sources: [
            "live_ecourts",
            "judgments_corpus",
            "official_cause_list",
            "workspace_matter",
            "tracked_case",
            "unknown_src",
          ],
          primary_source: "judgments_corpus",
          case_title: "Acme v. Union",
          forum_level: "supreme_court",
          party_role: "filed_against",
          status_bucket: "pending",
          court_name: "Supreme Court of India",
          source_label: "Judgments",
        },
        {
          record_id: "r-2",
          sources: ["live_ecourts"],
          primary_source: "live_ecourts",
          forum_level: "high_court",
          party_role: "filed_by",
          status_bucket: "disposed",
        },
        {
          record_id: "r-3",
          sources: ["official_cause_list"],
          primary_source: "official_cause_list",
          forum_level: "lower_court",
          party_role: "both",
          status_bucket: "unknown",
        },
        {
          record_id: "r-4",
          sources: ["tracked_case"],
          primary_source: "tracked_case",
          forum_level: "tribunal",
          party_role: "mentioned",
          status_bucket: "weird",
        },
        {
          record_id: "r-5",
          sources: [],
          primary_source: "unknown",
          forum_level: "unknown",
          party_role: "unknown",
        },
      ],
      generated_at: "2026-12-30T11:00:00Z",
    };

    const res = await repo.searchCompanyLitigation({
      company_name: "  Acme Holdings  ",
      aliases: [" A ", "Acme 1", "Acme 2", "Acme 3", "Acme 4", "Acme 5", "Acme 6"],
      party_role: "filed_against",
      status: "pending",
      forum_level: "high_court",
      state: " Delhi ",
      court_name: " Delhi High Court ",
      case_type: " CS ",
      year_from: 2020,
      year_to: 2026,
      advocate_name: " Rao ",
      judge_name: " Sharma ",
      act_section: " s.138 ",
      include_live_ecourts: false,
      include_judgments_corpus: false,
      include_official_cause_lists: false,
      include_workspace: false,
      page: 2,
      page_size: 10,
    });
    assert.equal(res.summary.live_ecourts_status, liveSt === "mystery" ? "skipped" : liveSt);
    assert.equal(res.summary.source_counts.live_ecourts, 3);
    assert.equal(Object.hasOwn(res.summary.source_counts, "constructor"), false);
    assert.equal(res.facets.by_forum[1].label, "tribunal");
    assert.equal(res.facets.by_forum[2].key, "");
    assert.equal(res.results[0].sources[5], "workspace_matter");
    assert.equal(res.results[4].case_title, "Untitled proceeding");
    assert.equal(res.results[4].court_name, "Court");
    assert.equal(res.results[4].forum_level, "high_court");
    assert.equal(res.results[4].party_role, "mentioned");
    assert.equal(res.results[4].status_bucket, "unknown");
    assert.equal(res.results[4].source_label, "Court record");
  }

  const sentBody = JSON.parse(String(calls.at(-1)?.body));
  assert.deepEqual(sentBody.aliases, ["Acme 1", "Acme 2", "Acme 3", "Acme 4", "Acme 5"]);
  assert.equal(sentBody.state, "Delhi");
  assert.equal(sentBody.include_live_ecourts, false);

  // Minimal search request + completely minimal response (missing summary/facets/results)
  nextResponse = {};
  const minRes = await repo.searchCompanyLitigation({ company_name: "Minimal Corp" });
  assert.equal(minRes.company_name, "");
  assert.equal(minRes.page, 1);
  assert.equal(minRes.page_size, 25);
  assert.equal(minRes.total_pages, 1);
  assert.equal(minRes.has_next_page, false);
  assert.equal(minRes.summary.live_ecourts_status, "skipped");
  assert.equal(minRes.results.length, 0);

  const fallbackRecord: CompanyLitigationRecord = {
    record_id: "fb-1",
    sources: ["workspace_matter"],
    primary_source: "workspace_matter",
    case_title: "Fallback Case",
    cnr_number: null,
    case_number: null,
    case_type: null,
    court_name: "Court",
    court_code: null,
    state: null,
    forum_level: "high_court",
    party_role: "mentioned",
    matched_variants: [],
    petitioners: [],
    respondents: [],
    status_bucket: "unknown",
    current_status: null,
    current_stage: null,
    filing_date: null,
    decision_date: null,
    next_hearing_on: null,
    case_year: null,
    judge_name: null,
    advocates: [],
    acts: [],
    outcome_label: null,
    workspace_matter_id: null,
    workspace_matter_code: null,
    tracked_case_id: null,
    authority_document_id: null,
    source_label: "Workspace",
    source_url: null,
  };

  // exportCompanyLitigationCsv: Uint8Array, string, { csv }, empty/{}/throw with & without fallback + non-ASCII slug
  nextResponse = new TextEncoder().encode("Case Title\r\nRow 1\r\n");
  const expBytes = await repo.exportCompanyLitigationCsv({ company_name: "Acme Corp!" });
  assert.equal(expBytes.filename, "litigation-acme-corp.csv");
  assert.ok(expBytes.bytes.byteLength > 0);

  nextResponse = "Case Title\r\nString Row\r\n";
  const expStr = await repo.exportCompanyLitigationCsv({ company_name: "अदालत" }); // non-latin -> fallback slug
  assert.equal(expStr.filename, "litigation-litigant.csv");
  assert.match(new TextDecoder().decode(expStr.bytes), /String Row/);

  nextResponse = { csv: "Case Title\r\nObj Row\r\n" };
  const expObj = await repo.exportCompanyLitigationCsv({ company_name: "Acme" });
  assert.match(new TextDecoder().decode(expObj.bytes), /Obj Row/);

  // Empty/unusable response falls back to fallbackRecords, or throws without fallback
  nextResponse = new Uint8Array(0);
  const expFb1 = await repo.exportCompanyLitigationCsv({ company_name: "Acme" }, [fallbackRecord]);
  assert.match(new TextDecoder().decode(expFb1.bytes), /Fallback Case/);
  nextResponse = { csv: "   " };
  await assert.rejects(
    () => repo.exportCompanyLitigationCsv({ company_name: "Acme" }),
    /Could not export litigation CSV/,
  );

  // Transport error falls back to fallbackRecords, or rethrows without fallback
  mode = "throw";
  const expFb2 = await repo.exportCompanyLitigationCsv({ company_name: "Acme" }, [fallbackRecord]);
  assert.match(new TextDecoder().decode(expFb2.bytes), /Fallback Case/);
  await assert.rejects(
    () => repo.exportCompanyLitigationCsv({ company_name: "Acme" }),
    /server export failed/,
  );
});
