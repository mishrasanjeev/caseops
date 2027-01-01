// @ts-check
// Run-only bodies for platform-tour-2027-01-01.spec.ts (#729).
"use strict";

const { randomUUID } = require("node:crypto");
const { expect } = require("@playwright/test");
const { apiBaseUrl: defaultApiBaseUrl } = require("./support/env");

const apiBaseUrl =
  (process.env.CASEOPS_API_BASE_URL || "").trim().replace(/\/+$/, "") ||
  defaultApiBaseUrl;

/** @typedef {import("@playwright/test").APIResponse} APIResponse */
/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").Response} Response */
/** @typedef {{ slug: string; email: string; password: string }} Tenant */

/** @param {string} value */
function requireLoopback(value) {
  const url = new URL(value);
  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  ) {
    throw new Error("This spec creates isolated tenants: loopback only.");
  }
}

/**
 * @template T
 * @param {APIResponse | Response} response
 * @param {string} label
 * @returns {Promise<T>}
 */
async function bodyJson(response, label) {
  expect(
    response.ok(),
    `${label} must succeed (status ${response.status()}).`,
  ).toBe(true);
  return /** @type {Promise<T>} */ (response.json());
}

/**
 * @param {Page} page
 * @returns {Promise<Tenant>}
 */
async function freshTenant(page) {
  requireLoopback(apiBaseUrl);
  const slug = `tour-${randomUUID()}`;
  const email = `${slug}@example.com`;
  const password = `Synthetic!${randomUUID()}`;
  await bodyJson(
    await page.request.post(`${apiBaseUrl}/api/bootstrap/company`, {
      data: {
        company_name: "Platform Tour Chambers",
        company_slug: slug,
        company_type: "law_firm",
        owner_full_name: "Tour Owner",
        owner_email: email,
        owner_password: password,
      },
    }),
    "Fresh isolated tenant",
  );
  return { slug, email, password };
}

/**
 * @param {Page} page
 * @param {Tenant} tenant
 */
async function signIn(page, tenant) {
  await page.goto("/sign-in");
  await page.locator("#email").fill(tenant.email);
  await page.locator("#company-slug").fill(tenant.slug);
  await page.locator("#password").fill(tenant.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
  await expect(page.getByRole("heading", { level: 1, name: /^Today$/ })).toBeVisible();
}

/** @param {{ page: Page }} args */
async function pricingTalkToSalesAndHomepageCtaFragmentAnchors({ page }) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/pricing#pricing-request");
  await expect(page.getByTestId("plan-solo_pro")).toBeVisible();

  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(10);

  const talkToSales = page.getByRole("link", { name: /Talk to sales/i });
  await talkToSales.click();

  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
  expect(await page.evaluate(() => window.location.hash)).toBe("#pricing-request");
  const sectionTop = await page
    .locator("#pricing-request")
    .evaluate((el) => el.getBoundingClientRect().top);
  expect(
    sectionTop,
    "Sticky navigation must not overlap #pricing-request",
  ).toBeGreaterThanOrEqual(56);
  await expect(page.locator("#pricing-request").getByLabel("Full name")).toBeFocused();

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
  });
  await talkToSales.click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
  expect(await page.evaluate(() => window.location.hash)).toBe("#pricing-request");
  await expect(page.locator("#pricing-request").getByLabel("Full name")).toBeFocused();

  await page.evaluate(() => window.scrollTo(0, 0));
  await page
    .getByTestId("plan-solo_pro")
    .getByRole("button", { name: "Request plan" })
    .click();
  await expect(page.getByTestId("selected-plan-banner")).toContainText(
    "Selected plan: Solo Pro",
  );
  await expect(page.locator("#pricing-request").getByLabel("Full name")).toBeFocused();
  await page.getByRole("button", { name: "Clear selection" }).click();
  await expect(page.getByTestId("selected-plan-banner")).toHaveCount(0);

  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
  await page.setViewportSize({ width: 393, height: 851 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#cta");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page
    .locator("main")
    .getByRole("link", { name: /Request a demo/i })
    .first()
    .click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
  expect(await page.evaluate(() => window.location.hash)).toBe("#cta");
  await expect(page.locator("#cta").getByLabel("Full name")).toBeFocused();
}

/** @param {{ page: Page }} args */
async function interactivePlatformTourFirstLoginAndAnytimeRelaunch({ page }) {
  const tenant = await freshTenant(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await signIn(page, tenant);

  const card = page.getByTestId("platform-tour-card");
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute("role", "region");
  await expect(card).toHaveAttribute("data-tour-step", "today");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(card.getByTestId("platform-tour-on-screen")).toContainText(
    "You are on this screen",
  );
  // Desktop (>= 1280px): tour docks beside <main> so it never covers dashboard controls.
  const mainBox = await page.locator("main").boundingBox();
  const cardBox = await card.boundingBox();
  if (!mainBox || !cardBox) {
    throw new Error("Expected both <main> and platform-tour-card bounding boxes to exist");
  }
  expect(cardBox.x).toBeGreaterThanOrEqual(mainBox.x + mainBox.width - 1);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);

  await card.getByTestId("platform-tour-next").click();
  await expect(card).toHaveAttribute("data-tour-step", "matters");
  await card.getByTestId("platform-tour-open-screen").click();
  await expect(page).toHaveURL(/\/app\/matters$/);
  await expect(card).toBeVisible();
  await expect(card.getByTestId("platform-tour-on-screen")).toContainText(
    "You are on this screen",
  );

  await card.getByRole("button", { name: "Tour step 7: Search & Help" }).click();
  await expect(card).toHaveAttribute("data-tour-step", "search-guide");
  await card.getByTestId("platform-tour-finish").click();
  await expect(card).toHaveCount(0);

  await page.goto("/app");
  await expect(page.getByRole("heading", { level: 1, name: /^Today$/ })).toBeVisible();
  await expect(card).toHaveCount(0);

  await page.getByTestId("topbar-tour-trigger").click();
  await expect(card).toBeVisible();
  await card.getByTestId("platform-tour-dismiss").click();
  await expect(card).toHaveCount(0);

  await page.getByRole("button", { name: "Open user menu" }).click();
  await page.getByTestId("user-menu-tour").click();
  await expect(card).toBeVisible();
  await card.getByTestId("platform-tour-dismiss").click();
  await expect(card).toHaveCount(0);

  await page.goto("/app/guide");
  await expect(page.getByTestId("guide-start-tour")).toBeVisible();
  await page.getByTestId("guide-start-tour").click();
  await expect(card).toBeVisible();

  await page.setViewportSize({ width: 393, height: 851 });
  await expect(card).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
}

module.exports = {
  pricingTalkToSalesAndHomepageCtaFragmentAnchors,
  interactivePlatformTourFirstLoginAndAnytimeRelaunch,
};
