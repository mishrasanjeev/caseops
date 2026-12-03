/**
 * Bug-005 (Ram, test-legal, 2026-12-02, enhancement): "Add a separate View
 * option for invoices in the invoice list. A View button should open the
 * invoice directly for previewing its complete details before downloading it."
 *
 * Journey (local and production, as the reporting tester, desktop and phone):
 * a clock-stamped QA matter and a draft invoice are created through the UI,
 * the row's View opens the invoice in the app, the PDF pages are drawn on
 * screen (pdf.js canvas, never an iframe the CSP would block), the dialog's
 * Download saves exactly the previewed bytes without a second render, and the
 * saved file is rasterised and read for legibility and the invoice's own
 * number and line. The draft is voided and the QA matter disposed.
 */
import { readFile } from "node:fs/promises";

import { expect, test, type APIRequestContext, type Page, type TestInfo } from "@playwright/test";

import { compact, proveBillingPdf } from "./support/billing-pdf-proof";
import { createQaMatterThroughUi, disposeQaMatterThroughUi, stampedCode } from "./support/ram-2026-12-02";
import { expectNoPageOverflow, json, markPositive, prepareTester, stamp } from "./support/ram-bugs4";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 393, height: 851 };
const MIN_CONTRAST = 4.5;

async function createDraftThroughDialog(page: Page, matterId: string, invoiceNumber: string, description: string) {
  const trigger = page.getByTestId("new-invoice-trigger");
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Create a draft invoice" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Invoice number (optional)").fill(invoiceNumber);
  await dialog.getByLabel("Include uninvoiced billable time on this matter.").uncheck();
  await dialog.getByTestId("new-invoice-add-item").click();
  await dialog.getByLabel("Line 1 description").fill(description);
  await dialog.getByLabel("Line 1 amount").fill("175000");
  const submit = dialog.getByTestId("new-invoice-submit");
  await submit.scrollIntoViewIfNeeded();
  const created = page.waitForResponse(r => new URL(r.url()).pathname === `/api/matters/${matterId}/invoices`
    && r.request().method() === "POST");
  await submit.click();
  const invoice = await json(await created, "Create a draft invoice through the dialog");
  expect(invoice.status).toBe("draft");
  return invoice as { id: string; invoice_number: string };
}

async function journey(page: Page, request: APIRequestContext, baseURL: string | undefined, info: TestInfo,
  viewport: { width: number; height: number }) {
  const rt = await prepareTester(page, request, baseURL, viewport);
  const matter = await createQaMatterThroughUi(page, rt, "Bug-005 QA invoice view matter", "QA-B005");
  await page.goto(`${rt.web.origin}/app/matters/${matter.id}/billing`);
  const description = stamp("Bug-005 drafting charges");
  const invoice = await createDraftThroughDialog(page, matter.id, stampedCode("QA-B005"), description);
  const pdfPath = `/api/matters/${matter.id}/invoices/${invoice.id}/download`;
  let renders = 0;
  page.on("request", r => { if (new URL(r.url()).pathname === pdfPath) renders += 1; });

  // View is on the row, next to the download, and opens inside the app.
  const view = page.getByTestId(`invoice-view-${invoice.id}`);
  await view.scrollIntoViewIfNeeded();
  await expect(view).toHaveAccessibleName(`View invoice ${invoice.invoice_number}`);
  await expect(page.getByTestId(`invoice-pdf-${invoice.id}`)).toBeVisible();
  const loaded = page.waitForResponse(r => new URL(r.url()).pathname === pdfPath, { timeout: 60_000 });
  await view.click();
  expect((await loaded).status()).toBe(200);
  const dialog = page.getByRole("dialog", { name: `Invoice ${invoice.invoice_number}` });
  await expect(dialog).toBeVisible();
  // pdf.js drew page 1 and its text layer: the invoice is on screen, not an empty frame.
  const canvas = dialog.getByRole("region", { name: "PDF page canvas" });
  await expect(canvas).toHaveAttribute("data-rendered-page", "1", { timeout: 60_000 });
  await expect(canvas).toHaveAttribute("data-text-page", "1", { timeout: 60_000 });
  await expect(canvas.locator("canvas")).toHaveCount(1);
  await expect(canvas).toContainText(invoice.invoice_number);
  await expect(dialog.getByTestId("invoice-view-dialog-file-name")).toHaveText(/\.pdf$/);
  await expectNoPageOverflow(page);
  await markPositive(info, "bug005-view-renders-invoice", { invoice_id: invoice.id, viewport: viewport.width });

  // Download from the preview saves the same bytes: no second render.
  const download = page.waitForEvent("download", { timeout: 60_000 });
  await dialog.getByRole("button", { name: "Download PDF" }).click();
  const saved = await download;
  expect(saved.suggestedFilename()).toMatch(/\.pdf$/);
  const file = await readFile((await saved.path())!);
  expect(renders, "viewing then downloading renders the invoice once").toBe(1);
  const proof = await proveBillingPdf(page.context(), file);
  const illegible = proof.runs.filter(run => run.contrast < MIN_CONTRAST).map(run => `${run.text} (${run.contrast.toFixed(2)})`);
  expect(illegible, "every text run reaches WCAG AA contrast").toEqual([]);
  const text = compact(proof.text);
  for (const expected of [invoice.invoice_number, description, "Status: Draft"]) {
    expect(text, expected).toContain(compact(expected));
  }
  await markPositive(info, "bug005-download-from-view", { pages: proof.pages });

  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
  await page.getByTestId(`invoice-void-${invoice.id}`).click();
  const voided = page.waitForResponse(r => new URL(r.url()).pathname === `/api/matters/${matter.id}/invoices/${invoice.id}/void`);
  await page.getByTestId(`invoice-void-confirm-${invoice.id}`).click();
  expect((await json(await voided, "Void the QA draft")).status).toBe("void");
  await disposeQaMatterThroughUi(page, rt, matter.id, "Bug-005 invoice view journey complete; retiring the synthetic QA matter.");
  await rt.release();
}

test("Bug-005 View opens the invoice in the app before download, and Download saves the viewed PDF", async (
  { page, request, baseURL }, info,
) => {
  test.setTimeout(360_000);
  await journey(page, request, baseURL, info, DESKTOP);
});

test("Bug-005 [mobile] View opens the invoice on a phone without sideways scroll", async (
  { page, request, baseURL }, info,
) => {
  test.setTimeout(360_000);
  await journey(page, request, baseURL, info, MOBILE);
});
