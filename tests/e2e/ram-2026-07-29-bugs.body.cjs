// @ts-check
// Run-only bodies for ram-2026-07-29-bugs.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { request, expect, test } = require("@playwright/test");
const { authenticateOrBootstrapLocalLegalTenant, LOCAL_LEGAL_PASSWORD } = require("./support/local-legal-tenant");
const { openSidebarGroup } = require("./support/sidebar");

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */

const COMPANY_SLUG = "legal";

const OWNER_EMAIL = "hari.gupta@gmail.com";

/** @type {APIRequestContext} */ let api;

/** @param {Page} page @returns {Promise<void>} */ async function signIn(page) {
  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(COMPANY_SLUG);
  await page.locator("#email").fill(OWNER_EMAIL);
  await page.locator("#password").fill(LOCAL_LEGAL_PASSWORD);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
}

const adminActions = /** @type {const} */ ([
  ["Notifications", "/app/admin/notifications"],
  ["Integrations", "/app/admin/integrations"],
  ["Provider ops", "/app/admin/provider-operations"],
  ["Outlook", "/app/admin/outlook"],
  ["Employees", "/app/admin/employees"],
  ["Roles", "/app/admin/roles"],
  ["Manage teams", "/app/admin/teams"],
  ["Judge aliases", "/app/admin/judge-aliases"],
]);

/**
 * beforeAll hook
 */
async function beforeAll() {
  api = await request.newContext();
  await authenticateOrBootstrapLocalLegalTenant(api, {
    companyName: "Legal - Ram July 29 local regression",
    ownerFullName: "Hari Gupta",
  });
}

/**
 * afterAll hook
 */
async function afterAll() {
  await api?.dispose();
}

/**
 * "BUG-001: Judge aliases remains discoverable in desktop and mobile navigation"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function bug001JudgeAliasesRemainsDiscoverable({
  page,
}) {
  await signIn(page);

  // R5: Admin pages sit inside the Settings hub (reached from the flat sidebar).
  await page.getByRole("complementary", { name: "Primary navigation" }).getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/settings$/);
  await expect(
    page.getByRole("link", { name: "Judge aliases", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Judge aliases", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/admin\/judge-aliases$/);
  await expect(page.getByRole("heading", { name: "Judge aliases" })).toBeVisible();

  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/app");
  await page.getByTestId("mobile-nav-trigger").click();
  const drawer = page.getByRole("dialog", { name: "Workspace navigation" });
  await drawer.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/settings$/);
  await expect(
    page.getByRole("link", { name: "Judge aliases", exact: true }),
  ).toBeVisible();
}

/**
 * "BUG-002: the full Admin action set stays visible and within the mobile viewport"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function bug002TheFullAdminAction({
  page,
}) {
  await signIn(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/app/admin");

  for (const [label, href] of adminActions) {
    const link = page.locator("main section").getByRole("link", { name: label, exact: true });
    await expect(link, `${label} should be rendered on mobile Admin`).toBeVisible();
    await expect(link).toHaveAttribute("href", href);
    const box = await link.boundingBox();
    expect(box, `${label} should have a layout box`).not.toBeNull();
    test.info().annotations.push({
      type: "mobile-layout",
      description: `${label}: x=${box?.x} width=${box?.width} right=${box ? box.x + box.width : "n/a"}`,
    });
    expect(/** @type {NonNullable<typeof box>} */ (box).x).toBeGreaterThanOrEqual(0);
    expect(/** @type {NonNullable<typeof box>} */ (box).x + /** @type {NonNullable<typeof box>} */ (box).width, `${label} should fit the 360px viewport`).toBeLessThanOrEqual(360);
  }
}

module.exports = { beforeAll, afterAll, bug001JudgeAliasesRemainsDiscoverable, bug002TheFullAdminAction };
