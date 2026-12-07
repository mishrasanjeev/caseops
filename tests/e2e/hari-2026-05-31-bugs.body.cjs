// @ts-check
// Run-only bodies for hari-2026-05-31-bugs.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { request, expect } = require("@playwright/test");
const { apiBaseUrl } = require("./support/env");

/** @typedef {import("@playwright/test").Route} Route */
/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */

const PASSWORD = "HariMay31Bugs!";

/** @param {APIRequestContext} api @param {string} slug @returns {Promise<{ slug: string; ownerEmail: string }>} */ async function bootstrap(
  api,
  slug,
) {
  const ownerEmail = `owner-${slug}@example.com`;
  const resp = await api.post(`${apiBaseUrl}/api/bootstrap/company`, {
    data: {
      company_name: "Hari 2026-05-31 LLP",
      company_slug: slug,
      company_type: "law_firm",
      owner_full_name: "Hari May 31 Owner",
      owner_email: ownerEmail,
      owner_password: PASSWORD,
    },
  });
  if (resp.status() !== 200) {
    throw new Error(`Bootstrap failed: ${resp.status()} ${await resp.text()}`);
  }
  return { slug, ownerEmail };
}

/** @param {string} prefix @returns {string} */ function unique(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

/** @param {Page} page @param {string} slug @param {string} email @returns {Promise<void>} */ async function signIn(page, slug, email) {
  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(slug);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app/);
}

const configuredStatus = {
  enabled: true,
  provider: "ecourtsindia",
  configured: true,
  reason: null,
};

/**
 * "BUG-042: configured search with zero results shows an explicit empty state"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function bug042ConfiguredSearchWithZero({
  page,
}) {
  const api = await request.newContext();
  const slug = unique("h531-empty");
  const { ownerEmail } = await bootstrap(api, slug);
  await signIn(page, slug, ownerEmail);

  await page.route("**/api/case-tracking/status", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(configuredStatus),
    }),
  );
  await page.route(/\/api\/case-tracking\/bookmarks(?:\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ bookmarks: [] }),
    }),
  );
  await page.route("**/api/case-tracking/search", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ provider: "ecourtsindia", results: [] }),
    }),
  );

  await page.goto("/app/case-tracking");
  await page.getByTestId("case-tracking-query").fill("Nonexistent Party Name");
  await page.getByTestId("case-tracking-search-submit").click();

  await expect(page.getByTestId("case-tracking-search-empty")).toBeVisible();
  await expect(page.getByTestId("case-tracking-search-empty")).toContainText(
    /No cases matched your search/i,
  );
}

/**
 * "BUG-042: provider error renders the backend detail verbatim"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function bug042ProviderErrorRendersThe({
  page,
}) {
  const api = await request.newContext();
  const slug = unique("h531-err");
  const { ownerEmail } = await bootstrap(api, slug);
  await signIn(page, slug, ownerEmail);

  const providerDetail =
    "eCourtsIndia provider is unavailable. Try again shortly.";
  await page.route("**/api/case-tracking/status", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(configuredStatus),
    }),
  );
  await page.route(/\/api\/case-tracking\/bookmarks(?:\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ bookmarks: [] }),
    }),
  );
  await page.route("**/api/case-tracking/search", (route) =>
    route.fulfill({
      status: 502,
      contentType: "application/json",
      body: JSON.stringify({ detail: providerDetail }),
    }),
  );

  await page.goto("/app/case-tracking");
  await page.getByTestId("case-tracking-query").fill("Example Petitioner");
  await page.getByTestId("case-tracking-search-submit").click();

  await expect(page.getByTestId("case-tracking-search-error")).toContainText(
    providerDetail,
  );
}

/**
 * "BUG-049: failed watchlist create renders the backend detail verbatim"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function bug049FailedWatchlistCreateRenders({
  page,
}) {
  const api = await request.newContext();
  const slug = unique("h531-wl-err");
  const { ownerEmail } = await bootstrap(api, slug);
  await signIn(page, slug, ownerEmail);

  await page.route("**/api/statutes/", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ statutes: [], total_section_count: 0 }),
    }),
  );
  await page.route("**/api/statutes/legal-updates/watchlists", /** @param {Route} route */ (route) => {
    if (route.request().method() === "POST") {
      return route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({
          detail: "Watchlist must include at least one bounded filter.",
        }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ watchlists: [] }),
    });
  });
  await page.route("**/api/statutes/legal-updates?**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ updates: [] }),
    }),
  );
  await page.route("**/api/statutes/legal-updates/digest-preview**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        generated_at: "2026-05-31T00:00:00Z",
        unread_count: 0,
        dismissed_count: 0,
        updates: [],
        delivery_status: "in_app_only",
        delivery_note: "In-app preview only.",
      }),
    }),
  );
  await page.route("**/api/statutes/legal-updates/source-records**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ records: [] }),
    }),
  );

  await page.goto("/app/statutes");
  await page.getByTestId("legal-update-name").fill("NI Act monitor");
  await page.getByTestId("legal-update-terms").fill("Section 138");
  await page.getByTestId("legal-update-create").click();

  await expect(page.getByTestId("legal-update-create-error")).toContainText(
    "Watchlist must include at least one bounded filter.",
  );
}

/**
 * "BUG-049: successful watchlist create persists into the list"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function bug049SuccessfulWatchlistCreatePersists({
  page,
}) {
  const api = await request.newContext();
  const slug = unique("h531-wl-ok");
  const { ownerEmail } = await bootstrap(api, slug);
  await signIn(page, slug, ownerEmail);

  const created = {
    id: "wl-created",
    company_id: "company-e2e",
    name: "NI Act monitor",
    practice_area: null,
    statute_id: null,
    jurisdiction: null,
    statute_terms: ["Section 138"],
    source_key: null,
    source_category: null,
    update_types: ["amendment", "notification"],
    since_date: null,
    until_date: null,
    matter_id: null,
    contract_id: null,
    is_archived: false,
    created_by_membership_id: "membership-e2e",
    created_at: "2026-05-31T00:00:00Z",
    updated_at: "2026-05-31T00:00:00Z",
    archived_at: null,
  };
  /** @type {unknown[]} */ let watchlists = [];

  await page.route("**/api/statutes/", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ statutes: [], total_section_count: 0 }),
    }),
  );
  await page.route("**/api/statutes/legal-updates/watchlists", /** @param {Route} route */ (route) => {
    if (route.request().method() === "POST") {
      watchlists = [created];
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify(created),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ watchlists }),
    });
  });
  await page.route("**/api/statutes/legal-updates?**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ updates: [] }),
    }),
  );
  await page.route("**/api/statutes/legal-updates/digest-preview**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        generated_at: "2026-05-31T00:00:00Z",
        unread_count: 0,
        dismissed_count: 0,
        updates: [],
        delivery_status: "in_app_only",
        delivery_note: "In-app preview only.",
      }),
    }),
  );
  await page.route("**/api/statutes/legal-updates/source-records**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ records: [] }),
    }),
  );

  await page.goto("/app/statutes");
  await page.getByTestId("legal-update-name").fill("NI Act monitor");
  await page.getByTestId("legal-update-terms").fill("Section 138");
  await page.getByTestId("legal-update-create").click();

  await expect(page.getByText("NI Act monitor").first()).toBeVisible();
  await expect(page.getByTestId("legal-update-create-error")).toHaveCount(0);
}

module.exports = {
  bug042ConfiguredSearchWithZero,
  bug042ProviderErrorRendersThe,
  bug049FailedWatchlistCreateRenders,
  bug049SuccessfulWatchlistCreatePersists,
};
