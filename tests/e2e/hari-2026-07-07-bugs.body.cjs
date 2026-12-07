// @ts-check
// Run-only bodies for hari-2026-07-07-bugs.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { request, expect } = require("@playwright/test");
const { apiBaseUrl } = require("./support/env");

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */

const PASSWORD = "Hari0707Pass123!";

/** @param {string} prefix @returns {string} */ function unique(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

/** @param {Awaited<ReturnType<APIRequestContext["post"]>>} response @param {string} label */ async function expectOk(response, label) {
  expect(response.ok(), `${label}: ${response.status()} ${await response.text()}`).toBe(true);
}

/** @param {APIRequestContext} api @param {string} slug @returns {Promise<{ token: string; ownerEmail: string }>} */ async function bootstrap(
  api,
  slug,
) {
  const ownerEmail = `owner-${slug}@example.com`;
  const response = await api.post(`${apiBaseUrl}/api/bootstrap/company`, {
    data: {
      company_name: `Hari 2026-07-07 ${slug}`,
      company_slug: slug,
      company_type: "law_firm",
      owner_full_name: "Hari 0707 Owner",
      owner_email: ownerEmail,
      owner_password: PASSWORD,
    },
  });
  await expectOk(response, "bootstrap");
  return { token: /** @type {string} */ ((await response.json()).access_token), ownerEmail };
}

/** @param {Page} page @param {string} slug @param {string} email @returns {Promise<void>} */ async function signIn(page, slug, email) {
  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(slug);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app/);
}

/** @param {APIRequestContext} api @param {string} token @param {string} name @returns {Promise<string>} */ async function createClient(
  api,
  token,
  name,
) {
  const response = await api.post(`${apiBaseUrl}/api/clients/`, {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      name,
      client_type: "corporate",
    },
  });
  await expectOk(response, "create client");
  return (/** @type {{ id: string }} */ ((await response.json()))).id;
}

/** @param {APIRequestContext} api @param {string} token @param {string} code @param {string} opposingParty @returns {Promise<string>} */ async function createMatter(
  api,
  token,
  code,
  opposingParty,
) {
  const response = await api.post(`${apiBaseUrl}/api/matters/`, {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      title: `Conflict review ${code}`,
      matter_code: code,
      client_name: "Neutral Local Client",
      opposing_party: opposingParty,
      practice_area: "litigation",
      forum_level: "high_court",
      court_name: "Delhi High Court",
      status: "intake",
      description: "Regression matter for the optional conflict-review workflow.",
    },
  });
  await expectOk(response, "create matter");
  return (/** @type {{ id: string }} */ ((await response.json()))).id;
}

/**
 * "client-backed conflict scan stays usable but does not block activation"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function clientBackedConflictScanStaysUsable({
  page,
}) {
  const api = await request.newContext();
  const slug = unique("hari-0707");
  const { token, ownerEmail } = await bootstrap(api, slug);
  const existingClient = unique("Conflict Probe Client");
  await createClient(api, token, existingClient);
  const matterId = await createMatter(
    api,
    token,
    unique("H0707").toUpperCase(),
    existingClient,
  );
  await api.dispose();

  await signIn(page, slug, ownerEmail);
  await page.goto(`/app/matters/${matterId}`);

  const conflictCard = page.getByTestId("matter-conflict-card");
  await expect(conflictCard).toBeVisible();
  await expect(conflictCard).toContainText("No conflict check has been run yet.");

  await conflictCard.getByTestId("conflict-run-open").click();
  await page.getByTestId("conflict-run-opposing").fill(existingClient);
  const runResponse = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/matters/${matterId}/conflict-checks`) &&
      response.request().method() === "POST",
  );
  await page.getByTestId("conflict-run-submit").click();
  expect((await runResponse).status()).toBe(200);
  await expect(conflictCard.getByTestId("conflict-status-pending")).toBeVisible();
  await expect(conflictCard).toContainText(existingClient);
  await expect(conflictCard).toContainText("client");

  await page.getByTestId("matter-edit-open").click();
  await page.getByTestId("matter-edit-status").selectOption("active");
  await expect(page.getByTestId("matter-edit-active-conflict-hint")).toHaveCount(0);

  const activation = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/matters/${matterId}`) &&
      response.request().method() === "PATCH",
  );
  await page.getByTestId("matter-edit-save").click();
  const activationResponse = await activation;
  expect(activationResponse.status()).toBe(200);
  expect((/** @type {{ status: string }} */ ((await activationResponse.json()))).status).toBe(
    "active",
  );
  await expect(page.getByTestId("matter-edit-form")).toBeHidden();
  await expect(page.getByTestId("matter-edit-conflict-gate")).toHaveCount(0);

  const clearResponse = page.waitForResponse(
    (response) =>
      response.url().includes("/api/conflict-checks/") &&
      response.request().method() === "PATCH",
  );
  await conflictCard.getByTestId("conflict-resolve-clear").click();
  expect((await clearResponse).status()).toBe(200);
  await expect(conflictCard.getByTestId("conflict-status-cleared")).toBeVisible();
}

module.exports = {
  clientBackedConflictScanStaysUsable,
};
