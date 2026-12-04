/**
 * Bugs5 row 4 (Aishwarya, 3 Dec 2026): "India Code External Link Displays
 * Akamai Error When Opened from Statutes". The Statutes tile for the
 * Arbitration and Conciliation Act linked handle 123456789/1978 on India
 * Code's retired www host (".../indiacode/handle/123456789/1978?view_type=browse");
 * India Code has moved to https://indiacode.gov.in and the retired host now
 * answers deep links with an Akamai error. The new site did not keep the old
 * handles, so a host swap is wrong too ("No item found for handle 1978").
 *
 * Journey (local and production, as the reporting tester's role, desktop and
 * phone; read-only, nothing to retire): open Statutes, find the Arbitration
 * Act tile, assert its India Code link is the verified migrated item, click it
 * and assert the opened tab is that address; then open Section 7 and assert
 * its source action (the audited redirect) lands on the same Act page under
 * the honest label, because India Code no longer publishes the pinned edition.
 * A republished edition (BNS Section 106) keeps its exact PDF page.
 *
 * Destination identity is proved through India Code's public REST API (the
 * DSpace 9 metadata the page itself loads), not by rendering the publisher's
 * single-page app: every path of that app answers HTTP 200, and its render
 * depends on a third-party site's load time. The REST check is one small JSON
 * request per destination and fails if the handle no longer names the Act.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test, type APIRequestContext, type Page, type TestInfo } from "@playwright/test";

import { expectNoPageOverflow, json, markPositive, prepareTester, type TesterRuntime } from "./support/ram-bugs4";
import { seedVerifiedLocalStatute } from "./support/verified-statute-fixture";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 393, height: 851 };
// Built from parts so the repository audit for the retired host stays exact.
const RETIRED_HOST = ["indiacode", "nic", "in"].join(".");
const INDIA_CODE = "https://indiacode.gov.in";
// Verified on 3 Dec 2026: the one CENTRAL Acts item for Act 26 of 1996.
const ARBITRATION_ACT_PAGE = `${INDIA_CODE}/handle/123456789/496493`;
const ARBITRATION_TITLE = "The Arbitration and Conciliation Act, 1996";

type MappedAct = {
  act_url: string;
  item_uuid: string;
  title: string;
  edition?: { status: string; bitstream_url?: string; bitstream_uuid?: string; pinned_md5?: string; pinned_size?: number };
};
const migration = JSON.parse(readFileSync(path.resolve(
  __dirname, "../../apps/api/src/caseops_api/assets/india_code_migration.json",
), "utf8")) as { acts: Record<string, MappedAct> };

async function indiaCodeItemTitle(request: APIRequestContext, handleUrl: string): Promise<{ uuid: string; name: string }> {
  const handle = new URL(handleUrl).pathname.replace(/^\/handle\//, "");
  const found = await request.get(`${INDIA_CODE}/server/api/pid/find?id=${handle}`, {
    maxRedirects: 0, headers: { Accept: "application/json" },
  });
  expect(found.status(), `India Code resolves handle ${handle}`).toBe(302);
  const location = found.headers().location ?? "";
  const item = await json<{ uuid: string; name: string }>(
    await request.get(location, { headers: { Accept: "application/json" } }), `Read India Code item ${handle}`);
  return item;
}

async function openSection(page: Page, rt: TesterRuntime, statuteId: string, number: string) {
  const sections = page.waitForResponse(r => new URL(r.url()).pathname === `/api/statutes/${statuteId}/sections`
    && r.request().method() === "GET", { timeout: 120_000 });
  await page.goto(`${rt.web.origin}/app/statutes/${statuteId}`);
  const listed = await json<{ statute: { source_url: string }; sections: Array<{ id: string; section_number: string }> }>(
    await sections, `List ${statuteId} sections`);
  expect(listed.statute.source_url).not.toContain(RETIRED_HOST);
  const row = listed.sections.find(section => section.section_number === number);
  expect(row, `${statuteId} ${number} is a verified, listed provision`).toBeDefined();
  const detail = page.waitForResponse(r => new URL(r.url()).pathname
    === `/api/statutes/${statuteId}/sections/${encodeURIComponent(number)}`, { timeout: 120_000 });
  const link = page.getByTestId(`statute-section-${row!.id}`).getByRole("link");
  await link.scrollIntoViewIfNeeded();
  await link.click();
  const body = await json<{
    statute: { source_url: string };
    section: { id: string; section_url: string; section_text: string | null; source_action: { label: string; open_url: string } };
  }>(await detail, `Read ${statuteId} ${number}`);
  await expect(page.getByRole("heading", { name: number, exact: true })).toBeVisible();
  return body;
}

async function journey(page: Page, request: APIRequestContext, baseURL: string | undefined, info: TestInfo,
  viewport: { width: number; height: number }) {
  const rt = await prepareTester(page, request, baseURL, viewport);
  // Local stacks load the release-owned catalogue the production seed job loads.
  seedVerifiedLocalStatute(rt.local);
  const mapped = migration.acts["arbitration-1996"];
  expect(mapped.act_url, "the committed migration map names the verified Act page").toBe(ARBITRATION_ACT_PAGE);

  // 1. Statutes, as the tester opened it.
  const listResponse = page.waitForResponse(r => new URL(r.url()).pathname === "/api/statutes/"
    && r.request().method() === "GET", { timeout: 120_000 });
  await page.goto(`${rt.web.origin}/app/statutes`);
  const catalog = await json<{ statutes: Array<{ id: string; short_name: string; source_url: string | null }> }>(
    await listResponse, "List statutes");
  const arbitration = catalog.statutes.find(statute => statute.id === "arbitration-1996");
  expect(arbitration?.source_url).toBe(ARBITRATION_ACT_PAGE);
  expect(JSON.stringify(catalog), "no Act links the retired India Code host").not.toContain(RETIRED_HOST);

  const tile = page.getByTestId("statute-tile-arbitration-1996");
  await tile.scrollIntoViewIfNeeded();
  const indiaCodeLink = tile.getByTestId("statute-tile-source-arbitration-1996");
  await expect(indiaCodeLink).toBeVisible();
  await expect(indiaCodeLink).toHaveText("India Code");
  await expect(indiaCodeLink).toHaveAttribute("href", ARBITRATION_ACT_PAGE);
  await expect(indiaCodeLink).toHaveAttribute("target", "_blank");
  await expect(indiaCodeLink).toHaveAccessibleName(`Open ${arbitration!.short_name} on India Code (new tab)`);
  const box = (await indiaCodeLink.boundingBox())!;
  expect(box.x + box.width, "the link is on screen at this width").toBeLessThanOrEqual(viewport.width);
  for (const href of await page.locator('[data-testid^="statute-tile-source-"]').evaluateAll(
    links => links.map(link => (link as HTMLAnchorElement).href))) {
    expect(new URL(href).hostname, href).not.toBe(`www.${RETIRED_HOST}`);
    expect(new URL(href).hostname, href).not.toBe(RETIRED_HOST);
  }
  await expectNoPageOverflow(page);

  // Clicking opens the migrated Act in a new tab, at the verified address.
  const popup = page.waitForEvent("popup", { timeout: 60_000 });
  await indiaCodeLink.click();
  const opened = await popup;
  await expect.poll(() => opened.url(), { timeout: 30_000 }).toMatch(/^https:\/\/indiacode\.gov\.in\//);
  expect(new URL(opened.url()).hostname).toBe("indiacode.gov.in");
  expect([ARBITRATION_ACT_PAGE, `${INDIA_CODE}/items/${mapped.item_uuid}`]).toContain(opened.url().replace(/\/$/, ""));
  // The tester saw a CDN error page served at a valid-looking address, so the
  // address alone proves nothing: the opened page must render the Act itself.
  await opened.waitForLoadState("domcontentloaded");
  const body = opened.locator("body");
  await expect(body, "India Code renders the Act page").toContainText(/Arbitration and Conciliation Act/i, { timeout: 90_000 });
  await expect(body).not.toContainText(/Access Denied|An error occurred while processing your request|Reference\s*#|No item found/i);
  await opened.close();
  const item = await indiaCodeItemTitle(request, ARBITRATION_ACT_PAGE);
  expect(item.uuid).toBe(mapped.item_uuid);
  expect(item.name).toBe(ARBITRATION_TITLE);
  await markPositive(info, "bugs5-row4-statutes-tile-opens-migrated-act", {
    href: ARBITRATION_ACT_PAGE, india_code_title: item.name, viewport: viewport.width,
  });

  // 2. A section's source link: the pinned 2025 edition is not republished, so
  // the audited redirect opens the Act page under an honest label.
  const section = await openSection(page, rt, "arbitration-1996", "Section 7");
  expect(section.section.section_text, "hash-verified text stays visible").toBeTruthy();
  expect(section.section.section_url).toBe(ARBITRATION_ACT_PAGE);
  expect(section.statute.source_url).toBe(ARBITRATION_ACT_PAGE);
  const sourceButton = page.getByRole("link", { name: "Open Act on India Code", exact: true });
  await expect(sourceButton).toBeVisible();
  const guarded = `${rt.api.origin}/api/source-actions/targets/statute_section/${section.section.id}/open?origin=statute`;
  await expect(sourceButton).toHaveAttribute("href", guarded);
  const redirect = await page.request.get(guarded, { maxRedirects: 0 });
  expect(redirect.status(), await redirect.text()).toBe(307);
  expect(redirect.headers().location).toBe(ARBITRATION_ACT_PAGE);
  await expect(page.getByTestId("statute-act-landing-page")).toHaveAttribute("href", ARBITRATION_ACT_PAGE);
  await expectNoPageOverflow(page);
  await markPositive(info, "bugs5-row4-section-source-opens-act-page", { viewport: viewport.width });

  // 3. A republished edition keeps the exact compiled PDF page.
  const bns = migration.acts["bns-2023"];
  expect(bns.edition?.status).toBe("republished_byte_identical");
  const provision = await openSection(page, rt, "bns-2023", "Section 106");
  const [pdfAddress, pageFragment] = provision.section.section_url.split("#");
  expect(pdfAddress).toBe(bns.edition!.bitstream_url);
  expect(pageFragment).toMatch(/^page=\d+$/);
  await expect(page.getByRole("link", { name: "Open source", exact: true })).toBeVisible();
  const pdf = await page.request.get(provision.section.source_action.open_url.startsWith("/")
    ? `${rt.api.origin}${provision.section.source_action.open_url}?origin=statute`
    : provision.section.source_action.open_url, { maxRedirects: 0 });
  expect(pdf.status(), await pdf.text()).toBe(307);
  expect(pdf.headers().location).toBe(provision.section.section_url);
  const bitstream = await json<{ name: string; sizeBytes: number; checkSum: { value: string } }>(
    await request.get(`${INDIA_CODE}/server/api/core/bitstreams/${bns.edition!.bitstream_uuid}`, {
      headers: { Accept: "application/json" },
    }), "Read the republished BNS bitstream record");
  expect(bitstream.checkSum.value, "India Code still stores the pinned file").toBe(bns.edition!.pinned_md5);
  expect(bitstream.sizeBytes).toBe(bns.edition!.pinned_size);
  await expectNoPageOverflow(page);
  await markPositive(info, "bugs5-row4-republished-edition-keeps-page", { viewport: viewport.width });
  await rt.release();
}

test("row 4: the Statutes India Code link opens the migrated Act, and section sources never use the retired host", async (
  { page, request, baseURL }, info,
) => {
  test.setTimeout(360_000);
  await journey(page, request, baseURL, info, DESKTOP);
});

test("row 4 [mobile]: the India Code link and section sources work on a phone", async (
  { page, request, baseURL }, info,
) => {
  test.setTimeout(360_000);
  await journey(page, request, baseURL, info, MOBILE);
});
