// @ts-check
// Run-only bodies for portal-invite-access.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { request, expect } = require("@playwright/test");
const { apiBaseUrl } = require("./support/env");

/** @typedef {import("@playwright/test").Page} Page */

const PASSWORD = "PortalInviteAccess2026!";

/** @param {string} prefix @returns {string} */ function unique(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

/** @param {Page} page @param {string} slug @param {string} email @returns {Promise<void>} */ async function signInOwner(page, slug, email) {
  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(slug);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: /^sign in$/i }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 30_000 });
}

/**
 * "owner invites client and outside counsel, both land on their scoped matter"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function ownerInvitesClientAndOutsideCounsel({
  page,
}) {
  const api = await request.newContext();
  const slug = unique("portal-access");
  const ownerEmail = `owner-${slug}@example.com`;

  const boot = await api.post(`${apiBaseUrl}/api/bootstrap/company`, {
    data: {
      company_name: "Portal Access E2E LLP",
      company_slug: slug,
      company_type: "law_firm",
      owner_full_name: "Portal Access Owner",
      owner_email: ownerEmail,
      owner_password: PASSWORD,
    },
  });
  expect(boot.status()).toBe(200);
  const token = /** @type {string} */ ((await boot.json()).access_token);

  const matterResp = await api.post(`${apiBaseUrl}/api/matters/`, {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      title: "Portal invite scoped matter",
      matter_code: unique("PIA").toUpperCase(),
      client_name: "Portal Client",
      opposing_party: "Portal Respondent",
      status: "intake",
      practice_area: "Commercial",
      forum_level: "high_court",
    },
  });
  expect(matterResp.status()).toBe(200);
  const matterId = /** @type {string} */ ((await matterResp.json()).id);

  await signInOwner(page, slug, ownerEmail);
  await page.goto("/app/admin");

  const clientEmail = `client-${slug}@example.com`;
  await page.getByTestId("portal-invite-name").fill("Client Contact");
  await page.getByTestId("portal-invite-email").fill(clientEmail);
  await page.getByTestId("portal-invite-role").selectOption("client");
  await page.locator("#portal-invite-matter").selectOption(matterId);
  await page.getByTestId("portal-invite-submit").click();
  await expect(page.getByText(/Client Contact invited/i)).toBeVisible();

  const ocEmail = `oc-${slug}@example.com`;
  await page.getByTestId("portal-invite-name").fill("Outside Counsel");
  await page.getByTestId("portal-invite-email").fill(ocEmail);
  await page.getByTestId("portal-invite-role").selectOption("outside_counsel");
  await page.locator("#portal-invite-matter").selectOption(matterId);
  await expect(page.getByTestId("portal-invite-can-upload")).toBeChecked();
  await expect(page.getByTestId("portal-invite-can-invoice")).toBeChecked();
  await page.getByTestId("portal-invite-submit").click();
  await expect(page.getByText(/Outside Counsel invited/i)).toBeVisible();

  await page.context().clearCookies();
  await page.goto("/portal/sign-in");
  await page.getByLabel(/workspace handle/i).fill(slug);
  await page.getByLabel(/^email$/i).fill(clientEmail);
  await page.getByTestId("portal-signin-submit").click();
  await page.waitForURL(/\/portal$/, { timeout: 30_000 });
  await expect(page.getByTestId(`portal-matter-${matterId}`)).toBeVisible();

  await page.context().clearCookies();
  await page.goto("/portal/sign-in");
  await page.getByLabel(/workspace handle/i).fill(slug);
  await page.getByLabel(/^email$/i).fill(ocEmail);
  await page.getByTestId("portal-signin-submit").click();
  await page.waitForURL(/\/portal\/oc$/, { timeout: 30_000 });
  await expect(page.getByTestId(`portal-oc-matter-${matterId}`)).toBeVisible();

  const health = await api.get(`${apiBaseUrl}/api/health`, {
    timeout: 5_000,
  });
  expect(health.status(), await health.text()).toBe(200);
  await api.dispose();
}

module.exports = {
  ownerInvitesClientAndOutsideCounsel,
};
