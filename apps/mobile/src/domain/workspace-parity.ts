import { ContractError, dateOnly } from "./contracts.ts";
import type { AuthorizedRequest } from "./repository.ts";
import { multipartFilename } from "../files/api.ts";
import type { RequestBytes } from "../viewer/contracts.ts";

export const MAX_PARITY_DOWNLOAD_BYTES = 20 * 1024 * 1024;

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

export type MatterCreateInput = {
  title: string;
  matter_code: string;
  practice_area: string;
  forum_level:
    | "lower_court"
    | "high_court"
    | "supreme_court"
    | "tribunal"
    | "arbitration"
    | "advisory";
  status?: "intake" | "active" | "on_hold";
  client_name?: string | null;
  client_id?: string | null;
  opposing_party?: string | null;
  court_name?: string | null;
  court_forum_number?: string | null;
  item_number?: string | null;
  judge_name?: string | null;
  filing_date?: string | null;
  filing_number?: string | null;
  case_number?: string | null;
  cnr_number?: string | null;
  next_hearing_on?: string | null;
  description?: string | null;
};

export type MatterUpdateInput = {
  expected_updated_at: string;
  title?: string;
  status?: "intake" | "active" | "on_hold";
  practice_area?: string;
  forum_level?: string;
  client_name?: string | null;
  opposing_party?: string | null;
  court_name?: string | null;
  court_forum_number?: string | null;
  item_number?: string | null;
  judge_name?: string | null;
  filing_date?: string | null;
  case_number?: string | null;
  cnr_number?: string | null;
  next_hearing_on?: string | null;
  description?: string | null;
};

export type MatterExtendedMeta = {
  id: string;
  updated_at: string;
  practice_area: string;
  forum_level: string;
  opposing_party: string | null;
  opposing_counsel: string | null;
  judge_name: string | null;
  court_forum_number?: string | null;
  item_number?: string | null;
  filing_date?: string | null;
  has_stay: boolean;
  has_interim_order: boolean;
  conflict_status: string | null;
};

export type TimelineItem = {
  id: string;
  event_type: string;
  event_date: string;
  event_time: string | null;
  title: string;
  status: string | null;
  summary: string | null;
  badges: string[];
  order_kind: string | null;
  stay_status: string | null;
};

export type CommunicationRecord = {
  id: string;
  direction: "outbound" | "inbound";
  channel: "email" | "sms" | "phone" | "meeting" | "note";
  subject: string | null;
  body: string;
  recipient_name: string | null;
  recipient_email: string | null;
  recipient_phone: string | null;
  status: string;
  occurred_at: string;
  created_at: string;
};

export type MatterStatuteRef = {
  id: string;
  section_id: string;
  statute_id: string;
  statute_short_name: string;
  section_number: string;
  section_label: string | null;
  legal_status: string;
  relevance: "cited" | "opposing" | "context";
  notes: string | null;
};

export type TimeEntryRecord = {
  id: string;
  work_date: string;
  description: string;
  duration_minutes: number;
  billable: boolean;
  rate_currency: string;
  rate_amount_minor: number | null;
  total_amount_minor: number;
  is_invoiced: boolean;
  author_name: string | null;
};

export type InvoiceRecord = {
  id: string;
  invoice_number: string | null;
  status: string;
  issued_on: string | null;
  due_on: string | null;
  client_name: string | null;
  currency: string;
  total_amount_minor: number;
  paid_amount_minor: number;
  amount_received_minor?: number;
  balance_due_minor: number;
};

export type MatterInvoiceLineItem = {
  id: string;
  invoice_id: string;
  time_entry_id: string | null;
  description: string;
  category: string | null;
  sac_hsn: string | null;
  duration_minutes: number | null;
  unit_rate_amount_minor: number | null;
  line_total_amount_minor: number;
};

export type MatterInvoicePayment = {
  id: string;
  invoice_id: string;
  matter_id: string;
  amount_minor: number;
  currency: string;
  paid_on: string;
  payment_mode: string;
  payment_reference: string | null;
  notes: string | null;
  recorded_by_name: string | null;
  created_at: string;
};

export type MatterInvoiceExtended = InvoiceRecord & {
  subtotal_amount_minor: number;
  taxable_value_minor: number;
  cgst_amount_minor: number;
  sgst_amount_minor: number;
  igst_amount_minor: number;
  tax_amount_minor: number;
  tds_deducted_minor: number;
  payment_adjustment_minor: number;
  amount_received_minor: number;
  notes: string | null;
  client_billing_name: string | null;
  client_gstin: string | null;
  place_of_supply: string | null;
  rejection_reason: string | null;
  is_superseded: boolean;
  line_items: MatterInvoiceLineItem[];
  payments: MatterInvoicePayment[];
};

export type CompanyUserOption = {
  membership_id: string;
  user_id: string;
  full_name: string;
  email: string;
  role: string;
  membership_active: boolean;
  user_active: boolean;
};

export type MatterLinkedClientContact = {
  client_id: string;
  client_name: string;
  client_type: string;
  role: string | null;
  is_primary: boolean;
  primary_contact_name: string | null;
  primary_contact_email: string | null;
  primary_contact_phone: string | null;
  status: string;
};

export type MatterEmailTemplate = {
  id: string;
  name: string;
  kind: string;
  description: string | null;
  subject_template: string;
  body_template: string;
  is_active: boolean;
};

export type MatterComposeEmailAttachment = {
  attachment_id: string;
  filename: string;
  content_type: string | null;
  size_bytes: number;
  sha256_hex: string;
};

export type MatterComposeEmailPreview = {
  subject: string;
  body: string;
  missing_variables: string[];
  invalid_placeholders: string[];
  preview_token: string | null;
  preview_expires_at: string | null;
  attachments: MatterComposeEmailAttachment[];
};

export type NoticeUploadPolicy = {
  company_id: string;
  max_upload_size_bytes: number;
  remaining_bytes: number | null;
  state: "unlimited" | "ok" | "warning" | "hard_limit";
};

export type NoticeEmailRecipientOption = {
  email: string;
  name: string | null;
  source: string;
  matter_id: string | null;
  matter_title: string | null;
  client_id: string | null;
};

export type NoticeEmailRecipients = {
  notice_id: string;
  default_subject: string;
  default_body: string;
  has_file: boolean;
  filename: string | null;
  recipients: NoticeEmailRecipientOption[];
};

export type NoticeEmailPreview = {
  notice_id: string;
  source_kind: string;
  recipient_email: string;
  recipient_name: string | null;
  subject: string;
  body: string;
  include_attachment: boolean;
  attachment_filename: string | null;
  attachment_size_bytes: number | null;
  matter_id: string | null;
  preview_token: string;
  expires_at: string;
};

export type NoticeEmailSendResult = {
  notice_id: string;
  recipient_email: string;
  recipient_name: string | null;
  subject: string;
  status: "sent" | "failed";
  communication_id: string | null;
  attachment_filename: string | null;
  sent_at: string;
  detail: string;
};

export type StrategyEntry = {
  id: string;
  title: string;
  body: string;
  entry_type: "plan" | "decision" | "note";
  status: "draft" | "active" | "archived";
  owner_name: string | null;
  updated_at: string;
};

export type InteractiveRecommendation = {
  id: string;
  matter_id: string;
  type: string;
  title: string;
  rationale: string;
  confidence: string;
  review_required: boolean;
  status: string;
  next_action: string | null;
  assumptions: string[];
  missing_facts: string[];
  retrieved_authorities: string[];
  created_at: string;
  options: {
    id: string;
    rank: number;
    label: string;
    rationale: string;
    confidence: string;
    risk_notes: string | null;
  }[];
  decisions: {
    id: string;
    decision: string;
    notes: string | null;
    created_at: string;
  }[];
};

export type ClientRecord = {
  id: string;
  name: string;
  client_type: "individual" | "corporate" | "government" | "nonprofit";
  primary_contact_name: string | null;
  primary_contact_email: string | null;
  primary_contact_phone: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  pan: string | null;
  gstin: string | null;
  internal_notes: string | null;
  kyc_status: string;
  is_active: boolean;
  active_matters_count: number;
  total_matters_count: number;
  matters: {
    matter_id: string;
    matter_code: string;
    matter_title: string;
    role: string | null;
    is_primary: boolean;
    status: string;
  }[];
  updated_at: string;
};

export type NoticeRecord = {
  id: string;
  direction: "received" | "sent";
  source_kind: string;
  read_only: boolean;
  subject: string;
  type: string | null;
  authority: string | null;
  received_from: string | null;
  summary: string | null;
  response: string | null;
  status: string;
  department: string | null;
  owner_name: string | null;
  received_on: string | null;
  sent_on: string | null;
  reply_due_on: string | null;
  reply_required: boolean;
  reply_sent: boolean;
  amount_minor: number | null;
  currency: string;
  matter_links: { matter_id: string; matter_code: string; matter_title: string }[];
  has_file: boolean;
  filename: string | null;
  content_type?: string | null;
  size_bytes?: number | null;
  last_emailed_at?: string | null;
  last_emailed_to?: string | null;
  last_email_status?: string | null;
  last_email_error?: string | null;
  updated_at: string;
};

export type NoticeSummary = {
  received_count: number;
  sent_count: number;
  pending_reply_count: number;
  overdue_reply_count: number;
  due_today_reply_count: number;
  due_this_week_reply_count: number;
};

export type IntakeRequest = {
  id: string;
  title: string;
  category: string;
  priority: "low" | "medium" | "high" | "urgent";
  status: "new" | "triaging" | "in_progress" | "completed" | "rejected";
  requester_name: string;
  requester_email: string | null;
  business_unit: string | null;
  description: string;
  desired_by: string | null;
  triage_notes: string | null;
  assigned_to_name: string | null;
  linked_matter_id: string | null;
  linked_matter_code: string | null;
  promotable: boolean;
  created_at: string;
};

export type CalendarRangeEvent = {
  id: string;
  kind: string;
  display_type: string;
  occurs_on: string;
  title: string;
  matter_id: string;
  matter_title: string;
  matter_code: string;
  status: string | null;
  ip_docket_id: string | null;
  detail: string | null;
  court_label: string | null;
  hearing_time: string | null;
  time_status: string | null;
  session_label: string | null;
  timezone: string | null;
  source_type: string | null;
  source_id: string | null;
  hearing_mode?: string | null;
  meeting_url?: string | null;
  location_text?: string | null;
  is_overdue: boolean;
  is_completed: boolean;
};

export type CauseListRow = {
  serial_number: number;
  file_number: string;
  court_name: string;
  case_number: string;
  case_title: string;
  judge_name: string;
  court_item: string;
  court_number?: string | null;
  item_number?: string | null;
  hearing_notes?: string | null;
  meeting_url?: string | null;
  official_entry_id?: string | null;
  official_match_status?: string | null;
  official_match_reason?: string | null;
  official_list_type?: string | null;
  official_version?: number | null;
  official_source_name?: string | null;
  official_source_url?: string | null;
  official_published_at?: string | null;
  official_retrieved_at?: string | null;
  official_manual_override_fields?: string[];
  official_original_values?: Record<string, string | null>;
  lawyers_appearing: string;
  hearing_date: string;
  source: string;
  source_ref: string | null;
  matter_id: string | null;
};

export type TrackedCaseBookmark = {
  id: string;
  matter_id: string | null;
  matter_code: string | null;
  name: string | null;
  notification_enabled: boolean;
  update_count: number;
  cnr_number: string | null;
  case_number: string | null;
  court_name: string | null;
  case_title: string;
  current_status: string | null;
  current_stage: string | null;
  next_hearing_on: string | null;
  updated_at: string;
};

export type TrackedCaseUpdate = {
  id: string;
  update_type: string;
  title: string;
  summary: string | null;
  ai_summary: string | null;
  source_url: string | null;
  order_date: string | null;
  hearing_date: string | null;
  created_at: string;
};

export type GlobalSearchResults = {
  matters: { id: string; matter_code: string; title: string; status: string }[];
  clients: { id: string; name: string; client_type: string; city: string | null }[];
  contracts: { id: string; contract_code: string; title: string; status: string }[];
  notices: { id: string; subject: string; direction: string; status: string; reply_due_on: string | null }[];
  authorities: { id: string; title: string; court_name: string; decision_date: string | null; neutral_citation: string | null }[];
};

function decodeClient(raw: unknown): ClientRecord {
  const r = asObj(raw, "client");
  return {
    id: reqStr(r.id, "client id"),
    name: reqStr(r.name, "client name"),
    client_type: (optStr(r.client_type) as ClientRecord["client_type"]) ?? "individual",
    primary_contact_name: optStr(r.primary_contact_name),
    primary_contact_email: optStr(r.primary_contact_email),
    primary_contact_phone: optStr(r.primary_contact_phone),
    city: optStr(r.city),
    state: optStr(r.state),
    country: optStr(r.country),
    pan: optStr(r.pan),
    gstin: optStr(r.gstin),
    internal_notes: optStr(r.internal_notes),
    kyc_status: optStr(r.kyc_status) ?? "required",
    is_active: asBool(r.is_active, true),
    active_matters_count: optNum(r.active_matters_count) ?? 0,
    total_matters_count: optNum(r.total_matters_count) ?? 0,
    matters: asArr(r.matters, (m) => {
      const mo = asObj(m, "client matter");
      return {
        matter_id: reqStr(mo.matter_id, "client matter id"),
        matter_code: optStr(mo.matter_code) ?? "",
        matter_title: optStr(mo.matter_title) ?? "Untitled matter",
        role: optStr(mo.role),
        is_primary: asBool(mo.is_primary, false),
        status: optStr(mo.status) ?? "active",
      };
    }),
    updated_at: optStr(r.updated_at) ?? "",
  };
}

function decodeNotice(raw: unknown): NoticeRecord {
  const r = asObj(raw, "notice");
  return {
    id: reqStr(r.id, "notice id"),
    direction: r.direction === "sent" ? "sent" : "received",
    source_kind: optStr(r.source_kind) ?? "standalone",
    read_only: asBool(r.read_only, false),
    subject: reqStr(r.subject, "notice subject"),
    type: optStr(r.type),
    authority: optStr(r.authority),
    received_from: optStr(r.received_from),
    summary: optStr(r.summary),
    response: optStr(r.response),
    status: optStr(r.status) ?? "Open",
    department: optStr(r.department),
    owner_name: optStr(r.owner_name),
    received_on: optStr(r.received_on),
    sent_on: optStr(r.sent_on),
    reply_due_on: optStr(r.reply_due_on),
    reply_required: asBool(r.reply_required, false),
    reply_sent: asBool(r.reply_sent, false),
    amount_minor: optNum(r.amount_minor),
    currency: optStr(r.currency) ?? "INR",
    matter_links: asArr(r.matter_links, (l) => {
      const lo = asObj(l, "notice matter link");
      return {
        matter_id: reqStr(lo.matter_id, "linked matter id"),
        matter_code: optStr(lo.matter_code) ?? "",
        matter_title: optStr(lo.matter_title) ?? "",
      };
    }),
    has_file: asBool(r.has_file, false),
    filename: optStr(r.filename),
    content_type: optStr(r.content_type),
    size_bytes: optNum(r.size_bytes),
    last_emailed_at: optStr(r.last_emailed_at),
    last_emailed_to: optStr(r.last_emailed_to),
    last_email_status: optStr(r.last_email_status),
    last_email_error: optStr(r.last_email_error),
    updated_at: optStr(r.updated_at) ?? "",
  };
}

function decodeIntake(raw: unknown): IntakeRequest {
  const r = asObj(raw, "intake request");
  return {
    id: reqStr(r.id, "intake id"),
    title: reqStr(r.title, "intake title"),
    category: optStr(r.category) ?? "other",
    priority: (optStr(r.priority) as IntakeRequest["priority"]) ?? "medium",
    status: (optStr(r.status) as IntakeRequest["status"]) ?? "new",
    requester_name: optStr(r.requester_name) ?? "Requester",
    requester_email: optStr(r.requester_email),
    business_unit: optStr(r.business_unit),
    description: optStr(r.description) ?? "",
    desired_by: optStr(r.desired_by),
    triage_notes: optStr(r.triage_notes),
    assigned_to_name: optStr(r.assigned_to_name),
    linked_matter_id: optStr(r.linked_matter_id),
    linked_matter_code: optStr(r.linked_matter_code),
    promotable: asBool(r.promotable, false),
    created_at: optStr(r.created_at) ?? "",
  };
}

function decodeRecommendation(raw: unknown): InteractiveRecommendation {
  const r = asObj(raw, "recommendation");
  return {
    id: reqStr(r.id, "recommendation id"),
    matter_id: reqStr(r.matter_id, "recommendation matter_id"),
    type: optStr(r.type) ?? "authority",
    title: optStr(r.title) ?? "Recommendation",
    rationale: optStr(r.rationale) ?? "",
    confidence: optStr(r.confidence) ?? "medium",
    review_required: asBool(r.review_required, true),
    status: optStr(r.status) ?? "proposed",
    next_action: optStr(r.next_action),
    assumptions: asArr(r.assumptions, (x) => String(x)),
    missing_facts: asArr(r.missing_facts, (x) => String(x)),
    retrieved_authorities: asArr(r.retrieved_authorities, (x) => String(x)),
    created_at: optStr(r.created_at) ?? "",
    options: asArr(r.options, (o) => {
      const oo = asObj(o, "option");
      return {
        id: optStr(oo.id) ?? String(oo.rank ?? 0),
        rank: optNum(oo.rank) ?? 0,
        label: optStr(oo.label) ?? "Option",
        rationale: optStr(oo.rationale) ?? "",
        confidence: optStr(oo.confidence) ?? "medium",
        risk_notes: optStr(oo.risk_notes),
      };
    }),
    decisions: asArr(r.decisions, (d) => {
      const do_ = asObj(d, "decision");
      return {
        id: optStr(do_.id) ?? "",
        decision: optStr(do_.decision) ?? "",
        notes: optStr(do_.notes),
        created_at: optStr(do_.created_at) ?? "",
      };
    }),
  };
}

function decodeInvoiceExtended(raw: unknown): MatterInvoiceExtended {
  const o = asObj(raw, "extended invoice");
  const total = optNum(o.total_amount_minor) ?? optNum(o.subtotal_amount_minor) ?? 0;
  const received =
    optNum(o.amount_received_minor) ?? optNum(o.paid_amount_minor) ?? 0;
  return {
    id: reqStr(o.id, "invoice id"),
    invoice_number: optStr(o.invoice_number),
    status: optStr(o.status) ?? "draft",
    issued_on: optStr(o.issued_on),
    due_on: optStr(o.due_on),
    client_name: optStr(o.client_name),
    currency: optStr(o.currency) ?? "INR",
    subtotal_amount_minor: optNum(o.subtotal_amount_minor) ?? total,
    taxable_value_minor: optNum(o.taxable_value_minor) ?? total,
    cgst_amount_minor: optNum(o.cgst_amount_minor) ?? 0,
    sgst_amount_minor: optNum(o.sgst_amount_minor) ?? 0,
    igst_amount_minor: optNum(o.igst_amount_minor) ?? 0,
    tax_amount_minor: optNum(o.tax_amount_minor) ?? 0,
    tds_deducted_minor: optNum(o.tds_deducted_minor) ?? 0,
    payment_adjustment_minor: optNum(o.payment_adjustment_minor) ?? 0,
    total_amount_minor: total,
    paid_amount_minor: received,
    amount_received_minor: received,
    balance_due_minor:
      optNum(o.balance_due_minor) ?? Math.max(0, total - received),
    notes: optStr(o.notes),
    client_billing_name: optStr(o.client_billing_name),
    client_gstin: optStr(o.client_gstin),
    place_of_supply: optStr(o.place_of_supply),
    rejection_reason: optStr(o.rejection_reason),
    is_superseded: asBool(o.is_superseded, false),
    line_items: asArr(o.line_items, (item) => {
      const li = asObj(item, "invoice line item");
      return {
        id: optStr(li.id) ?? "",
        invoice_id: optStr(li.invoice_id) ?? "",
        time_entry_id: optStr(li.time_entry_id),
        description: optStr(li.description) ?? "Line item",
        category: optStr(li.category),
        sac_hsn: optStr(li.sac_hsn),
        duration_minutes: optNum(li.duration_minutes),
        unit_rate_amount_minor: optNum(li.unit_rate_amount_minor),
        line_total_amount_minor: optNum(li.line_total_amount_minor) ?? 0,
      };
    }),
    payments: asArr(o.payments, (item) => {
      const p = asObj(item, "invoice payment");
      return {
        id: optStr(p.id) ?? "",
        invoice_id: optStr(p.invoice_id) ?? "",
        matter_id: optStr(p.matter_id) ?? "",
        amount_minor: optNum(p.amount_minor) ?? 0,
        currency: optStr(p.currency) ?? "INR",
        paid_on: optStr(p.paid_on) ?? "",
        payment_mode: optStr(p.payment_mode) ?? "Bank transfer",
        payment_reference: optStr(p.payment_reference),
        notes: optStr(p.notes),
        recorded_by_name: optStr(p.recorded_by_name),
        created_at: optStr(p.created_at) ?? "",
      };
    }),
  };
}

function decodeBookmark(raw: unknown): TrackedCaseBookmark {
  const r = asObj(raw, "tracked case bookmark");
  const tc = asObj(r.tracked_case ?? {}, "tracked case");
  return {
    id: reqStr(r.id, "bookmark id"),
    matter_id: optStr(r.matter_id),
    matter_code: optStr(r.matter_code),
    name: optStr(r.name),
    notification_enabled: asBool(r.notification_enabled, true),
    update_count: optNum(r.update_count) ?? 0,
    cnr_number: optStr(tc.cnr_number),
    case_number: optStr(tc.case_number),
    court_name: optStr(tc.court_name),
    case_title: optStr(tc.case_title) ?? optStr(r.name) ?? "Tracked case",
    current_status: optStr(tc.current_status),
    current_stage: optStr(tc.current_stage),
    next_hearing_on: optStr(tc.next_hearing_on),
    updated_at: optStr(r.updated_at) ?? "",
  };
}

export function createWorkspaceParityRepository(
  request: AuthorizedRequest,
  capabilities: readonly string[] = [],
) {
  const hasCap = (cap: string) =>
    capabilities.length === 0 || capabilities.includes(cap);
  const get = (path: string, signal?: AbortSignal) =>
    request<unknown>(path, { signal });

  return {
    // --- Global Workspace Search (mirrors WorkspaceSearch.tsx) ---
    async globalSearch(query: string, signal?: AbortSignal): Promise<GlobalSearchResults> {
      const trimmed = query.trim();
      if (trimmed.length < 2) {
        return { matters: [], clients: [], contracts: [], notices: [], authorities: [] };
      }
      const safe = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
        try {
          return await fn();
        } catch {
          return fallback;
        }
      };

      const [matters, clients, contracts, notices, authorities] = await Promise.all([
        safe(async () => {
          const raw = asObj(
            await get(`/api/matters/?${new URLSearchParams({ q: trimmed, limit: "5" })}`, signal),
            "matters search",
          );
          return asArr(raw.matters, (m) => {
            const mo = asObj(m, "matter");
            return {
              id: reqStr(mo.id, "id"),
              matter_code: optStr(mo.matter_code) ?? "",
              title: optStr(mo.title) ?? "",
              status: optStr(mo.status) ?? "active",
            };
          });
        }, []),
        hasCap("clients:view")
          ? safe(async () => {
              const raw = asObj(
                await get(`/api/clients/?${new URLSearchParams({ q: trimmed, limit: "8" })}`, signal),
                "clients search",
              );
              return asArr(raw.clients, (c) => {
                const co = asObj(c, "client");
                return {
                  id: reqStr(co.id, "id"),
                  name: optStr(co.name) ?? "",
                  client_type: optStr(co.client_type) ?? "individual",
                  city: optStr(co.city),
                };
              }).slice(0, 5);
            }, [])
          : Promise.resolve([]),
        safe(async () => {
          const raw = asObj(
            await get(`/api/contracts/?${new URLSearchParams({ q: trimmed, limit: "5" })}`, signal),
            "contracts search",
          );
          return asArr(raw.contracts, (c) => {
            const co = asObj(c, "contract");
            return {
              id: reqStr(co.id, "id"),
              contract_code: optStr(co.contract_code) ?? "",
              title: optStr(co.title) ?? "",
              status: optStr(co.status) ?? "draft",
            };
          });
        }, []),
        safe(async () => {
          const raw = asObj(
            await get(`/api/notices/?${new URLSearchParams({ query: trimmed, limit: "5" })}`, signal),
            "notices search",
          );
          return asArr(raw.notices, (n) => {
            const no = asObj(n, "notice");
            return {
              id: reqStr(no.id, "id"),
              subject: optStr(no.subject) ?? "",
              direction: optStr(no.direction) ?? "received",
              status: optStr(no.status) ?? "Open",
              reply_due_on: optStr(no.reply_due_on),
            };
          });
        }, []),
        hasCap("authorities:search")
          ? safe(async () => {
              const raw = asObj(
                await request<unknown>(
                  "/api/authorities/search",
                  jsonInit(
                    "POST",
                    {
                      query: trimmed,
                      mode: "keyword",
                      limit: 5,
                      offset: 0,
                      language: "en",
                    },
                    signal,
                  ),
                ),
                "authorities search",
              );
              return asArr(raw.results, (a) => {
                const ao = asObj(a, "authority");
                return {
                  id: reqStr(ao.authority_document_id, "authority id"),
                  title: optStr(ao.title) ?? "Authority",
                  court_name: optStr(ao.court_name) ?? "",
                  decision_date: optStr(ao.decision_date),
                  neutral_citation: optStr(ao.neutral_citation),
                };
              });
            }, [])
          : Promise.resolve([]),
      ]);

      return { matters, clients, contracts, notices, authorities };
    },

    // --- Matters CRUD & Extended Cockpit ---
    async listCourts(
      forumLevel?: string,
      q?: string,
      signal?: AbortSignal,
    ): Promise<{
      id: string;
      name: string;
      short_name: string | null;
      forum_level: string;
      jurisdiction: string | null;
      seat_city: string | null;
    }[]> {
      const params = new URLSearchParams();
      if (forumLevel?.trim()) params.set("forum_level", forumLevel.trim());
      const qs = params.toString() ? `?${params}` : "";
      const raw = asObj(await get(`/api/courts/${qs}`, signal), "courts catalog");
      const all = asArr(raw.courts, (item) => {
        const o = asObj(item, "court");
        return {
          id: reqStr(o.id, "court id"),
          name: reqStr(o.name, "court name"),
          short_name: optStr(o.short_name),
          forum_level: optStr(o.forum_level) ?? (forumLevel?.trim() || "high_court"),
          jurisdiction: optStr(o.jurisdiction),
          seat_city: optStr(o.seat_city),
        };
      });
      const needle = q?.trim().toLowerCase() ?? "";
      if (!needle) return all;
      return all.filter(
        (c) =>
          c.name.toLowerCase().includes(needle) ||
          (c.short_name ?? "").toLowerCase().includes(needle) ||
          (c.jurisdiction ?? "").toLowerCase().includes(needle) ||
          (c.seat_city ?? "").toLowerCase().includes(needle),
      );
    },

    async checkMatterCode(code: string, signal?: AbortSignal) {
      const raw = asObj(
        await get(`/api/matters/code-available?${new URLSearchParams({ code })}`, signal),
        "matter code check",
      );
      return {
        available: asBool(raw.available, false),
        normalised: optStr(raw.normalised) ?? code.toUpperCase(),
        suggestion: optStr(raw.suggestion),
        reason: optStr(raw.reason),
      };
    },

    async createMatter(input: MatterCreateInput) {
      const raw = asObj(await request<unknown>("/api/matters/", jsonInit("POST", input)), "created matter");
      return {
        id: reqStr(raw.id, "matter id"),
        matter_code: reqStr(raw.matter_code, "matter code"),
        title: reqStr(raw.title, "matter title"),
      };
    },

    async matterExtendedMeta(matterId: string, signal?: AbortSignal): Promise<MatterExtendedMeta> {
      const raw = asObj(await get(`/api/matters/${encodeURIComponent(matterId)}`, signal), "matter");
      return {
        id: reqStr(raw.id, "id"),
        updated_at: reqStr(raw.updated_at, "updated_at"),
        practice_area: optStr(raw.practice_area) ?? "Litigation",
        forum_level: optStr(raw.forum_level) ?? "high_court",
        opposing_party: optStr(raw.opposing_party),
        opposing_counsel: optStr(raw.opposing_counsel),
        judge_name: optStr(raw.judge_name),
        court_forum_number: optStr(raw.court_forum_number),
        item_number: optStr(raw.item_number),
        filing_date: optStr(raw.filing_date),
        has_stay: asBool(raw.has_stay, false),
        has_interim_order: asBool(raw.has_interim_order, false),
        conflict_status: optStr(raw.conflict_status),
      };
    },

    async updateMatter(matterId: string, patch: MatterUpdateInput) {
      return asObj(
        await request<unknown>(`/api/matters/${encodeURIComponent(matterId)}`, jsonInit("PATCH", patch)),
        "updated matter",
      );
    },

    async matterTimeline(matterId: string, sort: "asc" | "desc" = "desc", signal?: AbortSignal): Promise<TimelineItem[]> {
      const raw = asObj(
        await get(`/api/matters/${encodeURIComponent(matterId)}/timeline?sort=${sort}&limit=100`, signal),
        "timeline",
      );
      return asArr(raw.items, (item) => {
        const o = asObj(item, "timeline item");
        return {
          id: reqStr(o.id, "timeline id"),
          event_type: optStr(o.event_type) ?? "activity",
          event_date: optStr(o.event_date) ?? "",
          event_time: optStr(o.event_time),
          title: optStr(o.title) ?? "Event",
          status: optStr(o.status),
          summary: optStr(o.summary),
          badges: asArr(o.badges, (b) => String(b)),
          order_kind: optStr(o.order_kind),
          stay_status: optStr(o.stay_status),
        };
      });
    },

    async matterCommunications(matterId: string, signal?: AbortSignal): Promise<CommunicationRecord[]> {
      const raw = asObj(
        await get(`/api/matters/${encodeURIComponent(matterId)}/communications`, signal),
        "communications",
      );
      return asArr(raw.communications, (item) => {
        const o = asObj(item, "communication");
        return {
          id: reqStr(o.id, "comm id"),
          direction: o.direction === "inbound" ? "inbound" : "outbound",
          channel: (optStr(o.channel) as CommunicationRecord["channel"]) ?? "note",
          subject: optStr(o.subject),
          body: optStr(o.body) ?? "",
          recipient_name: optStr(o.recipient_name),
          recipient_email: optStr(o.recipient_email),
          recipient_phone: optStr(o.recipient_phone),
          status: optStr(o.status) ?? "logged",
          occurred_at: optStr(o.occurred_at) ?? "",
          created_at: optStr(o.created_at) ?? "",
        };
      });
    },

    async createCommunication(
      matterId: string,
      payload: {
        channel: CommunicationRecord["channel"];
        direction: CommunicationRecord["direction"];
        subject?: string | null;
        recipient_name?: string | null;
        body: string;
      },
    ) {
      return asObj(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/communications`,
          jsonInit("POST", payload),
        ),
        "communication",
      );
    },

    async listMatterClients(
      matterId: string,
      signal?: AbortSignal,
    ): Promise<MatterLinkedClientContact[]> {
      const raw = asObj(
        await get(
          `/api/matters/${encodeURIComponent(matterId)}/client-verification`,
          signal,
        ),
        "matter linked clients",
      );
      return asArr(raw.clients, (item) => {
        const o = asObj(item, "matter client");
        return {
          client_id: reqStr(o.client_id, "client id"),
          client_name: optStr(o.client_name) ?? "Client",
          client_type: optStr(o.client_type) ?? "individual",
          role: optStr(o.role),
          is_primary: asBool(o.is_primary, false),
          primary_contact_name: optStr(o.primary_contact_name),
          primary_contact_email: optStr(o.primary_contact_email),
          primary_contact_phone: optStr(o.primary_contact_phone),
          status: optStr(o.status) ?? "required",
        };
      });
    },

    async listMatterEmailTemplates(
      matterId: string,
      signal?: AbortSignal,
    ): Promise<MatterEmailTemplate[]> {
      const raw = asObj(
        await get(
          `/api/matters/${encodeURIComponent(matterId)}/communications/email-templates`,
          signal,
        ),
        "matter email templates",
      );
      return asArr(raw.templates, (item) => {
        const o = asObj(item, "email template");
        return {
          id: reqStr(o.id, "template id"),
          name: optStr(o.name) ?? "Template",
          kind: optStr(o.kind) ?? "general",
          description: optStr(o.description),
          subject_template: optStr(o.subject_template) ?? "",
          body_template: optStr(o.body_template) ?? "",
          is_active: asBool(o.is_active, true),
        };
      });
    },

    async uploadMatterEmailAttachment(
      matterId: string,
      file: { name: string; mimeType: string; bytes: Uint8Array },
      signal?: AbortSignal,
    ): Promise<MatterComposeEmailAttachment> {
      const snapshot = new Uint8Array(file.bytes);
      const body = new FormData();
      const part = {
        name: multipartFilename(file.name),
        type: file.mimeType || "application/octet-stream",
        bytes: async () => snapshot,
      };
      body.append("file", part as unknown as Blob);
      try {
        const raw = asObj(
          await request<unknown>(
            `/api/matters/${encodeURIComponent(matterId)}/communications/email-attachments`,
            { method: "POST", body, signal },
          ),
          "email attachment",
        );
        return {
          attachment_id: reqStr(raw.attachment_id, "attachment id"),
          filename: optStr(raw.filename) ?? file.name,
          content_type: optStr(raw.content_type),
          size_bytes: optNum(raw.size_bytes) ?? file.bytes.length,
          sha256_hex: optStr(raw.sha256_hex) ?? "",
        };
      } finally {
        snapshot.fill(0);
      }
    },

    async previewMatterEmail(
      matterId: string,
      payload: {
        template_id?: string | null;
        subject?: string | null;
        body?: string | null;
        recipient_email: string;
        recipient_name?: string | null;
        client_id?: string | null;
        attachment_ids?: string[];
        variables?: Record<string, string>;
      },
    ): Promise<MatterComposeEmailPreview> {
      const raw = asObj(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/communications/preview-email`,
          jsonInit("POST", {
            template_id: payload.template_id ?? null,
            subject: payload.subject?.trim() || null,
            body: payload.body?.trim() || null,
            recipient_email: payload.recipient_email.trim(),
            recipient_name: payload.recipient_name?.trim() || null,
            client_id: payload.client_id ?? null,
            attachment_ids: payload.attachment_ids ?? [],
            variables: payload.variables ?? {},
          }),
        ),
        "matter email preview",
      );
      return {
        subject: optStr(raw.subject) ?? "",
        body: typeof raw.body === "string" ? raw.body : "",
        missing_variables: asArr(raw.missing_variables, (v) => String(v)),
        invalid_placeholders: asArr(raw.invalid_placeholders, (v) => String(v)),
        preview_token: optStr(raw.preview_token),
        preview_expires_at: optStr(raw.preview_expires_at),
        attachments: asArr(raw.attachments, (item) => {
          const a = asObj(item, "preview attachment");
          return {
            attachment_id: optStr(a.attachment_id) ?? "",
            filename: optStr(a.filename) ?? "attachment",
            content_type: optStr(a.content_type),
            size_bytes: optNum(a.size_bytes) ?? 0,
            sha256_hex: optStr(a.sha256_hex) ?? "",
          };
        }),
      };
    },

    async sendMatterEmail(
      matterId: string,
      payload: {
        template_id?: string | null;
        subject?: string | null;
        body?: string | null;
        recipient_email: string;
        recipient_name?: string | null;
        client_id?: string | null;
        attachment_ids?: string[];
        variables?: Record<string, string>;
        preview_token: string;
      },
    ) {
      return asObj(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/communications/send-email`,
          jsonInit("POST", {
            template_id: payload.template_id ?? null,
            subject: payload.subject?.trim() || null,
            body: payload.body?.trim() || null,
            recipient_email: payload.recipient_email.trim(),
            recipient_name: payload.recipient_name?.trim() || null,
            client_id: payload.client_id ?? null,
            attachment_ids: payload.attachment_ids ?? [],
            variables: payload.variables ?? {},
            preview_token: payload.preview_token,
          }),
        ),
        "sent matter email",
      );
    },

    async matterStatutes(matterId: string, signal?: AbortSignal): Promise<MatterStatuteRef[]> {
      const raw = asObj(
        await get(`/api/matters/${encodeURIComponent(matterId)}/statute-references`, signal),
        "matter statutes",
      );
      return asArr(raw.references, (item) => {
        const o = asObj(item, "statute ref");
        return {
          id: reqStr(o.id, "ref id"),
          section_id: reqStr(o.section_id, "section id"),
          statute_id: reqStr(o.statute_id, "statute id"),
          statute_short_name: optStr(o.statute_short_name) ?? "Statute",
          section_number: optStr(o.section_number) ?? "",
          section_label: optStr(o.section_label),
          legal_status: optStr(o.legal_status) ?? "in_force",
          relevance: (optStr(o.relevance) as MatterStatuteRef["relevance"]) ?? "cited",
          notes: optStr(o.notes),
        };
      });
    },

    async addMatterStatute(
      matterId: string,
      payload: { section_id: string; relevance: "cited" | "opposing" | "context"; notes?: string | null },
    ) {
      return asObj(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/statute-references`,
          jsonInit("POST", payload),
        ),
        "added statute ref",
      );
    },

    async removeMatterStatute(matterId: string, referenceId: string) {
      await request<unknown>(
        `/api/matters/${encodeURIComponent(matterId)}/statute-references/${encodeURIComponent(referenceId)}`,
        { method: "DELETE" },
      );
    },

    async listStatutesLite(signal?: AbortSignal): Promise<{ id: string; short_name: string; long_name: string }[]> {
      const raw = asObj(await get("/api/statutes/", signal), "statutes");
      return asArr(raw.statutes, (item) => {
        const o = asObj(item, "statute");
        return {
          id: reqStr(o.id, "statute id"),
          short_name: optStr(o.short_name) ?? "Statute",
          long_name: optStr(o.long_name) ?? "",
        };
      });
    },

    async listStatuteSectionsLite(
      statuteId: string,
      signal?: AbortSignal,
    ): Promise<{ id: string; section_number: string; section_label: string | null }[]> {
      const raw = asObj(
        await get(`/api/statutes/${encodeURIComponent(statuteId)}/sections`, signal),
        "statute sections",
      );
      return asArr(raw.sections, (item) => {
        const o = asObj(item, "section");
        return {
          id: reqStr(o.id, "section id"),
          section_number: optStr(o.section_number) ?? "",
          section_label: optStr(o.section_label) ?? optStr(o.title),
        };
      }, 500);
    },

    async matterBilling(
      matterId: string,
      signal?: AbortSignal,
    ): Promise<{ time_entries: TimeEntryRecord[]; invoices: InvoiceRecord[] }> {
      const raw = asObj(
        await get(`/api/matters/${encodeURIComponent(matterId)}/workspace`, signal),
        "matter billing workspace",
      );
      return {
        time_entries: asArr(raw.time_entries, (item) => {
          const o = asObj(item, "time entry");
          return {
            id: reqStr(o.id, "time entry id"),
            work_date: optStr(o.work_date) ?? "",
            description: optStr(o.description) ?? "",
            duration_minutes: optNum(o.duration_minutes) ?? 0,
            billable: asBool(o.billable, true),
            rate_currency: optStr(o.rate_currency) ?? "INR",
            rate_amount_minor: optNum(o.rate_amount_minor),
            total_amount_minor: optNum(o.total_amount_minor) ?? 0,
            is_invoiced: asBool(o.is_invoiced, false),
            author_name: optStr(o.author_name),
          };
        }),
        invoices: asArr(raw.invoices, (item) => {
          const o = asObj(item, "invoice");
          const total = optNum(o.total_amount_minor) ?? optNum(o.subtotal_amount_minor) ?? 0;
          const paid =
            optNum(o.amount_received_minor) ?? optNum(o.paid_amount_minor) ?? 0;
          return {
            id: reqStr(o.id, "invoice id"),
            invoice_number: optStr(o.invoice_number),
            status: optStr(o.status) ?? "draft",
            issued_on: optStr(o.issued_on),
            due_on: optStr(o.due_on),
            client_name: optStr(o.client_name),
            currency: optStr(o.currency) ?? "INR",
            total_amount_minor: total,
            paid_amount_minor: paid,
            amount_received_minor: paid,
            balance_due_minor: optNum(o.balance_due_minor) ?? Math.max(0, total - paid),
          };
        }),
      };
    },

    async listMatterInvoicesExtended(
      matterId: string,
      signal?: AbortSignal,
    ): Promise<MatterInvoiceExtended[]> {
      const raw = asObj(
        await get(
          `/api/matters/${encodeURIComponent(matterId)}/invoices-ext`,
          signal,
        ),
        "matter invoices extended",
      );
      return asArr(raw.invoices, decodeInvoiceExtended);
    },

    async createMatterInvoice(
      matterId: string,
      payload: {
        issued_on: string;
        due_on?: string | null;
        client_name?: string | null;
        status?: "draft" | "issued";
        notes?: string | null;
        tax_amount_minor?: number;
        include_uninvoiced_time_entries?: boolean;
        manual_items?: {
          description: string;
          amount_minor: number;
          category?: string | null;
          sac_hsn?: string | null;
        }[];
      },
    ): Promise<MatterInvoiceExtended> {
      return decodeInvoiceExtended(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/invoices`,
          jsonInit("POST", {
            issued_on: payload.issued_on,
            due_on: payload.due_on || null,
            client_name: payload.client_name?.trim() || null,
            status: payload.status ?? "draft",
            notes: payload.notes?.trim() || null,
            tax_amount_minor: payload.tax_amount_minor ?? 0,
            include_uninvoiced_time_entries:
              payload.include_uninvoiced_time_entries ?? true,
            manual_items: payload.manual_items ?? [],
          }),
        ),
      );
    },

    async issueMatterInvoice(
      matterId: string,
      invoiceId: string,
    ): Promise<MatterInvoiceExtended> {
      return decodeInvoiceExtended(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/invoices/${encodeURIComponent(invoiceId)}/issue`,
          { method: "POST" },
        ),
      );
    },

    async voidMatterInvoice(
      matterId: string,
      invoiceId: string,
      options?: { reason?: string | null; isDraft?: boolean },
    ): Promise<MatterInvoiceExtended> {
      const path = options?.isDraft
        ? `/api/matters/${encodeURIComponent(matterId)}/invoices/${encodeURIComponent(invoiceId)}/void`
        : `/api/matters/${encodeURIComponent(matterId)}/invoices/${encodeURIComponent(invoiceId)}/void-oc`;
      const init = options?.isDraft
        ? { method: "POST" }
        : jsonInit("POST", { reason: options?.reason?.trim() || null });
      return decodeInvoiceExtended(await request<unknown>(path, init));
    },

    async recordMatterInvoicePayment(
      matterId: string,
      invoiceId: string,
      payload: {
        amount_minor: number;
        paid_on: string;
        payment_mode: string;
        payment_reference?: string | null;
        notes?: string | null;
      },
    ): Promise<MatterInvoiceExtended> {
      return decodeInvoiceExtended(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/invoices/${encodeURIComponent(invoiceId)}/payments`,
          jsonInit("POST", {
            amount_minor: payload.amount_minor,
            paid_on: payload.paid_on,
            payment_mode: payload.payment_mode.trim(),
            payment_reference: payload.payment_reference?.trim() || null,
            notes: payload.notes?.trim() || null,
          }),
        ),
      );
    },

    async downloadMatterInvoicePdf(
      matterId: string,
      invoiceId: string,
      requestBytes: RequestBytes,
      signal?: AbortSignal,
    ) {
      return requestBytes(
        `/api/matters/${encodeURIComponent(matterId)}/invoices/${encodeURIComponent(invoiceId)}/download`,
        { maxBytes: MAX_PARITY_DOWNLOAD_BYTES, signal },
      );
    },

    async listCompanyUsers(signal?: AbortSignal): Promise<CompanyUserOption[]> {
      const raw = asObj(
        await get("/api/companies/current/users", signal),
        "company users",
      );
      return asArr(raw.users, (item) => {
        const u = asObj(item, "company user");
        return {
          membership_id: reqStr(u.membership_id, "membership id"),
          user_id: optStr(u.user_id) ?? "",
          full_name: optStr(u.full_name) ?? optStr(u.email) ?? "Member",
          email: optStr(u.email) ?? "",
          role: optStr(u.role) ?? "member",
          membership_active: asBool(u.membership_active, true),
          user_active: asBool(u.user_active, true),
        };
      });
    },

    async manageMatterTask(
      matterId: string,
      taskId: string,
      payload: {
        owner_membership_id?: string | null;
        status?: string;
        priority?: string;
        expected_updated_at?: string | null;
        expected_lifecycle_version?: number | null;
      },
    ) {
      return asObj(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/tasks/${encodeURIComponent(taskId)}`,
          jsonInit("PATCH", payload),
        ),
        "updated matter task",
      );
    },

    async listMattersLite(
      q?: string,
      cursor?: string | null,
      signal?: AbortSignal,
    ): Promise<{
      matters: {
        id: string;
        matter_code: string;
        title: string;
        status: string;
        client_name: string | null;
      }[];
      next_cursor: string | null;
    }> {
      const params = new URLSearchParams({ limit: "25" });
      if (q?.trim()) params.set("q", q.trim());
      if (cursor) params.set("cursor", cursor);
      const raw = asObj(await get(`/api/matters/?${params}`, signal), "matters lite");
      return {
        matters: asArr(raw.matters, (m) => {
          const mo = asObj(m, "matter");
          return {
            id: reqStr(mo.id, "matter id"),
            matter_code: optStr(mo.matter_code) ?? "",
            title: optStr(mo.title) ?? "Untitled matter",
            status: optStr(mo.status) ?? "active",
            client_name: optStr(mo.client_name),
          };
        }),
        next_cursor: optStr(raw.next_cursor),
      };
    },

    async createTimeEntry(
      matterId: string,
      payload: {
        work_date: string;
        description: string;
        duration_minutes: number;
        billable: boolean;
        rate_currency?: string;
        rate_amount_minor?: number | null;
      },
    ) {
      return asObj(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/time-entries`,
          jsonInit("POST", payload),
        ),
        "time entry",
      );
    },

    async matterStrategyEntries(matterId: string, signal?: AbortSignal): Promise<StrategyEntry[]> {
      const raw = asObj(
        await get(`/api/matters/${encodeURIComponent(matterId)}/strategy-entries`, signal),
        "strategy entries",
      );
      return asArr(raw.entries, (item) => {
        const o = asObj(item, "strategy entry");
        return {
          id: reqStr(o.id, "entry id"),
          title: optStr(o.title) ?? "Strategy entry",
          body: optStr(o.body) ?? "",
          entry_type: (optStr(o.entry_type) as StrategyEntry["entry_type"]) ?? "plan",
          status: (optStr(o.status) as StrategyEntry["status"]) ?? "active",
          owner_name: optStr(o.owner_name),
          updated_at: optStr(o.updated_at) ?? "",
        };
      });
    },

    async createStrategyEntry(
      matterId: string,
      payload: {
        title: string;
        body: string;
        entry_type: "plan" | "decision" | "note";
        status?: "draft" | "active" | "archived";
      },
    ) {
      return asObj(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/strategy-entries`,
          jsonInit("POST", payload),
        ),
        "created strategy entry",
      );
    },

    async matterRecommendations(
      matterId: string,
      signal?: AbortSignal,
    ): Promise<InteractiveRecommendation[]> {
      const raw = asObj(
        await get(`/api/matters/${encodeURIComponent(matterId)}/recommendations`, signal),
        "recommendations",
      );
      return asArr(raw.recommendations, decodeRecommendation);
    },

    async generateRecommendation(
      matterId: string,
      payload: {
        type: "forum" | "authority" | "remedy" | "next_best_action" | "litigation_strategy";
        lawyer_thinking?: string | null;
      },
    ): Promise<InteractiveRecommendation> {
      return decodeRecommendation(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/recommendations`,
          { ...jsonInit("POST", payload), timeoutMs: 90_000 },
        ),
      );
    },

    async decideRecommendation(
      recommendationId: string,
      payload: {
        decision: "accepted" | "deferred" | "rejected" | "edited";
        selected_option_index?: number | null;
        notes?: string | null;
      },
    ): Promise<InteractiveRecommendation> {
      return decodeRecommendation(
        await request<unknown>(
          `/api/recommendations/${encodeURIComponent(recommendationId)}/decisions`,
          jsonInit("POST", payload),
        ),
      );
    },

    async createDraft(
      matterId: string,
      payload: {
        title: string;
        draft_type: "brief" | "notice" | "reply" | "memo" | "other";
        body?: string | null;
      },
    ) {
      const raw = asObj(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/drafts`,
          jsonInit("POST", payload),
        ),
        "created draft",
      );
      return { id: reqStr(raw.id, "draft id"), title: optStr(raw.title) ?? payload.title };
    },

    async updateDraftBody(matterId: string, draftId: string, body: string) {
      return asObj(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/drafts/${encodeURIComponent(draftId)}`,
          jsonInit("PATCH", { body }),
        ),
        "updated draft",
      );
    },

    async generateDraftVersion(matterId: string, draftId: string, focusNote?: string) {
      return asObj(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/drafts/${encodeURIComponent(draftId)}/generate`,
          { ...jsonInit("POST", { focus_note: focusNote?.trim() || null }), timeoutMs: 90_000 },
        ),
        "generated draft",
      );
    },

    async transitionDraft(
      matterId: string,
      draftId: string,
      action: "submit" | "request-changes" | "approve" | "finalize",
      notes?: string,
      courtRulesReviewed?: boolean | { courtRulesReviewed?: boolean },
    ) {
      const body: Record<string, unknown> = { notes: notes?.trim() || null };
      const reviewed =
        typeof courtRulesReviewed === "boolean"
          ? courtRulesReviewed
          : courtRulesReviewed?.courtRulesReviewed;
      if (action === "finalize" && typeof reviewed === "boolean") {
        body.court_rules_reviewed = reviewed;
      }
      return asObj(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/drafts/${encodeURIComponent(draftId)}/${action}`,
          jsonInit("POST", body),
        ),
        "draft transition",
      );
    },

    // --- Calendar Multi-Day Range + Cause List + Case Tracking ---
    async calendarRange(from: string, to: string, signal?: AbortSignal): Promise<CalendarRangeEvent[]> {
      dateOnly(from);
      dateOnly(to);
      const raw = asObj(
        await get(`/api/calendar/events?${new URLSearchParams({ from, to })}`, signal),
        "calendar range",
      );
      return asArr(raw.events, (item) => {
        const o = asObj(item, "calendar event");
        return {
          id: reqStr(o.id, "event id"),
          kind: optStr(o.kind) ?? "deadline",
          display_type: optStr(o.display_type) ?? optStr(o.kind) ?? "deadline",
          occurs_on: optStr(o.occurs_on) ?? from,
          title: optStr(o.title) ?? "Event",
          matter_id: optStr(o.matter_id) ?? "",
          matter_title: optStr(o.matter_title) ?? "",
          matter_code: optStr(o.matter_code) ?? "",
          status: optStr(o.status),
          ip_docket_id: optStr(o.ip_docket_id),
          detail: optStr(o.detail),
          court_label: optStr(o.court_label),
          hearing_time: optStr(o.hearing_time),
          time_status: optStr(o.time_status),
          session_label: optStr(o.session_label),
          timezone: optStr(o.timezone),
          source_type: optStr(o.source_type),
          source_id: optStr(o.source_id),
          hearing_mode: optStr(o.hearing_mode),
          meeting_url: optStr(o.meeting_url),
          location_text: optStr(o.location_text),
          is_overdue: asBool(o.is_overdue, false),
          is_completed: asBool(o.is_completed, false),
        };
      });
    },

    async causeListPreview(
      date: string,
      court?: string,
      signal?: AbortSignal,
    ): Promise<CauseListRow[]> {
      dateOnly(date);
      const raw = asObj(
        await request<unknown>(
          "/api/cause-lists/preview",
          jsonInit(
            "POST",
            {
              date,
              court: court?.trim() || null,
              source: "both",
              sort: "hearing_date",
              include_disposed: false,
            },
            signal,
          ),
        ),
        "cause list preview",
      );
      return asArr(raw.rows, (item) => {
        const o = asObj(item, "cause list row");
        const origRaw =
          o.official_original_values &&
          typeof o.official_original_values === "object" &&
          !Array.isArray(o.official_original_values)
            ? (o.official_original_values as Record<string, unknown>)
            : {};
        const origMap: Record<string, string | null> = {};
        for (const [k, val] of Object.entries(origRaw)) {
          origMap[k] = typeof val === "string" ? val : null;
        }
        return {
          serial_number: optNum(o.serial_number) ?? 0,
          file_number: optStr(o.file_number) ?? "",
          court_name: optStr(o.court_name) ?? "Court not recorded",
          case_number: optStr(o.case_number) ?? "",
          case_title: optStr(o.case_title) ?? "",
          judge_name: optStr(o.judge_name) ?? "",
          court_item: optStr(o.court_item) ?? "",
          court_number: optStr(o.court_number),
          item_number: optStr(o.item_number),
          hearing_notes: optStr(o.hearing_notes),
          meeting_url: optStr(o.meeting_url),
          official_entry_id: optStr(o.official_entry_id),
          official_match_status: optStr(o.official_match_status),
          official_match_reason: optStr(o.official_match_reason),
          official_list_type: optStr(o.official_list_type),
          official_version: optNum(o.official_version),
          official_source_name: optStr(o.official_source_name),
          official_source_url: optStr(o.official_source_url),
          official_published_at: optStr(o.official_published_at),
          official_retrieved_at: optStr(o.official_retrieved_at),
          official_manual_override_fields: asArr(o.official_manual_override_fields, (x) =>
            String(x),
          ),
          official_original_values: origMap,
          lawyers_appearing: optStr(o.lawyers_appearing) ?? "",
          hearing_date: optStr(o.hearing_date) ?? date,
          source: optStr(o.source) ?? "hearings",
          source_ref: optStr(o.source_ref),
          matter_id: optStr(o.matter_id),
        };
      });
    },

    async caseTrackingStatus(signal?: AbortSignal) {
      const raw = asObj(await get("/api/case-tracking/status", signal), "case tracking status");
      return {
        enabled: asBool(raw.enabled, false),
        provider: optStr(raw.provider) ?? "ecourtsindia",
        configured: asBool(raw.configured, false),
        reason: optStr(raw.reason),
      };
    },

    async listCaseTrackingBookmarks(
      q?: string,
      cursor?: string | null,
      signal?: AbortSignal,
    ): Promise<{ bookmarks: TrackedCaseBookmark[]; next_cursor: string | null }> {
      const params = new URLSearchParams({ limit: "25" });
      if (q?.trim()) params.set("q", q.trim());
      if (cursor) params.set("cursor", cursor);
      const raw = asObj(await get(`/api/case-tracking/bookmarks?${params}`, signal), "bookmarks");
      return {
        bookmarks: asArr(raw.bookmarks, decodeBookmark),
        next_cursor: optStr(raw.next_cursor),
      };
    },

    async searchTrackedCases(payload: { query?: string; cnr_number?: string; case_number?: string }) {
      const raw = asObj(
        await request<unknown>("/api/case-tracking/search", jsonInit("POST", payload)),
        "case tracking search",
      );
      return asArr(raw.results, (item) => {
        const o = asObj(item, "search result");
        return {
          provider: optStr(o.provider) ?? "ecourtsindia",
          cnr_number: optStr(o.cnr_number),
          case_number: optStr(o.case_number),
          court_name: optStr(o.court_name),
          case_title: optStr(o.case_title) ?? "Tracked case",
          current_status: optStr(o.current_status),
          current_stage: optStr(o.current_stage),
          next_hearing_on: optStr(o.next_hearing_on),
        };
      });
    },

    async createTrackedCaseBookmark(payload: {
      case_title: string;
      cnr_number?: string | null;
      case_number?: string | null;
      court_name?: string | null;
      current_status?: string | null;
      next_hearing_on?: string | null;
    }) {
      return decodeBookmark(
        await request<unknown>("/api/case-tracking/bookmarks", jsonInit("POST", payload)),
      );
    },

    async refreshTrackedCaseBookmark(bookmarkId: string) {
      const raw = asObj(
        await request<unknown>(
          `/api/case-tracking/bookmarks/${encodeURIComponent(bookmarkId)}/refresh`,
          { method: "POST", timeoutMs: 90_000 },
        ),
        "refresh bookmark",
      );
      return decodeBookmark(raw.bookmark);
    },

    async listTrackedCaseUpdates(bookmarkId: string, signal?: AbortSignal): Promise<TrackedCaseUpdate[]> {
      const raw = asObj(
        await get(`/api/case-tracking/bookmarks/${encodeURIComponent(bookmarkId)}/updates`, signal),
        "tracked case updates",
      );
      return asArr(raw.updates, (item) => {
        const o = asObj(item, "update");
        let aiSummaryText: string | null = optStr(o.ai_summary);
        if (!aiSummaryText && o.ai_summary && typeof o.ai_summary === "object" && !Array.isArray(o.ai_summary)) {
          const aiObj = o.ai_summary as Record<string, unknown>;
          const headline =
            optStr(aiObj.summary) ??
            optStr(aiObj.overview) ??
            optStr(aiObj.outcome) ??
            optStr(aiObj.text);
          const bullets = Array.isArray(aiObj.key_points)
            ? aiObj.key_points.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
            : [];
          const combined = [headline, ...bullets].filter(Boolean).join(" • ");
          aiSummaryText = combined || null;
        }
        return {
          id: reqStr(o.id, "update id"),
          update_type: optStr(o.update_type) ?? "status_change",
          title: optStr(o.title) ?? "Case update",
          summary: optStr(o.summary),
          ai_summary: aiSummaryText,
          source_url: optStr(o.source_url),
          order_date: optStr(o.order_date),
          hearing_date: optStr(o.hearing_date),
          created_at: optStr(o.created_at) ?? "",
        };
      });
    },

    async downloadTrackedCaseOrderSource(
      bookmarkId: string,
      updateId: string,
      requestBytes: RequestBytes,
      inline = false,
      signal?: AbortSignal,
    ) {
      const qs = inline ? "?inline=true" : "";
      return requestBytes(
        `/api/case-tracking/bookmarks/${encodeURIComponent(bookmarkId)}/updates/${encodeURIComponent(updateId)}/source${qs}`,
        { maxBytes: MAX_PARITY_DOWNLOAD_BYTES, signal },
      );
    },

    // --- Clients ---
    async listClients(
      q?: string,
      cursor?: string | null,
      signal?: AbortSignal,
    ): Promise<{ clients: ClientRecord[]; next_cursor: string | null }> {
      const params = new URLSearchParams({ limit: "30" });
      if (q?.trim()) params.set("q", q.trim());
      if (cursor) params.set("cursor", cursor);
      const raw = asObj(await get(`/api/clients/?${params}`, signal), "clients");
      return {
        clients: asArr(raw.clients, decodeClient),
        next_cursor: optStr(raw.next_cursor),
      };
    },

    async getClient(clientId: string, signal?: AbortSignal): Promise<ClientRecord> {
      return decodeClient(await get(`/api/clients/${encodeURIComponent(clientId)}`, signal));
    },

    async createClient(payload: {
      name: string;
      client_type: ClientRecord["client_type"];
      primary_contact_name?: string | null;
      primary_contact_email?: string | null;
      primary_contact_phone?: string | null;
      city?: string | null;
      state?: string | null;
      pan?: string | null;
      gstin?: string | null;
      internal_notes?: string | null;
    }): Promise<ClientRecord> {
      return decodeClient(
        await request<unknown>("/api/clients/", jsonInit("POST", payload)),
      );
    },

    async assignClientToMatter(
      matterId: string,
      payload: {
        client_id: string;
        role?: string | null;
        is_primary?: boolean | null;
      },
    ) {
      const raw = asObj(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/clients`,
          jsonInit("POST", {
            client_id: payload.client_id,
            role: payload.role?.trim() || null,
            is_primary:
              typeof payload.is_primary === "boolean"
                ? payload.is_primary
                : null,
          }),
        ),
        "client matter assignment",
      );
      return {
        id: optStr(raw.id) ?? "",
        matter_id: optStr(raw.matter_id) ?? matterId,
        client_id: optStr(raw.client_id) ?? payload.client_id,
        role: optStr(raw.role),
        is_primary: asBool(raw.is_primary, false),
        matter_client_name: optStr(raw.matter_client_name),
      };
    },

    async unassignClientFromMatter(matterId: string, clientId: string) {
      await request<unknown>(
        `/api/matters/${encodeURIComponent(matterId)}/clients/${encodeURIComponent(clientId)}`,
        { method: "DELETE" },
      );
    },

    // --- Notices (Workspace-wide & Matter-scoped) ---
    async listNotices(
      filters: {
        query?: string;
        direction?: "received" | "sent";
        matter_id?: string;
        reply_status?: string;
        cursor?: string | null;
      } = {},
      signal?: AbortSignal,
    ): Promise<{ notices: NoticeRecord[]; total: number | null; next_cursor: string | null }> {
      const params = new URLSearchParams({ limit: "30", include_total: "true" });
      if (filters.query?.trim()) params.set("query", filters.query.trim());
      if (filters.direction) params.set("direction", filters.direction);
      if (filters.matter_id) params.set("matter_id", filters.matter_id);
      if (filters.reply_status) params.set("reply_status", filters.reply_status);
      if (filters.cursor) params.set("cursor", filters.cursor);
      const raw = asObj(await get(`/api/notices/?${params}`, signal), "notices");
      return {
        notices: asArr(raw.notices, decodeNotice),
        total: optNum(raw.total),
        next_cursor: optStr(raw.next_cursor),
      };
    },

    async noticeSummary(matterId?: string, signal?: AbortSignal): Promise<NoticeSummary> {
      const qs = matterId ? `?${new URLSearchParams({ matter_id: matterId })}` : "";
      const raw = asObj(await get(`/api/notices/summary${qs}`, signal), "notice summary");
      return {
        received_count: optNum(raw.received_count) ?? 0,
        sent_count: optNum(raw.sent_count) ?? 0,
        pending_reply_count: optNum(raw.pending_reply_count) ?? 0,
        overdue_reply_count: optNum(raw.overdue_reply_count) ?? 0,
        due_today_reply_count: optNum(raw.due_today_reply_count) ?? 0,
        due_this_week_reply_count: optNum(raw.due_this_week_reply_count) ?? 0,
      };
    },

    async getNotice(noticeId: string, signal?: AbortSignal): Promise<NoticeRecord> {
      return decodeNotice(await get(`/api/notices/${encodeURIComponent(noticeId)}`, signal));
    },

    async createNotice(payload: {
      subject: string;
      direction: "received" | "sent";
      type?: string | null;
      status?: string;
      authority?: string | null;
      received_from?: string | null;
      received_on?: string | null;
      sent_on?: string | null;
      reply_due_on?: string | null;
      reply_required?: boolean;
      summary?: string | null;
      matter_ids?: string[];
    }): Promise<NoticeRecord> {
      return decodeNotice(
        await request<unknown>("/api/notices/", jsonInit("POST", payload)),
      );
    },

    async updateNotice(
      noticeId: string,
      payload: {
        expected_updated_at: string;
        status?: string;
        reply_sent?: boolean;
        reply_sent_on?: string | null;
        response?: string | null;
        summary?: string | null;
      },
    ): Promise<NoticeRecord> {
      return decodeNotice(
        await request<unknown>(
          `/api/notices/${encodeURIComponent(noticeId)}`,
          jsonInit("PATCH", payload),
        ),
      );
    },

    async getNoticeUploadPolicy(
      signal?: AbortSignal,
    ): Promise<NoticeUploadPolicy> {
      const raw = asObj(
        await get("/api/notices/upload-policy", signal),
        "notice upload policy",
      );
      const st = optStr(raw.state);
      const state: NoticeUploadPolicy["state"] =
        st === "unlimited" ||
        st === "ok" ||
        st === "warning" ||
        st === "hard_limit"
          ? st
          : "ok";
      return {
        company_id: optStr(raw.company_id) ?? "",
        max_upload_size_bytes:
          optNum(raw.max_upload_size_bytes) ?? MAX_PARITY_DOWNLOAD_BYTES,
        remaining_bytes: optNum(raw.remaining_bytes),
        state,
      };
    },

    async uploadNoticeFile(
      noticeId: string,
      expectedUpdatedAt: string,
      file: { name: string; mimeType: string; bytes: Uint8Array },
      signal?: AbortSignal,
    ): Promise<NoticeRecord> {
      const snapshot = new Uint8Array(file.bytes);
      const body = new FormData();
      const part = {
        name: multipartFilename(file.name),
        type: file.mimeType || "application/octet-stream",
        bytes: async () => snapshot,
      };
      body.append("file", part as unknown as Blob);
      body.append("expected_updated_at", expectedUpdatedAt);
      try {
        return decodeNotice(
          await request<unknown>(
            `/api/notices/${encodeURIComponent(noticeId)}/file`,
            { method: "POST", body, signal },
          ),
        );
      } finally {
        snapshot.fill(0);
      }
    },

    async downloadNoticeFile(
      noticeId: string,
      requestBytes: RequestBytes,
      signal?: AbortSignal,
    ) {
      return requestBytes(
        `/api/notices/${encodeURIComponent(noticeId)}/download`,
        { maxBytes: MAX_PARITY_DOWNLOAD_BYTES, signal },
      );
    },

    async getNoticeEmailRecipients(
      noticeId: string,
      signal?: AbortSignal,
    ): Promise<NoticeEmailRecipients> {
      const raw = asObj(
        await get(
          `/api/notices/${encodeURIComponent(noticeId)}/email-recipients`,
          signal,
        ),
        "notice email recipients",
      );
      return {
        notice_id: optStr(raw.notice_id) ?? noticeId,
        default_subject: optStr(raw.default_subject) ?? "",
        default_body: typeof raw.default_body === "string" ? raw.default_body : "",
        has_file: asBool(raw.has_file, false),
        filename: optStr(raw.filename),
        recipients: asArr(raw.recipients, (item) => {
          const r = asObj(item, "notice email recipient");
          return {
            email: reqStr(r.email, "recipient email"),
            name: optStr(r.name),
            source: optStr(r.source) ?? "client",
            matter_id: optStr(r.matter_id),
            matter_title: optStr(r.matter_title),
            client_id: optStr(r.client_id),
          };
        }),
      };
    },

    async previewNoticeEmail(
      noticeId: string,
      payload: {
        recipient_email: string;
        recipient_name?: string | null;
        subject?: string | null;
        body?: string | null;
        include_attachment?: boolean;
        matter_id?: string | null;
        client_id?: string | null;
      },
    ): Promise<NoticeEmailPreview> {
      const raw = asObj(
        await request<unknown>(
          `/api/notices/${encodeURIComponent(noticeId)}/preview-email`,
          jsonInit("POST", {
            recipient_email: payload.recipient_email.trim(),
            recipient_name: payload.recipient_name?.trim() || null,
            subject: payload.subject?.trim() || null,
            body: payload.body?.trim() || null,
            include_attachment: payload.include_attachment ?? true,
            matter_id: payload.matter_id ?? null,
            client_id: payload.client_id ?? null,
          }),
        ),
        "notice email preview",
      );
      return {
        notice_id: optStr(raw.notice_id) ?? noticeId,
        source_kind: optStr(raw.source_kind) ?? "standalone",
        recipient_email: optStr(raw.recipient_email) ?? payload.recipient_email,
        recipient_name: optStr(raw.recipient_name),
        subject: optStr(raw.subject) ?? "",
        body: typeof raw.body === "string" ? raw.body : "",
        include_attachment: asBool(raw.include_attachment, false),
        attachment_filename: optStr(raw.attachment_filename),
        attachment_size_bytes: optNum(raw.attachment_size_bytes),
        matter_id: optStr(raw.matter_id),
        preview_token: reqStr(raw.preview_token, "notice preview token"),
        expires_at: optStr(raw.expires_at) ?? "",
      };
    },

    async sendNoticeEmail(
      noticeId: string,
      payload: {
        recipient_email: string;
        recipient_name?: string | null;
        subject?: string | null;
        body?: string | null;
        include_attachment?: boolean;
        matter_id?: string | null;
        client_id?: string | null;
        preview_token: string;
      },
    ): Promise<NoticeEmailSendResult> {
      const raw = asObj(
        await request<unknown>(
          `/api/notices/${encodeURIComponent(noticeId)}/send-email`,
          jsonInit("POST", {
            recipient_email: payload.recipient_email.trim(),
            recipient_name: payload.recipient_name?.trim() || null,
            subject: payload.subject?.trim() || null,
            body: payload.body?.trim() || null,
            include_attachment: payload.include_attachment ?? true,
            matter_id: payload.matter_id ?? null,
            client_id: payload.client_id ?? null,
            preview_token: payload.preview_token,
          }),
        ),
        "notice email send",
      );
      return {
        notice_id: optStr(raw.notice_id) ?? noticeId,
        recipient_email: optStr(raw.recipient_email) ?? payload.recipient_email,
        recipient_name: optStr(raw.recipient_name),
        subject: optStr(raw.subject) ?? "",
        status: raw.status === "failed" ? "failed" : "sent",
        communication_id: optStr(raw.communication_id),
        attachment_filename: optStr(raw.attachment_filename),
        sent_at: optStr(raw.sent_at) ?? "",
        detail: optStr(raw.detail) ?? "Notice email processed.",
      };
    },

    // --- Legal Intake ---
    async listIntake(
      status?: string,
      assignedToMe = false,
      signal?: AbortSignal,
    ): Promise<IntakeRequest[]> {
      const params = new URLSearchParams();
      if (status) params.set("status", status);
      if (assignedToMe) params.set("assigned_to_me", "true");
      const qs = params.toString() ? `?${params}` : "";
      const raw = asObj(await get(`/api/intake/requests${qs}`, signal), "intake list");
      return asArr(raw.requests, decodeIntake);
    },

    async createIntake(payload: {
      title: string;
      requester_name: string;
      description: string;
      category?: string;
      priority?: IntakeRequest["priority"];
      requester_email?: string | null;
      business_unit?: string | null;
      desired_by?: string | null;
    }): Promise<IntakeRequest> {
      return decodeIntake(
        await request<unknown>("/api/intake/requests", jsonInit("POST", payload)),
      );
    },

    async updateIntake(
      requestId: string,
      payload: {
        status?: IntakeRequest["status"];
        priority?: IntakeRequest["priority"];
        triage_notes?: string | null;
      },
    ): Promise<IntakeRequest> {
      return decodeIntake(
        await request<unknown>(
          `/api/intake/requests/${encodeURIComponent(requestId)}`,
          jsonInit("PATCH", payload),
        ),
      );
    },

    async promoteIntake(
      requestId: string,
      payload: {
        matter_code: string;
        matter_title?: string | null;
        practice_area?: string | null;
        forum_level?:
          | "lower_court"
          | "high_court"
          | "supreme_court"
          | "tribunal"
          | "arbitration"
          | "advisory";
      },
    ): Promise<IntakeRequest> {
      return decodeIntake(
        await request<unknown>(
          `/api/intake/requests/${encodeURIComponent(requestId)}/promote`,
          jsonInit("POST", payload),
        ),
      );
    },
  };
}

export type WorkspaceParityRepository = ReturnType<
  typeof createWorkspaceParityRepository
>;
