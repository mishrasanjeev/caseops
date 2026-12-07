// @ts-check
// Run-only bodies for research.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { expect } = require("@playwright/test");
const { apiBaseUrl } = require("./support/env");

/** @typedef {import("@playwright/test").ConsoleMessage} ConsoleMessage */
/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */

const PASSWORD = "ResearchPass123!";

/** @param {APIRequestContext} api @param {string} slug @returns {Promise<{ slug: string }>} */ async function bootstrap(
  api,
  slug,
) {
  const resp = await api.post(`${apiBaseUrl}/api/bootstrap/company`, {
    data: {
      company_name: "Research Test LLP",
      company_slug: slug,
      company_type: "law_firm",
      owner_full_name: "Research Owner",
      owner_email: `owner-${slug}@example.com`,
      owner_password: PASSWORD,
    },
  });
  if (resp.status() !== 200) {
    throw new Error(`Bootstrap failed: ${resp.status()} ${await resp.text()}`);
  }
  return { slug };
}

/** @param {string} prefix @returns {string} */ function unique(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * "search query renders result cards or the empty-state"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page" | "request">} fixtures
 */
async function searchQueryRendersResultCardsOr({
  page, request: api,
}) {
  const slug = unique("rs");
  await bootstrap(api, slug);

  // Track browser console errors — the post-condition is that the
  // page did not throw during the search round-trip. `invalid_token`
  // is a known regression signature from a misaligned auth flow and
  // must never surface in the body.
  /** @type {string[]} */ const consoleErrors = [];
  page.on("console", /** @param {ConsoleMessage} msg */ (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  // UI sign-in.
  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(slug);
  await page.locator("#email").fill(`owner-${slug}@example.com`);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app/);

  await page.goto("/app/research");
  await expect(
    page.getByRole("heading", { name: /Grounded legal research/i }),
  ).toBeVisible({ timeout: 15_000 });

  const input = page.getByTestId("research-query-input");
  await expect(input).toBeVisible();
  const query = "bail BNSS 483 triple test";
  await input.fill(query);
  const responsePromise = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/authorities/search"
    && response.request().method() === "POST"
    && response.request().postDataJSON()?.query === query,
  );
  await input.press("Enter");
  const response = await responsePromise;
  expect(response.status(), await response.text()).toBe(200);
  expect(await response.json()).toMatchObject({ query, results: expect.any(Array) });

  // The corpus banner can repeat the outcome; only the result heading owns it.
  const results = page.getByTestId("research-results");
  const emptyState = page.getByRole("heading", {
    level: 3, name: /^(No matching documents|Corpus unavailable|Index stale)$/i,
  });
  await expect(results.or(emptyState)).toBeVisible({ timeout: 30_000 });

  // Negative assertions: no `invalid_token` rendered, no console errors.
  await expect(page.getByText(/invalid_token/i)).toHaveCount(0);
  expect(
    consoleErrors.filter((e) => !/favicon|preload/i.test(e)),
  ).toEqual([]);
}

module.exports = {
  searchQueryRendersResultCardsOr,
};
