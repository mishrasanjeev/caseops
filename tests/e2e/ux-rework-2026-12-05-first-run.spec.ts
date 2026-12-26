/**
 * UX rework Phases 5 and 6 (FT-145): browser proof on the loopback stack.
 *
 *  - The owner of a workspace with no matter lands on three first steps and
 *    one button, which opens New matter directly. A person who merely cannot
 *    see any matter is not told the workspace is empty.
 *  - Sign-in asks for the work email first and a "workspace address".
 *  - Every surface this rework changed has no serious or critical finding
 *    under the automated WCAG 2.1 A and AA rules, with its menus open, at a
 *    laptop and a phone width. That is part of NFT-027, not all of it: no
 *    deployed build, no 200% zoom and no screen reader were used.
 *
 * Every case creates its own tenant, so nothing here can run against
 * production; the titles say so.
 */
import { randomUUID } from "node:crypto";

import { expect, test, type APIResponse, type Page, type Response } from "@playwright/test";

import { apiBaseUrl } from "./support/env";
import { loadAxeBuilder } from "./support/external-journey-loaders";
import { revealMatterTab } from "./support/matter-tabs";
import { openNewMatterDetails } from "./support/new-matter";
import { expectNothingOffScreenSideways } from "./support/overflow";
import { openAllSidebarGroups } from "./support/sidebar";

type Tenant = { slug: string; email: string; password: string; headers: Record<string, string> };

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

function requireLoopback(value: string): void {
  const url = new URL(value);
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    throw new Error("This spec creates tenants: loopback only.");
  }
}

async function body<T>(response: APIResponse | Response, label: string): Promise<T> {
  expect(response.ok(), `${label} must succeed (status ${response.status()}).`).toBe(true);
  return (await response.json()) as T;
}

async function freshTenant(page: Page): Promise<Tenant> {
  requireLoopback(apiBaseUrl);
  const slug = `uxp5-${randomUUID()}`;
  const email = `${slug}@example.com`;
  const password = `Synthetic!${randomUUID()}`;
  const actor = await body<{ access_token: string }>(
    await page.request.post(`${apiBaseUrl}/api/bootstrap/company`, {
      data: {
        company_name: "UX rework first run proof",
        company_slug: slug,
        company_type: "law_firm",
        owner_full_name: "First Run Owner",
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
  await page.locator("#email").fill(tenant.email);
  await page.locator("#company-slug").fill(tenant.slug);
  await page.locator("#password").fill(tenant.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
  await expect(page.getByRole("heading", { name: /Good to have you back/ })).toBeVisible();
}

async function newMatter(page: Page, tenant: Tenant, title: string): Promise<string> {
  const matter = await body<{ id: string }>(
    await page.request.post(`${apiBaseUrl}/api/matters/`, {
      headers: tenant.headers,
      data: {
        matter_code: `UXP5-${randomUUID().slice(0, 8)}`,
        title,
        client_name: "Proof Holdings",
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

/**
 * Zero serious or critical violations, with what was found spelled out when
 * there are some. A soft check: the sweep goes on to the next surface, so one
 * run reports every surface that fails, and the test still fails at the end.
 */
async function expectAccessible(page: Page, label: string): Promise<void> {
  // axe reads colours as they are at that instant. A fade, or a button still
  // easing out of its disabled look, gives it a blend that fails the contrast
  // rule for a moment. Scan the page at rest. Spinners never end, so wait only
  // for animations that do, and not for long.
  await page.evaluate(async () => {
    const finite = document.getAnimations().filter((animation) => {
      const timing = animation.effect?.getTiming();
      return timing !== undefined && Number.isFinite(timing.iterations ?? 1);
    });
    await Promise.race([
      Promise.allSettled(finite.map((animation) => animation.finished)),
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const results = await new (loadAxeBuilder())({ page }).withTags(AXE_TAGS).analyze();
  const blocking = results.violations
    .filter((violation) => violation.impact === "critical" || violation.impact === "serious")
    .map((violation) => ({
      rule: violation.id,
      help: violation.help,
      nodes: violation.nodes.slice(0, 5).map((node) => node.target.join(" ")),
    }));
  expect.soft(blocking, `${label} must have no serious or critical accessibility violation`).toEqual([]);
  // The check ran against a real page, not an empty document.
  expect(results.passes.length, `${label}: rules were evaluated`).toBeGreaterThan(10);
}

test("[local-only] a new workspace lands on three first steps and reaches its first matter in one click", async ({ page, browser }) => {
  const tenant = await freshTenant(page);
  await page.setViewportSize({ width: 1366, height: 800 });
  await signIn(page, tenant);
  expect(new URL(page.url()).pathname, "Home stays the landing page").toBe("/app");

  // Three steps and one button; no zeros, no empty lists.
  const steps = page.getByTestId("home-first-steps");
  await expect(steps.getByRole("heading", { level: 2, name: "Start with one matter" })).toBeVisible();
  await expect(steps.locator("ol > li")).toHaveCount(3);
  await expect(steps.locator("ol > li").nth(0)).toContainText("Create your first matter");
  await expect(steps.locator("ol > li").nth(1)).toContainText("Add its next hearing date");
  await expect(steps.locator("ol > li").nth(2)).toContainText("Upload its first document");
  await expect(page.locator("main").getByRole("link")).toHaveCount(1);
  await expect(page.getByTestId("home-needs-you")).toHaveCount(0);
  await expect(page.locator("main").getByText("Upcoming hearings")).toHaveCount(0);

  // The button opens New matter itself, and leaves a clean address behind.
  await steps.getByRole("link", { name: "Create a matter" }).click();
  const dialog = page.getByRole("dialog", { name: "New matter" });
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/\/app\/matters$/);
  await expect(dialog.getByTestId("new-matter-court-combobox")).toHaveValue("Delhi High Court");
  await dialog.getByLabel("Title", { exact: true }).fill("First matter");
  await dialog.getByLabel("Matter code", { exact: true }).fill(`UXP5-${randomUUID().slice(0, 8)}`);
  await dialog.getByLabel("Practice area", { exact: true }).fill("Commercial");
  const created = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/matters/" && response.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: "Create matter", exact: true }).click();
  await body(await created, "Create the first matter");
  await expect(dialog).toBeHidden();
  // A reload does not open the form again.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Matters", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // With a matter the workspace has work to show, and the steps are gone.
  await page.goto("/app");
  await expect(page.getByTestId("home-needs-you")).toBeVisible();
  await expect(page.getByTestId("home-first-steps")).toHaveCount(0);
  await expect(page.getByText("1 active matter, 0 in intake, 1 in this workspace.")).toBeVisible();

  // A colleague who can see none of the firm's matters is not told the
  // workspace is empty, and is not offered the first steps.
  const matters = await body<{ matters: { id: string }[] }>(
    await page.request.get(`${apiBaseUrl}/api/matters/`, { headers: tenant.headers }),
    "List the matters",
  );
  expect(matters.matters).toHaveLength(1);
  await body(
    await page.request.post(`${apiBaseUrl}/api/matters/${matters.matters[0].id}/access/restricted`, {
      headers: tenant.headers,
      data: { restricted: true },
    }),
    "Restrict the only matter",
  );
  const memberEmail = `member-${randomUUID()}@example.com`;
  const memberPassword = `Synthetic!${randomUUID()}`;
  await body(
    await page.request.post(`${apiBaseUrl}/api/companies/current/users`, {
      headers: tenant.headers,
      data: { full_name: "Unassigned Member", email: memberEmail, role: "member", password: memberPassword },
    }),
    "Member",
  );
  const memberContext = await browser.newContext({ viewport: { width: 1366, height: 800 } });
  const memberPage = await memberContext.newPage();
  await signIn(memberPage, { ...tenant, email: memberEmail, password: memberPassword });
  await expect(memberPage.getByText("No matters assigned to you yet")).toBeVisible();
  await expect(memberPage.getByTestId("home-first-steps")).toHaveCount(0);
  await expect(memberPage.getByText(/It has no matters yet/)).toHaveCount(0);
  await expect(memberPage.getByTestId("home-needs-you")).toBeVisible();
  await memberContext.close();
});

test("[local-only] sign-in asks for the work email first and for a workspace address, in plain words", async ({ page }) => {
  const tenant = await freshTenant(page);
  await page.setViewportSize({ width: 1366, height: 800 });
  await page.goto("/sign-in");

  const form = page.getByRole("form", { name: "Sign in" });
  await expect(form.getByRole("textbox", { name: "Work email" })).toBeVisible();
  const address = form.getByRole("textbox", { name: "Workspace address" });
  await expect(address).toHaveAttribute("id", "company-slug");
  await expect(page.getByText(/company slug/i)).toHaveCount(0);
  // Email, then workspace address, then password, in reading and tab order.
  const order = await form.locator("input").evaluateAll((inputs) => inputs.map((input) => input.id));
  expect(order).toEqual(["email", "company-slug", "password"]);

  // An empty address is refused in the same words.
  await form.getByRole("textbox", { name: "Work email" }).fill(tenant.email);
  await page.locator("#password").fill(tenant.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(form.getByText("Enter your workspace address.")).toBeVisible();
  await expect(address).toHaveAttribute("aria-invalid", "true");

  // And signing in with it works.
  await address.fill(tenant.slug);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
  await expect(page.getByRole("heading", { name: /Good to have you back/ })).toBeVisible();

  // The same words on the two other forms that ask for it, with the email first.
  await page.goto("/account/forgot-password");
  await expect(page.getByRole("textbox", { name: "Workspace address" })).toBeVisible();
  await expect(page.getByText(/slug/i)).toHaveCount(0);
  expect(
    await page.locator("form input:not([type=hidden])").evaluateAll((inputs) => inputs.map((input) => input.id)),
  ).toEqual(["email", "company-slug"]);

  await page.context().clearCookies();
  await page.goto("/sign-in");
  await page.getByTestId("tab-new-workspace").click();
  await expect(page.locator("#new-company-slug")).toBeVisible();
  await expect(page.getByLabel(/Workspace address/)).toHaveAttribute("id", "new-company-slug");
  await page.getByRole("button", { name: /Create workspace/i }).click();
  await expect(page.getByText("Choose a workspace address of 2 to 80 characters.")).toBeVisible();
  await expect(page.getByText(/slug/i)).toHaveCount(0);
});

test("[local-only] the surfaces this rework changed have no serious accessibility violation, with their menus open", async ({ page }) => {
  test.setTimeout(240_000);
  const tenant = await freshTenant(page);
  await page.setViewportSize({ width: 1366, height: 900 });

  await page.goto("/sign-in");
  await expect(page.getByRole("form", { name: "Sign in" })).toBeVisible();
  await expectAccessible(page, "Sign in");

  // An empty workspace: the first steps.
  await signIn(page, tenant);
  await expect(page.getByTestId("home-first-steps")).toBeVisible();
  await expectAccessible(page, "Home with the first steps");

  // The form, short and with More details open.
  await page.getByTestId("home-first-steps-create").click();
  const dialog = page.getByRole("dialog", { name: "New matter" });
  await expect(dialog.getByTestId("new-matter-court-combobox")).toHaveValue("Delhi High Court");
  await expectAccessible(page, "New matter, short form");
  await openNewMatterDetails(dialog);
  await expectAccessible(page, "New matter with More details open");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();

  const matterId = await newMatter(page, tenant, "Accessibility proof matter");

  // Home with work tiles, every sidebar group open, and the search list open.
  await page.goto("/app");
  await expect(page.getByTestId("home-needs-you")).toBeVisible();
  await openAllSidebarGroups(page.getByRole("complementary", { name: "Primary navigation" }));
  await expectAccessible(page, "Home with every sidebar group open");
  await page.getByRole("combobox", { name: "Search the workspace" }).fill("Accessibility");
  const panel = page.getByTestId("workspace-search-results");
  await expect(panel).toHaveAttribute("data-query", "Accessibility");
  await expect(panel).toHaveAttribute("aria-busy", "false");
  await expect(panel.getByRole("group", { name: "Matters" }).getByRole("option")).toHaveCount(1);
  await page.keyboard.press("ArrowDown");
  await expectAccessible(page, "The search box with results listed and one picked");
  await page.keyboard.press("Escape");

  // The user menu.
  await page.getByRole("button", { name: "Open user menu" }).click();
  await expect(page.getByRole("menuitem", { name: "Notifications", exact: true })).toBeVisible();
  await expectAccessible(page, "The user menu");
  await page.keyboard.press("Escape");

  // A matter: tabs closed, More open, and one of More's pages.
  await page.goto(`/app/matters/${matterId}`);
  await expect(page.getByTestId("matter-conflict-card")).toBeVisible();
  await expectAccessible(page, "Matter overview");
  await revealMatterTab(page, "Notices");
  await expectAccessible(page, "Matter overview with More open");
  await page.goto(`/app/matters/${matterId}/hearings`);
  await expect(page.getByTestId("matter-case-tracking-panel")).toBeVisible();
  await expectAccessible(page, "Matter Hearings tab");

  // The schedule pages with their switcher, and the Cause list on arrival.
  await page.goto("/app/cause-list");
  await expect(page.getByRole("navigation", { name: "Schedule views" })).toBeVisible();
  // Nothing is listed for tomorrow in this workspace, so the arrival list is empty.
  await expect(page.locator("main").getByText("No listed matters")).toBeVisible();
  await expectAccessible(page, "Cause list");
  await page.goto("/app/hearings");
  await expect(page.getByRole("heading", { level: 1, name: /^Hearings$/ })).toBeVisible();
  await expectAccessible(page, "Hearings");

  // Ask Workspace before a conversation, and the tax fields.
  await page.goto("/app/assistant");
  await expect(page.getByTestId("assistant-use-whole-workspace")).toBeVisible();
  await expectAccessible(page, "Ask Workspace before a conversation");
  await page.goto("/app/admin/matter-billing");
  await expect(page.getByLabel("CGST (%)")).toHaveValue("9");
  await expectAccessible(page, "Admin matter billing");
});

test("[mobile][local-only] on a phone the first steps, the drawer and a matter have no serious accessibility violation", async ({ page }) => {
  test.setTimeout(180_000);
  const tenant = await freshTenant(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await signIn(page, tenant);

  const steps = page.getByTestId("home-first-steps");
  await expect(steps).toBeVisible();
  await expectNothingOffScreenSideways(steps, "The first steps stay inside the phone screen");
  await expectAccessible(page, "Home with the first steps, phone");

  const matterId = await newMatter(page, tenant, "Phone accessibility matter");
  await page.goto("/app");
  await expect(page.getByTestId("home-needs-you")).toBeVisible();
  await page.getByTestId("mobile-nav-trigger").click();
  const drawer = page.getByRole("dialog", { name: "Workspace navigation" });
  await openAllSidebarGroups(drawer);
  await expectAccessible(page, "The phone drawer with every group open");
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();

  await page.goto(`/app/matters/${matterId}`);
  await expect(page.getByTestId("matter-header-facts")).toBeVisible();
  await revealMatterTab(page, "Timeline");
  await expectAccessible(page, "Matter with More open, phone");
});
