import { expect, request, test } from "@playwright/test";
import type { APIRequestContext, Page } from "@playwright/test";

import { apiBaseUrl } from "./support/env";

const PASSWORD = "PineLabsE2E123!";

function unique(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

async function bootstrapFirm(
  api: APIRequestContext,
  slug: string,
): Promise<{ slug: string; token: string; email: string }> {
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
  const body = (await resp.json()) as { access_token: string };
  return { slug, token: body.access_token, email };
}

async function signIn(page: Page, slug: string, email: string): Promise<void> {
  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(slug);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app/);
}

test.describe("SaaS Billing — Pine Labs Checkout, Wallet, UPI AutoPay & Tax Filings", () => {
  test.setTimeout(120_000);

  test("renders prepaid wallet GST breakdown, UPI AutoPay, GSTR-2B seller entity, GST profile save, and enforces iOS 403 fence", async ({
    page,
  }) => {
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

    const iosMandateResp = await api.post(
      `${apiBaseUrl}/api/billing/subscriptions/mandate`,
      {
        headers: iosHeaders,
        data: { plan_code: "solo_pro", interval: "month" },
      },
    );
    expect(iosMandateResp.status()).toBe(403);
    expect(await iosMandateResp.text()).toContain("ios_checkout_disabled");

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

    // Save buyer GSTIN & state for B2B tax invoices.
    await page.locator("#billing-gstin-input").fill("09ABCDE1234F1Z5");
    await page.locator("#billing-state-input").fill("Uttar Pradesh");
    await page.getByTestId("save-billing-profile-button").click();
    await expect(page.getByText(/Billing & GSTIN profile saved/i)).toBeVisible({
      timeout: 15_000,
    });
  });
});
