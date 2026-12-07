// @ts-check
// Run-only bodies for hari-2026-05-09-bug-032.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { request, expect } = require("@playwright/test");
const { apiBaseUrl } = require("./support/env");

/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */

const PASSWORD = "Bug032Order2026!";

/** @param {string} prefix @returns {string} */ function unique(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

/** @param {APIRequestContext} api @param {string} slug @returns {Promise<{ slug: string; token: string; ownerEmail: string }>} */ async function bootstrap(
  api,
  slug,
) {
  const ownerEmail = `owner-${slug}@example.com`;
  const resp = await api.post(`${apiBaseUrl}/api/bootstrap/company`, {
    data: {
      company_name: "BUG-032 LLP",
      company_slug: slug,
      company_type: "law_firm",
      owner_full_name: "BUG-032 Owner",
      owner_email: ownerEmail,
      owner_password: PASSWORD,
    },
  });
  if (resp.status() !== 200) {
    throw new Error(`Bootstrap failed: ${resp.status()} ${await resp.text()}`);
  }
  return { slug, token: /** @type {string} */ ((await resp.json()).access_token), ownerEmail };
}

/** @param {APIRequestContext} api @param {string} token @param {string} code @returns {Promise<string>} */ async function createMatter(
  api,
  token,
  code,
) {
  const resp = await api.post(`${apiBaseUrl}/api/matters/`, {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      title: `BUG-032 matter ${code}`,
      matter_code: code,
      practice_area: "criminal",
      forum_level: "high_court",
      status: "intake",
      court_name: "Delhi High Court",
    },
  });
  if (resp.status() !== 200) {
    throw new Error(`Matter create failed: ${resp.status()} ${await resp.text()}`);
  }
  return /** @type {string} */ ((await resp.json()).id);
}

/**
 * "BUG-032 (API): POST /api/matters/{id}/court-orders creates an order and surfaces in workspace"
 */
async function bug032ApiPostApiMatters() {
  const api = await request.newContext();
  const slug = unique("b32a");
  const { token } = await bootstrap(api, slug);
  const matterId = await createMatter(api, token, "B32A");

  const create = await api.post(
    `${apiBaseUrl}/api/matters/${matterId}/court-orders`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      data: {
        order_date: "2026-05-10",
        title: "Stay continued — bail application",
        summary: "Honble Court continued the interim stay.",
        source: "manual_upload",
        order_kind: "interim_order",
        is_interim_order: true,
        stay_status: "continued",
      },
    },
  );
  expect(create.status(), `expected 200, got ${await create.text()}`).toBe(200);
  const created = await create.json();
  expect(created.title).toBe("Stay continued — bail application");
  expect(created.stay_status).toBe("continued");
  expect(created.is_interim_order).toBe(true);

  // Workspace must include the new order — proves the documents-
  // page Linked-order selector will pick it up (same array).
  const workspace = await api.get(
    `${apiBaseUrl}/api/matters/${matterId}/workspace`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  expect(workspace.status()).toBe(200);
  const orders = /** @type {Array<{ id: string }>} */ ((await workspace.json()).court_orders);
  expect(orders.some((o) => o.id === created.id)).toBe(true);
}

/**
 * "BUG-032 (UI): Hearings page Orders-on-file card mounts the Add-order trigger"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function bug032UiHearingsPageOrders({
  page,
}) {
  const api = await request.newContext();
  const slug = unique("b32b");
  const { token, ownerEmail } = await bootstrap(api, slug);
  const matterId = await createMatter(api, token, "B32B");

  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(slug);
  await page.locator("#email").fill(ownerEmail);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app/);

  await page.goto(`/app/matters/${matterId}/hearings`);
  // Add-order trigger should be present (header + empty state →
  // at least 2). The dialog mount + happy-path field submission
  // is covered by the vitest page-test; here we verify the
  // route + mount on the deployed bundle.
  const triggers = page.getByTestId("add-court-order-open");
  await expect(triggers.first()).toBeVisible();
  await expect(await triggers.count()).toBeGreaterThanOrEqual(2);
}

module.exports = {
  bug032ApiPostApiMatters,
  bug032UiHearingsPageOrders,
};
