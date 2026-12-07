// @ts-check
// Run-only bodies for ram-2026-11-01-adj-documents.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { test, expect } = require("@playwright/test");
const { prepareTester, stamp, expectNoPageOverflow, expectOnScreen, json, markPositive } = require("./support/ram-bugs4");
const { createDocketThroughUi, openDocumentCard, responseJson, runCleanup, retireDocumentByApi, retireDocketByApi } = require("./support/ip-documents");

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */
/** @typedef {import("./support/ram-bugs4").TesterRuntime} TesterRuntime */
/** @typedef {import("@playwright/test").TestInfo} TestInfo */
/** @typedef {import("@playwright/test").Request} Request */

const DESKTOP = { width: 1440, height: 900 };

const PIXEL_5 = { width: 393, height: 851 };

/** @param {Page} page @param {TesterRuntime} rt @param {string} docketId @param {string} title @param {{ documentId: string | null }} created @returns {Promise<string>} */ async function uploadFromDocumentsTab(
  page, rt, docketId, title, created,
) {
  await page.goto(`${rt.web.origin}/app/ip?docket=${docketId}&tab=documents`);
  const workspace = page.getByTestId("ip-document-workspace");
  await expect(workspace.locator("#ip-document-docket")).toHaveValue(docketId);
  await workspace.getByLabel("Original file", { exact: true }).setInputFiles({
    name: `${title.replaceAll(" ", "-")}.txt`, mimeType: "text/plain",
    buffer: Buffer.from(`Mistaken upload for ${title}; no legal effect.\n`.repeat(20)),
  });
  await workspace.getByLabel("Title", { exact: true }).fill(title);
  const classification = workspace.getByLabel("Classification", { exact: true });
  await expect(classification).toBeEnabled();
  const key = await classification.locator('option:not([value=""]):not([disabled])').first().getAttribute("value");
  expect(key, "An enabled IP workspace offers at least one classification").toBeTruthy();
  await classification.selectOption(/** @type {string} */ (key));
  await workspace.getByRole("button", { name: "Preview controlled name" }).click();
  await expect(workspace.getByText("Controlled name preview", { exact: true })).toBeVisible();
  const uploaded = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/ip/documents/upload"
    && response.request().method() === "POST");
  await workspace.getByRole("button", { name: "Upload reviewed document" }).click();
  const result = await /** @type {Promise<{ outcome: string; document: { id: string; title: string; }; }>} */ (responseJson(await uploaded, "Upload the document"));
  // Recorded before any further assertion, so failure-path cleanup can retire it.
  created.documentId = result.document?.id ?? null;
  expect(result.outcome).toBe("created");
  expect(result.document.title).toBe(title);
  return result.document.id;
}

/** @param {Page} page @param {APIRequestContext} request @param {TesterRuntime} rt @param {TestInfo} info @param {boolean} mobile */ async function retirementJourney(page, request, rt, info, mobile) {
  const docket = await createDocketThroughUi(page, rt, stamp(`ADJ-07 docket ${mobile ? "mobile" : "desktop"}`),
    mobile ? "ADJ07M" : "ADJ07D");
  // The upload this run has not yet retired.
  /** @type {{ documentId: string | null }} */ const created = { documentId: null };
  try {
    const title = stamp(`ADJ-07 mistaken upload ${mobile ? "mobile" : "desktop"}`);
    const documentId = await uploadFromDocumentsTab(page, rt, docket.id, title, created);

    // Retire from the current list: the reliance check runs first.
    const card = await openDocumentCard(page, rt, documentId, false);
    await expectNoPageOverflow(page);
    const retire = card.getByRole("button", { name: "Retire", exact: true });
    await expect(retire).toHaveAttribute("aria-expanded", "false");
    // Put Retire on the last line of the screen, where a phone user often meets
    // it: the panel opens below it and must still bring its reason field into view.
    await retire.evaluate((button) => {
      window.scrollBy(0, button.getBoundingClientRect().bottom - window.innerHeight);
    });
    await expect(retire, "Retire sits on the bottom edge of the screen").toBeInViewport();
    const previewed = page.waitForResponse((response) =>
      new URL(response.url()).pathname === `/api/ip/documents/${documentId}/retirement`);
    await retire.click();
    const preview = await /** @type {Promise<{ retirable: boolean; may_retire: boolean; blockers: unknown[]; title: string; }>} */ (responseJson(
      await previewed, "Check what relies on the document"));
    expect(preview).toEqual(expect.objectContaining({ retirable: true, may_retire: true, blockers: [], title }));
    await expect(retire).toHaveAttribute("aria-expanded", "true");
    const panel = card.getByRole("region", { name: `Retire ${title}` });
    const reason = panel.getByLabel("Reason for retiring");
    await expectOnScreen(reason, "The reason field is on screen");
    await expectNoPageOverflow(page);

    // A too-short reason is anchored on the field and nothing is sent.
    /** @type {Request[]} */ const retireRequests = [];
    const track = /** @param {Request} req */ (req) => {
      if (new URL(req.url()).pathname === `/api/ip/documents/${documentId}/retire`) retireRequests.push(req);
    };
    page.on("request", track);
    await reason.fill("mistake");
    const confirm = panel.getByRole("button", { name: "Retire document" });
    await confirm.click();
    const error = panel.getByRole("alert");
    await expect(error).toHaveText("Give a reason of at least 10 characters.");
    await expect(reason).toHaveAttribute("aria-invalid", "true");
    await expect(reason).toHaveAttribute("aria-describedby", new RegExp(await error.getAttribute("id") ?? "missing-id"));
    await expectOnScreen(error, "The field error is on screen without another scroll");
    expect(retireRequests).toEqual([]);

    // A real reason retires it.
    const why = `Uploaded to the wrong record during acceptance run ${rt.run}.`;
    await reason.fill(why);
    await expect(error).toHaveCount(0);
    const retired = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/ip/documents/${documentId}/retire`
      && response.request().method() === "POST");
    await confirm.click();
    const body = await /** @type {Promise<{ id: string; retirement: { reason: string; retired_by_name: string; }; }>} */ (responseJson(await retired, "Retire the document"));
    page.off("request", track);
    expect(retireRequests).toHaveLength(1);
    expect(body.retirement.reason).toBe(why);
    created.documentId = null;
    await expect(card).toHaveCount(0);

    // Server truth: readable in history, gone from the lists and pickers.
    const ids = /** @param {string} path */ async (path) => (await /** @type {Promise<{ items: { id: string; }[]; }>} */ (json(
      await request.get(`${rt.api.origin}${path}`, { headers: rt.headers }), `GET ${path}`))).items.map((row) => row.id);
    expect(await ids("/api/ip/documents")).not.toContain(documentId);
    expect(await ids(`/api/ip/documents?docket_id=${docket.id}`)).not.toContain(documentId);
    expect(await ids(`/api/ip/recordals/instruments?docket_id=${docket.id}`)).not.toContain(documentId);
    expect(await ids(`/api/ip/documents?docket_id=${docket.id}&include_history=true`)).toContain(documentId);

    // History shows it read-only, with who retired it and why.
    const history = await openDocumentCard(page, rt, documentId, true);
    await expect(history).toHaveAttribute("data-retired", "true");
    await expect(history.getByText("Retired", { exact: true })).toBeVisible();
    await expect(history).toContainText(`by ${body.retirement.retired_by_name}: ${why}`);
    await expect(history.getByRole("button", { name: /Download original/ })).toBeEnabled();
    await expect(history.getByRole("button", { name: "Retire", exact: true })).toHaveCount(0);
    await expect(history.getByRole("button", { name: /Move to/ })).toHaveCount(0);
    await expect(history.getByLabel(/New version for/)).toHaveCount(0);
    // No lawyer-facing internal id in the card.
    await expect(history).not.toContainText(documentId);
    await expectNoPageOverflow(page);
    await markPositive(info, `adj07-document-retired-${mobile ? "mobile" : "desktop"}`, {
      local: rt.local, docket_id: docket.id, document_id: documentId,
    });
  } finally {
    // The document is retired by the journey itself; this retires it only when
    // a step failed first. The docket is this run's disposable record.
    const documentId = created.documentId;
    await runCleanup([
      ["Retire the acceptance upload", documentId ? () => retireDocumentByApi(request, rt, documentId) : null],
      ["Retire the acceptance docket", () => retireDocketByApi(request, rt, docket.id)],
    ]);
  }
}

/**
 * "B4-ADJ-07 Ram retires a mistaken upload from the Documents tab and finds it under history"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page" | "request" | "baseURL">} fixtures
 * @param {import("@playwright/test").TestInfo} info
 */
async function b4Adj07RamRetiresA({ page, request, baseURL }, info) {
  test.setTimeout(6 * 60_000);
  const rt = await prepareTester(page, request, baseURL, DESKTOP);
  await retirementJourney(page, request, rt, info, false);
}

/**
 * "B4-ADJ-07 [mobile] the retire panel, its field error and the history card fit 393px"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page" | "request" | "baseURL">} fixtures
 * @param {import("@playwright/test").TestInfo} info
 */
async function b4Adj07MobileTheRetire({ page, request, baseURL }, info) {
  test.setTimeout(6 * 60_000);
  const rt = await prepareTester(page, request, baseURL, PIXEL_5);
  expect(page.viewportSize()).toEqual(PIXEL_5);
  await retirementJourney(page, request, rt, info, true);
}

module.exports = {
  b4Adj07RamRetiresA,
  b4Adj07MobileTheRetire,
};
