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

function jsonInit(method: string, body: unknown, signal?: AbortSignal): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  };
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
  };
}

export type ContractsIpOpsRepository = ReturnType<typeof createContractsIpOpsRepository>;
