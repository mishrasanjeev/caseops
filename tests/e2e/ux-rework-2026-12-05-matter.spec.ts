/**
 * UX rework Phase 3 (FT-142): browser proof on the loopback stack for the
 * matter page. Six tabs and More instead of seventeen tabs, every earlier tab
 * address still opening, the working cards first on the Overview and on the
 * Hearings tab, and a compact header on a phone.
 *
 * Every case creates its own tenant, so nothing here can run against
 * production; the titles say so.
 */
import { randomUUID } from "node:crypto";

import { expect, test, type APIResponse, type Locator, type Page } from "@playwright/test";

import { apiBaseUrl } from "./support/env";
import { plusDays } from "./support/helpers";
import { revealMatterTab } from "./support/matter-tabs";
import { expectNothingOffScreenSideways } from "./support/overflow";

type Tenant = { slug: string; email: string; password: string; headers: Record<string, string> };

const DAILY = ["Overview", "Hearings", "Documents", "Drafts", "Tasks & deadlines", "Billing"];
/** Every page a matter had a tab for before this change, by its address. */
const TAB_PATHS = [
  "", "/hearings", "/documents", "/drafts", "/tasks", "/billing", "/notices", "/communications", "/outside-counsel",
  "/recommendations", "/strategy", "/predictive-intelligence", "/litigation-intelligence",
  "/knowledge-graph", "/timeline", "/statutes", "/audit",
];

function requireLoopback(value: string): void {
  const url = new URL(value);
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    throw new Error("This spec creates tenants: loopback only.");
  }
}

async function body<T>(response: APIResponse, label: string): Promise<T> {
  expect(response.ok(), `${label} must succeed (status ${response.status()}).`).toBe(true);
  return (await response.json()) as T;
}

async function freshTenant(page: Page): Promise<Tenant> {
  requireLoopback(apiBaseUrl);
  const slug = `uxp3-${randomUUID()}`;
  const email = `${slug}@example.com`;
  const password = `Synthetic!${randomUUID()}`;
  const actor = await body<{ access_token: string }>(
    await page.request.post(`${apiBaseUrl}/api/bootstrap/company`, {
      data: {
        company_name: "UX rework matter page proof",
        company_slug: slug,
        company_type: "law_firm",
        owner_full_name: "Matter Proof Owner",
        owner_email: email,
        owner_password: password,
      },
    }),
    "Fresh isolated tenant",
  );
  return { slug, email, password, headers: { Authorization: `Bearer ${actor.access_token}` } };
}

async function signIn(page: Page, tenant: Tenant): Promise<void> {
  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(tenant.slug);
  await page.locator("#email").fill(tenant.email);
  await page.locator("#password").fill(tenant.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
}

async function newMatter(page: Page, tenant: Tenant): Promise<string> {
  const matter = await body<{ id: string }>(
    await page.request.post(`${apiBaseUrl}/api/matters/`, {
      headers: tenant.headers,
      data: {
        matter_code: `UXP3-${randomUUID().slice(0, 8)}`,
        title: "Matter page proof",
        client_name: "Proof Holdings",
        opposing_party: "Other Side Ltd",
        practice_area: "Commercial",
        forum_level: "high_court",
        court_name: "Delhi High Court",
        status: "active",
      },
    }),
    "Matter",
  );
  return matter.id;
}

const tabs = (page: Page) => page.getByRole("navigation", { name: "Matter cockpit tabs" });
/** The heading of the card with this title. */
const heading = (page: Page, title: string) =>
  page.locator("main").getByRole("heading", { name: title, exact: true }).first();
/** Tops and widths of several elements read in one pass, so a late card cannot shift one and not another. */
async function boxes(page: Page, targets: Record<string, Locator>): Promise<Record<string, { top: number; width: number }>> {
  const handles = await Promise.all(Object.values(targets).map((locator) => locator.elementHandle()));
  const measured = await page.evaluate(
    (nodes) => nodes.map((node) => {
      const rect = (node as Element).getBoundingClientRect();
      return { top: rect.top, width: rect.width };
    }),
    handles,
  );
  return Object.fromEntries(Object.keys(targets).map((key, index) => [key, measured[index]]));
}

test("[local-only] a matter shows six tabs and More on one row at 1024 px, and the rest are one click away", async ({ page }) => {
  const tenant = await freshTenant(page);
  const matterId = await newMatter(page, tenant);
  await page.setViewportSize({ width: 1024, height: 768 });
  await signIn(page, tenant);
  await page.goto(`/app/matters/${matterId}`);

  const nav = tabs(page);
  await expect(nav.getByRole("link")).toHaveText(DAILY);
  const more = nav.getByTestId("matter-tabs-more");
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(more).toHaveText("More");
  await expect(nav.getByRole("link", { name: "Overview", exact: true })).toHaveAttribute("aria-current", "page");

  // One row, nothing cut off and nothing to scroll sideways: seven controls.
  const strip = nav.getByTestId("matter-tabs-primary");
  const rowTops = await strip.locator("a, button").evaluateAll((nodes) =>
    nodes.map((node) => Math.round(node.getBoundingClientRect().top)),
  );
  expect(rowTops).toHaveLength(7);
  expect(new Set(rowTops).size, "Six tabs and More sit on one row").toBe(1);
  expect(await strip.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await expectNothingOffScreenSideways(nav, "The matter tabs stay inside a 1024 px window");
  await expect(nav.getByRole("link", { name: "Billing", exact: true })).toBeInViewport();

  // Beside the sidebar the page column is too narrow for the team and the
  // matter's menu to sit next to the title, so they go under it and the title
  // keeps the column's width instead of breaking a word to a line.
  const titleBox = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
  const navBox = (await nav.boundingBox())!;
  expect(titleBox.width, "The matter title keeps the page column's width at 1024 px").toBeGreaterThanOrEqual(
    navBox.width - 2,
  );

  // More holds the other twelve pages, grouped by what they are for.
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  const panel = nav.getByTestId("matter-tabs-more-panel");
  await expect(panel.getByRole("group", { name: "Correspondence" }).getByRole("link")).toHaveText([
    "Notices", "Communications", "Outside counsel",
  ]);
  await expect(panel.getByRole("group", { name: "Analysis" }).getByRole("link")).toHaveText([
    "AI recommendations", "Strategy plan", "Predictive intelligence", "Intelligence review", "Knowledge graph",
  ]);
  await expect(panel.getByRole("group", { name: "Record" }).getByRole("link")).toHaveText([
    "Timeline", "Statutes", "Research", "Matter audit",
  ]);
  await expectNothingOffScreenSideways(panel, "The open More panel stays inside the window");
  await more.click();
  await expect(panel).toBeHidden();

  // Opening one of its pages closes More again, so the page is not pushed
  // down, and that page shows as a seventh tab marked as the current page.
  await (await revealMatterTab(page, "Matter audit")).click();
  await expect(page).toHaveURL(new RegExp(`/app/matters/${matterId}/audit$`));
  await expect(page.getByRole("heading", { name: "Matter audit" })).toBeVisible();
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(panel).toBeHidden();
  await expect(nav.getByRole("link")).toHaveText([...DAILY, "Matter audit"]);
  await expect(nav.getByTestId("matter-tabs-current")).toHaveAttribute("aria-current", "page");
  await expect(nav.locator('a[aria-current="page"]').filter({ visible: true })).toHaveText(["Matter audit"]);
  // Going back to a daily tab drops the seventh tab.
  await nav.getByRole("link", { name: "Hearings", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/matters/${matterId}/hearings$`));
  await expect(nav.getByRole("link")).toHaveText(DAILY);
  await expect(nav.locator('a[aria-current="page"]').filter({ visible: true })).toHaveText(["Hearings"]);
});

test("[local-only] every earlier matter tab address still opens its page and marks its tab", async ({ page }) => {
  test.setTimeout(240_000);
  const tenant = await freshTenant(page);
  const matterId = await newMatter(page, tenant);
  await page.setViewportSize({ width: 1366, height: 800 });
  await signIn(page, tenant);

  await page.goto(`/app/matters/${matterId}`);
  // The nav still carries a link for every page, open or not, each once.
  // Reading the links does not wait, so wait for the tabs to be there first.
  await expect(tabs(page).getByRole("link")).toHaveText(DAILY);
  const hrefs = await tabs(page).locator("a[href]").evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  expect(hrefs).toHaveLength(18);
  expect(new Set(hrefs).size).toBe(18);
  for (const suffix of TAB_PATHS) {
    expect(hrefs, suffix || "overview").toContain(`/app/matters/${matterId}${suffix}`);
  }
  expect(hrefs).toContain(`/app/research?tab=answer&matter=${matterId}`);

  for (const suffix of TAB_PATHS) {
    const response = await page.goto(`/app/matters/${matterId}${suffix}`);
    expect(response?.status(), `${suffix || "overview"} responds`).toBeLessThan(400);
    await expect(page.getByRole("heading", { level: 1, name: "Matter page proof" })).toBeVisible();
    // Exactly one tab on screen is marked as this page, and More is closed.
    const current = tabs(page).locator('a[aria-current="page"]').filter({ visible: true });
    await expect(current, `${suffix || "overview"} marks exactly one visible tab`).toHaveCount(1);
    await expect(current).toHaveAttribute("href", `/app/matters/${matterId}${suffix}`);
    await expect(tabs(page).getByTestId("matter-tabs-more")).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByText("Matter not found")).toHaveCount(0);
  }
});

test("[local-only] the overview and the Hearings tab put the working cards first", async ({ page }) => {
  const tenant = await freshTenant(page);
  const matterId = await newMatter(page, tenant);
  await page.setViewportSize({ width: 1366, height: 800 });
  await signIn(page, tenant);

  // A matter with nothing scheduled: the one card that asks for a hearing
  // comes before the summary and takes the full row. The later cards load in
  // stages after the next-action check, so wait for them before measuring.
  await page.goto(`/app/matters/${matterId}`);
  const empty = page.getByTestId("matter-overview-no-hearings");
  const conflict = page.getByTestId("matter-conflict-card");
  const counsel = page.getByTestId("counsel-recommendations-card");
  await expect(empty).toBeVisible();
  await expect(conflict).toBeVisible();
  await expect(counsel).toBeVisible();
  let at = await boxes(page, { empty, grid: empty.locator(".."), summary: heading(page, "Matter summary") });
  expect(at.empty.top).toBeLessThan(at.summary.top);
  expect(Math.abs(at.empty.width - at.grid.width), "The only working card spans the row").toBeLessThanOrEqual(2);

  await body(
    await page.request.post(`${apiBaseUrl}/api/matters/${matterId}/hearings`, {
      headers: tenant.headers,
      data: {
        forum_name: "Delhi High Court",
        purpose: "Arguments",
        hearing_on: plusDays(5),
        time_status: "time_not_published",
        timezone: "Asia/Kolkata",
      },
    }),
    "Hearing",
  );
  await body(
    await page.request.post(`${apiBaseUrl}/api/matters/${matterId}/tasks`, {
      headers: tenant.headers,
      data: { title: "File the rejoinder", due_on: plusDays(3) },
    }),
    "Task",
  );
  await page.reload();
  await expect(heading(page, "Open tasks")).toBeVisible();
  await expect(conflict).toBeVisible();
  await expect(counsel).toBeVisible();
  const hearingsCard = heading(page, "Upcoming hearings").locator("xpath=ancestor::div[@data-card][1]");
  at = await boxes(page, {
    hearings: heading(page, "Upcoming hearings"),
    hearingsCard,
    grid: hearingsCard.locator(".."),
    tasks: heading(page, "Open tasks"),
    summary: heading(page, "Matter summary"),
    conflict,
    counsel,
  });
  expect(at.hearings.top, "Hearings come before the summary").toBeLessThan(at.summary.top);
  expect(at.tasks.top, "Open tasks come before the summary").toBeLessThan(at.summary.top);
  // Hearings first, tasks beside it on one row; hearings takes two of the three columns.
  expect(Math.abs(at.hearings.top - at.tasks.top)).toBeLessThanOrEqual(2);
  expect(at.hearingsCard.width / at.grid.width).toBeGreaterThan(0.6);
  expect(at.hearingsCard.width / at.grid.width).toBeLessThan(0.7);
  // The conflict check and the suggested counsel come after the working cards.
  for (const later of [at.conflict, at.counsel]) {
    expect(later.top).toBeGreaterThan(at.hearings.top);
    expect(later.top).toBeGreaterThan(at.tasks.top);
  }

  // Hearings tab: the hearings themselves come before case tracking and court sync.
  await page.goto(`/app/matters/${matterId}/hearings`);
  const tracking = page.getByTestId("matter-case-tracking-panel");
  await expect(heading(page, "Completed hearings")).toBeVisible();
  await expect(tracking).toBeVisible();
  // The owner of a fresh workspace can run court sync, so that card is there too.
  await expect(heading(page, "Court sync")).toBeVisible();
  at = await boxes(page, {
    upcoming: heading(page, "Upcoming hearings"),
    completed: heading(page, "Completed hearings"),
    tracking,
    sync: heading(page, "Court sync"),
  });
  expect(at.upcoming.top).toBeLessThan(at.tracking.top);
  expect(at.completed.top).toBeLessThan(at.tracking.top);
  expect(at.upcoming.top).toBeLessThan(at.sync.top);
});

test("[mobile][local-only] on a phone the matter facts are one compact card and no tab is off screen", async ({ page }) => {
  const tenant = await freshTenant(page);
  const matterId = await newMatter(page, tenant);
  await page.setViewportSize({ width: 360, height: 800 });
  await signIn(page, tenant);
  await page.goto(`/app/matters/${matterId}`);

  // Five facts in one card, two to a row.
  const facts = page.getByTestId("matter-header-facts");
  await expect(facts.locator("dt")).toHaveText(["Code", "Forum", "Next hearing", "Client", "Claim"]);
  for (const term of await facts.locator("dt").all()) await expect(term).toBeVisible();
  const factsBox = (await facts.boundingBox())!;
  expect(factsBox.height, "Compact facts card").toBeLessThanOrEqual(170);
  await expectNothingOffScreenSideways(facts, "The facts card stays inside the phone screen");

  // The tabs wrap instead of scrolling: all seven controls are on screen,
  // each tall enough to tap.
  const nav = tabs(page);
  const strip = nav.getByTestId("matter-tabs-primary");
  await expect(nav.getByRole("link")).toHaveText(DAILY);
  const heights = await strip.locator("a, button").evaluateAll((nodes) =>
    nodes.map((node) => node.getBoundingClientRect().height),
  );
  expect(heights).toHaveLength(7);
  for (const height of heights) expect(height).toBeGreaterThanOrEqual(44);
  expect(await strip.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await expectNothingOffScreenSideways(nav, "No matter tab is off the phone screen");

  // More opens in place; its pages fit the screen and are tall enough to tap.
  const notices = await revealMatterTab(page, "Notices");
  expect((await notices.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expectNothingOffScreenSideways(nav, "The open More panel stays inside the phone screen");
  await notices.tap();
  await expect(page).toHaveURL(new RegExp(`/app/matters/${matterId}/notices$`));
  await expect(page.getByRole("heading", { name: "Notices", exact: true })).toBeVisible();

  // On that page More is closed again, so the page itself starts within the
  // first screen, and the strip still says where the person is.
  await expect(nav.getByTestId("matter-tabs-more")).toHaveAttribute("aria-expanded", "false");
  await expect(nav.getByTestId("matter-tabs-current")).toHaveText("Notices");
  await expectNothingOffScreenSideways(nav, "The tabs stay inside the phone screen on a More page");
  const navBox = (await nav.boundingBox())!;
  expect(navBox.height, "Closed tabs take a few rows, not a screen").toBeLessThanOrEqual(260);
});
