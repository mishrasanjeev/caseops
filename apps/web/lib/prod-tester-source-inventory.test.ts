// @vitest-environment node

import { spawnSync, type SpawnSyncOptionsWithStringEncoding, type SpawnSyncReturns } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { beforeAll, describe, expect, it } from "vitest";

type NativeAnnotation = { type: string; description?: string };
type NativeTest = { projectId: string; projectName: string; repeatEachIndex?: number; retries?: number; results: unknown[]; annotations?: NativeAnnotation[]; expectedStatus?: string };
type NativeSuite = { title: string; specs?: { id: string; file: string; title: string; tests: NativeTest[] }[]; suites?: NativeSuite[] };
type Case = { id: string; file: string; titles: string[]; project: string; repeat: number; retries: number; results: unknown[]; annotations?: NativeAnnotation[]; expectedStatus?: string };

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const projects = {
  "tester-prod-chromium": 115,
  "tester-index-prod-chromium": 6,
  "test-legal-write-prod-chromium": 55,
};
const batch3Projects = {
  "batch3-clients-prod-chromium": 1,
  "batch3-clients-prod-mobile": 1,
  "batch3-drafts-readonly-prod-chromium": 1,
};
const indexFiles = { "ram-2026-10-10-prod.spec.ts": 4, "ram-2026-10-12-prod.spec.ts": 2 };
const datedFiles = {
  "ram-2026-10-13-hearings.spec.ts": 2,
  "ram-2026-10-13-ip-portfolio.spec.ts": 4,
  "ram-2026-10-15-ip-controls.spec.ts": 34,
  "ram-2026-10-15-ip-renewal-tracker.spec.ts": 2,
  "ram-2026-10-17-calendar-readiness.spec.ts": 2,
  "ram-2026-10-17-ip-reminders.spec.ts": 4,
  "ram-2026-10-17-ip-tracker.spec.ts": 2,
  "ram-2026-10-22-prod.spec.ts": 1,
  "ram-2026-11-14-prod.spec.ts": 4,
};

// These are independent reviewed identities, not imported planner expectations.
// Preserve all51 original cases and move the four reference cases into the
// existing serialized reporting role without changing their semantic union.
const oct13AFiles = [
  "ram-2026-10-13-hearings.spec.ts",
  "ram-2026-10-13-ip-portfolio.spec.ts",
  "ram-2026-10-15-ip-controls.spec.ts",
] as const;
const oct13BFiles = [
  "ram-2026-10-15-ip-renewal-tracker.spec.ts",
  "ram-2026-10-17-calendar-readiness.spec.ts",
  "ram-2026-10-17-ip-reminders.spec.ts",
  "ram-2026-10-17-ip-tracker.spec.ts",
  "ram-2026-10-22-prod.spec.ts",
  "ram-2026-11-14-prod.spec.ts",
] as const;
const oct13AIdentities = [
  ["ram-2026-10-13-hearings.spec.ts","October 13 court Calendar acceptance","saved court identities and every hidden event remain reachable at 1280px"],
  ["ram-2026-10-13-hearings.spec.ts","October 13 court Calendar acceptance","saved court identities and every hidden event remain reachable at 393px"],
  ["ram-2026-10-13-ip-portfolio.spec.ts","source-tolerant portfolio import, duplicate skip and renewal alert at 1280px"],
  ["ram-2026-10-13-ip-portfolio.spec.ts","acknowledged 50-row batches recover from keyless history at 1280px"],
  ["ram-2026-10-13-ip-portfolio.spec.ts","source-tolerant portfolio import, duplicate skip and renewal alert at 393px"],
  ["ram-2026-10-13-ip-portfolio.spec.ts","acknowledged 50-row batches recover from keyless history at 393px"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 geometry guard current"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 geometry guard missing-link"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 geometry guard stale-id-same-caption"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 geometry guard wrong-caption"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 geometry guard hidden"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 geometry guard transparent"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 geometry guard clipped"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 geometry guard ellipsis"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 geometry guard absolute"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 geometry guard narrow-outside-form"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 geometry guard outside-form"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 geometry guard outside-viewport"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 geometry guard empty-selection"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 geometry guard button-overflow"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 geometry guard required-no-overflow"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 geometry guard missing-required-no-overflow"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 geometry guard ancestor-clipped"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 geometry guard outside-owner-vertical"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 BUG-001..007 governed controls and readable forms at 393px"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 BUG-001..007 governed controls and readable forms at 639px"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 BUG-001..007 governed controls and readable forms at 640px"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 BUG-001..007 governed controls and readable forms at 641px"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 BUG-001..007 governed controls and readable forms at 767px"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 BUG-001..007 governed controls and readable forms at 768px"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 BUG-001..007 governed controls and readable forms at 769px"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 BUG-001..007 governed controls and readable forms at 1023px"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 BUG-001..007 governed controls and readable forms at 1024px"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 BUG-001..007 governed controls and readable forms at 1025px"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 BUG-001..007 governed controls and readable forms at 1279px"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 BUG-001..007 governed controls and readable forms at 1280px"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 BUG-001..007 governed controls and readable forms at 1281px"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 BUG-001..007 governed controls and readable forms at 1535px"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 BUG-001..007 governed controls and readable forms at 1536px"],
  ["ram-2026-10-15-ip-controls.spec.ts","IP15 BUG-001..007 governed controls and readable forms at 1537px"],
] as const;
const oct13BIdentities = [
  ["ram-2026-10-15-ip-renewal-tracker.spec.ts","IP15 editable portfolio dates and persisted renewal tracker at 1280px"],
  ["ram-2026-10-15-ip-renewal-tracker.spec.ts","IP15 editable portfolio dates and persisted renewal tracker at 393px"],
  ["ram-2026-10-17-calendar-readiness.spec.ts","CAL17 actual Calendar readiness and retained cleanup remain truthful at 1280px"],
  ["ram-2026-10-17-calendar-readiness.spec.ts","CAL17 actual Calendar readiness and retained cleanup remain truthful at 393px"],
  ["ram-2026-10-17-ip-reminders.spec.ts","IP17 hearing reminder policy and time confirmation at 1280px"],
  ["ram-2026-10-17-ip-reminders.spec.ts","IP17 recipient dismisses and restores delivered renewal at 1280px"],
  ["ram-2026-10-17-ip-reminders.spec.ts","IP17 hearing reminder policy and time confirmation at 393px"],
  ["ram-2026-10-17-ip-reminders.spec.ts","IP17 recipient dismisses and restores delivered renewal at 393px"],
  ["ram-2026-10-17-ip-tracker.spec.ts","IP18 current-source tracker filters saved views export and full continuation at 1280px"],
  ["ram-2026-10-17-ip-tracker.spec.ts","IP18 current-source tracker filters saved views export and full continuation at 393px"],
  ["ram-2026-10-22-prod.spec.ts","NOTES22 newest three of four saved notes persist after reload at 1280px and 393px"],
  ["ram-2026-11-14-prod.spec.ts","IP India content and form references /app/ip/registry desktop"],
  ["ram-2026-11-14-prod.spec.ts","IP India content and form references /app/ip/patents desktop"],
  ["ram-2026-11-14-prod.spec.ts","[mobile] IP India content and form references /app/ip/registry phone"],
  ["ram-2026-11-14-prod.spec.ts","[mobile] IP India content and form references /app/ip/patents phone"],
] as const;
const oct13Parts = [
  { invocation: "test-legal-write-oct13-a", files: oct13AFiles, identities: oct13AIdentities, count: 40 },
  { invocation: "test-legal-write-oct13-b", files: oct13BFiles, identities: oct13BIdentities, count: 15 },
] as const;

function datedIdentity(row: Case) {
  return [row.file, ...row.titles.slice(1)];
}

function flatten(suites: NativeSuite[], projectRetries: Record<string, number>, parents: string[] = []): Case[] {
  return suites.flatMap(suite => {
    const titles = [...parents, suite.title];
    return [
      ...(suite.specs ?? []).flatMap(spec => spec.tests.map((test, ordinal) => ({
        id: `${spec.id}:${test.projectId}:${ordinal}`,
        file: spec.file.replaceAll("\\", "/").split("/").at(-1)!,
        titles: [...titles, spec.title], project: test.projectName,
        repeat: test.repeatEachIndex ?? 0, retries: test.retries ?? projectRetries[test.projectId], results: test.results,
        annotations: test.annotations ?? [], expectedStatus: test.expectedStatus,
      }))),
      ...flatten(suite.suites ?? [], projectRetries, titles),
    ];
  });
}

function counts(values: string[]) {
  return values.reduce<Record<string, number>>((result, value) => {
    result[value] = (result[value] ?? 0) + 1;
    return result;
  }, {});
}

function collectProjects(selectedProjects: Record<string, number>, selectedFiles: readonly string[] = []): Case[] {
  // Collection imports specs but never runs setup, browsers, auth or app code.
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test" };
  for (const key of ["PATH", "Path", "SystemRoot", "WINDIR", "TEMP", "TMP", "HOME", "USERPROFILE"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  Object.assign(env, {
    CI: "1", PROD_BASE_URL: "https://caseops.ai", PROD_API_BASE_URL: "https://api.caseops.ai",
    NOTICE_QA_SLUG: "source-inventory-fixture", NOTICE_QA_OWNER_EMAIL: "qa@fixture.invalid",
    NOTICE_QA_OWNER_PASSWORD: "fixture-only-not-used",
    CASEOPS_EXPECTED_RELEASE_SHA: "a".repeat(40), CASEOPS_RELEASE_SHA: "a".repeat(40),
  });
  // Match only the literal whole-file basenames, including native path separators.
  const fileFilter = selectedFiles.length ? [
    String.raw`(?:^|[/\\])(?:` + selectedFiles.map(file => file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")$",
  ] : [];
  const result = spawnSync(process.execPath, [
    path.join(root, "node_modules/@playwright/test/cli.js"), "test",
    "--config=playwright.prod-ram.config.ts", "--list", "--reporter=json",
    ...Object.keys(selectedProjects).map(project => `--project=${project}`),
    ...fileFilter,
  ], { cwd: root, env, encoding: "utf8", timeout: 8_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  const native = JSON.parse(result.stdout) as {
    errors: unknown[]; suites: NativeSuite[];
    config: { projects: { id: string; retries: number; repeatEach: number }[] };
  };
  expect(native.errors).toEqual([]);
  expect(native.config.projects.every(project => project.repeatEach === 1)).toBe(true);
  const projectRetries = Object.fromEntries(native.config.projects.map(project => [project.id, project.retries]));
  return flatten(native.suites, projectRetries).filter(row => Object.hasOwn(selectedProjects, row.project));
}

type MetadataConstructor = (command: string, args: string[], options: SpawnSyncOptionsWithStringEncoding) =>
  Pick<SpawnSyncReturns<string>, "error" | "status" | "stdout" | "stderr">;
const appSourceProjects = { "app-chromium": 719, "app-mobile": 55 };
const motorStatuteFile = "ram-2026-09-07-statute-source-data.spec.ts";
const motorStatuteTitles = [
  "BUG-018 Motor Vehicles source records 1-40 of 259",
  "BUG-018 Motor Vehicles source records 41-80 of 259",
  "BUG-018 Motor Vehicles source records 81-120 of 259",
  "BUG-018 Motor Vehicles source records 121-160 of 259",
  "BUG-018 Motor Vehicles source records 161-200 of 259",
  "BUG-018 Motor Vehicles source records 201-240 of 259",
  "BUG-018 Motor Vehicles source records 241-259 of 259",
];
const isMotorStatute = (row: Case) => row.file === motorStatuteFile
  && Boolean(row.titles.at(-1)?.startsWith("BUG-018 Motor Vehicles source records "));
const compactMatterFile = "matter-compact-cards.spec.ts";
const compactMatterSuite = "BUG-016 compact Matter cards";
const isCompactMatter = (row: Case) => row.file === compactMatterFile && row.titles[1] === compactMatterSuite;
const batch5Files = ["statutes", "drafting", "contracts", "bugs"].map(name => `ram-2026-11-11-${name}.spec.ts`);
const isBatch5 = (row: Case) => batch5Files.includes(row.file.split("/").at(-1)!);
const nov14Cases = [
  ["app-chromium", "ram-2026-11-14-prod.spec.ts", "IP India content and form references /app/ip/registry desktop"],
  ["app-chromium", "ram-2026-11-14-prod.spec.ts", "IP India content and form references /app/ip/patents desktop"],
  ["app-chromium", "draft-quality20261114.spec.ts", "Draft quality 2026-11-14 desktop: generated findings survive correction and reload"],
  ["app-mobile", "ram-2026-11-14-prod.spec.ts", "[mobile] IP India content and form references /app/ip/registry phone"],
  ["app-mobile", "ram-2026-11-14-prod.spec.ts", "[mobile] IP India content and form references /app/ip/patents phone"],
  ["app-mobile", "draft-quality20261114.spec.ts", "Draft quality 2026-11-14 [mobile] phone: generated findings survive correction and reload"],
] as const;
const isNov14 = (row: Case) => ["ram-2026-11-14-prod.spec.ts", "draft-quality20261114.spec.ts"].includes(row.file);
const nov15Cases = [
  ["app-chromium", "drafting-formats20261115.spec.ts", "Draft formats 2026-11-15 desktop: guided deed choice, version history and exact downloads"],
  ["app-mobile", "drafting-formats20261115.spec.ts", "Draft formats 2026-11-15 [mobile] phone: guided deed choice, version history and exact downloads"],
] as const;
const isNov15 = (row: Case) => row.file === "drafting-formats20261115.spec.ts";
function expectNov15(rows: Case[]) {
  const selected = rows.filter(isNov15);
  expect(selected.map(row => JSON.stringify([row.project, row.file, row.titles])).sort()).toEqual(
    nov15Cases.map(([project, file, title]) => JSON.stringify([project, file, [file, title]])).sort(),
  );
  expect(new Set(selected.map(row => row.id)).size).toBe(2);
  expect(selected.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
}
function expectNov14(rows: Case[], production = false) {
  const selected = rows.filter(isNov14);
  const expected = nov14Cases.filter(([, file]) => !production || file === "ram-2026-11-14-prod.spec.ts")
    .map(([project, file, title]) => JSON.stringify([production ? "test-legal-write-prod-chromium" : project, file, [file, title]])).sort();
  expect(selected.map(row => JSON.stringify([row.project, row.file, row.titles])).sort()).toEqual(expected);
  expect(new Set(selected.map(row => row.id)).size).toBe(selected.length);
  expect(selected.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
}
// November 22 release additions, matched by exact identity (one shares an
// existing file with retained canonical cases).
const nov22Cases = [
  ["app-chromium", ["matter-ethical-walls-admin-2026-11-22.spec.ts", "admin walls a colleague off a Matter and lifts the wall at 1280px"]],
  ["app-mobile", ["matter-ethical-walls-admin-2026-11-22.spec.ts", "[mobile] admin walls a colleague off a Matter and lifts the wall at 393px"]],
  ["app-chromium", ["public-content.spec.ts", "Public landing page and user guide", "desktop November 22 product claims show their limits"]],
  ["app-chromium", ["public-content.spec.ts", "Public landing page and user guide", "mobile November 22 product claims show their limits"]],
] as const;
const nov22Keys = new Set(nov22Cases.map(([project, titles]) => JSON.stringify([project, titles])));
const isNov22 = (row: Case) => nov22Keys.has(JSON.stringify([row.project, row.titles]));
// November 24 workbook regressions (rows 1-6), matched by exact identity.
const nov24File = "ram-2026-11-24-bugs.spec.ts";
const nov24Cases = [
  ["app-chromium", "row 1 header workspace group is at the right edge at 1920px"],
  ["app-chromium", "row 1 header workspace group is at the right edge at 1536px"],
  ["app-chromium", "row 1 header workspace group is at the right edge at 1365px"],
  ["app-chromium", "row 1 header workspace group is at the right edge at 1024px"],
  ["app-chromium", "row 2 Today and Next action open the exact task and deadline"],
  ["app-chromium", "row 3 sidebar groups expand and collapse"],
  ["app-chromium", "row 4 Next reaches page four without Load more"],
  ["app-chromium", "row 5 search by title finds a matter on an unloaded page"],
  ["app-chromium", "row 5 search by code finds a matter on an unloaded page"],
  ["app-chromium", "row 5 search by client finds a matter on an unloaded page"],
  ["app-chromium", "row 6 Suggested Counsel cards align at 80-150% zoom"],
  ["app-mobile", "[mobile] row 1 header avatar stays at the right edge on a phone"],
  ["app-mobile", "[mobile] row 3 sidebar groups expand and collapse"],
] as const;
const nov24Keys = new Set(nov24Cases.map(([project, title]) => JSON.stringify([project, [nov24File, title]])));
const isNov24 = (row: Case) => row.file === nov24File;
// November 27 workbook ENH-001 (branded, verifiable invoice PDFs), matched by exact identity.
const nov27InvoiceFile = "ram-2026-11-27-invoice-branding.spec.ts";
const nov27InvoiceCases = [
  ["app-chromium", "ENH-001 [local-only] admin uploads a logo and signature and the issued invoice carries both with a verifiable QR code"],
  ["app-chromium", "ENH-001 draft invoice PDF carries the letterhead, DRAFT watermark and a QR code that verifies until voided"],
  ["app-mobile", "ENH-001 [mobile] draft invoice QR code verifies and the verification page fits a phone"],
] as const;
const nov27InvoiceKeys = new Set(nov27InvoiceCases.map(([project, title]) => JSON.stringify([project, [nov27InvoiceFile, title]])));
const isNov27Invoice = (row: Case) => row.file === nov27InvoiceFile;
// November 25 workbook (2) regressions (rows 1-3, nova-legal) plus the source
// batches for the newly admitted Constitution and Income-tax Act, 1961,
// matched by exact identity.
const nov25ConstitutionPrefix = "Nov25 Constitution source records ";
const nov25IncomeTaxPrefix = "Nov25 Income-tax source records ";
const nov25IncomeTaxRanges = ["1-40", "41-80", "81-120", "121-160", "161-200", "201-240", "241-280", "281-320", "321-360", "361-400", "401-440", "441-480", "481-520", "521-560", "561-600", "601-640", "641-680", "681-720", "721-760", "761-800", "801-840", "841-880", "881-920", "921-960", "961-966"];
const nov25Cases = [
  ...[
    "1-40", "41-80", "81-120", "121-160", "161-200", "201-240", "241-280",
    "281-320", "321-360", "361-400", "401-440", "441-480", "481-519",
  ].map(range => ["app-chromium", motorStatuteFile, `${nov25ConstitutionPrefix}${range} of 519`] as const),
  ...nov25IncomeTaxRanges.map(range => ["app-chromium", motorStatuteFile, `${nov25IncomeTaxPrefix}${range} of 966`] as const),
  ["app-chromium", "nova-2026-11-25-statutes.spec.ts", "row 1 Constitution Article 21 is chosen and attached from the Add Reference dialog"],
  ["app-chromium", "nova-2026-11-25-statutes.spec.ts", "row 1 Income-tax Act Section 80C is chosen and attached from the Add Reference dialog"],
  ["app-chromium", "nova-2026-11-25-client-links.spec.ts", "row 2 links a client from the client page and from the matter overview"],
  ["app-chromium", "nova-2026-11-25-client-links.spec.ts", "row 2 new matter links an existing client at creation"],
  ["app-chromium", "nova-2026-11-25-ask-workspace.spec.ts", "row 3 Ask Workspace answers parties, pending actions, documents and Act sections from the cited Matter record"],
  ["app-mobile", "nova-2026-11-25-statutes.spec.ts", "[mobile] row 1 Constitution Article 21 is chosen and attached from the Add Reference dialog"],
  ["app-mobile", "nova-2026-11-25-statutes.spec.ts", "[mobile] row 1 Income-tax Act Section 80C is chosen and attached from the Add Reference dialog"],
  ["app-mobile", "nova-2026-11-25-client-links.spec.ts", "[mobile] row 2 links a client from the matter overview on a phone"],
] as const;
const nov25Keys = new Set(nov25Cases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const nov25Files = new Set<string>(nov25Cases.map(([, file]) => file).filter(file => file !== motorStatuteFile));
const isNov25 = (row: Case) => nov25Files.has(row.file)
  || (row.file === motorStatuteFile && Boolean(row.titles.at(-1)?.startsWith(nov25ConstitutionPrefix)))
  || (row.file === motorStatuteFile && Boolean(row.titles.at(-1)?.startsWith(nov25IncomeTaxPrefix)));
// Uday workbook 29 Nov 2026 regressions plus the High Court directory public
// page and its dead-link sweep, matched by exact identity.
const udayNov29DesktopCases = [
  ["uday-2026-11-29-api-only-fields.spec.ts", "client PAN and GSTIN set at create and edit survive a reload"],
  ["uday-2026-11-29-api-only-fields.spec.ts", "contract value and status edited on the detail page show in the contracts list"],
  ["uday-2026-11-29-api-only-fields.spec.ts", "tenant playbook dropdown explains an empty list, and a playbook created in the UI appears"],
  ["uday-2026-11-29-bugs.spec.ts", "row 2: a Rejected intake does not offer Promote to matter, other statuses keep it"],
  ["uday-2026-11-29-bugs.spec.ts", "row 3: tags are created on a matter and filter the Matters list by one or more tags"],
  ["uday-2026-11-29-bugs.spec.ts", "row 4: a claim is added in Edit Matter and shows in the portfolio, header, overview and claim filters"],
  ["uday-2026-11-29-guide.spec.ts", "sidebar User guide opens the guide inside the workspace on a desktop"],
  ["uday-2026-11-29-guide.spec.ts", "signed out, /app/guide asks for sign-in and the public /guide keeps its marketing shell"],
] as const;
const udayNov29MobileCases = [
  ["uday-2026-11-29-api-only-fields.spec.ts", "[mobile] identity and commercial editors fit a phone"],
  ["uday-2026-11-29-bugs.spec.ts", "[mobile] row 4: the claim and tag controls fit a phone screen"],
  ["uday-2026-11-29-guide.spec.ts", "[mobile] drawer User guide opens the guide inside the workspace on a phone"],
] as const;
const nov29Cases = [
  ...udayNov29DesktopCases.map(([file, title]) => ["app-chromium", [file, title]] as const),
  ...udayNov29MobileCases.map(([file, title]) => ["app-mobile", [file, title]] as const),
  ["app-chromium", ["public-content.spec.ts", "Public landing page and user guide",
    "High Court directory lists all 25 courts with structured data and no overflow at 1440px and 390px"]],
  ["app-chromium", ["public-content.spec.ts", "Public landing page and user guide",
    "/resources/legal-software-indian-high-courts has no dead internal links or fragments"]],
] as const;
const nov29Keys = new Set(nov29Cases.map(([project, titles]) => JSON.stringify([project, titles])));
const isNov29 = (row: Case) => nov29Keys.has(JSON.stringify([row.project, row.titles]));
// November 26 workbook BUG-001: research answer layout geometry, matched by exact identity.
const nov26LayoutFile = "research-answer-layout-2026-11-26.spec.ts";
const nov26ResearchFile = "research-answer-2026-11-26.spec.ts";
const nov26ResearchTitle = "BUG-002/003 an unnamed-Act cheque question is researched on Section 138 only, once, inside the promised time";
const nov26Cases = [
  ["app-chromium", nov26LayoutFile, "BUG-001/BUG-002 research answer uses the full width, aligned with the question card, with even spacing at 1280-1920px and 80-150% zoom"],
  ["app-mobile", nov26LayoutFile, "[mobile] BUG-001/BUG-002 research answer fills a 375px phone with shared edges, a stacked timeline and no sideways scroll"],
  ["app-chromium", nov26ResearchFile, nov26ResearchTitle],
  ["app-mobile", nov26ResearchFile, `[mobile] ${nov26ResearchTitle}`],
  ["app-chromium", nov26ResearchFile, "BUG-004 a vague question asks for detail without a matter and is researched from the matter record"],
] as const;
const nov26Keys = new Set(nov26Cases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const isNov26 = (row: Case) => row.file === nov26LayoutFile || row.file === nov26ResearchFile;
// November 27 workbooks (test-legal journeys), matched by exact identity across every Nov 27 spec.
const nov27OcrFile = "ram-2026-11-27-ocr-images.spec.ts";
const nov27BenchStatutesFile = "bugs7-2026-11-27-bench-statutes.spec.ts";
const nov27TrackingFile = "ram-2026-11-27-case-tracking.spec.ts";
const nov27NoticeFile = "notice-validation-2026-11-27.spec.ts";
const nov27MatterFile = "nova-2026-11-27-matter.spec.ts";
const nov27Cases: ReadonlyArray<readonly [string, string, string]> = [
  ...["JPG", "JPEG", "PNG"].map(kind =>
    ["app-chromium", nov27OcrFile, `BUG-001 OCR reads an uploaded ${kind} image instead of page_missing`] as const),
  ["app-chromium", nov27BenchStatutesFile, "row 1 the Canonical bench picker offers the searched court's benches"],
  ["app-chromium", nov27BenchStatutesFile, "row 4 a disabled Act says why, and a verified provision still attaches"],
  ["app-mobile", nov27BenchStatutesFile, "[mobile] row 1 the Canonical bench picker offers the searched court's benches"],
  ["app-mobile", nov27BenchStatutesFile, "[mobile] row 4 a disabled Act says why, and a verified provision still attaches"],
  ["app-chromium", nov27TrackingFile, "row 6 bookmark search finds a Matter Code on an unloaded page"],
  ["app-chromium", nov27TrackingFile, "row 10 delete bookmark icon shows its tooltip on hover and keyboard focus"],
  ["app-chromium", nov27TrackingFile, "[local-only] row 10 delete bookmark still deletes the bookmark"],
  ["app-chromium", nov27NoticeFile, "row 2 Notice Received refuses incomplete details and creates nothing"],
  ["app-chromium", nov27NoticeFile, "row 3 Notice Sent refuses invalid details and files, and handles duplicates"],
  ["app-chromium", nov27MatterFile, "row 5 court badge opens the official court website in a new tab"],
  ["app-chromium", nov27MatterFile, "row 5 a court without a verified website is plain text, not a dead link"],
  ["app-chromium", nov27MatterFile, "row 7 mock hearing shows its prerequisites, runs affidavit intelligence, then starts"],
  ["app-chromium", nov27MatterFile, "row 8 Microsoft 365 setup shows the redirect URI the flow uses and tenant ID guidance"],
  ["app-chromium", nov27MatterFile, "row 8 [local-only] saving valid values and Test reports a complete setup"],
  ["app-chromium", nov27MatterFile, "row 9 sidebar stays fixed and scrolls independently at 1366x768"],
  ["app-chromium", nov27MatterFile, "row 9 sidebar stays fixed and scrolls independently at 1280x720"],
  ["app-chromium", nov27MatterFile, "row 9 sidebar stays fixed and scrolls independently at 1920x1080"],
  ["app-chromium", nov27MatterFile, "row 9 sidebar stays fixed and scrolls independently at 1366 at 80%"],
  ["app-chromium", nov27MatterFile, "row 9 sidebar stays fixed and scrolls independently at 1366 at 125%"],
  ["app-chromium", nov27MatterFile, "row 9 sidebar stays fixed and scrolls independently at 1366 at 150%"],
  ["app-chromium", nov27MatterFile, "row 9 full-height pages keep the sidebar fixed without horizontal overflow"],
  ["app-mobile", nov27MatterFile, "[mobile] row 9 the phone navigation drawer still opens and scrolls to its last item"],
];
const nov27Keys = new Set(nov27Cases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const nov27Files = new Set<string>(nov27Cases.map(([, file]) => file));
const isNov27 = (row: Case) => nov27Files.has(row.file);
// November 27 workbook BUG-003 (test-legal): KYC documents are uploaded files.
const nov27KycFile = "ram-2026-11-27-kyc-documents.spec.ts";
const nov27KycCases = [
  ["app-chromium", "BUG-003 upload PAN and masked Aadhaar, re-submit, open each document and approve"],
] as const;
const nov27KycKeys = new Set(nov27KycCases.map(([project, title]) => JSON.stringify([project, [nov27KycFile, title]])));
const isNov27Kyc = (row: Case) => row.file === nov27KycFile;
// December 2: the homepage links the Android app on Google Play with a scannable QR.
const dec02Cases = [
  ["app-chromium", ["public-content.spec.ts", "Public landing page and user guide",
    "homepage links the Android app on Google Play with a scannable QR code"]],
] as const;
const dec02Keys = new Set(dec02Cases.map(([project, titles]) => JSON.stringify([project, titles])));
const isDec02 = (row: Case) => dec02Keys.has(JSON.stringify([row.project, row.titles]));
// Ram workbook 2 Dec 2026 (test-legal), matched by exact identity. The cause-list
// production case lists here and skips at run time against a local app.
const ramDec02DesktopCases = [
  ["ram-2026-12-02-ocr-tables.spec.ts", "BUG-001 OCR tables render as tables in OCR, translation and the translated PDF, never as tags"],
  ["ram-2026-12-02-ask-workspace-modules.spec.ts", "BUG-003 Ask Workspace answers the recorded litigation strategy and billing from the cited Matter tabs"],
  ["ram-2026-12-02-cause-list.spec.ts", "BUG-004 the cause list prints the matter's court number and responsible lawyer, and edits stay on the list"],
  ["ram-2026-12-02-cause-list.spec.ts", "BUG-004 production: the tester's own matter 9587 shows its recorded court number and lawyer on 01-12-2026"],
  ["ram-2026-12-02-invoice-view.spec.ts", "Bug-005 View opens the invoice in the app before download, and Download saves the viewed PDF"],
  ["ram-2026-12-02-assistant-conversations.spec.ts", "Bug-006 conversations download as readable PDF/TXT, all are reachable, and delete removes and resets"],
] as const;
const ramDec02MobileCases = [
  ["ram-2026-12-02-invoice-view.spec.ts", "Bug-005 [mobile] View opens the invoice on a phone without sideways scroll"],
] as const;
const ramDec02Cases = [
  ...ramDec02DesktopCases.map(([file, title]) => ["app-chromium", [file, title]] as const),
  ...ramDec02MobileCases.map(([file, title]) => ["app-mobile", [file, title]] as const),
] as const;
const ramDec02Keys = new Set(ramDec02Cases.map(([project, titles]) => JSON.stringify([project, titles])));
const isRamDec02 = (row: Case) => row.file.startsWith("ram-2026-12-02-");
// Aishwarya workbook 3 Dec 2026 (reported in nova-legal; production runs as the
// test-legal tester), matched by exact identity: every row on desktop and phone.
const novaDec03DesktopCases = [
  ["aishwarya-2026-12-03-assistant-composer.spec.ts", "row 1: reopened conversation shows the latest message and a reachable question box"],
  ["aishwarya-2026-12-03-hearings-past-listing.spec.ts", "row 2: one Past listing date section, each matter once"],
  ["aishwarya-2026-12-03-team-delete-confirm.spec.ts", "row 3: deleting a team with members asks first, Cancel keeps it, Delete removes it"],
  ["aishwarya-2026-12-03-india-code-link.spec.ts", "row 4: the Statutes India Code link opens the migrated Act, and section sources never use the retired host"],
  ["aishwarya-2026-12-03-court-source.spec.ts", "row 5: a court case's Source document opens that judgment in the viewer, not a court profile"],
  ["aishwarya-2026-12-03-document-delete.spec.ts", "row 6: an admin deletes a wrongly uploaded document after reviewing its dependencies; Roles lists documents:delete"],
] as const;
const novaDec03MobileCases = [
  ["aishwarya-2026-12-03-assistant-composer.spec.ts", "row 1 [mobile]: reopened conversation shows the latest message and a reachable question box on a phone"],
  ["aishwarya-2026-12-03-hearings-past-listing.spec.ts", "row 2 [mobile]: one Past listing date section, each matter once on a phone"],
  ["aishwarya-2026-12-03-team-delete-confirm.spec.ts", "row 3 [mobile]: the team delete confirmation works on a phone"],
  ["aishwarya-2026-12-03-india-code-link.spec.ts", "row 4 [mobile]: the India Code link and section sources work on a phone"],
  ["aishwarya-2026-12-03-court-source.spec.ts", "row 5 [mobile]: the judgment opens readably on a phone without sideways scroll"],
  ["aishwarya-2026-12-03-document-delete.spec.ts", "row 6 [mobile]: document delete and the Roles permission work on a phone"],
] as const;
const novaDec03Cases = [
  ...novaDec03DesktopCases.map(([file, title]) => ["app-chromium", [file, title]] as const),
  ...novaDec03MobileCases.map(([file, title]) => ["app-mobile", [file, title]] as const),
] as const;
const novaDec03Keys = new Set(novaDec03Cases.map(([project, titles]) => JSON.stringify([project, titles])));
const isNovaDec03 = (row: Case) => row.file.startsWith("aishwarya-2026-12-03-");
// UX rework Phase 1 (4 Dec 2026): loopback proof for the hearing-day and
// calendar-sync defects. Three desktop cases and one phone case, all local-only.
const uxDec04File = "ux-rework-2026-12-04-hearings.spec.ts";
const uxDec04Cases = [
  ["app-chromium", "UX-P1 [local-only] a hearing entered with only a date shows no time of day, and a recorded time is shown as recorded"],
  ["app-chromium", "UX-P1 [local-only] a Google Calendar record shows under Google Calendar in words, never under Sync to Outlook"],
  ["app-chromium", "UX-P1 [local-only] Sync to Outlook works while Outlook is connected and is replaced by Connect once it is disconnected"],
  ["app-mobile", "UX-P1 [mobile] [local-only] the hearing day and the calendar line fit a phone without sideways scroll"],
] as const;
const uxDec04Keys = new Set(uxDec04Cases.map(([project, title]) => JSON.stringify([project, [uxDec04File, title]])));
const isUxDec04 = (row: Case) => row.file === uxDec04File;
// UX rework Phase 2 (5 Dec 2026): loopback proof for the regrouped sidebar, the
// landing page and the search box. Five desktop cases and one phone case, all local-only.
const uxDec05File = "ux-rework-2026-12-05-navigation.spec.ts";
const uxDec05Cases = [
  ["app-chromium", "[local-only] the sidebar shows the daily links and keeps every other page one group away"],
  ["app-chromium", "[local-only] a group opened for the current page closes again on leaving, unless the person opened it"],
  ["app-chromium", "[local-only] the landing page leads with the work waiting and the user menu holds the personal pages"],
  ["app-chromium", "[local-only] the search box finds a page, a matter and a client, and Enter still opens Research"],
  ["app-chromium", "[local-only] the search box never shows a matter the person is walled from"],
  ["app-mobile", "[mobile][local-only] the phone drawer shows the daily links, opens a group, and search fits the screen"],
] as const;
const uxDec05Keys = new Set(uxDec05Cases.map(([project, title]) => JSON.stringify([project, [uxDec05File, title]])));
const isUxDec05 = (row: Case) => row.file === uxDec05File;
// UX rework: Phase 3 (5 Dec 2026): matter tabs, overview order and the phone header. All local-only.
const uxDec05bFile = "ux-rework-2026-12-05-matter.spec.ts";
const uxDec05bCases = [
  ["app-chromium", "[local-only] a matter shows six tabs and More on one row at 1024 px, and the rest are one click away"],
  ["app-chromium", "[local-only] every earlier matter tab address still opens its page and marks its tab"],
  ["app-chromium", "[local-only] the overview and the Hearings tab put the working cards first"],
  ["app-mobile", "[mobile][local-only] on a phone the matter facts are one compact card and no tab is off screen"],
] as const;
const uxDec05bKeys = new Set(uxDec05bCases.map(([project, title]) => JSON.stringify([project, [uxDec05bFile, title]])));
const isUxDec05b = (row: Case) => row.file === uxDec05bFile;
// UX rework: Phase 4 (5 Dec 2026): the short New matter form, the Cause list on arrival, tax rates as percentages and the one-click assistant start. All local-only.
const uxDec05cFile = "ux-rework-2026-12-05-forms.spec.ts";
const uxDec05cCases = [
  ["app-chromium", "[local-only] New matter is created from the short form, and the optional fields under More details are saved"],
  ["app-chromium", "[local-only] the Cause list opens with tomorrow's list already shown"],
  ["app-chromium", "[local-only] Admin matter billing takes tax rates as percentages and stores them unchanged"],
  ["app-chromium", "[local-only] Ask Workspace starts over the whole workspace in one click"],
  ["app-mobile", "[mobile][local-only] New matter on a phone: the short form fits and More details opens in place"],
] as const;
const uxDec05cKeys = new Set(uxDec05cCases.map(([project, title]) => JSON.stringify([project, [uxDec05cFile, title]])));
const isUxDec05c = (row: Case) => row.file === uxDec05cFile;
// UX rework: Phases 5 and 6 (5 Dec 2026): first steps on an empty workspace, sign-in wording and accessibility of the changed surfaces. All local-only.
const uxDec05dFile = "ux-rework-2026-12-05-first-run.spec.ts";
const uxDec05dCases = [
  ["app-chromium", "[local-only] a new workspace lands on three first steps and reaches its first matter in one click"],
  ["app-chromium", "[local-only] sign-in asks for the work email first and for a workspace address, in plain words"],
  ["app-chromium", "[local-only] the surfaces this rework changed have no serious accessibility violation, with their menus open"],
  ["app-mobile", "[mobile][local-only] on a phone the first steps, the drawer and a matter have no serious accessibility violation"],
] as const;
const uxDec05dKeys = new Set(uxDec05dCases.map(([project, title]) => JSON.stringify([project, [uxDec05dFile, title]])));
const isUxDec05d = (row: Case) => row.file === uxDec05dFile;
// UX rework: the owner-approved follow-ups: a wall also hides the client, Earlier conversations, the Filters button, the New matter search action, Matter actions, and the Admin pages All local-only.
const uxDec05eFile = "ux-rework-2026-12-05-followups.spec.ts";
const uxDec05eCases = [
  ["app-chromium", "[local-only] an ethical wall also keeps the client from the walled colleague, on Clients, in search and by address"],
  ["app-chromium", "[local-only] Ask Workspace keeps a cleared conversation under Earlier conversations, and it opens to read only"],
  ["app-chromium", "[local-only] on a tablet the Matters and Notices filters open from a Filters button, and a laptop is unchanged"],
  ["app-chromium", "[local-only] the search box offers New matter and opens the form, also from the Matters page itself"],
  ["app-chromium", "[local-only] Dispose matter and Reopen matter are in Matter actions on every matter page, not on the summary card"],
  ["app-chromium", "[local-only] Admin opens on people, roles and teams, and audit export, storage and readiness have pages of their own"],
  ["app-chromium", "[local-only] a page opened by a link is on screen only once its title has arrived, and its head is never shown in part"],
  ["app-mobile", "[mobile][local-only] on a phone the matter list comes first and Filters opens above it"],
] as const;
const uxDec05eKeys = new Set(uxDec05eCases.map(([project, title]) => JSON.stringify([project, [uxDec05eFile, title]])));
const isUxDec05e = (row: Case) => row.file === uxDec05eFile;
// UX rework follow-up (5 Dec 2026): the text contrast of every kind of notice (toast) and its keyboard focus outline. Local-only.
const uxDec05fFile = "ux-rework-2026-12-05-toast-contrast.spec.ts";
const uxDec05fCases = [
  ["app-chromium", "[local-only] every kind of notice keeps its text at 4.5:1 or better, the coloured kinds on house colours"],
  ["app-chromium", "[local-only] a notice, its close button and its action button show the house focus outline from the keyboard"],
] as const;
const uxDec05fKeys = new Set(uxDec05fCases.map(([project, title]) => JSON.stringify([project, [uxDec05fFile, title]])));
const isUxDec05f = (row: Case) => row.file === uxDec05fFile;
// UX rework: the closing items: notices in search and the New notice action, the Filters button on Hearings and Intake, one-button empty states, and the latest-documents card All local-only.
const uxDec06File = "ux-rework-2026-12-06-closing.spec.ts";
const uxDec06Cases = [
  ["app-chromium", "[local-only] the search box finds a notice and opens the Notices page on it, and offers New notice"],
  ["app-chromium", "[local-only] on a tablet the Hearings date filter and the Intake tiles open from a Filters button"],
  ["app-chromium", "[local-only] an empty page says what appears there and gives one button to add the first one"],
  ["app-chromium", "[local-only] the matter Overview shows the three latest documents and opens one"],
  ["app-mobile", "[mobile][local-only] on a phone the Hearings and Intake filters are behind Filters and nothing runs off the screen"],
] as const;
const uxDec06Keys = new Set(uxDec06Cases.map(([project, title]) => JSON.stringify([project, [uxDec06File, title]])));
const isUxDec06 = (row: Case) => row.file === uxDec06File;
// Bugs (6) workbook + Outside Counsel, Team Management & Shepard's Citation Rules (10 Dec 2026).
const bugs6Dec10CoreFile = "bugs6-2026-12-10-core-workflows.spec.ts";
const bugs6Dec10ModulesFile = "bugs6-2026-12-10-research-drafting-contracts-admin.spec.ts";
const bugs6Dec10OcTeamsFile = "bugs6-2026-12-10-oc-and-teams.spec.ts";
const bugs6Dec10Files = new Set([bugs6Dec10CoreFile, bugs6Dec10ModulesFile, bugs6Dec10OcTeamsFile]);
const bugs6Dec10Cases = [
  ["app-chromium", bugs6Dec10CoreFile, "Cause list court filters, merged court-item edit, employee dropdown, and DD-MM-YYYY preview"],
  ["app-chromium", bugs6Dec10CoreFile, "Matters portfolio 47 tags dropdown, removed bulk-tag bar, New matter validation, multi-select tags, and Edit-only tag management"],
  ["app-chromium", bugs6Dec10CoreFile, "Bulk upload and bulk update templates include Tags column and auto-conflict hold workflow"],
  ["app-chromium", bugs6Dec10CoreFile, "Clients KYC Verification required default, unverified client linking, and Add/Edit Client validation"],
  ["app-chromium", bugs6Dec10CoreFile, "Portfolio independent 5-row hidden scrollbars and clickable summary cards with idle over 30d filter"],
  ["app-chromium", bugs6Dec10CoreFile, "Matter overview Last Court Order source, centered Run check, Upcoming/Completed hearing split, Edit/Complete hearing, Provenance, Reminders, Court order validation, Proceeding Intelligence, Save Note toast, and Compliance Review sync"],
  ["app-chromium", bugs6Dec10CoreFile, "Tasks Edit/Delete/Reassign and Notices parity, 3-row hidden scroll, and Manage notice and links edit modal"],
  ["app-chromium", bugs6Dec10CoreFile, "Documents mandatory upload fields, File Q&A full-width without chunk/score badges, AI Recommendations active state, Strategy title validation, and Communications descending order, Edit/Delete, and Compose attachment and email validation"],
  ["app-mobile", bugs6Dec10CoreFile, "Hearings dashboard hidden scroll, clean labels, and DD-MM-YYYY dates [mobile]"],
  ["app-chromium", bugs6Dec10ModulesFile, "Contracts validation, no internal model names, Playbook rules severity sort, Edit, and Clause Type select, Obligation priority and Edit, Term Suggestion full Edit, and Clauses hidden scroll"],
  ["app-chromium", bugs6Dec10ModulesFile, "Courts details performance and judges search, Case Tracking without Court Support Matrix, Ask Workspace search and hidden scroll without model names, and Global Search direct module navigation"],
  ["app-chromium", bugs6Dec10ModulesFile, "Billing profile validation, individual rate rules CRUD, Usage Report 7-row hidden scrollbars, no Public Pricing button, Inbound Email alias management, and Workspace registration Email OTP step"],
  ["app-chromium", bugs6Dec10ModulesFile, "Drafting dynamic template prefill and validation, Compare Revision internal scroll, Pre-filing Checklist save persistence, High Court profile filtering and regeneration, Predictive Intelligence Regenerate and Matter Risk Context, and Knowledge Graph visual SVG canvas"],
  ["app-mobile", bugs6Dec10ModulesFile, "Legal Research Back to matter, full-width Answer layout, clickable Source replacing Blocked, 18-language selector, Employment termination accuracy, and Shepard citation colour signals [mobile]"],
  ["app-chromium", bugs6Dec10OcTeamsFile, "Outside Counsel Enhancement multi-task portal invite, permission guard, OC portal multi-file upload, single-use replace, Submit for Review, Matter Documents label, Request Changes v2, Approve, and exact task dashboard counts"],
  ["app-chromium", bugs6Dec10OcTeamsFile, "Outside Counsel Invoice Pending Claims to Issue, Approved Spend, Partial and Final Payments, Reject/Void/Revise, and Draft Invoice Edit lock after issuance"],
  ["app-chromium", bugs6Dec10OcTeamsFile, "Team Management delegated Team Leader member controls, privilege boundaries, automatic matter access inheritance, and safe removal preserving direct/other-team access"],
  ["app-mobile", bugs6Dec10OcTeamsFile, "Outside Counsel Active Counsel dashboard, profile detail & edit, field validation, and Active/Archive status toggle [mobile]"],
  ["app-mobile", bugs6Dec10OcTeamsFile, "Team Management Create Team Name/Slug/Duplicate validations, Team Details 6 tabs, Bulk Assign Matters, MatterTeamPicker immediate update without refresh, and Employee directory teams view [mobile]"],
] as const;
const bugs6Dec10Keys = new Set(bugs6Dec10Cases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const isBugs6Dec10 = (row: Case) => bugs6Dec10Files.has(row.file);
const bugs7Dec13TrademarkFile = "bugs7-2026-12-13-trademark-and-portfolio.spec.ts";
const bugs7Dec13PatentsFile = "bugs7-2026-12-13-patents.spec.ts";
const bugs7Dec13Files = new Set([bugs7Dec13TrademarkFile, bugs7Dec13PatentsFile]);
const bugs7Dec13Cases = [
  ["app-chromium", bugs7Dec13PatentsFile, "Patent disclosure validation and duplicate refusal, empty application source guidance, document and taxonomy alias validation, and uploaded source version availability"],
  ["app-chromium", bugs7Dec13PatentsFile, "Patent application field and duplicate identifier validation, party fact validation, and lifecycle preview validation"],
  ["app-chromium", bugs7Dec13TrademarkFile, "Sidebar brand mark stays in app, Nice class picker scrolls cleanly, trademark identifier validation and duplicate override work, and portfolio search filters dockets"],
  ["app-chromium", bugs7Dec13TrademarkFile, "IP document upload validation, bulk classification preview, filing record document dropdown and transaction corrections, and lifecycle validation"],
  ["app-chromium", bugs7Dec13TrademarkFile, "Matter evidence unlinked rejection, physical hearing link hiding, compact calendar versions, title obligation and cost validation, incident switching, and access grant editing"],
  ["app-chromium", bugs7Dec13TrademarkFile, "Portfolio renewal date ordering validation, automatic export download, and separate XLSX and CSV portfolio imports"],
] as const;
const bugs7Dec13Keys = new Set(bugs7Dec13Cases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const isBugs7Dec13 = (row: Case) => bugs7Dec13Files.has(row.file);
const bugsRamDec14File = "bugsram-2026-12-14.spec.ts";
const bugsRamDec14Files = new Set([bugsRamDec14File]);
const bugsRamDec14Cases = [
  ["app-chromium", bugsRamDec14File, "Draft court profile High Court and Supreme Court filtering and dynamic drafting auto-population across templates"],
  ["app-chromium", bugsRamDec14File, "Client Add and Edit field validation and Create Matter field validation including international postal codes"],
  ["app-chromium", bugsRamDec14File, "Direct Outside Counsel work-product document classification, Court details and Context Explorer consistency, and Smart Sentence case UI labels"],
] as const;
const bugsRamDec14Keys = new Set(bugsRamDec14Cases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const isBugsRamDec14 = (row: Case) => bugsRamDec14Files.has(row.file);
const bugs8Dec14CoreFile = "bugs8-2026-12-14-core-and-dates.spec.ts";
const bugs8Dec14DraftingFile = "bugs8-2026-12-14-drafting-research-and-legacy.spec.ts";
const bugs8Dec14Files = new Set([bugs8Dec14CoreFile, bugs8Dec14DraftingFile]);
const bugs8Dec14Cases = [
  ["app-chromium", bugs8Dec14CoreFile, "Recently opened matters reorder on open and global DD-MM-YYYY dates validate and round-trip without reversal"],
  ["app-chromium", bugs8Dec14CoreFile, "Task past due date rejection, automated overdue Admin escalation, and read-only completed hearings"],
  ["app-chromium", bugs8Dec14CoreFile, "Mailbox attachment controls, Drive read-only preview, New workspace validation, tenant playbook scope, predictive signals, and team creation and deletion"],
  ["app-chromium", bugs8Dec14DraftingFile, "Drafting prefill and semantic validation for Affidavit and Civil Suit in Solo Mode and Start Drafting"],
  ["app-chromium", bugs8Dec14DraftingFile, "Multilingual authority search across modes with DD-MM-YYYY dates, latency bounds, and Intelligent Review completion"],
  ["app-chromium", bugs8Dec14DraftingFile, "Ask Workspace sticky composer, single Past listing date section, India Code links, court authority links, and document deletion RBAC"],
] as const;
const bugs8Dec14Keys = new Set(bugs8Dec14Cases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const isBugs8Dec14 = (row: Case) => bugs8Dec14Files.has(row.file);
const calendarEnhDec15File = "calendar-enhancement-2026-12-15.spec.ts";
const calendarEnhDec15Files = new Set([calendarEnhDec15File]);
const calendarEnhDec15Cases = [
  ["app-chromium", calendarEnhDec15File, "Calendar Agenda view, time slots, filters, quick views, event side panel updates, and history"],
  ["app-chromium", calendarEnhDec15File, "Calendar mobile responsive layout across Agenda, time-slotted Day, filters, side panel, and Year view"],
] as const;
const calendarEnhDec15Keys = new Set(calendarEnhDec15Cases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const isCalendarEnhDec15 = (row: Case) => calendarEnhDec15Files.has(row.file);
const aishwaryaDec15File = "aishwarya-2026-12-15-bugs.spec.ts";
const aishwaryaDec15Files = new Set([aishwaryaDec15File]);
const aishwaryaDec15Cases = [
  ["app-chromium", aishwaryaDec15File, "IP terminal docket preservation, read-only lifecycle history, evidence scrollbar, proceedings validation, import templates, and portfolio exports cleanup"],
  ["app-chromium", aishwaryaDec15File, "Find Authorities Context validation, Citation, Party, Court title hygiene, Act and Section mode, deduplication, and OCR artifact notices"],
  ["app-chromium", aishwaryaDec15File, "Draft body client-name auto-replacement, Matter List compact claims, Shared Teams layout alignment, Smart Sentence case, and mobile responsiveness"],
] as const;
const aishwaryaDec15Keys = new Set(aishwaryaDec15Cases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const isAishwaryaDec15 = (row: Case) => aishwaryaDec15Files.has(row.file);
const aishwaryaDec16File = "aishwarya-2026-12-16-bugs.spec.ts";
const aishwaryaDec16Files = new Set([aishwaryaDec16File]);
const aishwaryaDec16Cases = [
  ["app-chromium", aishwaryaDec16File, "Find Authorities Indic OCR hygiene, back-navigation filter retention, citation accuracy, party hygiene, court captions, and statute language filters"],
  ["app-chromium", aishwaryaDec16File, "Matters Active and Disposed tabs, Mailbox newest-first ordering and attachment preview/download, and case tracking sync"],
  ["app-chromium", aishwaryaDec16File, "Draft body multi-entity synchronization across templates and revisions with mobile responsiveness"],
] as const;
const aishwaryaDec16Keys = new Set(aishwaryaDec16Cases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const isAishwaryaDec16 = (row: Case) => aishwaryaDec16Files.has(row.file);
const aishwaryaDec17File = "aishwarya-2026-12-17-bugs.spec.ts";
const aishwaryaDec17Files = new Set([aishwaryaDec17File]);
const aishwaryaDec17Cases = [
  ["app-chromium", aishwaryaDec17File, "Find Authorities Indic OCR quality notices, number-only partial case-number classification, and High Court caption resolution"],
  ["app-chromium", aishwaryaDec17File, "Employee directory Add, Edit, and CSV/XLSX bulk import field-wise validation with Custom Roles parity"],
  ["app-chromium", aishwaryaDec17File, "Trademark Portfolio search clear reset, Matter Conflict Check five-record hidden scrollbar, and Smart Sentence case consistency on desktop and mobile"],
] as const;
const aishwaryaDec17Keys = new Set(aishwaryaDec17Cases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const isAishwaryaDec17 = (row: Case) => aishwaryaDec17Files.has(row.file);
const aishwaryaDec21File = "aishwarya-2026-12-21-bugs.spec.ts";
const aishwaryaDec21Files = new Set([aishwaryaDec21File]);
const aishwaryaDec21Cases = [
  ["app-chromium", aishwaryaDec21File, "Hybrid Legal Mode assistant workspace grounding, automatic client invoice email history, and manual scratch draft creation"],
  ["app-chromium", aishwaryaDec21File, "Cause List separate court and item columns with persisted hearing notes PDF, eCourts matter auto-fetch fields, and hearing video conferencing links"],
  ["app-chromium", aishwaryaDec21File, "Conflict Check button alignment, Matter Court link same-tab navigation, Custom Court-Wise Cards, Workspace Active Alerts, and cross-India related matters search on desktop and mobile"],
] as const;
const aishwaryaDec21Keys = new Set(aishwaryaDec21Cases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const isAishwaryaDec21 = (row: Case) => aishwaryaDec21Files.has(row.file);
const aishwaryaDec22File = "aishwarya-2026-12-22-bugs.spec.ts";
const aishwaryaDec22Files = new Set([aishwaryaDec22File]);
const aishwaryaDec22Cases = [
  ["app-chromium", aishwaryaDec22File, "Cause List Action header and dedicated Notes column PDF, Official Cause List sync, collapsible More sidebar accordions, Bulk Upload Status alignment, and Workflows inline validation"],
  ["app-chromium", aishwaryaDec22File, "Related Matters cascading court search and deduplicated import, Active Alerts Centre filters and actions, courtroom VC link resolution, and Case Tracking bulk order import"],
  ["app-chromium", aishwaryaDec22File, "Outside Counsel Indian lawyers directory search, Matter Portfolio Report customisable columns with PDF Excel CSV exports, and mobile responsiveness"],
] as const;
const aishwaryaDec22Keys = new Set(aishwaryaDec22Cases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const isAishwaryaDec22 = (row: Case) => aishwaryaDec22Files.has(row.file);
const aishwaryaDec23File = "aishwarya-2026-12-23-bugs.spec.ts";
const aishwaryaDec23Files = new Set([aishwaryaDec23File]);
const aishwaryaDec23Cases = [
  ["app-chromium", aishwaryaDec23File, "Outside Counsel honest directory emails, Cause List court and item persistence with long note expansion, and Official Cause List clean default court"],
  ["app-chromium", aishwaryaDec23File, "Workspace Active Alerts pagination and authenticated order source viewer, Related Matters strict input validation, and Matter Portfolio Report clean PDF header"],
  ["app-chromium", aishwaryaDec23File, "Scratch Draft and Approved Clause text validation, Notices listing balanced layout, and Vaults validation duplicate guard RBAC deletion and source verification layout"],
] as const;
const aishwaryaDec23Keys = new Set(aishwaryaDec23Cases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const isAishwaryaDec23 = (row: Case) => aishwaryaDec23Files.has(row.file);
const aishwaryaDec24File = "aishwarya-2026-12-24-bugs.spec.ts";
const aishwaryaDec24Files = new Set([aishwaryaDec24File]);
const aishwaryaDec24Cases = [
  ["app-chromium", aishwaryaDec24File, "Cause List dynamic Notes expansion on multi-warning rows, global Title Case table headers, Title Case sidebar headers, and single User guide navigation"],
  ["app-chromium", aishwaryaDec24File, "IP Client Portal strict Client Name validation and Madrid Portfolio Intake full field-level validation"],
] as const;
const aishwaryaDec24Keys = new Set(aishwaryaDec24Cases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const isAishwaryaDec24 = (row: Case) => aishwaryaDec24Files.has(row.file);
const asyncAiJobsDec26File = "async-ai-jobs-timeout-resilience.spec.ts";
const asyncAiJobsDec26Files = new Set([asyncAiJobsDec26File]);
const asyncAiJobsDec26Cases = [
  ["app-chromium", asyncAiJobsDec26File, "Forum and Strategy async recommendations return 202 immediately, survive page reload, and accurately classify timeouts without grounding mislabeling"],
  ["app-chromium", asyncAiJobsDec26File, "Draft generation and Opposing Brief Analysis async endpoints enqueue immediately and track durable job status"],
] as const;
const asyncAiJobsDec26Keys = new Set(asyncAiJobsDec26Cases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const isAsyncAiJobsDec26 = (row: Case) => asyncAiJobsDec26Files.has(row.file);
const dec28File = "dec28-2026-bugs-and-enhancements.spec.ts";
const dec28Files = new Set([dec28File]);
const dec28Cases = [
  ["app-chromium", dec28File, "Matter overview hover tooltips, clickable open tasks, and tasks assignee filter"],
  ["app-chromium", dec28File, "Ask Workspace User Guide help mode and persistent session attachments across turns and reload"],
  ["app-chromium", dec28File, "Research Auto Polish reviews before applying and preserves citations"],
  ["app-chromium", dec28File, "Contracts terminated auto-archive, Archived tab, History tab, and Restore"],
  ["app-chromium", dec28File, "Draft inline title editing and Finalize court-rules confirmation dialog"],
  ["app-chromium", dec28File, "Case Tracking independent search criteria and non-blocking CNR hint"],
  ["app-chromium", dec28File, "Notices delivery mode guidance and audited Send via email preview workflow"],
] as const;
const dec28Keys = new Set(dec28Cases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const isDec28 = (row: Case) => dec28Files.has(row.file);
const alertsDec29File = "alerts-action-links-wallet-2026-12-29.spec.ts";
const alertsDec29Files = new Set([alertsDec29File]);
const alertsDec29Cases = [
  ["app-chromium", alertsDec29File, "Notification bell navigates directly to action-linked task alerts, marks read, and preserves deep links through sign-in"],
  ["app-chromium", alertsDec29File, "Prepaid wallet passbook renders billing ledger cleanly with INR precision"],
] as const;
const alertsDec29Keys = new Set(alertsDec29Cases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const isAlertsDec29 = (row: Case) => alertsDec29Files.has(row.file);
const dec29BugsFile = "dec29-2026-bugs-and-enhancements.spec.ts";
const dec29BugsFiles = new Set([dec29BugsFile]);
const dec29BugsCases = [
  ["app-chromium", dec29BugsFile, "User Guide renders ordered steps without JSX artifacts and syncs trailing-slash mode query"],
  ["app-chromium", dec29BugsFile, "Court monitoring pin cards page creates displays counts drills down and removes cards"],
  ["app-chromium", dec29BugsFile, "Case Tracking accepts partial court and state search and exposes Find matching case on incomplete bookmarks"],
  ["app-chromium", dec29BugsFile, "Ask Workspace keeps explicit matter scope across multi-turn follow-up queries and tracks async insights jobs"],
] as const;
const dec29BugsKeys = new Set(dec29BugsCases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const isDec29Bugs = (row: Case) => dec29BugsFiles.has(row.file);
const dec30BugsFile = "dec30-2026-bugs-and-enhancements.spec.ts";
const dec30BugsFiles = new Set([dec30BugsFile]);
const dec30BugsCases = [
  ["app-chromium", dec30BugsFile, "Ask Workspace retains matter document grounding across multi-turn natural follow-ups without unavailable errors"],
  ["app-chromium", dec30BugsFile, "IP docket in-app alerts render newest first with formatted DD-MM-YYYY dates and unverified source badges"],
  ["app-chromium", dec30BugsFile, "Matters menu exposes Bulk upload, Bulk update, and Litigant lookup flows cleanly"],
] as const;
const dec30BugsKeys = new Set(dec30BugsCases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const isDec30Bugs = (row: Case) => dec30BugsFiles.has(row.file);
const dec31BugsFile = "dec31-2026-bugs-and-enhancements.spec.ts";
const dec31BugsFiles = new Set([dec31BugsFile]);
const dec31BugsCases = [
  ["app-chromium", dec31BugsFile, "IP top navigation exposes secondary IP modules via More IP dropdown across desktop and phone viewports"],
  ["app-chromium", dec31BugsFile, "DateInput retains DD-MM-YYYY separators during manual typing and New Matter eCourts lookup populates blank fields"],
  ["app-chromium", dec31BugsFile, "Cause List preview and PDF export populate matched court, judge, and item numbers and contracts AI endpoints succeed"],
] as const;
const dec31BugsKeys = new Set(dec31BugsCases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const isDec31Bugs = (row: Case) => dec31BugsFiles.has(row.file);
const jan01TourFile = "platform-tour-2027-01-01.spec.ts";
const jan01TourFiles = new Set([jan01TourFile]);
const jan01TourCases = [
  ["app-chromium", jan01TourFile, "pricing Talk to sales and homepage Request a demo scroll cleanly and hand focus to the form even when the hash is already active"],
  ["app-chromium", jan01TourFile, "Interactive platform tour pops up on first login, traverses screens, persists completion, and relaunches from topbar, user menu, and guide"],
] as const;
const jan01TourKeys = new Set(jan01TourCases.map(([project, file, title]) => JSON.stringify([project, [file, title]])));
const isJan01Tour = (row: Case) => jan01TourFiles.has(row.file);
const batch5BugsFile = "ram-2026-11-11-bugs.spec.ts";
const batch5BugsProofCases = [
  ["BUG-003 communications resolved preview and missing-value guard desktop", "preview-no-paid-guard"],
  ["[mobile] BUG-003 communications resolved preview and missing-value guard phone", "preview-no-paid-guard"],
  ["B5-013/014 assistant factual citation, legal abstention and research mode navigation desktop", "assistant-research-no-paid-guard"],
  ["[mobile] B5-013/014 assistant factual citation, legal abstention and research mode navigation phone", "assistant-research-no-paid-guard"],
] as const;

function expectBatch5BugsProofs(rows: Case[]) {
  const actual = rows.filter(row => row.file === batch5BugsFile).map(row => JSON.stringify([
    row.project.endsWith("mobile") ? "mobile" : "desktop", row.file, row.titles,
    [...new Set((row.annotations ?? []).filter(item => item.type === "caseops-b5-proof")
      .map(item => item.description))].sort(),
  ])).sort();
  const expected = batch5BugsProofCases.map(([title, scope]) => JSON.stringify([
    title.startsWith("[mobile]") ? "mobile" : "desktop", batch5BugsFile,
    [batch5BugsFile, title], [scope],
  ])).sort();
  expect(actual).toEqual(expected);
}

function flattenApp(suites: NativeSuite[], retries: Record<string, number>, parents: string[] = []): Case[] {
  return suites.flatMap(suite => {
    const titles = [...parents, suite.title];
    return [
      ...(suite.specs ?? []).flatMap(spec => spec.tests.map((test, ordinal) => ({
        id: `${spec.id}:${test.projectId}:${ordinal}`, file: spec.file.replaceAll("\\", "/"),
        titles: [...titles, spec.title], project: test.projectName,
        repeat: test.repeatEachIndex ?? 0, retries: test.retries ?? retries[test.projectId], results: test.results,
        annotations: test.annotations ?? [], expectedStatus: test.expectedStatus,
      }))),
      ...flattenApp(suite.suites ?? [], retries, titles),
    ];
  });
}

function hasEagerSchemaModule(stderr: string): boolean {
  return stderr.split("\n").some(line => {
    if (!line.startsWith("MODULE ") || (!line.includes(': load "') && !line.includes(": load '"))) return false;
    // Collapse each separator run once; avoid overlapping path quantifiers
    // while retaining both native Windows and POSIX diagnostic formats.
    const normalized = line.replaceAll("\\", "/").replace(/\/+/g, "/").toLowerCase();
    return normalized.includes("/node_modules/zod/") || normalized.includes('/node_modules/zod"')
      || normalized.includes("/node_modules/zod'");
  });
}

type AppMetadataRetainer = (project: keyof typeof appSourceProjects | undefined,
  result: ReturnType<MetadataConstructor>, elapsedMs: number, nativeConstructor: boolean) => void;
const retainAppMetadata: AppMetadataRetainer = (project, result, elapsedMs, nativeConstructor) => {
  const parent = path.join(root, "test-results/frontend-scheduling");
  mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(path.join(parent, "app-metadata-"));
  const error = result.error as NodeJS.ErrnoException | undefined;
  writeFileSync(path.join(directory, "transport.json"), JSON.stringify({
    kind: nativeConstructor ? "actual-app-metadata-native-constructor" : "controlled-app-metadata-constructor",
    nativeConstructor, project: project ?? "all",
    constructorBudgetMs: 15_000, elapsedMs, status: result.status,
    error: error ? { name: error.name, message: error.message, code: error.code } : null,
    stdout: result.stdout, stderr: result.stderr,
  }), { flag: "wx", mode: 0o600 });
};

function collectAppProject(project?: keyof typeof appSourceProjects, execute: MetadataConstructor = spawnSync,
  retain: AppMetadataRetainer = retainAppMetadata): Case[] {
  // The retained774-case baseline is checked apart from the old eight plus two B5 additions.
  // Keep the15s constructor/20s hooks and units. The
  // established production collector above keeps its literal8s bound unchanged.
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test" };
  for (const key of ["PATH", "Path", "SystemRoot", "WINDIR", "TEMP", "TMP", "HOME", "USERPROFILE"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  Object.assign(env, {
    CI: "1", CASEOPS_EXPECTED_RELEASE_SHA: "a".repeat(40), CASEOPS_RELEASE_SHA: "a".repeat(40),
    CASEOPS_WEB_BASE_URL: "http://127.0.0.1:3100",
    NODE_DEBUG: "module",
    NOTICE_QA_SLUG: "source-inventory-fixture", NOTICE_QA_OWNER_EMAIL: "qa@fixture.invalid",
    NOTICE_QA_OWNER_PASSWORD: "fixture-only-not-used",
  });
  const selected = project ? [`--project=${project}`] : [];
  const started = performance.now();
  const result = execute(process.execPath, [
    path.join(root, "node_modules/@playwright/test/cli.js"), "test",
    "--config=playwright.app.config.ts", "--list", "--reporter=json", ...selected,
  ], { cwd: root, env, encoding: "utf8", timeout: 15_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  const elapsedMs = performance.now() - started;
  let retentionError: unknown;
  try { retain(project, result, elapsedMs, execute === spawnSync); } catch (error) { retentionError = error; }
  // Preserve the original constructor failure as primary if diagnostic storage also fails.
  if (retentionError) console.error("[App metadata] diagnostic persistence failed", retentionError instanceof Error ? retentionError.name : "UnknownError");
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  expect(retentionError, "Native metadata transport diagnostic must be retained").toBeUndefined();
  expect(hasEagerSchemaModule(result.stderr), "App metadata must defer runtime application schemas").toBe(false);
  const native = JSON.parse(result.stdout) as {
    errors: unknown[]; suites: NativeSuite[];
    config: { projects: { id: string; name: string; retries: number; repeatEach: number }[] };
  };
  expect(native.errors).toEqual([]);
  // FullConfig declares both projects even for a single selected native suite.
  expect(native.config.projects.map(row => [row.id, row.name, row.retries, row.repeatEach])).toEqual([
    ["app-chromium", "app-chromium", 0, 1], ["app-mobile", "app-mobile", 0, 1],
  ]);
  const retries = Object.fromEntries(native.config.projects.map(row => [row.id, row.retries]));
  return flattenApp(native.suites, retries); // Never hide an unselected native row.
}

const appIdentity = (row: Case) => [row.id, row.file, row.titles, row.project, row.repeat, row.retries];
function expectAppSelection(actual: Case[], expected: Case[]) {
  expect(actual.map(appIdentity)).toEqual(expected.map(appIdentity));
  expect(actual.every(row => row.results.length === 0 && row.retries === 0 && row.repeat === 0)).toBe(true);
}

function canonicalAppProject(canonical: Case[], project: keyof typeof appSourceProjects): Case[] {
  // Playwright's file collector visits directory entries by localeCompare.
  // Its built-in JSON reporter then merges files from separate projects, which
  // can append a mobile-only file. Reconstruct only canonical source-file order;
  // equal-file rows retain their observed order. Selected output stays untouched.
  return canonical.filter(row => row.project === project).sort((left, right) => {
    const a = left.file.split("/"), b = right.file.split("/");
    for (let index = 0; index < Math.max(a.length, b.length); index++) {
      if (a[index] === undefined) return -1;
      if (b[index] === undefined) return 1;
      const order = a[index].localeCompare(b[index]);
      if (order) return order;
    }
    return 0;
  });
}

// Independent source collection: no production Python registry or config import
// supplies the expected App partition. --list never starts either local stack.
describe("complete independent App CI project inventory", () => {
  let all: Case[];
  let canonical: Case[];
  let batch5: Case[];
  let nov14: Case[];
  let nov15: Case[];
  let motorStatutes: Case[];
  let compactMatter: Case[];
  let nov22: Case[];
  let nov24: Case[];
  let nov25: Case[];
  let nov29: Case[];
  let nov26: Case[];
  let nov27: Case[];
  let nov27Invoice: Case[];
  let nov27Kyc: Case[];
  let dec02: Case[];
  let ramDec02: Case[];
  let novaDec03: Case[];
  let uxDec04: Case[];
  let uxDec05: Case[];
  let uxDec05b: Case[];
  let uxDec05c: Case[];
  let uxDec05d: Case[];
  let uxDec05e: Case[];
  let uxDec05f: Case[];
  let uxDec06: Case[];
  let bugs6Dec10: Case[];
  let bugs7Dec13: Case[];
  let bugsRamDec14: Case[];
  let bugs8Dec14: Case[];
  let calendarEnhDec15: Case[];
  let aishwaryaDec15: Case[];
  let aishwaryaDec16: Case[];
  let aishwaryaDec17: Case[];
  let aishwaryaDec21: Case[];
  let aishwaryaDec22: Case[];
  let aishwaryaDec23: Case[];
  let aishwaryaDec24: Case[];
  let asyncAiJobsDec26: Case[];
  let dec28: Case[];
  let alertsDec29: Case[];
  let dec29Bugs: Case[];
  let dec30Bugs: Case[];
  let dec31Bugs: Case[];
  let jan01Tour: Case[];
  let wholeByDeclaration: Case[];

  beforeAll(() => {
    all = collectAppProject();
    batch5 = all.filter(isBatch5);
    nov14 = all.filter(isNov14);
    nov15 = all.filter(isNov15);
    motorStatutes = all.filter(isMotorStatute);
    compactMatter = all.filter(isCompactMatter);
    nov22 = all.filter(isNov22);
    nov24 = all.filter(isNov24);
    nov25 = all.filter(isNov25);
    nov29 = all.filter(isNov29);
    nov26 = all.filter(isNov26);
    nov27 = all.filter(isNov27);
    nov27Invoice = all.filter(isNov27Invoice);
    nov27Kyc = all.filter(isNov27Kyc);
    dec02 = all.filter(isDec02);
    ramDec02 = all.filter(isRamDec02);
    novaDec03 = all.filter(isNovaDec03);
    uxDec04 = all.filter(isUxDec04);
    uxDec05 = all.filter(isUxDec05);
    uxDec05b = all.filter(isUxDec05b);
    uxDec05c = all.filter(isUxDec05c);
    uxDec05d = all.filter(isUxDec05d);
    uxDec05e = all.filter(isUxDec05e);
    uxDec05f = all.filter(isUxDec05f);
    uxDec06 = all.filter(isUxDec06);
    bugs6Dec10 = all.filter(isBugs6Dec10);
    bugs7Dec13 = all.filter(isBugs7Dec13);
    bugsRamDec14 = all.filter(isBugsRamDec14);
    bugs8Dec14 = all.filter(isBugs8Dec14);
    calendarEnhDec15 = all.filter(isCalendarEnhDec15);
    aishwaryaDec15 = all.filter(isAishwaryaDec15);
    aishwaryaDec16 = all.filter(isAishwaryaDec16);
    aishwaryaDec17 = all.filter(isAishwaryaDec17);
    aishwaryaDec21 = all.filter(isAishwaryaDec21);
    aishwaryaDec22 = all.filter(isAishwaryaDec22);
    aishwaryaDec23 = all.filter(isAishwaryaDec23);
    aishwaryaDec24 = all.filter(isAishwaryaDec24);
    asyncAiJobsDec26 = all.filter(isAsyncAiJobsDec26);
    dec28 = all.filter(isDec28);
    alertsDec29 = all.filter(isAlertsDec29);
    dec29Bugs = all.filter(isDec29Bugs);
    dec30Bugs = all.filter(isDec30Bugs);
    dec31Bugs = all.filter(isDec31Bugs);
    jan01Tour = all.filter(isJan01Tour);
    canonical = all.filter(row => !isBatch5(row) && !isNov14(row) && !isNov15(row)
      && !isMotorStatute(row) && !isCompactMatter(row) && !isNov22(row) && !isNov24(row) && !isNov25(row)
      && !isNov26(row) && !isNov29(row) && !isNov27(row) && !isNov27Invoice(row) && !isNov27Kyc(row)
      && !isDec02(row) && !isRamDec02(row) && !isNovaDec03(row) && !isUxDec04(row) && !isUxDec05(row) && !isUxDec05b(row) && !isUxDec05c(row) && !isUxDec05d(row) && !isUxDec05e(row) && !isUxDec05f(row) && !isUxDec06(row) && !isBugs6Dec10(row) && !isBugs7Dec13(row) && !isBugsRamDec14(row) && !isBugs8Dec14(row) && !isCalendarEnhDec15(row) && !isAishwaryaDec15(row) && !isAishwaryaDec16(row) && !isAishwaryaDec17(row) && !isAishwaryaDec21(row) && !isAishwaryaDec22(row) && !isAishwaryaDec23(row) && !isAishwaryaDec24(row) && !isAsyncAiJobsDec26(row) && !isDec28(row) && !isAlertsDec29(row) && !isDec29Bugs(row) && !isDec30Bugs(row) && !isDec31Bugs(row) && !isJan01Tour(row));
    // Built-in JSON merges shared spec suites across projects. This named
    // projection preserves observed order inside each literal declaration.
    wholeByDeclaration = (Object.keys(appSourceProjects) as (keyof typeof appSourceProjects)[])
      .flatMap(project => canonicalAppProject(canonical, project));
  }, 20_000);

  it("keeps all774 original canonical identities, project order and zero retry/repeat", () => {
    expect(canonical).toHaveLength(774);
    expect(counts(canonical.map(row => row.project))).toEqual(appSourceProjects);
    expect(wholeByDeclaration.map(row => row.project)).toEqual([
      ...Array<string>(719).fill("app-chromium"), ...Array<string>(55).fill("app-mobile"),
    ]);
    expect(new Set(canonical.map(row => row.id)).size).toBe(774);
    expect(canonical.every(row => row.results.length === 0 && row.retries === 0 && row.repeat === 0)).toBe(true);
    expect(canonical.every(row => !path.isAbsolute(row.file) && !row.file.split("/").includes(".."))).toBe(true);
    expect(canonical.filter(row => row.file === "control-crawl-contract.spec.ts")
      .map(row => [row.project, row.titles])).toEqual([
      ["app-chromium", ["control-crawl-contract.spec.ts",
        "control audit follows fieldset, first-legend and option-group disabled states"]],
    ]);
    expect(canonical.filter(row => row.file === "watch-acl-query-states.spec.ts")
      .map(row => [row.project, row.titles])).toEqual([
      ["app-chromium", ["watch-acl-query-states.spec.ts",
        "Watch removes revoked source evidence from the workspace and report after reload"]],
    ]);
  });

  for (const project of Object.keys(appSourceProjects) as (keyof typeof appSourceProjects)[]) {
    const count = appSourceProjects[project];
    it(`collects exactly the ordered canonical ${project} subset without filters`, () => {
      const native = collectAppProject(project);
      expectAppSelection(native, canonicalAppProject(all, project));
      const selected = native.filter(
        row => !isBatch5(row) && !isNov14(row) && !isNov15(row)
          && !isMotorStatute(row) && !isCompactMatter(row) && !isNov22(row) && !isNov24(row) && !isNov25(row)
          && !isNov26(row) && !isNov29(row) && !isNov27(row) && !isNov27Invoice(row) && !isNov27Kyc(row)
          && !isDec02(row) && !isRamDec02(row) && !isNovaDec03(row) && !isUxDec04(row) && !isUxDec05(row) && !isUxDec05b(row) && !isUxDec05c(row) && !isUxDec05d(row) && !isUxDec05e(row) && !isUxDec05f(row) && !isUxDec06(row) && !isBugs6Dec10(row) && !isBugs7Dec13(row) && !isBugsRamDec14(row) && !isBugs8Dec14(row) && !isCalendarEnhDec15(row) && !isAishwaryaDec15(row) && !isAishwaryaDec16(row) && !isAishwaryaDec17(row) && !isAishwaryaDec21(row) && !isAishwaryaDec22(row) && !isAishwaryaDec23(row) && !isAishwaryaDec24(row) && !isAsyncAiJobsDec26(row) && !isDec28(row) && !isAlertsDec29(row) && !isDec29Bugs(row) && !isDec30Bugs(row) && !isDec31Bugs(row) && !isJan01Tour(row),
      );
      expect(selected).toHaveLength(count);
      expectAppSelection(selected, canonicalAppProject(canonical, project));
    }, 20_000);
  }

  it("forms an exact disjoint719+55 ordered union with the original mobile tag boundary", () => {
    const chromium = canonicalAppProject(canonical, "app-chromium");
    const mobile = canonicalAppProject(canonical, "app-mobile");
    expect(chromium.every(row => !row.titles.join(" ").includes("[mobile]"))).toBe(true);
    expect(mobile.every(row => row.titles.join(" ").includes("[mobile]"))).toBe(true);
    expect([...chromium, ...mobile].map(appIdentity)).toEqual(wholeByDeclaration.map(appIdentity));
    expect(new Set(wholeByDeclaration.map(row => row.id))).toEqual(new Set(canonical.map(row => row.id)));
    const desktopIds = new Set(chromium.map(row => row.id));
    expect(mobile.every(row => !desktopIds.has(row.id))).toBe(true);
  });

  it("requires all six Nov14 identities outside the unchanged774 and ten B5 cases", () => {
    expectNov14(nov14);
    expect(canonical.length + batch5.length + nov14.length + nov15.length).toBe(792);
    expect(counts(nov14.map(row => row.project))).toEqual({ "app-chromium": 3, "app-mobile": 3 });
  });

  it("requires both exact Nov15 format journeys outside the unchanged prior cohorts", () => {
    expectNov15(nov15);
    expect(counts(nov15.map(row => row.project))).toEqual({ "app-chromium": 1, "app-mobile": 1 });
    expect(counts([...canonical, ...batch5, ...nov14, ...nov15].map(row => row.project)))
      .toEqual({ "app-chromium": 728, "app-mobile": 64 });
  });

  it("keeps all seven Motor Vehicles source batches and every original App case", () => {
    expect(motorStatutes.map(row => [row.project, row.file, row.titles])).toEqual(
      motorStatuteTitles.map(title => ["app-chromium", motorStatuteFile, [motorStatuteFile, title]]),
    );
    expect(new Set(motorStatutes.map(row => row.id)).size).toBe(7);
    expect(motorStatutes.every(row => row.retries === 0 && row.repeat === 0
      && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts([...canonical, ...batch5, ...nov14, ...nov15, ...motorStatutes].map(row => row.project)))
      .toEqual({ "app-chromium": 735, "app-mobile": 64 });
  });

  it("requires the two populated Matter disclosures in their native projects", () => {
    expect(compactMatter.map(row => JSON.stringify([row.project, row.file, row.titles])).sort()).toEqual([
      JSON.stringify(["app-chromium", "matter-compact-cards.spec.ts", ["matter-compact-cards.spec.ts", "BUG-016 compact Matter cards", "populated counsel and bench disclosures"]]),
      JSON.stringify(["app-mobile", "matter-compact-cards.spec.ts", ["matter-compact-cards.spec.ts", "BUG-016 compact Matter cards", "[mobile] populated counsel and bench disclosures"]]),
    ]);
    expect(new Set(compactMatter.map(row => row.id)).size).toBe(2);
    expect(compactMatter.every(row => row.retries === 0 && row.repeat === 0
      && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    const reviewed = [...canonical, ...batch5, ...nov14, ...nov15, ...motorStatutes, ...compactMatter, ...nov22, ...nov24, ...nov25,
      ...nov26, ...nov29, ...nov27, ...nov27Invoice, ...nov27Kyc, ...dec02, ...ramDec02, ...novaDec03, ...uxDec04, ...uxDec05, ...uxDec05b, ...uxDec05c, ...uxDec05d, ...uxDec05e, ...uxDec05f, ...uxDec06, ...bugs6Dec10, ...bugs7Dec13, ...bugsRamDec14, ...bugs8Dec14, ...calendarEnhDec15, ...aishwaryaDec15, ...aishwaryaDec16, ...aishwaryaDec17, ...aishwaryaDec21, ...aishwaryaDec22, ...aishwaryaDec23, ...aishwaryaDec24, ...asyncAiJobsDec26, ...dec28, ...alertsDec29, ...dec29Bugs, ...dec30Bugs, ...dec31Bugs, ...jan01Tour];
    expect(new Set(reviewed.map(row => row.id))).toEqual(new Set(all.map(row => row.id)));
    expect(new Set(all.map(row => row.id)).size).toBe(all.length);
    expect(counts(reviewed.map(row => row.project))).toEqual({ "app-chromium": 950, "app-mobile": 98 });
  });

  it("requires every exact Nov22 release identity outside the unchanged prior cohorts", () => {
    expect(nov22.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...nov22Keys].sort());
    expect(new Set(nov22.map(row => row.id)).size).toBe(nov22Cases.length);
    expect(nov22.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts([...canonical, ...batch5, ...nov14, ...nov15, ...nov22].map(row => row.project)))
      .toEqual({ "app-chromium": 731, "app-mobile": 65 });
  });

  it("requires every exact Nov24 workbook identity outside the unchanged prior cohorts", () => {
    expect(nov24.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...nov24Keys].sort());
    expect(new Set(nov24.map(row => row.id)).size).toBe(nov24Cases.length);
    expect(nov24.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(nov24.map(row => row.project))).toEqual({ "app-chromium": 11, "app-mobile": 2 });
  });

  it("requires every exact Nov25 workbook identity and Constitution and Income-tax source batch outside the prior cohorts", () => {
    expect(nov25.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...nov25Keys].sort());
    expect(new Set(nov25.map(row => row.id)).size).toBe(nov25Cases.length);
    expect(nov25.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(nov25.map(row => row.project))).toEqual({ "app-chromium": 43, "app-mobile": 3 });
  });

  it("requires every exact Uday Nov29 workbook and High Court directory identity outside the prior cohorts", () => {
    expect(nov29.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...nov29Keys].sort());
    expect(new Set(nov29.map(row => row.id)).size).toBe(nov29Cases.length);
    expect(nov29.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(nov29.map(row => row.project))).toEqual({ "app-chromium": 10, "app-mobile": 3 });
  });

  it("requires every exact Nov26 research answer layout and journey identity outside the prior cohorts", () => {
    expect(nov26.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...nov26Keys].sort());
    expect(new Set(nov26.map(row => row.id)).size).toBe(nov26Cases.length);
    expect(nov26.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(nov26.map(row => row.project))).toEqual({ "app-chromium": 3, "app-mobile": 2 });
  });

  it("requires every exact Nov27 workbook identity outside the prior cohorts", () => {
    expect(nov27.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...nov27Keys].sort());
    expect(new Set(nov27.map(row => row.id)).size).toBe(nov27Cases.length);
    expect(nov27.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(nov27.map(row => row.project))).toEqual({ "app-chromium": 22, "app-mobile": 3 });
  });

  it("requires every exact Nov27 ENH-001 invoice branding identity outside the prior cohorts", () => {
    expect(nov27Invoice.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...nov27InvoiceKeys].sort());
    expect(new Set(nov27Invoice.map(row => row.id)).size).toBe(nov27InvoiceCases.length);
    expect(nov27Invoice.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(nov27Invoice.map(row => row.project))).toEqual({ "app-chromium": 2, "app-mobile": 1 });
  });

  it("requires the exact Nov27 BUG-003 KYC document identity outside the prior cohorts", () => {
    expect(nov27Kyc.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...nov27KycKeys].sort());
    expect(new Set(nov27Kyc.map(row => row.id)).size).toBe(nov27KycCases.length);
    expect(nov27Kyc.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
  });

  it("requires the exact Dec02 Google Play homepage identity outside the prior cohorts", () => {
    expect(dec02.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...dec02Keys].sort());
    expect(new Set(dec02.map(row => row.id)).size).toBe(dec02Cases.length);
    expect(dec02.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(dec02.map(row => row.project))).toEqual({ "app-chromium": 1 });
  });

  it("requires every exact Ram Dec02 workbook identity outside the prior cohorts", () => {
    expect(ramDec02.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...ramDec02Keys].sort());
    expect(new Set(ramDec02.map(row => row.id)).size).toBe(ramDec02Cases.length);
    expect(ramDec02.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(ramDec02.map(row => row.project))).toEqual({ "app-chromium": 6, "app-mobile": 1 });
  });

  it("requires every exact Aishwarya Dec03 workbook identity outside the prior cohorts", () => {
    expect(novaDec03.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...novaDec03Keys].sort());
    expect(new Set(novaDec03.map(row => row.id)).size).toBe(novaDec03Cases.length);
    expect(novaDec03.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(novaDec03.map(row => row.project))).toEqual({ "app-chromium": 6, "app-mobile": 6 });
  });

  it("requires every exact UX rework Dec04 identity outside the prior cohorts", () => {
    expect(uxDec04.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...uxDec04Keys].sort());
    expect(new Set(uxDec04.map(row => row.id)).size).toBe(uxDec04Cases.length);
    expect(uxDec04.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(uxDec04.map(row => row.project))).toEqual({ "app-chromium": 3, "app-mobile": 1 });
  });

  it("requires every exact UX rework Dec05 identity outside the prior cohorts", () => {
    expect(uxDec05.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...uxDec05Keys].sort());
    expect(new Set(uxDec05.map(row => row.id)).size).toBe(uxDec05Cases.length);
    expect(uxDec05.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(uxDec05.map(row => row.project))).toEqual({ "app-chromium": 5, "app-mobile": 1 });
  });

  it("requires every exact UX rework Dec05b identity outside the prior cohorts", () => {
    expect(uxDec05b.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...uxDec05bKeys].sort());
    expect(new Set(uxDec05b.map(row => row.id)).size).toBe(uxDec05bCases.length);
    expect(uxDec05b.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(uxDec05b.map(row => row.project))).toEqual({ "app-chromium": 3, "app-mobile": 1 });
  });

  it("requires every exact UX rework Dec05c identity outside the prior cohorts", () => {
    expect(uxDec05c.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...uxDec05cKeys].sort());
    expect(new Set(uxDec05c.map(row => row.id)).size).toBe(uxDec05cCases.length);
    expect(uxDec05c.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(uxDec05c.map(row => row.project))).toEqual({ "app-chromium": 4, "app-mobile": 1 });
  });

  it("requires every exact UX rework Dec05d identity outside the prior cohorts", () => {
    expect(uxDec05d.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...uxDec05dKeys].sort());
    expect(new Set(uxDec05d.map(row => row.id)).size).toBe(uxDec05dCases.length);
    expect(uxDec05d.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(uxDec05d.map(row => row.project))).toEqual({ "app-chromium": 3, "app-mobile": 1 });
  });

  it("requires every exact UX rework Dec05e identity outside the prior cohorts", () => {
    expect(uxDec05e.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...uxDec05eKeys].sort());
    expect(new Set(uxDec05e.map(row => row.id)).size).toBe(uxDec05eCases.length);
    expect(uxDec05e.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(uxDec05e.map(row => row.project))).toEqual({ "app-chromium": 7, "app-mobile": 1 });
  });

  it("requires every exact UX rework Dec05f identity outside the prior cohorts", () => {
    expect(uxDec05f.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...uxDec05fKeys].sort());
    expect(new Set(uxDec05f.map(row => row.id)).size).toBe(uxDec05fCases.length);
    expect(uxDec05f.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(uxDec05f.map(row => row.project))).toEqual({ "app-chromium": 2 });
  });

  it("requires every exact UX rework Dec06 identity outside the prior cohorts", () => {
    expect(uxDec06.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...uxDec06Keys].sort());
    expect(new Set(uxDec06.map(row => row.id)).size).toBe(uxDec06Cases.length);
    expect(uxDec06.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(uxDec06.map(row => row.project))).toEqual({ "app-chromium": 4, "app-mobile": 1 });
  });

  it("requires every exact Bugs6 Dec10 identity outside the prior cohorts", () => {
    expect(bugs6Dec10.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...bugs6Dec10Keys].sort());
    expect(new Set(bugs6Dec10.map(row => row.id)).size).toBe(bugs6Dec10Cases.length);
    expect(bugs6Dec10.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(bugs6Dec10.map(row => row.project))).toEqual({ "app-chromium": 15, "app-mobile": 4 });
  });

  it("requires every exact Bugs7 Dec13 identity outside the prior cohorts", () => {
    expect(bugs7Dec13.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...bugs7Dec13Keys].sort());
    expect(new Set(bugs7Dec13.map(row => row.id)).size).toBe(bugs7Dec13Cases.length);
    expect(bugs7Dec13.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(bugs7Dec13.map(row => row.project))).toEqual({ "app-chromium": 6 });
  });

  it("requires every exact BugsRam Dec14 identity outside the prior cohorts", () => {
    expect(bugsRamDec14.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...bugsRamDec14Keys].sort());
    expect(new Set(bugsRamDec14.map(row => row.id)).size).toBe(bugsRamDec14Cases.length);
    expect(bugsRamDec14.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(bugsRamDec14.map(row => row.project))).toEqual({ "app-chromium": 3 });
  });

  it("requires every exact Bugs8 Dec14 identity outside the prior cohorts", () => {
    expect(bugs8Dec14.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...bugs8Dec14Keys].sort());
    expect(new Set(bugs8Dec14.map(row => row.id)).size).toBe(bugs8Dec14Cases.length);
    expect(bugs8Dec14.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(bugs8Dec14.map(row => row.project))).toEqual({ "app-chromium": 6 });
  });

  it("requires every exact Calendar Enhancement Dec15 identity outside the prior cohorts", () => {
    expect(calendarEnhDec15.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...calendarEnhDec15Keys].sort());
    expect(new Set(calendarEnhDec15.map(row => row.id)).size).toBe(calendarEnhDec15Cases.length);
    expect(calendarEnhDec15.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(calendarEnhDec15.map(row => row.project))).toEqual({ "app-chromium": 2 });
  });

  it("requires every exact Aishwarya Dec15 identity outside the prior cohorts", () => {
    expect(aishwaryaDec15.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...aishwaryaDec15Keys].sort());
    expect(new Set(aishwaryaDec15.map(row => row.id)).size).toBe(aishwaryaDec15Cases.length);
    expect(aishwaryaDec15.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(aishwaryaDec15.map(row => row.project))).toEqual({ "app-chromium": 3 });
  });

  it("requires every exact Aishwarya Dec16 identity outside the prior cohorts", () => {
    expect(aishwaryaDec16.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...aishwaryaDec16Keys].sort());
    expect(new Set(aishwaryaDec16.map(row => row.id)).size).toBe(aishwaryaDec16Cases.length);
    expect(aishwaryaDec16.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(aishwaryaDec16.map(row => row.project))).toEqual({ "app-chromium": 3 });
  });

  it("requires every exact Aishwarya Dec17 identity outside the prior cohorts", () => {
    expect(aishwaryaDec17.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...aishwaryaDec17Keys].sort());
    expect(new Set(aishwaryaDec17.map(row => row.id)).size).toBe(aishwaryaDec17Cases.length);
    expect(aishwaryaDec17.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(aishwaryaDec17.map(row => row.project))).toEqual({ "app-chromium": 3 });
  });

  it("requires every exact Aishwarya Dec21 identity outside the prior cohorts", () => {
    expect(aishwaryaDec21.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...aishwaryaDec21Keys].sort());
    expect(new Set(aishwaryaDec21.map(row => row.id)).size).toBe(aishwaryaDec21Cases.length);
    expect(aishwaryaDec21.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(aishwaryaDec21.map(row => row.project))).toEqual({ "app-chromium": 3 });
  });

  it("requires every exact Aishwarya Dec22 identity outside the prior cohorts", () => {
    expect(aishwaryaDec22.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...aishwaryaDec22Keys].sort());
    expect(new Set(aishwaryaDec22.map(row => row.id)).size).toBe(aishwaryaDec22Cases.length);
    expect(aishwaryaDec22.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(aishwaryaDec22.map(row => row.project))).toEqual({ "app-chromium": 3 });
  });

  it("requires every exact Aishwarya Dec23 identity outside the prior cohorts", () => {
    expect(aishwaryaDec23.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...aishwaryaDec23Keys].sort());
    expect(new Set(aishwaryaDec23.map(row => row.id)).size).toBe(aishwaryaDec23Cases.length);
    expect(aishwaryaDec23.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(aishwaryaDec23.map(row => row.project))).toEqual({ "app-chromium": 3 });
  });

  it("requires every exact Aishwarya Dec24 identity outside the prior cohorts", () => {
    expect(aishwaryaDec24.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...aishwaryaDec24Keys].sort());
    expect(new Set(aishwaryaDec24.map(row => row.id)).size).toBe(aishwaryaDec24Cases.length);
    expect(aishwaryaDec24.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(aishwaryaDec24.map(row => row.project))).toEqual({ "app-chromium": 2 });
  });

  it("requires every exact AsyncAiJobs Dec26 identity outside the prior cohorts", () => {
    expect(asyncAiJobsDec26.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...asyncAiJobsDec26Keys].sort());
    expect(new Set(asyncAiJobsDec26.map(row => row.id)).size).toBe(asyncAiJobsDec26Cases.length);
    expect(asyncAiJobsDec26.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(asyncAiJobsDec26.map(row => row.project))).toEqual({ "app-chromium": 2 });
  });

  it("requires every exact Dec28 identity outside the prior cohorts", () => {
    expect(dec28.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...dec28Keys].sort());
    expect(new Set(dec28.map(row => row.id)).size).toBe(dec28Cases.length);
    expect(dec28.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(dec28.map(row => row.project))).toEqual({ "app-chromium": 7 });
  });

  it("requires every exact AlertsDec29 identity outside the prior cohorts", () => {
    expect(alertsDec29.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...alertsDec29Keys].sort());
    expect(new Set(alertsDec29.map(row => row.id)).size).toBe(alertsDec29Cases.length);
    expect(alertsDec29.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(alertsDec29.map(row => row.project))).toEqual({ "app-chromium": 2 });
  });

  it("requires every exact Dec29Bugs identity outside the prior cohorts", () => {
    expect(dec29Bugs.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...dec29BugsKeys].sort());
    expect(new Set(dec29Bugs.map(row => row.id)).size).toBe(dec29BugsCases.length);
    expect(dec29Bugs.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(dec29Bugs.map(row => row.project))).toEqual({ "app-chromium": 4 });
  });

  it("requires every exact Dec30Bugs identity outside the prior cohorts", () => {
    expect(dec30Bugs.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...dec30BugsKeys].sort());
    expect(new Set(dec30Bugs.map(row => row.id)).size).toBe(dec30BugsCases.length);
    expect(dec30Bugs.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(dec30Bugs.map(row => row.project))).toEqual({ "app-chromium": 3 });
  });

  it("requires every exact Dec31Bugs identity outside the prior cohorts", () => {
    expect(dec31Bugs.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...dec31BugsKeys].sort());
    expect(new Set(dec31Bugs.map(row => row.id)).size).toBe(dec31BugsCases.length);
    expect(dec31Bugs.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(dec31Bugs.map(row => row.project))).toEqual({ "app-chromium": 3 });
  });

  it("requires every exact Jan01Tour identity outside the prior cohorts", () => {
    expect(jan01Tour.map(row => JSON.stringify([row.project, row.titles])).sort())
      .toEqual([...jan01TourKeys].sort());
    expect(new Set(jan01Tour.map(row => row.id)).size).toBe(jan01TourCases.length);
    expect(jan01Tour.every(row => row.retries === 0 && row.repeat === 0 && row.results.length === 0 && row.expectedStatus === "passed")).toBe(true);
    expect(counts(jan01Tour.map(row => row.project))).toEqual({ "app-chromium": 2 });
  });

  it("reconciles every additive B5 identity with its dedicated exact-production role", () => {
    const present = batch5Files.filter(file => existsSync(path.join(root, "tests/e2e", file)));
    if (present.length === 0) {
      // Configuration-only preparation is not evidence that B5 journeys ran.
      expect(batch5).toEqual([]);
      return;
    }
    expect(present).toEqual(batch5Files);
    expect(batch5).toHaveLength(8 + 2);
    expect(canonical.length + batch5.length).toBe(774 + 8 + 2);
    expect(counts(batch5.map(row => row.project))).toEqual({ "app-chromium": 5, "app-mobile": 5 });
    for (const project of Object.keys(appSourceProjects)) {
      expect(counts(batch5.filter(row => row.project === project).map(row => row.file))).toEqual({
        "ram-2026-11-11-statutes.spec.ts": 1, "ram-2026-11-11-drafting.spec.ts": 1,
        "ram-2026-11-11-contracts.spec.ts": 1, "ram-2026-11-11-bugs.spec.ts": 2,
      });
    }
    expectBatch5BugsProofs(batch5);
    expect(new Set(batch5.map(row => row.id)).size).toBe(batch5.length);
    expect(batch5.every(row => row.results.length === 0 && row.retries === 0 && row.repeat === 0)).toBe(true);
    expect(new Set(batch5.filter(row => row.project === "app-chromium").map(row => row.file))).toEqual(new Set(batch5Files));
    expect(batch5.filter(row => row.file === batch5Files[0] && row.project === "app-mobile").length).toBeGreaterThan(0);
    const dedicated = collectProjects({ "batch5-prod-chromium": 7, "batch5-prod-mobile": 7 });
    expect(counts(dedicated.map(row => row.project))).toEqual({
      "batch5-prod-chromium": 7, "batch5-prod-mobile": 7,
    });
    const production = dedicated.filter(isBatch5);
    expect(production).toHaveLength(8 + 2);
    expectBatch5BugsProofs(production);
    const identity = (row: Case) => JSON.stringify([
      row.file, row.titles, row.project.endsWith("mobile") ? "mobile" : "desktop", row.repeat, row.retries,
    ]);
    expect(production.every(row => isBatch5(row) && row.results.length === 0)).toBe(true);
    expect(production.map(identity).sort()).toEqual(batch5.map(identity).sort());
    expect(production.every(row => row.titles.join(" ").includes("[mobile]") === row.project.endsWith("mobile"))).toBe(true);
  }, 20_000);

});

describe("App metadata constructor and source-order controls", () => {
  it.each([
    ["Windows", 'MODULE 1234: load "C:\\\\owned\\\\node_modules\\\\zod\\\\v4\\\\index.cjs" for module "schema"'],
    ["POSIX", 'MODULE 1234: load "/owned/node_modules/zod/v4/index.cjs" for module "schema"'],
  ])("rejects eager application schemas in native %s metadata without retry", (_platform, stderr) => {
    let calls = 0;
    const execute: MetadataConstructor = (_command, args, options) => {
      calls++;
      expect(args).toContain("--list");
      expect(options.timeout).toBe(15_000);
      expect(options.env?.NODE_DEBUG).toBe("module");
      return { status: 0, stderr, stdout: JSON.stringify({ errors: [], suites: [], config: { projects:
        Object.keys(appSourceProjects).map(name => ({ id: name, name, retries: 0, repeatEach: 1 })),
      } }) };
    };
    expect(() => collectAppProject(undefined, execute)).toThrow("App metadata must defer runtime application schemas");
    expect(calls).toBe(1);
  });

  it("retains successful native module diagnostics without treating stderr as failure", () => {
    let calls = 0;
    const execute: MetadataConstructor = () => {
      calls++;
      return { status: 0, stderr: 'MODULE 1234: load "/owned/node_modules/playwright/lib/common/index.js" for module "runner"',
        stdout: JSON.stringify({ errors: [], suites: [], config: { projects:
          Object.keys(appSourceProjects).map(name => ({ id: name, name, retries: 0, repeatEach: 1 })),
        } }) };
    };
    const rows = collectAppProject(undefined, execute);
    expect(rows).toEqual([]);
    expect(calls).toBe(1);
  });

  it("bounds long native diagnostic paths without overlapping matcher work", () => {
    let calls = 0;
    const execute: MetadataConstructor = () => {
      calls++;
      return { status: 0, stderr: 'MODULE 1234: load "' + "/".repeat(50_000) + 'unrelated.cjs" for module "runner"',
        stdout: JSON.stringify({ errors: [], suites: [], config: { projects:
          Object.keys(appSourceProjects).map(name => ({ id: name, name, retries: 0, repeatEach: 1 })),
        } }) };
    };
    const started = performance.now();
    const rows = collectAppProject(undefined, execute);
    const elapsed = performance.now() - started;
    expect(rows).toEqual([]);
    expect(calls).toBe(1);
    expect(elapsed).toBeLessThan(1000);
  });

  it.each(["timeout", "nonzero"] as const)(
    "rejects native App discovery %s without retry or accepting a JSON prefix", failure => {
      let calls = 0;
      let nativeResult: ReturnType<MetadataConstructor> | undefined;
      const captured: { project: keyof typeof appSourceProjects | undefined; result: ReturnType<MetadataConstructor>; elapsedMs: number; nativeConstructor: boolean }[] = [];
      const retained = path.join(root, "test-results/frontend-scheduling");
      const before = new Set(existsSync(retained) ? readdirSync(retained) : []);
      const execute: MetadataConstructor = (_command, args, options) => {
        calls++;
        expect(args).toContain("--list");
        expect(options.timeout).toBe(15_000);
        return nativeResult = {
          error: failure === "timeout" ? Object.assign(new Error("bounded native discovery"), { code: "ETIMEDOUT" }) : undefined,
          status: failure === "timeout" ? null : 1,
          stderr: 'MODULE 1234: load "/owned/last-cold-import.cjs" for module "runner"',
          // A valid prefix must never turn an incomplete constructor into
          // an accepted empty inventory, even if its schema would parse.
          stdout: JSON.stringify({ errors: [], suites: [], config: { projects:
            Object.keys(appSourceProjects).map(name => ({ id: name, name, retries: 0, repeatEach: 1 })),
          } }),
        };
      };
      expect(() => collectAppProject(undefined, execute, (project, result, elapsedMs, nativeConstructor) => {
        captured.push({ project, result, elapsedMs, nativeConstructor });
        retainAppMetadata(project, result, elapsedMs, nativeConstructor);
      })).toThrow();
      expect(calls).toBe(1);
      expect(captured).toHaveLength(1);
      expect(captured[0].result).toBe(nativeResult);
      expect(captured[0].result.error).toBe(nativeResult?.error);
      expect(captured[0].result.stdout).toBe(nativeResult?.stdout);
      expect(captured[0].result.stderr).toBe(nativeResult?.stderr);
      expect(captured[0].elapsedMs).toBeGreaterThanOrEqual(0);
      expect(captured[0].nativeConstructor).toBe(false);
      const written = readdirSync(retained).filter(name => name.startsWith("app-metadata-") && !before.has(name));
      expect(written).toHaveLength(1);
      const artifact = JSON.parse(readFileSync(path.join(retained, written[0], "transport.json"), "utf8"));
      expect(artifact.kind).toBe("controlled-app-metadata-constructor");
      expect(artifact.nativeConstructor).toBe(false);
      expect(artifact.constructorBudgetMs).toBe(15_000);
      expect(artifact.status).toBe(nativeResult?.status);
      expect(artifact.error?.code ?? null).toBe(failure === "timeout" ? "ETIMEDOUT" : null);
      expect(artifact.stdout).toBe(nativeResult?.stdout);
      expect(artifact.stderr).toBe(nativeResult?.stderr);
      let refusalCalls = 0;
      let originalFailure: unknown;
      try {
        collectAppProject(undefined, () => { refusalCalls++; return nativeResult!; }, () => { throw new Error("diagnostic fixture sink refused"); });
      } catch (error) { originalFailure = error; }
      expect(refusalCalls).toBe(1);
      expect((originalFailure as { actual?: unknown }).actual).toBe(failure === "timeout" ? nativeResult?.error : 1);
    },
  );

  it.each(["title", "missing", "duplicate", "project", "repeat", "retry", "executed", "expected-skip"])(
    "Nov15 exact format identities reject %s", damage => {
      const rows: Case[] = nov15Cases.map(([project, file, title], index) => ({
        id: `nov15-${index}`, project, file, titles: [file, title], repeat: 0, retries: 0, results: [], expectedStatus: "passed",
      }));
      if (damage === "title") rows[0].titles[1] += " changed";
      else if (damage === "missing") rows.pop();
      else if (damage === "duplicate") rows[1] = rows[0];
      else if (damage === "project") rows[0].project = "app-mobile";
      else if (damage === "repeat") rows[0].repeat = 1;
      else if (damage === "retry") rows[0].retries = 1;
      else if (damage === "executed") rows[0].results = [{ status: "passed" }];
      else rows[0].expectedStatus = "skipped";
      expect(() => expectNov15(rows)).toThrow();
    },
  );
  it.each(["title", "missing", "duplicate", "project", "repeat", "retry", "executed", "foreign", "expected-skip"])(
    "Nov14 exact identities reject %s", damage => {
      const rows: Case[] = nov14Cases.map(([project, file, title], index) => ({
        id: `nov14-${index}`, project, file, titles: [file, title], repeat: 0, retries: 0, results: [], expectedStatus: "passed",
      }));
      if (damage === "title") rows[0].titles[1] += " changed";
      else if (damage === "missing") rows.pop();
      else if (damage === "duplicate") rows[1] = rows[0];
      else if (damage === "project") rows[0].project = "app-mobile";
      else if (damage === "repeat") rows[0].repeat = 1;
      else if (damage === "retry") rows[0].retries = 1;
      else if (damage === "executed") rows[0].results = [{ status: "passed" }];
      else if (damage === "expected-skip") rows[0].expectedStatus = "skipped";
      else rows[0].file = `other/${rows[0].file}`;
      expect(() => expectNov14(rows)).toThrow();
    },
  );
  it.each(["renamed", "duplicate-comms", "swapped-scope", "both-scopes", "missing-scope"])(
    "rejects %s in the four exact mixed-file proof identities", damage => {
      const rows: Case[] = batch5BugsProofCases.map(([title, scope]) => ({
        id: title, file: batch5BugsFile, titles: [batch5BugsFile, title],
        project: title.startsWith("[mobile]") ? "app-mobile" : "app-chromium",
        repeat: 0, retries: 0, results: [],
        annotations: [{ type: "caseops-b5-proof", description: scope }],
      }));
      if (damage === "renamed") rows[2].titles[1] += " changed identity";
      else if (damage === "duplicate-comms") {
        rows[2].titles = [...rows[0].titles];
        rows[2].annotations = [...rows[0].annotations!];
      } else if (damage === "swapped-scope") rows[2].annotations![0].description = "preview-no-paid-guard";
      else if (damage === "both-scopes") rows[2].annotations!.push({ type: "caseops-b5-proof", description: "preview-no-paid-guard" });
      else rows[2].annotations = [];
      expect(() => expectBatch5BugsProofs(rows)).toThrow();
    },
  );

  it("rejects an extra project returned by the selected native constructor without filtering it away", () => {
    const suites: NativeSuite[] = [{ title: "nested/spec.ts", specs: [{
      id: "source-id", file: "nested/spec.ts", title: "literal case", tests: [
        { projectId: "app-chromium", projectName: "app-chromium", repeatEachIndex: 0, retries: 0, results: [] },
        { projectId: "app-mobile", projectName: "app-mobile", repeatEachIndex: 0, retries: 0, results: [] },
      ],
    }] }];
    const execute: MetadataConstructor = (_command, args, options) => {
      expect(args).toContain("--project=app-chromium");
      expect(args).toContain("--list");
      expect(options.timeout).toBe(15_000);
      return { status: 0, stderr: "", stdout: JSON.stringify({ errors: [], suites, config: { projects:
        Object.keys(appSourceProjects).map(name => ({ id: name, name, retries: 0, repeatEach: 1 })),
      } }) };
    };
    const rows = collectAppProject("app-chromium", execute);
    expect(rows).toHaveLength(2);
    expect(rows[0].file).toBe("nested/spec.ts");
    expect(() => expectAppSelection(rows, [rows[0]])).toThrow();
  });

  function projectionFixture() {
    const row = (id: string, file: string, title: string, project = "app-mobile"): Case => ({
      id, file, titles: [file, title], project, repeat: 0, retries: 0, results: [],
    });
    return [
      row("desktop", "a.spec.ts", "desktop source", "app-chromium"),
      row("root-file", "a.spec.ts", "mobile root file"),
      row("other", "other/same.spec.ts", "same basename in other directory"),
      row("registered-B", "a/same.spec.ts", "Z title registered first"),
      row("registered-A", "a/same.spec.ts", "A title registered second"),
    ];
  }

  it("projects full relative directory order while preserving each file's registration order", () => {
    const canonical = projectionFixture();
    const originalIds = canonical.map(row => row.id);
    const projected = canonicalAppProject(canonical, "app-mobile");
    expect(projected.map(row => row.id)).toEqual(["registered-B", "registered-A", "root-file", "other"]);
    expect(canonical.map(row => row.id)).toEqual(originalIds);
    expect(new Set(projected.map(row => row.id))).toEqual(new Set(canonical.filter(row => row.project === "app-mobile").map(row => row.id)));
    expectAppSelection(projected, [canonical[3], canonical[4], canonical[1], canonical[2]]);
  });

  it.each(["swapped-files", "within-file-order", "missing", "foreign", "same-basename-other-directory"])(
    "rejects %s in selected raw rows without repairing their sequence", damage => {
      const canonical = projectionFixture();
      const expected = canonicalAppProject(canonical, "app-mobile");
      const actual = expected.map(row => ({ ...row, titles: [...row.titles] }));
      if (damage === "swapped-files") [actual[2], actual[3]] = [actual[3], actual[2]];
      else if (damage === "within-file-order") [actual[0], actual[1]] = [actual[1], actual[0]];
      else if (damage === "missing") actual.pop();
      else if (damage === "foreign") actual[0] = canonical[0];
      else actual[0] = { ...actual[0], file: "other/same.spec.ts" };
      expect(() => expectAppSelection(actual, expected)).toThrow();
    },
  );
});

describe("reviewed production tester source inventory", () => {
  let cases: Case[];

  beforeAll(() => { cases = collectProjects(projects); });

  it("collects reviewed115+6+55 QA roles with four reference cases but no local draft generation", () => {
    expect(counts(cases.map(row => row.project))).toEqual(projects);
    expect(cases).toHaveLength(176);
    expectNov14(cases, true);
    expect(cases.every(row => row.results.length === 0 && row.retries === 0 && row.repeat === 0)).toBe(true);
    expect(cases.filter(row => row.file === "ram-2026-10-22-prod.spec.ts")
      .map(row => ({ project: row.project, title: row.titles.at(-1) }))).toEqual([{
        project: "test-legal-write-prod-chromium",
        title: "NOTES22 newest three of four saved notes persist after reload at 1280px and 393px",
      }]);
  });

  it("preserves all four Nov7 workspace journeys in the test-legal B5 roles", () => {
    const moved = collectProjects({ "batch5-prod-chromium": 0, "batch5-prod-mobile": 0 })
      .filter(row => /ram-2026-11-07-(?:contracts|teams)\.spec\.ts$/.test(row.file));
    const expected = [
      ["ram-2026-11-07-contracts.spec.ts", "AI-CON-01 table-cell tracked changes retain source bytes and survive workspace reload"],
      ["ram-2026-11-07-teams.spec.ts", "AI-TEAM-01 membership and audited lead changes persist after reload"],
    ].flatMap(([file, title]) => [
      ["batch5-prod-chromium", file, title], ["batch5-prod-mobile", file, `[mobile] ${title}`],
    ]);
    expect(moved.map(row => [row.project, row.file, row.titles.at(-1)]).sort()).toEqual(expected.sort());
    expect(moved.every(row => row.results.length === 0 && row.retries === 0 && row.repeat === 0)).toBe(true);
    expect(cases).toHaveLength(176);
    expect(cases.filter(row => !isNov14(row)).length + moved.length).toBe(176);
    expect(cases.some(row => /ram-2026-11-07-(?:contracts|teams)\.spec\.ts$/.test(row.file))).toBe(false);
  });

  it("routes the Notes mutation to the project matching its unchanged production tenant guard", () => {
    const notes = cases.filter(row => row.file === "ram-2026-10-22-prod.spec.ts");
    expect(notes).toHaveLength(1);
    expect(notes[0].project).toBe("test-legal-write-prod-chromium");
    const source = readFileSync(path.join(root, "tests/e2e/ram-2026-10-22-prod.spec.ts"), "utf8");
    expect(source).toContain('if (!local && credentials.company_slug !== "test-legal")');
    expect(source).toContain('throw new Error("Production notes mutations are test-legal only.")');
  });

  it("routes all four official-reference cases to the serialized reporting principal", () => {
    const references = cases.filter(row => row.file === "ram-2026-11-14-prod.spec.ts");
    expect(references).toHaveLength(4);
    expect(references.every(row => row.project === "test-legal-write-prod-chromium")).toBe(true);
    expectNov14(references, true);
    const source = readFileSync(path.join(root, "tests/e2e/support/ram-bugs4.ts"), "utf8");
    expect(source).toContain('if (!local && credentials.slug !== "test-legal")');
    expect(source).toContain('throw new Error("Production batch-4 acceptance is test-legal only.")');
    expect(source).not.toContain("CASEOPS_IP_REFERENCE_PROD_");
  });

  it("retains exact per-file index and dated inventories", () => {
    expect(counts(cases.filter(row => row.project === "tester-index-prod-chromium").map(row => row.file))).toEqual(indexFiles);
    expect(counts(cases.filter(row => row.project === "test-legal-write-prod-chromium").map(row => row.file))).toEqual(datedFiles);
    expect(cases.filter(row => row.project === "tester-prod-chromium")
      .every(row => !Object.hasOwn(indexFiles, row.file) && !Object.hasOwn(datedFiles, row.file))).toBe(true);
  });

  it("retains distinct native identities and a disjoint semantic union", () => {
    expect(new Set(cases.map(row => row.id)).size).toBe(cases.length);
    expect(new Set(cases.map(row => JSON.stringify([row.file, row.titles, row.repeat]))).size).toBe(cases.length);
  });


  it("retains all51 dated identities plus four references in disjoint40+15 canonical order", () => {
    const dated = cases.filter(row => row.project === "test-legal-write-prod-chromium");
    const a = dated.filter(row => oct13AFiles.some(file => file === row.file));
    const b = dated.filter(row => oct13BFiles.some(file => file === row.file));
    expect(oct13AIdentities).toHaveLength(40);
    expect(oct13BIdentities).toHaveLength(15);
    expect(dated.filter(row => !isNov14(row))).toHaveLength(51);
    expect(a.map(datedIdentity)).toEqual(oct13AIdentities);
    expect(b.map(datedIdentity)).toEqual(oct13BIdentities);
    expect(dated.map(datedIdentity)).toEqual([...oct13AIdentities, ...oct13BIdentities]);
    expect(dated.map(row => row.id)).toEqual([...a, ...b].map(row => row.id));
    expect(new Set([...a, ...b].map(row => row.id)).size).toBe(55);
    expect(a.every(row => !b.some(other => other.id === row.id))).toBe(true);
    expect([...new Set(a.map(row => row.file))]).toEqual(oct13AFiles);
    expect([...new Set(b.map(row => row.file))]).toEqual(oct13BFiles);
    expect([...oct13AFiles, ...oct13BFiles]).toEqual(Object.keys(datedFiles));
    expect(new Set([...oct13AFiles, ...oct13BFiles]).size).toBe(9);
    expect(counts(a.map(row => row.file))).toEqual({
      "ram-2026-10-13-hearings.spec.ts": 2,
      "ram-2026-10-13-ip-portfolio.spec.ts": 4,
      "ram-2026-10-15-ip-controls.spec.ts": 34,
    });
    expect(counts(b.map(row => row.file))).toEqual({
      "ram-2026-10-15-ip-renewal-tracker.spec.ts": 2,
      "ram-2026-10-17-calendar-readiness.spec.ts": 2,
      "ram-2026-10-17-ip-reminders.spec.ts": 4,
      "ram-2026-10-17-ip-tracker.spec.ts": 2,
      "ram-2026-10-22-prod.spec.ts": 1,
      "ram-2026-11-14-prod.spec.ts": 4,
    });
  });

  it("discovers all16 breakpoint journeys and18 pure-DOM guard identities", () => {
    const controls = cases.filter(row => row.file === "ram-2026-10-15-ip-controls.spec.ts");
    const widths = [393, 639, 640, 641, 767, 768, 769, 1023, 1024, 1025, 1279, 1280, 1281, 1535, 1536, 1537];
    const guards = ["current", "missing-link", "stale-id-same-caption", "wrong-caption", "hidden", "transparent",
      "clipped", "ellipsis", "absolute", "narrow-outside-form", "outside-form", "outside-viewport", "empty-selection",
      "button-overflow", "required-no-overflow", "missing-required-no-overflow", "ancestor-clipped", "outside-owner-vertical"];
    expect(controls.map(row => row.titles.at(-1)).sort()).toEqual([
      ...widths.map(width => `IP15 BUG-001..007 governed controls and readable forms at ${width}px`),
      ...guards.map(guard => `IP15 geometry guard ${guard}`),
    ].sort());
  });
});


describe.each(oct13Parts)("$invocation fixed native source inventory", part => {
  let cases: Case[];

  // Each subset has its own original8s native collection bound. The unfiltered
  // canonical project preserves the original51 plus four reporting references.
  beforeAll(() => {
    cases = collectProjects({ "test-legal-write-prod-chromium": part.count }, part.files);
  });

  it("discovers its complete whole-file group once in canonical order without retries or repeats", () => {
    expect(counts(cases.map(row => row.project))).toEqual({ "test-legal-write-prod-chromium": part.count });
    expect(cases).toHaveLength(part.count);
    expect(cases.map(datedIdentity)).toEqual(part.identities);
    expect([...new Set(cases.map(row => row.file))]).toEqual(part.files);
    expect(new Set(cases.map(row => row.id)).size).toBe(part.count);
    expect(cases.every(row => row.results.length === 0 && row.retries === 0 && row.repeat === 0)).toBe(true);
  });
});

describe("separate mandatory Batch3 production source inventory", () => {
  let cases: Case[];

  // Preserve the original collection budget; do not import the full historical
  // partition again to collect these three independently admitted projects.
  beforeAll(() => { cases = collectProjects(batch3Projects); });

  it("collects one exact positive case per role without local-only journeys", () => {
    expect(counts(cases.map(row => row.project))).toEqual(batch3Projects);
    expect(cases.every(row => row.results.length === 0 && row.retries === 0 && row.repeat === 0)).toBe(true);
    expect(new Set(cases.map(row => row.id)).size).toBe(3);
    expect(cases.map(row => [row.project, row.file, row.titles.at(-1)]).sort()).toEqual([
      ["batch3-clients-prod-chromium", "ram-2026-10-22-bugs.spec.ts",
        "B3-CLIENT-01/02/03 contact edits preserve retained verified KYC and matter links"],
      ["batch3-clients-prod-mobile", "ram-2026-10-22-bugs.spec.ts",
        "[mobile] B3-CLIENT-06 verified-client contact editing persists at 393px"],
      ["batch3-drafts-readonly-prod-chromium", "ram-2026-10-22-drafting.prod.spec.ts",
        "B3-DRAFT-PROD read-only retained finalized and mutable Appeal controls persist after reload"],
    ].sort());
    expect(cases.every(row => !row.titles.some(title => title.includes("[local-only]")))).toBe(true);
  });
});

const batch4Projects = {
  "batch4-prod-chromium": 36,
  "batch4-prod-mobile": 14,
  "batch4-governance-prod-chromium": 2,
  "batch4-governance-prod-mobile": 2,
};
const batch4Governance = "ram-2026-10-31-governance-ui.spec.ts";
// The adjacent-defect picker journey is the one 2026-11-01 spec prod-ram runs.
const batch4File = (name: string) => `ram-2026-${name.startsWith("adj-") ? "11-01" : "10-31"}-${name}.spec.ts`;
const crawlRoutes = [
  "/app/ip", "/app/ip Documents tab", "/app/ip/portfolio", "/app/ip/renewals", "/app/ip/madrid", "/app/ip/recordals",
  "/app/ip/foreign-associates", "/app/ip/registry", "/app/ip/watch", "/app/ip/reports", "/app/ip/client-portal",
  "/app/ip/patents", "/app/ip/specialist", "/app/calendar", "/app/admin/matter-billing",
  "/app/drive", "/app/mailbox", "/app/calendar/conflicts", "/app/admin/notifications",
  "/app/ip reported docket",
  "/app/matters reported Matter billing",
];
const batch4Titles: Record<string, [string, string][]> = {
  "batch4-prod-chromium": [
    ["calendar-year", "ENH-017 Year view shows Ram's UI-created hearing and task on their days in distinct colours and survives reload"],
    ...crawlRoutes.map((route): [string, string] => ["control-crawl", `BUG-015 controls on ${route} are usable or explain themselves`]),
    ["docket-sweep", "DOCKET-SWEEP calendar-copy reviews: the daily docket counts every pending review the server reports, not the first 100"],
    ["fixture-honesty", "BUG-002 Ram's Documents Classification is provisioned, never seeded, and previews a classified name"],
    ["foreign-associates", "BUG-009/010/011/013 Ram walks a new instruction from every empty picker to a created and retired instruction"],
    ["invoice-pdf", "BUG-016 draft invoice PDF downloaded from the billing page is legible, one page and marked DRAFT"],
    ["invoice-pdf", "BUG-016 [prod-only] the reported invoices INVR-2026-028 and INVR-2026-068 download legible (read-only)"],
    ["ip-create", "BUG-001 BUG-002 Ram creates a two-class trademark that opens in view and records its Nice edition"],
    ["madrid-portal", "BUG-015 Madrid: Ram records an outbound IR choosing the basic mark docket through the picker"],
    ["madrid-portal", "BUG-015 client portal: every offered grant loads its shareable versions or says why there are none"],
    ["madrid-portal", "BUG-015 sweep: Madrid, client portal, renewals and reports ask for no internal record ID"],
    ["matter-links", "BUG-007 Ram finds a Matter by typing among 60+ Matters, links it and retires it at 1440x900"],
    ["recordals", "BUG-008 Ram uploads an instrument from the recordal form and both parties cite it"],
    ["registry", "BUG-012 Ram finds a docket beyond the first 50 by its number and records manual registry evidence through structured fields"],
    ["watch", "BUG-014 journal capture: 'Class 45' with captured evidence is recorded, listed and shown on the hit; a bad class token is refused at its field"],
    ["adj-pickers", "B4-ADJ-02 review queues find the Matter by typing and name it, never by id, at 1440x900"],
  ],
  "batch4-prod-mobile": [
    ["calendar-year", "ENH-017 [mobile] Year view opens on screen in one column at 375 px, keeps chips legible, and opens a day"],
    ["docket-sweep", "[mobile] DOCKET-SWEEP calendar-copy reviews: the count and list state fit at 393px without horizontal page scroll"],
    ["fixture-honesty", "BUG-002 [mobile] Classification and its upload gate stay on screen without horizontal scroll"],
    ["foreign-associates", "[mobile] BUG-009/010/011/013 Ram walks the new instruction, records the quote and creates it at 393px"],
    ["invoice-pdf", "BUG-016 [mobile] draft invoice PDF journey works at 393px without page overflow"],
    ["invoice-pdf", "BUG-016 [prod-only] [mobile] the reported invoices download legible at 393px (read-only)"],
    ["ip-create", "BUG-001 BUG-002 [mobile] Ram creates a two-class trademark on a phone without horizontal scroll"],
    ["madrid-portal", "BUG-015 Madrid [mobile]: intake pickers fit a phone and never offer a dead choice"],
    ["madrid-portal", "BUG-015 client portal [mobile]: grant and publish controls fit a phone"],
    ["matter-links", "BUG-007 [mobile] Ram finds, links and retires a Matter on a phone without overflow"],
    ["recordals", "BUG-008 [mobile] the recordal journey works at Pixel 5 width without horizontal scroll"],
    ["registry", "BUG-012 [mobile] the registry journey works at phone width without horizontal scroll"],
    ["watch", "[mobile] BUG-014 journal capture works at 393px without horizontal page scroll"],
    ["adj-pickers", "B4-ADJ-02 [mobile] review queue Matter pickers fit a phone and name the Matter"],
  ],
  "batch4-governance-prod-chromium": [
    ["governance-ui", "BUG-003/004 opposition governed-rule and calendar pickers are never dead selects"],
    ["governance-ui", "BUG-005/006 Ram proposes a calendar and sees the honest pending-approval state"],
  ],
  "batch4-governance-prod-mobile": [
    ["governance-ui", "[mobile] BUG-003/004 opposition picker reasons and governance link fit 393px"],
    ["governance-ui", "[mobile] BUG-005 governance card controls fit 393px with a computed source hash"],
  ],
};

describe("separate mandatory Batch4 production source inventory", () => {
  let cases: Case[];

  beforeAll(() => { cases = collectProjects(batch4Projects); });

  it("collects every production-eligible case per role exactly, with local-only journeys excluded", () => {
    expect(counts(cases.map(row => row.project))).toEqual(batch4Projects);
    expect(cases.every(row => row.results.length === 0 && row.retries === 0 && row.repeat === 0)).toBe(true);
    expect(new Set(cases.map(row => row.id)).size).toBe(54);
    for (const [project, titles] of Object.entries(batch4Titles)) {
      expect(cases.filter(row => row.project === project).map(row => [row.file, ...row.titles.slice(1)]).sort())
        .toEqual(titles.map(([file, title]) => [batch4File(file), title]).sort());
    }
    expect(cases.every(row => !row.titles.some(title => title.includes("[local-only]")))).toBe(true);
  });

  it("keeps the governance spec out of the always-on roles and splits desktop from mobile", () => {
    for (const row of cases) {
      expect(row.file === batch4Governance, row.project).toBe(row.project.startsWith("batch4-governance-"));
      expect(row.titles.at(-1)!.includes("[mobile]"), row.project).toBe(row.project.endsWith("-mobile"));
    }
    const projectFiles = new Set(cases.filter(row => !row.project.startsWith("batch4-governance-")).map(row => row.file));
    expect(projectFiles.has(batch4Governance)).toBe(false);
    expect(projectFiles.size).toBe(13);
  });
});

const udayNov29Projects = { "uday-nov29-prod-chromium": 8, "uday-nov29-prod-mobile": 3 };

describe("separate mandatory Uday November 29 production source inventory", () => {
  let cases: Case[];

  beforeAll(() => { cases = collectProjects(udayNov29Projects); });

  it("collects every production case per role exactly and splits desktop from mobile", () => {
    expect(counts(cases.map(row => row.project))).toEqual(udayNov29Projects);
    expect(cases.every(row => row.results.length === 0 && row.retries === 0 && row.repeat === 0)).toBe(true);
    expect(new Set(cases.map(row => row.id)).size).toBe(11);
    for (const [project, titles] of [
      ["uday-nov29-prod-chromium", udayNov29DesktopCases], ["uday-nov29-prod-mobile", udayNov29MobileCases],
    ] as const) {
      expect(cases.filter(row => row.project === project).map(row => JSON.stringify(row.titles)).sort())
        .toEqual(titles.map(([file, title]) => JSON.stringify([file, title])).sort());
    }
    for (const row of cases) {
      expect(row.titles.at(-1)!.includes("[mobile]"), row.project).toBe(row.project.endsWith("-mobile"));
    }
    expect(cases.every(row => !row.titles.some(title => title.includes("[local-only]")))).toBe(true);
  });
});

const ramDec02Projects = { "ram-dec02-prod-chromium": 6, "ram-dec02-prod-mobile": 1 };

describe("separate mandatory Ram December 2 production source inventory", () => {
  let cases: Case[];

  beforeAll(() => { cases = collectProjects(ramDec02Projects); });

  it("collects every production case per role exactly and splits desktop from mobile", () => {
    expect(counts(cases.map(row => row.project))).toEqual(ramDec02Projects);
    expect(cases.every(row => row.results.length === 0 && row.retries === 0 && row.repeat === 0)).toBe(true);
    expect(new Set(cases.map(row => row.id)).size).toBe(7);
    for (const [project, titles] of [
      ["ram-dec02-prod-chromium", ramDec02DesktopCases], ["ram-dec02-prod-mobile", ramDec02MobileCases],
    ] as const) {
      expect(cases.filter(row => row.project === project).map(row => JSON.stringify(row.titles)).sort())
        .toEqual(titles.map(([file, title]) => JSON.stringify([file, title])).sort());
    }
    for (const row of cases) {
      expect(row.titles.at(-1)!.includes("[mobile]"), row.project).toBe(row.project.endsWith("-mobile"));
    }
    expect(cases.every(row => !row.titles.some(title => title.includes("[local-only]")))).toBe(true);
  });
});

const novaDec03Projects = { "nova-dec03-prod-chromium": 6, "nova-dec03-prod-mobile": 6 };

describe("separate mandatory Aishwarya December 3 production source inventory", () => {
  let cases: Case[];

  beforeAll(() => { cases = collectProjects(novaDec03Projects); });

  it("collects every production case per role exactly and splits desktop from mobile", () => {
    expect(counts(cases.map(row => row.project))).toEqual(novaDec03Projects);
    expect(cases.every(row => row.results.length === 0 && row.retries === 0 && row.repeat === 0)).toBe(true);
    expect(new Set(cases.map(row => row.id)).size).toBe(12);
    for (const [project, titles] of [
      ["nova-dec03-prod-chromium", novaDec03DesktopCases], ["nova-dec03-prod-mobile", novaDec03MobileCases],
    ] as const) {
      expect(cases.filter(row => row.project === project).map(row => JSON.stringify(row.titles)).sort())
        .toEqual(titles.map(([file, title]) => JSON.stringify([file, title])).sort());
    }
    for (const row of cases) {
      expect(row.titles.at(-1)!.includes("[mobile]"), row.project).toBe(row.project.endsWith("-mobile"));
    }
    expect(cases.every(row => !row.titles.some(title => title.includes("[local-only]")))).toBe(true);
  });
});
