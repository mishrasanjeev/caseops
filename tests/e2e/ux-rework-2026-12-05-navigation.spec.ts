/**
 * UX rework Phase 2 (FT-140, FT-141, SEC-036): browser proof on the loopback
 * stack for the regrouped sidebar, the schedule switcher, the landing page
 * and the workspace search box.
 *
 * Every case creates its own tenant, so nothing here can run against
 * production; the titles say so.
 */
import { randomUUID } from "node:crypto";

import { expect, test, type APIResponse, type Locator, type Page } from "@playwright/test";

import { apiBaseUrl } from "./support/env";
import { expectNothingOffScreenSideways } from "./support/overflow";
import { openSidebarGroup } from "./support/sidebar";

type Tenant = { slug: string; email: string; password: string; headers: Record<string, string> };

const DAILY = ["Today", "Matters", "Calendar", "Notices", "Research", "Documents", "Clients"];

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
  const slug = `uxp2-${randomUUID()}`;
  const email = `${slug}@example.com`;
  const password = `Synthetic!${randomUUID()}`;
  const actor = await body<{ access_token: string }>(
    await page.request.post(`${apiBaseUrl}/api/bootstrap/company`, {
      data: {
        company_name: "UX rework navigation proof",
        company_slug: slug,
        company_type: "law_firm",
        owner_full_name: "Navigation Proof Owner",
        owner_email: email,
        owner_password: password,
      },
    }),
    "Fresh isolated tenant",
  );
  return { slug, email, password, headers: { Authorization: `Bearer ${actor.access_token}` } };
}

async function signIn(page: Page, tenant: Pick<Tenant, "slug" | "email" | "password">): Promise<void> {
  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(tenant.slug);
  await page.locator("#email").fill(tenant.email);
  await page.locator("#password").fill(tenant.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
  await expect(page.getByRole("heading", { level: 1, name: /^Today$/ })).toBeVisible();
}

async function newMatter(page: Page, tenant: Tenant, title: string): Promise<{ id: string; code: string }> {
  // The server stores the code in its own form (capitals), so the code the
  // pages show is read back from the response, never assumed from the request.
  const matter = await body<{ id: string; matter_code: string }>(
    await page.request.post(`${apiBaseUrl}/api/matters/`, {
      headers: tenant.headers,
      data: {
        matter_code: `UXP2-${randomUUID().slice(0, 8)}`,
        title,
        practice_area: "Commercial",
        forum_level: "high_court",
        court_name: "Delhi High Court",
        status: "active",
      },
    }),
    "Matter",
  );
  expect(matter.matter_code).toMatch(/^UXP2-/i);
  return { id: matter.id, code: matter.matter_code };
}

const search = (page: Page) => page.getByRole("combobox", { name: "Search the workspace" });
const results = (page: Page) => page.getByRole("listbox", { name: "Search results" });

/**
 * Types into the box and waits until the list shows the answer for exactly
 * these words: the panel names the words it is showing and says while it is
 * still waiting on a list. Without this a check that something is absent
 * could pass on the previous search's rows, or before the server has answered.
 */
async function searchFor(page: Page, words: string): Promise<Locator> {
  await search(page).fill(words);
  const panel = page.getByTestId("workspace-search-results");
  await expect(panel).toHaveAttribute("data-query", words);
  await expect(panel).toHaveAttribute("aria-busy", "false");
  await expect(page.getByTestId("workspace-search-research")).toContainText(words);
  return results(page);
}

test("[local-only] the sidebar shows the daily links and keeps every other page one group away", async ({ page }) => {
  const tenant = await freshTenant(page);
  await page.setViewportSize({ width: 1024, height: 768 });
  await signIn(page, tenant);

  const sidebar = page.getByRole("complementary", { name: "Primary navigation" });
  await expect(sidebar.getByTestId("sidebar-primary").getByRole("link")).toHaveText(DAILY);
  await expect(sidebar.getByTestId("sidebar-secondary").getByRole("link")).toHaveText(["IP", "Settings"]);
  // R5: flat sidebar with 7 daily links + IP + Settings, no collapsible groups,
  // and fits a 1024 x 768 screen without its own scrollbar.
  await expect(sidebar.getByTestId("sidebar-nav-scroller").getByRole("link")).toHaveCount(DAILY.length + 2);
  await expect(sidebar.locator('[data-testid^="sidebar-group-"]')).toHaveCount(0);
  const scroller = await sidebar
    .getByTestId("sidebar-nav-scroller")
    .evaluate((node) => ({ scroll: node.scrollHeight, client: node.clientHeight }));
  expect(scroller.scroll, "The flat sidebar needs no scrolling at 1024 x 768").toBeLessThanOrEqual(scroller.client);

  // Calendar, Hearings and Cause list are three views of one schedule hub.
  await sidebar.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/calendar$/);
  const views = page.getByRole("navigation", { name: "Schedule views" });
  await expect(views.getByRole("link")).toHaveText(["Calendar", "Hearings", "Cause list"]);
  await expect(views.getByRole("link", { name: "Calendar" })).toHaveAttribute("aria-current", "page");
  await views.getByRole("link", { name: "Hearings" }).click();
  await expect(page).toHaveURL(/\/app\/hearings$/);
  await expect(sidebar.getByRole("link", { name: "Calendar", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("navigation", { name: "Schedule views" }).getByRole("link", { name: "Hearings" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("navigation", { name: "Schedule views" }).getByRole("link", { name: "Cause list" }).click();
  await expect(page).toHaveURL(/\/app\/cause-list$/);
  await expect(page.getByRole("heading", { level: 1, name: "Cause list" })).toBeVisible();
  await page.getByRole("navigation", { name: "Schedule views" }).getByRole("link", { name: "Calendar" }).click();
  await expect(page).toHaveURL(/\/app\/calendar$/);
  await expect(
    page.getByRole("navigation", { name: "Schedule views" }).getByRole("link", { name: "Calendar" }),
  ).toHaveAttribute("aria-current", "page");
});

test("[local-only] a group opened for the current page closes again on leaving, unless the person opened it", async ({ page }) => {
  const tenant = await freshTenant(page);
  await page.setViewportSize({ width: 1366, height: 800 });
  await signIn(page, tenant);
  const sidebar = page.getByRole("complementary", { name: "Primary navigation" });
  const settings = sidebar.getByRole("link", { name: "Settings", exact: true });

  // Arriving on an Admin sub-page highlights Settings in the flat sidebar.
  await page.goto("/app/admin/judge-aliases");
  await expect(page.getByRole("heading", { level: 1, name: "Judge aliases" })).toBeVisible();
  await expect(settings).toHaveAttribute("aria-current", "page");
  // Leaving moves the active indicator to the new hub.
  await sidebar.getByRole("link", { name: "Matters", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/matters$/);
  await expect(settings).not.toHaveAttribute("aria-current", "page");
  await expect(sidebar.getByRole("link", { name: "Matters", exact: true })).toHaveAttribute("aria-current", "page");
  // Opening Settings reaches Workflows, Notifications, Security and Admin in one place.
  await settings.click();
  await expect(page).toHaveURL(/\/app\/settings$/);
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await expect(page.getByTestId("settings-group-admin")).toBeVisible();
});

test("[local-only] the landing page leads with the work waiting and the user menu holds the personal pages", async ({ page }) => {
  const tenant = await freshTenant(page);
  // A workspace with a matter: one without any shows the first steps instead.
  await newMatter(page, tenant, "Landing page matter");
  await page.setViewportSize({ width: 1366, height: 800 });
  await signIn(page, tenant);
  expect(new URL(page.url()).pathname, "Home stays at /app without redirecting").toBe("/app");
  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();

  const needsYou = page.getByRole("region", { name: "Needs you" });
  await expect(needsYou.getByRole("link")).toHaveCount(4);
  await expect(needsYou.getByTestId("home-tile-tasks")).toContainText("Nothing due");
  await expect(needsYou.getByTestId("home-tile-hearings")).toHaveAttribute("href", "#today-hearings");
  await expect(page.getByText(/Authorities indexed/i)).toHaveCount(0);
  await expect(page.getByTestId("today-finish-setup")).toBeVisible();
  await page.getByRole("button", { name: "Dismiss Finish setup" }).click();
  await expect(page.getByTestId("today-finish-setup")).toHaveCount(0);
  await needsYou.getByTestId("home-tile-tasks").click();
  await expect(page).toHaveURL(/\/app#today-tasks$/);
  await page.goto("/app/today");
  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();

  // R5: Ask sits in the topbar beside search, and User guide lives solely in the avatar menu.
  await expect(page.getByTestId("topbar-ask-link")).toHaveAttribute("href", "/app/assistant");
  for (const [item, path, heading] of [
    ["Notifications", "/app/notification-preferences", "Notifications"],
    ["User guide", "/app/guide", /./],
    ["Settings", "/app/settings", "Settings"],
    ["Admin", "/app/admin", /./],
  ] as const) {
    await page.getByRole("button", { name: "Open user menu" }).click();
    await page.getByRole("menuitem", { name: item, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.locator("main h1").first()).toHaveText(heading);
  }
});

test("[local-only] the search box finds a page, a matter and a client, and Enter still opens Research", async ({ page }) => {
  const tenant = await freshTenant(page);
  const word = `Kestrel${randomUUID().slice(0, 6)}`;
  const matter = await newMatter(page, tenant, `${word} supply dispute`);
  const client = await body<{ id: string }>(
    await page.request.post(`${apiBaseUrl}/api/clients/`, {
      headers: tenant.headers,
      data: { name: `${word} Holdings`, client_type: "corporate" },
    }),
    "Client",
  );
  await page.setViewportSize({ width: 1366, height: 800 });
  await signIn(page, tenant);

  // One search box in the top bar; Ctrl+K puts the cursor in it.
  await expect(page.locator('[aria-label="Workspace search"]')).toHaveCount(1);
  await page.keyboard.press("Control+k");
  await expect(search(page)).toBeFocused();

  let list = await searchFor(page, word);
  await expect(list.getByRole("group", { name: "Matters" }).getByRole("option")).toHaveText([
    new RegExp(`${word} supply dispute.*${matter.code}`),
  ]);
  await expect(list.getByRole("group", { name: "Clients" }).getByRole("option")).toHaveText([`${word} Holdings`]);
  // The box stays inside the window.
  const box = await list.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(1366);
  await list.getByRole("group", { name: "Matters" }).getByRole("option").click();
  await expect(page).toHaveURL(new RegExp(`/app/matters/${matter.id}$`));

  list = await searchFor(page, word);
  await list.getByRole("group", { name: "Clients" }).getByRole("option").click();
  await expect(page).toHaveURL(new RegExp(`/app/clients/${client.id}$`));

  // A page, picked with the keyboard.
  list = await searchFor(page, "judge aliases");
  await expect(list.getByRole("group", { name: "Pages" }).getByRole("option")).toHaveText([/^Judge aliases/]);
  await page.keyboard.press("ArrowDown");
  await expect(list.getByRole("option", { selected: true })).toHaveText(/^Judge aliases/);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/app\/admin\/judge-aliases$/);

  // Enter with nothing picked opens Research with the typed words.
  await searchFor(page, "section 138 dishonour");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/app\/research\?q=section%20138%20dishonour$/);
});

test("[local-only] the search box never shows a matter the person is walled from", async ({ page, browser }) => {
  const tenant = await freshTenant(page);
  const word = `Osprey${randomUUID().slice(0, 6)}`;
  const open = await newMatter(page, tenant, `${word} open matter`);
  const walled = await newMatter(page, tenant, `${word} walled merger`);
  const memberEmail = `member-${randomUUID()}@example.com`;
  const memberPassword = `Synthetic!${randomUUID()}`;
  const member = await body<{ membership_id: string }>(
    await page.request.post(`${apiBaseUrl}/api/companies/current/users`, {
      headers: tenant.headers,
      data: { full_name: "Walled Member", email: memberEmail, role: "member", password: memberPassword },
    }),
    "Member",
  );
  await body(
    await page.request.post(`${apiBaseUrl}/api/matters/${walled.id}/access/walls`, {
      headers: tenant.headers,
      data: { excluded_membership_id: member.membership_id, reason: "Conflict." },
    }),
    "Ethical wall",
  );

  // Positive control: the owner's search shows both matters.
  await page.setViewportSize({ width: 1366, height: 800 });
  await signIn(page, tenant);
  const ownerList = await searchFor(page, word);
  await expect(ownerList.getByRole("group", { name: "Matters" }).getByRole("option")).toHaveCount(2);
  await expect(ownerList).toContainText("walled merger");

  // The walled member sees the open matter only, by any of its words.
  const memberContext = await browser.newContext({ viewport: { width: 1366, height: 800 } });
  const memberPage = await memberContext.newPage();
  // Each search also waits for, and keeps, the server's own answer to those
  // exact words, so the check below reads what reached this browser.
  const matterResponses: string[] = [];
  async function memberSearch(words: string): Promise<Locator> {
    const answered = memberPage.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === "/api/matters/" && url.searchParams.get("q") === words;
    });
    const list = await searchFor(memberPage, words);
    const response = await answered;
    expect(response.status(), `matter search for ${words}`).toBe(200);
    matterResponses.push(await response.text());
    return list;
  }
  await signIn(memberPage, { slug: tenant.slug, email: memberEmail, password: memberPassword });
  const memberList = await memberSearch(word);
  await expect(memberList.getByRole("group", { name: "Matters" }).getByRole("option")).toHaveText([
    new RegExp(`${word} open matter.*${open.code}`),
  ]);
  await expect(memberList).not.toContainText("walled merger");
  // Searching by the hidden matter's own words or code finds nothing. The
  // box repeats what was typed, so the proof is the missing Matters group
  // and the responses checked below, not the absence of the typed words.
  for (const words of ["walled merger", walled.code]) {
    const list = await memberSearch(words);
    await expect(list.getByRole("group", { name: "Matters" })).toHaveCount(0);
    await expect(memberPage.getByText(`No matching records found for “${words}”.`)).toBeVisible();
  }
  // Not hidden by the page: the walled matter never reached this browser.
  expect(matterResponses).toHaveLength(3);
  expect(matterResponses.some((text) => text.includes(open.id)), "the open matter did arrive").toBe(true);
  for (const text of matterResponses) {
    expect(text).not.toContain("walled merger");
    expect(text).not.toContain(walled.id);
    expect(text).not.toContain(walled.code);
  }
  await memberContext.close();
});

test("[mobile][local-only] the phone drawer shows the daily links, opens a group, and search fits the screen", async ({ page }) => {
  const tenant = await freshTenant(page);
  const word = `Heron${randomUUID().slice(0, 6)}`;
  await newMatter(page, tenant, `${word} phone matter`);
  await page.setViewportSize({ width: 360, height: 800 });
  await signIn(page, tenant);

  await page.getByTestId("mobile-nav-trigger").click();
  const drawer = page.getByRole("dialog", { name: "Workspace navigation" });
  await expect(drawer.getByTestId("sidebar-primary").getByRole("link")).toHaveText(DAILY);
  await expect(drawer.getByTestId("sidebar-nav-scroller").getByRole("link")).toHaveCount(DAILY.length + 2);
  await drawer.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect(drawer).toBeHidden();
  await expect(page).toHaveURL(/\/app\/calendar$/);

  // Switch to Cause list via Schedule views and verify it stays inside a 360px screen.
  const views = page.getByRole("navigation", { name: "Schedule views" });
  await views.getByRole("link", { name: "Cause list" }).click();
  await expect(page).toHaveURL(/\/app\/cause-list$/);
  await expect(views.getByRole("link", { name: "Cause list" })).toHaveAttribute("aria-current", "page");
  const strip = await views.boundingBox();
  expect(strip!.x).toBeGreaterThanOrEqual(0);
  expect(strip!.x + strip!.width).toBeLessThanOrEqual(360);
  await expectNothingOffScreenSideways(views, "The schedule switcher stays inside the phone screen");

  const list = await searchFor(page, word);
  await expect(list.getByRole("group", { name: "Matters" }).getByRole("option")).toHaveCount(1);
  const box = await list.boundingBox();
  expect(box!.x, "Results start inside the screen").toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width, "Results end inside the screen").toBeLessThanOrEqual(360);
  await list.getByRole("group", { name: "Matters" }).getByRole("option").tap();
  await expect(page).toHaveURL(/\/app\/matters\/[0-9a-f-]+$/);
});
