import { ContractError } from "./contracts.ts";
import type { AuthorizedRequest } from "./repository.ts";
import { safeHttpsUrl } from "./safe-url.ts";
import type { RequestBytes } from "../viewer/contracts.ts";

export const WALLET_MIN_TOPUP_MINOR = 10_000; // ₹100.00
export const WALLET_MAX_TOPUP_MINOR = 50_000_000; // ₹5,00,000.00
export const MAX_BILLING_PDF_BYTES = 15 * 1024 * 1024;
export const RETIRED_IP_WORKSPACE_ADD_ON = "addon_ip_workspace";

const DEFAULT_CHECKOUT_ALLOWED_HOSTS: readonly string[] = [
  "pinelabs.com",
  ".pinelabs.com",
  "pluralonline.com",
  ".pluralonline.com",
  "caseops.ai",
  ".caseops.ai",
];

const MANAGEABLE_MANDATE_STATUSES = new Set([
  "pending",
  "active",
  "paused",
  "halted",
]);

/**
 * Apple App Store Guideline 3.1.1 compliance fence:
 * In-app checkout, wallet loading, UPI AutoPay mandate setup, billing reads,
 * PDF downloads, and payment-link launch are strictly limited to Android.
 * iOS MUST never display or initiate billing or external purchase flows inside
 * the native app.
 */
export function isInAppCheckoutAllowedForPlatform(platform: string): boolean {
  return platform.trim().toLowerCase() === "android";
}

export function assertAndroidCheckoutPlatform(platform: string): void {
  if (!isInAppCheckoutAllowedForPlatform(platform)) {
    throw new Error("In-app checkout is not available on this platform.");
  }
}

export function hasManageableMandate(
  status: string | null | undefined,
): boolean {
  if (typeof status !== "string") return false;
  return MANAGEABLE_MANDATE_STATUSES.has(status.trim().toLowerCase());
}

export function validateWalletTopupMinor(amountMinor: number): string | null {
  if (!Number.isFinite(amountMinor) || !Number.isSafeInteger(amountMinor)) {
    return "Enter a valid wallet top-up amount in INR.";
  }
  if (amountMinor < WALLET_MIN_TOPUP_MINOR) {
    return "Minimum wallet top-up is ₹100.";
  }
  if (amountMinor > WALLET_MAX_TOPUP_MINOR) {
    return "Maximum wallet top-up is ₹5,00,000.";
  }
  return null;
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

function checkoutHostAllowed(
  hostname: string,
  allowedHosts?: readonly string[],
): boolean {
  const host = hostname.toLowerCase();
  if (!host || host.endsWith(".")) return false;
  const rules = allowedHosts
    ? [...DEFAULT_CHECKOUT_ALLOWED_HOSTS, ...allowedHosts]
    : DEFAULT_CHECKOUT_ALLOWED_HOSTS;
  for (const rawRule of rules) {
    if (typeof rawRule !== "string") continue;
    const rule = rawRule.trim().toLowerCase();
    if (!rule || rule === "." || /[\s/\\]/.test(rule)) continue;
    if (rule.startsWith(".")) {
      if (host.length > rule.length && host.endsWith(rule)) return true;
    } else if (host === rule) {
      return true;
    }
  }
  return false;
}

export function normalizeSafeCheckoutRedirectUrl(
  url: unknown,
  allowedHosts?: readonly string[],
): string | null {
  if (typeof url !== "string") return null;
  const normalized = safeHttpsUrl(url);
  if (!normalized) return null;
  try {
    const parsed = new URL(normalized);
    if (!checkoutHostAllowed(parsed.hostname, allowedHosts)) return null;
    return normalized;
  } catch {
    return null;
  }
}

export function isSafeCheckoutRedirectUrl(
  url: unknown,
  allowedHosts?: readonly string[],
): url is string {
  return normalizeSafeCheckoutRedirectUrl(url, allowedHosts) !== null;
}

export function formatInrMinor(minor: number): string {
  const rupees = minor / 100;
  return `₹${rupees.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function invoiceRemainingDueMinor(
  invoice: Pick<
    MobileBillingInvoice,
    "total_amount_minor" | "amount_received_minor" | "tds_deducted_minor"
  >,
): number {
  return Math.max(
    0,
    invoice.total_amount_minor -
      invoice.amount_received_minor -
      invoice.tds_deducted_minor,
  );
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

export type MobileBillingMode = "subscription" | "prepaid_wallet" | "hybrid";

function normalizeBillingMode(v: unknown): MobileBillingMode {
  if (v === "prepaid_wallet" || v === "hybrid" || v === "subscription") {
    return v;
  }
  return "subscription";
}

export type MobileBillingPlan = {
  plan_code: string;
  display_name: string;
  description: string | null;
  segment: string;
  monthly_amount_minor: number | null;
  annual_amount_minor: number | null;
  one_time_amount_minor: number | null;
  default_interval: "month" | "year" | "one_time";
};

export type MobileBillingAddOn = {
  plan_code: string;
  display_name: string;
  description: string | null;
  monthly_amount_minor: number | null;
  annual_amount_minor: number | null;
  one_time_amount_minor: number | null;
  unit_amount_minor: number;
  billing_interval: "month" | "year" | "one_time";
  recurring: boolean;
  eligible_segments: string[] | null;
};

export type MobileBillingAccount = {
  id: string | null;
  billing_name: string | null;
  billing_email: string | null;
  billing_phone: string | null;
  gstin: string | null;
  pan: string | null;
  billing_state: string | null;
  billing_state_code: string | null;
  tax_treatment: string | null;
  wallet_balance_minor: number;
  billing_mode: MobileBillingMode;
  low_balance_alert_minor: number;
};

export type MobileBillingAccountUpdate = {
  billing_name?: string | null;
  billing_email?: string | null;
  billing_phone?: string | null;
  gstin?: string | null;
  pan?: string | null;
  billing_state?: string | null;
  billing_state_code?: string | null;
  billing_mode?: MobileBillingMode;
  low_balance_alert_minor?: number;
};

export type MobileBillingCurrent = {
  provider_mode: string;
  provider_checkout_enabled: boolean;
  provider_disabled: boolean;
  subscriptions_enabled: boolean;
  payment_links_enabled: boolean;
  allowed_payment_methods: string[];
  subscription_id: string | null;
  plan_code: string;
  plan_name: string;
  subscription_status: string;
  billing_interval: string;
  cancel_at_period_end: boolean;
  current_period_end: string | null;
  mandate_status: string | null;
  mandate_payment_mode: string | null;
  mandate_max_amount_minor: number | null;
  mandate_next_debit_at: string | null;
  mandate_last_debited_at: string | null;
  wallet_balance_minor: number;
  billing_mode: MobileBillingMode;
  low_balance_alert_minor: number;
  billing_account: MobileBillingAccount;
  ai_credits_remaining: number | null;
  ai_credits_included: number | null;
  topup_credits_available: number;
};

export type MobileWalletLedgerEntry = {
  id: string;
  entry_type: string;
  direction: string;
  amount_minor: number;
  balance_after_minor: number;
  narration: string;
  category: string;
  actor_name: string | null;
  matter_reference: string | null;
  reference_code: string | null;
  created_at: string;
  timestamp_ist: string;
};

export type MobileWalletLedgerPage = {
  wallet_balance_minor: number;
  billing_mode: MobileBillingMode;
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
  financial_year: string | null;
  status: string;
  amount_minor: number;
  tax_amount_minor: number;
  cgst_amount_minor: number;
  sgst_amount_minor: number;
  igst_amount_minor: number;
  total_amount_minor: number;
  amount_received_minor: number;
  tds_deducted_minor: number;
  due_on: string | null;
  issued_on: string | null;
  paid_on: string | null;
  payment_mode: string | null;
  payment_reference: string | null;
  payment_link_url: string | null;
};

export type MobileBillingPayment = {
  id: string;
  checkout_session_id: string | null;
  checkout_type: string;
  merchant_reference: string;
  provider_order_id: string | null;
  provider_payment_id: string | null;
  status: string;
  amount_minor: number;
  tax_amount_minor: number;
  total_amount_minor: number;
  amount_paid_minor: number;
  currency: string;
  payment_mode: string | null;
  payment_method_summary: string | null;
  acquirer_rrn: string | null;
  client_platform: string;
  invoice_id: string | null;
  invoice_number: string | null;
  receipt_number: string | null;
  paid_at: string | null;
  paid_at_ist: string | null;
  created_at: string;
  created_at_ist: string;
};

export type MobileTaxSeller = {
  legal_name: string;
  trade_name: string;
  gstin: string;
  pan: string | null;
  state_name: string | null;
  state_code: string | null;
  sac_code: string;
};

export type MobileTaxSummaryTotals = {
  invoice_count: number;
  paid_count: number;
  pending_count: number;
  taxable_total_minor: number;
  cgst_total_minor: number;
  sgst_total_minor: number;
  igst_total_minor: number;
  tax_total_minor: number;
  grand_total_minor: number;
  amount_paid_minor: number;
  tds_total_minor: number;
  outstanding_minor: number;
};

export type MobileTaxInvoiceRow = {
  id: string;
  invoice_number: string;
  receipt_number: string | null;
  financial_year: string;
  invoice_type: string;
  issued_on: string;
  paid_on: string | null;
  status: string;
  sac_code: string;
  buyer_gstin: string | null;
  place_of_supply: string | null;
  taxable_amount_minor: number;
  cgst_amount_minor: number;
  sgst_amount_minor: number;
  igst_amount_minor: number;
  tax_amount_minor: number;
  total_amount_minor: number;
  amount_received_minor: number;
  tds_deducted_minor: number;
  payment_mode: string | null;
  payment_reference: string | null;
};

export type MobileTaxSummary = {
  financial_year: string;
  available_financial_years: string[];
  seller: MobileTaxSeller;
  totals: MobileTaxSummaryTotals;
  invoices: MobileTaxInvoiceRow[];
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

export type MobileInvoicePayLinkResult = {
  invoice_id: string | null;
  invoice_number: string | null;
  checkout_session_id: string | null;
  payment_link_url: string | null;
  emailed: boolean;
  provider_disabled: boolean;
  email_error: string | null;
};

export type MobileWalletInvoicePayResult = {
  invoice_id: string;
  invoice_number: string | null;
  receipt_number: string | null;
  status: string;
  wallet_balance_minor: number | null;
  amount_debited_minor: number | null;
};

export type MobileInvoiceResendResult = {
  invoice_id: string;
  invoice_number: string;
  emailed: boolean;
  email_error: string | null;
  kind: string;
};

export type MobileSubscriptionActionResult = {
  status: string;
  cancel_at_period_end: boolean;
  mandate_status: string | null;
};

function decodeBillingAccount(raw: unknown): MobileBillingAccount {
  const account = optObj(raw) ?? {};
  return {
    id: optStr(account.id),
    billing_name: optStr(account.billing_name),
    billing_email: optStr(account.billing_email),
    billing_phone: optStr(account.billing_phone),
    gstin: optStr(account.gstin),
    pan: optStr(account.pan),
    billing_state: optStr(account.billing_state),
    billing_state_code: optStr(account.billing_state_code),
    tax_treatment: optStr(account.tax_treatment),
    wallet_balance_minor: asNum(account.wallet_balance_minor, 0),
    billing_mode: normalizeBillingMode(account.billing_mode),
    low_balance_alert_minor: asNum(account.low_balance_alert_minor, 25000),
  };
}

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
    let oneTime: number | null = null;
    for (const pr of prices) {
      const po = optObj(pr);
      if (!po) continue;
      if (po.interval === "month") monthly = optNum(po.amount_minor);
      if (po.interval === "year") annual = optNum(po.amount_minor);
      if (po.interval === "one_time") oneTime = optNum(po.amount_minor);
    }
    const defaultInterval: "month" | "year" | "one_time" =
      monthly !== null ? "month" : annual !== null ? "year" : "one_time";
    plans.push({
      plan_code: planCode,
      display_name: displayName,
      description: optStr(p.description),
      segment: rawStr(p.segment, "solo"),
      monthly_amount_minor: monthly,
      annual_amount_minor: annual,
      one_time_amount_minor: oneTime,
      default_interval: defaultInterval,
    });
  }
  return plans;
}

function decodeAddOns(raw: unknown): MobileBillingAddOn[] {
  const o = asObj(raw, "BillingAddOns");
  const listRaw = Array.isArray(o.add_ons) ? o.add_ons : [];
  const addOns: MobileBillingAddOn[] = [];
  for (const item of listRaw.slice(0, 50)) {
    const p = optObj(item);
    if (!p) continue;
    const planCode = optStr(p.plan_code);
    const displayName = optStr(p.display_name);
    if (!planCode || !displayName || planCode === RETIRED_IP_WORKSPACE_ADD_ON) {
      continue;
    }
    const prices = Array.isArray(p.prices) ? p.prices : [];
    let monthly: number | null = null;
    let annual: number | null = null;
    let oneTime: number | null = null;
    for (const pr of prices) {
      const po = optObj(pr);
      if (!po) continue;
      if (po.interval === "month") monthly = optNum(po.amount_minor);
      if (po.interval === "year") annual = optNum(po.amount_minor);
      if (po.interval === "one_time") oneTime = optNum(po.amount_minor);
    }
    let billingInterval: "month" | "year" | "one_time" = "one_time";
    let unitAmount = oneTime ?? 0;
    if (oneTime !== null) {
      billingInterval = "one_time";
      unitAmount = oneTime;
    } else if (monthly !== null) {
      billingInterval = "month";
      unitAmount = monthly;
    } else if (annual !== null) {
      billingInterval = "year";
      unitAmount = annual;
    }
    const eligible = Array.isArray(p.eligible_segments)
      ? asStrArr(p.eligible_segments, 20)
      : null;
    addOns.push({
      plan_code: planCode,
      display_name: displayName,
      description: optStr(p.description),
      monthly_amount_minor: monthly,
      annual_amount_minor: annual,
      one_time_amount_minor: oneTime,
      unit_amount_minor: unitAmount,
      billing_interval: billingInterval,
      recurring: billingInterval !== "one_time",
      eligible_segments: eligible,
    });
  }
  return addOns;
}

function decodeBillingCurrent(raw: unknown): MobileBillingCurrent {
  const o = asObj(raw, "BillingCurrent");
  const provider = optObj(o.payment_provider) ?? {};
  const sub = optObj(o.subscription) ?? {};
  const account = decodeBillingAccount(o.billing_account);
  const usage = optObj(o.usage) ?? {};
  const providerDisabled = asBool(provider.provider_disabled, false);
  return {
    provider_mode: rawStr(provider.mode, "disabled"),
    provider_checkout_enabled: asBool(provider.live_checkout_enabled, false),
    provider_disabled: providerDisabled,
    subscriptions_enabled: asBool(provider.subscriptions_enabled, false),
    payment_links_enabled:
      typeof provider.payment_links_enabled === "boolean"
        ? provider.payment_links_enabled
        : !providerDisabled,
    allowed_payment_methods: asStrArr(provider.allowed_payment_methods, 10),
    subscription_id: optStr(sub.id),
    plan_code: rawStr(sub.plan_code, "solo_pro"),
    plan_name: rawStr(sub.plan_name, "Current plan"),
    subscription_status: rawStr(sub.status, "active"),
    billing_interval: rawStr(sub.billing_interval, "month"),
    cancel_at_period_end: asBool(sub.cancel_at_period_end, false),
    current_period_end: optStr(sub.current_period_end),
    mandate_status: optStr(sub.mandate_status),
    mandate_payment_mode: optStr(sub.mandate_payment_mode),
    mandate_max_amount_minor: optNum(sub.mandate_max_amount_minor),
    mandate_next_debit_at: optStr(sub.mandate_next_debit_at),
    mandate_last_debited_at: optStr(sub.mandate_last_debited_at),
    wallet_balance_minor: account.wallet_balance_minor,
    billing_mode: account.billing_mode,
    low_balance_alert_minor: account.low_balance_alert_minor,
    billing_account: account,
    ai_credits_remaining: optNum(usage.ai_credits_remaining),
    ai_credits_included: optNum(usage.ai_credits_included),
    topup_credits_available: asNum(usage.topup_credits_available, 0),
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
      actor_name: optStr(r.actor_name),
      matter_reference: optStr(r.matter_reference),
      reference_code: optStr(r.reference_code),
      created_at: rawStr(r.created_at, ""),
      timestamp_ist: rawStr(r.timestamp_ist, rawStr(r.created_at, "")),
    });
  }
  return {
    wallet_balance_minor: asNum(o.wallet_balance_minor, 0),
    billing_mode: normalizeBillingMode(o.billing_mode),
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
      financial_year: optStr(r.financial_year),
      status: rawStr(r.status, "issued"),
      amount_minor: amount,
      tax_amount_minor: tax,
      cgst_amount_minor: asNum(r.cgst_amount_minor, 0),
      sgst_amount_minor: asNum(r.sgst_amount_minor, 0),
      igst_amount_minor: asNum(r.igst_amount_minor, 0),
      total_amount_minor: asNum(r.total_amount_minor, amount + tax),
      amount_received_minor: asNum(r.amount_received_minor, 0),
      tds_deducted_minor: asNum(r.tds_deducted_minor, 0),
      due_on: optStr(r.due_on),
      issued_on: optStr(r.issued_on),
      paid_on: optStr(r.paid_on),
      payment_mode: optStr(r.payment_mode),
      payment_reference: optStr(r.payment_utr) ?? optStr(r.payment_reference),
      payment_link_url: optStr(r.payment_link_url),
    });
  }
  return invoices;
}

function decodePayments(raw: unknown): MobileBillingPayment[] {
  const o = asObj(raw, "BillingPayments");
  const listRaw = Array.isArray(o.payments) ? o.payments : [];
  const payments: MobileBillingPayment[] = [];
  for (const item of listRaw.slice(0, 200)) {
    const r = optObj(item);
    if (!r) continue;
    const amount = asNum(r.amount_minor, 0);
    const tax = asNum(r.tax_amount_minor, 0);
    payments.push({
      id: reqStr(r.id, "payment id"),
      checkout_session_id: optStr(r.checkout_session_id),
      checkout_type: rawStr(r.checkout_type, "subscription"),
      merchant_reference: rawStr(r.merchant_reference, ""),
      provider_order_id: optStr(r.provider_order_id),
      provider_payment_id: optStr(r.provider_payment_id),
      status: rawStr(r.status, "created"),
      amount_minor: amount,
      tax_amount_minor: tax,
      total_amount_minor: asNum(r.total_amount_minor, amount + tax),
      amount_paid_minor: asNum(r.amount_paid_minor, 0),
      currency: rawStr(r.currency, "INR"),
      payment_mode: optStr(r.payment_mode),
      payment_method_summary: optStr(r.payment_method_summary),
      acquirer_rrn: optStr(r.acquirer_rrn),
      client_platform: rawStr(r.client_platform, "android"),
      invoice_id: optStr(r.invoice_id),
      invoice_number: optStr(r.invoice_number),
      receipt_number: optStr(r.receipt_number),
      paid_at: optStr(r.paid_at),
      paid_at_ist: optStr(r.paid_at_ist),
      created_at: rawStr(r.created_at, ""),
      created_at_ist: rawStr(r.created_at_ist, rawStr(r.created_at, "")),
    });
  }
  return payments;
}

function decodeTaxSummary(raw: unknown): MobileTaxSummary {
  const o = asObj(raw, "BillingTaxSummary");
  const sellerObj = optObj(o.seller) ?? {};
  const totalsObj = optObj(o.totals) ?? {};
  const rowsRaw = Array.isArray(o.invoices) ? o.invoices : [];
  const invoices: MobileTaxInvoiceRow[] = [];
  for (const item of rowsRaw.slice(0, 200)) {
    const r = optObj(item);
    if (!r) continue;
    const taxable = asNum(r.taxable_amount_minor, 0);
    const tax = asNum(r.tax_amount_minor, 0);
    invoices.push({
      id: reqStr(r.id, "tax invoice id"),
      invoice_number: rawStr(r.invoice_number, "Invoice"),
      receipt_number: optStr(r.receipt_number),
      financial_year: rawStr(r.financial_year, "ALL"),
      invoice_type: rawStr(r.invoice_type, "subscription"),
      issued_on: rawStr(r.issued_on, ""),
      paid_on: optStr(r.paid_on),
      status: rawStr(r.status, "issued"),
      sac_code: rawStr(r.sac_code, "998314"),
      buyer_gstin: optStr(r.buyer_gstin),
      place_of_supply: optStr(r.place_of_supply),
      taxable_amount_minor: taxable,
      cgst_amount_minor: asNum(r.cgst_amount_minor, 0),
      sgst_amount_minor: asNum(r.sgst_amount_minor, 0),
      igst_amount_minor: asNum(r.igst_amount_minor, 0),
      tax_amount_minor: tax,
      total_amount_minor: asNum(r.total_amount_minor, taxable + tax),
      amount_received_minor: asNum(r.amount_received_minor, 0),
      tds_deducted_minor: asNum(r.tds_deducted_minor, 0),
      payment_mode: optStr(r.payment_mode),
      payment_reference: optStr(r.payment_reference),
    });
  }
  return {
    financial_year: rawStr(o.financial_year, "ALL"),
    available_financial_years: asStrArr(o.available_financial_years, 20),
    seller: {
      legal_name: rawStr(sellerObj.legal_name, "Orchestrum Technologies LLP"),
      trade_name: rawStr(sellerObj.trade_name, "CaseOps"),
      gstin: rawStr(sellerObj.gstin, "09AANCM5923C1ZD"),
      pan: optStr(sellerObj.pan),
      state_name: optStr(sellerObj.state_name),
      state_code: optStr(sellerObj.state_code),
      sac_code: rawStr(sellerObj.sac_code, "998314"),
    },
    totals: {
      invoice_count: asNum(totalsObj.invoice_count, invoices.length),
      paid_count: asNum(totalsObj.paid_count, 0),
      pending_count: asNum(totalsObj.pending_count, 0),
      taxable_total_minor: asNum(totalsObj.taxable_total_minor, 0),
      cgst_total_minor: asNum(totalsObj.cgst_total_minor, 0),
      sgst_total_minor: asNum(totalsObj.sgst_total_minor, 0),
      igst_total_minor: asNum(totalsObj.igst_total_minor, 0),
      tax_total_minor: asNum(totalsObj.tax_total_minor, 0),
      grand_total_minor: asNum(totalsObj.grand_total_minor, 0),
      amount_paid_minor: asNum(totalsObj.amount_paid_minor, 0),
      tds_total_minor: asNum(totalsObj.tds_total_minor, 0),
      outstanding_minor: asNum(totalsObj.outstanding_minor, 0),
    },
    invoices,
  };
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

function decodeSubscriptionActionResult(
  raw: unknown,
): MobileSubscriptionActionResult {
  const o = asObj(raw, "SubscriptionActionResult");
  const sub = optObj(o.subscription) ?? {};
  return {
    status: rawStr(sub.status, "active"),
    cancel_at_period_end: asBool(sub.cancel_at_period_end, false),
    mandate_status: optStr(sub.mandate_status),
  };
}

function decodeWalletInvoicePayResult(
  raw: unknown,
  fallbackInvoiceId: string,
): MobileWalletInvoicePayResult {
  const o = asObj(raw, "WalletInvoicePayResult");
  const inv = optObj(o.invoice) ?? {};
  return {
    invoice_id: optStr(o.invoice_id) ?? optStr(inv.id) ?? fallbackInvoiceId,
    invoice_number: optStr(o.invoice_number) ?? optStr(inv.invoice_number),
    receipt_number: optStr(o.receipt_number) ?? optStr(inv.receipt_number),
    status: rawStr(o.status, rawStr(inv.status, "paid")),
    wallet_balance_minor: optNum(o.wallet_balance_minor),
    amount_debited_minor: optNum(o.amount_paid_minor) ?? optNum(o.amount_debited_minor),
  };
}

export type MobileBillingRepository = ReturnType<
  typeof createMobileBillingRepository
>;

export function createMobileBillingRepository(
  request: AuthorizedRequest,
  platform: string,
  requestBytes?: RequestBytes,
) {
  const resolveBytesFetcher = (override?: RequestBytes): RequestBytes => {
    const fn = override ?? requestBytes;
    if (!fn) {
      throw new Error("PDF download transport is unavailable.");
    }
    return fn;
  };

  return {
    platform,
    checkoutAllowed: isInAppCheckoutAllowedForPlatform(platform),
    hasBytesTransport: Boolean(requestBytes),

    async getPlans(signal?: AbortSignal): Promise<MobileBillingPlan[]> {
      assertAndroidCheckoutPlatform(platform);
      const raw = await request<unknown>("/api/billing/plans", {
        method: "GET",
        signal,
      });
      return decodePlans(raw);
    },

    async getAddOns(signal?: AbortSignal): Promise<MobileBillingAddOn[]> {
      assertAndroidCheckoutPlatform(platform);
      const raw = await request<unknown>("/api/billing/add-ons", {
        method: "GET",
        signal,
      });
      return decodeAddOns(raw);
    },

    async getCurrent(signal?: AbortSignal): Promise<MobileBillingCurrent> {
      assertAndroidCheckoutPlatform(platform);
      const raw = await request<unknown>("/api/billing/current", {
        method: "GET",
        signal,
      });
      return decodeBillingCurrent(raw);
    },

    async updateAccount(
      input: MobileBillingAccountUpdate,
      signal?: AbortSignal,
    ): Promise<MobileBillingAccount> {
      assertAndroidCheckoutPlatform(platform);
      const raw = await request<unknown>("/api/billing/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
        signal,
      });
      return decodeBillingAccount(asObj(raw, "BillingAccount"));
    },

    async listWalletLedger(
      params?: { q?: string; direction?: "credit" | "debit"; limit?: number },
      signal?: AbortSignal,
    ): Promise<MobileWalletLedgerPage> {
      assertAndroidCheckoutPlatform(platform);
      const qs = new URLSearchParams();
      if (params?.q?.trim()) qs.set("q", params.q.trim());
      if (params?.direction) qs.set("direction", params.direction);
      if (params?.limit) qs.set("limit", String(params.limit));
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      const raw = await request<unknown>(
        `/api/billing/wallet/ledger${suffix}`,
        {
          method: "GET",
          signal,
        },
      );
      return decodeWalletLedgerPage(raw);
    },

    async listInvoices(signal?: AbortSignal): Promise<MobileBillingInvoice[]> {
      assertAndroidCheckoutPlatform(platform);
      const raw = await request<unknown>("/api/billing/invoices", {
        method: "GET",
        signal,
      });
      return decodeInvoices(raw);
    },

    async listPayments(
      limit = 100,
      signal?: AbortSignal,
    ): Promise<MobileBillingPayment[]> {
      assertAndroidCheckoutPlatform(platform);
      const bounded = Math.min(500, Math.max(1, Math.round(limit)));
      const raw = await request<unknown>(
        `/api/billing/payments?limit=${bounded}`,
        {
          method: "GET",
          signal,
        },
      );
      return decodePayments(raw);
    },

    async getTaxSummary(
      financialYear?: string,
      signal?: AbortSignal,
    ): Promise<MobileTaxSummary> {
      assertAndroidCheckoutPlatform(platform);
      const fy = financialYear?.trim();
      const suffix = fy ? `?financial_year=${encodeURIComponent(fy)}` : "";
      const raw = await request<unknown>(`/api/billing/tax-summary${suffix}`, {
        method: "GET",
        signal,
      });
      return decodeTaxSummary(raw);
    },

    async createWalletTopup(
      input: { amount_minor: number },
      signal?: AbortSignal,
    ): Promise<MobileCheckoutResult> {
      assertAndroidCheckoutPlatform(platform);
      const boundError = validateWalletTopupMinor(input.amount_minor);
      if (boundError) {
        throw new Error(boundError);
      }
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

    async createAddOnCheckout(
      input: {
        add_on_code: string;
        interval?: "month" | "year";
        quantity?: number;
      },
      signal?: AbortSignal,
    ): Promise<MobileCheckoutResult> {
      assertAndroidCheckoutPlatform(platform);
      const quantity = Math.min(
        1000,
        Math.max(1, Math.round(input.quantity ?? 1)),
      );
      const raw = await request<unknown>("/api/billing/add-ons/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          add_on_code: input.add_on_code,
          interval: input.interval ?? null,
          quantity,
        }),
        signal,
      });
      return decodeCheckoutResult(raw);
    },

    async syncCheckout(
      sessionId: string,
      signal?: AbortSignal,
    ): Promise<MobileCheckoutResult> {
      assertAndroidCheckoutPlatform(platform);
      const raw = await request<unknown>(
        `/api/billing/checkout/${encodeURIComponent(sessionId)}/sync`,
        {
          method: "POST",
          signal,
        },
      );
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
    ): Promise<MobileSubscriptionActionResult> {
      assertAndroidCheckoutPlatform(platform);
      const raw = await request<unknown>(
        `/api/billing/subscriptions/mandate/${encodeURIComponent(action)}`,
        {
          method: "POST",
          signal,
        },
      );
      return decodeSubscriptionActionResult(raw);
    },

    async cancelSubscription(
      signal?: AbortSignal,
    ): Promise<MobileSubscriptionActionResult> {
      assertAndroidCheckoutPlatform(platform);
      const raw = await request<unknown>("/api/billing/subscription/cancel", {
        method: "POST",
        signal,
      });
      return decodeSubscriptionActionResult(raw);
    },

    async reactivateSubscription(
      signal?: AbortSignal,
    ): Promise<MobileSubscriptionActionResult> {
      assertAndroidCheckoutPlatform(platform);
      const raw = await request<unknown>(
        "/api/billing/subscription/reactivate",
        {
          method: "POST",
          signal,
        },
      );
      return decodeSubscriptionActionResult(raw);
    },

    async createInvoicePayLink(
      invoiceId: string,
      sendEmail = false,
      signal?: AbortSignal,
    ): Promise<MobileInvoicePayLinkResult> {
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
        invoice_id: optStr(o.invoice_id),
        invoice_number: optStr(o.invoice_number),
        checkout_session_id: optStr(o.checkout_session_id),
        payment_link_url: optStr(o.payment_link_url),
        emailed: asBool(o.emailed, false),
        provider_disabled: asBool(o.provider_disabled, false),
        email_error: optStr(o.email_error),
      };
    },

    async payInvoiceWithWallet(
      invoiceId: string,
      signal?: AbortSignal,
    ): Promise<MobileWalletInvoicePayResult> {
      assertAndroidCheckoutPlatform(platform);
      const raw = await request<unknown>(
        `/api/billing/invoices/${encodeURIComponent(invoiceId)}/pay-with-wallet`,
        {
          method: "POST",
          signal,
        },
      );
      return decodeWalletInvoicePayResult(raw, invoiceId);
    },

    async resendInvoiceEmail(
      invoiceId: string,
      signal?: AbortSignal,
    ): Promise<MobileInvoiceResendResult> {
      assertAndroidCheckoutPlatform(platform);
      const raw = await request<unknown>(
        `/api/billing/invoices/${encodeURIComponent(invoiceId)}/resend`,
        {
          method: "POST",
          signal,
        },
      );
      const o = asObj(raw, "InvoiceResendResult");
      return {
        invoice_id: optStr(o.invoice_id) ?? invoiceId,
        invoice_number: rawStr(o.invoice_number, ""),
        emailed: asBool(o.emailed, false),
        email_error: optStr(o.email_error),
        kind: rawStr(o.kind, "invoice"),
      };
    },

    async downloadInvoicePdf(
      invoiceId: string,
      fetcher?: RequestBytes,
      signal?: AbortSignal,
    ) {
      assertAndroidCheckoutPlatform(platform);
      const bytesFetcher = resolveBytesFetcher(fetcher);
      return bytesFetcher(
        `/api/billing/invoices/${encodeURIComponent(invoiceId)}/download`,
        {
          maxBytes: MAX_BILLING_PDF_BYTES,
          signal,
        },
      );
    },

    async downloadReceiptPdf(
      invoiceId: string,
      fetcher?: RequestBytes,
      signal?: AbortSignal,
    ) {
      assertAndroidCheckoutPlatform(platform);
      const bytesFetcher = resolveBytesFetcher(fetcher);
      return bytesFetcher(
        `/api/billing/invoices/${encodeURIComponent(invoiceId)}/receipt`,
        {
          maxBytes: MAX_BILLING_PDF_BYTES,
          signal,
        },
      );
    },
  };
}
