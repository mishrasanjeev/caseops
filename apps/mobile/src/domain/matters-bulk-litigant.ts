import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { Platform, Share } from "react-native";
import { ContractError } from "./contracts.ts";
import type { AuthorizedRequest } from "./repository.ts";
import { multipartFilename } from "../files/api.ts";
import { acquireDocumentPickerLease } from "../files/picker-lease.ts";
import { openPrivateExportFile } from "../files/private-export.ts";
import type { RequestBytes } from "../viewer/contracts.ts";

export const MAX_SPREADSHEET_UPLOAD_BYTES = 5 * 1024 * 1024;
export const MAX_EXPORT_DOWNLOAD_BYTES = 10 * 1024 * 1024;

const CSV_MIME = "text/csv";
const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export const MATTER_IMPORT_TEMPLATE_HEADERS = [
  "Matter Title",
  "Matter Code",
  "Matter Type",
  "Practice Area",
  "Matter Status",
  "Matter Description",
  "Client Name",
  "Client Code",
  "Client Contact Number",
  "Client Email",
  "Opposing Party Name",
  "Opposing Counsel",
  "Forum",
  "Court",
  "Court Forum Number",
  "Item Number",
  "Judge Name",
  "Case Number",
  "Filing Number",
  "Filing Date",
  "Next Hearing Date",
  "Matter Owner",
  "Assigned Team",
  "Responsible Lawyer",
  "Temporary E-Case Number",
  "CNR Number",
  "Claim Amount",
  "Claim Currency",
  "Claim Notes",
  "Tags",
] as const;

const MATTER_IMPORT_TEMPLATE_SAMPLE_ROW = [
  "Acme recovery proceedings",
  "COM-2026-001",
  "Litigation",
  "Commercial",
  "active",
  "Recovery of unpaid invoices under the supply agreement.",
  "Acme Industries",
  "CLI-001",
  "+91 98765 43210",
  "legal@acme.example",
  "Northstar Supplies",
  "Rao Chambers",
  "High Court",
  "Delhi High Court",
  "COURT-FORUM-123/2026",
  "",
  "",
  "CS(COMM) 123/2026",
  "FILING-123/2026",
  "2026-07-17",
  "",
  "",
  "",
  "",
  "",
  "",
  "12,50,000.50",
  "INR",
  "Principal with interest to the date of filing.",
  "Commercial, Arbitration",
] as const;

export const MATTER_BULK_UPDATE_TEMPLATE_HEADERS = [
  "Matter Title",
  "Matter Code",
  "Matter Type",
  "Practice Area",
  "Matter Description",
  "Client Name",
  "Client Code",
  "Client Contact Number",
  "Client Email",
  "Opposing Party Name",
  "Opposing Counsel",
  "Forum",
  "Court",
  "Court Forum Number",
  "Case Number",
  "Filing Number",
  "Filing Date",
  "Matter Owner",
  "Assigned Team",
  "Responsible Lawyer",
  "Temporary E-Case Number",
  "CNR Number",
  "Next Hearing Date",
  "Claim Amount",
  "Claim Currency",
  "Claim Notes",
  "Tags",
] as const;

// --- Pure CSV & Validation Helpers ---

/** RFC-4180 cell serializer with formula-injection neutralization. */
export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const trimmedStart = raw.replace(/^[\u0009\u0020]+/, "");
  const isFormulaRisk =
    raw.length > 0 &&
    (/^[=+\-@\t\r]/.test(raw) || /^[=+\-@]/.test(trimmedStart));
  const safe = isFormulaRisk ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

export type BulkMatterQuickRowInput = {
  title: string;
  matter_code?: string;
  matter_type?: string;
  practice_area?: string;
  matter_status?: string;
  client_name?: string;
  opposing_party_name?: string;
  forum_level?: string;
  court_name?: string;
  case_number?: string;
  next_hearing_on?: string;
};

const FORUM_DISPLAY_FOR_CSV: Record<string, string> = {
  supreme_court: "Supreme Court",
  high_court: "High Court",
  lower_court: "District & Lower Court",
  tribunal: "Tribunal",
  arbitration: "Arbitration",
  advisory: "Advisory",
};

/**
 * Serializes mobile Quick Multi-Row Builder rows into canonical CaseOps import
 * CSV headers so the exact backend validation, duplicate-detection, and
 * conflict-hold pipeline evaluates every row.
 */
export function buildBulkMatterCreateCsv(
  rows: readonly BulkMatterQuickRowInput[],
): string {
  const headerLine = MATTER_IMPORT_TEMPLATE_HEADERS.map(escapeCsvCell).join(",");
  const dataLines: string[] = [];
  for (const row of rows) {
    const title = (row.title ?? "").trim();
    const client = (row.client_name ?? "").trim();
    const opposing = (row.opposing_party_name ?? "").trim();
    const court = (row.court_name ?? "").trim();
    const caseNo = (row.case_number ?? "").trim();
    const code = (row.matter_code ?? "").trim();
    const nextHearing = (row.next_hearing_on ?? "").trim();
    if (!title && !client && !opposing && !court && !caseNo && !code) {
      continue;
    }
    const rawForum = (row.forum_level ?? "").trim();
    const forumText =
      Object.hasOwn(FORUM_DISPLAY_FOR_CSV, rawForum)
        ? FORUM_DISPLAY_FOR_CSV[rawForum]
        : rawForum;
    const matterType = (row.matter_type ?? "").trim() || "Litigation";
    const practiceArea = (row.practice_area ?? "").trim() || "Commercial";
    const matterStatus = (row.matter_status ?? "").trim() || "active";

    const cells: string[] = [
      title,
      code,
      matterType,
      practiceArea,
      matterStatus,
      "", // Matter Description
      client,
      "", // Client Code
      "", // Client Contact Number
      "", // Client Email
      opposing,
      "", // Opposing Counsel
      forumText,
      court,
      "", // Court Forum Number
      "", // Item Number
      "", // Judge Name
      caseNo,
      "", // Filing Number
      "", // Filing Date
      nextHearing,
      "", // Matter Owner
      "", // Assigned Team
      "", // Responsible Lawyer
      "", // Temporary E-Case Number
      "", // CNR Number
      "", // Claim Amount
      "", // Claim Currency
      "", // Claim Notes
      "", // Tags
    ];
    dataLines.push(cells.map(escapeCsvCell).join(","));
  }
  return [headerLine, ...dataLines].join("\r\n") + "\r\n";
}

export function buildMatterImportTemplateCsv(): string {
  return (
    [
      MATTER_IMPORT_TEMPLATE_HEADERS.map(escapeCsvCell).join(","),
      MATTER_IMPORT_TEMPLATE_SAMPLE_ROW.map(escapeCsvCell).join(","),
    ].join("\r\n") + "\r\n"
  );
}

export function buildMatterBulkUpdateTemplateCsv(): string {
  return `${MATTER_BULK_UPDATE_TEMPLATE_HEADERS.map(escapeCsvCell).join(",")}\r\n`;
}

export function validateMatterLifecycleReason(reason: string): string | null {
  const normalized = reason.trim().replace(/\s+/g, " ");
  if (normalized.length < 10) {
    return "Enter a reason of at least 10 characters and 2 words.";
  }
  const words = normalized.match(/[A-Za-z0-9\u0900-\u097F]+/g) ?? [];
  if (words.length < 2) {
    return "Reason must include at least two words.";
  }
  if (normalized.length > 2000) {
    return "Reason must be 2,000 characters or fewer.";
  }
  return null;
}

// --- Shared JSON Decoders ---

function jsonInit(method: string, body: unknown, signal?: AbortSignal): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  };
}

function asObj(v: unknown, label: string): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) {
    throw new ContractError(label);
  }
  return v as Record<string, unknown>;
}

function optObj(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  return v as Record<string, unknown>;
}

function asArr<T>(v: unknown, map: (item: unknown) => T, max = 1000): T[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, max).map(map);
}

function optStr(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}

function reqStr(v: unknown, label: string): string {
  if (typeof v !== "string" || !v.trim()) throw new ContractError(label);
  return v;
}

function optNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function asBool(v: unknown, fallback = false): boolean {
  return typeof v === "boolean" ? v : fallback;
}

function asStrArr(v: unknown, max = 200): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v.slice(0, max)) {
    if (typeof item === "string" && item.trim()) out.push(item.trim());
  }
  return out;
}

// --- MOB-013 Types: Bulk Matter Creation ---

export type MatterImportJobStatus =
  | "validated"
  | "importing"
  | "completed"
  | "completed_with_errors"
  | "cancelled"
  | "failed"
  | "expired";

export type MatterImportRowStatus =
  | "valid"
  | "invalid"
  | "duplicate"
  | "created"
  | "failed";

export type MatterImportForumCandidate = {
  forum_catalog_entry_id: string;
  name: string;
  state: string | null;
  district: string | null;
  city: string | null;
  lineage: string;
};

export type MatterImportRowRecord = {
  id: string;
  row_number: number;
  status: MatterImportRowStatus;
  normalized: Record<string, unknown>;
  errors: string[];
  created_matter_id: string | null;
};

export type MatterImportJob = {
  id: string;
  company_id: string;
  filename: string;
  content_type: string | null;
  manifest_format: "csv" | "json" | "xlsx";
  file_size_bytes: number;
  source_sha256: string;
  status: MatterImportJobStatus;
  total_rows: number;
  valid_rows: number;
  invalid_rows: number;
  duplicate_rows: number;
  created_count: number;
  failed_count: number;
  conflict_hold_count: number;
  validation_error_count: number;
  error_message: string | null;
  uploaded_by_membership_id: string | null;
  uploaded_by_name: string | null;
  uploaded_by_email: string | null;
  created_at: string;
  updated_at: string;
  expires_at: string;
  imported_at: string | null;
  cancelled_at: string | null;
  rows: MatterImportRowRecord[];
};

export type MatterImportCommitResult = {
  job: MatterImportJob;
  created_matter_ids: string[];
};

export type MatterImportHistoryResponse = {
  imports: MatterImportJob[];
  total: number;
};

export function extractImportForumCandidates(
  row: MatterImportRowRecord,
): MatterImportForumCandidate[] {
  const raw = row.normalized.forum_candidates;
  if (!Array.isArray(raw)) return [];
  const out: MatterImportForumCandidate[] = [];
  for (const item of raw.slice(0, 10)) {
    const o = optObj(item);
    if (!o) continue;
    const id = optStr(o.forum_catalog_entry_id);
    const name = optStr(o.name);
    const lineage = optStr(o.lineage);
    if (!id || !name || !lineage) continue;
    out.push({
      forum_catalog_entry_id: id,
      name,
      state: optStr(o.state),
      district: optStr(o.district),
      city: optStr(o.city),
      lineage,
    });
  }
  return out;
}

export function buildMatterImportErrorCsv(
  rows: readonly MatterImportRowRecord[],
): string {
  const header = ["Row", "Status", "Matter Code", "Matter Title", "Errors"]
    .map(escapeCsvCell)
    .join(",");
  const lines = rows
    .filter((r) => r.status === "invalid" || r.status === "failed" || r.errors.length > 0)
    .map((r) =>
      [
        String(r.row_number),
        r.status,
        typeof r.normalized.matter_code === "string" ? r.normalized.matter_code : "",
        typeof r.normalized.title === "string" ? r.normalized.title : "",
        r.errors.join("; "),
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  return `\uFEFF${[header, ...lines].join("\r\n")}\r\n`;
}

// --- MOB-014 Types: Bulk Matter Update & Tags ---

export type MatterBulkUpdateRowStatus =
  | "valid"
  | "invalid"
  | "unchanged"
  | "changed"
  | "applied"
  | "failed";

export type MatterBulkUpdateFieldChange = {
  old: unknown;
  new: unknown;
};

export type MatterBulkUpdateRow = {
  row_number: number;
  matter_id: string | null;
  matter_code: string | null;
  status: MatterBulkUpdateRowStatus;
  errors: string[];
  changes: Record<string, MatterBulkUpdateFieldChange>;
  expected_updated_at: string | null;
};

export type MatterBulkUpdateSummary = {
  total_rows: number;
  matched_rows: number;
  changed_rows: number;
  unchanged_rows: number;
  invalid_rows: number;
};

export type MatterBulkUpdatePreview = {
  preview_token: string;
  headers: string[];
  summary: MatterBulkUpdateSummary;
  rows: MatterBulkUpdateRow[];
};

export type MatterBulkUpdateApplyResult = {
  preview_token: string;
  total_rows: number;
  valid_rows: number;
  applied_rows: number;
  skipped_rows: number;
  failed_rows: number;
  rows: MatterBulkUpdateRow[];
  operation_id: string;
};

export type MatterBulkUpdateHistoryRow = {
  row_number: number;
  matter_code: string | null;
  status: "invalid" | "unchanged" | "applied" | "failed" | "redacted";
  errors: string[];
  changed_fields: string[];
};

export type MatterBulkUpdateHistoryRecord = {
  id: string;
  filename: string;
  format: "csv" | "xlsx";
  status: "completed" | "completed_with_errors" | "stale";
  total_rows: number;
  valid_rows: number;
  changed_rows: number;
  invalid_rows: number;
  applied_rows: number;
  skipped_rows: number;
  failed_rows: number;
  rows: MatterBulkUpdateHistoryRow[];
  uploader_membership_id: string | null;
  uploader_name: string | null;
  uploader_email: string | null;
  created_at: string;
};

export type MatterBulkUpdateHistoryResponse = {
  operations: MatterBulkUpdateHistoryRecord[];
  total: number;
};

export type MatterTagRecord = {
  id: string;
  company_id: string;
  name: string;
  slug: string;
  color_key: string | null;
  created_at: string;
};

export type MatterBulkTagAssignResult = {
  assigned_count: number;
  skipped_count: number;
};

export function buildBulkUpdateOperationCsv(
  operation: MatterBulkUpdateHistoryRecord,
): string {
  const rows = [
    ["Row", "Matter Code", "Status", "Changed Fields", "Errors"],
    ...operation.rows.map((row) => [
      String(row.row_number),
      row.matter_code ?? "",
      row.status,
      row.changed_fields.join("; "),
      row.errors.join("; "),
    ]),
  ];
  return `\uFEFF${rows.map((row) => row.map(escapeCsvCell).join(",")).join("\r\n")}\r\n`;
}

// --- MOB-015 Types: Litigant Lookup ---

export type CompanyLitigationRoleFilter =
  | "all"
  | "filed_against"
  | "filed_by"
  | "both"
  | "mentioned";

export type CompanyLitigationStatusFilter = "all" | "pending" | "disposed";

export type CompanyLitigationForumFilter =
  | "all"
  | "supreme_court"
  | "high_court"
  | "lower_court"
  | "tribunal";

export type CompanyLitigationSourceKind =
  | "live_ecourts"
  | "judgments_corpus"
  | "official_cause_list"
  | "workspace_matter"
  | "tracked_case";

export type CompanyLitigationSearchRequest = {
  company_name: string;
  aliases?: string[];
  party_role?: CompanyLitigationRoleFilter;
  status?: CompanyLitigationStatusFilter;
  forum_level?: CompanyLitigationForumFilter;
  state?: string | null;
  court_name?: string | null;
  case_type?: string | null;
  year_from?: number | null;
  year_to?: number | null;
  advocate_name?: string | null;
  judge_name?: string | null;
  act_section?: string | null;
  include_live_ecourts?: boolean;
  include_judgments_corpus?: boolean;
  include_official_cause_lists?: boolean;
  include_workspace?: boolean;
  page?: number;
  page_size?: number;
};

export type CompanyLitigationFacetItem = {
  key: string;
  label: string;
  count: number;
};

export type CompanyLitigationFacets = {
  by_forum: CompanyLitigationFacetItem[];
  by_status: CompanyLitigationFacetItem[];
  by_party_role: CompanyLitigationFacetItem[];
  by_state: CompanyLitigationFacetItem[];
  by_court: CompanyLitigationFacetItem[];
  by_year: CompanyLitigationFacetItem[];
};

export type CompanyLitigationLiveStatus =
  | "live"
  | "cached"
  | "disabled"
  | "unconfigured"
  | "blocked_by_policy"
  | "unavailable"
  | "skipped";

export type CompanyLitigationSummary = {
  total_records_returned: number;
  total_filtered_records: number;
  live_ecourts_total_hits: number;
  live_ecourts_has_next_page: boolean;
  live_ecourts_served_from_cache: boolean;
  live_ecourts_status: CompanyLitigationLiveStatus;
  live_ecourts_message: string | null;
  filed_against_count: number;
  filed_by_count: number;
  both_roles_count: number;
  mentioned_count: number;
  pending_count: number;
  disposed_count: number;
  workspace_tracked_count: number;
  source_counts: Record<string, number>;
};

export type CompanyLitigationRecord = {
  record_id: string;
  sources: CompanyLitigationSourceKind[];
  primary_source: CompanyLitigationSourceKind;
  case_title: string;
  cnr_number: string | null;
  case_number: string | null;
  case_type: string | null;
  court_name: string;
  court_code: string | null;
  state: string | null;
  forum_level: "supreme_court" | "high_court" | "lower_court" | "tribunal";
  party_role: "filed_against" | "filed_by" | "both" | "mentioned";
  matched_variants: string[];
  petitioners: string[];
  respondents: string[];
  status_bucket: "pending" | "disposed" | "unknown";
  current_status: string | null;
  current_stage: string | null;
  filing_date: string | null;
  decision_date: string | null;
  next_hearing_on: string | null;
  case_year: number | null;
  judge_name: string | null;
  advocates: string[];
  acts: string[];
  outcome_label: string | null;
  workspace_matter_id: string | null;
  workspace_matter_code: string | null;
  tracked_case_id: string | null;
  authority_document_id: string | null;
  source_label: string;
  source_url: string | null;
};

export type CompanyLitigationSearchResponse = {
  company_name: string;
  searched_variants: string[];
  page: number;
  page_size: number;
  total_pages: number;
  has_next_page: boolean;
  summary: CompanyLitigationSummary;
  facets: CompanyLitigationFacets;
  results: CompanyLitigationRecord[];
  generated_at: string;
};

export function buildCompanyLitigationCsv(
  records: readonly CompanyLitigationRecord[],
): string {
  const header = [
    "Case Title",
    "Role",
    "Status",
    "Forum",
    "Court",
    "State",
    "Case Number",
    "CNR Number",
    "Petitioners",
    "Respondents",
    "Filing Date",
    "Next Hearing",
    "Decision Date",
    "Judge",
    "Stage",
    "Advocates",
    "Acts / Sections",
    "Source",
  ];
  const lines = records.map((r) => [
    r.case_title,
    r.party_role,
    r.current_status ?? r.status_bucket,
    r.forum_level,
    r.court_name,
    r.state ?? "",
    r.case_number ?? "",
    r.cnr_number ?? "",
    r.petitioners.join("; "),
    r.respondents.join("; "),
    r.filing_date ?? "",
    r.next_hearing_on ?? "",
    r.decision_date ?? "",
    r.judge_name ?? "",
    r.current_stage ?? "",
    r.advocates.join("; "),
    r.acts.join("; "),
    r.source_label,
  ]);
  return (
    `\uFEFF${[header, ...lines]
      .map((cols) => cols.map(escapeCsvCell).join(","))
      .join("\r\n")}\r\n`
  );
}

// --- Native Spreadsheet Picker & Export Open Helpers ---

export type SpreadsheetUploadInput = {
  uri?: string;
  name: string;
  mimeType?: string;
  bytes?: Uint8Array;
};

export type PickedSpreadsheetFile = {
  uri: string;
  name: string;
  mimeType: string;
  size: number;
  bytes: Uint8Array;
};

export type DownloadedExportFile = {
  bytes: Uint8Array;
  filename: string;
  mimeType: string;
};

function resolveSpreadsheetMime(filename: string, rawMime?: string | null): string {
  const lowerName = filename.trim().toLowerCase();
  if (lowerName.endsWith(".xlsx")) return XLSX_MIME;
  if (lowerName.endsWith(".csv")) return CSV_MIME;
  const cleanedMime = rawMime?.split(";", 1)[0].trim().toLowerCase();
  if (cleanedMime === XLSX_MIME || cleanedMime === CSV_MIME) return cleanedMime;
  return "application/octet-stream";
}

export async function pickSpreadsheetDocument(options?: {
  maxBytes?: number;
  signal?: AbortSignal;
}): Promise<PickedSpreadsheetFile | null> {
  const limit = Math.min(
    MAX_SPREADSHEET_UPLOAD_BYTES,
    options?.maxBytes ?? MAX_SPREADSHEET_UPLOAD_BYTES,
  );
  let releaseLease: (() => void) | null = null;
  let pickedUriToCleanup: string | null = null;
  try {
    releaseLease = acquireDocumentPickerLease();
    const result = await DocumentPicker.getDocumentAsync({
      type: [
        CSV_MIME,
        "text/comma-separated-values",
        "application/csv",
        XLSX_MIME,
        "application/vnd.ms-excel",
      ],
      multiple: false,
      copyToCacheDirectory: Platform.OS === "ios",
      base64: false,
    });
    if (result.canceled || !result.assets || result.assets.length === 0) {
      return null;
    }
    const asset = result.assets[0];
    const trimmedName = (asset.name || "").trim();
    if (
      !trimmedName ||
      trimmedName.length > 255 ||
      /[\x00-\x1f\x7f/\\]/.test(trimmedName)
    ) {
      throw new Error(
        "Choose a CSV or XLSX file with a valid filename (maximum 255 characters).",
      );
    }
    const lowerName = trimmedName.toLowerCase();
    if (!lowerName.endsWith(".csv") && !lowerName.endsWith(".xlsx")) {
      throw new Error("Only .csv and .xlsx spreadsheet files are supported.");
    }
    if (typeof asset.size === "number" && asset.size > limit) {
      throw new Error(
        `File exceeds the ${(limit / (1024 * 1024)).toFixed(0)} MiB maximum size limit.`,
      );
    }
    if (Platform.OS === "ios") {
      pickedUriToCleanup = asset.uri;
    }
    const fileHandle = new File(asset.uri);
    const bytes = await fileHandle.bytes();
    if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
      throw new Error("The selected spreadsheet file is empty.");
    }
    if (bytes.byteLength > limit) {
      bytes.fill(0);
      throw new Error(
        `File exceeds the ${(limit / (1024 * 1024)).toFixed(0)} MiB maximum size limit.`,
      );
    }
    if (options?.signal?.aborted) {
      bytes.fill(0);
      throw new Error("File selection was cancelled.");
    }
    return {
      uri: asset.uri,
      name: trimmedName,
      mimeType: resolveSpreadsheetMime(trimmedName, asset.mimeType),
      size: bytes.byteLength,
      bytes,
    };
  } finally {
    releaseLease?.();
    if (pickedUriToCleanup) {
      try {
        const tmp = new File(pickedUriToCleanup);
        if (tmp.exists) tmp.delete();
      } catch {
        // Best-effort cleanup of iOS picker cache copy.
      }
    }
  }
}

export async function saveAndOpenExportFile(
  file: DownloadedExportFile,
): Promise<{ filename: string; method: "preview" | "share" }> {
  try {
    return await openPrivateExportFile({
      bytes: file.bytes,
      filename: file.filename,
      mimeType: file.mimeType,
      title: file.filename,
    });
  } catch (err) {
    // Graceful text-CSV share fallback when a device lacks a spreadsheet viewer.
    if (file.mimeType.startsWith("text/csv") || file.filename.toLowerCase().endsWith(".csv")) {
      const text = new TextDecoder("utf-8").decode(file.bytes);
      await Share.share({ title: file.filename, message: text });
      return { filename: file.filename, method: "share" };
    }
    throw err;
  }
}

// --- Decoders ---

function decodeMatterImportRow(raw: unknown): MatterImportRowRecord {
  const r = asObj(raw, "matter import row");
  const rawStatus = optStr(r.status);
  const status: MatterImportRowStatus =
    rawStatus === "valid" ||
    rawStatus === "invalid" ||
    rawStatus === "duplicate" ||
    rawStatus === "created" ||
    rawStatus === "failed"
      ? rawStatus
      : "invalid";
  const normalized = optObj(r.normalized) ?? {};
  return {
    id: optStr(r.id) ?? `row-${optNum(r.row_number) ?? 0}`,
    row_number: optNum(r.row_number) ?? 0,
    status,
    normalized,
    errors: asStrArr(r.errors, 50),
    created_matter_id: optStr(r.created_matter_id),
  };
}

function decodeMatterImportJob(raw: unknown): MatterImportJob {
  const r = asObj(raw, "matter import job");
  const rawStatus = optStr(r.status);
  const status: MatterImportJobStatus =
    rawStatus === "validated" ||
    rawStatus === "importing" ||
    rawStatus === "completed" ||
    rawStatus === "completed_with_errors" ||
    rawStatus === "cancelled" ||
    rawStatus === "failed" ||
    rawStatus === "expired"
      ? rawStatus
      : "validated";
  const rawFormat = optStr(r.manifest_format);
  const manifest_format: "csv" | "json" | "xlsx" =
    rawFormat === "xlsx" || rawFormat === "json" ? rawFormat : "csv";
  return {
    id: reqStr(r.id, "import job id"),
    company_id: optStr(r.company_id) ?? "",
    filename: optStr(r.filename) ?? "matters.csv",
    content_type: optStr(r.content_type),
    manifest_format,
    file_size_bytes: optNum(r.file_size_bytes) ?? 0,
    source_sha256: optStr(r.source_sha256) ?? "",
    status,
    total_rows: optNum(r.total_rows) ?? 0,
    valid_rows: optNum(r.valid_rows) ?? 0,
    invalid_rows: optNum(r.invalid_rows) ?? 0,
    duplicate_rows: optNum(r.duplicate_rows) ?? 0,
    created_count: optNum(r.created_count) ?? 0,
    failed_count: optNum(r.failed_count) ?? 0,
    conflict_hold_count: optNum(r.conflict_hold_count) ?? 0,
    validation_error_count: optNum(r.validation_error_count) ?? 0,
    error_message: optStr(r.error_message),
    uploaded_by_membership_id: optStr(r.uploaded_by_membership_id),
    uploaded_by_name: optStr(r.uploaded_by_name),
    uploaded_by_email: optStr(r.uploaded_by_email),
    created_at: optStr(r.created_at) ?? "",
    updated_at: optStr(r.updated_at) ?? "",
    expires_at: optStr(r.expires_at) ?? "",
    imported_at: optStr(r.imported_at),
    cancelled_at: optStr(r.cancelled_at),
    rows: asArr(r.rows, decodeMatterImportRow, 1000),
  };
}

function decodeBulkUpdateRow(raw: unknown): MatterBulkUpdateRow {
  const r = asObj(raw, "bulk update row");
  const rawStatus = optStr(r.status);
  const status: MatterBulkUpdateRowStatus =
    rawStatus === "valid" ||
    rawStatus === "invalid" ||
    rawStatus === "unchanged" ||
    rawStatus === "changed" ||
    rawStatus === "applied" ||
    rawStatus === "failed"
      ? rawStatus
      : "invalid";
  const changesObj = optObj(r.changes);
  const changes: Record<string, MatterBulkUpdateFieldChange> = {};
  if (changesObj) {
    for (const [key, val] of Object.entries(changesObj)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") {
        continue;
      }
      const changeRow = optObj(val);
      if (changeRow) {
        changes[key] = { old: changeRow.old ?? null, new: changeRow.new ?? null };
      }
    }
  }
  return {
    row_number: optNum(r.row_number) ?? 0,
    matter_id: optStr(r.matter_id),
    matter_code: optStr(r.matter_code),
    status,
    errors: asStrArr(r.errors, 50),
    changes,
    expected_updated_at: optStr(r.expected_updated_at),
  };
}

function decodeBulkUpdateHistoryRecord(raw: unknown): MatterBulkUpdateHistoryRecord {
  const r = asObj(raw, "bulk update history record");
  const rawStatus = optStr(r.status);
  const status: MatterBulkUpdateHistoryRecord["status"] =
    rawStatus === "completed" ||
    rawStatus === "completed_with_errors" ||
    rawStatus === "stale"
      ? rawStatus
      : "completed";
  return {
    id: reqStr(r.id, "operation id"),
    filename: optStr(r.filename) ?? "matters-update.xlsx",
    format: r.format === "csv" ? "csv" : "xlsx",
    status,
    total_rows: optNum(r.total_rows) ?? 0,
    valid_rows: optNum(r.valid_rows) ?? 0,
    changed_rows: optNum(r.changed_rows) ?? 0,
    invalid_rows: optNum(r.invalid_rows) ?? 0,
    applied_rows: optNum(r.applied_rows) ?? 0,
    skipped_rows: optNum(r.skipped_rows) ?? 0,
    failed_rows: optNum(r.failed_rows) ?? 0,
    rows: asArr(r.rows, (item) => {
      const ro = asObj(item, "bulk update history row");
      const st = optStr(ro.status);
      const rowStatus: MatterBulkUpdateHistoryRow["status"] =
        st === "invalid" ||
        st === "unchanged" ||
        st === "applied" ||
        st === "failed" ||
        st === "redacted"
          ? st
          : "unchanged";
      return {
        row_number: optNum(ro.row_number) ?? 0,
        matter_code: optStr(ro.matter_code),
        status: rowStatus,
        errors: asStrArr(ro.errors, 50),
        changed_fields: asStrArr(ro.changed_fields, 50),
      };
    }),
    uploader_membership_id: optStr(r.uploader_membership_id),
    uploader_name: optStr(r.uploader_name),
    uploader_email: optStr(r.uploader_email),
    created_at: optStr(r.created_at) ?? "",
  };
}

function decodeFacetItems(raw: unknown): CompanyLitigationFacetItem[] {
  return asArr(raw, (item) => {
    const o = asObj(item, "facet");
    return {
      key: optStr(o.key) ?? "",
      label: optStr(o.label) ?? optStr(o.key) ?? "",
      count: optNum(o.count) ?? 0,
    };
  });
}

function decodeSourceKind(raw: unknown): CompanyLitigationSourceKind {
  if (
    raw === "live_ecourts" ||
    raw === "judgments_corpus" ||
    raw === "official_cause_list" ||
    raw === "workspace_matter" ||
    raw === "tracked_case"
  ) {
    return raw;
  }
  return "workspace_matter";
}

function decodeLitigationRecord(raw: unknown): CompanyLitigationRecord {
  const r = asObj(raw, "company litigation record");
  const rawForum = optStr(r.forum_level);
  const forum_level: CompanyLitigationRecord["forum_level"] =
    rawForum === "supreme_court" ||
    rawForum === "high_court" ||
    rawForum === "lower_court" ||
    rawForum === "tribunal"
      ? rawForum
      : "high_court";
  const rawRole = optStr(r.party_role);
  const party_role: CompanyLitigationRecord["party_role"] =
    rawRole === "filed_against" ||
    rawRole === "filed_by" ||
    rawRole === "both" ||
    rawRole === "mentioned"
      ? rawRole
      : "mentioned";
  const rawBucket = optStr(r.status_bucket);
  const status_bucket: CompanyLitigationRecord["status_bucket"] =
    rawBucket === "pending" || rawBucket === "disposed" ? rawBucket : "unknown";
  return {
    record_id: reqStr(r.record_id, "record_id"),
    sources: asArr(r.sources, decodeSourceKind, 20),
    primary_source: decodeSourceKind(r.primary_source),
    case_title: optStr(r.case_title) ?? "Untitled proceeding",
    cnr_number: optStr(r.cnr_number),
    case_number: optStr(r.case_number),
    case_type: optStr(r.case_type),
    court_name: optStr(r.court_name) ?? "Court",
    court_code: optStr(r.court_code),
    state: optStr(r.state),
    forum_level,
    party_role,
    matched_variants: asStrArr(r.matched_variants, 30),
    petitioners: asStrArr(r.petitioners, 50),
    respondents: asStrArr(r.respondents, 50),
    status_bucket,
    current_status: optStr(r.current_status),
    current_stage: optStr(r.current_stage),
    filing_date: optStr(r.filing_date),
    decision_date: optStr(r.decision_date),
    next_hearing_on: optStr(r.next_hearing_on),
    case_year: optNum(r.case_year),
    judge_name: optStr(r.judge_name),
    advocates: asStrArr(r.advocates, 50),
    acts: asStrArr(r.acts, 50),
    outcome_label: optStr(r.outcome_label),
    workspace_matter_id: optStr(r.workspace_matter_id),
    workspace_matter_code: optStr(r.workspace_matter_code),
    tracked_case_id: optStr(r.tracked_case_id),
    authority_document_id: optStr(r.authority_document_id),
    source_label: optStr(r.source_label) ?? "Court record",
    source_url: optStr(r.source_url),
  };
}

function decodeCompanyLitigationSearch(raw: unknown): CompanyLitigationSearchResponse {
  const r = asObj(raw, "company litigation search");
  const sum = optObj(r.summary) ?? {};
  const fac = optObj(r.facets) ?? {};
  const rawLive = optStr(sum.live_ecourts_status);
  const live_ecourts_status: CompanyLitigationLiveStatus =
    rawLive === "live" ||
    rawLive === "cached" ||
    rawLive === "disabled" ||
    rawLive === "unconfigured" ||
    rawLive === "blocked_by_policy" ||
    rawLive === "unavailable" ||
    rawLive === "skipped"
      ? rawLive
      : "skipped";
  const sourceCounts: Record<string, number> = {};
  const rawSourceCounts = optObj(sum.source_counts);
  if (rawSourceCounts) {
    for (const [k, v] of Object.entries(rawSourceCounts)) {
      if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
      if (typeof v === "number" && Number.isFinite(v)) sourceCounts[k] = v;
    }
  }
  return {
    company_name: optStr(r.company_name) ?? "",
    searched_variants: asStrArr(r.searched_variants, 50),
    page: optNum(r.page) ?? 1,
    page_size: optNum(r.page_size) ?? 25,
    total_pages: optNum(r.total_pages) ?? 1,
    has_next_page: asBool(r.has_next_page, false),
    summary: {
      total_records_returned: optNum(sum.total_records_returned) ?? 0,
      total_filtered_records: optNum(sum.total_filtered_records) ?? 0,
      live_ecourts_total_hits: optNum(sum.live_ecourts_total_hits) ?? 0,
      live_ecourts_has_next_page: asBool(sum.live_ecourts_has_next_page, false),
      live_ecourts_served_from_cache: asBool(sum.live_ecourts_served_from_cache, false),
      live_ecourts_status,
      live_ecourts_message: optStr(sum.live_ecourts_message),
      filed_against_count: optNum(sum.filed_against_count) ?? 0,
      filed_by_count: optNum(sum.filed_by_count) ?? 0,
      both_roles_count: optNum(sum.both_roles_count) ?? 0,
      mentioned_count: optNum(sum.mentioned_count) ?? 0,
      pending_count: optNum(sum.pending_count) ?? 0,
      disposed_count: optNum(sum.disposed_count) ?? 0,
      workspace_tracked_count: optNum(sum.workspace_tracked_count) ?? 0,
      source_counts: sourceCounts,
    },
    facets: {
      by_forum: decodeFacetItems(fac.by_forum),
      by_status: decodeFacetItems(fac.by_status),
      by_party_role: decodeFacetItems(fac.by_party_role),
      by_state: decodeFacetItems(fac.by_state),
      by_court: decodeFacetItems(fac.by_court),
      by_year: decodeFacetItems(fac.by_year),
    },
    results: asArr(r.results, decodeLitigationRecord, 500),
    generated_at: optStr(r.generated_at) ?? "",
  };
}

async function resolveSpreadsheetBytes(file: SpreadsheetUploadInput): Promise<Uint8Array> {
  if (file.bytes instanceof Uint8Array) {
    if (file.bytes.byteLength === 0) {
      throw new Error("The selected spreadsheet file is empty.");
    }
    return new Uint8Array(file.bytes);
  }
  if (!file.uri?.trim()) {
    throw new Error("Select a CSV or XLSX spreadsheet file before continuing.");
  }
  const bytes = await new File(file.uri).bytes();
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
    throw new Error("The selected spreadsheet file is empty.");
  }
  return new Uint8Array(bytes);
}

function normalizeLitigationRequest(
  payload: CompanyLitigationSearchRequest,
): CompanyLitigationSearchRequest {
  const companyName = payload.company_name.trim();
  if (companyName.length < 2) {
    throw new ContractError("company name");
  }
  return {
    company_name: companyName,
    aliases: (payload.aliases ?? [])
      .map((a) => a.trim())
      .filter((a) => a.length >= 2)
      .slice(0, 5),
    party_role: payload.party_role ?? "all",
    status: payload.status ?? "all",
    forum_level: payload.forum_level ?? "all",
    state: payload.state?.trim() || null,
    court_name: payload.court_name?.trim() || null,
    case_type: payload.case_type?.trim() || null,
    year_from: payload.year_from ?? null,
    year_to: payload.year_to ?? null,
    advocate_name: payload.advocate_name?.trim() || null,
    judge_name: payload.judge_name?.trim() || null,
    act_section: payload.act_section?.trim() || null,
    include_live_ecourts: payload.include_live_ecourts ?? true,
    include_judgments_corpus: payload.include_judgments_corpus ?? true,
    include_official_cause_lists: payload.include_official_cause_lists ?? true,
    include_workspace: payload.include_workspace ?? true,
    page: payload.page ?? 1,
    page_size: payload.page_size ?? 25,
  };
}

// --- Repository Factory ---

export function createMattersBulkLitigantRepository(
  request: AuthorizedRequest,
  requestBytes?: RequestBytes,
) {
  const get = (path: string, signal?: AbortSignal) =>
    request<unknown>(path, { signal });

  return {
    // --- MOB-013: Bulk Matter Creation ---

    async downloadMatterImportTemplate(
      format: "csv" | "xlsx",
      signal?: AbortSignal,
    ): Promise<DownloadedExportFile> {
      const filename = `caseops-matter-import-template.${format}`;
      const mimeType = format === "xlsx" ? XLSX_MIME : CSV_MIME;
      if (requestBytes) {
        try {
          const res = await requestBytes(
            `/api/matters/imports/template?format=${format}`,
            { maxBytes: MAX_EXPORT_DOWNLOAD_BYTES, signal },
          );
          if (res.bytes.byteLength > 0) {
            return {
              bytes: res.bytes,
              filename,
              mimeType: res.contentType || mimeType,
            };
          }
        } catch (err) {
          if (format !== "csv") throw err;
        }
      }
      if (format === "csv") {
        return {
          bytes: new TextEncoder().encode(buildMatterImportTemplateCsv()),
          filename,
          mimeType: CSV_MIME,
        };
      }
      throw new Error(
        "XLSX template download requires an active binary download transport. Try the CSV template instead.",
      );
    },

    async getMatterImportHistory(
      params?: { q?: string; status?: string; limit?: number },
      signal?: AbortSignal,
    ): Promise<MatterImportHistoryResponse> {
      const qs = new URLSearchParams();
      if (params?.q?.trim()) qs.set("q", params.q.trim());
      if (params?.status && params.status !== "all") qs.set("status", params.status);
      qs.set("limit", String(Math.max(1, Math.min(100, params?.limit ?? 50))));
      const raw = asObj(
        await get(`/api/matters/imports/history?${qs}`, signal),
        "matter import history",
      );
      const imports = asArr(raw.imports, decodeMatterImportJob, 100);
      return {
        imports,
        total: optNum(raw.total) ?? imports.length,
      };
    },

    async previewMatterImport(
      file: SpreadsheetUploadInput,
      signal?: AbortSignal,
    ): Promise<MatterImportJob> {
      const snapshot = await resolveSpreadsheetBytes(file);
      const body = new FormData();
      const part = {
        name: multipartFilename(file.name),
        type: resolveSpreadsheetMime(file.name, file.mimeType),
        bytes: async () => snapshot,
      };
      body.append("file", part as unknown as Blob);
      try {
        return decodeMatterImportJob(
          await request<unknown>("/api/matters/imports/preview", {
            method: "POST",
            body,
            signal,
          }),
        );
      } finally {
        snapshot.fill(0);
      }
    },

    async previewMatterImportCsvText(
      csvText: string,
      filename = "quick-bulk-matters.csv",
      signal?: AbortSignal,
    ): Promise<MatterImportJob> {
      const bytes = new TextEncoder().encode(csvText);
      return this.previewMatterImport(
        { name: filename, mimeType: CSV_MIME, bytes },
        signal,
      );
    },

    async getMatterImportJob(
      jobId: string,
      signal?: AbortSignal,
    ): Promise<MatterImportJob> {
      return decodeMatterImportJob(
        await get(`/api/matters/imports/${encodeURIComponent(jobId)}`, signal),
      );
    },

    async commitMatterImport(jobId: string): Promise<MatterImportCommitResult> {
      const raw = asObj(
        await request<unknown>(
          `/api/matters/imports/${encodeURIComponent(jobId)}/commit`,
          { method: "POST", timeoutMs: 90_000 },
        ),
        "matter import commit",
      );
      return {
        job: decodeMatterImportJob(raw.job),
        created_matter_ids: asStrArr(raw.created_matter_ids, 1000),
      };
    },

    async cancelMatterImport(jobId: string): Promise<MatterImportJob> {
      return decodeMatterImportJob(
        await request<unknown>(
          `/api/matters/imports/${encodeURIComponent(jobId)}/cancel`,
          { method: "POST" },
        ),
      );
    },

    async downloadMatterImportErrors(
      jobId: string,
      fallbackRows?: readonly MatterImportRowRecord[],
      signal?: AbortSignal,
    ): Promise<DownloadedExportFile> {
      const filename = `matter-import-errors-${jobId}.csv`;
      if (requestBytes) {
        try {
          const res = await requestBytes(
            `/api/matters/imports/${encodeURIComponent(jobId)}/errors`,
            { maxBytes: MAX_EXPORT_DOWNLOAD_BYTES, signal },
          );
          if (res.bytes.byteLength > 0) {
            return {
              bytes: res.bytes,
              filename,
              mimeType: res.contentType || CSV_MIME,
            };
          }
        } catch (err) {
          if (!fallbackRows) throw err;
        }
      }
      if (fallbackRows) {
        return {
          bytes: new TextEncoder().encode(buildMatterImportErrorCsv(fallbackRows)),
          filename,
          mimeType: CSV_MIME,
        };
      }
      throw new Error("Error CSV download requires an active binary download transport.");
    },

    // --- MOB-014: Bulk Matter Update & Tags ---

    async downloadMatterBulkUpdateTemplate(
      format: "csv" | "xlsx",
      signal?: AbortSignal,
    ): Promise<DownloadedExportFile> {
      const filename = `matter-bulk-update-template.${format}`;
      const mimeType = format === "xlsx" ? XLSX_MIME : CSV_MIME;
      if (requestBytes) {
        try {
          const res = await requestBytes(
            `/api/matters/bulk-update/template?format=${format}`,
            { maxBytes: MAX_EXPORT_DOWNLOAD_BYTES, signal },
          );
          if (res.bytes.byteLength > 0) {
            return {
              bytes: res.bytes,
              filename,
              mimeType: res.contentType || mimeType,
            };
          }
        } catch (err) {
          if (format !== "csv") throw err;
        }
      }
      if (format === "csv") {
        return {
          bytes: new TextEncoder().encode(buildMatterBulkUpdateTemplateCsv()),
          filename,
          mimeType: CSV_MIME,
        };
      }
      throw new Error(
        "XLSX template download requires an active binary download transport. Try the CSV template instead.",
      );
    },

    async previewMatterBulkUpdate(
      file: SpreadsheetUploadInput,
      signal?: AbortSignal,
    ): Promise<MatterBulkUpdatePreview> {
      const snapshot = await resolveSpreadsheetBytes(file);
      const body = new FormData();
      const part = {
        name: multipartFilename(file.name),
        type: resolveSpreadsheetMime(file.name, file.mimeType),
        bytes: async () => snapshot,
      };
      body.append("file", part as unknown as Blob);
      try {
        const raw = asObj(
          await request<unknown>("/api/matters/bulk-update/preview", {
            method: "POST",
            body,
            signal,
          }),
          "matter bulk update preview",
        );
        const sum = optObj(raw.summary) ?? {};
        return {
          preview_token: reqStr(raw.preview_token, "preview token"),
          headers: asStrArr(raw.headers, 100),
          summary: {
            total_rows: optNum(sum.total_rows) ?? 0,
            matched_rows: optNum(sum.matched_rows) ?? 0,
            changed_rows: optNum(sum.changed_rows) ?? 0,
            unchanged_rows: optNum(sum.unchanged_rows) ?? 0,
            invalid_rows: optNum(sum.invalid_rows) ?? 0,
          },
          rows: asArr(raw.rows, decodeBulkUpdateRow, 1000),
        };
      } finally {
        snapshot.fill(0);
      }
    },

    async applyMatterBulkUpdate(
      file: SpreadsheetUploadInput,
      previewToken: string,
      signal?: AbortSignal,
    ): Promise<MatterBulkUpdateApplyResult> {
      if (!previewToken.trim()) {
        throw new ContractError("preview token");
      }
      const snapshot = await resolveSpreadsheetBytes(file);
      const body = new FormData();
      const part = {
        name: multipartFilename(file.name),
        type: resolveSpreadsheetMime(file.name, file.mimeType),
        bytes: async () => snapshot,
      };
      body.append("preview_token", previewToken.trim());
      body.append("file", part as unknown as Blob);
      try {
        const raw = asObj(
          await request<unknown>("/api/matters/bulk-update/apply", {
            method: "POST",
            body,
            signal,
            timeoutMs: 90_000,
          }),
          "matter bulk update apply",
        );
        return {
          preview_token: optStr(raw.preview_token) ?? previewToken,
          total_rows: optNum(raw.total_rows) ?? 0,
          valid_rows: optNum(raw.valid_rows) ?? 0,
          applied_rows: optNum(raw.applied_rows) ?? 0,
          skipped_rows: optNum(raw.skipped_rows) ?? 0,
          failed_rows: optNum(raw.failed_rows) ?? 0,
          rows: asArr(raw.rows, decodeBulkUpdateRow, 1000),
          operation_id: reqStr(raw.operation_id, "operation id"),
        };
      } finally {
        snapshot.fill(0);
      }
    },

    async getMatterBulkUpdateHistory(
      limit = 50,
      signal?: AbortSignal,
    ): Promise<MatterBulkUpdateHistoryResponse> {
      const bounded = Math.max(1, Math.min(100, Math.round(limit)));
      const raw = asObj(
        await get(`/api/matters/bulk-update/history?limit=${bounded}`, signal),
        "matter bulk update history",
      );
      const operations = asArr(raw.operations, decodeBulkUpdateHistoryRecord, 100);
      return {
        operations,
        total: optNum(raw.total) ?? operations.length,
      };
    },

    async listMatterTags(signal?: AbortSignal): Promise<MatterTagRecord[]> {
      const raw = asObj(await get("/api/matter-tags/", signal), "matter tags");
      return asArr(raw.tags, (item) => {
        const o = asObj(item, "matter tag");
        return {
          id: reqStr(o.id, "tag id"),
          company_id: optStr(o.company_id) ?? "",
          name: reqStr(o.name, "tag name"),
          slug: optStr(o.slug) ?? "",
          color_key: optStr(o.color_key),
          created_at: optStr(o.created_at) ?? "",
        };
      });
    },

    async bulkAssignMatterTag(
      matterIds: readonly string[],
      tagId: string,
    ): Promise<MatterBulkTagAssignResult> {
      if (matterIds.length === 0) {
        throw new ContractError("matter selection");
      }
      const raw = asObj(
        await request<unknown>(
          "/api/matters/bulk-tags",
          jsonInit("POST", {
            matter_ids: [...matterIds],
            tag_id: tagId,
            source: "bulk",
          }),
        ),
        "bulk tag assign",
      );
      return {
        assigned_count: optNum(raw.assigned_count) ?? 0,
        skipped_count: optNum(raw.skipped_count) ?? 0,
      };
    },

    async transitionMatterLifecycleStatus(
      matterId: string,
      payload: {
        to_status: "disposed" | "intake";
        expected_from_status: "intake" | "active" | "on_hold" | "disposed";
        expected_updated_at: string;
        reason: string;
      },
    ) {
      const reasonErr = validateMatterLifecycleReason(payload.reason);
      if (reasonErr) throw new Error(reasonErr);
      return asObj(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/lifecycle/status`,
          jsonInit("PATCH", {
            to_status: payload.to_status,
            expected_from_status: payload.expected_from_status,
            expected_updated_at: payload.expected_updated_at,
            reason: payload.reason.trim().replace(/\s+/g, " "),
          }),
        ),
        "matter lifecycle transition",
      );
    },

    // --- MOB-015: Litigant Lookup ---

    async searchCompanyLitigation(
      payload: CompanyLitigationSearchRequest,
      signal?: AbortSignal,
    ): Promise<CompanyLitigationSearchResponse> {
      const normalized = normalizeLitigationRequest(payload);
      return decodeCompanyLitigationSearch(
        await request<unknown>("/api/case-tracking/company-search", {
          ...jsonInit("POST", normalized),
          signal,
          timeoutMs: 60_000,
        }),
      );
    },

    async exportCompanyLitigationCsv(
      payload: CompanyLitigationSearchRequest,
      fallbackRecords?: readonly CompanyLitigationRecord[],
      signal?: AbortSignal,
    ): Promise<DownloadedExportFile> {
      const normalized = normalizeLitigationRequest({ ...payload, page: 1, page_size: 50 });
      const slug =
        normalized.company_name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 48) || "litigant";
      const filename = `litigation-${slug}.csv`;
      try {
        const res = await request<unknown>("/api/case-tracking/company-search/export-csv", {
          ...jsonInit("POST", normalized),
          signal,
          timeoutMs: 60_000,
        });
        if (res instanceof Uint8Array && res.byteLength > 0) {
          return { bytes: res, filename, mimeType: CSV_MIME };
        }
        if (typeof res === "string" && res.trim()) {
          return {
            bytes: new TextEncoder().encode(res),
            filename,
            mimeType: CSV_MIME,
          };
        }
        const obj = optObj(res);
        if (obj && typeof obj.csv === "string" && obj.csv.trim()) {
          return {
            bytes: new TextEncoder().encode(obj.csv),
            filename,
            mimeType: CSV_MIME,
          };
        }
      } catch (err) {
        if (!fallbackRecords) throw err;
      }
      if (fallbackRecords) {
        return {
          bytes: new TextEncoder().encode(buildCompanyLitigationCsv(fallbackRecords)),
          filename,
          mimeType: CSV_MIME,
        };
      }
      throw new Error("Could not export litigation CSV.");
    },
  };
}

export type MattersBulkLitigantRepository = ReturnType<
  typeof createMattersBulkLitigantRepository
>;
