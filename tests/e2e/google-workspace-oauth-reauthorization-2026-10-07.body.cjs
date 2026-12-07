// @ts-check
// Run-only bodies for google-workspace-oauth-reauthorization-2026-10-07.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { expect, request } = require("@playwright/test");
const { apiBaseUrl } = require("./support/env");

/** @typedef {import("@playwright/test").Page} Page */

const localPassword = "WorkspaceReauth123!";

const now = "2026-10-07T00:00:00Z";

/** @param {Page} page @param {string} provider @returns {Promise<void>} */ async function signInFreshTenant(page, provider) {
  const slug = `workspace-reauth-${provider}-${Date.now().toString(36)}`;
  const email = `owner-${slug}@example.com`;
  const api = await request.newContext();
  const bootstrap = await api.post(`${apiBaseUrl}/api/bootstrap/company`, {
    data: {
      company_name: `Workspace reauth ${provider}`,
      company_slug: slug,
      company_type: "law_firm",
      owner_full_name: "Workspace Reauth Test",
      owner_email: email,
      owner_password: localPassword,
    },
  });
  expect(bootstrap.status(), await bootstrap.text()).toBe(200);
  await api.dispose();

  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(slug);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(localPassword);
  const login = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/auth/login" &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  const loginResponse = await login;
  expect(loginResponse.status(), await loginResponse.text()).toBe(200);
  await page.waitForURL(/\/app(?:[/?]|$)/);
}

/** @param {"connected" | "error"} connectionStatus */ function mailboxStatus(connectionStatus) {
  return {
    provider: "gmail",
    configured: true,
    webhook_configured: false,
    connections: [
      {
        id: "mailbox-connection",
        company_id: "test-company",
        membership_id: "test-membership",
        provider: "gmail",
        provider_account_id: "google-account",
        display_email: "connected@example.test",
        status: connectionStatus,
        scopes: [],
        connected_at: now,
        created_at: now,
        updated_at: now,
      },
    ],
  };
}

/** @param {"connected" | "error"} connectionStatus */ function driveStatus(connectionStatus) {
  return {
    provider: "google_drive",
    configured: true,
    connections: [
      {
        id: "drive-connection",
        company_id: "test-company",
        membership_id: "test-membership",
        provider: "google_drive",
        provider_account_id: "google-account",
        display_email: "connected@example.test",
        status: connectionStatus,
        scopes: [],
        connected_at: now,
        last_list_at: null,
        created_at: now,
        updated_at: now,
      },
    ],
  };
}

/**
 * "Gmail 409 keeps the user in the mailbox and offers reconnect"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function gmail409KeepsTheUserIn({ page }) {
  /** @type {"connected" | "error"} */ let connectionStatus = "connected";
  await signInFreshTenant(page, "gmail");
  await page.route("**/api/mailbox/gmail/status*", (route) =>
    route.fulfill({ json: mailboxStatus(connectionStatus) }),
  );
  await page.route("**/api/mailbox/imports**", (route) =>
    route.fulfill({
      json: {
        summary: {
          imported: 0,
          unmatched: 0,
          duplicate: 0,
          failed: 0,
          attachment_candidates: 0,
        },
        imports: [],
      },
    }),
  );
  await page.route("**/api/mailbox/gmail/import", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    connectionStatus = "error";
    await route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({
        detail: "Google authorization expired or was revoked. Reconnect this account.",
      }),
    });
  });

  await page.goto("/app/mailbox");
  const sync = page.getByRole("button", { name: "Sync Gmail" });
  await expect(sync).toBeEnabled();
  await sync.click();

  await expect(page).toHaveURL(/\/app\/mailbox$/);
  await expect(page.getByRole("button", { name: "Reconnect Gmail" })).toBeEnabled();
  await expect(sync).toBeDisabled();
}

/**
 * "Drive 409 keeps the user in the review queue and offers reconnect"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page">} fixtures
 */
async function drive409KeepsTheUserIn({ page }) {
  /** @type {"connected" | "error"} */ let connectionStatus = "connected";
  await signInFreshTenant(page, "drive");
  await page.route("**/api/drive/google/status*", (route) =>
    route.fulfill({ json: driveStatus(connectionStatus) }),
  );
  await page.route("**/api/drive/candidates**", (route) =>
    route.fulfill({ json: { pending_count: 0, candidates: [] } }),
  );
  await page.route("**/api/drive/google/candidates/sync", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    connectionStatus = "error";
    await route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({
        detail: "Google authorization expired or was revoked. Reconnect this account.",
      }),
    });
  });

  await page.goto("/app/drive");
  const sync = page.getByRole("button", { name: "Sync Google Drive" });
  await expect(sync).toBeEnabled();
  await sync.click();

  await expect(page).toHaveURL(/\/app\/drive$/);
  await expect(page.getByRole("button", { name: "Reconnect Google Drive" })).toBeEnabled();
  await expect(sync).toBeDisabled();
}

module.exports = {
  gmail409KeepsTheUserIn,
  drive409KeepsTheUserIn,
};
