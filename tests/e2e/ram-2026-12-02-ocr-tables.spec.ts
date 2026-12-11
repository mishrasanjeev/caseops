/**
 * Tester workbook 2 Dec 2026, BUG-001 (test-legal, Ram, High): on
 * /app/matters/<matter>/documents/<attachment>/renditions/, after OCR of an
 * uploaded scanned document, "the OCR source text and the translated output
 * show raw HTML tags (<table>, <tr>, <td>) instead of a formatted table".
 * Expected: clean readable content; tables keep their structure.
 *
 * Root cause: Sarvam's json output carries a table block's text as an HTML
 * <table>; CaseOps stored, served, translated and printed it verbatim.
 *
 * Local (loopback) runs take the tester's steps through the UI: upload a
 * scanned table, OCR & Translate (English to Hindi), open Versions, read the
 * OCR table and the translated table, download the translated PDF. The offline
 * Sarvam double (tests/e2e/support/oauth/sarvam_ocr_emulator.py) answers with
 * an HTML table block exactly as Sarvam does, and its offline translation
 * double records every request so the spec can prove no markup was sent.
 *
 * Production runs carry the no-paid-provider marker, so no provider is
 * called. There the spec opens the tester's reported, already-stored rendition
 * (whose rows still hold the provider HTML) and proves it now displays as
 * tables with no tags, on desktop and at 375px. It skips, with the reason,
 * only if that record no longer exists.
 *
 * Production needs CASEOPS_EXPECTED_RELEASE_SHA, CASEOPS_RAM_PROD_EMAIL and
 * CASEOPS_RAM_PROD_PASSWORD (never committed). Missing setup fails.
 */
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import { expect, test, type APIRequestContext, type Browser, type Locator, type Page } from "@playwright/test";

import { compact, pdfText } from "./support/billing-pdf-proof";
import { noPaidProviderHeaders } from "./support/cost-controls";
import { e2eEnv } from "./support/env";
import { assertPublicReleaseIdentity } from "./support/public-release-identity";
import { json, signIn, stamp, type TesterCredentials } from "./support/ram-bugs4";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

const loopback = (url: URL) => ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
/** The rendition the tester reported (test-legal). */
const REPORTED = {
  matterId: "40ca1c24-2bef-4503-abc5-6a4042dc76db",
  attachmentId: "030d8659-a2e9-4b77-9b5d-c249be469014",
};
const TAG_TOKENS = ["<table", "<tr", "<td", "</td>", "<th", "</tr>", "<tbody", "<thead"];
const TAG_PATTERN = /<\/?(?:table|thead|tbody|tfoot|tr|td|th)\b/i;
const MAX_PAGES_CHECKED = 40;

type Runtime = {
  web: URL;
  api: URL;
  local: boolean;
  credentials: TesterCredentials;
  /** API oracle and local-seeding headers only; the journey acts through the UI. */
  headers: Record<string, string>;
};
type Rendition = {
  id: string;
  kind: "ocr" | "translation";
  status: string;
  source_rendition_id: string | null;
  error_code: string | null;
  page_count: number;
};
type Rows = string[][];
type DetailPage = {
  page: number;
  text: string | null;
  blocks?: { text: string; table?: Rows | null }[];
  blocks_truncated?: boolean;
  paragraphs?: { source: string; translated: string | null; source_table?: Rows | null; translated_table?: Rows | null }[];
};

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required; missing tester setup is a failure, not a skip.`);
  return value;
}

async function runtime(baseURL: string | undefined, request: APIRequestContext): Promise<Runtime> {
  const web = new URL(baseURL ?? required("CASEOPS_WEB_BASE_URL"));
  const local = loopback(web);
  const api = new URL(local ? `http://${web.hostname}:${process.env.CASEOPS_E2E_API_PORT ?? "8000"}`
    : required("PROD_API_BASE_URL"));
  if (!local && (web.origin !== "https://caseops.ai" || api.origin !== "https://api.caseops.ai")) {
    throw new Error("Remote acceptance requires the canonical production origins.");
  }
  const sha = local ? (process.env.CASEOPS_RELEASE_SHA?.trim() || e2eEnv.CASEOPS_RELEASE_SHA)
    : required("CASEOPS_EXPECTED_RELEASE_SHA");
  await assertPublicReleaseIdentity([`${api.origin}/api/build`, `${web.origin}/api/release-identity`], sha);
  const credentials: TesterCredentials = local
    ? { slug: `ocrtab-${randomUUID()}`, email: `ram-${randomUUID()}@example.com`, password: `Synthetic!${randomUUID()}` }
    : { slug: process.env.CASEOPS_RAM_PROD_SLUG?.trim() || "test-legal", email: required("CASEOPS_RAM_PROD_EMAIL"),
      password: required("CASEOPS_RAM_PROD_PASSWORD") };
  if (!local && credentials.slug !== "test-legal") {
    throw new Error("Production acceptance runs only in the reporting tester's own workspace.");
  }
  if (local) {
    await json(await request.post(`${api.origin}/api/bootstrap/company`, { headers: noPaidProviderHeaders, data: {
      company_name: "Test Legal LLP", company_slug: credentials.slug, company_type: "law_firm",
      owner_full_name: "Ram Gupta", owner_email: credentials.email, owner_password: credentials.password,
    } }), "Local tester bootstrap");
  }
  const actor = await json<{ access_token: string; company: { slug: string } }>(
    await request.post(`${api.origin}/api/auth/login`, { headers: noPaidProviderHeaders,
      data: { company_slug: credentials.slug, email: credentials.email, password: credentials.password } }),
    "Tester API login");
  expect(actor.company.slug).toBe(credentials.slug);
  const headers = { ...noPaidProviderHeaders, Authorization: `Bearer ${actor.access_token}` };
  if (local) {
    // Readiness refuses OCR and translation until verified prices exist.
    await json(await request.post(`${api.origin}/_e2e/sarvam-ocr/cost-profile`, { headers }),
      "Local verified OCR price");
    await json(await request.post(`${api.origin}/_e2e/sarvam-ocr/translation-cost-profile`, { headers }),
      "Local verified translation price");
  }
  return { web, api, local, credentials, headers };
}

/** A scanned-looking page holding a fee table, encoded by the browser itself. */
async function tableImage(browser: Browser): Promise<Buffer> {
  const scratch = await browser.newPage({ viewport: { width: 620, height: 877 } });
  try {
    await scratch.setContent(`<!doctype html><html><body style="margin:0;background:#fff">
      <main style="font:20px Georgia,serif;color:#111;padding:56px">
        <p>ORDER dated 12.03.2023</p>
        <table style="border-collapse:collapse" border="1" cellpadding="8">
          <tr><th>Particulars</th><th>Amount (Rs.)</th></tr>
          <tr><td>Court fee</td><td>1,000</td></tr>
          <tr><td>Process fee (paid)</td><td>500</td></tr>
        </table>
      </main></body></html>`);
    return await scratch.screenshot({ type: "png" });
  } finally {
    await scratch.close();
  }
}

async function bodyText(page: Page): Promise<string> {
  return page.evaluate(() => document.body.innerText);
}

async function expectNoTags(page: Page, where: string): Promise<void> {
  const text = await bodyText(page);
  for (const token of TAG_TOKENS) expect(text, `${where}: no literal ${token}`).not.toContain(token);
  expect(text, `${where}: no HTML table tag`).not.toMatch(TAG_PATTERN);
}

async function expectNoPageScroll(page: Page, where: string): Promise<void> {
  const overflow = await page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${where}: the page itself must not scroll sideways`).toBeLessThanOrEqual(1);
}

/** The table's scroll region stays inside the viewport; the table scrolls within it. */
async function expectTableInsideViewport(page: Page, region: Locator, where: string): Promise<void> {
  const box = await region.boundingBox();
  const width = page.viewportSize()?.width ?? 0;
  expect(box, `${where}: table region is laid out`).not.toBeNull();
  expect(box!.x, `${where}: table starts inside the viewport`).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width, `${where}: table ends inside the viewport`).toBeLessThanOrEqual(width + 1);
}

async function columnHeaders(table: Locator): Promise<string[]> {
  return (await table.locator("thead th").allInnerTexts()).map((cell) => cell.trim());
}

async function rowCells(table: Locator, row: number): Promise<string[]> {
  return (await table.locator("tbody tr").nth(row).locator("td").allInnerTexts()).map((cell) => cell.trim());
}

async function renditions(request: APIRequestContext, rt: Runtime, matterId: string, attachmentId: string) {
  const response = await request.get(
    `${rt.api.origin}/api/matters/${matterId}/attachments/${attachmentId}/renditions`, { headers: rt.headers });
  return response;
}

async function detailPages(
  request: APIRequestContext, rt: Runtime, matterId: string, attachmentId: string, renditionId: string,
): Promise<DetailPage[]> {
  const detail = await json<{ pages: DetailPage[] }>(await request.get(
    `${rt.api.origin}/api/matters/${matterId}/attachments/${attachmentId}/renditions/${renditionId}`,
    { headers: rt.headers }), "Rendition detail oracle");
  return detail.pages;
}

/** Every page of the shown version: no tags anywhere, a table wherever the API has rows. */
async function walkPages(page: Page, pages: DetailPage[], kind: "ocr" | "translation", where: string) {
  let tablesSeen = 0;
  const indicator = page.getByTestId("renditions-page-indicator");
  await expect(indicator).toContainText("Page 1 of");
  await expect(page.getByTestId("renditions-detail-loading")).toHaveCount(0);
  const pageTotal = Number((await indicator.innerText()).match(/of (\d+)/)?.[1] ?? "1");
  const total = Math.min(pageTotal, MAX_PAGES_CHECKED);
  for (let number = 1; number <= total; number += 1) {
    await expect(indicator).toContainText(`Page ${number} of`);
    await expectNoTags(page, `${where} page ${number}`);
    const current = pages.find((item) => item.page === number);
    const expected = !current ? 0 : kind === "ocr"
      ? (current.blocks_truncated ? 0 : (current.blocks ?? []).filter((block) => block.table?.length).length)
      : (current.paragraphs ?? []).filter((item) => item.source_table?.length).length;
    const testId = kind === "ocr" ? "renditions-ocr-table" : "renditions-source-table";
    await expect(page.getByTestId(testId), `${where} page ${number}: tables drawn`).toHaveCount(expected);
    tablesSeen += expected;
    if (number < total) await page.getByTestId("renditions-next-page").click();
  }
  return tablesSeen;
}

test("BUG-001 OCR tables render as tables in OCR, translation and the translated PDF, never as tags", async ({
  page, request, browser, baseURL,
}) => {
  // Production drains rendition jobs on the document-processing cadence.
  test.setTimeout(480_000);
  const rt = await runtime(baseURL, request);

  if (!rt.local) {
    // No paid provider may run in production: read the tester's stored rendition.
    const listing = await renditions(request, rt, REPORTED.matterId, REPORTED.attachmentId);
    test.skip(listing.status() === 404,
      "The reported rendition (matter 40ca1c24, attachment 030d8659) no longer exists in test-legal.");
    const versions = (await json<{ renditions: Rendition[] }>(listing, "Reported rendition oracle")).renditions;
    const ocr = versions.find((item) => item.kind === "ocr");
    const translation = versions.find((item) => item.kind === "translation");
    test.skip(!ocr && !translation, "The reported attachment has no OCR or translation version any more.");

    await signIn(page, { web: rt.web }, rt.credentials);
    await page.goto(`${rt.web.origin}/app/matters/${REPORTED.matterId}/documents/${REPORTED.attachmentId}/renditions`);
    await expect(page.getByTestId("renditions-version-list")).toBeVisible();
    const show = async (id: string) => {
      await page.getByTestId(`renditions-version-${id}`).click();
      await expect(page.getByTestId(`renditions-version-${id}`)).toHaveAttribute("aria-pressed", "true");
    };
    let tables = 0;
    if (ocr) {
      await show(ocr.id);
      tables += await walkPages(page, await detailPages(request, rt, REPORTED.matterId, REPORTED.attachmentId, ocr.id),
        "ocr", "Reported OCR");
    }
    if (translation) {
      await show(translation.id);
      tables += await walkPages(page,
        await detailPages(request, rt, REPORTED.matterId, REPORTED.attachmentId, translation.id),
        "translation", "Reported translation");
    }
    expect(tables, "the reported scanned document's tables are drawn as tables").toBeGreaterThan(0);

    // Narrow screen: the processed pane shows; tables scroll inside it, never the page.
    await page.setViewportSize({ width: 375, height: 812 });
    await show((ocr ?? translation)!.id);
    await expect(page.getByTestId("renditions-page-indicator")).toContainText("Page 1 of");
    await expect(page.getByTestId("renditions-detail-loading")).toHaveCount(0);
    await expectNoTags(page, "Reported rendition at 375px");
    await expectNoPageScroll(page, "Reported rendition at 375px");
    return;
  }

  // ------------------------------------------------------------- local journey
  const run = stamp("OCR02-TABLE");
  const code = run.replace(/\s+/g, "-").slice(0, 60);
  const matter = await json<{ id: string }>(await request.post(`${rt.api.origin}/api/matters/`, {
    headers: rt.headers, data: {
      matter_code: code, title: `OCR table acceptance ${run}`, practice_area: "Commercial Litigation",
      forum_level: "high_court", status: "intake",
    } }), "Run matter");
  const name = `${code}-fee-table.png`;

  await signIn(page, { web: rt.web }, rt.credentials);
  await page.goto(`${rt.web.origin}/app/matters/${matter.id}/documents`);
  await page.getByTestId("matter-attachment-document-type").selectOption("order_judgment");
  await page.getByTestId("matter-attachment-lifecycle-stage").selectOption("orders");
  await page.locator("#upload-document-date").fill("2026-12-10");
  const uploaded = page.waitForResponse((response) => response.request().method() === "POST"
    && new URL(response.url()).pathname === `/api/matters/${matter.id}/attachments`);
  await page.getByTestId("matter-attachment-file-input").setInputFiles({
    name, mimeType: "image/png", buffer: await tableImage(browser),
  });
  const attachment = await json<{ id: string }>(await uploaded, "Upload scanned table");

  await page.getByTestId(`matter-attachment-ocr-${attachment.id}`).click();
  const dialog = page.getByTestId("ocr-translate-dialog");
  await dialog.getByTestId("ocr-source-language").selectOption("en");
  await dialog.getByTestId("ocr-target-language").selectOption("hi");
  const started = page.waitForResponse((response) => response.request().method() === "POST"
    && new URL(response.url()).pathname === `/api/matters/${matter.id}/attachments/${attachment.id}/renditions`);
  await dialog.getByTestId("ocr-translate-start").click();
  expect((await started).status(), "OCR & Translate request accepted").toBe(202);

  const finalVersions = async () => (await json<{ renditions: Rendition[] }>(
    await renditions(request, rt, matter.id, attachment.id), "Rendition oracle")).renditions;
  await expect.poll(async () => (await finalVersions()).map((item) => `${item.kind}:${item.status}`).sort(),
    { timeout: 120_000, message: "OCR and translation finish" })
    .toEqual(["ocr:ocr_completed", "translation:translation_completed"]);
  const versions = await finalVersions();
  const ocr = versions.find((item) => item.kind === "ocr")!;
  const translation = versions.find((item) => item.kind === "translation")!;

  // No markup ever reached the translation provider; table cells went one by one.
  const sent = (await json<{ requests: { contents: string[] }[] }>(await request.get(
    `${rt.api.origin}/_e2e/sarvam-ocr/translations`, { headers: rt.headers }), "Offline translation log"))
    .requests.flatMap((item) => item.contents);
  expect(sent.some((text) => TAG_PATTERN.test(text) || text.includes("<br")), "markup sent for translation").toBe(false);
  expect(sent).toEqual(expect.arrayContaining(["Particulars", "Amount (Rs.)", "Court fee", "Process fee\n(paid)"]));
  expect(sent, "numeric cells need no translation").not.toContain("1,000");

  await page.getByTestId(`matter-attachment-versions-${attachment.id}`).click();
  await page.waitForURL(new RegExp(`/app/matters/${matter.id}/documents/${attachment.id}/renditions`));

  // OCR: the table block is a real table with a header row.
  await page.getByTestId("renditions-view-ocr").click();
  await expect(page.getByTestId(`renditions-version-${ocr.id}`)).toHaveAttribute("aria-pressed", "true");
  const ocrTable = page.getByTestId("renditions-ocr-table").getByRole("table");
  await expect(ocrTable).toBeVisible();
  expect(await columnHeaders(ocrTable)).toEqual(["Particulars", "Amount (Rs.)"]);
  expect(await rowCells(ocrTable, 0)).toEqual(["Court fee", "1,000"]);
  expect(await rowCells(ocrTable, 1)).toEqual(["Process fee\n(paid)", "500"]);
  expect(await rowCells(ocrTable, 2)).toEqual(["Total & payable", ""]);
  await expect(page.getByTestId("renditions-ocr-text")).toContainText("OFFLINE SARVAM OCR. ORDER dated 12.03.2023.");
  await expectNoTags(page, "Local OCR");

  // Translation: source and translated tables, cell for cell.
  await page.getByTestId("renditions-view-translation").click();
  await expect(page.getByTestId(`renditions-version-${translation.id}`)).toHaveAttribute("aria-pressed", "true");
  const sourceTable = page.getByTestId("renditions-source-table").getByRole("table");
  const translatedTable = page.getByTestId("renditions-translated-table").getByRole("table");
  await expect(sourceTable).toBeVisible();
  await expect(translatedTable).toBeVisible();
  expect(await columnHeaders(sourceTable)).toEqual(["Particulars", "Amount (Rs.)"]);
  expect(await columnHeaders(translatedTable)).toEqual(["HI: Particulars", "HI: Amount (Rs.)"]);
  expect(await rowCells(translatedTable, 0)).toEqual(["HI: Court fee", "1,000"]);
  expect(await rowCells(translatedTable, 1)).toEqual(["HI: Process fee\n(paid)", "500"]);
  await expectNoTags(page, "Local translation");

  // Translated PDF: the table's cells are printed, never a tag.
  const download = page.waitForEvent("download");
  await page.getByTestId("renditions-download").click();
  const file = await (await download).path();
  const printed = (await pdfText(await readFile(file))).join("\n");
  for (const value of ["HI: Particulars", "HI: Court fee", "1,000", "HI: Total & payable"]) {
    expect(compact(printed), `translated PDF prints ${value}`).toContain(compact(value));
  }
  for (const token of TAG_TOKENS) expect(printed, `translated PDF: no ${token}`).not.toContain(token);

  // Narrow screen: tables scroll inside the processed pane; the page never does.
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByTestId("renditions-processed-pane")).toBeVisible();
  await expectTableInsideViewport(page, page.getByTestId("renditions-translated-table"), "Translation at 375px");
  await expectNoPageScroll(page, "Translation at 375px");
  await page.getByTestId("renditions-view-ocr").click();
  await expect(page.getByTestId("renditions-ocr-table")).toBeVisible();
  await expectTableInsideViewport(page, page.getByTestId("renditions-ocr-table"), "OCR at 375px");
  await expectNoPageScroll(page, "OCR at 375px");
  await expectNoTags(page, "OCR at 375px");
});
