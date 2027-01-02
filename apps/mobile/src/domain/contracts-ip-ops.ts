import { ContractError } from "./contracts.ts";
import type { AuthorizedRequest } from "./repository.ts";
import { multipartFilename } from "../files/api.ts";
import type { RequestBytes } from "../viewer/contracts.ts";

export const MAX_CONTRACT_DOWNLOAD_BYTES = 20 * 1024 * 1024;

export const CONTRACT_ATTACHMENT_ROLES = [
  "primary_contract",
  "amendment",
  "addendum",
  "annexure",
  "email_approval",
  "board_resolution",
  "purchase_order",
  "statement_of_work",
  "supporting_document",
  "other",
] as const;

export type ContractAttachmentRole = (typeof CONTRACT_ATTACHMENT_ROLES)[number];

export const MAX_IP_DOCUMENT_DOWNLOAD_BYTES = MAX_CONTRACT_DOWNLOAD_BYTES;

function jsonInit(
  method: string,
  body: unknown,
  signal?: AbortSignal,
  extraHeaders?: Record<string, string>,
): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json", ...extraHeaders },
    body: JSON.stringify(body),
    signal,
  };
}

export function generateIpIdempotencyKey(): string {
  const randomUuid = globalThis.crypto?.randomUUID;
  if (typeof randomUuid === "function") {
    return randomUuid.call(globalThis.crypto);
  }
  const hex = "0123456789abcdef";
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  let out = "";
  for (let i = 0; i < 16; i += 1) {
    if (i === 4 || i === 6 || i === 8 || i === 10) out += "-";
    out += hex[(bytes[i] >> 4) & 0xf] + hex[bytes[i] & 0xf];
  }
  return out;
}

export type IpDuplicateConflict = {
  message: string;
  matches: Array<{ id?: string; title: string; identifier?: string | null }>;
};

export function extractIpDuplicateConflict(error: unknown): IpDuplicateConflict | null {
  if (!error || typeof error !== "object") return null;
  const errObj = error as Record<string, unknown>;
  const status =
    typeof errObj.status === "number"
      ? errObj.status
      : typeof errObj.statusCode === "number"
        ? errObj.statusCode
        : null;
  if (status !== 409) return null;
  const rawData = optObj(errObj.data) ?? optObj(errObj.body) ?? null;
  const rawDetail = optObj(errObj.detail) ?? optObj(rawData?.detail) ?? rawData;
  const code =
    optStr(errObj.code) ??
    optStr(rawDetail?.code) ??
    optStr(rawData?.code);
  if (code !== "ip_docket_duplicate") return null;

  const matches: IpDuplicateConflict["matches"] = [];
  const titles = asStrArr(rawDetail?.matching_titles ?? rawData?.matching_titles, 25);
  const ids = asStrArr(rawDetail?.matching_docket_ids ?? rawData?.matching_docket_ids, 25);
  if (titles.length > 0 || ids.length > 0) {
    const count = Math.max(titles.length, ids.length);
    for (let i = 0; i < count; i += 1) {
      matches.push({
        id: ids[i],
        title: titles[i] ?? "Existing trademark docket",
      });
    }
  } else {
    const candidateLists = [
      rawDetail?.matching_dockets,
      rawDetail?.duplicate_dockets,
      rawDetail?.duplicates,
      rawDetail?.existing_dockets,
      rawData?.matching_dockets,
      rawData?.duplicates,
    ];
    const list = candidateLists.find(Array.isArray) as unknown[] | undefined;
    for (const item of (list ?? []).slice(0, 25)) {
      if (typeof item === "string" && item.trim()) {
        matches.push({ title: item.trim() });
      } else {
        const rec = optObj(item);
        if (!rec) continue;
        matches.push({
          id: optStr(rec.id) ?? optStr(rec.docket_id) ?? undefined,
          title:
            optStr(rec.title) ??
            optStr(rec.docket_title) ??
            optStr(rec.name) ??
            "Existing trademark docket",
          identifier: optStr(rec.primary_identifier) ?? optStr(rec.application_number),
        });
      }
    }
  }
  const message =
    optStr(rawDetail?.message) ??
    (error instanceof Error && error.message.trim() ? error.message.trim() : null) ??
    "An active IP docket with identical details already exists. Review existing records or confirm duplicate creation.";
  return { message, matches };
}

export function formatIpAlertBody(rawBody: string | null | undefined): {
  summary: string;
  isUnverifiedDeadline: boolean;
} {
  if (!rawBody || !rawBody.trim()) {
    return { summary: "", isUnverifiedDeadline: false };
  }
  const isUnverifiedDeadline = /not a verified legal deadline/i.test(rawBody);
  const cleaned = rawBody
    // Strip raw web internal route paths like /app/ip?docket=...
    .replace(/\s*\/app\/ip(?:\?[^\s]*)?/gi, "")
    // Strip inline parenthetical disclaimer so UI shows a structured warning badge
    .replace(/\s*\(not a verified legal deadline\)/gi, "")
    // Normalize YYYY-MM-DD dates to DD-MM-YYYY
    .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, "$3-$2-$1")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+\./g, ".")
    .trim();
  return { summary: cleaned, isUnverifiedDeadline };
}

function asObj(v: unknown, label: string): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new ContractError(label);
  return v as Record<string, unknown>;
}

function optObj(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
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

function asStrArr(v: unknown, max = 50): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v.slice(0, max)) {
    if (typeof item === "string" && item.trim()) out.push(item.trim());
    else if (typeof item === "number" && Number.isFinite(item)) out.push(String(item));
  }
  return out;
}

function asNumArr(v: unknown, max = 50): number[] {
  if (!Array.isArray(v)) return [];
  return v
    .slice(0, max)
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n));
}

// --- Contracts Full Parity ---

export type ContractSummary = {
  id: string;
  title: string;
  contract_code: string;
  counterparty_name: string | null;
  contract_type: string;
  status: string;
  jurisdiction: string | null;
  effective_on: string | null;
  expires_on: string | null;
  renewal_on: string | null;
  auto_renewal: boolean;
  currency: string;
  total_value_minor: number | null;
  summary: string | null;
  linked_matter_id: string | null;
  updated_at: string;
};

export type ContractClause = {
  id: string;
  title: string;
  clause_type: string;
  clause_text: string;
  risk_level: string;
  notes: string | null;
};

export type ContractObligationItem = {
  id: string;
  title: string;
  description: string | null;
  due_on: string | null;
  status: string;
  priority: string;
};

export type ContractTermSuggestion = {
  id: string;
  status: string;
  suggested_effective_on: string | null;
  suggested_expires_on: string | null;
  suggested_renewal_on: string | null;
  suggested_duration_months: number | null;
  source_attachment_name: string | null;
  updated_at: string;
};

export type ContractPlaybookRule = {
  id: string;
  rule_name: string;
  clause_type: string;
  expected_position: string;
  severity: string;
};

export type ContractPlaybookHit = {
  rule_id: string;
  rule_name: string;
  clause_type: string;
  severity: string;
  status: string;
  detail: string | null;
  expected_position: string | null;
  found_clause_id?: string | null;
};

export type ContractAttachmentItem = {
  id: string;
  contract_id: string;
  uploaded_by_name: string | null;
  original_filename: string;
  content_type: string | null;
  size_bytes: number;
  sha256_hex: string;
  processing_status: "pending" | "indexed" | "needs_ocr" | "failed";
  extracted_char_count: number;
  extraction_error: string | null;
  attachment_role: ContractAttachmentRole | null;
  parent_attachment_id: string | null;
  document_date: string | null;
  notes: string | null;
  processed_at: string | null;
  latest_job_status: string | null;
  created_at: string;
};

export type ContractRedlineChange = {
  index: number;
  kind: string;
  author: string | null;
  timestamp: string | null;
  text: string;
  paragraph_index: number;
  context_before: string;
  context_after: string;
};

export type ContractRedlineResult = {
  attachment_id: string;
  attachment_name: string;
  paragraph_count: number;
  insertion_count: number;
  deletion_count: number;
  move_count: number;
  uninterpreted_revision_count: number;
  author_counts: Record<string, number>;
  changes: ContractRedlineChange[];
};

export type ContractWorkspace = {
  contract: ContractSummary;
  attachments: ContractAttachmentItem[];
  clauses: ContractClause[];
  obligations: ContractObligationItem[];
  term_suggestions: ContractTermSuggestion[];
  playbook_rules: ContractPlaybookRule[];
  playbook_hits: ContractPlaybookHit[];
};

// --- IP Operations Suite ---

export type IpPortfolioItem = {
  application_id?: string | null;
  docket_id: string;
  mark_name: string;
  application_number: string | null;
  application_numbers: string[];
  filing_phase: string | null;
  docket_status: string | null;
  jurisdiction: string | null;
  office: string | null;
  proprietor_name: string | null;
  proprietors: string[];
  client_name: string | null;
  responsible_lawyer: string | null;
  nice_classes: number[];
  application_date: string | null;
  renewal_due_date: string | null;
  open_deadline_count: number;
  unconfirmed_deadline_count: number;
  overdue_deadline_count: number;
  record_complete: boolean;
  incomplete_reasons: string[];
  registry_sync_state: string | null;
};

export type IpPortfolioCounts = {
  total: number;
  overdue_records: number;
  incomplete_records: number;
  unconfirmed_deadline_records: number;
};

export type IpRenewalItem = {
  id: string;
  docket_id: string;
  title: string;
  primary_identifier: string | null;
  state: string;
  calendar_phase: string;
  renewal_due_on: string | null;
  grace_deadline_on: string | null;
  action_required_code: string;
  action_required: boolean;
  days_until_renewal: number | null;
  days_until_grace_end: number | null;
  state_reconciliation_required: boolean;
};

export type IpDailyQueue = {
  membership_id: string;
  label: string;
  active: boolean;
  capacity_state: "available" | "unavailable";
  // Null means stale source / unknown count. NEVER coerce to 0 (UJ-50-EXC-03).
  assigned_count: number | null;
  critical_count: number | null;
  unacknowledged_count: number | null;
};

export type IpDailyEscalation = {
  coverage_id: string;
  docket_id: string;
  reason: string;
  critical: boolean;
  escalate_to_membership_id: string | null;
};

export type IpDailyDocketState = {
  generated_at: string | null;
  stale_sources: string[];
  counts_are_complete: boolean;
  queues: IpDailyQueue[];
  escalations: IpDailyEscalation[];
};

export type PatentFamilyItem = {
  id: string;
  docket_id: string;
  title: string;
  lifecycle_status: string;
  disclosure_date: string | null;
  disclosure_narrative: string | null;
  is_active: boolean;
  updated_at: string;
};

export type IpWatchHitItem = {
  id: string;
  version: number;
  disposition: string;
  disposition_reason: string | null;
  candidate_mark: string;
  compared_mark: string | null;
  candidate_classes: number[];
  compared_classes: number[];
  application_number: string | null;
  journal_number: string | null;
  published_on: string | null;
  applicant_name: string | null;
  similarity_score: number | null;
  similarity_reasons: string[];
  profile_name: string | null;
  source_url: string | null;
  source_status: "available" | "unavailable" | "stale";
  stale_source_alert: boolean;
  advisory_notice: string | null;
  hit_date: string | null;
};

// --- MOB-011 & MOB-012 Full IP Operations & Patents Types ---

export const TRADEMARK_MARK_KINDS = [
  "word",
  "device",
  "composite",
  "label",
  "colour",
  "shape",
  "sound",
  "other",
] as const;
export type TrademarkMarkKind = (typeof TRADEMARK_MARK_KINDS)[number];

export const TRADEMARK_FILING_PHASES = ["draft", "pre_filing", "filed"] as const;
export type TrademarkFilingPhase = (typeof TRADEMARK_FILING_PHASES)[number];

export const IP_IDENTIFIER_KINDS = [
  "application",
  "registration",
  "opposition",
  "rectification",
  "cancellation",
  "non_use_removal",
  "appeal",
  "court",
] as const;
export type IpIdentifierKind = (typeof IP_IDENTIFIER_KINDS)[number];

export const IP_DOCUMENT_STATES = [
  "draft",
  "review",
  "approved",
  "filed",
  "served",
  "accepted",
  "rejected",
  "superseded",
] as const;
export type IpDocumentState = (typeof IP_DOCUMENT_STATES)[number];

export const IP_MATTER_RELATION_ROLES = [
  "operational",
  "litigation",
  "advisory",
  "appeal",
  "enforcement",
  "billing",
  "other",
] as const;
export type IpMatterRelationRole = (typeof IP_MATTER_RELATION_ROLES)[number];

export const IP_LIFECYCLE_TARGETS = [
  "ready",
  "abandoned",
  "transferred",
  "retired",
  "closed",
] as const;
export type IpLifecycleTargetStatus = (typeof IP_LIFECYCLE_TARGETS)[number];

export const IP_PROSECUTION_EVENT_KINDS = [
  "filing",
  "formalities",
  "examination_report",
  "response",
  "show_cause_hearing",
  "acceptance",
  "publication",
  "registration",
  "renewal",
  "refusal",
  "abandonment",
  "restoration",
] as const;
export type IpProsecutionEventKind = (typeof IP_PROSECUTION_EVENT_KINDS)[number];

export const PATENT_APPLICATION_KINDS = [
  "provisional",
  "complete",
  "convention",
  "pct_international",
  "national_phase",
  "divisional",
  "patent_of_addition",
] as const;
export type PatentApplicationKind = (typeof PATENT_APPLICATION_KINDS)[number];

export const PATENT_PARTY_ROLES = [
  "inventor",
  "applicant",
  "proprietor",
  "agent",
  "licensee",
] as const;
export type PatentPartyRole = (typeof PATENT_PARTY_ROLES)[number];

export const PATENT_PRIORITY_KINDS = [
  "priority",
  "divisional_parent",
  "addition_parent",
  "national_phase_parent",
] as const;
export type PatentPriorityKind = (typeof PATENT_PRIORITY_KINDS)[number];

export const PATENT_EVENT_KINDS = [
  "filing_preparation",
  "filing",
  "publication",
  "examination_request",
  "office_action",
  "response",
  "hearing",
  "amendment",
  "grant",
  "restoration",
] as const;
export type PatentEventKind = (typeof PATENT_EVENT_KINDS)[number];

export type IpNiceClassRecord = {
  number: number;
  kind: "goods" | "services";
  heading: string;
  note: string | null;
};

export type IpNiceClassCatalogue = {
  edition: string;
  in_force_from: string | null;
  attribution: string | null;
  classes: IpNiceClassRecord[];
};

export type IpTrademarkClassRow = {
  class_number: number;
  specification: string;
  nice_edition?: string;
};

export type IpTrademarkParticularVersion = {
  id: string;
  docket_id: string;
  version: number;
  form_key: string;
  form_version: string;
  mark_kind: string;
  representation_json: Record<string, unknown>;
  classes_json: IpTrademarkClassRow[];
  parties_json: Array<{ role: string; name: string }>;
  filing_manifest_json: Array<Record<string, unknown>>;
  readiness_status: string;
  readiness_errors_json: string[];
  finalized_at: string | null;
  created_at: string;
};

export type IpEvidenceCandidate = {
  id: string;
  docket_id: string;
  source_type: string;
  source_id: string;
  evidence_kind: string;
  suggested_link_kind: "correspondence" | "service" | "instruction" | "official_notice";
  status: string;
  accepted_effect: string | null;
  created_at: string;
};

export type IpTitleInterestSummary = {
  id: string;
  interest_type: string;
  party_name: string;
  effective_from: string;
  recordal_status: string;
};

export type IpRelatedObligationSummary = {
  id: string;
  title: string;
  obligation_type: string;
  status: string;
  due_on: string | null;
};

export type IpCostItemSummary = {
  id: string;
  category: string;
  description: string;
  amount_minor: number | null;
  currency: string;
  amount_withheld: boolean;
  reconciliation_status: string;
};

export type IpDocketDetail = {
  id: string;
  matter_id: string | null;
  record_type: string;
  title: string;
  primary_identifier: string | null;
  status: string;
  is_active: boolean;
  lifecycle_version: number;
  lifecycle_reason: string | null;
  lifecycle_outcome: string | null;
  restricted: boolean;
  access_policy_version: number;
  current_version: number;
  source_application_on: string | null;
  source_renewal_due_on: string | null;
  current_particulars: IpTrademarkParticularVersion | null;
  evidence_candidates: IpEvidenceCandidate[];
  title_interests: IpTitleInterestSummary[];
  related_right_obligations: IpRelatedObligationSummary[];
  cost_items: IpCostItemSummary[];
  created_at: string;
  updated_at: string;
};

export type IpAssetRecord = {
  id: string;
  docket_id: string;
  asset_kind: string;
  jurisdiction: string;
  title: string;
};

export type IpTrademarkApplicationRecord = {
  id: string;
  docket_id: string;
  asset_id: string;
  office: string;
  jurisdiction: string;
  filing_phase: string;
  source_pending_identifier_allocation: boolean;
  version: number;
};

export type IpProceedingRecord = {
  id: string;
  docket_id: string;
  application_id: string | null;
  proceeding_kind: string;
  side: string;
  office: string;
  jurisdiction: string;
  stage: string;
  version: number;
};

export type IpIdentifierRecord = {
  id: string;
  docket_id: string;
  identifier_kind: string;
  raw_value: string;
  normalized_value: string;
  office: string;
  jurisdiction: string;
  source: string;
  effective_from: string;
  effective_until: string | null;
  is_primary: boolean;
  application_id: string | null;
  proceeding_id: string | null;
};

export type IpCoreRecords = {
  assets: IpAssetRecord[];
  applications: IpTrademarkApplicationRecord[];
  proceedings: IpProceedingRecord[];
  identifiers: IpIdentifierRecord[];
};

export type IpPortfolioDatesResult = {
  docket_id: string;
  current_version: number;
  source_application_on: string | null;
  source_renewal_due_on: string | null;
  source_application_state: string;
  source_renewal_state: string;
};

export type IpLifecycleImpactRow = {
  impact_kind: string;
  record_id: string;
  current_state: string;
  proposed_outcome: string;
  blocking: boolean;
  blocker_code: string | null;
};

export type IpLifecyclePreview = {
  docket_id: string;
  from_status: string;
  to_status: string;
  expected_lifecycle_version: number;
  impacts: IpLifecycleImpactRow[];
  blocker_codes: string[];
  requires_exception_acknowledgement: boolean;
  reopen_without_child_resurrection: boolean;
};

export type IpLifecycleResult = {
  docket_id: string;
  status: string;
  is_active: boolean;
  lifecycle_version: number;
};

export type IpDocumentVersionRecord = {
  id: string;
  version: number;
  original_filename: string;
  display_name: string;
  content_type: string | null;
  size_bytes: number;
  sha256_hex: string;
  processing_status: string;
  state: IpDocumentState;
  created_at: string;
};

export type IpDocumentRecord = {
  id: string;
  taxonomy_key: string;
  taxonomy_label: string;
  title: string;
  confidentiality: "internal" | "confidential" | "restricted";
  is_privileged: boolean;
  current_version: number;
  created_at: string;
  updated_at: string;
  versions: IpDocumentVersionRecord[];
  retirement: { retired_at: string; retired_by_name: string; reason: string } | null;
  read_only_reason: "retired" | "closed_record" | null;
};

export type IpDocumentTaxonomyEntry = {
  key: string;
  label: string;
  is_active: boolean;
};

export type IpDocumentNamingPreview = {
  pattern: string;
  requested_name: string;
  resolved_name: string;
  conflict_detected: boolean;
  warnings: string[];
  export_safe_name: string;
};

export type IpDocumentRetirementBlocker = {
  kind: string;
  record_id: string;
  label: string;
  status: string | null;
  resolution: string;
};

export type IpDocumentRetirementPreview = {
  document_id: string;
  title: string;
  current_version: number;
  already_retired: boolean;
  may_retire: boolean;
  permission_reason: string | null;
  blockers: IpDocumentRetirementBlocker[];
};

export type IpDocketEventRecord = {
  id: string;
  docket_id: string;
  sequence: number;
  event_kind: string;
  source: string;
  source_reference: string | null;
  effective_at: string;
  entered_at: string;
  responsible_membership_id: string;
  reason: string | null;
  before_phase: string | null;
  after_phase: string | null;
  candidate_status: string;
  created_at: string;
};

export type IpProsecutionWorkspace = {
  docket_id: string;
  lifecycle_status: string;
  lifecycle_version: number;
  current_phase: string;
  registry_freshness: string;
  data_quality_gaps: string[];
  events: IpDocketEventRecord[];
};

export type IpProsecutionEventPreview = {
  docket_id: string;
  lifecycle_version: number;
  current_phase: string;
  proposed_phase: string | null;
  backdated: boolean;
  recalculation_required: boolean;
  unresolved_exception_codes: string[];
};

export type IpSharedHearing = {
  id: string;
  ip_docket_id: string;
  hearing_on: string;
  time_status: "exact" | "session" | "time_not_published";
  hearing_time: string | null;
  session_label: string | null;
  timezone: string;
  hearing_mode: string;
  location_text: string | null;
  meeting_url: string | null;
  forum_name: string;
  judge_name: string | null;
  purpose: string;
  status: "scheduled" | "completed" | "adjourned" | "cancelled";
  outcome_note: string | null;
  responsible_membership_id: string | null;
  created_at: string;
};

export type IpDeadlineRuleSummary = {
  id: string;
  key: string;
  jurisdiction: string;
  stage: string;
  status: string;
};

export type IpCalendarVersionSummary = {
  id: string;
  key: string;
  name: string;
  jurisdiction: string;
  status: string;
};

export type IpLegalDeadline = {
  id: string;
  docket_id: string;
  title: string;
  trigger_kind: string;
  base_date: string | null;
  certainty: string;
  result_on: string | null;
  explanation: string;
  rule_citation: string;
  is_critical: boolean;
  state: string;
  version: number;
  confirmed_at: string | null;
  completed_evidence_ref: string | null;
};

export type IpDeadlineWorkspace = {
  docket_id: string;
  rules: IpDeadlineRuleSummary[];
  eligible_rule_version_ids: string[];
  eligible_responsible_membership_ids: string[];
  calendars: IpCalendarVersionSummary[];
  deadlines: IpLegalDeadline[];
};

export type IpRenewalInstructionRecord = {
  id: string;
  row_version: number;
  decision: "renew" | "do_not_renew" | "defer" | "clarification_required";
  status: string;
  source_channel: string;
  authority_name: string;
  authority_reference: string | null;
  received_at: string;
  updated_at: string;
};

export type IpRenewalTermRecord = {
  id: string;
  docket_id: string;
  term_sequence: number;
  registration_event_id: string;
  renewal_deadline_id: string;
  grace_deadline_id: string | null;
  state: string;
  version: number;
  updated_at: string;
  instructions: IpRenewalInstructionRecord[];
};

export type IpNotificationState = "unread" | "read" | "dismissed";

export type IpRecipientNotification = {
  id: string;
  docket_id: string;
  title: string;
  body: string | null;
  status: IpNotificationState;
  created_at: string;
  read_at: string | null;
};

export type IpAccessGrantRecord = {
  id: string;
  subject_type: "membership" | "team";
  subject_id: string;
  subject_label: string;
  reason: string | null;
  revoked_at: string | null;
  created_at: string;
};

export type IpEthicalWallRecord = {
  id: string;
  subject_type: "membership" | "team";
  subject_id: string;
  subject_label: string;
  reason: string | null;
  revoked_at: string | null;
  created_at: string;
};

export type IpAccessPanel = {
  docket_id: string;
  docket_title: string;
  restricted: boolean;
  access_policy_version: number;
  linked_matter_id: string | null;
  grants: IpAccessGrantRecord[];
  walls: IpEthicalWallRecord[];
  active_internal_membership_count: number;
};

export type IpAccessPreview = {
  docket_id: string;
  access_policy_version: number;
  action: string;
  preview_token: string;
  visibility_gain_count: number;
  visibility_loss_count: number;
  warnings: string[];
};

export type IpMatterLinkRecord = {
  id: string;
  docket_id: string;
  matter_id: string;
  relation_role: IpMatterRelationRole;
  effective_from: string;
  retired_at: string | null;
  reason: string;
  retirement_reason: string | null;
  source_reference: string | null;
  access_mismatch_warning: boolean;
  matter_code: string;
  matter_title: string;
  matter_status: string;
  updated_at: string;
};

export type PatentDocumentSourcePin = {
  kind: "document_version";
  document_id: string;
  document_version_id: string;
  content_sha256: string;
};

export type PatentSourcePin =
  | PatentDocumentSourcePin
  | {
      kind: "registry_snapshot";
      snapshot_id: string;
      raw_sha256: string;
      normalized_sha256: string;
    };

export type PatentFamilyDetail = {
  id: string;
  docket_id: string;
  asset_id: string;
  version: number;
  lifecycle_version: number;
  lifecycle_status: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  facts: {
    title: string;
    client_id: string;
    disclosure_date: string;
    disclosure_narrative: string;
    confidentiality: "restricted";
    source: PatentSourcePin | null;
  };
};

export type PatentIdentifierFact = {
  identifier_kind: "application" | "publication" | "grant";
  raw_value: string;
  source: PatentSourcePin;
};

export type PatentApplicationDetail = {
  id: string;
  docket_id: string;
  family_id: string;
  version: number;
  lifecycle_version: number;
  lifecycle_status: string;
  is_active: boolean;
  prosecution_phase: string;
  created_at: string;
  updated_at: string;
  facts: {
    title: string;
    application_kind: PatentApplicationKind;
    jurisdiction: string;
    office: string;
    filing_date: string | null;
    publication_date: string | null;
    identifiers: PatentIdentifierFact[];
    source_pending_identifier_allocation: boolean;
    source: PatentSourcePin | null;
  };
};

export type PatentPartyRecord = {
  id: string;
  docket_id: string;
  sequence: number;
  is_current: boolean;
  supersedes_party_id: string | null;
  reason: string;
  created_at: string;
  fact: {
    role: PatentPartyRole;
    name: string;
    client_id: string | null;
    address: {
      address_lines: string[];
      city: string;
      region: string | null;
      postal_code: string | null;
      country_code: string;
    };
    effective_from: string;
    effective_until: string | null;
    source: PatentSourcePin | null;
  };
};

export type PatentPriorityRecord = {
  id: string;
  application_id: string;
  parent_application_id: string;
  current_parent_title: string;
  sequence: number;
  relation_kind: PatentPriorityKind;
  priority_date: string;
  withdrawn: boolean;
  is_current: boolean;
  review_flags: string[];
  reason: string;
  created_at: string;
};

export type PatentProsecutionPreview = {
  application_id: string;
  work_sequence: number;
  current_phase: string;
  proposed_phase: string;
  backdated: boolean;
  required_acknowledgements: string[];
  preview_sha256: string;
};

export type PatentProsecutionRecord = {
  id: string;
  application_id: string;
  sequence: number;
  event_kind: PatentEventKind;
  received_on: string;
  effective_on: string;
  before_phase: string;
  after_phase: string;
  reason: string;
  created_at: string;
};

export type PatentProceedingRecord = {
  id: string;
  application_id: string;
  docket_id: string;
  proceeding_kind: string;
  title: string;
  counterparty: string;
  side: "applicant" | "opponent";
  office: string;
  jurisdiction: string;
  version: number;
  stage: string;
  operational: boolean;
  latest_reason: string | null;
  latest_proceeding_number: string | null;
  latest_effective_on: string | null;
};

export type IpDirectoryClient = {
  id: string;
  name: string;
  client_code: string | null;
  status: string;
};

export type IpDirectoryMatter = {
  id: string;
  title: string;
  matter_code: string;
  client_name: string | null;
  status: string;
};

export type IpDirectoryUser = {
  membership_id: string;
  full_name: string;
  email: string;
  role: string;
  membership_active: boolean;
};

export type IpDirectoryTeam = {
  id: string;
  name: string;
  is_active: boolean;
};

// --- Outside Counsel Hub ---

export type OutsideCounselProfile = {
  id: string;
  name: string;
  primary_contact_name: string | null;
  primary_contact_email: string | null;
  primary_contact_phone: string | null;
  firm_city: string | null;
  panel_status: string;
  practice_areas: string[];
  jurisdictions: string[];
  internal_notes?: string | null;
  total_matters_count?: number;
  active_matters_count?: number;
  total_spend_minor?: number;
  approved_spend_minor?: number;
};

export type OutsideCounselAssignmentItem = {
  id: string;
  matter_id: string;
  matter_title: string;
  matter_code: string;
  counsel_id: string;
  counsel_name: string;
  role_summary: string | null;
  budget_amount_minor: number | null;
  fee_agreed_minor: number | null;
  currency: string;
  status: string;
  internal_notes: string | null;
  created_at: string;
  updated_at: string;
};

export type OutsideCounselDetail = {
  profile: OutsideCounselProfile;
  assignments: OutsideCounselAssignmentItem[];
  spend_records: OutsideCounselSpendItem[];
};

export type OutsideCounselSpendItem = {
  id: string;
  matter_id: string;
  counsel_id: string;
  description: string;
  currency: string;
  amount_minor: number;
  status: string;
  billed_on: string | null;
  invoice_reference: string | null;
};

// --- Notification Preferences & Phone Verification ---

export type NotificationPreferencesState = {
  digest_frequency: "immediate" | "daily" | "weekly" | "disabled";
  channels: Record<"in_app" | "email" | "sms" | "whatsapp", boolean>;
  provider_configured: Record<"in_app" | "email" | "sms" | "whatsapp", boolean>;
  event_categories: Record<string, boolean>;
};

export const PHONE_CONSENT_TEXT_VERSION = "2026-11-22";

export type PhoneChannel = "sms" | "whatsapp";

export type PhoneVerificationMode = "outbound_code" | "inbound_whatsapp";

export type PhoneChannelConsent = {
  channel: PhoneChannel;
  opted_in: boolean;
  consent_at: string | null;
  opted_out_at: string | null;
  opt_out_source: string | null;
  tenant_enabled: boolean;
  provider_ready: boolean;
  deliverable: boolean;
  blocked_reason: string | null;
};

export type PhoneContactItem = {
  id: string;
  label: string | null;
  phone_masked: string;
  is_primary: boolean;
  verified: boolean;
  verified_at: string | null;
  verification_pending: boolean;
  verification_channel: PhoneChannel | null;
  verification_mode: PhoneVerificationMode | null;
  verification_expires_at: string | null;
  verification_inbound_code: string | null;
  verification_whatsapp_url: string | null;
  verification_whatsapp_display_number: string | null;
  channels: Record<PhoneChannel, PhoneChannelConsent>;
};

export type PhoneContactStatus = {
  phone_masked: string | null;
  verified: boolean;
  verified_at: string | null;
  verification_pending: boolean;
  verification_channel: PhoneChannel | null;
  verification_mode: PhoneVerificationMode | null;
  verification_expires_at: string | null;
  verification_inbound_code: string | null;
  verification_whatsapp_url: string | null;
  verification_whatsapp_display_number: string | null;
  consent_text_version: string;
  channels: Record<PhoneChannel, PhoneChannelConsent>;
  contacts: PhoneContactItem[];
  max_contacts: number;
};

function decodeContractSummary(raw: unknown): ContractSummary {
  const r = asObj(raw, "contract");
  return {
    id: reqStr(r.id, "contract id"),
    title: optStr(r.title) ?? "Contract",
    contract_code: optStr(r.contract_code) ?? "",
    counterparty_name: optStr(r.counterparty_name),
    contract_type: optStr(r.contract_type) ?? "Commercial",
    status: optStr(r.status) ?? "draft",
    jurisdiction: optStr(r.jurisdiction),
    effective_on: optStr(r.effective_on),
    expires_on: optStr(r.expires_on),
    renewal_on: optStr(r.renewal_on),
    auto_renewal: asBool(r.auto_renewal, false),
    currency: optStr(r.currency) ?? "INR",
    total_value_minor: optNum(r.total_value_minor),
    summary: optStr(r.summary),
    linked_matter_id: optStr(r.linked_matter_id),
    updated_at: optStr(r.updated_at) ?? "",
  };
}

function decodeContractAttachment(
  raw: unknown,
  fallbackContractId = "",
): ContractAttachmentItem {
  const o = asObj(raw, "contract attachment");
  const statusRaw = optStr(o.processing_status);
  const processingStatus: ContractAttachmentItem["processing_status"] =
    statusRaw === "indexed" ||
    statusRaw === "needs_ocr" ||
    statusRaw === "failed"
      ? statusRaw
      : "pending";
  const roleRaw = optStr(o.attachment_role);
  const attachmentRole =
    roleRaw && (CONTRACT_ATTACHMENT_ROLES as readonly string[]).includes(roleRaw)
      ? (roleRaw as ContractAttachmentRole)
      : null;
  const latestJob = optObj(o.latest_job);
  return {
    id: reqStr(o.id, "attachment id"),
    contract_id: optStr(o.contract_id) ?? fallbackContractId,
    uploaded_by_name: optStr(o.uploaded_by_name),
    original_filename: optStr(o.original_filename) ?? "document",
    content_type: optStr(o.content_type),
    size_bytes: optNum(o.size_bytes) ?? 0,
    sha256_hex: optStr(o.sha256_hex) ?? "",
    processing_status: processingStatus,
    extracted_char_count: optNum(o.extracted_char_count) ?? 0,
    extraction_error: optStr(o.extraction_error),
    attachment_role: attachmentRole,
    parent_attachment_id: optStr(o.parent_attachment_id),
    document_date: optStr(o.document_date),
    notes: optStr(o.notes),
    processed_at: optStr(o.processed_at),
    latest_job_status: latestJob ? optStr(latestJob.status) : null,
    created_at: optStr(o.created_at) ?? "",
  };
}

function decodeOutsideCounselProfile(raw: unknown): OutsideCounselProfile {
  const o = asObj(raw, "counsel profile");
  return {
    id: reqStr(o.id, "counsel id"),
    name: optStr(o.name) ?? "Outside counsel",
    primary_contact_name: optStr(o.primary_contact_name),
    primary_contact_email: optStr(o.primary_contact_email),
    primary_contact_phone: optStr(o.primary_contact_phone),
    firm_city: optStr(o.firm_city),
    panel_status: optStr(o.panel_status) ?? "active",
    practice_areas: asStrArr(o.practice_areas),
    jurisdictions: asStrArr(o.jurisdictions),
    internal_notes: optStr(o.internal_notes),
    total_matters_count: optNum(o.total_matters_count) ?? 0,
    active_matters_count: optNum(o.active_matters_count) ?? 0,
    total_spend_minor: optNum(o.total_spend_minor) ?? 0,
    approved_spend_minor: optNum(o.approved_spend_minor) ?? 0,
  };
}

function decodeOutsideCounselAssignment(
  raw: unknown,
): OutsideCounselAssignmentItem {
  const o = asObj(raw, "counsel assignment");
  return {
    id: reqStr(o.id, "assignment id"),
    matter_id: optStr(o.matter_id) ?? "",
    matter_title: optStr(o.matter_title) ?? "Matter",
    matter_code: optStr(o.matter_code) ?? "",
    counsel_id: optStr(o.counsel_id) ?? "",
    counsel_name: optStr(o.counsel_name) ?? "Outside counsel",
    role_summary: optStr(o.role_summary),
    budget_amount_minor: optNum(o.budget_amount_minor),
    fee_agreed_minor: optNum(o.fee_agreed_minor),
    currency: optStr(o.currency) ?? "INR",
    status: optStr(o.status) ?? "approved",
    internal_notes: optStr(o.internal_notes),
    created_at: optStr(o.created_at) ?? "",
    updated_at: optStr(o.updated_at) ?? "",
  };
}

export function decodePlaybookHit(item: unknown): ContractPlaybookHit {
  const o = asObj(item, "playbook hit");
  return {
    rule_id: optStr(o.rule_id) ?? "",
    rule_name: optStr(o.rule_name) ?? "Playbook rule",
    clause_type: optStr(o.clause_type) ?? "general",
    severity: optStr(o.severity) ?? "medium",
    status: optStr(o.status) ?? "flagged",
    detail: optStr(o.detail) ?? optStr(o.summary),
    expected_position: optStr(o.expected_position),
    found_clause_id: optStr(o.found_clause_id),
  };
}

function decodePhoneChannelConsent(raw: unknown, channel: PhoneChannel): PhoneChannelConsent {
  const o = optObj(raw) ?? {};
  return {
    channel,
    opted_in: asBool(o.opted_in, false),
    consent_at: optStr(o.consent_at),
    opted_out_at: optStr(o.opted_out_at),
    opt_out_source: optStr(o.opt_out_source),
    tenant_enabled: asBool(o.tenant_enabled, false),
    provider_ready: asBool(o.provider_ready, false),
    deliverable: asBool(o.deliverable, false),
    blocked_reason: optStr(o.blocked_reason),
  };
}

function decodeVerificationMode(raw: unknown): PhoneVerificationMode | null {
  const mode = optStr(raw);
  if (mode === "outbound_code" || mode === "inbound_whatsapp") {
    return mode;
  }
  return null;
}

function decodePhoneContactItem(raw: unknown): PhoneContactItem {
  const o = asObj(raw, "phone contact item");
  const channels = optObj(o.channels) ?? {};
  const vc = optStr(o.verification_channel);
  return {
    id: reqStr(o.id, "phone contact id"),
    label: optStr(o.label),
    phone_masked: optStr(o.phone_masked) ?? "",
    is_primary: asBool(o.is_primary, false),
    verified: asBool(o.verified, false),
    verified_at: optStr(o.verified_at),
    verification_pending: asBool(o.verification_pending, false),
    verification_channel: vc === "sms" || vc === "whatsapp" ? vc : null,
    verification_mode: decodeVerificationMode(o.verification_mode),
    verification_expires_at: optStr(o.verification_expires_at),
    verification_inbound_code: optStr(o.verification_inbound_code),
    verification_whatsapp_url: optStr(o.verification_whatsapp_url),
    verification_whatsapp_display_number: optStr(
      o.verification_whatsapp_display_number,
    ),
    channels: {
      sms: decodePhoneChannelConsent(channels.sms, "sms"),
      whatsapp: decodePhoneChannelConsent(channels.whatsapp, "whatsapp"),
    },
  };
}

export function decodePhoneContact(raw: unknown): PhoneContactStatus {
  const r = asObj(raw, "phone contact");
  const channels = optObj(r.channels) ?? {};
  const vc = optStr(r.verification_channel);
  return {
    phone_masked: optStr(r.phone_masked),
    verified: asBool(r.verified, false),
    verified_at: optStr(r.verified_at),
    verification_pending: asBool(r.verification_pending, false),
    verification_channel: vc === "sms" || vc === "whatsapp" ? vc : null,
    verification_mode: decodeVerificationMode(r.verification_mode),
    verification_expires_at: optStr(r.verification_expires_at),
    verification_inbound_code: optStr(r.verification_inbound_code),
    verification_whatsapp_url: optStr(r.verification_whatsapp_url),
    verification_whatsapp_display_number: optStr(
      r.verification_whatsapp_display_number,
    ),
    consent_text_version:
      optStr(r.consent_text_version) ?? PHONE_CONSENT_TEXT_VERSION,
    channels: {
      sms: decodePhoneChannelConsent(channels.sms, "sms"),
      whatsapp: decodePhoneChannelConsent(channels.whatsapp, "whatsapp"),
    },
    contacts: asArr(r.contacts, decodePhoneContactItem, 50),
    max_contacts: optNum(r.max_contacts) ?? 10,
  };
}

function extractMarkText(obj: Record<string, unknown> | null): string | null {
  if (!obj) return null;
  const direct =
    optStr(obj.word_mark) ??
    optStr(obj.mark_text) ??
    optStr(obj.mark_name) ??
    optStr(obj.mark) ??
    optStr(obj.title) ??
    optStr(obj.label) ??
    optStr(obj.name);
  if (direct) return direct;
  const wordTerms = asStrArr(obj.word_terms ?? obj.word_terms_json);
  return wordTerms.length > 0 ? wordTerms.join(", ") : null;
}

function extractSimilarityScore(
  simJson: Record<string, unknown> | null,
  row: Record<string, unknown>,
): number | null {
  const scalar =
    optNum(simJson?.score) ??
    optNum(simJson?.overall_score) ??
    optNum(simJson?.similarity_score) ??
    optNum(row.similarity_score);
  if (scalar !== null) return scalar;
  if (Array.isArray(simJson?.word)) {
    let best: number | null = null;
    for (const entry of simJson.word.slice(0, 100)) {
      const wo = optObj(entry);
      const score = wo ? optNum(wo.score) : null;
      if (score !== null && (best === null || score > best)) {
        best = score;
      }
    }
    return best;
  }
  return null;
}

function extractSimilarityReasons(
  simJson: Record<string, unknown> | null,
): string[] {
  if (!simJson) return [];
  const reasons = [
    ...asStrArr(simJson.reasons),
    ...asStrArr(simJson.matched_factors),
    ...asStrArr(simJson.signals),
  ];
  if (Array.isArray(simJson.word)) {
    for (const entry of simJson.word.slice(0, 20)) {
      const wo = optObj(entry);
      if (!wo) continue;
      const term = optStr(wo.term);
      const score = optNum(wo.score);
      const contains = asBool(wo.contains, false);
      if (contains || (score !== null && score >= 0.6)) {
        const pct = score !== null ? ` (${Math.round(score * 100)}%)` : "";
        reasons.push(term ? `Word match: ${term}${pct}` : `Word similarity${pct}`);
      }
    }
  }
  if (Array.isArray(simJson.phonetic)) {
    for (const entry of simJson.phonetic.slice(0, 20)) {
      const po = optObj(entry);
      if (!po || !asBool(po.matched, false)) continue;
      const term = optStr(po.term);
      reasons.push(term ? `Phonetic match: ${term}` : "Phonetic match");
    }
  }
  const overlap = asNumArr(simJson.class_overlap);
  if (overlap.length > 0) {
    reasons.push(
      overlap.length === 1
        ? `Class ${overlap[0]} overlap`
        : `Classes ${overlap.join(", ")} overlap`,
    );
  }
  const propMatches = asStrArr(simJson.proprietor_matches);
  if (propMatches.length > 0) {
    reasons.push(`Proprietor match: ${propMatches.join(", ")}`);
  }
  const deviceObj = optObj(simJson.device);
  if (deviceObj && asBool(deviceObj.matched, false)) {
    reasons.push("Device mark match");
  }
  if (simJson.jurisdiction_match === true) {
    reasons.push("Jurisdiction match");
  }
  return reasons;
}

function decodePatentSource(raw: unknown): PatentSourcePin | null {
  const o = optObj(raw);
  if (!o) return null;
  if (o.kind === "document_version") {
    const docId = optStr(o.document_id);
    const verId = optStr(o.document_version_id);
    const sha = optStr(o.content_sha256);
    if (docId && verId && sha) {
      return {
        kind: "document_version",
        document_id: docId,
        document_version_id: verId,
        content_sha256: sha,
      };
    }
  }
  if (o.kind === "registry_snapshot") {
    const snapId = optStr(o.snapshot_id);
    const rawSha = optStr(o.raw_sha256);
    const normSha = optStr(o.normalized_sha256);
    if (snapId && rawSha && normSha) {
      return {
        kind: "registry_snapshot",
        snapshot_id: snapId,
        raw_sha256: rawSha,
        normalized_sha256: normSha,
      };
    }
  }
  return null;
}

function decodeIpParticularVersion(raw: unknown): IpTrademarkParticularVersion | null {
  const o = optObj(raw);
  if (!o) return null;
  return {
    id: optStr(o.id) ?? "",
    docket_id: optStr(o.docket_id) ?? "",
    version: optNum(o.version) ?? 1,
    form_key: optStr(o.form_key) ?? "TM-A",
    form_version: optStr(o.form_version) ?? "2026.1",
    mark_kind: optStr(o.mark_kind) ?? "word",
    representation_json: optObj(o.representation_json) ?? {},
    classes_json: asArr(o.classes_json, (item) => {
      const c = optObj(item) ?? {};
      return {
        class_number: optNum(c.class_number) ?? 0,
        specification: optStr(c.specification) ?? "",
        nice_edition: optStr(c.nice_edition) ?? undefined,
      };
    }).filter((c) => c.class_number >= 1 && c.class_number <= 45),
    parties_json: asArr(o.parties_json, (item) => {
      const p = optObj(item) ?? {};
      return { role: optStr(p.role) ?? "applicant", name: optStr(p.name) ?? "" };
    }).filter((p) => Boolean(p.name)),
    filing_manifest_json: Array.isArray(o.filing_manifest_json)
      ? o.filing_manifest_json
          .slice(0, 80)
          .map((item) => optObj(item))
          .filter((item): item is Record<string, unknown> => item !== null)
      : [],
    readiness_status: optStr(o.readiness_status) ?? "draft",
    readiness_errors_json: asStrArr(o.readiness_errors_json),
    finalized_at: optStr(o.finalized_at),
    created_at: optStr(o.created_at) ?? "",
  };
}

function decodeIpDocketDetail(raw: unknown, fallbackId = ""): IpDocketDetail {
  const o = asObj(raw, "ip docket");
  const particulars = decodeIpParticularVersion(o.current_particulars);
  const usePriority = optObj(particulars?.representation_json);
  const sourceAppDate =
    optStr(o.source_application_on) ??
    optStr(o.filing_date) ??
    optStr(usePriority?.application_date);
  const sourceRenewalDate = optStr(o.source_renewal_due_on) ?? optStr(o.renewal_due_date);
  return {
    id: optStr(o.id) ?? fallbackId,
    matter_id: optStr(o.matter_id),
    record_type: optStr(o.record_type) ?? optStr(o.ip_type) ?? "trademark",
    title: optStr(o.title) ?? "IP docket",
    primary_identifier: optStr(o.primary_identifier) ?? optStr(o.application_number),
    status: optStr(o.status) ?? "active",
    is_active: asBool(o.is_active, true),
    lifecycle_version: optNum(o.lifecycle_version) ?? 0,
    lifecycle_reason: optStr(o.lifecycle_reason),
    lifecycle_outcome: optStr(o.lifecycle_outcome),
    restricted: asBool(o.restricted, false),
    access_policy_version: optNum(o.access_policy_version) ?? 0,
    current_version: optNum(o.current_version) ?? particulars?.version ?? 1,
    source_application_on: sourceAppDate,
    source_renewal_due_on: sourceRenewalDate,
    current_particulars: particulars,
    evidence_candidates: asArr(o.evidence_candidates, (item) => {
      const c = asObj(item, "evidence candidate");
      const rawLinkKind = optStr(c.suggested_link_kind);
      const suggested_link_kind: IpEvidenceCandidate["suggested_link_kind"] =
        rawLinkKind === "service" ||
        rawLinkKind === "instruction" ||
        rawLinkKind === "official_notice"
          ? rawLinkKind
          : "correspondence";
      return {
        id: optStr(c.id) ?? "",
        docket_id: optStr(c.docket_id) ?? fallbackId,
        source_type: optStr(c.source_type) ?? "document",
        source_id: optStr(c.source_id) ?? "",
        evidence_kind: optStr(c.evidence_kind) ?? "supporting",
        suggested_link_kind,
        status: optStr(c.status) ?? "needs_review",
        accepted_effect: optStr(c.accepted_effect),
        created_at: optStr(c.created_at) ?? "",
      };
    }),
    title_interests: asArr(o.title_interests, (item) => {
      const t = asObj(item, "title interest");
      return {
        id: optStr(t.id) ?? "",
        interest_type: optStr(t.interest_type) ?? "ownership",
        party_name: optStr(t.party_name) ?? "Party",
        effective_from: optStr(t.effective_from) ?? "",
        recordal_status: optStr(t.recordal_status) ?? "not_required",
      };
    }),
    related_right_obligations: asArr(o.related_right_obligations, (item) => {
      const r = asObj(item, "obligation");
      return {
        id: optStr(r.id) ?? "",
        title: optStr(r.title) ?? "Obligation",
        obligation_type: optStr(r.obligation_type) ?? "other",
        status: optStr(r.status) ?? "open",
        due_on: optStr(r.due_on),
      };
    }),
    cost_items: asArr(o.cost_items, (item) => {
      const ci = asObj(item, "cost item");
      return {
        id: optStr(ci.id) ?? "",
        category: optStr(ci.category) ?? "other",
        description: optStr(ci.description) ?? "",
        amount_minor: optNum(ci.amount_minor),
        currency: optStr(ci.currency) ?? "INR",
        amount_withheld: asBool(ci.amount_withheld, false),
        reconciliation_status: optStr(ci.reconciliation_status) ?? "unlinked",
      };
    }),
    created_at: optStr(o.created_at) ?? "",
    updated_at: optStr(o.updated_at) ?? "",
  };
}

function decodeIpDocumentVersion(raw: unknown): IpDocumentVersionRecord {
  const o = asObj(raw, "ip document version");
  const rawState = optStr(o.state);
  const state: IpDocumentState =
    rawState && (IP_DOCUMENT_STATES as readonly string[]).includes(rawState)
      ? (rawState as IpDocumentState)
      : "draft";
  return {
    id: optStr(o.id) ?? "",
    version: optNum(o.version) ?? 1,
    original_filename: optStr(o.original_filename) ?? "document",
    display_name: optStr(o.display_name) ?? optStr(o.original_filename) ?? "document",
    content_type: optStr(o.content_type),
    size_bytes: optNum(o.size_bytes) ?? 0,
    sha256_hex: optStr(o.sha256_hex) ?? "",
    processing_status: optStr(o.processing_status) ?? "pending",
    state,
    created_at: optStr(o.created_at) ?? "",
  };
}

function decodeIpDocument(raw: unknown): IpDocumentRecord {
  const o = asObj(raw, "ip document");
  const rawConf = optStr(o.confidentiality);
  const confidentiality: IpDocumentRecord["confidentiality"] =
    rawConf === "confidential" || rawConf === "restricted" ? rawConf : "internal";
  const ret = optObj(o.retirement);
  const rawRo = optStr(o.read_only_reason);
  return {
    id: reqStr(o.id, "ip document id"),
    taxonomy_key: optStr(o.taxonomy_key) ?? "other",
    taxonomy_label: optStr(o.taxonomy_label) ?? optStr(o.taxonomy_key) ?? "Document",
    title: optStr(o.title) ?? "Untitled document",
    confidentiality,
    is_privileged: asBool(o.is_privileged, false),
    current_version: optNum(o.current_version) ?? 1,
    created_at: optStr(o.created_at) ?? "",
    updated_at: optStr(o.updated_at) ?? "",
    versions: asArr(o.versions, decodeIpDocumentVersion, 100),
    retirement: ret
      ? {
          retired_at: optStr(ret.retired_at) ?? "",
          retired_by_name: optStr(ret.retired_by_name) ?? "Member",
          reason: optStr(ret.reason) ?? "",
        }
      : null,
    read_only_reason:
      rawRo === "retired" || rawRo === "closed_record" ? rawRo : null,
  };
}

function decodeIpDocketEvent(raw: unknown, fallbackDocketId = ""): IpDocketEventRecord {
  const o = asObj(raw, "ip docket event");
  return {
    id: optStr(o.id) ?? "",
    docket_id: optStr(o.docket_id) ?? fallbackDocketId,
    sequence: optNum(o.sequence) ?? 0,
    event_kind: optStr(o.event_kind) ?? "filing",
    source: optStr(o.source) ?? "manual",
    source_reference: optStr(o.source_reference),
    effective_at: optStr(o.effective_at) ?? "",
    entered_at: optStr(o.entered_at) ?? "",
    responsible_membership_id: optStr(o.responsible_membership_id) ?? "",
    reason: optStr(o.reason),
    before_phase: optStr(o.before_phase),
    after_phase: optStr(o.after_phase),
    candidate_status: optStr(o.candidate_status) ?? "confirmed",
    created_at: optStr(o.created_at) ?? "",
  };
}

function decodeIpProceeding(raw: unknown, fallbackDocketId = ""): IpProceedingRecord {
  const o = asObj(raw, "ip proceeding");
  return {
    id: reqStr(o.id, "proceeding id"),
    docket_id: optStr(o.docket_id) ?? fallbackDocketId,
    application_id: optStr(o.application_id),
    proceeding_kind: optStr(o.proceeding_kind) ?? "opposition",
    side: optStr(o.side) ?? "applicant",
    office: optStr(o.office) ?? "",
    jurisdiction: optStr(o.jurisdiction) ?? "IN",
    stage: optStr(o.stage) ?? "draft",
    version: optNum(o.version) ?? 1,
  };
}

function decodeIpSharedHearing(raw: unknown, fallbackDocketId = ""): IpSharedHearing {
  const o = asObj(raw, "ip hearing");
  const rawTs = optStr(o.time_status);
  const time_status: IpSharedHearing["time_status"] =
    rawTs === "exact" || rawTs === "session" ? rawTs : "time_not_published";
  const rawStatus = optStr(o.status);
  const status: IpSharedHearing["status"] =
    rawStatus === "completed" || rawStatus === "adjourned" || rawStatus === "cancelled"
      ? rawStatus
      : "scheduled";
  return {
    id: reqStr(o.id, "hearing id"),
    ip_docket_id: optStr(o.ip_docket_id) ?? optStr(o.target_id) ?? fallbackDocketId,
    hearing_on: optStr(o.hearing_on) ?? "",
    time_status,
    hearing_time: optStr(o.hearing_time),
    session_label: optStr(o.session_label),
    timezone: optStr(o.timezone) ?? "Asia/Kolkata",
    hearing_mode: optStr(o.hearing_mode) ?? "unknown",
    location_text: optStr(o.location_text),
    meeting_url: optStr(o.meeting_url),
    forum_name: optStr(o.forum_name) ?? "Registry forum",
    judge_name: optStr(o.judge_name),
    purpose: optStr(o.purpose) ?? "Hearing",
    status,
    outcome_note: optStr(o.outcome_note),
    responsible_membership_id: optStr(o.responsible_membership_id),
    created_at: optStr(o.created_at) ?? "",
  };
}

function decodeIpLegalDeadline(raw: unknown, fallbackDocketId = ""): IpLegalDeadline {
  const o = asObj(raw, "ip deadline");
  return {
    id: reqStr(o.id, "deadline id"),
    docket_id: optStr(o.docket_id) ?? fallbackDocketId,
    title: optStr(o.title) ?? "Deadline",
    trigger_kind: optStr(o.trigger_kind) ?? "",
    base_date: optStr(o.base_date),
    certainty: optStr(o.certainty) ?? "certain",
    result_on: optStr(o.result_on),
    explanation: optStr(o.explanation) ?? "",
    rule_citation: optStr(o.rule_citation) ?? "",
    is_critical: asBool(o.is_critical, false),
    state: optStr(o.state) ?? "candidate",
    version: optNum(o.version) ?? 1,
    confirmed_at: optStr(o.confirmed_at),
    completed_evidence_ref: optStr(o.completed_evidence_ref),
  };
}

function decodeIpRenewalTerm(raw: unknown, fallbackDocketId = ""): IpRenewalTermRecord {
  const o = asObj(raw, "ip renewal term");
  return {
    id: reqStr(o.id, "renewal term id"),
    docket_id: optStr(o.docket_id) ?? fallbackDocketId,
    term_sequence: optNum(o.term_sequence) ?? 1,
    registration_event_id: optStr(o.registration_event_id) ?? "",
    renewal_deadline_id: optStr(o.renewal_deadline_id) ?? "",
    grace_deadline_id: optStr(o.grace_deadline_id),
    state: optStr(o.state) ?? "due",
    version: optNum(o.version) ?? 1,
    updated_at: optStr(o.updated_at) ?? "",
    instructions: asArr(o.instructions, (item) => {
      const ins = asObj(item, "renewal instruction");
      const dec = optStr(ins.decision);
      const decision: IpRenewalInstructionRecord["decision"] =
        dec === "do_not_renew" || dec === "defer" || dec === "clarification_required"
          ? dec
          : "renew";
      return {
        id: optStr(ins.id) ?? "",
        row_version: optNum(ins.row_version) ?? 1,
        decision,
        status: optStr(ins.status) ?? "pending",
        source_channel: optStr(ins.source_channel) ?? "email",
        authority_name: optStr(ins.authority_name) ?? "",
        authority_reference: optStr(ins.authority_reference),
        received_at: optStr(ins.received_at) ?? "",
        updated_at: optStr(ins.updated_at) ?? "",
      };
    }),
  };
}

function decodeIpNotification(raw: unknown, fallbackDocketId = ""): IpRecipientNotification {
  const o = asObj(raw, "in-app notification");
  const st = optStr(o.status);
  const status: IpNotificationState =
    st === "read" || st === "dismissed" ? st : "unread";
  return {
    id: reqStr(o.id, "notification id"),
    docket_id: optStr(o.docket_id) ?? fallbackDocketId,
    title: optStr(o.title) ?? "IP alert",
    body: optStr(o.body),
    status,
    created_at: optStr(o.created_at) ?? "",
    read_at: optStr(o.read_at),
  };
}

function decodeIpAccessPanel(raw: unknown, fallbackDocketId = ""): IpAccessPanel {
  const o = asObj(raw, "ip access panel");
  return {
    docket_id: optStr(o.docket_id) ?? fallbackDocketId,
    docket_title: optStr(o.docket_title) ?? "IP docket",
    restricted: asBool(o.restricted, false),
    access_policy_version: optNum(o.access_policy_version) ?? 0,
    linked_matter_id: optStr(o.linked_matter_id),
    grants: asArr(o.grants, (item) => {
      const g = asObj(item, "access grant");
      return {
        id: optStr(g.id) ?? "",
        subject_type: optStr(g.subject_type) === "team" ? "team" : "membership",
        subject_id: optStr(g.subject_id) ?? "",
        subject_label: optStr(g.subject_label) ?? "Member",
        reason: optStr(g.reason),
        revoked_at: optStr(g.revoked_at),
        created_at: optStr(g.created_at) ?? "",
      };
    }),
    walls: asArr(o.walls, (item) => {
      const w = asObj(item, "ethical wall");
      return {
        id: optStr(w.id) ?? "",
        subject_type: optStr(w.subject_type) === "team" ? "team" : "membership",
        subject_id: optStr(w.subject_id) ?? "",
        subject_label: optStr(w.subject_label) ?? "Member",
        reason: optStr(w.reason),
        revoked_at: optStr(w.revoked_at),
        created_at: optStr(w.created_at) ?? "",
      };
    }),
    active_internal_membership_count: optNum(o.active_internal_membership_count) ?? 0,
  };
}

function decodeIpMatterLink(raw: unknown, fallbackDocketId = ""): IpMatterLinkRecord {
  const o = asObj(raw, "ip matter link");
  const lifecycle = optObj(o.lifecycle) ?? {};
  const rawRole = optStr(o.relation_role);
  const relation_role: IpMatterRelationRole =
    rawRole && (IP_MATTER_RELATION_ROLES as readonly string[]).includes(rawRole)
      ? (rawRole as IpMatterRelationRole)
      : "operational";
  return {
    id: reqStr(o.id, "matter link id"),
    docket_id: optStr(o.docket_id) ?? fallbackDocketId,
    matter_id: optStr(o.matter_id) ?? optStr(lifecycle.matter_id) ?? "",
    relation_role,
    effective_from: optStr(o.effective_from) ?? "",
    retired_at: optStr(o.retired_at),
    reason: optStr(o.reason) ?? "",
    retirement_reason: optStr(o.retirement_reason),
    source_reference: optStr(o.source_reference),
    access_mismatch_warning: asBool(o.access_mismatch_warning, false),
    matter_code: optStr(lifecycle.matter_code) ?? optStr(o.matter_code) ?? "",
    matter_title:
      optStr(lifecycle.matter_title) ?? optStr(o.matter_title) ?? "Linked matter",
    matter_status:
      optStr(lifecycle.matter_status) ?? optStr(o.matter_status) ?? "active",
    updated_at: optStr(o.updated_at) ?? "",
  };
}

function decodePatentFamilyDetail(raw: unknown, expectedId?: string): PatentFamilyDetail {
  const o = asObj(raw, "patent family");
  let target = o;
  if (!optStr(o.id) && Array.isArray(o.families)) {
    const matched = expectedId
      ? o.families.find((item) => optObj(item)?.id === expectedId)
      : o.families[0];
    target = asObj(matched, "patent family");
  }
  const facts = optObj(target.facts) ?? {};
  return {
    id: reqStr(target.id, "patent family id"),
    docket_id: optStr(target.docket_id) ?? "",
    asset_id: optStr(target.asset_id) ?? "",
    version: optNum(target.version) ?? 1,
    lifecycle_version: optNum(target.lifecycle_version) ?? 0,
    lifecycle_status: optStr(target.lifecycle_status) ?? "active",
    is_active: asBool(target.is_active, true),
    created_at: optStr(target.created_at) ?? "",
    updated_at: optStr(target.updated_at) ?? "",
    facts: {
      title: optStr(facts.title) ?? optStr(target.title) ?? "Patent family",
      client_id: optStr(facts.client_id) ?? "",
      disclosure_date: optStr(facts.disclosure_date) ?? "",
      disclosure_narrative: optStr(facts.disclosure_narrative) ?? "",
      confidentiality: "restricted",
      source: decodePatentSource(facts.source),
    },
  };
}

function decodePatentApplicationDetail(raw: unknown): PatentApplicationDetail {
  const o = asObj(raw, "patent application");
  const facts = optObj(o.facts) ?? {};
  const rawKind = optStr(facts.application_kind);
  const application_kind: PatentApplicationKind =
    rawKind && (PATENT_APPLICATION_KINDS as readonly string[]).includes(rawKind)
      ? (rawKind as PatentApplicationKind)
      : "provisional";
  return {
    id: reqStr(o.id, "patent application id"),
    docket_id: optStr(o.docket_id) ?? "",
    family_id: optStr(o.family_id) ?? "",
    version: optNum(o.version) ?? 1,
    lifecycle_version: optNum(o.lifecycle_version) ?? 0,
    lifecycle_status: optStr(o.lifecycle_status) ?? "active",
    is_active: asBool(o.is_active, true),
    prosecution_phase: optStr(o.prosecution_phase) ?? "disclosure",
    created_at: optStr(o.created_at) ?? "",
    updated_at: optStr(o.updated_at) ?? "",
    facts: {
      title: optStr(facts.title) ?? "Patent application",
      application_kind,
      jurisdiction: optStr(facts.jurisdiction) ?? "IN",
      office: optStr(facts.office) ?? "IP India",
      filing_date: optStr(facts.filing_date),
      publication_date: optStr(facts.publication_date),
      identifiers: asArr(facts.identifiers, (item) => {
        const idObj = asObj(item, "patent identifier");
        const k = optStr(idObj.identifier_kind);
        const identifier_kind: PatentIdentifierFact["identifier_kind"] =
          k === "publication" || k === "grant" ? k : "application";
        const src = decodePatentSource(idObj.source);
        return {
          identifier_kind,
          raw_value: optStr(idObj.raw_value) ?? "",
          source: src ?? {
            kind: "document_version",
            document_id: "",
            document_version_id: "",
            content_sha256: "",
          },
        };
      }).filter((row) => Boolean(row.raw_value)),
      source_pending_identifier_allocation: asBool(
        facts.source_pending_identifier_allocation,
        false,
      ),
      source: decodePatentSource(facts.source),
    },
  };
}

function decodePatentParty(raw: unknown): PatentPartyRecord {
  const o = asObj(raw, "patent party");
  const fact = optObj(o.fact) ?? {};
  const addr = optObj(fact.address) ?? {};
  const rawRole = optStr(fact.role);
  const role: PatentPartyRole =
    rawRole && (PATENT_PARTY_ROLES as readonly string[]).includes(rawRole)
      ? (rawRole as PatentPartyRole)
      : "inventor";
  return {
    id: reqStr(o.id, "patent party id"),
    docket_id: optStr(o.docket_id) ?? "",
    sequence: optNum(o.sequence) ?? 1,
    is_current: asBool(o.is_current, true),
    supersedes_party_id: optStr(o.supersedes_party_id),
    reason: optStr(o.reason) ?? "",
    created_at: optStr(o.created_at) ?? "",
    fact: {
      role,
      name: optStr(fact.name) ?? "",
      client_id: optStr(fact.client_id),
      address: {
        address_lines: asStrArr(addr.address_lines, 5),
        city: optStr(addr.city) ?? "",
        region: optStr(addr.region),
        postal_code: optStr(addr.postal_code),
        country_code: optStr(addr.country_code) ?? "IN",
      },
      effective_from: optStr(fact.effective_from) ?? "",
      effective_until: optStr(fact.effective_until),
      source: decodePatentSource(fact.source),
    },
  };
}

function decodePatentPriority(raw: unknown): PatentPriorityRecord {
  const o = asObj(raw, "patent priority");
  const rawKind = optStr(o.relation_kind);
  const relation_kind: PatentPriorityKind =
    rawKind && (PATENT_PRIORITY_KINDS as readonly string[]).includes(rawKind)
      ? (rawKind as PatentPriorityKind)
      : "priority";
  return {
    id: reqStr(o.id, "patent priority id"),
    application_id: optStr(o.application_id) ?? "",
    parent_application_id: optStr(o.parent_application_id) ?? "",
    current_parent_title: optStr(o.current_parent_title) ?? "Parent application",
    sequence: optNum(o.sequence) ?? 1,
    relation_kind,
    priority_date: optStr(o.priority_date) ?? "",
    withdrawn: asBool(o.withdrawn, false),
    is_current: asBool(o.is_current, true),
    review_flags: asStrArr(o.review_flags, 10),
    reason: optStr(o.reason) ?? "",
    created_at: optStr(o.created_at) ?? "",
  };
}

function decodePatentProsecution(raw: unknown): PatentProsecutionRecord {
  const o = asObj(raw, "patent prosecution event");
  const rawKind = optStr(o.event_kind);
  const event_kind: PatentEventKind =
    rawKind && (PATENT_EVENT_KINDS as readonly string[]).includes(rawKind)
      ? (rawKind as PatentEventKind)
      : "filing";
  return {
    id: reqStr(o.id, "patent prosecution id"),
    application_id: optStr(o.application_id) ?? "",
    sequence: optNum(o.sequence) ?? 1,
    event_kind,
    received_on: optStr(o.received_on) ?? "",
    effective_on: optStr(o.effective_on) ?? "",
    before_phase: optStr(o.before_phase) ?? "disclosure",
    after_phase: optStr(o.after_phase) ?? "filed",
    reason: optStr(o.reason) ?? "",
    created_at: optStr(o.created_at) ?? "",
  };
}

function decodePatentProceeding(raw: unknown): PatentProceedingRecord {
  const o = asObj(raw, "patent proceeding");
  const latest = optObj(o.latest);
  return {
    id: reqStr(o.id, "patent proceeding id"),
    application_id: optStr(o.application_id) ?? "",
    docket_id: optStr(o.docket_id) ?? "",
    proceeding_kind: optStr(o.proceeding_kind) ?? "patent_pre_grant_opposition",
    title: optStr(o.title) ?? "Patent proceeding",
    counterparty: optStr(o.counterparty) ?? "",
    side: optStr(o.side) === "opponent" ? "opponent" : "applicant",
    office: optStr(o.office) ?? "IP India",
    jurisdiction: optStr(o.jurisdiction) ?? "IN",
    version: optNum(o.version) ?? 1,
    stage: optStr(o.stage) ?? "notice_recorded",
    operational: asBool(o.operational, true),
    latest_reason: optStr(latest?.reason),
    latest_proceeding_number: optStr(latest?.proceeding_number),
    latest_effective_on: optStr(latest?.effective_on),
  };
}

// --- Extended IP Suite Parity (MOB-019: Foreign Associates, Madrid/Families, Post-Registration, Registry, Portal) ---

export type IpPortfolioFamilyMember = {
  application_id: string;
  docket_id: string;
  asset_id: string | null;
  office: string | null;
  jurisdiction: string | null;
  filing_phase: string;
  lifecycle_version: number;
  primary_identifier: string | null;
  open_deadline_count: number;
  overdue_deadline_count: number;
};

export type IpPortfolioFamily = {
  grouping: string;
  family_key: string;
  label: string;
  member_count: number;
  distinct_jurisdictions: string[];
  distinct_filing_phases: string[];
  members: IpPortfolioFamilyMember[];
};

export type IpPortfolioFamilyPage = {
  grouping: string;
  families: IpPortfolioFamily[];
  ungrouped_member_count: number;
  limit: number;
  next_cursor: string | null;
};

export type IpForeignAssociateInstructionItem = {
  id: string;
  docket_id: string;
  instruction_thread_key: string;
  instruction_version: number;
  row_version: number;
  target_jurisdiction: string;
  outside_counsel_id: string;
  assignment_id: string | null;
  responsible_membership_id: string;
  budget_policy_reference: string;
  status: string;
  response_due_at: string | null;
  dispatched_at: string | null;
  acknowledged_at: string | null;
  acknowledgement_reference: string | null;
  filing_identifier: string | null;
  filing_reported_at: string | null;
  filing_verified_at: string | null;
  filing_kind: string | null;
  source_reference: string | null;
  updated_at: string;
};

export type IpForeignAssociateReminderItem = {
  id: string;
  event_type: string;
  channel: string;
  status: string;
  scheduled_for: string | null;
  delivered_at: string | null;
  critical: boolean;
};

export type IpForeignAssociateWorkspaceDetail = {
  instruction: IpForeignAssociateInstructionItem;
  docket_title: string;
  docket_lifecycle_version: number;
  associate_name: string;
  delivery_status: string;
  delivered_at: string | null;
  acknowledgement_status: "outstanding" | "received";
  filing_evidence_status: "not_reported" | "reported_unverified" | "verified";
  invoice_status: string | null;
  response_overdue: boolean;
  reminders: IpForeignAssociateReminderItem[];
  transaction_count: number;
  document_count: number;
};

export type IpForeignAssociateCreateOptions = {
  docket_id: string;
  docket_title: string;
  lifecycle_version: number;
  matter_id: string | null;
  matter_title: string | null;
  target_jurisdiction: string | null;
  jurisdictions: Array<{ code: string; name: string; associate_count: number }>;
  associates: Array<{
    id: string;
    name: string;
    firm_city: string | null;
    panel_status: string;
    filing_jurisdictions: string[];
  }>;
  assignment_required: boolean;
  assignments: Array<{
    id: string;
    counsel_id: string;
    counsel_name: string;
    status: string;
    currency: string;
    budget_amount_minor: number;
    compatible_estimate_ids: string[];
  }>;
  estimates: Array<{
    id: string;
    description: string;
    amount_minor: number | null;
    currency: string;
    evidence_reference: string;
  }>;
  client_instructions: Array<{
    id: string;
    submitted_by: string;
    instruction_kind: string;
    instruction_version: number;
  }>;
  documents: Array<{ id: string; title: string; is_privileged: boolean }>;
  blockers: Array<{ code: string; field: string; message: string }>;
};

export type IpMadridRecordItem = {
  id: string;
  docket_id: string;
  record_kind: "international_registration" | "international_designation";
  direction: "outbound" | "inbound";
  parent_registration_id: string | null;
  international_application_number: string | null;
  ir_number: string | null;
  wipo_reference: string;
  holder_name: string;
  mark_name: string;
  office_of_origin: string | null;
  designated_member_code: string | null;
  designated_office: string | null;
  jurisdiction: string | null;
  classes_json: number[];
  wipo_status: string | null;
  national_status: string | null;
  local_agent_name: string | null;
  source_url: string;
  source_reference: string;
  application_date: string | null;
  international_registration_date: string | null;
  renewal_due_date: string | null;
  dependency_end_date: string | null;
  version: number;
  updated_at: string;
};

export type IpMadridWorkspaceDetail = {
  record: IpMadridRecordItem;
  docket_title: string;
  docket_lifecycle_version: number;
  parent: IpMadridRecordItem | null;
  designations: IpMadridRecordItem[];
  data_quality_gaps: string[];
  next_required_actions: string[];
  provider_mode: string;
  unresolved_source_candidate_count: number;
  deadline_count: number;
  event_count: number;
};

export type IpRecordalItem = {
  id: string;
  docket_id: string;
  docket_title: string;
  recordal_type: string;
  legal_basis: string;
  form_code: string;
  parties: Array<{ role: string; name: string; evidence_reference: string | null }>;
  executed_on: string | null;
  effective_on: string | null;
  affected_registration_refs_json: string[];
  affected_classes_json: number[];
  status: string;
  version: number;
  updated_at: string;
};

export type IpRecordalWorkspaceDetail = {
  recordal: IpRecordalItem;
  docket_title: string;
  docket_lifecycle_version: number;
  document_count: number;
  cited_document_count: number;
  registry_workspace_count: number;
  open_deadline_count: number;
};

export type IpRegistryLinkItem = {
  id: string;
  docket_id: string;
  application_id: string | null;
  proceeding_id: string | null;
  provider_key: string;
  office: string;
  jurisdiction: string;
  identifier_kind: string;
  raw_identifier: string;
  normalized_identifier: string;
  source_url: string;
  match_status: "candidate" | "confirmed" | "mismatch" | "retired";
  match_confidence: number;
  freshness_status: "never_succeeded" | "current" | "stale" | "failed" | "blocked";
  last_successful_at: string | null;
  last_error_redacted: string | null;
  version: number;
  updated_at: string;
};

export type IpRegistryWorkspaceItem = {
  link: IpRegistryLinkItem;
  attempt_count: number;
  snapshot_count: number;
  latest_snapshot_at: string | null;
};

export type IpRegistryDiffItem = {
  id: string;
  snapshot_id: string;
  field_path: string;
  change_kind: "added" | "changed" | "removed";
  before_value: string | null;
  after_value: string | null;
  risk_level: "low" | "high";
  risk_reasons: string[];
  resolution_status: "pending" | "accepted" | "rejected" | "mapped" | "deferred";
  resolution_reason: string | null;
  deadline_recalculation_state: string;
  version: number;
};

export type IpLiveRegistryProviderInfo = {
  provider_key: string;
  display_name: string;
  asset_scope: string[];
  automation_mode: string;
  requires_captcha: boolean;
  configured: boolean;
  enabled: boolean;
  cost_note: string;
  coverage_summary: string;
  reason: string | null;
};

export type IpLiveRegistryProvidersSummary = {
  journal_watch_schedule_ist: string;
  tm_journal_documents: number;
  tm_journal_entries: number;
  patent_design_journal_documents: number;
  patent_design_journal_notices: number;
  well_known_tm_count: number;
  registered_gi_count: number;
  gi_journal_documents: number;
  gi_journal_notices: number;
  providers: IpLiveRegistryProviderInfo[];
};

export type IpLiveRegistryHit = {
  source_kind: string;
  source_label: string;
  asset_type: string;
  application_number: string | null;
  title: string;
  applicant_or_proprietor: string | null;
  status: string | null;
  filing_date: string | null;
  publication_date: string | null;
  classes_or_ipc: string[];
  journal_number: string | null;
  legal_status_events: string[];
  family_members: string[];
  source_url: string | null;
  from_cache: boolean;
};

export type IpLiveRegistrySearchResult = {
  asset_type: string;
  jurisdiction: string;
  routing_mode: string;
  live_refresh: boolean;
  live_refresh_pending: boolean;
  retry_after_seconds: number | null;
  vendor_fallback_used: boolean;
  sources_consulted: string[];
  sources_skipped: Record<string, string>;
  total_results: number;
  results: IpLiveRegistryHit[];
  checked_at: string;
};

export type IpOfficialFeedSyncResult = {
  results: Array<{
    source_key: string;
    status: string;
    records_stored: number;
    unchanged: boolean;
    reason: string | null;
  }>;
  synced_at: string;
};

export type IpPortalGrantItem = {
  id: string;
  portal_user_id: string;
  portal_user_email: string;
  portal_user_name: string;
  client_id: string;
  client_name: string;
  ip_docket_record_id: string;
  docket_title: string;
  status: string;
  document_categories: string[];
  expires_at: string | null;
  revoked_at: string | null;
  row_version: number;
  publishable: boolean;
  publication_blocked_reason: string | null;
};

export type IpPortalShareableDocumentItem = {
  document_id: string;
  document_title: string;
  version_number: number;
  version_state: string;
  display_name: string;
  taxonomy_key: string;
  taxonomy_label: string;
};

export type IpPortalClientInstructionItem = {
  id: string;
  docket_id: string;
  docket_title: string;
  publication_id: string;
  instruction_version: number;
  row_version: number;
  instruction_kind: string;
  decision: string;
  status: string;
  note: string;
  submitted_by: string;
  received_at: string;
  acknowledged_at: string | null;
  acknowledgement_reason: string | null;
};

function decodeForeignAssociateInstruction(raw: unknown): IpForeignAssociateInstructionItem {
  const o = asObj(raw, "foreign associate instruction");
  const scope = optObj(o.scope_json);
  return {
    id: reqStr(o.id, "instruction id"),
    docket_id: reqStr(o.docket_id, "docket id"),
    instruction_thread_key: optStr(o.instruction_thread_key) ?? "",
    instruction_version: optNum(o.instruction_version) ?? 1,
    row_version: optNum(o.row_version) ?? 1,
    target_jurisdiction: optStr(o.target_jurisdiction) ?? "INTL",
    outside_counsel_id: optStr(o.outside_counsel_id) ?? "",
    assignment_id: optStr(o.assignment_id),
    responsible_membership_id: optStr(o.responsible_membership_id) ?? "",
    budget_policy_reference: optStr(o.budget_policy_reference) ?? "",
    status: optStr(o.status) ?? "draft",
    response_due_at: optStr(o.response_due_at),
    dispatched_at: optStr(o.dispatched_at),
    acknowledged_at: optStr(o.acknowledged_at),
    acknowledgement_reference: optStr(o.acknowledgement_reference),
    filing_identifier: optStr(o.filing_identifier),
    filing_reported_at: optStr(o.filing_reported_at),
    filing_verified_at: optStr(o.filing_verified_at),
    filing_kind: optStr(scope?.filing_kind),
    source_reference: optStr(scope?.source_reference),
    updated_at: optStr(o.updated_at) ?? "",
  };
}

function decodeMadridRecord(raw: unknown): IpMadridRecordItem {
  const o = asObj(raw, "madrid record");
  return {
    id: reqStr(o.id, "madrid id"),
    docket_id: reqStr(o.docket_id, "docket id"),
    record_kind:
      optStr(o.record_kind) === "international_designation"
        ? "international_designation"
        : "international_registration",
    direction: optStr(o.direction) === "inbound" ? "inbound" : "outbound",
    parent_registration_id: optStr(o.parent_registration_id),
    international_application_number: optStr(o.international_application_number),
    ir_number: optStr(o.ir_number),
    wipo_reference: optStr(o.wipo_reference) ?? "",
    holder_name: optStr(o.holder_name) ?? "",
    mark_name: optStr(o.mark_name) ?? "International mark",
    office_of_origin: optStr(o.office_of_origin),
    designated_member_code: optStr(o.designated_member_code),
    designated_office: optStr(o.designated_office),
    jurisdiction: optStr(o.jurisdiction),
    classes_json: asNumArr(o.classes_json),
    wipo_status: optStr(o.wipo_status),
    national_status: optStr(o.national_status),
    local_agent_name: optStr(o.local_agent_name),
    source_url: optStr(o.source_url) ?? "",
    source_reference: optStr(o.source_reference) ?? "",
    application_date: optStr(o.application_date),
    international_registration_date: optStr(o.international_registration_date),
    renewal_due_date: optStr(o.renewal_due_date),
    dependency_end_date: optStr(o.dependency_end_date),
    version: optNum(o.version) ?? 1,
    updated_at: optStr(o.updated_at) ?? "",
  };
}

function decodeRecordalItem(raw: unknown): IpRecordalItem {
  const o = asObj(raw, "recordal");
  return {
    id: reqStr(o.id, "recordal id"),
    docket_id: reqStr(o.docket_id, "docket id"),
    docket_title: optStr(o.docket_title) ?? "Trademark docket",
    recordal_type: optStr(o.recordal_type) ?? "assignment",
    legal_basis: optStr(o.legal_basis) ?? "",
    form_code: optStr(o.form_code) ?? "",
    parties: asArr(o.parties_json, (p) => {
      const po = asObj(p, "recordal party");
      return {
        role: optStr(po.role) ?? "party",
        name: optStr(po.name) ?? "",
        evidence_reference: optStr(po.evidence_reference),
      };
    }),
    executed_on: optStr(o.executed_on),
    effective_on: optStr(o.effective_on),
    affected_registration_refs_json: asStrArr(o.affected_registration_refs_json),
    affected_classes_json: asNumArr(o.affected_classes_json),
    status: optStr(o.status) ?? "draft",
    version: optNum(o.version) ?? 1,
    updated_at: optStr(o.updated_at) ?? "",
  };
}

function decodeRegistryLink(raw: unknown): IpRegistryLinkItem {
  const o = asObj(raw, "registry link");
  const matchStatusRaw = optStr(o.match_status);
  const freshnessRaw = optStr(o.freshness_status);
  return {
    id: reqStr(o.id, "registry link id"),
    docket_id: reqStr(o.docket_id, "docket id"),
    application_id: optStr(o.application_id),
    proceeding_id: optStr(o.proceeding_id),
    provider_key: optStr(o.provider_key) ?? "ipindia-registry",
    office: optStr(o.office) ?? "IP India",
    jurisdiction: optStr(o.jurisdiction) ?? "IN",
    identifier_kind: optStr(o.identifier_kind) ?? "application",
    raw_identifier: optStr(o.raw_identifier) ?? "",
    normalized_identifier: optStr(o.normalized_identifier) ?? "",
    source_url: optStr(o.source_url) ?? "",
    match_status:
      matchStatusRaw === "confirmed" ||
      matchStatusRaw === "mismatch" ||
      matchStatusRaw === "retired"
        ? matchStatusRaw
        : "candidate",
    match_confidence:
      typeof o.match_confidence === "number"
        ? o.match_confidence
        : Number(o.match_confidence ?? 0) || 0,
    freshness_status:
      freshnessRaw === "current" ||
      freshnessRaw === "stale" ||
      freshnessRaw === "failed" ||
      freshnessRaw === "blocked"
        ? freshnessRaw
        : "never_succeeded",
    last_successful_at: optStr(o.last_successful_at),
    last_error_redacted: optStr(o.last_error_redacted),
    version: optNum(o.version) ?? 1,
    updated_at: optStr(o.updated_at) ?? "",
  };
}

function summarizeDiffValue(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  try {
    const text = JSON.stringify(v);
    return text.length > 180 ? `${text.slice(0, 177)}...` : text;
  } catch {
    return String(v);
  }
}

function decodeRegistryDiff(raw: unknown): IpRegistryDiffItem {
  const o = asObj(raw, "registry diff");
  const changeRaw = optStr(o.change_kind);
  const resRaw = optStr(o.resolution_status);
  return {
    id: reqStr(o.id, "diff id"),
    snapshot_id: optStr(o.snapshot_id) ?? "",
    field_path: optStr(o.field_path) ?? "",
    change_kind:
      changeRaw === "added" || changeRaw === "removed" ? changeRaw : "changed",
    before_value: summarizeDiffValue(o.before_value_json),
    after_value: summarizeDiffValue(o.after_value_json),
    risk_level: optStr(o.risk_level) === "high" ? "high" : "low",
    risk_reasons: asStrArr(o.risk_reasons_json),
    resolution_status:
      resRaw === "accepted" ||
      resRaw === "rejected" ||
      resRaw === "mapped" ||
      resRaw === "deferred"
        ? resRaw
        : "pending",
    resolution_reason: optStr(o.resolution_reason),
    deadline_recalculation_state:
      optStr(o.deadline_recalculation_state) ?? "not_applicable",
    version: optNum(o.version) ?? 1,
  };
}

function decodePortalGrant(raw: unknown): IpPortalGrantItem {
  const o = asObj(raw, "portal ip grant");
  return {
    id: reqStr(o.id, "grant id"),
    portal_user_id: optStr(o.portal_user_id) ?? "",
    portal_user_email: optStr(o.portal_user_email) ?? "",
    portal_user_name: optStr(o.portal_user_name) ?? optStr(o.portal_user_email) ?? "Portal user",
    client_id: optStr(o.client_id) ?? "",
    client_name: optStr(o.client_name) ?? "Client",
    ip_docket_record_id: optStr(o.ip_docket_record_id) ?? "",
    docket_title: optStr(o.docket_title) ?? "IP Docket",
    status: optStr(o.status) ?? "active",
    document_categories: asStrArr(o.document_categories),
    expires_at: optStr(o.expires_at),
    revoked_at: optStr(o.revoked_at),
    row_version: optNum(o.row_version) ?? 1,
    publishable: asBool(o.publishable, false),
    publication_blocked_reason: optStr(o.publication_blocked_reason),
  };
}

function decodePortalInstruction(raw: unknown): IpPortalClientInstructionItem {
  const o = asObj(raw, "portal client instruction");
  return {
    id: reqStr(o.id, "instruction id"),
    docket_id: optStr(o.docket_id) ?? "",
    docket_title: optStr(o.docket_title) ?? "IP Docket",
    publication_id: optStr(o.publication_id) ?? "",
    instruction_version: optNum(o.instruction_version) ?? 1,
    row_version: optNum(o.row_version) ?? 1,
    instruction_kind: optStr(o.instruction_kind) ?? "instruction",
    decision: optStr(o.decision) ?? "",
    status: optStr(o.status) ?? "pending",
    note: optStr(o.note) ?? "",
    submitted_by: optStr(o.submitted_by) ?? "Client",
    received_at: optStr(o.received_at) ?? "",
    acknowledged_at: optStr(o.acknowledged_at),
    acknowledgement_reason: optStr(o.acknowledgement_reason),
  };
}

export function createContractsIpOpsRepository(request: AuthorizedRequest) {
  const get = (path: string, signal?: AbortSignal) =>
    request<unknown>(path, { signal });

  return {
    // --- Contracts ---
    async listContracts(
      q?: string,
      cursor?: string | null,
      signal?: AbortSignal,
    ): Promise<{ contracts: ContractSummary[]; next_cursor: string | null }> {
      const params = new URLSearchParams({ limit: "25" });
      if (q?.trim()) params.set("q", q.trim());
      if (cursor) params.set("cursor", cursor);
      const raw = asObj(await get(`/api/contracts/?${params}`, signal), "contracts");
      return {
        contracts: asArr(raw.contracts, decodeContractSummary),
        next_cursor: optStr(raw.next_cursor),
      };
    },

    async createContract(payload: {
      title: string;
      contract_code: string;
      contract_type: string;
      counterparty_name?: string | null;
      status?: string;
      jurisdiction?: string | null;
      effective_on?: string | null;
      expires_on?: string | null;
      currency?: string;
      summary?: string | null;
    }): Promise<ContractSummary> {
      return decodeContractSummary(
        await request<unknown>("/api/contracts/", jsonInit("POST", payload)),
      );
    },

    async contractWorkspace(contractId: string, signal?: AbortSignal): Promise<ContractWorkspace> {
      const raw = asObj(
        await get(`/api/contracts/${encodeURIComponent(contractId)}/workspace`, signal),
        "contract workspace",
      );
      return {
        contract: decodeContractSummary(raw.contract),
        attachments: asArr(raw.attachments, (item) =>
          decodeContractAttachment(item, contractId),
        ),
        clauses: asArr(raw.clauses, (item) => {
          const o = asObj(item, "clause");
          return {
            id: reqStr(o.id, "clause id"),
            title: optStr(o.title) ?? "Clause",
            clause_type: optStr(o.clause_type) ?? "general",
            clause_text: optStr(o.clause_text) ?? "",
            risk_level: optStr(o.risk_level) ?? "medium",
            notes: optStr(o.notes),
          };
        }),
        obligations: asArr(raw.obligations, (item) => {
          const o = asObj(item, "obligation");
          return {
            id: reqStr(o.id, "obligation id"),
            title: optStr(o.title) ?? "Obligation",
            description: optStr(o.description),
            due_on: optStr(o.due_on),
            status: optStr(o.status) ?? "pending",
            priority: optStr(o.priority) ?? "medium",
          };
        }),
        term_suggestions: asArr(raw.term_suggestions, (item) => {
          const o = asObj(item, "term suggestion");
          return {
            id: reqStr(o.id, "term suggestion id"),
            status: optStr(o.status) ?? "suggested",
            suggested_effective_on: optStr(o.suggested_effective_on),
            suggested_expires_on: optStr(o.suggested_expires_on),
            suggested_renewal_on: optStr(o.suggested_renewal_on),
            suggested_duration_months: optNum(o.suggested_duration_months),
            source_attachment_name: optStr(o.source_attachment_name),
            updated_at: optStr(o.updated_at) ?? "",
          };
        }),
        playbook_rules: asArr(raw.playbook_rules, (item) => {
          const o = asObj(item, "playbook rule");
          return {
            id: reqStr(o.id, "rule id"),
            rule_name: optStr(o.rule_name) ?? "Playbook rule",
            clause_type: optStr(o.clause_type) ?? "general",
            expected_position: optStr(o.expected_position) ?? "",
            severity: optStr(o.severity) ?? "medium",
          };
        }),
        playbook_hits: asArr(raw.playbook_hits, decodePlaybookHit),
      };
    },

    async createContractObligation(
      contractId: string,
      payload: {
        title: string;
        description?: string | null;
        due_on?: string | null;
        priority?: "low" | "medium" | "high";
      },
    ) {
      return asObj(
        await request<unknown>(
          `/api/contracts/${encodeURIComponent(contractId)}/obligations`,
          jsonInit("POST", payload),
        ),
        "created obligation",
      );
    },

    async updateContractObligationStatus(
      contractId: string,
      obligationId: string,
      status: "pending" | "in_progress" | "completed" | "waived",
    ) {
      return asObj(
        await request<unknown>(
          `/api/contracts/${encodeURIComponent(contractId)}/obligations/${encodeURIComponent(obligationId)}`,
          jsonInit("PATCH", { status }),
        ),
        "updated obligation",
      );
    },

    async extractContractClauses(contractId: string) {
      return asObj(
        await request<unknown>(
          `/api/ai/contracts/${encodeURIComponent(contractId)}/clauses/extract`,
          { ...jsonInit("POST", {}), timeoutMs: 90_000 },
        ),
        "extract clauses",
      );
    },

    async extractContractObligations(contractId: string) {
      return asObj(
        await request<unknown>(
          `/api/ai/contracts/${encodeURIComponent(contractId)}/obligations/extract`,
          { ...jsonInit("POST", {}), timeoutMs: 90_000 },
        ),
        "extract obligations",
      );
    },

    async decideContractTerm(
      contractId: string,
      suggestionId: string,
      action: "accept" | "reject",
      expectedUpdatedAt: string,
    ) {
      return asObj(
        await request<unknown>(
          `/api/contracts/${encodeURIComponent(contractId)}/term-suggestions/${encodeURIComponent(suggestionId)}/${action}`,
          jsonInit("POST", { expected_updated_at: expectedUpdatedAt }),
        ),
        "term decision",
      );
    },

    async installDefaultPlaybook(contractId: string): Promise<{ installed: number }> {
      const raw = asObj(
        await request<unknown>(
          `/api/ai/contracts/${encodeURIComponent(contractId)}/playbook/install-default`,
          jsonInit("POST", {}),
        ),
        "install default playbook",
      );
      return { installed: optNum(raw.installed) ?? 0 };
    },

    async compareContractPlaybook(contractId: string): Promise<{
      findings: ContractPlaybookHit[];
      provider: string | null;
      model: string | null;
    }> {
      const raw = asObj(
        await request<unknown>(
          `/api/ai/contracts/${encodeURIComponent(contractId)}/playbook/compare`,
          { ...jsonInit("POST", {}), timeoutMs: 90_000 },
        ),
        "playbook compare",
      );
      return {
        findings: asArr(raw.findings, decodePlaybookHit),
        provider: optStr(raw.provider),
        model: optStr(raw.model),
      };
    },

    async uploadContractAttachment(
      contractId: string,
      file: { name: string; mimeType: string; bytes: Uint8Array },
      meta?: {
        attachment_role?: ContractAttachmentRole | null;
        parent_attachment_id?: string | null;
        document_date?: string | null;
        notes?: string | null;
      },
      signal?: AbortSignal,
    ): Promise<ContractAttachmentItem> {
      const snapshot = new Uint8Array(file.bytes);
      const body = new FormData();
      const part = {
        name: multipartFilename(file.name),
        type: file.mimeType || "application/octet-stream",
        bytes: async () => snapshot,
      };
      body.append("file", part as unknown as Blob);
      if (meta?.attachment_role) {
        body.append("attachment_role", meta.attachment_role);
      }
      if (meta?.parent_attachment_id?.trim()) {
        body.append("parent_attachment_id", meta.parent_attachment_id.trim());
      }
      if (meta?.document_date?.trim()) {
        body.append("document_date", meta.document_date.trim());
      }
      if (meta?.notes?.trim()) {
        body.append("notes", meta.notes.trim());
      }
      try {
        return decodeContractAttachment(
          await request<unknown>(
            `/api/contracts/${encodeURIComponent(contractId)}/attachments`,
            { method: "POST", body, signal },
          ),
          contractId,
        );
      } finally {
        snapshot.fill(0);
      }
    },

    async replaceContractAttachment(
      contractId: string,
      attachmentId: string,
      file: { name: string; mimeType: string; bytes: Uint8Array },
      signal?: AbortSignal,
    ): Promise<ContractAttachmentItem> {
      const snapshot = new Uint8Array(file.bytes);
      const body = new FormData();
      const part = {
        name: multipartFilename(file.name),
        type: file.mimeType || "application/octet-stream",
        bytes: async () => snapshot,
      };
      body.append("file", part as unknown as Blob);
      try {
        return decodeContractAttachment(
          await request<unknown>(
            `/api/contracts/${encodeURIComponent(contractId)}/attachments/${encodeURIComponent(attachmentId)}/replace`,
            { method: "POST", body, signal },
          ),
          contractId,
        );
      } finally {
        snapshot.fill(0);
      }
    },

    async updateContractAttachmentMetadata(
      contractId: string,
      attachmentId: string,
      payload: {
        attachment_role?: ContractAttachmentRole | null;
        parent_attachment_id?: string | null;
        document_date?: string | null;
        notes?: string | null;
      },
    ): Promise<ContractAttachmentItem> {
      return decodeContractAttachment(
        await request<unknown>(
          `/api/contracts/${encodeURIComponent(contractId)}/attachments/${encodeURIComponent(attachmentId)}/metadata`,
          jsonInit("PATCH", payload),
        ),
        contractId,
      );
    },

    async retryContractAttachment(
      contractId: string,
      attachmentId: string,
    ): Promise<ContractAttachmentItem> {
      return decodeContractAttachment(
        await request<unknown>(
          `/api/contracts/${encodeURIComponent(contractId)}/attachments/${encodeURIComponent(attachmentId)}/retry`,
          { method: "POST" },
        ),
        contractId,
      );
    },

    async reindexContractAttachment(
      contractId: string,
      attachmentId: string,
    ): Promise<ContractAttachmentItem> {
      return decodeContractAttachment(
        await request<unknown>(
          `/api/contracts/${encodeURIComponent(contractId)}/attachments/${encodeURIComponent(attachmentId)}/reindex`,
          { method: "POST" },
        ),
        contractId,
      );
    },

    async getContractAttachmentRedline(
      contractId: string,
      attachmentId: string,
      signal?: AbortSignal,
    ): Promise<ContractRedlineResult> {
      const raw = asObj(
        await get(
          `/api/contracts/${encodeURIComponent(contractId)}/attachments/${encodeURIComponent(attachmentId)}/redline`,
          signal,
        ),
        "contract redline",
      );
      const authorCountsRaw = optObj(raw.author_counts) ?? {};
      const authorCounts: Record<string, number> = {};
      for (const [k, v] of Object.entries(authorCountsRaw)) {
        if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
        const n = optNum(v);
        if (n !== null) authorCounts[k] = n;
      }
      return {
        attachment_id: optStr(raw.attachment_id) ?? attachmentId,
        attachment_name: optStr(raw.attachment_name) ?? "document.docx",
        paragraph_count: optNum(raw.paragraph_count) ?? 0,
        insertion_count: optNum(raw.insertion_count) ?? 0,
        deletion_count: optNum(raw.deletion_count) ?? 0,
        move_count: optNum(raw.move_count) ?? 0,
        uninterpreted_revision_count:
          optNum(raw.uninterpreted_revision_count) ?? 0,
        author_counts: authorCounts,
        changes: asArr(raw.changes, (item) => {
          const c = asObj(item, "redline change");
          return {
            index: optNum(c.index) ?? 0,
            kind: optStr(c.kind) ?? "insertion",
            author: optStr(c.author),
            timestamp: optStr(c.timestamp),
            text: typeof c.text === "string" ? c.text : "",
            paragraph_index: optNum(c.paragraph_index) ?? 0,
            context_before:
              typeof c.context_before === "string" ? c.context_before : "",
            context_after:
              typeof c.context_after === "string" ? c.context_after : "",
          };
        }),
      };
    },

    async downloadContractAttachment(
      contractId: string,
      attachmentId: string,
      requestBytes: RequestBytes,
      preview = false,
      signal?: AbortSignal,
    ) {
      const suffix = preview ? "preview" : "download";
      return requestBytes(
        `/api/contracts/${encodeURIComponent(contractId)}/attachments/${encodeURIComponent(attachmentId)}/${suffix}`,
        { maxBytes: MAX_CONTRACT_DOWNLOAD_BYTES, signal },
      );
    },

    // --- IP Operations Suite ---
    async ipReadiness(signal?: AbortSignal) {
      const raw = asObj(await get("/api/ip/readiness", signal), "ip readiness");
      return {
        workspace_available: asBool(raw.workspace_available, false),
        manual_docketing_available: asBool(raw.manual_docketing_available, false),
      };
    },

    async ipPortfolio(
      query?: string,
      cursor?: string | null,
      signal?: AbortSignal,
    ): Promise<{
      rows: IpPortfolioItem[];
      next_cursor: string | null;
      total: number | null;
      counts: IpPortfolioCounts | null;
    }> {
      const params = new URLSearchParams({ limit: "30", include_total: "true" });
      if (query?.trim()) params.set("query", query.trim());
      if (cursor) params.set("cursor", cursor);
      const raw = asObj(await get(`/api/ip/portfolio?${params}`, signal), "ip portfolio");
      const countsObj = optObj(raw.counts);
      return {
        rows: asArr(raw.rows, (item) => {
          const o = asObj(item, "portfolio row");
          const proprietors = asStrArr(o.proprietors);
          const appNumbers = asStrArr(o.application_numbers);
          return {
            application_id: optStr(o.application_id),
            docket_id: reqStr(o.docket_id ?? o.id, "docket id"),
            mark_name:
              optStr(o.docket_title) ??
              optStr(o.asset_title) ??
              optStr(o.mark_name) ??
              optStr(o.title) ??
              "Trademark docket",
            application_number:
              optStr(o.primary_identifier) ??
              appNumbers[0] ??
              optStr(o.application_number),
            application_numbers: appNumbers,
            filing_phase: optStr(o.filing_phase),
            docket_status: optStr(o.docket_status) ?? optStr(o.status),
            jurisdiction: optStr(o.jurisdiction) ?? optStr(o.asset_jurisdiction),
            office: optStr(o.office),
            proprietor_name: proprietors[0] ?? optStr(o.proprietor_name),
            proprietors,
            client_name: optStr(o.client_name),
            responsible_lawyer: optStr(o.responsible_lawyer),
            nice_classes: asNumArr(o.nice_classes),
            application_date:
              optStr(o.source_application_on) ?? optStr(o.application_date),
            renewal_due_date:
              optStr(o.source_renewal_due_on) ?? optStr(o.renewal_due_date),
            open_deadline_count: optNum(o.open_deadline_count) ?? 0,
            unconfirmed_deadline_count: optNum(o.unconfirmed_deadline_count) ?? 0,
            overdue_deadline_count: optNum(o.overdue_deadline_count) ?? 0,
            record_complete: asBool(o.record_complete, true),
            incomplete_reasons: asStrArr(o.incomplete_reasons),
            registry_sync_state: optStr(o.registry_sync_state),
          };
        }),
        next_cursor: optStr(raw.next_cursor),
        total: countsObj ? optNum(countsObj.total) : null,
        counts: countsObj
          ? {
              total: optNum(countsObj.total) ?? 0,
              overdue_records: optNum(countsObj.overdue_records) ?? 0,
              incomplete_records: optNum(countsObj.incomplete_records) ?? 0,
              unconfirmed_deadline_records:
                optNum(countsObj.unconfirmed_deadline_records) ?? 0,
            }
          : null,
      };
    },

    async ipRenewals(signal?: AbortSignal): Promise<{
      items: IpRenewalItem[];
      counts: { total: number; overdue: number; action_required: number; due: number };
    }> {
      const raw = asObj(await get("/api/ip/renewals/portfolio", signal), "ip renewals");
      const c = optObj(raw.counts) ?? {};
      const items = asArr(raw.items, (item) => {
        const o = asObj(item, "renewal item");
        const term = optObj(o.term);
        const renewalDeadline = optObj(o.renewal_deadline);
        const graceDeadline = optObj(o.grace_deadline);
        const actionCode =
          typeof o.action_required === "string"
            ? o.action_required
            : o.action_required === true
              ? "action_required"
              : "none";
        return {
          id:
            optStr(term?.id) ??
            optStr(o.id) ??
            optStr(o.term_id) ??
            optStr(o.docket_id) ??
            "",
          docket_id: optStr(o.docket_id) ?? optStr(term?.docket_id) ?? "",
          title:
            optStr(o.docket_title) ??
            optStr(o.title) ??
            optStr(o.mark_name) ??
            "Trademark renewal",
          primary_identifier:
            optStr(o.primary_identifier) ?? optStr(o.application_number),
          state:
            optStr(o.reporting_state) ??
            optStr(term?.state) ??
            optStr(o.state) ??
            optStr(o.status) ??
            "due",
          calendar_phase: optStr(o.calendar_phase) ?? "due",
          renewal_due_on:
            optStr(renewalDeadline?.result_on) ??
            optStr(o.renewal_due_on) ??
            optStr(o.renewal_due_date),
          grace_deadline_on:
            optStr(graceDeadline?.result_on) ?? optStr(o.grace_deadline_on),
          action_required_code: actionCode,
          action_required: actionCode !== "none",
          days_until_renewal: optNum(o.days_until_renewal),
          days_until_grace_end: optNum(o.days_until_grace_end),
          state_reconciliation_required: asBool(
            o.state_reconciliation_required,
            false,
          ),
        };
      });
      const dueCount =
        optNum(c.due) ??
        (optNum(c.due_for_renewal) ?? 0) +
          (optNum(c.grace_period) ?? 0) +
          (optNum(c.instruction_pending) ?? 0);
      return {
        items,
        counts: {
          total: optNum(c.total) ?? items.length,
          overdue: optNum(c.overdue) ?? 0,
          action_required: optNum(c.action_required) ?? 0,
          due: dueCount,
        },
      };
    },

    async ipDailyDocket(signal?: AbortSignal): Promise<IpDailyDocketState> {
      const raw = asObj(await get("/api/ip/daily-docket", signal), "daily docket");
      return {
        generated_at: optStr(raw.generated_at),
        stale_sources: asStrArr(raw.stale_sources),
        counts_are_complete: asBool(raw.counts_are_complete, true),
        queues: asArr(raw.queues, (q) => {
          const qo = asObj(q, "queue");
          const cap = optStr(qo.capacity_state);
          return {
            membership_id:
              optStr(qo.membership_id) ?? optStr(qo.key) ?? optStr(qo.label) ?? "queue",
            label: optStr(qo.label) ?? optStr(qo.title) ?? "Unassigned queue",
            active: asBool(qo.active, true),
            capacity_state: cap === "unavailable" ? "unavailable" : "available",
            // Preserve null strictly — unknown count must NEVER become 0 (UJ-50-EXC-03).
            assigned_count: optNum(qo.assigned_count),
            critical_count: optNum(qo.critical_count),
            unacknowledged_count: optNum(qo.unacknowledged_count),
          };
        }),
        escalations: asArr(raw.escalations, (e) => {
          const eo = asObj(e, "escalation");
          return {
            coverage_id: optStr(eo.coverage_id) ?? optStr(eo.docket_id) ?? "",
            docket_id: optStr(eo.docket_id) ?? "",
            reason: optStr(eo.reason) ?? "unowned",
            critical: asBool(eo.critical, false),
            escalate_to_membership_id: optStr(eo.escalate_to_membership_id),
          };
        }),
      };
    },

    async ipPatentFamilies(
      q?: string,
      statusScope: "active" | "terminal" | "all" = "active",
      cursor?: string | null,
      signal?: AbortSignal,
    ): Promise<{ families: PatentFamilyItem[]; next_cursor: string | null }> {
      const params = new URLSearchParams({ limit: "30", status_scope: statusScope });
      if (q?.trim()) params.set("q", q.trim());
      if (cursor) params.set("cursor", cursor);
      const raw = asObj(await get(`/api/ip/patents/families?${params}`, signal), "patent families");
      return {
        families: asArr(raw.families, (item) => {
          const o = asObj(item, "patent family");
          const facts = optObj(o.facts) ?? {};
          return {
            id: reqStr(o.id, "family id"),
            docket_id: optStr(o.docket_id) ?? "",
            title: optStr(facts.title) ?? optStr(o.title) ?? "Patent family",
            lifecycle_status: optStr(o.lifecycle_status) ?? "active",
            disclosure_date: optStr(facts.disclosure_date),
            disclosure_narrative: optStr(facts.disclosure_narrative),
            is_active: asBool(o.is_active, true),
            updated_at: optStr(o.updated_at) ?? "",
          };
        }),
        next_cursor: optStr(raw.next_cursor),
      };
    },

    async ipWatchWorkspace(
      hitsCursor?: string | null,
      signal?: AbortSignal,
    ): Promise<{
      profile_total: number;
      hit_total: number;
      next_hits_cursor: string | null;
      hits: IpWatchHitItem[];
    }> {
      const params = new URLSearchParams({ limit: "30", include_total: "true" });
      if (hitsCursor) params.set("hits_cursor", hitsCursor);
      const raw = asObj(await get(`/api/ip/watch?${params}`, signal), "ip watch");

      // Index profiles & publications so hits display real mark, journal, app#, and profile names.
      const profileById = new Map<string, Record<string, unknown>>();
      for (const entry of [
        ...(Array.isArray(raw.profiles) ? raw.profiles : []),
        ...(Array.isArray(raw.hit_profiles) ? raw.hit_profiles : []),
      ]) {
        const po = optObj(entry);
        const pid = po ? optStr(po.id) : null;
        if (po && pid) profileById.set(pid, po);
      }
      const pubById = new Map<string, Record<string, unknown>>();
      if (Array.isArray(raw.publications)) {
        for (const entry of raw.publications) {
          const pub = optObj(entry);
          const id = pub ? optStr(pub.id) : null;
          if (pub && id) pubById.set(id, pub);
        }
      }

      return {
        profile_total: optNum(raw.profile_total) ?? profileById.size,
        hit_total: optNum(raw.hit_total) ?? (Array.isArray(raw.hits) ? raw.hits.length : 0),
        next_hits_cursor: optStr(raw.next_hits_cursor),
        hits: asArr(raw.hits, (item) => {
          const o = asObj(item, "watch hit");
          const candidateJson = optObj(o.candidate_mark_json);
          const comparedJson = optObj(o.compared_mark_json);
          const classesJson = optObj(o.classes_goods_json);
          const simJson = optObj(o.similarity_evidence_json);
          const snapshotJson = optObj(o.source_snapshot_json);
          const pub = optStr(o.publication_id)
            ? (pubById.get(o.publication_id as string) ?? null)
            : null;
          const profile = optStr(o.profile_id)
            ? (profileById.get(o.profile_id as string) ?? null)
            : null;

          const candidateMark =
            extractMarkText(candidateJson) ??
            extractMarkText(pub) ??
            optStr(o.matched_mark) ??
            optStr(o.mark_text) ??
            "Published journal mark";
          const comparedMark =
            extractMarkText(comparedJson) ??
            (profile ? extractMarkText(profile) : null);

          const simScore = extractSimilarityScore(simJson, o);
          const simReasons = extractSimilarityReasons(simJson);
          const srcStatus = optStr(o.source_status);

          return {
            id: reqStr(o.id, "hit id"),
            version: optNum(o.version) ?? 1,
            disposition: optStr(o.disposition) ?? "new",
            disposition_reason: optStr(o.disposition_reason),
            candidate_mark: candidateMark,
            compared_mark: comparedMark,
            candidate_classes: asNumArr(
              classesJson?.classes ??
                snapshotJson?.class_numbers ??
                pub?.class_numbers_json ??
                classesJson?.candidate_classes ??
                candidateJson?.nice_classes ??
                candidateJson?.classes ??
                pub?.nice_classes,
            ),
            compared_classes: asNumArr(
              profile?.class_numbers_json ??
                simJson?.class_overlap ??
                classesJson?.compared_classes ??
                comparedJson?.nice_classes ??
                comparedJson?.classes ??
                profile?.nice_classes,
            ),
            application_number:
              optStr(candidateJson?.application_number) ??
              optStr(pub?.application_number) ??
              optStr(snapshotJson?.application_number) ??
              optStr(o.application_number),
            journal_number:
              optStr(pub?.journal_number) ??
              optStr(snapshotJson?.journal_number) ??
              optStr(o.journal_number),
            published_on:
              optStr(pub?.journal_date) ??
              optStr(snapshotJson?.journal_date) ??
              optStr(pub?.published_on) ??
              optStr(pub?.publication_date) ??
              optStr(snapshotJson?.published_on) ??
              optStr(o.published_on) ??
              optStr(o.hit_date),
            applicant_name:
              optStr(candidateJson?.proprietor_name) ??
              optStr(candidateJson?.applicant_name) ??
              optStr(snapshotJson?.proprietor_name) ??
              optStr(pub?.proprietor_name) ??
              optStr(pub?.applicant_name),
            similarity_score: simScore,
            similarity_reasons: simReasons,
            profile_name:
              optStr(profile?.name) ??
              optStr(profile?.mark_text) ??
              optStr(o.profile_name),
            source_url: optStr(o.source_url) ?? optStr(pub?.source_url),
            source_status:
              srcStatus === "unavailable" || srcStatus === "stale"
                ? srcStatus
                : "available",
            stale_source_alert: asBool(o.stale_source_alert, false),
            advisory_notice: optStr(o.advisory_notice),
            hit_date: optStr(o.hit_date),
          };
        }),
      };
    },

    async decideWatchHit(
      hitId: string,
      payload: {
        expected_version: number;
        disposition:
          | "reviewing"
          | "relevant"
          | "not_relevant"
          | "monitor"
          | "client_instruction"
          | "closed";
        reason: string;
        source_confirmed: boolean;
      },
    ) {
      return asObj(
        await request<unknown>(
          `/api/ip/watch/hits/${encodeURIComponent(hitId)}/disposition`,
          jsonInit("POST", payload),
        ),
        "watch disposition",
      );
    },

    // --- Outside Counsel Directory & Spend ---
    async outsideCounselWorkspace(signal?: AbortSignal): Promise<{
      profiles: OutsideCounselProfile[];
      assignments: OutsideCounselAssignmentItem[];
      spend_records: OutsideCounselSpendItem[];
    }> {
      const raw = asObj(await get("/api/outside-counsel/workspace", signal), "outside counsel");
      return {
        profiles: asArr(raw.profiles, decodeOutsideCounselProfile),
        assignments: asArr(raw.assignments, decodeOutsideCounselAssignment),
        spend_records: asArr(raw.spend_records, (item) => {
          const o = asObj(item, "spend record");
          return {
            id: reqStr(o.id, "spend id"),
            matter_id: optStr(o.matter_id) ?? "",
            counsel_id: optStr(o.counsel_id) ?? "",
            description: optStr(o.description) ?? "",
            currency: optStr(o.currency) ?? "INR",
            amount_minor: optNum(o.amount_minor) ?? 0,
            status: optStr(o.status) ?? "submitted",
            billed_on: optStr(o.billed_on),
            invoice_reference: optStr(o.invoice_reference),
          };
        }),
      };
    },

    async getOutsideCounselDetail(
      counselId: string,
      signal?: AbortSignal,
    ): Promise<OutsideCounselDetail> {
      const raw = asObj(
        await get(
          `/api/outside-counsel/profiles/${encodeURIComponent(counselId)}`,
          signal,
        ),
        "outside counsel detail",
      );
      return {
        profile: decodeOutsideCounselProfile(raw.profile),
        assignments: asArr(raw.assignments, decodeOutsideCounselAssignment),
        spend_records: asArr(raw.spend_records, (item) => {
          const o = asObj(item, "spend record");
          return {
            id: reqStr(o.id, "spend id"),
            matter_id: optStr(o.matter_id) ?? "",
            counsel_id: optStr(o.counsel_id) ?? counselId,
            description: optStr(o.description) ?? "",
            currency: optStr(o.currency) ?? "INR",
            amount_minor: optNum(o.amount_minor) ?? 0,
            status: optStr(o.status) ?? "submitted",
            billed_on: optStr(o.billed_on),
            invoice_reference: optStr(o.invoice_reference),
          };
        }),
      };
    },

    async createOutsideCounsel(payload: {
      name: string;
      primary_contact_name?: string | null;
      primary_contact_email?: string | null;
      primary_contact_phone?: string | null;
      firm_city?: string | null;
      practice_areas?: string[];
      jurisdictions?: string[];
      panel_status?: "active" | "preferred" | "inactive";
      internal_notes?: string | null;
    }): Promise<OutsideCounselProfile> {
      const raw = await request<unknown>(
        "/api/outside-counsel/profiles",
        jsonInit("POST", payload),
      );
      return decodeOutsideCounselProfile(raw);
    },

    async updateOutsideCounsel(
      counselId: string,
      payload: {
        name?: string | null;
        primary_contact_name?: string | null;
        primary_contact_email?: string | null;
        primary_contact_phone?: string | null;
        firm_city?: string | null;
        practice_areas?: string[] | null;
        jurisdictions?: string[] | null;
        panel_status?: "active" | "preferred" | "inactive";
        internal_notes?: string | null;
      },
    ): Promise<OutsideCounselProfile> {
      const raw = await request<unknown>(
        `/api/outside-counsel/profiles/${encodeURIComponent(counselId)}`,
        jsonInit("PATCH", payload),
      );
      return decodeOutsideCounselProfile(raw);
    },

    async assignOutsideCounsel(payload: {
      matter_id: string;
      counsel_id: string;
      role_summary?: string | null;
      budget_amount_minor?: number | null;
      currency?: string;
      status?: "proposed" | "approved" | "active" | "closed";
      internal_notes?: string | null;
    }): Promise<OutsideCounselAssignmentItem> {
      const raw = await request<unknown>(
        "/api/outside-counsel/assignments",
        jsonInit("POST", {
          matter_id: payload.matter_id,
          counsel_id: payload.counsel_id,
          role_summary: payload.role_summary?.trim() || null,
          budget_amount_minor: payload.budget_amount_minor ?? null,
          currency: payload.currency || "INR",
          status: payload.status || "approved",
          internal_notes: payload.internal_notes?.trim() || null,
        }),
      );
      return decodeOutsideCounselAssignment(raw);
    },

    async logOutsideCounselSpend(payload: {
      matter_id: string;
      counsel_id: string;
      description: string;
      amount_minor: number;
      currency?: string;
      invoice_reference?: string | null;
      billed_on?: string | null;
    }) {
      return asObj(
        await request<unknown>("/api/outside-counsel/spend-records", jsonInit("POST", payload)),
        "logged spend",
      );
    },

    // --- Notification Preferences & Phone Channels ---
    async getNotificationPreferences(signal?: AbortSignal): Promise<NotificationPreferencesState> {
      const raw = asObj(await get("/api/notification-preferences", signal), "notification preferences");
      const user = asObj(raw.user ?? {}, "user preferences");
      const ch = asObj(user.channels ?? {}, "channels");
      const prov = asObj(raw.provider_configured ?? {}, "provider_configured");
      const cats = asObj(user.event_categories ?? {}, "event_categories");
      const channelEnabled = (key: string) => {
        const entry = ch[key];
        if (typeof entry === "boolean") return entry;
        if (entry && typeof entry === "object")
          return asBool((entry as Record<string, unknown>).enabled, false);
        return false;
      };
      const categories: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(cats)) {
        if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
        if (typeof v === "boolean") categories[k] = v;
      }
      return {
        digest_frequency:
          (optStr(user.digest_frequency) as NotificationPreferencesState["digest_frequency"]) ??
          "immediate",
        channels: {
          in_app: channelEnabled("in_app"),
          email: channelEnabled("email"),
          sms: channelEnabled("sms"),
          whatsapp: channelEnabled("whatsapp"),
        },
        provider_configured: {
          in_app: asBool(prov.in_app, true),
          email: asBool(prov.email, false),
          sms: asBool(prov.sms, false),
          whatsapp: asBool(prov.whatsapp, false),
        },
        event_categories: categories,
      };
    },

    async updateNotificationPreferences(payload: {
      digest_frequency?: NotificationPreferencesState["digest_frequency"];
      channels?: Partial<Record<"in_app" | "email", boolean>>;
      event_categories?: Record<string, boolean>;
    }) {
      // SMS and WhatsApp consent must go through /api/notification-preferences/phone/consent,
      // never through PATCH /api/notification-preferences (which returns 422 on sms/whatsapp).
      const safePayload: Record<string, unknown> = {};
      if (payload.digest_frequency !== undefined) {
        safePayload.digest_frequency = payload.digest_frequency;
      }
      if (payload.channels !== undefined) {
        const cleanChannels: Record<string, boolean> = {};
        if (typeof payload.channels.in_app === "boolean") {
          cleanChannels.in_app = payload.channels.in_app;
        }
        if (typeof payload.channels.email === "boolean") {
          cleanChannels.email = payload.channels.email;
        }
        if (Object.keys(cleanChannels).length > 0) {
          safePayload.channels = cleanChannels;
        }
      }
      if (payload.event_categories !== undefined) {
        safePayload.event_categories = payload.event_categories;
      }
      return asObj(
        await request<unknown>("/api/notification-preferences", jsonInit("PATCH", safePayload)),
        "updated preferences",
      );
    },

    async sendTestNotification() {
      return asObj(
        await request<unknown>("/api/notification-preferences/test", jsonInit("POST", {})),
        "test notification",
      );
    },

    async getPhoneContact(signal?: AbortSignal): Promise<PhoneContactStatus> {
      return decodePhoneContact(await get("/api/notification-preferences/phone", signal));
    },

    async startPhoneVerification(
      phoneNumber: string,
      channel: PhoneChannel,
    ): Promise<PhoneContactStatus> {
      return decodePhoneContact(
        await request<unknown>(
          "/api/notification-preferences/phone/verification",
          jsonInit("POST", { phone_number: phoneNumber, channel }),
        ),
      );
    },

    async confirmPhoneVerification(code: string): Promise<PhoneContactStatus> {
      return decodePhoneContact(
        await request<unknown>(
          "/api/notification-preferences/phone/verification/confirm",
          jsonInit("POST", { code }),
        ),
      );
    },

    async setPhoneConsent(input: {
      channel: PhoneChannel;
      optedIn: boolean;
      consentTextVersion?: string;
    }): Promise<PhoneContactStatus> {
      return decodePhoneContact(
        await request<unknown>(
          "/api/notification-preferences/phone/consent",
          jsonInit("POST", {
            channel: input.channel,
            opted_in: input.optedIn,
            consent_text_version: input.optedIn ? input.consentTextVersion : undefined,
          }),
        ),
      );
    },

    async removePhoneContact(): Promise<PhoneContactStatus> {
      return decodePhoneContact(
        await request<unknown>("/api/notification-preferences/phone", {
          method: "DELETE",
        }),
      );
    },

    // --- MOB-011 & MOB-012: Trademark Creation & Nice Classes ---
    async getNiceClasses(
      edition?: string,
      signal?: AbortSignal,
    ): Promise<IpNiceClassCatalogue> {
      const path = edition
        ? `/api/ip/nice-classes?${new URLSearchParams({ edition })}`
        : "/api/ip/nice-classes";
      const raw = asObj(await get(path, signal), "nice classes");
      return {
        edition: optStr(raw.edition) ?? "NCL(12-2025)",
        in_force_from: optStr(raw.in_force_from),
        attribution: optStr(raw.attribution),
        classes: asArr(
          raw.classes,
          (item) => {
            const c = asObj(item, "nice class");
            return {
              number: optNum(c.number) ?? 1,
              kind: optStr(c.kind) === "services" ? "services" : "goods",
              heading: optStr(c.heading) ?? "",
              note: optStr(c.note),
            };
          },
          45,
        ),
      };
    },

    async createManualTrademark(payload: {
      title: string;
      matter_id?: string | null;
      restricted?: boolean;
      asset_title: string;
      jurisdiction: string;
      office: string;
      filing_phase: TrademarkFilingPhase;
      source_pending_identifier_allocation: boolean;
      application_number?: {
        raw_value: string;
        source: string;
        effective_from: string;
        is_primary?: boolean;
      } | null;
      mark_kind: TrademarkMarkKind;
      mark_text: string;
      classes: Array<{ class_number: number; specification: string; nice_edition?: string }>;
      nice_edition?: string;
      applicant_name: string;
      evidence_reference: string;
      confirm_duplicate?: boolean;
    }): Promise<{
      docket: IpDocketDetail;
      application_id: string | null;
    }> {
      const body = {
        title: payload.title.trim(),
        matter_id: payload.matter_id?.trim() || null,
        restricted: Boolean(payload.restricted),
        asset_title: payload.asset_title.trim(),
        jurisdiction: payload.jurisdiction.trim(),
        office: payload.office.trim(),
        filing_phase: payload.filing_phase,
        source_pending_identifier_allocation: payload.source_pending_identifier_allocation,
        confirm_duplicate: Boolean(payload.confirm_duplicate),
        application_number: payload.application_number
          ? {
              raw_value: payload.application_number.raw_value.trim(),
              source: payload.application_number.source.trim(),
              effective_from: payload.application_number.effective_from.trim(),
              is_primary: payload.application_number.is_primary ?? true,
            }
          : null,
        particulars: {
          form_key: "TM-A",
          form_version: "2026.1",
          mark_kind: payload.mark_kind,
          representation: {
            text: payload.mark_text.trim(),
            evidence_reference: payload.evidence_reference.trim(),
          },
          classes: payload.classes.map((row) => ({
            class_number: row.class_number,
            specification: row.specification.trim(),
            ...(row.nice_edition || payload.nice_edition
              ? { nice_edition: row.nice_edition ?? payload.nice_edition }
              : {}),
          })),
          use_priority: null,
          parties: [{ role: "applicant", name: payload.applicant_name.trim() }],
          agent: null,
          filing_manifest: [
            {
              key: "representation",
              label: "Mark representation",
              required: true,
              evidence_reference: payload.evidence_reference.trim(),
            },
          ],
        },
      };
      const raw = asObj(
        await request<unknown>(
          "/api/ip/trademark-applications/manual",
          jsonInit("POST", body),
        ),
        "created trademark application",
      );
      const docketObj = optObj(raw.docket) ?? raw;
      const appObj = optObj(raw.application);
      return {
        docket: decodeIpDocketDetail(docketObj),
        application_id: optStr(appObj?.id),
      };
    },

    // --- Full Trademark Docket Read / Edit / Lifecycle ---
    async getIpDocket(
      docketId: string,
      includeInactive = true,
      signal?: AbortSignal,
    ): Promise<IpDocketDetail> {
      const suffix = includeInactive ? "?include_inactive=true" : "";
      const raw = await get(
        `/api/ip/dockets/${encodeURIComponent(docketId)}${suffix}`,
        signal,
      );
      return decodeIpDocketDetail(raw, docketId);
    },

    async getIpDocketCoreRecords(
      docketId: string,
      signal?: AbortSignal,
    ): Promise<IpCoreRecords> {
      const raw = asObj(
        await get(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/core-records`,
          signal,
        ),
        "ip core records",
      );
      return {
        assets: asArr(raw.assets, (item) => {
          const a = asObj(item, "ip asset");
          return {
            id: optStr(a.id) ?? "",
            docket_id: optStr(a.docket_id) ?? docketId,
            asset_kind: optStr(a.asset_kind) ?? "trademark",
            jurisdiction: optStr(a.jurisdiction) ?? "IN",
            title: optStr(a.title) ?? "",
          };
        }),
        applications: asArr(raw.applications, (item) => {
          const app = asObj(item, "trademark application");
          return {
            id: optStr(app.id) ?? "",
            docket_id: optStr(app.docket_id) ?? docketId,
            asset_id: optStr(app.asset_id) ?? "",
            office: optStr(app.office) ?? "",
            jurisdiction: optStr(app.jurisdiction) ?? "IN",
            filing_phase: optStr(app.filing_phase) ?? "draft",
            source_pending_identifier_allocation: asBool(
              app.source_pending_identifier_allocation,
              false,
            ),
            version: optNum(app.version) ?? 1,
          };
        }),
        proceedings: asArr(raw.proceedings, (item) =>
          decodeIpProceeding(item, docketId),
        ),
        identifiers: asArr(raw.identifiers, (item) => {
          const idRow = asObj(item, "ip identifier");
          return {
            id: optStr(idRow.id) ?? "",
            docket_id: optStr(idRow.docket_id) ?? docketId,
            identifier_kind: optStr(idRow.identifier_kind) ?? "application",
            raw_value: optStr(idRow.raw_value) ?? "",
            normalized_value:
              optStr(idRow.normalized_value) ?? optStr(idRow.raw_value) ?? "",
            office: optStr(idRow.office) ?? "",
            jurisdiction: optStr(idRow.jurisdiction) ?? "IN",
            source: optStr(idRow.source) ?? "manual",
            effective_from: optStr(idRow.effective_from) ?? "",
            effective_until: optStr(idRow.effective_until),
            is_primary: asBool(idRow.is_primary, false),
            application_id: optStr(idRow.application_id),
            proceeding_id: optStr(idRow.proceeding_id),
          };
        }),
      };
    },

    async updateIpFilingPhase(
      applicationId: string,
      payload: {
        expected_version: number;
        filing_phase: TrademarkFilingPhase;
        source_pending_identifier_allocation: boolean;
      },
    ): Promise<IpTrademarkApplicationRecord> {
      const raw = asObj(
        await request<unknown>(
          `/api/ip/applications/${encodeURIComponent(applicationId)}/filing-phase`,
          jsonInit("PATCH", payload),
        ),
        "updated filing phase",
      );
      return {
        id: optStr(raw.id) ?? applicationId,
        docket_id: optStr(raw.docket_id) ?? "",
        asset_id: optStr(raw.asset_id) ?? "",
        office: optStr(raw.office) ?? "",
        jurisdiction: optStr(raw.jurisdiction) ?? "IN",
        filing_phase: optStr(raw.filing_phase) ?? payload.filing_phase,
        source_pending_identifier_allocation: asBool(
          raw.source_pending_identifier_allocation,
          payload.source_pending_identifier_allocation,
        ),
        version: optNum(raw.version) ?? payload.expected_version + 1,
      };
    },

    async updateIpPortfolioDates(
      docketId: string,
      payload: {
        expected_current_version: number;
        reason: string;
        application_date?: string | null;
        renewal_due_date?: string | null;
      },
    ): Promise<IpPortfolioDatesResult> {
      const body: Record<string, unknown> = {
        expected_current_version: payload.expected_current_version,
        reason: payload.reason.trim(),
      };
      if (payload.application_date !== undefined) {
        body.application_date = payload.application_date;
      }
      if (payload.renewal_due_date !== undefined) {
        body.renewal_due_date = payload.renewal_due_date;
      }
      const raw = asObj(
        await request<unknown>(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/portfolio-dates`,
          jsonInit("PATCH", body),
        ),
        "portfolio dates",
      );
      return {
        docket_id: optStr(raw.docket_id) ?? docketId,
        current_version: optNum(raw.current_version) ?? payload.expected_current_version,
        source_application_on: optStr(raw.source_application_on),
        source_renewal_due_on: optStr(raw.source_renewal_due_on),
        source_application_state: optStr(raw.source_application_state) ?? "manual",
        source_renewal_state: optStr(raw.source_renewal_state) ?? "manual",
      };
    },

    async createIpDocketVersion(
      docketId: string,
      payload: {
        expected_current_version: number;
        finalize?: boolean;
        form_key?: string;
        form_version?: string;
        mark_kind: TrademarkMarkKind;
        representation: Record<string, unknown>;
        classes: Array<{ class_number: number; specification: string; nice_edition?: string }>;
        parties: Array<{ role: "applicant" | "owner" | "priority_claimant" | "agent"; name: string }>;
        filing_manifest?: Array<{
          key: string;
          label: string;
          required: boolean;
          evidence_reference?: string | null;
        }>;
      },
    ): Promise<IpDocketDetail> {
      const body = {
        expected_current_version: payload.expected_current_version,
        finalize: Boolean(payload.finalize),
        form_key: payload.form_key ?? "TM-A",
        form_version: payload.form_version ?? "2026.1",
        mark_kind: payload.mark_kind,
        representation: payload.representation,
        classes: payload.classes,
        use_priority: null,
        parties: payload.parties,
        agent: null,
        filing_manifest: payload.filing_manifest ?? [],
      };
      return decodeIpDocketDetail(
        await request<unknown>(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/versions`,
          jsonInit("POST", body),
        ),
        docketId,
      );
    },

    async addIpIdentifier(
      docketId: string,
      payload: {
        identifier_kind: IpIdentifierKind;
        raw_value: string;
        office: string;
        jurisdiction: string;
        source: string;
        effective_from: string;
        effective_until?: string | null;
        is_primary?: boolean;
        application_id?: string | null;
        proceeding_id?: string | null;
      },
    ): Promise<{ identifier: IpIdentifierRecord; duplicate_count: number }> {
      const raw = asObj(
        await request<unknown>(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/identifiers`,
          jsonInit("POST", {
            identifier_kind: payload.identifier_kind,
            raw_value: payload.raw_value.trim(),
            office: payload.office.trim(),
            jurisdiction: payload.jurisdiction.trim(),
            source: payload.source.trim(),
            effective_from: payload.effective_from.trim(),
            effective_until: payload.effective_until ?? null,
            is_primary: Boolean(payload.is_primary),
            application_id: payload.application_id ?? null,
            proceeding_id: payload.proceeding_id ?? null,
          }),
        ),
        "created identifier",
      );
      const idObj = optObj(raw.identifier) ?? raw;
      return {
        identifier: {
          id: optStr(idObj.id) ?? "",
          docket_id: optStr(idObj.docket_id) ?? docketId,
          identifier_kind: optStr(idObj.identifier_kind) ?? payload.identifier_kind,
          raw_value: optStr(idObj.raw_value) ?? payload.raw_value,
          normalized_value: optStr(idObj.normalized_value) ?? payload.raw_value,
          office: optStr(idObj.office) ?? payload.office,
          jurisdiction: optStr(idObj.jurisdiction) ?? payload.jurisdiction,
          source: optStr(idObj.source) ?? payload.source,
          effective_from: optStr(idObj.effective_from) ?? payload.effective_from,
          effective_until: optStr(idObj.effective_until),
          is_primary: asBool(idObj.is_primary, Boolean(payload.is_primary)),
          application_id: optStr(idObj.application_id),
          proceeding_id: optStr(idObj.proceeding_id),
        },
        duplicate_count: Array.isArray(raw.duplicate_candidates)
          ? raw.duplicate_candidates.length
          : 0,
      };
    },

    async previewIpDocketLifecycle(
      docketId: string,
      payload: {
        expected_lifecycle_version: number;
        to_status: IpLifecycleTargetStatus;
        effective_at: string;
        reason: string;
        outcome: string;
        evidence_ref: string;
        successor_docket_id?: string | null;
        acknowledged_exception_codes?: string[];
        linked_matter_handling?: "retain" | "reviewed" | "not_linked";
      },
    ): Promise<IpLifecyclePreview> {
      const body = {
        expected_lifecycle_version: payload.expected_lifecycle_version,
        to_status: payload.to_status,
        effective_at: payload.effective_at,
        reason: payload.reason.trim(),
        outcome: payload.outcome.trim(),
        source: "manual_review",
        evidence_ref: payload.evidence_ref.trim(),
        successor_docket_id: payload.successor_docket_id ?? null,
        acknowledged_exception_codes: payload.acknowledged_exception_codes ?? [],
        second_approver_membership_id: null,
        client_report_handling:
          payload.to_status === "transferred" ? "successor" : "retain",
        linked_matter_handling: payload.linked_matter_handling ?? "retain",
      };
      const raw = asObj(
        await request<unknown>(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/lifecycle/preview`,
          jsonInit("POST", body),
        ),
        "lifecycle preview",
      );
      return {
        docket_id: optStr(raw.docket_id) ?? docketId,
        from_status: optStr(raw.from_status) ?? "active",
        to_status: optStr(raw.to_status) ?? payload.to_status,
        expected_lifecycle_version:
          optNum(raw.expected_lifecycle_version) ?? payload.expected_lifecycle_version,
        impacts: asArr(raw.impacts, (item) => {
          const row = asObj(item, "lifecycle impact");
          return {
            impact_kind: optStr(row.impact_kind) ?? "lifecycle_event",
            record_id: optStr(row.record_id) ?? "",
            current_state: optStr(row.current_state) ?? "",
            proposed_outcome: optStr(row.proposed_outcome) ?? "",
            blocking: asBool(row.blocking, false),
            blocker_code: optStr(row.blocker_code),
          };
        }),
        blocker_codes: asStrArr(raw.blocker_codes),
        requires_exception_acknowledgement: asBool(
          raw.requires_exception_acknowledgement,
          false,
        ),
        reopen_without_child_resurrection: asBool(
          raw.reopen_without_child_resurrection,
          false,
        ),
      };
    },

    async applyIpDocketLifecycle(
      docketId: string,
      payload: {
        expected_lifecycle_version: number;
        to_status: IpLifecycleTargetStatus;
        effective_at: string;
        reason: string;
        outcome: string;
        evidence_ref: string;
        successor_docket_id?: string | null;
        acknowledged_exception_codes?: string[];
        linked_matter_handling?: "retain" | "reviewed" | "not_linked";
      },
    ): Promise<IpLifecycleResult> {
      const body = {
        expected_lifecycle_version: payload.expected_lifecycle_version,
        to_status: payload.to_status,
        effective_at: payload.effective_at,
        reason: payload.reason.trim(),
        outcome: payload.outcome.trim(),
        source: "manual_review",
        evidence_ref: payload.evidence_ref.trim(),
        successor_docket_id: payload.successor_docket_id ?? null,
        acknowledged_exception_codes: payload.acknowledged_exception_codes ?? [],
        second_approver_membership_id: null,
        client_report_handling:
          payload.to_status === "transferred" ? "successor" : "retain",
        linked_matter_handling: payload.linked_matter_handling ?? "retain",
      };
      const raw = asObj(
        await request<unknown>(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/lifecycle`,
          jsonInit("POST", body),
        ),
        "lifecycle result",
      );
      return {
        docket_id: optStr(raw.docket_id) ?? docketId,
        status: optStr(raw.status) ?? payload.to_status,
        is_active: asBool(raw.is_active, payload.to_status === "ready"),
        lifecycle_version:
          optNum(raw.lifecycle_version) ?? payload.expected_lifecycle_version + 1,
      };
    },

    // --- IP Documents (Shared by Trademarks & Patents) ---
    async getIpDocumentTaxonomy(
      signal?: AbortSignal,
    ): Promise<IpDocumentTaxonomyEntry[]> {
      const raw = asObj(
        await get("/api/ip/document-taxonomy", signal),
        "ip document taxonomy",
      );
      return asArr(raw.entries, (item) => {
        const e = asObj(item, "taxonomy entry");
        return {
          key: optStr(e.key) ?? "other",
          label: optStr(e.label) ?? optStr(e.key) ?? "Document",
          is_active: asBool(e.is_active, true),
        };
      });
    },

    async listIpDocuments(
      docketId: string,
      includeHistory = false,
      signal?: AbortSignal,
    ): Promise<{ items: IpDocumentRecord[]; next_cursor: string | null }> {
      const params = new URLSearchParams({ docket_id: docketId, limit: "50" });
      if (includeHistory) params.set("include_history", "true");
      const raw = asObj(
        await get(`/api/ip/documents?${params}`, signal),
        "ip documents",
      );
      return {
        items: asArr(raw.items, decodeIpDocument),
        next_cursor: optStr(raw.next_cursor),
      };
    },

    async previewIpDocumentName(payload: {
      asset_type?: "Trademark" | "Patent";
      client_code?: string | null;
      mark?: string | null;
      jurisdiction?: string | null;
      application_no?: string | null;
      proceeding_type?: string | null;
      proceeding_no?: string | null;
      document_type: string;
      document_date?: string | null;
      version: number;
      extension?: string | null;
      existing_names?: string[];
    }): Promise<IpDocumentNamingPreview> {
      const raw = asObj(
        await request<unknown>(
          "/api/ip/documents/naming-preview",
          jsonInit("POST", {
            client_code: payload.client_code?.trim() || null,
            asset_type: payload.asset_type ?? "Trademark",
            mark: payload.mark?.trim() || null,
            jurisdiction: payload.jurisdiction?.trim() || null,
            application_no: payload.application_no?.trim() || null,
            proceeding_type: payload.proceeding_type?.trim() || null,
            proceeding_no: payload.proceeding_no?.trim() || null,
            document_type: payload.document_type.trim(),
            document_date: payload.document_date?.trim() || null,
            version: payload.version,
            extension: payload.extension?.trim() || null,
            existing_names: payload.existing_names ?? [],
          }),
        ),
        "document naming preview",
      );
      return {
        pattern: optStr(raw.pattern) ?? "",
        requested_name: optStr(raw.requested_name) ?? "",
        resolved_name: optStr(raw.resolved_name) ?? "",
        conflict_detected: asBool(raw.conflict_detected, false),
        warnings: asStrArr(raw.warnings),
        export_safe_name: optStr(raw.export_safe_name) ?? optStr(raw.resolved_name) ?? "",
      };
    },

    async uploadIpDocument(
      file: { name: string; mimeType: string; bytes: Uint8Array },
      metadata: {
        docket_id: string;
        taxonomy_key: string;
        title?: string | null;
        confidentiality?: "internal" | "confidential" | "restricted";
        is_privileged?: boolean;
        asset_type?: "Trademark" | "Patent";
        client_code?: string | null;
        mark?: string | null;
        jurisdiction?: string | null;
        application_no?: string | null;
        proceeding_type?: string | null;
        proceeding_no?: string | null;
        document_date?: string | null;
      },
      signal?: AbortSignal,
    ): Promise<IpDocumentRecord> {
      const snapshot = new Uint8Array(file.bytes);
      const body = new FormData();
      const part = {
        name: multipartFilename(file.name),
        type: file.mimeType || "application/octet-stream",
        bytes: async () => snapshot,
      };
      body.append("upload", part as unknown as Blob);
      body.append(
        "metadata_json",
        JSON.stringify({
          taxonomy_key: metadata.taxonomy_key.trim(),
          title: metadata.title?.trim() || null,
          confidentiality: metadata.confidentiality ?? "internal",
          is_privileged: Boolean(metadata.is_privileged),
          client_code: metadata.client_code?.trim() || null,
          asset_type: metadata.asset_type ?? "Trademark",
          mark: metadata.mark?.trim() || null,
          jurisdiction: metadata.jurisdiction?.trim() || null,
          application_no: metadata.application_no?.trim() || null,
          proceeding_type: metadata.proceeding_type?.trim() || null,
          proceeding_no: metadata.proceeding_no?.trim() || null,
          document_date: metadata.document_date?.trim() || null,
          links: [{ target_type: "docket", target_id: metadata.docket_id }],
        }),
      );
      try {
        const raw = asObj(
          await request<unknown>("/api/ip/documents/upload", {
            method: "POST",
            body,
            signal,
          }),
          "uploaded ip document",
        );
        return decodeIpDocument(optObj(raw.document) ?? raw);
      } finally {
        snapshot.fill(0);
      }
    },

    async uploadIpDocumentNewVersion(
      docId: string,
      file: { name: string; mimeType: string; bytes: Uint8Array },
      metadata: {
        expected_current_version: number;
        asset_type?: "Trademark" | "Patent";
        client_code?: string | null;
        mark?: string | null;
        jurisdiction?: string | null;
        application_no?: string | null;
        proceeding_type?: string | null;
        proceeding_no?: string | null;
        document_date?: string | null;
      },
      signal?: AbortSignal,
    ): Promise<IpDocumentRecord> {
      const snapshot = new Uint8Array(file.bytes);
      const body = new FormData();
      const part = {
        name: multipartFilename(file.name),
        type: file.mimeType || "application/octet-stream",
        bytes: async () => snapshot,
      };
      body.append("upload", part as unknown as Blob);
      body.append(
        "metadata_json",
        JSON.stringify({
          expected_current_version: metadata.expected_current_version,
          client_code: metadata.client_code?.trim() || null,
          asset_type: metadata.asset_type ?? "Trademark",
          mark: metadata.mark?.trim() || null,
          jurisdiction: metadata.jurisdiction?.trim() || null,
          application_no: metadata.application_no?.trim() || null,
          proceeding_type: metadata.proceeding_type?.trim() || null,
          proceeding_no: metadata.proceeding_no?.trim() || null,
          document_date: metadata.document_date?.trim() || null,
        }),
      );
      try {
        const raw = asObj(
          await request<unknown>(
            `/api/ip/documents/${encodeURIComponent(docId)}/new-version`,
            { method: "POST", body, signal },
          ),
          "uploaded ip document version",
        );
        return decodeIpDocument(optObj(raw.document) ?? raw);
      } finally {
        snapshot.fill(0);
      }
    },

    async downloadIpDocumentVersion(
      docId: string,
      version: number,
      requestBytes: RequestBytes,
      signal?: AbortSignal,
    ) {
      if (!Number.isSafeInteger(version) || version < 1) {
        throw new ContractError("document version");
      }
      return requestBytes(
        `/api/ip/documents/${encodeURIComponent(docId)}/versions/${version}/download`,
        { maxBytes: MAX_IP_DOCUMENT_DOWNLOAD_BYTES, signal },
      );
    },

    async transitionIpDocumentVersion(
      docId: string,
      version: number,
      payload: {
        expected_current_version: number;
        expected_state: IpDocumentState;
        target_state: IpDocumentState;
      },
    ): Promise<IpDocumentRecord> {
      return decodeIpDocument(
        await request<unknown>(
          `/api/ip/documents/${encodeURIComponent(docId)}/versions/${version}/transition`,
          jsonInit("POST", payload),
        ),
      );
    },

    async getIpDocumentRetirement(
      docId: string,
      signal?: AbortSignal,
    ): Promise<IpDocumentRetirementPreview> {
      const raw = asObj(
        await get(`/api/ip/documents/${encodeURIComponent(docId)}/retirement`, signal),
        "document retirement preview",
      );
      return {
        document_id: optStr(raw.document_id) ?? docId,
        title: optStr(raw.title) ?? "Document",
        current_version: optNum(raw.current_version) ?? 1,
        already_retired: asBool(raw.already_retired, false),
        may_retire: asBool(raw.may_retire, false),
        permission_reason: optStr(raw.permission_reason),
        blockers: asArr(raw.blockers, (item) => {
          const b = asObj(item, "retirement blocker");
          return {
            kind: optStr(b.kind) ?? "source_evidence",
            record_id: optStr(b.record_id) ?? "",
            label: optStr(b.label) ?? "Linked record",
            status: optStr(b.status),
            resolution: optStr(b.resolution) ?? "",
          };
        }),
      };
    },

    async retireIpDocument(
      docId: string,
      payload: { expected_current_version: number; reason: string },
    ): Promise<IpDocumentRecord> {
      return decodeIpDocument(
        await request<unknown>(
          `/api/ip/documents/${encodeURIComponent(docId)}/retire`,
          jsonInit("POST", {
            expected_current_version: payload.expected_current_version,
            reason: payload.reason.trim(),
          }),
        ),
      );
    },

    // --- Proceedings & Prosecution ---
    async getIpProsecution(
      docketId: string,
      signal?: AbortSignal,
    ): Promise<IpProsecutionWorkspace> {
      const raw = asObj(
        await get(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/prosecution`,
          signal,
        ),
        "ip prosecution",
      );
      return {
        docket_id: optStr(raw.docket_id) ?? docketId,
        lifecycle_status: optStr(raw.lifecycle_status) ?? "active",
        lifecycle_version: optNum(raw.lifecycle_version) ?? 0,
        current_phase: optStr(raw.current_phase) ?? "draft",
        registry_freshness: optStr(raw.registry_freshness) ?? "not_configured",
        data_quality_gaps: asStrArr(raw.data_quality_gaps),
        events: asArr(raw.events, (item) => decodeIpDocketEvent(item, docketId)),
      };
    },

    async previewIpProsecutionEvent(
      docketId: string,
      payload: {
        expected_lifecycle_version: number;
        expected_application_version?: number | null;
        application_id?: string | null;
        event_kind: IpProsecutionEventKind;
        source?: "manual" | "registry" | "integration" | "system";
        source_reference?: string | null;
        effective_at: string;
        responsible_membership_id: string;
        reason: string;
        evidence_refs?: string[];
        document_refs?: string[];
        acknowledged_exception_codes?: string[];
      },
    ): Promise<IpProsecutionEventPreview> {
      const body = {
        expected_lifecycle_version: payload.expected_lifecycle_version,
        expected_application_version: payload.expected_application_version ?? null,
        application_id: payload.application_id ?? null,
        event_kind: payload.event_kind,
        source: payload.source ?? "manual",
        source_reference: payload.source_reference?.trim() || null,
        effective_at: payload.effective_at,
        responsible_membership_id: payload.responsible_membership_id,
        reason: payload.reason.trim(),
        evidence_refs: payload.evidence_refs ?? [],
        document_refs: payload.document_refs ?? [],
        candidate_status: "confirmed",
        acknowledged_exception_codes: payload.acknowledged_exception_codes ?? [],
        payload: { deadlines_confirmed: false },
      };
      const raw = asObj(
        await request<unknown>(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/events/preview`,
          jsonInit("POST", body),
        ),
        "prosecution event preview",
      );
      return {
        docket_id: optStr(raw.docket_id) ?? docketId,
        lifecycle_version:
          optNum(raw.lifecycle_version) ?? payload.expected_lifecycle_version,
        current_phase: optStr(raw.current_phase) ?? "draft",
        proposed_phase: optStr(raw.proposed_phase),
        backdated: asBool(raw.backdated, false),
        recalculation_required: asBool(raw.recalculation_required, false),
        unresolved_exception_codes: asStrArr(raw.unresolved_exception_codes),
      };
    },

    async createIpProsecutionEvent(
      docketId: string,
      payload: {
        expected_lifecycle_version: number;
        expected_application_version?: number | null;
        application_id?: string | null;
        event_kind: IpProsecutionEventKind;
        source?: "manual" | "registry" | "integration" | "system";
        source_reference?: string | null;
        effective_at: string;
        responsible_membership_id: string;
        reason: string;
        evidence_refs?: string[];
        document_refs?: string[];
        acknowledged_exception_codes?: string[];
      },
    ): Promise<IpDocketEventRecord> {
      const body = {
        expected_lifecycle_version: payload.expected_lifecycle_version,
        expected_application_version: payload.expected_application_version ?? null,
        application_id: payload.application_id ?? null,
        event_kind: payload.event_kind,
        source: payload.source ?? "manual",
        source_reference: payload.source_reference?.trim() || null,
        effective_at: payload.effective_at,
        responsible_membership_id: payload.responsible_membership_id,
        reason: payload.reason.trim(),
        evidence_refs: payload.evidence_refs ?? [],
        document_refs: payload.document_refs ?? [],
        candidate_status: "confirmed",
        acknowledged_exception_codes: payload.acknowledged_exception_codes ?? [],
        payload: { deadlines_confirmed: false },
      };
      return decodeIpDocketEvent(
        await request<unknown>(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/events`,
          jsonInit("POST", body),
        ),
        docketId,
      );
    },

    async createIpProceeding(
      docketId: string,
      payload: {
        application_id?: string | null;
        proceeding_kind:
          | "opposition"
          | "rectification"
          | "cancellation"
          | "non_use_removal"
          | "appeal"
          | "court";
        side: "applicant" | "opponent" | "claimant" | "respondent" | "other";
        office: string;
        jurisdiction: string;
        stage?: string;
        origin_kind?:
          | "linked_application"
          | "registry_event"
          | "watch_hit"
          | "manual_intake";
        opposition_number?: string | null;
        identifier_source?: string;
        identifier_effective_from?: string;
      },
    ): Promise<IpProceedingRecord> {
      const trimmedNum = payload.opposition_number?.trim() || "";
      const numObj = trimmedNum
        ? {
            raw_value: trimmedNum,
            source: (payload.identifier_source ?? "manual").trim(),
            effective_from: (
              payload.identifier_effective_from ?? new Date().toISOString().slice(0, 10)
            ).trim(),
            is_primary: true,
          }
        : null;
      const body: Record<string, unknown> = {
        application_id: payload.application_id ?? null,
        proceeding_kind: payload.proceeding_kind,
        side: payload.side,
        office: payload.office.trim(),
        jurisdiction: payload.jurisdiction.trim(),
        stage: payload.stage ?? "draft",
        origin_kind: payload.origin_kind ?? "manual_intake",
        source_pending_identifier_allocation: !trimmedNum,
      };
      if (payload.proceeding_kind === "opposition") {
        body.opposition_number = numObj;
      } else {
        body.proceeding_number = numObj;
      }
      return decodeIpProceeding(
        await request<unknown>(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/proceedings`,
          jsonInit("POST", body),
        ),
        docketId,
      );
    },

    async transitionIpProceedingStage(
      docketId: string,
      proceedingId: string,
      payload: {
        expected_lifecycle_version: number;
        expected_proceeding_version: number;
        to_stage: string;
        effective_at: string;
        responsible_membership_id: string;
        reason: string;
        source_reference?: string | null;
        outcome?: string | null;
      },
    ): Promise<IpProceedingRecord> {
      const raw = asObj(
        await request<unknown>(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/proceedings/${encodeURIComponent(proceedingId)}/stage`,
          jsonInit("POST", {
            expected_lifecycle_version: payload.expected_lifecycle_version,
            expected_proceeding_version: payload.expected_proceeding_version,
            to_stage: payload.to_stage.trim(),
            transition_kind: "normal",
            source: "manual",
            source_reference: payload.source_reference?.trim() || null,
            effective_at: payload.effective_at,
            responsible_membership_id: payload.responsible_membership_id,
            reason: payload.reason.trim(),
            evidence_refs: [],
            document_refs: [],
            outcome: payload.outcome?.trim() || null,
          }),
        ),
        "transitioned proceeding",
      );
      return decodeIpProceeding(optObj(raw.proceeding) ?? raw, docketId);
    },

    // --- Hearings, Deadlines, Renewals & In-App Alerts ---
    async listIpHearings(
      docketId: string,
      signal?: AbortSignal,
    ): Promise<IpSharedHearing[]> {
      const raw = asObj(
        await get(
          `/api/ip/hearings?${new URLSearchParams({ docket_id: docketId })}`,
          signal,
        ),
        "ip hearings",
      );
      return asArr(raw.hearings, (item) => decodeIpSharedHearing(item, docketId));
    },

    async createIpHearing(payload: {
      docket_id: string;
      hearing_on: string;
      time_status: "exact" | "session" | "time_not_published";
      hearing_time?: string | null;
      session_label?: string | null;
      timezone?: string;
      forum_name: string;
      judge_name?: string | null;
      purpose: string;
      hearing_mode: "physical" | "virtual" | "hybrid" | "unknown";
      location_text?: string | null;
      meeting_url?: string | null;
      responsible_membership_id?: string | null;
      attendee_membership_ids?: string[];
      reminder_offsets_hours?: number[];
      reminder_channels?: Array<"in_app" | "email" | "sms" | "whatsapp">;
      reminder_recipient_membership_ids?: string[];
    }): Promise<IpSharedHearing> {
      const recipients =
        payload.reminder_recipient_membership_ids ??
        (payload.responsible_membership_id
          ? [payload.responsible_membership_id]
          : []);
      const body: Record<string, unknown> = {
        docket_id: payload.docket_id,
        hearing_on: payload.hearing_on.trim(),
        time_status: payload.time_status,
        hearing_time:
          payload.time_status === "exact" ? (payload.hearing_time ?? null) : null,
        session_label:
          payload.time_status === "session"
            ? (payload.session_label?.trim() || null)
            : null,
        timezone: payload.timezone ?? "Asia/Kolkata",
        forum_name: payload.forum_name.trim(),
        judge_name: payload.judge_name?.trim() || null,
        purpose: payload.purpose.trim(),
        hearing_mode: payload.hearing_mode,
        location_text: payload.location_text?.trim() || null,
        meeting_url:
          payload.hearing_mode === "physical"
            ? null
            : (payload.meeting_url?.trim() || null),
        source: "manual",
        responsible_membership_id: payload.responsible_membership_id ?? null,
        attendee_membership_ids: payload.attendee_membership_ids ?? [],
      };
      if (recipients.length > 0) {
        body.reminder_policy = {
          offsets_hours: payload.reminder_offsets_hours ?? [24, 2],
          channels: payload.reminder_channels ?? ["in_app"],
          recipient_membership_ids: recipients,
          escalation_membership_id: payload.responsible_membership_id ?? null,
          date_reminder_local_time: "18:00:00",
          critical: true,
        };
      }
      return decodeIpSharedHearing(
        await request<unknown>("/api/ip/hearings", jsonInit("POST", body)),
        payload.docket_id,
      );
    },

    async updateIpHearing(
      hearingId: string,
      payload: {
        docket_id: string;
        hearing_on?: string;
        time_status?: "exact" | "session" | "time_not_published";
        hearing_time?: string | null;
        session_label?: string | null;
        status?: "scheduled" | "completed" | "adjourned" | "cancelled";
        outcome_note?: string | null;
      },
    ): Promise<IpSharedHearing> {
      return decodeIpSharedHearing(
        await request<unknown>(
          `/api/ip/hearings/${encodeURIComponent(hearingId)}`,
          jsonInit("PATCH", payload),
        ),
        payload.docket_id,
      );
    },

    async getIpDeadlineWorkspace(
      docketId: string,
      signal?: AbortSignal,
    ): Promise<IpDeadlineWorkspace> {
      const raw = asObj(
        await get(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/deadline-workspace`,
          signal,
        ),
        "ip deadline workspace",
      );
      return {
        docket_id: optStr(raw.docket_id) ?? docketId,
        rules: asArr(raw.rules, (item) => {
          const r = asObj(item, "deadline rule");
          return {
            id: optStr(r.id) ?? "",
            key: optStr(r.key) ?? "",
            jurisdiction: optStr(r.jurisdiction) ?? "IN",
            stage: optStr(r.stage) ?? "",
            status: optStr(r.status) ?? "active",
          };
        }),
        eligible_rule_version_ids: asStrArr(raw.eligible_rule_version_ids, 200),
        eligible_responsible_membership_ids: asStrArr(
          raw.eligible_responsible_membership_ids,
          200,
        ),
        calendars: asArr(raw.calendars, (item) => {
          const c = asObj(item, "calendar");
          return {
            id: optStr(c.id) ?? "",
            key: optStr(c.key) ?? "",
            name: optStr(c.name) ?? "Working calendar",
            jurisdiction: optStr(c.jurisdiction) ?? "IN",
            status: optStr(c.status) ?? "active",
          };
        }),
        deadlines: asArr(raw.deadlines, (item) =>
          decodeIpLegalDeadline(item, docketId),
        ),
      };
    },

    async proposeIpDeadline(
      docketId: string,
      payload: {
        title: string;
        rule_version_id: string;
        calendar_version_id: string;
        base_date: string | null;
        base_date_certainty: "certain" | "uncertain" | "conflicting" | "unknown";
        is_critical?: boolean;
      },
    ): Promise<IpLegalDeadline> {
      return decodeIpLegalDeadline(
        await request<unknown>(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/deadlines`,
          jsonInit("POST", {
            title: payload.title.trim(),
            trigger_event_id: null,
            rule_version_id: payload.rule_version_id,
            calendar_version_id: payload.calendar_version_id,
            base_date: payload.base_date,
            base_date_certainty: payload.base_date_certainty,
            date_precision: payload.base_date ? "date" : "unknown",
            is_critical: payload.is_critical ?? true,
          }),
        ),
        docketId,
      );
    },

    async confirmIpDeadline(
      deadlineId: string,
      payload: {
        expected_version: number;
        responsibilities: Array<{
          membership_id: string;
          role: "primary" | "backup" | "supervisor" | "docketing";
          accepted?: boolean;
        }>;
        internal_target_on?: string | null;
        reminder_offsets_days?: number[];
      },
    ): Promise<IpLegalDeadline> {
      return decodeIpLegalDeadline(
        await request<unknown>(
          `/api/ip/deadlines/${encodeURIComponent(deadlineId)}/confirm`,
          jsonInit("POST", {
            expected_version: payload.expected_version,
            responsibilities: payload.responsibilities.map((r) => ({
              membership_id: r.membership_id,
              role: r.role,
              accepted: r.accepted ?? true,
              replacement_source: "direct_assignment",
              escalation_policy: {},
            })),
            internal_target_on: payload.internal_target_on ?? null,
            reminder_offsets_days: payload.reminder_offsets_days ?? [7, 1, 0],
            corrected_result_on: null,
            correction_reason: null,
            correction_evidence_reference: null,
            impact_token: null,
          }),
        ),
      );
    },

    async completeIpDeadline(
      deadlineId: string,
      payload: {
        expected_version: number;
        evidence_reference: string;
        attestation: string;
      },
    ): Promise<IpLegalDeadline> {
      return decodeIpLegalDeadline(
        await request<unknown>(
          `/api/ip/deadlines/${encodeURIComponent(deadlineId)}/complete`,
          jsonInit("POST", {
            expected_version: payload.expected_version,
            evidence_reference: payload.evidence_reference.trim(),
            attestation: payload.attestation.trim(),
          }),
        ),
      );
    },

    async listIpRenewalTerms(
      docketId: string,
      signal?: AbortSignal,
    ): Promise<IpRenewalTermRecord[]> {
      const raw = asObj(
        await get(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/renewal-terms`,
          signal,
        ),
        "ip renewal terms",
      );
      return asArr(raw.items, (item) => decodeIpRenewalTerm(item, docketId));
    },

    async createIpRenewalTerm(
      docketId: string,
      payload: {
        registration_event_id: string;
        renewal_deadline_id: string;
        grace_deadline_id?: string | null;
        fee_cost_item_id?: string | null;
      },
    ): Promise<IpRenewalTermRecord> {
      return decodeIpRenewalTerm(
        await request<unknown>(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/renewal-terms`,
          jsonInit("POST", {
            registration_event_id: payload.registration_event_id,
            renewal_deadline_id: payload.renewal_deadline_id,
            grace_deadline_id: payload.grace_deadline_id ?? null,
            fee_cost_item_id: payload.fee_cost_item_id ?? null,
          }),
        ),
        docketId,
      );
    },

    async recordIpRenewalInstruction(
      docketId: string,
      termId: string,
      payload: {
        decision: "renew" | "do_not_renew" | "defer" | "clarification_required";
        scope?: Record<string, unknown>;
        source_channel: string;
        authority_name: string;
        authority_reference?: string | null;
        evidence_refs: string[];
        received_at: string;
        expected_current_instruction_id?: string | null;
        expected_current_row_version?: number | null;
      },
    ): Promise<IpRenewalTermRecord> {
      return decodeIpRenewalTerm(
        await request<unknown>(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/renewal-terms/${encodeURIComponent(termId)}/instructions`,
          jsonInit("POST", {
            decision: payload.decision,
            scope: payload.scope ?? { scope_kind: "whole_right" },
            options: [],
            source_channel: payload.source_channel.trim(),
            authority_name: payload.authority_name.trim(),
            authority_reference: payload.authority_reference?.trim() || null,
            evidence_refs: payload.evidence_refs,
            received_at: payload.received_at,
            expected_current_instruction_id:
              payload.expected_current_instruction_id ?? null,
            expected_current_row_version:
              payload.expected_current_row_version ?? null,
          }),
        ),
        docketId,
      );
    },

    async listIpInAppNotifications(
      docketId: string,
      dismissed = false,
      cursor?: string | null,
      signal?: AbortSignal,
    ): Promise<{ items: IpRecipientNotification[]; next_cursor: string | null }> {
      const params = new URLSearchParams({
        docket_id: docketId,
        dismissed: String(dismissed),
      });
      if (cursor) params.set("cursor", cursor);
      const raw = asObj(
        await get(`/api/in-app-notifications?${params}`, signal),
        "in-app notifications",
      );
      return {
        items: asArr(raw.items, (item) => decodeIpNotification(item, docketId)),
        next_cursor: optStr(raw.next_cursor),
      };
    },

    async updateIpInAppNotification(
      docketId: string,
      noteId: string,
      payload: {
        expected_status: IpNotificationState;
        status: IpNotificationState;
      },
    ): Promise<IpRecipientNotification> {
      const params = new URLSearchParams({ docket_id: docketId });
      return decodeIpNotification(
        await request<unknown>(
          `/api/in-app-notifications/${encodeURIComponent(noteId)}?${params}`,
          jsonInit("PATCH", payload),
        ),
        docketId,
      );
    },

    // --- Access, Matter Links & Evidence ---
    async getIpDocketAccess(
      docketId: string,
      signal?: AbortSignal,
    ): Promise<IpAccessPanel> {
      return decodeIpAccessPanel(
        await get(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/access`,
          signal,
        ),
        docketId,
      );
    },

    async previewIpDocketAccess(
      docketId: string,
      payload: {
        action:
          | "set_restricted"
          | "grant"
          | "update_grant"
          | "revoke_grant"
          | "add_wall"
          | "revoke_wall";
        expected_access_policy_version: number;
        reason: string;
        subject_type?: "membership" | "team" | null;
        subject_id?: string | null;
        grant_id?: string | null;
        wall_id?: string | null;
        restricted?: boolean | null;
      },
    ): Promise<IpAccessPreview> {
      const raw = asObj(
        await request<unknown>(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/access/preview`,
          jsonInit("POST", {
            action: payload.action,
            expected_access_policy_version: payload.expected_access_policy_version,
            reason: payload.reason.trim(),
            subject_type: payload.subject_type ?? null,
            subject_id: payload.subject_id ?? null,
            grant_id: payload.grant_id ?? null,
            wall_id: payload.wall_id ?? null,
            restricted: payload.restricted ?? null,
            effective_from: null,
            expires_at: null,
          }),
        ),
        "access preview",
      );
      return {
        docket_id: optStr(raw.docket_id) ?? docketId,
        access_policy_version:
          optNum(raw.access_policy_version) ?? payload.expected_access_policy_version,
        action: optStr(raw.action) ?? payload.action,
        preview_token: reqStr(raw.preview_token, "access preview token"),
        visibility_gain_count: optNum(raw.visibility_gain_count) ?? 0,
        visibility_loss_count: optNum(raw.visibility_loss_count) ?? 0,
        warnings: asStrArr(raw.warnings),
      };
    },

    async applyIpDocketAccess(
      docketId: string,
      payload: {
        action:
          | "set_restricted"
          | "grant"
          | "update_grant"
          | "revoke_grant"
          | "add_wall"
          | "revoke_wall";
        expected_access_policy_version: number;
        reason: string;
        preview_token: string;
        subject_type?: "membership" | "team" | null;
        subject_id?: string | null;
        grant_id?: string | null;
        wall_id?: string | null;
        restricted?: boolean | null;
      },
    ): Promise<IpAccessPanel> {
      const raw = asObj(
        await request<unknown>(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/access/apply`,
          jsonInit("POST", {
            action: payload.action,
            expected_access_policy_version: payload.expected_access_policy_version,
            reason: payload.reason.trim(),
            preview_token: payload.preview_token,
            subject_type: payload.subject_type ?? null,
            subject_id: payload.subject_id ?? null,
            grant_id: payload.grant_id ?? null,
            wall_id: payload.wall_id ?? null,
            restricted: payload.restricted ?? null,
            effective_from: null,
            expires_at: null,
          }),
        ),
        "applied access change",
      );
      return decodeIpAccessPanel(optObj(raw.panel) ?? raw, docketId);
    },

    async listIpMatterLinks(
      docketId: string,
      signal?: AbortSignal,
    ): Promise<IpMatterLinkRecord[]> {
      const raw = asObj(
        await get(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/matter-links`,
          signal,
        ),
        "ip matter links",
      );
      return asArr(raw.links, (item) => decodeIpMatterLink(item, docketId));
    },

    async createIpMatterLink(
      docketId: string,
      payload: {
        matter_id: string;
        relation_role: IpMatterRelationRole;
        reason: string;
        source_reference?: string | null;
        expected_docket_updated_at: string;
      },
    ): Promise<IpMatterLinkRecord> {
      return decodeIpMatterLink(
        await request<unknown>(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/matter-links`,
          jsonInit("POST", {
            matter_id: payload.matter_id,
            relation_role: payload.relation_role,
            reason: payload.reason.trim(),
            source_reference: payload.source_reference?.trim() || null,
            expected_docket_updated_at: payload.expected_docket_updated_at,
          }),
        ),
        docketId,
      );
    },

    async retireIpMatterLink(
      docketId: string,
      linkId: string,
      payload: {
        reason: string;
        expected_link_updated_at: string;
        expected_docket_updated_at: string;
      },
    ): Promise<IpMatterLinkRecord> {
      const raw = asObj(
        await request<unknown>(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/matter-links/${encodeURIComponent(linkId)}/retire`,
          jsonInit("POST", {
            reason: payload.reason.trim(),
            expected_link_updated_at: payload.expected_link_updated_at,
            expected_docket_updated_at: payload.expected_docket_updated_at,
          }),
        ),
        "retired matter link",
      );
      return decodeIpMatterLink(optObj(raw.link) ?? raw, docketId);
    },

    async discoverIpEvidence(docketId: string): Promise<{
      candidates: IpEvidenceCandidate[];
      discovered_count: number;
      duplicate_count: number;
    }> {
      const raw = asObj(
        await request<unknown>(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/evidence/discover`,
          { method: "POST" },
        ),
        "discovered evidence",
      );
      return {
        candidates: asArr(raw.candidates, (item) => {
          const c = asObj(item, "evidence candidate");
          const rawLinkKind = optStr(c.suggested_link_kind);
          const suggested_link_kind: IpEvidenceCandidate["suggested_link_kind"] =
            rawLinkKind === "service" ||
            rawLinkKind === "instruction" ||
            rawLinkKind === "official_notice"
              ? rawLinkKind
              : "correspondence";
          return {
            id: optStr(c.id) ?? "",
            docket_id: optStr(c.docket_id) ?? docketId,
            source_type: optStr(c.source_type) ?? "document",
            source_id: optStr(c.source_id) ?? "",
            evidence_kind: optStr(c.evidence_kind) ?? "supporting",
            suggested_link_kind,
            status: optStr(c.status) ?? "needs_review",
            accepted_effect: optStr(c.accepted_effect),
            created_at: optStr(c.created_at) ?? "",
          };
        }),
        discovered_count: optNum(raw.discovered_count) ?? 0,
        duplicate_count: optNum(raw.duplicate_count) ?? 0,
      };
    },

    async reviewIpEvidence(
      docketId: string,
      candidateId: string,
      payload: {
        expected_status: "needs_review" | "duplicate";
        action: "accept" | "reject";
        link_kind?:
          | "correspondence"
          | "service"
          | "instruction"
          | "official_notice"
          | null;
        accepted_effect?: string | null;
      },
    ): Promise<IpDocketDetail> {
      return decodeIpDocketDetail(
        await request<unknown>(
          `/api/ip/dockets/${encodeURIComponent(docketId)}/evidence/${encodeURIComponent(candidateId)}/review`,
          jsonInit("POST", {
            expected_status: payload.expected_status,
            action: payload.action,
            link_kind: payload.action === "accept" ? (payload.link_kind ?? "correspondence") : null,
            accepted_effect:
              payload.action === "accept"
                ? (payload.accepted_effect ?? "linked_to_ip_docket")
                : null,
          }),
        ),
        docketId,
      );
    },

    // --- Patent Family & Application Creation and Management ---
    async createPatentFamily(
      facts: {
        title: string;
        client_id: string;
        disclosure_date: string;
        disclosure_narrative: string;
        confidentiality?: "restricted";
        source?: PatentSourcePin | null;
      },
      idempotencyKey = generateIpIdempotencyKey(),
    ): Promise<PatentFamilyDetail> {
      return decodePatentFamilyDetail(
        await request<unknown>(
          "/api/ip/patents/families",
          jsonInit(
            "POST",
            {
              title: facts.title.trim(),
              client_id: facts.client_id,
              disclosure_date: facts.disclosure_date.trim(),
              disclosure_narrative: facts.disclosure_narrative.trim(),
              confidentiality: "restricted",
              source: facts.source ?? null,
            },
            undefined,
            { "Idempotency-Key": idempotencyKey },
          ),
        ),
      );
    },

    async getPatentFamily(
      familyId: string,
      signal?: AbortSignal,
    ): Promise<PatentFamilyDetail> {
      return decodePatentFamilyDetail(
        await get(`/api/ip/patents/families/${encodeURIComponent(familyId)}`, signal),
        familyId,
      );
    },

    async correctPatentFamily(
      familyId: string,
      payload: {
        expected_version: number;
        expected_lifecycle_version: number;
        reason: string;
        facts: {
          title: string;
          client_id: string;
          disclosure_date: string;
          disclosure_narrative: string;
          confidentiality?: "restricted";
          source?: PatentSourcePin | null;
        };
      },
    ): Promise<PatentFamilyDetail> {
      return decodePatentFamilyDetail(
        await request<unknown>(
          `/api/ip/patents/families/${encodeURIComponent(familyId)}/corrections`,
          jsonInit("POST", {
            expected_version: payload.expected_version,
            expected_lifecycle_version: payload.expected_lifecycle_version,
            reason: payload.reason.trim(),
            facts: {
              title: payload.facts.title.trim(),
              client_id: payload.facts.client_id,
              disclosure_date: payload.facts.disclosure_date.trim(),
              disclosure_narrative: payload.facts.disclosure_narrative.trim(),
              confidentiality: "restricted",
              source: payload.facts.source ?? null,
            },
          }),
        ),
      );
    },

    async listPatentApplications(
      familyId: string,
      statusScope: "active" | "terminal" | "all" = "active",
      q?: string,
      cursor?: string | null,
      signal?: AbortSignal,
    ): Promise<{ applications: PatentApplicationDetail[]; next_cursor: string | null }> {
      const params = new URLSearchParams({
        family_id: familyId,
        limit: "50",
        status_scope: statusScope,
      });
      if (q?.trim()) params.set("q", q.trim());
      if (cursor) params.set("cursor", cursor);
      const raw = asObj(
        await get(`/api/ip/patents/applications?${params}`, signal),
        "patent applications",
      );
      return {
        applications: asArr(raw.applications, decodePatentApplicationDetail),
        next_cursor: optStr(raw.next_cursor),
      };
    },

    async createPatentApplication(
      payload: {
        family_id: string;
        expected_family_version: number;
        expected_family_lifecycle_version: number;
        facts: {
          title: string;
          application_kind: PatentApplicationKind;
          jurisdiction: string;
          office: string;
          filing_date: string | null;
          publication_date: string | null;
          identifiers: PatentIdentifierFact[];
          source_pending_identifier_allocation: boolean;
          source: PatentSourcePin;
        };
      },
      idempotencyKey = generateIpIdempotencyKey(),
    ): Promise<PatentApplicationDetail> {
      return decodePatentApplicationDetail(
        await request<unknown>(
          "/api/ip/patents/applications",
          jsonInit(
            "POST",
            {
              family_id: payload.family_id,
              expected_family_version: payload.expected_family_version,
              expected_family_lifecycle_version:
                payload.expected_family_lifecycle_version,
              facts: {
                title: payload.facts.title.trim(),
                application_kind: payload.facts.application_kind,
                jurisdiction: payload.facts.jurisdiction.trim().toUpperCase(),
                office: payload.facts.office.trim(),
                filing_date: payload.facts.filing_date || null,
                publication_date: payload.facts.publication_date || null,
                identifiers: payload.facts.identifiers,
                source_pending_identifier_allocation:
                  payload.facts.source_pending_identifier_allocation,
                source: payload.facts.source,
              },
            },
            undefined,
            { "Idempotency-Key": idempotencyKey },
          ),
        ),
      );
    },

    async getPatentApplication(
      appId: string,
      signal?: AbortSignal,
    ): Promise<PatentApplicationDetail> {
      return decodePatentApplicationDetail(
        await get(`/api/ip/patents/applications/${encodeURIComponent(appId)}`, signal),
      );
    },

    async correctPatentApplication(
      appId: string,
      payload: {
        expected_version: number;
        expected_lifecycle_version: number;
        reason: string;
        facts: {
          title: string;
          application_kind: PatentApplicationKind;
          jurisdiction: string;
          office: string;
          filing_date: string | null;
          publication_date: string | null;
          identifiers: PatentIdentifierFact[];
          source_pending_identifier_allocation: boolean;
          source: PatentSourcePin;
        };
      },
    ): Promise<PatentApplicationDetail> {
      return decodePatentApplicationDetail(
        await request<unknown>(
          `/api/ip/patents/applications/${encodeURIComponent(appId)}/corrections`,
          jsonInit("POST", {
            expected_version: payload.expected_version,
            expected_lifecycle_version: payload.expected_lifecycle_version,
            reason: payload.reason.trim(),
            facts: {
              ...payload.facts,
              title: payload.facts.title.trim(),
              jurisdiction: payload.facts.jurisdiction.trim().toUpperCase(),
              office: payload.facts.office.trim(),
            },
          }),
        ),
      );
    },

    async listPatentParties(
      docketId: string,
      history = false,
      signal?: AbortSignal,
    ): Promise<{ collection_sequence: number; parties: PatentPartyRecord[] }> {
      const params = new URLSearchParams({
        limit: "25",
        history: String(history),
      });
      const raw = asObj(
        await get(
          `/api/ip/patents/dockets/${encodeURIComponent(docketId)}/parties?${params}`,
          signal,
        ),
        "patent parties",
      );
      return {
        collection_sequence: optNum(raw.collection_sequence) ?? 0,
        parties: asArr(raw.parties, decodePatentParty),
      };
    },

    async createPatentParty(
      docketId: string,
      payload: {
        expected_version: number;
        expected_lifecycle_version: number;
        expected_party_sequence: number;
        reason: string;
        supersedes_party_id?: string | null;
        fact: {
          role: PatentPartyRole;
          name: string;
          client_id?: string | null;
          address: {
            address_lines: string[];
            city: string;
            region?: string | null;
            postal_code?: string | null;
            country_code: string;
          };
          effective_from: string;
          effective_until?: string | null;
          source: PatentSourcePin;
        };
      },
      idempotencyKey = generateIpIdempotencyKey(),
    ): Promise<PatentPartyRecord> {
      return decodePatentParty(
        await request<unknown>(
          `/api/ip/patents/dockets/${encodeURIComponent(docketId)}/parties`,
          jsonInit(
            "POST",
            {
              expected_version: payload.expected_version,
              expected_lifecycle_version: payload.expected_lifecycle_version,
              expected_party_sequence: payload.expected_party_sequence,
              reason: payload.reason.trim(),
              supersedes_party_id: payload.supersedes_party_id ?? null,
              fact: {
                role: payload.fact.role,
                name: payload.fact.name.trim(),
                client_id: payload.fact.client_id ?? null,
                address: {
                  address_lines: payload.fact.address.address_lines.map((l) => l.trim()).filter(Boolean),
                  city: payload.fact.address.city.trim(),
                  region: payload.fact.address.region?.trim() || null,
                  postal_code: payload.fact.address.postal_code?.trim() || null,
                  country_code: payload.fact.address.country_code.trim().toUpperCase(),
                },
                effective_from: payload.fact.effective_from.trim(),
                effective_until: payload.fact.effective_until || null,
                source: payload.fact.source,
              },
            },
            undefined,
            { "Idempotency-Key": idempotencyKey },
          ),
        ),
      );
    },

    async listPatentPriorities(
      appId: string,
      history = false,
      signal?: AbortSignal,
    ): Promise<{ collection_sequence: number; priorities: PatentPriorityRecord[] }> {
      const params = new URLSearchParams({
        limit: "25",
        history: String(history),
      });
      const raw = asObj(
        await get(
          `/api/ip/patents/applications/${encodeURIComponent(appId)}/priorities?${params}`,
          signal,
        ),
        "patent priorities",
      );
      return {
        collection_sequence: optNum(raw.collection_sequence) ?? 0,
        priorities: asArr(raw.priorities, decodePatentPriority),
      };
    },

    async createPatentPriority(
      appId: string,
      payload: {
        parent_application_id: string;
        relation_kind: PatentPriorityKind;
        priority_date: string;
        source: PatentSourcePin;
        expected_application_version: number;
        expected_parent_version: number;
        expected_lifecycle_version: number;
        expected_parent_lifecycle_version: number;
        expected_priority_sequence: number;
        supersedes_priority_id?: string | null;
        withdrawn?: boolean;
        reason: string;
      },
      idempotencyKey = generateIpIdempotencyKey(),
    ): Promise<PatentPriorityRecord> {
      return decodePatentPriority(
        await request<unknown>(
          `/api/ip/patents/applications/${encodeURIComponent(appId)}/priorities`,
          jsonInit(
            "POST",
            {
              parent_application_id: payload.parent_application_id,
              relation_kind: payload.relation_kind,
              priority_date: payload.priority_date.trim(),
              source: payload.source,
              expected_application_version: payload.expected_application_version,
              expected_parent_version: payload.expected_parent_version,
              expected_lifecycle_version: payload.expected_lifecycle_version,
              expected_parent_lifecycle_version:
                payload.expected_parent_lifecycle_version,
              expected_priority_sequence: payload.expected_priority_sequence,
              supersedes_priority_id: payload.supersedes_priority_id ?? null,
              withdrawn: Boolean(payload.withdrawn),
              reason: payload.reason.trim(),
            },
            undefined,
            { "Idempotency-Key": idempotencyKey },
          ),
        ),
      );
    },

    async listPatentProsecution(
      appId: string,
      signal?: AbortSignal,
    ): Promise<{ work_sequence: number; records: PatentProsecutionRecord[] }> {
      const raw = asObj(
        await get(
          `/api/ip/patents/applications/${encodeURIComponent(appId)}/prosecution?limit=25`,
          signal,
        ),
        "patent prosecution",
      );
      return {
        work_sequence: optNum(raw.work_sequence) ?? 0,
        records: asArr(raw.records, decodePatentProsecution),
      };
    },

    async previewPatentProsecution(
      appId: string,
      payload: {
        expected_version: number;
        expected_lifecycle_version: number;
        expected_work_sequence: number;
        reason: string;
        event_kind: PatentEventKind;
        received_on: string;
        effective_on: string;
        source: PatentDocumentSourcePin;
        evidence_id?: string | null;
        expected_phase: string;
        exceptional_transition_reason?: string | null;
      },
    ): Promise<PatentProsecutionPreview> {
      const raw = asObj(
        await request<unknown>(
          `/api/ip/patents/applications/${encodeURIComponent(appId)}/prosecution/preview`,
          jsonInit("POST", {
            expected_version: payload.expected_version,
            expected_lifecycle_version: payload.expected_lifecycle_version,
            expected_work_sequence: payload.expected_work_sequence,
            reason: payload.reason.trim(),
            event_kind: payload.event_kind,
            received_on: payload.received_on.trim(),
            effective_on: payload.effective_on.trim(),
            source: payload.source,
            evidence_id: payload.evidence_id ?? null,
            expected_phase: payload.expected_phase,
            exceptional_transition_reason:
              payload.exceptional_transition_reason?.trim() || null,
          }),
        ),
        "patent prosecution preview",
      );
      return {
        application_id: optStr(raw.application_id) ?? appId,
        work_sequence: optNum(raw.work_sequence) ?? payload.expected_work_sequence,
        current_phase: optStr(raw.current_phase) ?? payload.expected_phase,
        proposed_phase: optStr(raw.proposed_phase) ?? payload.expected_phase,
        backdated: asBool(raw.backdated, false),
        required_acknowledgements: asStrArr(raw.required_acknowledgements, 5),
        preview_sha256: reqStr(raw.preview_sha256, "preview sha256"),
      };
    },

    async createPatentProsecution(
      appId: string,
      payload: {
        expected_version: number;
        expected_lifecycle_version: number;
        expected_work_sequence: number;
        reason: string;
        event_kind: PatentEventKind;
        received_on: string;
        effective_on: string;
        source: PatentDocumentSourcePin;
        evidence_id?: string | null;
        expected_phase: string;
        exceptional_transition_reason?: string | null;
        preview_sha256?: string;
        acknowledged_exception_codes?: string[];
      },
      idempotencyKey = generateIpIdempotencyKey(),
    ): Promise<PatentProsecutionRecord> {
      return decodePatentProsecution(
        await request<unknown>(
          `/api/ip/patents/applications/${encodeURIComponent(appId)}/prosecution`,
          jsonInit(
            "POST",
            {
              expected_version: payload.expected_version,
              expected_lifecycle_version: payload.expected_lifecycle_version,
              expected_work_sequence: payload.expected_work_sequence,
              reason: payload.reason.trim(),
              event_kind: payload.event_kind,
              received_on: payload.received_on.trim(),
              effective_on: payload.effective_on.trim(),
              source: payload.source,
              evidence_id: payload.evidence_id ?? null,
              expected_phase: payload.expected_phase,
              exceptional_transition_reason:
                payload.exceptional_transition_reason?.trim() || null,
              ...(payload.preview_sha256
                ? { preview_sha256: payload.preview_sha256 }
                : {}),
              acknowledged_exception_codes:
                payload.acknowledged_exception_codes ?? [],
            },
            undefined,
            { "Idempotency-Key": idempotencyKey },
          ),
        ),
      );
    },

    async listPatentProceedings(
      appId: string,
      signal?: AbortSignal,
    ): Promise<{ work_sequence: number; records: PatentProceedingRecord[] }> {
      const raw = asObj(
        await get(
          `/api/ip/patents/applications/${encodeURIComponent(appId)}/proceedings?limit=25`,
          signal,
        ),
        "patent proceedings",
      );
      return {
        work_sequence: optNum(raw.work_sequence) ?? 0,
        records: asArr(raw.records, decodePatentProceeding),
      };
    },

    async createPatentProceeding(
      appId: string,
      payload: {
        expected_version: number;
        expected_lifecycle_version: number;
        expected_work_sequence: number;
        reason: string;
        source: PatentDocumentSourcePin;
        received_on: string;
        effective_on: string;
        proceeding_number: string | null;
        title: string;
        counterparty: string;
        side: "applicant" | "opponent";
        source_pending_identifier_allocation: boolean;
      },
      idempotencyKey = generateIpIdempotencyKey(),
    ): Promise<PatentProceedingRecord> {
      return decodePatentProceeding(
        await request<unknown>(
          `/api/ip/patents/applications/${encodeURIComponent(appId)}/proceedings`,
          jsonInit(
            "POST",
            {
              proceeding_kind: "patent_pre_grant_opposition",
              expected_version: payload.expected_version,
              expected_lifecycle_version: payload.expected_lifecycle_version,
              expected_work_sequence: payload.expected_work_sequence,
              reason: payload.reason.trim(),
              source: payload.source,
              received_on: payload.received_on.trim(),
              effective_on: payload.effective_on.trim(),
              proceeding_number: payload.proceeding_number?.trim() || null,
              title: payload.title.trim(),
              counterparty: payload.counterparty.trim(),
              side: payload.side,
              source_pending_identifier_allocation:
                payload.source_pending_identifier_allocation,
            },
            undefined,
            { "Idempotency-Key": idempotencyKey },
          ),
        ),
      );
    },

    // --- Supporting Directory Pickers for IP Workflows ---
    async listIpActiveClients(
      q?: string,
      cursor?: string | null,
      signal?: AbortSignal,
    ): Promise<{ clients: IpDirectoryClient[]; next_cursor: string | null }> {
      const params = new URLSearchParams({ limit: "50" });
      if (q?.trim()) params.set("q", q.trim());
      if (cursor) params.set("cursor", cursor);
      const raw = asObj(await get(`/api/clients/?${params}`, signal), "clients");
      const rows = Array.isArray(raw.clients)
        ? raw.clients
        : Array.isArray(raw.items)
          ? raw.items
          : [];
      return {
        clients: asArr(rows, (item) => {
          const c = asObj(item, "client");
          return {
            id: reqStr(c.id, "client id"),
            name: optStr(c.name) ?? "Client",
            client_code: optStr(c.client_code),
            status: optStr(c.status) ?? "active",
          };
        }),
        next_cursor: optStr(raw.next_cursor),
      };
    },

    async listIpMatters(
      q?: string,
      cursor?: string | null,
      signal?: AbortSignal,
    ): Promise<{ matters: IpDirectoryMatter[]; next_cursor: string | null }> {
      const params = new URLSearchParams({ limit: "50" });
      if (q?.trim()) params.set("q", q.trim());
      if (cursor) params.set("cursor", cursor);
      const raw = asObj(await get(`/api/matters/?${params}`, signal), "matters");
      return {
        matters: asArr(raw.matters, (item) => {
          const m = asObj(item, "matter");
          return {
            id: reqStr(m.id, "matter id"),
            title: optStr(m.title) ?? "Matter",
            matter_code: optStr(m.matter_code) ?? "",
            client_name: optStr(m.client_name),
            status: optStr(m.status) ?? "active",
          };
        }),
        next_cursor: optStr(raw.next_cursor),
      };
    },

    async listIpWorkspaceUsers(signal?: AbortSignal): Promise<IpDirectoryUser[]> {
      const raw = asObj(
        await get("/api/companies/current/users", signal),
        "workspace users",
      );
      return asArr(raw.users, (item) => {
        const u = asObj(item, "workspace user");
        return {
          membership_id: optStr(u.membership_id) ?? optStr(u.id) ?? "",
          full_name: optStr(u.full_name) ?? optStr(u.email) ?? "Member",
          email: optStr(u.email) ?? "",
          role: optStr(u.role) ?? "member",
          membership_active: asBool(u.membership_active, true),
        };
      }).filter((u) => Boolean(u.membership_id));
    },

    async listIpWorkspaceTeams(signal?: AbortSignal): Promise<IpDirectoryTeam[]> {
      const raw = asObj(await get("/api/teams/", signal), "workspace teams");
      const rows = Array.isArray(raw.teams)
        ? raw.teams
        : Array.isArray(raw.items)
          ? raw.items
          : [];
      return asArr(rows, (item) => {
        const t = asObj(item, "team");
        return {
          id: optStr(t.id) ?? "",
          name: optStr(t.name) ?? "Team",
          is_active: asBool(t.is_active, true),
        };
      }).filter((t) => Boolean(t.id));
    },

    // --- Extended IP Suite Parity (MOB-019) ---
    async listIpPortfolioFamilies(
      grouping: "mark" | "client",
      q?: string,
      cursor?: string | null,
      signal?: AbortSignal,
    ): Promise<IpPortfolioFamilyPage> {
      const params = new URLSearchParams({ grouping, limit: "25" });
      if (q?.trim()) params.set("query", q.trim());
      if (cursor) params.set("cursor", cursor);
      const raw = asObj(await get(`/api/ip/portfolio/families?${params}`, signal), "ip families");
      return {
        grouping: optStr(raw.grouping) ?? grouping,
        families: asArr(raw.families, (f) => {
          const fo = asObj(f, "ip family");
          return {
            grouping: optStr(fo.grouping) ?? grouping,
            family_key: optStr(fo.family_key) ?? "",
            label: optStr(fo.label) ?? "Portfolio family",
            member_count: optNum(fo.member_count) ?? 0,
            distinct_jurisdictions: asStrArr(fo.distinct_jurisdictions),
            distinct_filing_phases: asStrArr(fo.distinct_filing_phases),
            members: asArr(fo.members, (m) => {
              const mo = asObj(m, "family member");
              return {
                application_id: reqStr(mo.application_id, "application id"),
                docket_id: reqStr(mo.docket_id, "docket id"),
                asset_id: optStr(mo.asset_id),
                office: optStr(mo.office),
                jurisdiction: optStr(mo.jurisdiction),
                filing_phase: optStr(mo.filing_phase) ?? "filed",
                lifecycle_version: optNum(mo.lifecycle_version) ?? 1,
                primary_identifier: optStr(mo.primary_identifier),
                open_deadline_count: optNum(mo.open_deadline_count) ?? 0,
                overdue_deadline_count: optNum(mo.overdue_deadline_count) ?? 0,
              };
            }),
          };
        }),
        ungrouped_member_count: optNum(raw.ungrouped_member_count) ?? 0,
        limit: optNum(raw.limit) ?? 25,
        next_cursor: optStr(raw.next_cursor),
      };
    },

    async listIpForeignAssociates(
      opts?: {
        status?: string | null;
        outstanding_response?: boolean | null;
        offset?: number;
      },
      signal?: AbortSignal,
    ): Promise<{ items: IpForeignAssociateInstructionItem[]; total: number; offset: number }> {
      const params = new URLSearchParams({
        limit: "25",
        offset: String(opts?.offset ?? 0),
      });
      if (opts?.status) params.set("status", opts.status);
      if (opts?.outstanding_response !== undefined && opts?.outstanding_response !== null) {
        params.set("outstanding_response", String(opts.outstanding_response));
      }
      const raw = asObj(
        await get(`/api/ip/foreign-associate-instructions?${params}`, signal),
        "foreign associate instructions",
      );
      return {
        items: asArr(raw.items, decodeForeignAssociateInstruction),
        total: optNum(raw.total) ?? 0,
        offset: optNum(raw.offset) ?? 0,
      };
    },

    async getIpForeignAssociateWorkspace(
      instructionId: string,
      signal?: AbortSignal,
    ): Promise<IpForeignAssociateWorkspaceDetail> {
      const raw = asObj(
        await get(
          `/api/ip/foreign-associate-instructions/${encodeURIComponent(instructionId)}/workspace`,
          signal,
        ),
        "foreign associate workspace",
      );
      const docket = optObj(raw.docket);
      const ackRaw = optStr(raw.acknowledgement_status);
      const filingRaw = optStr(raw.filing_evidence_status);
      return {
        instruction: decodeForeignAssociateInstruction(raw.instruction),
        docket_title: optStr(docket?.title) ?? "IP Docket",
        docket_lifecycle_version: optNum(docket?.lifecycle_version) ?? 1,
        associate_name: optStr(raw.associate_name) ?? "Foreign Associate",
        delivery_status: optStr(raw.delivery_status) ?? "pending",
        delivered_at: optStr(raw.delivered_at),
        acknowledgement_status: ackRaw === "received" ? "received" : "outstanding",
        filing_evidence_status:
          filingRaw === "verified" || filingRaw === "reported_unverified"
            ? filingRaw
            : "not_reported",
        invoice_status: optStr(raw.invoice_status),
        response_overdue: asBool(raw.response_overdue, false),
        reminders: asArr(raw.reminders, (r) => {
          const ro = asObj(r, "reminder");
          return {
            id: reqStr(ro.id, "reminder id"),
            event_type: optStr(ro.event_type) ?? "reminder",
            channel: optStr(ro.channel) ?? "in_app",
            status: optStr(ro.status) ?? "scheduled",
            scheduled_for: optStr(ro.scheduled_for),
            delivered_at: optStr(ro.delivered_at),
            critical: asBool(ro.critical, false),
          };
        }),
        transaction_count: Array.isArray(raw.transactions) ? raw.transactions.length : 0,
        document_count: Array.isArray(raw.documents) ? raw.documents.length : 0,
      };
    },

    async getIpForeignAssociateCreateOptions(
      docketId: string,
      targetJurisdiction?: string | null,
      signal?: AbortSignal,
    ): Promise<IpForeignAssociateCreateOptions> {
      const params = new URLSearchParams({ docket_id: docketId });
      if (targetJurisdiction?.trim()) {
        params.set("target_jurisdiction", targetJurisdiction.trim().toUpperCase());
      }
      const raw = asObj(
        await get(`/api/ip/foreign-associate-instructions/create-options?${params}`, signal),
        "foreign associate create options",
      );
      return {
        docket_id: reqStr(raw.docket_id, "docket id"),
        docket_title: optStr(raw.docket_title) ?? "IP Docket",
        lifecycle_version: optNum(raw.lifecycle_version) ?? 1,
        matter_id: optStr(raw.matter_id),
        matter_title: optStr(raw.matter_title),
        target_jurisdiction: optStr(raw.target_jurisdiction),
        jurisdictions: asArr(raw.jurisdictions, (j) => {
          const jo = asObj(j, "jurisdiction");
          return {
            code: optStr(jo.code) ?? "",
            name: optStr(jo.name) ?? "",
            associate_count: optNum(jo.associate_count) ?? 0,
          };
        }),
        associates: asArr(raw.associates, (a) => {
          const ao = asObj(a, "associate");
          return {
            id: reqStr(ao.id, "associate id"),
            name: optStr(ao.name) ?? "Associate",
            firm_city: optStr(ao.firm_city),
            panel_status: optStr(ao.panel_status) ?? "active",
            filing_jurisdictions: asStrArr(ao.filing_jurisdictions),
          };
        }),
        assignment_required: asBool(raw.assignment_required, false),
        assignments: asArr(raw.assignments, (a) => {
          const ao = asObj(a, "assignment");
          return {
            id: reqStr(ao.id, "assignment id"),
            counsel_id: optStr(ao.counsel_id) ?? "",
            counsel_name: optStr(ao.counsel_name) ?? "Associate",
            status: optStr(ao.status) ?? "active",
            currency: optStr(ao.currency) ?? "INR",
            budget_amount_minor: optNum(ao.budget_amount_minor) ?? 0,
            compatible_estimate_ids: asStrArr(ao.compatible_estimate_ids),
          };
        }),
        estimates: asArr(raw.estimates, (e) => {
          const eo = asObj(e, "estimate");
          return {
            id: reqStr(eo.id, "estimate id"),
            description: optStr(eo.description) ?? "Estimate",
            amount_minor: optNum(eo.amount_minor),
            currency: optStr(eo.currency) ?? "INR",
            evidence_reference: optStr(eo.evidence_reference) ?? "",
          };
        }),
        client_instructions: asArr(raw.client_instructions, (c) => {
          const co = asObj(c, "client instruction");
          return {
            id: reqStr(co.id, "client instruction id"),
            submitted_by: optStr(co.submitted_by) ?? "Client",
            instruction_kind: optStr(co.instruction_kind) ?? "instruction",
            instruction_version: optNum(co.instruction_version) ?? 1,
          };
        }),
        documents: asArr(raw.documents, (d) => {
          const do_ = asObj(d, "document");
          return {
            id: reqStr(do_.id, "document id"),
            title: optStr(do_.title) ?? "Document",
            is_privileged: asBool(do_.is_privileged, false),
          };
        }),
        blockers: asArr(raw.blockers, (b) => {
          const bo = asObj(b, "blocker");
          return {
            code: optStr(bo.code) ?? "blocker",
            field: optStr(bo.field) ?? "",
            message: optStr(bo.message) ?? "Prerequisite required.",
          };
        }),
      };
    },

    async scheduleIpForeignAssociateReminders(
      instructionId: string,
      payload: {
        expected_version: number;
        expected_lifecycle_version: number;
        reminder_offsets_hours?: number[];
        channels?: Array<"in_app" | "email">;
        escalation_after_hours?: number;
      },
    ): Promise<{ created_count: number; existing_count: number }> {
      const raw = asObj(
        await request<unknown>(
          `/api/ip/foreign-associate-instructions/${encodeURIComponent(instructionId)}/reminders`,
          jsonInit("POST", {
            expected_version: payload.expected_version,
            expected_lifecycle_version: payload.expected_lifecycle_version,
            reminder_offsets_hours: payload.reminder_offsets_hours ?? [72, 24, 0],
            channels: payload.channels ?? ["in_app"],
            escalation_after_hours: payload.escalation_after_hours ?? 24,
            escalation_membership_id: null,
          }),
        ),
        "foreign associate reminders",
      );
      return {
        created_count: optNum(raw.created_count) ?? 0,
        existing_count: optNum(raw.existing_count) ?? 0,
      };
    },

    async listIpInternationalRegistrations(
      opts?: {
        record_kind?: "international_registration" | "international_designation" | null;
        offset?: number;
      },
      signal?: AbortSignal,
    ): Promise<{ items: IpMadridRecordItem[]; total: number; offset: number }> {
      const params = new URLSearchParams({
        limit: "25",
        offset: String(opts?.offset ?? 0),
      });
      if (opts?.record_kind) params.set("record_kind", opts.record_kind);
      const raw = asObj(
        await get(`/api/ip/international-registrations?${params}`, signal),
        "madrid registrations",
      );
      return {
        items: asArr(raw.items, decodeMadridRecord),
        total: optNum(raw.total) ?? 0,
        offset: optNum(raw.offset) ?? 0,
      };
    },

    async getIpInternationalWorkspace(
      recordId: string,
      signal?: AbortSignal,
    ): Promise<IpMadridWorkspaceDetail> {
      const raw = asObj(
        await get(
          `/api/ip/international-registrations/${encodeURIComponent(recordId)}/workspace`,
          signal,
        ),
        "madrid workspace",
      );
      const docket = optObj(raw.docket);
      return {
        record: decodeMadridRecord(raw.record),
        docket_title: optStr(docket?.title) ?? "Madrid Docket",
        docket_lifecycle_version: optNum(docket?.lifecycle_version) ?? 1,
        parent: raw.parent ? decodeMadridRecord(raw.parent) : null,
        designations: asArr(raw.designations, decodeMadridRecord),
        data_quality_gaps: asStrArr(raw.data_quality_gaps),
        next_required_actions: asStrArr(raw.next_required_actions),
        provider_mode: optStr(raw.provider_mode) ?? "manual_sourced_only",
        unresolved_source_candidate_count: Array.isArray(raw.unresolved_source_candidates)
          ? raw.unresolved_source_candidates.length
          : 0,
        deadline_count: Array.isArray(raw.deadlines) ? raw.deadlines.length : 0,
        event_count: Array.isArray(raw.events) ? raw.events.length : 0,
      };
    },

    async createIpInternationalRegistration(payload: {
      record_kind: "international_registration" | "international_designation";
      direction: "outbound" | "inbound";
      docket_title: string;
      wipo_reference: string;
      holder_name: string;
      mark_name: string;
      classes: number[];
      goods_services: Record<string, string>;
      source_url: string;
      source_reference: string;
      source_retrieved_at: string;
      office_of_origin?: string | null;
      ir_number?: string | null;
      designated_member_code?: string | null;
      designated_office?: string | null;
      jurisdiction?: string | null;
      parent_registration_id?: string | null;
      basic_application_id?: string | null;
      application_date?: string | null;
      renewal_due_date?: string | null;
    }): Promise<IpMadridRecordItem> {
      return decodeMadridRecord(
        await request<unknown>(
          "/api/ip/international-registrations",
          jsonInit("POST", {
            docket_title: payload.docket_title.trim(),
            restricted: false,
            record_kind: payload.record_kind,
            direction: payload.direction,
            parent_registration_id: payload.parent_registration_id ?? null,
            basic_application_id: payload.basic_application_id ?? null,
            international_application_number: null,
            ir_number: payload.ir_number?.trim() || null,
            wipo_reference: payload.wipo_reference.trim(),
            holder_name: payload.holder_name.trim(),
            mark_name: payload.mark_name.trim(),
            office_of_origin: payload.office_of_origin?.trim() || null,
            designated_member_code: payload.designated_member_code?.trim().toUpperCase() || null,
            designated_office: payload.designated_office?.trim() || null,
            jurisdiction: payload.jurisdiction?.trim() || null,
            designation_kind:
              payload.record_kind === "international_designation" ? "original" : null,
            classes: payload.classes,
            goods_services: payload.goods_services,
            priority_claims: [],
            form_kind: null,
            wipo_status: null,
            national_status: null,
            local_agent_name: null,
            source_url: payload.source_url.trim(),
            source_reference: payload.source_reference.trim(),
            source_retrieved_at: payload.source_retrieved_at,
            application_date: payload.application_date ?? null,
            international_registration_date: null,
            designation_effective_date: null,
            notification_date: null,
            publication_date: null,
            statement_date: null,
            dependency_end_date: null,
            renewal_due_date: payload.renewal_due_date ?? null,
          }),
        ),
      );
    },

    async listIpRecordals(
      opts?: {
        recordal_type?: string | null;
        status?: string | null;
        offset?: number;
      },
      signal?: AbortSignal,
    ): Promise<{ items: IpRecordalItem[]; total: number; offset: number }> {
      const params = new URLSearchParams({
        limit: "25",
        offset: String(opts?.offset ?? 0),
      });
      if (opts?.recordal_type) params.set("recordal_type", opts.recordal_type);
      if (opts?.status) params.set("status", opts.status);
      const raw = asObj(await get(`/api/ip/recordals?${params}`, signal), "ip recordals");
      return {
        items: asArr(raw.items, decodeRecordalItem),
        total: optNum(raw.total) ?? 0,
        offset: optNum(raw.offset) ?? 0,
      };
    },

    async getIpRecordalWorkspace(
      recordalId: string,
      signal?: AbortSignal,
    ): Promise<IpRecordalWorkspaceDetail> {
      const raw = asObj(
        await get(`/api/ip/recordals/${encodeURIComponent(recordalId)}/workspace`, signal),
        "ip recordal workspace",
      );
      const docket = optObj(raw.docket);
      const dw = optObj(raw.deadline_workspace);
      const deadlines = Array.isArray(dw?.deadlines) ? dw.deadlines : [];
      return {
        recordal: decodeRecordalItem({
          ...asObj(raw.recordal, "recordal"),
          docket_title: optStr(docket?.title) ?? "IP Docket",
        }),
        docket_title: optStr(docket?.title) ?? "IP Docket",
        docket_lifecycle_version: optNum(docket?.lifecycle_version) ?? 1,
        document_count: Array.isArray(raw.documents) ? raw.documents.length : 0,
        cited_document_count: Array.isArray(raw.cited_documents)
          ? raw.cited_documents.length
          : 0,
        registry_workspace_count: Array.isArray(raw.registry_workspaces)
          ? raw.registry_workspaces.length
          : 0,
        open_deadline_count: deadlines.length,
      };
    },

    async listIpRegistryWorkspaces(
      docketId?: string | null,
      offset = 0,
      signal?: AbortSignal,
    ): Promise<{ items: IpRegistryWorkspaceItem[]; total: number; offset: number }> {
      const params = new URLSearchParams({ limit: "25", offset: String(offset) });
      if (docketId) params.set("docket_id", docketId);
      const raw = asObj(
        await get(`/api/ip/registry-links?${params}`, signal),
        "ip registry links",
      );
      return {
        items: asArr(raw.items, (item) => {
          const io = asObj(item, "registry workspace");
          const snapshots = Array.isArray(io.snapshots) ? io.snapshots : [];
          const firstSnap = snapshots.length > 0 ? optObj(snapshots[0]) : null;
          return {
            link: decodeRegistryLink(io.link),
            attempt_count: Array.isArray(io.attempts) ? io.attempts.length : 0,
            snapshot_count: snapshots.length,
            latest_snapshot_at: optStr(firstSnap?.source_retrieved_at),
          };
        }),
        total: optNum(raw.total) ?? 0,
        offset: optNum(raw.offset) ?? 0,
      };
    },

    async listIpRegistryDiffs(
      linkId: string,
      resolution: "unresolved" | "all" = "unresolved",
      signal?: AbortSignal,
    ): Promise<{ items: IpRegistryDiffItem[]; total: number }> {
      const params = new URLSearchParams({ resolution, limit: "50", offset: "0" });
      const raw = asObj(
        await get(
          `/api/ip/registry-links/${encodeURIComponent(linkId)}/diffs?${params}`,
          signal,
        ),
        "ip registry diffs",
      );
      return {
        items: asArr(raw.items, decodeRegistryDiff),
        total: optNum(raw.total) ?? 0,
      };
    },

    async decideIpRegistryMatch(
      linkId: string,
      payload: {
        expected_version: number;
        decision: "confirm" | "mismatch" | "retire";
        reason: string;
      },
    ): Promise<IpRegistryLinkItem> {
      return decodeRegistryLink(
        await request<unknown>(
          `/api/ip/registry-links/${encodeURIComponent(linkId)}/match-decision`,
          jsonInit("POST", {
            expected_version: payload.expected_version,
            decision: payload.decision,
            reason: payload.reason.trim(),
          }),
        ),
      );
    },

    async resolveIpRegistryDiff(
      diffId: string,
      payload: {
        expected_version: number;
        decision: "accept" | "reject" | "map" | "defer";
        reason: string;
        mapped_field_path?: string | null;
        effective_at?: string | null;
        responsible_membership_id?: string | null;
      },
    ): Promise<IpRegistryDiffItem> {
      return decodeRegistryDiff(
        await request<unknown>(
          `/api/ip/registry-diffs/${encodeURIComponent(diffId)}/resolve`,
          jsonInit("POST", {
            expected_version: payload.expected_version,
            decision: payload.decision,
            reason: payload.reason.trim(),
            mapped_field_path: payload.mapped_field_path ?? null,
            effective_at: payload.effective_at ?? null,
            responsible_membership_id: payload.responsible_membership_id ?? null,
          }),
        ),
      );
    },

    async listIpLiveRegistryProviders(
      signal?: AbortSignal,
    ): Promise<IpLiveRegistryProvidersSummary> {
      const raw = asObj(
        await get("/api/ip/registry/providers", signal),
        "live ip registry providers",
      );
      return {
        journal_watch_schedule_ist: optStr(raw.journal_watch_schedule_ist) ?? "",
        tm_journal_documents: optNum(raw.tm_journal_documents) ?? 0,
        tm_journal_entries: optNum(raw.tm_journal_entries) ?? 0,
        patent_design_journal_documents: optNum(raw.patent_design_journal_documents) ?? 0,
        patent_design_journal_notices: optNum(raw.patent_design_journal_notices) ?? 0,
        well_known_tm_count: optNum(raw.well_known_tm_count) ?? 0,
        registered_gi_count: optNum(raw.registered_gi_count) ?? 0,
        gi_journal_documents: optNum(raw.gi_journal_documents) ?? 0,
        gi_journal_notices: optNum(raw.gi_journal_notices) ?? 0,
        providers: asArr(raw.providers, (p) => {
          const po = asObj(p, "registry provider");
          return {
            provider_key: optStr(po.provider_key) ?? "",
            display_name: optStr(po.display_name) ?? "Registry Source",
            asset_scope: asStrArr(po.asset_scope),
            automation_mode: optStr(po.automation_mode) ?? "direct",
            requires_captcha: asBool(po.requires_captcha, false),
            configured: asBool(po.configured, false),
            enabled: asBool(po.enabled, false),
            cost_note: optStr(po.cost_note) ?? "",
            coverage_summary: optStr(po.coverage_summary) ?? "",
            reason: optStr(po.reason),
          };
        }),
      };
    },

    async searchIpLiveRegistry(payload: {
      asset_type: "trademark" | "patent" | "design" | "copyright" | "geographical_indication";
      query?: string | null;
      application_number?: string | null;
      class_number?: number | null;
      jurisdiction?: string;
      routing_mode?: "direct_first" | "all_sources";
      live_refresh?: boolean;
      include_litigation?: boolean;
      include_live_utilities?: boolean;
      include_global_providers?: boolean;
      limit?: number;
    }): Promise<IpLiveRegistrySearchResult> {
      const raw = asObj(
        await request<unknown>(
          "/api/ip/registry/live-search",
          jsonInit("POST", {
            asset_type: payload.asset_type,
            query: payload.query?.trim() || null,
            application_number: payload.application_number?.trim() || null,
            class_number: payload.class_number ?? null,
            jurisdiction: payload.jurisdiction ?? "IN",
            routing_mode: payload.routing_mode ?? "direct_first",
            live_refresh: payload.live_refresh ?? false,
            include_litigation: payload.include_litigation ?? false,
            include_live_utilities: payload.include_live_utilities ?? true,
            include_journal_archive: true,
            include_indiacos: true,
            include_epo_ops: true,
            include_global_providers: payload.include_global_providers ?? true,
            limit: payload.limit ?? 20,
          }),
        ),
        "live ip registry search",
      );
      const skippedObj = optObj(raw.sources_skipped) ?? {};
      const sources_skipped: Record<string, string> = {};
      for (const [k, v] of Object.entries(skippedObj)) {
        if (typeof v === "string") sources_skipped[k] = v;
      }
      return {
        asset_type: optStr(raw.asset_type) ?? payload.asset_type,
        jurisdiction: optStr(raw.jurisdiction) ?? payload.jurisdiction ?? "IN",
        routing_mode: optStr(raw.routing_mode) ?? "direct_first",
        live_refresh: asBool(raw.live_refresh, false),
        live_refresh_pending: asBool(raw.live_refresh_pending, false),
        retry_after_seconds: optNum(raw.retry_after_seconds),
        vendor_fallback_used: asBool(raw.vendor_fallback_used, false),
        sources_consulted: asStrArr(raw.sources_consulted),
        sources_skipped,
        total_results: optNum(raw.total_results) ?? 0,
        results: asArr(raw.results, (r) => {
          const ro = asObj(r, "live registry hit");
          return {
            source_kind: optStr(ro.source_kind) ?? "official",
            source_label: optStr(ro.source_label) ?? "IP India",
            asset_type: optStr(ro.asset_type) ?? payload.asset_type,
            application_number: optStr(ro.application_number),
            title: optStr(ro.title) ?? "Official IP Record",
            applicant_or_proprietor: optStr(ro.applicant_or_proprietor),
            status: optStr(ro.status),
            filing_date: optStr(ro.filing_date),
            publication_date: optStr(ro.publication_date),
            classes_or_ipc: asStrArr(ro.classes_or_ipc),
            journal_number: optStr(ro.journal_number),
            legal_status_events: asStrArr(ro.legal_status_events),
            family_members: asStrArr(ro.family_members),
            source_url: optStr(ro.source_url),
            from_cache: asBool(ro.from_cache, false),
          };
        }),
        checked_at: optStr(raw.checked_at) ?? "",
      };
    },

    async syncIpOfficialFeeds(payload?: {
      include_well_known_tm?: boolean;
      include_gi_register?: boolean;
      include_gi_journal?: boolean;
      force?: boolean;
    }): Promise<IpOfficialFeedSyncResult> {
      const raw = asObj(
        await request<unknown>(
          "/api/ip/registry/sync-official-feeds",
          jsonInit("POST", {
            include_well_known_tm: payload?.include_well_known_tm ?? true,
            include_gi_register: payload?.include_gi_register ?? true,
            include_gi_journal: payload?.include_gi_journal ?? false,
            force: payload?.force ?? false,
          }),
        ),
        "sync ip official feeds",
      );
      return {
        results: asArr(raw.results, (r) => {
          const ro = asObj(r, "feed sync item");
          return {
            source_key: optStr(ro.source_key) ?? "",
            status: optStr(ro.status) ?? "ok",
            records_stored: optNum(ro.records_stored) ?? 0,
            unchanged: asBool(ro.unchanged, false),
            reason: optStr(ro.reason),
          };
        }),
        synced_at: optStr(raw.synced_at) ?? "",
      };
    },

    async listAdminPortalIpGrants(
      signal?: AbortSignal,
    ): Promise<{ grants: IpPortalGrantItem[] }> {
      const raw = asObj(
        await get("/api/admin/portal/ip-grants", signal),
        "admin portal ip grants",
      );
      return {
        grants: asArr(raw.grants, decodePortalGrant),
      };
    },

    async revokePortalIpGrant(
      grantId: string,
      payload: { expected_row_version: number; reason: string },
    ): Promise<IpPortalGrantItem> {
      return decodePortalGrant(
        await request<unknown>(
          `/api/admin/portal/ip-grants/${encodeURIComponent(grantId)}/revoke`,
          jsonInit("POST", {
            expected_row_version: payload.expected_row_version,
            reason: payload.reason.trim(),
          }),
        ),
      );
    },

    async listPortalGrantShareableDocuments(
      grantId: string,
      signal?: AbortSignal,
    ): Promise<{
      grant_id: string;
      docket_title: string;
      document_categories: string[];
      documents: IpPortalShareableDocumentItem[];
    }> {
      const raw = asObj(
        await get(
          `/api/ip/portal/grants/${encodeURIComponent(grantId)}/shareable-documents`,
          signal,
        ),
        "portal shareable documents",
      );
      return {
        grant_id: optStr(raw.grant_id) ?? grantId,
        docket_title: optStr(raw.docket_title) ?? "IP Docket",
        document_categories: asStrArr(raw.document_categories),
        documents: asArr(raw.documents, (d) => {
          const do_ = asObj(d, "shareable document");
          return {
            document_id: reqStr(do_.document_id, "document id"),
            document_title: optStr(do_.document_title) ?? "Document",
            version_number: optNum(do_.version_number) ?? 1,
            version_state: optStr(do_.version_state) ?? "approved",
            display_name: optStr(do_.display_name) ?? "Document",
            taxonomy_key: optStr(do_.taxonomy_key) ?? "",
            taxonomy_label: optStr(do_.taxonomy_label) ?? "",
          };
        }),
      };
    },

    async publishIpDocumentToPortal(payload: {
      portal_user_id: string;
      grant_id: string;
      document_id: string;
      version_number: number;
      title: string;
    }): Promise<{ id: string; status: string }> {
      const raw = asObj(
        await request<unknown>(
          "/api/ip/portal/document-publications",
          jsonInit("POST", {
            portal_user_id: payload.portal_user_id,
            grant_id: payload.grant_id,
            document_id: payload.document_id,
            version_number: payload.version_number,
            title: payload.title.trim(),
            scheduled_for: null,
          }),
        ),
        "portal document publication",
      );
      return {
        id: reqStr(raw.id, "publication id"),
        status: optStr(raw.status) ?? "published",
      };
    },

    async listIpPortalClientInstructions(
      signal?: AbortSignal,
    ): Promise<{ instructions: IpPortalClientInstructionItem[]; total: number }> {
      const raw = asObj(
        await get("/api/ip/portal/client-instructions", signal),
        "portal client instructions",
      );
      const instructions = asArr(raw.instructions, decodePortalInstruction);
      return {
        instructions,
        total: optNum(raw.total) ?? instructions.length,
      };
    },

    async acknowledgeIpPortalClientInstruction(
      instructionId: string,
      payload: {
        expected_row_version: number;
        status: "accepted" | "rejected" | "clarification_required";
        reason: string;
      },
    ): Promise<IpPortalClientInstructionItem> {
      return decodePortalInstruction(
        await request<unknown>(
          `/api/ip/portal/client-instructions/${encodeURIComponent(instructionId)}/acknowledge`,
          jsonInit("POST", {
            expected_status: "pending",
            expected_row_version: payload.expected_row_version,
            status: payload.status,
            reason: payload.reason.trim(),
          }),
        ),
      );
    },
  };
}

export type ContractsIpOpsRepository = ReturnType<typeof createContractsIpOpsRepository>;
