import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

// Aishwarya 2026-12-03 row 5: the court page rendered a case's stored
// source_reference as <a href>. Corpus ingest stores a bare PDF file name
// there, so the browser resolved it against /app/courts/delhi-hc and opened
// a court profile that does not exist ("Court not found"). A stored or
// external value reaches href only through lib/safe-href.ts (externalHref,
// internalAppHref) or <ExternalLink>; ids build in-app paths. This audit fails
// when a raw stored value is rendered as a link again.

const webRoot = path.resolve(__dirname, "..");

/**
 * Reviewed exceptions, keyed by "file :: expression". Each value is built in
 * this app from configuration, never read from an API record.
 */
const ALLOWED: Record<string, string> = {
  "app/app/admin/page.tsx :: link.href":
    "The Admin page's groups are fixed lists of in-app admin paths written in that page.",
  "components/app/Sidebar.tsx :: item.href":
    "Sidebar entries come from the static navigation table in this component.",
  "components/app/MatterCockpitNav.tsx :: group.href":
    "Primary cockpit tabs are built in this component from the Matter id and a static tab-group list.",
  "components/app/MatterCockpitNav.tsx :: tab.href":
    "Cockpit tabs are built in this component from the Matter id and a static tab list.",
  "components/app/ScheduleViews.tsx :: view.href":
    "The three schedule pages are a fixed list of in-app paths written in this component.",
  "components/app/TodayCockpit.tsx :: step.href":
    "Finish setup checklist links are fixed in-app paths defined statically inside TodayCockpit.",
  "components/marketing/Footer.tsx :: it.href":
    "Footer links come from the static marketing site configuration.",
  "components/marketing/pitch/primitives.tsx :: it.href":
    "Pitch-page links come from static props written in the page source.",
  "components/marketing/Pricing.tsx :: tier.cta.href":
    "Pricing tiers are a static table in the marketing configuration.",
  "components/marketing/Nav.tsx :: marketingHref(item.href)":
    "Navigation entries come from the static marketing site configuration.",
  "components/guide/ProductGuideSearch.tsx :: guideResultHref(result.href, guidePath)":
    "Guide results are generated at build time from the checked-in product guide.",
  "app/law-firms/page.tsx :: siteConfig.url":
    "The public site's own origin from lib/site-config.ts, not a stored record value.",
  "components/ip/IpIndiaSources.tsx :: row.url":
    "Rows are the curated, checked-in IP India reference list in lib/ip/ipindia-sources.ts.",
  "components/ip/IpIndiaSources.tsx :: row.discoveredFrom":
    "Rows are the curated, checked-in IP India reference list in lib/ip/ipindia-sources.ts.",
  "components/ui/ExternalSourceLink.tsx :: check.href":
    "The shared component itself; check.href is the output of checkExternalHref, never raw input.",
};

/** Calls that turn a stored value into a safe href (or null). */
const SAFE_CALL = /\b(?:externalHref|internalAppHref|apiOrExternalHref|authorityViewerHref)\(/g;

/** Remove every safe-helper call (with its balanced arguments) from an expression. */
function withoutSafeCalls(expression: string): string {
  let out = "";
  let cursor = 0;
  for (const match of expression.matchAll(SAFE_CALL)) {
    const start = match.index ?? 0;
    if (start < cursor) continue;
    let depth = 1;
    let index = start + match[0].length;
    while (index < expression.length && depth > 0) {
      if (expression[index] === "(") depth += 1;
      else if (expression[index] === ")") depth -= 1;
      index += 1;
    }
    out += `${expression.slice(cursor, start)}SAFE`;
    cursor = index;
  }
  return out + expression.slice(cursor);
}

// A snake_case API field, or a single-word field, that names a link target.
const STORED_FIELD =
  /(?:\?\.|\.)\s*((?:[a-z][a-z0-9]*_)+(?:url|uri|href|link|links|reference|ref|refs|website|source)|url|uri|href|website|discoveredFrom|links\s*(?:\?\.|\.)\s*[a-z_]+)\b/;

function hrefExpressions(text: string): string[] {
  const found: string[] = [];
  const pattern = /\bhref=\{/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    // <ExternalSourceLink href={...}> is the safe component: its href is checked inside.
    let tag: string | null = null;
    for (const opening of text.slice(Math.max(0, match.index - 2000), match.index).matchAll(/<([A-Za-z][\w.]*)/g)) {
      tag = opening[1];
    }
    if (tag === "ExternalSourceLink") continue;
    let depth = 1;
    let index = match.index + match[0].length;
    const start = index;
    while (index < text.length && depth > 0) {
      const character = text[index];
      if (character === "{") depth += 1;
      else if (character === "}") depth -= 1;
      index += 1;
    }
    found.push(text.slice(start, index - 1).replace(/\s+/g, " ").trim());
  }
  return found;
}

/** The right-hand side of `const|let NAME =` in this file, if any. */
function declarationOf(text: string, name: string): string | null {
  const pattern = new RegExp(`\\b(?:const|let)\\s+${name}\\s*(?::[^=]+)?=\\s*([^;]+);`);
  const match = pattern.exec(text);
  return match ? match[1].replace(/\s+/g, " ") : null;
}

/** The collection a `.map((NAME) =>` callback reads, if NAME is such a parameter. */
function mapSourceOf(text: string, name: string): string | null {
  const pattern = new RegExp(`([A-Za-z0-9_.?]+)\\.map\\(\\s*\\(?\\s*${name}\\b`);
  const match = pattern.exec(text);
  return match ? match[1] : null;
}

function readsStoredValue(expression: string): boolean {
  return STORED_FIELD.test(withoutSafeCalls(expression));
}

/** Why an href expression renders a raw stored value, or null when it does not. */
export function rawStoredHref(text: string, expression: string): string | null {
  const expr = expression.trim();
  if (readsStoredValue(expr)) return "reads a stored link field";
  const identifier = /^([A-Za-z_$][\w$]*)$/.exec(expr)?.[1];
  if (identifier) {
    const declared = declarationOf(text, identifier);
    if (declared && readsStoredValue(declared)) return `${identifier} is declared from a stored link field`;
    const collection = mapSourceOf(text, identifier);
    if (collection && /(?:_refs|_urls|_links|refs|urls)(?:_json)?$/.test(collection)) {
      return `${identifier} iterates stored references (${collection})`;
    }
  }
  return null;
}

function shippedSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === ".next") return [];
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return shippedSources(full);
    return entry.name.endsWith(".tsx") && !/\.(test|spec)\.tsx$/.test(entry.name) ? [full] : [];
  });
}

const sources = ["app", "components"]
  .flatMap((dir) => shippedSources(path.join(webRoot, dir)))
  .map((file) => ({
    file: path.relative(webRoot, file).split(path.sep).join("/"),
    text: readFileSync(file, "utf8"),
  }));

const offenders = sources.flatMap((source) =>
  hrefExpressions(source.text).flatMap((expression) => {
    const reason = rawStoredHref(source.text, expression);
    return reason ? [{ key: `${source.file} :: ${expression}`, reason }] : [];
  }),
);

describe("stored-value href audit (Aishwarya 2026-12-03 row 5)", () => {
  it("flags every raw stored-link spelling and accepts ids, constants and the safe helpers", () => {
    const flag = (text: string, expression: string) => rawStoredHref(text, expression) !== null;
    expect(flag("", "authority.source_reference")).toBe(true);
    expect(flag("", "row.source_url")).toBe(true);
    expect(flag("", "record?.official_url")).toBe(true);
    expect(flag("", "ref.section_url")).toBe(true);
    expect(flag("", 'String(event.payload_json.source_url ?? "#")')).toBe(true);
    expect(flag("", "item.links.document")).toBe(true);
    expect(flag("", "connector.provider_operations_link")).toBe(true);
    expect(flag("", "row.url")).toBe(true);
    expect(flag("", "action.href")).toBe(true);
    expect(flag("const sourceUrl = String(event.payload_json.source_url ?? \"\");", "sourceUrl")).toBe(true);
    expect(flag("event.evidence_refs_json.map((reference) => <a href={reference} />)", "reference")).toBe(true);
    expect(flag("", "externalHref(row.source_url) ?? undefined")).toBe(false);
    expect(flag("", "internalAppHref(action.href) ?? undefined")).toBe(false);
    expect(flag("", "`/app/matters/${matter.id}`")).toBe(false);
    expect(flag("", "authorityViewerHref(authority.id, from)")).toBe(false);
    expect(flag("const docketHref = `/app/ip?docket=${docket.id}`;", "docketHref")).toBe(false);
    expect(flag("", "siteConfig.mobileApp.googlePlayUrl")).toBe(false);
    expect(flag("", "apiOrExternalHref(update.source_url) ?? undefined")).toBe(false);
    expect(flag("", "internalAppHref(blocker.href) as string")).toBe(false);
    expect(flag("", "flag ? externalHref(row.source_url) : row.source_url")).toBe(true);
    expect(flag("const sourceHref = apiOrExternalHref(update.source_url);", "sourceHref")).toBe(false);
  });

  it("treats the shared ExternalSourceLink component as the safe sink", () => {
    const text = `<ExternalSourceLink className="x" href={row.source_url}>Open</ExternalSourceLink><a href={row.source_url}>Raw</a>`;
    expect(hrefExpressions(text)).toEqual(["row.source_url"]);
  });

  it("walks the shipped app and component source", () => {
    expect(sources.length).toBeGreaterThan(300);
    expect(sources.some((source) => source.file === "app/app/courts/[id]/page.tsx")).toBe(true);
    expect(sources.some((source) => /\.test\.tsx$/.test(source.file))).toBe(false);
  });

  it("renders no raw stored value as an href outside the reviewed exceptions", () => {
    expect(
      offenders.filter((offender) => !(offender.key in ALLOWED)).map((offender) => `${offender.key} (${offender.reason})`),
    ).toEqual([]);
  });

  it("keeps every reviewed exception live and justified", () => {
    for (const [key, reason] of Object.entries(ALLOWED)) {
      expect(reason.length, key).toBeGreaterThan(40);
      expect(offenders.map((offender) => offender.key), `${key} no longer needs an exception; remove it`).toContain(key);
    }
  });
});
