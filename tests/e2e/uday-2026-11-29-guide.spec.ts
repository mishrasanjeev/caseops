/**
 * Tester Uday, 29 Nov 2026 (production caseops.ai): in the signed-in
 * workspace, the left sidebar "User guide" opened the public
 * https://caseops.ai/guide and left the workspace.
 *
 * Expected: the guide opens inside the workspace at /app/guide with the
 * workspace sidebar and topbar, its contents and search links keep the reader
 * on /app/guide, a deep link scrolls to its section, the browser back button
 * returns to the previous workspace page, and the public /guide is unchanged.
 *
 * Each journey signs in through the sign-in page as the reporting tester and
 * only reads: nothing is created, so nothing needs retiring. The API is used
 * only to bootstrap an empty local tester tenant on a loopback stack.
 *
 * Production runs as the test-legal tester (the sidebar and guide are the same
 * for every workspace) and needs CASEOPS_EXPECTED_RELEASE_SHA and
 * CASEOPS_RAM_PROD_EMAIL / CASEOPS_RAM_PROD_PASSWORD (never committed).
 * Missing setup fails; nothing here skips.
 */
import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";

import productGuideCatalog from "../../docs/ip-implementation/PRODUCT_GUIDE_CATALOG.json";
import { noPaidProviderHeaders } from "./support/cost-controls";
import { e2eEnv } from "./support/env";
import { assertPublicReleaseIdentity } from "./support/public-release-identity";
import { json, signIn, type TesterCredentials } from "./support/ram-bugs4";
import { openSidebarGroup } from "./support/sidebar";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

const loopback = (url: URL) => ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const GUIDE_HEADING = "How to run your practice on CaseOps.";
const SECTION_IDS = productGuideCatalog.sections.map((section) => section.id);
// A section well below the fold, so reaching it proves the page scrolled.
const TOC_SECTION = "contracts";
const SEARCH_SECTION = "research";
const SEARCH_QUERY = "Research and authorities";
const DEEP_LINK_SECTION = "troubleshooting";

type Origins = { web: URL; api: URL; local: boolean; release: () => Promise<void> };
type Runtime = Origins & { credentials: TesterCredentials };

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required; missing tester setup is a failure, not a skip.`);
  return value;
}

function localCredentials(): TesterCredentials {
  const slug = process.env.CASEOPS_UDAY_LOCAL_SLUG?.trim();
  const email = process.env.CASEOPS_UDAY_LOCAL_EMAIL?.trim();
  const password = process.env.CASEOPS_UDAY_LOCAL_PASSWORD?.trim();
  if (slug && email && password) return { slug, email, password };
  return { slug: `nov29-uday-${randomUUID()}`, email: `uday-${randomUUID()}@example.com`,
    password: `Synthetic!${randomUUID()}` };
}

/** Canonical origins on the exact expected release; signed-out checks need no tester. */
async function originsFor(baseURL: string | undefined): Promise<Origins> {
  const web = new URL(baseURL ?? required("CASEOPS_WEB_BASE_URL"));
  const local = loopback(web);
  const api = new URL(local ? `http://${web.hostname}:${process.env.CASEOPS_E2E_API_PORT ?? "8000"}`
    : required("PROD_API_BASE_URL"));
  if (!local && (web.origin !== "https://caseops.ai" || api.origin !== "https://api.caseops.ai")) {
    throw new Error("Remote acceptance requires the canonical production origins.");
  }
  const sha = local ? (process.env.CASEOPS_RELEASE_SHA?.trim() || e2eEnv.CASEOPS_RELEASE_SHA)
    : required("CASEOPS_EXPECTED_RELEASE_SHA");
  const release = () => assertPublicReleaseIdentity([`${api.origin}/api/build`, `${web.origin}/api/release-identity`], sha);
  await release();
  return { web, api, local, release };
}

async function runtimeFor(baseURL: string | undefined, request: APIRequestContext): Promise<Runtime> {
  const { web, api, local, release } = await originsFor(baseURL);
  const credentials: TesterCredentials = local ? localCredentials() : {
    slug: process.env.CASEOPS_RAM_PROD_SLUG?.trim() || "test-legal",
    email: required("CASEOPS_RAM_PROD_EMAIL"),
    password: required("CASEOPS_RAM_PROD_PASSWORD"),
  };
  if (!local && credentials.slug !== "test-legal") {
    throw new Error("Production guide acceptance runs in the test-legal workspace only.");
  }
  const login = () => request.post(`${api.origin}/api/auth/login`, { headers: noPaidProviderHeaders,
    data: { company_slug: credentials.slug, email: credentials.email, password: credentials.password } });
  let response = await login();
  if (local && response.status() !== 200) {
    await json(await request.post(`${api.origin}/api/bootstrap/company`, { headers: noPaidProviderHeaders, data: {
      company_name: "Uday QA Workspace", company_slug: credentials.slug, company_type: "law_firm",
      owner_full_name: "Uday Tester", owner_email: credentials.email, owner_password: credentials.password,
    } }), "Local tester bootstrap");
    response = await login();
  }
  const actor = await json<{ company: { slug: string } }>(response, "Tester API login");
  expect(actor.company.slug).toBe(credentials.slug);
  return { web, api, local, credentials, release };
}

const pathname = (page: Page) => new URL(page.url()).pathname;

/** Opens a previous workspace page and returns its path, for the back-button check. */
async function openWorkspaceHome(page: Page, rt: Runtime): Promise<string> {
  await page.goto(`${rt.web.origin}/app`);
  await expect(page.locator("main h1").first()).toBeVisible();
  return pathname(page);
}

/** The sidebar groups are disclosures that start closed; User guide is in More. */
async function userGuideLink(nav: Locator): Promise<Locator> {
  await expect(await openSidebarGroup(nav, "more")).toHaveText("More");
  const workspaceCluster = nav.getByTestId("sidebar-more-cluster-workspace-files");
  if ((await workspaceCluster.getAttribute("aria-expanded")) !== "true") {
    await workspaceCluster.click();
  }
  const link = nav.getByRole("link", { name: "User guide", exact: true });
  await link.scrollIntoViewIfNeeded();
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("href", "/app/guide");
  return link;
}

async function expectGuideInWorkspace(page: Page, rt: Runtime) {
  await expect.poll(() => pathname(page), { message: "User guide must open inside the workspace" }).toBe("/app/guide");
  expect(new URL(page.url()).origin).toBe(rt.web.origin);
  await expect(page.locator("main h1").first()).toHaveText(GUIDE_HEADING);
  await expect(page.locator("[data-guide-version]")).toHaveAttribute(
    "data-guide-version", productGuideCatalog.content_version);
  expect(await page.locator("article > section[id]").evaluateAll((nodes) => nodes.map((node) => node.id)))
    .toEqual(SECTION_IDS);
  expect(SECTION_IDS).toHaveLength(28);
  // One workspace shell: one main landmark, the workspace topbar, no marketing header.
  await expect(page.locator("main")).toHaveCount(1);
  await expect(page.locator('[aria-label="Workspace search"]')).toHaveCount(1);
  await expect(page.locator('nav[aria-label="Primary"]')).toHaveCount(0);
  expect(await page.locator('main a[href="/sign-in"], main a[href^="/demo/"]').count(),
    "the workspace guide offers no signed-out calls to action").toBe(0);
}

/** The heading is on screen and not clipped by the top edge. */
async function expectSectionInView(page: Page, id: string) {
  const heading = page.locator(`#${id} > h2`);
  await expect(heading).toBeInViewport();
  await expect.poll(async () => (await heading.boundingBox())?.y ?? -1, {
    message: `${id} heading must sit below the top edge`,
  }).toBeGreaterThanOrEqual(0);
  expect(await page.evaluate(() => window.scrollY), `${id} must be scrolled to`).toBeGreaterThan(0);
}

async function expectGuideSearchStaysInWorkspace(page: Page) {
  const search = page.getByTestId("product-guide-search");
  await search.getByRole("searchbox", { name: "Search the CaseOps guide" }).fill(SEARCH_QUERY);
  const answered = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/product-guide/search");
  await search.getByRole("button", { name: "Search" }).click();
  expect((await answered).status()).toBe(200);
  const results = page.getByTestId("product-guide-results");
  await expect(results).toBeVisible();
  expect(await results.locator('a[href^="/guide"]').count(), "no result may point at the public guide").toBe(0);
  const sectionLink = results.locator(`a[href="/app/guide#${SEARCH_SECTION}"]`);
  await expect(sectionLink).toHaveCount(1);
  await sectionLink.click();
  await expect.poll(() => new URL(page.url()).hash).toBe(`#${SEARCH_SECTION}`);
  expect(pathname(page)).toBe("/app/guide");
  await expectSectionInView(page, SEARCH_SECTION);
}

test("sidebar User guide opens the guide inside the workspace on a desktop", async ({ page, request, baseURL }) => {
  test.setTimeout(180_000);
  const rt = await runtimeFor(baseURL, request);
  await page.setViewportSize(DESKTOP);
  await signIn(page, { web: rt.web }, rt.credentials);
  const previous = await openWorkspaceHome(page, rt);

  const sidebar = page.locator('aside[aria-label="Primary navigation"]');
  await (await userGuideLink(sidebar)).click();
  await expectGuideInWorkspace(page, rt);
  await expect(sidebar).toBeVisible();
  await expect(sidebar.getByRole("link", { name: "User guide", exact: true })).toHaveAttribute("aria-current", "page");

  // Back returns to the workspace page the reader came from; forward restores the guide.
  await page.goBack();
  await expect.poll(() => pathname(page)).toBe(previous);
  await expect(sidebar).toBeVisible();
  await page.goForward();
  await expectGuideInWorkspace(page, rt);

  const contents = page.getByRole("navigation", { name: "Contents" });
  await expect(contents).toBeVisible();
  await contents.locator(`a[href="#${TOC_SECTION}"]`).click();
  await expect.poll(() => new URL(page.url()).hash).toBe(`#${TOC_SECTION}`);
  expect(pathname(page)).toBe("/app/guide");
  await expectSectionInView(page, TOC_SECTION);
  await expect(sidebar).toBeVisible();

  await expectGuideSearchStaysInWorkspace(page);

  // A deep link renders after the session check and still lands on its section.
  await page.goto(`${rt.web.origin}/app/guide#${DEEP_LINK_SECTION}`);
  await expectGuideInWorkspace(page, rt);
  await expectSectionInView(page, DEEP_LINK_SECTION);
  await expect(sidebar).toBeVisible();
  await rt.release();
});

test("[mobile] drawer User guide opens the guide inside the workspace on a phone", async ({ page, request, baseURL }) => {
  test.setTimeout(180_000);
  const rt = await runtimeFor(baseURL, request);
  await page.setViewportSize(PHONE);
  await signIn(page, { web: rt.web }, rt.credentials);
  const previous = await openWorkspaceHome(page, rt);

  const trigger = page.getByTestId("mobile-nav-trigger");
  await trigger.click();
  const drawer = page.getByRole("dialog", { name: /workspace navigation/i });
  await expect(drawer).toBeVisible();
  await (await userGuideLink(drawer.locator("nav"))).click();
  await expect(drawer).toBeHidden();
  await expectGuideInWorkspace(page, rt);
  await expect(trigger).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    "the workspace guide must not scroll sideways on a phone").toBe(true);

  await page.goBack();
  await expect.poll(() => pathname(page)).toBe(previous);
  await page.goForward();
  await expectGuideInWorkspace(page, rt);

  const contents = page.locator("main details").filter({ has: page.locator("summary", { hasText: "Contents" }) });
  await contents.locator("summary").click();
  await contents.locator(`a[href="#${TOC_SECTION}"]`).click();
  await expect.poll(() => new URL(page.url()).hash).toBe(`#${TOC_SECTION}`);
  expect(pathname(page)).toBe("/app/guide");
  await expectSectionInView(page, TOC_SECTION);

  await expectGuideSearchStaysInWorkspace(page);

  // The drawer still opens from the guide, so the reader can move on inside the workspace.
  await trigger.click();
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("link", { name: "User guide", exact: true })).toHaveAttribute("aria-current", "page");
  await rt.release();
});

test("signed out, /app/guide asks for sign-in and the public /guide keeps its marketing shell", async ({ page, baseURL }) => {
  const { web, release } = await originsFor(baseURL);
  await page.setViewportSize(DESKTOP);

  await page.goto(`${web.origin}/app/guide`);
  await page.waitForURL((url) => url.pathname === "/sign-in");
  expect(new URL(page.url()).searchParams.get("next")).toBe("/app/guide");

  await page.goto(`${web.origin}/guide`);
  await expect(page.locator('nav[aria-label="Primary"]')).toBeVisible();
  await expect(page.locator("main > header h1")).toHaveText(GUIDE_HEADING);
  await expect(page.locator("article > section[id]")).toHaveCount(SECTION_IDS.length);
  await expect(page.locator('aside[aria-label="Primary navigation"]')).toHaveCount(0);
  await expect(page.locator('main a[href="/sign-in"]').first()).toBeAttached();
  await expect(page.locator('nav[aria-label="Contents"] a').first()).toHaveAttribute("href", `#${SECTION_IDS[0]}`);
  await release();
});
