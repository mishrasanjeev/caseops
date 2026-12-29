import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderTree } from "../../../test-support/react-tree-renderer.mjs";
import { rnMockControls } from "../../../test-support/rn-mocks.mjs";
import { ToastProvider } from "../../components/BoundRegister.tsx";
import { createMobileBillingRepository } from "../../domain/billing.ts";
import type { AuthorizedRequest } from "../../domain/repository.ts";
import { BillingCheckoutScreen } from "./BillingCheckoutScreen.tsx";
import { WorkspaceHubScreen } from "./WorkspaceHubScreen.tsx";

function wrap(el: React.ReactElement) {
  return <ToastProvider>{el}</ToastProvider>;
}

function makeAndroidRepo(calls: Array<{ path: string; method: string }>) {
  const stub: AuthorizedRequest = async <T,>(
    path: string,
    init?: RequestInit,
  ): Promise<T> => {
    calls.push({ path, method: init?.method ?? "GET" });
    if (path === "/api/billing/plans") {
      return {
        version: "2026-12",
        plans: [
          {
            plan_code: "solo_pro",
            display_name: "Solo Pro",
            prices: [{ amount_minor: 199_900, interval: "month" }],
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
          ai_credits_remaining: 42,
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
            narration: "AI Legal Draft generation — 5 credits",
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
            id: "inv-pending-1",
            invoice_number: "CO-INV-FY2627-0009",
            receipt_number: null,
            invoice_type: "subscription",
            status: "issued",
            amount_minor: 100_000,
            tax_amount_minor: 18_000,
            total_amount_minor: 118_000,
            amount_received_minor: 0,
            due_on: "2027-01-15",
            issued_on: "2026-12-28",
            payment_link_url: "https://pay.pluralonline.com/inv-9",
          },
        ],
      } as T;
    }
    if (path === "/api/billing/wallet/topup") {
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
    if (path.startsWith("/api/billing/subscriptions/mandate/")) {
      return { subscription: { mandate_status: "paused" } } as T;
    }
    if (path.endsWith("/pay-link")) {
      return {
        invoice_id: "inv-pending-1",
        invoice_number: "CO-INV-FY2627-0009",
        payment_link_url: "https://pay.pluralonline.com/inv-9",
        emailed: true,
        provider_disabled: false,
      } as T;
    }
    throw new Error(`Unexpected path: ${path}`);
  };
  return createMobileBillingRepository(stub, "android");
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

test("BillingCheckoutScreen enforces strict Apple 3.1.1 block on iOS with zero checkout controls or links", () => {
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
  assert.doesNotMatch(
    tree.textContent(),
    /caseops\.ai|http|UPI AutoPay|Load Wallet|Pay Now/i,
  );
  assert.equal(networkCalls, 0);
});

test("BillingCheckoutScreen on Android renders GST wallet top-up, UPI AutoPay, pending invoice payment, and timestamped passbook", async () => {
  rnMockControls.reset();
  rnMockControls.setPlatformOS("android");
  const calls: Array<{ path: string; method: string }> = [];
  const repo = makeAndroidRepo(calls);

  const tree = renderTree(
    wrap(
      <BillingCheckoutScreen repo={repo} capabilities={["workspace:admin"]} />,
    ),
  );
  await tree.flush();

  const text = tree.textContent();
  assert.match(text, /Wallet Credit: ₹1,000\.00/);
  assert.match(text, /GST \(18%\): ₹180\.00/);
  assert.match(text, /Total Payable: ₹1,180\.00/);
  assert.match(text, /AI Legal Draft generation — 5 credits/);
  assert.match(text, /28 Dec 2026, 11:30 AM IST/);
  assert.match(text, /CO-INV-FY2627-0009/);

  await tree.press("mobile-load-wallet-btn");
  await tree.flush();
  assert.ok(
    calls.some(
      (c) => c.path === "/api/billing/wallet/topup" && c.method === "POST",
    ),
  );

  await tree.press("mobile-upi-mandate-btn");
  await tree.flush();
  assert.ok(
    calls.some(
      (c) =>
        c.path === "/api/billing/subscriptions/mandate" && c.method === "POST",
    ),
  );

  await tree.press("mobile-plan-checkout-btn");
  await tree.flush();
  assert.ok(
    calls.some((c) => c.path === "/api/billing/checkout" && c.method === "POST"),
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

  await tree.press("mobile-invoice-pay-inv-pending-1");
  await tree.flush();
  assert.ok(
    calls.some(
      (c) =>
        c.path === "/api/billing/invoices/inv-pending-1/pay-link" &&
        c.method === "POST",
    ),
  );

  // Non-admin, empty, or undefined capabilities on Android see permission boundary (fail-closed)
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
