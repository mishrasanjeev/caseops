import { apiRequest } from "./client";
import { apiGetRequest, type EndpointRequestOptions } from "./endpoints-shared";
import { caseTrackingSupportMatrixAdminResponse, type CaseTrackingSupportMatrixAdminResponse, connectorHealthListResponse, type ConnectorHealthListResponse, connectorRegistryResponse, type ConnectorRegistryResponse, financeListResponse, type FinanceListResponse, marginReadinessResponse, type MarginReadinessResponse, marginSimulationListResponse, type MarginSimulationListResponse, marginSimulationRecord, type MarginSimulationRecord, passwordResetReadinessResponse, type PasswordResetReadinessResponse, pineLabsUatReadinessResponse, type PineLabsUatReadinessResponse, platformProductionReadinessResponse, type PlatformProductionReadinessResponse, productionBillingSignoffResponse, type ProductionBillingSignoffResponse, providerCostProfileListResponse, type ProviderCostProfileListResponse, providerCostProfileRecord, type ProviderCostProfileRecord, secretRotationEvidenceListResponse, type SecretRotationEvidenceListResponse } from "./schemas-admin";
import {
  platformCompanyProfitabilityResponse,
  type PlatformCompanyProfitabilityResponse,
  platformEnrollmentsResponse,
  type PlatformEnrollmentsResponse,
  platformManualInvoiceListResponse,
  type PlatformManualInvoiceListResponse,
  platformMarginAlertsResponse,
  type PlatformMarginAlertsResponse,
  platformOverviewResponse,
  type PlatformOverviewResponse,
  platformProfitReportResponse,
  type PlatformProfitReportResponse,
  platformProviderEventsResponse,
  type PlatformProviderEventsResponse,
  platformReprocessEventResponse,
  type PlatformReprocessEventResponse,
  platformTrialRecord,
  type PlatformTrialRecord,
  platformTrialsResponse,
  type PlatformTrialsResponse,
} from "./schemas-billing";
import { forumCatalogAliasListResponse, type ForumCatalogAliasListResponse, forumCatalogAliasRecord, type ForumCatalogAliasRecord, type ForumCatalogAliasType, type ForumCatalogAliasVerificationStatus } from "./schemas-matters";

export type PlatformForumAliasCreateInput = {
  forum_catalog_entry_id: string;
  alias: string;
  alias_type: ForumCatalogAliasType;
  source_name: string;
  source_url: string | null;
  verification_status: ForumCatalogAliasVerificationStatus;
  is_active: boolean;
  reason: string;
};

export type PlatformForumAliasUpdateInput = Partial<
  Omit<PlatformForumAliasCreateInput, "forum_catalog_entry_id" | "reason">
> & {
  expected_record_version: number;
  reason: string;
};

export async function fetchPlatformForumAliases(input?: {
  q?: string;
  verification_status?: ForumCatalogAliasVerificationStatus;
  is_active?: boolean;
  limit?: number;
}, options?: EndpointRequestOptions): Promise<ForumCatalogAliasListResponse> {
  const query = new URLSearchParams();
  if (input?.q) query.set("q", input.q);
  if (input?.verification_status) {
    query.set("verification_status", input.verification_status);
  }
  if (input?.is_active !== undefined) {
    query.set("is_active", String(input.is_active));
  }
  query.set("limit", String(input?.limit ?? 100));
  const data = await apiGetRequest<unknown>(
    `/api/platform-admin/forum-aliases?${query}`, options,
  );
  return forumCatalogAliasListResponse.parse(data);
}

export async function createPlatformForumAlias(
  input: PlatformForumAliasCreateInput,
): Promise<ForumCatalogAliasRecord> {
  const data = await apiRequest<unknown>("/api/platform-admin/forum-aliases", {
    method: "POST",
    body: input,
  });
  return forumCatalogAliasRecord.parse(data);
}

export async function updatePlatformForumAlias(
  aliasId: string,
  input: PlatformForumAliasUpdateInput,
): Promise<ForumCatalogAliasRecord> {
  const data = await apiRequest<unknown>(
    `/api/platform-admin/forum-aliases/${encodeURIComponent(aliasId)}`,
    { method: "PATCH", body: input },
  );
  return forumCatalogAliasRecord.parse(data);
}

export async function fetchPlatformOverview(options?: EndpointRequestOptions): Promise<PlatformOverviewResponse> {
  const data = await apiGetRequest<unknown>("/api/platform-admin/overview", options);
  return platformOverviewResponse.parse(data);
}

export async function fetchPlatformEnrollments(options?: EndpointRequestOptions): Promise<PlatformEnrollmentsResponse> {
  const data = await apiGetRequest<unknown>("/api/platform-admin/enrollments", options);
  return platformEnrollmentsResponse.parse(data);
}

export async function fetchPlatformTrials(
  input?: { q?: string; cursor?: string | null; limit?: number },
  options?: EndpointRequestOptions,
): Promise<PlatformTrialsResponse> {
  const params = new URLSearchParams();
  if (input?.q?.trim()) params.set("q", input.q.trim());
  if (input?.cursor) params.set("cursor", input.cursor);
  if (input?.limit) params.set("limit", String(input.limit));
  const suffix = params.toString() ? `?${params.toString()}` : "";
  const data = await apiGetRequest<unknown>(`/api/platform-admin/trials${suffix}`, options);
  return platformTrialsResponse.parse(data);
}

export async function extendPlatformCompanyTrial(
  companyId: string,
  input: { extension_days: number; reason: string },
): Promise<PlatformTrialRecord> {
  const data = await apiRequest<unknown>(
    `/api/platform-admin/companies/${encodeURIComponent(companyId)}/trial/extend`,
    { method: "POST", body: input },
  );
  return platformTrialRecord.parse(data);
}

export async function fetchPlatformProfitReport(options?: EndpointRequestOptions): Promise<PlatformProfitReportResponse> {
  const data = await apiGetRequest<unknown>("/api/platform-admin/profit-report", options);
  return platformProfitReportResponse.parse(data);
}

export async function fetchPlatformCompanyProfitability(options?: EndpointRequestOptions): Promise<PlatformCompanyProfitabilityResponse> {
  const data = await apiGetRequest<unknown>(
    "/api/platform-admin/companies/profitability", options,
  );
  return platformCompanyProfitabilityResponse.parse(data);
}

export async function fetchPlatformProviderEvents(input?: {
  q?: string;
  processing_status?: string;
  event_type?: string;
}, options?: EndpointRequestOptions): Promise<PlatformProviderEventsResponse> {
  const params = new URLSearchParams();
  if (input?.q) params.set("q", input.q);
  if (input?.processing_status) params.set("processing_status", input.processing_status);
  if (input?.event_type) params.set("event_type", input.event_type);
  const suffix = params.toString() ? `?${params.toString()}` : "";
  const data = await apiGetRequest<unknown>(`/api/platform-admin/provider-events${suffix}`, options);
  return platformProviderEventsResponse.parse(data);
}

export async function fetchPlatformMarginAlerts(options?: EndpointRequestOptions): Promise<PlatformMarginAlertsResponse> {
  const data = await apiGetRequest<unknown>("/api/platform-admin/margin-alerts", options);
  return platformMarginAlertsResponse.parse(data);
}

export async function fetchPlatformIntegrations(options?: EndpointRequestOptions): Promise<ConnectorRegistryResponse> {
  const data = await apiGetRequest<unknown>("/api/platform-admin/integrations", options);
  return connectorRegistryResponse.parse(data);
}

export async function fetchPlatformConnectorHealth(options?: EndpointRequestOptions): Promise<ConnectorHealthListResponse> {
  const data = await apiGetRequest<unknown>("/api/platform-admin/integrations/health", options);
  return connectorHealthListResponse.parse(data);
}

export async function fetchProviderCostProfiles(options?: EndpointRequestOptions): Promise<ProviderCostProfileListResponse> {
  const data = await apiGetRequest<unknown>("/api/platform-admin/cost-profiles", options);
  return providerCostProfileListResponse.parse(data);
}

export type ProviderCostProfileInput = {
  category:
    | "case_refresh"
    | "bulk_case_refresh"
    | "llm"
    | "llm_input"
    | "llm_output"
    | "embedding"
    | "document_processing"
    | "ocr_page"
    | "translation_characters"
    | "storage"
    | "bandwidth_export"
    | "payment_mdr"
    | "payment_fixed_fee"
    | "payment_refund_fee"
    | "payment_chargeback_fee"
    | "email"
    | "sms"
    | "whatsapp"
    | "manual_support"
    | "legal_source_search"
    | "legal_source_document"
    | "legal_source_original_document"
    | "legal_source_fragment"
    | "legal_source_metadata";
  provider?: string;
  unitAmountMinor?: number | null;
  unitAmountBps?: number | null;
  unitLabel?: string | null;
  source?: string | null;
  taxFeeNotes?: string | null;
  costBasis?: "estimated" | "actual";
  confidenceLevel?: "low" | "medium" | "high";
  evidenceRef?: string | null;
  founderApprovalStatus?: "pending" | "approved" | "rejected";
  notes?: string | null;
};

export async function createProviderCostProfile(
  input: ProviderCostProfileInput,
): Promise<ProviderCostProfileRecord> {
  const data = await apiRequest<unknown>("/api/platform-admin/cost-profiles", {
    method: "POST",
    body: {
      category: input.category,
      provider: input.provider ?? "default",
      currency: "INR",
      unit_amount_minor: input.unitAmountMinor ?? null,
      unit_amount_bps: input.unitAmountBps ?? null,
      unit_label: input.unitLabel ?? null,
      source: input.source ?? null,
      tax_fee_notes: input.taxFeeNotes ?? null,
      cost_basis: input.costBasis ?? "estimated",
      confidence_level: input.confidenceLevel ?? "low",
      evidence_ref: input.evidenceRef ?? null,
      ...(input.founderApprovalStatus
        ? { founder_approval_status: input.founderApprovalStatus }
        : {}),
      notes: input.notes ?? null,
    },
  });
  return providerCostProfileRecord.parse(data);
}

export type MarginSimulationInput = {
  scenarioName?: string | null;
  scenarioCode?: string | null;
  planCode?: string | null;
  billingInterval?: "month" | "year" | "one_time" | "custom";
  revenueMinor?: number | null;
  paymentAmountMinor?: number | null;
  paymentCount?: number;
  trackedCaseRefreshes?: number;
  bulkCaseRefreshes?: number;
  aiCredits?: number;
  llmInputUnits?: number;
  llmOutputUnits?: number;
  embeddingUnits?: number;
  documentPages?: number;
  ocrPages?: number;
  storageGbMonths?: number;
  bandwidthExportGb?: number;
  emailMessages?: number;
  smsMessages?: number;
  whatsappMessages?: number;
  manualSupportMinutes?: number;
  minimumGrossMarginBps?: number | null;
};

export async function fetchMarginSimulations(options?: EndpointRequestOptions): Promise<MarginSimulationListResponse> {
  const data = await apiGetRequest<unknown>("/api/platform-admin/margin-simulations", options);
  return marginSimulationListResponse.parse(data);
}

export async function fetchMarginReadiness(options?: EndpointRequestOptions): Promise<MarginReadinessResponse> {
  const data = await apiGetRequest<unknown>("/api/platform-admin/margin-readiness", options);
  return marginReadinessResponse.parse(data);
}

export async function runMarginSimulation(
  input: MarginSimulationInput,
): Promise<MarginSimulationRecord> {
  const data = await apiRequest<unknown>("/api/platform-admin/margin-simulations/run", {
    method: "POST",
    body: {
      scenario_name: input.scenarioName ?? null,
      scenario_code: input.scenarioCode ?? null,
      plan_code: input.planCode ?? null,
      billing_interval: input.billingInterval ?? "month",
      revenue_minor: input.revenueMinor ?? null,
      payment_amount_minor: input.paymentAmountMinor ?? null,
      payment_count: input.paymentCount ?? 1,
      tracked_case_refreshes: input.trackedCaseRefreshes ?? 0,
      bulk_case_refreshes: input.bulkCaseRefreshes ?? 0,
      ai_credits: input.aiCredits ?? 0,
      llm_input_units: input.llmInputUnits ?? 0,
      llm_output_units: input.llmOutputUnits ?? 0,
      embedding_units: input.embeddingUnits ?? 0,
      document_pages: input.documentPages ?? 0,
      ocr_pages: input.ocrPages ?? 0,
      storage_gb_months: input.storageGbMonths ?? 0,
      bandwidth_export_gb: input.bandwidthExportGb ?? 0,
      email_messages: input.emailMessages ?? 0,
      sms_messages: input.smsMessages ?? 0,
      whatsapp_messages: input.whatsappMessages ?? 0,
      manual_support_minutes: input.manualSupportMinutes ?? 0,
      minimum_gross_margin_bps: input.minimumGrossMarginBps ?? null,
      currency: "INR",
    },
  });
  return marginSimulationRecord.parse(data);
}

export async function reprocessPlatformProviderEvent(
  eventId: string,
): Promise<PlatformReprocessEventResponse> {
  const data = await apiRequest<unknown>(
    `/api/platform-admin/provider-events/${encodeURIComponent(eventId)}/reprocess`,
    {
      method: "POST",
      body: { reason: "Manual provider event reprocess requested from platform console." },
    },
  );
  return platformReprocessEventResponse.parse(data);
}

export async function fetchPineLabsUatReadiness(options?: EndpointRequestOptions): Promise<PineLabsUatReadinessResponse> {
  const data = await apiGetRequest<unknown>("/api/platform-admin/pine-labs/uat-readiness", options);
  return pineLabsUatReadinessResponse.parse(data);
}

export async function recordPineLabsActivationDecision(input: {
  runId?: string | null;
  founderGoNoGo: "go" | "no_go";
  notes: string;
}): Promise<unknown> {
  return apiRequest("/api/platform-admin/pine-labs/production-activation", {
    method: "POST",
    body: {
      run_id: input.runId ?? null,
      founder_go_no_go: input.founderGoNoGo,
      notes: input.notes,
    },
  });
}

export async function fetchProductionBillingSignoff(options?: EndpointRequestOptions): Promise<ProductionBillingSignoffResponse> {
  const data = await apiGetRequest<unknown>("/api/platform-admin/billing-signoff", options);
  return productionBillingSignoffResponse.parse(data);
}

export async function fetchPasswordResetReadiness(options?: EndpointRequestOptions): Promise<PasswordResetReadinessResponse> {
  const data = await apiGetRequest<unknown>("/api/platform-admin/password-reset-readiness", options);
  return passwordResetReadinessResponse.parse(data);
}

export async function fetchPlatformProductionReadiness(options?: EndpointRequestOptions): Promise<PlatformProductionReadinessResponse> {
  const data = await apiGetRequest<unknown>("/api/platform-admin/production-readiness", options);
  return platformProductionReadinessResponse.parse(data);
}

export async function fetchSecretRotationReadiness(options?: EndpointRequestOptions): Promise<SecretRotationEvidenceListResponse> {
  const data = await apiGetRequest<unknown>("/api/platform-admin/secret-rotation-readiness", options);
  return secretRotationEvidenceListResponse.parse(data);
}

export async function recordSecretRotationEvidence(input: {
  provider: string;
  affectedApp: string;
  credentialLabel: string;
  status: "pending" | "blocked" | "rotated" | "revoked" | "validated" | "not_applicable";
  oldCredentialRevoked?: boolean;
  validationPerformed?: boolean;
  rotationCompletedAt?: string | null;
  evidenceRef?: string | null;
  residualRisk?: string | null;
  operatorNotes?: string | null;
}): Promise<SecretRotationEvidenceListResponse> {
  const data = await apiRequest<unknown>(
    "/api/platform-admin/secret-rotation-readiness/evidence",
    {
      method: "POST",
      body: {
        provider: input.provider,
        affected_app: input.affectedApp,
        credential_label: input.credentialLabel,
        status: input.status,
        old_credential_revoked: input.oldCredentialRevoked ?? false,
        validation_performed: input.validationPerformed ?? false,
        rotation_completed_at: input.rotationCompletedAt ?? null,
        evidence_ref: input.evidenceRef ?? null,
        residual_risk: input.residualRisk ?? null,
        operator_notes: input.operatorNotes ?? null,
      },
    },
  );
  return secretRotationEvidenceListResponse.parse(data);
}

export async function fetchPlatformFinanceReport(report: string, options?: EndpointRequestOptions): Promise<FinanceListResponse> {
  const data = await apiGetRequest<unknown>(
    `/api/platform-admin/finance/${encodeURIComponent(report)}`, options,
  );
  return financeListResponse.parse(data);
}

export async function fetchPlatformSupportMatrix(options?: EndpointRequestOptions): Promise<CaseTrackingSupportMatrixAdminResponse> {
  const data = await apiGetRequest<unknown>("/api/platform-admin/case-tracking/support-matrix", options);
  return caseTrackingSupportMatrixAdminResponse.parse(data);
}

export async function fetchPlatformSellerProfile(options?: EndpointRequestOptions) {
  const { platformSellerProfileRecord } = await import("./schemas-billing");
  const data = await apiGetRequest<unknown>("/api/platform-admin/seller-profile", options);
  return platformSellerProfileRecord.parse(data);
}

export async function updatePlatformSellerProfile(input: {
  legal_name: string;
  trade_name: string;
  gstin: string;
  pan?: string | null;
  state_name: string;
  state_code?: string | null;
  sac_code: string;
  registered_address: string;
  billing_email: string;
  reason: string;
}) {
  const { platformSellerProfileRecord } = await import("./schemas-billing");
  const data = await apiRequest<unknown>("/api/platform-admin/seller-profile", {
    method: "PUT",
    body: input,
  });
  return platformSellerProfileRecord.parse(data);
}

export async function triggerPlatformPineLabsReconciliation(input?: {
  sync_pending_orders?: boolean;
  include_settlements?: boolean;
  sync_mandates?: boolean;
  send_pending_invoice_links?: boolean;
  days_back?: number;
  reason?: string;
}) {
  const { platformReconcilePineLabsResponse } = await import("./schemas-billing");
  const data = await apiRequest<unknown>("/api/platform-admin/finance/reconcile-pine-labs", {
    method: "POST",
    body: {
      sync_pending_orders: input?.sync_pending_orders ?? true,
      include_settlements: input?.include_settlements ?? true,
      sync_mandates: input?.sync_mandates ?? true,
      send_pending_invoice_links: input?.send_pending_invoice_links ?? true,
      days_back: input?.days_back ?? 7,
      reason: input?.reason ?? "Manual Pine Labs reconciliation run from platform console",
    },
  });
  return platformReconcilePineLabsResponse.parse(data);
}

export async function resolvePlatformReconciliationException(
  exceptionId: string,
  input: { resolution_status: "resolved" | "ignored"; resolution_notes: string },
) {
  return apiRequest<Record<string, unknown>>(
    `/api/platform-admin/finance/reconciliation-exceptions/${encodeURIComponent(exceptionId)}/resolve`,
    { method: "POST", body: input },
  );
}

export async function sendPlatformManualInvoicePaymentLink(
  invoiceId: string,
  input?: { sendEmail?: boolean; forceNew?: boolean },
) {
  const { invoicePaymentLinkResponse } = await import("./schemas-billing");
  const data = await apiRequest<unknown>(
    `/api/platform-admin/manual-invoices/${encodeURIComponent(invoiceId)}/send-payment-link`,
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

export async function fetchPlatformManualInvoices(
  input?: { company_id?: string; status?: string; limit?: number },
  options?: EndpointRequestOptions,
): Promise<PlatformManualInvoiceListResponse> {
  const params = new URLSearchParams();
  if (input?.company_id) params.set("company_id", input.company_id);
  if (input?.status) params.set("status", input.status);
  if (input?.limit) params.set("limit", String(input.limit));
  const suffix = params.toString() ? `?${params.toString()}` : "";
  const data = await apiGetRequest<unknown>(
    `/api/platform-admin/manual-invoices${suffix}`,
    options,
  );
  return platformManualInvoiceListResponse.parse(data);
}

export async function createPlatformManualInvoice(input: {
  company_id: string;
  invoice_number: string;
  amount_minor: number;
  tax_amount_minor?: number | null;
  due_on?: string | null;
  po_number?: string | null;
  reason: string;
}): Promise<Record<string, unknown>> {
  return apiRequest<Record<string, unknown>>("/api/platform-admin/manual-invoices", {
    method: "POST",
    body: {
      company_id: input.company_id,
      invoice_number: input.invoice_number,
      amount_minor: input.amount_minor,
      tax_amount_minor: input.tax_amount_minor ?? null,
      due_on: input.due_on ?? null,
      po_number: input.po_number ?? null,
      reason: input.reason,
    },
  });
}

export async function markPlatformManualInvoicePaid(
  invoiceId: string,
  input: {
    amount_received_minor: number;
    tds_deducted_minor?: number;
    payment_reference: string;
    paid_on?: string | null;
    reason: string;
  },
): Promise<Record<string, unknown>> {
  return apiRequest<Record<string, unknown>>(
    `/api/platform-admin/manual-invoices/${encodeURIComponent(invoiceId)}/mark-paid`,
    {
      method: "POST",
      body: {
        amount_received_minor: input.amount_received_minor,
        tds_deducted_minor: input.tds_deducted_minor ?? 0,
        payment_reference: input.payment_reference,
        paid_on: input.paid_on ?? null,
        reason: input.reason,
      },
    },
  );
}

export async function adjustPlatformCompanyWallet(
  companyId: string,
  input: {
    amount_minor: number;
    narration: string;
    reason: string;
  },
): Promise<Record<string, unknown>> {
  return apiRequest<Record<string, unknown>>(
    `/api/platform-admin/companies/${encodeURIComponent(companyId)}/wallet-adjust`,
    {
      method: "POST",
      body: input,
    },
  );
}

export async function createPlatformRefundRecord(input: {
  payment_order_id?: string | null;
  provider_order_id?: string | null;
  company_id?: string | null;
  amount_minor?: number;
  reason: string;
  execute_via_provider?: boolean;
}): Promise<Record<string, unknown>> {
  return apiRequest<Record<string, unknown>>("/api/platform-admin/finance/refunds", {
    method: "POST",
    body: {
      payment_order_id: input.payment_order_id ?? null,
      provider_order_id: input.provider_order_id ?? null,
      company_id: input.company_id ?? null,
      amount_minor: input.amount_minor ?? 0,
      reason: input.reason,
      execute_via_provider: input.execute_via_provider ?? true,
    },
  });
}
