import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_BILLING_PDF_BYTES,
  WALLET_MAX_TOPUP_MINOR,
  WALLET_MIN_TOPUP_MINOR,
  assertAndroidCheckoutPlatform,
  computeWalletTopupBreakdown,
  createMobileBillingRepository,
  formatInrMinor,
  hasManageableMandate,
  invoiceRemainingDueMinor,
  isInAppCheckoutAllowedForPlatform,
  isSafeCheckoutRedirectUrl,
  validateWalletTopupMinor,
} from "./billing.ts";
import { JsonTransport } from "../network/http.ts";
import type { AuthorizedRequest } from "./repository.ts";
import type { RequestBytes } from "../viewer/contracts.ts";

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

test("hasManageableMandate allows only pending/active/paused/halted and rejects none/cancelled/expired", () => {
  for (const active of ["pending", "active", "paused", "halted", "ACTIVE"]) {
    assert.equal(hasManageableMandate(active), true, active);
  }
  for (const inactive of [
    "none",
    "NONE",
    "cancelled",
    "expired",
    "",
    null,
    undefined,
  ]) {
    assert.equal(hasManageableMandate(inactive), false, String(inactive));
  }
});

test("wallet top-up computes exact GST-exclusive 18% breakdown and enforces ₹100..₹5,00,000 bounds", () => {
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

  assert.equal(validateWalletTopupMinor(WALLET_MIN_TOPUP_MINOR), null);
  assert.equal(validateWalletTopupMinor(WALLET_MAX_TOPUP_MINOR), null);
  assert.match(validateWalletTopupMinor(9_999) ?? "", /Minimum.*₹100/i);
  assert.match(
    validateWalletTopupMinor(WALLET_MAX_TOPUP_MINOR + 100) ?? "",
    /Maximum.*₹5,00,000/i,
  );
  assert.match(validateWalletTopupMinor(Number.NaN) ?? "", /valid wallet/i);

  assert.equal(
    invoiceRemainingDueMinor({
      total_amount_minor: 118_000,
      amount_received_minor: 18_000,
      tds_deducted_minor: 10_000,
    }),
    90_000,
  );
  assert.equal(
    invoiceRemainingDueMinor({
      total_amount_minor: 118_000,
      amount_received_minor: 150_000,
      tds_deducted_minor: 0,
    }),
    0,
  );
});

test("checkout redirect URL guard permits only allowlisted HTTPS hosts and rejects userinfo, control chars, backslashes, and untrusted hosts", async () => {
  const { normalizeSafeCheckoutRedirectUrl } = await import("./billing.ts");

  assert.equal(
    isSafeCheckoutRedirectUrl("https://checkout.pluralonline.com/order/123"),
    true,
  );
  assert.equal(
    normalizeSafeCheckoutRedirectUrl("  https://PAY.PINELABS.COM:443/pay/1  "),
    "https://pay.pinelabs.com/pay/1",
  );
  assert.equal(
    isSafeCheckoutRedirectUrl("https://caseops.ai/app/admin/billing"),
    true,
  );
  assert.equal(
    isSafeCheckoutRedirectUrl("https://app.caseops.ai/checkout/return"),
    true,
  );
  assert.equal(
    isSafeCheckoutRedirectUrl("https://checkout.custom-gateway.test/pay", [
      "checkout.custom-gateway.test",
    ]),
    true,
  );
  assert.equal(
    isSafeCheckoutRedirectUrl("https://pay.partner.test/order", [
      ".partner.test",
    ]),
    true,
  );

  // Untrusted hosts, lookalikes, userinfo, non-HTTPS, backslashes, control chars, and non-strings fail closed
  for (const bad of [
    "http://checkout.pluralonline.com",
    "https://evil.example/order/123",
    "https://evilpluralonline.com/order/123",
    "https://checkout.pluralonline.com.evil.example/order/123",
    "https://checkout.pluralonline.com./order/123",
    "https://user:pass@checkout.pluralonline.com/order/123",
    "https://checkout.pluralonline.com\\@evil.example/order",
    "https://checkout.pluralonline.com/order\r\nX-Injected: 1",
    "javascript:alert(1)",
    "not-a-url",
    null,
    undefined,
    "",
    123,
  ]) {
    assert.equal(isSafeCheckoutRedirectUrl(bad), false, String(bad));
    assert.equal(normalizeSafeCheckoutRedirectUrl(bad), null, String(bad));
  }
  assert.equal(
    isSafeCheckoutRedirectUrl("https://evil.example/pay", ["", ".", "bad host"]),
    false,
  );
});

test("iOS mobile billing repository refuses ALL reads, mutations, syncs, and PDF downloads before network", async () => {
  let calls = 0;
  let bytesCalls = 0;
  const stub: AuthorizedRequest = async <T,>() => {
    calls++;
    return {} as T;
  };
  const bytesStub: RequestBytes = async () => {
    bytesCalls++;
    return {
      bytes: new Uint8Array([1]),
      contentType: "application/pdf",
      status: 200,
      contentRange: null,
      cacheControl: "no-store",
    };
  };
  const repo = createMobileBillingRepository(stub, "ios", bytesStub);

  assert.equal(repo.checkoutAllowed, false);
  const invocations: Array<() => Promise<unknown>> = [
    () => repo.getPlans(),
    () => repo.getAddOns(),
    () => repo.getCurrent(),
    () => repo.updateAccount({ billing_name: "Firm" }),
    () => repo.listWalletLedger(),
    () => repo.listInvoices(),
    () => repo.listPayments(),
    () => repo.getTaxSummary("FY2627"),
    () => repo.createWalletTopup({ amount_minor: 100_000 }),
    () => repo.createPlanCheckout({ plan_code: "solo_pro", interval: "month" }),
    () => repo.createAddOnCheckout({ add_on_code: "addon_ai_250", quantity: 1 }),
    () => repo.syncCheckout("cs-1"),
    () => repo.createUpiMandate({ plan_code: "solo_pro" }),
    () => repo.manageUpiMandate("pause"),
    () => repo.cancelSubscription(),
    () => repo.reactivateSubscription(),
    () => repo.createInvoicePayLink("inv-1"),
    () => repo.payInvoiceWithWallet("inv-1"),
    () => repo.resendInvoiceEmail("inv-1"),
    () =>
      repo.downloadInvoicePdf("11111111-1111-4111-8111-111111111111"),
    () =>
      repo.downloadReceiptPdf("11111111-1111-4111-8111-111111111111"),
  ];
  for (const run of invocations) {
    await assert.rejects(run, /not available on this platform/i);
  }
  assert.equal(calls, 0, "iOS must never emit billing JSON network calls");
  assert.equal(bytesCalls, 0, "iOS must never emit billing PDF network calls");
});

test("Android mobile billing repository decodes live_checkout_enabled, mandate metadata, actor/matter passbook, add-ons, payments, tax summary, account profile, wallet pay, and PDF downloads", async () => {
  const seen: Array<{ path: string; method: string; body?: unknown }> = [];
  const seenBytes: Array<{ path: string; maxBytes: number }> = [];
  const invUuid = "33333333-3333-4333-8333-333333333333";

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
            segment: "solo",
            prices: [
              { amount_minor: 199_900, interval: "month" },
              { amount_minor: 1_999_000, interval: "year" },
            ],
          },
          {
            plan_code: "gc_starter",
            display_name: "GC Starter",
            segment: "gc",
            prices: [{ amount_minor: 12_000_000, interval: "year" }],
          },
        ],
        add_ons: [],
      } as T;
    }
    if (path === "/api/billing/add-ons") {
      return {
        version: "2026-12",
        plans: [],
        add_ons: [
          {
            plan_code: "addon_ai_250",
            display_name: "250 AI Credits",
            prices: [{ amount_minor: 49_900, interval: "one_time" }],
          },
          {
            plan_code: "addon_extra_user",
            display_name: "Extra Seat",
            prices: [{ amount_minor: 99_900, interval: "month" }],
          },
          {
            plan_code: "addon_ip_workspace",
            display_name: "Retired IP Workspace",
            prices: [{ amount_minor: 50_000, interval: "month" }],
          },
        ],
      } as T;
    }
    if (path === "/api/billing/current") {
      return {
        payment_provider: {
          mode: "live",
          live_checkout_enabled: true,
          provider_disabled: false,
          subscriptions_enabled: true,
          payment_links_enabled: true,
          allowed_payment_methods: ["CARD", "UPI", "NETBANKING", "WALLET"],
        },
        subscription: {
          id: "sub-1",
          plan_code: "solo_pro",
          plan_name: "Solo Pro",
          status: "active",
          billing_interval: "month",
          cancel_at_period_end: false,
          current_period_end: "2027-01-28T00:00:00Z",
          mandate_status: "active",
          mandate_payment_mode: "UPI_AUTOPAY",
          mandate_max_amount_minor: 250_000,
          mandate_next_debit_at: "2027-01-28T04:00:00Z",
          mandate_last_debited_at: "2026-12-28T04:00:00Z",
        },
        billing_account: {
          id: "acct-1",
          billing_name: "Sharma Legal LLP",
          billing_email: "billing@sharmalegal.in",
          billing_phone: "+91 9810012345",
          gstin: "09AABCS1234F1Z5",
          pan: "AABCS1234F",
          billing_state: "Uttar Pradesh",
          billing_state_code: "09",
          tax_treatment: "gst_registered",
          wallet_balance_minor: 150_000,
          billing_mode: "hybrid",
          low_balance_alert_minor: 20_000,
        },
        usage: {
          ai_credits_remaining: 45,
          ai_credits_included: 50,
          topup_credits_available: 120,
        },
      } as T;
    }
    if (path === "/api/billing/account" && method === "PATCH") {
      return {
        id: "acct-1",
        billing_name: "Sharma & Partners LLP",
        billing_email: "accounts@sharmalegal.in",
        billing_phone: "+91 9810099999",
        gstin: "27AABCS1234F1Z5",
        pan: "AABCS1234F",
        billing_state: "Maharashtra",
        billing_state_code: "27",
        tax_treatment: "gst_registered",
        wallet_balance_minor: 150_000,
        billing_mode: "prepaid_wallet",
        low_balance_alert_minor: 50_000,
      } as T;
    }
    if (path.startsWith("/api/billing/wallet/ledger")) {
      return {
        wallet_balance_minor: 145_000,
        billing_mode: "hybrid",
        low_balance_alert_minor: 20_000,
        credit_rate_minor: 100,
        total_credited_minor: 150_000,
        total_debited_minor: 5_000,
        entries: [
          {
            id: "wl-1",
            entry_type: "usage_debit",
            direction: "debit",
            amount_minor: 5_000,
            balance_after_minor: 145_000,
            narration: "AI Legal Draft generation — 5 credits deducted",
            category: "ai_generation",
            actor_name: "Adv. Meera Verma",
            matter_reference: "MAT-2026-042 — Acme v. Zenith",
            reference_code: "DRF-901",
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
            id: invUuid,
            invoice_number: "CO-INV-FY2627-0001",
            receipt_number: null,
            invoice_type: "subscription",
            financial_year: "FY2627",
            status: "issued",
            amount_minor: 100_000,
            tax_amount_minor: 18_000,
            cgst_amount_minor: 9_000,
            sgst_amount_minor: 9_000,
            igst_amount_minor: 0,
            total_amount_minor: 118_000,
            amount_received_minor: 0,
            tds_deducted_minor: 0,
            due_on: "2027-01-10",
            issued_on: "2026-12-28",
            paid_on: null,
            payment_link_url: "https://pay.pluralonline.com/link/1",
          },
        ],
      } as T;
    }
    if (path.startsWith("/api/billing/payments")) {
      return {
        payments: [
          {
            id: "pay-1",
            checkout_session_id: "cs-1",
            checkout_type: "wallet_topup",
            merchant_reference: "CO-ORD-1",
            provider_order_id: "pl-ord-1",
            provider_payment_id: "pl-pay-1",
            status: "paid",
            amount_minor: 100_000,
            tax_amount_minor: 18_000,
            total_amount_minor: 118_000,
            amount_paid_minor: 118_000,
            currency: "INR",
            payment_mode: "UPI",
            payment_method_summary: "UPI (GPay)",
            acquirer_rrn: "636211223344",
            client_platform: "android",
            invoice_id: invUuid,
            invoice_number: "CO-INV-FY2627-0001",
            receipt_number: "CO-RCP-FY2627-0001",
            paid_at: "2026-12-28T06:00:00Z",
            paid_at_ist: "28 Dec 2026, 11:30:00 AM IST",
            created_at: "2026-12-28T05:59:00Z",
            created_at_ist: "28 Dec 2026, 11:29:00 AM IST",
          },
        ],
      } as T;
    }
    if (path.startsWith("/api/billing/tax-summary")) {
      return {
        financial_year: "FY2627",
        available_financial_years: ["FY2627", "FY2526"],
        seller: {
          legal_name: "Orchestrum Technologies LLP",
          trade_name: "CaseOps",
          gstin: "09AANCM5923C1ZD",
          pan: "AANCM5923C",
          state_name: "Uttar Pradesh",
          state_code: "09",
          sac_code: "998314",
        },
        buyer: {},
        totals: {
          invoice_count: 1,
          paid_count: 1,
          pending_count: 0,
          taxable_total_minor: 100_000,
          cgst_total_minor: 9_000,
          sgst_total_minor: 9_000,
          igst_total_minor: 0,
          tax_total_minor: 18_000,
          grand_total_minor: 118_000,
          amount_paid_minor: 118_000,
          tds_total_minor: 0,
          outstanding_minor: 0,
        },
        invoices: [
          {
            id: invUuid,
            invoice_number: "CO-INV-FY2627-0001",
            receipt_number: "CO-RCP-FY2627-0001",
            financial_year: "FY2627",
            invoice_type: "wallet_topup",
            issued_on: "2026-12-28",
            paid_on: "2026-12-28",
            status: "paid",
            sac_code: "998314",
            buyer_gstin: "09AABCS1234F1Z5",
            place_of_supply: "Uttar Pradesh",
            taxable_amount_minor: 100_000,
            cgst_amount_minor: 9_000,
            sgst_amount_minor: 9_000,
            igst_amount_minor: 0,
            tax_amount_minor: 18_000,
            total_amount_minor: 118_000,
            amount_received_minor: 118_000,
            tds_deducted_minor: 0,
            payment_mode: "UPI",
            payment_reference: "636211223344",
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
    if (path === "/api/billing/add-ons/checkout") {
      return {
        id: "cs-addon-1",
        checkout_type: "addon",
        status: "created",
        amount_minor: 99_800,
        tax_amount_minor: 17_964,
        total_amount_minor: 117_764,
        provider: "pine_labs",
        provider_checkout_url: "https://checkout.pluralonline.com/addon-1",
        provider_order_id: "pl-ord-addon",
        provider_disabled: false,
        next_action: "Open Pine Labs Checkout",
      } as T;
    }
    if (path === "/api/billing/checkout/cs-1/sync") {
      return {
        id: "cs-1",
        checkout_type: "wallet_topup",
        status: "paid",
        amount_minor: 100_000,
        tax_amount_minor: 18_000,
        total_amount_minor: 118_000,
        provider: "pine_labs",
        provider_checkout_url: null,
        provider_order_id: "pl-ord-1",
        provider_disabled: false,
        next_action: "Payment verified",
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
      return {
        subscription: {
          status: "active",
          cancel_at_period_end: false,
          mandate_status: "paused",
        },
      } as T;
    }
    if (path === "/api/billing/subscription/cancel") {
      return {
        subscription: {
          status: "active",
          cancel_at_period_end: true,
          mandate_status: "active",
        },
      } as T;
    }
    if (path === "/api/billing/subscription/reactivate") {
      return {
        subscription: {
          status: "active",
          cancel_at_period_end: false,
          mandate_status: "active",
        },
      } as T;
    }
    if (path.endsWith("/pay-link")) {
      return {
        invoice_id: invUuid,
        invoice_number: "CO-INV-FY2627-0001",
        checkout_session_id: "cs-inv-1",
        payment_link_url: "https://pay.pluralonline.com/inv-1",
        emailed: true,
        provider_disabled: false,
        email_error: null,
      } as T;
    }
    if (path.endsWith("/pay-with-wallet")) {
      return {
        invoice: {
          id: invUuid,
          invoice_number: "CO-INV-FY2627-0001",
          receipt_number: "CO-RCP-FY2627-0002",
          status: "paid",
        },
        wallet_balance_minor: 32_000,
        amount_debited_minor: 118_000,
      } as T;
    }
    if (path.endsWith("/resend")) {
      return {
        invoice_id: invUuid,
        invoice_number: "CO-INV-FY2627-0001",
        emailed: true,
        email_error: null,
        kind: "invoice",
      } as T;
    }
    throw new Error(`Unexpected path ${path}`);
  };

  const bytesStub: RequestBytes = async (path, options) => {
    seenBytes.push({ path, maxBytes: options.maxBytes });
    return {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      contentType: "application/pdf",
      status: 200,
      contentRange: null,
      cacheControl: "no-store",
    };
  };

  const repo = createMobileBillingRepository(stub, "android", bytesStub);
  assert.equal(repo.checkoutAllowed, true);
  assert.equal(repo.hasBytesTransport, true);

  const plans = await repo.getPlans();
  assert.equal(plans.length, 2);
  assert.equal(plans[0].monthly_amount_minor, 199_900);
  assert.equal(plans[1].monthly_amount_minor, null);
  assert.equal(plans[1].annual_amount_minor, 12_000_000);
  assert.equal(plans[1].default_interval, "year");

  const addOns = await repo.getAddOns();
  assert.equal(addOns.length, 2, "retired addon_ip_workspace is filtered out");
  assert.equal(addOns[0].plan_code, "addon_ai_250");
  assert.equal(addOns[0].recurring, false);
  assert.equal(addOns[1].plan_code, "addon_extra_user");
  assert.equal(addOns[1].recurring, true);

  const current = await repo.getCurrent();
  assert.equal(current.provider_checkout_enabled, true);
  assert.equal(current.provider_disabled, false);
  assert.equal(current.subscriptions_enabled, true);
  assert.equal(current.payment_links_enabled, true);
  assert.equal(current.mandate_status, "active");
  assert.equal(current.mandate_max_amount_minor, 250_000);
  assert.equal(current.mandate_next_debit_at, "2027-01-28T04:00:00Z");
  assert.equal(current.mandate_last_debited_at, "2026-12-28T04:00:00Z");
  assert.equal(current.billing_mode, "hybrid");
  assert.equal(current.low_balance_alert_minor, 20_000);
  assert.equal(current.billing_account.gstin, "09AABCS1234F1Z5");

  const updatedAccount = await repo.updateAccount({
    billing_name: "Sharma & Partners LLP",
    billing_mode: "prepaid_wallet",
    low_balance_alert_minor: 50_000,
  });
  assert.equal(updatedAccount.billing_mode, "prepaid_wallet");
  assert.equal(updatedAccount.low_balance_alert_minor, 50_000);

  const ledger = await repo.listWalletLedger({
    q: "Draft",
    direction: "debit",
    limit: 20,
  });
  assert.equal(ledger.entries.length, 1);
  assert.equal(ledger.entries[0].actor_name, "Adv. Meera Verma");
  assert.equal(
    ledger.entries[0].matter_reference,
    "MAT-2026-042 — Acme v. Zenith",
  );
  assert.equal(ledger.billing_mode, "hybrid");
  assert.equal(ledger.low_balance_alert_minor, 20_000);

  const invoices = await repo.listInvoices();
  assert.equal(invoices.length, 1);
  assert.equal(invoices[0].total_amount_minor, 118_000);

  const payments = await repo.listPayments(50);
  assert.equal(payments.length, 1);
  assert.equal(payments[0].acquirer_rrn, "636211223344");
  assert.equal(payments[0].paid_at_ist, "28 Dec 2026, 11:30:00 AM IST");

  const taxSummary = await repo.getTaxSummary("FY2627");
  assert.equal(taxSummary.seller.legal_name, "Orchestrum Technologies LLP");
  assert.equal(taxSummary.seller.gstin, "09AANCM5923C1ZD");
  assert.equal(taxSummary.seller.sac_code, "998314");
  assert.equal(taxSummary.totals.cgst_total_minor, 9_000);
  assert.equal(taxSummary.totals.sgst_total_minor, 9_000);
  assert.equal(taxSummary.invoices.length, 1);

  // Wallet bounds enforced before network
  await assert.rejects(
    () => repo.createWalletTopup({ amount_minor: 5_000 }),
    /Minimum.*₹100/i,
  );
  await assert.rejects(
    () => repo.createWalletTopup({ amount_minor: 60_000_000 }),
    /Maximum.*₹5,00,000/i,
  );

  const topup = await repo.createWalletTopup({ amount_minor: 100_000 });
  assert.equal(topup.total_amount_minor, 118_000);
  const synced = await repo.syncCheckout(topup.id);
  assert.equal(synced.status, "paid");

  const plan = await repo.createPlanCheckout({
    plan_code: "solo_pro",
    interval: "year",
    coupon_code: "LAUNCH10",
  });
  assert.equal(plan.id, "cs-2");

  const addOnCheckout = await repo.createAddOnCheckout({
    add_on_code: "addon_ai_250",
    quantity: 2,
  });
  assert.equal(addOnCheckout.id, "cs-addon-1");

  const mandate = await repo.createUpiMandate({
    plan_code: "solo_pro",
    interval: "month",
  });
  assert.equal(mandate.id, "cs-3");

  const paused = await repo.manageUpiMandate("pause");
  assert.equal(paused.mandate_status, "paused");

  const cancelled = await repo.cancelSubscription();
  assert.equal(cancelled.cancel_at_period_end, true);

  const reactivated = await repo.reactivateSubscription();
  assert.equal(reactivated.cancel_at_period_end, false);

  const link = await repo.createInvoicePayLink(invUuid, true);
  assert.equal(link.payment_link_url, "https://pay.pluralonline.com/inv-1");
  assert.equal(link.checkout_session_id, "cs-inv-1");
  assert.equal(link.emailed, true);

  const walletPaid = await repo.payInvoiceWithWallet(invUuid);
  assert.equal(walletPaid.status, "paid");
  assert.equal(walletPaid.receipt_number, "CO-RCP-FY2627-0002");
  assert.equal(walletPaid.wallet_balance_minor, 32_000);

  const resent = await repo.resendInvoiceEmail(invUuid);
  assert.equal(resent.emailed, true);

  const invPdf = await repo.downloadInvoicePdf(invUuid);
  assert.equal(invPdf.contentType, "application/pdf");
  const rcpPdf = await repo.downloadReceiptPdf(invUuid);
  assert.equal(rcpPdf.contentType, "application/pdf");
  assert.deepEqual(seenBytes, [
    {
      path: `/api/billing/invoices/${invUuid}/download`,
      maxBytes: MAX_BILLING_PDF_BYTES,
    },
    {
      path: `/api/billing/invoices/${invUuid}/receipt`,
      maxBytes: MAX_BILLING_PDF_BYTES,
    },
  ]);

  // Missing bytes transport throws cleanly
  const noBytesRepo = createMobileBillingRepository(stub, "android");
  assert.equal(noBytesRepo.hasBytesTransport, false);
  await assert.rejects(
    () => noBytesRepo.downloadInvoicePdf(invUuid),
    /transport is unavailable/i,
  );

  assert.ok(seen.length >= 18);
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
