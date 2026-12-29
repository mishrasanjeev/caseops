import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ZodTypeAny } from "zod";

const {
  apiRequestMock,
  apiDownloadRequestMock,
  fetchBlobWithTimeoutMock,
  downloadApiFileMock,
} = vi.hoisted(() => ({
  apiRequestMock: vi.fn(),
  apiDownloadRequestMock: vi.fn(),
  fetchBlobWithTimeoutMock: vi.fn(),
  downloadApiFileMock: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: apiRequestMock,
  apiDownloadRequest: apiDownloadRequestMock,
  fetchBlobWithTimeout: fetchBlobWithTimeoutMock,
  getCsrfHeaders: () => ({ "X-CSRF-Token": "tok" }),
  refreshAccessToken: vi.fn(),
}));

vi.mock("./client", () => ({
  apiRequest: apiRequestMock,
  apiDownloadRequest: apiDownloadRequestMock,
  fetchBlobWithTimeout: fetchBlobWithTimeoutMock,
  getCsrfHeaders: () => ({ "X-CSRF-Token": "tok" }),
  refreshAccessToken: vi.fn(),
}));

vi.mock("./endpoints-shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./endpoints-shared")>();
  return {
    ...actual,
    downloadApiFile: downloadApiFileMock,
  };
});

import * as adminApi from "./endpoints-admin";
import * as authApi from "./endpoints-auth";
import * as billingApi from "./endpoints-billing";
import * as mattersApi from "./endpoints-matters";
import * as platformApi from "./endpoints-platform";
import * as mattersExt from "./matters-ext";
import * as schemas from "./schemas";

function zodSample(schema: ZodTypeAny, depth = 0): unknown {
  if (depth > 8) return null;
  const def = (schema as unknown as { def?: Record<string, unknown> }).def;
  if (!def) return {};
  switch (def.type) {
    case "string":
      return "sample";
    case "number":
      return 1;
    case "boolean":
      return true;
    case "null":
      return null;
    case "literal": {
      const vals = def.values as unknown[] | undefined;
      return vals && vals.length > 0 ? vals[0] : def.value;
    }
    case "enum": {
      const entries = def.entries as Record<string, unknown> | undefined;
      return entries ? Object.values(entries)[0] : "sample";
    }
    case "array":
      return [];
    case "record":
      return {};
    case "optional":
    case "nullable":
    case "default":
    case "readonly":
    case "catch":
      return zodSample(def.innerType as ZodTypeAny, depth + 1);
    case "pipe":
      return zodSample((def.in ?? def.out) as ZodTypeAny, depth + 1);
    case "union": {
      const opts = def.options as ZodTypeAny[];
      return opts.length > 0 ? zodSample(opts[0], depth + 1) : null;
    }
    case "object": {
      const shape = (schema as unknown as { shape: Record<string, ZodTypeAny> }).shape;
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(shape)) {
        out[k] = zodSample(v, depth + 1);
      }
      return out;
    }
    default:
      return {};
  }
}

describe("matters-ext, endpoints-auth, endpoints-billing, endpoints-admin, and endpoints-platform", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiDownloadRequestMock.mockReset();
    fetchBlobWithTimeoutMock.mockReset();
    downloadApiFileMock.mockReset();
    apiRequestMock.mockResolvedValue({ ok: true });
    downloadApiFileMock.mockResolvedValue(undefined);
    const okBlob = new Blob(["csv"]);
    fetchBlobWithTimeoutMock.mockResolvedValue({ ok: true, status: 200, blob: okBlob, headers: new Headers() });
    apiDownloadRequestMock.mockResolvedValue({ blob: okBlob, headers: new Headers() });
  });

  it("covers matters-ext.ts completely", async () => {
    expect(mattersExt.kycStatusLabel(null)).toBe("Verification required");
    expect(mattersExt.kycStatusLabel("verified")).toBe("Verified");
    expect(mattersExt.kycStatusLabel("unknown_status")).toBe("Verification required");

    apiRequestMock.mockResolvedValue(zodSample(schemas.mattersList));
    await mattersExt.listMattersWithIdleDays();
    const signal = new AbortController().signal;
    await mattersExt.listMattersWithIdleDays(
      {
        id: "m-1",
        limit: 20,
        cursor: "c1",
        q: "Apex",
        client_name: "Acme",
        opposing_party: "Beta",
        forum_level: "high_court",
        court_id: "ct-1",
        status: "active",
        exclude_status: "disposed",
        created_from: "2026-01-01",
        created_to: "2026-12-31",
        next_hearing_from: "2026-12-01",
        next_hearing_to: "2026-12-31",
        tag: "urgent",
        tags: ["a", "b"],
        has_stay: true,
        min_claim_amount_minor: 100,
        max_claim_amount_minor: 500,
        idle_days: 30,
        include_total: true,
      },
      { signal },
    );
    await mattersExt.fetchMatterTagsSafe();
    await mattersExt.approveConflictHold({ checkId: "chk-1", status: "cleared", resolution_note: "OK" });
  });

  it("covers all endpoints-auth.ts functions", async () => {
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.authSession));
    await authApi.signIn({ email: "a@firm.in", password: "pw", companySlug: "firm" });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.authSession));
    await authApi.bootstrapCompany({
      companyName: "Firm",
      companySlug: "firm",
      companyType: "law_firm",
      ownerFullName: "Asha",
      ownerEmail: "a@firm.in",
      ownerPassword: "pw",
    });

    const signal = new AbortController().signal;
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.authContext));
    await authApi.fetchAuthContext("tok");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.authContext));
    await authApi.fetchAuthContext("tok", { signal });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.mfaSecurityStatusResponse));
    await authApi.fetchAccountSecurity();

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.mfaEnrollmentStartResponse));
    await authApi.startMfaEnrollment();

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.mfaEnrollmentVerifyResponse));
    await authApi.verifyMfaEnrollment("123456");

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.mfaStepUpResponse));
    await authApi.completeMfaStepUp({ code: "123456" });

    apiRequestMock.mockResolvedValueOnce({ recovery_codes: ["A", "B"] });
    await authApi.regenerateMfaRecoveryCodes();

    apiRequestMock.mockResolvedValueOnce(undefined);
    await authApi.disableMfa({ reason: "Lost device" });
  });

  it("covers all endpoints-billing.ts functions", async () => {
    await billingApi.createMatterInvoice({ matterId: "m-1", issuedOn: "2026-12-01" });
    await billingApi.createInvoicePaymentLink({ matterId: "m-1", invoiceId: "i-1" });
    await billingApi.syncInvoicePaymentLink({ matterId: "m-1", invoiceId: "i-1" });
    await billingApi.fetchPaymentConfig();
    await billingApi.createMatterTimeEntry({
      matterId: "m-1",
      workDate: "2026-12-01",
      description: "Hearing",
      durationMinutes: 60,
    });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matterBillingProfileListResponse));
    await billingApi.fetchMatterBillingProfiles();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matterBillingProfile));
    await billingApi.createMatterBillingProfile({ name: "Default" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matterBillingProfile));
    await billingApi.updateMatterBillingProfile({ profileId: "p-1", body: { name: "Updated" } });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matterBillingRate));
    await billingApi.createMatterBillingRate({
      profileId: "p-1",
      body: { rate_scope: "default", amount_minor_per_hour: 100000 },
    });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.invoiceNumberPreviewResponse));
    await billingApi.fetchMatterInvoiceNumberPreview();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.invoiceNumberPreviewResponse));
    await billingApi.fetchMatterInvoiceNumberPreview("p-1");

    expect(billingApi.matterInvoicePdfPath("m/1", "i/1")).toBe(
      "/api/matters/m%2F1/invoices/i%2F1/download",
    );
    await billingApi.downloadMatterInvoicePdf({ matterId: "m-1", invoiceId: "i-1" });
    await billingApi.issueMatterInvoiceDraft({ matterId: "m-1", invoiceId: "i-1" });
    await billingApi.voidMatterInvoiceDraft({ matterId: "m-1", invoiceId: "i-1" });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingPlansResponse));
    await billingApi.fetchBillingPlans();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingCurrentResponse));
    await billingApi.fetchCurrentBilling();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingCheckoutResponse));
    await billingApi.createBillingCheckout({ planCode: "pro" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingCheckoutResponse));
    await billingApi.fetchBillingCheckout("sess-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingCheckoutResponse));
    await billingApi.syncBillingCheckout("sess-1");

    apiRequestMock
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce(zodSample(schemas.billingCurrentResponse));
    await billingApi.cancelBillingSubscription();
    apiRequestMock
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce(zodSample(schemas.billingCurrentResponse));
    await billingApi.reactivateBillingSubscription();

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingUsageReportResponse));
    await billingApi.fetchBillingUsage();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingUsageReportResponse));
    await billingApi.fetchBillingSpendReport();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingCreditLedgerResponse));
    await billingApi.fetchBillingCreditLedger();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingInvoiceListResponse));
    await billingApi.fetchBillingInvoices();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingPlansResponse));
    await billingApi.fetchBillingAddOns();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingCheckoutResponse));
    await billingApi.createBillingAddOnCheckout({ addOnCode: "ocr-pack" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.demoRequestResponse));
    await billingApi.createBillingDemoRequest({
      contactName: "Asha",
      contactEmail: "a@firm.in",
      segment: "firm",
    });
    await billingApi.startBillingTrial({
      companyName: "Firm",
      companySlug: "firm",
      companyType: "law_firm",
      ownerFullName: "Asha",
      ownerEmail: "a@firm.in",
      ownerPassword: "pw!",
    });

    await billingApi.fetchMatterInvoiceNotifications({ matterId: "m-1", invoiceId: "i-1" });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingAccountRecord));
    await billingApi.updateBillingAccount({
      billing_name: "Sharma & Associates LLP",
      billing_email: "billing@sharma.in",
      gstin: "09AANCM5923C1ZD",
      billing_mode: "hybrid",
      low_balance_alert_minor: 50000,
    });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingCheckoutResponse));
    await billingApi.createWalletTopupCheckout({
      amountMinor: 100000,
      successUrl: "https://caseops.ai/app/admin/billing?wallet_topup=success",
      cancelUrl: "https://caseops.ai/app/admin/billing?wallet_topup=cancelled",
    });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingCheckoutResponse));
    await billingApi.createWalletTopupCheckout({ amountMinor: 50000 });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingWalletLedgerResponse));
    await billingApi.fetchBillingWalletLedger();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingWalletLedgerResponse));
    await billingApi.fetchBillingWalletLedger({
      direction: "debit",
      category: "ai_usage",
      q: "drafting",
      limit: 50,
      offset: 10,
    });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingCheckoutResponse));
    await billingApi.createBillingUpiMandate({ planCode: "solo_pro" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingCheckoutResponse));
    await billingApi.createBillingUpiMandate({
      planCode: "firm_growth",
      interval: "year",
      couponCode: "SAVE20",
      successUrl: "https://caseops.ai/app/admin/billing?mandate=ok",
      cancelUrl: "https://caseops.ai/app/admin/billing?mandate=cancel",
    });

    for (const action of ["pause", "resume", "cancel", "sync"] as const) {
      apiRequestMock
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce(zodSample(schemas.billingCurrentResponse));
      await billingApi.manageBillingUpiMandate(action);
    }

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.invoicePaymentLinkResponse));
    await billingApi.createSaasInvoicePaymentLink("inv-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.invoicePaymentLinkResponse));
    await billingApi.createSaasInvoicePaymentLink("inv-1", { sendEmail: false, forceNew: true });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.invoiceWalletPaymentResponse));
    await billingApi.paySaasInvoiceWithWallet("inv-1");

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.invoiceResendResponse));
    await billingApi.resendSaasInvoiceEmail("inv-1");

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingPaymentListResponse));
    await billingApi.fetchBillingPayments();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingPaymentListResponse));
    await billingApi.fetchBillingPayments(25);

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingTaxSummaryResponse));
    await billingApi.fetchBillingTaxSummary();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.billingTaxSummaryResponse));
    await billingApi.fetchBillingTaxSummary("FY2627");
  });

  it("covers all endpoints-admin.ts and endpoints-platform.ts functions", async () => {
    await adminApi.getStorageGovernance();
    await adminApi.updateStorageGovernance({ quotaBytes: 1024 });
    await adminApi.getAITokenGovernance();
    await adminApi.getAITokenGovernance({ since: "2026-01-01", until: "2026-12-31" });
    await adminApi.updateAITokenGovernance({
      firmQuotaTokens: 1000,
      userQuotaTokens: 200,
      warningThresholdPercent: 80,
    });
    await adminApi.getTenantAIPolicy();
    await adminApi.updateTenantAIPolicy({ workspace_assistant_enabled: true });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.outlookTenantConfigurationResponse));
    await adminApi.fetchOutlookTenantConfiguration();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.outlookTenantConfigurationResponse));
    await adminApi.updateOutlookTenantConfiguration({
      oauthConsentModelApproved: true,
      scopesApproved: true,
      enabled: true,
    });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.outlookReadinessTestResponse));
    await adminApi.testOutlookTenantConfiguration();

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.googleWorkspaceTenantConfigurationResponse));
    await adminApi.fetchGoogleWorkspaceTenantConfiguration();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.googleWorkspaceTenantConfigurationResponse));
    await adminApi.updateGoogleWorkspaceTenantConfiguration({
      oauthConsentModelApproved: true,
      scopesApproved: true,
      calendarEnabled: true,
      gmailEnabled: true,
      driveEnabled: true,
      enabled: true,
    });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.googleWorkspaceReadinessTestResponse));
    await adminApi.testGoogleWorkspaceTenantConfiguration();

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.microsoft365TenantConfigurationResponse));
    await adminApi.fetchMicrosoft365TenantConfiguration();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.microsoft365TenantConfigurationResponse));
    await adminApi.updateMicrosoft365TenantConfiguration({
      adminConsentApproved: true,
      scopesApproved: true,
      mailEnabled: true,
      calendarEnabled: true,
      driveEnabled: true,
      enabled: true,
    });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.microsoft365ReadinessTestResponse));
    await adminApi.testMicrosoft365TenantConfiguration();

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.providerOperationListResponse));
    await adminApi.listProviderOperations();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.providerOperationListResponse));
    await adminApi.listProviderOperations({ includeResolved: true, limit: 10 });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.tenantDataGovernanceIntegrityReport));
    await adminApi.fetchTenantDataGovernanceIntegrity();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.tenantLegalHoldSummary));
    await adminApi.fetchTenantLegalHoldSummary();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.tenantDataOperationDryRunListResponse));
    await adminApi.listTenantDataOperationDryRuns();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.tenantDataOperationDryRunRecord));
    await adminApi.createTenantDataOperationDryRun({
      operationType: "tenant_export",
      requestEvidenceRef: "ticket-1",
      items: [
        {
          dataClassId: "dc-1",
          targetType: "matter",
          targetReferenceHash: "a".repeat(64),
          candidateRecordCount: 1,
          estimatedBytes: 100,
        },
      ],
    });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.tenantDataClassCatalogResponse));
    await adminApi.fetchTenantDataClassCatalog();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.tenantDataOperationDryRunRecord));
    await adminApi.createTenantScopedDataOperationDryRun({
      operationType: "retention_purge",
      dataClassIds: ["dc-1"],
      requestEvidenceRef: "ticket-2",
    });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.tenantDataOperationDryRunRecord));
    await adminApi.fetchTenantDataOperationDryRun("op-1");

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.providerReadinessListResponse));
    await adminApi.fetchProviderReadiness();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.tenantConnectorRegistryResponse));
    await adminApi.fetchTenantIntegrations();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.connectorHealthListResponse));
    await adminApi.fetchTenantConnectorHealth();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.connectorHealthListResponse));
    await adminApi.checkTenantConnectorHealth();

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.providerOperationActionResponse));
    await adminApi.replayProviderOperation({ operationId: "op-1", reason: "Retry", previewToken: "pt-1" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.providerOperationReplayPreviewResponse));
    await adminApi.previewProviderOperationReplay({ operationIds: ["op-1"] });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.providerOperationReplayBatchResponse));
    await adminApi.replayProviderOperationBatch({ reason: "Batch", previewToken: "pt-1" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.providerOperationActionResponse));
    await adminApi.ignoreProviderOperation({ operationId: "op-1", reason: "Noop" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.providerOperationActionResponse));
    await adminApi.markProviderOperationResolved({ operationId: "op-1", reason: "Fixed" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.providerOperationActionResponse));
    await adminApi.resolveCaseTrackingProviderIncident({
      operationId: "op-1",
      rootCause: "Timeout",
      prevention: "Backoff",
      canaryEvidence: "Run 1",
    });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.tenantEnterpriseReadinessResponse));
    await adminApi.fetchTenantEnterpriseReadiness();

    // endpoints-platform.ts
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.forumCatalogAliasListResponse));
    await platformApi.fetchPlatformForumAliases();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.forumCatalogAliasListResponse));
    await platformApi.fetchPlatformForumAliases({
      q: "delhi",
      verification_status: "verified",
      is_active: true,
      limit: 10,
    });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.forumCatalogAliasRecord));
    await platformApi.createPlatformForumAlias({
      alias_name: "DHC",
      canonical_court_name: "Delhi High Court",
      forum_level: "high_court",
      verification_status: "verified",
    } as never);
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.forumCatalogAliasRecord));
    await platformApi.updatePlatformForumAlias("al-1", { is_active: false } as never);
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.platformOverviewResponse));
    await platformApi.fetchPlatformOverview();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.platformEnrollmentsResponse));
    await platformApi.fetchPlatformEnrollments();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.platformProfitReportResponse));
    await platformApi.fetchPlatformProfitReport();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.platformCompanyProfitabilityResponse));
    await platformApi.fetchPlatformCompanyProfitability();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.platformProviderEventsResponse));
    await platformApi.fetchPlatformProviderEvents();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.platformProviderEventsResponse));
    await platformApi.fetchPlatformProviderEvents({
      q: "timeout",
      processing_status: "failed",
      event_type: "ORDER_PROCESSED",
    });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.platformMarginAlertsResponse));
    await platformApi.fetchPlatformMarginAlerts();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.connectorRegistryResponse));
    await platformApi.fetchPlatformIntegrations();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.connectorHealthListResponse));
    await platformApi.fetchPlatformConnectorHealth();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.providerCostProfileListResponse));
    await platformApi.fetchProviderCostProfiles();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.providerCostProfileRecord));
    await platformApi.createProviderCostProfile({
      provider: "gemini",
      model_key: "gemini-2.5",
      unit_cost_minor: 10,
    } as never);
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.marginSimulationListResponse));
    await platformApi.fetchMarginSimulations();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.marginReadinessResponse));
    await platformApi.fetchMarginReadiness();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.marginSimulationRecord));
    await platformApi.runMarginSimulation({ name: "Sim" } as never);
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.platformReprocessEventResponse));
    await platformApi.reprocessPlatformProviderEvent("ev-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.pineLabsUatReadinessResponse));
    await platformApi.fetchPineLabsUatReadiness();
    apiRequestMock.mockResolvedValueOnce({ ok: true });
    await platformApi.recordPineLabsActivationDecision({ founderGoNoGo: "go", notes: "Ready" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.productionBillingSignoffResponse));
    await platformApi.fetchProductionBillingSignoff();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.passwordResetReadinessResponse));
    await platformApi.fetchPasswordResetReadiness();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.platformProductionReadinessResponse));
    await platformApi.fetchPlatformProductionReadiness();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.secretRotationEvidenceListResponse));
    await platformApi.fetchSecretRotationReadiness();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.secretRotationEvidenceListResponse));
    await platformApi.recordSecretRotationEvidence({
      provider: "gcp",
      affectedApp: "api",
      credentialLabel: "db",
      status: "rotated",
      evidenceRef: "run-1",
    } as never);
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.financeListResponse));
    await platformApi.fetchPlatformFinanceReport("mrr");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.caseTrackingSupportMatrixAdminResponse));
    await platformApi.fetchPlatformSupportMatrix();

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.platformSellerProfileRecord));
    await platformApi.fetchPlatformSellerProfile();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.platformSellerProfileRecord));
    await platformApi.updatePlatformSellerProfile({
      legal_name: "Orchestrum Technologies LLP",
      trade_name: "CaseOps",
      gstin: "09AANCM5923C1ZD",
      pan: "AANCM5923C",
      state_name: "Uttar Pradesh",
      state_code: "09",
      sac_code: "998314",
      registered_address: "Noida, Uttar Pradesh, India",
      billing_email: "billing@caseops.ai",
      reason: "Initial verification",
    });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.platformReconcilePineLabsResponse));
    await platformApi.triggerPlatformPineLabsReconciliation();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.platformReconcilePineLabsResponse));
    await platformApi.triggerPlatformPineLabsReconciliation({
      sync_pending_orders: true,
      include_settlements: true,
      sync_mandates: true,
      send_pending_invoice_links: false,
      days_back: 14,
      reason: "Weekly audit",
    });

    apiRequestMock.mockResolvedValueOnce({ status: "resolved" });
    await platformApi.resolvePlatformReconciliationException("exc-1", {
      resolution_status: "resolved",
      resolution_notes: "Matched UTR",
    });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.invoicePaymentLinkResponse));
    await platformApi.sendPlatformManualInvoicePaymentLink("inv-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.invoicePaymentLinkResponse));
    await platformApi.sendPlatformManualInvoicePaymentLink("inv-1", {
      sendEmail: false,
      forceNew: true,
    });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.platformManualInvoiceListResponse));
    await platformApi.fetchPlatformManualInvoices();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.platformManualInvoiceListResponse));
    await platformApi.fetchPlatformManualInvoices({
      company_id: "comp-1",
      status: "issued",
      limit: 25,
    });

    apiRequestMock.mockResolvedValueOnce({ id: "minv-1", status: "issued" });
    await platformApi.createPlatformManualInvoice({
      company_id: "comp-1",
      invoice_number: "CASEOPS/26-27/MAN-1",
      amount_minor: 100000,
      reason: "Annual enterprise retainer",
    });

    apiRequestMock.mockResolvedValueOnce({ id: "minv-1", status: "paid" });
    await platformApi.markPlatformManualInvoicePaid("minv-1", {
      amount_received_minor: 118000,
      payment_reference: "UTR123456",
      reason: "NEFT verified",
    });

    apiRequestMock.mockResolvedValueOnce({ wallet_balance_minor: 150000 });
    await platformApi.adjustPlatformCompanyWallet("comp-1", {
      amount_minor: 50000,
      narration: "Goodwill credit",
      reason: "SLA credit",
    });

    apiRequestMock.mockResolvedValueOnce({ id: "ref-1", status: "processed" });
    await platformApi.createPlatformRefundRecord({
      payment_order_id: "ord-1",
      reason: "Duplicate payment",
    });
    apiRequestMock.mockResolvedValueOnce({ id: "ref-2", status: "recorded" });
    await platformApi.createPlatformRefundRecord({
      provider_order_id: "pl-ord-1",
      company_id: "comp-1",
      amount_minor: 25000,
      reason: "Partial adjustment",
      execute_via_provider: false,
    });
  });

  it("covers all 92 functions in endpoints-matters.ts", async () => {
    const file = new File(["csv"], "matters.csv", { type: "text/csv" });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.forumCatalogResponse));
    await mattersApi.fetchForumCatalog();

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.mattersList));
    await mattersApi.listMatters();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.mattersList));
    await mattersApi.listMatters(
      {
        limit: 20,
        cursor: "c1",
        q: "Apex",
        client_name: "Acme",
        opposing_party: "Beta",
        forum_level: "high_court",
        court_id: "ct-1",
        status: "active",
        exclude_status: "disposed",
        created_from: "2026-01-01",
        created_to: "2026-12-31",
        next_hearing_from: "2026-12-01",
        next_hearing_to: "2026-12-31",
        tag: "urgent",
        tags: ["t1", "t2"],
        has_stay: true,
        min_claim_amount_minor: 1,
        max_claim_amount_minor: 99,
        include_total: true,
      },
      { signal: new AbortController().signal },
    );

    await mattersApi.downloadMatterBulkUpdateTemplate("csv");
    await mattersApi.downloadMatterBulkUpdateTemplate("xlsx");
    expect(apiDownloadRequestMock).toHaveBeenCalledWith(
      "/api/matters/bulk-update/template?format=xlsx",
    );

    await mattersApi.listMatterBulkUpdateHistory();
    await mattersApi.previewMatterBulkUpdate(file);
    await mattersApi.applyMatterBulkUpdate({ file, previewToken: "pt-1" });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matterDashboardSummary));
    await mattersApi.fetchMatterDashboardSummary();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matterDashboardSummary));
    await mattersApi.fetchMatterDashboardSummary({ upcoming_limit: 5, recent_limit: 5 });

    await mattersApi.recordMatterOpened("m-1");

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matterPortfolioHealth));
    await mattersApi.fetchMatterPortfolioHealth();

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matterHearingPortfolio));
    await mattersApi.fetchMatterHearingPortfolio();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matterHearingPortfolio));
    await mattersApi.fetchMatterHearingPortfolio({
      date: "2026-12-19",
      upcoming: true,
      limit: 10,
      cursor: "c1",
      q: "Apex",
      court: "Delhi HC",
      forum_level: "high_court",
    } as never);

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matterHearingFollowUp));
    await mattersApi.fetchMatterHearingFollowUp();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matterHearingFollowUp));
    await mattersApi.fetchMatterHearingFollowUp({
      limit: 10,
      offset: 5,
      cursor: "c1",
      queue: "missing_order",
    } as never);

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matterTagsList));
    await mattersApi.listMatterTags();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matterTag));
    await mattersApi.createMatterTag({ name: "Urgent" });
    await mattersApi.fetchResponsibleLawyerCandidates("m-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matterTag));
    await mattersApi.renameMatterTag({ tagId: "t-1", name: "Priority" });
    await mattersApi.deleteMatterTag("t-1");
    await mattersApi.assignMatterTag({ matterId: "m-1", tagId: "t-1" });
    await mattersApi.removeMatterTag({ matterId: "m-1", tagId: "t-1" });
    await mattersApi.bulkAssignMatterTag({ matterIds: ["m-1"], tagId: "t-1" });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matter));
    await mattersApi.fetchMatter("m-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matterTimelineResponse));
    await mattersApi.fetchMatterTimeline({ matterId: "m-1", sort: "desc", type: "order", cursor: "c1", limit: 10 });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matter));
    await mattersApi.setMatterOcCrossVisibility("m-1", true, "2026-12-01T00:00:00Z");

    await mattersApi.listMatterReminders("m-1");
    await mattersApi.checkMatterCodeAvailable("MAT-1");
    await mattersApi.fetchMatterWorkspace("m-1");
    await mattersApi.listMatterTasks("m-1");
    await mattersApi.listMatterTasks("m-1", { includeCompleted: false });
    await mattersApi.createMatterTask("m-1", { title: "File WS" } as never);
    await mattersApi.updateMatterTask("m-1", "t-1", { status: "done" } as never);
    await mattersApi.listMatterDeadlines("m-1");
    await mattersApi.listMatterDeadlines("m-1", { includeDone: false });
    await mattersApi.createMatterDeadline("m-1", { title: "Limitation", due_on: "2026-12-30" } as never);
    await mattersApi.updateMatterDeadline("m-1", "dl-1", { status: "done" } as never);

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matterAuditList));
    await mattersApi.listMatterAuditEvents("m-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matterAuditList));
    await mattersApi.listMatterAuditEvents("m-1", { action: "matter.updated", limit: 10 } as never);
    expect(mattersApi.matterAuditExportUrl("m-1", { format: "csv", action: "x" } as never)).toContain(
      "/api/matters/m-1/audit-events/export",
    );

    await mattersApi.createMatterHearing({ matterId: "m-1", hearing_on: "2026-12-20", forum_name: "DHC", purpose: "Args" } as never);
    await mattersApi.updateMatterHearing({ matterId: "m-1", hearingId: "h-1", status: "completed" } as never);
    await mattersApi.createMatterCourtOrder({ matterId: "m-1", order_date: "2026-12-01", title: "Order", summary: "Stay" } as never);
    await mattersApi.runConflictCheck({ matterId: "m-1", opposing_party_name: "Beta", related_party_names: [] });
    await mattersApi.listConflictChecks("m-1");
    await mattersApi.resolveConflictCheck({ checkId: "chk-1", status: "cleared" });
    await mattersApi.pullMatterCourtSync({ matterId: "m-1" });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.hearingPack));
    await mattersApi.generateHearingPack({ matterId: "m-1", hearingId: "h-1" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.hearingPack));
    await mattersApi.fetchHearingPack({ matterId: "m-1", hearingId: "h-1" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.hearingPack));
    await mattersApi.reviewHearingPack({ matterId: "m-1", packId: "pk-1" });

    await mattersApi.completeHearing({ matterId: "m-1", hearingId: "h-1", outcomeNote: "Adjourned", createFollowUp: true });
    await mattersApi.fetchTodayView();
    await mattersApi.fetchTodayView({ horizonDays: 14 });
    await mattersApi.fetchMatterNextAction("m-1");

    await mattersApi.uploadMatterAttachment({
      matterId: "m-1",
      file,
      documentType: "order" as never,
      lifecycleStage: "filing" as never,
      documentDate: "2026-12-01",
      noticeSubject: "Scanned",
    });
    await mattersApi.updateMatterAttachmentMetadata({ matterId: "m-1", attachmentId: "att-1", notice_subject: "Updated" });
    await mattersApi.fetchMatterDocumentDeletionPreview({ matterId: "m-1", attachmentId: "att-1" });
    await mattersApi.deleteMatterDocument({
      matterId: "m-1",
      attachmentId: "att-1",
      reason: "Duplicate",
      expectedDependencyFingerprint: "fp-1",
    });
    await mattersApi.retryMatterAttachment({ matterId: "m-1", attachmentId: "att-1" });
    await mattersApi.reindexMatterAttachment({ matterId: "m-1", attachmentId: "att-1" });

    expect(mattersApi.matterAttachmentDownloadUrl({ matterId: "m-1", attachmentId: "att-1" })).toContain("/download");
    expect(mattersApi.matterAttachmentDownloadUrl({ matterId: "m-1", attachmentId: "att-1", inline: true })).toContain("inline=true");
    await mattersApi.fetchMatterAttachmentBlob({ matterId: "m-1", attachmentId: "att-1", inline: true });

    await mattersApi.listMatterDocumentRenditions("m-1");
    await mattersApi.listAttachmentRenditions({ matterId: "m-1", attachmentId: "att-1" });
    await mattersApi.createAttachmentRendition({
      matterId: "m-1",
      attachmentId: "att-1",
      sourceLanguage: "hi" as never,
      targetLanguage: "en" as never,
    });
    await mattersApi.createRenditionTranslation({
      matterId: "m-1",
      attachmentId: "att-1",
      ocrRenditionId: "r-1",
      targetLanguage: "en" as never,
    });
    await mattersApi.retryAttachmentRendition({ matterId: "m-1", attachmentId: "att-1", renditionId: "r-1" });
    await mattersApi.reviewAttachmentRendition({
      matterId: "m-1",
      attachmentId: "att-1",
      renditionId: "r-1",
      reviewStatus: "approved" as never,
      note: "OK",
    });
    await mattersApi.fetchAttachmentRendition({ matterId: "m-1", attachmentId: "att-1", renditionId: "r-1" });
    expect(
      mattersApi.attachmentRenditionDownloadUrl({ matterId: "m-1", attachmentId: "att-1", renditionId: "r-1" }),
    ).toContain("/renditions/r-1/download");
    await mattersApi.downloadAttachmentRendition({
      matterId: "m-1",
      attachmentId: "att-1",
      renditionId: "r-1",
      fallbackName: "ocr.txt",
    });
    await mattersApi.fetchMatterAttachmentPreview({ matterId: "m-1", attachmentId: "att-1" });
    expect(
      mattersApi.matterAttachmentBulkDownloadUrl({ matterId: "m-1", attachmentIds: ["a1", "a2"] }),
    ).toContain("attachment_ids=a1&attachment_ids=a2");

    await mattersApi.listMatterAttachmentAnnotations({ matterId: "m-1", attachmentId: "att-1" });
    await mattersApi.createMatterAttachmentAnnotation({ matterId: "m-1", attachmentId: "att-1", page: 1, body: "Check" });
    await mattersApi.deleteMatterAttachmentAnnotation({ matterId: "m-1", attachmentId: "att-1", annotationId: "an-1" });

    await mattersApi.listMatterStatuteReferences("m-1");
    await mattersApi.addMatterStatuteReference("m-1", { section_id: "sec-1" });
    await mattersApi.deleteMatterStatuteReference("m-1", "ref-1");

    await mattersApi.setMatterRestrictedAccess({ matterId: "m-1", restricted: true });
    await mattersApi.grantMatterAccess({ matterId: "m-1", membershipId: "mem-1" });
    await mattersApi.revokeMatterAccess({ matterId: "m-1", grantId: "g-1" });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matter));
    await mattersApi.assignMatterTeam({ matterId: "m-1", teamId: "t-1", expectedUpdatedAt: "2026-12-01T00:00:00Z" });

    await mattersApi.downloadMatterImportTemplate("csv");
    await mattersApi.downloadMatterImportTemplate("xlsx");
    fetchBlobWithTimeoutMock.mockResolvedValueOnce({ ok: false, status: 500, blob: new Blob() });
    await expect(mattersApi.downloadMatterImportTemplate("csv")).rejects.toThrow();

    await mattersApi.previewMatterImport(file);
    await mattersApi.getMatterImport("job-1");
    await mattersApi.listMatterImports();
    await mattersApi.listMatterImports({ q: "batch", status: "completed", limit: 10 });
    await mattersApi.commitMatterImport("job-1");
    await mattersApi.cancelMatterImport("job-1");
    await mattersApi.downloadMatterImportErrors("job-1");
    fetchBlobWithTimeoutMock.mockResolvedValueOnce({ ok: false, status: 404, blob: new Blob() });
    await expect(mattersApi.downloadMatterImportErrors("job-1")).rejects.toThrow();

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matter));
    await mattersApi.createMatter({ title: "New Suit", matter_code: "M-99" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matter));
    await mattersApi.updateMatter({ matterId: "m-1", expected_updated_at: "t1", title: "Renamed" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matter));
    await mattersApi.transitionMatterStatus({
      matterId: "m-1",
      to_status: "disposed",
      expected_from_status: "active",
      expected_updated_at: "t1",
      reason: "Order passed",
    } as never);

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matterComplianceListResponse));
    await mattersApi.fetchMatterCompliance("m-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.matterComplianceListResponse));
    await mattersApi.updateMatterComplianceItem({ matterId: "m-1", itemId: "ci-1", action: "complete" });
    await mattersApi.retryMatterOrderCompliance({ matterId: "m-1", orderId: "ord-1" });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.nextHearingHistoryResponse));
    await mattersApi.fetchNextHearingHistory("m-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.nextHearingHistoryResponse));
    await mattersApi.decideNextHearingSuggestion({ matterId: "m-1", suggestionId: "s-1", action: "accept" });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.causeListPreviewResponse));
    await mattersApi.previewCauseList({ date: "2026-12-19" });
  });
});
