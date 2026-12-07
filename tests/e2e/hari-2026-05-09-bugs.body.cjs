// @ts-check
// Run-only bodies for hari-2026-05-09-bugs.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { request, expect } = require("@playwright/test");
const { apiBaseUrl } = require("./support/env");

/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */

const PASSWORD = "HariBugs2026May!";

/** @param {APIRequestContext} api @param {string} slug @returns {Promise<{ slug: string; token: string; ownerEmail: string }>} */ async function bootstrap(
  api,
  slug,
) {
  const ownerEmail = `owner-${slug}@example.com`;
  const resp = await api.post(`${apiBaseUrl}/api/bootstrap/company`, {
    data: {
      company_name: "Hari 2026-05-09 LLP",
      company_slug: slug,
      company_type: "law_firm",
      owner_full_name: "Hari 2026-05-09 Owner",
      owner_email: ownerEmail,
      owner_password: PASSWORD,
    },
  });
  if (resp.status() !== 200) {
    throw new Error(`Bootstrap failed: ${resp.status()} ${await resp.text()}`);
  }
  return {
    slug,
    token: /** @type {string} */ ((await resp.json()).access_token),
    ownerEmail,
  };
}

/** @param {string} prefix @returns {string} */ function unique(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * "BUG-034 (API): catalog flags non-delegable caps and create rejects with 403"
 */
async function bug034ApiCatalogFlagsNon() {
  const api = await request.newContext();
  const slug = unique("b34a");
  const { token } = await bootstrap(api, slug);

  const catalog = await api.get(
    `${apiBaseUrl}/api/companies/current/capabilities`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  expect(catalog.status()).toBe(200);
  const body = /** @type {{ capabilities: Array<{ capability: string; owner_only: boolean; custom_role_delegable: boolean; protected_reason: string | null; }>; }} */ ((await catalog.json()));
  const byName = new Map(body.capabilities.map((row) => [row.capability, row]));

  for (const cap of [
    "email_templates:manage",
    "portal:invite",
    "portal:manage_grants",
  ]) {
    const row = byName.get(cap);
    expect(row, `${cap} missing from catalog`).toBeDefined();
    expect(/** @type {NonNullable<typeof row>} */ (row).owner_only, `${cap} should be protected, not owner-only`).toBe(false);
    expect(/** @type {NonNullable<typeof row>} */ (row).custom_role_delegable).toBe(false);
    expect(/** @type {NonNullable<typeof row>} */ (row).protected_reason).toBeTruthy();
  }

  // The catalog round-trip: server must reject the same caps it flags.
  for (const cap of [
    "email_templates:manage",
    "portal:invite",
    "portal:manage_grants",
  ]) {
    const create = await api.post(`${apiBaseUrl}/api/companies/current/roles`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { name: `Drift ${cap}`, permissions: [cap] },
    });
    expect(create.status(), `create with ${cap} expected 403`).toBe(403);
    const detail = /** @type {string} */ ((await create.json()).detail);
    expect(detail.toLowerCase()).toContain("protected");
  }
}

/**
 * "BUG-034 (UI): protected capabilities are disabled in admin/roles"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function bug034UiProtectedCapabilitiesAre({
  page,
}) {
  const api = await request.newContext();
  const slug = unique("b34b");
  const { ownerEmail } = await bootstrap(api, slug);

  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(slug);
  await page.locator("#email").fill(ownerEmail);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app/);

  await page.goto("/app/admin/roles");

  for (const cap of [
    "email_templates:manage",
    "portal:invite",
    "portal:manage_grants",
  ]) {
    const checkbox = page.getByTestId(`capability-${cap}`);
    await expect(checkbox).toBeVisible();
    await expect(checkbox).toBeDisabled();
    // The protected_reason text is rendered alongside the disabled
    // checkbox so the user knows why selection is blocked.
    await expect(page.getByTestId(`capability-${cap}-reason`)).toContainText(
      /non-delegable/i,
    );
  }

  // A normal delegable capability stays enabled.
  await expect(page.getByTestId("capability-matters:create")).toBeEnabled();
}

module.exports = {
  bug034ApiCatalogFlagsNon,
  bug034UiProtectedCapabilitiesAre,
};
