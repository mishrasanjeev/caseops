import { apiRequest } from "./client";
import { apiGetRequest, type EndpointRequestOptions } from "./endpoints-shared";
import { providerOperationActionResponse, type ProviderOperationActionResponse, providerOperationListResponse, type ProviderOperationListResponse, providerOperationReplayBatchResponse, type ProviderOperationReplayBatchResponse, providerOperationReplayPreviewResponse, type ProviderOperationReplayPreviewResponse } from "./schemas";
import { connectorHealthListResponse, type ConnectorHealthListResponse, googleWorkspaceReadinessTestResponse, type GoogleWorkspaceReadinessTestResponse, googleWorkspaceTenantConfigurationResponse, type GoogleWorkspaceTenantConfigurationResponse, microsoft365ReadinessTestResponse, type Microsoft365ReadinessTestResponse, microsoft365TenantConfigurationResponse, type Microsoft365TenantConfigurationResponse, outlookReadinessTestResponse, type OutlookReadinessTestResponse, outlookTenantConfigurationResponse, type OutlookTenantConfigurationResponse, providerReadinessListResponse, type ProviderReadinessListResponse, tenantConnectorRegistryResponse, type TenantConnectorRegistryResponse, tenantDataClassCatalogResponse, type TenantDataClassCatalogResponse, tenantDataGovernanceIntegrityReport, type TenantDataGovernanceIntegrityReport, tenantDataOperationDryRunInput, type TenantDataOperationDryRunInput, tenantDataOperationDryRunListResponse, type TenantDataOperationDryRunListResponse, tenantDataOperationDryRunRecord, type TenantDataOperationDryRunRecord, tenantDataOperationTenantDryRunInput, type TenantDataOperationTenantDryRunInput, tenantEnterpriseReadinessResponse, type TenantEnterpriseReadinessResponse, tenantLegalHoldSummary, type TenantLegalHoldSummary } from "./schemas-admin";

// PG-107 (2026-05-01). Tenant AI policy admin endpoints.
export type TenantAIPolicy = {
  company_id: string;
  predictive_bench_strategy_enabled: boolean;
  disabled_template_types: string[];
  workspace_assistant_enabled: boolean;
  allowed_models_assistant: string[];
  assistant_retention_days: number;
  policy_version: number;
};

export type AITokenQuotaState = "unlimited" | "ok" | "warning" | "hard_limit";

export type AITokenUserUsage = {
  actor_membership_id: string;
  user_label: string;
  used_tokens: number;
  run_count: number;
  state: AITokenQuotaState;
  remaining_tokens: number | null;
};

export type AITokenMatterUsage = {
  matter_id: string;
  matter_code: string;
  matter_title: string;
  used_tokens: number;
  run_count: number;
};

export type AITokenPurposeModelUsage = {
  purpose: string;
  provider: string;
  model: string;
  used_tokens: number;
  run_count: number;
};

export type AITokenGovernanceSummary = {
  company_id: string;
  period_start: string;
  period_end: string;
  firm_quota_tokens: number | null;
  user_quota_tokens: number | null;
  warning_threshold_percent: number;
  firm_used_tokens: number;
  firm_remaining_tokens: number | null;
  firm_state: AITokenQuotaState;
  top_users: AITokenUserUsage[];
  usage_by_matter: AITokenMatterUsage[];
  usage_by_purpose_model: AITokenPurposeModelUsage[];
};

export type StorageQuotaState = "unlimited" | "ok" | "warning" | "hard_limit";

export type StorageUploadPolicy = {
  company_id: string;
  used_bytes: number;
  quota_bytes: number | null;
  remaining_bytes: number | null;
  max_upload_size_bytes: number;
  /** The API allow-list (file_security); pickers read this, never a copy. */
  allowed_upload_extensions: string[];
  state: StorageQuotaState;
  warning_threshold_percent: number;
};

export type StorageMatterUsage = {
  matter_id: string;
  matter_code: string;
  matter_title: string;
  used_bytes: number;
  attachment_count: number;
};

export type StorageLargestFile = {
  attachment_id: string;
  matter_id: string;
  matter_code: string;
  matter_title: string;
  original_filename: string;
  size_bytes: number;
};

export type StorageArchiveCandidate = StorageMatterUsage & {
  reason: string;
};

export type FirmStorageUsageSummary = StorageUploadPolicy & {
  usage_by_matter: StorageMatterUsage[];
  largest_files: StorageLargestFile[];
  archive_candidates: StorageArchiveCandidate[];
};

export async function getStorageGovernance(options?: EndpointRequestOptions): Promise<FirmStorageUsageSummary> {
  return apiGetRequest<FirmStorageUsageSummary>("/api/admin/storage-governance", options);
}

export async function updateStorageGovernance(input: {
  quotaBytes: number | null;
}): Promise<FirmStorageUsageSummary> {
  return apiRequest<FirmStorageUsageSummary>("/api/admin/storage-governance", {
    method: "PATCH",
    body: { quota_bytes: input.quotaBytes },
  });
}

export async function getAITokenGovernance(input?: {
  since?: string | null;
  until?: string | null;
}, options?: EndpointRequestOptions): Promise<AITokenGovernanceSummary> {
  const qs = new URLSearchParams();
  if (input?.since) qs.set("since", input.since);
  if (input?.until) qs.set("until", input.until);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiGetRequest<AITokenGovernanceSummary>(
    `/api/admin/ai-token-governance${suffix}`, options,
  );
}

export async function updateAITokenGovernance(input: {
  firmQuotaTokens: number | null;
  userQuotaTokens: number | null;
  warningThresholdPercent: number;
}): Promise<AITokenGovernanceSummary> {
  return apiRequest<AITokenGovernanceSummary>("/api/admin/ai-token-governance", {
    method: "PATCH",
    body: {
      firm_quota_tokens: input.firmQuotaTokens,
      user_quota_tokens: input.userQuotaTokens,
      warning_threshold_percent: input.warningThresholdPercent,
    },
  });
}

export async function getTenantAIPolicy(options?: EndpointRequestOptions): Promise<TenantAIPolicy> {
  return apiGetRequest<TenantAIPolicy>("/api/admin/tenant-ai-policy", options);
}

export async function updateTenantAIPolicy(input: {
  predictive_bench_strategy_enabled?: boolean;
  workspace_assistant_enabled?: boolean;
  allowed_models_assistant?: string[];
  assistant_retention_days?: number;
  expected_version?: number;
}): Promise<TenantAIPolicy> {
  return apiRequest<TenantAIPolicy>("/api/admin/tenant-ai-policy", {
    method: "PATCH",
    body: input,
  });
}

// BUG-039 (Hari 2026-05-09) — bounded manual bulk Outlook sync.
// Posts the currently-rendered date window from `/app/calendar`.
// Tasks/deadlines fall through as `skipped` items today; future
// versions extend the provider adapter to upsert them.
export type OutlookTenantConfigurationInput = {
  clientId?: string | null;
  clientSecret?: string | null;
  tenantId?: string | null;
  redirectUri?: string | null;
  scopes?: string[] | null;
  oauthConsentModelApproved: boolean;
  scopesApproved: boolean;
  enabled: boolean;
};

export async function fetchOutlookTenantConfiguration(options?: EndpointRequestOptions): Promise<OutlookTenantConfigurationResponse> {
  const data = await apiGetRequest<unknown>("/api/admin/outlook-configuration", options);
  return outlookTenantConfigurationResponse.parse(data);
}

export async function updateOutlookTenantConfiguration(
  input: OutlookTenantConfigurationInput,
): Promise<OutlookTenantConfigurationResponse> {
  const data = await apiRequest<unknown>("/api/admin/outlook-configuration", {
    method: "PATCH",
    body: {
      client_id: input.clientId || null,
      client_secret: input.clientSecret || null,
      tenant_id: input.tenantId || null,
      redirect_uri: input.redirectUri || null,
      scopes: input.scopes,
      oauth_consent_model_approved: input.oauthConsentModelApproved,
      scopes_approved: input.scopesApproved,
      enabled: input.enabled,
    },
  });
  return outlookTenantConfigurationResponse.parse(data);
}

export async function testOutlookTenantConfiguration(): Promise<OutlookReadinessTestResponse> {
  const data = await apiRequest<unknown>("/api/admin/outlook-configuration/test", {
    method: "POST",
    body: {},
  });
  return outlookReadinessTestResponse.parse(data);
}

export type GoogleWorkspaceTenantConfigurationInput = {
  clientId?: string | null;
  clientSecret?: string | null;
  calendarRedirectUri?: string | null;
  gmailRedirectUri?: string | null;
  driveRedirectUri?: string | null;
  scopes?: string[] | null;
  oauthConsentModelApproved: boolean;
  scopesApproved: boolean;
  calendarEnabled: boolean;
  gmailEnabled: boolean;
  driveEnabled: boolean;
  enabled: boolean;
};

export async function fetchGoogleWorkspaceTenantConfiguration(options?: EndpointRequestOptions): Promise<GoogleWorkspaceTenantConfigurationResponse> {
  const data = await apiGetRequest<unknown>("/api/admin/google-workspace-configuration", options);
  return googleWorkspaceTenantConfigurationResponse.parse(data);
}

export async function updateGoogleWorkspaceTenantConfiguration(
  input: GoogleWorkspaceTenantConfigurationInput,
): Promise<GoogleWorkspaceTenantConfigurationResponse> {
  const data = await apiRequest<unknown>(
    "/api/admin/google-workspace-configuration",
    {
      method: "PATCH",
      body: {
        client_id: input.clientId || null,
        client_secret: input.clientSecret || null,
        calendar_redirect_uri: input.calendarRedirectUri || null,
        gmail_redirect_uri: input.gmailRedirectUri || null,
        drive_redirect_uri: input.driveRedirectUri || null,
        scopes: input.scopes,
        oauth_consent_model_approved: input.oauthConsentModelApproved,
        scopes_approved: input.scopesApproved,
        calendar_enabled: input.calendarEnabled,
        gmail_enabled: input.gmailEnabled,
        drive_enabled: input.driveEnabled,
        enabled: input.enabled,
      },
    },
  );
  return googleWorkspaceTenantConfigurationResponse.parse(data);
}

export async function testGoogleWorkspaceTenantConfiguration(): Promise<GoogleWorkspaceReadinessTestResponse> {
  const data = await apiRequest<unknown>(
    "/api/admin/google-workspace-configuration/test",
    {
      method: "POST",
      body: {},
    },
  );
  return googleWorkspaceReadinessTestResponse.parse(data);
}

export type Microsoft365TenantConfigurationInput = {
  clientId?: string | null;
  clientSecret?: string | null;
  tenantId?: string | null;
  redirectUri?: string | null;
  scopes?: string[] | null;
  adminConsentApproved: boolean;
  scopesApproved: boolean;
  mailEnabled: boolean;
  calendarEnabled: boolean;
  driveEnabled: boolean;
  enabled: boolean;
};

export async function fetchMicrosoft365TenantConfiguration(options?: EndpointRequestOptions): Promise<Microsoft365TenantConfigurationResponse> {
  const data = await apiGetRequest<unknown>("/api/admin/microsoft365-configuration", options);
  return microsoft365TenantConfigurationResponse.parse(data);
}

export async function updateMicrosoft365TenantConfiguration(
  input: Microsoft365TenantConfigurationInput,
): Promise<Microsoft365TenantConfigurationResponse> {
  const data = await apiRequest<unknown>("/api/admin/microsoft365-configuration", {
    method: "PATCH",
    body: {
      client_id: input.clientId || null,
      client_secret: input.clientSecret || null,
      tenant_id: input.tenantId || null,
      redirect_uri: input.redirectUri || null,
      scopes: input.scopes,
      admin_consent_approved: input.adminConsentApproved,
      scopes_approved: input.scopesApproved,
      mail_enabled: input.mailEnabled,
      calendar_enabled: input.calendarEnabled,
      drive_enabled: input.driveEnabled,
      enabled: input.enabled,
    },
  });
  return microsoft365TenantConfigurationResponse.parse(data);
}

export async function testMicrosoft365TenantConfiguration(): Promise<Microsoft365ReadinessTestResponse> {
  const data = await apiRequest<unknown>("/api/admin/microsoft365-configuration/test", {
    method: "POST",
    body: {},
  });
  return microsoft365ReadinessTestResponse.parse(data);
}

export async function listProviderOperations(input?: {
  includeResolved?: boolean;
  limit?: number;
}, options?: EndpointRequestOptions): Promise<ProviderOperationListResponse> {
  const qs = new URLSearchParams();
  if (input?.includeResolved) qs.set("include_resolved", "true");
  if (typeof input?.limit === "number") qs.set("limit", String(input.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  const data = await apiGetRequest<unknown>(
    `/api/admin/provider-operations/jobs${suffix}`, options,
  );
  return providerOperationListResponse.parse(data);
}

export async function fetchTenantDataGovernanceIntegrity(options?: EndpointRequestOptions): Promise<TenantDataGovernanceIntegrityReport> {
  const data = await apiGetRequest<unknown>("/api/admin/data-governance/integrity", options);
  return tenantDataGovernanceIntegrityReport.parse(data);
}

export async function fetchTenantLegalHoldSummary(options?: EndpointRequestOptions): Promise<TenantLegalHoldSummary> {
  const data = await apiGetRequest<unknown>("/api/admin/data-governance/holds/summary", options);
  return tenantLegalHoldSummary.parse(data);
}

export async function listTenantDataOperationDryRuns(
  limit = 20,
  options?: EndpointRequestOptions,
): Promise<TenantDataOperationDryRunListResponse> {
  const data = await apiGetRequest<unknown>(
    `/api/admin/data-governance/operations/dry-runs?limit=${encodeURIComponent(String(limit))}`, options,
  );
  return tenantDataOperationDryRunListResponse.parse(data);
}

export async function createTenantDataOperationDryRun(
  input: TenantDataOperationDryRunInput,
): Promise<TenantDataOperationDryRunRecord> {
  const payload = tenantDataOperationDryRunInput.parse(input);
  const data = await apiRequest<unknown>(
    "/api/admin/data-governance/operations/dry-runs",
    {
      method: "POST",
      body: {
        operation_type: payload.operationType,
        request_evidence_ref: payload.requestEvidenceRef,
        items: payload.items.map((item) => ({
          data_class_id: item.dataClassId,
          target_type: item.targetType,
          target_reference_hash: item.targetReferenceHash,
          candidate_record_count: item.candidateRecordCount,
          estimated_bytes: item.estimatedBytes,
          detail_redacted: item.detailRedacted ?? null,
        })),
        retention_policy_version_id: payload.retentionPolicyVersionId ?? null,
        as_of: payload.asOf ?? null,
      },
    },
  );
  return tenantDataOperationDryRunRecord.parse(data);
}

export async function fetchTenantDataClassCatalog(options?: EndpointRequestOptions): Promise<TenantDataClassCatalogResponse> {
  const data = await apiGetRequest<unknown>("/api/admin/data-governance/data-classes", options);
  return tenantDataClassCatalogResponse.parse(data);
}

export async function createTenantScopedDataOperationDryRun(
  input: TenantDataOperationTenantDryRunInput,
): Promise<TenantDataOperationDryRunRecord> {
  const payload = tenantDataOperationTenantDryRunInput.parse(input);
  const data = await apiRequest<unknown>(
    "/api/admin/data-governance/operations/dry-runs/tenant-scope",
    {
      method: "POST",
      body: {
        operation_type: payload.operationType,
        data_class_ids: payload.dataClassIds,
        request_evidence_ref: payload.requestEvidenceRef || null,
      },
    },
  );
  return tenantDataOperationDryRunRecord.parse(data);
}

export async function fetchTenantDataOperationDryRun(
  operationId: string,
  options?: EndpointRequestOptions,
): Promise<TenantDataOperationDryRunRecord> {
  const data = await apiGetRequest<unknown>(
    `/api/admin/data-governance/operations/dry-runs/${encodeURIComponent(operationId)}`, options,
  );
  return tenantDataOperationDryRunRecord.parse(data);
}

export async function fetchProviderReadiness(options?: EndpointRequestOptions): Promise<ProviderReadinessListResponse> {
  const data = await apiGetRequest<unknown>("/api/admin/provider-operations/readiness", options);
  return providerReadinessListResponse.parse(data);
}

export async function fetchTenantIntegrations(options?: EndpointRequestOptions): Promise<TenantConnectorRegistryResponse> {
  const data = await apiGetRequest<unknown>("/api/admin/integrations", options);
  return tenantConnectorRegistryResponse.parse(data);
}

export async function fetchTenantConnectorHealth(options?: EndpointRequestOptions): Promise<ConnectorHealthListResponse> {
  const data = await apiGetRequest<unknown>("/api/admin/integrations/health", options);
  return connectorHealthListResponse.parse(data);
}

export async function checkTenantConnectorHealth(): Promise<ConnectorHealthListResponse> {
  const data = await apiRequest<unknown>("/api/admin/integrations/health/check", {
    method: "POST",
    body: {},
  });
  return connectorHealthListResponse.parse(data);
}

async function mutateProviderOperation(
  operationId: string,
  action: "ignore" | "mark-resolved",
  reason: string,
): Promise<ProviderOperationActionResponse> {
  const data = await apiRequest<unknown>(
    `/api/admin/provider-operations/jobs/${encodeURIComponent(operationId)}/${action}`,
    {
      method: "POST",
      body: { reason },
    },
  );
  return providerOperationActionResponse.parse(data);
}

export async function replayProviderOperation(input: {
  operationId: string;
  reason: string;
  previewToken: string;
}): Promise<ProviderOperationActionResponse> {
  const data = await apiRequest<unknown>(
    `/api/admin/provider-operations/jobs/${encodeURIComponent(input.operationId)}/replay`,
    {
      method: "POST",
      body: { reason: input.reason, preview_token: input.previewToken },
    },
  );
  return providerOperationActionResponse.parse(data);
}

export async function previewProviderOperationReplay(input: {
  operationIds: string[];
}): Promise<ProviderOperationReplayPreviewResponse> {
  const data = await apiRequest<unknown>(
    "/api/admin/provider-operations/jobs/replay-preview",
    {
      method: "POST",
      body: { operation_ids: input.operationIds },
    },
  );
  return providerOperationReplayPreviewResponse.parse(data);
}

export async function replayProviderOperationBatch(input: {
  reason: string;
  previewToken: string;
}): Promise<ProviderOperationReplayBatchResponse> {
  const data = await apiRequest<unknown>(
    "/api/admin/provider-operations/jobs/replay",
    {
      method: "POST",
      body: { reason: input.reason, preview_token: input.previewToken },
    },
  );
  return providerOperationReplayBatchResponse.parse(data);
}

export async function ignoreProviderOperation(input: {
  operationId: string;
  reason: string;
}): Promise<ProviderOperationActionResponse> {
  return mutateProviderOperation(input.operationId, "ignore", input.reason);
}

export async function markProviderOperationResolved(input: {
  operationId: string;
  reason: string;
}): Promise<ProviderOperationActionResponse> {
  return mutateProviderOperation(input.operationId, "mark-resolved", input.reason);
}

export async function resolveCaseTrackingProviderIncident(input: {
  operationId: string;
  rootCause: string;
  prevention: string;
  canaryEvidence: string;
}): Promise<ProviderOperationActionResponse> {
  const data = await apiRequest<unknown>(
    `/api/admin/provider-operations/jobs/${encodeURIComponent(input.operationId)}/resolve-incident`,
    {
      method: "POST",
      body: {
        root_cause: input.rootCause,
        prevention: input.prevention,
        canary_evidence: input.canaryEvidence,
      },
    },
  );
  return providerOperationActionResponse.parse(data);
}

export async function fetchTenantEnterpriseReadiness(options?: EndpointRequestOptions): Promise<TenantEnterpriseReadinessResponse> {
  const data = await apiGetRequest<unknown>("/api/admin/enterprise-readiness", options);
  return tenantEnterpriseReadinessResponse.parse(data);
}
