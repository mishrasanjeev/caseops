// @ts-check
// Run-only bodies for alerts-action-links-wallet-2026-12-29.spec.ts (#729).
"use strict";

const { expect } = require("@playwright/test");
const { apiBaseUrl } = require("./support/env");
const { runId } = require("./support/run-id");

/** @typedef {import("@playwright/test").APIResponse} APIResponse */
/** @typedef {import("@playwright/test").Page} Page */
/**
 * @typedef {{
 *   slug: string;
 *   email: string;
 *   password: string;
 *   membershipId: string;
 *   headers: Record<string, string>;
 *   isLiveProd: boolean;
 * }} Tenant
 */

/** @param {string} value */
function requireLoopback(value) {
  const url = new URL(value);
  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  ) {
    throw new Error("This regression spec bootstraps isolated tenants: loopback only.");
  }
}

/**
 * @template T
 * @param {APIResponse} response
 * @param {string} label
 * @returns {Promise<T>}
 */
async function readJson(response, label) {
  expect(
    response.ok(),
    `${label} failed with status ${response.status()}: ${await response.text().catch(() => "")}`,
  ).toBe(true);
  return /** @type {Promise<T>} */ (response.json());
}

/** @type {Tenant | null} */
let cachedTenant = null;

/**
 * @param {Page} page
 * @returns {Promise<Tenant>}
 */
async function bootstrapTenant(page) {
  if (cachedTenant) {
    return cachedTenant;
  }
  const envPassword = (process.env.CASEOPS_RAM_PROD_PASSWORD || "").trim();
  if (envPassword) {
    const slug = (process.env.CASEOPS_RAM_PROD_SLUG || "test-legal").trim();
    const email = (process.env.CASEOPS_RAM_PROD_EMAIL || "ram@testfirm.com").trim();
    const actor = /** @type {{ access_token: string; membership: { id: string } }} */ (
      await readJson(
        await page.request.post(`${apiBaseUrl}/api/auth/login`, {
          data: { company_slug: slug, email, password: envPassword },
        }),
        "Login configured tenant",
      )
    );
    cachedTenant = {
      slug,
      email,
      password: envPassword,
      membershipId: actor.membership.id,
      headers: {
        Authorization: `Bearer ${actor.access_token}`,
        "X-CaseOps-No-Paid-Providers": "1",
      },
      isLiveProd: true,
    };
    return cachedTenant;
  }
  requireLoopback(apiBaseUrl);
  const tag = runId();
  const slug = `alerts-${tag}`;
  const email = `${slug}@example.com`;
  const password = `Synthetic!${tag}9`;
  const actor = /** @type {{ access_token: string; membership: { id: string } }} */ (
    await readJson(
      await page.request.post(`${apiBaseUrl}/api/bootstrap/company`, {
        data: {
          company_name: `Alerts Action Links LLP ${tag}`,
          company_slug: slug,
          company_type: "law_firm",
          owner_full_name: "Alerts Counsel",
          owner_email: email,
          owner_password: password,
        },
      }),
      "Bootstrap isolated tenant",
    )
  );
  cachedTenant = {
    slug,
    email,
    password,
    membershipId: actor.membership.id,
    headers: {
      Authorization: `Bearer ${actor.access_token}`,
      "X-CaseOps-No-Paid-Providers": "1",
    },
    isLiveProd: false,
  };
  return cachedTenant;
}

/**
 * @param {Page} page
 * @param {Tenant} tenant
 */
async function submitSignInForm(page, tenant) {
  await page.locator("#company-slug").fill(tenant.slug);
  await page.locator("#email").fill(tenant.email);
  await page.locator("#password").fill(tenant.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

/** @param {{ page: Page }} fixtures */
async function notificationBellActionLinksAndDeepLinkSignIn({ page }) {
  const tenant = await bootstrapTenant(page);
  const tag = runId().slice(0, 6);

  // 1. Unauthenticated visit to a deep-linked /app/* URL preserves ?next= across sign-in.
  await page.goto("/app/admin/billing");
  await page.waitForURL(/\/sign-in/);
  const signInUrl = new URL(page.url());
  expect(signInUrl.searchParams.get("next")).toBe("/app/admin/billing");

  await submitSignInForm(page, tenant);
  await page.waitForURL(/\/app\/admin\/billing(?:[/?]|$)/, { timeout: 20_000 });

  // 2. Create a Matter + assigned Task so an immediate action-linked In-App alert is emitted.
  const matter = /** @type {{ id: string; matter_code: string }} */ (
    await readJson(
      await page.request.post(`${apiBaseUrl}/api/matters/`, {
        headers: tenant.headers,
        data: {
          matter_code: `MAT-ALRT-${tag}`,
          title: `Action Link Verification Matter ${tag}`,
          client_name: "Meridian Infra Holdings Ltd",
          opposing_party: "Apex Counterparty Private Limited",
          practice_area: "Commercial Litigation",
          forum_level: "high_court",
          court_name: "High Court of Delhi at New Delhi",
          status: "active",
        },
      }),
      "Create matter for action-linked alert",
    )
  );

  const taskTitle = `File urgent stay rejoinder ${tag}`;
  const task = /** @type {{ id: string }} */ (
    await readJson(
      await page.request.post(`${apiBaseUrl}/api/matters/${matter.id}/tasks`, {
        headers: tenant.headers,
        data: {
          title: taskTitle,
          priority: "high",
          owner_membership_id: tenant.membershipId,
        },
      }),
      "Create assigned task for action-linked alert",
    )
  );

  const expectedActionPath = `/app/matters/${matter.id}/tasks?task=${task.id}`;

  // 3. Verify canonical recipient-inbox API returns exact action_path & action_url.
  const inbox = /** @type {{ items: Array<{ id: string; title: string; status: string; action_path?: string | null; action_url?: string | null }> }} */ (
    await readJson(
      await page.request.get(`${apiBaseUrl}/api/recipient-inbox?view=active&limit=25`, {
        headers: tenant.headers,
      }),
      "Fetch recipient inbox",
    )
  );
  const createdAlert = inbox.items.find(
    (item) => item.action_path === expectedActionPath && item.title.includes(taskTitle),
  );
  expect(createdAlert, "Assigned task alert should appear in recipient inbox with exact action_path").toBeTruthy();
  if (!createdAlert) {
    throw new Error("Assigned task alert missing from recipient inbox");
  }
  expect(createdAlert.status).toBe("unread");
  expect(createdAlert.action_url).toContain(expectedActionPath);

  // 4. Open NotificationBell, click the action-linked alert, verify direct navigation + auto-mark-read.
  await page.goto("/app");
  await page.waitForURL(/\/app(?:[/?]|$)/);
  const bellTrigger = page.getByTestId("notification-bell-trigger");
  await expect(bellTrigger).toBeVisible({ timeout: 15_000 });
  await bellTrigger.click();

  const panel = page.getByTestId("notification-bell-panel");
  await expect(panel).toBeVisible({ timeout: 10_000 });

  const alertItem = page.getByTestId(`notification-bell-item-${createdAlert.id}`);
  await expect(alertItem).toBeVisible({ timeout: 10_000 });
  const alertLink = alertItem.getByRole("link", { name: createdAlert.title });
  await expect(alertLink).toHaveAttribute("href", expectedActionPath);

  await Promise.all([
    page.waitForURL(new RegExp(`/app/matters/${matter.id}/tasks\\?task=${task.id}`), {
      timeout: 20_000,
    }),
    alertLink.click(),
  ]);

  // Confirm server persisted status=read automatically when the alert link was clicked.
  await expect
    .poll(
      async () => {
        const refreshed = /** @type {{ items: Array<{ id: string; status: string }> }} */ (
          await readJson(
            await page.request.get(`${apiBaseUrl}/api/recipient-inbox?view=active&limit=25`, {
              headers: tenant.headers,
            }),
            "Re-fetch recipient inbox after click",
          )
        );
        return refreshed.items.find((item) => item.id === createdAlert.id)?.status ?? null;
      },
      { timeout: 10_000 },
    )
    .toBe("read");

  // 5. Dismiss the alert from NotificationBell and confirm it leaves the active inbox.
  await bellTrigger.click();
  await expect(panel).toBeVisible({ timeout: 10_000 });
  const dismissBtn = page
    .getByTestId(`notification-bell-item-${createdAlert.id}`)
    .getByRole("button", { name: `Dismiss ${createdAlert.title}` });
  await expect(dismissBtn).toBeVisible();
  await dismissBtn.click();
  await expect(page.getByTestId(`notification-bell-item-${createdAlert.id}`)).toHaveCount(0, {
    timeout: 10_000,
  });

  // Clean up synthetic matter on live production tenant.
  if (tenant.isLiveProd) {
    const latestMatterResp = await page.request
      .get(`${apiBaseUrl}/api/matters/${matter.id}`, { headers: tenant.headers })
      .catch(() => null);
    if (latestMatterResp && latestMatterResp.ok()) {
      const latestMatter = /** @type {{ status?: string; updated_at?: string }} */ (
        await latestMatterResp.json()
      );
      if (latestMatter.updated_at && latestMatter.status && latestMatter.status !== "disposed") {
        await page.request
          .patch(`${apiBaseUrl}/api/matters/${matter.id}/lifecycle/status`, {
            headers: tenant.headers,
            data: {
              to_status: "disposed",
              expected_from_status: latestMatter.status,
              expected_updated_at: latestMatter.updated_at,
              reason: "Automated Playwright QA matter cleanup.",
            },
          })
          .catch(() => {});
      }
    }
  }
}

/** @param {{ page: Page }} fixtures */
async function prepaidWalletPassbookRendersCleanly({ page }) {
  const tenant = await bootstrapTenant(page);

  await page.goto("/sign-in");
  await submitSignInForm(page, tenant);
  await page.waitForURL(/\/app(?:[/?]|$)/, { timeout: 20_000 });

  await page.goto("/app/admin/billing");
  await page.waitForURL(/\/app\/admin\/billing(?:[/?]|$)/);

  const walletSection = page.getByTestId("wallet-passbook-section");
  await expect(walletSection).toBeVisible({ timeout: 15_000 });
  await expect(walletSection).toContainText(/₹/);

  const ledger = /** @type {{ wallet_balance_minor: number; currency: string; entries: Array<{ category?: string; narration?: string; amount_minor: number }> }} */ (
    await readJson(
      await page.request.get(`${apiBaseUrl}/api/billing/wallet/ledger`, {
        headers: tenant.headers,
      }),
      "Fetch billing wallet ledger",
    )
  );
  expect(ledger.currency).toBe("INR");
  expect(typeof ledger.wallet_balance_minor).toBe("number");
  expect(Array.isArray(ledger.entries)).toBe(true);

  // When running against live production, verify universal app-link well-known endpoint if configured.
  if (tenant.isLiveProd) {
    const assetLinksResp = await page.request.get("/.well-known/assetlinks.json");
    if (assetLinksResp.status() === 200) {
      const payload = await assetLinksResp.json();
      expect(Array.isArray(payload)).toBe(true);
      expect(JSON.stringify(payload)).toContain("ai.caseops.mobile");
    }
  }
}

module.exports = {
  notificationBellActionLinksAndDeepLinkSignIn,
  prepaidWalletPassbookRendersCleanly,
};
