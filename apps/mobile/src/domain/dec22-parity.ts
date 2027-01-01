import { ContractError, dateOnly } from "./contracts.ts";
import type { AuthorizedRequest } from "./repository.ts";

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

function asArr<T>(v: unknown, map: (item: unknown) => T, max = 500): T[] {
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

function asStringMap(v: unknown): Record<string, string | null> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, string | null> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    out[k] = typeof val === "string" ? val : null;
  }
  return out;
}

function asBoolMap(v: unknown): Record<string, boolean> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, boolean> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    out[k] = Boolean(val);
  }
  return out;
}

// --- Shared Dec 21-22 Validators & Helpers ---

export const INTERNAL_ASSISTANT_PROMPT_FRAGMENT =
  "search verified legal sources or narrow the workspace scope";

const RAW_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function filterAssistantSuggestions(suggestions: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of suggestions) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (lower.includes(INTERNAL_ASSISTANT_PROMPT_FRAGMENT)) continue;
    if (RAW_UUID_RE.test(trimmed)) continue;
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(trimmed);
  }
  return out;
}

export function validateVcMeetingUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 2048) return "Meeting URL is too long (max 2048 characters).";
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "Enter a valid https:// video conferencing link.";
  }
  if (parsed.protocol !== "https:") {
    return "Video conferencing links must use https://.";
  }
  if (parsed.username || parsed.password) {
    return "Video conferencing links cannot embed credentials.";
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || !host.includes(".") || host === "localhost" || host.endsWith(".local")) {
    return "Enter a valid public https:// meeting host.";
  }
  return null;
}

const HAS_LETTER = /[A-Za-z\u0900-\u097F]/;

export function meaningfulTextError(
  raw: string,
  label: string,
  minLength = 2,
  multiline = false,
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return `${label} is required.`;
  if (trimmed.length < minLength) {
    return `${label} must be at least ${minLength} characters.`;
  }
  const checkable = multiline
    ? trimmed
        .split(/\r?\n/)
        .map((line) => line.replace(/^\s*#{1,6}\s+/, "").replace(/^\s*[-*+]\s+/, ""))
        .join("\n")
    : trimmed;
  if (!HAS_LETTER.test(checkable)) {
    return `${label} must include descriptive words, not only numbers or symbols.`;
  }
  return null;
}

export function workflowStepIdError(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return "Step ID is required.";
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,79}$/.test(trimmed)) {
    return "Step ID must start with a letter and use only letters, digits, hyphens, or underscores.";
  }
  return null;
}

export function validateWorkflowTemplateInput(input: {
  name: string;
  description: string;
  steps: ReadonlyArray<{ step_id: string; title: string; description?: string | null }>;
}): string | null {
  const nameErr = meaningfulTextError(input.name, "Template name", 3);
  if (nameErr) return nameErr;
  const descErr = meaningfulTextError(input.description, "Template description", 5, true);
  if (descErr) return descErr;
  if (!input.steps.length) return "Add at least one workflow step.";
  const seenIds = new Set<string>();
  for (let i = 0; i < input.steps.length; i += 1) {
    const step = input.steps[i];
    const sidErr = workflowStepIdError(step.step_id);
    if (sidErr) return `Step ${i + 1}: ${sidErr}`;
    const norm = step.step_id.trim().toLowerCase();
    if (seenIds.has(norm)) return `Duplicate step ID "${step.step_id.trim()}".`;
    seenIds.add(norm);
    const titleErr = meaningfulTextError(step.title, `Step ${i + 1} title`, 2);
    if (titleErr) return titleErr;
    if (step.description && step.description.trim()) {
      const sdescErr = meaningfulTextError(step.description, `Step ${i + 1} description`, 2, true);
      if (sdescErr) return sdescErr;
    }
  }
  return null;
}

const PLACEHOLDER_EMAIL_DOMAIN_RE =
  /@(?:[a-z0-9-]+\.)*example(?:\.(?:com|org|net|in|co\.in))?$/i;

export function isPlaceholderEmail(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== "string") return false;
  return PLACEHOLDER_EMAIL_DOMAIN_RE.test(raw.trim());
}

export function sanitizeDirectoryEmail(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || isPlaceholderEmail(trimmed)) return null;
  return trimmed;
}

const UNSAFE_SEARCH_PAYLOAD_RE =
  /(< ?\/? ?(script|img|svg|iframe|object|embed|style|link|meta|body)\b|javascript ?:|on[a-z]+ ?=|\bunion (?:all )?select\b|\bdrop table\b|\bdelete from\b|\binsert into\b|--$|; ?(?:drop|select|delete|update|insert)\b|' ?or ?['"]?\d+['"]? ?= ?['"]?\d+)/i;
function hasUnsafeSearchPayload(raw: string): boolean {
  return UNSAFE_SEARCH_PAYLOAD_RE.test(raw.replace(/\s+/g, " ").trim());
}
const STRICT_CNR_RE = /^[A-Z0-9]{16}$/;
const STRICT_YEAR_RE = /^\d{4}$/;
const CASE_NUMBER_CHARS_RE = /^[A-Za-z0-9\s/().-]+$/;
const PERSON_NAME_CHARS_RE = /^[A-Za-z\u0900-\u097F\s.'&(),/-]+$/;

export function validateRelatedMattersSearchInput(input: {
  q?: string;
  court_name?: string;
  case_type?: string;
  case_number?: string;
  case_year?: string;
  cnr_number?: string;
  party_name?: string;
  advocate_name?: string;
}): string | null {
  const q = (input.q ?? "").trim();
  const courtName = (input.court_name ?? "").trim();
  const caseType = (input.case_type ?? "").trim();
  const caseNumber = (input.case_number ?? "").trim();
  const caseYearRaw = input.case_year ?? "";
  const caseYear = caseYearRaw.trim();
  const cnrRaw = (input.cnr_number ?? "").trim();
  const partyName = (input.party_name ?? "").trim();
  const advocateName = (input.advocate_name ?? "").trim();

  const textFields: Array<[string, string, number]> = [
    ["Search keyword", q, 200],
    ["Court name", courtName, 160],
    ["Case type", caseType, 60],
    ["Case number", caseNumber, 60],
    ["Party name", partyName, 160],
    ["Advocate name", advocateName, 120],
  ];
  for (const [label, val, maxLen] of textFields) {
    if (!val) continue;
    if (val.length > maxLen) return `${label} must be ${maxLen} characters or fewer.`;
    if (hasUnsafeSearchPayload(val)) {
      return `${label} contains unsupported HTML, script, or query-injection syntax.`;
    }
  }

  if (q) {
    if (!/[A-Za-z0-9\u0900-\u097F]/.test(q)) {
      return "Search keyword cannot be special-character-only. Enter a case number, party, or CNR.";
    }
    if (q.length < 2) {
      return "Search keyword must be at least 2 characters.";
    }
  }
  if (cnrRaw) {
    if (hasUnsafeSearchPayload(cnrRaw)) {
      return "CNR number contains unsupported characters.";
    }
    const normalized = cnrRaw.replace(/[\s-]+/g, "").toUpperCase();
    if (!STRICT_CNR_RE.test(normalized)) {
      return "Enter a valid 16-character CNR number (letters and digits only, e.g. DLHC010123452025).";
    }
  }
  if (caseYearRaw.length > 0) {
    if (!STRICT_YEAR_RE.test(caseYear)) {
      return "Enter a valid 4-digit year (e.g. 2026).";
    }
    const yearNum = Number(caseYear);
    const maxYear = new Date().getFullYear() + 1;
    if (yearNum < 1900 || yearNum > maxYear) {
      return `Year must be between 1900 and ${maxYear}.`;
    }
  }
  if (caseNumber) {
    if (!/[A-Za-z0-9]/.test(caseNumber) || !CASE_NUMBER_CHARS_RE.test(caseNumber)) {
      return "Enter a valid case number (letters, digits, /, -, or spaces).";
    }
  }
  if (partyName) {
    if (!HAS_LETTER.test(partyName) || !PERSON_NAME_CHARS_RE.test(partyName) || partyName.length < 2) {
      return "Party name must include alphabetic characters (at least 2 characters).";
    }
  }
  if (advocateName) {
    if (!HAS_LETTER.test(advocateName) || !PERSON_NAME_CHARS_RE.test(advocateName) || advocateName.length < 2) {
      return "Advocate name must include alphabetic characters (at least 2 characters).";
    }
  }
  if (caseType && !courtName) {
    return "Select a court before filtering by case type.";
  }

  const hasAnyCriteria = Boolean(
    q || cnrRaw || caseNumber || partyName || advocateName || courtName,
  );
  if (!hasAnyCriteria) {
    return "Enter at least one valid search filter (keyword, party, case number, CNR, or court).";
  }
  return null;
}

export function formatPortfolioReportCsv(
  columns: ReadonlyArray<{ key: string; label: string }>,
  rows: ReadonlyArray<Record<string, string>>,
): string {
  const safeCell = (val: string): string => {
    const str = String(val ?? "");
    const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
    if (/[",\r\n]/.test(neutralized)) {
      return `"${neutralized.replace(/"/g, '""')}"`;
    }
    return neutralized;
  };
  const header = columns.map((c) => safeCell(c.label)).join(",");
  const body = rows.map((row) => columns.map((c) => safeCell(row[c.key] ?? "")).join(","));
  return [header, ...body].join("\n");
}

// --- 1. Custom Court-Wise Monitoring Cards (MOM-002) ---

export type MatterCourtCard = {
  id: string;
  title: string;
  court_name: string | null;
  forum_level: string | null;
  practice_area: string | null;
  position: number;
  pending_count: number;
  disposed_count: number;
  intake_count: number;
  total_count: number;
  created_at: string;
  updated_at: string;
};

export type MatterCourtCardList = {
  cards: MatterCourtCard[];
  available_courts: string[];
};

export type MatterCourtCardCreateInput = {
  title: string;
  court_name?: string | null;
  forum_level?:
    | "lower_court"
    | "high_court"
    | "supreme_court"
    | "tribunal"
    | "arbitration"
    | "advisory"
    | null;
  practice_area?: string | null;
};

// --- 2. Workspace Active Alerts & Party Rules (MOM-003, ENH-002) ---

export type WorkspaceActiveAlert = {
  id: string;
  alert_type: string;
  severity: "high" | "medium" | "info";
  title: string;
  summary: string;
  matter_id: string | null;
  matter_code: string | null;
  matter_title: string | null;
  court_name: string | null;
  forum_state: string | null;
  case_number: string | null;
  cnr_number: string | null;
  matched_party: string | null;
  match_confidence: "confirmed" | "possible";
  match_reason: string | null;
  source: string;
  source_name: string | null;
  source_url: string | null;
  order_pdf_url: string | null;
  occurred_at: string;
  last_checked_at: string | null;
  is_read: boolean;
  acknowledged_at: string | null;
  dismissed_at: string | null;
  is_muted: boolean;
  href: string;
};

export type WorkspaceActiveAlertsPage = {
  alerts: WorkspaceActiveAlert[];
  tracked_matter_count: number;
  ecourts_sync_enabled: boolean;
  unread_count: number;
  filtered_unread_count: number;
  total_count: number;
  offset: number;
  limit: number;
  has_more: boolean;
  last_checked_at: string | null;
  source_status_note: string | null;
};

export type WorkspaceAlertActionKind =
  | "mark_read"
  | "mark_unread"
  | "acknowledge"
  | "dismiss"
  | "restore"
  | "mute_party";

export type WorkspaceAlertPartyRule = {
  id: string;
  matter_id: string | null;
  rule_kind: "alias" | "muted";
  canonical_party: string;
  alias_name: string;
  created_at: string;
};

// --- 3. Indian Court Registry & Related Matters Search (MOM-004, ENH-001) ---

export type CourtRegistryCourt = {
  court_id: string;
  forum_hierarchy: string;
  state: string;
  court_name: string;
  benches: string[];
  case_types: string[];
  connector_name: string;
  automation_mode: string;
  requires_captcha: boolean;
  official_portal_url: string;
  vc_portal_url: string | null;
  cause_list_portal_url: string | null;
  capabilities: Record<string, boolean>;
};

export type CourtRegistry = {
  hierarchies: { value: string; label: string }[];
  states: string[];
  courts: CourtRegistryCourt[];
  partner_api_configured: boolean;
  refresh_cycle_minutes: number;
  checked_at: string;
};

export type RelatedWorkspaceMatter = {
  matter_id: string;
  matter_code: string;
  title: string;
  status: string;
  court_name: string | null;
  case_number: string | null;
  cnr_number: string | null;
  client_name: string | null;
  opposing_party: string | null;
  next_hearing_on: string | null;
  match_reason: string;
};

export type RelatedTrackedCase = {
  tracked_case_id: string;
  case_title: string;
  case_number: string | null;
  cnr_number: string | null;
  court_name: string | null;
  current_status: string | null;
  next_hearing_on: string | null;
  linked_matter_id: string | null;
  provider: string;
};

export type RelatedIndianCourtRecord = {
  authority_id: string | null;
  title: string;
  court_name: string;
  forum_level: string | null;
  state: string | null;
  bench_name: string | null;
  case_type: string | null;
  case_number: string | null;
  case_year: number | null;
  filing_number: string | null;
  cnr_number: string | null;
  petitioner: string | null;
  respondent: string | null;
  status: string | null;
  filing_date: string | null;
  next_hearing_on: string | null;
  last_order_date: string | null;
  judge_name: string | null;
  courtroom: string | null;
  citation: string | null;
  decision_date: string | null;
  source: string;
  source_url: string | null;
  retrieved_at: string | null;
  summary: string | null;
  href: string | null;
  existing_matter_id: string | null;
  existing_matter_code: string | null;
  is_duplicate_in_workspace: boolean;
};

export type RelatedMattersSearchResult = {
  query: string;
  workspace_matters: RelatedWorkspaceMatter[];
  tracked_cases: RelatedTrackedCase[];
  indian_court_records: RelatedIndianCourtRecord[];
  ecourts_live_status: string;
  ecourts_portal_note: string;
  connector_name: string | null;
  requires_manual_portal: boolean;
  official_portal_url: string | null;
  last_checked_at: string | null;
};

export type ExternalCaseImportResult = {
  outcome: "imported" | "already_exists" | "refreshed";
  matter_id: string;
  matter_code: string;
  matter_title: string;
  tracked_case_id: string | null;
  bookmark_id: string | null;
  practice_area: string;
  practice_area_is_caseops_classification: boolean;
  message: string;
};

// --- 4. Matter Portfolio Report (P2-003) ---

export type PortfolioReportColumnSpec = {
  key: string;
  label: string;
  default_enabled: boolean;
  enabled: boolean;
};

export type PortfolioReportColumnsState = {
  columns: PortfolioReportColumnSpec[];
  selected_columns: string[];
};

export type PortfolioReportPreview = {
  generated_at: string;
  columns: PortfolioReportColumnSpec[];
  selected_columns: string[];
  total_rows: number;
  rows: Record<string, string>[];
};

// --- 5. Hearing VC Directory & Resolution (MOM-005, ENH-003) ---

export type CourtVcDirectoryEntry = {
  id: string;
  court_name: string;
  platform: string;
  url: string;
  notes: string;
  source_name: string | null;
  source_url: string | null;
  is_portal_only: boolean;
  verification_status: string;
};

export type CourtVcEndpoint = {
  id: string | null;
  court_name: string;
  bench_name: string | null;
  courtroom_number: string | null;
  platform_name: string;
  meeting_url: string | null;
  meeting_id: string | null;
  access_instructions: string | null;
  is_portal_only: boolean;
  action_label: string;
  source_name: string;
  source_url: string | null;
  source_published_on: string | null;
  last_verified_at: string | null;
  verification_status: string;
  needs_verification_warning: boolean;
  warning_message: string | null;
  effective_from: string | null;
  effective_to: string | null;
  is_active: boolean;
  superseded_by_id: string | null;
  resolution_source: string | null;
};

// --- 6. Official Cause List & Row Notes (REQ-002, ENH-004) ---

export type OfficialCauseListType =
  | "daily"
  | "supplementary"
  | "advance"
  | "urgent"
  | "revised"
  | "civil"
  | "criminal";

export type OfficialCauseListEntry = {
  id: string;
  snapshot_id: string;
  matter_id: string | null;
  hearing_id: string | null;
  listing_date: string;
  cnr_number: string | null;
  case_type: string | null;
  case_number: string | null;
  case_year: number | null;
  case_title: string | null;
  item_number: string | null;
  court_number: string | null;
  judge_name: string | null;
  match_status: string;
  match_reason: string | null;
  manual_override_fields: string[];
  original_values: Record<string, string | null>;
  updated_at: string;
};

export type OfficialCauseListSnapshot = {
  id: string;
  court_name: string;
  bench_name: string | null;
  listing_date: string;
  list_type: OfficialCauseListType;
  version_number: number;
  is_latest: boolean;
  source_name: string;
  source_url: string | null;
  source_title: string | null;
  published_at: string | null;
  retrieved_at: string;
  connector_status: string;
  status_detail: string | null;
  matched_count: number;
  needs_review_count: number;
  no_match_count: number;
  entries: OfficialCauseListEntry[];
};

// --- 7. Case Tracking eCourts Auto-Fetch & Bulk Order Import (BUG-005, IMP-001) ---

export type MatterEcourtsLookupResult = {
  found: boolean;
  source: string;
  provider_status: string;
  message: string | null;
  title: string | null;
  judge_name: string | null;
  client_name: string | null;
  opposing_party: string | null;
  court_name: string | null;
  court_forum_number: string | null;
  item_number: string | null;
  practice_area: string | null;
  next_hearing_on: string | null;
  cnr_number: string | null;
  case_number: string | null;
  filing_number: string | null;
  filing_date: string | null;
};

export type BulkOrderImportPreviewItem = {
  update_id: string;
  source_record_key: string;
  source_title: string;
  source_order_date: string | null;
  source_url: string | null;
  update_type: string;
  date_review_required: boolean;
  already_imported: boolean;
  existing_attachment_id: string | null;
  linked_court_order_id: string | null;
  linked_hearing_id: string | null;
  sequence_index: number | null;
};

export type BulkOrderImportPreview = {
  bookmark_id: string;
  tracked_case_id: string;
  matter_id: string | null;
  matter_code: string | null;
  matter_title: string | null;
  can_upload_documents: boolean;
  permission_reason: string | null;
  available_count: number;
  already_imported_count: number;
  items: BulkOrderImportPreviewItem[];
};

export type BulkOrderImportJobItem = {
  id: string;
  tracked_case_update_id: string | null;
  source_record_key: string;
  dedup_key: string;
  provider_name: string;
  source_order_id: string | null;
  source_url: string | null;
  source_title: string;
  source_order_date: string | null;
  date_review_required: boolean;
  status: string;
  attachment_id: string | null;
  linked_court_order_id: string | null;
  linked_hearing_id: string | null;
  sequence_index: number | null;
  file_sha256: string | null;
  provider_status_code: number | null;
  error_message: string | null;
  retrieved_at: string | null;
};

export type BulkOrderImportJob = {
  id: string;
  bookmark_id: string | null;
  tracked_case_id: string;
  matter_id: string;
  matter_code: string | null;
  matter_title: string | null;
  status: string;
  total_files: number;
  processed_files: number;
  imported_files: number;
  duplicate_files: number;
  failed_files: number;
  review_required_files: number;
  error_summary: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  items: BulkOrderImportJobItem[];
};

// --- 8. Invoice Email Notification Log (BUG-002) ---

export type InvoiceNotificationLogItem = {
  id: string;
  invoice_id: string;
  event_type: string;
  recipient_email: string;
  recipient_name: string | null;
  subject: string;
  status: string;
  has_pdf_attachment: boolean;
  attachment_filename: string | null;
  created_at: string;
  dispatched_at: string | null;
  dispatch_error: string | null;
};

// --- 9. Outside Counsel Combined Directory Search (P2-002) ---

export type OutsideCounselWorkspaceResult = {
  id: string;
  name: string;
  firm_name: string | null;
  primary_contact_name: string | null;
  city: string | null;
  state: string | null;
  courts: string[];
  practice_areas: string[];
  email: string | null;
  phone: string | null;
  status: string;
  source: string;
};

export type OutsideCounselExternalSuggestion = {
  directory_id: string;
  name: string;
  firm_name: string;
  city: string;
  state: string;
  courts: string[];
  practice_areas: string[];
  contact_email: string | null;
  contact_phone: string | null;
  website_url: string;
  source_name: string;
  source_url: string;
  experience_summary: string;
  already_in_workspace: boolean;
  existing_counsel_id: string | null;
};

export type OutsideCounselDirectorySearchResult = {
  query: string;
  workspace_results: OutsideCounselWorkspaceResult[];
  external_suggestions: OutsideCounselExternalSuggestion[];
  external_directory_url: string;
  external_source_note: string;
};

export type ExternalCounselImportResult = {
  counsel_id: string;
  name: string;
  firm_name: string | null;
  created_new: boolean;
  assigned_to_matter: boolean;
  assignment_id: string | null;
};

// --- Decoders ---

function decodeCourtCard(raw: unknown): MatterCourtCard {
  const o = asObj(raw, "court card");
  return {
    id: reqStr(o.id, "court card id"),
    title: reqStr(o.title, "court card title"),
    court_name: optStr(o.court_name),
    forum_level: optStr(o.forum_level),
    practice_area: optStr(o.practice_area),
    position: optNum(o.position) ?? 0,
    pending_count: optNum(o.pending_count) ?? 0,
    disposed_count: optNum(o.disposed_count) ?? 0,
    intake_count: optNum(o.intake_count) ?? 0,
    total_count: optNum(o.total_count) ?? 0,
    created_at: optStr(o.created_at) ?? "",
    updated_at: optStr(o.updated_at) ?? "",
  };
}

function decodeActiveAlert(raw: unknown): WorkspaceActiveAlert {
  const o = asObj(raw, "active alert");
  const sev = optStr(o.severity);
  const severity: WorkspaceActiveAlert["severity"] =
    sev === "high" || sev === "medium" ? sev : "info";
  return {
    id: reqStr(o.id, "alert id"),
    alert_type: optStr(o.alert_type) ?? "court_update",
    severity,
    title: reqStr(o.title, "alert title"),
    summary: optStr(o.summary) ?? "",
    matter_id: optStr(o.matter_id),
    matter_code: optStr(o.matter_code),
    matter_title: optStr(o.matter_title),
    court_name: optStr(o.court_name),
    forum_state: optStr(o.forum_state),
    case_number: optStr(o.case_number),
    cnr_number: optStr(o.cnr_number),
    matched_party: optStr(o.matched_party),
    match_confidence: o.match_confidence === "possible" ? "possible" : "confirmed",
    match_reason: optStr(o.match_reason),
    source: optStr(o.source) ?? "workspace",
    source_name: optStr(o.source_name),
    source_url: optStr(o.source_url),
    order_pdf_url: optStr(o.order_pdf_url),
    occurred_at: optStr(o.occurred_at) ?? "",
    last_checked_at: optStr(o.last_checked_at),
    is_read: asBool(o.is_read, false),
    acknowledged_at: optStr(o.acknowledged_at),
    dismissed_at: optStr(o.dismissed_at),
    is_muted: asBool(o.is_muted, false),
    href: optStr(o.href) ?? "/app/matters",
  };
}

function decodePartyRule(raw: unknown): WorkspaceAlertPartyRule {
  const o = asObj(raw, "party rule");
  return {
    id: reqStr(o.id, "party rule id"),
    matter_id: optStr(o.matter_id),
    rule_kind: o.rule_kind === "muted" ? "muted" : "alias",
    canonical_party: reqStr(o.canonical_party, "canonical party"),
    alias_name: reqStr(o.alias_name, "alias name"),
    created_at: optStr(o.created_at) ?? "",
  };
}

function decodeVcEndpoint(raw: unknown): CourtVcEndpoint {
  const o = asObj(raw, "vc endpoint");
  return {
    id: optStr(o.id),
    court_name: optStr(o.court_name) ?? "Court",
    bench_name: optStr(o.bench_name),
    courtroom_number: optStr(o.courtroom_number),
    platform_name: optStr(o.platform_name) ?? "Video Conference",
    meeting_url: optStr(o.meeting_url),
    meeting_id: optStr(o.meeting_id),
    access_instructions: optStr(o.access_instructions),
    is_portal_only: asBool(o.is_portal_only, false),
    action_label: optStr(o.action_label) ?? "Join virtual hearing",
    source_name: optStr(o.source_name) ?? "Court VC directory",
    source_url: optStr(o.source_url),
    source_published_on: optStr(o.source_published_on),
    last_verified_at: optStr(o.last_verified_at),
    verification_status: optStr(o.verification_status) ?? "unavailable",
    needs_verification_warning: asBool(o.needs_verification_warning, false),
    warning_message: optStr(o.warning_message),
    effective_from: optStr(o.effective_from),
    effective_to: optStr(o.effective_to),
    is_active: asBool(o.is_active, true),
    superseded_by_id: optStr(o.superseded_by_id),
    resolution_source: optStr(o.resolution_source),
  };
}

function decodeOfficialEntry(raw: unknown): OfficialCauseListEntry {
  const o = asObj(raw, "official cause list entry");
  return {
    id: reqStr(o.id, "entry id"),
    snapshot_id: optStr(o.snapshot_id) ?? "",
    matter_id: optStr(o.matter_id),
    hearing_id: optStr(o.hearing_id),
    listing_date: optStr(o.listing_date) ?? "",
    cnr_number: optStr(o.cnr_number),
    case_type: optStr(o.case_type),
    case_number: optStr(o.case_number),
    case_year: optNum(o.case_year),
    case_title: optStr(o.case_title),
    item_number: optStr(o.item_number),
    court_number: optStr(o.court_number),
    judge_name: optStr(o.judge_name),
    match_status: optStr(o.match_status) ?? "no_match",
    match_reason: optStr(o.match_reason),
    manual_override_fields: asArr(o.manual_override_fields, (x) => String(x)),
    original_values: asStringMap(o.original_values),
    updated_at: optStr(o.updated_at) ?? "",
  };
}

function decodeOfficialSnapshot(raw: unknown): OfficialCauseListSnapshot {
  const o = asObj(raw, "official cause list snapshot");
  return {
    id: reqStr(o.id, "snapshot id"),
    court_name: reqStr(o.court_name, "court name"),
    bench_name: optStr(o.bench_name),
    listing_date: optStr(o.listing_date) ?? "",
    list_type: (optStr(o.list_type) as OfficialCauseListType) ?? "daily",
    version_number: optNum(o.version_number) ?? 1,
    is_latest: asBool(o.is_latest, true),
    source_name: optStr(o.source_name) ?? "Official Court Cause List",
    source_url: optStr(o.source_url),
    source_title: optStr(o.source_title),
    published_at: optStr(o.published_at),
    retrieved_at: optStr(o.retrieved_at) ?? "",
    connector_status: optStr(o.connector_status) ?? "manual_portal_required",
    status_detail: optStr(o.status_detail),
    matched_count: optNum(o.matched_count) ?? 0,
    needs_review_count: optNum(o.needs_review_count) ?? 0,
    no_match_count: optNum(o.no_match_count) ?? 0,
    entries: asArr(o.entries, decodeOfficialEntry, 1000),
  };
}

function decodeBulkOrderJob(raw: unknown): BulkOrderImportJob {
  const o = asObj(raw, "bulk order import job");
  return {
    id: reqStr(o.id, "job id"),
    bookmark_id: optStr(o.bookmark_id),
    tracked_case_id: optStr(o.tracked_case_id) ?? "",
    matter_id: reqStr(o.matter_id, "matter id"),
    matter_code: optStr(o.matter_code),
    matter_title: optStr(o.matter_title),
    status: optStr(o.status) ?? "completed",
    total_files: optNum(o.total_files) ?? 0,
    processed_files: optNum(o.processed_files) ?? 0,
    imported_files: optNum(o.imported_files) ?? 0,
    duplicate_files: optNum(o.duplicate_files) ?? 0,
    failed_files: optNum(o.failed_files) ?? 0,
    review_required_files: optNum(o.review_required_files) ?? 0,
    error_summary: optStr(o.error_summary),
    started_at: optStr(o.started_at),
    completed_at: optStr(o.completed_at),
    created_at: optStr(o.created_at) ?? "",
    items: asArr(o.items, (item) => {
      const it = asObj(item, "bulk order item");
      return {
        id: reqStr(it.id, "item id"),
        tracked_case_update_id: optStr(it.tracked_case_update_id),
        source_record_key: optStr(it.source_record_key) ?? "",
        dedup_key: optStr(it.dedup_key) ?? "",
        provider_name: optStr(it.provider_name) ?? "ecourts",
        source_order_id: optStr(it.source_order_id),
        source_url: optStr(it.source_url),
        source_title: optStr(it.source_title) ?? "Order",
        source_order_date: optStr(it.source_order_date),
        date_review_required: asBool(it.date_review_required, false),
        status: optStr(it.status) ?? "imported",
        attachment_id: optStr(it.attachment_id),
        linked_court_order_id: optStr(it.linked_court_order_id),
        linked_hearing_id: optStr(it.linked_hearing_id),
        sequence_index: optNum(it.sequence_index),
        file_sha256: optStr(it.file_sha256),
        provider_status_code: optNum(it.provider_status_code),
        error_message: optStr(it.error_message),
        retrieved_at: optStr(it.retrieved_at),
      };
    }),
  };
}

function decodePortfolioColumn(raw: unknown): PortfolioReportColumnSpec {
  const o = asObj(raw, "portfolio report column");
  return {
    key: reqStr(o.key, "column key"),
    label: reqStr(o.label, "column label"),
    default_enabled: asBool(o.default_enabled, false),
    enabled: asBool(o.enabled, false),
  };
}

// --- Repository Factory ---

export function createDec22ParityRepository(request: AuthorizedRequest) {
  const get = (path: string, signal?: AbortSignal) => request<unknown>(path, { signal });

  return {
    // --- 1. Custom Court Monitoring Cards (MOM-002) ---
    async listCourtCards(signal?: AbortSignal): Promise<MatterCourtCardList> {
      const raw = asObj(await get("/api/matters/court-cards", signal), "court cards");
      return {
        cards: asArr(raw.cards, decodeCourtCard),
        available_courts: asArr(raw.available_courts, (c) => String(c)),
      };
    },

    async createCourtCard(input: MatterCourtCardCreateInput): Promise<MatterCourtCard> {
      const err = meaningfulTextError(input.title, "Card title", 2);
      if (err) throw new ContractError(err);
      if (!input.court_name?.trim() && !input.forum_level && !input.practice_area?.trim()) {
        throw new ContractError("Select at least one court, forum level, or practice area.");
      }
      return decodeCourtCard(
        await request<unknown>(
          "/api/matters/court-cards",
          jsonInit("POST", {
            title: input.title.trim(),
            court_name: input.court_name?.trim() || null,
            forum_level: input.forum_level || null,
            practice_area: input.practice_area?.trim() || null,
          }),
        ),
      );
    },

    async updateCourtCard(
      cardId: string,
      patch: Partial<MatterCourtCardCreateInput> & { position?: number },
    ): Promise<MatterCourtCard> {
      return decodeCourtCard(
        await request<unknown>(
          `/api/matters/court-cards/${encodeURIComponent(cardId)}`,
          jsonInit("PATCH", patch),
        ),
      );
    },

    async deleteCourtCard(cardId: string): Promise<void> {
      await request<unknown>(`/api/matters/court-cards/${encodeURIComponent(cardId)}`, {
        method: "DELETE",
      });
    },

    // --- 2. Workspace Active Alerts & Party Rules (MOM-003, ENH-002) ---
    async listActiveAlerts(
      params: {
        limit?: number;
        offset?: number;
        q?: string;
        court?: string;
        state?: string;
        event_type?: string;
        matter_id?: string;
        read_state?: "all" | "unread" | "read" | "acknowledged";
        include_dismissed?: boolean;
      } = {},
      signal?: AbortSignal,
    ): Promise<WorkspaceActiveAlertsPage> {
      const qs = new URLSearchParams();
      const limit = params.limit ?? 30;
      const offset = params.offset ?? 0;
      qs.set("limit", String(limit));
      if (offset > 0) qs.set("offset", String(offset));
      if (params.q?.trim()) qs.set("q", params.q.trim());
      if (params.court?.trim()) qs.set("court", params.court.trim());
      if (params.state?.trim()) qs.set("state", params.state.trim());
      if (params.event_type && params.event_type !== "all") qs.set("event_type", params.event_type);
      if (params.matter_id?.trim()) qs.set("matter_id", params.matter_id.trim());
      if (params.read_state && params.read_state !== "all") qs.set("read_state", params.read_state);
      if (params.include_dismissed) qs.set("include_dismissed", "true");
      const raw = asObj(await get(`/api/matters/active-alerts?${qs}`, signal), "active alerts");
      const alerts = asArr(raw.alerts, decodeActiveAlert);
      const totalCount = optNum(raw.total_count) ?? alerts.length;
      const unreadCount = optNum(raw.unread_count) ?? 0;
      const resolvedOffset = optNum(raw.offset) ?? offset;
      const resolvedLimit = optNum(raw.limit) ?? limit;
      return {
        alerts,
        tracked_matter_count: optNum(raw.tracked_matter_count) ?? 0,
        ecourts_sync_enabled: asBool(raw.ecourts_sync_enabled, false),
        unread_count: unreadCount,
        filtered_unread_count: optNum(raw.filtered_unread_count) ?? unreadCount,
        total_count: totalCount,
        offset: resolvedOffset,
        limit: resolvedLimit,
        has_more: asBool(raw.has_more, resolvedOffset + alerts.length < totalCount),
        last_checked_at: optStr(raw.last_checked_at),
        source_status_note: optStr(raw.source_status_note),
      };
    },

    async actOnActiveAlert(
      alertKey: string,
      payload: {
        action: WorkspaceAlertActionKind;
        matter_id?: string | null;
        event_type?: string | null;
        title?: string | null;
        matched_party?: string | null;
        case_number?: string | null;
        cnr_number?: string | null;
        court_name?: string | null;
      },
    ) {
      if (
        payload.action === "mute_party" &&
        !payload.matched_party?.trim() &&
        !payload.case_number?.trim() &&
        !payload.cnr_number?.trim()
      ) {
        throw new ContractError("Muting requires a matched party, case number, or CNR.");
      }
      const raw = asObj(
        await request<unknown>(
          `/api/matters/active-alerts/${encodeURIComponent(alertKey)}/action`,
          jsonInit("POST", payload),
        ),
        "alert action",
      );
      return {
        alert_key: optStr(raw.alert_key) ?? alertKey,
        action: optStr(raw.action) ?? payload.action,
        is_read: asBool(raw.is_read, false),
        acknowledged_at: optStr(raw.acknowledged_at),
        dismissed_at: optStr(raw.dismissed_at),
        muted_rule_id: optStr(raw.muted_rule_id),
        unread_count: optNum(raw.unread_count),
      };
    },

    async listAlertPartyRules(signal?: AbortSignal): Promise<WorkspaceAlertPartyRule[]> {
      const raw = asObj(
        await get("/api/matters/active-alerts/party-rules", signal),
        "alert party rules",
      );
      return asArr(raw.rules, decodePartyRule);
    },

    async createAlertPartyRule(input: {
      matter_id?: string | null;
      rule_kind: "alias" | "muted";
      canonical_party: string;
      alias_name: string;
    }): Promise<WorkspaceAlertPartyRule> {
      const pErr = meaningfulTextError(input.canonical_party, "Canonical party", 2);
      if (pErr) throw new ContractError(pErr);
      const aErr = meaningfulTextError(input.alias_name, "Alias or muted name", 2);
      if (aErr) throw new ContractError(aErr);
      return decodePartyRule(
        await request<unknown>(
          "/api/matters/active-alerts/party-rules",
          jsonInit("POST", {
            matter_id: input.matter_id || null,
            rule_kind: input.rule_kind,
            canonical_party: input.canonical_party.trim(),
            alias_name: input.alias_name.trim(),
          }),
        ),
      );
    },

    async deleteAlertPartyRule(ruleId: string): Promise<void> {
      await request<unknown>(
        `/api/matters/active-alerts/party-rules/${encodeURIComponent(ruleId)}`,
        { method: "DELETE" },
      );
    },

    // --- 3. Indian Court Registry & Related Matters Search (MOM-004, ENH-001) ---
    async getCourtRegistry(
      params: { forum_hierarchy?: string; state?: string; q?: string } = {},
      signal?: AbortSignal,
    ): Promise<CourtRegistry> {
      const qs = new URLSearchParams();
      if (params.forum_hierarchy?.trim()) qs.set("forum_hierarchy", params.forum_hierarchy.trim());
      if (params.state?.trim()) qs.set("state", params.state.trim());
      if (params.q?.trim()) qs.set("q", params.q.trim());
      const suffix = qs.toString() ? `?${qs}` : "";
      const raw = asObj(await get(`/api/matters/court-registry${suffix}`, signal), "court registry");
      return {
        hierarchies: asArr(raw.hierarchies, (h) => {
          const ho = asObj(h, "hierarchy");
          return { value: reqStr(ho.value, "value"), label: reqStr(ho.label, "label") };
        }),
        states: asArr(raw.states, (s) => String(s)),
        courts: asArr(raw.courts, (c) => {
          const co = asObj(c, "court");
          return {
            court_id: reqStr(co.court_id, "court_id"),
            forum_hierarchy: optStr(co.forum_hierarchy) ?? "high_court",
            state: optStr(co.state) ?? "",
            court_name: reqStr(co.court_name, "court_name"),
            benches: asArr(co.benches, (b) => String(b)),
            case_types: asArr(co.case_types, (ct) => String(ct)),
            connector_name: optStr(co.connector_name) ?? "eCourts",
            automation_mode: optStr(co.automation_mode) ?? "manual_portal",
            requires_captcha: asBool(co.requires_captcha, true),
            official_portal_url: optStr(co.official_portal_url) ?? "",
            vc_portal_url: optStr(co.vc_portal_url),
            cause_list_portal_url: optStr(co.cause_list_portal_url),
            capabilities: asBoolMap(co.capabilities),
          };
        }),
        partner_api_configured: asBool(raw.partner_api_configured, false),
        refresh_cycle_minutes: optNum(raw.refresh_cycle_minutes) ?? 30,
        checked_at: optStr(raw.checked_at) ?? "",
      };
    },

    async searchRelatedMatters(
      params: {
        q?: string;
        limit?: number;
        forum_hierarchy?: string;
        state?: string;
        court_name?: string;
        bench_name?: string;
        case_type?: string;
        case_number?: string;
        case_year?: string | number;
        cnr_number?: string;
        party_name?: string;
        advocate_name?: string;
        status_filter?: string;
      },
      signal?: AbortSignal,
    ): Promise<RelatedMattersSearchResult> {
      const qs = new URLSearchParams();
      qs.set("limit", String(params.limit ?? 25));
      const strKeys = [
        "q",
        "forum_hierarchy",
        "state",
        "court_name",
        "bench_name",
        "case_type",
        "case_number",
        "cnr_number",
        "party_name",
        "advocate_name",
        "status_filter",
      ] as const;
      for (const key of strKeys) {
        const val = params[key];
        if (typeof val === "string" && val.trim()) qs.set(key, val.trim());
      }
      if (params.case_year !== undefined && String(params.case_year).trim()) {
        qs.set("case_year", String(params.case_year).trim());
      }
      const raw = asObj(
        await get(`/api/matters/related-search?${qs}`, signal),
        "related matters search",
      );
      return {
        query: optStr(raw.query) ?? params.q ?? "",
        workspace_matters: asArr(raw.workspace_matters, (m) => {
          const mo = asObj(m, "workspace matter");
          return {
            matter_id: reqStr(mo.matter_id, "matter_id"),
            matter_code: optStr(mo.matter_code) ?? "",
            title: reqStr(mo.title, "title"),
            status: optStr(mo.status) ?? "active",
            court_name: optStr(mo.court_name),
            case_number: optStr(mo.case_number),
            cnr_number: optStr(mo.cnr_number),
            client_name: optStr(mo.client_name),
            opposing_party: optStr(mo.opposing_party),
            next_hearing_on: optStr(mo.next_hearing_on),
            match_reason: optStr(mo.match_reason) ?? "Matched workspace record",
          };
        }),
        tracked_cases: asArr(raw.tracked_cases, (t) => {
          const to = asObj(t, "tracked case");
          return {
            tracked_case_id: reqStr(to.tracked_case_id, "tracked_case_id"),
            case_title: optStr(to.case_title) ?? "Tracked case",
            case_number: optStr(to.case_number),
            cnr_number: optStr(to.cnr_number),
            court_name: optStr(to.court_name),
            current_status: optStr(to.current_status),
            next_hearing_on: optStr(to.next_hearing_on),
            linked_matter_id: optStr(to.linked_matter_id),
            provider: optStr(to.provider) ?? "ecourts",
          };
        }),
        indian_court_records: asArr(raw.indian_court_records, (r) => {
          const ro = asObj(r, "indian court record");
          return {
            authority_id: optStr(ro.authority_id),
            title: reqStr(ro.title, "record title"),
            court_name: optStr(ro.court_name) ?? "Indian Court",
            forum_level: optStr(ro.forum_level),
            state: optStr(ro.state),
            bench_name: optStr(ro.bench_name),
            case_type: optStr(ro.case_type),
            case_number: optStr(ro.case_number),
            case_year: optNum(ro.case_year),
            filing_number: optStr(ro.filing_number),
            cnr_number: optStr(ro.cnr_number),
            petitioner: optStr(ro.petitioner),
            respondent: optStr(ro.respondent),
            status: optStr(ro.status),
            filing_date: optStr(ro.filing_date),
            next_hearing_on: optStr(ro.next_hearing_on),
            last_order_date: optStr(ro.last_order_date),
            judge_name: optStr(ro.judge_name),
            courtroom: optStr(ro.courtroom),
            citation: optStr(ro.citation),
            decision_date: optStr(ro.decision_date),
            source: optStr(ro.source) ?? "Indian Court Record",
            source_url: optStr(ro.source_url),
            retrieved_at: optStr(ro.retrieved_at),
            summary: optStr(ro.summary),
            href: optStr(ro.href),
            existing_matter_id: optStr(ro.existing_matter_id),
            existing_matter_code: optStr(ro.existing_matter_code),
            is_duplicate_in_workspace: asBool(ro.is_duplicate_in_workspace, false),
          };
        }),
        ecourts_live_status: optStr(raw.ecourts_live_status) ?? "provider_not_configured",
        ecourts_portal_note: optStr(raw.ecourts_portal_note) ?? "",
        connector_name: optStr(raw.connector_name),
        requires_manual_portal: asBool(raw.requires_manual_portal, false),
        official_portal_url: optStr(raw.official_portal_url),
        last_checked_at: optStr(raw.last_checked_at),
      };
    },

    async importExternalCase(payload: {
      title: string;
      court_name: string;
      forum_level?: string | null;
      bench_name?: string | null;
      case_type?: string | null;
      case_number?: string | null;
      case_year?: number | null;
      filing_number?: string | null;
      cnr_number?: string | null;
      petitioner?: string | null;
      respondent?: string | null;
      judge_name?: string | null;
      courtroom?: string | null;
      status?: string | null;
      filing_date?: string | null;
      next_hearing_on?: string | null;
      practice_area?: string | null;
      source_name?: string | null;
      source_url?: string | null;
      refresh_existing?: boolean;
    }): Promise<ExternalCaseImportResult> {
      const raw = asObj(
        await request<unknown>("/api/matters/related-search/import", jsonInit("POST", payload)),
        "external case import",
      );
      const out = optStr(raw.outcome);
      const outcome: ExternalCaseImportResult["outcome"] =
        out === "already_exists" || out === "refreshed" ? out : "imported";
      return {
        outcome,
        matter_id: reqStr(raw.matter_id, "matter_id"),
        matter_code: optStr(raw.matter_code) ?? "",
        matter_title: optStr(raw.matter_title) ?? payload.title,
        tracked_case_id: optStr(raw.tracked_case_id),
        bookmark_id: optStr(raw.bookmark_id),
        practice_area: optStr(raw.practice_area) ?? "Litigation",
        practice_area_is_caseops_classification: asBool(
          raw.practice_area_is_caseops_classification,
          false,
        ),
        message: optStr(raw.message) ?? "Case added to workspace.",
      };
    },

    // --- 4. Matter Portfolio Report (P2-003) ---
    async getPortfolioReportColumns(signal?: AbortSignal): Promise<PortfolioReportColumnsState> {
      const raw = asObj(
        await get("/api/matters/portfolio-report/columns", signal),
        "portfolio report columns",
      );
      return {
        columns: asArr(raw.columns, decodePortfolioColumn),
        selected_columns: asArr(raw.selected_columns, (c) => String(c)),
      };
    },

    async updatePortfolioReportColumns(
      selectedColumns: readonly string[],
    ): Promise<PortfolioReportColumnsState> {
      if (selectedColumns.length === 0) {
        throw new ContractError("Select at least one report column.");
      }
      const raw = asObj(
        await request<unknown>(
          "/api/matters/portfolio-report/columns",
          jsonInit("PUT", { selected_columns: [...selectedColumns] }),
        ),
        "updated portfolio report columns",
      );
      return {
        columns: asArr(raw.columns, decodePortfolioColumn),
        selected_columns: asArr(raw.selected_columns, (c) => String(c)),
      };
    },

    async previewPortfolioReport(
      payload: {
        selected_columns?: readonly string[] | null;
        status?: string | null;
        court_name?: string | null;
        practice_area?: string | null;
        q?: string | null;
        include_disposed?: boolean;
      } = {},
      signal?: AbortSignal,
    ): Promise<PortfolioReportPreview> {
      const raw = asObj(
        await request<unknown>(
          "/api/matters/portfolio-report/preview",
          jsonInit(
            "POST",
            {
              selected_columns: payload.selected_columns ? [...payload.selected_columns] : null,
              status: payload.status && payload.status !== "all" ? payload.status : null,
              court_name: payload.court_name?.trim() || null,
              practice_area: payload.practice_area?.trim() || null,
              q: payload.q?.trim() || null,
              include_disposed: payload.include_disposed ?? true,
              format: "pdf",
            },
            signal,
          ),
        ),
        "portfolio report preview",
      );
      return {
        generated_at: optStr(raw.generated_at) ?? "",
        columns: asArr(raw.columns, decodePortfolioColumn),
        selected_columns: asArr(raw.selected_columns, (c) => String(c)),
        total_rows: optNum(raw.total_rows) ?? 0,
        rows: asArr(raw.rows, (r) => {
          const ro = asObj(r, "report row");
          const out: Record<string, string> = {};
          for (const [k, v] of Object.entries(ro)) {
            out[k] = v == null ? "" : String(v);
          }
          return out;
        }),
      };
    },

    // --- 5. Hearing VC Directory, Resolution & Registry (MOM-005, ENH-003) ---
    async getVcDirectory(
      court?: string,
      signal?: AbortSignal,
    ): Promise<{ entries: CourtVcDirectoryEntry[]; suggested_url: string | null }> {
      const qs = court?.trim() ? `?${new URLSearchParams({ court: court.trim() })}` : "";
      const raw = asObj(await get(`/api/matters/vc-directory${qs}`, signal), "vc directory");
      return {
        entries: asArr(raw.entries, (e) => {
          const eo = asObj(e, "vc directory entry");
          return {
            id: reqStr(eo.id, "vc id"),
            court_name: reqStr(eo.court_name, "court_name"),
            platform: optStr(eo.platform) ?? "Video Conference",
            url: reqStr(eo.url, "url"),
            notes: optStr(eo.notes) ?? "",
            source_name: optStr(eo.source_name),
            source_url: optStr(eo.source_url),
            is_portal_only: asBool(eo.is_portal_only, false),
            verification_status: optStr(eo.verification_status) ?? "manual_unverified",
          };
        }),
        suggested_url: optStr(raw.suggested_url),
      };
    },

    async resolveVcLink(
      params: {
        court_name?: string | null;
        bench_name?: string | null;
        courtroom_number?: string | null;
        hearing_date?: string | null;
        hearing_meeting_url?: string | null;
      },
      signal?: AbortSignal,
    ): Promise<CourtVcEndpoint> {
      const qs = new URLSearchParams();
      if (params.court_name?.trim()) qs.set("court_name", params.court_name.trim());
      if (params.bench_name?.trim()) qs.set("bench_name", params.bench_name.trim());
      if (params.courtroom_number?.trim()) qs.set("courtroom_number", params.courtroom_number.trim());
      if (params.hearing_date?.trim()) qs.set("hearing_date", dateOnly(params.hearing_date.trim()));
      if (params.hearing_meeting_url?.trim()) {
        qs.set("hearing_meeting_url", params.hearing_meeting_url.trim());
      }
      return decodeVcEndpoint(await get(`/api/matters/vc-links/resolve?${qs}`, signal));
    },

    async listVcLinks(
      courtName?: string,
      includeInactive = false,
      signal?: AbortSignal,
    ): Promise<CourtVcEndpoint[]> {
      const qs = new URLSearchParams();
      if (courtName?.trim()) qs.set("court_name", courtName.trim());
      if (includeInactive) qs.set("include_inactive", "true");
      const suffix = qs.toString() ? `?${qs}` : "";
      const raw = asObj(await get(`/api/matters/vc-links${suffix}`, signal), "vc links");
      return asArr(raw.endpoints, decodeVcEndpoint);
    },

    async saveVcLink(payload: {
      court_name: string;
      bench_name?: string | null;
      courtroom_number?: string | null;
      meeting_url: string;
      meeting_id?: string | null;
      access_instructions?: string | null;
      is_portal_only?: boolean;
      source_name?: string | null;
      source_url?: string | null;
      source_published_on?: string | null;
      verified?: boolean;
      effective_from?: string | null;
      effective_to?: string | null;
    }): Promise<CourtVcEndpoint> {
      const urlErr = validateVcMeetingUrl(payload.meeting_url);
      if (urlErr) throw new ContractError(urlErr);
      if (payload.source_url?.trim()) {
        const srcErr = validateVcMeetingUrl(payload.source_url);
        if (srcErr) throw new ContractError(`Source URL: ${srcErr}`);
      }
      return decodeVcEndpoint(
        await request<unknown>(
          "/api/matters/vc-links",
          jsonInit("POST", {
            court_name: payload.court_name.trim(),
            bench_name: payload.bench_name?.trim() || null,
            courtroom_number: payload.courtroom_number?.trim() || null,
            meeting_url: payload.meeting_url.trim(),
            meeting_id: payload.meeting_id?.trim() || null,
            access_instructions: payload.access_instructions?.trim() || null,
            is_portal_only: payload.is_portal_only ?? false,
            source_name: payload.source_name?.trim() || "Admin-entered VC link",
            source_url: payload.source_url?.trim() || null,
            source_published_on: payload.source_published_on?.trim() || null,
            verified: payload.verified ?? false,
            effective_from: payload.effective_from?.trim() || null,
            effective_to: payload.effective_to?.trim() || null,
          }),
        ),
      );
    },

    // --- 6. Cause List Row Notes & Official Cause Lists (REQ-002, ENH-004) ---
    async saveCauseListRowNote(payload: {
      source: "hearings" | "cause_list_entries";
      source_ref: string;
      court_number?: string | null;
      item_number?: string | null;
      hearing_notes?: string | null;
      clear_hearing_notes?: boolean;
    }) {
      const raw = asObj(
        await request<unknown>("/api/cause-lists/rows", jsonInit("PATCH", payload)),
        "cause list row note",
      );
      return {
        source: optStr(raw.source) ?? payload.source,
        source_ref: optStr(raw.source_ref) ?? payload.source_ref,
        court_number: optStr(raw.court_number),
        item_number: optStr(raw.item_number),
        hearing_notes: optStr(raw.hearing_notes),
        saved: asBool(raw.saved, true),
      };
    },

    async listOfficialCauseLists(
      params: {
        date_from?: string;
        date_to?: string;
        court_name?: string;
        include_history?: boolean;
        limit?: number;
      } = {},
      signal?: AbortSignal,
    ): Promise<OfficialCauseListSnapshot[]> {
      const qs = new URLSearchParams();
      if (params.date_from) qs.set("date_from", dateOnly(params.date_from));
      if (params.date_to) qs.set("date_to", dateOnly(params.date_to));
      if (params.court_name?.trim()) qs.set("court_name", params.court_name.trim());
      if (params.include_history !== undefined) {
        qs.set("include_history", params.include_history ? "true" : "false");
      }
      qs.set("limit", String(params.limit ?? 30));
      const raw = asObj(
        await get(`/api/cause-lists/official?${qs}`, signal),
        "official cause lists",
      );
      return asArr(raw.snapshots, decodeOfficialSnapshot);
    },

    async syncOfficialCauseList(payload: {
      court_name: string;
      bench_name?: string | null;
      listing_date: string;
      list_type?: OfficialCauseListType;
    }): Promise<OfficialCauseListSnapshot> {
      dateOnly(payload.listing_date);
      return decodeOfficialSnapshot(
        await request<unknown>(
          "/api/cause-lists/official/sync",
          {
            ...jsonInit("POST", {
              court_name: payload.court_name.trim(),
              bench_name: payload.bench_name?.trim() || null,
              listing_date: payload.listing_date,
              list_type: payload.list_type ?? "daily",
            }),
            timeoutMs: 90_000,
          },
        ),
      );
    },

    async ingestOfficialCauseList(payload: {
      court_name: string;
      bench_name?: string | null;
      listing_date: string;
      list_type?: OfficialCauseListType;
      source_name?: string;
      source_url?: string | null;
      source_title?: string | null;
      entries: Array<{
        cnr_number?: string | null;
        case_type?: string | null;
        case_number?: string | null;
        case_year?: number | null;
        case_title?: string | null;
        item_number?: string | null;
        court_number?: string | null;
        judge_name?: string | null;
      }>;
    }): Promise<OfficialCauseListSnapshot> {
      dateOnly(payload.listing_date);
      return decodeOfficialSnapshot(
        await request<unknown>(
          "/api/cause-lists/official/ingest",
          jsonInit("POST", {
            court_name: payload.court_name.trim(),
            bench_name: payload.bench_name?.trim() || null,
            listing_date: payload.listing_date,
            list_type: payload.list_type ?? "daily",
            source_name: payload.source_name?.trim() || "Official Court Cause List",
            source_url: payload.source_url?.trim() || null,
            source_title: payload.source_title?.trim() || null,
            entries: payload.entries,
          }),
        ),
      );
    },

    async overrideOfficialCauseListEntry(
      entryId: string,
      patch: {
        item_number?: string | null;
        court_number?: string | null;
        judge_name?: string | null;
        matter_id?: string | null;
      },
    ): Promise<OfficialCauseListEntry> {
      return decodeOfficialEntry(
        await request<unknown>(
          `/api/cause-lists/official/entries/${encodeURIComponent(entryId)}`,
          jsonInit("PATCH", patch),
        ),
      );
    },

    // --- 7. Case Tracking eCourts Auto-Fetch & Bulk Order Import (BUG-005, IMP-001) ---
    async lookupMatterEcourts(payload: {
      cnr_number?: string | null;
      case_number?: string | null;
      party_name?: string | null;
      court_name?: string | null;
      court_code?: string | null;
    }): Promise<MatterEcourtsLookupResult> {
      if (
        !payload.cnr_number?.trim() &&
        !payload.case_number?.trim() &&
        !payload.party_name?.trim()
      ) {
        throw new ContractError(
          "Enter a CNR number, case number, or party name to fetch from eCourts.",
        );
      }
      const raw = asObj(
        await request<unknown>(
          "/api/case-tracking/lookup-matter-details",
          jsonInit("POST", {
            cnr_number: payload.cnr_number?.trim() || null,
            case_number: payload.case_number?.trim() || null,
            ...(payload.party_name?.trim()
              ? { party_name: payload.party_name.trim() }
              : {}),
            court_name: payload.court_name?.trim() || null,
            court_code: payload.court_code?.trim() || null,
          }),
        ),
        "ecourts matter lookup",
      );
      return {
        found: asBool(raw.found, false),
        source: optStr(raw.source) ?? "unavailable",
        provider_status: optStr(raw.provider_status) ?? "unavailable",
        message: optStr(raw.message),
        title: optStr(raw.title),
        judge_name: optStr(raw.judge_name),
        client_name: optStr(raw.client_name),
        opposing_party: optStr(raw.opposing_party),
        court_name: optStr(raw.court_name),
        court_forum_number: optStr(raw.court_forum_number),
        item_number: optStr(raw.item_number),
        practice_area: optStr(raw.practice_area),
        next_hearing_on: optStr(raw.next_hearing_on),
        cnr_number: optStr(raw.cnr_number),
        case_number: optStr(raw.case_number),
        filing_number: optStr(raw.filing_number),
        filing_date: optStr(raw.filing_date),
      };
    },

    async previewBulkOrderImport(
      bookmarkId: string,
      signal?: AbortSignal,
    ): Promise<BulkOrderImportPreview> {
      const raw = asObj(
        await get(
          `/api/case-tracking/bookmarks/${encodeURIComponent(bookmarkId)}/bulk-order-import/preview`,
          signal,
        ),
        "bulk order import preview",
      );
      return {
        bookmark_id: optStr(raw.bookmark_id) ?? bookmarkId,
        tracked_case_id: optStr(raw.tracked_case_id) ?? "",
        matter_id: optStr(raw.matter_id),
        matter_code: optStr(raw.matter_code),
        matter_title: optStr(raw.matter_title),
        can_upload_documents: asBool(raw.can_upload_documents, false),
        permission_reason: optStr(raw.permission_reason),
        available_count: optNum(raw.available_count) ?? 0,
        already_imported_count: optNum(raw.already_imported_count) ?? 0,
        items: asArr(raw.items, (item) => {
          const it = asObj(item, "bulk order preview item");
          return {
            update_id: reqStr(it.update_id, "update_id"),
            source_record_key: optStr(it.source_record_key) ?? "",
            source_title: optStr(it.source_title) ?? "Order",
            source_order_date: optStr(it.source_order_date),
            source_url: optStr(it.source_url),
            update_type: optStr(it.update_type) ?? "order",
            date_review_required: asBool(it.date_review_required, false),
            already_imported: asBool(it.already_imported, false),
            existing_attachment_id: optStr(it.existing_attachment_id),
            linked_court_order_id: optStr(it.linked_court_order_id),
            linked_hearing_id: optStr(it.linked_hearing_id),
            sequence_index: optNum(it.sequence_index),
          };
        }),
      };
    },

    async startBulkOrderImport(
      bookmarkId: string,
      updateIds?: readonly string[] | null,
    ): Promise<BulkOrderImportJob> {
      return decodeBulkOrderJob(
        await request<unknown>(
          `/api/case-tracking/bookmarks/${encodeURIComponent(bookmarkId)}/bulk-order-import`,
          {
            ...jsonInit("POST", updateIds ? { update_ids: [...updateIds] } : {}),
            timeoutMs: 90_000,
          },
        ),
      );
    },

    async getBulkOrderImportJob(
      bookmarkId: string,
      jobId: string,
      signal?: AbortSignal,
    ): Promise<BulkOrderImportJob> {
      return decodeBulkOrderJob(
        await get(
          `/api/case-tracking/bookmarks/${encodeURIComponent(bookmarkId)}/bulk-order-import/${encodeURIComponent(jobId)}`,
          signal,
        ),
      );
    },

    async retryFailedBulkOrderImport(
      bookmarkId: string,
      jobId: string,
    ): Promise<BulkOrderImportJob> {
      return decodeBulkOrderJob(
        await request<unknown>(
          `/api/case-tracking/bookmarks/${encodeURIComponent(bookmarkId)}/bulk-order-import/${encodeURIComponent(jobId)}/retry-failed`,
          { method: "POST" },
        ),
      );
    },

    // --- 8. Invoice Email Notification Log (BUG-002) ---
    async listInvoiceNotifications(
      matterId: string,
      invoiceId: string,
      signal?: AbortSignal,
    ): Promise<InvoiceNotificationLogItem[]> {
      const raw = asObj(
        await get(
          `/api/matters/${encodeURIComponent(matterId)}/invoices/${encodeURIComponent(invoiceId)}/notifications`,
          signal,
        ),
        "invoice notifications",
      );
      return asArr(raw.items, (item) => {
        const it = asObj(item, "invoice notification");
        return {
          id: reqStr(it.id, "notification id"),
          invoice_id: optStr(it.invoice_id) ?? invoiceId,
          event_type: optStr(it.event_type) ?? "invoice_issued",
          recipient_email: reqStr(it.recipient_email, "recipient email"),
          recipient_name: optStr(it.recipient_name),
          subject: optStr(it.subject) ?? "Invoice notification",
          status: optStr(it.status) ?? "sent",
          has_pdf_attachment: asBool(it.has_pdf_attachment, false),
          attachment_filename: optStr(it.attachment_filename),
          created_at: optStr(it.created_at) ?? "",
          dispatched_at: optStr(it.dispatched_at),
          dispatch_error: optStr(it.dispatch_error),
        };
      });
    },

    // --- 9. Outside Counsel Combined Directory Search & Import (P2-002) ---
    async searchOutsideCounselDirectory(
      params: { q?: string; city?: string; practice_area?: string; court?: string; limit?: number },
      signal?: AbortSignal,
    ): Promise<OutsideCounselDirectorySearchResult> {
      const qs = new URLSearchParams();
      qs.set("limit", String(params.limit ?? 25));
      if (params.q?.trim()) qs.set("q", params.q.trim());
      if (params.city?.trim()) qs.set("city", params.city.trim());
      if (params.practice_area?.trim()) qs.set("practice_area", params.practice_area.trim());
      if (params.court?.trim()) qs.set("court", params.court.trim());
      const raw = asObj(
        await get(`/api/outside-counsel/search?${qs}`, signal),
        "outside counsel search",
      );
      return {
        query: optStr(raw.query) ?? params.q ?? "",
        workspace_results: asArr(raw.workspace_results, (item) => {
          const o = asObj(item, "workspace counsel");
          return {
            id: reqStr(o.id, "counsel id"),
            name: reqStr(o.name, "counsel name"),
            firm_name: optStr(o.firm_name),
            primary_contact_name: optStr(o.primary_contact_name),
            city: optStr(o.city),
            state: optStr(o.state),
            courts: asArr(o.courts, (c) => String(c)),
            practice_areas: asArr(o.practice_areas, (p) => String(p)),
            email: optStr(o.email),
            phone: optStr(o.phone),
            status: optStr(o.status) ?? "active",
            source: optStr(o.source) ?? "workspace",
          };
        }),
        external_suggestions: asArr(raw.external_suggestions, (item) => {
          const o = asObj(item, "external counsel");
          return {
            directory_id: reqStr(o.directory_id, "directory_id"),
            name: reqStr(o.name, "name"),
            firm_name: optStr(o.firm_name) ?? "",
            city: optStr(o.city) ?? "",
            state: optStr(o.state) ?? "",
            courts: asArr(o.courts, (c) => String(c)),
            practice_areas: asArr(o.practice_areas, (p) => String(p)),
            contact_email: sanitizeDirectoryEmail(optStr(o.contact_email)),
            contact_phone: optStr(o.contact_phone),
            website_url: optStr(o.website_url) ?? "",
            source_name: optStr(o.source_name) ?? "Indian Legal Directory",
            source_url: optStr(o.source_url) ?? "",
            experience_summary: optStr(o.experience_summary) ?? "",
            already_in_workspace: asBool(o.already_in_workspace, false),
            existing_counsel_id: optStr(o.existing_counsel_id),
          };
        }),
        external_directory_url: optStr(raw.external_directory_url) ?? "",
        external_source_note: optStr(raw.external_source_note) ?? "",
      };
    },

    async importAndAssignOutsideCounsel(payload: {
      name: string;
      firm_name?: string | null;
      city?: string | null;
      state?: string | null;
      courts?: string[];
      practice_areas?: string[];
      email?: string | null;
      phone?: string | null;
      source_name?: string | null;
      source_url?: string | null;
      matter_id?: string | null;
      role_summary?: string | null;
    }): Promise<ExternalCounselImportResult> {
      const raw = asObj(
        await request<unknown>(
          "/api/outside-counsel/import-and-assign",
          jsonInit("POST", {
            ...payload,
            name: payload.name.trim(),
            email: sanitizeDirectoryEmail(payload.email),
            role_summary: payload.role_summary?.trim() || "Outside Counsel",
          }),
        ),
        "external counsel import",
      );
      return {
        counsel_id: reqStr(raw.counsel_id, "counsel_id"),
        name: optStr(raw.name) ?? payload.name,
        firm_name: optStr(raw.firm_name),
        created_new: asBool(raw.created_new, true),
        assigned_to_matter: asBool(raw.assigned_to_matter, false),
        assignment_id: optStr(raw.assignment_id),
      };
    },
  };
}

export type Dec22ParityRepository = ReturnType<typeof createDec22ParityRepository>;
