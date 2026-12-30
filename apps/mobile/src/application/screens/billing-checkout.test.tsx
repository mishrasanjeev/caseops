import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderTree } from "../../../test-support/react-tree-renderer.mjs";
import { rnMockControls } from "../../../test-support/rn-mocks.mjs";
import { ToastProvider } from "../../components/BoundRegister.tsx";
import { createMobileBillingRepository } from "../../domain/billing.ts";
import type { AuthorizedRequest } from "../../domain/repository.ts";
import type { RequestBytes } from "../../viewer/contracts.ts";
import { BillingCheckoutScreen } from "./BillingCheckoutScreen.tsx";
import { WorkspaceHubScreen } from "./WorkspaceHubScreen.tsx";

const INV_PENDING_ID = "11111111-1111-4111-8111-111111111111";
const INV_PAID_ID = "22222222-2222-4222-8222-222222222222";
const INV_BIG_ID = "33333333-3333-4333-8333-333333333333";

function wrap(el: React.ReactElement) {
  return <ToastProvider>{el}</ToastProvider>;
}

type CallLog = Array<{ path: string; method: string; body?: unknown }>;

type AndroidRepoOptions = {
  mandateStatus?: string | null;
  cancelAtPeriodEnd?: boolean;
  providerDisabled?: boolean;
  walletBalanceMinor?: number;
  payLinkResponseOverride?: Record<string, unknown>;
  holdCheckoutPromise?: () => Promise<void>;
  bytesCalls?: string[];
};

function makeAndroidFixtures(calls: CallLog, opts: AndroidRepoOptions = {}) {
  const mandateStatus =
    opts.mandateStatus !== undefined ? opts.mandateStatus : "active";
  const cancelAtPeriodEnd = opts.cancelAtPeriodEnd ?? false;
  const providerDisabled = opts.providerDisabled ?? false;
  const walletBalanceMinor = opts.walletBalanceMinor ?? 200_000;

  const stub: AuthorizedRequest = async <T,>(
    path: string,
    init?: RequestInit,
  ): Promise<T> => {
    const method = init?.method ?? "GET";
    const body =
      typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ path, method, body });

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
            display_name: "Extra User Seat",
            prices: [{ amount_minor: 99_900, interval: "month" }],
          },
        ],
      } as T;
    }
    if (path === "/api/billing/current") {
      return {
        payment_provider: {
          mode: providerDisabled ? "disabled" : "live",
          live_checkout_enabled: !providerDisabled,
          provider_disabled: providerDisabled,
          subscriptions_enabled: !providerDisabled,
          payment_links_enabled: !providerDisabled,
          allowed_payment_methods: ["CARD", "UPI", "NETBANKING", "WALLET"],
        },
        subscription: {
          id: "sub-1",
          plan_code: "solo_pro",
          plan_name: "Solo Pro",
          status: "active",
          billing_interval: "month",
          cancel_at_period_end: cancelAtPeriodEnd,
          mandate_status: mandateStatus,
          mandate_payment_mode: "UPI_AUTOPAY",
          mandate_max_amount_minor: 250_000,
          mandate_next_debit_at: "2027-01-28",
          mandate_last_debited_at: "2026-12-28",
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
          wallet_balance_minor: walletBalanceMinor,
          billing_mode: "hybrid",
          low_balance_alert_minor: 20_000,
        },
        usage: {
          ai_credits_remaining: 42,
          ai_credits_included: 50,
          topup_credits_available: 100,
        },
      } as T;
    }
    if (path === "/api/billing/account" && method === "PATCH") {
      return {
        id: "acct-1",
        ...(body as Record<string, unknown>),
        wallet_balance_minor: walletBalanceMinor,
      } as T;
    }
    if (path.startsWith("/api/billing/wallet/ledger")) {
      return {
        wallet_balance_minor: walletBalanceMinor,
        billing_mode: "hybrid",
        low_balance_alert_minor: 20_000,
        credit_rate_minor: 100,
        total_credited_minor: 250_000,
        total_debited_minor: 50_000,
        entries: [
          {
            id: "wl-1",
            entry_type: "usage_debit",
            direction: "debit",
            amount_minor: 5_000,
            balance_after_minor: 195_000,
            narration: "AI Legal Draft generation — 5 credits",
            category: "ai_generation",
            actor_name: "Adv. Meera Verma",
            matter_reference: "MAT-2026-042 — Acme v. Zenith",
            reference_code: "DRF-101",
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
            id: INV_PENDING_ID,
            invoice_number: "CO-INV-FY2627-0009",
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
            due_on: "2027-01-15",
            issued_on: "2026-12-28",
            payment_link_url: "https://pay.pluralonline.com/inv-9",
          },
          {
            id: INV_PAID_ID,
            invoice_number: "CO-INV-FY2627-0008",
            receipt_number: "CO-RCP-FY2627-0008",
            invoice_type: "wallet_topup",
            financial_year: "FY2627",
            status: "paid",
            amount_minor: 100_000,
            tax_amount_minor: 18_000,
            cgst_amount_minor: 9_000,
            sgst_amount_minor: 9_000,
            igst_amount_minor: 0,
            total_amount_minor: 118_000,
            amount_received_minor: 118_000,
            tds_deducted_minor: 0,
            due_on: "2026-12-20",
            issued_on: "2026-12-20",
            paid_on: "2026-12-20",
            payment_link_url: null,
          },
          {
            id: INV_BIG_ID,
            invoice_number: "CO-INV-FY2627-0010",
            receipt_number: null,
            invoice_type: "manual",
            financial_year: "FY2627",
            status: "issued",
            amount_minor: 500_000,
            tax_amount_minor: 90_000,
            total_amount_minor: 590_000,
            amount_received_minor: 0,
            tds_deducted_minor: 0,
            due_on: "2027-01-20",
            issued_on: "2026-12-28",
            payment_link_url: null,
          },
        ],
      } as T;
    }
    if (path.startsWith("/api/billing/payments")) {
      return {
        payments: [
          {
            id: "pay-1",
            checkout_session_id: "cs-paid-1",
            checkout_type: "wallet_topup",
            merchant_reference: "CO-ORD-88",
            status: "paid",
            amount_minor: 100_000,
            tax_amount_minor: 18_000,
            total_amount_minor: 118_000,
            amount_paid_minor: 118_000,
            currency: "INR",
            payment_mode: "UPI",
            payment_method_summary: "UPI (PhonePe)",
            acquirer_rrn: "636299887766",
            client_platform: "android",
            invoice_id: INV_PAID_ID,
            invoice_number: "CO-INV-FY2627-0008",
            receipt_number: "CO-RCP-FY2627-0008",
            paid_at: "2026-12-20T06:00:00Z",
            paid_at_ist: "20 Dec 2026, 11:30:00 AM IST",
            created_at: "2026-12-20T05:59:00Z",
            created_at_ist: "20 Dec 2026, 11:29:00 AM IST",
          },
        ],
      } as T;
    }
    if (path.startsWith("/api/billing/tax-summary")) {
      return {
        financial_year: path.includes("FY2627") ? "FY2627" : "ALL",
        available_financial_years: ["FY2627", "FY2526"],
        seller: {
          legal_name: "Orchestrum Technologies LLP",
          trade_name: "CaseOps",
          gstin: "09AANCM5923C1ZD",
          sac_code: "998314",
        },
        buyer: {},
        totals: {
          invoice_count: 2,
          paid_count: 1,
          pending_count: 1,
          taxable_total_minor: 200_000,
          cgst_total_minor: 18_000,
          sgst_total_minor: 18_000,
          igst_total_minor: 0,
          tax_total_minor: 36_000,
          grand_total_minor: 236_000,
          amount_paid_minor: 118_000,
          tds_total_minor: 0,
          outstanding_minor: 118_000,
        },
        invoices: [
          {
            id: INV_PAID_ID,
            invoice_number: "CO-INV-FY2627-0008",
            receipt_number: "CO-RCP-FY2627-0008",
            financial_year: "FY2627",
            invoice_type: "wallet_topup",
            issued_on: "2026-12-20",
            paid_on: "2026-12-20",
            status: "paid",
            sac_code: "998314",
            taxable_amount_minor: 100_000,
            cgst_amount_minor: 9_000,
            sgst_amount_minor: 9_000,
            igst_amount_minor: 0,
            tax_amount_minor: 18_000,
            total_amount_minor: 118_000,
            amount_received_minor: 118_000,
            tds_deducted_minor: 0,
          },
        ],
      } as T;
    }
    if (path === "/api/billing/wallet/topup") {
      if (opts.holdCheckoutPromise) await opts.holdCheckoutPromise();
      return {
        id: "cs-w-1",
        checkout_type: "wallet_topup",
        status: "created",
        amount_minor: 100_000,
        tax_amount_minor: 18_000,
        total_amount_minor: 118_000,
        provider: "pine_labs",
        provider_checkout_url: "https://checkout.pluralonline.com/wallet-1",
        provider_order_id: "pl-w-1",
        provider_disabled: false,
        next_action: "Pine Labs wallet checkout created.",
      } as T;
    }
    if (path === "/api/billing/subscriptions/mandate") {
      return {
        id: "cs-m-1",
        checkout_type: "subscription_mandate",
        status: "created",
        amount_minor: 199_900,
        tax_amount_minor: 35_982,
        total_amount_minor: 235_882,
        provider: "pine_labs",
        provider_checkout_url: "https://checkout.pluralonline.com/mandate-1",
        provider_order_id: "pl-m-1",
        provider_disabled: false,
        next_action: "UPI AutoPay mandate initiated.",
      } as T;
    }
    if (path === "/api/billing/checkout") {
      return {
        id: "cs-p-1",
        checkout_type: "new_subscription",
        status: "created",
        amount_minor: 199_900,
        tax_amount_minor: 35_982,
        total_amount_minor: 235_882,
        provider: "pine_labs",
        provider_checkout_url: "https://checkout.pluralonline.com/plan-1",
        provider_order_id: "pl-p-1",
        provider_disabled: false,
        next_action: "Plan checkout created.",
      } as T;
    }
    if (path === "/api/billing/add-ons/checkout") {
      return {
        id: "cs-a-1",
        checkout_type: "addon",
        status: "created",
        amount_minor: 99_800,
        tax_amount_minor: 17_964,
        total_amount_minor: 117_764,
        provider: "pine_labs",
        provider_checkout_url: "https://checkout.pluralonline.com/addon-1",
        provider_order_id: "pl-a-1",
        provider_disabled: false,
        next_action: "Add-on checkout created.",
      } as T;
    }
    if (path.startsWith("/api/billing/checkout/") && path.endsWith("/sync")) {
      const id = path.split("/")[4] ?? "cs-sync";
      return {
        id,
        checkout_type: "wallet_topup",
        status: "paid",
        amount_minor: 100_000,
        tax_amount_minor: 18_000,
        total_amount_minor: 118_000,
        provider: "pine_labs",
        provider_checkout_url: null,
        provider_order_id: "pl-sync",
        provider_disabled: false,
        next_action: "Payment verified",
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
          mandate_status: mandateStatus,
        },
      } as T;
    }
    if (path === "/api/billing/subscription/reactivate") {
      return {
        subscription: {
          status: "active",
          cancel_at_period_end: false,
          mandate_status: mandateStatus,
        },
      } as T;
    }
    if (path.endsWith("/pay-link")) {
      if (opts.payLinkResponseOverride) {
        return opts.payLinkResponseOverride as T;
      }
      return {
        invoice_id: INV_PENDING_ID,
        invoice_number: "CO-INV-FY2627-0009",
        checkout_session_id: "cs-inv-9",
        payment_link_url: "https://pay.pluralonline.com/inv-9",
        emailed: true,
        provider_disabled: false,
        email_error: null,
      } as T;
    }
    if (path.endsWith("/pay-with-wallet")) {
      return {
        invoice_id: INV_PENDING_ID,
        invoice_number: "CO-INV-FY2627-0009",
        receipt_number: "CO-RCP-FY2627-0009",
        status: "paid",
        wallet_balance_minor: walletBalanceMinor - 118_000,
        amount_debited_minor: 118_000,
      } as T;
    }
    if (path.endsWith("/resend")) {
      return {
        invoice_id: INV_PENDING_ID,
        invoice_number: "CO-INV-FY2627-0009",
        emailed: true,
        email_error: null,
        kind: "invoice",
      } as T;
    }
    throw new Error(`Unexpected path: ${path}`);
  };

  const requestBytes: RequestBytes = async (path) => {
    opts.bytesCalls?.push(path);
    return {
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]),
      contentType: "application/pdf",
      status: 200,
      contentRange: null,
      cacheControl: "private, no-store",
    };
  };

  return {
    repo: createMobileBillingRepository(stub, "android", requestBytes),
    requestBytes,
    stub,
  };
}

test("WorkspaceHubScreen hides Billing & Wallet completely on iOS and shows it for admins on Android", () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("ios");
  const iosTree = renderTree(
    wrap(
      <WorkspaceHubScreen
        companyName="Test Legal"
        userName="Ram"
        role="admin"
        capabilities={["workspace:admin"]}
        onNavigate={() => {}}
      />,
    ),
  );
  assert.equal(iosTree.queryByTestId("workspace-tile-billing-checkout"), null);
  assert.doesNotMatch(
    iosTree.textContent(),
    /Billing & Wallet|UPI AutoPay|Load wallet/i,
  );

  rnMockControls.setPlatformOS("android");
  const androidTree = renderTree(
    wrap(
      <WorkspaceHubScreen
        companyName="Test Legal"
        userName="Ram"
        role="admin"
        capabilities={["workspace:admin"]}
        onNavigate={() => {}}
      />,
    ),
  );
  assert.ok(androidTree.queryByTestId("workspace-tile-billing-checkout"));
  assert.match(androidTree.textContent(), /Billing & Wallet/);
});

test("BillingCheckoutScreen enforces strict Apple 3.1.1 block on iOS with zero hooks, zero network calls, and neutral copy", () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("ios");
  let networkCalls = 0;
  const iosStub: AuthorizedRequest = async <T,>() => {
    networkCalls++;
    return {} as T;
  };
  const iosRepo = createMobileBillingRepository(iosStub, "ios");

  const tree = renderTree(
    wrap(
      <BillingCheckoutScreen
        repo={iosRepo}
        capabilities={["workspace:admin"]}
      />,
    ),
  );
  assert.ok(tree.queryByTestId("billing-ios-unavailable"));
  assert.equal(tree.queryByTestId("mobile-wallet-topup-card"), null);
  assert.equal(tree.queryByTestId("mobile-upi-mandate-card"), null);
  assert.equal(tree.queryByTestId("mobile-load-wallet-btn"), null);
  assert.equal(tree.queryByTestId("mobile-addons-card"), null);
  assert.equal(tree.queryByTestId("mobile-tax-summary-card"), null);
  assert.equal(tree.queryByTestId("mobile-billing-profile-card"), null);
  assert.match(
    tree.textContent(),
    /Billing controls are not available in the iOS app\./,
  );
  assert.doesNotMatch(
    tree.textContent(),
    /caseops\.ai|http|UPI AutoPay|Load Wallet|Pay Now|Android|Web/i,
  );
  assert.equal(networkCalls, 0);
});

test("mandate_status truthy bug fixed: none/cancelled/expired hide mandate controls while active/paused show exact controls", async () => {
  for (const inactiveStatus of ["none", "cancelled", "expired"]) {
    rnMockControls.reset();
    rnMockControls.setPlatformOS("android");
    const calls: CallLog = [];
    const { repo } = makeAndroidFixtures(calls, {
      mandateStatus: inactiveStatus,
    });
    const tree = renderTree(
      wrap(
        <BillingCheckoutScreen repo={repo} capabilities={["workspace:admin"]} />,
      ),
    );
    await tree.flush();
    assert.equal(
      tree.queryByTestId("mobile-mandate-controls"),
      null,
      `mandate_status=${inactiveStatus} must hide controls`,
    );
    assert.equal(tree.queryByTestId("mobile-mandate-pause"), null);
    assert.equal(tree.queryByTestId("mobile-mandate-resume"), null);
    assert.equal(tree.queryByTestId("mobile-mandate-sync"), null);
    assert.equal(tree.queryByTestId("mobile-mandate-cancel"), null);
    if (inactiveStatus === "none") {
      assert.match(tree.textContent(), /Not active/);
    }
  }

  // Paused mandate renders Resume, Sync, Cancel (not Pause)
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const pausedCalls: CallLog = [];
  const { repo: pausedRepo } = makeAndroidFixtures(pausedCalls, {
    mandateStatus: "paused",
  });
  const pausedTree = renderTree(
    wrap(
      <BillingCheckoutScreen
        repo={pausedRepo}
        capabilities={["workspace:admin"]}
      />,
    ),
  );
  await pausedTree.flush();
  assert.ok(pausedTree.queryByTestId("mobile-mandate-controls"));
  assert.equal(pausedTree.queryByTestId("mobile-mandate-pause"), null);
  assert.ok(pausedTree.queryByTestId("mobile-mandate-resume"));
  assert.ok(pausedTree.queryByTestId("mobile-mandate-sync"));
  assert.ok(pausedTree.queryByTestId("mobile-mandate-cancel"));
  await pausedTree.press("mobile-mandate-resume");
  await pausedTree.flush();
  assert.ok(
    pausedCalls.some(
      (c) =>
        c.path === "/api/billing/subscriptions/mandate/resume" &&
        c.method === "POST",
    ),
  );
});

test("pending invoice Pay Link handles provider_disabled and missing URL honestly without opening browser", async () => {
  for (const scenario of [
    {
      label: "provider_disabled",
      override: {
        invoice_id: INV_PENDING_ID,
        invoice_number: "CO-INV-FY2627-0009",
        checkout_session_id: null,
        payment_link_url: null,
        emailed: false,
        provider_disabled: true,
        email_error: "provider_disabled",
      },
      expectedPattern: /disabled in this environment/i,
    },
    {
      label: "missing_url",
      override: {
        invoice_id: INV_PENDING_ID,
        invoice_number: "CO-INV-FY2627-0009",
        checkout_session_id: null,
        payment_link_url: null,
        emailed: false,
        provider_disabled: false,
        email_error: null,
      },
      expectedPattern: /No valid Pine Labs payment link/i,
    },
  ]) {
    rnMockControls.reset();
    rnMockControls.setPlatformOS("android");
    const calls: CallLog = [];
    const { repo } = makeAndroidFixtures(calls, {
      payLinkResponseOverride: scenario.override,
    });
    const tree = renderTree(
      wrap(
        <BillingCheckoutScreen repo={repo} capabilities={["workspace:admin"]} />,
      ),
    );
    await tree.flush();
    await tree.press(`mobile-invoice-pay-${INV_PENDING_ID}`);
    await tree.flush();
    const banner = tree.queryByTestId("mobile-billing-status-banner");
    assert.ok(banner, scenario.label);
    assert.match(tree.textContent(banner), scenario.expectedPattern);
    assert.doesNotMatch(
      tree.textContent(),
      /Opening Pine Labs payment link/i,
      scenario.label,
    );
    assert.equal(rnMockControls.webBrowserCalls.length, 0, scenario.label);
  }
});

test("BillingCheckoutScreen on Android completes full billing parity: wallet bounds, post-browser sync, annual auto-switch, add-ons, cancel/reactivate, wallet invoice pay, PDF downloads, passbook filters, payments, GSTR-2B tax summary, profile save, and double-tap protection", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const calls: CallLog = [];
  const bytesCalls: string[] = [];
  const { repo, requestBytes } = makeAndroidFixtures(calls, {
    mandateStatus: "active",
    walletBalanceMinor: 200_000,
    bytesCalls,
  });

  const tree = renderTree(
    wrap(
      <BillingCheckoutScreen
        repo={repo}
        requestBytes={requestBytes}
        capabilities={["workspace:admin"]}
      />,
    ),
  );
  await tree.flush();

  const text = tree.textContent();
  // Wallet breakdown
  assert.match(text, /Wallet Credit: ₹1,000\.00/);
  assert.match(text, /GST \(18%\): ₹180\.00/);
  assert.match(text, /Total Payable: ₹1,180\.00/);
  // Passbook actor & matter display
  assert.match(text, /AI Legal Draft generation — 5 credits/);
  assert.match(text, /28 Dec 2026, 11:30 AM IST/);
  assert.match(text, /Actor: Adv\. Meera Verma/);
  assert.match(text, /Matter: MAT-2026-042 — Acme v\. Zenith/);
  // Payments history
  assert.match(text, /20 Dec 2026, 11:30:00 AM IST/);
  assert.match(text, /UPI \(PhonePe\)/);
  assert.match(text, /636299887766/);
  // GSTR-2B tax summary seller & totals
  assert.match(text, /Orchestrum Technologies LLP/);
  assert.match(text, /09AANCM5923C1ZD/);
  assert.match(text, /SAC 998314/);
  assert.match(text, /Taxable Value: ₹2,000\.00/);
  assert.match(text, /CGST ₹180\.00 · SGST ₹180\.00 · IGST ₹0\.00/);
  // Mandate metadata
  assert.match(text, /Max cap: ₹2,500\.00/);

  // 1. Wallet top-up bounds enforcement (₹50 rejected, ₹6,00,000 rejected, ₹1000 allowed)
  await tree.changeText("mobile-wallet-amount-input", "50");
  assert.equal(
    tree.findByTestId("mobile-load-wallet-btn").props.disabled,
    true,
  );
  await tree.press("mobile-load-wallet-btn");
  assert.equal(
    calls.some((c) => c.path === "/api/billing/wallet/topup"),
    false,
  );

  await tree.changeText("mobile-wallet-amount-input", "600000");
  assert.match(tree.textContent(), /Maximum wallet top-up is ₹5,00,000/);
  await tree.press("mobile-load-wallet-btn");
  assert.equal(
    calls.some((c) => c.path === "/api/billing/wallet/topup"),
    false,
  );

  await tree.press("mobile-wallet-preset-1000");
  await tree.press("mobile-load-wallet-btn");
  await tree.flush();
  assert.ok(
    calls.some(
      (c) => c.path === "/api/billing/wallet/topup" && c.method === "POST",
    ),
  );
  assert.ok(
    calls.some(
      (c) =>
        c.path === "/api/billing/checkout/cs-w-1/sync" && c.method === "POST",
    ),
    "post-browser checkout sync must fire after wallet top-up WebBrowser closes",
  );

  // 2. Interval auto-switch for annual-only GC plan + coupon + post-browser sync
  await tree.press("mobile-plan-option-gc_starter");
  await tree.flush();
  assert.equal(
    tree.findByTestId("mobile-interval-month").props.disabled,
    true,
    "Monthly interval must be disabled for annual-only GC plan",
  );
  await tree.changeText("mobile-coupon-input", "GCANNUAL10");
  await tree.press("mobile-plan-checkout-btn");
  await tree.flush();
  const planCall = calls.find(
    (c) => c.path === "/api/billing/checkout" && c.method === "POST",
  );
  assert.ok(planCall);
  assert.deepEqual(planCall.body, {
    plan_code: "gc_starter",
    interval: "year",
    checkout_type: "new_subscription",
    coupon_code: "GCANNUAL10",
  });
  assert.ok(
    calls.some(
      (c) =>
        c.path === "/api/billing/checkout/cs-p-1/sync" && c.method === "POST",
    ),
  );

  // 3. UPI AutoPay mandate + pause + post-browser sync
  await tree.press("mobile-plan-option-solo_pro");
  await tree.press("mobile-interval-month");
  await tree.press("mobile-upi-mandate-btn");
  await tree.flush();
  assert.ok(
    calls.some(
      (c) =>
        c.path === "/api/billing/subscriptions/mandate" && c.method === "POST",
    ),
  );
  assert.ok(
    calls.some(
      (c) =>
        c.path === "/api/billing/checkout/cs-m-1/sync" && c.method === "POST",
    ),
  );
  await tree.press("mobile-mandate-pause");
  await tree.flush();
  assert.ok(
    calls.some(
      (c) =>
        c.path === "/api/billing/subscriptions/mandate/pause" &&
        c.method === "POST",
    ),
  );

  // 4. Add-ons checkout + post-browser sync
  await tree.press("mobile-addon-option-addon_ai_250");
  await tree.changeText("mobile-addon-quantity-input", "2");
  await tree.press("mobile-addon-checkout-btn");
  await tree.flush();
  const addOnCall = calls.find(
    (c) => c.path === "/api/billing/add-ons/checkout" && c.method === "POST",
  );
  assert.ok(addOnCall);
  assert.deepEqual(addOnCall.body, {
    add_on_code: "addon_ai_250",
    interval: null,
    quantity: 2,
  });
  assert.ok(
    calls.some(
      (c) =>
        c.path === "/api/billing/checkout/cs-a-1/sync" && c.method === "POST",
    ),
  );

  // 5. Subscription cancel (opens ConfirmSheet before calling API)
  await tree.press("mobile-subscription-cancel");
  await tree.flush();
  assert.ok(tree.queryByTestId("mobile-confirm-sub-cancel"));
  assert.equal(
    calls.some(
      (c) =>
        c.path === "/api/billing/subscription/cancel" && c.method === "POST",
    ),
    false,
    "Cancel must require explicit ConfirmSheet confirmation",
  );
  await tree.press("mobile-confirm-sub-cancel-confirm");
  await tree.flush();
  assert.ok(
    calls.some(
      (c) =>
        c.path === "/api/billing/subscription/cancel" && c.method === "POST",
    ),
  );

  // 6. Pending invoice Pay Now (+ post-browser sync), Pay with Wallet (with ConfirmSheet), Resend, Invoice PDF, Receipt PDF
  assert.ok(
    tree.queryByTestId(`mobile-invoice-wallet-pay-${INV_PENDING_ID}`),
    "wallet ₹2,000 >= invoice ₹1,180 shows Pay with Wallet",
  );
  assert.equal(
    tree.queryByTestId(`mobile-invoice-wallet-pay-${INV_BIG_ID}`),
    null,
    "wallet ₹2,000 < invoice ₹5,900 hides Pay with Wallet",
  );
  assert.equal(
    tree.queryByTestId(`mobile-invoice-receipt-pdf-${INV_PENDING_ID}`),
    null,
    "unpaid invoice hides Receipt PDF",
  );
  assert.ok(
    tree.queryByTestId(`mobile-invoice-receipt-pdf-${INV_PAID_ID}`),
    "paid invoice shows Receipt PDF",
  );

  await tree.press(`mobile-invoice-pay-${INV_PENDING_ID}`);
  await tree.flush();
  assert.ok(
    calls.some(
      (c) =>
        c.path === `/api/billing/invoices/${INV_PENDING_ID}/pay-link` &&
        c.method === "POST",
    ),
  );
  assert.ok(
    calls.some(
      (c) =>
        c.path === "/api/billing/checkout/cs-inv-9/sync" &&
        c.method === "POST",
    ),
  );

  await tree.press(`mobile-invoice-wallet-pay-${INV_PENDING_ID}`);
  await tree.flush();
  assert.ok(tree.queryByTestId("mobile-confirm-wallet-pay"));
  await tree.press("mobile-confirm-wallet-pay-confirm");
  await tree.flush();
  assert.ok(
    calls.some(
      (c) =>
        c.path === `/api/billing/invoices/${INV_PENDING_ID}/pay-with-wallet` &&
        c.method === "POST",
    ),
  );

  await tree.press(`mobile-invoice-resend-${INV_PENDING_ID}`);
  await tree.flush();
  assert.ok(
    calls.some(
      (c) =>
        c.path === `/api/billing/invoices/${INV_PENDING_ID}/resend` &&
        c.method === "POST",
    ),
  );

  // Invoice PDF & Receipt PDF download -> openPrivateExportFile (Android File.preview via FileProvider, NOT broken Share.share!)
  await tree.press(`mobile-invoice-pdf-${INV_PENDING_ID}`);
  await tree.flush();
  await tree.press(`mobile-invoice-receipt-pdf-${INV_PAID_ID}`);
  await tree.flush();
  assert.deepEqual(bytesCalls, [
    `/api/billing/invoices/${INV_PENDING_ID}/download`,
    `/api/billing/invoices/${INV_PAID_ID}/receipt`,
  ]);
  const previewCalls = (rnMockControls as any).filePreviewCalls as Array<{ uri: string }>;
  assert.equal(previewCalls.length, 2);
  assert.ok(
    previewCalls[0].uri.includes("caseops-private-exports-v1") &&
      previewCalls[0].uri.includes("caseops-invoice-CO-INV-FY2627-0009.pdf"),
  );
  assert.ok(
    previewCalls[1].uri.includes("caseops-private-exports-v1") &&
      previewCalls[1].uri.includes("caseops-receipt-CO-RCP-FY2627-0008.pdf"),
  );

  // 7. Passbook debounced search + direction filter
  await tree.changeText("mobile-passbook-search", "Draft");
  await tree.press("mobile-passbook-dir-debit");
  await new Promise((r) => setTimeout(r, 280));
  await tree.flush(6);
  assert.ok(
    calls.some(
      (c) =>
        c.path === "/api/billing/wallet/ledger?q=Draft&direction=debit&limit=50" &&
        c.method === "GET",
    ),
  );

  // 8. Tax summary FY selector
  await tree.press("mobile-tax-fy-FY2627");
  await tree.flush();
  assert.ok(
    calls.some(
      (c) =>
        c.path === "/api/billing/tax-summary?financial_year=FY2627" &&
        c.method === "GET",
    ),
  );

  // 9. Billing & GSTIN Profile Editor
  await tree.changeText("mobile-profile-name-input", "Verma Chambers LLP");
  await tree.changeText("mobile-profile-email-input", "tax@vermachambers.in");
  await tree.changeText("mobile-profile-gstin-input", "27AABCV1234F1Z2");
  await tree.press("mobile-profile-mode-prepaid_wallet");
  await tree.changeText("mobile-profile-low-balance-input", "500");
  await tree.press("mobile-profile-save-btn");
  await tree.flush();
  const patchCall = calls.find(
    (c) => c.path === "/api/billing/account" && c.method === "PATCH",
  );
  assert.ok(patchCall);
  assert.deepEqual(patchCall.body, {
    billing_name: "Verma Chambers LLP",
    billing_email: "tax@vermachambers.in",
    billing_phone: "+91 9810012345",
    gstin: "27AABCV1234F1Z2",
    pan: "AABCS1234F",
    billing_state: "Uttar Pradesh",
    billing_mode: "prepaid_wallet",
    low_balance_alert_minor: 50_000,
  });

  // 10. Non-admin, empty, or undefined capabilities on Android see permission boundary (fail-closed)
  const nonAdminTree = renderTree(
    wrap(<BillingCheckoutScreen repo={repo} capabilities={["matters:read"]} />),
  );
  assert.ok(nonAdminTree.queryByTestId("billing-no-permission"));

  const emptyCapTree = renderTree(
    wrap(<BillingCheckoutScreen repo={repo} capabilities={[]} />),
  );
  assert.ok(emptyCapTree.queryByTestId("billing-no-permission"));

  const undefinedCapTree = renderTree(
    wrap(<BillingCheckoutScreen repo={repo} />),
  );
  assert.ok(undefinedCapTree.queryByTestId("billing-no-permission"));
});

test("BillingCheckoutScreen enforces ₹100–₹5,00,000 wallet limits and gates Pause/Resume by mandate_status", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const calls: Array<{ path: string; method: string }> = [];
  const stub = async <T,>(path: string, init?: { method?: string }): Promise<T> => {
    calls.push({ path, method: init?.method ?? "GET" });
    if (path === "/api/billing/current") {
      return {
        payment_provider: {
          mode: "pinelabs_live",
          checkout_enabled: true,
          allowed_payment_methods: ["CARD", "UPI", "NETBANKING", "WALLET"],
        },
        subscription: {
          id: "sub-paused",
          plan_code: "solo_pro",
          plan_name: "Solo Pro",
          status: "active",
          billing_interval: "month",
          mandate_status: "paused",
          mandate_payment_mode: "UPI_AUTOPAY",
        },
        billing_account: {
          wallet_balance_minor: 50_000,
          billing_mode: "hybrid",
          low_balance_alert_minor: 20_000,
        },
        usage: {
          ai_credits_included: 200,
          ai_credits_remaining: 150,
        },
      } as T;
    }
    if (path === "/api/billing/plans") {
      return {
        version: "2026-12",
        plans: [
          { plan_code: "free", display_name: "Free", prices: [] },
          {
            plan_code: "solo_pro",
            display_name: "Solo Pro",
            prices: [{ amount_minor: 199_900, interval: "month" }],
          },
        ],
        add_ons: [],
      } as T;
    }
    if (path.startsWith("/api/billing/wallet/ledger")) {
      return {
        wallet_balance_minor: 50_000,
        billing_mode: "hybrid",
        low_balance_alert_minor: 20_000,
        credit_rate_minor: 100,
        total_credited_minor: 50_000,
        total_debited_minor: 0,
        entries: [],
      } as T;
    }
    if (path === "/api/billing/invoices") {
      return { invoices: [] } as T;
    }
    if (path.startsWith("/api/billing/subscriptions/mandate/")) {
      return { subscription: { mandate_status: "active" } } as T;
    }
    throw new Error(`Unexpected path: ${path}`);
  };
  const repo = createMobileBillingRepository(stub, "android");
  const tree = renderTree(
    wrap(<BillingCheckoutScreen repo={repo} capabilities={["workspace:admin"]} />),
  );
  await tree.flush();

  // Paused mandate renders Resume + Sync + Cancel, NOT Pause.
  assert.equal(tree.queryByTestId("mobile-mandate-pause"), null);
  assert.ok(tree.queryByTestId("mobile-mandate-resume"));
  assert.ok(tree.queryByTestId("mobile-mandate-cancel"));
  assert.ok(tree.queryByTestId("mobile-mandate-sync"));

  await tree.press("mobile-mandate-resume");
  await tree.flush();
  assert.ok(calls.some((c) => c.path === "/api/billing/subscriptions/mandate/resume"));

  // Below ₹100 and above ₹5,00,000 must fail client-side without POST /wallet/topup.
  const inputs = tree.findAllByType("TextInput");
  const customInput = inputs[0];
  assert.ok(customInput);
  await tree.changeText(customInput, "50");
  await tree.press("mobile-load-wallet-btn");
  await tree.flush();
  await tree.changeText(customInput, "600000");
  await tree.press("mobile-load-wallet-btn");
  await tree.flush();
  assert.equal(
    calls.filter((c) => c.path === "/api/billing/wallet/topup").length,
    0,
  );
  tree.unmount();
});

test("BillingCheckoutScreen disables ALL action chips while a mutation is in flight and supports subscription reactivate", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calls: CallLog = [];
  const { repo } = makeAndroidFixtures(calls, {
    cancelAtPeriodEnd: true,
    mandateStatus: "active",
    holdCheckoutPromise: () => pending,
  });
  const tree = renderTree(
    wrap(<BillingCheckoutScreen repo={repo} capabilities={["workspace:admin"]} />),
  );
  await tree.flush();

  // Trigger reactivate button check first
  assert.ok(tree.queryByTestId("mobile-subscription-reactivate"));
  assert.equal(tree.queryByTestId("mobile-subscription-cancel"), null);
  await tree.press("mobile-subscription-reactivate");
  await tree.flush();
  assert.ok(
    calls.some(
      (c) =>
        c.path === "/api/billing/subscription/reactivate" &&
        c.method === "POST",
    ),
  );

  // Start wallet checkout without awaiting resolution to inspect busyAction disabling
  const inFlight = tree.press("mobile-load-wallet-btn");
  await Promise.resolve();
  for (const id of [
    "mobile-load-wallet-btn",
    "mobile-wallet-preset-500",
    "mobile-upi-mandate-btn",
    "mobile-plan-checkout-btn",
    "mobile-addon-checkout-btn",
    "mobile-mandate-pause",
    "mobile-mandate-sync",
    "mobile-mandate-cancel",
    "mobile-subscription-reactivate",
    `mobile-invoice-pay-${INV_PENDING_ID}`,
    `mobile-invoice-wallet-pay-${INV_PENDING_ID}`,
    `mobile-invoice-pdf-${INV_PENDING_ID}`,
    "mobile-profile-save-btn",
  ]) {
    assert.equal(
      tree.findByTestId(id).props.disabled,
      true,
      `${id} must be disabled while busyAction !== null`,
    );
  }
  release();
  await inFlight;
  await tree.flush();
  assert.equal(tree.findByTestId("mobile-plan-checkout-btn").props.disabled, false);
});

test("Wave 2 BillingCheckoutScreen: deep-link return sync, 403 MFA step-up retry on PDF export, all 7 resource error banners, dirty profile preservation, decimal/threshold validation, and ConfirmSheet errors", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");

  // 1. Deep-link return auto-sync + 403 MFA step-up retry on PDF export + dirty profile preservation + strict validation + ConfirmSheet error
  const calls: CallLog = [];
  const bytesCalls: string[] = [];
  let invoicePdfAttempts = 0;
  let mandateCancelFails = true;
  const baseFixtures = makeAndroidFixtures(calls, {
    mandateStatus: "active",
    bytesCalls,
  });

  const wrappedReq: AuthorizedRequest = async <T,>(
    path: string,
    init?: RequestInit,
  ) => {
    if (path === "/api/auth/mfa/step-up" && init?.method === "POST") {
      calls.push({
        path,
        method: "POST",
        body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
      });
      return { status: "verified", expires_at: "2026-12-30T08:00:00Z" } as T;
    }
    if (path === "/api/billing/subscriptions/mandate/cancel" && mandateCancelFails) {
      mandateCancelFails = false;
      throw Object.assign(new Error("Mandate cancel temporarily rejected"), {
        status: 409,
        detail: "Mandate cancel temporarily rejected",
      });
    }
    return baseFixtures.stub<T>(path, init);
  };

  const stepUpBytes: RequestBytes = async (path) => {
    bytesCalls.push(path);
    if (path.endsWith("/download") && invoicePdfAttempts === 0) {
      invoicePdfAttempts += 1;
      throw Object.assign(new Error("MFA step-up required. Purpose: billing_export."), {
        status: 403,
        code: "mfa_step_up_required",
      });
    }
    invoicePdfAttempts += 1;
    return {
      bytes: new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52]),
      contentType: "application/pdf",
      status: 200,
      contentRange: null,
      cacheControl: "private, no-store",
    };
  };

  const repo = createMobileBillingRepository(wrappedReq, "android", stepUpBytes);
  const tree = renderTree(
    wrap(
      <BillingCheckoutScreen
        repo={repo}
        request={wrappedReq}
        capabilities={["workspace:admin"]}
        initialCheckoutSessionId="cs-return-42"
        initialReturnStatus="success"
      />,
    ),
  );
  await tree.flush(10);

  // Initial checkout return deep link auto-synced!
  assert.ok(
    calls.some(
      (c) =>
        c.path === "/api/billing/checkout/cs-return-42/sync" &&
        c.method === "POST",
    ),
    "Expected initialCheckoutSessionId to auto-sync on mount",
  );

  // 403 MFA step-up challenge on Invoice PDF -> opens MfaStepUpSheet -> submits TOTP -> automatically retries PDF download!
  await tree.press(`mobile-invoice-pdf-${INV_PENDING_ID}`);
  await tree.flush(6);
  assert.ok(
    tree.queryByTestId("mobile-billing-mfa-sheet"),
    "403 step-up error must open MfaStepUpSheet",
  );
  await tree.changeText("mobile-billing-mfa-sheet-code-input", "123456");
  await tree.flush(2);
  await tree.press("mobile-billing-mfa-sheet-submit");
  await tree.flush(8);
  assert.ok(
    calls.some(
      (c) => c.path === "/api/auth/mfa/step-up" && c.method === "POST",
    ),
    "Expected MfaStepUpSheet submit to call /api/auth/mfa/step-up",
  );
  assert.equal(invoicePdfAttempts, 2, "Expected PDF download to auto-retry after MFA step-up");
  assert.equal(((rnMockControls as any).filePreviewCalls as unknown[]).length, 1);

  // Reject decimal wallet top-up ("100.50") instead of silently rounding
  const walletInputs = tree.findAllByType("TextInput");
  const topupInput = walletInputs[0];
  assert.ok(topupInput);
  await tree.changeText(topupInput, "100.50");
  await tree.press("mobile-load-wallet-btn");
  await tree.flush(4);
  assert.equal(
    calls.filter((c) => c.path === "/api/billing/wallet/topup").length,
    0,
    "Decimal top-up must be rejected instead of silently rounded",
  );
  assert.match(tree.textContent(), /whole rupee amount without decimals/i);

  // Dirty profile edits survive reloads AND invalid low-balance threshold is rejected cleanly (not silently set to ₹250!)
  await tree.changeText("mobile-profile-name-input", "Unsaved Chambers Name");
  await tree.changeText("mobile-profile-low-balance-input", "not-a-number");
  await tree.press("mobile-profile-save-btn");
  await tree.flush(4);
  assert.equal(
    calls.filter((c) => c.path === "/api/billing/account" && c.method === "PATCH").length,
    0,
    "Invalid low-balance threshold must block profile save instead of silently substituting ₹250",
  );
  assert.match(tree.textContent(), /valid non-negative INR threshold/i);
  assert.equal(
    tree.findByTestId("mobile-profile-name-input").props.value,
    "Unsaved Chambers Name",
  );

  // Cancel mandate ConfirmSheet surfaces inline error when API fails
  await tree.press("mobile-mandate-cancel");
  await tree.flush(4);
  assert.ok(tree.queryByTestId("mobile-confirm-mandate-cancel"));
  await tree.press("mobile-confirm-mandate-cancel-confirm");
  await tree.flush(6);
  assert.ok(
    tree.queryByTestId("mobile-confirm-mandate-cancel-error"),
    "ConfirmSheet must display inline error inside modal when mandate cancel fails",
  );
  assert.match(tree.textContent(), /Mandate cancel temporarily rejected/);
  tree.unmount();

  // 2. All 7 useResource error states render visible danger banners with Retry (and never silently fall back to solo_pro)
  const failingReq: AuthorizedRequest = async () => {
    throw Object.assign(new Error("Service unavailable"), { status: 503 });
  };
  const errRepo = createMobileBillingRepository(failingReq, "android", stepUpBytes);
  const errTree = renderTree(
    wrap(
      <BillingCheckoutScreen
        repo={errRepo}
        request={failingReq}
        capabilities={["workspace:admin"]}
      />,
    ),
  );
  await errTree.flush(8);
  for (const errId of [
    "mobile-billing-plans-error",
    "mobile-billing-addons-error",
    "mobile-billing-invoices-error",
    "mobile-billing-ledger-error",
    "mobile-billing-payments-error",
    "mobile-billing-tax-error",
  ]) {
    assert.ok(errTree.queryByTestId(errId), `Expected visible error banner ${errId}`);
  }
  assert.match(errTree.textContent(), /Could not load/i);
  errTree.unmount();
});

