import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertAndroidCheckoutPlatform,
  computeWalletTopupBreakdown,
  createMobileBillingRepository,
  formatInrMinor,
  isInAppCheckoutAllowedForPlatform,
  isSafeCheckoutRedirectUrl,
} from "./billing.ts";
import { JsonTransport } from "../network/http.ts";
import type { AuthorizedRequest } from "./repository.ts";

test("platform checkout fence allows Android only and strictly blocks iOS", () => {
  assert.equal(isInAppCheckoutAllowedForPlatform("android"), true);
  assert.equal(isInAppCheckoutAllowedForPlatform("ANDROID"), true);
  assert.equal(isInAppCheckoutAllowedForPlatform("ios"), false);
  assert.equal(isInAppCheckoutAllowedForPlatform("iOS"), false);
  assert.equal(isInAppCheckoutAllowedForPlatform("web"), false);
  assert.equal(isInAppCheckoutAllowedForPlatform(""), false);

  assert.doesNotThrow(() => assertAndroidCheckoutPlatform("android"));
  assert.throws(
    () => assertAndroidCheckoutPlatform("ios"),
    /not available on this platform/i,
  );
});

test("wallet top-up computes exact GST-exclusive 18% breakdown (₹1,000 + ₹180 = ₹1,180)", () => {
  const res = computeWalletTopupBreakdown(100_000);
  assert.deepEqual(res, {
    wallet_credit_minor: 100_000,
    gst_minor: 18_000,
    total_payable_minor: 118_000,
  });
  assert.equal(formatInrMinor(118_000), "₹1,180.00");
  assert.deepEqual(computeWalletTopupBreakdown(-500), {
    wallet_credit_minor: 0,
    gst_minor: 0,
    total_payable_minor: 0,
  });
});

test("checkout redirect URL guard permits only HTTPS URLs", () => {
  assert.equal(
    isSafeCheckoutRedirectUrl("https://checkout.pluralonline.com/order/123"),
    true,
  );
  assert.equal(isSafeCheckoutRedirectUrl("http://checkout.pluralonline.com"), false);
  assert.equal(isSafeCheckoutRedirectUrl("javascript:alert(1)"), false);
  assert.equal(isSafeCheckoutRedirectUrl("not-a-url"), false);
  assert.equal(isSafeCheckoutRedirectUrl(null), false);
  assert.equal(isSafeCheckoutRedirectUrl(""), false);
});

test("iOS mobile billing repository refuses all checkout, wallet top-up, mandate, and pay-link mutations before network", async () => {
  let calls = 0;
  const stub: AuthorizedRequest = async <T,>() => {
    calls++;
    return {} as T;
  };
  const repo = createMobileBillingRepository(stub, "ios");

  assert.equal(repo.checkoutAllowed, false);
  await assert.rejects(
    () => repo.createWalletTopup({ amount_minor: 100_000 }),
    /not available on this platform/i,
  );
  await assert.rejects(
    () =>
      repo.createPlanCheckout({
        plan_code: "solo_pro",
        interval: "month",
      }),
    /not available on this platform/i,
  );
  await assert.rejects(
    () => repo.createUpiMandate({ plan_code: "solo_pro" }),
    /not available on this platform/i,
  );
  await assert.rejects(
    () => repo.manageUpiMandate("pause"),
    /not available on this platform/i,
  );
  await assert.rejects(
    () => repo.createInvoicePayLink("inv-1"),
    /not available on this platform/i,
  );
  assert.equal(calls, 0, "iOS must never emit checkout network calls");
});

test("Android mobile billing repository calls all billing, wallet, mandate, and invoice APIs cleanly", async () => {
  const seen: Array<{ path: string; method: string; body?: unknown }> = [];
  const stub: AuthorizedRequest = async <T,>(
    path: string,
    init?: RequestInit,
  ): Promise<T> => {
    const method = init?.method ?? "GET";
    const body =
      typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    seen.push({ path, method, body });
    if (path === "/api/billing/plans") {
      return {
        version: "2026-12",
        plans: [
          {
            plan_code: "solo_pro",
            display_name: "Solo Pro",
            prices: [
              { amount_minor: 199_900, interval: "month" },
              { amount_minor: 1_999_000, interval: "year" },
            ],
          },
        ],
        add_ons: [],
      } as T;
    }
    if (path === "/api/billing/current") {
      return {
        payment_provider: {
          mode: "pinelabs_live",
          checkout_enabled: true,
          allowed_payment_methods: ["CARD", "UPI", "NETBANKING", "WALLET"],
        },
        subscription: {
          id: "sub-1",
          plan_code: "solo_pro",
          plan_name: "Solo Pro",
          status: "active",
          billing_interval: "month",
          mandate_status: "active",
          mandate_payment_mode: "UPI_AUTOPAY",
        },
        billing_account: {
          wallet_balance_minor: 100_000,
          billing_mode: "hybrid",
          low_balance_alert_minor: 20_000,
        },
        usage: {
          ai_credits_remaining: 45,
          ai_credits_included: 50,
        },
      } as T;
    }
    if (path.startsWith("/api/billing/wallet/ledger")) {
      return {
        wallet_balance_minor: 95_000,
        billing_mode: "hybrid",
        low_balance_alert_minor: 20_000,
        credit_rate_minor: 100,
        total_credited_minor: 100_000,
        total_debited_minor: 5_000,
        entries: [
          {
            id: "wl-1",
            entry_type: "usage_debit",
            direction: "debit",
            amount_minor: 5_000,
            balance_after_minor: 95_000,
            narration: "AI Legal Draft generation — 5 credits deducted",
            category: "ai_generation",
            created_at: "2026-12-28T06:00:00Z",
            timestamp_ist: "28 Dec 2026, 11:30 AM IST",
          },
        ],
      } as T;
    }
    if (path === "/api/billing/invoices") {
      return {
        invoices: [
          {
            id: "inv-1",
            invoice_number: "CO-INV-FY2627-0001",
            receipt_number: null,
            invoice_type: "subscription",
            status: "issued",
            amount_minor: 100_000,
            tax_amount_minor: 18_000,
            total_amount_minor: 118_000,
            amount_received_minor: 0,
            due_on: "2027-01-10",
            issued_on: "2026-12-28",
            payment_link_url: "https://pay.pluralonline.com/link/1",
          },
        ],
      } as T;
    }
    if (path === "/api/billing/wallet/topup") {
      return {
        id: "cs-1",
        checkout_type: "wallet_topup",
        status: "created",
        amount_minor: 100_000,
        tax_amount_minor: 18_000,
        total_amount_minor: 118_000,
        provider: "pine_labs",
        provider_checkout_url: "https://checkout.pluralonline.com/wallet-1",
        provider_order_id: "pl-ord-1",
        provider_disabled: false,
        next_action: "Open Pine Labs Checkout",
      } as T;
    }
    if (path === "/api/billing/checkout") {
      return {
        id: "cs-2",
        checkout_type: "new_subscription",
        status: "created",
        amount_minor: 199_900,
        tax_amount_minor: 35_982,
        total_amount_minor: 235_882,
        provider: "pine_labs",
        provider_checkout_url: "https://checkout.pluralonline.com/plan-1",
        provider_order_id: "pl-ord-2",
        provider_disabled: false,
        next_action: "Open Pine Labs Checkout",
      } as T;
    }
    if (path === "/api/billing/subscriptions/mandate") {
      return {
        id: "cs-3",
        checkout_type: "subscription_mandate",
        status: "created",
        amount_minor: 199_900,
        tax_amount_minor: 35_982,
        total_amount_minor: 235_882,
        provider: "pine_labs",
        provider_checkout_url: "https://checkout.pluralonline.com/mandate-1",
        provider_order_id: "pl-sub-1",
        provider_disabled: false,
        next_action: "Approve UPI AutoPay Mandate",
      } as T;
    }
    if (path.startsWith("/api/billing/subscriptions/mandate/")) {
      return { subscription: { mandate_status: "paused" } } as T;
    }
    if (path.endsWith("/pay-link")) {
      return {
        invoice_id: "inv-1",
        invoice_number: "CO-INV-FY2627-0001",
        payment_link_url: "https://pay.pluralonline.com/inv-1",
        emailed: true,
        provider_disabled: false,
      } as T;
    }
    throw new Error(`Unexpected path ${path}`);
  };
  const repo = createMobileBillingRepository(stub, "android");

  assert.equal(repo.checkoutAllowed, true);
  const plans = await repo.getPlans();
  assert.equal(plans.length, 1);
  assert.equal(plans[0].monthly_amount_minor, 199_900);

  const current = await repo.getCurrent();
  assert.equal(current.wallet_balance_minor, 100_000);
  assert.equal(current.mandate_status, "active");

  const ledger = await repo.listWalletLedger({
    q: "Draft",
    direction: "debit",
    limit: 20,
  });
  assert.equal(ledger.entries.length, 1);
  assert.match(ledger.entries[0].narration, /AI Legal Draft/);

  const invoices = await repo.listInvoices();
  assert.equal(invoices.length, 1);
  assert.equal(invoices[0].total_amount_minor, 118_000);

  const topup = await repo.createWalletTopup({ amount_minor: 100_000 });
  assert.equal(topup.total_amount_minor, 118_000);
  assert.equal(
    topup.provider_checkout_url,
    "https://checkout.pluralonline.com/wallet-1",
  );

  const plan = await repo.createPlanCheckout({
    plan_code: "solo_pro",
    interval: "month",
    coupon_code: "LAUNCH10",
  });
  assert.equal(plan.id, "cs-2");

  const mandate = await repo.createUpiMandate({
    plan_code: "solo_pro",
    interval: "month",
  });
  assert.equal(mandate.id, "cs-3");

  const paused = await repo.manageUpiMandate("pause");
  assert.equal(paused.mandate_status, "paused");

  const link = await repo.createInvoicePayLink("inv-1", true);
  assert.equal(link.payment_link_url, "https://pay.pluralonline.com/inv-1");
  assert.equal(link.emailed, true);

  assert.equal(seen.length, 9);
});

test("JsonTransport attaches verified X-CaseOps-Client-Platform header and blocks caller spoofing", async () => {
  const platforms: string[] = [];
  for (const platform of ["ios", "android"] as const) {
    const transport = new JsonTransport(
      "https://caseops.ai",
      false,
      true,
      { platform, version: "1.0.0" },
      async (_url, init) => {
        const headers = new Headers(init.headers);
        platforms.push(headers.get("X-CaseOps-Client-Platform") ?? "");
        return Response.json({ ok: true });
      },
    );
    await transport.request("/api/billing/current", { method: "GET" });
    await assert.rejects(
      () =>
        transport.request("/api/billing/current", {
          method: "GET",
          headers: { "X-CaseOps-Client-Platform": "android" },
        }),
      /session owns authentication headers/i,
    );
  }
  assert.deepEqual(platforms, ["ios", "android"]);
});
