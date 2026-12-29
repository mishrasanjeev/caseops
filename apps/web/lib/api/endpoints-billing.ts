import { apiRequest } from "./client";
import { apiGetRequest, type EndpointRequestOptions } from "./endpoints-shared";
import { downloadApiFile } from "./endpoints-shared";
import { billingCheckoutResponse, type BillingCheckoutResponse, billingCreditLedgerResponse, type BillingCreditLedgerResponse, billingCurrentResponse, type BillingCurrentResponse, billingInvoiceListResponse, type BillingInvoiceListResponse, billingPlansResponse, type BillingPlansResponse, billingUsageReportResponse, type BillingUsageReportResponse, demoRequestResponse, type DemoRequestResponse } from "./schemas-billing";
import { invoiceNumberPreviewResponse, type InvoiceNumberPreviewResponse, matterBillingProfile, type MatterBillingProfile, matterBillingProfileListResponse, type MatterBillingProfileListResponse, matterBillingRate, type MatterBillingRate } from "./schemas-matters";

// --- Billing: invoices + time entries + provider-gated Pine Labs payment links ---
// The backend gates these on invoices:issue, invoices:send_payment_link,
// and time_entries:write respectively. The UI's useCapability guards
// mirror that; the server remains the source of truth.

export type InvoiceStatus =
  | "draft"
  // Written by the outside-counsel portal on invoice submission (EH-SGR-02).
  | "needs_review"
  | "issued"
  | "partially_paid"
  | "paid"
  | "void";

export type MatterInvoiceRecord = {
  id: string;
  matter_id: string;
  invoice_number: string;
  status: InvoiceStatus;
  currency: string;
  subtotal_amount_minor: number;
  taxable_value_minor?: number;
  cgst_amount_minor?: number;
  sgst_amount_minor?: number;
  igst_amount_minor?: number;
  tax_amount_minor: number;
  total_amount_minor: number;
  amount_received_minor: number;
  tds_deducted_minor?: number;
  payment_adjustment_minor?: number;
  balance_due_minor: number;
  issued_on: string;
  due_on: string | null;
  client_name: string | null;
  client_billing_name?: string | null;
  client_billing_address?: string | null;
  client_gstin?: string | null;
  place_of_supply?: string | null;
  sac_hsn?: string | null;
  firm_legal_name?: string | null;
  firm_address?: string | null;
  firm_gstin?: string | null;
  firm_pan?: string | null;
  notes: string | null;
  pine_labs_payment_url: string | null;
  pine_labs_order_id: string | null;
  created_at: string;
};

export type MatterTimeEntryRecord = {
  id: string;
  matter_id: string;
  author_membership_id: string | null;
  author_name: string | null;
  work_date: string;
  description: string;
  duration_minutes: number;
  billable: boolean;
  rate_currency: string;
  rate_amount_minor: number | null;
  billing_rate_id?: string | null;
  rate_source?: string | null;
  total_amount_minor: number;
  is_invoiced: boolean;
  created_at: string;
};

export async function createMatterInvoice(input: {
  matterId: string;
  invoiceNumber?: string | null;
  issuedOn: string;
  dueOn?: string | null;
  clientName?: string | null;
  clientBillingName?: string | null;
  clientBillingAddress?: string | null;
  clientGstin?: string | null;
  placeOfSupply?: string | null;
  sacHsn?: string | null;
  status?: InvoiceStatus;
  tdsDeductedMinor?: number;
  paymentAdjustmentMinor?: number;
  notes?: string | null;
  includeUninvoicedTimeEntries?: boolean;
  manualItems?: Array<{
    description: string;
    amount_minor: number;
    category?: string | null;
    sac_hsn?: string | null;
  }>;
}): Promise<MatterInvoiceRecord> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/invoices`,
    {
      method: "POST",
      body: {
        invoice_number: input.invoiceNumber || null,
        issued_on: input.issuedOn,
        due_on: input.dueOn ?? null,
        client_name: input.clientName ?? null,
        client_billing_name: input.clientBillingName ?? null,
        client_billing_address: input.clientBillingAddress ?? null,
        client_gstin: input.clientGstin ?? null,
        place_of_supply: input.placeOfSupply ?? null,
        sac_hsn: input.sacHsn ?? null,
        status: input.status ?? "draft",
        tds_deducted_minor: input.tdsDeductedMinor ?? 0,
        payment_adjustment_minor: input.paymentAdjustmentMinor ?? 0,
        notes: input.notes ?? null,
        include_uninvoiced_time_entries: input.includeUninvoicedTimeEntries ?? true,
        manual_items: input.manualItems ?? [],
      },
    },
  );
  return data as MatterInvoiceRecord;
}

export async function createInvoicePaymentLink(input: {
  matterId: string;
  invoiceId: string;
  customerName?: string | null;
  customerEmail?: string | null;
  customerPhone?: string | null;
  description?: string | null;
  amountMinor?: number | null;
}): Promise<MatterInvoiceRecord> {
  const data = await apiRequest<unknown>(
    // The payments router is mounted at /api/payments. Keeping the prefix
    // here (rather than dropping it from router.py) preserves the
    // Pine Labs webhook URL that was registered on their end against
    // /api/payments/pine-labs/webhook. Changing that mount would require
    // a webhook URL rotation on the Pine Labs portal.
    `/api/payments/matters/${input.matterId}/invoices/${input.invoiceId}/pine-labs/link`,
    {
      method: "POST",
      body: {
        customer_name: input.customerName ?? null,
        customer_email: input.customerEmail ?? null,
        customer_phone: input.customerPhone ?? null,
        description: input.description ?? null,
        amount_minor: input.amountMinor ?? null,
      },
    },
  );
  return data as MatterInvoiceRecord;
}

export async function syncInvoicePaymentLink(input: {
  matterId: string;
  invoiceId: string;
}): Promise<MatterInvoiceRecord> {
  const data = await apiRequest<unknown>(
    `/api/payments/matters/${input.matterId}/invoices/${input.invoiceId}/pine-labs/sync`,
    { method: "POST", body: {} },
  );
  return data as MatterInvoiceRecord;
}

export type PaymentConfig = { pine_labs_configured: boolean };

/**
 * Fetch the environment-level payment-gateway readiness so the UI
 * can gate the Pay Link button before the user clicks it (BUG-015).
 * Cached at the React-Query layer for 5 minutes; every tenant in an
 * environment sees the same answer.
 */
export async function fetchPaymentConfig(options?: EndpointRequestOptions): Promise<PaymentConfig> {
  return apiGetRequest<PaymentConfig>("/api/payments/config", options);
}

export async function createMatterTimeEntry(input: {
  matterId: string;
  workDate: string;
  description: string;
  durationMinutes: number;
  billable?: boolean;
  rateCurrency?: string;
  rateAmountMinor?: number | null;
}): Promise<MatterTimeEntryRecord> {
  const data = await apiRequest<unknown>(
    `/api/matters/${input.matterId}/time-entries`,
    {
      method: "POST",
      body: {
        work_date: input.workDate,
        description: input.description,
        duration_minutes: input.durationMinutes,
        billable: input.billable ?? true,
        rate_currency: input.rateCurrency ?? "INR",
        rate_amount_minor: input.rateAmountMinor ?? null,
      },
    },
  );
  return data as MatterTimeEntryRecord;
}

export async function fetchMatterBillingProfiles(options?: EndpointRequestOptions): Promise<MatterBillingProfileListResponse> {
  const data = await apiGetRequest<unknown>("/api/admin/matter-billing", options);
  return matterBillingProfileListResponse.parse(data);
}

export async function createMatterBillingProfile(
  input: Partial<MatterBillingProfile> & { name: string },
): Promise<MatterBillingProfile> {
  const data = await apiRequest<unknown>("/api/admin/matter-billing", {
    method: "POST",
    body: input,
  });
  return matterBillingProfile.parse(data);
}

export async function updateMatterBillingProfile(input: {
  profileId: string;
  body: Partial<MatterBillingProfile>;
}): Promise<MatterBillingProfile> {
  const data = await apiRequest<unknown>(
    `/api/admin/matter-billing/${input.profileId}`,
    { method: "PATCH", body: input.body },
  );
  return matterBillingProfile.parse(data);
}

export async function createMatterBillingRate(input: {
  profileId: string;
  body: {
    rate_scope: "user" | "role" | "practice_area" | "default";
    amount_minor_per_hour: number;
    membership_id?: string | null;
    role?: string | null;
    practice_area?: string | null;
    currency?: string;
    effective_from?: string | null;
    effective_to?: string | null;
    is_active?: boolean;
  };
}): Promise<MatterBillingRate> {
  const data = await apiRequest<unknown>(
    `/api/admin/matter-billing/${input.profileId}/rates`,
    { method: "POST", body: input.body },
  );
  return matterBillingRate.parse(data);
}

export async function fetchMatterInvoiceNumberPreview(
  profileId?: string,
  options?: EndpointRequestOptions,
): Promise<InvoiceNumberPreviewResponse> {
  const suffix = profileId ? `?profile_id=${encodeURIComponent(profileId)}` : "";
  const data = await apiGetRequest<unknown>(
    `/api/admin/matter-billing/invoice-number-preview${suffix}`, options,
  );
  return invoiceNumberPreviewResponse.parse(data);
}

/** The server-rendered invoice PDF; View previews it and Download saves it. */
export function matterInvoicePdfPath(matterId: string, invoiceId: string): string {
  return `/api/matters/${encodeURIComponent(matterId)}/invoices/${encodeURIComponent(invoiceId)}/download`;
}

export async function downloadMatterInvoicePdf(input: {
  matterId: string;
  invoiceId: string;
}): Promise<void> {
  await downloadApiFile(
    matterInvoicePdfPath(input.matterId, input.invoiceId),
    `invoice-${input.invoiceId}.pdf`,
  );
}

/** Issues a draft matter invoice; anything but a draft is refused (409). */
export async function issueMatterInvoiceDraft(input: {
  matterId: string;
  invoiceId: string;
}): Promise<MatterInvoiceRecord> {
  return apiRequest<MatterInvoiceRecord>(
    `/api/matters/${input.matterId}/invoices/${input.invoiceId}/issue`,
    { method: "POST" },
  );
}

/** Voids a draft matter invoice; issued invoices are refused (409, credit note). */
export async function voidMatterInvoiceDraft(input: {
  matterId: string;
  invoiceId: string;
}): Promise<MatterInvoiceRecord> {
  return apiRequest<MatterInvoiceRecord>(
    `/api/matters/${input.matterId}/invoices/${input.invoiceId}/void`,
    { method: "POST" },
  );
}

export interface InvoiceNotificationRecord {
  id: string;
  invoice_id: string;
  event_type: "invoice_issued" | "invoice_partial_payment" | "invoice_full_payment";
  recipient_email: string;
  recipient_name: string | null;
  subject: string;
  status: string;
  has_pdf_attachment: boolean;
  attachment_filename: string | null;
  created_at: string;
  dispatched_at: string | null;
  dispatch_error: string | null;
}

export interface InvoiceNotificationListResponse {
  items: InvoiceNotificationRecord[];
}

export async function fetchMatterInvoiceNotifications(input: {
  matterId: string;
  invoiceId: string;
}): Promise<InvoiceNotificationListResponse> {
  return apiGetRequest<InvoiceNotificationListResponse>(
    `/api/matters/${input.matterId}/invoices/${input.invoiceId}/notifications`,
  );
}

// SaaS billing, checkout, tenant usage, and founder-only platform admin.
export type BillingInterval = "month" | "year" | "one_time" | "custom";

export type BillingCheckoutType =
  | "new_subscription"
  | "renewal"
  | "upgrade"
  | "topup"
  | "addon"
  | "manual_invoice"
  | "wallet_topup"
  | "subscription_mandate";

export async function fetchBillingPlans(options?: EndpointRequestOptions): Promise<BillingPlansResponse> {
  const data = await apiGetRequest<unknown>("/api/billing/plans", options);
  return billingPlansResponse.parse(data);
}

export async function fetchCurrentBilling(options?: EndpointRequestOptions): Promise<BillingCurrentResponse> {
  const data = await apiGetRequest<unknown>("/api/billing/current", options);
  return billingCurrentResponse.parse(data);
}

export async function updateBillingAccount(input: {
  billing_name?: string | null;
  billing_email?: string | null;
  billing_phone?: string | null;
  gstin?: string | null;
  pan?: string | null;
  billing_state?: string | null;
  billing_state_code?: string | null;
  billing_address?: Record<string, unknown> | null;
  billing_mode?: "subscription" | "prepaid_wallet" | "hybrid";
  low_balance_alert_minor?: number;
}) {
  const { billingAccountRecord } = await import("./schemas-billing");
  const data = await apiRequest<unknown>("/api/billing/account", {
    method: "PATCH",
    body: input,
  });
  return billingAccountRecord.parse(data);
}

export async function createBillingCheckout(input: {
  planCode: string;
  interval?: BillingInterval;
  checkoutType?: BillingCheckoutType;
  quantity?: number;
  successUrl?: string | null;
  cancelUrl?: string | null;
  couponCode?: string | null;
}): Promise<BillingCheckoutResponse> {
  const data = await apiRequest<unknown>("/api/billing/checkout", {
    method: "POST",
    body: {
      plan_code: input.planCode,
      interval: input.interval ?? "month",
      checkout_type: input.checkoutType ?? "new_subscription",
      quantity: input.quantity ?? 1,
      success_url: input.successUrl ?? null,
      cancel_url: input.cancelUrl ?? null,
      coupon_code: input.couponCode ?? null,
    },
  });
  return billingCheckoutResponse.parse(data);
}

export async function createWalletTopupCheckout(input: {
  amountMinor: number;
  successUrl?: string | null;
  cancelUrl?: string | null;
}): Promise<BillingCheckoutResponse> {
  const data = await apiRequest<unknown>("/api/billing/wallet/topup", {
    method: "POST",
    body: {
      amount_minor: input.amountMinor,
      success_url: input.successUrl ?? null,
      cancel_url: input.cancelUrl ?? null,
    },
  });
  return billingCheckoutResponse.parse(data);
}

export async function fetchBillingWalletLedger(
  input?: {
    direction?: "credit" | "debit";
    category?: string;
    q?: string;
    limit?: number;
    offset?: number;
  },
  options?: EndpointRequestOptions,
) {
  const { billingWalletLedgerResponse } = await import("./schemas-billing");
  const params = new URLSearchParams();
  if (input?.direction) params.set("direction", input.direction);
  if (input?.category) params.set("category", input.category);
  if (input?.q?.trim()) params.set("q", input.q.trim());
  if (input?.limit) params.set("limit", String(input.limit));
  if (input?.offset) params.set("offset", String(input.offset));
  const suffix = params.toString() ? `?${params.toString()}` : "";
  const data = await apiGetRequest<unknown>(`/api/billing/wallet/ledger${suffix}`, options);
  return billingWalletLedgerResponse.parse(data);
}

export async function createBillingUpiMandate(input: {
  planCode: string;
  interval?: "month" | "year";
  couponCode?: string | null;
  successUrl?: string | null;
  cancelUrl?: string | null;
}): Promise<BillingCheckoutResponse> {
  const data = await apiRequest<unknown>("/api/billing/subscriptions/mandate", {
    method: "POST",
    body: {
      plan_code: input.planCode,
      interval: input.interval ?? "month",
      coupon_code: input.couponCode ?? null,
      success_url: input.successUrl ?? null,
      cancel_url: input.cancelUrl ?? null,
    },
  });
  return billingCheckoutResponse.parse(data);
}

export async function manageBillingUpiMandate(
  action: "pause" | "resume" | "cancel" | "sync",
): Promise<BillingCurrentResponse> {
  await apiRequest<unknown>(`/api/billing/subscriptions/mandate/${encodeURIComponent(action)}`, {
    method: "POST",
    body: {},
  });
  return fetchCurrentBilling();
}

export async function createSaasInvoicePaymentLink(
  invoiceId: string,
  input?: { sendEmail?: boolean; forceNew?: boolean },
) {
  const { invoicePaymentLinkResponse } = await import("./schemas-billing");
  const data = await apiRequest<unknown>(
    `/api/billing/invoices/${encodeURIComponent(invoiceId)}/pay-link`,
    {
      method: "POST",
      body: {
        send_email: input?.sendEmail ?? true,
        force_new: input?.forceNew ?? false,
      },
    },
  );
  return invoicePaymentLinkResponse.parse(data);
}

export async function paySaasInvoiceWithWallet(invoiceId: string) {
  const { invoiceWalletPaymentResponse } = await import("./schemas-billing");
  const data = await apiRequest<unknown>(
    `/api/billing/invoices/${encodeURIComponent(invoiceId)}/pay-with-wallet`,
    { method: "POST", body: {} },
  );
  return invoiceWalletPaymentResponse.parse(data);
}

export async function resendSaasInvoiceEmail(invoiceId: string) {
  const { invoiceResendResponse } = await import("./schemas-billing");
  const data = await apiRequest<unknown>(
    `/api/billing/invoices/${encodeURIComponent(invoiceId)}/resend`,
    { method: "POST", body: {} },
  );
  return invoiceResendResponse.parse(data);
}

export async function fetchBillingPayments(
  limit = 100,
  options?: EndpointRequestOptions,
) {
  const { billingPaymentListResponse } = await import("./schemas-billing");
  const data = await apiGetRequest<unknown>(
    `/api/billing/payments?limit=${encodeURIComponent(String(limit))}`,
    options,
  );
  return billingPaymentListResponse.parse(data);
}

export async function fetchBillingTaxSummary(
  financialYear?: string,
  options?: EndpointRequestOptions,
) {
  const { billingTaxSummaryResponse } = await import("./schemas-billing");
  const suffix = financialYear ? `?financial_year=${encodeURIComponent(financialYear)}` : "";
  const data = await apiGetRequest<unknown>(`/api/billing/tax-summary${suffix}`, options);
  return billingTaxSummaryResponse.parse(data);
}

export async function fetchBillingCheckout(
  sessionId: string,
  options?: EndpointRequestOptions,
): Promise<BillingCheckoutResponse> {
  const data = await apiGetRequest<unknown>(
    `/api/billing/checkout/${encodeURIComponent(sessionId)}`, options,
  );
  return billingCheckoutResponse.parse(data);
}

export async function syncBillingCheckout(
  sessionId: string,
): Promise<BillingCheckoutResponse> {
  const data = await apiRequest<unknown>(
    `/api/billing/checkout/${encodeURIComponent(sessionId)}/sync`,
    { method: "POST", body: {} },
  );
  return billingCheckoutResponse.parse(data);
}

export async function cancelBillingSubscription(): Promise<BillingCurrentResponse> {
  await apiRequest<unknown>("/api/billing/subscription/cancel", {
    method: "POST",
    body: {},
  });
  return fetchCurrentBilling();
}

export async function reactivateBillingSubscription(): Promise<BillingCurrentResponse> {
  await apiRequest<unknown>("/api/billing/subscription/reactivate", {
    method: "POST",
    body: {},
  });
  return fetchCurrentBilling();
}

export async function fetchBillingUsage(options?: EndpointRequestOptions): Promise<BillingUsageReportResponse> {
  const data = await apiGetRequest<unknown>("/api/billing/usage", options);
  return billingUsageReportResponse.parse(data);
}

export async function fetchBillingSpendReport(options?: EndpointRequestOptions): Promise<BillingUsageReportResponse> {
  const data = await apiGetRequest<unknown>("/api/billing/reports/spend", options);
  return billingUsageReportResponse.parse(data);
}

export async function fetchBillingCreditLedger(options?: EndpointRequestOptions): Promise<BillingCreditLedgerResponse> {
  const data = await apiGetRequest<unknown>("/api/billing/credit-ledger", options);
  return billingCreditLedgerResponse.parse(data);
}

export async function fetchBillingInvoices(options?: EndpointRequestOptions): Promise<BillingInvoiceListResponse> {
  const data = await apiGetRequest<unknown>("/api/billing/invoices", options);
  return billingInvoiceListResponse.parse(data);
}

export async function fetchBillingAddOns(options?: EndpointRequestOptions): Promise<BillingPlansResponse> {
  const data = await apiGetRequest<unknown>("/api/billing/add-ons", options);
  return billingPlansResponse.parse(data);
}

export async function createBillingAddOnCheckout(input: {
  addOnCode: string;
  interval?: "month" | "year" | null;
  quantity?: number;
  successUrl?: string | null;
  cancelUrl?: string | null;
}): Promise<BillingCheckoutResponse> {
  const data = await apiRequest<unknown>("/api/billing/add-ons/checkout", {
    method: "POST",
    body: {
      add_on_code: input.addOnCode,
      interval: input.interval ?? null,
      quantity: input.quantity ?? 1,
      success_url: input.successUrl ?? null,
      cancel_url: input.cancelUrl ?? null,
    },
  });
  return billingCheckoutResponse.parse(data);
}

export async function createBillingDemoRequest(input: {
  contactName: string;
  contactEmail: string;
  contactMobile?: string | null;
  companyName?: string | null;
  segment: "solo" | "firm" | "gc";
  selectedPlan?: string | null;
  notes?: string | null;
  source?: string;
  role?: "solo_advocate" | "partner" | "associate" | "general_counsel" | "legal_ops" | "other";
  intent?: "demo" | "pilot" | "pricing";
  idempotencyKey?: string;
  privacyNoticeVersion?: "2026-10-09";
}): Promise<DemoRequestResponse> {
  const data = await apiRequest<unknown>("/api/billing/enrollments/demo-request", {
    method: "POST",
    body: {
      contact_name: input.contactName,
      contact_email: input.contactEmail,
      contact_mobile: input.contactMobile ?? null,
      company_name: input.companyName ?? null,
      segment: input.segment,
      selected_plan: input.selectedPlan ?? null,
      notes: input.notes ?? null,
      source: input.source ?? "pricing_page",
      role: input.role,
      intent: input.intent,
      idempotency_key: input.idempotencyKey,
      privacy_notice_version: input.privacyNoticeVersion,
    },
  });
  return demoRequestResponse.parse(data);
}

export async function startBillingTrial(input: {
  companyName: string;
  companySlug: string;
  companyType: "law_firm" | "corporate_legal" | "solo";
  ownerFullName: string;
  ownerEmail: string;
  ownerPassword: string;
  mobile?: string | null;
  gstin?: string | null;
  selectedPlan?: string | null;
  source?: string;
  couponCode?: string | null;
}): Promise<unknown> {
  return apiRequest<unknown>("/api/billing/trials", {
    method: "POST",
    body: {
      company_name: input.companyName,
      company_slug: input.companySlug,
      company_type: input.companyType,
      owner_full_name: input.ownerFullName,
      owner_email: input.ownerEmail,
      owner_password: input.ownerPassword,
      mobile: input.mobile ?? null,
      gstin: input.gstin ?? null,
      selected_plan: input.selectedPlan ?? null,
      source: input.source ?? "pricing_page",
      coupon_code: input.couponCode ?? null,
    },
  });
}
