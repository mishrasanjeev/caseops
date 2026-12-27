import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { formatEnumLabel } from "../domain/display-labels.ts";

// Permanent Mobile UI Casing & Raw-Code Display Regression Guard.
// Mirrors apps/web/lib/raw-code-display-audit.test.ts for React Native screens
// and components under apps/mobile/src/.
//
// Enforces:
// 1. No hand-written underscore replacement (.replace(/_/g, ...), .replaceAll("_", ...),
//    .split("_")) outside the canonical formatter (src/domain/display-labels.ts) and
//    verified non-UI wire error parsing (src/network/http.ts).
// 2. No unformatted raw stored code fields (.status, .priority, .channel, .category,
//    .kind, .role, .severity, .filing_phase, .registry_sync_state, etc.) rendered
//    directly in JSX text children, user-facing text props, <Fact value={...} />,
//    or toast/banner calls — except explicitly reviewed free-text fields.
// 3. No raw stored code fields passed directly into <StatusMarker label={...} />,
//    which would bypass StatusMarker's built-in formatEnumLabel(status).

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(__dirname, "..");
const MOBILE_ROOT = path.resolve(SRC_ROOT, "..");

/** Field names that hold a stored code rather than words a person typed. */
const CODE_FIELD =
  /^(?:status|kind|type|source|action|priority|severity|role|channel|category|direction|forum_level|change_reason|skip_reason|decision|confidence|lifecycle_stage|order|.+_(?:status|type|kind|role|source|level|reason_code|channel|state|class|classification|phase|category|stage))$/;

/** Fields matching CODE_FIELD that hold technical/readable non-enum strings. */
const NOT_A_CODE = new Set([
  "mime_type",
  "content_type",
  "document_type_label",
]);

/** JSX props whose values are displayed as user-facing text. */
const TEXT_PROPS = new Set([
  "title",
  "description",
  "label",
  "hint",
  "subtitle",
  "meta",
  "eyebrow",
  "message",
  "badge",
  "badgeLabel",
  "accessibilityLabel",
  "placeholder",
  "confirmLabel",
  "cancelLabel",
]);

/** Methods that return a code unchanged rather than formatting it for display. */
const PASS_THROUGH_METHODS = new Set([
  "toUpperCase",
  "toLowerCase",
  "toString",
  "trim",
  "valueOf",
]);

/** Hand-written underscore replacement or splitting patterns. */
const UNDERSCORE_REPLACEMENT =
  /\.replace\(\s*\/_\/g\s*,|\.replaceAll\(\s*(?:["']_["']|\/_\/g)\s*,|\.split\(\s*["']_["']\s*\)/g;

/**
 * Only the canonical display formatter and verified wire-protocol validation
 * error parsing may transform underscores directly.
 */
const ALLOWED_UNDERSCORE_FILES = new Set([
  "src/domain/display-labels.ts",
  "src/network/http.ts",
]);

/**
 * Reviewed exceptions: fields whose names match CODE_FIELD, but whose values
 * are user-typed or court-supplied free text shown verbatim as written.
 * Key: `<relFile> :: <normalizedExpression>`.
 */
const REVIEWED_FREE_TEXT: Record<string, string> = {
  'src/application/screens/CourtOpsScreen.tsx :: selectedBookmark.current_stage || "Not recorded"':
    "eCourts case stage is court-supplied free text (e.g., For Arguments, Orders), not a closed enum code.",
  'src/application/screens/PracticeOpsScreen.tsx :: [formatEnumLabel(n.direction), n.type].filter(Boolean).join(" · ")':
    "Notice type is free text typed by a user when logging a legal notice; it is shown verbatim as written.",
  "src/application/screens/PracticeOpsScreen.tsx :: n.type":
    "Notice type is free text typed by a user when logging a legal notice; it is shown verbatim as written.",
};

type Offender = {
  file: string;
  line: number;
  site: string;
  expression: string;
};

function walkShippedSources(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // Skip vendored multi-megabyte generated pdfjs asset bundles.
      if (entry.name === "generated") continue;
      walkShippedSources(full, out);
    } else if (
      entry.isFile() &&
      /\.(ts|tsx)$/.test(entry.name) &&
      !/\.(test|spec)\.(ts|tsx)$/.test(entry.name) &&
      !entry.name.endsWith(".d.ts")
    ) {
      out.push(full);
    }
  }
  return out.sort();
}

function relFromMobile(filePath: string): string {
  return path.relative(MOBILE_ROOT, filePath).split(path.sep).join("/");
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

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

/**
 * Returns raw code field names read by `node` without passing through a
 * formatting function (such as `formatEnumLabel` or a lookup map).
 */
function rawCodeReads(node: ts.Expression): string[] {
  const expr = unwrap(node);
  if (ts.isPropertyAccessExpression(expr)) {
    return isCodeField(expr.name.text) ? [expr.name.text] : [];
  }
  if (ts.isElementAccessExpression(expr)) {
    const arg = expr.argumentExpression;
    return ts.isStringLiteralLike(arg) && isCodeField(arg.text) ? [arg.text] : [];
  }
  if (ts.isCallExpression(expr)) {
    const callee = expr.expression;
    if (ts.isIdentifier(callee) && callee.text === "String" && expr.arguments.length === 1) {
      return rawCodeReads(expr.arguments[0]);
    }
    if (ts.isPropertyAccessExpression(callee)) {
      const method = callee.name.text;
      if (PASS_THROUGH_METHODS.has(method) || method === "join" || method === "filter") {
        return rawCodeReads(callee.expression);
      }
    }
    return [];
  }
  if (ts.isArrayLiteralExpression(expr)) {
    return expr.elements.flatMap((el) =>
      ts.isSpreadElement(el) ? rawCodeReads(el.expression) : rawCodeReads(el),
    );
  }
  if (ts.isBinaryExpression(expr)) {
    const op = expr.operatorToken.kind;
    if (
      op === ts.SyntaxKind.QuestionQuestionToken ||
      op === ts.SyntaxKind.BarBarToken ||
      op === ts.SyntaxKind.PlusToken
    ) {
      return [...rawCodeReads(expr.left), ...rawCodeReads(expr.right)];
    }
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
      return rawCodeReads(expr.right);
    }
    return [];
  }
  if (ts.isConditionalExpression(expr)) {
    return [...rawCodeReads(expr.whenTrue), ...rawCodeReads(expr.whenFalse)];
  }
  if (ts.isTemplateExpression(expr)) {
    return expr.templateSpans.flatMap((span) => rawCodeReads(span.expression));
  }
  return [];
}

function jsxTagName(attr: ts.JsxAttribute, sf: ts.SourceFile): string {
  const container = attr.parent?.parent;
  if (
    container &&
    (ts.isJsxOpeningElement(container) || ts.isJsxSelfClosingElement(container))
  ) {
    return container.tagName.getText(sf);
  }
  return "";
}

function displaySiteLabel(node: ts.JsxExpression, sf: ts.SourceFile): string | null {
  const parent = node.parent;
  if (ts.isJsxElement(parent) || ts.isJsxFragment(parent)) {
    return "JSX child";
  }
  if (ts.isJsxAttribute(parent)) {
    const propName = parent.name.getText(sf);
    const tag = jsxTagName(parent, sf);
    if (TEXT_PROPS.has(propName)) {
      return `<${tag} ${propName}={...}>`;
    }
    if (propName === "value" && tag === "Fact") {
      return "<Fact value={...}>";
    }
  }
  return null;
}

function scanRawCodeSites(file: string, text: string): Offender[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: Offender[] = [];

  const checkExpression = (expr: ts.Expression, site: string) => {
    if (rawCodeReads(expr).length > 0) {
      found.push({
        file,
        line: lineOf(sf, expr),
        site,
        expression: expr.getText(sf).replace(/\s+/g, " "),
      });
    }
  };

  const visit = (node: ts.Node) => {
    if (ts.isJsxExpression(node) && node.expression) {
      const site = displaySiteLabel(node, sf);
      if (site) checkExpression(node.expression, site);
    }
    if (ts.isCallExpression(node)) {
      const calleeText = node.expression.getText(sf);
      if (
        calleeText === "toast.show" ||
        calleeText === "setBanner" ||
        calleeText === "setFeedback"
      ) {
        const inspectArg = (arg: ts.Expression) => {
          if (ts.isObjectLiteralExpression(arg)) {
            for (const prop of arg.properties) {
              if (ts.isPropertyAssignment(prop)) inspectArg(prop.initializer);
            }
          } else {
            checkExpression(arg, `${calleeText}(...)`);
          }
        };
        for (const arg of node.arguments) inspectArg(arg);
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);
  return found;
}

function scanStatusMarkerRawLabels(file: string, text: string): Offender[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: Offender[] = [];

  const visit = (node: ts.Node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText(sf) === "StatusMarker"
    ) {
      for (const prop of node.attributes.properties) {
        if (!ts.isJsxAttribute(prop) || prop.name.getText(sf) !== "label") continue;
        if (prop.initializer && ts.isJsxExpression(prop.initializer) && prop.initializer.expression) {
          if (rawCodeReads(prop.initializer.expression).length > 0) {
            found.push({
              file,
              line: lineOf(sf, prop.initializer.expression),
              site: "<StatusMarker label={...}>",
              expression: prop.initializer.expression.getText(sf).replace(/\s+/g, " "),
            });
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);
  return found;
}

function underscoreReplacements(text: string): number {
  return text.match(UNDERSCORE_REPLACEMENT)?.length ?? 0;
}

const shippedFiles = walkShippedSources(SRC_ROOT).map((abs) => ({
  file: relFromMobile(abs),
  text: fs.readFileSync(abs, "utf8"),
}));

const offenderKey = (o: Offender) => `${o.file} :: ${o.expression}`;

test("mobile casing audit probes catch raw codes, pass-through methods, <Fact value>, and <StatusMarker label>", () => {
  const probe = (jsx: string) =>
    scanRawCodeSites("probe.tsx", `const view = <View>${jsx}</View>;`).map((o) => o.expression);

  assert.deepEqual(probe("<Text>{item.status}</Text>"), ["item.status"]);
  assert.deepEqual(probe("<Text>{item.priority} priority</Text>"), ["item.priority"]);
  assert.deepEqual(probe("<Fact label=\"Status\" value={record.payment_status} />"), [
    "record.payment_status",
  ]);
  assert.deepEqual(probe("<RecordRow title=\"X\" meta={`${row.status} · ${row.channel}`} />"), [
    "`${row.status} · ${row.channel}`",
  ]);
  assert.deepEqual(probe("<InlineBanner message={`Draft is ${draft.status}`} />"), [
    "`Draft is ${draft.status}`",
  ]);
  assert.deepEqual(probe("<Text>{[a.name, a.contract_type].filter(Boolean).join(\" · \")}</Text>"), [
    '[a.name, a.contract_type].filter(Boolean).join(" · ")',
  ]);
  assert.deepEqual(probe("<Text>{row.status.toUpperCase()}</Text>"), ["row.status.toUpperCase()"]);
  assert.deepEqual(probe("<Text>{String(row.filing_phase)}</Text>"), ["String(row.filing_phase)"]);
  assert.deepEqual(
    scanStatusMarkerRawLabels("probe.tsx", "const x = <StatusMarker status={rec.status} label={rec.status} />;").map(
      (o) => o.expression,
    ),
    ["rec.status"],
  );

  // Formatted and non-text props pass cleanly.
  assert.deepEqual(probe("<StatusMarker status={row.status} />"), []);
  assert.deepEqual(probe("<StatusMarker status={row.status} label={formatEnumLabel(row.status)} />"), []);
  assert.deepEqual(probe("<Text>{formatEnumLabel(row.status)}</Text>"), []);
  assert.deepEqual(probe("<Text>{formatEnumLabel(row.status).toLowerCase()}</Text>"), []);
  assert.deepEqual(probe("<FilterChipRow value={row.channel} options={[]} onChange={() => {}} />"), []);
  assert.deepEqual(probe("<Fact label=\"MIME\" value={file.content_type} />"), []);
  assert.deepEqual(
    scanStatusMarkerRawLabels(
      "probe.tsx",
      "const x = <StatusMarker status={rec.status} label={formatEnumLabel(rec.status)} />;",
    ),
    [],
  );

  assert.equal(underscoreReplacements('x.replace(/_/g, " ")'), 1);
  assert.equal(underscoreReplacements('x.replaceAll("_", " ")'), 1);
  assert.equal(underscoreReplacements('x.split("_").join(" ")'), 1);
  assert.equal(underscoreReplacements('x.replace(/-/g, " ")'), 0);
});

test("formatEnumLabel produces acronym-aware Sentence Case and preserves free text", () => {
  assert.equal(formatEnumLabel("awaiting_client_review"), "Awaiting client review");
  assert.equal(formatEnumLabel("ip_registry_link"), "IP registry link");
  assert.equal(formatEnumLabel("hearing_updates"), "Hearing updates");
  assert.equal(formatEnumLabel("in_app"), "In-app");
  assert.equal(formatEnumLabel("sms"), "SMS");
  assert.equal(formatEnumLabel("whatsapp"), "WhatsApp");
  assert.equal(formatEnumLabel("high_court"), "High Court");
  assert.equal(formatEnumLabel("supreme_court"), "Supreme Court");
  assert.equal(formatEnumLabel("document_processing_failures"), "Document processing failures");
  assert.equal(formatEnumLabel("provider_operation_failures"), "Provider operation failures");
  assert.equal(formatEnumLabel("google_drive_backup"), "Google Drive backup");
  assert.equal(formatEnumLabel("google_calendar_sync"), "Google Calendar sync");
  assert.equal(formatEnumLabel("microsoft_365_sso"), "Microsoft 365 SSO");
  assert.equal(formatEnumLabel("crpc_section"), "CrPC section");
  assert.equal(formatEnumLabel("ecourts_order"), "eCourts order");
  assert.equal(formatEnumLabel("Show Cause Notice"), "Show Cause Notice");
  assert.equal(formatEnumLabel(null), "Not set");
  assert.equal(formatEnumLabel("   "), "Not set");
});

test("zero hand-written underscore replacements exist outside canonical formatter and verified wire parser", () => {
  assert.ok(shippedFiles.length >= 60, `Expected >=60 mobile source files, found ${shippedFiles.length}`);
  const violations: string[] = [];
  for (const { file, text } of shippedFiles) {
    if (ALLOWED_UNDERSCORE_FILES.has(file)) continue;
    const count = underscoreReplacements(text);
    if (count > 0) {
      violations.push(`${file} (${count} occurrence${count === 1 ? "" : "s"})`);
    }
  }
  assert.deepEqual(
    violations,
    [],
    `Hand-written underscore replacements found (use formatEnumLabel from BoundRegister or domain/display-labels):\n${violations.join("\n")}`,
  );
});

test("zero unformatted raw code fields render in mobile JSX text, label props, <Fact value>, or toast/banner calls", () => {
  const tsxFiles = shippedFiles.filter((s) => s.file.endsWith(".tsx"));
  assert.ok(tsxFiles.length >= 30, `Expected >=30 mobile TSX files, found ${tsxFiles.length}`);

  const allOffenders = tsxFiles.flatMap((s) => scanRawCodeSites(s.file, s.text));
  const unreviewed = allOffenders.filter((o) => !Object.hasOwn(REVIEWED_FREE_TEXT, offenderKey(o)));

  assert.deepEqual(
    unreviewed.map((o) => `${o.file}:${o.line} ${o.site} => ${o.expression}`),
    [],
    `Unformatted raw code fields rendered in mobile UI (wrap with formatEnumLabel or <StatusMarker status={...} />):\n${unreviewed
      .map((o) => `  - ${o.file}:${o.line} ${o.site} => ${o.expression}`)
      .join("\n")}`,
  );

  // Every reviewed free-text exception must stay live and well-justified.
  const liveKeys = new Set(allOffenders.map(offenderKey));
  for (const [entry, reason] of Object.entries(REVIEWED_FREE_TEXT)) {
    assert.ok(liveKeys.has(entry), `Stale REVIEWED_FREE_TEXT entry (remove it): ${entry}`);
    assert.ok(reason.length > 40, `REVIEWED_FREE_TEXT entry needs a clear rationale: ${entry}`);
  }
});

test("zero <StatusMarker label={...}> calls pass a raw code field directly into label=", () => {
  const tsxFiles = shippedFiles.filter((s) => s.file.endsWith(".tsx"));
  const offenders = tsxFiles.flatMap((s) => scanStatusMarkerRawLabels(s.file, s.text));
  assert.deepEqual(
    offenders.map((o) => `${o.file}:${o.line} => ${o.expression}`),
    [],
    `<StatusMarker label={...}> must not pass a raw code field directly (omit label or wrap with formatEnumLabel):\n${offenders
      .map((o) => `  - ${o.file}:${o.line} => ${o.expression}`)
      .join("\n")}`,
  );
});
