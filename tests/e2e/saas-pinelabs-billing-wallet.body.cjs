// @ts-check
// Run-only bodies for saas-pinelabs-billing-wallet.spec.ts.
"use strict";

const { expect, request } = require("@playwright/test");
const { apiBaseUrl } = require("./support/env");

/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */
/** @typedef {import("@playwright/test").Page} Page */

const PASSWORD = "PineLabsE2E123!";

/** @param {string} prefix */
function unique(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * @param {APIRequestContext} api
 * @param {string} slug
 * @returns {Promise<{ slug: string; token: string; email: string }>}
 */
async function bootstrapFirm(api, slug) {
  const email = `owner-${slug}@example.com`;
  const resp = await api.post(`${apiBaseUrl}/api/bootstrap/company`, {
    data: {
      company_name: "Pine Labs Checkout E2E LLP",
      company_slug: slug,
      company_type: "law_firm",
      owner_full_name: "Billing Admin",
      owner_email: email,
      owner_password: PASSWORD,
    },
  });
  expect(resp.status()).toBe(200);
  /** @type {{ access_token: string }} */
  const body = await resp.json();
  return { slug, token: body.access_token, email };
}

/**
 * @param {Page} page
 * @param {string} slug
 * @param {string} email
 */
async function signIn(page, slug, email) {
  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(slug);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app/);
}

/**
 * @param {{ page: Page }} args
 */
async function pineLabsWalletGstAndIosFence({ page }) {
  const api = await request.newContext();
  const slug = unique("plw");
  const { token, email } = await bootstrapFirm(api, slug);

  // 1. Server-side Apple App Store 3.1.1 fence rejects iOS checkout requests.
  const iosHeaders = {
    Authorization: `Bearer ${token}`,
    "X-CaseOps-Client-Platform": "ios",
  };
  const iosWalletResp = await api.post(`${apiBaseUrl}/api/billing/wallet/topup`, {
    headers: iosHeaders,
    data: { amount_minor: 100_000 },
  });
  expect(iosWalletResp.status()).toBe(403);
  expect(await iosWalletResp.text()).toContain("ios_checkout_disabled");

  const iosMandateResp = await api.post(`${apiBaseUrl}/api/billing/subscriptions/mandate`, {
    headers: iosHeaders,
    data: { plan_code: "solo_pro", interval: "month" },
  });
  expect(iosMandateResp.status()).toBe(403);
  expect(await iosMandateResp.text()).toContain("ios_checkout_disabled");

  // iOS Product Guide excludes billing sections & suggested queries (App Store 3.1.1).
  const iosGuideResp = await api.get(`${apiBaseUrl}/api/product-guide/catalog`, {
    headers: iosHeaders,
  });
  expect(iosGuideResp.status()).toBe(200);
  const iosGuideBody = await iosGuideResp.json();
  expect(
    (iosGuideBody.sections || []).some((/** @type {{ id?: string }} */ s) =>
      String(s.id || "").toLowerCase().includes("billing"),
    ),
  ).toBe(false);

  // Pine Labs return callback refuses open redirects and returns 303 back to CaseOps billing.
  const returnResp = await api.get(
    `${apiBaseUrl}/api/payments/pine-labs/return?checkout_session=nonexistent&next=https://evil.example`,
    { maxRedirects: 0 },
  );
  expect(returnResp.status()).toBe(303);
  const redirectLocation = returnResp.headers()["location"] || "";
  expect(redirectLocation).not.toContain("evil.example");
  expect(redirectLocation).toContain("/app/admin/billing");

  // 2. Web UI renders full billing, wallet + 18% GST, UPI AutoPay, and GSTR-2B summary.
  await signIn(page, slug, email);
  await page.goto("/app/admin/billing");

  const gstBreakdown = page.getByTestId("wallet-gst-breakdown");
  await expect(gstBreakdown).toBeVisible({ timeout: 20_000 });
  await expect(gstBreakdown).toContainText("₹1,000");
  await expect(gstBreakdown).toContainText("₹180");
  await expect(gstBreakdown).toContainText("₹1,180");

  await page.getByTestId("wallet-preset-2500").click();
  await expect(gstBreakdown).toContainText("₹2,950");

  await expect(page.getByTestId("subscribe-upi-mandate-button")).toBeVisible();

  const taxCard = page.getByTestId("tax-filing-summary-card");
  await expect(taxCard).toBeVisible();
  await expect(taxCard).toContainText("Orchestrum Technologies LLP");
  await expect(taxCard).toContainText("09AANCM5923C1ZD");

  // Save buyer GSTIN & state for B2B tax invoices and confirm persistence on reload.
  await page.locator("#billing-gstin-input").fill("09ABCDE1234F1Z5");
  await page.locator("#billing-state-input").fill("Uttar Pradesh");
  await page.getByTestId("save-billing-profile-button").click();
  await expect(page.getByText(/Billing & GSTIN profile saved/i)).toBeVisible({
    timeout: 15_000,
  });

  await page.reload();
  await expect(page.locator("#billing-gstin-input")).toHaveValue("09ABCDE1234F1Z5", {
    timeout: 15_000,
  });
}

module.exports = { pineLabsWalletGstAndIosFence };
