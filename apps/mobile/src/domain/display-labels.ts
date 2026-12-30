// Plain-language enum formatting shared by mobile domain modules and UI
// components (never expose raw snake_case or broken acronym casing).
// Mirrors Web's acronym-aware Sentence Case rules in apps/web/lib/display-labels.ts.

export const STATUS_LABELS: Record<string, string> = {
  active: "Active",
  intake: "Intake",
  on_hold: "On hold",
  disposed: "Disposed",
  closed: "Disposed",
  draft: "Draft",
  in_review: "In review",
  submitted_for_review: "In review",
  under_review: "Under review",
  changes_requested: "Changes requested",
  approved: "Approved",
  finalized: "Finalized",
  filed: "Filed",
  filing_rejected: "Filing rejected",
  served: "Served",
  todo: "To do",
  in_progress: "In progress",
  blocked: "Blocked",
  completed: "Completed",
  cancelled: "Cancelled",
  scheduled: "Scheduled",
  adjourned: "Adjourned",
  pending: "Pending",
  indexed: "Indexed",
  needs_ocr: "Needs OCR",
  failed: "Failed",
  processing: "Processing",
  paid: "Paid",
  partially_paid: "Partially paid",
  issued: "Issued",
  void: "Void",
  rejected: "Rejected",
  expired: "Expired",
  terminated: "Terminated",
  negotiation: "Negotiation",
  executed: "Executed",
  proposed: "Proposed",
  suggested: "Suggested",
  accepted: "Accepted",
  deferred: "Deferred",
  edited: "Edited",
  new: "New",
  triaging: "Triaging",
  overdue: "Overdue",
  due: "Due",
  due_today: "Due today",
  upcoming: "Upcoming",
  grace: "Grace period",
  instructed: "Instructed",
  pre_filing: "Pre-filing",
  filing_in_progress: "Filing in progress",
  missing: "Missing",
  not_required: "Not required",
  verified: "Verified",
  verified_official: "Verified (Official)",
  verified_licensed: "Verified (Licensed)",
  unverified: "Unverified",
  quarantined: "Quarantined",
  retired: "Retired",
  enacted: "In force",
  repealed: "Repealed",
  submitted: "Submitted",
  requested: "Requested",
  required: "Required",
  waived: "Waived",
  unread: "Unread",
  read: "Read",
  dismissed: "Dismissed",
  responded: "Responded",
  replied: "Responded",
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
  lower_court: "District & Lower Court",
  high_court: "High Court",
  supreme_court: "Supreme Court",
  tribunal: "Tribunal",
  arbitration: "Arbitration",
  advisory: "Advisory",
  time_not_published: "Time TBA",
  session: "Session",
  exact: "Exact time",
  received: "Received",
  sent: "Sent",
  outbound: "Outbound",
  inbound: "Inbound",
  preferred: "Preferred",
  inactive: "Inactive",
  answered: "Answered",
  abstained: "Abstained",
  queued: "Queued",
  running: "Running",
  matched: "Matched",
  flagged: "Flagged",
  deviation: "Deviation",
  relevant: "Relevant",
  not_relevant: "Not relevant",
  monitor: "Monitor",
  reviewing: "Reviewing",
  enforcement_opened: "Enforcement opened",
  hearing: "Hearing",
  task: "Task",
  task_date: "Task",
  filing_deadline: "Filing deadline",
  internal_target: "Internal target",
  renewal: "Renewal",
  client_instruction: "Client instruction",
  reminder: "Reminder",
  deadline: "Deadline",
  in_app: "In-app",
  email: "Email",
  sms: "SMS",
  whatsapp: "WhatsApp",
  disabled: "Paused",
  immediate: "Immediate",
  daily: "Daily",
  weekly: "Weekly",
  owner: "Owner",
  admin: "Administrator",
  firm_admin: "Firm administrator",
  partner: "Partner",
  senior_associate: "Senior associate",
  associate: "Associate",
  paralegal: "Paralegal",
  member: "Member",
  viewer: "Read-only viewer",
  general_counsel: "General counsel",
  legal_ops: "Legal operations",
  manual: "Manual entry",
  case_tracking: "Case tracking",
  court_sync: "Court sync",
  cause_list: "Cause list",
  order: "Court order",
  proceeding: "Read from an order",
  proceeding_intelligence: "Read from an order",
  retry_scheduled: "Will retry",
  dead_letter: "Stopped after repeated failures",
  delete_pending: "Waiting to be removed from the calendar",
  msa: "Master services agreement",
  sow: "Statement of work",
  "ecourts-hc": "eCourts (High Courts)",
  "ecourts-sc": "eCourts (Supreme Court)",
  rank_asc_id_asc: "Ranked order",
  created_at_desc_id_desc: "Newest first",
  not_checked: "Not checked",
  mixed: "Mixed signals",
  red: "Overruled / Adverse",
  orange: "Questioned",
  yellow: "Distinguished / Caution",
  green: "Followed / Affirmed",
  blue_a: "Cited with analysis",
  blue_i: "Cited in passing",
  grey: "Not checked",
  light_blue: "Procedural reference",
};

/** One word or several: the shape of a closed-set snake_case code. */
const ENUM_SHAPE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

/** Uppercase snake_case code such as AWAITING_CLIENT_REVIEW. */
const UPPER_CODE_SHAPE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;

/** Single-word ALL-CAPS enum code such as DISPUTED, ESCALATED, or ARCHIVED. */
const SINGLE_UPPER_CODE_SHAPE = /^[A-Z]{4,}$/;

/** Lowercase kebab-case code such as request-changes or meta-whatsapp. */
const KEBAB_CODE_SHAPE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/;

/** Uppercase pure-alphabetic kebab-case code such as IN-PROGRESS (excludes IDs like MAT-2026-042). */
const UPPER_KEBAB_CODE_SHAPE = /^[A-Z]{2,}(?:-[A-Z]{2,})+$/;

/** Legal and domain acronyms preserved in uppercase inside formatted labels. */
const ACRONYMS = new Set([
  "ai",
  "api",
  "bns",
  "bnss",
  "bsa",
  "cnr",
  "cpc",
  "csv",
  "docx",
  "drat",
  "drt",
  "fema",
  "fir",
  "gst",
  "gstin",
  "hc",
  "hsn",
  "html",
  "id",
  "imap",
  "inr",
  "ip",
  "ipc",
  "json",
  "kyc",
  "mfa",
  "msa",
  "ncdrc",
  "nclat",
  "nclt",
  "nda",
  "ocr",
  "oidc",
  "ooxml",
  "otp",
  "pan",
  "pdf",
  "pil",
  "pmla",
  "pptx",
  "rti",
  "sac",
  "saml",
  "sc",
  "scim",
  "slp",
  "sms",
  "smtp",
  "sow",
  "sso",
  "tat",
  "tds",
  "uat",
  "upi",
  "url",
  "vc",
  "wipo",
  "xlsx",
  "xml",
]);

/** Single tokens with fixed mixed casing. */
const MIXED_CASE_TOKENS: Record<string, string> = {
  caseops: "CaseOps",
  crpc: "CrPC",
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
  [/\bmicrosoft 365\b/gi, "Microsoft 365"],
  [/\bindia code\b/gi, "India Code"],
  [/\boutside counsel\b/gi, "Outside Counsel"],
  [/^in app\b/i, "In-app"],
  [/\bin app\b/gi, "in-app"],
];

function formatParts(rawParts: string[]): string {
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

function wordsOf(code: string): string {
  return formatParts(code.split("_"));
}

/**
 * Formats a stored enum/code into acronym-aware Sentence Case for mobile UI.
 * Looks up explicit STATUS_LABELS first, preserves domain acronyms and proper
 * nouns, and leaves non-code free text unchanged.
 */
export function formatEnumLabel(value: string | null | undefined): string {
  if (!value) return "Not set";
  const trimmed = value.trim();
  if (!trimmed) return "Not set";
  const key = trimmed.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(STATUS_LABELS, key)) {
    return STATUS_LABELS[key];
  }
  if (ENUM_SHAPE.test(trimmed)) {
    return wordsOf(trimmed);
  }
  if (UPPER_CODE_SHAPE.test(trimmed) || SINGLE_UPPER_CODE_SHAPE.test(trimmed)) {
    return wordsOf(key);
  }
  if (KEBAB_CODE_SHAPE.test(trimmed) || UPPER_KEBAB_CODE_SHAPE.test(trimmed)) {
    const snakeKey = key.replace(/-/g, "_");
    if (Object.prototype.hasOwnProperty.call(STATUS_LABELS, snakeKey)) {
      return STATUS_LABELS[snakeKey];
    }
    return formatParts(key.split("-"));
  }
  return trimmed;
}
