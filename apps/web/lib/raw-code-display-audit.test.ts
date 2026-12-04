// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

// UX rework rule R2 (docs/UX_REWORK_PLAN_2026-12-04.md, FT-137): a lawyer
// never reads a stored code. On 4 December 2026 production showed
// "Ram Gupta · matter_updated", "high_court", "civil_suit" and
// "delete_pending" because pages printed a status, type or source field
// straight onto the page. This audit reads every shipped component and fails
// when such a field is printed, as a child or in a text prop, without passing
// through a function (`codeLabel` from lib/display-labels.ts, a label map
// lookup, or a badge component).
//
// It matches on the field's NAME, so it also stops at a field called
// `source`, `type`, `role` or `action` that holds words a person typed, or
// document text. Do not wrap those: `codeLabel` rewrites code-shaped text.
// Add them to REVIEWED with the reason they are shown as written.
//
// It also counts hand-written underscore replacement per file. Those sites do
// produce words, but each one is a private wording rule; new ones must use
// `codeLabel` / `plainWords`, and the recorded counts may only go down.
//
// Limits: it reads source, not rendered pages. A bare variable (`{status}`),
// a value composed on the server, or a field whose name is not listed below
// is not seen.

const webRoot = path.resolve(__dirname, "..");

/** Field names that hold a stored code rather than words a person wrote. */
const CODE_FIELD =
  /^(?:status|kind|type|source|action|priority|severity|role|channel|direction|forum_level|change_reason|skip_reason|.+_(?:status|type|kind|role|source|level|reason_code|channel|state|class|classification|phase))$/;

/** Fields that match the pattern but always hold readable text. */
const NOT_A_CODE = new Set(["mime_type", "content_type", "document_type_label"]);

/** Props whose value a reader sees as text. */
const TEXT_PROPS = new Set(["title", "description", "label", "hint", "subtitle", "aria-label", "placeholder", "alt"]);

/** Calls that hand the value back unchanged, so they are not formatting. */
const PASS_THROUGH_METHODS = new Set(["toUpperCase", "toLowerCase", "toString", "trim", "valueOf"]);

type Offender = { file: string; expression: string };

function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function isCodeField(name: string): boolean {
  return CODE_FIELD.test(name) && !NOT_A_CODE.has(name);
}

/** Code fields this expression prints as stored. A call other than a pass-through is taken as formatting. */
function rawCodeReads(node: ts.Expression): string[] {
  const expression = unwrap(node);
  if (ts.isPropertyAccessExpression(expression)) {
    return isCodeField(expression.name.text) ? [expression.name.text] : [];
  }
  if (ts.isElementAccessExpression(expression)) {
    const argument = expression.argumentExpression;
    return ts.isStringLiteralLike(argument) && isCodeField(argument.text) ? [argument.text] : [];
  }
  if (ts.isCallExpression(expression)) {
    const callee = expression.expression;
    if (ts.isIdentifier(callee) && callee.text === "String" && expression.arguments.length === 1) {
      return rawCodeReads(expression.arguments[0]);
    }
    if (ts.isPropertyAccessExpression(callee) && PASS_THROUGH_METHODS.has(callee.name.text)) {
      return rawCodeReads(callee.expression);
    }
    return [];
  }
  if (ts.isBinaryExpression(expression)) {
    const operator = expression.operatorToken.kind;
    if (
      operator === ts.SyntaxKind.QuestionQuestionToken ||
      operator === ts.SyntaxKind.BarBarToken ||
      operator === ts.SyntaxKind.PlusToken
    ) {
      return [...rawCodeReads(expression.left), ...rawCodeReads(expression.right)];
    }
    if (operator === ts.SyntaxKind.AmpersandAmpersandToken) {
      return rawCodeReads(expression.right);
    }
    return [];
  }
  if (ts.isConditionalExpression(expression)) {
    return [...rawCodeReads(expression.whenTrue), ...rawCodeReads(expression.whenFalse)];
  }
  if (ts.isTemplateExpression(expression)) {
    return expression.templateSpans.flatMap((span) => rawCodeReads(span.expression));
  }
  return [];
}

/** A JSX child, or the value of a prop that is shown as text. */
function isShownAsText(node: ts.JsxExpression): boolean {
  const parent = node.parent;
  if (ts.isJsxElement(parent) || ts.isJsxFragment(parent)) return true;
  return ts.isJsxAttribute(parent) && TEXT_PROPS.has(parent.name.getText());
}

function rawCodeSites(file: string, text: string): Offender[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: Offender[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxExpression(node) && node.expression && isShownAsText(node)) {
      if (rawCodeReads(node.expression).length > 0) {
        found.push({ file, expression: node.expression.getText(source).replace(/\s+/g, " ") });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const UNDERSCORE_REPLACEMENT =
  /\.replace\(\s*\/_\/g\s*,|\.replaceAll\(\s*(?:["']_["']|\/_\/g)\s*,|\.split\(\s*["']_["']\s*\)/g;

function underscoreReplacements(text: string): number {
  return text.match(UNDERSCORE_REPLACEMENT)?.length ?? 0;
}

function shippedSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === ".next") return [];
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return shippedSources(full);
    return /\.tsx?$/.test(entry.name) &&
      !/\.(test|spec)\.tsx?$/.test(entry.name) &&
      !entry.name.endsWith(".d.ts")
      ? [full]
      : [];
  });
}

const sources = ["app", "components", "lib"]
  .flatMap((dir) => shippedSources(path.join(webRoot, dir)))
  .map((file) => ({
    file: path.relative(webRoot, file).split(path.sep).join("/"),
    text: readFileSync(file, "utf8"),
  }));

const key = (offender: Offender) => `${offender.file} :: ${offender.expression}`;

const offenders = sources
  .filter((source) => source.file.endsWith(".tsx"))
  .flatMap((source) => rawCodeSites(source.file, source.text));

/** The two helpers that own underscore replacement. */
const LABEL_HELPERS = new Set(["lib/display-value.ts", "lib/display-labels.ts"]);

const replacementCounts = Object.fromEntries(
  sources
    .filter((source) => !LABEL_HELPERS.has(source.file))
    .map((source) => [source.file, underscoreReplacements(source.text)] as const)
    .filter(([, count]) => count > 0),
);

/**
 * Reviewed: the field matches the pattern, but what it holds is words a
 * person typed, document text, or a value the reader must see exactly. The
 * page prints it as stored. Key: `<file> :: <expression>`.
 */
const REVIEWED: Record<string, string> = {
  "app/app/admin/email-templates/page.tsx :: template.kind":
    "Template kind is typed by a person into the Kind box when an email template is created; it is shown as entered.",
  "app/app/clients/[id]/page.tsx :: m.role":
    "Role on this matter is free text typed by a person; it is shown exactly as written, as the edit form shows it.",
  "app/app/ip/foreign-associates/page.tsx :: row.scope_json.filing_kind ?? \"Foreign filing\"":
    "Filing kind is typed by a person into the Filing kind box on the instruction form; it is shown as entered.",
  "app/app/ip/madrid/page.tsx :: String(event.payload_json.wipo_status ?? event.payload_json.national_status ?? \"Status observation\")":
    "A Madrid status is typed by a person into the WIPO status or National status box (free text, up to 120 characters); it is shown exactly as entered.",
  "app/app/ip/madrid/page.tsx :: record.national_status ?? \"unconfirmed\"":
    "A Madrid status is typed by a person into the WIPO status or National status box (free text, up to 120 characters); it is shown exactly as entered.",
  "app/app/ip/madrid/page.tsx :: record.wipo_status ?? \"unconfirmed\"":
    "A Madrid status is typed by a person into the WIPO status or National status box (free text, up to 120 characters); it is shown exactly as entered.",
  "app/app/ip/madrid/page.tsx :: row.national_status ?? \"Not applicable\"":
    "A Madrid status is typed by a person into the WIPO status or National status box (free text, up to 120 characters); it is shown exactly as entered.",
  "app/app/ip/madrid/page.tsx :: row.wipo_status ?? \"Unconfirmed\"":
    "A Madrid status is typed by a person into the WIPO status or National status box (free text, up to 120 characters); it is shown exactly as entered.",
  "app/app/ip/official-search/page.tsx :: record.content_kind.toUpperCase()":
    "The stored file format (html or pdf) is shown as its usual upper-case abbreviation, HTML or PDF; neither value is a multi-word code.",
  "app/app/ip/page.tsx :: hearing.source":
    "Hearing source is typed by a person into the Source box when the hearing is recorded (stored trimmed and lower-cased); it is shown as stored.",
  "app/app/ip/page.tsx :: identifier.source":
    "Number source is typed by a person when an identifier is recorded, or names the document version it came from; it is shown as entered.",
  "app/app/ip/page.tsx :: row.fx_rate_source ? ` (${row.fx_rate_source})` : null":
    "Rate source is typed by a person into the Rate source box on the cost form; it is shown as entered.",
  "app/app/ip/page.tsx :: row.severity.toUpperCase()":
    "Severity (low, medium, high, critical) is shown as one upper-case word in the incident picker; none of the values is a multi-word code.",
  "app/app/ip/portfolio/imports/page.tsx :: column.source":
    "The column header exactly as it appears in the uploaded spreadsheet, so the reader can match it to their own file.",
  "app/app/matters/[id]/audit/page.tsx :: event.action":
    "The audit trail prints the recorded action exactly as stored: it is the value the audit export filters on and the one an auditor quotes.",
  "app/app/matters/[id]/audit/page.tsx :: event.target_type":
    "The audit trail prints the recorded target type exactly as stored, beside the action it belongs to, so an entry can be matched to the export.",
  "app/app/matters/[id]/billing/page.tsx :: `Confirm ${confirmDraft.action} of draft ${inv.invoice_number}`":
    "confirmDraft.action is the button the user just pressed (issue or void): a local value used as an English verb in the label, not a stored code.",
  "app/app/matters/[id]/documents/[attachment_id]/renditions/page.tsx :: paragraph.source":
    "The source-language paragraph of a translation: document text, which a reviewer must read verbatim beside its translation.",
  "app/app/matters/[id]/notices/page.tsx :: notice.notice_type":
    "Notice type is free text typed when the notice is logged; it is shown as written, as the form shows it.",
  "app/app/matters/[id]/notices/page.tsx :: notice.type":
    "Notice type is free text typed when the notice is logged; it is shown as written, as the form shows it.",
  "app/app/matters/[id]/strategy/page.tsx :: nba.action":
    "The recommended next action is a sentence written for the reader, not a code; rewriting it would change its wording.",
  "app/app/notices/page.tsx :: notice.type":
    "Notice type is free text typed when the notice is logged; it is shown as written, as the form shows it.",
  "app/app/platform-admin/costs/page.tsx :: profile.source ?? \"manual\"":
    "Cost source is typed by a person into the Source box, or is the pricing page address a seed wrote; it is shown as entered.",
  "app/app/platform-admin/provider-events/page.tsx :: event.event_type ?? \"-\"":
    "The payment provider's own event name, shown exactly as received so an operator can match it against the provider's logs.",
  "components/app/TenantPlaybookManager.tsx :: rule.clause_type":
    "A playbook rule matches only when the clause type is exactly equal, so the list shows the exact value an admin must type.",
  "components/matters/MatterClientsCard.tsx :: client.role":
    "Role on this matter is free text typed by a person; it is shown exactly as written, as the edit form shows it.",
  "components/platform/PlatformActivity.tsx :: account.company_type || \"Not recorded\"":
    "Shown only when the stored organisation type is one the system does not recognise; the operator needs the exact stored value to correct it.",
  "components/platform/PlatformLeads.tsx :: row.source":
    "The public entry point key exactly as submitted: an unkeyed request can send any text, and the details list in the same row shows the stored value.",
};

/**
 * Not yet converted. Each entry is a known defect waiting for `codeLabel`,
 * not an exception: lower its count, or remove the line, when the site is
 * fixed. Key as above; the value is how many times the file prints that
 * expression. An expression that is not listed must not appear.
 */
const PENDING_RAW: Record<string, number> = {
  "app/app/admin/billing/page.tsx :: row.event_type": 1,
  "app/app/intake/page.tsx :: request.priority": 1,
  "app/app/ip/page.tsx :: coverage.coverage_status": 1,
  "app/app/ip/page.tsx :: reminder.channel": 1,
  "app/app/ip/page.tsx :: result ? `${result.status}${result.failure_code ? ` · ${result.failure_code}` : \"\"}` : \"Not run\"": 1,
  "app/app/matters/[id]/hearings/page.tsx :: run.skip_reason ?? run.error_message_redacted ?? \"Source text reviewed\"": 1,
};

/** Hand-written underscore replacement per file. A count may only go down. */
const PENDING_REPLACEMENTS: Record<string, number> = {
  "app/app/admin/ai-feedback/page.tsx": 1,
  "app/app/admin/employees/page.tsx": 3,
  "app/app/admin/inbound-email/page.tsx": 1,
  "app/app/admin/integrations/page.tsx": 7,
  "app/app/admin/judge-aliases/page.tsx": 1,
  "app/app/admin/notifications/page.tsx": 5,
  "app/app/admin/outlook/page.tsx": 2,
  "app/app/admin/provider-operations/page.tsx": 8,
  "app/app/calendar/conflicts/page.tsx": 1,
  "app/app/case-tracking/page.tsx": 1,
  "app/app/clients/[id]/page.tsx": 1,
  "app/app/contracts/[id]/page.tsx": 9,
  "app/app/courts/[id]/page.tsx": 1,
  "app/app/courts/judges/[judge_id]/page.tsx": 2,
  "app/app/courts/page.tsx": 1,
  "app/app/drive/page.tsx": 2,
  "app/app/imports/page.tsx": 1,
  "app/app/intake/page.tsx": 1,
  "app/app/ip/client-portal/page.tsx": 2,
  "app/app/ip/foreign-associates/page.tsx": 1,
  "app/app/ip/madrid/page.tsx": 3,
  "app/app/ip/page.tsx": 20,
  "app/app/ip/portfolio/imports/page.tsx": 5,
  "app/app/ip/portfolio/page.tsx": 2,
  "app/app/ip/recordals/page.tsx": 2,
  "app/app/ip/registry/page.tsx": 2,
  "app/app/ip/renewals/page.tsx": 3,
  "app/app/ip/reports/page.tsx": 1,
  "app/app/ip/watch/page.tsx": 9,
  "app/app/mailbox/page.tsx": 1,
  "app/app/matters/[id]/documents/page.tsx": 1,
  "app/app/matters/[id]/drafts/new/page.tsx": 1,
  "app/app/matters/[id]/hearings/page.tsx": 1,
  "app/app/matters/[id]/knowledge-graph/page.tsx": 1,
  "app/app/matters/[id]/litigation-intelligence/page.tsx": 1,
  "app/app/matters/[id]/predictive-intelligence/page.tsx": 1,
  "app/app/matters/[id]/tasks/page.tsx": 1,
  "app/app/matters/bulk-update/page.tsx": 1,
  "app/app/matters/imports/page.tsx": 2,
  "app/app/notices/page.tsx": 1,
  "app/app/notification-preferences/page.tsx": 2,
  "app/app/platform-admin/costs/page.tsx": 1,
  "app/app/platform-admin/integrations/page.tsx": 3,
  "app/app/platform-admin/paid-production/page.tsx": 1,
  "app/app/portfolio/page.tsx": 1,
  "app/app/research/authorities/[authority_id]/page.tsx": 1,
  "app/app/research/page.tsx": 4,
  "app/app/research/reviews/page.tsx": 1,
  "app/app/research/saved/page.tsx": 1,
  "app/portal/ip/[id]/page.tsx": 2,
  "app/portal/page.tsx": 1,
  "components/app/SourceAction.tsx": 1,
  "components/drafting/DraftingStepper.tsx": 2,
  "components/guide/ProductGuideSearch.tsx": 1,
  "components/ip/IpAutomationReadiness.tsx": 1,
  "components/ip/IpDeadlineProposalBlockers.tsx": 1,
  "components/ip/IpDocumentWorkspace.tsx": 1,
  "components/ip/IpMatterLinksPanel.tsx": 1,
  "components/ip/IpOppositionApplicantWorkflow.tsx": 1,
  "components/ip/IpOppositionOpponentWorkflow.tsx": 1,
  "components/ip/IpOppositionSharedWorkflow.tsx": 1,
  "components/ip/IpOppositionSpecializedPaths.tsx": 1,
  "components/ip/IpOppositionWorkspace.tsx": 1,
  "components/ip/IpPleadingWorkspace.tsx": 3,
  "components/ip/IpPostRegistrationWorkspace.tsx": 1,
  "components/ip/JournalFeedPanel.tsx": 1,
  "components/ip/PatentApplicationWorkspace.tsx": 1,
  "components/ip/PatentFamilyLifecycle.tsx": 1,
  "components/ip/PatentPriorities.tsx": 1,
  "components/ip/PatentProceedingsWorkspace.tsx": 1,
  "components/ip/PatentProsecutionWorkspace.tsx": 1,
  "components/ip/SpecialistWorkflows.tsx": 1,
  "components/ip/SpecialistWorkspace.tsx": 1,
  "components/matters/MatterClientsCard.tsx": 1,
  "components/matters/MatterForumCard.tsx": 1,
  "components/matters/OrderBadges.tsx": 1,
  "components/platform/PlatformFinancialReport.tsx": 1,
  "components/ui/StatusBadge.tsx": 1,
  "lib/billing-format.ts": 1,
  "lib/ip/governance.ts": 3,
  "lib/ip/portfolio-status.ts": 2,
  "lib/ip/registry-evidence.ts": 1,
  "lib/renditions.ts": 1,
};

const pendingCounts: Record<string, number> = {};
for (const offender of offenders) {
  const entry = key(offender);
  if (entry in REVIEWED) continue;
  pendingCounts[entry] = (pendingCounts[entry] ?? 0) + 1;
}

describe("raw code display audit (UX rework R2)", () => {
  const probe = (jsx: string) =>
    rawCodeSites("probe.tsx", `const view = <p>${jsx}</p>;`).map((found) => found.expression);

  it("flags a code field printed as text, alone or inside a fallback, template or branch", () => {
    expect(probe("{event.event_type}")).toEqual(["event.event_type"]);
    expect(probe('{event.actor_name ?? "system"} · {event.event_type}')).toEqual([
      "event.event_type",
    ]);
    expect(probe("{matter.court_name ?? matter.forum_level ?? matter.matter_code}")).toEqual([
      "matter.court_name ?? matter.forum_level ?? matter.matter_code",
    ]);
    expect(probe("{`${task.priority} · ${task.status}`}")).toEqual([
      "`${task.priority} · ${task.status}`",
    ]);
    expect(probe("{open ? row.sync_status : null}")).toEqual(["open ? row.sync_status : null"]);
    expect(probe("{row?.source}")).toEqual(["row?.source"]);
    expect(probe("{ready && row.kind}")).toEqual(["ready && row.kind"]);
    expect(probe('{row["status"]}')).toEqual(['row["status"]']);
    expect(probe("{run.skip_reason}")).toEqual(["run.skip_reason"]);
    expect(probe("{item.deadline_confirmation_state}")).toEqual([
      "item.deadline_confirmation_state",
    ]);
    expect(probe("{event.before_phase} → {event.after_phase}")).toEqual([
      "event.before_phase",
      "event.after_phase",
    ]);
  });

  it("flags a text prop and a call that hands the value back unchanged", () => {
    expect(probe("<Card description={`Now ${item.status}`} />")).toEqual(["`Now ${item.status}`"]);
    expect(probe("<img alt={row.kind} />")).toEqual(["row.kind"]);
    expect(probe("{row.status.toUpperCase()}")).toEqual(["row.status.toUpperCase()"]);
    expect(probe("{String(row.status)}")).toEqual(["String(row.status)"]);
  });

  it("accepts a field that goes through a label function, a data prop, or is not a code", () => {
    expect(probe("{codeLabel(event.event_type)}")).toEqual([]);
    expect(probe("{STATUS_LABELS[row.status]}")).toEqual([]);
    expect(probe("<StatusBadge status={row.status} />")).toEqual([]);
    expect(probe("<li key={row.kind} data-status={row.status} />")).toEqual([]);
    expect(probe("{row.title} {row.matter_code} {row.mime_type}")).toEqual([]);
    expect(probe('{row.status === "active" ? "Open" : "Closed"}')).toEqual([]);
  });

  it("counts every spelling of hand-written underscore replacement", () => {
    expect(underscoreReplacements('a.replace(/_/g, " ")')).toBe(1);
    expect(underscoreReplacements("a.replaceAll('_', ' ') + b.replaceAll(\"_\", \" \")")).toBe(2);
    expect(underscoreReplacements('a.replaceAll(/_/g, " ")')).toBe(1);
    expect(underscoreReplacements('a.split("_").join(" ")')).toBe(1);
    expect(underscoreReplacements('a.replace(/-/g, " ")')).toBe(0);
  });

  it("walks the shipped web source", () => {
    expect(sources.length).toBeGreaterThan(300);
    expect(sources.map((source) => source.file)).toContain("app/app/today/page.tsx");
    expect(sources.some((source) => /\.test\./.test(source.file))).toBe(false);
  });

  it("prints no stored code outside the reviewed list and the recorded pending counts", () => {
    // A new raw site fails here by its own expression; so does a fixed one,
    // until its count is lowered. Swapping one raw print for another in the
    // same file is therefore also caught.
    expect(pendingCounts).toEqual(PENDING_RAW);
  });

  it("keeps every reviewed exception live and justified", () => {
    const live = new Set(offenders.map(key));
    for (const [entry, reason] of Object.entries(REVIEWED)) {
      expect(live.has(entry), entry).toBe(true);
      expect(reason.length, entry).toBeGreaterThan(40);
    }
  });

  it("adds no hand-written underscore replacement and records every removal", () => {
    expect(replacementCounts).toEqual(PENDING_REPLACEMENTS);
  });
});
