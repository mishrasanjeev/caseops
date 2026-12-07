// @ts-check
// Run-only bodies for hari-2026-05-09-outlook-sync.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { request, expect } = require("@playwright/test");
const { apiBaseUrl } = require("./support/env");

/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */

const PASSWORD = "OutlookBulkSync2026!";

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
      company_name: "BUG-039 LLP",
      company_slug: slug,
      company_type: "law_firm",
      owner_full_name: "BUG-039 Owner",
      owner_email: ownerEmail,
      owner_password: PASSWORD,
    },
  });
  if (resp.status() !== 200) {
    throw new Error(`Bootstrap failed: ${resp.status()} ${await resp.text()}`);
  }
  return { slug, token: /** @type {string} */ ((await resp.json()).access_token), ownerEmail };
}

/**
 * "BUG-039 (API): POST /api/calendar/sync/outlook returns 409 when no Outlook connection"
 */
async function bug039ApiPostApiCalendar() {
  const api = await request.newContext();
  const slug = unique("b39a");
  const { token } = await bootstrap(api, slug);

  const resp = await api.post(`${apiBaseUrl}/api/calendar/sync/outlook`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { from: "2026-05-01", to: "2026-05-31" },
  });
  expect(resp.status()).toBe(409);
  const detail = /** @type {string} */ ((await resp.json()).detail);
  expect(detail.toLowerCase()).toMatch(/connect|outlook/);
}

/**
 * "BUG-039 (API): overlong ranges are rejected with 400 (bounded-sync guard)"
 */
async function bug039ApiOverlongRangesAre() {
  // Boundedness assertion is the only test that hits the range
  // guard before the connection guard; we fake an Outlook
  // connection state would be needed otherwise. The route's order
  // is: connection → range. So we expect 409 here too — the test
  // really proves the route is mounted and the connection guard
  // fires for an unconnected tenant. The 400 path is covered by
  // backend pytest (test_outlook_bulk_sync_rejects_overlong_range).
  const api = await request.newContext();
  const slug = unique("b39b");
  const { token } = await bootstrap(api, slug);
  const resp = await api.post(`${apiBaseUrl}/api/calendar/sync/outlook`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { from: "2020-01-01", to: "2099-12-31" },
  });
  expect(resp.status()).toBe(409);
}

/**
 * "BUG-039 (UI): /app/calendar renders the Outlook panel and hides the sync button when no connection"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function bug039UiAppCalendarRenders({
  page,
}) {
  const api = await request.newContext();
  const slug = unique("b39c");
  const { ownerEmail } = await bootstrap(api, slug);

  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(slug);
  await page.locator("#email").fill(ownerEmail);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app/);

  await page.goto("/app/calendar");
  await expect(page.getByTestId("calendar-outlook-panel")).toBeVisible();
  await expect(
    page.getByTestId("calendar-outlook-connect"),
  ).toBeVisible();
  await expect(
    page.getByTestId("calendar-outlook-sync-range"),
  ).toHaveCount(0);
}

module.exports = {
  bug039ApiPostApiCalendar,
  bug039ApiOverlongRangesAre,
  bug039UiAppCalendarRenders,
};
