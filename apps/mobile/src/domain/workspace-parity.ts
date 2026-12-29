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
  balance_due_minor: number;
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
            balance_due_minor: optNum(o.balance_due_minor) ?? Math.max(0, total - paid),
          };
        }),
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
          jsonInit("POST", payload),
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
          jsonInit("POST", { focus_note: focusNote?.trim() || null }),
        ),
        "generated draft",
      );
    },

    async transitionDraft(
      matterId: string,
      draftId: string,
      action: "submit" | "request-changes" | "approve" | "finalize",
      notes?: string,
    ) {
      return asObj(
        await request<unknown>(
          `/api/matters/${encodeURIComponent(matterId)}/drafts/${encodeURIComponent(draftId)}/${action}`,
          jsonInit("POST", { notes: notes?.trim() || null }),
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
          { method: "POST" },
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
          order_date: optStr(o.order_date),
          hearing_date: optStr(o.hearing_date),
          created_at: optStr(o.created_at) ?? "",
        };
      });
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
