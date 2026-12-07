// @ts-check
// Run-only bodies for teams-admin.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { request, expect } = require("@playwright/test");
const { apiBaseUrl } = require("./support/env");

/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */

const PASSWORD = "TeamsPass123!";

/** @param {APIRequestContext} api @param {string} slug @returns {Promise<{ slug: string; token: string }>} */ async function bootstrap(
  api,
  slug,
) {
  const resp = await api.post(`${apiBaseUrl}/api/bootstrap/company`, {
    data: {
      company_name: "Teams Test LLP",
      company_slug: slug,
      company_type: "law_firm",
      owner_full_name: "Teams Owner",
      owner_email: `owner-${slug}@example.com`,
      owner_password: PASSWORD,
    },
  });
  if (resp.status() !== 200) {
    throw new Error(`Bootstrap failed: ${resp.status()} ${await resp.text()}`);
  }
  const body = /** @type {{ access_token: string }} */ ((await resp.json()));
  return { slug, token: body.access_token };
}

/** @param {string} prefix @returns {string} */ function unique(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * "create team via API, see row, delete, confirm removal"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function createTeamViaApiSeeRow({
  page,
}) {
  const api = await request.newContext();
  const slug = unique("ta");
  const { token } = await bootstrap(api, slug);
  const authHeaders = { Authorization: `Bearer ${token}` };

  // Create a team via the API. UI sign-in is only for the assertion.
  const teamSlug = `litigation-${Math.random().toString(36).slice(2, 6)}`;
  const teamName = "Litigation Team";
  const createResp = await api.post(`${apiBaseUrl}/api/teams/`, {
    headers: authHeaders,
    data: {
      name: teamName,
      slug: teamSlug,
      kind: "team",
      description: "Contentious matters — bail, commercial writs.",
    },
  });
  expect(createResp.status()).toBe(201);
  const team = /** @type {{ id: string }} */ ((await createResp.json()));

  // UI sign-in.
  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(slug);
  await page.locator("#email").fill(`owner-${slug}@example.com`);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app/);

  // Navigate to /app/admin/teams — row must be visible.
  await page.goto("/app/admin/teams");
  const list = page.getByTestId("teams-list");
  await expect(list).toBeVisible();
  await expect(list.getByText(teamName)).toBeVisible();
  await expect(list.getByText(teamSlug)).toBeVisible();

  // Delete the team via the UI button (data-testid includes slug). It asks
  // first (Aishwarya 2026-12-03); the team goes only after Delete team.
  await page.getByTestId(`team-delete-${teamSlug}`).click();
  const confirmDelete = page.getByRole("alertdialog", { name: `Delete team "${teamName}"?` });
  await expect(confirmDelete).toBeVisible();
  await confirmDelete.getByRole("button", { name: "Delete team", exact: true }).click();

  // Confirm removal — the row with that slug is gone.
  await expect(page.getByText(teamSlug)).toHaveCount(0, { timeout: 10_000 });

  // Double-check via API: the team no longer appears in the list.
  const listResp = await api.get(`${apiBaseUrl}/api/teams/`, {
    headers: authHeaders,
  });
  expect(listResp.status()).toBe(200);
  const body = /** @type {{ teams: Array<{ id: string; slug: string }>; }} */ ((await listResp.json()));
  expect(body.teams.find((t) => t.id === team.id)).toBeUndefined();
}

module.exports = {
  createTeamViaApiSeeRow,
};
