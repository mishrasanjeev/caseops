import { z } from "zod";


// SaaS billing, plan catalog, tenant reports, and founder-only platform admin.
export const billingPriceRecord = z.object({
  id: z.string(),
  amount_minor: z.number().int().nullable(),
  currency: z.string(),
  interval: z.string(),
  tax_behavior: z.string(),
  tax_rate_bps: z.number().int(),
});


export const billingPlanRecord = z.object({
  id: z.string(),
  plan_code: z.string(),
  version: z.string(),
  segment: z.string(),
  display_name: z.string(),
  description: z.string().nullable(),
  publicly_visible: z.boolean(),
  trial_eligible: z.boolean(),
  prices: z.array(billingPriceRecord),
  entitlements: z.record(z.string(), z.unknown()),
  // Base-plan segments an add-on is sold on; null means every plan.
  eligible_segments: z.array(z.string()).nullable().optional(),
});


export const billingPlansResponse = z.object({
  version: z.string(),
  plans: z.array(billingPlanRecord),
  add_ons: z.array(billingPlanRecord),
});


export const billingAccountRecord = z.object({
  id: z.string(),
  company_id: z.string(),
  billing_email: z.string().nullable(),
  billing_name: z.string().nullable(),
  billing_phone: z.string().nullable(),
  gstin: z.string().nullable(),
  pan: z.string().nullable().optional().default(null),
  billing_state: z.string().nullable().optional().default(null),
  billing_state_code: z.string().nullable().optional().default(null),
  billing_address: z.record(z.string(), z.unknown()).nullable(),
  tax_treatment: z.string().nullable(),
  wallet_balance_minor: z.number().int().optional().default(0),
  billing_mode: z.string().optional().default("subscription"),
  low_balance_alert_minor: z.number().int().optional().default(25000),
});


export const billingSubscriptionRecord = z.object({
  id: z.string(),
  plan_code: z.string().nullable(),
  plan_name: z.string().nullable(),
  status: z.string(),
  segment: z.string(),
  billing_interval: z.string(),
  current_period_start: z.string().nullable(),
  current_period_end: z.string().nullable(),
  trial_end: z.string().nullable(),
  cancel_at_period_end: z.boolean(),
  externally_billable: z.boolean(),
  source: z.string(),
  provider_subscription_id: z.string().nullable().optional().default(null),
  mandate_status: z.string().nullable().optional().default("none"),
  mandate_payment_mode: z.string().nullable().optional().default(null),
  mandate_max_amount_minor: z.number().int().nullable().optional().default(null),
  mandate_next_debit_at: z.string().nullable().optional().default(null),
  mandate_last_debited_at: z.string().nullable().optional().default(null),
});


export const billingUsageSnapshot = z.object({
  ai_credits_included: z.number().int().nullable().optional(),
  ai_credits_used: z.number().int(),
  ai_credits_remaining: z.number().int().nullable().optional(),
  topup_credits_available: z.number().int(),
  tracked_cases_used: z.number().int(),
  tracked_cases_limit: z.number().int().nullable().optional(),
  manual_refreshes_used_today: z.number().int(),
  manual_refreshes_limit_daily: z.number().int().nullable().optional(),
  storage_used_bytes: z.number().int(),
  storage_limit_bytes: z.number().int().nullable().optional(),
  users_internal_used: z.number().int(),
  users_internal_limit: z.number().int().nullable().optional(),
  users_viewer_used: z.number().int(),
  users_viewer_limit: z.number().int().nullable().optional(),
  matters_active_used: z.number().int(),
  matters_active_limit: z.number().int().nullable().optional(),
});


export const billingCurrentResponse = z.object({
  billing_account: billingAccountRecord.nullable(),
  subscription: billingSubscriptionRecord.nullable(),
  entitlements: z.record(z.string(), z.unknown()),
  usage: billingUsageSnapshot,
  payment_provider: z.record(z.string(), z.unknown()),
});


export const billingCheckoutResponse = z.object({
  id: z.string(),
  checkout_type: z.string(),
  status: z.string(),
  amount_minor: z.number().int(),
  tax_amount_minor: z.number().int(),
  total_amount_minor: z.number().int(),
  currency: z.string(),
  provider: z.string().nullable(),
  provider_checkout_url: z.string().nullable(),
  provider_order_id: z.string().nullable(),
  provider_disabled: z.boolean(),
  next_action: z.string(),
  created_at: z.string(),
  expires_at: z.string().nullable(),
});


export const billingCreditLedgerRecord = z.object({
  id: z.string(),
  credit_bucket: z.string(),
  event_type: z.string(),
  delta: z.number().int(),
  balance_after: z.number().int(),
  reason: z.string().nullable(),
  source_object_type: z.string().nullable(),
  source_object_id: z.string().nullable(),
  expires_at: z.string().nullable(),
  created_at: z.string(),
});


export const billingCreditLedgerResponse = z.object({
  rows: z.array(billingCreditLedgerRecord),
});


export const walletLedgerEntryRecord = z.object({
  id: z.string(),
  entry_type: z.string(),
  direction: z.string(),
  amount_minor: z.number().int(),
  balance_after_minor: z.number().int(),
  currency: z.string(),
  narration: z.string(),
  category: z.string(),
  feature_key: z.string().nullable().optional().default(null),
  provider_key: z.string().nullable().optional().default(null),
  quantity: z.number().int().optional().default(1),
  unit: z.string().optional().default("unit"),
  actor_name: z.string().nullable().optional().default(null),
  matter_reference: z.string().nullable().optional().default(null),
  payment_order_id: z.string().nullable().optional().default(null),
  invoice_id: z.string().nullable().optional().default(null),
  reference_code: z.string().nullable().optional().default(null),
  created_at: z.string(),
  timestamp_ist: z.string(),
});


export const billingWalletLedgerResponse = z.object({
  wallet_balance_minor: z.number().int(),
  billing_mode: z.string(),
  low_balance_alert_minor: z.number().int(),
  currency: z.string().default("INR"),
  credit_rate_minor: z.number().int().optional().default(100),
  total_credited_minor: z.number().int().optional().default(0),
  total_debited_minor: z.number().int().optional().default(0),
  entries: z.array(walletLedgerEntryRecord),
});


export const billingUsageBreakdownRow = z.object({
  key: z.string(),
  label: z.string(),
  quantity: z.number().int(),
  credits: z.number().int(),
});


export const billingProviderSpendRow = z.object({
  provider_key: z.string(),
  label: z.string(),
  spent_minor: z.number().int().nonnegative(),
  budget_spent_minor: z.number().int().nonnegative(),
  reserved_minor: z.number().int().nonnegative().default(0),
  budget_scope: z.enum(["account", "provider"]),
  monthly_limit_minor: z.number().int().nonnegative().nullable(),
  remaining_minor: z.number().int().nonnegative().nullable(),
  unlimited: z.boolean(),
  currency: z.string(),
  policy_source: z.string(),
});


export const billingUsageReportResponse = z.object({
  period_start: z.string().nullable(),
  period_end: z.string().nullable(),
  snapshot: billingUsageSnapshot,
  by_feature: z.array(billingUsageBreakdownRow),
  by_user: z.array(billingUsageBreakdownRow),
  by_matter: z.array(billingUsageBreakdownRow),
  by_tracked_case: z.array(billingUsageBreakdownRow),
  daily: z.array(billingUsageBreakdownRow),
  by_provider: z.array(billingProviderSpendRow).default([]),
  blocked_events: z.array(billingUsageBreakdownRow).default([]),
});


export const billingInvoiceRecord = z.object({
  id: z.string(),
  invoice_number: z.string(),
  invoice_type: z.string(),
  financial_year: z.string().nullable().optional().default(null),
  receipt_number: z.string().nullable().optional().default(null),
  sac_code: z.string().optional().default("998314"),
  place_of_supply: z.string().nullable().optional().default(null),
  place_of_supply_code: z.string().nullable().optional().default(null),
  amount_minor: z.number().int(),
  tax_amount_minor: z.number().int(),
  cgst_amount_minor: z.number().int().optional().default(0),
  sgst_amount_minor: z.number().int().optional().default(0),
  igst_amount_minor: z.number().int().optional().default(0),
  total_amount_minor: z.number().int(),
  amount_received_minor: z.number().int(),
  tds_deducted_minor: z.number().int().optional().default(0),
  currency: z.string(),
  status: z.string(),
  issued_on: z.string().nullable(),
  due_on: z.string().nullable(),
  paid_on: z.string().nullable(),
  payment_mode: z.string().nullable().optional().default(null),
  payment_reference: z.string().nullable().optional().default(null),
  payment_utr: z.string().nullable().optional().default(null),
  payment_link_url: z.string().nullable().optional().default(null),
  payment_link_expires_at: z.string().nullable().optional().default(null),
  invoice_emailed_at: z.string().nullable().optional().default(null),
  receipt_emailed_at: z.string().nullable().optional().default(null),
});


export const billingInvoiceListResponse = z.object({
  invoices: z.array(billingInvoiceRecord),
});


export const invoicePaymentLinkResponse = z.object({
  invoice_id: z.string(),
  invoice_number: z.string(),
  checkout_session_id: z.string().nullable().optional().default(null),
  payment_link_id: z.string().nullable().optional().default(null),
  payment_link_url: z.string().nullable().optional().default(null),
  expires_at: z.string().nullable().optional().default(null),
  amount_due_minor: z.number().int(),
  provider_disabled: z.boolean().optional().default(false),
  emailed: z.boolean().optional().default(false),
  email_error: z.string().nullable().optional().default(null),
});


export const invoiceResendResponse = z.object({
  invoice_id: z.string(),
  invoice_number: z.string(),
  emailed: z.boolean(),
  email_error: z.string().nullable().optional().default(null),
  kind: z.string(),
});


export const invoiceWalletPaymentResponse = z.object({
  invoice_id: z.string(),
  invoice_number: z.string(),
  receipt_number: z.string().nullable().optional().default(null),
  status: z.string(),
  amount_paid_minor: z.number().int(),
  wallet_balance_minor: z.number().int(),
  ledger_entry_id: z.string(),
  emailed: z.boolean().optional().default(false),
  email_error: z.string().nullable().optional().default(null),
});


export const billingPaymentOrderRecord = z.object({
  id: z.string(),
  checkout_session_id: z.string().nullable().optional().default(null),
  checkout_type: z.string(),
  merchant_reference: z.string(),
  provider_order_id: z.string().nullable().optional().default(null),
  provider_payment_id: z.string().nullable().optional().default(null),
  status: z.string(),
  amount_minor: z.number().int(),
  tax_amount_minor: z.number().int(),
  total_amount_minor: z.number().int(),
  amount_paid_minor: z.number().int(),
  currency: z.string(),
  payment_mode: z.string().nullable().optional().default(null),
  payment_method_summary: z.string().nullable().optional().default(null),
  acquirer_rrn: z.string().nullable().optional().default(null),
  client_platform: z.string().optional().default("web"),
  invoice_id: z.string().nullable().optional().default(null),
  invoice_number: z.string().nullable().optional().default(null),
  receipt_number: z.string().nullable().optional().default(null),
  paid_at: z.string().nullable().optional().default(null),
  paid_at_ist: z.string().nullable().optional().default(null),
  created_at: z.string(),
  created_at_ist: z.string(),
});


export const billingPaymentListResponse = z.object({
  payments: z.array(billingPaymentOrderRecord),
});


export const taxFilingTotalsRecord = z.object({
  invoice_count: z.number().int(),
  credit_note_count: z.number().int().optional().default(0),
  paid_count: z.number().int(),
  pending_count: z.number().int(),
  taxable_total_minor: z.number().int(),
  cgst_total_minor: z.number().int(),
  sgst_total_minor: z.number().int(),
  igst_total_minor: z.number().int(),
  tax_total_minor: z.number().int(),
  grand_total_minor: z.number().int(),
  credit_note_taxable_minor: z.number().int().optional().default(0),
  credit_note_tax_minor: z.number().int().optional().default(0),
  credit_note_total_minor: z.number().int().optional().default(0),
  net_taxable_total_minor: z.number().int().optional().default(0),
  net_cgst_total_minor: z.number().int().optional().default(0),
  net_sgst_total_minor: z.number().int().optional().default(0),
  net_igst_total_minor: z.number().int().optional().default(0),
  net_tax_total_minor: z.number().int().optional().default(0),
  amount_paid_minor: z.number().int(),
  tds_total_minor: z.number().int(),
  outstanding_minor: z.number().int(),
});


export const taxFilingInvoiceRow = z.object({
  id: z.string(),
  invoice_number: z.string(),
  receipt_number: z.string().nullable().optional().default(null),
  financial_year: z.string(),
  invoice_type: z.string(),
  issued_on: z.string(),
  paid_on: z.string().nullable().optional().default(null),
  status: z.string(),
  sac_code: z.string(),
  reverse_charge: z.string().optional().default("No"),
  seller_legal_name: z.string(),
  seller_gstin: z.string(),
  buyer_legal_name: z.string(),
  buyer_gstin: z.string().nullable().optional().default(null),
  place_of_supply: z.string().nullable().optional().default(null),
  place_of_supply_code: z.string().nullable().optional().default(null),
  taxable_amount_minor: z.number().int(),
  cgst_amount_minor: z.number().int(),
  sgst_amount_minor: z.number().int(),
  igst_amount_minor: z.number().int(),
  tax_amount_minor: z.number().int(),
  total_amount_minor: z.number().int(),
  amount_received_minor: z.number().int(),
  tds_deducted_minor: z.number().int(),
  payment_mode: z.string().nullable().optional().default(null),
  payment_reference: z.string().nullable().optional().default(null),
  currency: z.string().optional().default("INR"),
});


export const taxFilingCreditNoteRow = z.object({
  id: z.string(),
  credit_note_number: z.string(),
  financial_year: z.string(),
  issued_on: z.string(),
  status: z.string(),
  reason: z.string().nullable().optional().default(null),
  sac_code: z.string(),
  taxable_amount_minor: z.number().int(),
  cgst_amount_minor: z.number().int(),
  sgst_amount_minor: z.number().int(),
  igst_amount_minor: z.number().int(),
  tax_amount_minor: z.number().int(),
  total_amount_minor: z.number().int(),
  currency: z.string().optional().default("INR"),
});


export const billingTaxSummaryResponse = z.object({
  financial_year: z.string(),
  available_financial_years: z.array(z.string()),
  seller: z.record(z.string(), z.unknown()),
  buyer: z.record(z.string(), z.unknown()),
  totals: taxFilingTotalsRecord,
  invoices: z.array(taxFilingInvoiceRow),
  credit_notes: z.array(taxFilingCreditNoteRow).optional().default([]),
});


export const platformSellerProfileRecord = z.object({
  id: z.string(),
  legal_name: z.string(),
  trade_name: z.string(),
  gstin: z.string(),
  pan: z.string().nullable().optional().default(null),
  state_name: z.string(),
  state_code: z.string(),
  sac_code: z.string(),
  registered_address: z.string(),
  billing_email: z.string(),
});


export const platformReconcilePineLabsResponse = z.object({
  ran_at: z.string(),
  pending_orders: z.record(z.string(), z.number().int()),
  settlements: z.record(z.string(), z.number().int()),
  mandates_and_invoices: z.record(z.string(), z.number().int()),
});


export const demoRequestResponse = z.object({
  id: z.string(),
  status: z.string(),
});


export const platformOverviewResponse = z.object({
  mrr_minor: z.number().int(),
  arr_minor: z.number().int(),
  active_subscriptions: z.number().int(),
  trial_count: z.number().int(),
  failed_payments: z.number().int(),
  gross_revenue_minor: z.number().int(),
  recognized_revenue_minor: z.number().int(),
  total_variable_cost_minor: z.number().int(),
  gross_profit_minor: z.number().int(),
  gross_margin_bps: z.number().int().nullable(),
  margin_alerts: z.array(z.record(z.string(), z.unknown())),
});


export const platformEnrollmentRecord = z.object({
  id: z.string(),
  company_id: z.string().nullable(),
  contact_name: z.string().nullable(),
  contact_email: z.string().nullable(),
  company_name: z.string().nullable(),
  segment: z.string(),
  selected_plan: z.string().nullable(),
  status: z.string(),
  created_at: z.string(),
  contact_mobile: z.string().nullable().optional().default(null),
  notes: z.string().nullable().optional().default(null),
  source: z.string().nullable().optional().default(null),
  attribution: z.object({
    entry_point: z.string().nullable().optional(),
    role: z.string().nullable().optional(),
    intent: z.string().nullable().optional(),
    privacy_notice_version: z.string().nullable().optional(),
    attribution_qualified: z.boolean().optional().default(false),
  }).nullable().optional().default(null),
  demo_notification: z.object({
    notification_status: z.string().nullable().optional(),
    attempts: z.number().int().nonnegative().optional(),
    last_error_code: z.string().nullable().optional(),
    next_attempt_at: z.string().nullable().optional(),
    expires_at: z.string().nullable().optional(),
  }).nullable().optional().default(null),
});


export const platformEnrollmentsResponse = z.object({
  enrollments: z.array(platformEnrollmentRecord),
});

export const platformTrialRecord = z.object({
  company_id: z.string(),
  company_name: z.string(),
  company_slug: z.string(),
  company_type: z.string(),
  is_active: z.boolean(),
  subscription_id: z.string(),
  subscription_status: z.string(),
  plan_code: z.string().nullable(),
  trial_start: z.string().nullable(),
  trial_end: z.string().nullable(),
  trial_expired: z.boolean(),
  extension_days_used: z.number().int().nonnegative(),
  extension_days_remaining: z.number().int().nonnegative(),
  max_extension_days: z.number().int().positive(),
  can_extend: z.boolean(),
});

export const platformTrialsResponse = z.object({
  items: z.array(platformTrialRecord),
  generated_at: z.string(),
  next_cursor: z.string().nullable(),
  has_more: z.boolean(),
});


export const platformProfitRow = z.object({
  company_id: z.string().nullable().optional(),
  company_name: z.string().nullable().optional(),
  period_start: z.string().nullable().optional(),
  period_end: z.string().nullable().optional(),
  gross_revenue_minor: z.number().int().optional().default(0),
  recognized_revenue_minor: z.number().int().optional().default(0),
  tax_minor: z.number().int().optional().default(0),
  discounts_minor: z.number().int().optional().default(0),
  payment_provider_cost_minor: z.number().int().optional().default(0),
  llm_cost_minor: z.number().int().optional().default(0),
  storage_cost_minor: z.number().int().optional().default(0),
  case_refresh_cost_minor: z.number().int().optional().default(0),
  total_variable_cost_minor: z.number().int().optional().default(0),
  gross_profit_minor: z.number().int().optional().default(0),
  gross_margin_bps: z.number().int().nullable().optional(),
  status: z.string().optional(),
});


export const platformProfitReportResponse = z.object({
  rows: z.array(platformProfitRow),
});


export const platformCompanyProfitabilityResponse = z.object({
  companies: z.array(platformProfitRow),
});


export const platformProviderEventRecord = z.object({
  id: z.string(),
  provider: z.string().optional(),
  provider_event_id: z.string().nullable().optional(),
  event_type: z.string().optional(),
  processing_status: z.string().optional(),
  provider_order_id: z.string().nullable().optional(),
  company_id: z.string().nullable().optional(),
  received_at: z.string().optional(),
  processed_at: z.string().nullable().optional(),
  error_message: z.string().nullable().optional(),
  retry_count: z.number().int().optional().default(0),
});


export const platformProviderEventsResponse = z.object({
  events: z.array(platformProviderEventRecord),
});


export const platformReprocessEventResponse = z.object({
  id: z.string().optional().default(""),
  status: z.string(),
  retry_count: z.number().int().optional().default(0),
  error: z.string().nullable().optional().default(null),
});


export const platformManualInvoiceRecord = z.object({
  id: z.string(),
  company_id: z.string(),
  company_name: z.string().optional().default(""),
  company_slug: z.string().optional().default(""),
  invoice_number: z.string(),
  receipt_number: z.string().nullable().optional().default(null),
  invoice_type: z.string().optional().default("manual"),
  financial_year: z.string().nullable().optional().default(null),
  status: z.string(),
  amount_minor: z.number().int(),
  tax_amount_minor: z.number().int(),
  total_amount_minor: z.number().int(),
  amount_received_minor: z.number().int().optional().default(0),
  tds_deducted_minor: z.number().int().optional().default(0),
  currency: z.string().optional().default("INR"),
  issued_on: z.string().nullable().optional().default(null),
  due_on: z.string().nullable().optional().default(null),
  paid_on: z.string().nullable().optional().default(null),
  payment_mode: z.string().nullable().optional().default(null),
  payment_reference: z.string().nullable().optional().default(null),
  payment_utr: z.string().nullable().optional().default(null),
  payment_link_url: z.string().nullable().optional().default(null),
  payment_link_expires_at: z.string().nullable().optional().default(null),
  invoice_emailed_at: z.string().nullable().optional().default(null),
  receipt_emailed_at: z.string().nullable().optional().default(null),
});


export const platformManualInvoiceListResponse = z.object({
  invoices: z.array(platformManualInvoiceRecord),
});


export const platformMarginAlertsResponse = z.object({
  alerts: z.array(z.record(z.string(), z.unknown())),
});


export type BillingPriceRecord = z.infer<typeof billingPriceRecord>;

export type BillingPlanRecord = z.infer<typeof billingPlanRecord>;

export type BillingPlansResponse = z.infer<typeof billingPlansResponse>;

export type BillingAccountRecord = z.infer<typeof billingAccountRecord>;

export type BillingSubscriptionRecord = z.infer<typeof billingSubscriptionRecord>;

export type BillingUsageSnapshot = z.infer<typeof billingUsageSnapshot>;

export type BillingCurrentResponse = z.infer<typeof billingCurrentResponse>;

export type BillingCheckoutResponse = z.infer<typeof billingCheckoutResponse>;

export type BillingCreditLedgerRecord = z.infer<typeof billingCreditLedgerRecord>;

export type BillingCreditLedgerResponse = z.infer<typeof billingCreditLedgerResponse>;

export type BillingUsageBreakdownRow = z.infer<typeof billingUsageBreakdownRow>;

export type BillingProviderSpendRow = z.infer<typeof billingProviderSpendRow>;

export type BillingUsageReportResponse = z.infer<typeof billingUsageReportResponse>;

export type BillingInvoiceRecord = z.infer<typeof billingInvoiceRecord>;

export type BillingInvoiceListResponse = z.infer<typeof billingInvoiceListResponse>;

export type DemoRequestResponse = z.infer<typeof demoRequestResponse>;

export type PlatformOverviewResponse = z.infer<typeof platformOverviewResponse>;

export type PlatformEnrollmentsResponse = z.infer<typeof platformEnrollmentsResponse>;

export type PlatformProfitRow = z.infer<typeof platformProfitRow>;

export type PlatformProfitReportResponse = z.infer<typeof platformProfitReportResponse>;

export type PlatformCompanyProfitabilityResponse = z.infer<
  typeof platformCompanyProfitabilityResponse
>;

export type PlatformProviderEventRecord = z.infer<typeof platformProviderEventRecord>;

export type PlatformProviderEventsResponse = z.infer<typeof platformProviderEventsResponse>;

export type PlatformReprocessEventResponse = z.infer<typeof platformReprocessEventResponse>;

export type PlatformManualInvoiceRecord = z.infer<typeof platformManualInvoiceRecord>;

export type PlatformManualInvoiceListResponse = z.infer<typeof platformManualInvoiceListResponse>;

export type PlatformMarginAlertsResponse = z.infer<typeof platformMarginAlertsResponse>;

export type PlatformTrialRecord = z.infer<typeof platformTrialRecord>;

export type PlatformTrialsResponse = z.infer<typeof platformTrialsResponse>;

export type WalletLedgerEntryRecord = z.infer<typeof walletLedgerEntryRecord>;

export type BillingWalletLedgerResponse = z.infer<typeof billingWalletLedgerResponse>;

export type InvoicePaymentLinkResponse = z.infer<typeof invoicePaymentLinkResponse>;

export type InvoiceResendResponse = z.infer<typeof invoiceResendResponse>;

export type InvoiceWalletPaymentResponse = z.infer<typeof invoiceWalletPaymentResponse>;

export type BillingPaymentOrderRecord = z.infer<typeof billingPaymentOrderRecord>;

export type BillingPaymentListResponse = z.infer<typeof billingPaymentListResponse>;

export type TaxFilingTotalsRecord = z.infer<typeof taxFilingTotalsRecord>;

export type TaxFilingInvoiceRow = z.infer<typeof taxFilingInvoiceRow>;

export type TaxFilingCreditNoteRow = z.infer<typeof taxFilingCreditNoteRow>;

export type BillingTaxSummaryResponse = z.infer<typeof billingTaxSummaryResponse>;

export type PlatformSellerProfileRecord = z.infer<typeof platformSellerProfileRecord>;

export type PlatformReconcilePineLabsResponse = z.infer<typeof platformReconcilePineLabsResponse>;
