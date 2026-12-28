import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when the body calls it.
import "./support/env";

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./saas-pinelabs-billing-wallet.body.cjs") =>
  require("./saas-pinelabs-billing-wallet.body.cjs");

test.describe("SaaS Billing — Pine Labs Checkout, Wallet, UPI AutoPay & Tax Filings", () => {
  test.setTimeout(120_000);

  test(
    "renders prepaid wallet GST breakdown, UPI AutoPay, GSTR-2B seller entity, GST profile save, and enforces iOS 403 fence",
    async ({ page }) => body().pineLabsWalletGstAndIosFence({ page }),
  );
});
