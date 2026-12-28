import { ContractError } from "./contracts.ts";
import type { AuthorizedRequest } from "./repository.ts";

/**
 * Apple App Store Guideline 3.1.1 compliance fence:
 * In-app checkout, wallet loading, UPI AutoPay mandate setup, and payment-link
 * launch are strictly limited to Android. iOS MUST never display or initiate
 * checkout or external purchase flows inside the native app.
 */
export function isInAppCheckoutAllowedForPlatform(platform: string): boolean {
  return platform.trim().toLowerCase() === "android";
}

export function assertAndroidCheckoutPlatform(platform: string): void {
  if (!isInAppCheckoutAllowedForPlatform(platform)) {
    throw new Error("In-app checkout is not available on this platform.");
  }
}

export function computeWalletTopupBreakdown(walletCreditMinor: number): {
  wallet_credit_minor: number;
  gst_minor: number;
  total_payable_minor: number;
} {
  const credit = Math.max(0, Math.round(walletCreditMinor));
  const gst = Math.round((credit * 18) / 100);
  return {
    wallet_credit_minor: credit,
    gst_minor: gst,
    total_payable_minor: credit + gst,
  };
}

export function isSafeCheckoutRedirectUrl(
  url: string | null | undefined,
): url is string {
  if (typeof url !== "string" || !url.trim()) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function formatInrMinor(minor: number): string {
  const rupees = minor / 100;
  return `₹${rupees.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function asObj(v: unknown, label: string): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) {
    throw new ContractError(label);
  }
  return v as Record<string, unknown>;
}

function optObj(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  return v as Record<string, unknown>;
}

function reqStr(v: unknown, label: string): string {
  if (typeof v !== "string" || !v.trim()) throw new ContractError(label);
  return v;
}

function optStr(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}

function rawStr(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function asNum(v: unknown, fallback = 0): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function optNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function asBool(v: unknown, fallback = false): boolean {
  return typeof v === "boolean" ? v : fallback;
}

function asStrArr(v: unknown, max = 50): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v.slice(0, max)) {
    if (typeof item === "string" && item.trim()) out.push(item.trim());
  }
  return out;
}

export type MobileBillingPlan = {
  plan_code: string;
  display_name: string;
  monthly_amount_minor: number | null;
  annual_amount_minor: number | null;
};

export type MobileBillingCurrent = {
  provider_mode: string;
  provider_checkout_enabled: boolean;
  allowed_payment_methods: string[];
  plan_code: string;
  plan_name: string;
  subscription_status: string;
  billing_interval: string;
  mandate_status: string | null;
  mandate_payment_mode: string | null;
  wallet_balance_minor: number;
  billing_mode: string;
  low_balance_alert_minor: number;
  ai_credits_remaining: number | null;
  ai_credits_included: number | null;
};

export type MobileWalletLedgerEntry = {
  id: string;
  entry_type: string;
  direction: string;
  amount_minor: number;
  balance_after_minor: number;
  narration: string;
  category: string;
  created_at: string;
  timestamp_ist: string;
};

export type MobileWalletLedgerPage = {
  wallet_balance_minor: number;
  billing_mode: string;
  low_balance_alert_minor: number;
  credit_rate_minor: number;
  total_credited_minor: number;
  total_debited_minor: number;
  entries: MobileWalletLedgerEntry[];
};

export type MobileBillingInvoice = {
  id: string;
  invoice_number: string;
  receipt_number: string | null;
  invoice_type: string;
  status: string;
  amount_minor: number;
  tax_amount_minor: number;
  total_amount_minor: number;
  amount_received_minor: number;
  due_on: string | null;
  issued_on: string | null;
  payment_link_url: string | null;
};

export type MobileCheckoutResult = {
  id: string;
  checkout_type: string;
  status: string;
  amount_minor: number;
  tax_amount_minor: number;
  total_amount_minor: number;
  provider: string | null;
  provider_checkout_url: string | null;
  provider_order_id: string | null;
  provider_disabled: boolean;
  next_action: string;
};

function decodePlans(raw: unknown): MobileBillingPlan[] {
  const o = asObj(raw, "BillingPlans");
  const plansRaw = Array.isArray(o.plans) ? o.plans : [];
  const plans: MobileBillingPlan[] = [];
  for (const item of plansRaw.slice(0, 30)) {
    const p = optObj(item);
    if (!p) continue;
    const planCode = optStr(p.plan_code);
    const displayName = optStr(p.display_name);
    if (!planCode || !displayName) continue;
    const prices = Array.isArray(p.prices) ? p.prices : [];
    let monthly: number | null = null;
    let annual: number | null = null;
    for (const pr of prices) {
      const po = optObj(pr);
      if (!po) continue;
      if (po.interval === "month") monthly = optNum(po.amount_minor);
      if (po.interval === "year") annual = optNum(po.amount_minor);
    }
    plans.push({
      plan_code: planCode,
      display_name: displayName,
      monthly_amount_minor: monthly,
      annual_amount_minor: annual,
    });
  }
  return plans;
}

function decodeBillingCurrent(raw: unknown): MobileBillingCurrent {
  const o = asObj(raw, "BillingCurrent");
  const provider = optObj(o.payment_provider) ?? {};
  const sub = optObj(o.subscription) ?? {};
  const account = optObj(o.billing_account) ?? {};
  const usage = optObj(o.usage) ?? {};
  return {
    provider_mode: rawStr(provider.mode, "disabled"),
    provider_checkout_enabled: asBool(provider.checkout_enabled, false),
    allowed_payment_methods: asStrArr(provider.allowed_payment_methods, 10),
    plan_code: rawStr(sub.plan_code, "solo_pro"),
    plan_name: rawStr(sub.plan_name, "Current plan"),
    subscription_status: rawStr(sub.status, "active"),
    billing_interval: rawStr(sub.billing_interval, "month"),
    mandate_status: optStr(sub.mandate_status),
    mandate_payment_mode: optStr(sub.mandate_payment_mode),
    wallet_balance_minor: asNum(account.wallet_balance_minor, 0),
    billing_mode: rawStr(account.billing_mode, "subscription"),
    low_balance_alert_minor: asNum(account.low_balance_alert_minor, 25000),
    ai_credits_remaining: optNum(usage.ai_credits_remaining),
    ai_credits_included: optNum(usage.ai_credits_included),
  };
}

function decodeWalletLedgerPage(raw: unknown): MobileWalletLedgerPage {
  const o = asObj(raw, "WalletLedgerPage");
  const entriesRaw = Array.isArray(o.entries) ? o.entries : [];
  const entries: MobileWalletLedgerEntry[] = [];
  for (const item of entriesRaw.slice(0, 200)) {
    const r = optObj(item);
    if (!r) continue;
    entries.push({
      id: reqStr(r.id, "wallet ledger id"),
      entry_type: rawStr(r.entry_type, "usage_debit"),
      direction: rawStr(r.direction, "debit"),
      amount_minor: asNum(r.amount_minor, 0),
      balance_after_minor: asNum(r.balance_after_minor, 0),
      narration: rawStr(r.narration, "Wallet transaction"),
      category: rawStr(r.category, "usage"),
      created_at: rawStr(r.created_at, ""),
      timestamp_ist: rawStr(r.timestamp_ist, rawStr(r.created_at, "")),
    });
  }
  return {
    wallet_balance_minor: asNum(o.wallet_balance_minor, 0),
    billing_mode: rawStr(o.billing_mode, "subscription"),
    low_balance_alert_minor: asNum(o.low_balance_alert_minor, 25000),
    credit_rate_minor: asNum(o.credit_rate_minor, 100),
    total_credited_minor: asNum(o.total_credited_minor, 0),
    total_debited_minor: asNum(o.total_debited_minor, 0),
    entries,
  };
}

function decodeInvoices(raw: unknown): MobileBillingInvoice[] {
  const o = asObj(raw, "BillingInvoices");
  const listRaw = Array.isArray(o.invoices) ? o.invoices : [];
  const invoices: MobileBillingInvoice[] = [];
  for (const item of listRaw.slice(0, 100)) {
    const r = optObj(item);
    if (!r) continue;
    const amount = asNum(r.amount_minor, 0);
    const tax = asNum(r.tax_amount_minor, 0);
    invoices.push({
      id: reqStr(r.id, "invoice id"),
      invoice_number: rawStr(r.invoice_number, "Invoice"),
      receipt_number: optStr(r.receipt_number),
      invoice_type: rawStr(r.invoice_type, "subscription"),
      status: rawStr(r.status, "issued"),
      amount_minor: amount,
      tax_amount_minor: tax,
      total_amount_minor: asNum(r.total_amount_minor, amount + tax),
      amount_received_minor: asNum(r.amount_received_minor, 0),
      due_on: optStr(r.due_on),
      issued_on: optStr(r.issued_on),
      payment_link_url: optStr(r.payment_link_url),
    });
  }
  return invoices;
}

function decodeCheckoutResult(raw: unknown): MobileCheckoutResult {
  const o = asObj(raw, "CheckoutResult");
  const amount = asNum(o.amount_minor, 0);
  const tax = asNum(o.tax_amount_minor, 0);
  return {
    id: reqStr(o.id, "checkout id"),
    checkout_type: rawStr(o.checkout_type, "new_subscription"),
    status: rawStr(o.status, "created"),
    amount_minor: amount,
    tax_amount_minor: tax,
    total_amount_minor: asNum(o.total_amount_minor, amount + tax),
    provider: optStr(o.provider),
    provider_checkout_url: optStr(o.provider_checkout_url),
    provider_order_id: optStr(o.provider_order_id),
    provider_disabled: asBool(o.provider_disabled, false),
    next_action: rawStr(o.next_action, "Checkout order created."),
  };
}

export type MobileBillingRepository = ReturnType<
  typeof createMobileBillingRepository
>;

export function createMobileBillingRepository(
  request: AuthorizedRequest,
  platform: string,
) {
  return {
    platform,
    checkoutAllowed: isInAppCheckoutAllowedForPlatform(platform),

    async getPlans(signal?: AbortSignal): Promise<MobileBillingPlan[]> {
      const raw = await request<unknown>("/api/billing/plans", {
        method: "GET",
        signal,
      });
      return decodePlans(raw);
    },

    async getCurrent(signal?: AbortSignal): Promise<MobileBillingCurrent> {
      const raw = await request<unknown>("/api/billing/current", {
        method: "GET",
        signal,
      });
      return decodeBillingCurrent(raw);
    },

    async listWalletLedger(
      params?: { q?: string; direction?: "credit" | "debit"; limit?: number },
      signal?: AbortSignal,
    ): Promise<MobileWalletLedgerPage> {
      const qs = new URLSearchParams();
      if (params?.q?.trim()) qs.set("q", params.q.trim());
      if (params?.direction) qs.set("direction", params.direction);
      if (params?.limit) qs.set("limit", String(params.limit));
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      const raw = await request<unknown>(`/api/billing/wallet/ledger${suffix}`, {
        method: "GET",
        signal,
      });
      return decodeWalletLedgerPage(raw);
    },

    async listInvoices(signal?: AbortSignal): Promise<MobileBillingInvoice[]> {
      const raw = await request<unknown>("/api/billing/invoices", {
        method: "GET",
        signal,
      });
      return decodeInvoices(raw);
    },

    async createWalletTopup(
      input: { amount_minor: number },
      signal?: AbortSignal,
    ): Promise<MobileCheckoutResult> {
      assertAndroidCheckoutPlatform(platform);
      const raw = await request<unknown>("/api/billing/wallet/topup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount_minor: input.amount_minor,
        }),
        signal,
      });
      return decodeCheckoutResult(raw);
    },

    async createPlanCheckout(
      input: {
        plan_code: string;
        interval: "month" | "year";
        coupon_code?: string;
      },
      signal?: AbortSignal,
    ): Promise<MobileCheckoutResult> {
      assertAndroidCheckoutPlatform(platform);
      const raw = await request<unknown>("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          plan_code: input.plan_code,
          interval: input.interval,
          checkout_type: "new_subscription",
          coupon_code: input.coupon_code?.trim() || null,
        }),
        signal,
      });
      return decodeCheckoutResult(raw);
    },

    async createUpiMandate(
      input: {
        plan_code: string;
        interval?: "month" | "year";
      },
      signal?: AbortSignal,
    ): Promise<MobileCheckoutResult> {
      assertAndroidCheckoutPlatform(platform);
      const raw = await request<unknown>("/api/billing/subscriptions/mandate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          plan_code: input.plan_code,
          interval: input.interval ?? "month",
        }),
        signal,
      });
      return decodeCheckoutResult(raw);
    },

    async manageUpiMandate(
      action: "pause" | "resume" | "cancel" | "sync",
      signal?: AbortSignal,
    ): Promise<{ mandate_status: string | null }> {
      assertAndroidCheckoutPlatform(platform);
      const raw = await request<unknown>(
        `/api/billing/subscriptions/mandate/${encodeURIComponent(action)}`,
        {
          method: "POST",
          signal,
        },
      );
      const o = asObj(raw, "MandateActionResult");
      const sub = optObj(o.subscription) ?? {};
      return {
        mandate_status: optStr(sub.mandate_status),
      };
    },

    async createInvoicePayLink(
      invoiceId: string,
      sendEmail = false,
      signal?: AbortSignal,
    ): Promise<{
      payment_link_url: string | null;
      emailed: boolean;
      provider_disabled: boolean;
    }> {
      assertAndroidCheckoutPlatform(platform);
      const raw = await request<unknown>(
        `/api/billing/invoices/${encodeURIComponent(invoiceId)}/pay-link`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ send_email: sendEmail, force_new: false }),
          signal,
        },
      );
      const o = asObj(raw, "InvoicePayLinkResult");
      return {
        payment_link_url: optStr(o.payment_link_url),
        emailed: asBool(o.emailed, false),
        provider_disabled: asBool(o.provider_disabled, false),
      };
    },
  };
}
