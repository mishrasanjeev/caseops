/**
 * The words a reader sees for a stored code.
 *
 * UX rework rule R2 (docs/UX_REWORK_PLAN_2026-12-04.md): a page never prints
 * a stored value such as `on_hold`, `high_court` or `delete_pending`, and
 * never invents its own wording for one. Pass the value through `codeLabel`,
 * with the label map for its field when one exists below. A code with no
 * entry still comes out as words ("partially_paid" reads "Partially paid").
 * `lib/raw-code-display-audit.test.ts` fails on a page that skips this.
 *
 * Use it only for a field that holds a code. Text a person typed (a notice
 * type, a role on a matter, a clause name) and document text are shown as
 * written: record them in the audit's reviewed list instead of wrapping them.
 */

/**
 * The status of a completed matter, as a reader sees it. A status is a state
 * ("Disposed"); the action that leads to it is a verb ("Dispose matter").
 *
 * Owner decision, 4 December 2026. It supersedes the June 2026 wording, when
 * the badge read "Dispose" to match the GBA Law Office source document
 * (docs/PRD_GBA_LAW_OFFICE_REQUIREMENTS_2026-06-06.md). The action button,
 * the dialog and the stored value `disposed` are unchanged.
 */
export const DISPOSED_MATTER_LABEL = "Disposed";

export const MATTER_STATUS_LABELS: Record<string, string> = {
  intake: "Intake",
  active: "Active",
  on_hold: "On hold",
  disposed: DISPOSED_MATTER_LABEL,
  closed: DISPOSED_MATTER_LABEL,
};

export const FORUM_LEVEL_LABELS: Record<string, string> = {
  supreme_court: "Supreme Court",
  high_court: "High Court",
  lower_court: "Lower court",
  tribunal: "Tribunal",
  arbitration: "Arbitration",
  advisory: "Advisory",
};

export function forumLevelLabel(
  value: string | null | undefined,
  fallback = "",
): string {
  return codeLabel(value, FORUM_LEVEL_LABELS) || fallback;
}

export const TASK_STATUS_LABELS: Record<string, string> = {
  todo: "To do",
  in_progress: "In progress",
  blocked: "Blocked",
  completed: "Completed",
  cancelled: "Cancelled",
};

/** Priority where the word stands alone and needs its noun ("High priority"). */
export const PRIORITY_LABELS: Record<string, string> = {
  low: "Low priority",
  medium: "Medium priority",
  high: "High priority",
  urgent: "Urgent",
};

export const INVOICE_STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  needs_review: "Needs review",
  issued: "Issued",
  partially_paid: "Partly paid",
  paid: "Paid",
  void: "Void",
};

export const DRAFT_TYPE_LABELS: Record<string, string> = {
  brief: "Brief",
  notice: "Notice",
  reply: "Reply",
  memo: "Internal memo",
  other: "Other",
};

/** Where a next-hearing date came from. */
export const HEARING_DATE_SOURCE_LABELS: Record<string, string> = {
  manual: "Entered by hand",
  case_tracking: "Case tracking",
  cause_list: "Cause list",
  court_sync: "Court sync",
  notice: "Notice",
  proceeding: "Read from an order",
  proceeding_intelligence: "Read from an order",
};

/** Why a next-hearing date changed. */
export const HEARING_DATE_REASON_LABELS: Record<string, string> = {
  matter_updated: "Matter details edited",
};

/** Why a new hearing date was held for review instead of being applied. */
export const HEARING_DATE_HOLD_LABELS: Record<string, string> = {
  manual_lock_conflict: "a date entered by hand is already set",
  past_date_requires_review: "this date is in the past",
  future_date_conflict: "a different upcoming date is already set",
};

/** Delivery state of a notification or reminder. */
export const NOTIFICATION_STATUS_LABELS: Record<string, string> = {
  queued: "Queued",
  sent: "Sent",
  delivered: "Delivered",
  failed: "Failed",
  retry_scheduled: "Will retry",
  blocked: "Blocked",
  suppressed: "Suppressed",
  bounced: "Bounced",
  cancelled: "Cancelled",
  dead_letter: "Stopped after repeated failures",
};

export const NOTIFICATION_CHANNEL_LABELS: Record<string, string> = {
  in_app: "In-app",
  email: "Email",
  sms: "SMS",
  whatsapp: "WhatsApp",
};

/** How an IP cost item compares with the billing record. */
export const IP_COST_STATUS_LABELS: Record<string, string> = {
  matched: "Matched to billing",
  mismatch: "Differs from billing",
  missing: "Billing record not found",
  unlinked: "Awaiting a billing link",
  estimate: "Estimate — not an expense",
  nonbillable: "Nonbillable",
};

/** Which office a Madrid status observation came from. */
export const MADRID_AUTHORITY_LABELS: Record<string, string> = {
  wipo: "WIPO",
  national_office: "National office",
  registry: "Registry",
};

/** What a journal-watch hit was handed off to. */
export const IP_HANDOFF_TARGET_LABELS: Record<string, string> = {
  ip_proceeding: "IP proceeding",
  ip_docket_event: "IP docket event",
  matter: "Matter",
  matter_task: "Matter task",
  matter_deadline: "Matter deadline",
};

/** Where a research result was collected from. */
export const RESEARCH_SOURCE_LABELS: Record<string, string> = {
  "ecourts-hc": "eCourts (High Courts)",
  "ecourts-sc": "eCourts (Supreme Court)",
  supreme_court_latest_orders: "Supreme Court orders",
  delhi_high_court_recent_judgments: "Delhi High Court judgments",
  bombay_high_court_recent_orders_judgments: "Bombay High Court orders and judgments",
  karnataka_high_court_latest_judgments: "Karnataka High Court judgments",
  madras_high_court_operational_orders: "Madras High Court orders",
  telangana_high_court_judgments: "Telangana High Court judgments",
};

export const CALENDAR_PROVIDER_LABELS: Record<string, string> = {
  outlook: "Outlook",
  google_calendar: "Google Calendar",
};

export const CALENDAR_SYNC_STATUS_LABELS: Record<string, string> = {
  pending: "Waiting to sync",
  synced: "Synced",
  failed: "Sync failed",
  retry_scheduled: "Will try again",
  dead_letter: "Sync stopped after repeated failures",
  deleted: "Removed from the calendar",
  delete_pending: "Waiting to be removed from the calendar",
};

/** Contract types stored as a short form by imports and older rows. */
export const CONTRACT_TYPE_LABELS: Record<string, string> = {
  agreement: "Agreement",
  nda: "NDA",
  addendum: "Addendum",
  purchase_order: "Purchase order",
  master_services_agreement: "Master services agreement",
  msa: "Master services agreement",
  statement_of_work: "Statement of work",
  sow: "Statement of work",
  lease: "Lease",
  employment: "Employment",
  settlement: "Settlement",
  amendment: "Amendment",
  other: "Other",
};

/**
 * A stored code: lower-case words joined by at least one underscore. A single
 * word ("issued", "gst", "versus") is left alone, because nothing tells a
 * one-word code from a word a person typed.
 */
const CODE_SHAPE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;

/** One word or several: the shape of a value from a closed set the system writes. */
const ENUM_SHAPE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

/** Words inside a code that are written in capitals. */
const ACRONYMS = new Set([
  "ai", "api", "bns", "bnss", "bsa", "cnr", "cpc", "csv", "docx", "drat", "drt",
  "fema", "fir", "gst", "gstin", "hc", "hsn", "html", "id", "imap", "inr", "ip",
  "ipc", "json", "kyc", "mfa", "msa", "nclat", "nclt", "nda", "ocr", "oidc",
  "ooxml", "otp", "pan", "pdf", "pil", "pmla", "pptx", "rti", "sac", "saml",
  "sc", "scim", "slp", "sms", "smtp", "sow", "sso", "tat", "tds", "uat", "url",
  "vc", "wipo", "xlsx", "xml",
]);

/** Tokens with fixed mixed casing preserved by sentenceCase and plainWords. */
const MIXED_CASE_TOKENS: Record<string, string> = {
  crpc: "CrPC",
  caseops: "CaseOps",
  ecourts: "eCourts",
  gmail: "Gmail",
  microsoft365: "Microsoft 365",
  onedrive: "OneDrive",
  outlook: "Outlook",
  sendgrid: "SendGrid",
  sharepoint: "SharePoint",
  whatsapp: "WhatsApp",
};

/** Multi-word proper nouns restored after sentence-casing individual words. */
const PROPER_NOUN_PHRASES: Array<[RegExp, string]> = [
  [/\bsupreme court\b/gi, "Supreme Court"],
  [/\bdelhi high court\b/gi, "Delhi High Court"],
  [/\bbombay high court\b/gi, "Bombay High Court"],
  [/\bkarnataka high court\b/gi, "Karnataka High Court"],
  [/\bmadras high court\b/gi, "Madras High Court"],
  [/\btelangana high court\b/gi, "Telangana High Court"],
  [/\bhigh court\b/gi, "High Court"],
  [/\bgoogle drive\b/gi, "Google Drive"],
  [/\bgoogle calendar\b/gi, "Google Calendar"],
  [/\bindia code\b/gi, "India Code"],
  [/\boutside counsel\b/gi, "Outside Counsel"],
];

function formatToken(token: string, isFirst: boolean): string {
  // Handle slash-separated or hyphen-separated parts like "SAC/HSN" or "In-app".
  if (token.includes("/") && !token.startsWith("http")) {
    return token
      .split("/")
      .map((part, idx) => formatToken(part, isFirst && idx === 0))
      .join("/");
  }
  const match = /^([^A-Za-z0-9]*)([A-Za-z0-9-]+)([^A-Za-z0-9]*)$/.exec(token);
  if (!match) return token;
  const [, lead, core, trail] = match;
  if (core.includes("-")) {
    const parts = core.split("-").map((part, idx) => formatToken(part, isFirst && idx === 0));
    return `${lead}${parts.join("-")}${trail}`;
  }
  const lower = core.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(MIXED_CASE_TOKENS, lower)) {
    return `${lead}${MIXED_CASE_TOKENS[lower]}${trail}`;
  }
  if (ACRONYMS.has(lower)) {
    return `${lead}${lower.toUpperCase()}${trail}`;
  }
  if (isFirst) {
    return `${lead}${lower.charAt(0).toUpperCase()}${lower.slice(1)}${trail}`;
  }
  return `${lead}${lower}${trail}`;
}

/**
 * Smart sentence case for UI headings, tabs, buttons, and badges (BUG-006):
 * capitalises the first word while preserving Indian legal/domain acronyms
 * (KYC, PAN, GSTIN, PDF, CNR, IP, AI, OCR, OTP, INR, HSN, SAC, RTI, PIL,
 * FEMA, PMLA, CPC, CrPC, IPC, BNS, BNSS, BSA) and proper nouns (High Court,
 * Supreme Court, CaseOps, Google Drive, eCourts, WhatsApp, Outlook).
 */
export function sentenceCase(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return value;
  const tokens = trimmed.split(/(\s+)/);
  let seenWord = false;
  let result = tokens
    .map((segment) => {
      if (/^\s+$/.test(segment)) return segment;
      const formatted = formatToken(segment, !seenWord);
      seenWord = true;
      return formatted;
    })
    .join("");
  for (const [pattern, replacement] of PROPER_NOUN_PHRASES) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

function wordsOf(code: string): string {
  const rawParts = code.split("_");
  const words = rawParts.map((word) => {
    if (Object.prototype.hasOwnProperty.call(MIXED_CASE_TOKENS, word)) {
      return MIXED_CASE_TOKENS[word];
    }
    return ACRONYMS.has(word) ? word.toUpperCase() : word;
  });
  const first = words[0];
  if (
    first &&
    !ACRONYMS.has(rawParts[0]) &&
    !Object.prototype.hasOwnProperty.call(MIXED_CASE_TOKENS, rawParts[0])
  ) {
    words[0] = first.charAt(0).toUpperCase() + first.slice(1);
  }
  let result = words.join(" ");
  for (const [pattern, replacement] of PROPER_NOUN_PHRASES) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

/** A code as words with a leading capital; anything else is returned unchanged. */
export function plainWords(value: string): string {
  const code = value.trim();
  return CODE_SHAPE.test(code) ? wordsOf(code) : value;
}

/**
 * The words for a stored code: its entry in `labels` when there is one,
 * otherwise the code as plain words. Empty for a missing value, so a caller
 * can supply its own fallback with `||`.
 */
export function codeLabel(
  value: string | null | undefined,
  labels?: Record<string, string>,
): string {
  if (value == null || !value.trim()) return "";
  const key = value.trim().toLowerCase();
  // An own entry only: a value such as "constructor" must not read the prototype.
  if (labels && Object.prototype.hasOwnProperty.call(labels, key)) return labels[key];
  return plainWords(value);
}

/**
 * The words for a value from a closed set the system writes (a status, a
 * check result). Unlike `codeLabel` it also capitalises a single word, so a
 * column reads "Queued", "Sent", "Will retry" and not a mix of cases. Never
 * use it on a field a person can type into.
 */
export function enumLabel(
  value: string | null | undefined,
  labels?: Record<string, string>,
): string {
  if (value == null || !value.trim()) return "";
  const code = value.trim();
  const key = code.toLowerCase();
  if (labels && Object.prototype.hasOwnProperty.call(labels, key)) return labels[key];
  return ENUM_SHAPE.test(code) ? wordsOf(code) : value;
}
