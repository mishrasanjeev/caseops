// These projections follow apps/web/lib/api/{schemas,workspace-types,endpoints}.ts.
// Unknown additive fields are ignored; missing or malformed displayed facts fail closed.
export class ContractError extends Error {
  constructor(field: string) {
    super(`The server returned an unsupported ${field} response.`);
    this.name = "ContractError";
  }
}
type ObjectValue = Record<string, unknown>;
export function object(value: unknown, field = "record"): ObjectValue {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new ContractError(field);
  return value as ObjectValue;
}
export function string(value: unknown, field: string, max = 20000): string {
  if (typeof value !== "string" || value.length > max)
    throw new ContractError(field);
  return value;
}
function id(value: unknown, field = "identity"): string {
  const result = string(value, field, 200);
  if (!result.trim()) throw new ContractError(field);
  return result;
}
function optional(value: unknown, field: string): string | null {
  return value === undefined || value === null ? null : string(value, field);
}
export function reportableMembershipId(value: unknown): string | undefined {
  if (
    typeof value === "string" &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value) &&
    value !== "00000000-0000-0000-0000-000000000000"
  )
    return value;
}
function integer(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new ContractError(field);
  return value;
}
export function array<T>(
  value: unknown,
  field: string,
  decode: (item: unknown) => T,
  max = 1000,
): T[] {
  if (!Array.isArray(value) || value.length > max)
    throw new ContractError(`${field} (response limit)`);
  return value.map(decode);
}
export function dateOnly(value: unknown): string {
  const text = string(value, "date", 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) throw new ContractError("date");
  const year = Number(match[1]),
    month = Number(match[2]),
    day = Number(match[3]);
  const test = new Date(0);
  test.setUTCFullYear(year, month - 1, day);
  test.setUTCHours(12, 0, 0, 0);
  if (
    year < 1 ||
    test.getUTCFullYear() !== year ||
    test.getUTCMonth() !== month - 1 ||
    test.getUTCDate() !== day
  )
    throw new ContractError("date");
  return text;
}
function optionalDate(value: unknown): string | null {
  return value == null ? null : dateOnly(value);
}
export function parseFlexibleDateInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let candidate: string | null = null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    candidate = trimmed;
  } else {
    const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(trimmed);
    if (dmy) {
      candidate = `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
    } else if (/^\d{8}$/.test(trimmed)) {
      candidate = `${trimmed.slice(4, 8)}-${trimmed.slice(2, 4)}-${trimmed.slice(0, 2)}`;
    }
  }
  if (!candidate) return null;
  try {
    return dateOnly(candidate);
  } catch {
    return null;
  }
}
export function localDay(now = new Date()): string {
  return `${now.getFullYear().toString().padStart(4, "0")}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
export function shiftDay(value: string, offset: number): string {
  if (!Number.isInteger(offset) || Math.abs(offset) > 366)
    throw new ContractError("date offset");
  const [year, month, day] = dateOnly(value).split("-").map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day + offset);
  date.setUTCHours(12, 0, 0, 0);
  return dateOnly(date.toISOString().slice(0, 10));
}
export function displayDay(value: string): string {
  const [year, month, day] = dateOnly(value).split("-").map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(12, 0, 0, 0);
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}
export type MatterRef = { id: string; title: string; matter_code: string };
export function decodeMatterRef(value: unknown): MatterRef {
  const row = object(value, "matter");
  return {
    id: id(row.id),
    title: string(row.title, "matter title"),
    matter_code: string(row.matter_code, "matter code"),
  };
}
export type MatterTag = { id: string; name: string };
export type MatterClaim = {
  amountMinor: number | null;
  currency: string;
  notes: string | null;
};
export type Matter = MatterRef & {
  status: string;
  lifecycle_version: number;
  updated_at: string;
  client_name: string | null;
  court_name: string | null;
  case_number: string | null;
  temporary_e_case_number: string | null;
  cnr_number: string | null;
  filing_number: string | null;
  description: string | null;
  next_hearing_on: string | null;
  next_hearing_source: string | null;
  filing_date?: string | null;
  court_forum_number?: string | null;
  item_number?: string | null;
  judge_name?: string | null;
  // Null denotes an older response that supplies none of these additive facts.
  // A supplied null amount and an empty tag list have distinct meanings.
  claim: MatterClaim | null;
  tags: MatterTag[] | null;
};
function decodeMatterClaim(row: ObjectValue): MatterClaim | null {
  const fields = ["claim_amount_minor", "claim_currency", "claim_amount_notes"];
  if (fields.every((field) => !Object.hasOwn(row, field))) return null;
  if (!fields.every((field) => Object.hasOwn(row, field)))
    throw new ContractError("matter claim fields");
  const currency = string(row.claim_currency, "claim currency", 3);
  if (!/^[A-Z]{3}$/.test(currency)) throw new ContractError("claim currency");
  return {
    amountMinor:
      row.claim_amount_minor === null
        ? null
        : integer(row.claim_amount_minor, "claim amount"),
    currency,
    notes:
      row.claim_amount_notes === null
        ? null
        // Retained storage is nullable Text, not the new form's 2000-character
        // write contract. Keep the existing bounded native text-read budget.
        : string(row.claim_amount_notes, "claim notes"),
  };
}
function decodeMatterTags(row: ObjectValue): MatterTag[] | null {
  if (!Object.hasOwn(row, "tags")) return null;
  const companyId = id(row.company_id, "matter company");
  const tags = array(
    row.tags,
    "matter tags",
    (value) => {
      const tag = object(value, "matter tag");
      if (id(tag.company_id, "tag company") !== companyId)
        throw new ContractError("matter tag company");
      // Pydantic and String(120) count Unicode codepoints, not UTF16 units.
      const name = string(tag.name, "tag name", 240);
      if ([...name].length > 120) throw new ContractError("tag name");
      if (!name.trim()) throw new ContractError("tag name");
      return { id: id(tag.id, "tag identity"), name };
    },
  );
  if (new Set(tags.map((tag) => tag.id)).size !== tags.length)
    throw new ContractError("duplicate matter tag");
  return tags;
}
export function decodeMatter(value: unknown): Matter {
  const row = object(value, "matter");
  return {
    ...decodeMatterRef(row),
    status: string(row.status, "matter status"),
    lifecycle_version: integer(row.lifecycle_version, "lifecycle version"),
    updated_at: string(row.updated_at, "updated timestamp"),
    client_name: optional(row.client_name, "client"),
    court_name: optional(row.court_name, "court"),
    case_number: optional(row.case_number, "case number"),
    temporary_e_case_number: optional(
      row.temporary_e_case_number,
      "temporary identifier",
    ),
    cnr_number: optional(row.cnr_number, "CNR"),
    filing_number: optional(row.filing_number, "filing number"),
    description: optional(row.description, "description"),
    next_hearing_on: optionalDate(row.next_hearing_on),
    next_hearing_source: optional(row.next_hearing_source, "hearing source"),
    filing_date: optionalDate(row.filing_date),
    court_forum_number: optional(row.court_forum_number, "court room number"),
    item_number: optional(row.item_number, "item number"),
    judge_name: optional(row.judge_name, "judge name"),
    claim: decodeMatterClaim(row),
    tags: decodeMatterTags(row),
  };
}
export function canAddNote(matter: Matter): boolean {
  return ["intake", "active", "on_hold"].includes(matter.status.toLowerCase());
}
export type MatterPage = { matters: Matter[]; next_cursor: string | null };
export function decodeMatterPage(value: unknown): MatterPage {
  const row = object(value, "matter list");
  return {
    matters: array(row.matters, "matter list", decodeMatter, 25),
    next_cursor: optional(row.next_cursor, "continuation"),
  };
}
export type WorkItem = {
  id: string;
  kind: "hearing" | "task" | "draft" | "deadline";
  matter: MatterRef;
  title: string;
  due_on: string | null;
  detail: string | null;
  status: string | null;
};
export const streamKeys = [
  "hearings_next_7d",
  "tasks_due_or_overdue",
  "drafts_in_review",
  "deadlines_next_7d",
] as const;
export type TodayOverdueInvoice = {
  id: string;
  invoice_number: string | null;
  status: string;
  due_on: string;
  days_overdue: number;
  currency: string;
  total_amount_minor: number;
  matter: MatterRef;
};
export type TodayIpCoverageAction = {
  coverage_id: string;
  docket_id: string;
  docket_title: string;
  kind: string;
  critical: boolean;
  due_on: string | null;
  deadline_title: string | null;
  reason: string | null;
};
export type Today = {
  today: string;
  horizon_days: number;
  streams: {
    key: (typeof streamKeys)[number];
    items: WorkItem[];
    // The API supplies the number returned after its cap, not a total count.
    returnedCount: number | null;
    truncated: boolean | null;
  }[];
  overdueInvoices: TodayOverdueInvoice[];
  ipCoverageActions: TodayIpCoverageAction[];
  ipActions: number;
};
export function decodeToday(value: unknown): Today {
  const row = object(value, "Today");
  const streams = streamKeys.map((key) => {
    const kind =
      key === "hearings_next_7d"
        ? "hearing"
        : key === "tasks_due_or_overdue"
          ? "task"
          : key === "drafts_in_review"
            ? "draft"
            : "deadline";
    const items = array(
      row[key],
      key,
      (value) => {
        const item = object(value, key);
        return {
          id: id(item.id),
          kind,
          matter: decodeMatterRef(item.matter),
          title:
            kind === "hearing"
              ? string(item.purpose, "hearing purpose") || "Hearing"
              : string(item.title, "work title"),
          due_on:
            kind === "hearing"
              ? dateOnly(item.hearing_on)
              : kind === "draft"
                ? null
                : optionalDate(item.due_on),
          detail:
            kind === "hearing"
              ? optional(item.forum_name, "forum")
              : kind === "draft"
                ? optional(item.draft_type, "draft type")
                : optional(item.priority ?? item.severity, "priority"),
          status: optional(item.status, "work status"),
        } as WorkItem;
      },
      100,
    );
    const returnedCount =
      row.stream_counts === undefined
        ? null
        : integer(object(row.stream_counts)[key], `${key} count`);
    const flag =
      row.stream_truncated === undefined
        ? null
        : object(row.stream_truncated)[key];
    if (flag !== null && typeof flag !== "boolean")
      throw new ContractError("stream continuation");
    if (returnedCount !== null && returnedCount !== items.length)
      throw new ContractError("stream count");
    return { key, items, returnedCount, truncated: flag as boolean | null };
  });
  const overdueInvoices: TodayOverdueInvoice[] =
    row.overdue_invoices === undefined
      ? []
      : array(
          row.overdue_invoices,
          "overdue invoices",
          (entry) => {
            const inv = object(entry, "overdue invoice");
            return {
              id: id(inv.id),
              invoice_number: optional(inv.invoice_number, "invoice number"),
              status: optional(inv.status, "invoice status") ?? "overdue",
              due_on: dateOnly(inv.due_on),
              days_overdue: integer(inv.days_overdue, "days overdue"),
              currency: optional(inv.currency, "currency") ?? "INR",
              total_amount_minor: integer(
                inv.total_amount_minor,
                "invoice amount",
              ),
              matter: decodeMatterRef(inv.matter),
            };
          },
          100,
        );
  const ipCoverageActions: TodayIpCoverageAction[] =
    row.ip_coverage_actions === undefined
      ? []
      : array(
          row.ip_coverage_actions,
          "IP coverage",
          (entry) => {
            const act = object(entry, "IP coverage action");
            return {
              coverage_id: optional(act.coverage_id, "coverage id") ?? "",
              docket_id: optional(act.docket_id, "docket id") ?? "",
              docket_title:
                optional(act.docket_title, "docket title") ?? "IP docket",
              kind: optional(act.kind, "action kind") ?? "acknowledge",
              critical: typeof act.critical === "boolean" ? act.critical : false,
              due_on: optionalDate(act.due_on),
              deadline_title: optional(act.deadline_title, "deadline title"),
              reason: optional(act.reason, "action reason"),
            };
          },
          100,
        );
  return {
    today: dateOnly(row.today),
    horizon_days: integer(row.horizon_days, "horizon"),
    streams,
    overdueInvoices,
    ipCoverageActions,
    ipActions: ipCoverageActions.length,
  };
}
export type Note = {
  id: string;
  body: string;
  created_at: string;
  author_name: string | null;
  author_membership_id?: string;
};
export function decodeNote(value: unknown): Note {
  const row = object(value, "note");
  const author = reportableMembershipId(row.author_membership_id);
  // Pydantic counts Unicode codepoints (max_length=4000), not UTF-16 code units.
  const body = string(row.body, "note body", 8000);
  if ([...body].length > 4000) throw new ContractError("note body");
  return {
    id: id(row.id),
    body,
    created_at: string(row.created_at, "note timestamp"),
    author_name: optional(row.author_name, "note author"),
    ...(author ? { author_membership_id: author } : {}),
  };
}
export type Attachment = {
  id: string;
  filename: string | null;
  processing_status: string | null;
  created_at: string;
};
export type Task = {
  id: string;
  title: string;
  status: string;
  due_on: string | null;
  owner_name: string | null;
};
export type Activity = {
  id: string;
  title: string;
  detail: string | null;
  created_at: string;
  actor_name: string | null;
};
export type Workspace = {
  matter: Matter;
  notes: Note[];
  attachments: Attachment[];
  tasks: Task[];
  activity: Activity[];
};
export function decodeWorkspace(value: unknown, expectedId: string): Workspace {
  const row = object(value, "workspace"),
    matter = decodeMatter(row.matter);
  if (matter.id !== expectedId) throw new ContractError("workspace parent");
  for (const key of ["notes", "attachments", "tasks"] as const) {
    array(row[key], key, (value) => {
      const child = object(value, key);
      if (child.matter_id !== undefined && child.matter_id !== expectedId)
        throw new ContractError(`${key} parent`);
      return child;
    });
  }
  return {
    matter,
    notes: array(row.notes, "notes", decodeNote),
    attachments: array(row.attachments, "files", (value) => {
      const item = object(value);
      return {
        id: id(item.id),
        filename: optional(item.original_filename ?? item.filename, "filename"),
        processing_status: optional(
          item.processing_status,
          "processing status",
        ),
        created_at: string(item.created_at, "file timestamp"),
      };
    }),
    tasks: array(row.tasks, "tasks", (value) => {
      const item = object(value);
      return {
        id: id(item.id),
        title: string(item.title, "task title"),
        status: string(item.status, "task status"),
        due_on: optionalDate(item.due_on),
        owner_name: optional(item.owner_name, "task owner"),
      };
    }),
    activity: array(row.activity, "activity", (value) => {
      const item = object(value);
      return {
        id: id(item.id),
        title: string(item.title, "activity title"),
        detail: optional(item.detail, "activity detail"),
        created_at: string(item.created_at, "activity timestamp"),
        actor_name: optional(item.actor_name, "actor"),
      };
    }),
  };
}
export type CalendarEvent = {
  id: string;
  kind: string;
  title: string;
  occurs_on: string;
  matter: MatterRef;
  ip_docket_id: string | null;
  detail: string | null;
  hearing_time: string | null;
  timezone: string | null;
  session_label: string | null;
  time_status: string | null;
  source_type: string | null;
  court_label?: string | null;
  hearing_mode?: string | null;
  meeting_url?: string | null;
};
export function decodeAgenda(value: unknown, day: string): CalendarEvent[] {
  const row = object(value, "calendar");
  if (dateOnly(row.range_from) !== day || dateOnly(row.range_to) !== day)
    throw new ContractError("calendar range");
  return array(row.events, "calendar events", (value) => {
    const event = object(value, "calendar event");
    if (
      !["hearing", "task", "deadline"].includes(
        string(event.kind, "event kind"),
      ) ||
      dateOnly(event.occurs_on) !== day
    )
      throw new ContractError("calendar event date or type");
    const ip = optional(event.ip_docket_id, "IP docket");
    if (!ip && !string(event.matter_id, "event parent").trim())
      throw new ContractError("calendar parent");
    if (
      event.time_status != null &&
      !["exact", "session", "time_not_published"].includes(
        string(event.time_status, "time status"),
      )
    )
      throw new ContractError("time status");
    return {
      id: id(event.id),
      kind: string(event.display_type ?? event.kind, "event type"),
      title: string(event.title, "event title"),
      occurs_on: day,
      matter: {
        id: string(event.matter_id, "event parent"),
        title: string(event.matter_title, "parent title"),
        matter_code: string(event.matter_code, "parent code"),
      },
      ip_docket_id: ip,
      detail: optional(event.detail, "event detail"),
      hearing_time: optional(event.hearing_time, "hearing time"),
      timezone: optional(event.timezone, "event timezone"),
      session_label: optional(event.session_label, "session"),
      time_status: optional(event.time_status, "time status"),
      source_type: optional(event.source_type, "event source"),
      court_label: optional(event.court_label, "court label"),
      hearing_mode: optional(event.hearing_mode, "hearing mode"),
      meeting_url: optional(event.meeting_url, "meeting url"),
    };
  });
}
export type DraftVersion = {
  id: string;
  draft_id: string;
  revision: number;
  body: string;
  citations: string[];
  verified_citation_count: number;
};
export type Draft = {
  id: string;
  matter_id: string | null;
  ip_docket_id?: string | null;
  title: string;
  draft_type?: string | null;
  template_type?: string | null;
  status: string;
  review_required?: boolean;
  updated_at?: string | null;
  created_at?: string | null;
  current_version_id: string | null;
  current: DraftVersion | null;
};
export function decodeDraft(
  value: unknown,
  matterId: string,
  draftId: string,
): Draft {
  const row = object(value, "draft");
  if (id(row.id) !== draftId || row.matter_id !== matterId)
    throw new ContractError("draft parent");
  const ipDocketId =
    row.ip_docket_id == null ? null : id(row.ip_docket_id);
  const currentId =
    row.current_version_id === null || row.current_version_id === undefined
      ? null
      : id(row.current_version_id);
  const rawVersions = Array.isArray(row.versions) ? row.versions : [];
  const versions = array(
    rawVersions,
    "draft versions",
    (versionValue) => {
      const version = object(versionValue, "draft version");
      if (version.draft_id !== draftId)
        throw new ContractError("draft version parent");
      const rawCitations = Array.isArray(version.citations)
        ? version.citations
        : [];
      return {
        id: id(version.id),
        draft_id: draftId,
        revision: integer(version.revision, "revision"),
        body: string(version.body, "draft body", 1000000),
        citations: array(
          rawCitations,
          "citations",
          (item) => string(item, "citation"),
          1000,
        ),
        verified_citation_count:
          typeof version.verified_citation_count === "number" &&
          Number.isSafeInteger(version.verified_citation_count) &&
          version.verified_citation_count >= 0
            ? version.verified_citation_count
            : 0,
      };
    },
    1000,
  );
  const current = versions.filter((version) => version.id === currentId);
  if (
    (currentId !== null && current.length !== 1) ||
    new Set(versions.map((v) => v.id)).size !== versions.length
  )
    throw new ContractError("current draft version");
  return {
    id: draftId,
    matter_id: matterId,
    ip_docket_id: ipDocketId,
    title: string(row.title, "draft title"),
    draft_type: optional(row.draft_type, "draft type"),
    template_type: optional(row.template_type, "draft template type"),
    status: string(row.status, "draft status"),
    review_required:
      typeof row.review_required === "boolean" ? row.review_required : false,
    updated_at: optional(row.updated_at, "draft updated timestamp"),
    created_at: optional(row.created_at, "draft created timestamp"),
    current_version_id: currentId,
    current: current[0] ?? null,
  };
}
